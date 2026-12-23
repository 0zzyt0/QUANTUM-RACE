//! An offline notification has no stream ID. Bind it to the observation it
//! most likely closed, without changing the append-only v1 receipt format.
use super::Event;
use crate::{helix::valid_id, membership::storage};
use serde::{Deserialize, Serialize};
use sqlx::SqliteConnection;
use suit_core::{Error, Ingress, Millis, Result};

// Offline notices lack a stream ID and can lag beyond a live polling cycle.
// Prefer the older stream for ten minutes to avoid blocking its replacement.
// If the old notice was lost, a real short stop can then be misattributed.
// The gate still closes immediately and reopening requires fresh Helix data.
const END_OVERLAP_MS: Millis = 10 * 60 * 1_000;

#[derive(Serialize, Deserialize)]
struct Identity {
    id: String,
    started_at: Millis,
}

#[derive(Serialize, Deserialize)]
pub(super) struct StreamEnd {
    message_id: String,
    sent_at: Millis,
    stream: Option<Identity>,
}

impl StreamEnd {
    pub(super) fn new(event: &Ingress<Event>) -> Self {
        Self {
            message_id: event.event_id.clone(),
            sent_at: event.sent_at,
            stream: None,
        }
    }

    pub(super) fn superseded_by(&self, event: &Ingress<Event>) -> bool {
        event.sent_at > self.sent_at
            || (event.sent_at == self.sent_at && event.event_id != self.message_id)
    }

    /// The notice can be stamped after the next stream has begun. Without
    /// a known identity (including older databases), keep the stricter rule.
    pub(super) fn allows(&self, id: &str, started_at: Millis) -> bool {
        match &self.stream {
            Some(old) => old.id != id && started_at > old.started_at,
            None => started_at > self.sent_at,
        }
    }

    pub(super) async fn save(&mut self, c: &mut SqliteConnection) -> Result<()> {
        // Only a new receipt consumes a verified identity. A delayed notice
        // can arrive during the probe for B or after B is already live.
        let mut pending = pending(c).await?;
        // A missing end must not absorb a later, unrelated stop forever.
        while pending.get(1).is_some_and(|next| {
            self.sent_at.saturating_sub(next.started_at) > END_OVERLAP_MS
                || self.sent_at.saturating_sub(pending[0].started_at) > MAX_PENDING_AGE_MS
        }) {
            pending.remove(0);
        }
        if pending
            .first()
            .is_some_and(|s| s.started_at <= self.sent_at)
        {
            self.stream = Some(pending.remove(0));
            save_pending(c, &pending).await?;
        }
        let value = serde_json::to_string(self)
            .map_err(|_| Error::internal("Cannot encode Twitch stream end"))?;
        sqlx::query("INSERT INTO application_settings(key,value_json,updated_at)
            VALUES('suit_twitch_stream_end',?,?)
            ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json,updated_at=excluded.updated_at")
            .bind(value).bind(self.sent_at).execute(c).await.map_err(storage)?;
        Ok(())
    }

    /// The caller has already checked the profile and broadcaster. The
    /// receipt is authoritative even when the optional setting is damaged.
    pub(super) async fn load(c: &mut SqliteConnection) -> Result<Option<Self>> {
        let last: Option<(String, Millis)> = sqlx::query_as(
            "SELECT message_id,sent_at FROM twitch_event_receipts
             WHERE event_type='stream.offline' ORDER BY sent_at DESC,rowid DESC LIMIT 1",
        )
        .fetch_optional(&mut *c)
        .await
        .map_err(storage)?;
        let Some((message_id, sent_at)) = last else {
            return Ok(None);
        };
        let value: Option<String> = sqlx::query_scalar(
            "SELECT value_json FROM application_settings WHERE key='suit_twitch_stream_end'",
        )
        .fetch_optional(c)
        .await
        .map_err(storage)?;
        let stream = value
            .and_then(|v| serde_json::from_str::<Self>(&v).ok())
            .filter(|end| end.message_id == message_id && end.sent_at == sent_at)
            .and_then(|end| end.stream)
            .filter(|s| valid_id(&s.id) && (0..=sent_at).contains(&s.started_at));
        Ok(Some(Self {
            message_id,
            sent_at,
            stream,
        }))
    }
}

// Bound history even if Twitch never delivers the corresponding ends.
const MAX_PENDING: usize = 8;
// Drop stale pending identities older than 24 h relative to newer streams/ends.
const MAX_PENDING_AGE_MS: Millis = 24 * 60 * 60 * 1_000;

async fn pending(c: &mut SqliteConnection) -> Result<Vec<Identity>> {
    let value: Option<String> = sqlx::query_scalar(
        "SELECT value_json FROM application_settings WHERE key='suit_twitch_stream_pending'",
    )
    .fetch_optional(c)
    .await
    .map_err(storage)?;
    Ok(value
        .and_then(|v| serde_json::from_str::<Vec<Identity>>(&v).ok())
        .filter(|items| {
            items.len() <= MAX_PENDING
                && items.iter().enumerate().all(|(i, s)| {
                    valid_id(&s.id)
                        && s.started_at >= 0
                        && items[..i]
                            .iter()
                            .all(|prev| prev.started_at < s.started_at && prev.id != s.id)
                })
        })
        .unwrap_or_default())
}

async fn save_pending(c: &mut SqliteConnection, items: &[Identity]) -> Result<()> {
    let json = serde_json::to_string(items)
        .map_err(|_| Error::internal("Cannot encode verified Twitch streams"))?;
    sqlx::query("INSERT INTO application_settings(key,value_json,updated_at)
        VALUES('suit_twitch_stream_pending',?,?)
        ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json,updated_at=excluded.updated_at")
        .bind(json).bind(suit_core::now_millis()).execute(c).await.map_err(storage)?;
    Ok(())
}

pub(super) async fn remember_verified(
    c: &mut SqliteConnection,
    id: &str,
    started_at: Millis,
) -> Result<bool> {
    let mut items = pending(c).await?;
    if let Some(last) = items.last() {
        if last.id == id && last.started_at == started_at {
            return Ok(true);
        }
        if started_at <= last.started_at || items.iter().any(|s| s.id == id) {
            // A stale Helix answer after restart must not terminate the worker.
            return Ok(false);
        }
    }
    items.retain(|s| started_at.saturating_sub(s.started_at) <= MAX_PENDING_AGE_MS);
    if items.len() == MAX_PENDING {
        items.remove(0);
    }
    items.push(Identity {
        id: id.into(),
        started_at,
    });
    save_pending(c, &items).await?;
    Ok(true)
}

/// Called only after Helix has repeatedly confirmed the same live stream and
/// expired a stale offline/pending veto: prunes obsolete pending identities
/// and records the authoritative live stream so future offline notices bind to it.
pub(super) async fn force_remember_verified(
    c: &mut SqliteConnection,
    id: &str,
    started_at: Millis,
) -> Result<()> {
    let mut items = pending(c).await?;
    items.retain(|s| {
        s.id != id
            && s.started_at < started_at
            && started_at.saturating_sub(s.started_at) <= MAX_PENDING_AGE_MS
    });
    while items.len() >= MAX_PENDING {
        items.remove(0);
    }
    items.push(Identity {
        id: id.into(),
        started_at,
    });
    save_pending(c, &items).await
}

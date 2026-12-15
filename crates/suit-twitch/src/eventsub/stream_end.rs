//! An offline notification has no stream ID. Bind it to the observation it
//! closed, without changing the append-only v1 receipt format.
use super::{Event, StreamState};
use crate::{helix::valid_id, membership::storage};
use serde::{Deserialize, Serialize};
use sqlx::SqliteConnection;
use suit_core::{Error, Ingress, Millis, Result};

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
    pub(super) fn new(event: &Ingress<Event>, state: &StreamState) -> Self {
        let stream = match state {
            StreamState::Live { id, started_at, .. } => Some(Identity {
                id: id.clone(),
                started_at: *started_at,
            }),
            _ => None,
        };
        Self {
            message_id: event.event_id.clone(),
            sent_at: event.sent_at,
            stream,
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

    pub(super) async fn save(&self, c: &mut SqliteConnection) -> Result<()> {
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

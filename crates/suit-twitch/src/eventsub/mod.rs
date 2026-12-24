//! Broadcaster EventSub worker. One worker per channel and profile database.
//! Stop the worker before disconnecting OAuth or changing profiles.
mod protocol;
mod socket;
mod stream_end;
#[cfg(test)]
mod tests;

use crate::{
    Tier, User,
    membership::{Member, Roster, begin, storage},
};
pub use socket::run;
use sqlx::{SqliteConnection, SqlitePool};
use suit_core::{Error, ErrorCode, Ingress, Millis, Result};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Phase {
    Begin,
    Progress,
    End,
}

#[derive(Clone, Debug, PartialEq, Eq)]
pub struct TopicFailure {
    pub topic: &'static str,
    pub status: Option<u16>,
    pub code: ErrorCode,
    pub reason: Option<String>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum EventSubLink {
    Connecting,
    Connected,
    Degraded,
    Unavailable,
}

/// Sanitized health snapshot of the stream watcher (EventSub + Helix polling).
/// Exposed to the desktop UI so errors and degraded topics are never hidden
/// behind an unexplained OFFLINE badge (`SQP-071`).
#[derive(Clone, Debug)]
pub struct WatcherHealth {
    pub eventsub: EventSubLink,
    pub failed_topics: Vec<TopicFailure>,
    pub last_error: Option<Error>,
}

impl Default for WatcherHealth {
    fn default() -> Self {
        Self {
            eventsub: EventSubLink::Connecting,
            failed_topics: Vec::new(),
            last_error: None,
        }
    }
}

/// Backend-only state of one uninterrupted observation. Unknown and Offline
/// both close the live gate. Never backfill the gap before verified_at.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum StreamState {
    Unknown,
    Offline,
    Live {
        id: String,
        started_at: Millis,
        verified_at: Millis,
    },
}

/// The purchaser of a gift bundle and the recipient of a subscription are
/// different events. Never award the purchaser from Subscribe. Anonymous
/// gifts and cheers carry no identity. Chat and resub text are discarded.
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum Event {
    StreamOnline {
        id: String,
        started_at: Millis,
    },
    StreamOffline,
    Follow {
        user: User,
        followed_at: Millis,
    },
    Subscribe {
        user: User,
        tier: Tier,
        is_gift: bool,
    },
    End {
        user: User,
        tier: Tier,
    },
    Resub {
        user: User,
        tier: Tier,
        cumulative_months: u32,
    },
    Gift {
        giver: Option<User>,
        tier: Tier,
        count: u32,
    },
    Cheer {
        sender: Option<User>,
        bits: u32,
    },
    Raid {
        from: User,
        viewers: u32,
    },
    HypeTrain {
        phase: Phase,
        id: String,
        level: u32,
        total: u32,
        started_at: Millis,
        until: Millis,
    },
}

impl Event {
    fn user(&self) -> Option<&User> {
        match self {
            Self::Follow { user, .. }
            | Self::Subscribe { user, .. }
            | Self::End { user, .. }
            | Self::Resub { user, .. }
            | Self::Raid { from: user, .. } => Some(user),
            Self::Gift { giver, .. } => giver.as_ref(),
            Self::Cheer { sender, .. } => sender.as_ref(),
            Self::HypeTrain { .. } | Self::StreamOnline { .. } | Self::StreamOffline => None,
        }
    }

    async fn membership(&self, c: &mut SqliteConnection, at: Millis) -> Result<()> {
        let (roster, user, tier, gift) = match self {
            Self::Follow { user, .. } => (Roster::Followers, user, None, false),
            Self::Subscribe {
                user,
                tier,
                is_gift,
            } => (Roster::Subscribers, user, Some(*tier), *is_gift),
            Self::Resub { user, tier, .. } => (Roster::Subscribers, user, Some(*tier), false),
            Self::End { user, .. } => (Roster::Subscribers, user, None, false),
            _ => return Ok(()),
        };
        roster
            .apply(
                c,
                &[Member {
                    user: user.clone(),
                    tier,
                    gift,
                }],
                at,
                false,
            )
            .await
    }
}

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Outcome {
    Applied,
    Paused,
    Ignored,
}

/// Host-owned economy policy. Use only this connection for all writes.
/// Membership has been reconciled even when earnings are paused. Return an
/// error to roll everything back. No external I/O or publishing inside apply.
pub trait Effects: Send {
    /// Update the host's live interval synchronously. Do not authorize spending
    /// directly from raw events. Gaps, shutdown and cancellation clear the state.
    fn stream_state(&mut self, _state: StreamState) {}

    /// Fresh subscriptions are active (or Helix fallback verified status).
    /// Schedule a background Helix refresh here to reconcile membership
    /// changes missed during a disconnect.
    fn connected(&mut self) {}

    /// Reports EventSub link status, non-fatal failed topics and the latest
    /// stream verification error for UI diagnostics (`SQP-071`).
    fn watcher_health(&mut self, _health: WatcherHealth) {}

    fn apply(
        &mut self,
        conn: &mut SqliteConnection,
        event: &Ingress<Event>,
    ) -> impl Future<Output = Result<Outcome>> + Send;

    /// Called once per newly committed receipt. Publish sanitized domain
    /// events here, keeping private IDs and raw payloads off the UI bus.
    fn committed(&mut self, event: &Ingress<Event>, outcome: Outcome);
}

// Retry only before any policy invocation. The standard connection already
// waits up to five seconds on BUSY. Never repeat a full native timeout or
// replay a hook on a failed or ambiguous commit.
async fn begin_event(
    pool: &SqlitePool,
    channel: &str,
    environment: suit_core::DataEnvironment,
) -> Result<sqlx::Transaction<'static, sqlx::Sqlite>> {
    use tokio::time::{Duration, Instant, sleep};
    let started = Instant::now();
    for delay in [50, 150, 300] {
        match begin(pool, channel, environment).await {
            Err(e)
                if e.details.as_ref().is_some_and(|d| d["storage"] == "busy")
                    && started.elapsed() < Duration::from_secs(1) =>
            {
                sleep(Duration::from_millis(delay)).await
            }
            result => return result,
        }
    }
    begin(pool, channel, environment).await
}

/// Reject delayed events and commands from before this database was installed.
/// The lookup uses the settings primary key inside the same writer transaction.
pub async fn predates_profile(conn: &mut SqliteConnection, sent_at: Millis) -> Result<bool> {
    let cutoff: Option<i64> = sqlx::query_scalar(
        "SELECT updated_at FROM application_settings WHERE key='suit_profile_installed'",
    )
    .fetch_optional(conn)
    .await
    .map_err(storage)?;
    Ok(cutoff.is_some_and(|at| sent_at <= at))
}

/// True only for a newly committed receipt.
async fn process(
    pool: &SqlitePool,
    channel: &str,
    environment: suit_core::DataEnvironment,
    event: &Ingress<Event>,
    effects: &mut impl Effects,
    end: Option<&mut stream_end::StreamEnd>,
) -> Result<bool> {
    let mut tx = begin_event(pool, channel, environment).await?;
    if predates_profile(&mut tx, event.sent_at).await? {
        tx.rollback().await.map_err(storage)?;
        return Ok(false);
    }
    let previous: Option<(String, Option<String>, Millis)> = sqlx::query_as(
        "SELECT event_type,twitch_user_id,sent_at FROM twitch_event_receipts WHERE message_id=?",
    )
    .bind(&event.event_id)
    .fetch_optional(&mut *tx)
    .await
    .map_err(storage)?;
    if let Some((kind, user, sent)) = previous {
        if kind != event.kind || user != event.twitch_user_id || sent != event.sent_at {
            return Err(Error::new(
                ErrorCode::Conflict,
                "Conflicting Twitch receipt",
            ));
        }
        tx.rollback().await.map_err(storage)?;
        return Ok(false);
    }
    event.payload.membership(&mut tx, event.sent_at).await?;
    if let Some(end) = end {
        end.save(&mut tx).await?;
    }
    let outcome = effects.apply(&mut tx, event).await?;
    let label = match outcome {
        Outcome::Applied => "applied",
        Outcome::Paused => "paused",
        Outcome::Ignored => "ignored",
    };
    sqlx::query("INSERT INTO twitch_event_receipts(message_id,event_type,twitch_user_id,outcome,sent_at,received_at)
        VALUES(?,?,?,?,?,?)")
        .bind(&event.event_id).bind(&event.kind).bind(&event.twitch_user_id).bind(label)
        .bind(event.sent_at).bind(event.received_at).execute(&mut *tx).await.map_err(storage)?;
    tx.commit().await.map_err(storage)?;
    effects.committed(event, outcome);
    Ok(true)
}

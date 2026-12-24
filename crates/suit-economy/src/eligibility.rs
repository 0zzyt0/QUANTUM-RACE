//! Who may earn and take part (ADR-0023 §4, owner decisions 2026-12-14):
//!
//! * **Blacklist** (v1 `earning_blacklist_v1`, plus anonymized viewers): silent,
//!   blocks everything.
//! * **Quarantine** (SUIT 0026): blocks earning, spending, minigames and every
//!   giveaway, public ones included. Only the wallet query (`!cartera`) stays.
//! * **Followers** own a wallet. Non-followers may only join public giveaways.

use serde_json::json;
use sqlx::SqliteConnection;
use suit_core::{Error, ErrorCode, Millis, Result};

use crate::audit::{AuditEntry, write_audit};
use crate::db::{db_err, finish, invalid, require_reason, savepoint};
use crate::{Applied, UserId};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Purpose {
    /// Receiving QC or Tickets from watching, subs, bits or rewards.
    Earn,
    /// Spending QC or Tickets (`!canjear`, entry fees).
    Spend,
    /// Joining a minigame lobby.
    Minigame,
    /// Entering a giveaway; `public` giveaways are open to non-followers.
    Giveaway { public: bool },
    /// Reading one's own balance (`!cartera`).
    WalletQuery,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Verdict {
    Allowed,
    /// A non-follower entering a public giveaway: weight 1, no wallet movement.
    AllowedAsGuest,
    NotFollower,
    Quarantined,
    Blacklisted,
}

impl Verdict {
    pub fn is_allowed(self) -> bool {
        matches!(self, Verdict::Allowed | Verdict::AllowedAsGuest)
    }

    /// Turns a refusal into the matching error code.
    pub fn require(self) -> Result<Verdict> {
        let (code, msg) = match self {
            Verdict::Allowed | Verdict::AllowedAsGuest => return Ok(self),
            Verdict::NotFollower => (ErrorCode::NotFollower, "viewer is not a follower"),
            Verdict::Quarantined => (ErrorCode::Quarantined, "viewer is quarantined"),
            Verdict::Blacklisted => (ErrorCode::Blacklisted, "viewer is blocked"),
        };
        Err(Error::new(code, msg))
    }
}

struct Viewer {
    login: String,
    twitch_user_id: String,
    is_follower: bool,
    anonymized: bool,
}

async fn viewer(conn: &mut SqliteConnection, user: UserId) -> Result<Viewer> {
    let row: Option<(String, String, bool, Option<i64>)> = sqlx::query_as(
        "SELECT login, twitch_user_id, is_follower, anonymized_at FROM users WHERE id = ?",
    )
    .bind(user)
    .fetch_optional(&mut *conn)
    .await
    .map_err(db_err)?;
    let (login, twitch_user_id, is_follower, anonymized_at) =
        row.ok_or_else(|| Error::new(ErrorCode::NotFound, "viewer not found"))?;
    Ok(Viewer {
        login,
        twitch_user_id,
        is_follower,
        anonymized: anonymized_at.is_some(),
    })
}

/// v1 `isEarningBlocked`: on the blacklist (by Twitch id, or by login for
/// entries without one) or anonymized by a privacy deletion.
pub async fn is_blacklisted(conn: &mut SqliteConnection, user: UserId) -> Result<bool> {
    let v = viewer(conn, user).await?;
    blacklisted(conn, &v).await
}

async fn blacklisted(conn: &mut SqliteConnection, v: &Viewer) -> Result<bool> {
    if v.anonymized {
        return Ok(true);
    }
    let list = crate::directory::blocked_viewers(conn).await?;
    let login = v.login.to_lowercase();
    Ok(list.iter().any(|r| match &r.twitch_user_id {
        None => r.login == login,
        Some(id) => *id == v.twitch_user_id,
    }))
}

pub async fn is_quarantined(conn: &mut SqliteConnection, user: UserId) -> Result<bool> {
    let action: Option<String> = sqlx::query_scalar(
        "SELECT action FROM suit_viewer_quarantine_events WHERE user_id = ? ORDER BY id DESC LIMIT 1",
    )
    .bind(user)
    .fetch_optional(&mut *conn)
    .await
    .map_err(db_err)?;
    Ok(action.as_deref() == Some("quarantine"))
}

/// True when `twitch_user_id` is the profile's verified broadcaster bound in
/// `application_settings` (`suit_twitch_broadcaster`). Twitch does not allow a
/// broadcaster to follow their own channel, so the owner decision (`SQP-077`)
/// grants the broadcaster follower-equivalent eligibility for participation
/// commands and minigames (passive presence and monetization remain excluded
/// at the Twitch ingestion layer).
async fn is_channel_broadcaster(conn: &mut SqliteConnection, twitch_user_id: &str) -> Result<bool> {
    let row: Option<bool> = sqlx::query_scalar(
        "SELECT value_json = json_quote(?) FROM application_settings WHERE key = 'suit_twitch_broadcaster'",
    )
    .bind(twitch_user_id)
    .fetch_optional(&mut *conn)
    .await
    .map_err(db_err)?;
    Ok(row == Some(true))
}

/// The single eligibility check. Run it inside the transaction of the write it
/// guards. Order: blacklist, quarantine, follower status (broadcaster counts
/// as follower-eligible without following themselves, SQP-077).
pub async fn eligibility(
    conn: &mut SqliteConnection,
    user: UserId,
    purpose: Purpose,
) -> Result<Verdict> {
    let v = viewer(conn, user).await?;
    if blacklisted(conn, &v).await? {
        return Ok(Verdict::Blacklisted);
    }
    if purpose != Purpose::WalletQuery && is_quarantined(conn, user).await? {
        return Ok(Verdict::Quarantined);
    }
    let follower_ok = v.is_follower || is_channel_broadcaster(conn, &v.twitch_user_id).await?;
    Ok(match (follower_ok, purpose) {
        (true, _) => Verdict::Allowed,
        (false, Purpose::Giveaway { public: true }) => Verdict::AllowedAsGuest,
        (false, _) => Verdict::NotFollower,
    })
}

/// Puts a viewer in quarantine (`quarantined = true`) or releases them, with a
/// mandatory reason and an audit entry. Replaying `event_id` is a no-op.
pub async fn set_quarantine(
    conn: &mut SqliteConnection,
    user: UserId,
    quarantined: bool,
    event_id: &str,
    reason: &str,
    actor: &str,
    at: Millis,
) -> Result<Applied> {
    let mut tx = savepoint(conn).await?;
    let r = set_quarantine_in(&mut tx, user, quarantined, event_id, reason, actor, at).await;
    finish(tx, r).await
}

async fn set_quarantine_in(
    conn: &mut SqliteConnection,
    user: UserId,
    quarantined: bool,
    event_id: &str,
    reason: &str,
    actor: &str,
    at: Millis,
) -> Result<Applied> {
    let reason = require_reason(Some(reason))?;
    if event_id.trim().is_empty() || actor.trim().is_empty() || at < 0 {
        return Err(invalid("invalid quarantine change"));
    }
    let action = if quarantined { "quarantine" } else { "release" };
    let existing: Option<(i64, String, String, String)> = sqlx::query_as(
        "SELECT user_id, action, reason, actor FROM suit_viewer_quarantine_events WHERE event_id = ?",
    )
    .bind(event_id)
    .fetch_optional(&mut *conn)
    .await
    .map_err(db_err)?;
    if let Some(row) = existing {
        if row != (user, action.to_owned(), reason, actor.to_owned()) {
            return Err(Error::new(
                ErrorCode::Conflict,
                "quarantine event id reused",
            ));
        }
        return Ok(Applied::Duplicate);
    }
    viewer(conn, user).await?;
    if is_quarantined(conn, user).await? == quarantined {
        return Err(Error::new(
            ErrorCode::InvalidStateTransition,
            if quarantined {
                "viewer is already quarantined"
            } else {
                "viewer is not quarantined"
            },
        ));
    }
    sqlx::query(
        "INSERT INTO suit_viewer_quarantine_events (event_id, user_id, action, reason, actor, created_at) \
         VALUES (?, ?, ?, ?, ?, ?)",
    )
    .bind(event_id)
    .bind(user)
    .bind(action)
    .bind(&reason)
    .bind(actor)
    .bind(at)
    .execute(&mut *conn)
    .await
    .map_err(db_err)?;
    let target = user.to_string();
    write_audit(
        conn,
        &AuditEntry {
            action: if quarantined {
                "viewer.quarantined"
            } else {
                "viewer.released"
            },
            actor,
            target_type: Some("user"),
            target_id: Some(&target),
            payload: json!({ "eventId": event_id, "reason": reason }),
            at,
        },
    )
    .await?;
    Ok(Applied::Applied)
}

/// Normalizes a Twitch login typed by the streamer (`@Name` → `name`), as v1.
pub fn normalize_login(login: &str) -> Result<String> {
    let name = login.trim().trim_start_matches('@').to_lowercase();
    if name.is_empty()
        || name.len() > 25
        || !name
            .bytes()
            .all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_')
    {
        return Err(invalid("invalid Twitch login"));
    }
    Ok(name)
}

/// A viewer as the operator sees it: wallet and status flags.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ViewerSummary {
    pub user_id: UserId,
    pub login: String,
    pub display_name: String,
    pub is_follower: bool,
    pub quarantined: bool,
    pub blacklisted: bool,
    pub wallet: crate::Wallet,
}

/// Looks a viewer up by login (newest non-anonymized row, as v1).
pub async fn find_viewer(
    conn: &mut SqliteConnection,
    login: &str,
) -> Result<Option<ViewerSummary>> {
    let login = normalize_login(login)?;
    let row: Option<(UserId, String, bool)> = sqlx::query_as(
        "SELECT id, display_name, is_follower FROM users WHERE login = ? AND anonymized_at IS NULL \
         ORDER BY updated_at DESC, id DESC LIMIT 1",
    )
    .bind(&login)
    .fetch_optional(&mut *conn)
    .await
    .map_err(db_err)?;
    let Some((user_id, display_name, is_follower)) = row else {
        return Ok(None);
    };
    Ok(Some(ViewerSummary {
        user_id,
        login,
        display_name,
        is_follower,
        quarantined: is_quarantined(conn, user_id).await?,
        blacklisted: is_blacklisted(conn, user_id).await?,
        wallet: crate::balances(conn, user_id).await?,
    }))
}

//! Presence QC (SQP-009, ADR-0023 §4): QC for being in chat while the stream
//! is live. Port of v1 `awardPresenceBucket` / `awardPresence`
//! (`apps/desktop/src/main/presence.ts`, `packages/quantum-economy/src/rewards.ts`)
//! with the SUIT amounts:
//!
//! * the base is the QC per minute of the rules in force (Settings);
//! * subscribers earn ×2 (Tier 1), ×3 (Tier 2) or ×4 (Tier 3), and everyone
//!   earns ×2 during a hype train;
//! * credits go to the giveaway bucket only (unified QC, no loyalty credit).
//!
//! This is an **estimate of eligible presence in chat**, not watch time. The
//! host samples the chatter list at two adjacent interval boundaries of one
//! live observation and passes the viewers seen in both; it owns the live
//! gate. Everything decided here happens inside one transaction.

use serde::Serialize;
use sqlx::SqliteConnection;
use suit_core::{ErrorCode, Millis, Result};

use crate::db::{db_err, exact, exact_mul, finish, invalid, savepoint};
use crate::earning::earning_settings_at;
use crate::eligibility::{Purpose, Verdict, eligibility};
use crate::settings::{EarningKind, earning_enabled_throughout};
use crate::viewers::{ViewerInput, upsert_viewer};
use crate::wallet::{Op, credit_qc};
use crate::{Applied, UserId};

/// Ledger source of presence credits (v1 `presence`).
pub const PRESENCE_SOURCE: &str = "presence";

const BP: i64 = 10_000;

/// One viewer Twitch listed in chat at both ends of the interval.
#[derive(Debug, Clone)]
pub struct PresenceViewer<'a> {
    pub twitch_user_id: &'a str,
    pub login: &'a str,
    pub display_name: &'a str,
    /// The stored follower flag was set in **both** boundary samples, each
    /// read right after a roster sync. Together with the eligibility check
    /// inside this transaction, followers are checked at both ends
    /// (ADR-0023 invariant 7).
    pub follower_in_both_samples: bool,
}

/// One clock-aligned interval `[started_at, ended_at)`.
#[derive(Debug, Clone)]
pub struct PresenceInterval<'a> {
    pub started_at: Millis,
    pub ended_at: Millis,
    pub viewers: &'a [PresenceViewer<'a>],
    /// A hype train was active for the whole interval.
    pub hype_train: bool,
}

/// What one interval did.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PresenceOutcome {
    /// The interval does not match the rules in force (wrong length, not
    /// aligned, or the rules changed during it): nobody was paid.
    pub void: bool,
    /// Viewers credited with QC.
    pub credited: u32,
    /// QC credited in total.
    pub qc: i64,
    /// Viewers recorded with no QC because QC earning was paused at some
    /// point of the interval (no catch-up later).
    pub paused: u32,
    /// Viewers skipped: not a follower at both ends, quarantined, blocked or
    /// invalid.
    pub ineligible: u32,
    /// Viewers already paid for this interval or an overlapping one.
    pub duplicates: u32,
}

/// Fixed multiplier in basis points for a subscription tier and hype train.
pub fn presence_multiplier_bp(tier: Option<&str>, hype_train: bool) -> i64 {
    let tier_bp = match tier {
        Some("tier1") => 2 * BP,
        Some("tier2") => 3 * BP,
        Some("tier3") => 4 * BP,
        _ => BP,
    };
    if hype_train { tier_bp * 2 } else { tier_bp }
}

/// Pays one interval to every eligible viewer in one transaction (a
/// savepoint inside the caller's transaction). Each viewer gets at most one
/// presence row per interval (`presence:<start>:<twitchUserId>`, as v1) and
/// never two overlapping intervals, so nothing is ever paid twice.
pub async fn award_presence_interval(
    conn: &mut SqliteConnection,
    interval: &PresenceInterval<'_>,
) -> Result<PresenceOutcome> {
    let mut tx = savepoint(conn).await?;
    let r = award_in(&mut tx, interval).await;
    finish(tx, r).await
}

async fn award_in(
    conn: &mut SqliteConnection,
    interval: &PresenceInterval<'_>,
) -> Result<PresenceOutcome> {
    let (start, end) = (interval.started_at, interval.ended_at);
    exact(start, "interval start")?;
    exact(end, "interval end")?;
    if start < 0 || end <= start {
        return Err(invalid("presence interval must be positive"));
    }
    let mut out = PresenceOutcome::default();

    // The interval must be exactly one interval of the rules in force at its
    // end, aligned to the clock, and the rules must not change inside it (it
    // would mix two prices). v1 review P1/T3.
    let (_, settings) = earning_settings_at(conn, end).await?;
    let size = exact_mul(settings.interval_minutes, 60_000, "interval length")?;
    if end - start != size || start % size != 0 || rules_changed(conn, start, end).await? {
        out.void = true;
        return Ok(out);
    }
    let minutes = settings.interval_minutes;
    let enabled = earning_enabled_throughout(conn, EarningKind::Qc, start, end).await?;

    for v in interval.viewers {
        let input = ViewerInput {
            twitch_user_id: v.twitch_user_id,
            login: v.login,
            display_name: v.display_name,
            is_follower: None,
        };
        let user = match upsert_viewer(conn, &input, end).await {
            Ok(id) => id,
            // Rejected before any write: skip this row, pay the others.
            Err(e) if e.code == ErrorCode::InvalidArgument => {
                out.ineligible += 1;
                continue;
            }
            Err(e) => return Err(e),
        };
        let event_id = format!("presence:{start}:{}", v.twitch_user_id);
        if recorded(conn, &event_id).await? {
            out.duplicates += 1;
            continue;
        }
        if !v.follower_in_both_samples
            || eligibility(conn, user, Purpose::Earn).await? != Verdict::Allowed
        {
            out.ineligible += 1;
            continue;
        }
        if overlaps(conn, user, start, end).await? {
            out.duplicates += 1;
            continue;
        }
        let tier = sub_tier(conn, user).await?;
        let category = tier.as_deref().unwrap_or("follower");
        sqlx::query(
            "INSERT INTO presence_intervals (event_id, user_id, category, started_at, ended_at, minutes, method) \
             VALUES (?, ?, ?, ?, ?, ?, 'chatters_snapshot')",
        )
        .bind(&event_id)
        .bind(user)
        .bind(category)
        .bind(start)
        .bind(end)
        .bind(minutes)
        .execute(&mut *conn)
        .await
        .map_err(db_err)?;
        if !enabled {
            out.paused += 1;
            continue;
        }
        let base = exact_mul(minutes, settings.qc_per_minute, "presence QC")?;
        let amount = exact_mul(
            base,
            presence_multiplier_bp(tier.as_deref(), interval.hype_train),
            "presence QC",
        )? / BP;
        if amount == 0 {
            continue;
        }
        let op = Op {
            event_id: &format!("{event_id}:g"),
            actor: "system",
            source: PRESENCE_SOURCE,
            reason: None,
            at: end,
        };
        if credit_qc(conn, user, amount, op).await? == Applied::Applied {
            out.credited += 1;
            out.qc = exact(out.qc + amount, "presence QC total")?;
        }
    }
    Ok(out)
}

async fn rules_changed(conn: &mut SqliteConnection, start: Millis, end: Millis) -> Result<bool> {
    let row: Option<i64> = sqlx::query_scalar(
        "SELECT 1 FROM reward_rules WHERE created_at > ? AND created_at <= ? LIMIT 1",
    )
    .bind(start)
    .bind(end)
    .fetch_optional(&mut *conn)
    .await
    .map_err(db_err)?;
    Ok(row.is_some())
}

async fn recorded(conn: &mut SqliteConnection, event_id: &str) -> Result<bool> {
    let row: Option<i64> =
        sqlx::query_scalar("SELECT 1 FROM presence_intervals WHERE event_id = ?")
            .bind(event_id)
            .fetch_optional(&mut *conn)
            .await
            .map_err(db_err)?;
    Ok(row.is_some())
}

/// v1: never two presence intervals that overlap for the same viewer, even
/// with different boundaries (the interval length changed between them).
async fn overlaps(
    conn: &mut SqliteConnection,
    user: UserId,
    start: Millis,
    end: Millis,
) -> Result<bool> {
    let row: Option<i64> = sqlx::query_scalar(
        "SELECT 1 FROM presence_intervals WHERE user_id = ? AND started_at < ? AND ended_at > ? LIMIT 1",
    )
    .bind(user)
    .bind(end)
    .bind(start)
    .fetch_optional(&mut *conn)
    .await
    .map_err(db_err)?;
    Ok(row.is_some())
}

/// Whether the viewer has an active subscription (any tier), as last
/// synced from Twitch.
pub async fn is_subscriber(conn: &mut SqliteConnection, user: UserId) -> Result<bool> {
    Ok(sub_tier(conn, user).await?.is_some())
}

pub async fn sub_tier(conn: &mut SqliteConnection, user: UserId) -> Result<Option<String>> {
    let tier: Option<Option<String>> =
        sqlx::query_scalar("SELECT tier FROM subscription_status WHERE user_id = ?")
            .bind(user)
            .fetch_optional(&mut *conn)
            .await
            .map_err(db_err)?;
    Ok(tier
        .flatten()
        .filter(|t| matches!(t.as_str(), "tier1" | "tier2" | "tier3")))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn multipliers_follow_the_adr() {
        assert_eq!(presence_multiplier_bp(None, false), 10_000);
        assert_eq!(presence_multiplier_bp(Some("tier1"), false), 20_000);
        assert_eq!(presence_multiplier_bp(Some("tier2"), false), 30_000);
        assert_eq!(presence_multiplier_bp(Some("tier3"), false), 40_000);
        assert_eq!(presence_multiplier_bp(Some("prime"), false), 10_000);
        assert_eq!(presence_multiplier_bp(None, true), 20_000);
        assert_eq!(presence_multiplier_bp(Some("tier3"), true), 80_000);
    }
}

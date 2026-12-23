//! Real QC settlement for Twitch EventSub monetization events (SQP-063, ADR-0023 §4):
//!
//! * **Bits / Cheers** (`award_cheer`): `bits * settings.qc_per_bit` (`suit.qcPerBit`
//!   in Settings -> ECON-02), anonymous cheers earn 0 QC.
//! * **Gift subscriptions** (`award_gift_sub`): `quantity * settings.qc_per_gift_sub
//!   * package.multiplierBp / 10_000` (`giftSubscriptions.baseQpPerGift` + `packages`
//!   from the active v1/SUIT reward rules at `at`), recorded idempotently in
//!   `gift_subscription_events` and credited to the purchaser; anonymous gifts earn 0 QC.
//! * **Own subscriptions & resubs** (`award_subscription`): one-off bonus from
//!   `subscriptions.eventBonusQp[tier]` (`tier1`, `tier2`, `tier3`) for own subs and
//!   resubs only; gifted recipients (`is_gift = true`) earn 0 QC.
//!
//! Every credit uses exact integer arithmetic, passes the QC earning switch at `at`,
//! passes the single eligibility gate (`Purpose::Earn`: blacklist, quarantine, follower),
//! and uses stable idempotency keys (`cheer:<id>`, `gift:<id>`, `sub:<id>`, `resub:<id>`).

use serde_json::Value;
use sqlx::SqliteConnection;
use suit_core::{Error, ErrorCode, MAX_EXACT, Millis, Result};

use crate::Applied;
use crate::db::{db_err, exact, exact_mul, finish, invalid, savepoint};
use crate::earning::parse_settings;
use crate::eligibility::{Purpose, Verdict, eligibility};
use crate::settings::{EarningKind, earning_enabled_at, ensure_rules};
use crate::viewers::{ViewerInput, upsert_viewer};
use crate::wallet::{Op, credit_qc};

const BP: i64 = 10_000;

/// Ledger source for cheer (bits) QC credits.
pub const CHEER_SOURCE: &str = "cheer";
/// Ledger source for gift subscription purchaser QC credits (v1 parity).
pub const GIFT_SUB_SOURCE: &str = "gift_subscription";
/// Ledger source for own subscription / resub bonus QC credits (v1 parity).
pub const SUBSCRIPTION_SOURCE: &str = "subscription";

/// Subscription tier matching v1/SUIT rules (`tier1`, `tier2`, `tier3`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum SubTier {
    Tier1,
    Tier2,
    Tier3,
}

impl SubTier {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Tier1 => "tier1",
            Self::Tier2 => "tier2",
            Self::Tier3 => "tier3",
        }
    }
}

/// Outcome of attempting to settle a Twitch EventSub reward.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum EventRewardOutcome {
    /// QC credited to the viewer's unified QC balance.
    Credited { qc: i64 },
    /// Already settled earlier for this exact `event_id`.
    Duplicate,
    /// QC earning switch was paused at `at` (legitimate pause; no credit).
    Paused,
    /// Viewer failed `Purpose::Earn` eligibility (blacklist, quarantine, or not a follower).
    Ineligible,
    /// Event carries no QC reward (anonymous sender, gifted recipient, or configured rate is 0).
    Ignored,
}

/// Input for a Twitch `channel.cheer` (bits) reward.
#[derive(Debug, Clone, Copy)]
pub struct CheerEvent<'a> {
    pub event_id: &'a str,
    pub sender: Option<ViewerInput<'a>>,
    pub bits: u32,
    pub at: Millis,
}

/// Input for a Twitch `channel.subscription.gift` purchaser reward.
#[derive(Debug, Clone, Copy)]
pub struct GiftSubEvent<'a> {
    pub event_id: &'a str,
    pub gifter: Option<ViewerInput<'a>>,
    pub tier: SubTier,
    pub quantity: u32,
    pub at: Millis,
}

/// Input for a Twitch `channel.subscribe` or `channel.subscription.message` reward.
#[derive(Debug, Clone, Copy)]
pub struct SubscriptionEvent<'a> {
    pub event_id: &'a str,
    pub viewer: ViewerInput<'a>,
    pub tier: SubTier,
    /// True when the viewer received the sub as a gift (no purchase bonus).
    pub is_gift: bool,
    /// True for `channel.subscription.message` (resub), false for initial subscribe.
    pub is_resub: bool,
    pub at: Millis,
}

async fn rules_json_at(conn: &mut SqliteConnection, at: Millis) -> Result<(i64, Value)> {
    ensure_rules(conn, at).await?;
    let row: Option<(i64, String)> = sqlx::query_as(
        "SELECT version, config_json FROM reward_rules WHERE created_at <= ? ORDER BY version DESC LIMIT 1",
    )
    .bind(at)
    .fetch_optional(&mut *conn)
    .await
    .map_err(db_err)?;
    let (version, json) = match row {
        Some(r) => r,
        None => sqlx::query_as(
            "SELECT version, config_json FROM reward_rules ORDER BY version ASC LIMIT 1",
        )
        .fetch_one(&mut *conn)
        .await
        .map_err(db_err)?,
    };
    let value =
        serde_json::from_str(&json).map_err(|_| Error::integrity("invalid reward rules"))?;
    Ok((version, value))
}

/// Largest gift-package multiplier (in basis points) with `size <= quantity` (v1 parity).
fn gift_multiplier_bp(config: &Value, quantity: i64) -> Result<i64> {
    let Some(packages) = config
        .pointer("/giftSubscriptions/packages")
        .and_then(Value::as_array)
    else {
        return Ok(BP);
    };
    if packages.is_empty() {
        return Ok(BP);
    }
    let mut parsed: Vec<(i64, i64)> = Vec::with_capacity(packages.len());
    for entry in packages {
        let size = entry
            .get("size")
            .and_then(Value::as_i64)
            .filter(|n| (1..=MAX_EXACT).contains(n))
            .ok_or_else(|| Error::integrity("invalid gift package size"))?;
        let bp = entry
            .get("multiplierBp")
            .and_then(Value::as_i64)
            .filter(|n| (1..=MAX_EXACT).contains(n))
            .ok_or_else(|| Error::integrity("invalid gift package multiplier"))?;
        parsed.push((size, bp));
    }
    parsed.sort_by_key(|(size, _)| *size);
    let mut chosen = parsed[0].1;
    for (size, bp) in parsed {
        if size <= quantity {
            chosen = bp;
        }
    }
    Ok(chosen)
}

/// Integer QC payout for a gift bundle using `baseQpPerGift` (`qcPerGiftSub`) and
/// the matching package tier multiplier (`floor(quantity * base * bp / 10_000)`).
pub fn gift_sub_qc(config: &Value, base_qc_per_gift: i64, quantity: i64) -> Result<i64> {
    exact(base_qc_per_gift, "qcPerGiftSub")?;
    exact(quantity, "gift quantity")?;
    if base_qc_per_gift < 0 || quantity <= 0 {
        return Err(invalid("gift quantity must be positive"));
    }
    if base_qc_per_gift == 0 {
        return Ok(0);
    }
    let bp = gift_multiplier_bp(config, quantity)?;
    let product = i128::from(quantity) * i128::from(base_qc_per_gift) * i128::from(bp);
    let qc = i64::try_from(product / i128::from(BP))
        .map_err(|_| Error::new(ErrorCode::OutOfRange, "gift sub QC exceeds exact range"))?;
    exact(qc, "gift sub QC")
}

fn sub_bonus_qc(config: &Value, tier: SubTier) -> Result<i64> {
    let key = tier.as_str();
    let Some(v) = config.pointer(&format!("/subscriptions/eventBonusQp/{key}")) else {
        return Ok(0);
    };
    v.as_i64()
        .filter(|n| (0..=MAX_EXACT).contains(n))
        .ok_or_else(|| Error::integrity("invalid subscription eventBonusQp"))
}

fn check_event_header(event_id: &str, at: Millis) -> Result<()> {
    if event_id.trim().is_empty() || at < 0 {
        return Err(invalid("invalid Twitch reward event"));
    }
    exact(at, "event time")?;
    Ok(())
}

/// Settles QC for a Twitch `channel.cheer` event using `settings.qc_per_bit`.
pub async fn award_cheer(
    conn: &mut SqliteConnection,
    event: &CheerEvent<'_>,
) -> Result<EventRewardOutcome> {
    check_event_header(event.event_id, event.at)?;
    let mut tx = savepoint(conn).await?;
    let r = award_cheer_in(&mut tx, event).await;
    finish(tx, r).await
}

async fn award_cheer_in(
    conn: &mut SqliteConnection,
    event: &CheerEvent<'_>,
) -> Result<EventRewardOutcome> {
    let Some(sender) = event.sender else {
        return Ok(EventRewardOutcome::Ignored);
    };
    if event.bits == 0 {
        return Ok(EventRewardOutcome::Ignored);
    }
    let (_, config) = rules_json_at(conn, event.at).await?;
    let settings = parse_settings(&config)?;
    let amount = exact_mul(i64::from(event.bits), settings.qc_per_bit, "cheer QC")?;
    if amount == 0 {
        return Ok(EventRewardOutcome::Ignored);
    }
    if !earning_enabled_at(conn, EarningKind::Qc, event.at).await? {
        return Ok(EventRewardOutcome::Paused);
    }
    let user = upsert_viewer(conn, &sender, event.at).await?;
    if eligibility(conn, user, Purpose::Earn).await? != Verdict::Allowed {
        return Ok(EventRewardOutcome::Ineligible);
    }
    let ledger_id = format!("cheer:{}", event.event_id);
    let op = Op {
        event_id: &ledger_id,
        actor: "system",
        source: CHEER_SOURCE,
        reason: None,
        at: event.at,
    };
    match credit_qc(conn, user, amount, op).await? {
        Applied::Applied => Ok(EventRewardOutcome::Credited { qc: amount }),
        Applied::Duplicate => Ok(EventRewardOutcome::Duplicate),
    }
}

/// Settles QC for a Twitch `channel.subscription.gift` event using
/// `settings.qc_per_gift_sub` (`giftSubscriptions.baseQpPerGift`) and package tiers.
/// Records the event idempotently in `gift_subscription_events` (v1 parity).
pub async fn award_gift_sub(
    conn: &mut SqliteConnection,
    event: &GiftSubEvent<'_>,
) -> Result<EventRewardOutcome> {
    check_event_header(event.event_id, event.at)?;
    if event.quantity == 0 {
        return Err(invalid("gift quantity must be positive"));
    }
    let mut tx = savepoint(conn).await?;
    let r = award_gift_sub_in(&mut tx, event).await;
    finish(tx, r).await
}

async fn award_gift_sub_in(
    conn: &mut SqliteConnection,
    event: &GiftSubEvent<'_>,
) -> Result<EventRewardOutcome> {
    let dup: Option<i64> =
        sqlx::query_scalar("SELECT id FROM gift_subscription_events WHERE event_id = ?")
            .bind(event.event_id)
            .fetch_optional(&mut *conn)
            .await
            .map_err(db_err)?;
    if dup.is_some() {
        return Ok(EventRewardOutcome::Duplicate);
    }
    let (rule_version, config) = rules_json_at(conn, event.at).await?;
    let settings = parse_settings(&config)?;
    let quantity = i64::from(event.quantity);
    let computed = gift_sub_qc(&config, settings.qc_per_gift_sub, quantity)?;

    let (gifter_id, is_anonymous, outcome, awarded) = match event.gifter {
        None => (None, 1_i64, EventRewardOutcome::Ignored, 0_i64),
        Some(gifter) => {
            let user = upsert_viewer(conn, &gifter, event.at).await?;
            if !earning_enabled_at(conn, EarningKind::Qc, event.at).await? {
                (Some(user), 0, EventRewardOutcome::Paused, 0)
            } else if eligibility(conn, user, Purpose::Earn).await? != Verdict::Allowed {
                (Some(user), 0, EventRewardOutcome::Ineligible, 0)
            } else if computed == 0 {
                (Some(user), 0, EventRewardOutcome::Ignored, 0)
            } else {
                (
                    Some(user),
                    0,
                    EventRewardOutcome::Credited { qc: computed },
                    computed,
                )
            }
        }
    };

    sqlx::query(
        "INSERT INTO gift_subscription_events \
         (event_id, gifter_user_id, is_anonymous, tier, quantity, loyalty_qp_awarded, rule_version, received_at) \
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    )
    .bind(event.event_id)
    .bind(gifter_id)
    .bind(is_anonymous)
    .bind(event.tier.as_str())
    .bind(quantity)
    .bind(awarded)
    .bind(rule_version)
    .bind(event.at)
    .execute(&mut *conn)
    .await
    .map_err(db_err)?;

    if let (Some(user), EventRewardOutcome::Credited { qc }) = (gifter_id, outcome) {
        let ledger_id = format!("gift:{}", event.event_id);
        let op = Op {
            event_id: &ledger_id,
            actor: "system",
            source: GIFT_SUB_SOURCE,
            reason: None,
            at: event.at,
        };
        if credit_qc(conn, user, qc, op).await? == Applied::Duplicate {
            return Ok(EventRewardOutcome::Duplicate);
        }
    }
    Ok(outcome)
}

/// Settles the one-off QC bonus for an own subscription or resub (`is_gift = false`).
/// Recipients of gifted subs (`is_gift = true`) never receive a purchase bonus.
pub async fn award_subscription(
    conn: &mut SqliteConnection,
    event: &SubscriptionEvent<'_>,
) -> Result<EventRewardOutcome> {
    check_event_header(event.event_id, event.at)?;
    let mut tx = savepoint(conn).await?;
    let r = award_subscription_in(&mut tx, event).await;
    finish(tx, r).await
}

async fn award_subscription_in(
    conn: &mut SqliteConnection,
    event: &SubscriptionEvent<'_>,
) -> Result<EventRewardOutcome> {
    if event.is_gift {
        return Ok(EventRewardOutcome::Ignored);
    }
    let (_, config) = rules_json_at(conn, event.at).await?;
    let amount = sub_bonus_qc(&config, event.tier)?;
    if amount == 0 {
        return Ok(EventRewardOutcome::Ignored);
    }
    if !earning_enabled_at(conn, EarningKind::Qc, event.at).await? {
        return Ok(EventRewardOutcome::Paused);
    }
    let user = upsert_viewer(conn, &event.viewer, event.at).await?;
    if eligibility(conn, user, Purpose::Earn).await? != Verdict::Allowed {
        return Ok(EventRewardOutcome::Ineligible);
    }
    let prefix = if event.is_resub { "resub" } else { "sub" };
    let ledger_id = format!("{prefix}:{}", event.event_id);
    let op = Op {
        event_id: &ledger_id,
        actor: "system",
        source: SUBSCRIPTION_SOURCE,
        reason: None,
        at: event.at,
    };
    match credit_qc(conn, user, amount, op).await? {
        Applied::Applied => Ok(EventRewardOutcome::Credited { qc: amount }),
        Applied::Duplicate => Ok(EventRewardOutcome::Duplicate),
    }
}

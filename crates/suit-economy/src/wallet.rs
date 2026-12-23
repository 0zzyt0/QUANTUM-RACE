//! QC and Ticket ledgers (ADR-0023 §4). Ports of v1 `recordQp`
//! (`packages/quantum-economy/src/ledger.ts`), `recordWalletMovement` and
//! `redeemWalletTickets` (`packages/ticket-engine/src`), with the SUIT
//! eligibility gate in front of every viewer-facing operation.
//!
//! Every function takes the caller's connection or transaction, so a game or
//! giveaway can compose several operations atomically. Each public operation
//! runs in its own savepoint: it is all-or-nothing on a plain connection, and
//! inside a caller's transaction nothing is final until the caller commits.

use serde::Serialize;
use serde_json::json;
use sqlx::SqliteConnection;
use suit_core::{Error, ErrorCode, Millis, Result};

use crate::audit::{AuditEntry, write_audit};
use crate::db::{db_err, exact, exact_mul, exact_sum, finish, invalid, require_reason, savepoint};
use crate::eligibility::{Purpose, eligibility, is_blacklisted};
use crate::settings::{
    EarningKind, active_rules, assert_earning_enabled, assert_wallet_enabled, rules_at_version,
};
use crate::{Applied, UserId};

/// v1 `MAX_TICKETS_PER_REQUEST`.
pub const MAX_TICKETS_PER_REQUEST: i64 = 1000;

/// Source of audited manual corrections by the streamer. They are not
/// earnings: allowed while earnings are paused and for any viewer.
pub const ADMIN_ADJUSTMENT: &str = "admin_adjustment";

/// Source of a returned minigame entry fee ([`refund_qc`] or [`refund_tickets`]).
/// Only a refund writes it: it is not an earning, so it passes neither the
/// earning switch nor the eligibility gate, and it does not count as
/// lifetime QC.
pub const MINIGAME_REFUND: &str = "minigame_refund";
/// Tickets entered into a monthly giveaway with `!registrar` (SQP-049).
pub const GIVEAWAY_ENTRY: &str = "suit_giveaway_entry";
/// Tickets returned when a monthly giveaway is cancelled. Written only by
/// [`refund_giveaway_tickets`].
pub const GIVEAWAY_REFUND: &str = "suit_giveaway_refund";

/// One ledger operation. `event_id` is the idempotency key: the IRC message id,
/// the EventSub message id, or a UUID for operator actions.
#[derive(Debug, Clone, Copy)]
pub struct Op<'a> {
    pub event_id: &'a str,
    pub actor: &'a str,
    pub source: &'a str,
    /// Required (3+ characters) for [`ADMIN_ADJUSTMENT`].
    pub reason: Option<&'a str>,
    pub at: Millis,
}

impl Op<'_> {
    fn check(&self) -> Result<()> {
        if self.event_id.trim().is_empty()
            || self.actor.trim().is_empty()
            || self.source.trim().is_empty()
            || self.at < 0
        {
            return Err(invalid("invalid wallet operation"));
        }
        exact(self.at, "operation time")?;
        Ok(())
    }

    fn is_admin(&self) -> bool {
        self.source == ADMIN_ADJUSTMENT
    }

    fn reject_refund_source(&self) -> Result<()> {
        if self.source == MINIGAME_REFUND || self.source == GIVEAWAY_REFUND {
            return Err(invalid("use a dedicated refund operation"));
        }
        Ok(())
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Bucket {
    Giveaway,
    Loyalty,
}

impl Bucket {
    fn kind(self) -> &'static str {
        match self {
            Bucket::Giveaway => "giveaway",
            Bucket::Loyalty => "loyalty",
        }
    }
}

/// A viewer's balances. QC is the unified v1 QP; Tickets are the permanent wallet.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Wallet {
    pub qc: i64,
    pub giveaway_qc: i64,
    pub loyalty_qc: i64,
    /// Every QC ever credited, spent or not.
    pub lifetime_qc: i64,
    pub tickets: i64,
}

#[derive(Debug, Clone, Copy, Default)]
struct QcBalance {
    giveaway: i64,
    loyalty: i64,
    lifetime_giveaway: i64,
    lifetime_loyalty: i64,
}

async fn qc_balance(conn: &mut SqliteConnection, user: UserId) -> Result<QcBalance> {
    let row: Option<(i64, i64, i64, i64)> = sqlx::query_as(
        "SELECT giveaway_qp, loyalty_qp, lifetime_giveaway_qp, lifetime_loyalty_qp \
         FROM quantum_balances WHERE user_id = ?",
    )
    .bind(user)
    .fetch_optional(&mut *conn)
    .await
    .map_err(db_err)?;
    Ok(row
        .map(|(g, l, lg, ll)| QcBalance {
            giveaway: g,
            loyalty: l,
            lifetime_giveaway: lg,
            lifetime_loyalty: ll,
        })
        .unwrap_or_default())
}

/// v1 `getWalletBalance`: always read from the ledger.
pub async fn ticket_balance(conn: &mut SqliteConnection, user: UserId) -> Result<i64> {
    let rows: Vec<i64> =
        sqlx::query_scalar("SELECT amount FROM ticket_wallet_transactions WHERE user_id = ?")
            .bind(user)
            .fetch_all(&mut *conn)
            .await
            .map_err(db_err)?;
    for r in &rows {
        exact(*r, "wallet movement")?;
    }
    let balance = exact_sum(&rows, "wallet balance")?;
    if balance < 0 {
        return Err(Error::integrity("negative wallet balance"));
    }
    Ok(balance)
}

pub async fn balances(conn: &mut SqliteConnection, user: UserId) -> Result<Wallet> {
    let q = qc_balance(conn, user).await?;
    Ok(Wallet {
        qc: exact_sum(&[q.giveaway, q.loyalty], "combined QC")?,
        giveaway_qc: q.giveaway,
        loyalty_qc: q.loyalty,
        lifetime_qc: exact_sum(&[q.lifetime_giveaway, q.lifetime_loyalty], "lifetime QC")?,
        tickets: ticket_balance(conn, user).await?,
    })
}

struct QcEntry<'a> {
    event_id: String,
    user: UserId,
    bucket: Bucket,
    amount: i64,
    source: &'a str,
    rule_version: i64,
    actor: &'a str,
    reason: Option<&'a str>,
    at: Millis,
}

/// v1 `recordQp`: append one QC transaction and update the cached balance.
async fn record_qc(conn: &mut SqliteConnection, e: &QcEntry<'_>) -> Result<Applied> {
    exact(e.amount, "amount")?;
    if e.amount == 0 {
        return Err(invalid("amount must be non-zero"));
    }
    let stored: Option<(i64, String, i64, String, String, Option<String>)> = sqlx::query_as(
        "SELECT user_id, kind, amount, source, actor, reason FROM quantum_transactions WHERE event_id = ?",
    )
    .bind(&e.event_id)
    .fetch_optional(&mut *conn)
    .await
    .map_err(db_err)?;
    if let Some((user, kind, amount, source, actor, reason)) = stored {
        let same = user == e.user
            && kind == e.bucket.kind()
            && amount == e.amount
            && source == e.source
            && actor == e.actor
            && reason.as_deref() == e.reason;
        if !same {
            return Err(Error::new(
                ErrorCode::Conflict,
                "QC event id reused for a different transaction",
            ));
        }
        return Ok(Applied::Duplicate);
    }
    let refund = e.source == MINIGAME_REFUND;
    if e.amount > 0 && e.source != ADMIN_ADJUSTMENT && !refund {
        if is_blacklisted(conn, e.user).await? {
            return Err(Error::new(ErrorCode::EarningPaused, "viewer is blocked"));
        }
        assert_earning_enabled(conn, EarningKind::Qc, e.at).await?;
    }
    let bal = qc_balance(conn, e.user).await?;
    let (current, other, lifetime, other_lifetime) = match e.bucket {
        Bucket::Giveaway => (
            bal.giveaway,
            bal.loyalty,
            bal.lifetime_giveaway,
            bal.lifetime_loyalty,
        ),
        Bucket::Loyalty => (
            bal.loyalty,
            bal.giveaway,
            bal.lifetime_loyalty,
            bal.lifetime_giveaway,
        ),
    };
    let next = exact_sum(&[current, e.amount], "balance")?;
    if e.amount > 0 {
        // SUIT always runs unified QC, so the combined balance must stay exact.
        exact_sum(&[next, other], "combined QC")?;
    }
    // A refund returns spent QC: it was already counted when first earned.
    let credit = if refund { 0 } else { e.amount.max(0) };
    let next_lifetime = exact_sum(&[lifetime, credit], "lifetime total")?;
    // `balances` reports the combined lifetime, so it must stay exact too.
    exact_sum(&[next_lifetime, other_lifetime], "lifetime QC")?;
    if next < 0 {
        return Err(
            Error::new(ErrorCode::InsufficientQp, "balance would become negative").with_details(
                json!({ "kind": e.bucket.kind(), "balance": current, "requested": -e.amount }),
            ),
        );
    }
    sqlx::query(
        "INSERT INTO quantum_transactions (event_id, user_id, kind, amount, source, rule_version, reason, actor, created_at) \
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
    )
    .bind(&e.event_id)
    .bind(e.user)
    .bind(e.bucket.kind())
    .bind(e.amount)
    .bind(e.source)
    .bind(e.rule_version)
    .bind(e.reason)
    .bind(e.actor)
    .bind(e.at)
    .execute(&mut *conn)
    .await
    .map_err(db_err)?;
    let sql = match e.bucket {
        Bucket::Giveaway => {
            "INSERT INTO quantum_balances (user_id, giveaway_qp, loyalty_qp, lifetime_giveaway_qp, lifetime_loyalty_qp, updated_at) \
             VALUES (?1, ?2, 0, ?3, 0, ?5) \
             ON CONFLICT(user_id) DO UPDATE SET giveaway_qp = ?2, lifetime_giveaway_qp = ?4, updated_at = ?5"
        }
        Bucket::Loyalty => {
            "INSERT INTO quantum_balances (user_id, giveaway_qp, loyalty_qp, lifetime_giveaway_qp, lifetime_loyalty_qp, updated_at) \
             VALUES (?1, 0, ?2, 0, ?3, ?5) \
             ON CONFLICT(user_id) DO UPDATE SET loyalty_qp = ?2, lifetime_loyalty_qp = ?4, updated_at = ?5"
        }
    };
    sqlx::query(sql)
        .bind(e.user)
        .bind(next)
        .bind(credit)
        .bind(next_lifetime)
        .bind(e.at)
        .execute(&mut *conn)
        .await
        .map_err(db_err)?;
    // SQP-072: every QC movement with its cause and resulting balance.
    tracing::info!(
        target: "suit::economy",
        viewer_row = e.user,
        currency = "QC",
        bucket = e.bucket.kind(),
        amount = e.amount,
        balance = next,
        source = e.source,
        reason = e.reason.unwrap_or_default(),
        actor = e.actor,
        event_id = %e.event_id,
        "QC movement"
    );
    Ok(Applied::Applied)
}

async fn audit_admin_qc(conn: &mut SqliteConnection, e: &QcEntry<'_>, reason: &str) -> Result<()> {
    let target = e.user.to_string();
    write_audit(
        conn,
        &AuditEntry {
            action: "qp.manual_adjustment",
            actor: e.actor,
            target_type: Some("user"),
            target_id: Some(&target),
            payload: json!({
                "kind": e.bucket.kind(),
                "amount": e.amount,
                "reason": reason,
                "eventId": e.event_id,
            }),
            at: e.at,
        },
    )
    .await?;
    Ok(())
}

fn check_amount(amount: i64, what: &str) -> Result<()> {
    exact(amount, what)?;
    if amount <= 0 {
        return Err(invalid(format!("{what} must be positive")));
    }
    Ok(())
}

/// Credits QC to the giveaway bucket. Earnings pass the eligibility gate and
/// the QC earning switch; [`ADMIN_ADJUSTMENT`] needs a reason and is audited.
pub async fn credit_qc(
    conn: &mut SqliteConnection,
    user: UserId,
    amount: i64,
    op: Op<'_>,
) -> Result<Applied> {
    let mut tx = savepoint(conn).await?;
    let r = credit_qc_in(&mut tx, user, amount, op).await;
    finish(tx, r).await
}

async fn credit_qc_in(
    conn: &mut SqliteConnection,
    user: UserId,
    amount: i64,
    op: Op<'_>,
) -> Result<Applied> {
    op.check()?;
    op.reject_refund_source()?;
    check_amount(amount, "QC amount")?;
    let reason = if op.is_admin() {
        Some(require_reason(op.reason)?)
    } else {
        None
    };
    let rules = active_rules(conn, op.at).await?;
    let entry = QcEntry {
        event_id: op.event_id.to_owned(),
        user,
        bucket: Bucket::Giveaway,
        amount,
        source: op.source,
        rule_version: rules.version,
        actor: op.actor,
        reason: reason.as_deref().or(op.reason),
        at: op.at,
    };
    let dup: Option<i64> =
        sqlx::query_scalar("SELECT 1 FROM quantum_transactions WHERE event_id = ?")
            .bind(op.event_id)
            .fetch_optional(&mut *conn)
            .await
            .map_err(db_err)?;
    if dup.is_none() && !op.is_admin() {
        eligibility(conn, user, Purpose::Earn).await?.require()?;
    }
    let applied = record_qc(conn, &entry).await?;
    if let (Applied::Applied, Some(r)) = (applied, &reason) {
        audit_admin_qc(conn, &entry, r).await?;
    }
    Ok(applied)
}

/// Rows already written for a split debit, checked for a consistent replay.
async fn split_replay(
    conn: &mut SqliteConnection,
    keys: [&str; 2],
    user: UserId,
    total: i64,
    source: &str,
    actor: &str,
    reason: Option<&str>,
) -> Result<bool> {
    let rows: Vec<(String, i64, i64, String, String, Option<String>)> = sqlx::query_as(
        "SELECT event_id, user_id, amount, source, actor, reason FROM quantum_transactions WHERE event_id IN (?, ?)",
    )
    .bind(keys[0])
    .bind(keys[1])
    .fetch_all(&mut *conn)
    .await
    .map_err(db_err)?;
    if rows.is_empty() {
        return Ok(false);
    }
    let amounts: Vec<i64> = rows.iter().map(|r| r.2).collect();
    let consistent = rows.iter().all(|(_, u, a, s, ac, r)| {
        *u == user && *a < 0 && s == source && ac == actor && r.as_deref() == reason
    }) && exact_sum(&amounts, "debit replay")? == -total;
    if consistent {
        Ok(true)
    } else {
        Err(Error::new(ErrorCode::Conflict, "QC event id reused"))
    }
}

/// Debits QC, giveaway bucket first, then loyalty (QR-064). The two ledger rows
/// use the keys `<event_id>:g` and `<event_id>:l`, as in v1.
pub async fn debit_qc(
    conn: &mut SqliteConnection,
    user: UserId,
    amount: i64,
    op: Op<'_>,
) -> Result<Applied> {
    let mut tx = savepoint(conn).await?;
    let r = debit_qc_in(&mut tx, user, amount, op).await;
    finish(tx, r).await
}

async fn debit_qc_in(
    conn: &mut SqliteConnection,
    user: UserId,
    amount: i64,
    op: Op<'_>,
) -> Result<Applied> {
    op.check()?;
    op.reject_refund_source()?;
    check_amount(amount, "QC amount")?;
    let reason = if op.is_admin() {
        Some(require_reason(op.reason)?)
    } else {
        None
    };
    let g_key = format!("{}:g", op.event_id);
    let l_key = format!("{}:l", op.event_id);
    // The legs store the normalized reason for adjustments, as `spend_qc` writes them.
    let stored_reason = reason.as_deref().or(op.reason);
    if split_replay(
        conn,
        [&g_key, &l_key],
        user,
        amount,
        op.source,
        op.actor,
        stored_reason,
    )
    .await?
    {
        return Ok(Applied::Duplicate);
    }
    if !op.is_admin() {
        eligibility(conn, user, Purpose::Spend).await?.require()?;
    }
    let rules = active_rules(conn, op.at).await?;
    spend_qc(
        conn,
        user,
        amount,
        op,
        rules.version,
        [g_key, l_key],
        reason.as_deref(),
    )
    .await?;
    Ok(Applied::Applied)
}

/// Returns an entry fee taken by [`debit_qc`] under `charge_event_id`: each
/// bucket gets back exactly what it gave, under `<op.event_id>:g` and
/// `<op.event_id>:l`. `op.source` must be [`MINIGAME_REFUND`].
///
/// A refund is the viewer's own QC coming back, so it is allowed while
/// earnings are paused and for a quarantined or blocked viewer. A charge is
/// refunded at most once: a replay with the same `op` is a duplicate, and
/// another refund event for the same charge is a conflict.
pub async fn refund_qc(
    conn: &mut SqliteConnection,
    user: UserId,
    charge_event_id: &str,
    op: Op<'_>,
) -> Result<Applied> {
    let mut tx = savepoint(conn).await?;
    let r = refund_qc_in(&mut tx, user, charge_event_id, op).await;
    finish(tx, r).await
}

async fn refund_qc_in(
    conn: &mut SqliteConnection,
    user: UserId,
    charge_event_id: &str,
    op: Op<'_>,
) -> Result<Applied> {
    op.check()?;
    if op.source != MINIGAME_REFUND || charge_event_id.trim().is_empty() || op.reason.is_some() {
        return Err(invalid("invalid refund"));
    }
    let legs: Vec<(String, i64, String, i64)> = sqlx::query_as(
        "SELECT event_id, user_id, kind, amount FROM quantum_transactions WHERE event_id IN (?, ?)",
    )
    .bind(format!("{charge_event_id}:g"))
    .bind(format!("{charge_event_id}:l"))
    .fetch_all(&mut *conn)
    .await
    .map_err(db_err)?;
    if legs.is_empty() {
        return Err(Error::new(ErrorCode::NotFound, "no such charge"));
    }
    if legs.iter().any(|(_, u, _, a)| *u != user || *a >= 0) {
        return Err(Error::new(
            ErrorCode::Conflict,
            "not a charge of this viewer",
        ));
    }
    let g_key = format!("{}:g", op.event_id);
    let l_key = format!("{}:l", op.event_id);
    let other: Option<String> = sqlx::query_scalar(
        "SELECT event_id FROM quantum_transactions \
         WHERE source = ? AND reason = ? AND event_id NOT IN (?, ?) LIMIT 1",
    )
    .bind(MINIGAME_REFUND)
    .bind(charge_event_id)
    .bind(&g_key)
    .bind(&l_key)
    .fetch_optional(&mut *conn)
    .await
    .map_err(db_err)?;
    if other.is_some() {
        return Err(Error::new(ErrorCode::Conflict, "charge already refunded"));
    }
    let rules = active_rules(conn, op.at).await?;
    let mut applied = Vec::new();
    for (_, _, kind, amount) in &legs {
        let (bucket, key) = match kind.as_str() {
            "giveaway" => (Bucket::Giveaway, &g_key),
            "loyalty" => (Bucket::Loyalty, &l_key),
            _ => return Err(Error::integrity("unknown QC bucket")),
        };
        let entry = QcEntry {
            event_id: key.clone(),
            user,
            bucket,
            amount: -amount,
            source: MINIGAME_REFUND,
            rule_version: rules.version,
            actor: op.actor,
            reason: Some(charge_event_id),
            at: op.at,
        };
        applied.push(record_qc(conn, &entry).await?);
    }
    match (
        applied.iter().all(|a| *a == Applied::Duplicate),
        applied.iter().all(|a| *a == Applied::Applied),
    ) {
        (true, _) => Ok(Applied::Duplicate),
        (_, true) => Ok(Applied::Applied),
        _ => Err(Error::integrity("refund half recorded")),
    }
}

/// Writes both bucket debits for `cost` (giveaway first). Returns QC spent per bucket.
async fn spend_qc(
    conn: &mut SqliteConnection,
    user: UserId,
    cost: i64,
    op: Op<'_>,
    rule_version: i64,
    keys: [String; 2],
    admin_reason: Option<&str>,
) -> Result<(i64, i64)> {
    let bal = qc_balance(conn, user).await?;
    let available = exact_sum(&[bal.giveaway, bal.loyalty], "combined QC")?;
    if available < cost {
        return Err(Error::new(ErrorCode::InsufficientQp, "not enough QC")
            .with_details(json!({ "balance": available, "requested": cost })));
    }
    let g_spent = bal.giveaway.min(cost);
    let l_spent = cost - g_spent;
    let [g_key, l_key] = keys;
    for (bucket, spent, key) in [
        (Bucket::Giveaway, g_spent, g_key),
        (Bucket::Loyalty, l_spent, l_key),
    ] {
        if spent == 0 {
            continue;
        }
        let entry = QcEntry {
            event_id: key,
            user,
            bucket,
            amount: -spent,
            source: op.source,
            rule_version,
            actor: op.actor,
            reason: admin_reason.or(op.reason),
            at: op.at,
        };
        if record_qc(conn, &entry).await? != Applied::Applied {
            return Err(Error::integrity("QC debit already recorded"));
        }
        if let Some(r) = admin_reason {
            audit_admin_qc(conn, &entry, r).await?;
        }
    }
    Ok((g_spent, l_spent))
}

struct Movement<'a> {
    event_id: String,
    user: UserId,
    amount: i64,
    source: &'a str,
    reference: Option<&'a str>,
    actor: &'a str,
    at: Millis,
}

/// v1 `recordWalletMovement`: ledger row plus audit entry, idempotent by event id.
async fn record_movement(conn: &mut SqliteConnection, m: &Movement<'_>) -> Result<(Applied, i64)> {
    exact(m.user, "user id")?;
    exact(m.amount, "wallet amount")?;
    exact(m.at, "wallet time")?;
    if m.user <= 0
        || m.amount == 0
        || m.at < 0
        || m.event_id.trim().is_empty()
        || m.source.trim().is_empty()
        || m.actor.trim().is_empty()
    {
        return Err(invalid("invalid wallet movement"));
    }
    let reference = m.reference.map(str::trim).filter(|r| !r.is_empty());
    let existing: Option<(i64, i64, String, Option<String>, String)> = sqlx::query_as(
        "SELECT user_id, amount, source, reference, actor FROM ticket_wallet_transactions WHERE event_id = ?",
    )
    .bind(&m.event_id)
    .fetch_optional(&mut *conn)
    .await
    .map_err(db_err)?;
    if let Some((u, a, s, r, ac)) = existing {
        let r = r.as_deref().map(str::trim).filter(|r| !r.is_empty());
        if u != m.user || a != m.amount || s != m.source || r != reference || ac != m.actor {
            return Err(Error::new(
                ErrorCode::Conflict,
                "wallet event id reused for a different movement",
            ));
        }
        return Ok((Applied::Duplicate, ticket_balance(conn, m.user).await?));
    }
    let balance = exact_sum(
        &[ticket_balance(conn, m.user).await?, m.amount],
        "wallet balance",
    )?;
    if balance < 0 {
        return Err(Error::new(
            ErrorCode::NegativeBalance,
            "insufficient wallet tickets",
        ));
    }
    if m.amount > 0 && m.source != "participation" {
        // Keep room for a full refund of tickets reserved in open giveaways.
        let held: i64 = sqlx::query_scalar(
            "SELECT COALESCE(SUM(t.amount), 0) FROM ticket_transactions t \
             JOIN giveaway_seasons s ON t.season_id = s.id \
             WHERE t.user_id = ? AND t.source = 'wallet_participation' \
             AND s.state IN ('OPEN', 'ENTRIES_LOCKED', 'DRAW_COMMITTED')",
        )
        .bind(m.user)
        .fetch_one(&mut *conn)
        .await
        .map_err(db_err)?;
        exact_sum(&[balance, held], "wallet including refundable reservations")?;
    }
    sqlx::query(
        "INSERT INTO ticket_wallet_transactions (event_id, user_id, amount, source, reference, actor, created_at) \
         VALUES (?, ?, ?, ?, ?, ?, ?)",
    )
    .bind(&m.event_id)
    .bind(m.user)
    .bind(m.amount)
    .bind(m.source)
    .bind(reference)
    .bind(m.actor)
    .bind(m.at)
    .execute(&mut *conn)
    .await
    .map_err(db_err)?;
    let target = m.user.to_string();
    write_audit(
        conn,
        &AuditEntry {
            action: "wallet.movement",
            actor: m.actor,
            target_type: Some("user"),
            target_id: Some(&target),
            payload: json!({
                "eventId": m.event_id,
                "amount": m.amount,
                "source": m.source,
                "reference": reference,
                "balance": balance,
            }),
            at: m.at,
        },
    )
    .await?;
    Ok((Applied::Applied, balance))
}

async fn wallet_event_exists(conn: &mut SqliteConnection, event_id: &str) -> Result<bool> {
    let row: Option<i64> =
        sqlx::query_scalar("SELECT 1 FROM ticket_wallet_transactions WHERE event_id = ?")
            .bind(event_id)
            .fetch_optional(&mut *conn)
            .await
            .map_err(db_err)?;
    Ok(row.is_some())
}

/// Credits Tickets. Earnings pass the eligibility gate and the Ticket earning
/// switch; [`ADMIN_ADJUSTMENT`] needs a reason.
pub async fn credit_tickets(
    conn: &mut SqliteConnection,
    user: UserId,
    tickets: i64,
    op: Op<'_>,
) -> Result<Applied> {
    check_amount(tickets, "ticket amount")?;
    let mut tx = savepoint(conn).await?;
    let r = move_tickets(&mut tx, user, tickets, op).await;
    finish(tx, r).await
}

/// Debits Tickets (eligibility: spend).
pub async fn debit_tickets(
    conn: &mut SqliteConnection,
    user: UserId,
    tickets: i64,
    op: Op<'_>,
) -> Result<Applied> {
    check_amount(tickets, "ticket amount")?;
    let mut tx = savepoint(conn).await?;
    let r = move_tickets(&mut tx, user, -tickets, op).await;
    finish(tx, r).await
}

async fn move_tickets(
    conn: &mut SqliteConnection,
    user: UserId,
    amount: i64,
    op: Op<'_>,
) -> Result<Applied> {
    op.check()?;
    op.reject_refund_source()?;
    // Callers pass a checked positive count, negated for a debit.
    exact(amount, "ticket amount")?;
    if amount == 0 {
        return Err(invalid("ticket amount must be non-zero"));
    }
    assert_wallet_enabled(conn).await?;
    if op.is_admin() {
        require_reason(op.reason)?;
    } else if !wallet_event_exists(conn, op.event_id).await? {
        let purpose = if amount > 0 {
            Purpose::Earn
        } else {
            Purpose::Spend
        };
        eligibility(conn, user, purpose).await?.require()?;
        if amount > 0 {
            assert_earning_enabled(conn, EarningKind::Tickets, op.at).await?;
        }
    }
    let m = Movement {
        event_id: op.event_id.to_owned(),
        user,
        amount,
        source: op.source,
        reference: op.reason,
        actor: op.actor,
        at: op.at,
    };
    Ok(record_movement(conn, &m).await?.0)
}

/// Return a minigame fee even if the viewer is now blocked or earning is off.
/// The original debit fixes the owner, amount and unique reversal key.
pub async fn refund_tickets(
    conn: &mut SqliteConnection,
    user: UserId,
    charge: &str,
    at: Millis,
) -> Result<Applied> {
    let mut tx = savepoint(conn).await?;
    let result = async {
        let amount: i64 = sqlx::query_scalar(
            "SELECT -amount FROM ticket_wallet_transactions WHERE event_id = ? AND user_id = ? AND source = 'minigame_fee' AND amount < 0"
        ).bind(charge).bind(user).fetch_optional(&mut *tx).await.map_err(db_err)?
         .ok_or_else(|| Error::new(ErrorCode::Conflict, "no matching ticket entry fee"))?;
        let movement = Movement {
            event_id: format!("refund:{charge}"), user, amount, source: MINIGAME_REFUND,
            reference: Some(charge), actor: "system", at,
        };
        Ok(record_movement(&mut tx, &movement).await?.0)
    }.await;
    finish(tx, result).await
}

/// Return the Tickets of one monthly-giveaway entry when the giveaway is
/// cancelled, even if the viewer is now blocked or earning is off. The
/// original debit (`charge`, source [`GIVEAWAY_ENTRY`]) fixes the owner and
/// the amount; the refund id is `refund:<charge>`, so it happens once.
pub async fn refund_giveaway_tickets(
    conn: &mut SqliteConnection,
    user: UserId,
    charge: &str,
    at: Millis,
) -> Result<Applied> {
    let mut tx = savepoint(conn).await?;
    let result = async {
        let amount: i64 = sqlx::query_scalar(
            "SELECT -amount FROM ticket_wallet_transactions WHERE event_id = ? AND user_id = ? AND source = ? AND amount < 0",
        )
        .bind(charge)
        .bind(user)
        .bind(GIVEAWAY_ENTRY)
        .fetch_optional(&mut *tx)
        .await
        .map_err(db_err)?
        .ok_or_else(|| Error::new(ErrorCode::Conflict, "no matching giveaway ticket entry"))?;
        let movement = Movement {
            event_id: format!("refund:{charge}"),
            user,
            amount,
            source: GIVEAWAY_REFUND,
            reference: Some(charge),
            actor: "system",
            at,
        };
        Ok(record_movement(&mut tx, &movement).await?.0)
    }
    .await;
    finish(tx, result).await
}

/// Result of `!canjear`.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Conversion {
    pub applied: Applied,
    pub tickets: i64,
    pub qc_spent: i64,
    pub ticket_balance: i64,
    pub qc_balance: i64,
}

/// v1 legacy `redeem:<id>:g|l` rows in the season ledger, from before the wallet.
async fn legacy_redemption_exists(
    conn: &mut SqliteConnection,
    event_id: &str,
    user: UserId,
    count: i64,
    actor: &str,
) -> Result<bool> {
    let g = format!("redeem:{event_id}:g");
    let l = format!("redeem:{event_id}:l");
    let rows: Vec<(String, i64, String, i64, Option<i64>, String)> = sqlx::query_as(
        "SELECT event_id, user_id, actor, amount, season_id, source FROM ticket_transactions WHERE event_id IN (?, ?)",
    )
    .bind(&g)
    .bind(&l)
    .fetch_all(&mut *conn)
    .await
    .map_err(db_err)?;
    let Some(first) = rows.first() else {
        return Ok(false);
    };
    let season = first.4;
    let consistent = rows.iter().all(|(e, u, ac, a, s, src)| {
        let expected = if *e == g {
            "redeem_giveaway_qp"
        } else {
            "redeem_loyalty_qp"
        };
        *u == user && ac == actor && *s == season && *a > 0 && src == expected
    });
    let amounts: Vec<i64> = rows.iter().map(|r| r.3).collect();
    if !consistent || exact_sum(&amounts, "legacy redemption")? != count {
        return Err(Error::new(
            ErrorCode::Conflict,
            "legacy redemption event reused",
        ));
    }
    Ok(true)
}

/// The QC debits `redeem:<id>:g|l` of a redemption: total QC paid and the rule
/// version priced at. Rows under those keys must all belong to this request.
async fn redemption_qc_legs(
    conn: &mut SqliteConnection,
    event_id: &str,
    user: UserId,
    actor: &str,
) -> Result<Option<(i64, i64)>> {
    let g = format!("redeem:{event_id}:g");
    let l = format!("redeem:{event_id}:l");
    let rows: Vec<(String, i64, String, i64, String, String, i64)> = sqlx::query_as(
        "SELECT event_id, user_id, kind, amount, source, actor, rule_version \
         FROM quantum_transactions WHERE event_id IN (?, ?)",
    )
    .bind(&g)
    .bind(&l)
    .fetch_all(&mut *conn)
    .await
    .map_err(db_err)?;
    let Some(first) = rows.first() else {
        return Ok(None);
    };
    let version = first.6;
    let consistent = rows.iter().all(|(e, u, k, a, src, ac, v)| {
        let kind = if *e == g { "giveaway" } else { "loyalty" };
        *u == user
            && k == kind
            && *a < 0
            && src == "ticket_redemption"
            && ac == actor
            && *v == version
    });
    if !consistent {
        return Err(Error::new(
            ErrorCode::Conflict,
            "redemption QC event reused",
        ));
    }
    let amounts: Vec<i64> = rows.iter().map(|r| r.3).collect();
    let paid = exact_sum(&amounts, "redemption cost")?;
    Ok(Some((-paid, version)))
}

/// `!canjear N`: converts QC into N wallet Tickets at the active price
/// (default 1 Ticket = 1000 QC). Both QC debits and the Ticket credit are
/// written together; replaying `event_id` returns `Duplicate` and changes
/// nothing (v1 `redeemWalletTickets`, same ledger keys).
pub async fn convert_qc_to_tickets(
    conn: &mut SqliteConnection,
    user: UserId,
    tickets: i64,
    event_id: &str,
    actor: &str,
    at: Millis,
) -> Result<Conversion> {
    let mut tx = savepoint(conn).await?;
    let r = convert_qc_to_tickets_in(&mut tx, user, tickets, event_id, actor, at).await;
    finish(tx, r).await
}

async fn convert_qc_to_tickets_in(
    conn: &mut SqliteConnection,
    user: UserId,
    tickets: i64,
    event_id: &str,
    actor: &str,
    at: Millis,
) -> Result<Conversion> {
    assert_wallet_enabled(conn).await?;
    let rules = active_rules(conn, at).await?;
    if !rules.unified {
        return Err(Error::new(
            ErrorCode::InvalidStateTransition,
            "wallet redemption requires unified QP",
        ));
    }
    if !(1..=MAX_TICKETS_PER_REQUEST).contains(&tickets)
        || event_id.trim().is_empty()
        || actor.trim().is_empty()
        || at < 0
    {
        return Err(invalid("invalid wallet redemption"));
    }
    let wallet_key = format!("wallet:redeem:{event_id}");
    let existing: Option<(i64, i64, String, String, Option<String>)> = sqlx::query_as(
        "SELECT user_id, amount, actor, source, reference FROM ticket_wallet_transactions WHERE event_id = ?",
    )
    .bind(&wallet_key)
    .fetch_optional(&mut *conn)
    .await
    .map_err(db_err)?;
    let legacy = legacy_redemption_exists(conn, event_id, user, tickets, actor).await?;
    if existing.is_some() && legacy {
        return Err(Error::integrity("redemption exists in both ticket ledgers"));
    }
    let legs = redemption_qc_legs(conn, event_id, user, actor).await?;
    if existing.is_some() || legacy {
        if let Some(row) = &existing {
            let expected = (
                user,
                tickets,
                actor.to_owned(),
                "redeem_qp".to_owned(),
                Some(event_id.to_owned()),
            );
            if *row != expected {
                return Err(Error::new(
                    ErrorCode::Conflict,
                    "wallet redemption event reused",
                ));
            }
        }
        // A recorded redemption must have paid for its Tickets.
        let Some((paid, rule_version)) = legs else {
            return Err(Error::integrity("redemption has no QC debits"));
        };
        if existing.is_some() {
            let rate = rules_at_version(conn, rule_version).await?.qc_per_ticket;
            if paid != exact_mul(tickets, rate, "ticket cost")? {
                return Err(Error::integrity(
                    "redemption QC debits do not match its price",
                ));
            }
        }
        let w = balances(conn, user).await?;
        return Ok(Conversion {
            applied: Applied::Duplicate,
            tickets: 0,
            qc_spent: 0,
            ticket_balance: w.tickets,
            qc_balance: w.qc,
        });
    }
    if legs.is_some() {
        return Err(Error::new(
            ErrorCode::Conflict,
            "QC redemption debits exist without a Ticket credit",
        ));
    }
    eligibility(conn, user, Purpose::Spend).await?.require()?;
    assert_earning_enabled(conn, EarningKind::Tickets, at).await?;
    let cost = exact_mul(tickets, rules.qc_per_ticket, "ticket cost")?;
    let op = Op {
        event_id,
        actor,
        source: "ticket_redemption",
        reason: None,
        at,
    };
    spend_qc(
        conn,
        user,
        cost,
        op,
        rules.version,
        [
            format!("redeem:{event_id}:g"),
            format!("redeem:{event_id}:l"),
        ],
        None,
    )
    .await?;
    let (_, ticket_balance) = record_movement(
        conn,
        &Movement {
            event_id: wallet_key,
            user,
            amount: tickets,
            source: "redeem_qp",
            reference: Some(event_id),
            actor,
            at,
        },
    )
    .await?;
    let w = balances(conn, user).await?;
    Ok(Conversion {
        applied: Applied::Applied,
        tickets,
        qc_spent: cost,
        ticket_balance,
        qc_balance: w.qc,
    })
}

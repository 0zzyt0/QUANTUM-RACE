//! Balance administration by the streamer (SQP-062): audited manual
//! adjustments of QC and Tickets, and balance resets (v1
//! `resetViewerBalances`). Every change is an append-only ledger row with an
//! audit entry; nothing is ever deleted.

use serde::Serialize;
use serde_json::json;
use sqlx::SqliteConnection;
use suit_core::{DataEnvironment, Error, ErrorCode, Millis, Result};

use crate::audit::{AuditEntry, write_audit};
use crate::db::{db_err, finish, require_reason, savepoint};
use crate::settings::environment;
use crate::wallet::{
    ADMIN_ADJUSTMENT, Op, balances, credit_qc, credit_tickets, debit_qc, debit_tickets,
};
use crate::{Applied, UserId};

/// Longest audit reason accepted, as in v1.
pub const MAX_REASON_CHARS: usize = 500;

/// Which balance an adjustment changes.
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Deserialize)]
#[serde(rename_all = "camelCase")]
pub enum BalanceKind {
    Qc,
    Tickets,
}

fn checked_reason(reason: &str) -> Result<String> {
    let r = require_reason(Some(reason))?;
    if r.chars().count() > MAX_REASON_CHARS {
        return Err(Error::new(ErrorCode::InvalidArgument, "reason too long")
            .with_details(json!({ "field": "reason", "max": MAX_REASON_CHARS })));
    }
    Ok(r)
}

async fn assert_viewer(conn: &mut SqliteConnection, user: UserId) -> Result<()> {
    let found: Option<i64> =
        sqlx::query_scalar("SELECT 1 FROM users WHERE id = ? AND anonymized_at IS NULL")
            .bind(user)
            .fetch_optional(&mut *conn)
            .await
            .map_err(db_err)?;
    found
        .map(|_| ())
        .ok_or_else(|| Error::new(ErrorCode::NotFound, "viewer not found"))
}

/// Adds (`delta > 0`) or removes (`delta < 0`) QC or Tickets for one viewer
/// as an [`ADMIN_ADJUSTMENT`]: allowed while earnings are paused and for any
/// viewer, never below zero. QC is audited as `qp.manual_adjustment`, Tickets
/// as `wallet.movement`. `event_id` makes a retry a duplicate.
#[allow(clippy::too_many_arguments)]
pub async fn adjust_balance(
    conn: &mut SqliteConnection,
    user: UserId,
    kind: BalanceKind,
    delta: i64,
    reason: &str,
    actor: &str,
    event_id: &str,
    at: Millis,
) -> Result<Applied> {
    let reason = checked_reason(reason)?;
    if delta == 0 {
        return Err(
            Error::new(ErrorCode::InvalidArgument, "amount must be non-zero")
                .with_details(json!({ "field": "amount" })),
        );
    }
    let mut tx = savepoint(conn).await?;
    let result = async {
        assert_viewer(&mut tx, user).await?;
        let op = Op {
            event_id,
            actor,
            source: ADMIN_ADJUSTMENT,
            reason: Some(&reason),
            at,
        };
        let amount = delta.checked_abs().ok_or_else(|| {
            Error::new(ErrorCode::OutOfRange, "amount out of range")
                .with_details(json!({ "field": "amount" }))
        })?;
        match (kind, delta > 0) {
            (BalanceKind::Qc, true) => credit_qc(&mut tx, user, amount, op).await,
            (BalanceKind::Qc, false) => debit_qc(&mut tx, user, amount, op).await,
            (BalanceKind::Tickets, true) => credit_tickets(&mut tx, user, amount, op).await,
            (BalanceKind::Tickets, false) => debit_tickets(&mut tx, user, amount, op).await,
        }
    }
    .await;
    finish(tx, result).await
}

/// What a reset clears. `user: None` resets every known viewer.
#[derive(Debug, Clone, Copy)]
pub struct ResetRequest<'a> {
    pub user: Option<UserId>,
    pub qc: bool,
    pub tickets: bool,
    pub reason: &'a str,
    pub actor: &'a str,
    /// Unique per reset (a UUID): the ledger keys derive from it.
    pub operation: &'a str,
    pub at: Millis,
}

/// How many viewers a reset covered and how many balances it debited.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ResetSummary {
    pub users: i64,
    pub changed: i64,
}

/// v1 `resetViewerBalances`: brings the chosen balances to zero through
/// audited [`ADMIN_ADJUSTMENT`] debits, never by deleting history, and writes
/// one `balances.reset` audit entry. All or nothing.
///
/// Tickets are the permanent wallet, which v1 only lets a demo file reset:
/// in production a Tickets reset is refused (`INVALID_STATE_TRANSITION`).
/// Tickets already entered into a giveaway are not in the wallet and stay.
pub async fn reset_balances(
    conn: &mut SqliteConnection,
    req: ResetRequest<'_>,
) -> Result<ResetSummary> {
    let reason = checked_reason(req.reason)?;
    if !req.qc && !req.tickets {
        return Err(Error::new(
            ErrorCode::InvalidArgument,
            "select at least one balance",
        ));
    }
    if req.operation.trim().is_empty() {
        return Err(Error::new(
            ErrorCode::InvalidArgument,
            "operation id required",
        ));
    }
    let mut tx = savepoint(conn).await?;
    let result = reset_in(&mut tx, req, &reason).await;
    finish(tx, result).await
}

fn admin_op<'a>(req: &ResetRequest<'a>, event_id: &'a str, reason: &'a str) -> Op<'a> {
    Op {
        event_id,
        actor: req.actor,
        source: ADMIN_ADJUSTMENT,
        reason: Some(reason),
        at: req.at,
    }
}

async fn reset_in(
    conn: &mut SqliteConnection,
    req: ResetRequest<'_>,
    reason: &str,
) -> Result<ResetSummary> {
    if req.tickets && environment(conn).await? != DataEnvironment::Demo {
        return Err(Error::new(
            ErrorCode::InvalidStateTransition,
            "Tickets can only be reset in a demo profile",
        ));
    }
    let ids: Vec<UserId> = match req.user {
        Some(user) => {
            assert_viewer(conn, user).await?;
            vec![user]
        }
        None => sqlx::query_scalar("SELECT id FROM users WHERE anonymized_at IS NULL ORDER BY id")
            .fetch_all(&mut *conn)
            .await
            .map_err(db_err)?,
    };
    let mut changed = 0_i64;
    for &id in &ids {
        let wallet = balances(conn, id).await?;
        if req.qc && wallet.qc > 0 {
            let key = format!("reset:{}:{id}:qc", req.operation);
            debit_qc(conn, id, wallet.qc, admin_op(&req, &key, reason)).await?;
            changed += 1;
        }
        if req.tickets && wallet.tickets > 0 {
            let key = format!("reset:{}:{id}:tickets", req.operation);
            debit_tickets(conn, id, wallet.tickets, admin_op(&req, &key, reason)).await?;
            changed += 1;
        }
    }
    let users = i64::try_from(ids.len()).map_err(|_| Error::internal("too many viewers"))?;
    let target = req.user.map_or_else(|| "all".to_owned(), |u| u.to_string());
    write_audit(
        conn,
        &AuditEntry {
            action: "balances.reset",
            actor: req.actor,
            target_type: Some(if req.user.is_some() {
                "user"
            } else {
                "economy"
            }),
            target_id: Some(&target),
            payload: json!({
                "operation": req.operation,
                "reason": reason,
                "qp": req.qc,
                // v1 names: `tickets` were season tickets, `wallet` the
                // permanent wallet that SUIT calls Tickets.
                "tickets": false,
                "wallet": req.tickets,
                "users": users,
                "changed": changed,
                "seasonId": null,
            }),
            at: req.at,
        },
    )
    .await?;
    Ok(ResetSummary { users, changed })
}

/// Safe upper bound for a single bank set or bulk amount (prevents typo overflow).
pub const MAX_BANK_AMOUNT: i64 = 10_000_000;

/// Target exact balances for a single viewer (`SQP-070` Bank console).
#[derive(Debug, Clone, Copy)]
pub struct SetBalancesRequest<'a> {
    pub user: UserId,
    pub target_qc: Option<i64>,
    pub target_tickets: Option<i64>,
    pub reason: &'a str,
    pub actor: &'a str,
    pub operation: &'a str,
    pub at: Millis,
}

/// Sets a single viewer's QC and/or Tickets to exact non-negative values through
/// audited append-only [`ADMIN_ADJUSTMENT`] credits/debits. All or nothing.
pub async fn set_viewer_balances(
    conn: &mut SqliteConnection,
    req: SetBalancesRequest<'_>,
) -> Result<crate::wallet::Wallet> {
    let reason = checked_reason(req.reason)?;
    if req.target_qc.is_none() && req.target_tickets.is_none() {
        return Err(Error::new(
            ErrorCode::InvalidArgument,
            "at least one target balance is required",
        ));
    }
    if req.operation.trim().is_empty() {
        return Err(Error::new(
            ErrorCode::InvalidArgument,
            "operation id required",
        ));
    }
    if let Some(qc) = req.target_qc
        && !(0..=MAX_BANK_AMOUNT).contains(&qc)
    {
        return Err(
            Error::new(ErrorCode::OutOfRange, "target QC out of range").with_details(json!({
                "field": "qc",
                "min": 0,
                "max": MAX_BANK_AMOUNT,
            })),
        );
    }
    if let Some(tickets) = req.target_tickets
        && !(0..=MAX_BANK_AMOUNT).contains(&tickets)
    {
        return Err(
            Error::new(ErrorCode::OutOfRange, "target Tickets out of range").with_details(json!({
                "field": "tickets",
                "min": 0,
                "max": MAX_BANK_AMOUNT,
            })),
        );
    }
    let mut tx = savepoint(conn).await?;
    let result = set_balances_in(&mut tx, req, &reason).await;
    finish(tx, result).await
}

async fn set_balances_in(
    conn: &mut SqliteConnection,
    req: SetBalancesRequest<'_>,
    reason: &str,
) -> Result<crate::wallet::Wallet> {
    assert_viewer(conn, req.user).await?;
    let before = balances(conn, req.user).await?;
    let mut delta_qc = 0_i64;
    let mut delta_tickets = 0_i64;

    if let Some(target_qc) = req.target_qc {
        delta_qc = target_qc - before.qc;
        if delta_qc != 0 {
            let key = format!("bank:set:{}:{}:qc", req.operation, req.user);
            let op = Op {
                event_id: &key,
                actor: req.actor,
                source: ADMIN_ADJUSTMENT,
                reason: Some(reason),
                at: req.at,
            };
            if delta_qc > 0 {
                credit_qc(conn, req.user, delta_qc, op).await?;
            } else {
                debit_qc(conn, req.user, -delta_qc, op).await?;
            }
        }
    }

    if let Some(target_tickets) = req.target_tickets {
        delta_tickets = target_tickets - before.tickets;
        if delta_tickets != 0 {
            let key = format!("bank:set:{}:{}:tickets", req.operation, req.user);
            let op = Op {
                event_id: &key,
                actor: req.actor,
                source: ADMIN_ADJUSTMENT,
                reason: Some(reason),
                at: req.at,
            };
            if delta_tickets > 0 {
                credit_tickets(conn, req.user, delta_tickets, op).await?;
            } else {
                debit_tickets(conn, req.user, -delta_tickets, op).await?;
            }
        }
    }

    let after = balances(conn, req.user).await?;
    let target = req.user.to_string();
    write_audit(
        conn,
        &AuditEntry {
            action: "bank.balance_set",
            actor: req.actor,
            target_type: Some("user"),
            target_id: Some(&target),
            payload: json!({
                "operation": req.operation,
                "reason": reason,
                "beforeQc": before.qc,
                "afterQc": after.qc,
                "deltaQc": delta_qc,
                "beforeTickets": before.tickets,
                "afterTickets": after.tickets,
                "deltaTickets": delta_tickets,
            }),
            at: req.at,
        },
    )
    .await?;
    Ok(after)
}

/// Global bank action across viewers (`SQP-070`).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum BulkBankAction {
    /// Credits `amount` of `kind` to every targeted viewer.
    Credit { kind: BalanceKind, amount: i64 },
    /// Seizes up to `amount` of `kind` from every targeted viewer (clamped at 0).
    Seize { kind: BalanceKind, amount: i64 },
    /// Sets QC and/or Tickets to 0 for every targeted viewer via audited debits.
    ZeroAll { qc: bool, tickets: bool },
}

/// Input for [`bulk_bank_action`].
#[derive(Debug, Clone)]
pub struct BulkBankRequest<'a> {
    pub action: BulkBankAction,
    /// When `Some`, restricts the operation strictly to viewers whose
    /// `twitch_user_id` is in this list (e.g. currently present in live stream).
    pub only_twitch_ids: Option<&'a [String]>,
    pub reason: &'a str,
    pub actor: &'a str,
    pub operation: &'a str,
    pub at: Millis,
}

/// Outcome of a [`bulk_bank_action`].
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BulkBankSummary {
    pub users: i64,
    pub changed: i64,
    pub total_moved: i64,
}

/// Applies an audited global bank operation (`INGRESAR A TODOS`,
/// `REQUISAR A TODOS`, or `PONER A 0 A TODOS`) through append-only ledger rows
/// inside a single atomic savepoint.
pub async fn bulk_bank_action(
    conn: &mut SqliteConnection,
    req: BulkBankRequest<'_>,
) -> Result<BulkBankSummary> {
    let reason = checked_reason(req.reason)?;
    if req.operation.trim().is_empty() {
        return Err(Error::new(
            ErrorCode::InvalidArgument,
            "operation id required",
        ));
    }
    match req.action {
        BulkBankAction::Credit { amount, .. } | BulkBankAction::Seize { amount, .. } => {
            if !(1..=MAX_BANK_AMOUNT).contains(&amount) {
                return Err(Error::new(
                    ErrorCode::OutOfRange,
                    "bulk bank amount out of range",
                ));
            }
        }
        BulkBankAction::ZeroAll { qc, tickets } => {
            if !qc && !tickets {
                return Err(Error::new(
                    ErrorCode::InvalidArgument,
                    "select at least one balance",
                ));
            }
        }
    }
    let mut tx = savepoint(conn).await?;
    let result = bulk_bank_in(&mut tx, &req, &reason).await;
    finish(tx, result).await
}

async fn bulk_bank_in(
    conn: &mut SqliteConnection,
    req: &BulkBankRequest<'_>,
    reason: &str,
) -> Result<BulkBankSummary> {
    let candidates: Vec<(UserId, String)> = sqlx::query_as(
        "SELECT id, twitch_user_id FROM users WHERE anonymized_at IS NULL ORDER BY id",
    )
    .fetch_all(&mut *conn)
    .await
    .map_err(db_err)?;

    let filter_set: Option<std::collections::HashSet<&str>> = req
        .only_twitch_ids
        .map(|slice| slice.iter().map(String::as_str).collect());

    let targets: Vec<UserId> = candidates
        .into_iter()
        .filter(|(_, tw_id)| match &filter_set {
            Some(set) => set.contains(tw_id.as_str()),
            None => true,
        })
        .map(|(uid, _)| uid)
        .collect();

    let mut changed = 0_i64;
    let mut total_moved = 0_i64;

    for &uid in &targets {
        let wallet = balances(conn, uid).await?;
        match req.action {
            BulkBankAction::Credit { kind, amount } => {
                let tag = match kind {
                    BalanceKind::Qc => "qc",
                    BalanceKind::Tickets => "tickets",
                };
                let key = format!("bank:credit:{}:{uid}:{tag}", req.operation);
                let op = Op {
                    event_id: &key,
                    actor: req.actor,
                    source: ADMIN_ADJUSTMENT,
                    reason: Some(reason),
                    at: req.at,
                };
                match kind {
                    BalanceKind::Qc => credit_qc(conn, uid, amount, op).await?,
                    BalanceKind::Tickets => credit_tickets(conn, uid, amount, op).await?,
                };
                changed += 1;
                total_moved = total_moved.saturating_add(amount);
            }
            BulkBankAction::Seize { kind, amount } => {
                let current = match kind {
                    BalanceKind::Qc => wallet.qc,
                    BalanceKind::Tickets => wallet.tickets,
                };
                let take = current.min(amount);
                if take > 0 {
                    let tag = match kind {
                        BalanceKind::Qc => "qc",
                        BalanceKind::Tickets => "tickets",
                    };
                    let key = format!("bank:seize:{}:{uid}:{tag}", req.operation);
                    let op = Op {
                        event_id: &key,
                        actor: req.actor,
                        source: ADMIN_ADJUSTMENT,
                        reason: Some(reason),
                        at: req.at,
                    };
                    match kind {
                        BalanceKind::Qc => debit_qc(conn, uid, take, op).await?,
                        BalanceKind::Tickets => debit_tickets(conn, uid, take, op).await?,
                    };
                    changed += 1;
                    total_moved = total_moved.saturating_add(take);
                }
            }
            BulkBankAction::ZeroAll { qc, tickets } => {
                let mut touched = false;
                if qc && wallet.qc > 0 {
                    let key = format!("bank:zero:{}:{uid}:qc", req.operation);
                    let op = Op {
                        event_id: &key,
                        actor: req.actor,
                        source: ADMIN_ADJUSTMENT,
                        reason: Some(reason),
                        at: req.at,
                    };
                    debit_qc(conn, uid, wallet.qc, op).await?;
                    total_moved = total_moved.saturating_add(wallet.qc);
                    touched = true;
                }
                if tickets && wallet.tickets > 0 {
                    let key = format!("bank:zero:{}:{uid}:tickets", req.operation);
                    let op = Op {
                        event_id: &key,
                        actor: req.actor,
                        source: ADMIN_ADJUSTMENT,
                        reason: Some(reason),
                        at: req.at,
                    };
                    debit_tickets(conn, uid, wallet.tickets, op).await?;
                    total_moved = total_moved.saturating_add(wallet.tickets);
                    touched = true;
                }
                if touched {
                    changed += 1;
                }
            }
        }
    }

    let users = i64::try_from(targets.len()).map_err(|_| Error::internal("too many viewers"))?;
    let action_name = match req.action {
        BulkBankAction::Credit { .. } => "credit",
        BulkBankAction::Seize { .. } => "seize",
        BulkBankAction::ZeroAll { .. } => "zero_all",
    };
    write_audit(
        conn,
        &AuditEntry {
            action: "bank.bulk_action",
            actor: req.actor,
            target_type: Some("economy"),
            target_id: Some("bank"),
            payload: json!({
                "operation": req.operation,
                "action": action_name,
                "onlyLive": req.only_twitch_ids.is_some(),
                "reason": reason,
                "users": users,
                "changed": changed,
                "totalMoved": total_moved,
            }),
            at: req.at,
        },
    )
    .await?;

    Ok(BulkBankSummary {
        users,
        changed,
        total_moved,
    })
}

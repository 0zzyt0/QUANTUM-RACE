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

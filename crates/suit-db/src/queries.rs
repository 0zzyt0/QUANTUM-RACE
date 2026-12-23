//! Read models used by the UI and overlays.

use serde::Serialize;
use sqlx::SqlitePool;
use suit_core::Result;

use crate::open::db_err;

/// Totals across every viewer: QC is the unified v1 QP (giveaway + loyalty
/// buckets), Tickets is the permanent wallet (ADR-0023 §4).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
pub struct GlobalBalances {
    pub qc: i64,
    pub tickets: i64,
    pub wallets: i64,
}

pub async fn global_balances(pool: &SqlitePool) -> Result<GlobalBalances> {
    let (qc, wallets): (i64, i64) = sqlx::query_as(
        "SELECT COALESCE(SUM(giveaway_qp + loyalty_qp), 0), COUNT(*) FROM quantum_balances",
    )
    .fetch_one(pool)
    .await
    .map_err(db_err)?;
    let tickets: i64 =
        sqlx::query_scalar("SELECT COALESCE(SUM(amount), 0) FROM ticket_wallet_transactions")
            .fetch_one(pool)
            .await
            .map_err(db_err)?;
    Ok(GlobalBalances {
        qc,
        tickets,
        wallets,
    })
}

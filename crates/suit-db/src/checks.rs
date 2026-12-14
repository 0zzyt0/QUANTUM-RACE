//! Fail-closed checks ported from v1 `assertStoredValues` / `assertIntegrity`
//! (`packages/database/src/connection.ts`, QR-030).

use sqlx::SqliteConnection;
use suit_core::{Error, MAX_EXACT, Result};

use crate::open::db_err;

fn bad(col: &str, non_negative: bool) -> String {
    let mut s = format!("typeof({col}) IS NOT 'integer' OR abs({col}) > {MAX_EXACT}");
    if non_negative {
        s += &format!(" OR {col} < 0");
    }
    s
}

fn stored_value_checks() -> Vec<(&'static str, String)> {
    vec![
        (
            "quantum_transactions",
            format!(
                "SELECT COUNT(*) FROM quantum_transactions WHERE {} OR amount = 0 OR {} OR {} OR kind NOT IN ('giveaway','loyalty')",
                bad("amount", false),
                bad("rule_version", true),
                bad("created_at", true)
            ),
        ),
        (
            "ticket_transactions",
            format!(
                "SELECT COUNT(*) FROM ticket_transactions WHERE {} OR amount = 0 OR {}",
                bad("amount", false),
                bad("created_at", true)
            ),
        ),
        (
            "ticket_wallet_transactions",
            format!(
                "SELECT COUNT(*) FROM ticket_wallet_transactions WHERE {} OR amount = 0 OR {}",
                bad("amount", false),
                bad("created_at", true)
            ),
        ),
        (
            "quantum_balances",
            format!(
                "SELECT COUNT(*) FROM quantum_balances WHERE {} OR {} OR {} OR {}",
                bad("giveaway_qp", true),
                bad("loyalty_qp", true),
                bad("lifetime_giveaway_qp", true),
                bad("lifetime_loyalty_qp", true)
            ),
        ),
        (
            "ticket_balances",
            format!(
                "SELECT COUNT(*) FROM ticket_balances WHERE {} OR {}",
                bad("tickets", true),
                bad("loyalty_bonus_tickets", true)
            ),
        ),
        (
            "quiz_results",
            format!(
                "SELECT COUNT(*) FROM quiz_results WHERE {} OR {} OR position < 1",
                bad("tickets_awarded", true),
                bad("position", true)
            ),
        ),
        (
            "giveaway_seasons",
            format!(
                "SELECT COUNT(*) FROM giveaway_seasons WHERE {} OR {} OR {}",
                bad("opens_at", true),
                bad("closes_at", true),
                bad("draw_at", true)
            ),
        ),
        (
            "reward_rules",
            format!(
                "SELECT COUNT(*) FROM reward_rules WHERE {} OR version < 1 OR CASE WHEN json_valid(config_json) \
                 THEN json_extract(config_json, '$.version') IS NOT version ELSE 1 END",
                bad("version", true)
            ),
        ),
        (
            "environment",
            "SELECT COUNT(*) FROM application_settings WHERE key = 'environment' AND value_json NOT IN ('\"production\"', '\"demo\"')"
                .to_owned(),
        ),
    ]
}

/// Refuses databases holding values an older build, a manual SQL session or a
/// corrupted copy could have written, listing every failing table.
pub(crate) async fn assert_stored_values(conn: &mut SqliteConnection) -> Result<()> {
    let mut failing = Vec::new();
    for (name, sql) in stored_value_checks() {
        let n: i64 = // Built only from the constants above, never from input.
        sqlx::query_scalar(sqlx::AssertSqlSafe(sql)).fetch_one(&mut *conn).await.map_err(db_err)?;
        if n > 0 {
            failing.push(format!("{name} ({n})"));
        }
    }
    if failing.is_empty() {
        Ok(())
    } else {
        Err(Error::integrity("Database holds invalid stored values")
            .with_details(serde_json::json!({ "tables": failing })))
    }
}

/// Corruption detection: SQLite's quick integrity check must answer exactly "ok".
pub(crate) async fn assert_integrity(conn: &mut SqliteConnection) -> Result<()> {
    let rows: Vec<String> = sqlx::query_scalar("PRAGMA quick_check")
        .fetch_all(&mut *conn)
        .await
        .map_err(db_err)?;
    if rows.len() == 1 && rows[0] == "ok" {
        Ok(())
    } else {
        Err(
            Error::integrity("Database integrity check failed").with_details(
                serde_json::json!({ "results": rows.iter().take(10).collect::<Vec<_>>() }),
            ),
        )
    }
}

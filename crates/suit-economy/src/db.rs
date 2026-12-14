//! Shared helpers: error mapping and exact integer arithmetic (QR-024).

use sqlx::{Connection, Sqlite, SqliteConnection, Transaction};
use suit_core::{Error, ErrorCode, MAX_EXACT, Result};

/// Opens a savepoint (a transaction when `conn` has none) so that a public
/// operation is all-or-nothing even when the caller passes a plain connection.
pub(crate) async fn savepoint(conn: &mut SqliteConnection) -> Result<Transaction<'_, Sqlite>> {
    conn.begin().await.map_err(db_err)
}

/// Commits the savepoint on success and rolls it back on failure.
pub(crate) async fn finish<T>(tx: Transaction<'_, Sqlite>, r: Result<T>) -> Result<T> {
    match r {
        Ok(v) => {
            tx.commit().await.map_err(db_err)?;
            Ok(v)
        }
        Err(e) => {
            // A failed rollback leaves the outer transaction to the caller,
            // and the original error is the one worth reporting.
            let _ = tx.rollback().await;
            Err(e)
        }
    }
}

/// Maps a storage error. Guards raised by SQLite triggers (`INTEGRITY_ERROR: …`,
/// `APPEND_ONLY: …`) become integrity errors; anything else is internal.
pub(crate) fn db_err(e: sqlx::Error) -> Error {
    if let sqlx::Error::Database(d) = &e {
        let m = d.message();
        if m.starts_with("INTEGRITY_ERROR") || m.starts_with("APPEND_ONLY") {
            return Error::integrity(m.to_owned());
        }
    }
    Error::internal(format!("database error: {e}"))
}

fn out_of_range(what: &str) -> Error {
    Error::new(
        ErrorCode::OutOfRange,
        format!("{what} is not an exact integer in ±(2^53−1)"),
    )
    .with_details(serde_json::json!({ "name": what }))
}

/// v1 `assertExactInt`.
pub(crate) fn exact(v: i64, what: &str) -> Result<i64> {
    if (-MAX_EXACT..=MAX_EXACT).contains(&v) {
        Ok(v)
    } else {
        Err(out_of_range(what))
    }
}

/// v1 `exactSum`.
pub(crate) fn exact_sum(values: &[i64], what: &str) -> Result<i64> {
    let mut acc: i128 = 0;
    for v in values {
        acc += i128::from(*v);
    }
    i64::try_from(acc)
        .ok()
        .and_then(|v| exact(v, what).ok())
        .ok_or_else(|| out_of_range(what))
}

pub(crate) fn exact_mul(a: i64, b: i64, what: &str) -> Result<i64> {
    a.checked_mul(b)
        .ok_or_else(|| out_of_range(what))
        .and_then(|v| exact(v, what))
}

pub(crate) fn invalid(message: impl Into<String>) -> Error {
    Error::new(ErrorCode::InvalidArgument, message)
}

/// v1 `requireReason`: manual actions need an audit reason of 3+ characters.
pub(crate) fn require_reason(reason: Option<&str>) -> Result<String> {
    let r = reason.unwrap_or("").trim();
    if r.chars().count() < 3 {
        return Err(Error::new(
            ErrorCode::AuditReasonRequired,
            "Manual adjustments require an audit reason",
        ));
    }
    Ok(r.to_owned())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn exact_bounds_match_v1() {
        assert!(exact(MAX_EXACT, "x").is_ok());
        assert!(exact(-MAX_EXACT, "x").is_ok());
        assert_eq!(
            exact(MAX_EXACT + 1, "x").unwrap_err().code,
            ErrorCode::OutOfRange
        );
        assert!(exact(i64::MIN, "x").is_err());
        assert_eq!(exact_sum(&[MAX_EXACT, 1, -1], "s").unwrap(), MAX_EXACT);
        assert!(exact_sum(&[MAX_EXACT, 1], "s").is_err());
        assert!(exact_mul(MAX_EXACT, 2, "m").is_err());
        assert!(exact_mul(i64::MAX, 2, "m").is_err());
    }
}

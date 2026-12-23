use crate::{Blocker, Report, Result, obligations};
use rusqlite::{Connection, OpenFlags};
use sqlx::SqliteConnection;
use std::path::Path;
use suit_core::{DataEnvironment, MAX_EXACT};
use suit_db::MIGRATIONS;
use suit_economy::{
    audit::verify_audit_chain,
    settings::{WALLET_ACTIVATION, production_wallet_since},
};

const V1_COUNT: usize = 26;

fn schema_sql(db: &Connection) -> Result<Vec<String>> {
    let mut statement = db.prepare(
        "SELECT sql FROM sqlite_schema WHERE sql IS NOT NULL AND name NOT IN ('sqlite_stat1','sqlite_stat4')
         ORDER BY type, name"
    )?;
    let rows = statement.query_map([], |row| row.get::<_, String>(0))?;
    rows.map(|s| Ok(s?.replace("\r\n", "\n"))).collect()
}

// Rebuild the expected schema from the same frozen SQL used by v1. Never run
// source definitions or migrations against the file being inspected.
pub(crate) fn schema(path: &Path, suit: bool) -> Result<()> {
    let expected = if suit {
        MIGRATIONS
    } else {
        &MIGRATIONS[..V1_COUNT]
    };
    let db = Connection::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY)?;
    db.execute_batch("PRAGMA trusted_schema=OFF; PRAGMA query_only=ON;")?;
    let reference = Connection::open_in_memory()?;
    reference.execute_batch("CREATE TABLE database_migrations (id TEXT PRIMARY KEY NOT NULL, applied_at INTEGER NOT NULL)")?;
    for migration in expected {
        reference.execute_batch(migration.sql)?;
    }
    if schema_sql(&db)? != schema_sql(&reference)? {
        return Err(Blocker::UnexpectedSchema);
    }
    let mut statement = db.prepare("SELECT id, applied_at FROM database_migrations ORDER BY id")?;
    let mut rows = statement.query([])?;
    for migration in expected {
        let row = rows.next()?.ok_or(Blocker::UnsupportedMigrations)?;
        if row.get::<_, String>(0)? != migration.id
            || !(0..=MAX_EXACT).contains(&row.get::<_, i64>(1)?)
        {
            return Err(Blocker::UnsupportedMigrations);
        }
    }
    if rows.next()?.is_some() {
        return Err(Blocker::UnsupportedMigrations);
    }
    Ok(())
}

pub(crate) async fn report(
    db: &mut SqliteConnection,
    expected: DataEnvironment,
    suit: bool,
) -> Result<Report> {
    let integrity: Vec<String> = sqlx::query_scalar("PRAGMA integrity_check")
        .fetch_all(&mut *db)
        .await?;
    if integrity != ["ok"]
        || sqlx::query("PRAGMA foreign_key_check")
            .fetch_optional(&mut *db)
            .await?
            .is_some()
    {
        return Err(Blocker::InvalidData);
    }
    let binding: Option<String> =
        sqlx::query_scalar("SELECT value_json FROM application_settings WHERE key='environment'")
            .fetch_optional(&mut *db)
            .await?;
    let mode = match expected {
        DataEnvironment::Demo => "demo",
        DataEnvironment::Production => "production",
    };
    if binding.as_deref() != Some(expected.as_json())
        || sqlx::query("SELECT 1 FROM quiz_live_sessions WHERE mode<>?1 UNION ALL SELECT 1 FROM giveaway_commitments WHERE environment<>?1")
            .bind(mode).fetch_optional(&mut *db).await?.is_some() {
        return Err(Blocker::WrongEnvironment);
    }
    suit_db::assert_stored_values(db)
        .await
        .map_err(|_| Blocker::InvalidData)?;
    if verify_audit_chain(db)
        .await
        .map_err(|_| Blocker::Audit)?
        .is_some()
    {
        return Err(Blocker::Audit);
    }
    let markers: i64 = sqlx::query_scalar("SELECT count(*) FROM audit_logs WHERE action=?")
        .bind(WALLET_ACTIVATION)
        .fetch_one(&mut *db)
        .await?;
    let wallet_since = production_wallet_since(db)
        .await
        .map_err(|_| Blocker::Wallet)?;
    if markers != i64::from(wallet_since.is_some()) {
        return Err(Blocker::Wallet);
    }
    let (viewers, giveaway_qc, loyalty_qc, wallet_tickets) = balances(db).await?;
    let mut blockers = Vec::new();
    if expected == DataEnvironment::Production && wallet_since.is_none() {
        blockers.push(Blocker::LegacyWallet);
    }
    let mut pending = obligations::pending(db, expected).await?;
    if suit {
        if !suit_games::lobby::active_games(db).await.map_err(|_| Blocker::InconsistentState)?.is_empty() {
            blockers.push(Blocker::ActiveGame);
        }
        pending.giveaways += sqlx::query_scalar::<_,i64>(
            "SELECT count(*) FROM suit_giveaways WHERE state IN ('open','closed')"
        ).fetch_one(&mut *db).await?;
    } else if sqlx::query("SELECT 1 FROM application_settings WHERE key GLOB 'suit_*' OR key GLOB 'suit.*' UNION ALL SELECT 1 FROM audit_logs WHERE action GLOB 'suit.*'")
        .fetch_optional(&mut *db).await?.is_some() {
        return Err(Blocker::UnexpectedSchema);
    }
    for kind in [
        suit_economy::settings::EarningKind::Qc,
        suit_economy::settings::EarningKind::Tickets,
    ] {
        suit_economy::settings::earning_enabled_now(db, kind)
            .await
            .map_err(|_| Blocker::InvalidData)?;
    }
    for (count, reason) in [
        (pending.coin, Blocker::Coin),
        (pending.quiz, Blocker::Quiz),
        (pending.races, Blocker::Race),
        (pending.giveaways, Blocker::Giveaway),
        (pending.prizes, Blocker::Prize),
    ] {
        if count > 0 {
            blockers.push(reason);
        }
    }
    Ok(Report {
        environment: expected,
        viewers,
        giveaway_qc,
        loyalty_qc,
        wallet_tickets,
        wallet_since,
        pending,
        blockers,
    })
}

async fn balances(db: &mut SqliteConnection) -> Result<(i64, i64, i64, i64)> {
    // Join via users.id (unique twitch_user_id), never by display name. Drive
    // from users to catch both missing caches and balances without a ledger.
    let (invalid, viewers, giveaway, loyalty, tickets): (i64, i64, i64, i64, i64) = sqlx::query_as(
        "WITH qc AS (
          SELECT user_id,
            SUM(CASE WHEN kind='giveaway' THEN amount ELSE 0 END) g,
            SUM(CASE WHEN kind='loyalty' THEN amount ELSE 0 END) l,
            SUM(CASE WHEN kind='giveaway' AND amount>0 THEN amount ELSE 0 END) lifetime_g,
            SUM(CASE WHEN kind='loyalty' AND amount>0 THEN amount ELSE 0 END) lifetime_l
          FROM quantum_transactions GROUP BY user_id
        ), wallet AS (
          SELECT user_id, SUM(amount) tickets FROM ticket_wallet_transactions GROUP BY user_id
        )
        SELECT COUNT(*) FILTER (WHERE
            trim(u.twitch_user_id)='' OR (q.user_id IS NOT NULL AND b.user_id IS NULL)
            OR COALESCE(q.g,0)<>COALESCE(b.giveaway_qp,0)
            OR COALESCE(q.l,0)<>COALESCE(b.loyalty_qp,0)
            OR COALESCE(q.lifetime_g,0)<>COALESCE(b.lifetime_giveaway_qp,0)
            OR COALESCE(q.lifetime_l,0)<>COALESCE(b.lifetime_loyalty_qp,0)
            OR w.tickets<0 OR w.tickets>?1 OR q.g+q.l>?1),
            COUNT(*), COALESCE(SUM(q.g),0), COALESCE(SUM(q.l),0), COALESCE(SUM(w.tickets),0)
        FROM users u LEFT JOIN qc q ON q.user_id=u.id
        LEFT JOIN quantum_balances b ON b.user_id=u.id
        LEFT JOIN wallet w ON w.user_id=u.id",
    )
    .bind(MAX_EXACT)
    .fetch_one(&mut *db)
    .await
    .map_err(|_| Blocker::Ledger)?;
    if invalid != 0
        || [giveaway, loyalty, tickets]
            .iter()
            .any(|n| !(0..=MAX_EXACT).contains(n))
    {
        return Err(Blocker::Ledger);
    }
    Ok((viewers, giveaway, loyalty, tickets))
}

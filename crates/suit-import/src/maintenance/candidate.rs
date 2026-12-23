use super::files::{self, Hash};
use crate::{Blocker, Report, Result, Snapshot, verify};
use rusqlite::{Connection as Native, OpenFlags, types::ValueRef};
use serde_json::json;
use sha2::{Digest, Sha256};
use sqlx::{ConnectOptions, Connection, sqlite::SqliteConnectOptions};
use std::{fs::OpenOptions, path::Path};
use suit_core::{DataEnvironment, now_millis};
use suit_economy::{
    audit::{AuditEntry, write_audit},
    settings::{WALLET_ACTIVATION, active_rules, ensure_rules},
};

pub(super) async fn inspect(
    path: &Path,
    env: DataEnvironment,
    generation: Option<&str>,
) -> Result<Report> {
    // Reconstruct WAL only on a private copy, even for the recovery rehearsal.
    let protected = [path.with_extension("reserved")];
    let snapshot = Snapshot::prepare(path, &protected)?;
    verify::schema(&snapshot.path(), true)?;
    let mut conn = SqliteConnectOptions::new()
        .filename(snapshot.path())
        .read_only(true)
        .immutable(true)
        .pragma("trusted_schema", "OFF")
        .pragma("query_only", "ON")
        .disable_statement_logging()
        .connect()
        .await?;
    let result = verify::report(&mut conn, env, true).await;
    if result.is_ok() {
        super::check_binding(&mut conn, generation).await?;
    }
    conn.close().await?;
    snapshot.check(path, &protected)?;
    result
}

// Compare every v1 table before and after SUIT migrations. Preserve private
// payloads, transaction ids, receipts and prior audit rows byte for byte.
fn history(path: &Path) -> Result<Hash> {
    let db = Native::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_ONLY)?;
    db.execute_batch("PRAGMA trusted_schema=OFF; PRAGMA query_only=ON;")?;
    let mut tables=db.prepare("SELECT name FROM sqlite_schema WHERE type='table' AND name NOT GLOB 'suit_*' AND name NOT GLOB 'sqlite_*' AND name!='database_migrations' ORDER BY name")?;
    let mut digest = Sha256::new();
    for table in tables.query_map([], |r| r.get::<_, String>(0))? {
        let table = table?;
        if !table
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'_')
        {
            return Err(Blocker::UnexpectedSchema);
        }
        digest.update([0xff]);
        digest.update(table.as_bytes());
        let mut stmt = db.prepare(&format!("SELECT * FROM [{table}] ORDER BY rowid"))?;
        let columns = stmt.column_count();
        let mut rows = stmt.query([])?;
        while let Some(row) = rows.next()? {
            digest.update([0xfe]);
            for i in 0..columns {
                match row.get_ref(i)? {
                    ValueRef::Null => digest.update([0]),
                    ValueRef::Integer(v) => {
                        digest.update([1]);
                        digest.update(v.to_le_bytes());
                    }
                    ValueRef::Real(v) => {
                        digest.update([2]);
                        digest.update(v.to_le_bytes());
                    }
                    v @ (ValueRef::Text(b) | ValueRef::Blob(b)) => {
                        digest.update([if matches!(v, ValueRef::Text(_)) { 3 } else { 4 }]);
                        digest.update((b.len() as u64).to_le_bytes());
                        digest.update(b);
                    }
                }
            }
        }
    }
    Ok(digest.finalize().into())
}

fn seal(path: &Path) -> Result<()> {
    let c = Native::open_with_flags(path, OpenFlags::SQLITE_OPEN_READ_WRITE)?;
    let mode: String = c.query_row("PRAGMA journal_mode=DELETE", [], |row| row.get(0))?;
    if mode != "delete" {
        return Err(Blocker::Busy);
    }
    c.close().map_err(|_| Blocker::Busy)?;
    OpenOptions::new().write(true).open(path)?.sync_all()?;
    files::closed(path)
}

// Only called on a brand new file in an unpublished operation directory.
async fn activate_empty(path: &Path, backup: &str, sha: Hash, at: i64) -> Result<()> {
    let mut c = SqliteConnectOptions::new().filename(path).connect().await?;
    let mut tx = c.begin().await?;
    let config: String = sqlx::query_scalar("SELECT config_json FROM reward_rules WHERE version=1")
        .fetch_one(&mut *tx)
        .await?;
    let rules = active_rules(&mut tx, at)
        .await
        .map_err(|_| Blocker::Wallet)?;
    let empty: bool = sqlx::query_scalar(
        "SELECT NOT EXISTS(
           SELECT 1 FROM users UNION ALL SELECT 1 FROM giveaway_seasons
           UNION ALL SELECT 1 FROM audit_logs UNION ALL SELECT 1 FROM ticket_wallet_transactions
        )",
    )
    .fetch_one(&mut *tx)
    .await?;
    if !empty || !rules.unified || rules.version != 1 {
        return Err(Blocker::Wallet);
    }
    // Same JSON framing as v1 plan(config, balances, histories) with no seasons.
    let digest = hex::encode(Sha256::digest(format!("[{config},[],[]]")));
    let activation = AuditEntry {
        action: WALLET_ACTIVATION,
        actor: "owner",
        target_type: Some("wallet"),
        target_id: Some("production"),
        at,
        payload: json!({
            "digest": digest, "tickets": 0, "viewers": 0, "seasons": 0,
            "rate": rules.qc_per_ticket, "backup": backup, "sha256": hex::encode(sha)
        }),
    };
    write_audit(&mut tx, &activation)
        .await
        .map_err(|_| Blocker::Wallet)?;
    tx.commit().await?;
    c.close().await?;
    seal(path)
}

pub(super) async fn build(
    dir: &Path,
    env: DataEnvironment,
    source: Option<&Report>,
    id: &str,
) -> Result<(Report, Option<Hash>)> {
    let path = dir.join("candidate.sqlite");
    let mut before = None;
    if source.is_some() {
        files::copy(&dir.join("source.sqlite"), &path, &[])?;
        seal(&path)?;
        before = Some(history(&path)?);
    }
    let db = suit_db::open_database(suit_db::OpenOptions::new(&path, env))
        .await
        .map_err(|_| Blocker::InvalidData)?;
    let at = now_millis();
    if source.is_none() {
        let mut conn = db.pool.acquire().await?;
        if !ensure_rules(&mut conn, at)
            .await
            .map_err(|_| Blocker::Wallet)?
        {
            return Err(Blocker::ExistingTarget);
        }
    }
    db.pool.close().await;
    seal(&path)?;
    if let Some(before) = before
        && history(&path)? != before
    {
        return Err(Blocker::InvalidData);
    }
    let mut wallet_copy = None;
    if source.is_none() && env == DataEnvironment::Production {
        let name = format!("pre-wallet-{id}.sqlite");
        let backup = dir.join(&name);
        let sha = files::copy(&path, &backup, &[])?;
        let tmp = tempfile::tempdir_in(dir)?;
        let rehearsal = tmp.path().join("restore.sqlite");
        if files::copy(&backup, &rehearsal, &[])? != sha {
            return Err(Blocker::Wallet);
        }
        activate_empty(&rehearsal, &name, sha, at).await?;
        let expected = inspect(&rehearsal, env, None).await?;
        if files::hash(&backup)? != sha || files::hash(&path)? != sha {
            return Err(Blocker::Wallet);
        }
        activate_empty(&path, &name, sha, at).await?;
        if inspect(&path, env, None).await? != expected {
            return Err(Blocker::Wallet);
        }
        wallet_copy = Some(sha);
    }
    let report = inspect(&path, env, None).await?;
    if source.is_some_and(|s| s != &report) {
        return Err(Blocker::InvalidData);
    }
    Ok((report, wallet_copy))
}

pub(super) async fn record(
    path: &Path,
    id: &str,
    source: Option<Hash>,
    old: Option<Hash>,
) -> Result<()> {
    let mut db = SqliteConnectOptions::new().filename(path).connect().await?;
    let mut tx = db.begin().await?;
    let at = now_millis();
    sqlx::query("INSERT INTO application_settings VALUES ('suit_profile_installed', ?, ?)")
        .bind(json!(id).to_string())
        .bind(at)
        .execute(&mut *tx)
        .await?;
    write_audit(
        &mut tx,
        &AuditEntry {
            action: "suit.profile.installed",
            actor: "owner",
            target_type: Some("profile"),
            target_id: Some(id),
            at,
            payload: json!({"source":source.map(hex::encode),"recovery":old.map(hex::encode)}),
        },
    )
    .await
    .map_err(|_| Blocker::Audit)?;
    tx.commit().await?;
    db.close().await?;
    seal(path)
}

//! SQP-002 acceptance tests for the v1-compatible open sequence (ADR-0023 §3).

use std::path::Path;

use sqlx::{ConnectOptions, Connection, SqliteConnection, sqlite::SqliteConnectOptions};
use suit_core::{DataEnvironment, ErrorCode};
use suit_db::{MIGRATIONS, OpenOptions, open_database, queries};

const T0: i64 = 1_765_700_000_000;

fn opts(path: &Path, env: DataEnvironment) -> OpenOptions {
    let mut o = OpenOptions::new(path, env);
    o.now = Some(T0);
    o
}

async fn raw(path: &Path) -> SqliteConnection {
    SqliteConnectOptions::new()
        .filename(path)
        .create_if_missing(true)
        .pragma("recursive_triggers", "ON")
        .connect()
        .await
        .unwrap()
}

/// The v1 part of the schema: objects created by SUIT migrations (0026+) carry
/// the `suit_` prefix and are left out.
async fn schema_dump(conn: &mut SqliteConnection) -> String {
    let rows: Vec<(String, String, String, String)> = sqlx::query_as(
        "SELECT type, name, tbl_name, sql FROM sqlite_master WHERE sql IS NOT NULL \
         AND name NOT LIKE 'suit\\_%' ESCAPE '\\' AND tbl_name NOT LIKE 'suit\\_%' ESCAPE '\\' \
         ORDER BY type, name",
    )
    .fetch_all(&mut *conn)
    .await
    .unwrap();
    rows.iter()
        .map(|(t, n, tbl, sql)| format!("#### {t} {n} ON {tbl}\n{sql};\n"))
        .collect::<Vec<_>>()
        .join("\n")
}

async fn seed_viewer(conn: &mut SqliteConnection, twitch_id: &str) -> i64 {
    sqlx::query(
        "INSERT INTO users (twitch_user_id, login, display_name, is_follower, created_at, updated_at) VALUES (?, ?, ?, 1, ?, ?)",
    )
    .bind(twitch_id)
    .bind(format!("pilot{twitch_id}"))
    .bind(format!("Pilot{twitch_id}"))
    .bind(T0)
    .bind(T0)
    .execute(&mut *conn)
    .await
    .unwrap()
    .last_insert_rowid()
}

#[tokio::test]
async fn fresh_file_gets_every_migration_and_is_bound() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("suit.demo.sqlite");
    let db = open_database(opts(&path, DataEnvironment::Demo))
        .await
        .unwrap();

    assert_eq!(db.applied_migrations.len(), MIGRATIONS.len());
    assert_eq!(db.applied_migrations.first(), Some(&"0000_initial"));
    assert_eq!(
        db.applied_migrations.get(25),
        Some(&"0025_production_wallet")
    );
    assert!(db.backup_path.is_none(), "no backup for a brand-new file");

    // Every pooled connection carries the guards' pragmas.
    for _ in 0..3 {
        let mut c = db.pool.acquire().await.unwrap();
        let rt: i64 = sqlx::query_scalar("PRAGMA recursive_triggers")
            .fetch_one(&mut *c)
            .await
            .unwrap();
        let fk: i64 = sqlx::query_scalar("PRAGMA foreign_keys")
            .fetch_one(&mut *c)
            .await
            .unwrap();
        let jm: String = sqlx::query_scalar("PRAGMA journal_mode")
            .fetch_one(&mut *c)
            .await
            .unwrap();
        assert_eq!((rt, fk, jm.as_str()), (1, 1, "wal"));
    }

    let env: String =
        sqlx::query_scalar("SELECT value_json FROM application_settings WHERE key = 'environment'")
            .fetch_one(&db.pool)
            .await
            .unwrap();
    assert_eq!(env, "\"demo\"");

    let totals = queries::global_balances(&db.pool).await.unwrap();
    assert_eq!((totals.qc, totals.tickets, totals.wallets), (0, 0, 0));
}

#[tokio::test]
async fn schema_matches_the_v1_typescript_runner() {
    // Fixture written by tools/suit-schema-fixture/dump.mts with v1 `openDatabase`.
    let expected = include_str!("fixtures/v1-schema-0025.sql");
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("suit.sqlite");
    let db = open_database(opts(&path, DataEnvironment::Production))
        .await
        .unwrap();
    db.pool.close().await;
    let actual = schema_dump(&mut raw(&path).await).await;
    if actual != expected {
        let first = actual
            .lines()
            .zip(expected.lines())
            .position(|(a, e)| a != e)
            .unwrap_or(actual.lines().count().min(expected.lines().count()));
        panic!("schema differs from v1 at line {}", first + 1);
    }
}

#[tokio::test]
async fn reopening_applies_nothing_and_keeps_data() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("suit.sqlite");
    let db = open_database(opts(&path, DataEnvironment::Production))
        .await
        .unwrap();
    let mut c = db.pool.acquire().await.unwrap();
    let user = seed_viewer(&mut c, "1001").await;
    sqlx::query("INSERT INTO quantum_balances (user_id, giveaway_qp, loyalty_qp, lifetime_giveaway_qp, lifetime_loyalty_qp, updated_at) VALUES (?, 1500, 250, 1500, 250, ?)")
        .bind(user)
        .bind(T0)
        .execute(&mut *c)
        .await
        .unwrap();
    drop(c);
    db.pool.close().await;

    let again = open_database(opts(&path, DataEnvironment::Production))
        .await
        .unwrap();
    assert!(again.applied_migrations.is_empty());
    assert!(again.backup_path.is_none());
    let totals = queries::global_balances(&again.pool).await.unwrap();
    assert_eq!((totals.qc, totals.wallets), (1750, 1));
}

#[tokio::test]
async fn wrong_environment_is_refused_without_touching_the_file() {
    let dir = tempfile::tempdir().unwrap();
    let prod = dir.path().join("suit.sqlite");
    open_database(opts(&prod, DataEnvironment::Production))
        .await
        .unwrap()
        .pool
        .close()
        .await;
    let before = std::fs::read(&prod).unwrap();

    let err = open_database(opts(&prod, DataEnvironment::Demo))
        .await
        .unwrap_err();
    assert_eq!(err.code, ErrorCode::ProductionOnly);
    assert_eq!(std::fs::read(&prod).unwrap(), before);

    let demo = dir.path().join("suit.demo.sqlite");
    open_database(opts(&demo, DataEnvironment::Demo))
        .await
        .unwrap()
        .pool
        .close()
        .await;
    let err = open_database(opts(&demo, DataEnvironment::Production))
        .await
        .unwrap_err();
    assert_eq!(err.code, ErrorCode::DemoOnly);
}

#[tokio::test]
async fn ledgers_stay_append_only_through_the_pool() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("suit.sqlite");
    let db = open_database(opts(&path, DataEnvironment::Production))
        .await
        .unwrap();
    let mut c = db.pool.acquire().await.unwrap();
    let user = seed_viewer(&mut c, "2002").await;
    sqlx::query("INSERT INTO ticket_wallet_transactions (event_id, user_id, amount, source, actor, created_at) VALUES ('ev-1', ?, 3, 'test', 'test', ?)")
        .bind(user)
        .bind(T0)
        .execute(&mut *c)
        .await
        .unwrap();

    let update = sqlx::query("UPDATE ticket_wallet_transactions SET amount = 300")
        .execute(&mut *c)
        .await
        .unwrap_err();
    assert!(update.to_string().contains("APPEND_ONLY"), "{update}");

    // INSERT OR REPLACE would silently delete the row if recursive_triggers were OFF.
    let replace = sqlx::query("INSERT OR REPLACE INTO ticket_wallet_transactions (id, event_id, user_id, amount, source, actor, created_at) VALUES (1, 'ev-1', ?, 99, 'test', 'test', ?)")
        .bind(user)
        .bind(T0)
        .execute(&mut *c)
        .await
        .unwrap_err();
    assert!(replace.to_string().contains("APPEND_ONLY"), "{replace}");

    let totals = queries::global_balances(&db.pool).await.unwrap();
    assert_eq!(totals.tickets, 3);
}

#[tokio::test]
async fn upgrading_a_v1_file_backs_it_up_first() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("quantum-race.sqlite");

    // Build a v1.0.0-era file: schema up to 0024, as the v1 runner would leave it.
    {
        let mut c = raw(&path).await;
        sqlx::raw_sql("CREATE TABLE database_migrations (id TEXT PRIMARY KEY NOT NULL, applied_at INTEGER NOT NULL)")
            .execute(&mut c)
            .await
            .unwrap();
        for m in MIGRATIONS.iter().take(25) {
            let mut tx = c.begin().await.unwrap();
            for stmt in m.sql.split("--> statement-breakpoint") {
                if !stmt.trim().is_empty() {
                    sqlx::raw_sql(sqlx::AssertSqlSafe(stmt))
                        .execute(&mut *tx)
                        .await
                        .unwrap();
                }
            }
            sqlx::query("INSERT INTO database_migrations VALUES (?, ?)")
                .bind(m.id)
                .bind(T0)
                .execute(&mut *tx)
                .await
                .unwrap();
            tx.commit().await.unwrap();
        }
        sqlx::query("INSERT INTO application_settings (key, value_json, updated_at) VALUES ('environment', '\"production\"', ?)")
            .bind(T0)
            .execute(&mut c)
            .await
            .unwrap();
        c.close().await.unwrap();
    }

    let db = open_database(opts(&path, DataEnvironment::Production))
        .await
        .unwrap();
    let expected: Vec<&str> = MIGRATIONS.iter().map(|m| m.id).skip(25).collect();
    assert_eq!(db.applied_migrations, expected);
    assert_eq!(expected[0], "0025_production_wallet");
    let backup = db.backup_path.clone().expect("pre-migration backup");
    assert_eq!(
        backup,
        dir.path()
            .join("backups")
            .join(format!("pre-migration-{T0}.sqlite"))
    );

    let mut b = raw(&backup).await;
    let n: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM database_migrations")
        .fetch_one(&mut b)
        .await
        .unwrap();
    assert_eq!(n, 25, "the backup holds the file as it was before 0025");
}

#[tokio::test]
async fn invalid_stored_values_fail_closed() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("suit.sqlite");
    open_database(opts(&path, DataEnvironment::Production))
        .await
        .unwrap()
        .pool
        .close()
        .await;

    // Simulate a manual SQL session that bypassed the guards and stored a REAL balance.
    {
        let mut c = raw(&path).await;
        let user = seed_viewer(&mut c, "3003").await;
        let triggers: Vec<String> = sqlx::query_scalar(
            "SELECT name FROM sqlite_master WHERE type = 'trigger' AND tbl_name = 'quantum_balances'",
        )
        .fetch_all(&mut c)
        .await
        .unwrap();
        for t in triggers {
            sqlx::raw_sql(sqlx::AssertSqlSafe(format!("DROP TRIGGER \"{t}\"")))
                .execute(&mut c)
                .await
                .unwrap();
        }
        sqlx::query("INSERT INTO quantum_balances (user_id, giveaway_qp, loyalty_qp, lifetime_giveaway_qp, lifetime_loyalty_qp, updated_at) VALUES (?, 10.5, 0, 10, 0, ?)")
            .bind(user)
            .bind(T0)
            .execute(&mut c)
            .await
            .unwrap();
        c.close().await.unwrap();
    }

    let err = open_database(opts(&path, DataEnvironment::Production))
        .await
        .unwrap_err();
    assert_eq!(err.code, ErrorCode::IntegrityError);
    assert!(
        err.details
            .unwrap()
            .to_string()
            .contains("quantum_balances (1)")
    );
}

#[tokio::test]
async fn unknown_migration_is_refused() {
    let dir = tempfile::tempdir().unwrap();
    let path = dir.path().join("suit.sqlite");
    open_database(opts(&path, DataEnvironment::Production))
        .await
        .unwrap()
        .pool
        .close()
        .await;
    {
        let mut c = raw(&path).await;
        sqlx::query("INSERT INTO database_migrations VALUES ('9999_from_the_future', 0)")
            .execute(&mut c)
            .await
            .unwrap();
        c.close().await.unwrap();
    }
    let err = open_database(opts(&path, DataEnvironment::Production))
        .await
        .unwrap_err();
    assert_eq!(err.code, ErrorCode::IntegrityError);
}

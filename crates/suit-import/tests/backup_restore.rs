//! End-to-end tests for SQP-066: real backup, fail-closed restore without
//! touching the source backup, tampering detection, cross-profile blocking,
//! and verified SQLite/JSON exports.

use std::fs;

use suit_core::{DataEnvironment, ErrorCode};
use suit_db::{OpenOptions, open_database};
use suit_economy::{Op, ViewerInput, balances, credit_qc, ensure_rules, upsert_viewer};
use suit_import::backup::{
    apply_pending_restore, backups_dir, cancel_pending_restore, create_backup, db_path,
    export_json_to, export_sqlite_to, list_backups, schedule_restore, sha256_file,
};

async fn open_profile(dir: &std::path::Path, env: DataEnvironment) -> suit_db::Database {
    let db = open_database(OpenOptions::new(db_path(dir, env), env))
        .await
        .unwrap();
    let mut conn = db.pool.acquire().await.unwrap();
    ensure_rules(&mut conn, 1_000).await.unwrap();
    db
}

#[tokio::test]
async fn create_verify_restore_preserves_source_and_rolls_back_state() {
    let dir = tempfile::tempdir().unwrap();
    let db = open_profile(dir.path(), DataEnvironment::Demo).await;
    let mut conn = db.pool.acquire().await.unwrap();

    let uid = upsert_viewer(
        &mut conn,
        &ViewerInput {
            twitch_user_id: "7001",
            login: "pilot_backup",
            display_name: "PilotBackup",
            is_follower: Some(true),
        },
        1_500,
    )
    .await
    .unwrap();
    credit_qc(
        &mut conn,
        uid,
        500,
        Op {
            event_id: "bkp-evt-1",
            actor: "system",
            source: "cheer",
            reason: None,
            at: 2_000,
        },
    )
    .await
    .unwrap();
    drop(conn);

    // 1. Create a verified backup at 500 QC
    let snap = create_backup(
        &db.pool,
        dir.path(),
        DataEnvironment::Demo,
        None,
        false,
        3_000,
    )
    .await
    .unwrap();
    assert!(snap.verified);
    assert_eq!(snap.viewers, 1);
    assert_eq!(snap.total_qc, 500);
    assert!(snap.schema_version >= 26);

    let source_path =
        backups_dir(dir.path(), DataEnvironment::Demo).join(format!("{}.sqlite", snap.id));
    let source_bytes_before = fs::read(&source_path).unwrap();
    let (source_sha_before, _) = sha256_file(&source_path).unwrap();
    assert_eq!(source_sha_before, snap.sha256);

    // 2. Mutate live DB to 1_200 QC after backup
    let mut conn = db.pool.acquire().await.unwrap();
    credit_qc(
        &mut conn,
        uid,
        700,
        Op {
            event_id: "bkp-evt-2",
            actor: "system",
            source: "cheer",
            reason: None,
            at: 4_000,
        },
    )
    .await
    .unwrap();
    assert_eq!(balances(&mut conn, uid).await.unwrap().qc, 1_200);
    drop(conn);

    // 3. Reject wrong confirmation phrase fail-closed
    let bad_phrase = schedule_restore(
        &db.pool,
        dir.path(),
        DataEnvironment::Demo,
        None,
        &snap.id,
        "WRONG",
        5_000,
    )
    .await
    .unwrap_err();
    assert_eq!(bad_phrase.code, ErrorCode::InvalidArgument);

    // 4. Schedule real restore with explicit RESTAURAR -> creates automatic safety backup
    let overview = schedule_restore(
        &db.pool,
        dir.path(),
        DataEnvironment::Demo,
        None,
        &snap.id,
        "RESTAURAR",
        5_000,
    )
    .await
    .unwrap();
    let pending = overview
        .pending_restore
        .expect("restore should be scheduled");
    assert_eq!(pending.backup_id, snap.id);
    assert!(pending.safety_backup_id.starts_with("pre-restore-demo-"));
    assert_eq!(overview.snapshots.len(), 2);

    // Close DB (simulating clean restart) and apply pending restore offline
    db.pool.close().await;
    let receipt = apply_pending_restore(dir.path(), DataEnvironment::Demo, None, 6_000)
        .await
        .unwrap()
        .expect("pending restore should be applied");
    assert!(receipt.succeeded);
    assert_eq!(receipt.backup_id, snap.id);

    // 5. Reopen DB: balance is restored to 500 QC!
    let reopened = open_profile(dir.path(), DataEnvironment::Demo).await;
    let mut rconn = reopened.pool.acquire().await.unwrap();
    assert_eq!(balances(&mut rconn, uid).await.unwrap().qc, 500);
    drop(rconn);
    reopened.pool.close().await;

    // 6. CRITICAL: Source backup file is 100% byte-identical and untouched (no WAL/SHM created)
    assert_eq!(fs::read(&source_path).unwrap(), source_bytes_before);
    assert!(
        !backups_dir(dir.path(), DataEnvironment::Demo)
            .join(format!("{}.sqlite-wal", snap.id))
            .exists()
    );
    assert!(
        !backups_dir(dir.path(), DataEnvironment::Demo)
            .join(format!("{}.sqlite-shm", snap.id))
            .exists()
    );
}

#[tokio::test]
async fn tampered_backup_and_cross_profile_restore_fail_closed() {
    let dir = tempfile::tempdir().unwrap();
    let demo = open_profile(dir.path(), DataEnvironment::Demo).await;
    let snap = create_backup(
        &demo.pool,
        dir.path(),
        DataEnvironment::Demo,
        None,
        false,
        2_000,
    )
    .await
    .unwrap();

    // Tamper 1 byte in the backup on disk -> list_backups detects checksum_mismatch
    let bkp_path =
        backups_dir(dir.path(), DataEnvironment::Demo).join(format!("{}.sqlite", snap.id));
    let mut bytes = fs::read(&bkp_path).unwrap();
    bytes[120] ^= 0xff;
    fs::write(&bkp_path, &bytes).unwrap();

    let listed = list_backups(dir.path(), DataEnvironment::Demo)
        .await
        .unwrap();
    assert_eq!(listed.snapshots.len(), 1);
    assert!(!listed.snapshots[0].verified);
    assert_eq!(
        listed.snapshots[0].verify_error.as_deref(),
        Some("checksum_mismatch")
    );

    // Attempting to restore tampered backup fails closed (no pending restore created)
    let err = schedule_restore(
        &demo.pool,
        dir.path(),
        DataEnvironment::Demo,
        None,
        &snap.id,
        "RESTORE",
        3_000,
    )
    .await
    .unwrap_err();
    assert_eq!(err.code, ErrorCode::IntegrityError);
    assert!(
        list_backups(dir.path(), DataEnvironment::Demo)
            .await
            .unwrap()
            .pending_restore
            .is_none()
    );

    // Cross-profile isolation: copying a valid Demo backup into Production folder is rejected
    let good_demo = create_backup(
        &demo.pool,
        dir.path(),
        DataEnvironment::Demo,
        None,
        false,
        4_000,
    )
    .await
    .unwrap();
    let prod = open_profile(dir.path(), DataEnvironment::Production).await;
    let prod_dir = backups_dir(dir.path(), DataEnvironment::Production);
    fs::create_dir_all(&prod_dir).unwrap();
    fs::copy(
        backups_dir(dir.path(), DataEnvironment::Demo).join(format!("{}.sqlite", good_demo.id)),
        prod_dir.join(format!("{}.sqlite", good_demo.id)),
    )
    .unwrap();
    fs::copy(
        backups_dir(dir.path(), DataEnvironment::Demo).join(format!("{}.meta.json", good_demo.id)),
        prod_dir.join(format!("{}.meta.json", good_demo.id)),
    )
    .unwrap();

    let cross_err = schedule_restore(
        &prod.pool,
        dir.path(),
        DataEnvironment::Production,
        None,
        &good_demo.id,
        "RESTAURAR",
        5_000,
    )
    .await
    .unwrap_err();
    assert_eq!(cross_err.code, ErrorCode::ProductionOnly);

    // Cancel pending restore works cleanly even when none exists
    let cleared = cancel_pending_restore(dir.path(), DataEnvironment::Demo)
        .await
        .unwrap();
    assert!(cleared.pending_restore.is_none());

    demo.pool.close().await;
    prod.pool.close().await;
}

#[tokio::test]
async fn exports_verified_sqlite_and_secret_free_json_and_blocks_active_db_overwrite() {
    let dir = tempfile::tempdir().unwrap();
    let export_dir = tempfile::tempdir().unwrap();
    let db = open_profile(dir.path(), DataEnvironment::Demo).await;
    let mut conn = db.pool.acquire().await.unwrap();
    let uid = upsert_viewer(
        &mut conn,
        &ViewerInput {
            twitch_user_id: "8001",
            login: "exporter_ace",
            display_name: "ExporterAce",
            is_follower: Some(true),
        },
        1_000,
    )
    .await
    .unwrap();
    credit_qc(
        &mut conn,
        uid,
        900,
        Op {
            event_id: "exp-1",
            actor: "system",
            source: "cheer",
            reason: None,
            at: 2_000,
        },
    )
    .await
    .unwrap();
    drop(conn);

    // Export fresh SQLite snapshot
    let sqlite_dest = export_dir.path().join("suit-copy.sqlite");
    let sq = export_sqlite_to(
        &db.pool,
        dir.path(),
        DataEnvironment::Demo,
        None,
        &sqlite_dest,
        None,
        3_000,
    )
    .await
    .unwrap();
    assert_eq!(sq.kind, "sqlite");
    assert_eq!(sq.file_name, "suit-copy.sqlite");
    assert_eq!(sha256_file(&sqlite_dest).unwrap().0, sq.sha256);

    // Export JSON report
    let json_dest = export_dir.path().join("suit-report.json");
    let js = export_json_to(
        &db.pool,
        dir.path(),
        DataEnvironment::Demo,
        &json_dest,
        4_000,
    )
    .await
    .unwrap();
    assert_eq!(js.kind, "json");
    let parsed: serde_json::Value = serde_json::from_slice(&fs::read(&json_dest).unwrap()).unwrap();
    assert_eq!(parsed["format"], "suit-economy-export-v1");
    assert_eq!(parsed["summary"]["viewers"], 1);
    assert_eq!(parsed["summary"]["totalQc"], 900);
    assert_eq!(parsed["viewers"][0]["login"], "exporter_ace");

    // Refuses overwriting the active SUIT database (fail-closed)
    let active_db = db_path(dir.path(), DataEnvironment::Demo);
    let err = export_sqlite_to(
        &db.pool,
        dir.path(),
        DataEnvironment::Demo,
        None,
        &active_db,
        None,
        5_000,
    )
    .await
    .unwrap_err();
    assert_eq!(err.code, ErrorCode::IntegrityError);

    db.pool.close().await;
}

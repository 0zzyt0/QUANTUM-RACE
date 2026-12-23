//! Real, profile-isolated, fail-closed backup, restore and export engine (SQP-066, BKP-05).
//!
//! Guarantees:
//! - Every backup is created online via `VACUUM INTO` into a temporary file,
//!   immediately verified read-only (exact SUIT schema, `PRAGMA integrity_check`,
//!   `PRAGMA foreign_key_check`, `suit_db::assert_stored_values`, hash-chained
//!   `audit_logs`, environment binding and generation binding), hashed with SHA-256,
//!   and persisted atomically with its `.meta.json` sidecar under `<data_dir>/backups/<profile>/`.
//! - Listing backups always recomputes SHA-256 live from disk so any tampering or
//!   missing manifest flips `verified = false` immediately (fail-closed).
//! - Restoring NEVER opens or modifies the source backup file (strictly read-only
//!   hashing and copying into a private temporary directory for validation), always
//!   creates an automatic pre-restore safety backup of the live database first, and
//!   performs the file swap offline during startup before `AppState::open()` opens SQLite.
//! - Exporting writes verified `.sqlite` snapshots or secret-free `.json` reports to
//!   a native-dialog destination, refusing symlinks and protected SUIT paths.

use std::fs::{self, File};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use sqlx::sqlite::SqliteConnectOptions;
use sqlx::{ConnectOptions, Connection, SqlitePool};
use suit_core::{DataEnvironment, Error, ErrorCode, Millis, Result};
use tempfile::{NamedTempFile, TempDir};
use uuid::Uuid;

use crate::{maintenance, verify};

const PENDING_FILE: &str = ".pending-restore.json";
const LAST_RESTORE_FILE: &str = ".last-restore.json";
const MAX_META_BYTES: u64 = 16_384;

/// Summary of one profile-scoped SQLite backup snapshot on disk.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct BackupEntry {
    pub id: String,
    pub profile: DataEnvironment,
    pub created_at_ms: Millis,
    pub size_bytes: u64,
    pub sha256: String,
    pub sha256_short: String,
    pub verified: bool,
    pub verify_error: Option<String>,
    pub schema_version: i64,
    pub viewers: i64,
    pub total_qc: i64,
    pub total_tickets: i64,
    pub automatic: bool,
}

/// Verified restore scheduled for the next clean startup (before SQLite opens).
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct PendingRestore {
    pub backup_id: String,
    pub expected_sha256: String,
    pub profile: DataEnvironment,
    pub generation: Option<String>,
    pub safety_backup_id: String,
    pub requested_at_ms: Millis,
}

/// Outcome recorded after startup attempts to apply a scheduled restore.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct RestoreReceipt {
    pub backup_id: String,
    pub safety_backup_id: String,
    pub profile: DataEnvironment,
    pub applied_at_ms: Millis,
    pub succeeded: bool,
    pub error: Option<String>,
}

/// Real disk state returned to the `BKP-05` panel.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct BackupOverview {
    pub profile: DataEnvironment,
    pub backups_dir_label: String,
    pub snapshots: Vec<BackupEntry>,
    pub pending_restore: Option<PendingRestore>,
    pub last_restore: Option<RestoreReceipt>,
}

/// Metadata returned after a real `.sqlite` or `.json` export completes.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct ExportSummary {
    pub kind: String,
    pub file_name: String,
    pub size_bytes: u64,
    pub sha256: String,
    pub sha256_short: String,
    pub exported_at_ms: Millis,
    pub profile: DataEnvironment,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct BackupMeta {
    id: String,
    profile: DataEnvironment,
    created_at_ms: Millis,
    size_bytes: u64,
    sha256: String,
    schema_version: i64,
    viewers: i64,
    total_qc: i64,
    total_tickets: i64,
    automatic: bool,
}

#[derive(Debug, Clone, Copy)]
struct StagedMetrics {
    schema_version: i64,
    viewers: i64,
    total_qc: i64,
    total_tickets: i64,
}

fn env_slug(env: DataEnvironment) -> &'static str {
    match env {
        DataEnvironment::Demo => "demo",
        DataEnvironment::Production => "production",
    }
}

/// Profile-isolated backup directory (`<data_dir>/backups/<demo|production>`).
pub fn backups_dir(data_dir: &Path, env: DataEnvironment) -> PathBuf {
    data_dir.join("backups").join(env_slug(env))
}

/// Active SQLite database path for the given profile.
pub fn db_path(data_dir: &Path, env: DataEnvironment) -> PathBuf {
    data_dir.join(match env {
        DataEnvironment::Demo => "suit.demo.sqlite",
        DataEnvironment::Production => "suit.sqlite",
    })
}

/// Validates a single-segment backup id (no path separators or traversal).
pub fn valid_backup_id(id: &str) -> bool {
    (8..=80).contains(&id.len())
        && !id.starts_with('.')
        && id
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

/// Explicit confirmation phrase required in Rust before scheduling any restore.
pub fn is_confirm_phrase_valid(phrase: &str) -> bool {
    matches!(
        phrase.trim().to_ascii_uppercase().as_str(),
        "RESTAURAR" | "RESTORE"
    )
}

fn reject_symlink(path: &Path) -> Result<()> {
    let meta = fs::symlink_metadata(path)
        .map_err(|_| Error::new(ErrorCode::NotFound, "Backup file not found"))?;
    if meta.file_type().is_symlink() || !meta.is_file() {
        return Err(Error::integrity("Unsafe backup path"));
    }
    Ok(())
}

/// Computes lowercase hex SHA-256 and byte length strictly read-only.
pub fn sha256_file(path: &Path) -> Result<(String, u64)> {
    reject_symlink(path)?;
    let mut file = File::open(path).map_err(|_| Error::internal("Cannot read backup file"))?;
    let mut hasher = Sha256::new();
    let mut buf = [0u8; 64 * 1024];
    let mut total: u64 = 0;
    loop {
        let n = file
            .read(&mut buf)
            .map_err(|_| Error::internal("Cannot hash backup file"))?;
        if n == 0 {
            break;
        }
        hasher.update(&buf[..n]);
        total = total.saturating_add(n as u64);
    }
    Ok((hex::encode(hasher.finalize()), total))
}

fn short_hash(full: &str) -> String {
    full.chars().take(16).collect()
}

fn write_atomic(dest: &Path, bytes: &[u8]) -> Result<()> {
    let parent = dest
        .parent()
        .ok_or_else(|| Error::new(ErrorCode::InvalidArgument, "Invalid target path"))?;
    fs::create_dir_all(parent).map_err(|_| Error::internal("Cannot create destination folder"))?;
    if let Ok(meta) = fs::symlink_metadata(dest)
        && meta.file_type().is_symlink()
    {
        return Err(Error::integrity("Refusing to write through a symlink"));
    }
    let mut tmp = NamedTempFile::new_in(parent)
        .map_err(|_| Error::internal("Cannot create temporary file"))?;
    tmp.write_all(bytes)
        .map_err(|_| Error::internal("Cannot write temporary file"))?;
    tmp.as_file()
        .sync_all()
        .map_err(|_| Error::internal("Cannot sync temporary file"))?;
    tmp.persist(dest)
        .map_err(|_| Error::internal("Cannot finalize destination file"))?;
    Ok(())
}

fn copy_file_atomic(source: &Path, dest: &Path) -> Result<()> {
    reject_symlink(source)?;
    let parent = dest
        .parent()
        .ok_or_else(|| Error::new(ErrorCode::InvalidArgument, "Invalid target path"))?;
    fs::create_dir_all(parent).map_err(|_| Error::internal("Cannot create destination folder"))?;
    if let Ok(meta) = fs::symlink_metadata(dest)
        && meta.file_type().is_symlink()
    {
        return Err(Error::integrity("Refusing to write through a symlink"));
    }
    let mut src = File::open(source).map_err(|_| Error::internal("Cannot open source file"))?;
    let mut tmp = NamedTempFile::new_in(parent)
        .map_err(|_| Error::internal("Cannot create temporary copy"))?;
    std::io::copy(&mut src, &mut tmp).map_err(|_| Error::internal("Cannot copy snapshot bytes"))?;
    tmp.as_file()
        .sync_all()
        .map_err(|_| Error::internal("Cannot sync snapshot copy"))?;
    tmp.persist(dest)
        .map_err(|_| Error::internal("Cannot finalize destination file"))?;
    Ok(())
}

/// Validates a SQLite snapshot strictly via a private temporary copy so the
/// original file is NEVER opened by SQLite or mutated (no WAL/SHM, zero writes).
async fn verify_staged_sqlite(
    source: &Path,
    expected_env: DataEnvironment,
    expected_generation: Option<&str>,
    require_binding: bool,
) -> Result<(String, u64, StagedMetrics)> {
    let (before_sha, size_bytes) = sha256_file(source)?;
    if size_bytes < 100 {
        return Err(Error::integrity("Backup file is too small"));
    }
    let stage_dir =
        TempDir::new().map_err(|_| Error::internal("Cannot allocate verification staging dir"))?;
    let staged_path = stage_dir.path().join("staged.sqlite");
    fs::copy(source, &staged_path).map_err(|_| Error::internal("Cannot stage backup file"))?;

    let schema_path = staged_path.clone();
    tokio::task::spawn_blocking(move || verify::schema(&schema_path, true))
        .await
        .map_err(|_| Error::internal("Schema check failed"))?
        .map_err(|_| Error::integrity("Backup schema does not match SUIT"))?;

    let mut conn = SqliteConnectOptions::new()
        .filename(&staged_path)
        .read_only(true)
        .immutable(true)
        .pragma("trusted_schema", "OFF")
        .pragma("query_only", "ON")
        .disable_statement_logging()
        .connect()
        .await
        .map_err(|_| Error::integrity("Cannot open staged backup read-only"))?;

    let check = verify_open_connection(
        &mut conn,
        expected_env,
        expected_generation,
        require_binding,
    )
    .await;
    let _ = conn.close().await;
    let metrics = check?;

    let (after_sha, after_size) = sha256_file(source)?;
    if before_sha != after_sha || size_bytes != after_size {
        return Err(Error::new(
            ErrorCode::Conflict,
            "Source backup changed during verification",
        ));
    }
    Ok((before_sha, size_bytes, metrics))
}

async fn verify_open_connection(
    conn: &mut sqlx::SqliteConnection,
    expected_env: DataEnvironment,
    expected_generation: Option<&str>,
    require_binding: bool,
) -> Result<StagedMetrics> {
    let integrity: Vec<String> = sqlx::query_scalar("PRAGMA integrity_check")
        .fetch_all(&mut *conn)
        .await
        .map_err(|_| Error::integrity("PRAGMA integrity_check failed"))?;
    if integrity != ["ok"] {
        return Err(Error::integrity("SQLite integrity check failed"));
    }
    if sqlx::query("PRAGMA foreign_key_check")
        .fetch_optional(&mut *conn)
        .await
        .map_err(|_| Error::integrity("Foreign key check failed"))?
        .is_some()
    {
        return Err(Error::integrity("SQLite foreign key check failed"));
    }
    let stored_env: Option<String> =
        sqlx::query_scalar("SELECT value_json FROM application_settings WHERE key = 'environment'")
            .fetch_optional(&mut *conn)
            .await
            .map_err(|_| Error::integrity("Cannot read backup environment"))?;
    if stored_env.as_deref() != Some(expected_env.as_json()) {
        let code = match expected_env {
            DataEnvironment::Demo => ErrorCode::DemoOnly,
            DataEnvironment::Production => ErrorCode::ProductionOnly,
        };
        return Err(Error::new(
            code,
            "Backup belongs to a different profile environment",
        ));
    }
    suit_db::assert_stored_values(&mut *conn).await?;
    if suit_economy::audit::verify_audit_chain(&mut *conn)
        .await?
        .is_some()
    {
        return Err(Error::integrity("Audit hash chain verification failed"));
    }
    if require_binding {
        maintenance::check_binding(&mut *conn, expected_generation)
            .await
            .map_err(|_| {
                Error::integrity("Backup profile binding does not match active profile")
            })?;
    }
    let schema_version: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM database_migrations")
        .fetch_one(&mut *conn)
        .await
        .map_err(|_| Error::integrity("Cannot count schema migrations"))?;
    let (viewers, total_qc, total_tickets): (i64, i64, i64) = sqlx::query_as(
        "SELECT \
            (SELECT COUNT(*) FROM users WHERE anonymized_at IS NULL), \
            COALESCE((SELECT SUM(giveaway_qp + loyalty_qp) FROM quantum_balances), 0), \
            COALESCE((SELECT SUM(amount) FROM ticket_wallet_transactions), 0)",
    )
    .fetch_one(&mut *conn)
    .await
    .map_err(|_| Error::integrity("Cannot summarize backup balances"))?;
    Ok(StagedMetrics {
        schema_version,
        viewers,
        total_qc,
        total_tickets,
    })
}

/// Creates a verified, profile-isolated online backup using `VACUUM INTO`.
pub async fn create_backup(
    pool: &SqlitePool,
    data_dir: &Path,
    env: DataEnvironment,
    generation: Option<&str>,
    automatic: bool,
    now: Millis,
) -> Result<BackupEntry> {
    let dir = backups_dir(data_dir, env);
    fs::create_dir_all(&dir).map_err(|_| Error::internal("Cannot create backups directory"))?;
    let suffix = &Uuid::new_v4().simple().to_string()[..8];
    let prefix = if automatic { "pre-restore" } else { "bkp" };
    let id = format!("{prefix}-{}-{now}-{suffix}", env_slug(env));
    let tmp_path = dir.join(format!(".tmp-{id}.sqlite"));
    let final_path = dir.join(format!("{id}.sqlite"));
    let meta_path = dir.join(format!("{id}.meta.json"));

    let vacuum_res = sqlx::query("VACUUM INTO ?")
        .bind(tmp_path.to_string_lossy().into_owned())
        .execute(pool)
        .await;
    if let Err(err) = vacuum_res {
        let _ = fs::remove_file(&tmp_path);
        return Err(Error::internal(format!("Online backup failed: {err}")));
    }

    let verified = verify_staged_sqlite(&tmp_path, env, generation, true).await;
    let (sha256, size_bytes, metrics) = match verified {
        Ok(v) => v,
        Err(err) => {
            let _ = fs::remove_file(&tmp_path);
            return Err(err);
        }
    };

    if fs::rename(&tmp_path, &final_path).is_err() {
        let _ = fs::remove_file(&tmp_path);
        return Err(Error::internal("Cannot finalize backup snapshot file"));
    }

    let meta = BackupMeta {
        id: id.clone(),
        profile: env,
        created_at_ms: now,
        size_bytes,
        sha256: sha256.clone(),
        schema_version: metrics.schema_version,
        viewers: metrics.viewers,
        total_qc: metrics.total_qc,
        total_tickets: metrics.total_tickets,
        automatic,
    };
    let meta_bytes =
        serde_json::to_vec_pretty(&meta).map_err(|_| Error::internal("Cannot encode metadata"))?;
    write_atomic(&meta_path, &meta_bytes)?;

    Ok(BackupEntry {
        id,
        profile: env,
        created_at_ms: now,
        size_bytes,
        sha256_short: short_hash(&sha256),
        sha256,
        verified: true,
        verify_error: None,
        schema_version: metrics.schema_version,
        viewers: metrics.viewers,
        total_qc: metrics.total_qc,
        total_tickets: metrics.total_tickets,
        automatic,
    })
}

fn read_small_json<T: for<'de> Deserialize<'de>>(path: &Path) -> Option<T> {
    let meta = fs::symlink_metadata(path).ok()?;
    if meta.file_type().is_symlink() || !meta.is_file() || meta.len() > MAX_META_BYTES {
        return None;
    }
    let raw = fs::read(path).ok()?;
    serde_json::from_slice(&raw).ok()
}

/// Lists all backups for the active profile and recomputes every SHA-256 live.
pub async fn list_backups(data_dir: &Path, env: DataEnvironment) -> Result<BackupOverview> {
    let dir = backups_dir(data_dir, env);
    let label = format!("backups/{}", env_slug(env));
    if !dir.exists() {
        return Ok(BackupOverview {
            profile: env,
            backups_dir_label: label,
            snapshots: Vec::new(),
            pending_restore: None,
            last_restore: None,
        });
    }

    let pending_restore: Option<PendingRestore> = read_small_json(&dir.join(PENDING_FILE));
    let last_restore: Option<RestoreReceipt> = read_small_json(&dir.join(LAST_RESTORE_FILE));

    let mut snapshots = Vec::new();
    let entries = fs::read_dir(&dir).map_err(|_| Error::internal("Cannot read backups folder"))?;
    for entry in entries {
        let Ok(entry) = entry else {
            continue;
        };
        let path = entry.path();
        let Some(name) = path.file_name().and_then(|n| n.to_str()) else {
            continue;
        };
        if name.starts_with('.') || !name.ends_with(".sqlite") {
            continue;
        }
        let stem = &name[..name.len() - ".sqlite".len()];
        if !valid_backup_id(stem) {
            continue;
        }
        let Ok(fmeta) = fs::symlink_metadata(&path) else {
            continue;
        };
        if fmeta.file_type().is_symlink() || !fmeta.is_file() {
            continue;
        }
        let (live_sha, live_size) = match sha256_file(&path) {
            Ok(v) => v,
            Err(_) => {
                snapshots.push(BackupEntry {
                    id: stem.to_owned(),
                    profile: env,
                    created_at_ms: 0,
                    size_bytes: fmeta.len(),
                    sha256: String::new(),
                    sha256_short: "unreadable".into(),
                    verified: false,
                    verify_error: Some("unreadable".into()),
                    schema_version: 0,
                    viewers: 0,
                    total_qc: 0,
                    total_tickets: 0,
                    automatic: stem.starts_with("pre-restore-"),
                });
                continue;
            }
        };

        let meta_path = dir.join(format!("{stem}.meta.json"));
        match read_small_json::<BackupMeta>(&meta_path) {
            None => {
                snapshots.push(BackupEntry {
                    id: stem.to_owned(),
                    profile: env,
                    created_at_ms: 0,
                    size_bytes: live_size,
                    sha256_short: short_hash(&live_sha),
                    sha256: live_sha,
                    verified: false,
                    verify_error: Some("missing_metadata".into()),
                    schema_version: 0,
                    viewers: 0,
                    total_qc: 0,
                    total_tickets: 0,
                    automatic: stem.starts_with("pre-restore-"),
                });
            }
            Some(meta) => {
                let verify_error = if meta.id != stem {
                    Some("id_mismatch".into())
                } else if meta.profile != env {
                    Some("profile_mismatch".into())
                } else if meta.sha256 != live_sha || meta.size_bytes != live_size {
                    Some("checksum_mismatch".into())
                } else {
                    None
                };
                snapshots.push(BackupEntry {
                    id: stem.to_owned(),
                    profile: meta.profile,
                    created_at_ms: meta.created_at_ms,
                    size_bytes: live_size,
                    sha256_short: short_hash(&live_sha),
                    sha256: live_sha,
                    verified: verify_error.is_none(),
                    verify_error,
                    schema_version: meta.schema_version,
                    viewers: meta.viewers,
                    total_qc: meta.total_qc,
                    total_tickets: meta.total_tickets,
                    automatic: meta.automatic,
                });
            }
        }
    }

    snapshots.sort_by(|a, b| {
        b.created_at_ms
            .cmp(&a.created_at_ms)
            .then_with(|| b.id.cmp(&a.id))
    });

    Ok(BackupOverview {
        profile: env,
        backups_dir_label: label,
        snapshots,
        pending_restore,
        last_restore,
    })
}

/// Fail-closed restore scheduling:
/// 1. Validates id, confirmation phrase, manifest and live SHA-256.
/// 2. Validates the backup via a private staged copy (never touches source).
/// 3. Takes an automatic pre-restore safety backup of the current live DB.
/// 4. Writes `.pending-restore.json` atomically so the swap runs offline on startup.
pub async fn schedule_restore(
    pool: &SqlitePool,
    data_dir: &Path,
    env: DataEnvironment,
    generation: Option<&str>,
    backup_id: &str,
    confirm_phrase: &str,
    now: Millis,
) -> Result<BackupOverview> {
    if !valid_backup_id(backup_id) {
        return Err(Error::new(
            ErrorCode::InvalidArgument,
            "Invalid backup identifier",
        ));
    }
    if !is_confirm_phrase_valid(confirm_phrase) {
        return Err(Error::new(
            ErrorCode::InvalidArgument,
            "Explicit RESTAURAR / RESTORE confirmation phrase required",
        ));
    }

    let dir = backups_dir(data_dir, env);
    let source_path = dir.join(format!("{backup_id}.sqlite"));
    let meta_path = dir.join(format!("{backup_id}.meta.json"));
    reject_symlink(&source_path)?;

    let meta: BackupMeta = read_small_json(&meta_path)
        .ok_or_else(|| Error::integrity("Backup metadata missing or invalid"))?;
    if meta.id != backup_id {
        return Err(Error::integrity("Backup metadata identifier mismatch"));
    }
    if meta.profile != env {
        let code = match env {
            DataEnvironment::Demo => ErrorCode::DemoOnly,
            DataEnvironment::Production => ErrorCode::ProductionOnly,
        };
        return Err(Error::new(
            code,
            "Cross-profile restore is strictly blocked",
        ));
    }

    let (live_sha, live_size, _) =
        verify_staged_sqlite(&source_path, env, generation, true).await?;
    if live_sha != meta.sha256 || live_size != meta.size_bytes {
        return Err(Error::integrity(
            "Backup SHA-256 verification failed; restore aborted",
        ));
    }

    // Always protect current data with a verified safety backup before staging restore.
    let safety = create_backup(pool, data_dir, env, generation, true, now).await?;

    let pending = PendingRestore {
        backup_id: backup_id.to_owned(),
        expected_sha256: live_sha,
        profile: env,
        generation: generation.map(str::to_owned),
        safety_backup_id: safety.id,
        requested_at_ms: now,
    };
    let bytes = serde_json::to_vec_pretty(&pending)
        .map_err(|_| Error::internal("Cannot serialize pending restore"))?;
    write_atomic(&dir.join(PENDING_FILE), &bytes)?;

    list_backups(data_dir, env).await
}

/// Cancels a pending restore before restart.
pub async fn cancel_pending_restore(
    data_dir: &Path,
    env: DataEnvironment,
) -> Result<BackupOverview> {
    let pending_path = backups_dir(data_dir, env).join(PENDING_FILE);
    if pending_path.exists() {
        let _ = fs::remove_file(&pending_path);
    }
    list_backups(data_dir, env).await
}

/// Applies a scheduled restore offline during startup BEFORE SQLite opens.
/// Never touches the source backup file; fails closed and leaves the active
/// database untouched if any re-verification fails.
pub async fn apply_pending_restore(
    data_dir: &Path,
    env: DataEnvironment,
    generation: Option<&str>,
    now: Millis,
) -> Result<Option<RestoreReceipt>> {
    let dir = backups_dir(data_dir, env);
    let pending_path = dir.join(PENDING_FILE);
    if !pending_path.exists() {
        return Ok(None);
    }

    let pending: PendingRestore = match read_small_json(&pending_path) {
        Some(p) => p,
        None => {
            let _ = fs::remove_file(&pending_path);
            return Err(Error::integrity("Invalid pending restore descriptor"));
        }
    };

    let result = apply_pending_inner(data_dir, &dir, env, generation, &pending, now).await;
    let _ = fs::remove_file(&pending_path);

    match result {
        Ok(receipt) => {
            if let Ok(bytes) = serde_json::to_vec_pretty(&receipt) {
                let _ = write_atomic(&dir.join(LAST_RESTORE_FILE), &bytes);
            }
            Ok(Some(receipt))
        }
        Err(err) => {
            let receipt = RestoreReceipt {
                backup_id: pending.backup_id,
                safety_backup_id: pending.safety_backup_id,
                profile: env,
                applied_at_ms: now,
                succeeded: false,
                error: Some(err.message.clone()),
            };
            if let Ok(bytes) = serde_json::to_vec_pretty(&receipt) {
                let _ = write_atomic(&dir.join(LAST_RESTORE_FILE), &bytes);
            }
            Err(err)
        }
    }
}

async fn apply_pending_inner(
    data_dir: &Path,
    dir: &Path,
    env: DataEnvironment,
    generation: Option<&str>,
    pending: &PendingRestore,
    now: Millis,
) -> Result<RestoreReceipt> {
    if pending.profile != env
        || pending.generation.as_deref() != generation
        || !valid_backup_id(&pending.backup_id)
    {
        return Err(Error::integrity(
            "Pending restore does not match active profile",
        ));
    }
    let source_path = dir.join(format!("{}.sqlite", pending.backup_id));
    let (live_sha, _, _) = verify_staged_sqlite(&source_path, env, generation, true).await?;
    if live_sha != pending.expected_sha256 {
        return Err(Error::integrity(
            "Backup checksum changed before restore; active database untouched",
        ));
    }

    let target = db_path(data_dir, env);
    let stage = data_dir.join(format!(".restore-stage-{}.sqlite", Uuid::new_v4().simple()));
    let rollback = data_dir.join(format!(".restore-old-{}.sqlite", Uuid::new_v4().simple()));

    copy_file_atomic(&source_path, &stage)?;
    let (stage_sha, _) = sha256_file(&stage)?;
    if stage_sha != pending.expected_sha256 {
        let _ = fs::remove_file(&stage);
        return Err(Error::integrity("Staged restore checksum mismatch"));
    }

    // Clear stale WAL/SHM sidecars before swapping the closed SQLite file.
    for ext in ["-wal", "-shm"] {
        let sidecar = PathBuf::from(format!("{}{ext}", target.display()));
        if sidecar.exists() {
            let _ = fs::remove_file(sidecar);
        }
    }

    let had_existing = target.exists();
    if had_existing && fs::rename(&target, &rollback).is_err() {
        let _ = fs::remove_file(&stage);
        return Err(Error::internal("Cannot move active database aside"));
    }

    if fs::rename(&stage, &target).is_err() {
        if had_existing {
            let _ = fs::rename(&rollback, &target);
        }
        let _ = fs::remove_file(&stage);
        return Err(Error::internal("Cannot swap restored database into place"));
    }

    let (installed_sha, _) = sha256_file(&target)?;
    let (after_source_sha, _) = sha256_file(&source_path)?;
    if installed_sha != pending.expected_sha256 || after_source_sha != pending.expected_sha256 {
        if had_existing {
            let _ = fs::remove_file(&target);
            let _ = fs::rename(&rollback, &target);
        }
        return Err(Error::integrity(
            "Post-swap verification failed; rolled back",
        ));
    }

    if had_existing {
        let _ = fs::remove_file(&rollback);
    }

    Ok(RestoreReceipt {
        backup_id: pending.backup_id.clone(),
        safety_backup_id: pending.safety_backup_id.clone(),
        profile: env,
        applied_at_ms: now,
        succeeded: true,
        error: None,
    })
}

fn ensure_safe_export_dest(data_dir: &Path, dest: &Path) -> Result<()> {
    if !dest.is_absolute() {
        return Err(Error::new(
            ErrorCode::InvalidArgument,
            "Export destination must be an absolute path",
        ));
    }
    if let Ok(meta) = fs::symlink_metadata(dest)
        && meta.file_type().is_symlink()
    {
        return Err(Error::integrity("Refusing to export onto a symlink"));
    }
    let protected = [
        db_path(data_dir, DataEnvironment::Demo),
        db_path(data_dir, DataEnvironment::Production),
    ];
    for p in &protected {
        if dest == p
            || (dest.exists() && p.exists() && same_file::is_same_file(dest, p).unwrap_or(false))
        {
            return Err(Error::integrity(
                "Refusing to overwrite an active SUIT database",
            ));
        }
    }
    let backups_root = data_dir.join("backups");
    if dest.starts_with(&backups_root) {
        return Err(Error::integrity(
            "Export destination must be outside SUIT internal backups",
        ));
    }
    Ok(())
}

/// Exports a verified consistent `.sqlite` snapshot (either a specific verified
/// backup or a fresh online `VACUUM INTO` snapshot) to a native-chosen destination.
pub async fn export_sqlite_to(
    pool: &SqlitePool,
    data_dir: &Path,
    env: DataEnvironment,
    generation: Option<&str>,
    dest: &Path,
    backup_id: Option<&str>,
    now: Millis,
) -> Result<ExportSummary> {
    ensure_safe_export_dest(data_dir, dest)?;

    let (sha256, size_bytes) = if let Some(id) = backup_id {
        if !valid_backup_id(id) {
            return Err(Error::new(
                ErrorCode::InvalidArgument,
                "Invalid backup identifier",
            ));
        }
        let source = backups_dir(data_dir, env).join(format!("{id}.sqlite"));
        let (sha, size, _) = verify_staged_sqlite(&source, env, generation, true).await?;
        copy_file_atomic(&source, dest)?;
        (sha, size)
    } else {
        let stage = TempDir::new().map_err(|_| Error::internal("Cannot create export stage"))?;
        let tmp = stage.path().join("export.sqlite");
        sqlx::query("VACUUM INTO ?")
            .bind(tmp.to_string_lossy().into_owned())
            .execute(pool)
            .await
            .map_err(|e| Error::internal(format!("Online export failed: {e}")))?;
        let (sha, size, _) = verify_staged_sqlite(&tmp, env, generation, true).await?;
        copy_file_atomic(&tmp, dest)?;
        (sha, size)
    };

    let file_name = dest
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("suit-export.sqlite")
        .to_owned();

    Ok(ExportSummary {
        kind: "sqlite".into(),
        file_name,
        size_bytes,
        sha256_short: short_hash(&sha256),
        sha256,
        exported_at_ms: now,
        profile: env,
    })
}

/// Exports a secret-free portable JSON economic report (balances, rules,
/// giveaways, earning controls) to a native-chosen destination.
pub async fn export_json_to(
    pool: &SqlitePool,
    data_dir: &Path,
    env: DataEnvironment,
    dest: &Path,
    now: Millis,
) -> Result<ExportSummary> {
    ensure_safe_export_dest(data_dir, dest)?;

    let mut conn = pool
        .acquire()
        .await
        .map_err(|_| Error::internal("Cannot acquire database connection"))?;
    let schema_version: i64 = sqlx::query_scalar("SELECT COUNT(*) FROM database_migrations")
        .fetch_one(&mut *conn)
        .await
        .map_err(|_| Error::internal("Cannot read schema version"))?;
    let controls = suit_economy::earning_controls(&mut conn).await?;
    let (rules_version, settings) = suit_economy::earning_settings(&mut conn, now).await?;

    let viewer_rows: Vec<(String, String, bool, i64, i64, i64)> = sqlx::query_as(
        "SELECT u.login, u.display_name, u.is_follower, \
            COALESCE(b.giveaway_qp + b.loyalty_qp, 0) AS qc, \
            COALESCE(b.lifetime_giveaway_qp + b.lifetime_loyalty_qp, 0) AS lifetime_qc, \
            COALESCE((SELECT SUM(t.amount) FROM ticket_wallet_transactions t WHERE t.user_id = u.id), 0) AS tickets \
         FROM users u \
         LEFT JOIN quantum_balances b ON b.user_id = u.id \
         WHERE u.anonymized_at IS NULL \
         ORDER BY tickets DESC, qc DESC, u.login ASC",
    )
    .fetch_all(&mut *conn)
    .await
    .map_err(|_| Error::internal("Cannot export viewer balances"))?;

    let mut total_qc: i64 = 0;
    let mut total_tickets: i64 = 0;
    let viewers: Vec<serde_json::Value> = viewer_rows
        .into_iter()
        .map(
            |(login, display_name, is_follower, qc, lifetime_qc, tickets)| {
                total_qc = total_qc.saturating_add(qc);
                total_tickets = total_tickets.saturating_add(tickets);
                serde_json::json!({
                    "login": login,
                    "displayName": display_name,
                    "isFollower": is_follower,
                    "qc": qc,
                    "lifetimeQc": lifetime_qc,
                    "tickets": tickets,
                })
            },
        )
        .collect();

    let giveaway_rows: Vec<(String, String, bool, String, String, i64)> = sqlx::query_as(
        "SELECT id, name, is_public, state, prize_label, created_at \
         FROM suit_giveaways ORDER BY created_at DESC LIMIT 200",
    )
    .fetch_all(&mut *conn)
    .await
    .map_err(|_| Error::internal("Cannot export giveaways"))?;

    let giveaways: Vec<serde_json::Value> = giveaway_rows
        .into_iter()
        .map(|(id, name, is_public, state, prize_label, created_at)| {
            serde_json::json!({
                "id": id,
                "name": name,
                "isPublic": is_public,
                "state": state,
                "prizeLabel": prize_label,
                "createdAtMs": created_at,
            })
        })
        .collect();

    let payload = serde_json::json!({
        "format": "suit-economy-export-v1",
        "profile": env_slug(env),
        "exportedAtMs": now,
        "schemaVersion": schema_version,
        "rulesVersion": rules_version,
        "earningControls": controls,
        "earningSettings": settings,
        "summary": {
            "viewers": viewers.len(),
            "totalQc": total_qc,
            "totalTickets": total_tickets,
        },
        "viewers": viewers,
        "giveaways": giveaways,
    });

    let bytes = serde_json::to_vec_pretty(&payload)
        .map_err(|_| Error::internal("Cannot encode JSON export"))?;
    let sha256 = hex::encode(Sha256::digest(&bytes));
    let size_bytes = bytes.len() as u64;
    write_atomic(dest, &bytes)?;

    let file_name = dest
        .file_name()
        .and_then(|n| n.to_str())
        .unwrap_or("suit-export.json")
        .to_owned();

    Ok(ExportSummary {
        kind: "json".into(),
        file_name,
        size_bytes,
        sha256_short: short_hash(&sha256),
        sha256,
        exported_at_ms: now,
        profile: env,
    })
}

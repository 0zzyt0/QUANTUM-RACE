use std::path::{Path, PathBuf};
use std::str::FromStr;
use std::time::Duration;

use sqlx::sqlite::{SqliteConnectOptions, SqliteJournalMode, SqlitePoolOptions, SqliteSynchronous};
use sqlx::{ConnectOptions, Connection, SqliteConnection, SqlitePool};
use suit_core::{DataEnvironment, Error, ErrorCode, Millis, Result};

use crate::{checks, migrate};

const ENV_KEY: &str = "environment";

pub(crate) fn db_err(e: sqlx::Error) -> Error {
    Error::internal(format!("database error: {e}"))
}

/// Where and how to open a database file.
#[derive(Debug, Clone)]
pub struct OpenOptions {
    /// Database file. Use [`OpenOptions::in_memory`] for tests.
    pub path: PathBuf,
    /// The environment this file must belong to (demo and production never share a file).
    pub environment: DataEnvironment,
    /// Directory for automatic pre-migration backups. Defaults to `<db dir>/backups`.
    pub backup_dir: Option<PathBuf>,
    /// Clock override for tests.
    pub now: Option<Millis>,
}

impl OpenOptions {
    pub fn new(path: impl Into<PathBuf>, environment: DataEnvironment) -> Self {
        Self {
            path: path.into(),
            environment,
            backup_dir: None,
            now: None,
        }
    }
}

/// An open, migrated and verified database.
#[derive(Debug, Clone)]
pub struct Database {
    pub pool: SqlitePool,
    pub environment: DataEnvironment,
    /// Migrations applied by this open, in order.
    pub applied_migrations: Vec<&'static str>,
    /// Backup written before applying migrations to an existing file.
    pub backup_path: Option<PathBuf>,
}

/// Pragmas every connection gets (v1 `applyPragmas`). `recursive_triggers`
/// matters: with it OFF, `INSERT OR REPLACE` deletes rows without firing the
/// append-only DELETE guards (QR-030).
fn connect_options(path: &Path) -> SqliteConnectOptions {
    SqliteConnectOptions::new()
        .filename(path)
        .create_if_missing(true)
        .journal_mode(SqliteJournalMode::Wal)
        .foreign_keys(true)
        .synchronous(SqliteSynchronous::Normal)
        .busy_timeout(Duration::from_millis(5000))
        .pragma("recursive_triggers", "ON")
        .disable_statement_logging()
}

async fn stored_environment(conn: &mut SqliteConnection) -> Result<Option<DataEnvironment>> {
    let has_settings: Option<i64> = sqlx::query_scalar(
        "SELECT 1 FROM sqlite_master WHERE type='table' AND name='application_settings'",
    )
    .fetch_optional(&mut *conn)
    .await
    .map_err(db_err)?;
    if has_settings.is_none() {
        return Ok(None);
    }
    let value: Option<String> =
        sqlx::query_scalar("SELECT value_json FROM application_settings WHERE key = ?")
            .bind(ENV_KEY)
            .fetch_optional(&mut *conn)
            .await
            .map_err(db_err)?;
    match value {
        None => Ok(None),
        Some(v) => DataEnvironment::from_json(&v)
            .map(Some)
            .ok_or_else(|| Error::integrity("invalid database environment")),
    }
}

fn check_binding(stored: DataEnvironment, expected: DataEnvironment) -> Result<()> {
    if stored == expected {
        return Ok(());
    }
    let code = match stored {
        DataEnvironment::Demo => ErrorCode::DemoOnly,
        DataEnvironment::Production => ErrorCode::ProductionOnly,
    };
    Err(Error::new(
        code,
        format!(
            "Database file belongs to the {stored:?} environment, refused to open as {expected:?}"
        ),
    ))
}

/// Opens a database with the same sequence as v1 `openDatabase`:
/// environment check → pragmas → quick_check → backup → migrations → binding → stored-value checks.
pub async fn open_database(opts: OpenOptions) -> Result<Database> {
    let now = opts.now.unwrap_or_else(suit_core::now_millis);
    let existed = opts.path.exists();
    if let Some(dir) = opts.path.parent() {
        std::fs::create_dir_all(dir)
            .map_err(|e| Error::internal(format!("cannot create data dir: {e}")))?;
    }

    // 1. Check the binding read-only first: switching to WAL or migrating would
    //    already change a file that belongs to the other environment.
    if existed {
        let ro = SqliteConnectOptions::from_str("sqlite://")
            .map_err(db_err)?
            .filename(&opts.path)
            .read_only(true)
            .disable_statement_logging();
        let mut conn = ro.connect().await.map_err(db_err)?;
        let stored = stored_environment(&mut conn).await;
        conn.close().await.map_err(db_err)?;
        if let Some(stored) = stored? {
            check_binding(stored, opts.environment)?;
        }
    }

    // 2. Pragmas on a dedicated connection for the open sequence.
    let options = connect_options(&opts.path);
    let mut conn = options.connect().await.map_err(db_err)?;
    let recursive: i64 = sqlx::query_scalar("PRAGMA recursive_triggers")
        .fetch_one(&mut conn)
        .await
        .map_err(db_err)?;
    if recursive != 1 {
        return Err(Error::integrity(
            "SQLite recursive_triggers could not be enabled",
        ));
    }

    // 3. Corruption detection on existing files.
    if existed {
        checks::assert_integrity(&mut conn).await?;
    }

    // 4. Backup before pending migrations (online, consistent copy).
    let pending = migrate::pending(&mut conn).await?;
    let mut backup_path = None;
    if existed && !pending.is_empty() {
        let dir = opts
            .backup_dir
            .clone()
            .unwrap_or_else(|| opts.path.parent().unwrap_or(Path::new(".")).join("backups"));
        std::fs::create_dir_all(&dir)
            .map_err(|e| Error::internal(format!("cannot create backup dir: {e}")))?;
        let target = dir.join(format!("pre-migration-{now}.sqlite"));
        sqlx::query("VACUUM INTO ?")
            .bind(target.to_string_lossy().into_owned())
            .execute(&mut conn)
            .await
            .map_err(db_err)?;
        backup_path = Some(target);
    }

    // 5. Migrations, one transaction each.
    migrate::apply(&mut conn, &pending, now).await?;

    // 6. Bind new files; recheck the binding of existing ones.
    match stored_environment(&mut conn).await? {
        Some(stored) => check_binding(stored, opts.environment)?,
        None => {
            sqlx::query(
                "INSERT INTO application_settings (key, value_json, updated_at) VALUES (?, ?, ?)",
            )
            .bind(ENV_KEY)
            .bind(opts.environment.as_json())
            .bind(now)
            .execute(&mut conn)
            .await
            .map_err(db_err)?;
        }
    }

    // 7. Fail closed on any invalid stored value.
    checks::assert_stored_values(&mut conn).await?;
    conn.close().await.map_err(db_err)?;

    let pool = SqlitePoolOptions::new()
        .max_connections(4)
        .connect_with(options)
        .await
        .map_err(db_err)?;
    Ok(Database {
        pool,
        environment: opts.environment,
        applied_migrations: pending.iter().map(|m| m.id).collect(),
        backup_path,
    })
}

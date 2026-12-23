//! Read-only v1 diagnosis and offline, owner-confirmed profile maintenance.
pub mod backup;
pub mod maintenance;
mod obligations;
mod snapshot;
mod verify;

use serde::Serialize;
use snapshot::Snapshot;
use sqlx::{ConnectOptions, Connection, sqlite::SqliteConnectOptions};
use std::path::{Path, PathBuf};
use suit_core::DataEnvironment;

type Result<T> = std::result::Result<T, Blocker>;

/// Deliberately omit SQL, paths, private row contents and driver messages.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Blocker {
    UnsafePath,
    Busy,
    ExistingTarget,
    MissingTarget,
    ActiveGame,
    RecoveryRequired,
    Expired,
    NeedsBackup,
    SourceChanged,
    WrongEnvironment,
    UnsupportedMigrations,
    UnexpectedSchema,
    InvalidData,
    Audit,
    Wallet,
    Ledger,
    InconsistentState,
    LegacyWallet,
    Coin,
    Quiz,
    Race,
    Giveaway,
    Prize,
}

impl From<std::io::Error> for Blocker {
    fn from(_: std::io::Error) -> Self {
        Self::NeedsBackup
    }
}
impl From<rusqlite::Error> for Blocker {
    fn from(_: rusqlite::Error) -> Self {
        Self::NeedsBackup
    }
}
impl From<sqlx::Error> for Blocker {
    fn from(_: sqlx::Error) -> Self {
        Self::InvalidData
    }
}

#[derive(Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Report {
    pub environment: DataEnvironment,
    pub viewers: i64,
    pub giveaway_qc: i64,
    pub loyalty_qc: i64,
    pub wallet_tickets: i64,
    pub wallet_since: Option<i64>,
    pub pending: Pending,
    pub blockers: Vec<Blocker>,
}

#[derive(Default, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Pending {
    pub coin: i64,
    pub quiz: i64,
    pub races: i64,
    pub giveaways: i64,
    pub prizes: i64,
}

/// Native caller supplies absolute paths, including all SUIT database and
/// staging locations to exclude. Never accept these from a renderer.
/// Untrusted inputs fail with a typed error. Valid sources with outstanding
/// work return a report listing *all* business blockers.
pub async fn inspect_v1(
    source: &Path,
    expected: DataEnvironment,
    protected: &[PathBuf],
) -> Result<Report> {
    let source = source.to_owned();
    let protected = protected.to_vec();
    let (review, source, protected) = tokio::task::spawn_blocking(move || {
        let review = Snapshot::prepare(&source, &protected)?;
        verify::schema(&review.path(), false)?;
        Ok::<_, Blocker>((review, source, protected))
    })
    .await
    .map_err(|_| Blocker::NeedsBackup)??;

    // Immutable is safe only here: this private backup is closed and standalone.
    let mut db = SqliteConnectOptions::new()
        .filename(review.path())
        .read_only(true)
        .immutable(true)
        .pragma("trusted_schema", "OFF")
        .pragma("query_only", "ON")
        .disable_statement_logging()
        .connect()
        .await?;
    let result = verify::report(&mut db, expected, false).await;
    db.close().await?;
    tokio::task::spawn_blocking(move || review.check(&source, &protected))
        .await
        .map_err(|_| Blocker::NeedsBackup)??;
    result
}

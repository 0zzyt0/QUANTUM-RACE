//! IPC commands (ADR-0023 §7): `<domain>_<action>`, `Result<T, suit_core::Error>`.

use serde::Serialize;
use suit_core::{DataEnvironment, Error, ErrorCode};
use suit_db::queries::{self, GlobalBalances};
use tauri::State;

use crate::state::AppState;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AppStatus {
    version: &'static str,
    environment: DataEnvironment,
    /// `opening`, `ready` or `error`.
    database: &'static str,
    database_error: Option<Error>,
    applied_migrations: Vec<&'static str>,
}

#[tauri::command]
pub async fn app_get_status(state: State<'_, AppState>) -> Result<AppStatus, Error> {
    let (database, database_error, applied_migrations) = match state.database() {
        Some(db) => ("ready", None, db.applied_migrations.clone()),
        None => match state.open_error().await {
            Some(e) => ("error", Some(e), Vec::new()),
            None => ("opening", None, Vec::new()),
        },
    };
    Ok(AppStatus {
        version: env!("CARGO_PKG_VERSION"),
        environment: state.environment,
        database,
        database_error,
        applied_migrations,
    })
}

#[tauri::command]
pub async fn economy_get_global_balances(
    state: State<'_, AppState>,
) -> Result<GlobalBalances, Error> {
    let db = state
        .database()
        .ok_or_else(|| Error::new(ErrorCode::Conflict, "database is not open yet"))?;
    queries::global_balances(&db.pool).await
}

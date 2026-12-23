//! Desktop IPC for real, fail-closed backup, restore and export (`BKP-05`, SQP-066).
//!
//! The renderer never supplies filesystem paths: backups are addressed strictly
//! by validated single-segment IDs inside `<data_dir>/backups/<profile>/`, and
//! export targets are chosen solely via the native OS save dialog on Windows.

use std::path::{Path, PathBuf};

use suit_core::{DataEnvironment, Error, ErrorCode, now_millis};
use suit_import::backup::{
    BackupEntry, BackupOverview, ExportSummary, cancel_pending_restore, create_backup,
    export_json_to, export_sqlite_to, list_backups, schedule_restore,
};
use tauri::{Manager, State};

use crate::state::AppState;

fn require_main(window: &tauri::WebviewWindow) -> Result<(), Error> {
    if window.label() != "main" {
        return Err(Error::new(
            ErrorCode::InvalidStateTransition,
            "Backup operations require the main window",
        ));
    }
    Ok(())
}

fn require_db<'a>(state: &'a State<'_, AppState>) -> Result<&'a suit_db::Database, Error> {
    state
        .database()
        .ok_or_else(|| Error::new(ErrorCode::InvalidStateTransition, "Database is not ready"))
}

pub(crate) fn env_slug(env: DataEnvironment) -> &'static str {
    match env {
        DataEnvironment::Demo => "demo",
        DataEnvironment::Production => "production",
    }
}

#[cfg(windows)]
pub(crate) async fn pick_export_path(
    _data_dir: &Path,
    _env: DataEnvironment,
    title: String,
    default_name: String,
    filter_label: &'static str,
    ext: &'static str,
) -> Result<Option<PathBuf>, Error> {
    tokio::task::spawn_blocking(move || {
        rfd::FileDialog::new()
            .set_title(&title)
            .set_file_name(&default_name)
            .add_filter(filter_label, &[ext])
            .save_file()
    })
    .await
    .map_err(|_| Error::internal("Native save dialog failed"))
}

#[cfg(not(windows))]
pub(crate) async fn pick_export_path(
    data_dir: &Path,
    env: DataEnvironment,
    _title: String,
    default_name: String,
    _filter_label: &'static str,
    _ext: &'static str,
) -> Result<Option<PathBuf>, Error> {
    let dir = data_dir.join("exports").join(env_slug(env));
    std::fs::create_dir_all(&dir)
        .map_err(|_| Error::internal("Cannot create exports directory"))?;
    Ok(Some(dir.join(default_name)))
}

/// Lists all real backups for the active profile with live SHA-256 verification.
#[tauri::command]
pub async fn backup_list(state: State<'_, AppState>) -> Result<BackupOverview, Error> {
    list_backups(&state.data_dir, state.environment).await
}

/// Creates a verified, profile-isolated online backup (`VACUUM INTO`).
#[tauri::command]
pub async fn backup_create(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
) -> Result<BackupEntry, Error> {
    require_main(&window)?;
    let db = require_db(&state)?;
    let gen_str = state.generation().map(|id| id.to_string());
    create_backup(
        &db.pool,
        &state.data_dir,
        state.environment,
        gen_str.as_deref(),
        false,
        now_millis(),
    )
    .await
}

/// Verifies a backup fail-closed (without touching the source), takes a safety
/// pre-restore backup, and schedules the offline swap for the next startup.
#[tauri::command]
pub async fn backup_schedule_restore(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
    backup_id: String,
    confirm_phrase: String,
) -> Result<BackupOverview, Error> {
    require_main(&window)?;
    let db = require_db(&state)?;
    let gen_str = state.generation().map(|id| id.to_string());
    schedule_restore(
        &db.pool,
        &state.data_dir,
        state.environment,
        gen_str.as_deref(),
        &backup_id,
        &confirm_phrase,
        now_millis(),
    )
    .await
}

/// Cancels a pending restore before restart.
#[tauri::command]
pub async fn backup_cancel_restore(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
) -> Result<BackupOverview, Error> {
    require_main(&window)?;
    cancel_pending_restore(&state.data_dir, state.environment).await
}

/// Exports a verified `.sqlite` snapshot to a user-chosen native destination.
/// Returns `Ok(None)` when the user cancels the OS save dialog.
#[tauri::command]
pub async fn backup_export_sqlite(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
    backup_id: Option<String>,
) -> Result<Option<ExportSummary>, Error> {
    require_main(&window)?;
    let db = require_db(&state)?;
    let now = now_millis();
    let default_name = match &backup_id {
        Some(id) if suit_import::backup::valid_backup_id(id) => format!("{id}.sqlite"),
        _ => format!("suit-{}-{now}.sqlite", env_slug(state.environment)),
    };
    let Some(dest) = pick_export_path(
        &state.data_dir,
        state.environment,
        "Exportar copia SQLite verificada — SUIT".into(),
        default_name,
        "SQLite database",
        "sqlite",
    )
    .await?
    else {
        return Ok(None);
    };
    let gen_str = state.generation().map(|id| id.to_string());
    let summary = export_sqlite_to(
        &db.pool,
        &state.data_dir,
        state.environment,
        gen_str.as_deref(),
        &dest,
        backup_id.as_deref(),
        now,
    )
    .await?;
    Ok(Some(summary))
}

/// Exports a secret-free `.json` economic report to a user-chosen native destination.
/// Returns `Ok(None)` when the user cancels the OS save dialog.
#[tauri::command]
pub async fn backup_export_json(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
) -> Result<Option<ExportSummary>, Error> {
    require_main(&window)?;
    let db = require_db(&state)?;
    let now = now_millis();
    let default_name = format!("suit-economy-{}-{now}.json", env_slug(state.environment));
    let Some(dest) = pick_export_path(
        &state.data_dir,
        state.environment,
        "Exportar resumen económico JSON — SUIT".into(),
        default_name,
        "JSON report",
        "json",
    )
    .await?
    else {
        return Ok(None);
    };
    let summary = export_json_to(&db.pool, &state.data_dir, state.environment, &dest, now).await?;
    Ok(Some(summary))
}

/// Cleanly shuts down Twitch/Overlay and restarts SUIT to apply a pending restore.
#[tauri::command]
pub async fn backup_restart_app(
    window: tauri::WebviewWindow,
    app: tauri::AppHandle,
    state: State<'_, AppState>,
) -> Result<(), Error> {
    require_main(&window)?;
    let overview = list_backups(&state.data_dir, state.environment).await?;
    if overview.pending_restore.is_none() {
        return Err(Error::new(
            ErrorCode::InvalidStateTransition,
            "No pending restore to apply",
        ));
    }
    let handle = app.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(std::time::Duration::from_millis(180)).await;
        let st = handle.state::<AppState>();
        st.twitch.shutdown().await;
        st.overlay.shutdown().await;
        handle.restart();
    });
    Ok(())
}

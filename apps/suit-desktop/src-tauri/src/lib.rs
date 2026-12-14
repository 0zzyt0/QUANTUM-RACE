//! SUIT - QUANTUM PLAY! desktop shell (SQP-001, ADR-0023 §7).
//!
//! The renderer is untrusted: it only calls the typed commands registered
//! here, never SQL, the file system or the shell.

mod commands;
mod state;

use tauri::Manager;

pub fn run() {
    tauri::Builder::default()
        // Two instances would write the same SQLite file: focus the running one instead.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.set_focus();
            }
        }))
        .setup(|app| {
            let data_dir = state::data_dir(app.handle())?;
            let environment = state::environment_from_env();
            app.manage(state::AppState::new(data_dir, environment));
            let handle = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                handle.state::<state::AppState>().open().await;
            });
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::app_get_status,
            commands::app_retry_open,
            commands::economy_get_global_balances,
            commands::economy_get_viewer,
            commands::economy_set_quarantine,
        ])
        .run(tauri::generate_context!())
        .expect("error while running SUIT - QUANTUM PLAY!");
}

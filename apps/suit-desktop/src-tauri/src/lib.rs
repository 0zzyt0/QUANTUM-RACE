//! SUIT - QUANTUM PLAY! desktop shell (SQP-001, ADR-0023 §7).
//!
//! The renderer is untrusted: it only calls the typed commands registered
//! here, never SQL, the file system or the shell.

mod alerts;
mod backup;
mod banner;
mod coin;
mod commands;
mod datahack;
mod diag;
mod discord;
mod giveaway;
mod mining;
mod overlay;
mod presence;
mod profiles;
mod quiz;
mod race;
mod race_music;
mod state;
mod twitch;

use tauri::{AppHandle, Manager, Runtime};

/// The only window whose renderer calls the app's commands.
const MAIN_WINDOW: &str = "main";

/// Creates the `main` window from `tauri.conf.json`, where it is declared with
/// `create: false`, once the state its commands read is registered (SQP-074).
///
/// Tauri builds the windows of the config before `setup` runs, and `setup`
/// can block for minutes on the native profile-maintenance dialogs and the
/// pending restore before `AppState` exists. A window created that early
/// polled `app_get_status` into `state not managed` rejections, each one a
/// WARN in the diagnostic log. Calling this after `app.manage` means the
/// renderer never runs without its state.
fn open_main_window<R: Runtime>(app: &AppHandle<R>) -> tauri::Result<()> {
    if app.get_webview_window(MAIN_WINDOW).is_some() {
        return Ok(());
    }
    let config = app
        .config()
        .app
        .windows
        .iter()
        .find(|w| w.label == MAIN_WINDOW)
        .ok_or(tauri::Error::WindowNotFound)?
        .clone();
    tauri::WebviewWindowBuilder::from_config(app, &config)?.build()?;
    Ok(())
}

pub fn run() {
    tauri::Builder::default()
        // Two instances would write the same SQLite file: focus the running one instead.
        .plugin(tauri_plugin_single_instance::init(|app, _args, _cwd| {
            if let Some(window) = app.get_webview_window(MAIN_WINDOW) {
                let _ = window.unminimize();
                let _ = window.set_focus();
            }
        }))
        .setup(|app| {
            let data_dir = state::data_dir(app.handle())?;
            // First, so everything after it (profile maintenance included) is logged.
            diag::install(&data_dir);
            let maintenance = profiles::startup(&data_dir)?;
            let environment = maintenance.selected().map_err(profiles::failure)?;
            let generation = maintenance
                .generation()
                .map_err(profiles::failure)?
                .map(uuid::Uuid::parse_str)
                .transpose()?;
            let isolated = profiles::isolated()
                && generation.is_none()
                && !data_dir.join("profile.json").try_exists()?;
            let environment = if isolated {
                state::environment_from_env()
            } else {
                environment
            };
            let gen_str = generation.map(|id| id.to_string());
            if let Err(err) =
                tauri::async_runtime::block_on(suit_import::backup::apply_pending_restore(
                    &data_dir,
                    environment,
                    gen_str.as_deref(),
                    suit_core::now_millis(),
                ))
            {
                tracing::error!(error = %err, "pending backup restore failed; active DB kept");
            }
            diag::session_started(environment, generation, isolated);
            let existing = maintenance.exists(environment).map_err(profiles::failure)?;
            app.manage(maintenance);
            let overlay_dir = overlay::static_dir(app.path().resource_dir().ok());
            app.manage(state::AppState::for_profile(
                data_dir,
                environment,
                overlay_dir,
                generation,
                existing,
            ));
            // Only now may the renderer exist: every command it calls finds its state.
            open_main_window(app.handle())?;
            let handle = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                let state = handle.state::<state::AppState>();
                state.open().await;
                if state.database().is_some() {
                    state.overlay.start().await;
                    state.banner.publish().await;
                    state.twitch.open().await;
                }
            });
            let handle = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                commands::publish_balances(handle).await;
            });
            let handle = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                coin::run(handle).await;
            });
            let handle = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                race::run(handle).await;
            });
            tauri::async_runtime::spawn(quiz::run(app.handle().clone()));
            tauri::async_runtime::spawn(mining::run(app.handle().clone()));
            tauri::async_runtime::spawn(datahack::run(app.handle().clone()));
            tauri::async_runtime::spawn(giveaway::run(app.handle().clone()));
            tauri::async_runtime::spawn(diag::watch(app.handle().clone()));
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            profiles::app_profile,
            commands::app_get_status,
            commands::app_retry_open,
            commands::economy_get_global_balances,
            commands::economy_get_viewer,
            commands::economy_set_quarantine,
            commands::economy_get_earning_settings,
            commands::economy_set_earning_settings,
            commands::economy_adjust_balance,
            commands::economy_reset_balances,
            commands::economy_list_viewers,
            commands::economy_list_bank_viewers,
            commands::economy_set_viewer_balances,
            commands::economy_bank_bulk_action,
            commands::economy_get_blacklist,
            commands::economy_set_blocked,
            commands::economy_get_earning_controls,
            commands::economy_set_earning_control,
            commands::twitch_get_status,
            commands::twitch_configure,
            commands::twitch_begin,
            commands::twitch_poll,
            commands::twitch_cancel,
            commands::twitch_disconnect,
            commands::twitch_switch_bot,
            commands::twitch_chat_start,
            commands::twitch_chat_stop,
            commands::overlay_get_status,
            commands::overlay_restart,
            commands::overlay_rotate_keys,
            commands::coin_get_state,
            commands::coin_open,
            commands::coin_cancel,
            commands::quiz_get_state,
            commands::quiz_open,
            commands::quiz_cancel,
            quiz::quiz_get_visual_settings,
            quiz::quiz_set_visual_settings,
            commands::mining_get_state,
            commands::datahack_get_state,
            commands::mining_open,
            commands::datahack_open,
            commands::mining_cancel,
            commands::datahack_cancel,
            commands::giveaway_get_state,
            commands::giveaway_open,
            commands::giveaway_close,
            commands::giveaway_cancel,
            commands::giveaway_draw,
            commands::giveaway_launch_roulette,
            commands::race_get_state,
            commands::race_open,
            commands::race_cancel,
            commands::race_music_list,
            commands::race_music_add,
            commands::race_music_remove,
            commands::alerts_rehearse,
            commands::alerts_get_sounds,
            commands::alerts_set_sound,
            commands::alerts_clear_sound,
            commands::discord_get_status,
            commands::discord_save_webhook,
            commands::discord_delete_webhook,
            commands::discord_set_flags,
            commands::discord_send_test,
            backup::backup_list,
            backup::backup_create,
            backup::backup_schedule_restore,
            backup::backup_cancel_restore,
            backup::backup_export_sqlite,
            backup::backup_export_json,
            backup::backup_restart_app,
            banner::banner_get_config,
            banner::banner_save_config,
            banner::banner_pick_image,
            banner::banner_get_image_preview,
            banner::banner_list_templates,
            banner::banner_save_template,
            banner::banner_delete_template,
            diag::diag_get_status,
            diag::diag_export,
            diag::diag_report_ui,
        ])
        .build(tauri::generate_context!())
        .expect("error while building SUIT - QUANTUM PLAY!")
        .run(|app, event| {
            if let tauri::RunEvent::Exit = event {
                // Leave the channel and let the auth service finish queued
                // credential writes before the process ends.
                let state = app.state::<state::AppState>();
                tauri::async_runtime::block_on(async {
                    state.twitch.shutdown().await;
                    state.overlay.shutdown().await;
                });
                diag::session_ended();
            }
        });
}

#[cfg(test)]
mod tests {
    use super::*;
    use suit_core::DataEnvironment;
    use tauri::test::{INVOKE_KEY, MockRuntime, get_ipc_response, mock_builder, mock_context};
    use tauri::utils::config::WindowConfig;
    use tauri::webview::InvokeRequest;

    /// A mock app with the real `main` window config and `app_get_status`.
    fn mock_app() -> tauri::App<MockRuntime> {
        let real: serde_json::Value =
            serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        let main: WindowConfig = serde_json::from_value(real["app"]["windows"][0].clone()).unwrap();
        let mut context = mock_context(tauri::test::noop_assets());
        context.config_mut().app.windows = vec![main];
        mock_builder()
            .invoke_handler(tauri::generate_handler![commands::app_get_status])
            .build(context)
            .unwrap()
    }

    fn get_status(window: &tauri::WebviewWindow<MockRuntime>) -> Result<String, String> {
        get_ipc_response(
            window,
            InvokeRequest {
                cmd: "app_get_status".into(),
                callback: tauri::ipc::CallbackFn(0),
                error: tauri::ipc::CallbackFn(1),
                url: "tauri://localhost".parse().unwrap(),
                body: tauri::ipc::InvokeBody::default(),
                headers: Default::default(),
                invoke_key: INVOKE_KEY.to_string(),
            },
        )
        .map(|body| body.deserialize::<serde_json::Value>().unwrap()["database"].to_string())
        .map_err(|e| e.to_string())
    }

    #[test]
    fn the_real_config_does_not_create_main_before_setup() {
        let real: serde_json::Value =
            serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        let main = &real["app"]["windows"][0];
        assert_eq!(main["label"], MAIN_WINDOW);
        assert_eq!(main["create"], false, "setup opens it after app.manage");
    }

    #[test]
    fn main_appears_only_once_its_state_is_managed() {
        let app = mock_app();
        let handle = app.handle();
        // Setup is still blocked (profile dialogs, restore): no renderer yet.
        assert!(handle.get_webview_window(MAIN_WINDOW).is_none());

        let dir = tempfile::tempdir().unwrap();
        handle.manage(state::AppState::new(
            dir.path().to_path_buf(),
            DataEnvironment::Demo,
            dir.path().join("no-overlay"),
        ));
        open_main_window(handle).unwrap();
        let window = handle.get_webview_window(MAIN_WINDOW).expect("main window");
        // Its first poll gets a status, never `state not managed`.
        assert_eq!(get_status(&window).unwrap(), "\"opening\"");

        tauri::async_runtime::block_on(handle.state::<state::AppState>().open());
        assert_eq!(get_status(&window).unwrap(), "\"ready\"");

        // A second call (e.g. a retried setup step) keeps the one window.
        open_main_window(handle).unwrap();
        assert_eq!(handle.webview_windows().len(), 1);
    }

    /// The failure seen in the first production log, kept as documentation:
    /// a window that exists before `app.manage` gets rejected polls.
    #[test]
    fn a_window_before_the_state_is_what_logged_the_warning() {
        let app = mock_app();
        let handle = app.handle();
        open_main_window(handle).unwrap();
        let window = handle.get_webview_window(MAIN_WINDOW).unwrap();
        let err = get_status(&window).unwrap_err();
        assert!(err.contains("state not managed"), "{err}");
    }
}

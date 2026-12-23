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

//! IPC commands (ADR-0023 §7): `<domain>_<action>`, `Result<T, suit_core::Error>`.

use serde::{Deserialize, Serialize};
use suit_core::{DataEnvironment, Error, ErrorCode};
use suit_db::queries::{self, GlobalBalances};
use suit_economy::ViewerSummary;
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

/// Tries to open the database again after a failure (the boot screen's
/// "Reintentar"). The result shows up in `app_get_status`.
#[tauri::command]
pub async fn app_retry_open(
    app: tauri::AppHandle,
    state: State<'_, AppState>,
) -> Result<(), Error> {
    if state.reset_for_retry().await {
        tauri::async_runtime::spawn(async move {
            use tauri::Manager;
            let state = app.state::<AppState>();
            state.open().await;
            if state.database().is_some() {
                state.overlay.start().await;
                state.twitch.open().await;
            }
        });
    }
    Ok(())
}

fn open_db(state: &AppState) -> Result<&suit_db::Database, Error> {
    state
        .database()
        .ok_or_else(|| Error::new(ErrorCode::Conflict, "database is not open yet"))
}

fn db_error(e: sqlx::Error) -> Error {
    Error::internal(format!("database error: {e}"))
}

#[tauri::command]
pub async fn economy_get_global_balances(
    state: State<'_, AppState>,
) -> Result<GlobalBalances, Error> {
    queries::global_balances(&open_db(&state)?.pool).await
}

/// A viewer's wallet and status, by Twitch login. `None` if unknown.
#[tauri::command]
pub async fn economy_get_viewer(
    state: State<'_, AppState>,
    login: String,
) -> Result<Option<ViewerSummary>, Error> {
    let mut conn = open_db(&state)?.pool.acquire().await.map_err(db_error)?;
    suit_economy::find_viewer(&mut conn, &login).await
}

/// Puts a viewer in quarantine or releases them. The reason is audited.
#[tauri::command]
pub async fn economy_set_quarantine(
    state: State<'_, AppState>,
    login: String,
    quarantined: bool,
    reason: String,
) -> Result<ViewerSummary, Error> {
    let mut tx = open_db(&state)?.pool.begin().await.map_err(db_error)?;
    let viewer = suit_economy::find_viewer(&mut tx, &login)
        .await?
        .ok_or_else(|| Error::new(ErrorCode::NotFound, "viewer not found"))?;
    let event_id = format!("operator:{}", uuid::Uuid::new_v4());
    suit_economy::set_quarantine(
        &mut tx,
        viewer.user_id,
        quarantined,
        &event_id,
        &reason,
        "owner",
        suit_core::now_millis(),
    )
    .await?;
    let updated = suit_economy::find_viewer(&mut tx, &login)
        .await?
        .ok_or_else(|| Error::internal("viewer disappeared"))?;
    tx.commit().await.map_err(db_error)?;
    Ok(updated)
}

fn main_window_only(window: &tauri::WebviewWindow) -> Result<(), Error> {
    if window.label() == "main" {
        Ok(())
    } else {
        Err(Error::new(
            ErrorCode::InvalidStateTransition,
            "economy administration unavailable",
        ))
    }
}

/// The viewer `login` names, checked to still be `user_id` so a stale screen
/// never changes someone else's balance.
async fn same_viewer(
    conn: &mut sqlx::SqliteConnection,
    login: &str,
    user_id: i64,
) -> Result<ViewerSummary, Error> {
    let viewer = suit_economy::find_viewer(conn, login)
        .await?
        .ok_or_else(|| Error::new(ErrorCode::NotFound, "viewer not found"))?;
    if viewer.user_id != user_id {
        return Err(Error::new(ErrorCode::Conflict, "viewer changed"));
    }
    Ok(viewer)
}

/// Adds or removes QC or Tickets for one viewer (SQP-062). `amount` is signed
/// and non-zero; the reason (3–500 characters) is audited.
#[tauri::command]
pub async fn economy_adjust_balance(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
    login: String,
    user_id: i64,
    kind: suit_economy::BalanceKind,
    amount: i64,
    reason: String,
) -> Result<ViewerSummary, Error> {
    main_window_only(&window)?;
    let mut tx = open_db(&state)?.pool.begin().await.map_err(db_error)?;
    same_viewer(&mut tx, &login, user_id).await?;
    let event_id = format!("operator:{}", uuid::Uuid::new_v4());
    suit_economy::adjust_balance(
        &mut tx,
        user_id,
        kind,
        amount,
        &reason,
        "owner",
        &event_id,
        suit_core::now_millis(),
    )
    .await?;
    let updated = same_viewer(&mut tx, &login, user_id).await?;
    tx.commit().await.map_err(db_error)?;
    Ok(updated)
}

/// The viewer a reset is limited to; none resets everyone.
#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ResetTarget {
    login: String,
    user_id: i64,
}

/// Resets QC and/or Tickets (Tickets: demo profiles only) for one viewer or
/// everyone, through audited debits (SQP-062).
#[tauri::command]
pub async fn economy_reset_balances(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
    target: Option<ResetTarget>,
    qc: bool,
    tickets: bool,
    reason: String,
) -> Result<suit_economy::ResetSummary, Error> {
    main_window_only(&window)?;
    let mut tx = open_db(&state)?.pool.begin().await.map_err(db_error)?;
    let user = match &target {
        Some(t) => Some(same_viewer(&mut tx, &t.login, t.user_id).await?.user_id),
        None => None,
    };
    let operation = uuid::Uuid::new_v4().to_string();
    let summary = suit_economy::reset_balances(
        &mut tx,
        suit_economy::ResetRequest {
            user,
            qc,
            tickets,
            reason: &reason,
            actor: "owner",
            operation: &operation,
            at: suit_core::now_millis(),
        },
    )
    .await?;
    tx.commit().await.map_err(db_error)?;
    Ok(summary)
}

/// One row of the Bank viewer list (`SQP-070`), combining SQLite membership
/// and wallet data with live stream presence (`is_live`).
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BankViewerRow {
    #[serde(flatten)]
    viewer: suit_economy::ViewerRow,
    is_live: bool,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct BankViewerPage {
    rows: Vec<BankViewerRow>,
    total: i64,
    live_count: usize,
    stream_live: bool,
}

/// Paged Bank viewer directory with subscriber/follower status and live
/// presence yellow-dot flag (`SQP-070`).
#[tauri::command]
pub async fn economy_list_bank_viewers(
    state: State<'_, AppState>,
    search: String,
    limit: i64,
    offset: i64,
) -> Result<BankViewerPage, Error> {
    let mut conn = open_db(&state)?.pool.acquire().await.map_err(db_error)?;
    let page = suit_economy::list_viewers(&mut conn, &search, limit, offset).await?;
    let stream_live = state.twitch.live_now().is_open();
    let live_ids = state.twitch.live_present_ids();
    let live_count = live_ids.len();
    let rows = page
        .rows
        .into_iter()
        .map(|viewer| {
            let is_live = live_ids.contains(&viewer.twitch_user_id);
            BankViewerRow { viewer, is_live }
        })
        .collect();
    Ok(BankViewerPage {
        rows,
        total: page.total,
        live_count,
        stream_live,
    })
}

/// Sets a single viewer's QC and/or Tickets to exact target amounts through
/// audited append-only ledger rows (`SQP-070`).
#[tauri::command]
pub async fn economy_set_viewer_balances(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
    target: ResetTarget,
    target_qc: Option<i64>,
    target_tickets: Option<i64>,
    reason: String,
) -> Result<ViewerSummary, Error> {
    main_window_only(&window)?;
    let mut tx = open_db(&state)?
        .pool
        .begin_with("BEGIN IMMEDIATE")
        .await
        .map_err(db_error)?;
    let user = same_viewer(&mut tx, &target.login, target.user_id)
        .await?
        .user_id;
    let operation = uuid::Uuid::new_v4().to_string();
    suit_economy::set_viewer_balances(
        &mut tx,
        suit_economy::SetBalancesRequest {
            user,
            target_qc,
            target_tickets,
            reason: &reason,
            actor: "owner",
            operation: &operation,
            at: suit_core::now_millis(),
        },
    )
    .await?;
    let updated = same_viewer(&mut tx, &target.login, target.user_id).await?;
    tx.commit().await.map_err(db_error)?;
    Ok(updated)
}

#[derive(Debug, Clone, PartialEq, Eq, Deserialize)]
#[serde(
    rename_all = "camelCase",
    rename_all_fields = "camelCase",
    tag = "type"
)]
pub enum BankBulkInput {
    Credit {
        kind: suit_economy::BalanceKind,
        amount: i64,
        only_live: bool,
    },
    Seize {
        kind: suit_economy::BalanceKind,
        amount: i64,
        only_live: bool,
    },
    ZeroAll {
        qc: bool,
        tickets: bool,
        #[serde(default)]
        only_live: bool,
    },
}

impl BankBulkInput {
    fn only_live(&self) -> bool {
        match *self {
            Self::Credit { only_live, .. }
            | Self::Seize { only_live, .. }
            | Self::ZeroAll { only_live, .. } => only_live,
        }
    }

    fn into_action_and_scope(self) -> (suit_economy::BulkBankAction, bool) {
        match self {
            Self::Credit {
                kind,
                amount,
                only_live,
            } => (
                suit_economy::BulkBankAction::Credit { kind, amount },
                only_live,
            ),
            Self::Seize {
                kind,
                amount,
                only_live,
            } => (
                suit_economy::BulkBankAction::Seize { kind, amount },
                only_live,
            ),
            Self::ZeroAll {
                qc,
                tickets,
                only_live,
            } => (
                suit_economy::BulkBankAction::ZeroAll { qc, tickets },
                only_live,
            ),
        }
    }
}

async fn execute_bank_bulk_action(
    pool: &sqlx::SqlitePool,
    input: BankBulkInput,
    live_present_ids: Option<Vec<String>>,
    reason: &str,
) -> Result<suit_economy::BulkBankSummary, Error> {
    let (action, only_live) = input.into_action_and_scope();
    let live_list: Option<Vec<String>> = if only_live {
        Some(live_present_ids.unwrap_or_default())
    } else {
        None
    };
    let mut tx = pool.begin_with("BEGIN IMMEDIATE").await.map_err(db_error)?;
    let operation = uuid::Uuid::new_v4().to_string();
    let summary = suit_economy::bulk_bank_action(
        &mut tx,
        suit_economy::BulkBankRequest {
            action,
            only_twitch_ids: live_list.as_deref(),
            reason,
            actor: "owner",
            operation: &operation,
            at: suit_core::now_millis(),
        },
    )
    .await?;
    tx.commit().await.map_err(db_error)?;
    Ok(summary)
}

/// Executes an audited global Bank action (`INGRESAR A TODOS`,
/// `REQUISAR A TODOS`, `PONER A 0 A TODOS`) inside a single atomic transaction.
#[tauri::command]
pub async fn economy_bank_bulk_action(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
    input: BankBulkInput,
    reason: String,
) -> Result<suit_economy::BulkBankSummary, Error> {
    main_window_only(&window)?;
    let live_ids = if input.only_live() {
        Some(state.twitch.live_present_ids().into_iter().collect())
    } else {
        None
    };
    execute_bank_bulk_action(&open_db(&state)?.pool, input, live_ids, &reason).await
}

/// One page of known viewers with balances and status (SQP-064).
#[tauri::command]
pub async fn economy_list_viewers(
    state: State<'_, AppState>,
    search: String,
    limit: i64,
    offset: i64,
) -> Result<suit_economy::ViewerPage, Error> {
    let mut conn = open_db(&state)?.pool.acquire().await.map_err(db_error)?;
    suit_economy::list_viewers(&mut conn, &search, limit, offset).await
}

/// The earning blacklist (SQP-064).
#[tauri::command]
pub async fn economy_get_blacklist(
    state: State<'_, AppState>,
) -> Result<Vec<suit_economy::BlockedViewer>, Error> {
    let mut conn = open_db(&state)?.pool.acquire().await.map_err(db_error)?;
    suit_economy::blocked_viewers(&mut conn).await
}

/// Adds a viewer to the blacklist or removes them, audited. Pass the Twitch
/// id shown on screen so a stale list never blocks someone else.
#[tauri::command]
pub async fn economy_set_blocked(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
    login: String,
    twitch_user_id: Option<String>,
    blocked: bool,
) -> Result<Vec<suit_economy::BlockedViewer>, Error> {
    main_window_only(&window)?;
    let mut conn = open_db(&state)?.pool.acquire().await.map_err(db_error)?;
    suit_economy::set_viewer_blocked(
        &mut conn,
        &login,
        twitch_user_id.as_deref(),
        blocked,
        "owner",
        suit_core::now_millis(),
    )
    .await
}

/// The QC amounts the streamer edits in Settings, and the rules version
/// they come from (SQP-008).
#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct EarningSettingsDto {
    version: i64,
    settings: suit_economy::EarningSettings,
}

#[tauri::command]
pub async fn economy_get_earning_settings(
    state: State<'_, AppState>,
) -> Result<EarningSettingsDto, Error> {
    let mut conn = open_db(&state)?.pool.acquire().await.map_err(db_error)?;
    let (version, settings) =
        suit_economy::earning_settings(&mut conn, suit_core::now_millis()).await?;
    Ok(EarningSettingsDto { version, settings })
}

/// Saves the amounts as a new audited rules version. Errors:
/// `INVALID_ARGUMENT` with `details.field` (and `min` / `max`).
#[tauri::command]
pub async fn economy_set_earning_settings(
    state: State<'_, AppState>,
    settings: suit_economy::EarningSettings,
) -> Result<EarningSettingsDto, Error> {
    let mut tx = open_db(&state)?.pool.begin().await.map_err(db_error)?;
    let at = suit_core::now_millis();
    let version = suit_economy::save_earning_settings(&mut tx, &settings, "owner", at).await?;
    let (_, saved) = suit_economy::earning_settings(&mut tx, at).await?;
    tx.commit().await.map_err(db_error)?;
    Ok(EarningSettingsDto {
        version,
        settings: saved,
    })
}

/// The QC and Tickets earning switches (SQP-061). A production file without
/// any saved switch reads both OFF, as in v1.
#[tauri::command]
pub async fn economy_get_earning_controls(
    state: State<'_, AppState>,
) -> Result<suit_economy::EarningControls, Error> {
    let mut conn = open_db(&state)?.pool.acquire().await.map_err(db_error)?;
    suit_economy::earning_controls(&mut conn).await
}

/// Which switch `economy_set_earning_control` changes.
#[derive(Deserialize, Clone, Copy)]
#[serde(rename_all = "camelCase")]
pub enum EarningSwitch {
    Qc,
    Tickets,
}

/// Turns one earning switch on or off, audited as
/// `earning.control_changed`. Only the main window may change it.
#[tauri::command]
pub async fn economy_set_earning_control(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
    kind: EarningSwitch,
    enabled: bool,
) -> Result<suit_economy::EarningControls, Error> {
    if window.label() != "main" {
        return Err(Error::new(
            ErrorCode::InvalidStateTransition,
            "earning switches unavailable",
        ));
    }
    let kind = match kind {
        EarningSwitch::Qc => suit_economy::EarningKind::Qc,
        EarningSwitch::Tickets => suit_economy::EarningKind::Tickets,
    };
    let mut conn = open_db(&state)?.pool.acquire().await.map_err(db_error)?;
    suit_economy::set_earning_control(&mut conn, kind, enabled, "owner", suit_core::now_millis())
        .await
}

// ---- Twitch (SQP-004c). No token or device code ever crosses IPC. ----

use crate::twitch::{ActivationDto, PollDto, RoleName, TwitchStatus};

#[tauri::command]
pub async fn twitch_get_status(state: State<'_, AppState>) -> Result<TwitchStatus, Error> {
    Ok(state.twitch.status().await)
}

/// Saves `{clientId, botLogin}` for this profile and reopens the auth service.
/// The channel is fixed (`0zzyt0`). Stops the chat if the values change.
#[tauri::command]
pub async fn twitch_configure(
    state: State<'_, AppState>,
    client_id: String,
    bot_login: String,
) -> Result<TwitchStatus, Error> {
    state.twitch.configure(&client_id, &bot_login).await
}

/// Starts device pairing: the UI shows `userCode` and opens `url`.
#[tauri::command]
pub async fn twitch_begin(
    state: State<'_, AppState>,
    role: RoleName,
) -> Result<ActivationDto, Error> {
    state.twitch.begin(role).await
}

/// Call no sooner than `pollAfterMs` / `retryInMs`.
#[tauri::command]
pub async fn twitch_poll(state: State<'_, AppState>, role: RoleName) -> Result<PollDto, Error> {
    state.twitch.poll(role).await
}

#[tauri::command]
pub async fn twitch_cancel(
    state: State<'_, AppState>,
    role: RoleName,
) -> Result<TwitchStatus, Error> {
    state.twitch.cancel(role).await
}

#[tauri::command]
pub async fn twitch_disconnect(
    state: State<'_, AppState>,
    role: RoleName,
) -> Result<TwitchStatus, Error> {
    state.twitch.disconnect(role).await
}

/// Replaces the bot with another Twitch account (SQP-006c). `confirm` must
/// be true, set only after the UI asked the streamer. Then poll / cancel the
/// Bot role as an ordinary pairing.
#[tauri::command]
pub async fn twitch_switch_bot(
    state: State<'_, AppState>,
    bot_login: String,
    confirm: bool,
) -> Result<ActivationDto, Error> {
    state.twitch.switch_bot(&bot_login, confirm).await
}

#[tauri::command]
pub async fn twitch_chat_start(state: State<'_, AppState>) -> Result<TwitchStatus, Error> {
    let pool = state
        .database()
        .ok_or_else(|| {
            Error::new(ErrorCode::Conflict, "database is not open yet")
                .with_details(serde_json::json!({ "twitch": "DATABASE_NOT_READY" }))
        })?
        .pool
        .clone();
    state.twitch.chat_start(pool).await
}

#[tauri::command]
pub async fn twitch_chat_stop(state: State<'_, AppState>) -> Result<TwitchStatus, Error> {
    Ok(state.twitch.chat_stop().await)
}

/// The OBS overlay server: running or why not, and the OBS URLs. Each URL
/// carries its scope's key, so the page shows it like a password.
#[tauri::command]
pub async fn overlay_get_status(
    state: State<'_, AppState>,
) -> Result<crate::overlay::OverlayStatus, Error> {
    Ok(state.overlay.status().await)
}

/// Starts the overlay server again (e.g. after freeing the port).
#[tauri::command]
pub async fn overlay_restart(
    state: State<'_, AppState>,
) -> Result<crate::overlay::OverlayStatus, Error> {
    Ok(state.overlay.start().await)
}

/// New keys for every OBS source. `confirm` must be true: every source in
/// OBS has to be updated with its new URL afterwards.
#[tauri::command]
pub async fn overlay_rotate_keys(
    state: State<'_, AppState>,
    confirm: bool,
) -> Result<crate::overlay::OverlayStatus, Error> {
    state.overlay.rotate_keys(confirm).await
}

/// Keeps the `balance` overlay current: the global totals, re-read every
/// few seconds and published only when they change.
pub async fn publish_balances(app: tauri::AppHandle) {
    use tauri::Manager;
    let mut last = None;
    loop {
        tokio::time::sleep(crate::overlay::BALANCE_REFRESH).await;
        let state = app.state::<AppState>();
        let Some(db) = state.database() else { continue };
        let Ok(balances) = queries::global_balances(&db.pool).await else {
            continue;
        };
        let key = (balances.qc, balances.tickets, balances.wallets);
        if last != Some(key) {
            last = Some(key);
            state.overlay.hub.publish_snapshot(
                suit_overlay::View::Balance,
                crate::overlay::balance_payload(&balances, state.environment),
            );
        }
    }
}

/// Cara o Cruz (SQP-028): the open round, or the last one that ended.
#[tauri::command]
pub async fn coin_get_state(state: State<'_, AppState>) -> Result<crate::coin::CoinStatus, Error> {
    let db = open_db(&state)?;
    state
        .coin
        .status(
            &db.pool,
            &|| state.twitch.live_now(),
            suit_core::now_millis(),
        )
        .await
}

/// Opens a round while the stream is live. Errors: `INVALID_ARGUMENT`,
/// `GAME_ACTIVE`, `EARNING_PAUSED`, `INVALID_STATE_TRANSITION` (Tickets
/// without the wallet, or `details.reason = "offline"`).
#[tauri::command]
pub async fn coin_open(
    state: State<'_, AppState>,
    kind: suit_games::RewardKind,
    amount: i64,
    seconds: i64,
) -> Result<suit_games::CoinView, Error> {
    let db = open_db(&state)?;
    state
        .coin
        .open(
            &db.pool,
            &|| state.twitch.live_now(),
            kind,
            amount,
            seconds,
            suit_core::now_millis(),
        )
        .await
}

/// Cancels the round `id`; a stale id never cancels a newer round.
#[tauri::command]
pub async fn coin_cancel(
    state: State<'_, AppState>,
    id: String,
) -> Result<suit_games::CoinView, Error> {
    let db = open_db(&state)?;
    state
        .coin
        .cancel(&db.pool, &id, suit_core::now_millis())
        .await
}

/// The race page: the live race (or the last one) and whether one may open.
#[tauri::command]
pub async fn race_get_state(state: State<'_, AppState>) -> Result<crate::race::RaceStatus, Error> {
    let db = open_db(&state)?;
    state
        .race
        .status(
            &db.pool,
            &|| state.twitch.live_now(),
            suit_core::now_millis(),
        )
        .await
}

/// Opens a race lobby; only while the stream is live.
#[tauri::command]
pub async fn race_open(
    state: State<'_, AppState>,
    config: suit_games::race::round::RaceConfig,
) -> Result<suit_games::race::round::RaceView, Error> {
    let db = open_db(&state)?;
    state
        .race
        .open(
            &db.pool,
            &|| state.twitch.live_now(),
            config,
            suit_core::now_millis(),
        )
        .await
}

/// Cancels the race `id` and refunds every fee; a stale id never cancels a
/// newer race.
#[tauri::command]
pub async fn race_cancel(
    state: State<'_, AppState>,
    id: String,
) -> Result<suit_games::race::round::RaceView, Error> {
    let db = open_db(&state)?;
    state
        .race
        .cancel(&db.pool, &id, suit_core::now_millis())
        .await
}

/// The streamer's own Race songs (SQP-045).
#[tauri::command]
pub async fn race_music_list(
    state: State<'_, AppState>,
) -> Result<crate::race_music::RaceMusicStatus, Error> {
    Ok(crate::race_music::status(&state.overlay.music))
}

/// Adds a song from a file the streamer picked. The file's bytes are the
/// raw request body (the renderer never sends a path); its display name is
/// the percent-encoded `x-race-song-name` header. Only OGG, MP3 and WAV are
/// kept, recognized by their content.
#[tauri::command]
pub async fn race_music_add(
    state: State<'_, AppState>,
    request: tauri::ipc::Request<'_>,
) -> Result<crate::race_music::RaceMusicStatus, Error> {
    let name = request
        .headers()
        .get("x-race-song-name")
        .and_then(|v| v.to_str().ok())
        .map(crate::race_music::decode_name)
        .unwrap_or_default();
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err(Error::new(
            ErrorCode::InvalidArgument,
            "the song must be sent as raw bytes",
        ));
    };
    let bytes = bytes.clone();
    let store = state.overlay.music.clone();
    tokio::task::spawn_blocking(move || crate::race_music::add(&store, &name, &bytes))
        .await
        .map_err(|_| Error::internal("the song could not be stored"))?
}

/// Removes a song, unless the race in progress plays it.
#[tauri::command]
pub async fn race_music_remove(
    state: State<'_, AppState>,
    id: String,
) -> Result<crate::race_music::RaceMusicStatus, Error> {
    let playing = state.race.playing_song().await;
    crate::race_music::remove(&state.overlay.music, &id, playing.as_deref())
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AlertRehearsal {
    /// Whether the overlay server is up; if not, no OBS page can show it.
    overlay_running: bool,
}

/// Sends a test alert of `kind` to the OBS alerts page (SQP-036). It carries
/// made-up names and a TEST tag, so it never passes for a real alert, and it
/// touches no data.
#[tauri::command]
pub async fn alerts_rehearse(
    state: State<'_, AppState>,
    kind: crate::alerts::AlertKind,
) -> Result<AlertRehearsal, Error> {
    let item = crate::alerts::rehearsal(kind);
    crate::alerts::AlertPublisher::new(state.overlay.hub.clone()).publish(&item);
    Ok(AlertRehearsal {
        overlay_running: state.overlay.status().await.running,
    })
}

/// The custom alert sounds; kinds without one play their built-in sound.
#[tauri::command]
pub async fn alerts_get_sounds(
    state: State<'_, AppState>,
) -> Result<crate::alerts::AlertSoundsStatus, Error> {
    Ok(crate::alerts::sounds_status(&state.overlay.sounds))
}

/// Sets the sound of one alert kind from a file the streamer picked. The
/// file's bytes are the raw request body (the renderer never sends a path);
/// the kind is the `x-alert-kind` header. Only OGG, MP3 and WAV are kept,
/// recognized by their content.
#[tauri::command]
pub async fn alerts_set_sound(
    state: State<'_, AppState>,
    request: tauri::ipc::Request<'_>,
) -> Result<crate::alerts::AlertSoundsStatus, Error> {
    let kind = request
        .headers()
        .get("x-alert-kind")
        .and_then(|v| v.to_str().ok())
        .unwrap_or_default()
        .to_owned();
    let tauri::ipc::InvokeBody::Raw(bytes) = request.body() else {
        return Err(Error::new(
            ErrorCode::InvalidArgument,
            "the sound must be sent as raw bytes",
        ));
    };
    let bytes = bytes.clone();
    let (hub, store) = (state.overlay.hub.clone(), state.overlay.sounds.clone());
    tokio::task::spawn_blocking(move || crate::alerts::set_sound(&hub, &store, &kind, &bytes))
        .await
        .map_err(|_| Error::internal("the sound could not be stored"))?
}

/// Back to the built-in sound for `kind`.
#[tauri::command]
pub async fn alerts_clear_sound(
    state: State<'_, AppState>,
    kind: String,
) -> Result<crate::alerts::AlertSoundsStatus, Error> {
    crate::alerts::clear_sound(&state.overlay.hub, &state.overlay.sounds, &kind)
}

#[tauri::command]
pub async fn quiz_get_state(state: State<'_, AppState>) -> Result<crate::quiz::Status, Error> {
    let db = open_db(&state)?;
    state
        .quiz
        .status(&db.pool, &|| state.twitch.live_now())
        .await
}

#[tauri::command]
pub async fn quiz_open(
    state: State<'_, AppState>,
    config: suit_games::quiz::Config,
    bank: String,
) -> Result<suit_games::quiz::View, Error> {
    let db = open_db(&state)?;
    state
        .quiz
        .open(&db.pool, &|| state.twitch.live_now(), config, &bank)
        .await
}

#[tauri::command]
pub async fn quiz_cancel(
    state: State<'_, AppState>,
    id: String,
) -> Result<suit_games::quiz::View, Error> {
    let db = open_db(&state)?;
    state.quiz.cancel(&db.pool, &id).await
}

/// Minería Loca (SQP-047b): the current or last game and whether the
/// stream is live.
#[tauri::command]
pub async fn mining_get_state(state: State<'_, AppState>) -> Result<crate::mining::Status, Error> {
    let db = open_db(&state)?;
    state
        .mining
        .status(&db.pool, &|| state.twitch.live_now())
        .await
}

/// Opens a Mining lobby. Needs the live stream; refused while another game
/// takes entries.
#[tauri::command]
pub async fn mining_open(
    state: State<'_, AppState>,
    config: suit_games::mining::Config,
) -> Result<suit_games::mining::View, Error> {
    let db = open_db(&state)?;
    state
        .mining
        .open(&db.pool, &|| state.twitch.live_now(), config)
        .await
}

/// Cancels the named game and refunds every fee.
#[tauri::command]
pub async fn mining_cancel(
    state: State<'_, AppState>,
    id: String,
) -> Result<suit_games::mining::View, Error> {
    let db = open_db(&state)?;
    state.mining.cancel(&db.pool, &id).await
}

/// DataHack (SQP-048): the current or last game and whether the
/// stream is live.
#[tauri::command]
pub async fn datahack_get_state(
    state: State<'_, AppState>,
) -> Result<crate::datahack::Status, Error> {
    let db = open_db(&state)?;
    state
        .datahack
        .status(&db.pool, &|| state.twitch.live_now())
        .await
}

/// Opens a DataHack lobby. Needs the live stream; refused while another game
/// takes entries.
#[tauri::command]
pub async fn datahack_open(
    state: State<'_, AppState>,
    config: suit_games::datahack::Config,
    source: suit_games::datahack::Source,
) -> Result<suit_games::datahack::View, Error> {
    let db = open_db(&state)?;
    state
        .datahack
        .open(&db.pool, &|| state.twitch.live_now(), config, source)
        .await
}

/// Cancels the named game and refunds every fee.
#[tauri::command]
pub async fn datahack_cancel(
    state: State<'_, AppState>,
    id: String,
) -> Result<suit_games::datahack::View, Error> {
    let db = open_db(&state)?;
    state.datahack.cancel(&db.pool, &id).await
}

/// Giveaways (SQP-049): the open giveaway, or else the last one.
#[tauri::command]
pub async fn giveaway_get_state(
    state: State<'_, AppState>,
) -> Result<crate::giveaway::Status, Error> {
    let db = open_db(&state)?;
    crate::giveaway::status(&db.pool).await
}

/// Opens a giveaway (monthly or public). Refused while another one is open.
#[tauri::command]
pub async fn giveaway_open(
    state: State<'_, AppState>,
    input: suit_giveaway::store::NewGiveaway,
) -> Result<suit_giveaway::store::View, Error> {
    let db = open_db(&state)?;
    let view = crate::giveaway::open(&db.pool, input).await?;
    state.discord.notify_giveaway_created(&view);
    Ok(view)
}

/// Closes entries of the named giveaway now.
#[tauri::command]
pub async fn giveaway_close(
    state: State<'_, AppState>,
    id: String,
) -> Result<suit_giveaway::store::View, Error> {
    let db = open_db(&state)?;
    crate::giveaway::close(&db.pool, &id).await
}

/// Cancels the named giveaway and refunds every Ticket entry.
#[tauri::command]
pub async fn giveaway_cancel(
    state: State<'_, AppState>,
    id: String,
    reason: String,
) -> Result<suit_giveaway::store::View, Error> {
    let db = open_db(&state)?;
    crate::giveaway::cancel(&db.pool, &id, &reason).await
}

/// Draws the winner of the named closed giveaway, once.
#[tauri::command]
pub async fn giveaway_draw(
    state: State<'_, AppState>,
    id: String,
) -> Result<suit_giveaway::store::View, Error> {
    let db = open_db(&state)?;
    let view = crate::giveaway::draw(&db.pool, &id).await?;
    state.discord.notify_giveaway_winner(&view);
    Ok(view)
}

/// Discord webhook status (strictly masked) and persistent announcement flags (SQP-060).
#[tauri::command]
pub async fn discord_get_status(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
) -> Result<suit_discord::DiscordStatus, Error> {
    if window.label() != "main" {
        return Err(Error::new(
            ErrorCode::InvalidStateTransition,
            "Discord unavailable",
        ));
    }
    state.discord.status().await
}

/// Validates and stores a Discord webhook URL in the OS credential vault.
#[tauri::command]
pub async fn discord_save_webhook(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
    webhook_url: String,
) -> Result<suit_discord::DiscordStatus, Error> {
    if window.label() != "main" {
        return Err(Error::new(
            ErrorCode::InvalidStateTransition,
            "Discord unavailable",
        ));
    }
    state.discord.save_webhook(&webhook_url).await
}

/// Removes the stored Discord webhook from the OS credential vault.
#[tauri::command]
pub async fn discord_delete_webhook(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
) -> Result<suit_discord::DiscordStatus, Error> {
    if window.label() != "main" {
        return Err(Error::new(
            ErrorCode::InvalidStateTransition,
            "Discord unavailable",
        ));
    }
    state.discord.delete_webhook().await
}

/// Persists Discord announcement flags for the active profile.
#[tauri::command]
pub async fn discord_set_flags(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
    flags: suit_discord::DiscordFlags,
) -> Result<suit_discord::DiscordStatus, Error> {
    if window.label() != "main" {
        return Err(Error::new(
            ErrorCode::InvalidStateTransition,
            "Discord unavailable",
        ));
    }
    state.discord.set_flags(flags).await
}

/// Sends a test webhook post (simulated in DEMO; real HTTPS POST in PRODUCTION).
#[tauri::command]
pub async fn discord_send_test(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
) -> Result<suit_discord::DeliveryOutcome, Error> {
    if window.label() != "main" {
        return Err(Error::new(
            ErrorCode::InvalidStateTransition,
            "Discord unavailable",
        ));
    }
    state.discord.send_test().await
}

#[cfg(test)]
mod bank_bulk_tests {
    use suit_core::DataEnvironment;
    use suit_db::{OpenOptions, open_database};

    use super::*;

    const T0: i64 = 1_765_700_000_000;

    #[test]
    fn bank_bulk_input_accepts_ui_camel_case_payloads_and_rejects_snake_case() {
        let credit_json = r#"{"type":"credit","kind":"qc","amount":500,"onlyLive":true}"#;
        let credit_live: BankBulkInput = serde_json::from_str(credit_json).unwrap();
        assert_eq!(
            credit_live,
            BankBulkInput::Credit {
                kind: suit_economy::BalanceKind::Qc,
                amount: 500,
                only_live: true,
            }
        );

        let seize_json = r#"{"type":"seize","kind":"tickets","amount":25,"onlyLive":false}"#;
        let seize_all: BankBulkInput = serde_json::from_str(seize_json).unwrap();
        assert_eq!(
            seize_all,
            BankBulkInput::Seize {
                kind: suit_economy::BalanceKind::Tickets,
                amount: 25,
                only_live: false,
            }
        );

        let zero_json = r#"{"type":"zeroAll","qc":true,"tickets":false,"onlyLive":false}"#;
        let zero_unified: BankBulkInput = serde_json::from_str(zero_json).unwrap();
        assert_eq!(
            zero_unified,
            BankBulkInput::ZeroAll {
                qc: true,
                tickets: false,
                only_live: false,
            }
        );

        let zero_compat_json = r#"{"type":"zeroAll","qc":true,"tickets":true}"#;
        let zero_compat: BankBulkInput = serde_json::from_str(zero_compat_json).unwrap();
        assert!(!zero_compat.only_live());

        // Regression guard: snake_case or missing onlyLive on credit/seize must be rejected,
        // never silently defaulted to applying to all viewers.
        let legacy_snake = r#"{"type":"credit","kind":"qc","amount":500,"only_live":true}"#;
        assert!(serde_json::from_str::<BankBulkInput>(legacy_snake).is_err());

        let missing_only_live = r#"{"type":"seize","kind":"qc","amount":100}"#;
        assert!(serde_json::from_str::<BankBulkInput>(missing_only_live).is_err());
    }

    #[tokio::test]
    async fn bank_bulk_action_executes_only_live_and_all_scopes_atomically() {
        let dir = tempfile::tempdir().unwrap();
        let mut opts = OpenOptions::new(dir.path().join("suit.sqlite"), DataEnvironment::Demo);
        opts.now = Some(T0);
        let db = open_database(opts).await.unwrap();
        let mut conn = db.pool.acquire().await.unwrap();
        suit_economy::ensure_rules(&mut conn, T0 - 60_000)
            .await
            .unwrap();

        let live_uid = sqlx::query(
            "INSERT INTO users (twitch_user_id, login, display_name, is_follower, created_at, updated_at) \
             VALUES ('tw-live', 'livepilot', 'LivePilot', 1, ?, ?)",
        )
        .bind(T0)
        .bind(T0)
        .execute(&mut *conn)
        .await
        .unwrap()
        .last_insert_rowid();

        let offline_uid = sqlx::query(
            "INSERT INTO users (twitch_user_id, login, display_name, is_follower, created_at, updated_at) \
             VALUES ('tw-offline', 'offlinepilot', 'OfflinePilot', 1, ?, ?)",
        )
        .bind(T0)
        .bind(T0)
        .execute(&mut *conn)
        .await
        .unwrap()
        .last_insert_rowid();
        drop(conn);

        // 1) Credit ONLY live viewers via exact UI JSON payload.
        let raw = r#"{"type":"credit","kind":"qc","amount":500,"onlyLive":true}"#;
        let input: BankBulkInput = serde_json::from_str(raw).unwrap();
        let summary = execute_bank_bulk_action(
            &db.pool,
            input,
            Some(vec!["tw-live".to_string()]),
            "Bonus directo",
        )
        .await
        .unwrap();
        assert_eq!(summary.users, 1);
        assert_eq!(summary.changed, 1);
        assert_eq!(summary.total_moved, 500);

        let mut conn = db.pool.acquire().await.unwrap();
        assert_eq!(
            suit_economy::balances(&mut conn, suit_core::UserId(live_uid))
                .await
                .unwrap()
                .qc,
            500
        );
        assert_eq!(
            suit_economy::balances(&mut conn, suit_core::UserId(offline_uid))
                .await
                .unwrap()
                .qc,
            0
        );
        drop(conn);

        // 2) Credit ALL viewers (onlyLive: false).
        let raw = r#"{"type":"credit","kind":"qc","amount":200,"onlyLive":false}"#;
        let input: BankBulkInput = serde_json::from_str(raw).unwrap();
        let summary = execute_bank_bulk_action(&db.pool, input, None, "Bonus global")
            .await
            .unwrap();
        assert_eq!(summary.users, 2);
        assert_eq!(summary.changed, 2);
        assert_eq!(summary.total_moved, 400);

        // 3) Seize ONLY live viewers.
        let raw = r#"{"type":"seize","kind":"qc","amount":150,"onlyLive":true}"#;
        let input: BankBulkInput = serde_json::from_str(raw).unwrap();
        let summary = execute_bank_bulk_action(
            &db.pool,
            input,
            Some(vec!["tw-live".to_string()]),
            "Ajuste directo",
        )
        .await
        .unwrap();
        assert_eq!(summary.users, 1);
        assert_eq!(summary.changed, 1);
        assert_eq!(summary.total_moved, 150);

        let mut conn = db.pool.acquire().await.unwrap();
        assert_eq!(
            suit_economy::balances(&mut conn, suit_core::UserId(live_uid))
                .await
                .unwrap()
                .qc,
            550
        );
        assert_eq!(
            suit_economy::balances(&mut conn, suit_core::UserId(offline_uid))
                .await
                .unwrap()
                .qc,
            200
        );
        drop(conn);

        // 4) Unified ZeroAll across all viewers (onlyLive: false).
        let raw = r#"{"type":"zeroAll","qc":true,"tickets":false,"onlyLive":false}"#;
        let input: BankBulkInput = serde_json::from_str(raw).unwrap();
        let summary = execute_bank_bulk_action(&db.pool, input, None, "Reset temporada")
            .await
            .unwrap();
        assert_eq!(summary.users, 2);
        assert_eq!(summary.changed, 2);
        assert_eq!(summary.total_moved, 750);

        let mut conn = db.pool.acquire().await.unwrap();
        assert_eq!(
            suit_economy::balances(&mut conn, suit_core::UserId(live_uid))
                .await
                .unwrap()
                .qc,
            0
        );
        assert_eq!(
            suit_economy::balances(&mut conn, suit_core::UserId(offline_uid))
                .await
                .unwrap()
                .qc,
            0
        );
        let audit_sql = "SELECT COUNT(*) FROM audit_log WHERE action = 'bank.bulk_action'";
        let audit_count: (i64,) = sqlx::query_as(audit_sql)
            .fetch_one(&mut *conn)
            .await
            .unwrap();
        assert_eq!(audit_count.0, 4);
    }
}

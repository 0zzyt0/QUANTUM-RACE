//! Desktop wiring of the diagnostic log (SQP-072).
//!
//! [`suit_diag`] captures every `tracing` event. This module adds what only
//! the shell knows: session start and end, live/offline transitions and
//! Twitch status changes (observed from outside the Twitch hub, so it needs
//! no change to the watcher), minigame and giveaway phase changes, renderer
//! errors, and the IPC to read the status and export the log.

use std::collections::HashMap;
use std::path::Path;
use std::sync::Mutex;
use std::time::{Duration, Instant};

use serde::Deserialize;
use serde_json::Value;
use suit_core::{DataEnvironment, Error, ErrorCode, now_millis};
use suit_diag::{DiagStatus, ExportInfo, Limits};
use tauri::State;

use crate::state::AppState;

/// Log files live next to the profiles, shared by DEMO and PRODUCTION (each
/// line says which profile was active).
pub fn log_dir(data_dir: &Path) -> std::path::PathBuf {
    data_dir.join("logs")
}

/// Installs the log as early as possible. A failure must never stop the
/// app: it is reported on stderr and SUIT runs without a log.
pub fn install(data_dir: &Path) {
    if let Err(e) = suit_diag::install(&log_dir(data_dir), Limits::default()) {
        eprintln!("SUIT diagnostic log unavailable: {e}");
    }
}

pub fn env_name(env: DataEnvironment) -> &'static str {
    match env {
        DataEnvironment::Demo => "DEMO",
        DataEnvironment::Production => "PRODUCCION",
    }
}

pub fn session_started(env: DataEnvironment, generation: Option<uuid::Uuid>, isolated: bool) {
    let profile = generation.map(|g| g.to_string()).unwrap_or_default();
    tracing::info!(
        target: "suit::session",
        version = env!("CARGO_PKG_VERSION"),
        environment = env_name(env),
        profile = %profile,
        isolated,
        os = std::env::consts::OS,
        "SUIT session started"
    );
}

pub fn session_ended() {
    tracing::info!(target: "suit::session", "SUIT session ended");
    if let Some(log) = suit_diag::handle() {
        log.flush(Duration::from_secs(2));
    }
}

/// Flattens a JSON value into `path → scalar` pairs.
fn flatten(prefix: &str, v: &Value, out: &mut Vec<(String, String)>) {
    match v {
        Value::Object(map) => {
            for (k, v) in map {
                let p = if prefix.is_empty() {
                    k.clone()
                } else {
                    format!("{prefix}.{k}")
                };
                flatten(&p, v, out);
            }
        }
        Value::Array(items) if !items.is_empty() => {
            for (i, v) in items.iter().enumerate() {
                flatten(&format!("{prefix}[{i}]"), v, out);
            }
        }
        other => out.push((prefix.to_owned(), other.to_string())),
    }
}

/// `path: old → new` for every leaf that changed, appeared or disappeared.
pub fn diff(before: &Value, after: &Value) -> Vec<String> {
    let (mut a, mut b) = (Vec::new(), Vec::new());
    flatten("", before, &mut a);
    flatten("", after, &mut b);
    let old: HashMap<_, _> = a.into_iter().collect();
    let new: HashMap<_, _> = b.iter().cloned().collect();
    let mut changes: Vec<String> = b
        .iter()
        .filter(|(k, v)| old.get(k) != Some(v))
        .map(|(k, v)| format!("{k}: {} → {v}", old.get(k).map_or("∅", String::as_str)))
        .collect();
    let mut gone: Vec<String> = old
        .iter()
        .filter(|(k, _)| !new.contains_key(*k))
        .map(|(k, v)| format!("{k}: {v} → ∅"))
        .collect();
    gone.sort();
    changes.extend(gone);
    changes
}

/// The app-wide phase tracker used by the game host loops.
pub static PHASES: std::sync::LazyLock<PhaseLog> = std::sync::LazyLock::new(PhaseLog::default);

/// Logs a game view's phase change (see [`PhaseLog::observe`]).
pub fn game_view<T: serde::Serialize>(game: &'static str, view: &T) {
    if let Ok(v) = serde_json::to_value(view) {
        PHASES.observe(game, &v);
    }
}

/// Remembers the last phase seen per game and logs only real changes.
#[derive(Default)]
pub struct PhaseLog {
    last: Mutex<HashMap<&'static str, String>>,
}

fn str_of<'a>(v: &'a Value, keys: &[&str]) -> Option<&'a Value> {
    keys.iter().find_map(|k| v.get(*k).filter(|x| !x.is_null()))
}

fn plain(v: Option<&Value>) -> String {
    match v {
        Some(Value::String(s)) => s.clone(),
        Some(other) => other.to_string(),
        None => String::new(),
    }
}

impl PhaseLog {
    /// Logs `game`'s view when its id, phase, end reason or entrant count
    /// changed since the last call. Returns whether it logged.
    pub fn observe(&self, game: &'static str, view: &Value) -> bool {
        if !view.is_object() {
            // No round: remember it so the next one is logged, say nothing.
            let mut last = self.last.lock().unwrap_or_else(|e| e.into_inner());
            last.insert(game, String::new());
            return false;
        }
        let id = plain(str_of(view, &["id", "raceId"]));
        let phase = plain(str_of(view, &["phase", "state"]));
        let reason = plain(str_of(view, &["endReason", "end", "cancelReason"]));
        let entrants = plain(str_of(view, &["participantCount"]));
        let key = format!("{id}|{phase}|{reason}|{entrants}");
        {
            let mut last = self.last.lock().unwrap_or_else(|e| e.into_inner());
            if last.get(game) == Some(&key) {
                return false;
            }
            last.insert(game, key);
        }
        let winner = plain(str_of(view, &["winnerDisplayName", "winner"]));
        let awarded = plain(str_of(view, &["awarded"]));
        tracing::info!(
            target: "suit::games",
            game,
            id = %id,
            phase = %phase,
            reason = %reason,
            entrants = %entrants,
            winner_name = %winner,
            awarded = %awarded,
            "game phase"
        );
        true
    }
}

/// Watches the live gate (every second) and the Twitch status (every 3 s)
/// and logs each change, so a report shows exactly when SUIT thought the
/// stream was live and what the chat, accounts and watcher said meanwhile.
pub async fn watch(app: tauri::AppHandle) {
    use tauri::Manager;
    let mut last_live: Option<suit_commands::LiveWindow> = None;
    let mut last_status: Option<Value> = None;
    let mut last_poll: Option<Instant> = None;
    loop {
        let state = app.state::<AppState>();
        let live = state.twitch.live_now();
        if last_live != Some(live) {
            match live {
                suit_commands::LiveWindow::Open { generation, since } => tracing::info!(
                    target: "suit::live",
                    generation,
                    since = %suit_diag::timestamp(since),
                    "live gate OPEN (stream verified live)"
                ),
                suit_commands::LiveWindow::Closed => tracing::info!(
                    target: "suit::live",
                    "live gate CLOSED (offline or not verified)"
                ),
            }
            last_live = Some(live);
        }
        if last_poll.is_none_or(|t| t.elapsed() >= Duration::from_secs(3)) {
            last_poll = Some(Instant::now());
            if let Ok(status) = serde_json::to_value(state.twitch.status().await) {
                let changes = match &last_status {
                    None => vec!["initial".to_owned()],
                    Some(prev) => diff(prev, &status),
                };
                if !changes.is_empty() {
                    tracing::info!(
                        target: "suit::twitch",
                        changes = %changes.join("; "),
                        status = %status,
                        "Twitch status changed"
                    );
                }
                last_status = Some(status);
            }
        }
        tokio::time::sleep(Duration::from_secs(1)).await;
    }
}

/// Renderer reports are untrusted: bounded, and rate-limited so a UI loop
/// cannot flood the log.
const UI_MAX_PER_MINUTE: u32 = 60;
static UI_BUDGET: Mutex<Option<(Instant, u32)>> = Mutex::new(None);

fn ui_budget_ok() -> bool {
    let mut b = UI_BUDGET.lock().unwrap_or_else(|e| e.into_inner());
    let now = Instant::now();
    match b.as_mut() {
        Some((start, n)) if now.duration_since(*start) < Duration::from_secs(60) => {
            *n += 1;
            *n <= UI_MAX_PER_MINUTE
        }
        _ => {
            *b = Some((now, 1));
            true
        }
    }
}

fn bounded(s: &str, max: usize) -> String {
    s.chars().take(max).collect()
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct UiReport {
    /// `error`, `rejection` or `ipc`.
    pub kind: String,
    pub message: String,
    #[serde(default)]
    pub command: Option<String>,
    #[serde(default)]
    pub code: Option<String>,
    #[serde(default)]
    pub context: Option<String>,
}

/// Logs one renderer report. Returns false when it was refused.
pub fn record_ui(report: &UiReport) -> bool {
    if !matches!(report.kind.as_str(), "error" | "rejection" | "ipc") || !ui_budget_ok() {
        return false;
    }
    let message = bounded(&report.message, 1_000);
    let command = bounded(report.command.as_deref().unwrap_or_default(), 64);
    let code = bounded(report.code.as_deref().unwrap_or_default(), 64);
    let context = bounded(report.context.as_deref().unwrap_or_default(), 2_000);
    if report.kind == "ipc" {
        tracing::warn!(
            target: "suit::ipc",
            command = %command,
            code = %code,
            "IPC call failed: {message}"
        );
    } else {
        tracing::error!(
            target: "suit::ui",
            kind = %report.kind,
            context = %context,
            "UI exception: {message}"
        );
    }
    true
}

fn unavailable() -> Error {
    Error::new(
        ErrorCode::InvalidStateTransition,
        "The diagnostic log is not available",
    )
}

/// What the Settings panel shows about the log.
#[tauri::command]
pub async fn diag_get_status() -> Result<DiagStatus, Error> {
    Ok(suit_diag::handle()
        .map(|l| l.status())
        .unwrap_or(DiagStatus {
            active: false,
            files: 0,
            total_bytes: 0,
            max_bytes: 0,
            lines_written: 0,
            lines_dropped: 0,
            session_started_ms: 0,
        }))
}

/// Exports the whole retained log to a file the streamer picks (native save
/// dialog on Windows). `Ok(None)` when the dialog is cancelled.
#[tauri::command]
pub async fn diag_export(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
) -> Result<Option<ExportInfo>, Error> {
    if window.label() != "main" {
        return Err(Error::new(
            ErrorCode::InvalidStateTransition,
            "Exporting the diagnostic log requires the main window",
        ));
    }
    let log = suit_diag::handle().ok_or_else(unavailable)?;
    let now = now_millis();
    let stamp = suit_diag::timestamp(now)
        .chars()
        .take(19)
        .collect::<String>()
        .replace([':', 'T'], "-");
    let Some(dest) = crate::backup::pick_export_path(
        &state.data_dir,
        state.environment,
        "Exportar log de diagnóstico — SUIT".into(),
        format!("suit-diagnostico-{stamp}.log"),
        "Log",
        "log",
    )
    .await?
    else {
        return Ok(None);
    };
    tracing::info!(target: "suit::diag", "diagnostic log exported");
    let header = format!(
        "SUIT - QUANTUM PLAY! diagnostic log\n\
         version: {}\nenvironment: {}\nos: {}\nexported: {}\n\
         times: Europe/Madrid (offset on each line)\n\
         secrets are redacted; Twitch user ids appear as v_… pseudonyms",
        env!("CARGO_PKG_VERSION"),
        env_name(state.environment),
        std::env::consts::OS,
        suit_diag::timestamp(now),
    );
    tokio::task::spawn_blocking(move || log.export_to(&dest, &header))
        .await
        .map_err(|_| Error::internal("diagnostic export failed"))?
        .map(Some)
        .map_err(|e| Error::internal(format!("diagnostic export failed: {}", e.kind())))
}

/// Renderer exceptions and failed IPC calls (`ipc/diag.ts`).
#[tauri::command]
pub async fn diag_report_ui(report: UiReport) -> Result<bool, Error> {
    Ok(record_ui(&report))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn diff_lists_changed_added_and_removed_leaves() {
        let a = json!({"live": false, "chat": {"state": "connecting"}, "gone": 1});
        let b = json!({"live": true, "chat": {"state": "connected"}, "stream": {"error": "x"}});
        let mut d = diff(&a, &b);
        d.sort();
        assert_eq!(
            d,
            vec![
                "chat.state: \"connecting\" → \"connected\"",
                "gone: 1 → ∅",
                "live: false → true",
                "stream.error: ∅ → \"x\"",
            ]
        );
        assert!(diff(&b, &b).is_empty());
    }

    #[test]
    fn phase_log_reports_only_changes() {
        let log = PhaseLog::default();
        let open = json!({"id": "r1", "state": "OPEN", "heads": 1});
        assert!(log.observe("coin", &open));
        assert!(!log.observe("coin", &json!({"id": "r1", "state": "OPEN", "heads": 9})));
        assert!(log.observe(
            "coin",
            &json!({"id": "r1", "state": "CANCELLED", "endReason": "OFFLINE"})
        ));
        assert!(log.observe("mining", &json!({"id": "m1", "phase": "lobby"})));
        assert!(!log.observe("coin", &Value::Null), "no round is not logged");
        assert!(log.observe(
            "giveaway",
            &json!({"id": "g", "state": "OPEN", "participantCount": 1})
        ));
        assert!(log.observe(
            "giveaway",
            &json!({"id": "g", "state": "OPEN", "participantCount": 2})
        ));
    }

    #[test]
    fn ui_reports_are_validated() {
        let bad = UiReport {
            kind: "shell".into(),
            message: "x".into(),
            command: None,
            code: None,
            context: None,
        };
        assert!(!record_ui(&bad));
        let ok = UiReport {
            kind: "ipc".into(),
            message: "boom".into(),
            command: Some("coin_open".into()),
            code: Some("GAME_ACTIVE".into()),
            context: None,
        };
        assert!(record_ui(&ok));
        assert_eq!(bounded("abcdef", 3), "abc");
    }
}

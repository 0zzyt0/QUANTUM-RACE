//! Live OBS Giveaway Banner hub (`SQP-068`).
//!
//! Persists the streamer's banner customization per profile in
//! `banner.<profile>.json` and publishes live snapshots to
//! `suit_overlay::View::Banner` (`/overlay/banner`). Zero economy or SQLite
//! writes.

use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use suit_core::{DataEnvironment, Error, ErrorCode, Result};
use suit_overlay::{OverlayHub, View};
use tauri::State;
use tokio::sync::Mutex;

use crate::state::AppState;

const MAX_FILE_BYTES: u64 = 16_384;
const MAX_TAG_CHARS: usize = 36;
const MAX_TITLE_CHARS: usize = 80;
const MAX_PRIZE_CHARS: usize = 120;
const MAX_SUBTITLE_CHARS: usize = 140;
const MAX_COMMAND_CHARS: usize = 36;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "lowercase")]
pub enum BannerFormat {
    Bar,
    #[default]
    Card,
    Hero,
    Ticker,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "lowercase")]
pub enum BannerTone {
    #[default]
    Cyan,
    Amber,
    Violet,
    Emerald,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct LiveBannerConfig {
    pub visible: bool,
    pub format: BannerFormat,
    pub tone: BannerTone,
    pub transparent_bg: bool,
    pub hologram: bool,
    pub tag: String,
    pub title: String,
    pub prize_label: String,
    pub subtitle: String,
    pub entry_command: String,
    pub is_public: bool,
    #[serde(default)]
    pub closes_at_ms: Option<i64>,
}

impl Default for LiveBannerConfig {
    fn default() -> Self {
        Self {
            visible: true,
            format: BannerFormat::Bar,
            tone: BannerTone::Cyan,
            transparent_bg: false,
            hologram: true,
            tag: "SORTEO ACTIVO".into(),
            title: "SORTEO FLOTA QUANTUM".into(),
            prize_label: "Premio Estelar Star Citizen".into(),
            subtitle: "Participa desde el chat de Twitch antes del cierre".into(),
            entry_command: "!registrar".into(),
            is_public: false,
            closes_at_ms: None,
        }
    }
}

fn sanitize_line(raw: &str) -> String {
    let mut out = String::with_capacity(raw.len());
    let mut prev_space = true;
    for ch in raw.chars() {
        if ch.is_control() || ch.is_whitespace() {
            if !prev_space {
                out.push(' ');
                prev_space = true;
            }
        } else {
            out.push(ch);
            prev_space = false;
        }
    }
    out.trim_end().to_string()
}

fn check_len(field: &str, value: &str, max: usize) -> Result<()> {
    if value.chars().count() > max {
        return Err(Error::new(
            ErrorCode::InvalidArgument,
            format!("banner {field} exceeds {max} characters"),
        ));
    }
    Ok(())
}

impl LiveBannerConfig {
    /// Normalizes single-line fields and rejects out-of-bounds input.
    pub fn validate(self) -> Result<Self> {
        let tag = sanitize_line(&self.tag);
        let title = sanitize_line(&self.title);
        let prize_label = sanitize_line(&self.prize_label);
        let subtitle = sanitize_line(&self.subtitle);
        let entry_command = sanitize_line(&self.entry_command);

        if title.is_empty() {
            return Err(Error::new(
                ErrorCode::InvalidArgument,
                "banner title is required",
            ));
        }
        check_len("tag", &tag, MAX_TAG_CHARS)?;
        check_len("title", &title, MAX_TITLE_CHARS)?;
        check_len("prizeLabel", &prize_label, MAX_PRIZE_CHARS)?;
        check_len("subtitle", &subtitle, MAX_SUBTITLE_CHARS)?;
        check_len("entryCommand", &entry_command, MAX_COMMAND_CHARS)?;

        let closes_at_ms = self.closes_at_ms.filter(|&ms| ms > 0);
        Ok(Self {
            visible: self.visible,
            format: self.format,
            tone: self.tone,
            transparent_bg: self.transparent_bg,
            hologram: self.hologram,
            tag,
            title,
            prize_label,
            subtitle,
            entry_command,
            is_public: self.is_public,
            closes_at_ms,
        })
    }

    pub fn to_overlay_value(&self) -> serde_json::Value {
        serde_json::to_value(self).unwrap_or_else(|_| serde_json::json!({ "visible": false }))
    }
}

pub fn file_path(dir: &Path, environment: DataEnvironment) -> PathBuf {
    dir.join(match environment {
        DataEnvironment::Demo => "banner.demo.json",
        DataEnvironment::Production => "banner.production.json",
    })
}

fn storage_error(what: &str) -> Error {
    Error::internal(format!("banner config {what} failed"))
}

fn load_file(path: &Path) -> LiveBannerConfig {
    let Ok(meta) = std::fs::metadata(path) else {
        return LiveBannerConfig::default();
    };
    if !meta.is_file() || meta.len() > MAX_FILE_BYTES {
        return LiveBannerConfig::default();
    }
    let Ok(bytes) = std::fs::read(path) else {
        return LiveBannerConfig::default();
    };
    match serde_json::from_slice::<LiveBannerConfig>(&bytes) {
        Ok(cfg) => cfg.validate().unwrap_or_default(),
        Err(_) => LiveBannerConfig::default(),
    }
}

fn save_file(path: &Path, cfg: &LiveBannerConfig) -> Result<()> {
    use std::io::Write;
    let dir = path.parent().ok_or_else(|| storage_error("write"))?;
    std::fs::create_dir_all(dir).map_err(|_| storage_error("write"))?;
    let name = path
        .file_name()
        .and_then(|n| n.to_str())
        .ok_or_else(|| storage_error("write"))?;
    let tmp = dir.join(format!(".{name}.{}.tmp", uuid::Uuid::new_v4().simple()));
    let bytes = serde_json::to_vec_pretty(cfg).map_err(|_| storage_error("write"))?;
    let mut options = std::fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    std::os::unix::fs::OpenOptionsExt::mode(&mut options, 0o600);
    let mut handle = options.open(&tmp).map_err(|_| storage_error("write"))?;
    let written = handle.write_all(&bytes).and_then(|()| handle.sync_all());
    drop(handle);
    if written.is_err() {
        let _ = std::fs::remove_file(&tmp);
        return Err(storage_error("write"));
    }
    std::fs::rename(&tmp, path).map_err(|_| {
        let _ = std::fs::remove_file(&tmp);
        storage_error("write")
    })
}

pub struct BannerHub {
    path: PathBuf,
    hub: OverlayHub,
    config: Mutex<LiveBannerConfig>,
}

impl BannerHub {
    pub fn for_profile(dir: &Path, environment: DataEnvironment, hub: OverlayHub) -> Self {
        let path = file_path(dir, environment);
        let initial = load_file(&path);
        hub.publish_snapshot(View::Banner, initial.to_overlay_value());
        Self {
            path,
            hub,
            config: Mutex::new(initial),
        }
    }

    pub async fn get(&self) -> LiveBannerConfig {
        self.config.lock().await.clone()
    }

    pub async fn publish(&self) {
        let cfg = self.config.lock().await.clone();
        self.hub
            .publish_snapshot(View::Banner, cfg.to_overlay_value());
    }

    pub async fn save(&self, next: LiveBannerConfig) -> Result<LiveBannerConfig> {
        let clean = next.validate()?;
        let mut guard = self.config.lock().await;
        save_file(&self.path, &clean)?;
        *guard = clean.clone();
        self.hub
            .publish_snapshot(View::Banner, clean.to_overlay_value());
        Ok(clean)
    }
}

fn require_main(window: &tauri::WebviewWindow) -> Result<()> {
    if window.label() != "main" {
        return Err(Error::new(
            ErrorCode::InvalidStateTransition,
            "Banner operations require the main window",
        ));
    }
    Ok(())
}

#[tauri::command]
pub async fn banner_get_config(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
) -> Result<LiveBannerConfig> {
    require_main(&window)?;
    Ok(state.banner.get().await)
}

#[tauri::command]
pub async fn banner_save_config(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
    config: LiveBannerConfig,
) -> Result<LiveBannerConfig> {
    require_main(&window)?;
    state.banner.save(config).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_and_sanitizes_banner_fields() {
        let cfg = LiveBannerConfig {
            visible: true,
            format: BannerFormat::Hero,
            tone: BannerTone::Amber,
            transparent_bg: true,
            hologram: true,
            tag: "  SORTEO\nESPECIAL  ".into(),
            title: "Gran\tPremio\r\nFlota".into(),
            prize_label: "  Aegis   Gladius  ".into(),
            subtitle: "  Usa el comando ahora ".into(),
            entry_command: "  !registrar  ".into(),
            is_public: true,
            closes_at_ms: Some(1_800_000_000_000),
        }
        .validate()
        .expect("valid banner config");

        assert_eq!(cfg.tag, "SORTEO ESPECIAL");
        assert_eq!(cfg.title, "Gran Premio Flota");
        assert_eq!(cfg.prize_label, "Aegis Gladius");
        assert_eq!(cfg.subtitle, "Usa el comando ahora");
        assert_eq!(cfg.entry_command, "!registrar");
        assert!(cfg.transparent_bg);
        assert!(cfg.hologram);
    }

    #[test]
    fn rejects_empty_title_and_overlong_fields() {
        let cfg = LiveBannerConfig {
            title: "   \t  ".into(),
            ..Default::default()
        };
        assert!(cfg.validate().is_err());

        let long = LiveBannerConfig {
            title: "X".repeat(MAX_TITLE_CHARS + 1),
            ..Default::default()
        };
        assert!(long.validate().is_err());
    }

    #[tokio::test]
    async fn persists_and_publishes_live_banner_snapshot() {
        let dir = tempfile::tempdir().expect("tempdir");
        let hub = OverlayHub::new();
        let banner = BannerHub::for_profile(dir.path(), DataEnvironment::Demo, hub.clone());

        let next = LiveBannerConfig {
            format: BannerFormat::Ticker,
            transparent_bg: true,
            hologram: true,
            title: "Sorteo Estelar".into(),
            ..Default::default()
        };

        let saved = banner.save(next).await.expect("save banner");
        assert_eq!(saved.format, BannerFormat::Ticker);
        assert!(file_path(dir.path(), DataEnvironment::Demo).is_file());

        let reloaded = BannerHub::for_profile(dir.path(), DataEnvironment::Demo, hub);
        let got = reloaded.get().await;
        assert_eq!(got.title, "Sorteo Estelar");
        assert_eq!(got.format, BannerFormat::Ticker);
        assert!(got.transparent_bg);
        assert!(got.hologram);
    }
}

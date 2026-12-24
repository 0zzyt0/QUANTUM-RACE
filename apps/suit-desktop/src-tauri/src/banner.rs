//! Live OBS Giveaway Banner hub (`SQP-068` + `SQP-081`).
//!
//! Persists the streamer's banner customization and named saved designs per
//! profile (`banner.<profile>.json` and `banner-templates.<profile>.json`),
//! manages validated prize/logo images via [`BannerImageStore`], and publishes
//! live snapshots to `suit_overlay::View::Banner` (`/overlay/banner`).
//! Zero economy or SQLite writes; `!registrar` stays unchanged.

use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use serde_json::json;
use suit_core::{DataEnvironment, Error, ErrorCode, Result, now_millis};
use suit_overlay::{
    BannerImageError, BannerImageStore, MAX_BANNER_IMAGE_BYTES, OverlayHub, View,
    is_banner_image_id,
};
use tauri::State;
use tokio::sync::Mutex;

use crate::state::AppState;

const MAX_CONFIG_FILE_BYTES: u64 = 65_536;
const MAX_TEMPLATES_FILE_BYTES: u64 = 262_144;
const MAX_SAVED_TEMPLATES: usize = 50;
const MAX_TEMPLATE_NAME_CHARS: usize = 40;
const MAX_TAG_CHARS: usize = 36;
const MAX_TITLE_CHARS: usize = 80;
const MAX_PRIZE_CHARS: usize = 120;
const MAX_PRIZE_VALUE_CHARS: usize = 60;
const MAX_SUBTITLE_CHARS: usize = 240;
const MAX_COMMAND_CHARS: usize = 36;
const MAX_CUSTOM_FONT_CHARS: usize = 40;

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

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "lowercase")]
pub enum BannerLayout {
    #[default]
    Futuristic,
    Clean,
    Compact,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "lowercase")]
pub enum BannerFont {
    #[default]
    Orbitron,
    Exo2,
    Mono,
    System,
    Serif,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "lowercase")]
pub enum BannerAlign {
    Left,
    #[default]
    Center,
    Right,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "lowercase")]
pub enum BannerTextPosition {
    Top,
    #[default]
    Center,
    Bottom,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "lowercase")]
pub enum BannerFrame {
    #[default]
    Brackets,
    Hud,
    Plain,
    None,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "lowercase")]
pub enum BannerImageSide {
    #[default]
    Left,
    Right,
    Top,
    Background,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "lowercase")]
pub enum BannerImageFit {
    #[default]
    Cover,
    Contain,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, Default)]
#[serde(rename_all = "lowercase")]
pub enum BannerAnimation {
    Fade,
    Slide,
    #[default]
    Hologram,
    None,
}

/// Exact v1 `bannerTemplateSchema` contract (`SQP-081`).
///
/// Every field carries its v1 default so partially populated templates or
/// migrated pre-SQP-081 configs parse without losing streamer settings.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default, deny_unknown_fields)]
pub struct BannerTemplate {
    pub layout: BannerLayout,
    pub headline: String,
    // --- text
    pub font: BannerFont,
    pub custom_font: String,
    pub title_size: u16,
    pub weight: u16,
    pub text_color: String,
    pub align: BannerAlign,
    pub text_position: BannerTextPosition,
    pub letter_spacing: f64,
    pub outline: u8,
    pub outline_color: String,
    pub shadow: u8,
    pub glow: u8,
    // --- colours and frame
    pub accent: String,
    pub secondary: String,
    pub background: String,
    pub background_opacity: u8,
    pub gradient: u8,
    pub frame: BannerFrame,
    pub border_width: u8,
    pub radius: u8,
    pub hologram: bool,
    pub light_effects: bool,
    // --- image
    pub image_side: BannerImageSide,
    pub image_fit: BannerImageFit,
    pub image_zoom: f64,
    pub image_x: u8,
    pub image_y: u8,
    pub brightness: u16,
    pub contrast: u16,
    // --- visible elements (13)
    pub show_title: bool,
    pub show_image: bool,
    pub show_prize: bool,
    pub show_description: bool,
    pub show_value: bool,
    pub show_date: bool,
    pub show_time: bool,
    pub show_countdown: bool,
    pub show_participants: bool,
    pub show_tickets: bool,
    pub show_instructions: bool,
    pub show_logo: bool,
    pub show_branding: bool,
    // --- OBS entrance / exit
    pub animation: BannerAnimation,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub show_totals: Option<bool>,
}

impl Default for BannerTemplate {
    fn default() -> Self {
        Self {
            layout: BannerLayout::Futuristic,
            headline: String::new(),
            font: BannerFont::Orbitron,
            custom_font: String::new(),
            title_size: 72,
            weight: 700,
            text_color: "#E8F4FF".into(),
            align: BannerAlign::Center,
            text_position: BannerTextPosition::Center,
            letter_spacing: 0.0,
            outline: 0,
            outline_color: "#000000".into(),
            shadow: 0,
            glow: 24,
            accent: "#00D9FF".into(),
            secondary: "#8B5CF6".into(),
            background: "#050B14".into(),
            background_opacity: 82,
            gradient: 35,
            frame: BannerFrame::Brackets,
            border_width: 2,
            radius: 6,
            hologram: true,
            light_effects: true,
            image_side: BannerImageSide::Left,
            image_fit: BannerImageFit::Cover,
            image_zoom: 1.0,
            image_x: 50,
            image_y: 50,
            brightness: 100,
            contrast: 100,
            show_title: true,
            show_image: true,
            show_prize: true,
            show_description: true,
            show_value: false,
            show_date: true,
            show_time: true,
            show_countdown: true,
            show_participants: true,
            show_tickets: true,
            show_instructions: true,
            show_logo: true,
            show_branding: true,
            animation: BannerAnimation::Hologram,
            show_totals: None,
        }
    }
}

fn validate_hex(field: &str, raw: &str) -> Result<String> {
    let trimmed = raw.trim();
    let bytes = trimmed.as_bytes();
    if bytes.len() == 7 && bytes[0] == b'#' && bytes[1..].iter().all(u8::is_ascii_hexdigit) {
        return Ok(trimmed.to_ascii_uppercase());
    }
    Err(Error::new(
        ErrorCode::InvalidArgument,
        format!("banner {field} must be a #RRGGBB hex color"),
    ))
}

fn validate_custom_font(raw: &str) -> Result<String> {
    let trimmed = raw.trim();
    if trimmed.chars().count() > MAX_CUSTOM_FONT_CHARS {
        return Err(Error::new(
            ErrorCode::InvalidArgument,
            format!("banner customFont exceeds {MAX_CUSTOM_FONT_CHARS} characters"),
        ));
    }
    if !trimmed
        .bytes()
        .all(|b| b.is_ascii_alphanumeric() || matches!(b, b' ' | b'_' | b'-'))
    {
        return Err(Error::new(
            ErrorCode::InvalidArgument,
            "banner customFont contains invalid characters",
        ));
    }
    Ok(trimmed.to_owned())
}

fn check_range_u16(field: &str, v: u16, min: u16, max: u16) -> Result<()> {
    if !(min..=max).contains(&v) {
        return Err(Error::new(
            ErrorCode::InvalidArgument,
            format!("banner {field} must be between {min} and {max}"),
        ));
    }
    Ok(())
}

fn check_range_u8(field: &str, v: u8, max: u8) -> Result<()> {
    if v > max {
        return Err(Error::new(
            ErrorCode::InvalidArgument,
            format!("banner {field} must be at most {max}"),
        ));
    }
    Ok(())
}

impl BannerTemplate {
    pub fn validate(self) -> Result<Self> {
        let headline = sanitize_line(&self.headline);
        check_len("headline", &headline, MAX_TITLE_CHARS)?;
        let custom_font = validate_custom_font(&self.custom_font)?;
        check_range_u16("titleSize", self.title_size, 28, 140)?;
        if !matches!(self.weight, 400 | 500 | 600 | 700) {
            return Err(Error::new(
                ErrorCode::InvalidArgument,
                "banner weight must be 400, 500, 600 or 700",
            ));
        }
        let text_color = validate_hex("textColor", &self.text_color)?;
        if !self.letter_spacing.is_finite() || !(-2.0..=20.0).contains(&self.letter_spacing) {
            return Err(Error::new(
                ErrorCode::InvalidArgument,
                "banner letterSpacing must be between -2 and 20",
            ));
        }
        check_range_u8("outline", self.outline, 6)?;
        let outline_color = validate_hex("outlineColor", &self.outline_color)?;
        check_range_u8("shadow", self.shadow, 40)?;
        check_range_u8("glow", self.glow, 60)?;
        let accent = validate_hex("accent", &self.accent)?;
        let secondary = validate_hex("secondary", &self.secondary)?;
        let background = validate_hex("background", &self.background)?;
        check_range_u8("backgroundOpacity", self.background_opacity, 100)?;
        check_range_u8("gradient", self.gradient, 100)?;
        check_range_u8("borderWidth", self.border_width, 8)?;
        check_range_u8("radius", self.radius, 40)?;
        if !self.image_zoom.is_finite() || !(1.0..=3.0).contains(&self.image_zoom) {
            return Err(Error::new(
                ErrorCode::InvalidArgument,
                "banner imageZoom must be between 1 and 3",
            ));
        }
        check_range_u8("imageX", self.image_x, 100)?;
        check_range_u8("imageY", self.image_y, 100)?;
        check_range_u16("brightness", self.brightness, 50, 150)?;
        check_range_u16("contrast", self.contrast, 50, 150)?;

        Ok(Self {
            headline,
            custom_font,
            text_color,
            outline_color,
            accent,
            secondary,
            background,
            ..self
        })
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct LiveBannerConfig {
    pub visible: bool,
    #[serde(default)]
    pub format: BannerFormat,
    #[serde(default)]
    pub tone: BannerTone,
    #[serde(default)]
    pub transparent_bg: bool,
    #[serde(default = "default_true")]
    pub hologram: bool,
    #[serde(default)]
    pub tag: String,
    pub title: String,
    #[serde(default)]
    pub prize_label: String,
    #[serde(default)]
    pub subtitle: String,
    #[serde(default)]
    pub entry_command: String,
    #[serde(default)]
    pub is_public: bool,
    #[serde(default)]
    pub closes_at_ms: Option<i64>,
    // --- SQP-081 v1 parity extensions (all defaulted for soft migration)
    #[serde(default)]
    pub prize_value: String,
    #[serde(default)]
    pub draw_at_ms: Option<i64>,
    #[serde(default)]
    pub participant_count: Option<u32>,
    #[serde(default)]
    pub total_tickets: Option<u32>,
    #[serde(default)]
    pub prize_image: Option<String>,
    #[serde(default)]
    pub logo_image: Option<String>,
    #[serde(default)]
    pub template: BannerTemplate,
}

fn default_true() -> bool {
    true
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
            prize_value: String::new(),
            draw_at_ms: None,
            participant_count: None,
            total_tickets: None,
            prize_image: None,
            logo_image: None,
            template: BannerTemplate::default(),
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

fn validate_image_opt(field: &str, raw: Option<String>) -> Result<Option<String>> {
    let Some(id) = raw else {
        return Ok(None);
    };
    let trimmed = id.trim();
    if trimmed.is_empty() {
        return Ok(None);
    }
    if !is_banner_image_id(trimmed) {
        return Err(Error::new(
            ErrorCode::InvalidArgument,
            format!("banner {field} must be a managed image id"),
        ));
    }
    Ok(Some(trimmed.to_owned()))
}

impl LiveBannerConfig {
    /// Normalizes text fields, validates image IDs and template ranges.
    pub fn validate(self) -> Result<Self> {
        let tag = sanitize_line(&self.tag);
        let title = sanitize_line(&self.title);
        let prize_label = sanitize_line(&self.prize_label);
        let subtitle = sanitize_line(&self.subtitle);
        let entry_command = sanitize_line(&self.entry_command);
        let prize_value = sanitize_line(&self.prize_value);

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
        check_len("prizeValue", &prize_value, MAX_PRIZE_VALUE_CHARS)?;

        let prize_image = validate_image_opt("prizeImage", self.prize_image)?;
        let logo_image = validate_image_opt("logoImage", self.logo_image)?;
        let template = self.template.validate()?;

        let closes_at_ms = self.closes_at_ms.filter(|&ms| ms > 0);
        let draw_at_ms = self.draw_at_ms.filter(|&ms| ms > 0);
        let hologram = template.hologram;
        let transparent_bg = template.background_opacity == 0 || self.transparent_bg;

        Ok(Self {
            visible: self.visible,
            format: self.format,
            tone: self.tone,
            transparent_bg,
            hologram,
            tag,
            title,
            prize_label,
            subtitle,
            entry_command,
            is_public: self.is_public,
            closes_at_ms,
            prize_value,
            draw_at_ms,
            participant_count: self.participant_count,
            total_tickets: self.total_tickets,
            prize_image,
            logo_image,
            template,
        })
    }

    pub fn to_overlay_value(&self, environment: DataEnvironment) -> serde_json::Value {
        let mut val = serde_json::to_value(self).unwrap_or_else(|_| json!({ "visible": false }));
        if let Some(obj) = val.as_object_mut() {
            obj.insert(
                "mode".into(),
                json!(match environment {
                    DataEnvironment::Demo => "demo",
                    DataEnvironment::Production => "production",
                }),
            );
            let prize_url = self
                .prize_image
                .as_deref()
                .map(|id| format!("/banner-media/{id}"));
            let logo_url = self
                .logo_image
                .as_deref()
                .map(|id| format!("/banner-media/{id}"));
            obj.insert("prizeImageUrl".into(), json!(prize_url));
            obj.insert("logoImageUrl".into(), json!(logo_url));
            obj.insert("sponsorLogoUrl".into(), json!(logo_url));
        }
        val
    }
}

/// Named banner design persisted per profile (`SQP-081` Guardados tab).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct SavedBannerTemplate {
    pub id: String,
    pub name: String,
    pub template: BannerTemplate,
    pub updated_at_ms: i64,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum BannerImageSlot {
    Prize,
    Logo,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct PickedBannerImage {
    pub slot: BannerImageSlot,
    pub id: String,
    pub data_url: String,
    pub width: u32,
    pub height: u32,
    pub bytes: u64,
}

pub fn file_path(dir: &Path, environment: DataEnvironment) -> PathBuf {
    dir.join(match environment {
        DataEnvironment::Demo => "banner.demo.json",
        DataEnvironment::Production => "banner.production.json",
    })
}

pub fn templates_file_path(dir: &Path, environment: DataEnvironment) -> PathBuf {
    dir.join(match environment {
        DataEnvironment::Demo => "banner-templates.demo.json",
        DataEnvironment::Production => "banner-templates.production.json",
    })
}

fn storage_error(what: &str) -> Error {
    Error::internal(format!("banner config {what} failed"))
}

/// Migrates a pre-SQP-081 `banner.<profile>.json` (missing `template`) so the
/// streamer's saved tone, transparency and hologram choices are preserved.
fn parse_config_bytes(bytes: &[u8]) -> std::result::Result<LiveBannerConfig, serde_json::Error> {
    let raw_val: serde_json::Value = serde_json::from_slice(bytes)?;
    let had_template = raw_val
        .as_object()
        .is_some_and(|obj| obj.contains_key("template"));
    let mut cfg: LiveBannerConfig = serde_json::from_value(raw_val)?;
    if !had_template {
        let (accent, secondary) = match cfg.tone {
            BannerTone::Cyan => ("#00D9FF", "#8B5CF6"),
            BannerTone::Amber => ("#FFB547", "#FF6A3D"),
            BannerTone::Violet => ("#A78BFA", "#38BDF8"),
            BannerTone::Emerald => ("#10B981", "#34D399"),
        };
        cfg.template.accent = accent.into();
        cfg.template.secondary = secondary.into();
        cfg.template.hologram = cfg.hologram;
        if cfg.transparent_bg {
            cfg.template.background_opacity = 0;
        }
        if cfg.format == BannerFormat::Bar || cfg.format == BannerFormat::Ticker {
            cfg.template.layout = BannerLayout::Compact;
        }
    }
    Ok(cfg)
}

fn load_file(path: &Path) -> LiveBannerConfig {
    let Ok(meta) = std::fs::metadata(path) else {
        return LiveBannerConfig::default();
    };
    if !meta.is_file() || meta.len() > MAX_CONFIG_FILE_BYTES {
        tracing::warn!(target: "suit::banner", "banner config file invalid size; using default");
        return LiveBannerConfig::default();
    }
    let Ok(bytes) = std::fs::read(path) else {
        tracing::warn!(target: "suit::banner", "banner config read failed; using default");
        return LiveBannerConfig::default();
    };
    match parse_config_bytes(&bytes) {
        Ok(cfg) => match cfg.validate() {
            Ok(valid) => valid,
            Err(err) => {
                tracing::warn!(
                    target: "suit::banner",
                    reason = %err.message,
                    "banner config failed validation on load; using default"
                );
                LiveBannerConfig::default()
            }
        },
        Err(_) => {
            tracing::warn!(target: "suit::banner", "banner config JSON malformed; using default");
            LiveBannerConfig::default()
        }
    }
}

fn load_templates_file(path: &Path) -> Vec<SavedBannerTemplate> {
    let Ok(meta) = std::fs::metadata(path) else {
        return Vec::new();
    };
    if !meta.is_file() || meta.len() > MAX_TEMPLATES_FILE_BYTES {
        tracing::warn!(target: "suit::banner", "banner templates file invalid size; starting empty");
        return Vec::new();
    }
    let Ok(bytes) = std::fs::read(path) else {
        return Vec::new();
    };
    let Ok(raw) = serde_json::from_slice::<Vec<SavedBannerTemplate>>(&bytes) else {
        tracing::warn!(target: "suit::banner", "banner templates JSON malformed; starting empty");
        return Vec::new();
    };
    raw.into_iter()
        .take(MAX_SAVED_TEMPLATES)
        .filter_map(|item| {
            let id = sanitize_line(&item.id);
            let name = sanitize_line(&item.name);
            if id.is_empty() || name.is_empty() || name.chars().count() > MAX_TEMPLATE_NAME_CHARS {
                return None;
            }
            let template = item.template.validate().ok()?;
            Some(SavedBannerTemplate {
                id,
                name,
                template,
                updated_at_ms: item.updated_at_ms,
            })
        })
        .collect()
}

fn write_json_atomic<T: Serialize>(path: &Path, value: &T) -> Result<()> {
    use std::io::Write;
    let dir = path.parent().ok_or_else(|| storage_error("write"))?;
    std::fs::create_dir_all(dir).map_err(|_| storage_error("write"))?;
    let name = path
        .file_name()
        .and_then(|n| n.to_str())
        .ok_or_else(|| storage_error("write"))?;
    let tmp = dir.join(format!(".{name}.{}.tmp", uuid::Uuid::new_v4().simple()));
    let bytes = serde_json::to_vec_pretty(value).map_err(|_| storage_error("write"))?;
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

fn image_error(slot: BannerImageSlot, err: BannerImageError) -> Error {
    let reason = match err {
        BannerImageError::TooLarge => "TOO_LARGE",
        BannerImageError::UnsupportedFormat => "UNSUPPORTED_FORMAT",
        BannerImageError::InvalidDimensions => "INVALID_DIMENSIONS",
        BannerImageError::Io(io_err) => {
            tracing::warn!(
                target: "suit::banner",
                slot = ?slot,
                error = %io_err,
                "banner image could not be stored"
            );
            return Error::internal("banner image could not be stored");
        }
    };
    tracing::warn!(
        target: "suit::banner",
        slot = ?slot,
        reason,
        "banner image rejected"
    );
    Error::new(ErrorCode::InvalidArgument, "banner image rejected")
        .with_details(json!({ "bannerImage": reason }))
}

pub struct BannerHub {
    environment: DataEnvironment,
    path: PathBuf,
    templates_path: PathBuf,
    hub: OverlayHub,
    images: BannerImageStore,
    config: Mutex<LiveBannerConfig>,
    templates: Mutex<Vec<SavedBannerTemplate>>,
}

impl BannerHub {
    pub fn for_profile(
        dir: &Path,
        environment: DataEnvironment,
        hub: OverlayHub,
        images: BannerImageStore,
    ) -> Self {
        let path = file_path(dir, environment);
        let templates_path = templates_file_path(dir, environment);
        let initial = load_file(&path);
        let templates = load_templates_file(&templates_path);
        hub.publish_snapshot(View::Banner, initial.to_overlay_value(environment));
        Self {
            environment,
            path,
            templates_path,
            hub,
            images,
            config: Mutex::new(initial),
            templates: Mutex::new(templates),
        }
    }

    pub async fn get(&self) -> LiveBannerConfig {
        self.config.lock().await.clone()
    }

    pub async fn publish(&self) {
        let cfg = self.config.lock().await.clone();
        self.hub
            .publish_snapshot(View::Banner, cfg.to_overlay_value(self.environment));
    }

    pub async fn save(&self, next: LiveBannerConfig) -> Result<LiveBannerConfig> {
        let clean = next.validate()?;
        let mut guard = self.config.lock().await;
        write_json_atomic(&self.path, &clean)?;
        *guard = clean.clone();
        self.hub
            .publish_snapshot(View::Banner, clean.to_overlay_value(self.environment));
        Ok(clean)
    }

    pub fn store_image_bytes(
        &self,
        slot: BannerImageSlot,
        bytes: &[u8],
    ) -> Result<PickedBannerImage> {
        let stored = self
            .images
            .store(bytes)
            .map_err(|err| image_error(slot, err))?;
        let data_url = self
            .images
            .read_data_url(&stored.id)
            .ok_or_else(|| Error::internal("banner image preview unavailable"))?;
        Ok(PickedBannerImage {
            slot,
            id: stored.id,
            data_url,
            width: stored.width,
            height: stored.height,
            bytes: stored.bytes,
        })
    }

    pub fn get_image_preview(&self, id: &str) -> Result<Option<String>> {
        let trimmed = id.trim();
        if !is_banner_image_id(trimmed) {
            return Err(Error::new(
                ErrorCode::InvalidArgument,
                "invalid banner image id",
            ));
        }
        Ok(self.images.read_data_url(trimmed))
    }

    pub async fn list_templates(&self) -> Vec<SavedBannerTemplate> {
        self.templates.lock().await.clone()
    }

    pub async fn save_template(
        &self,
        id: Option<String>,
        name: String,
        template: BannerTemplate,
    ) -> Result<Vec<SavedBannerTemplate>> {
        let clean_name = sanitize_line(&name);
        if clean_name.is_empty() {
            return Err(Error::new(
                ErrorCode::InvalidArgument,
                "template name is required",
            ));
        }
        check_len("templateName", &clean_name, MAX_TEMPLATE_NAME_CHARS)?;
        let clean_tpl = template.validate()?;
        let updated_at_ms = now_millis();

        let mut guard = self.templates.lock().await;
        let mut next = guard.clone();
        if let Some(target_id) = id.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
            if let Some(existing) = next.iter_mut().find(|item| item.id == target_id) {
                existing.name = clean_name;
                existing.template = clean_tpl;
                existing.updated_at_ms = updated_at_ms;
            } else {
                return Err(Error::new(
                    ErrorCode::NotFound,
                    "saved banner template not found",
                ));
            }
        } else {
            if next.len() >= MAX_SAVED_TEMPLATES {
                return Err(Error::new(
                    ErrorCode::InvalidArgument,
                    format!("maximum of {MAX_SAVED_TEMPLATES} saved templates reached"),
                ));
            }
            next.push(SavedBannerTemplate {
                id: uuid::Uuid::new_v4().to_string(),
                name: clean_name,
                template: clean_tpl,
                updated_at_ms,
            });
        }
        write_json_atomic(&self.templates_path, &next)?;
        *guard = next.clone();
        Ok(next)
    }

    pub async fn delete_template(&self, id: &str) -> Result<Vec<SavedBannerTemplate>> {
        let target_id = id.trim();
        if target_id.is_empty() {
            return Err(Error::new(
                ErrorCode::InvalidArgument,
                "template id is required",
            ));
        }
        let mut guard = self.templates.lock().await;
        let mut next = guard.clone();
        let before = next.len();
        next.retain(|item| item.id != target_id);
        if next.len() == before {
            return Err(Error::new(
                ErrorCode::NotFound,
                "saved banner template not found",
            ));
        }
        write_json_atomic(&self.templates_path, &next)?;
        *guard = next.clone();
        Ok(next)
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

#[cfg(windows)]
async fn pick_image_path(slot: BannerImageSlot) -> Result<Option<PathBuf>> {
    let title = match slot {
        BannerImageSlot::Prize => "Seleccionar imagen del premio (PNG, JPG, WebP)",
        BannerImageSlot::Logo => "Seleccionar logo del banner (PNG, JPG, WebP)",
    };
    tokio::task::spawn_blocking(move || {
        rfd::FileDialog::new()
            .set_title(title)
            .add_filter("Images (PNG, JPG, WebP)", &["png", "jpg", "jpeg", "webp"])
            .pick_file()
    })
    .await
    .map_err(|_| Error::internal("Native image picker failed"))
}

#[cfg(not(windows))]
async fn pick_image_path(_slot: BannerImageSlot) -> Result<Option<PathBuf>> {
    Err(Error::new(
        ErrorCode::InvalidStateTransition,
        "Native image picker is only available on Windows",
    ))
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

#[tauri::command]
pub async fn banner_pick_image(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
    slot: BannerImageSlot,
) -> Result<Option<PickedBannerImage>> {
    require_main(&window)?;
    let Some(path) = pick_image_path(slot).await? else {
        return Ok(None);
    };
    let meta = tokio::fs::metadata(&path).await.map_err(|err| {
        tracing::warn!(target: "suit::banner", slot = ?slot, error = %err, "banner image unreadable");
        Error::internal("banner image could not be read")
    })?;
    if !meta.is_file() {
        return Err(image_error(slot, BannerImageError::UnsupportedFormat));
    }
    if meta.len() > MAX_BANNER_IMAGE_BYTES as u64 {
        return Err(image_error(slot, BannerImageError::TooLarge));
    }
    let bytes = tokio::fs::read(&path).await.map_err(|err| {
        tracing::warn!(target: "suit::banner", slot = ?slot, error = %err, "banner image read failed");
        Error::internal("banner image could not be read")
    })?;
    let stored = state.banner.store_image_bytes(slot, &bytes)?;
    Ok(Some(stored))
}

#[tauri::command]
pub async fn banner_get_image_preview(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
    id: String,
) -> Result<Option<String>> {
    require_main(&window)?;
    state.banner.get_image_preview(&id)
}

#[tauri::command]
pub async fn banner_list_templates(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
) -> Result<Vec<SavedBannerTemplate>> {
    require_main(&window)?;
    Ok(state.banner.list_templates().await)
}

#[tauri::command]
pub async fn banner_save_template(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
    id: Option<String>,
    name: String,
    template: BannerTemplate,
) -> Result<Vec<SavedBannerTemplate>> {
    require_main(&window)?;
    state.banner.save_template(id, name, template).await
}

#[tauri::command]
pub async fn banner_delete_template(
    window: tauri::WebviewWindow,
    state: State<'_, AppState>,
    id: String,
) -> Result<Vec<SavedBannerTemplate>> {
    require_main(&window)?;
    state.banner.delete_template(&id).await
}

#[cfg(test)]
mod tests {
    use super::*;

    fn fake_png(w: u32, h: u32) -> Vec<u8> {
        let mut b = vec![0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A];
        b.extend_from_slice(&13u32.to_be_bytes());
        b.extend_from_slice(b"IHDR");
        b.extend_from_slice(&w.to_be_bytes());
        b.extend_from_slice(&h.to_be_bytes());
        b.extend_from_slice(&[8, 6, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]);
        b
    }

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
            ..Default::default()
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
    fn migrates_legacy_sqp068_config_without_losing_fields() {
        let legacy = br#"{
            "visible": true,
            "format": "bar",
            "tone": "amber",
            "transparentBg": true,
            "hologram": false,
            "tag": "SORTEO MENSUAL",
            "title": "Mi Banner Guardado",
            "prizeLabel": "RSI Zeus Mk II",
            "subtitle": "Participa en el chat",
            "entryCommand": "!registrar",
            "isPublic": false,
            "closesAtMs": 1800000000000
        }"#;
        let parsed = parse_config_bytes(legacy).expect("legacy JSON parses");
        let valid = parsed.validate().expect("legacy JSON validates");
        assert_eq!(valid.title, "Mi Banner Guardado");
        assert_eq!(valid.prize_label, "RSI Zeus Mk II");
        assert_eq!(valid.template.accent, "#FFB547");
        assert_eq!(valid.template.background_opacity, 0);
        assert!(!valid.template.hologram);
        assert_eq!(valid.template.layout, BannerLayout::Compact);
        assert!(valid.prize_image.is_none());
        assert!(valid.logo_image.is_none());
    }

    #[test]
    fn rejects_invalid_template_values_and_unmanaged_image_ids() {
        let bad_hex = LiveBannerConfig {
            template: BannerTemplate {
                accent: "red".into(),
                ..Default::default()
            },
            ..Default::default()
        };
        assert!(bad_hex.validate().is_err());

        let bad_font = LiveBannerConfig {
            template: BannerTemplate {
                custom_font: "Arial; url(https://evil.example)".into(),
                ..Default::default()
            },
            ..Default::default()
        };
        assert!(bad_font.validate().is_err());

        let bad_image = LiveBannerConfig {
            prize_image: Some("../etc/passwd.png".into()),
            ..Default::default()
        };
        assert!(bad_image.validate().is_err());

        let empty_title = LiveBannerConfig {
            title: "   \t  ".into(),
            ..Default::default()
        };
        assert!(empty_title.validate().is_err());
    }

    #[tokio::test]
    async fn persists_config_images_and_named_templates_per_profile() {
        let dir = tempfile::tempdir().expect("tempdir");
        let hub = OverlayHub::new();
        let demo_imgs = BannerImageStore::new(dir.path().join("banner-media/demo"));
        let prod_imgs = BannerImageStore::new(dir.path().join("banner-media/production"));
        let demo = BannerHub::for_profile(
            dir.path(),
            DataEnvironment::Demo,
            hub.clone(),
            demo_imgs.clone(),
        );
        let prod = BannerHub::for_profile(
            dir.path(),
            DataEnvironment::Production,
            hub.clone(),
            prod_imgs,
        );

        let picked = demo
            .store_image_bytes(BannerImageSlot::Prize, &fake_png(640, 360))
            .expect("store prize png");
        assert!(picked.data_url.starts_with("data:image/png;base64,"));
        assert!(prod.get_image_preview(&picked.id).unwrap().is_none());

        let bad = demo
            .store_image_bytes(BannerImageSlot::Logo, b"<svg><script>1</script></svg>")
            .unwrap_err();
        assert_eq!(
            bad.details,
            Some(json!({ "bannerImage": "UNSUPPORTED_FORMAT" }))
        );

        let next = LiveBannerConfig {
            title: "Sorteo Estelar".into(),
            prize_image: Some(picked.id.clone()),
            ..Default::default()
        };
        let saved = demo.save(next).await.expect("save banner");
        assert_eq!(saved.prize_image.as_deref(), Some(picked.id.as_str()));

        let overlay_val = saved.to_overlay_value(DataEnvironment::Demo);
        assert_eq!(overlay_val["mode"], "demo");
        assert_eq!(
            overlay_val["prizeImageUrl"],
            format!("/banner-media/{}", picked.id)
        );

        // Saved templates CRUD (create, overwrite, delete) isolated per profile.
        let list1 = demo
            .save_template(None, "Estilo Neon".into(), BannerTemplate::default())
            .await
            .expect("save template");
        assert_eq!(list1.len(), 1);
        assert!(prod.list_templates().await.is_empty());

        let custom_tpl = BannerTemplate {
            accent: "#FF2BD6".into(),
            ..Default::default()
        };
        let list2 = demo
            .save_template(
                Some(list1[0].id.clone()),
                "Estilo Neon v2".into(),
                custom_tpl,
            )
            .await
            .expect("overwrite template");
        assert_eq!(list2.len(), 1);
        assert_eq!(list2[0].name, "Estilo Neon v2");
        assert_eq!(list2[0].template.accent, "#FF2BD6");

        let list3 = demo
            .delete_template(&list1[0].id)
            .await
            .expect("delete template");
        assert!(list3.is_empty());

        // Reloading from disk preserves saved banner config.
        let reloaded = BannerHub::for_profile(dir.path(), DataEnvironment::Demo, hub, demo_imgs);
        assert_eq!(reloaded.get().await.title, "Sorteo Estelar");
        assert_eq!(
            reloaded.get().await.prize_image.as_deref(),
            Some(picked.id.as_str())
        );
    }
}

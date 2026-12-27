//! `suit-overlay`: the loopback server behind the OBS browser sources
//! (ADR-0023 §8).
//!
//! - Listens on `127.0.0.1` only (port 8787 by default), with the v1
//!   `?token=` scheme: one key per scope, and the key decides what a page
//!   may read.
//! - Read-only: pages get a snapshot on connect and events afterwards; the
//!   only message a page may send is a ping.
//! - Rust is authoritative. Producers publish overlay-safe public state only
//!   (the §8 secrecy rule); [`OverlayHub`] adds a defense-in-depth filter.

mod alert_sounds;
mod banner_images;
mod hub;
mod keys;
mod race_music;
mod server;
mod static_files;
mod views;

pub use alert_sounds::{
    ALERT_SOUND_KINDS, AlertSoundError, AlertSoundFormat, AlertSoundStore, MAX_ALERT_SOUND_BYTES,
    StoredAlertSound, alert_sound_kind,
};
pub use banner_images::{
    BannerImageError, BannerImageFormat, BannerImageHeader, BannerImageStore,
    MAX_BANNER_IMAGE_BYTES, MAX_BANNER_IMAGE_PIXELS, MAX_BANNER_IMAGE_SIDE, MIN_BANNER_IMAGE_SIDE,
    StoredBannerImage, inspect_banner_image, is_banner_image_id,
};
pub use hub::{Envelope, EnvelopeKind, OverlayHub, OverlayRejection, ViewPresence};
pub use keys::{KEY_MAX_LEN, KEY_MIN_LEN, OverlayKeys};
pub use race_music::{
    MAX_RACE_SONG_BYTES, MAX_RACE_SONG_NAME, MAX_RACE_SONGS, RaceMusicError, RaceMusicStore,
    StoredRaceSong, is_race_song_id,
};
pub use server::{
    DEFAULT_OVERLAY_PORT, MAX_CLIENT_MESSAGE, MAX_CLIENTS, OverlayServer, ServerConfig,
    overlay_csp, start,
};
pub use views::{Scope, View};

/// Why the overlay server could not start or a key set was refused.
#[derive(Debug, thiserror::Error)]
pub enum OverlayError {
    /// A key set breaks the rules (too short, too long, repeated).
    #[error("invalid overlay key for scope {scope}: {reason}")]
    InvalidKey {
        scope: &'static str,
        reason: &'static str,
    },
    /// The built overlay pages are missing or unreadable.
    #[error("overlay build not usable: {0}")]
    StaticFiles(String),
    /// The port could not be bound (usually taken by another program).
    #[error("could not listen on 127.0.0.1:{port}: {source}")]
    Bind {
        port: u16,
        #[source]
        source: std::io::Error,
    },
    /// The OS random generator failed.
    #[error("the OS random generator failed")]
    Random,
}

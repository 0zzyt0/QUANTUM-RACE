//! Shared building blocks for SUIT - QUANTUM PLAY! (ADR-0023 §3–§5).
//!
//! Everything here is a stable contract between crates owned by different
//! agents: change it only after a `TAKE` in the agent channel (#81).

mod error;
mod time;

pub use error::{Error, ErrorCode, Result};
pub use time::{Millis, now_millis};

/// Largest integer amount any ledger may store: JavaScript's `Number.MAX_SAFE_INTEGER`,
/// kept so files written by QUANTUM PLAY v1 and SUIT obey the same SQLite guards.
pub const MAX_EXACT: i64 = 9_007_199_254_740_991;

/// Which data environment a database file belongs to. Demo and production data
/// always live in different files (ADR-0004).
#[derive(Debug, Clone, Copy, PartialEq, Eq, serde::Serialize, serde::Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum DataEnvironment {
    Demo,
    Production,
}

impl DataEnvironment {
    /// The canonical JSON encoding stored in `application_settings.value_json`.
    pub fn as_json(self) -> &'static str {
        match self {
            DataEnvironment::Demo => "\"demo\"",
            DataEnvironment::Production => "\"production\"",
        }
    }

    pub fn from_json(value: &str) -> Option<Self> {
        match value {
            "\"demo\"" => Some(DataEnvironment::Demo),
            "\"production\"" => Some(DataEnvironment::Production),
            _ => None,
        }
    }
}

/// Backend envelope for validated external inputs (ADR-0023 §5).
/// Payloads are typed by the source. Never forward this envelope to the renderer.
#[derive(Clone, Debug, PartialEq, Eq)]
pub struct Ingress<P> {
    pub event_id: String,
    pub kind: String,
    pub twitch_user_id: Option<String>,
    pub sent_at: Millis,
    pub received_at: Millis,
    pub payload: P,
}

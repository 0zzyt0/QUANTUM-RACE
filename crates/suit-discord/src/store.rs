//! Atomic, non-secret persistence for Discord announcement flags.
//!
//! Stores ONLY boolean announcement flags under the profile's connection
//! directory (`discord.demo.json` / `discord.production.json`). Never stores
//! webhook URLs, tokens, or credentials.

use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use suit_core::DataEnvironment;
use uuid::Uuid;

use crate::DiscordError;

/// Which real events may trigger a Discord announcement (Production only).
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub struct DiscordFlags {
    pub giveaway_created: bool,
    pub giveaway_winner: bool,
    pub stream_live: bool,
}

impl Default for DiscordFlags {
    fn default() -> Self {
        Self {
            giveaway_created: true,
            giveaway_winner: true,
            stream_live: false,
        }
    }
}

/// Profile-scoped path for non-secret Discord announcement flags.
pub fn flags_path(dir: &Path, environment: DataEnvironment) -> PathBuf {
    dir.join(match environment {
        DataEnvironment::Demo => "discord.demo.json",
        DataEnvironment::Production => "discord.production.json",
    })
}

/// Loads persisted announcement flags, returning safe defaults if absent.
pub fn load_flags(path: &Path) -> Result<DiscordFlags, DiscordError> {
    let meta = match fs::symlink_metadata(path) {
        Ok(m) => m,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(DiscordFlags::default()),
        Err(_) => return Err(DiscordError::ConfigStorage),
    };
    if !meta.is_file() || meta.is_symlink() || meta.len() > 4096 {
        return Err(DiscordError::ConfigStorage);
    }
    let bytes = fs::read(path).map_err(|_| DiscordError::ConfigStorage)?;
    serde_json::from_slice(&bytes).map_err(|_| DiscordError::ConfigStorage)
}

/// Atomically persists announcement flags (write to temp file + sync + rename).
pub fn save_flags(path: &Path, flags: DiscordFlags) -> Result<(), DiscordError> {
    let dir = path.parent().ok_or(DiscordError::ConfigStorage)?;
    fs::create_dir_all(dir).map_err(|_| DiscordError::ConfigStorage)?;
    let name = path
        .file_name()
        .and_then(|n| n.to_str())
        .ok_or(DiscordError::ConfigStorage)?;
    let tmp = dir.join(format!(".{name}.{}.tmp", Uuid::new_v4().simple()));
    let bytes = serde_json::to_vec_pretty(&flags).map_err(|_| DiscordError::ConfigStorage)?;

    let mut options = fs::OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let mut handle = options
        .open(&tmp)
        .map_err(|_| DiscordError::ConfigStorage)?;
    let written = handle.write_all(&bytes).and_then(|()| handle.sync_all());
    drop(handle);
    if written.is_err() {
        let _ = fs::remove_file(&tmp);
        return Err(DiscordError::ConfigStorage);
    }
    fs::rename(&tmp, path).map_err(|_| {
        let _ = fs::remove_file(&tmp);
        DiscordError::ConfigStorage
    })
}

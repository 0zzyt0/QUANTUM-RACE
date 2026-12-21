//! Custom alert sounds chosen by the streamer (SQP-036): one OGG, MP3 or WAV
//! file per alert kind, kept in one folder of the profile's data.
//!
//! The format is decided by the file's first bytes, never by its name, and
//! only these three formats are kept. A file is stored as
//! `<kind>.<version>.<ext>`, where the version is the start of its SHA-256:
//! the page asks for `?v=<version>`, so a new file is never served from an
//! old cache. Requests only ever name a kind from [`ALERT_SOUND_KINDS`], so
//! no part of a request reaches the file system.

use std::path::{Path, PathBuf};

use serde::Serialize;
use sha2::{Digest, Sha256};

/// The alert kinds of the `alerts` page, each with its own sound.
pub const ALERT_SOUND_KINDS: [&str; 6] = ["follow", "sub", "resub", "gift_sub", "bits", "raid"];

/// Largest accepted file. Alert sounds are a few seconds long.
pub const MAX_ALERT_SOUND_BYTES: usize = 5 * 1024 * 1024;

/// Smaller than this cannot hold any audio.
const MIN_ALERT_SOUND_BYTES: usize = 64;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum AlertSoundFormat {
    Ogg,
    Mp3,
    Wav,
}

impl AlertSoundFormat {
    pub fn ext(self) -> &'static str {
        match self {
            Self::Ogg => "ogg",
            Self::Mp3 => "mp3",
            Self::Wav => "wav",
        }
    }

    pub fn content_type(self) -> &'static str {
        match self {
            Self::Ogg => "audio/ogg",
            Self::Mp3 => "audio/mpeg",
            Self::Wav => "audio/wav",
        }
    }

    fn from_ext(ext: &str) -> Option<Self> {
        Some(match ext {
            "ogg" => Self::Ogg,
            "mp3" => Self::Mp3,
            "wav" => Self::Wav,
            _ => return None,
        })
    }

    /// The format of `bytes`, from its signature: `OggS`, `RIFF…WAVE`, or
    /// an MP3 (`ID3` tag or an MPEG audio frame sync).
    pub fn detect(bytes: &[u8]) -> Option<Self> {
        if bytes.starts_with(b"OggS") {
            Some(Self::Ogg)
        } else if bytes.len() >= 12 && bytes.starts_with(b"RIFF") && &bytes[8..12] == b"WAVE" {
            Some(Self::Wav)
        } else if bytes.starts_with(b"ID3")
            || (bytes.len() >= 2 && bytes[0] == 0xFF && bytes[1] & 0xE0 == 0xE0)
        {
            Some(Self::Mp3)
        } else {
            None
        }
    }
}

/// One stored custom sound, as the app and the page see it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StoredAlertSound {
    pub kind: &'static str,
    pub format: AlertSoundFormat,
    pub bytes: u64,
    /// Changes whenever the file does.
    pub version: String,
}

/// Why a file was refused.
#[derive(Debug, thiserror::Error)]
pub enum AlertSoundError {
    #[error("unknown alert kind")]
    UnknownKind,
    #[error("the file is larger than {MAX_ALERT_SOUND_BYTES} bytes")]
    TooLarge,
    #[error("the file is not an OGG, MP3 or WAV sound")]
    UnsupportedFormat,
    #[error("the sound could not be stored: {0}")]
    Io(#[from] std::io::Error),
}

/// The streamer's chosen sounds, in one folder.
#[derive(Debug, Clone)]
pub struct AlertSoundStore {
    dir: PathBuf,
}

/// The kind as a `'static` name, if it is one.
pub fn alert_sound_kind(kind: &str) -> Option<&'static str> {
    ALERT_SOUND_KINDS.into_iter().find(|k| *k == kind)
}

fn version_of(bytes: &[u8]) -> String {
    Sha256::digest(bytes)
        .iter()
        .take(8)
        .map(|b| format!("{b:02x}"))
        .collect()
}

impl AlertSoundStore {
    pub fn new(dir: impl Into<PathBuf>) -> Self {
        Self { dir: dir.into() }
    }

    pub fn dir(&self) -> &Path {
        &self.dir
    }

    /// The stored files of `kind`, newest first.
    fn files_of(
        &self,
        kind: &'static str,
    ) -> Vec<(PathBuf, StoredAlertSound, std::time::SystemTime)> {
        let Ok(entries) = std::fs::read_dir(&self.dir) else {
            return Vec::new();
        };
        let mut found: Vec<_> = entries
            .filter_map(|e| e.ok())
            .filter_map(|e| {
                let name = e.file_name().into_string().ok()?;
                let mut parts = name.split('.');
                let (k, version, ext) = (parts.next()?, parts.next()?, parts.next()?);
                if parts.next().is_some()
                    || k != kind
                    || version.len() != 16
                    || !version.bytes().all(|b| b.is_ascii_hexdigit())
                {
                    return None;
                }
                let format = AlertSoundFormat::from_ext(ext)?;
                let meta = e.metadata().ok().filter(std::fs::Metadata::is_file)?;
                let modified = meta.modified().unwrap_or(std::time::UNIX_EPOCH);
                Some((
                    e.path(),
                    StoredAlertSound {
                        kind,
                        format,
                        bytes: meta.len(),
                        version: version.to_owned(),
                    },
                    modified,
                ))
            })
            .collect();
        found.sort_by_key(|f| std::cmp::Reverse(f.2));
        found
    }

    /// The custom sound of `kind`, if one is stored.
    pub fn get(&self, kind: &str) -> Option<StoredAlertSound> {
        let kind = alert_sound_kind(kind)?;
        self.files_of(kind).into_iter().next().map(|(_, s, _)| s)
    }

    /// Every stored custom sound, in [`ALERT_SOUND_KINDS`] order.
    pub fn list(&self) -> Vec<StoredAlertSound> {
        ALERT_SOUND_KINDS
            .into_iter()
            .filter_map(|k| self.get(k))
            .collect()
    }

    /// The file of `kind` at `version`, for the server. Refuses anything
    /// larger than the limit, in case the folder was edited by hand.
    pub fn read(&self, kind: &str, version: Option<&str>) -> Option<(AlertSoundFormat, Vec<u8>)> {
        let kind = alert_sound_kind(kind)?;
        let (path, sound, _) = self
            .files_of(kind)
            .into_iter()
            .find(|(_, s, _)| version.is_none_or(|v| v == s.version))?;
        if sound.bytes > MAX_ALERT_SOUND_BYTES as u64 {
            return None;
        }
        let bytes = std::fs::read(path).ok()?;
        (AlertSoundFormat::detect(&bytes) == Some(sound.format)).then_some((sound.format, bytes))
    }

    /// Stores `bytes` as the sound of `kind`, replacing any earlier one.
    pub fn set(&self, kind: &str, bytes: &[u8]) -> Result<StoredAlertSound, AlertSoundError> {
        let kind = alert_sound_kind(kind).ok_or(AlertSoundError::UnknownKind)?;
        if bytes.len() > MAX_ALERT_SOUND_BYTES {
            return Err(AlertSoundError::TooLarge);
        }
        let format = AlertSoundFormat::detect(bytes)
            .filter(|_| bytes.len() >= MIN_ALERT_SOUND_BYTES)
            .ok_or(AlertSoundError::UnsupportedFormat)?;
        std::fs::create_dir_all(&self.dir)?;
        let version = version_of(bytes);
        let name = format!("{kind}.{version}.{}", format.ext());
        // Write aside, then rename: a page never reads half a file.
        let tmp = self.dir.join(format!(".{name}.tmp"));
        std::fs::write(&tmp, bytes)?;
        let target = self.dir.join(&name);
        if let Err(e) = std::fs::rename(&tmp, &target) {
            let _ = std::fs::remove_file(&tmp);
            return Err(e.into());
        }
        for (path, _, _) in self.files_of(kind) {
            if path != target {
                let _ = std::fs::remove_file(path);
            }
        }
        Ok(StoredAlertSound {
            kind,
            format,
            bytes: bytes.len() as u64,
            version,
        })
    }

    /// Removes the custom sound of `kind`: the built-in one plays again.
    pub fn clear(&self, kind: &str) -> Result<(), AlertSoundError> {
        let kind = alert_sound_kind(kind).ok_or(AlertSoundError::UnknownKind)?;
        for (path, _, _) in self.files_of(kind) {
            std::fs::remove_file(path)?;
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn wav() -> Vec<u8> {
        let mut b = b"RIFF\0\0\0\0WAVEfmt ".to_vec();
        b.resize(128, 0);
        b
    }

    fn ogg() -> Vec<u8> {
        let mut b = b"OggS".to_vec();
        b.resize(128, 1);
        b
    }

    #[test]
    fn formats_come_from_the_bytes() {
        assert_eq!(
            AlertSoundFormat::detect(&ogg()),
            Some(AlertSoundFormat::Ogg)
        );
        assert_eq!(
            AlertSoundFormat::detect(&wav()),
            Some(AlertSoundFormat::Wav)
        );
        assert_eq!(
            AlertSoundFormat::detect(b"ID3\x04rest"),
            Some(AlertSoundFormat::Mp3)
        );
        assert_eq!(
            AlertSoundFormat::detect(&[0xFF, 0xFB, 0x90]),
            Some(AlertSoundFormat::Mp3)
        );
        assert_eq!(AlertSoundFormat::detect(b"RIFF\0\0\0\0AVI "), None);
        assert_eq!(AlertSoundFormat::detect(b"<html>"), None);
        assert_eq!(AlertSoundFormat::detect(&[0x89, b'P', b'N', b'G']), None);
    }

    #[test]
    fn set_replaces_get_lists_and_clear_restores_the_builtin() {
        let dir = tempfile::tempdir().unwrap();
        let store = AlertSoundStore::new(dir.path().join("alert-sounds"));
        assert!(store.list().is_empty(), "a missing folder is no sounds");

        let first = store.set("raid", &wav()).unwrap();
        assert_eq!(first.format, AlertSoundFormat::Wav);
        assert_eq!(first.bytes, 128);
        assert_eq!(store.get("raid"), Some(first.clone()));

        let second = store.set("raid", &ogg()).unwrap();
        assert_ne!(second.version, first.version);
        assert_eq!(store.list(), vec![second.clone()]);
        assert_eq!(
            std::fs::read_dir(store.dir()).unwrap().count(),
            1,
            "old file gone"
        );

        let (format, bytes) = store.read("raid", Some(&second.version)).unwrap();
        assert_eq!((format, bytes), (AlertSoundFormat::Ogg, ogg()));
        assert!(store.read("raid", Some(&first.version)).is_none());
        assert!(store.read("follow", None).is_none());

        store.clear("raid").unwrap();
        assert!(store.get("raid").is_none());
    }

    #[test]
    fn refuses_unknown_kinds_large_files_and_other_formats() {
        let dir = tempfile::tempdir().unwrap();
        let store = AlertSoundStore::new(dir.path());
        assert!(matches!(
            store.set("../x", &wav()),
            Err(AlertSoundError::UnknownKind)
        ));
        assert!(matches!(
            store.clear("hype"),
            Err(AlertSoundError::UnknownKind)
        ));
        let mut big = wav();
        big.resize(MAX_ALERT_SOUND_BYTES + 1, 0);
        assert!(matches!(
            store.set("bits", &big),
            Err(AlertSoundError::TooLarge)
        ));
        assert!(matches!(
            store.set("bits", b"<script>alert(1)</script>".repeat(5).as_slice()),
            Err(AlertSoundError::UnsupportedFormat)
        ));
        assert!(matches!(
            store.set("bits", b"OggS"),
            Err(AlertSoundError::UnsupportedFormat)
        ));
        assert!(store.list().is_empty());
    }

    #[test]
    fn hand_placed_files_are_only_served_when_they_match() {
        let dir = tempfile::tempdir().unwrap();
        let store = AlertSoundStore::new(dir.path());
        // A renamed text file with a valid-looking name.
        std::fs::write(dir.path().join("sub.0123456789abcdef.mp3"), b"not audio").unwrap();
        std::fs::write(dir.path().join("sub.short.mp3"), wav()).unwrap();
        assert!(store.get("sub").is_some(), "listed by its name");
        assert!(store.read("sub", None).is_none(), "but never served");
    }
}

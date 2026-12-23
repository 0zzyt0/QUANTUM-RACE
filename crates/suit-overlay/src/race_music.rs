//! The streamer's own Race music (SQP-045): a small library of OGG, MP3 or
//! WAV songs, kept in one folder of the profile's data.
//!
//! - The format is decided by the file's first bytes (as for alert sounds),
//!   never by its name.
//! - A song is stored as `<id>.<ext>`, where the id is the first 32 hex
//!   digits of its SHA-256. The same file added twice is one song.
//! - The Race page plays it from `/media/<id>.<ext>`. That address carries no
//!   key, because the shared Race contract only accepts that shape. It is
//!   served on loopback only, it names a file by a 128-bit digest of its
//!   content, and it reaches only songs the streamer added here. A request is
//!   checked against this store, so no part of it reaches the file system.
//! - Display names live in `names.json` next to the songs. A missing or
//!   damaged file only loses the names, never the songs.

use std::collections::BTreeMap;
use std::path::{Path, PathBuf};

use serde::Serialize;
use sha2::{Digest, Sha256};

use crate::alert_sounds::AlertSoundFormat;

/// Songs a streamer may keep.
pub const MAX_RACE_SONGS: usize = 10;

/// Largest accepted song: a few minutes of MP3 or OGG, or about two of WAV.
pub const MAX_RACE_SONG_BYTES: usize = 25 * 1024 * 1024;

/// Longest display name, in characters.
pub const MAX_RACE_SONG_NAME: usize = 60;

/// Smaller than this cannot hold any audio.
const MIN_RACE_SONG_BYTES: usize = 64;

const ID_LEN: usize = 32;
const NAMES: &str = "names.json";

/// One stored song, as the app sees it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct StoredRaceSong {
    /// 32 lowercase hex digits; the Race config names it as `custom:<id>`.
    pub id: String,
    pub name: String,
    pub format: AlertSoundFormat,
    pub bytes: u64,
}

/// Why a song was refused.
#[derive(Debug, thiserror::Error)]
pub enum RaceMusicError {
    #[error("the file is larger than {MAX_RACE_SONG_BYTES} bytes")]
    TooLarge,
    #[error("the file is not an OGG, MP3 or WAV sound")]
    UnsupportedFormat,
    #[error("at most {MAX_RACE_SONGS} songs can be kept")]
    Full,
    #[error("no such song")]
    UnknownSong,
    #[error("the song could not be stored: {0}")]
    Io(#[from] std::io::Error),
}

/// Whether `id` has the shape of a song id (not whether it is stored).
pub fn is_race_song_id(id: &str) -> bool {
    id.len() == ID_LEN && id.bytes().all(|b| matches!(b, b'0'..=b'9' | b'a'..=b'f'))
}

fn id_of(bytes: &[u8]) -> String {
    Sha256::digest(bytes)
        .iter()
        .take(ID_LEN / 2)
        .map(|b| format!("{b:02x}"))
        .collect()
}

/// A display name with no control characters, trimmed and at most
/// [`MAX_RACE_SONG_NAME`] characters; empty becomes "Canción".
fn clean_name(name: &str) -> String {
    let name: String = name
        .chars()
        .map(|c| if c.is_control() { ' ' } else { c })
        .collect::<String>()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ");
    let name: String = name.chars().take(MAX_RACE_SONG_NAME).collect();
    if name.is_empty() {
        "Canción".into()
    } else {
        name
    }
}

/// The streamer's songs, in one folder.
#[derive(Debug, Clone)]
pub struct RaceMusicStore {
    dir: PathBuf,
}

impl RaceMusicStore {
    pub fn new(dir: impl Into<PathBuf>) -> Self {
        Self { dir: dir.into() }
    }

    pub fn dir(&self) -> &Path {
        &self.dir
    }

    fn names(&self) -> BTreeMap<String, String> {
        std::fs::read(self.dir.join(NAMES))
            .ok()
            .filter(|b| b.len() <= 64 * 1024)
            .and_then(|b| serde_json::from_slice(&b).ok())
            .unwrap_or_default()
    }

    fn save_names(&self, names: &BTreeMap<String, String>) -> std::io::Result<()> {
        let bytes = serde_json::to_vec_pretty(names).map_err(std::io::Error::other)?;
        write_atomic(&self.dir, NAMES, &bytes)
    }

    /// The stored song files: `(path, id, format, bytes)`, by id.
    fn files(&self) -> Vec<(PathBuf, String, AlertSoundFormat, u64)> {
        let Ok(entries) = std::fs::read_dir(&self.dir) else {
            return Vec::new();
        };
        let mut found: Vec<_> = entries
            .filter_map(|e| e.ok())
            .filter_map(|e| {
                let name = e.file_name().into_string().ok()?;
                let (id, ext) = name.split_once('.')?;
                if !is_race_song_id(id) {
                    return None;
                }
                let format = format_of_ext(ext)?;
                let meta = e.metadata().ok().filter(std::fs::Metadata::is_file)?;
                Some((e.path(), id.to_owned(), format, meta.len()))
            })
            .collect();
        found.sort_by(|a, b| a.1.cmp(&b.1));
        found
    }

    /// Every stored song, by name.
    pub fn list(&self) -> Vec<StoredRaceSong> {
        let names = self.names();
        let mut songs: Vec<_> = self
            .files()
            .into_iter()
            .map(|(_, id, format, bytes)| StoredRaceSong {
                name: names
                    .get(&id)
                    .map_or_else(|| clean_name(""), |n| clean_name(n)),
                id,
                format,
                bytes,
            })
            .collect();
        songs.sort_by(|a, b| a.name.cmp(&b.name).then_with(|| a.id.cmp(&b.id)));
        songs
    }

    /// The song `id`, if stored.
    pub fn get(&self, id: &str) -> Option<StoredRaceSong> {
        self.list().into_iter().find(|s| s.id == id)
    }

    /// Where the Race page fetches the song `id`, if it is stored.
    pub fn url_of(&self, id: &str) -> Option<String> {
        self.get(id)
            .map(|s| format!("/media/{}.{}", s.id, s.format.ext()))
    }

    /// The bytes of `/media/<file>`, for the server. Only a stored song's
    /// exact file name answers, and only if its bytes still are that format.
    pub fn read(&self, file: &str) -> Option<(AlertSoundFormat, Vec<u8>)> {
        let (id, ext) = file.split_once('.')?;
        let format = format_of_ext(ext)?;
        if !is_race_song_id(id) {
            return None;
        }
        let (path, _, _, len) = self
            .files()
            .into_iter()
            .find(|(_, i, f, _)| i == id && *f == format)?;
        if len > MAX_RACE_SONG_BYTES as u64 {
            return None;
        }
        let bytes = std::fs::read(path).ok()?;
        (AlertSoundFormat::detect(&bytes) == Some(format)).then_some((format, bytes))
    }

    /// Adds a song named `name`. The same file again only renames it.
    pub fn add(&self, name: &str, bytes: &[u8]) -> Result<StoredRaceSong, RaceMusicError> {
        if bytes.len() > MAX_RACE_SONG_BYTES {
            return Err(RaceMusicError::TooLarge);
        }
        let format = AlertSoundFormat::detect(bytes)
            .filter(|_| bytes.len() >= MIN_RACE_SONG_BYTES)
            .ok_or(RaceMusicError::UnsupportedFormat)?;
        let id = id_of(bytes);
        let files = self.files();
        let known = files.iter().any(|f| f.1 == id);
        if !known && files.len() >= MAX_RACE_SONGS {
            return Err(RaceMusicError::Full);
        }
        std::fs::create_dir_all(&self.dir)?;
        if !known {
            write_atomic(&self.dir, &format!("{id}.{}", format.ext()), bytes)?;
        }
        let name = clean_name(name);
        let mut names = self.names();
        names.retain(|k, _| k == &id || files.iter().any(|f| &f.1 == k));
        names.insert(id.clone(), name.clone());
        self.save_names(&names)?;
        Ok(StoredRaceSong {
            id,
            name,
            format,
            bytes: bytes.len() as u64,
        })
    }

    /// Removes the song `id`.
    pub fn remove(&self, id: &str) -> Result<(), RaceMusicError> {
        let found: Vec<_> = self.files().into_iter().filter(|f| f.1 == id).collect();
        if found.is_empty() {
            return Err(RaceMusicError::UnknownSong);
        }
        for (path, ..) in found {
            std::fs::remove_file(path)?;
        }
        let mut names = self.names();
        if names.remove(id).is_some() {
            self.save_names(&names)?;
        }
        Ok(())
    }
}

fn format_of_ext(ext: &str) -> Option<AlertSoundFormat> {
    [
        AlertSoundFormat::Ogg,
        AlertSoundFormat::Mp3,
        AlertSoundFormat::Wav,
    ]
    .into_iter()
    .find(|f| f.ext() == ext)
}

/// Write aside, then rename: a page never reads half a file.
fn write_atomic(dir: &Path, name: &str, bytes: &[u8]) -> std::io::Result<()> {
    std::fs::create_dir_all(dir)?;
    let tmp = dir.join(format!(".{name}.tmp"));
    std::fs::write(&tmp, bytes)?;
    let target = dir.join(name);
    std::fs::rename(&tmp, &target).inspect_err(|_| {
        let _ = std::fs::remove_file(&tmp);
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn song(fill: u8) -> Vec<u8> {
        let mut b = b"OggS".to_vec();
        b.resize(256, fill);
        b
    }

    fn wav() -> Vec<u8> {
        let mut b = b"RIFF\0\0\0\0WAVEfmt ".to_vec();
        b.resize(256, 0);
        b
    }

    #[test]
    fn add_lists_serves_renames_and_removes() {
        let dir = tempfile::tempdir().unwrap();
        let store = RaceMusicStore::new(dir.path().join("race-music"));
        assert!(store.list().is_empty(), "a missing folder is no songs");

        let a = store.add("  Mi\ttema\n  épico ", &song(1)).unwrap();
        assert_eq!(a.name, "Mi tema épico");
        assert_eq!(a.format, AlertSoundFormat::Ogg);
        assert!(is_race_song_id(&a.id));
        let b = store.add("", &wav()).unwrap();
        assert_eq!(b.name, "Canción");
        assert_eq!(store.list().len(), 2);

        let url = store.url_of(&a.id).unwrap();
        assert_eq!(url, format!("/media/{}.ogg", a.id));
        let (format, bytes) = store.read(url.trim_start_matches("/media/")).unwrap();
        assert_eq!((format, bytes), (AlertSoundFormat::Ogg, song(1)));
        assert!(store.read(&format!("{}.mp3", a.id)).is_none(), "wrong ext");

        // The same bytes again: one song, new name.
        let again = store.add("Otro nombre", &song(1)).unwrap();
        assert_eq!(again.id, a.id);
        assert_eq!(store.list().len(), 2);
        assert_eq!(store.get(&a.id).unwrap().name, "Otro nombre");

        store.remove(&a.id).unwrap();
        assert!(store.get(&a.id).is_none());
        assert!(store.url_of(&a.id).is_none());
        assert!(matches!(
            store.remove(&a.id),
            Err(RaceMusicError::UnknownSong)
        ));
        assert_eq!(store.list(), vec![b]);
    }

    #[test]
    fn refuses_big_files_other_formats_and_an_eleventh_song() {
        let dir = tempfile::tempdir().unwrap();
        let store = RaceMusicStore::new(dir.path());
        let mut big = song(0);
        big.resize(MAX_RACE_SONG_BYTES + 1, 0);
        assert!(matches!(
            store.add("x", &big),
            Err(RaceMusicError::TooLarge)
        ));
        assert!(matches!(
            store.add("x", b"<html>".repeat(20).as_slice()),
            Err(RaceMusicError::UnsupportedFormat)
        ));
        assert!(matches!(
            store.add("x", b"OggS"),
            Err(RaceMusicError::UnsupportedFormat)
        ));
        for i in 0..MAX_RACE_SONGS {
            store.add(&format!("s{i}"), &song(i as u8 + 1)).unwrap();
        }
        assert!(matches!(
            store.add("one more", &song(200)),
            Err(RaceMusicError::Full)
        ));
        // A song already stored can still be renamed when full.
        store.add("renamed", &song(1)).unwrap();
        assert_eq!(store.list().len(), MAX_RACE_SONGS);
    }

    #[test]
    fn only_exact_stored_files_are_served() {
        let dir = tempfile::tempdir().unwrap();
        let store = RaceMusicStore::new(dir.path());
        let id = "0123456789abcdef0123456789abcdef";
        // A text file with a valid-looking name is listed but never served.
        std::fs::write(dir.path().join(format!("{id}.mp3")), b"not audio").unwrap();
        assert!(store.get(id).is_some());
        assert!(store.read(&format!("{id}.mp3")).is_none());
        for bad in [
            "../names.json",
            "names.json",
            "0123.ogg",
            "0123456789ABCDEF0123456789ABCDEF.ogg",
            &format!("{id}.mp3.tmp"),
            id,
        ] {
            assert!(store.read(bad).is_none(), "{bad}");
        }
        // Damaged names lose names only.
        std::fs::write(dir.path().join(NAMES), b"{not json").unwrap();
        assert_eq!(store.get(id).unwrap().name, "Canción");
    }
}

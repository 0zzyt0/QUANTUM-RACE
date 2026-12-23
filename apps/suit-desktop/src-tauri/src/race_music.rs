//! The streamer's own Race songs (SQP-045): the `race_music_*` commands.
//!
//! Songs are OGG, MP3 or WAV files picked in the app. The renderer sends
//! only their bytes, never a path. Rust checks the format from the content
//! and keeps them in `race-music/` in the data folder, shared by both
//! profiles because it is presentation, not data. A race plays one when its
//! config says `musicTrack: "custom:<id>"`.

use serde::Serialize;
use serde_json::json;
use suit_core::{Error, ErrorCode, Result};
use suit_overlay::{
    MAX_RACE_SONG_BYTES, MAX_RACE_SONG_NAME, MAX_RACE_SONGS, RaceMusicError, RaceMusicStore,
    StoredRaceSong,
};

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct RaceMusicStatus {
    pub songs: Vec<StoredRaceSong>,
    pub max_bytes: usize,
    pub max_songs: usize,
    pub max_name: usize,
}

pub fn status(store: &RaceMusicStore) -> RaceMusicStatus {
    RaceMusicStatus {
        songs: store.list(),
        max_bytes: MAX_RACE_SONG_BYTES,
        max_songs: MAX_RACE_SONGS,
        max_name: MAX_RACE_SONG_NAME,
    }
}

/// `INVALID_ARGUMENT` with `details.raceMusic` for what the streamer can
/// fix; the file system error itself (with its path) is only logged.
pub fn music_error(e: RaceMusicError) -> Error {
    let reason = match e {
        RaceMusicError::TooLarge => "TOO_LARGE",
        RaceMusicError::UnsupportedFormat => "UNSUPPORTED_FORMAT",
        RaceMusicError::Full => "FULL",
        RaceMusicError::UnknownSong => "UNKNOWN_SONG",
        RaceMusicError::Io(e) => {
            tracing::warn!(error = %e, "race song not stored");
            return Error::internal("the song could not be stored");
        }
    };
    Error::new(ErrorCode::InvalidArgument, "race song refused")
        .with_details(json!({ "raceMusic": reason }))
}

/// The display name sent percent-encoded in a header (headers are ASCII).
/// Bad encoding is not an error: the song is then just "Canción".
pub fn decode_name(raw: &str) -> String {
    let bytes = raw.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            let hex = std::str::from_utf8(&bytes[i + 1..i + 3]).ok();
            if let Some(b) = hex.and_then(|h| u8::from_str_radix(h, 16).ok()) {
                out.push(b);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8(out).unwrap_or_default()
}

pub fn add(store: &RaceMusicStore, name: &str, bytes: &[u8]) -> Result<RaceMusicStatus> {
    store.add(name, bytes).map_err(music_error)?;
    Ok(status(store))
}

/// Refused while the live race plays the song: OBS would go silent.
pub fn remove(store: &RaceMusicStore, id: &str, playing: Option<&str>) -> Result<RaceMusicStatus> {
    if playing == Some(id) {
        return Err(Error::new(
            ErrorCode::InvalidStateTransition,
            "the live race is playing this song",
        )
        .with_details(json!({ "raceMusic": "IN_USE" })));
    }
    store.remove(id).map_err(music_error)?;
    Ok(status(store))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn names_decode_and_errors_carry_a_reason() {
        assert_eq!(
            decode_name("Mi%20tema%20%C3%A9pico.ogg"),
            "Mi tema épico.ogg"
        );
        assert_eq!(decode_name("100%"), "100%");
        assert_eq!(decode_name("%zz"), "%zz");
        assert_eq!(decode_name("%FF%FE"), "", "invalid UTF-8 becomes no name");

        let dir = tempfile::tempdir().unwrap();
        let store = RaceMusicStore::new(dir.path());
        let e = add(&store, "x", b"<html>".repeat(30).as_slice()).unwrap_err();
        assert_eq!(e.code, ErrorCode::InvalidArgument);
        assert_eq!(e.details.unwrap()["raceMusic"], "UNSUPPORTED_FORMAT");

        let mut ogg = b"OggS".to_vec();
        ogg.resize(300, 3);
        let s = add(&store, "Tema", &ogg).unwrap();
        let id = s.songs[0].id.clone();
        let e = remove(&store, &id, Some(&id)).unwrap_err();
        assert_eq!(e.details.unwrap()["raceMusic"], "IN_USE");
        assert!(remove(&store, &id, None).unwrap().songs.is_empty());
        let e = remove(&store, &id, None).unwrap_err();
        assert_eq!(e.details.unwrap()["raceMusic"], "UNKNOWN_SONG");
    }
}

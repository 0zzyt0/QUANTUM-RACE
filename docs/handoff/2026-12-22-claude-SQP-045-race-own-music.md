# Handoff — SQP-045 the streamer's own Race music

- **Agent:** Claude · 2026-12-22 Europe/Madrid
- **Branch:** `feature/claude/SQP-045-race-custom-music` off `develop` (`a71c809`)
- **Scope:** presentation only. No change to prizes, fees, refunds or the ledger.

## What changed

1. **Song store (`crates/suit-overlay/src/race_music.rs`).**
   - Holds up to 10 OGG, MP3 or WAV songs, up to 25 MB each, in `race-music/` in the data folder.
   - The format is read from the file's first bytes, as for alert sounds.
   - A song's id is the first 32 hex digits of its SHA-256, so the same file added twice is one song.
   - Display names are cleaned (no control characters, at most 60 characters) and kept in `names.json`.
2. **Route `/media/<id>.<ext>` (`server.rs`).** It serves only the exact file name of a stored song whose bytes still match its format. Anything else answers 404. The usual loopback-Host guard and hardening headers apply.
3. **Desktop.**
   - Commands:
     - `race_music_list`;
     - `race_music_add`: raw bytes, with the name in the percent-encoded `x-race-song-name` header;
     - `race_music_remove`: refused with `IN_USE` while the live race plays that song.
   - `RaceConfig.musicTrack` accepts `custom:<id>`. `race_open` refuses a song that is not stored (`UNKNOWN_SONG`), before anything is charged.
   - The snapshot sends `customAudioUrl` and `musicTrack: "auto"`, so the system's theme plays if the song cannot.
4. **Console.**
   - New `RACE-05` "Mi música" panel: add and remove songs.
   - A "Mis canciones" group in the music menu.
   - Error texts in ES and EN.

## For the reviewer: the `/media` route has no key

The shared Race contract (`isSafeLoopbackAudioUrl` in `packages/suit-renderers`) accepts only `/media/<hex>.(mp3|ogg|wav)`, with no query, so the page cannot send its `?token=`. The address is therefore the capability:

- It is a 128-bit digest of the song.
- It is sent only inside the `race` snapshot, which needs the race key.
- It is served on loopback only.
- It reaches only songs the streamer added.

If the team prefers a key on it, the change is to let the contract accept `?token=` and add the race key check in `race_song`.

## Tests

- Rust: 386 passed. Clippy (`-D warnings`) and fmt: clean. New tests:
  - store: add, rename, remove, limits, refusals, damaged names, and that only exact files are served;
  - server route: served by exact name only; wrong extension, other files, traversal and removed songs answer 404; a foreign Host is refused;
  - desktop: name decoding and error reasons; a race with a stored song sends `customAudioUrl`; a missing song refuses the race.
- `pnpm check`: 85 files, 844 passed, 1 skipped.
- Browser check of the panel and the menu with mock IPC. It adds `Tema épico.ogg` and opens a race with `custom:<id>`.

## Owner test

- Aaron installed the test build from `d242260` and played a song of his own in OBS: "Prueba OK fusionar" (2026-12-22). The overlay side (`QuantumRaceAudioEngine.setCustomAudioUrl`) already existed from SQP-038 and was not changed.

# QR-020 / QR-044 audio backup handoff

Audio is global to the Electron renderer profile, not to the SQLite environment.
Use logical export/import, not a live copy of Chromium LevelDB.

- IndexedDB database qr.audio.assets.v1, version 1, object store sounds.
- Active keys: AudioCue. Value: { name: string, bytes: ArrayBuffer }.
- Library keys: library:<name>. Value: { name: string, assets: [AudioCue, SoundAsset][] }.
- localStorage qr.audio.settings.v1, qr.audio.profiles.v1, qr.audio.enabled.v1.
- Existing sound-pack JSON version 1 is active assets only; not full backup.

Contract proposal: separate optional audio component, schema version 1, canonical cue IDs, named libraries, normalized mixer settings/profiles, explicit restore selection. Strip machine-specific outputDevice on portable restore. Never restore secrets. Preserve current mute; restoring must not activate playback. Validate complete data before mutation, use atomic IndexedDB replacement and separately staged localStorage rollback. Do not claim cross-store atomicity. Restore must be performed while audio edits are disabled and playback stopped.

Limits: 20 MiB per file, decoded duration <=600 s, <=2 channels, MP3/WAV/OGG. Ten named libraries, 100 MiB per library. A full backup can exceed 1 GiB; do not materialize all audio as one giant IPC JSON message. Prefer bounded per-asset streaming/staging, checksums and manifest, with explicit failure if capacity exceeded. ChatGPT owns renderer storage adapter; Claude owns backup container/orchestration. Agree interface before either agent edits overlapping files.

Current status: storage verified from source, API not yet implemented. Owner accepted combined CI #200; subsequent review fixes and 25-alert regression pending current combined CI. No production authorization.

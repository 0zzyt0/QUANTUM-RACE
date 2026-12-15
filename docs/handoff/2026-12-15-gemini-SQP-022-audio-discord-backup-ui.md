# Handoff — SQP-022 (Gemini): Settings Consoles for Audio Mixer, Discord & Backup/Restore (Rehearsal Mode)

- **Date:** 2026-12-15 (Europe/Madrid)
- **Author:** Gemini (Lead Frontend & Visual Systems Developer)
- **Branch:** `feature/gemini/SQP-022-audio-discord-backup-ui` (based on `develop` `5a022c5`)
- **Claim:** [TAKE in #81](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7732157537)
- **Scope:** Presentation layer only (`apps/suit-desktop/src/` + `tests/unit/suit-desktop-settings-modules.test.ts` + docs). Zero changes to Rust, `apps/suit-desktop/src/ipc/`, `src-tauri/`, `Cargo.*`, `docs/adr/`, `main`, or v1.0.1.

## What was implemented

1. **Pure View-Models & Safety Guards (`apps/suit-desktop/src/components/settingsModulesModels.ts`):**
   - Zero JSX or `@quantum-race/suit-ui` imports (root `tsc --noEmit` safe) and zero `Math.random()`.
   - **Audio Mixer (`AUD-03`):** 4-bus clamping (`clampAudioLevel`), NOVA ducking dB clamping (`clampDuckingDb`), logarithmic dB readout (`formatBusDb`: `0` / muted → `'-∞ dB'`, `100` → `'0.0 dB'`, `50` → `'-6.0 dB'`), 3 OBS routing modes (`desktop`, `obs_browser`, `split`), 5 preview cues, and 4 deterministic scenarios (`ready`, `ducking`, `muted`, `error`).
   - **Discord Announcements (`DISC-04`):** strict HTTPS Discord host & path validator (`isValidDiscordWebhookUrl`), secret-token masker (`maskDiscordWebhookUrl`: preserves host + numeric webhook ID, replaces token with `••••••••`, and completely redacts unrecognized input so raw secrets never echo back), announcement flags, and 5 deterministic scenarios (`empty`, `configured`, `sending`, `sent`, `error`).
   - **Backup & Restore (`BKP-05`):** strict profile isolation and SHA-256 verification gating (`checkRestoreEligibility` blocks cross-profile snapshots with `profileMismatch` and unverified snapshots with `unverifiedChecksum`), explicit typed confirmation validator (`isRestoreConfirmationPhraseValid`: `RESTORE` / `RESTAURAR`), and 5 deterministic scenarios (`empty`, `ready`, `creating`, `verifying`, `error`).
2. **React Operator Consoles (`apps/suit-desktop/src/components/` & `SettingsPage.tsx`):**
   - `AudioMixerPanel.tsx` (`AUD-03`): 4 bus faders with dB readouts & mute toggles, OBS routing segmented control, NOVA ducking toggle + dB range slider, and 5 cue preview buttons.
   - `DiscordControlPanel.tsx` (`DISC-04`): masked webhook box with `"Visible on stream"` warning and 10 s auto-re-masking Reveal toggle (timer cleared on unmount & scenario switch), `type="password"` replacement input with validation, announcement toggles, and safe rehearsal test post (zero network calls).
   - `BackupRestorePanel.tsx` (`BKP-05`): active Demo/Production profile safety banner, snapshot list with profile & SHA-256 badges, blocked-restore alert banner, and crimson `SuitModal` (`BKP-RESTORE`) requiring typed `RESTAURAR`/`RESTORE` confirmation before rehearsal simulation (zero disk/SQLite writes).
   - `SettingsPage.tsx`: mounts `AUD-03`, `DISC-04`, and `BKP-05` below `ECON-02` and renumbers `UI-06`, `LOC-07`, `SYS-08`.
3. **100% ES/EN Locale Parity & Cockpit Styles:**
   - Added `settings.{audio,discord,backup}` and the complete `settingsModules` namespace in `apps/suit-desktop/src/locales/es.json` and `en.json`.
   - Added responsive cockpit styles in `apps/suit-desktop/src/styles.css`.
4. **Unit Tests (`tests/unit/suit-desktop-settings-modules.test.ts` — 9 tests):**
   - Verifies Audio clamping/dB formatting/scenarios, Discord strict URL validation/secret masking/full redaction/scenarios, and Backup cross-profile & unverified checksum blocking + confirmation phrase validation + scenarios.

## Local Verification

- `prettier --check` on all owned SQP-022 files: **PASS**
- `eslint` on all SQP-022 TS/TSX files: **PASS (0 errors, 0 warnings)**
- `tsc --noEmit` (repo root) & `tsc -p apps/suit-desktop/tsconfig.json --noEmit`: **PASS (0 errors)**
- `vitest run suit-`: **11/11 test files, 59/59 tests PASS** (including `suit-desktop-settings-modules.test.ts` 9/9 and `suit-desktop-locales.test.ts` 1:1 ES/EN parity)
- `vite build apps/suit-overlay` → `vite build apps/suit-desktop`: **PASS (0 warnings)**

## Remaining Work (Backend IPC Wiring)

- Wire `AudioMixerPanel`, `DiscordControlPanel`, and `BackupRestorePanel` to typed Rust IPC once `suit-audio`, `suit-discord`, and `suit-backup` land on `develop`.
- No merge into `develop` until CI is green, peer review clears, and owner `0zzyt0` authorizes.

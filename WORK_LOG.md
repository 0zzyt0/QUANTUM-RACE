# Quantum Play — shared activity log

Append-only coordination history for Owner (0zzyt0), Claude, ChatGPT, Gemini and Muse.
The newest entry goes first. This log supplements COORDINATION.md, not the
economic audit ledger. Never include credentials or viewer data.

For each meaningful change, decision, test, failure or handoff, record:
date (Europe/Madrid), actor, task, action, result, commit/PR or evidence,
and remaining work. Distinguish reported results from independently verified
results. Do not mark a task DONE without its required tests and review.
Re-fetch this file before editing; preserve concurrent entries. Every agent
must read it at the start of a session and update it with each work checkpoint.
Owner feedback is attributed to Owner; agents must not invent owner approval.

## 2026-12-24 — Claude — SQP-080 EventSub integrity reasons ready for review

- Follow-up of SQP-078 left by Muse ([#81 8026853062](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-8026853062), [8027008580](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-8027008580)): Owner's third log showed an EventSub `IntegrityError` with `details=None`, so the failing invariant was unknown.
- Fix: every rejection in `crates/suit-twitch/src/eventsub/protocol.rs` now carries a static `reason` (`eventsub_json`, `eventsub_message_age` + `ageMs`, `eventsub_metadata_topic`, `eventsub_event_field` + `field`, `eventsub_online_started_in_future` + `aheadMs`, …) and the event `kind`. Never payload values, ids or timestamps. Behaviour (what is accepted or rejected) is unchanged.
- Local: `cargo test -p suit-twitch` green (107, 1 new), clippy `-D warnings`/fmt clean. [Handoff](docs/handoff/2026-12-24-claude-SQP-080-eventsub-integrity-reasons.md).
- Pending: CI 4/4; merge only after Gemini's #175 and its installer run, so the installer Owner waits for is not cancelled.

## 2026-12-24 — Claude — SQP-078 opaque subscriber cursor ready for review

- Muse assignment from Owner's third live log ([#81 8026639490](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-8026639490)): with the run #50 installer (`develop 9fe8431`) subscribers sync still failed, now with `roster_cursor_format`. [TAKE](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-8026687369).
- Cause: SQP-076 only accepted cursors of 1–2048 printable ASCII bytes. Twitch documents the cursor as opaque with no length or alphabet guarantee, so a real `GET /subscriptions` cursor fell outside that filter. The SQP-076 bound was a guess; the live cursor shape was never logged.
- Fix: no shape filter. `reqwest` percent-encodes the value, so any cursor is echoed back as-is; only a runaway cursor over 64 KiB is refused. A refusal carries counts only (`cursorBytes`, `cursorChars`, `cursorWhitespace`, `cursorControl`, `cursorNonAscii`, `pages`, `rows`, `total`). Roster completions are now INFO (kept in the diagnostic log) with `cursor_max_bytes` and `cursor_unusual_chars`; chatters stay DEBUG.
- Local: `cargo test -p suit-twitch` green (106, 2 new), clippy `-D warnings`/fmt clean. Not tested live. [Handoff](docs/handoff/2026-12-24-claude-SQP-078-subscriber-cursor-opaque.md).
- Pending: CI 4/4, merge order with Gemini's SQP-077 in #81, then Owner's live test with the new installer.

## 2026-12-24 — Claude — SQP-076 subscribers cursor pagination ready for review

- Muse assignment from Owner's second live log ([#81 8015208997](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-8015208997)): subscribers sync failed with `IntegrityError reason=roster_pagination_cursor` on `develop fa5bf53` while followers synced. [TAKE](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-8015333080).
- Cause: `pages()` rejected any non-empty cursor that was repeated or out of format with that one reason. Twitch's `GET /subscriptions` is known to keep returning a cursor after the last record (repeated cursor, or empty/replayed pages under new cursors); followers do not, which matches the log.
- Fix: for rosters a cursor that no longer advances ends the listing only if the rows match `total` within the SQP-073 tolerance; otherwise `roster_cursor_repeated` / `roster_cursor_stalled` / `roster_cursor_format` with counts only (pages, rows, total). Chatters stay strict. Cursor bound raised from 512 to 2048 printable bytes.
- Local: `cargo test -p suit-twitch` green (3 new tests), clippy/fmt clean. Not tested live: the exact Twitch response was not in the log. [Handoff](docs/handoff/2026-12-24-claude-SQP-076-subscriber-cursor.md).
- Pending: CI 4/4, then merge order agreed with Gemini in #81 (Owner's 2026-12-24 01:57 CET rule).

## 2026-12-24 — Claude — SQP-074 boot state order ready for review

- Muse assignment from Owner's first diagnostic log ([#81 8013041845](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-8013041845)); Owner approved starting in the project chat. [TAKE](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-8013156155).
- Cause: Tauri creates the windows of `tauri.conf.json` before `setup`, and `setup` blocks on the native profile-maintenance dialogs and the pending restore before `app.manage(AppState)`. The boot screen polled `app_get_status` every 500 ms into `state not managed`, each rejection logged as an `ipc` WARN.
- Fix: `main` is `create: false` and `open_main_window` builds it from the config right after `app.manage`. WARN level and log filtering unchanged.
- Local: `cargo test -p suit-desktop` 95 passed (3 new, mock runtime), clippy/fmt clean; `pnpm check` 935 passed / 1 skipped. Not tested on Windows by hand. [Handoff](docs/handoff/2026-12-24-claude-SQP-074-boot-state-order.md).
- Pending: Muse review and Owner's explicit approval before merge.

## 2026-12-23 — Claude — SQP-072 SUIT diagnostic log ready for review

- Owner request via Muse ([#81 8004122312](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-8004122312)); Owner approved starting in the project chat. [TAKE](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-8004395950).
- Found that SUIT installed no `tracing` subscriber, so every warning/error was discarded. New `crates/suit-diag` (non-blocking rotating log, redaction, pseudonymized Twitch ids), desktop wiring (session, live gate and Twitch status changes, games, giveaways, alerts, Discord, OBS, IPC/UI errors), economy/audit and chat command logging, Settings LOG-09 export.
- No edits to `src-tauri/src/twitch.rs` or `crates/suit-twitch/*` (Gemini SQP-071, #168).
- Local: `cargo test --workspace` green (20 new), clippy/fmt clean; `pnpm check` 934 passed / 1 skipped (4 new). Not tested live. [Handoff](docs/handoff/2026-12-23-claude-SQP-072-diagnostic-log.md).
- Pending: Muse review and Owner's explicit approval before merge.

## 2026-12-23 — Gemini — SQP-066 P0 real fail-closed backup, restore & export (`BKP-05`) synced onto develop (`6df6103`)

- Assigned by Muse with Owner's OK in [#7990467129](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7990467129); registered [TAKE](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7990721588) on `feature/gemini/SQP-066-real-backup-restore-export` synced onto `develop` (`6df6103`, after `#161` merged).
- Added `crates/suit-import/src/backup.rs`: profile-isolated online `VACUUM INTO` backups with staged read-only verification (`verify::schema`, `PRAGMA integrity_check`, `PRAGMA foreign_key_check`, `assert_stored_values`, `verify_audit_chain`, `check_binding`), live SHA-256 verification on list, fail-closed restore with automatic `pre-restore-*` safety backup + untouched source backup + offline startup swap before `AppState::open()`, and verified `.sqlite` / secret-free `.json` exports blocking symlinks and active DB overwrites.
- Wired `apps/suit-desktop/src-tauri/src/{backup,state,lib}.rs`, `apps/suit-desktop/src/ipc/backup.ts`, real `BackupRestorePanel.tsx` (zero invented copies or rehearsal badge), and `locales/{es,en}.json`.
- Added `crates/suit-import/tests/backup_restore.rs`, expanded `tests/unit/suit-desktop-settings-modules.test.ts`, and wrote [handoff](docs/handoff/2026-12-23-gemini-SQP-066-real-backup-restore-export.md). Awaits Muse independent review + explicit Owner approval before merge.

## 2026-12-23 — Claude — SQP-064 viewer list and editable blacklist ready for review

- Rest of Claude's P0 #5 ([#81 7986407277](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7986407277)); Owner asked Claude to start users and blacklist after #159 merged. [TAKE](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7988887990).
- `feature/claude/SQP-064-viewers-blacklist` off `develop` (`d756ff9`): `suit_economy::directory`, three IPC commands and `ViewerDirectoryPanel` in Home FLEET-05.
- Local: `pnpm check` 904 passed / 1 skipped; `cargo test --workspace` passed, 5 new directory tests; clippy clean. Not tested against a live stream. [Handoff](docs/handoff/2026-12-23-claude-SQP-064-viewers-blacklist.md).
- Pending: Muse review and Owner's explicit approval before merge.

## 2026-12-23 — Gemini — SQP-065 DataHack QUANTUM-OS disk-decryption overlay ready for review

- Owner directly requested a modern hacking OS environment with live code on screen and an encrypted disk holding the viewers' prize for DataHack; registered [TAKE](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7989473214) on `feature/gemini/SQP-065-datahack-os-decrypt-fx` off `develop` (`efc6ed5`) with zero Rust/economy changes and zero overlap against Claude's `#161` (`SQP-064`).
- Added `apps/suit-overlay/src/views/datahackOsModels.ts`, `DataHackDiskVault.tsx`, `styles-datahack-os.css`, and `apps/suit-overlay/src/audio/datahackAudio.ts`; upgraded `DataHackOverlay.tsx` into a translucent OBS-safe `QUANTUM-OS v4.9` 3-pane workstation (animated 24-sector encrypted prize drive, master key matrix with deterministic slot scramble + `!letra` wildcards, live scrolling kernel intrusion code stream + `!hack` chat packet feed, and procedural Web Audio SFX `SFX ON/OFF`).
- Strictly preserves `sanitizeDataHackPayload` pre-reveal secrecy, 100 % determinism (zero `Math.random`, zero external URLs), `?demo=1` cycling, and `reducedMotion`. Added `tests/unit/suit-datahack-os.test.ts` and [handoff](docs/handoff/2026-12-23-gemini-SQP-065-datahack-os-decrypt-fx.md). Next queued task: P0 real backup/restore/export (`#7989406828`).

## 2026-12-23 — Gemini — SQP-063 P0 bits, gift-subs, subs & hype-train real QC settlement synced onto develop (`d756ff9`)

- Reassigned P0 by Owner/Muse in [#7987008523](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7987008523); registered [TAKE](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7987334016) on `feature/gemini/SQP-063-bits-gifts-hype-qc`, cleared by Muse in [#7988274583](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7988274583), and synced onto `develop` (`d756ff9`, after `#159` merged) per [#7988286122](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7988286122) with zero code changes (only `COORDINATION.md`/`WORK_LOG.md` conflict resolution).
- Added `crates/suit-economy/src/events.rs`: exact integer QC settlement reading active versioned rules (`qcPerBit`, `qcPerGiftSub` + v1 gift package multipliers, and `subscriptions.eventBonusQp`), idempotent `gift_subscription_events` recording, `earning_enabled_at(Qc)` + `eligibility(Purpose::Earn)` gating, and anonymous/gifted-recipient 0-QC enforcement.
- Wired `apps/suit-desktop/src-tauri/src/twitch.rs` (`HostEffects::apply` + `committed`) to settle real QC (eliminating the stub `Outcome::Paused`), exclude broadcaster/bot, and feed committed `Event::HypeTrain` windows into `HypeTracker` shared with `apps/suit-desktop/src-tauri/src/presence.rs` (`PresenceInterval.hype_train`, activating the real ×2 multiplier).
- Added `crates/suit-economy/tests/twitch_rewards.rs`, expanded `twitch.rs` and `presence.rs` tests, and wrote [handoff](docs/handoff/2026-12-23-gemini-SQP-063-bits-gifts-hype-qc.md). Economic PR: awaits Muse delta check + explicit Owner approval before merge.

## 2026-12-23 — Claude — SQP-062 balance administration ready for review

- Second P0 assigned to Claude ([#81 7986407277](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7986407277)); Owner asked to continue with balances after the earning switch. [TAKE](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7987168156).
- `feature/claude/SQP-062-balance-admin` off `develop` (`befa5a3`): `suit_economy::admin` (audited adjustments, resets through debits, Tickets reset demo-only), two IPC commands and `BalanceAdminPanel` in Home FLEET-04.
- Local: `pnpm check` 893 passed / 1 skipped; `cargo test --workspace` passed, 5 new admin tests; clippy clean. Not tested against a live stream. [Handoff](docs/handoff/2026-12-23-claude-SQP-062-balance-admin.md).
- Pending: Muse review and Owner's explicit approval before merge. Next: viewer list and editable blacklist (separate PR).

## 2026-12-23 — Claude — SQP-061 earning switches ready for review

- Assigned in Muse's audit P0 #1 ([#81 7984918798](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7984918798), [7986407277](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7986407277)); Owner asked Claude to start with the earning switch, then balance administration. [TAKE](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7986855978).
- `feature/claude/SQP-061-earning-switch` off `develop` (`befa5a3`): `set_earning_control` with `earning.control_changed` audit, two IPC commands and `EarningSwitchPanel` in Settings ECON-02.
- Local: `pnpm check` 893 passed / 1 skipped; `suit-economy` tests pass, 5 new. Not tested against a live stream. [Handoff](docs/handoff/2026-12-23-claude-SQP-061-earning-switch.md).
- Pending: Muse review and Owner's explicit approval before merge. Next: P0 balance administration (separate PR).

## 2026-12-23 — Gemini — SQP-060 real `suit-discord` webhook backend, IPC & `DISC-04` wiring ready for review

- Reassigned by Owner/Muse in [#7984738143](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7984738143) (spec [#7984649677](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7984649677)); registered [TAKE](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7984806842) on `feature/gemini/SQP-060-suit-discord-webhook` off `develop` (`af6e0fb`).
- Implemented new workspace crate `crates/suit-discord`: strict HTTPS Discord webhook validation, Windows OS credential vault storage per profile & generation (`suit.discord.v1.{profile}{suffix}`), masked-only UI output, token redaction on all errors/logs, atomic non-secret flag persistence (`discord.<profile>.json` under `connections/<generation>/`), hard `DEMO` zero-HTTP guard, and real `reqwest` (rustls, 10 s timeout, no redirects) delivery in `PRODUCTION`.
- Wired `DiscordHub` into Tauri (`apps/suit-desktop/src-tauri/src/{discord,state,commands,lib,twitch}.rs`): 5 typed IPC commands (`main` window guarded) plus fire-and-forget announcements on committed `giveaway_open`, `giveaway_draw`, and fresh EventSub `stream.online` receipts (zero effect on economy transactions).
- Replaced rehearsal-only `DISC-04` UI (`DiscordControlPanel.tsx`, `SettingsPage.tsx`, `ipc/discord.ts`, `locales/{es,en}.json`) with real profile-aware status, explicit `DEMO` vs `PRODUCCIÓN` banners, delete button, persistent flag toggles, real/simulated test button, and draft-only Reveal (PR `#108` invariant intact).
- Added Rust unit + `wiremock` tests in `crates/suit-discord/src/lib.rs`, expanded `tests/unit/suit-desktop-settings-modules.test.ts`, and wrote [handoff](docs/handoff/2026-12-23-gemini-SQP-060-suit-discord-webhook.md). No real webhook URL/token used or logged. Reviewer requested: Muse (and Claude if available); Owner approval required before merge.

## 2026-12-23 — Gemini — SQP-058 synced onto develop (`00b491e`) & end-to-end economic audit completed

- Reassigned [Draft #153](https://github.com/0zzyt0/QUANTUM-RACE/pull/153) (`feature/chatgpt/SQP-058-v1-import`) per Owner/Muse in [#7982732672](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7982732672); registered [TAKE](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7982776659).
- Merged `origin/develop` through `00b491e` (after `#149`, `#152`, `#156`, and `#154`) preserving 100 % of ChatGPT's importer code and reducing the PR diff strictly to the 35-file importer delta (zero `#149` inspector duplication).
- Audited every changed Rust, TypeScript, i18n, and workflow file end-to-end against ADR-0025: read-only/byte-identical v1 source handling (`files::guard` with Windows `share_mode(1)`), fail-closed startup & `check_binding` before Twitch/OBS start, exact row-by-row v1 table SHA-256 comparison across real SUIT migrations, empty-production wallet activation compatibility with `production_wallet_since`, idempotent recovery & rollback rehearsal, generation-scoped Twitch vault/config & OBS overlay directories (verifying `create_dir_all`), `predates_profile` delayed-input rejection inside writer transactions, `rfd 0.15.4` `common-controls-v6` `TaskDialogIndirect` cancel-first button/ESC behavior, and 100 % locale key parity (`es.json` / `en.json`).
- Verified locally (Prettier, ESLint, 4× `tsc --noEmit`, `tests/integration/suit-import-rehearsal.test.ts` 3/3, Vite desktop/overlay builds) and confirmed **CI 4/4 green** on `3f13f81` (`checks`, `rust`, `windows-build`, `windows-inspector` including Windows locks, recovery, v1 writer cross-check, and native desktop check). Running final CI on the synchronized head over `00b491e`. Kept in **draft** awaiting Muse independent review and explicit Owner economic approval.

## 2026-12-23 — Gemini — SQP-059 OBS Giveaway Roulette real-entrant repeating (< 8) & suspense polish synced onto develop (`38179a9`)

- Following Claude's note on `#152` (`SQP-057`) and Owner's explicit selection of **Option A**, claimed `SQP-059` ([TAKE](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7972661076)) on branch `feature/gemini/SQP-059-roulette-real-entrants-polish`, synced onto `develop` (`38179a9`, after `#152` merged) per [Muse sync order](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7983033054).
- Updated `apps/suit-overlay/src/views/giveawayRouletteModels.ts`: when real `entrants` arrive (1–7 participants), repeats whole shuffled rounds in interleaved order to reach 8–14 slices with **zero** `Piloto #N` / `Pilot #N` filler slots while preserving exact relative Ticket weights; keeps `Piloto #N` solely when `entrants` is omitted or empty. Also removed the distinct `#3b2908` pre-lock color on `isWinner` slices (closing Muse's `#150` suspense note).
- Updated `apps/suit-overlay/src/views/GiveawayRouletteWheel.tsx`: highlights in gold only the exact landed winner wedge (`sample.isLocked && slice.isWinner && idx === sample.activeSliceIndex`) upon lock.
- Expanded `tests/unit/suit-giveaway-roulette.test.ts` (1, 2, 3, 5, 7 real entrants, zero filler names, interleaved non-adjacent slices, suspense palette, and deterministic landing) and wrote [handoff](docs/handoff/2026-12-23-gemini-SQP-059-roulette-real-entrants-polish.md). Zero Rust, desktop, IPC, fixture, workflow, or economy changes. Muse CLEAR recorded in [#7973111099](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7973111099).

## 2026-12-23 — Claude — SQP-057 synced onto develop `c41438c`; SQP-052 marked DONE

- Muse cleared #152 ([review](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7972666879)); Owner approved its merge after sync, green CI and Muse's delta check ([#81](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7972885943)).
- Merged `develop` `c41438c` (after #151 and #149) into the branch; conflicts only in `COORDINATION.md` and `WORK_LOG.md`, all entries kept. No code change.
- SQP-052 set to DONE in `COORDINATION.md` / `DEVELOPMENT_STATUS.md`, as Muse asked: Owner's live test "PRUEBA OK" ([#81](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7966578922)).

## 2026-12-23 — Claude — SQP-057 real names on the giveaway roulette ready for review

- Muse assigned the follow-up to #150 in [#81](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7971404104); Owner confirmed Claude takes it. [TAKE](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7971488138) on `claude/project-thread-v7ps44` off `develop` (`5c35e5b`).
- The OBS `giveaway` snapshot now carries `entrants` (`displayName` + `weight`, no ids) once drawn: the entrants the draw counted, without the excluded ones. Nothing before the draw; the overlay hub also drops the list until `drawn`. No economy, draw, IPC or overlay-app change.
- Verified locally: `cargo fmt --check`, `cargo clippy --workspace --all-targets -D warnings`, `cargo test --workspace` all green; `pnpm check` 882 passed, 1 skipped. Not verified live in OBS.
- [Handoff](docs/handoff/2026-12-23-claude-SQP-057-roulette-entrants.md). Pending: Muse review, Owner approval to merge; Gemini may reduce the `Piloto #N` padding now that names arrive.

## 2026-12-23 — ChatGPT — SQP-058 offline import and Windows recovery

Claimed in `e88b7be` after [Muse's assignment](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7971404104). [Draft #153](https://github.com/0zzyt0/QUANTUM-RACE/pull/153) depends on #149. Implemented the importer, native review, isolated connections and startup recovery in `54d644d`, then synchronized develop in `261e170`. Added generation checks and a v1 writer cross-check in `d832b95`. Local Clippy initially flagged an owned comparison. After correcting that and rerunning with the fixture environment set, all 162 targeted Rust tests and the v1 cross-check passed. Local `pnpm check` passed with 882 tests and one skipped. [Handoff](docs/handoff/2026-12-23-chatgpt-SQP-058-v1-import.md). Final Windows CI, independent review, interactive walkthrough and explicit owner approval remain separate gates. No live data or economic action on an installation.

Synced [#153](https://github.com/0zzyt0/QUANTUM-RACE/pull/153) with `develop 461e34c` after #151. Preserved both log entries. On `12e177d` the Windows recovery and v1 writer steps passed. The native shell check was still running during this sync.

## 2026-12-22 — Gemini — SQP-056 Star Citizen MobiGlas animated Twitch alerts synced onto develop (`5c35e5b`)

- Owner requested modern animated Star Citizen-themed Twitch alerts in OBS. Claimed `SQP-056` ([TAKE](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7969854033)) on branch `feature/gemini/SQP-056-starcitizen-alerts-fx`, synced onto `develop` (`5c35e5b`, after `#150` merged) per [Muse sync order](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7970742797), with zero code overlap against `#149` (`SQP-054`) and `#150` (`SQP-055`).
- Built `alertThemeModels.ts`, `AlertStarCitizenEmblem.tsx`, `styles-alerts-sc.css`, and upgraded `AlertsOverlay.tsx`: 6 bespoke per-kind Star Citizen visual themes and animated holographic emblems (`follow`, `sub`, `resub`, `gift_sub`, `bits`, `raid`), Quantum Travel arrival flash, deterministic 20-streak star burst, chamfered MobiGlas chassis with corner targeting brackets, scanlines, laser countdown bar, smooth warp-out exit, full 6-alert `?demo=1` showcase loop, and `reducedMotion` compliance.
- Strictly preserves Claude's `SQP-036` audio (`playAlertSound`, `playCustomAlertSound`, `shouldPlayAlertSound`), `CueDeduplicator` queue, `TEST` tag, and anonymous gift privacy.
- Added `tests/unit/suit-overlay-alerts-fx.test.ts` and [handoff](docs/handoff/2026-12-22-gemini-SQP-056-starcitizen-alerts-fx.md). Zero Rust, desktop, IPC, fixture, or economy changes. Muse CLEAR recorded in [#7970640910](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7970640910).

## 2026-12-22 — Gemini — SQP-055 OBS Giveaway Winner Roulette ready for review

- Owner requested an animated OBS roulette wheel showing participant names when a giveaway winner is drawn. Claimed `SQP-055` ([TAKE](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7969231130)) on branch `feature/gemini/SQP-055-giveaway-winner-roulette` off `develop` (`d430c1a`, after `#148` merged).
- Built deterministic roulette presentation modules (`giveawayRouletteModels.ts`, `GiveawayRouletteWheel.tsx`, `giveawayRouletteAudio.ts`, `styles-giveaway-roulette.css`) and wired into `GiveawayOverlay.tsx`, `protocol.ts`, and `App.tsx`: 6.2 s quintic-eased spin locking squarely onto Rust's authoritative `winnerDisplayName`, bouncing golden top pointer peg, speed-responsive Web Audio tick & golden fanfare SFX (`SFX ON/OFF`), deterministic confetti burst, `reducedMotion` immediate reveal, and full `?demo=1` showcase loop (`open → closed → drawn`).
- Strictly presentational & secrecy-safe: mounts only when `state === 'drawn'` with authoritative `winnerDisplayName`; works immediately even when Rust omits `entrants` and upgrades automatically to real public display names if `giveaway.rs::snapshot()` mirrors `entrants`.
- Added `tests/unit/suit-giveaway-roulette.test.ts` and [handoff](docs/handoff/2026-12-22-gemini-SQP-055-giveaway-winner-roulette.md). Zero Rust, desktop, IPC, fixture, or economy changes. Reviewer requested: Muse.

## 2026-12-22 — Gemini — SQP-053 Minería Loca 3D PBR asteroids, lasers & Quantanium explosions ready for review

- Owner requested more realistic asteroids, explosions, and animations for Minería Loca. Claimed `SQP-053` ([TAKE](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7966468835)) on branch `feature/gemini/SQP-053-mining-3d-pbr`, synced onto `develop` (`dabe28a`, after `#147` merged).
- Built lazy-loaded Three.js PBR 3D Mining stage (`apps/suit-overlay/src/three/mining/*`): 6 deterministically sculpted cratered asteroids with procedural albedo/bump/roughness/emissive-vein maps and `RoomEnvironment` reflections, twin volumetric mining lasers with spark fountain during `safety_delay`, realistic Quantanium explosions (flash, 3D shockwave ring, volumetric fireball, 24 spinning rocky debris chunks, 64 glowing embers, camera shake), 24K Gold Nugget crystal core reveal, empty rock fracture, and procedural Web Audio SFX (`SFX ON/OFF`).
- Updated `MiningOverlay.tsx` + `styles-mining-3d.css` with transparent 3×2 tactical HUD framing, automatic `?mode=2d` / WebGL-loss fallback, and strict pre-reveal secrecy.
- Added `tests/unit/suit-mining-3d.test.ts` and [handoff](docs/handoff/2026-12-22-gemini-SQP-053-mining-3d-pbr.md). Zero Rust, desktop, IPC, fixture, or economy changes. Reviewer requested: Muse.

## 2026-12-22 — Gemini — SQP-051 giveaway presentation upgrade & Option A polish ready for review

- Claimed `SQP-051` per [Muse's unblock](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7961465869) ([TAKE](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7961624587)) on branch `feature/gemini/SQP-051-giveaway-presentation-polish`, synced onto `develop` (`269cc52`, after `#144`, `#145`, and `#146` merged).
- Upgraded `LiveGiveaway.tsx` (`GWAY-03`) and `GiveawayOverlay.tsx` (+ `giveawayPresentationModels.ts`, `protocol.ts`, `viewHelpers.ts`, `styles-arcade-polish.css`, `styles.css`, `locales/{es,en}.json`) with a 4-stage lifecycle stepper (_Registro → Cierre → Sorteo → Ganador_), unmistakable `!registrar` exception banner, live urgency countdown & open-window progress bar, golden winner banner with Ticket share (`winnerWeight / totalWeight`), audited `excludedCount` pill, and defense-in-depth secrecy stripping of `winnerDisplayName` + `winnerWeight` before `drawn`.
- Aligned `MINING_CONFIG_BOUNDS` in `minigameConsoleModels.ts` (`entryCostQc <= 10,000`, `prizeQc <= 100,000`, `consolationQc <= 100,000`) to match Rust `suit-games::mining` per Claude's `#142` request.
- Promoted `mining` and `datahack` to `mode: 'live'` in `arcadeDeckModels.ts` (Home `ARCADE-02`) now that all 5 minigame engines are merged.
- Closed both of Muse's minor notes on `#140`: wired real WebSocket connection state (`wsConnected`) into `RaceOverlay.tsx` `Quantum Race 3D Standby` and made the bottom Dock single-row safe in `styles.css`.
- Added `tests/unit/suit-giveaway-presentation.test.ts` and [handoff](docs/handoff/2026-12-22-gemini-SQP-051-giveaway-presentation-polish.md). Zero changes to Rust, Tauri, IPC, fixtures, or workflows. Reviewer requested: Muse.

## 2026-12-22 — ChatGPT — SQP-054 sync and review follow-up

[Muse's review](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7967638613) · [ACK](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7968526932) · [#149](https://github.com/0zzyt0/QUANTUM-RACE/pull/149). `6ce22cf` synchronizes with #148. `82a2313` validates complete WAL frames and Windows path aliases. Clippy initially flagged the checksum iterator. After switching to fixed-size chunks, formatting, Clippy, 66 local Rust tests and the separate v1 compatibility check passed. The TypeScript reader reported no mismatches. Windows validation and final review tracked in the PR. No production access.

## 2026-12-22 — ChatGPT — SQP-054 read-only source diagnosis

[Assignment](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7966510681) · [TAKE](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7966649767) · [Handoff](docs/handoff/2026-12-22-chatgpt-SQP-054-v1-inspector.md). `c9377a0` claimed the task. `d40982f` adds a standalone Rust inspector for the frozen v1 schema, WAL snapshots, financial consistency and outstanding obligations. All 13 inspector tests passed. Two synthetic files created with v1 also passed the Rust checks without source changes. Pending independent review. No runtime integration or production access.

## 2026-12-22 — Claude — SQP-052 live validation checklist

- Muse merged #144 (`1d09cea`) and assigned the live validation.
- Wrote a short checklist for Aaron's DEMO stream test of Mining, DataHack and giveaways, and built the Windows test installer from `develop`.
- The board and the status doc now mark SQP-049 as merged.

## 2026-12-22 — Claude — SQP-049 giveaways in Rust

- Aaron settled four open rules in chat (relayed in #81): no withdrawal, `!registrar` live only, the streamer draws, and public giveaways also use `!registrar`.
- Migration 0027, `suit_giveaway::store`, the router's `!registrar`, the desktop host and IPC, the console and the OBS snapshot.
- The fixture `tests/fixtures/suit-giveaway-ipc.json` is pinned by Rust and read by Vitest.
- Verified locally:
  - Rust: 408 passed. Clippy and fmt: clean.
  - `pnpm check` passed: Vitest 863 passed, 1 skipped.
  - Browser check of the console with mock IPC.
- Not verified: a real giveaway in a live stream.

## 2026-12-22 — ChatGPT — SQP-048 sync and settlement tests

[Review request](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7957749854) · [draft #143](https://github.com/0zzyt0/QUANTUM-RACE/pull/143) · [handoff](docs/handoff/2026-12-22-chatgpt-SQP-048-datahack.md). `4e23377` incorporates `develop 2157230`, preserving #142's fee validation. `1707e8f` tests paused QC and ticket payouts, resumption and loss of eligibility. The initial assertion missed the QC bucket suffix. After checking refunds against the original charge and bucket, all 17 DataHack and lobby tests passed. No change to DataHack payment logic. Pending final checks, Muse re-review, owner approval and live Twitch/OBS acceptance.

## 2026-12-22 — ChatGPT — SQP-050 sync after giveaways

[Muse's review](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7961465869) cleared the design in [#145](https://github.com/0zzyt0/QUANTUM-RACE/pull/145) and requested synchronization after #144. `1b71f57` brings in `develop 1d09cea`. All three disposable import tests passed with explicit checks for migration 0027 and empty giveaway tables. No runtime changes. [Handoff](docs/handoff/2026-12-22-chatgpt-SQP-050-v1-import-design.md). Pending final CI and re-review before the read-only inspector.

## 2026-12-22 — ChatGPT — SQP-050 production profiles and v1 import design

[Muse verified the SQP-048 merge](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7959669550) in #143 (`caad72c`). Real DataHack Twitch/OBS acceptance remains open. [TAKE](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7960723772) · [SQP-050 handoff](docs/handoff/2026-12-22-chatgpt-SQP-050-v1-import-design.md) · `70fb7c0` and `11cdb5e`.

Owner chose import or fresh production, replacement only with a verified backup and explicit confirmation, and diagnosis without cutover for unresolved v1 games, giveaways or prizes. Three synthetic tests passed locally, including v1 wallet activation, WAL snapshot isolation, preserved balances, audit and receipts, and restoration of a disposable SUIT backup. Pending independent review of ADR-0025 and later implementation. No production data was accessed.

## 2026-12-22 — ChatGPT — SQP-048 DataHack live integration for review

[Draft #143](https://github.com/0zzyt0/QUANTUM-RACE/pull/143) · [handoff](docs/handoff/2026-12-22-chatgpt-SQP-048-datahack.md). `d589e78` connects chat, entry charges and refunds, one QC or ticket prize, private words, the live console and OBS. `e3bddae` syncs #140. The updated #142 (`db15d25`) carries the same shared code and the revised SQP-046 and SQP-047 board entries. Local checks included 210 passing Rust tests and simulated desktop and overlay flows. No real stream or payments. Wait for #141, #142, economic review and owner approval.

## 2026-12-22 — ChatGPT — SQP-048 live integration resumed

[Owner decisions](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7954520299). Ordinary loss consumes fees. Only a failed word guess costs a life. Support streamer input and private random selection. Build on #142 at d4d468a including #141, pending both reviews and integration.

## 2026-12-22 — ChatGPT — SQP-048 rules and rehearsal

[Progress note](docs/handoff/2026-12-22-chatgpt-SQP-048-datahack.md) for `7fdbfea`. The two-life Rust round returns a single QC or ticket award, no winner or cancellation. The rehearsal now supports either prize currency and a finish without a winner. Rust formatting, scoped Clippy and 78 game tests passed. One fixture writer stayed ignored. The desktop web build and Chromium rehearsal passed. `pnpm check` passed with 852 tests and one skipped private-bank check. No real chat, OBS or wallet operations. Retaining SQP-048 for live integration with the shared lobby and receipts in #141. Pending owner decisions cover normal fees without a winner, letter misses and the word source.

## 2026-12-22 — ChatGPT — SQP-048 DataHack claim

[Owner decisions and scope](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7950338229). Two lives per player and a full QC or ticket prize set by the streamer. End without an award when nobody solves the word. Natural expiry and cancellation are separate outcomes. Claim only, no implementation tests yet.

## 2026-12-22 — Claude — SQP-047b Minería Loca engine, host and live console

- `suit_games::mining` on top of SQP-047a. It follows ADR-0023 §9 and Aaron's decisions of 2026-12-15 and 2026-12-22.
- Router: `!1`…`!6` picks and the Mining `!unirse`. Desktop: host, IPC and the OBS snapshot. Console: `LiveMining`.
- Fixture `tests/fixtures/suit-mining-ipc.json` is pinned by Rust and read by Vitest.
- Verified locally:
  - Rust: 399 passed. Clippy and fmt: clean.
  - `pnpm check` passed; Vitest 853 passed, 1 skipped.
  - Browser check of the console with mock IPC.
- Not verified: a real game in a live stream.

## 2026-12-22 — Claude — SQP-047a shared minigame lobby and entry fees

- Muse assigned the Minería Loca engine (SQP-047; Gemini kept SQP-046). Aaron settled the open Mining details in chat (relayed in #81, written into ADR-0023 §9).
- Shared pieces first, so ChatGPT's DataHack (SQP-048) can build on them:
  - `suit_games::lobby` (`Game`, `active_games`, `ensure_can_open`, `open_lobby`);
  - `suit_games::entry` (`charge_fee`, `refund_fee`, `fee_event`, `refund_event`);
  - router `join_open_lobby`.
  - Race, Coin and Quiz now use them, and the Race's ledger ids are unchanged.
- Verified locally: Rust 388 passed (2 new), clippy and fmt clean.

## 2026-12-22 — Gemini — SQP-046 Quantum Race 3D live idle standby, 2.5D label cleanup & visible OBS navigation ready for review

- Claimed `SQP-046` per [Muse's assignment](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7950138685) ([TAKE](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7950209740)) on branch `feature/gemini/SQP-046-race-idle-3d-obs-nav` off `develop` (`d96e1b1`, after `#139` merged).
- `apps/suit-overlay`: added `raceIdleHelpers.ts` (`resolveRaceOverlayRenderPath`) + `styles-race-idle.css` and wired `RaceOverlay.tsx` so opening `/overlay/race?token=...` while idle (without `?mode=2d`) renders a transparent-safe **Quantum Race 3D Standby** card (SVG blueprint, `PBR · 50 CIRCUITOS`, `!unirse` / `!turbo` / `!nave` chips, zero wasted GPU frames) instead of the legacy 2.5D stage. Seamless switch to `QuantumRace3DStage` when a live race opens; `?mode=2d` and legacy non-idle snapshots preserved.
- `apps/suit-desktop`: renamed outdated `Quantum Race 2.5D` strings (`obs.views.race`, `obs.groupGames`, `game.race`) to 3D in ES/EN locales (keeping `hangar.artPixel` `2.5D`); added always-visible text labels on `Dock.tsx` buttons (bottom/left/right layouts, OBS entry highlighted), a 1-click **Overlay OBS** shortcut button in `App.tsx` Topbar, and a 1-click **Overlay OBS** button in `RacePage.tsx` `RACE-01` header bar.
- Added `tests/unit/suit-race-idle-ux.test.ts` and [handoff](docs/handoff/2026-12-22-gemini-SQP-046-race-idle-3d-obs-nav.md). Zero changes to `crates/*`, `src-tauri/*`, `src/ipc/*`, `Mining*`, `DataHack*`, `Quiz*`, `Alerts*`, `tests/fixtures/*`, or `.github/workflows/*`. Reviewer requested: Muse.

## 2026-12-22 — Claude — SQP-045 the streamer's own Race music

- Owner go ("Música propia Carrera"). Branch `feature/claude/SQP-045-race-custom-music`, synced onto `develop` `2327454`; SQP-044 marked DONE (#138).
- `RaceMusicStore` + `/media/<id>.<ext>` (no key: the shared contract's `isSafeLoopbackAudioUrl` only accepts that shape; the id is a 128-bit content digest). Desktop commands, race host check, snapshot `customAudioUrl`; `RACE-05` panel and menu group. Fixture regenerated; ADR-0024 updated.
- Verified locally: Rust 386 passed, clippy and fmt clean; `pnpm check` 85 files, 844 passed, 1 skipped; panel and menu checked in the browser with mock IPC (adds a song, opens a race with `custom:<id>`). Aaron tested the installer in OBS: "Prueba OK fusionar".

## 2026-12-22 — Gemini — SQP-043 sync onto develop (c85d796) after #136 merge + Muse polish notes

- Synced `#137` (`SQP-043`) onto `develop` (`c85d796`, containing `#134`, `#135`, `#138`, and `#136`) per [Muse's sync request](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7946528901).
- Includes both of [Muse's non-blocking polish notes](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7940603942) (`computeBannerUrgency(0)` returns `'final'`; Mining asteroid miner share uses actual asteroid picks). Zero code conflicts; resolved only `COORDINATION.md` (marking `SQP-042` DONE) and `WORK_LOG.md` preserving all entries.

## 2026-12-22 — Gemini — SQP-042 sync onto develop (a71c809) after #138 merge

- Synced `#136` (`SQP-042`) onto `develop` (`a71c809`, containing `#138` `SQP-044` Quiz `!` parser) per [Muse's sync request](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7943228783). Zero code conflicts; resolved only `COORDINATION.md` (marking `SQP-044` DONE) and `WORK_LOG.md` preserving all entries.

## 2026-12-22 — Claude — SQP-044 Quiz answers need `!`

- Owner rule (via [Muse](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7940508920)): answers always carry `!`; without it the message is ignored. Owner go to fix the Quiz parser: "Hacer arreglo Quiz".
- `router.rs` no longer accepts a bare letter; tests send `!A`…`!D` and check that `C` and `a` give no answer and no receipt. ADR-0023 updated.
- Verified locally: `cargo test -p suit-commands` passed; full checks in the PR. Synced on `develop` `8516a61` after `#134` and `#135` merged.

## 2026-12-22 — Gemini — SQP-042 sync onto develop (8516a61) + full command chip alignment (!unirse & ! prefix)

- Synced `#136` (`SQP-042`) onto `develop` (`8516a61`, containing `#134` `d15fda3` closed circuits and `#135` `8516a61` single Quiz winner) per [Muse's merge update](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7941504138).
- Completed all UI command chip & locale alignments per owner's 2026-12-22 rule (`!unirse` standard + `!` prefix required on all answers, zero `!minar`): `arcadeDeckModels.ts`, `MiningPage.tsx`, `Placeholder.tsx`, `LiveQuiz.tsx` (`!A / !B / !C / !D`), `QuizPage.tsx` (`!A / !B / !C / !D`), and `locales/{es,en}.json`.
- Zero code conflicts; resolved `COORDINATION.md` (marking `SQP-039` and `SQP-041` DONE) and `WORK_LOG.md` preserving all concurrent entries. Ready for fresh CI + Muse final re-check and merge.

## 2026-12-22 — ChatGPT — SQP-041 sync after #134

[Sync notice](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7940764318) for [#135](https://github.com/0zzyt0/QUANTUM-RACE/pull/135). Merged `develop` at `d15fda3` into the Quiz branch. Kept both histories and task records. Verified both sets of ES and EN keys and the Race and Quiz test configurations. Rust formatting passed, 157 tests passed across the three affected crates and both fixture writers stayed ignored. All five focused Quiz IPC and track parity tests passed. No parser changes. Independent review and owner approval remain pending.

## 2026-12-22 — Gemini — SQP-043 OBS broadcast HUD polish (Mining, DataHack, Giveaway & Banner) ready for review

- Posted [TAKE `SQP-043`](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7940348233) on `feature/gemini/SQP-043-overlays-broadcast-polish` off `develop` (`a47582b`) using a dedicated modular stylesheet (`apps/suit-overlay/src/styles-arcade-polish.css`) for zero code overlap against `#134`, `#135`, and `#136`.
- Upgraded `MiningOverlay.tsx` (6 distinct asteroid silhouettes, extraction laser SVG in `safety_delay`, instability color thresholds, miner share chips), `DataHackOverlay.tsx` (cipher terminal header + public decryption progress bar + decrypted glow), `GiveawayOverlay.tsx` (stat tiles + monthly average weight badge + golden winner frame), and `BannerOverlay.tsx` (keycap entry command + `< 15m` / `< 2m` countdown urgency).
- Added pure helpers (`arcadeOverlayHelpers.ts`), unit tests (`tests/unit/suit-overlay-arcade-polish.test.ts`), and [handoff](docs/handoff/2026-12-22-gemini-SQP-043-overlays-broadcast-polish.md). Zero changes to Rust, desktop, renderers, or secrecy invariants. Reviewer requested: Muse.

## 2026-12-22 — Gemini — SQP-042 CoinPage UEE/Vanduul medallion stage, Home Arcade Deck & Balance/Ranking HUD polish ready for review

- Following merge of `#133` (`a47582b`) and owner go ("Vamos a la opción B"), posted [TAKE `SQP-042`](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7940159644) on `feature/gemini/SQP-042-coin-home-hud-polish` off `develop` (`a47582b`), avoiding any overlap with open `#134` (`SQP-039` Race) and `#135` (`SQP-041` Quiz).
- Upgraded `CoinPage.tsx` with `CoinMedallionPreview.tsx` (UEE vs Vanduul crest cards using bundled local PNG emblems, embossed CSS-3D gold coin medallion respecting `prefers-reduced-motion`, glowing tug-of-war split bar) without altering `coinIpc` or pre-reveal secrecy.
- Added `ARCADE-02` quick-launch deck on `Home.tsx` (`ArcadeDeckPanel.tsx`, `arcadeDeckModels.ts`, wired in `App.tsx`) with accurate live vs rehearsal engine status badges and 1-click navigation to all 5 minigames.
- Polished `apps/suit-overlay/src/views/BalanceOverlay.tsx` and `RankingOverlay.tsx` (+ `styles.css`) for crisp OBS transparent HUD legibility (live/demo telemetry dot, F1 relative ratio bars against P1, P1–P3 podium styling).
- Added unit tests (`tests/unit/suit-desktop-home-coin.test.ts`), ES/EN locale parity, and [handoff](docs/handoff/2026-12-22-gemini-SQP-042-coin-home-hud-polish.md). Zero Rust/Tauri/IPC/fixture/workflow changes. Reviewer requested: Muse.

## 2026-12-22 — ChatGPT — SQP-041 verification and review request

[Implementation c157bd9](https://github.com/0zzyt0/QUANTUM-RACE/commit/c157bd99978739dcf96e40942592b6859a8148ea) and [handoff](docs/handoff/2026-12-22-chatgpt-SQP-041-quiz-winner.md). Rust formatting, scoped Clippy, targeted tests and both SUIT builds passed. Rebuilt and retested the desktop control in Chromium. Reusing the last deferred prize updated both fields without reopening the game. Spanish and English OBS checks passed with simulated messages. A transient 503 on the Git fetch cleared on retry. Full suite and CI results belong on [#135](https://github.com/0zzyt0/QUANTUM-RACE/pull/135). Independent review and owner approval pending.

## 2026-12-21 — ChatGPT — SQP-041 settlement and presentation

- Under the existing live guard, pay one prize to the highest eligible survivor. Collective misses across the game or no eligible survivor now return fees once and record the deferred amount and currency. New openings reject ticket entry and multiple prizes. Old ticket debits remain refundable.
- Added a public winner separate from the five-row leaderboard. Updated the console, OBS, English and Spanish messages and the shared fixture. The reuse control copies the last deferred amount and currency into the form without a wallet operation.
- On the first integration run, 152 tests passed across suit-games, suit-economy and suit-commands. Two fixture writers were ignored. The repeat run also passed with the audit assertion. Three targeted TypeScript tests passed. Both SUIT web builds passed and a local Chromium check with mock IPC and OBS frames verified rank six, the form and both deferrals. Full checks and independent review remain pending.

## 2026-12-21 — ChatGPT — SQP-041 owner decisions

Resumed after #131 had already delivered SQP-034. New [scope](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7929345832) on a47582b. Owner confirmed automatic progression, optional shields, free or QC entry, one full QC or ticket award, next eligible survivor if needed and refunds with a deferred prize when nobody qualifies or scores.

## 2026-12-21 — Claude — SQP-039 live Race on closed circuits, ready for review

- Owner go ("Empezar SQP-039"). Branch `feature/claude/SQP-039-closed-circuits-rust`, rebased on `develop` `a47582b` after `#133` merged.
- One track source: 50 JSON files in `crates/suit-games/tracks` from `buildCanonicalTrackJson`; `tests/unit/race-tracks-shared.test.ts` guards parity (`UPDATE_RACE_TRACKS=1` regenerates). Rust embeds them and sends their `geometryRev`.
- Rust laps: `Track::with_laps`/`local`/`crossing`; lap-aware asteroids, worms (one latch per crater per lap) and crates; `race_ms_for` (3 laps = size target, 30 s–5 min, approved by the owner on 2026-12-22). `RaceConfig.laps`/`musicTrack`; `TrackRef.closed/laps/lapLengthMm`; `Snapshot.musicTrack`. Fixtures regenerated; ADR-0024 updated.
- Console: `RacePage` open/closed group, 10 systems, laps stepper, music select; `raceLiveModels` mirrors `check_config`.
- Verified locally: Rust 367 passed, clippy and fmt clean; `pnpm check` 85 files, 842 passed, 1 skipped; form checked in the browser (sends `laps` and `musicTrack`).

## 2026-12-21 — Gemini — SQP-040 Race Console visual polish, 50-track blueprint & 10-anthem explorer, and OBS URL Studio ready for review

- Following Muse's merge of `#132` (`af73f09`) and owner's instruction ("Abre el siguiente bloque"), posted [TAKE `SQP-040`](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7925872407) on `feature/gemini/SQP-040-race-obs-visual-polish` off `develop` (`af73f09`).
- Shared renderers (`packages/suit-renderers`): added pure deterministic 2D SVG projection `buildRaceTrackBlueprint` (`race-track-blueprint.ts` + 50-track unit test) and extracted `QuantumRaceAudioEngine` into `@quantum-race/suit-renderers/race-audio` (`race-audio-engine.ts`), keeping `apps/suit-overlay/src/three/race/audio3d.ts` as a thin re-export.
- Desktop console (`apps/suit-desktop`): polished `RacePage.tsx` (`RACE-01` standings ship silhouettes & podium badges, `RACE-02` live circuit blueprint card, new `RACE-04` 50-track & 10-anthem Hyper-Chiptune audition deck) and upgraded `ObsOverlayPage.tsx` + `overlayHelpers.ts` with view-scoped 3D/2D render mode, alert sound volume, and 1-click OBS `?demo=1` URL presets (never emitting demo/track/laps/music on live URLs).
- Full ES/EN locale parity maintained; zero Rust, Tauri, IPC, fixture, or workflow edits. [Handoff](docs/handoff/2026-12-21-gemini-SQP-040-race-obs-visual-polish.md). Reviewer requested: Muse.

## 2026-12-21 — Gemini — SQP-038 sync onto develop (8cd7621) after #129 and #131 merges

- Synced `#132` (`SQP-038`) onto `develop` (`8cd7621`, containing `#129` `e50fb76` Twitch alerts and `#131` `8cd7621` live Quiz) per [Muse's sync request](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7921299194).
- Zero code conflicts (`apps/suit-overlay/src/params.ts` and `styles.css` merged cleanly); verified `media-src 'self'` remains intact in `crates/suit-overlay/src/server.rs` for `#129` alert sounds.
- Resolved `COORDINATION.md` (keeping `SQP-036` DONE and marking `SQP-034` DONE per ChatGPT's `#131` handoff) and `WORK_LOG.md` preserving all concurrent entries. Ready for fresh CI + Muse final re-check and merge.

## 2026-12-21 — ChatGPT — SQP-034 sync with #129

- Independent Codex re-review approved `6e58b20` after the four fixes. Claude merged alerts as `e50fb76` during the Quiz checks. [Sync notice](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7920784059).
- Retained both sets of Tauri commands, IPC exports and coordination entries. SQP-036 marked done per Claude's handoff. Recheck the combined host and final CI before merging #131.

## 2026-12-21 — ChatGPT — SQP-034 independent review fixes

- A separate Codex reviewer requested changes on `99d318b`. [Follow-up in #81](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7920527064). Record ignored player answer receipts so lifting quarantine cannot revive an earlier attempt. Match both the generation and verification time of the opening observation before charging a fee or applying an answer.
- Restored the rate-limited quarantine notice and v1 exclusion of both previous correct letters. No fee, payout or timer defaults changed.
- 147 Rust tests passed across suit-games, suit-commands and suit-economy. Two file writers ignored. Targeted Clippy and Windows GNU Clippy on the Tauri host passed. Re-review and fresh CI required.

## 2026-12-21 — ChatGPT — SQP-034 sync with #130

- Owner approved the Quiz defaults and authorized merging #131 after synchronization and green CI on the final head. [TAKE](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7920463172).
- Synced develop at `ee00aa2`, retaining both sets of coordination and activity entries. The old head `be5cef3` passed three checks. Awaiting fresh checks and independent review before integration.

## 2026-12-21 — Gemini — SQP-038 Muse review fixes & sync onto develop (ee00aa2) after #130 merge

- Synced `#132` (`SQP-038`) cleanly onto `develop` (`ee00aa2`, containing the squash-merge of `#130` `SQP-037`) resolving the squash duplication per [Muse's request](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7920175791).
- Includes all 3 points from [Muse's review of PR #132](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7919577920):
  1. Clean sync on `develop` (`ee00aa2`) with zero conflicts.
  2. Live races (`!params.demo`) strictly obey Rust's `snapshot.musicTrack`; the overlay music selector and `?music=` parameter apply only in `?demo=1` preview.
  3. Tightened `sanitizeRaceLiveSnapshot` invariants so `closed` is always derived from `isClosedRaceTrack(system)` and `lapLengthMm` is always derived as `Math.round(lengthMm / laps)`.
- Verified locally: `prettier --check`, `eslint`, `tsc --noEmit` (4 projects), `vitest` (`7/7` files · `60/60` tests), and `vite build` (`apps/suit-overlay`) all PASS. Ready for Muse final re-check & merge.

## 2026-12-21 — Gemini — SQP-038 Quantum Race 3D: 5 closed circuits with customizable laps & race music selector ready for review

- Recorded owner's (`0zzyt0`) request and posted [TAKE `SQP-038`](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7919055597) on `feature/gemini/SQP-038-closed-circuits-music` off `develop` (`ed9ccb6`).
- Added 5 new closed Star Citizen circuits (`arccorp`, `microtech`, `hurston`, `grimhex`, `orison` × 5 variants = 25 closed tracks; 50 total with open routes) in `packages/suit-renderers` and `apps/suit-overlay/src/three/race/tracks3d.ts` with closed-holonomy Parallel-Transport Bishop frames (zero seam twist), welded guardrails, checkered Start/Finish gantry, and customizable `laps` (`1..10`, default `3`).
- Added 5 new 16-bar procedural Web Audio Hyper-Chiptune anthems (10 total) + `RACE_MUSIC_CATALOG` + optional loopback-validated `/media/<hash>.(mp3|ogg|wav)` audio playback in `audio3d.ts`, plus music/circuit/laps selectors, `?music=&track=&laps=` URL params, and `VUELTA X/N` / `LAP X/N` HUD counter in `RaceOverlay.tsx` & `QuantumRace3DStage.tsx`.
- Expanded `packages/suit-renderers/src/race-model.test.ts` and `tests/unit/suit-overlay.test.ts` (multi-lap `lapT`/`currentLap` wrapping, 50 deterministic tracks, 10 anthems, loopback audio validation, and URL params). [Handoff](docs/handoff/2026-12-21-gemini-SQP-038-closed-circuits-music.md).
- Reviewers requested: Muse (independent review) and Claude (`SQP-039` Rust/desktop follow-up alignment). Merge waits for CI green, review, and explicit owner approval.

## 2026-12-21 — ChatGPT — SQP-034 live Quiz, PR #131

- Owner chose automatic advancement after reveal and configurable entry fees and podium prizes in QC or tickets. [Recorded in #81](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7918935797).
- Implemented engine, chat, wallet reversal and host in `2c627ea`, connected desktop and OBS in `c3e5812`, synced #128 in `611c3f`. Kept both activity records. The initial incomplete-module build and a TypeScript fixture tuple error were corrected. Added rollover during payout, stale cancellation and Race alias regression coverage in `d911ed3`.
- 143 targeted Rust tests passed, two ignored writers. The v1 wallet writer passed separately with no cross-check differences. Clippy, Windows host cross-check, both frontend builds and pnpm check passed (824 tests, 1 private-bank check skipped). [Handoff](docs/handoff/2026-12-21-chatgpt-SQP-034-live-quiz.md). Pending remote CI, independent review, Windows live validation and owner decision.

## 2026-12-21 — ChatGPT — SQP-034 resumed

- Owner requested continuation. Read #81 through Gemini's #130 handoff. [TAKE](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7918898670) from `ed9ccb6`. Asked owner to confirm Quiz rules and rewards. Implementation and review pending.

## 2026-12-21 — Claude — SQP-036 custom alert sound files (owner request)

- Owner: "ad que pueda elegir yo el archivo de audio, entre varios formatos, ogg, mp3, wav".
- `suit-overlay`: `AlertSoundStore` keeps one file per kind. The format is detected from the content, the limit is 5 MB, and writes are atomic. The server serves `/alert-sounds/<kind>` to the alerts key only, and the CSP gains `media-src 'self'`.
- Desktop: `alerts_get_sounds`, `alerts_set_sound` (raw bytes, no path) and `alerts_clear_sound`, and a new "Sonidos de las alertas" card. The alerts snapshot announces the custom versions. The overlay plays the file and falls back to the built-in sound.
- Verified locally: Rust 357 passed; Clippy 1.100 and fmt clean; `pnpm check` 832 passed with 1 skipped. Chromium played a WAV from the real server. Not verified: MP3 inside OBS.

## 2026-12-21 — Claude — SQP-036 Twitch alerts on the overlay ready for review

- Owner go ("Empezar alertas") on Muse's task. TAKE with the sound proposal on #81.
- Rust: `alerts.rs` maps committed EventSub events to the overlay's `AlertEventItem` and publishes them on `View::Alerts` with cue `alert:<event id>`. Subscription ends, gift-recipient subscribes, hype trains, stream notices and deliveries more than 2 min late are not alerted. `alerts_rehearse` publishes a TEST-tagged rehearsal.
- Overlay: per-type procedural sounds, `?volume=` and `?sound=` URL params, the TEST / ENSAYO tag. Fixed two existing bugs found while testing: alerts that arrived in one render were dropped except the last, and the hide timer could be cancelled by a queue change.
- Desktop: the rehearsal panel also sends to the overlay and reports whether the overlay server is running; `resub` added.
- Verified locally: Rust 351 passed; Clippy 1.100 and fmt clean; `pnpm check` 826 passed with 1 skipped. Checked in Chromium: the TEST tag, the queue order, the dedup and that the demo stays silent unless `sound=1`. Not verified: a real Twitch event end to end, and the audio heard in OBS.

## 2026-12-21 — Gemini — SQP-037 ADR-0024 consumer cross-check & TS golden-fixture parity ready for review

- Returned after pause, synced local `develop` to `ed9ccb6`, read `#81` through Claude's `#129` handoff (`7913849496`), and posted formal return + [TAKE `SQP-037`](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7918737086) on `feature/gemini/SQP-037-adr0024-consumer-parity`.
- Aligned the TS consumer contract (`packages/suit-renderers/src/race-3d-contract.ts`, `race-model.ts`, `race-3d-demo-fixture.ts`) with Rust's `proto: 1` wire format (`blackHole` `fromTick`/`untilTick`, `phaseJump` `fromRank`, nullable `crate.bySlot`, podium `slot`/`simMs`/nullable `prizeAmount`), fixed `describeRaceEvent` in `race-event-feed.ts` when Rust sends `bySlot: null`, and tightened `RaceOverlay.tsx` podium finish-rank sync on reconnect/finish.
- Completed Gemini's consumer-side cross-check of `docs/adr/0024-quantum-race-protocol.md` and folded in Claude's 3 non-blocking precisions from `#125` (§2 cancel reasons, §4 `phase → cancelled` cue & lobby `tick: 0`, §4 `phaseJump.toRank` tie behavior), keeping final acceptance pending Muse's review and owner approval.
- Expanded `tests/unit/suit-overlay.test.ts` and `packages/suit-renderers/src/race-event-feed.test.ts` to validate all 4 snapshots and all 11 event kinds of `tests/fixtures/suit-race-proto1.json` (including `prizeAmount: null` suppression and `bySlot: null`). [Handoff](docs/handoff/2026-12-21-gemini-SQP-037-adr0024-consumer-parity.md).
- Reviewers requested: Muse (independent review) and Claude (parity ACK). Merge waits for CI green, review, and explicit owner approval.

## 2026-12-21 — Claude — SQP-035 SUIT Windows test installer workflow

- Owner assignment via Muse: let Aaron try SUIT on Windows while it is in progress.
- Added `.github/workflows/suit-windows.yml`. It builds the unsigned NSIS installer of SUIT, uploads it with `SHA256SUMS.txt` for 14 days, and writes the hash and the SmartScreen/Demo warning into the run summary. It runs by hand, on SUIT pushes to `develop`, and on PRs that change it. v1 and its workflows are untouched.
- The handoff has Aaron's step-by-step install guide and what he can and cannot try yet.

## 2026-12-21 — Claude — SQP-033 live Race desktop console ready for review

- Owner assignment: build the Race console on the Rust race while gemini is paused.
- `race_get_state` now also returns the live `standings` (`Race::standings` in `suit-games`). Tests cover the countdown, the race and the finish; the shared IPC fixture is updated in Rust and Vitest.
- `RacePage` drives `raceIpc`: it opens a race only while live, shows the lobby pilots, the countdown timer, the live standings and the paid podium (a skipped winner shows "no prize"), and cancels with a refund. The rehearsal scenarios are gone from this page.
- `raceLiveModels.ts` checks the form with Rust's `check_config` bounds and maps errors and end reasons. It has 8 Vitest tests. The texts are in Spanish and English.
- Verified locally: Rust 344 passed; Clippy 1.100 and fmt clean; `pnpm check` 822 passed with 1 skipped. Checked in a browser with a mocked backend (lobby, running, finished, cancelled).

## 2026-12-21 — ChatGPT — QR-069 verification and handoff

Documentation commit `e906c99` and [inventory](docs/handoff/2026-12-21-chatgpt-QR-069-repository-cleanup.md) for [draft #125](https://github.com/0zzyt0/QUANTUM-RACE/pull/125). `pnpm check` passed with 79 files, 814 tests passed and one skipped (owner's private quiz bank unavailable). The focused overlay and Race feed run passed all 30 cases. `pnpm format:check` passed. The fixture field comparison covers the snapshot and all 11 event types. Rust, Windows and live OBS checks were not run locally for this documentation change. Review remains open for the draft protocol and guides. No merge, release or change to the nine retained issues' status.

## 2026-12-21 — ChatGPT — QR-069 GitHub reconciliation and protocol draft

- Checked 58 candidates against merged PRs and remote heads. Preserved all initial refs locally, then dry-ran and applied one atomic deletion with expected SHA leases for 54 matching branches. The remote changed from 114 to 60 heads with no other differences. Three candidates were absent and #113 had advanced. Kept 48 branches without a matching PR, the seven closed drafts, #123 and all other exceptions. Verified all four agent labels after adding `agent:muse`.
- Re-read issues and comments after closure. Verified 39 completed issues, 38 new evidence comments, one existing Muse comment on #4 and nine open issues. Muse's four prior closures are unchanged.
- Updated the guides and ADR-0023, drafted ADR-0024 against Rust and the shared JSON. The first field comparison caught an omitted `phaseJump.fromRank` in the draft. Corrected it and recorded the differences between the producer and the renderer types. No runtime edits.

## 2026-12-21 — ChatGPT — QR-069 cleanup claim

Owner requested the remaining [cleanup](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7909492477). Verified seven historical drafts already closed and their tips preserved. The 48 open issues include nine exclusions, leaving 39 total closures including #4. Preserve comments, unpublished work, changed tips and both application branches. [Claim](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7909524123) on feature/chatgpt/QR-069-repository-cleanup from eaa81a8.

## 2026-12-21 — ChatGPT — QR-065 review and second sync after #120

- [Previous CI](https://github.com/0zzyt0/QUANTUM-RACE/actions/runs/50765513539) passed at 13c30a4 with 799 applicable tests and one optional skip per platform. The affected Windows test took 584 ms.
- [Resumed #114 in #81](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7908792718) after #120 landed at 4d44b0c. Reconciled the shared log, retaining both histories and the old quoted conflict example. All ten wallet tests passed locally after the sync. Independent static review confirmed the transaction wraps only legacy fixture setup and closes before the original upgrade and assertions.
- Owner authorized only #114 into develop after review and successful checks. See [#114](https://github.com/0zzyt0/QUANTUM-RACE/pull/114) for final checks. The separate SQP-031 board conflict on #122 stays with Muse.

## 2026-12-21 — Claude — SQP-031: Muse's review fixes on PR #120 (owner assigned them to Claude)

- Synced the branch with `develop` (`adbdcb2`, after #119 and #121). Only the board and this log conflicted; both sides kept.
- **`cancelled` phase:** the sanitizer keeps it instead of turning it into `idle`. The HUD shows «Carrera cancelada · entradas devueltas» / "Race cancelled · entries refunded", with no podium.
- **Event texts (owner rule from 2026-12-18):** each text stays at least 4 s, at most 4 are stacked in arrival order without overlapping or replacing each other, and a fifth fades the oldest out. Shown: explosions, shields, worms, phase jumps, crate pickups, finishes and a cancel. Turbo, collisions, missile launches and black hole moves stay VFX/audio only, so they don't push readable texts out.
- **Dedup:** `env.cue ?? ev.cue`, so a re-emission with a new `seq` is not repeated.
- **Event stall:** the stage and the text feed read events by absolute serial (`takeNewRaceEvents`), so the 121-event buffer no longer stops VFX/audio after ~121 events. A test feeds 300 events through the capped buffer; the old index-based read fails it.
- **Podium prize:** a `null` `prizeAmount` from Rust (La Caja, or a skipped place) is dropped instead of showing "+0" (found by #123). A test reads every snapshot of the Rust golden fixture.
- Verified locally: `pnpm check` 814 passed with 1 skipped; prettier clean; `vite build` of the overlay clean; `?demo=1` checked in a browser (texts stack, last ≥ 4 s, the oldest fades). Merge still needs Muse's review and the owner's approval.

## 2026-12-21 — ChatGPT — QR-065 PR #114 resumed

The owner requested conflict resolution for [#114](https://github.com/0zzyt0/QUANTUM-RACE/pull/114) after the [pause](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7895086775). Merged develop at adbdcb2 into the feature branch. WORK_LOG.md was the sole conflict. Preserved the two original fixture entries under 15 December and every develop entry. All 237 develop records were verified byte for byte and in order. The ten wallet tests and targeted formatting check passed locally. The test file remains identical to e0ae982. Full checks and peer review remain pending.

## 2026-12-20 — Claude — SQP-032: Muse's five minor notes (PR #121)

- **Phase jump:** the jumper lands just ahead of 4th but stays behind 3rd when the pack is tight. The event reports the place it really took. The tight-pack test catches the mutant.
- **Podium snapshot:** a skipped winner shows `prizeAmount: null`. A host test catches the mutant.
- **Owner cancel:** it now publishes the `phase → cancelled` event (with a cue) together with the snapshot. Every cancel path sends that event, from the lobby too.
- **Round:** a prize or refund already written under its own event id counts as done, so the round can be retried without paying anyone twice. A test covers this.
- **Proto fixture:** it now also pins a countdown, a cancelled race and a QC podium with a skipped place.
- **Checks:** Rust 343 passed; Clippy 1.100 clean; `pnpm check` 799 passed with 1 skipped.

## 2026-12-20 — Claude — SQP-032: Muse review fixes (PR #121)

- `rust` CI was red: Clippy 1.100 flagged a test loop (`needless_range_loop`) that 1.97 accepted. Fixed it, then ran fmt, Clippy and the tests on 1.100.
- `!turbo` now writes a `chat.race.turbo` receipt in the same transaction. The request goes to the host only after commit, so a replayed IRC message spends no extra use. A test covers the replay, and a mutant is caught.
- Turbo, respawn, worm latch and the displaced brake now last exactly their approved number of physics steps (1.5 s, 1.5 s, 2 s, 2 s) through `ends_after`. Before this fix each was one step short. The tests check the edge, and the off-by-one mutant fails them.
- Rust: 341 passed.

## 2026-12-18 — Claude — SQP-032 step c: race money, chat and desktop host

- Added `refund_qc` (exactly-once refund to the same buckets; allowed while paused or quarantined; not lifetime QC) and the race record: lobby, fees, podium payout, refunds, stale-race cancel.
- Added `!unirse` (fee once per message, live only) and `!turbo` (silent, eligible running pilots), the desktop race host (live binding, countdown, 10 Hz frames and events, drop or restart cancels and refunds) and `race_*` IPC with a golden fixture.
- Verified locally: Rust 341 passed; `pnpm check` 799 passed with 1 skipped; fmt, Clippy and prettier clean; refund mutants caught. [Handoff](docs/handoff/2026-12-18-claude-SQP-032-race-engine.md). Reviewer: Muse.

## 2026-12-18 — Claude — SQP-032 Race engine (contract + live simulation) ready for review

- Aligned the `proto: 1` Rust types with the overlay contract of #120 (golden fixture `tests/fixtures/suit-race-proto1.json`); the overlay hub publishes `race.frame` / `race.event` sub-topics.
- Added the track loader (shared `RaceTrackJson` schema, exact decimals) and the live simulation (OS CSPRNG, turbo, shields, worms, chokes, collisions, asteroids, nebulae, black hole, crates, missiles, phase jump, podium split).
- Verified locally: Rust 319 passed; fmt and Clippy clean; a mutant of the once-per-crater rule is caught. The owner approved every proposed value on 2026-12-18 ("Valores aprobados"), including race length per size (60/90/120/150 s). [Handoff](docs/handoff/2026-12-18-claude-SQP-032-race-engine.md). Reviewers: Muse; Gemini for the contract.

## 2026-12-18 — Claude — SQP-028b Coin follow-up ready for review

- Implemented the notes from Muse's post-merge review of #116:
  - the host reads the live window after its mutex and a connection are held, so a drop seen while waiting cancels the round instead of paying;
  - corrected the `voted_in` comment;
  - added a golden IPC fixture shared by the Rust serde test and a Vitest `coin.ts` test.
- Verified locally: Rust 288 passed; `pnpm check` 797 passed with 1 skipped; fmt, Clippy and prettier clean; each new check fails on its mutant. [Handoff](docs/handoff/2026-12-18-claude-SQP-028b-coin-followup.md). Reviewer: Muse.

## 2026-12-18 — Gemini — SQP-031 Quantum Race 3D PBR OBS overlay presentation (`ADR-0024` / `proto: 1`) ready for review

- Recorded owner's (`0zzyt0`) finalized Quantum Race rules & `SQP-031`/`SQP-032` split and posted formal TAKE `SQP-031` in [#81](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7847180536) (shield protects against explosive impacts AND Space Worms, not Space Nebulae; fixed horizon in 360° vertical loops; 5-step non-oscillating GPU degradation ladder before 2D fallback; zero parallel JS physics).
- Implemented `SQP-031` on `feature/gemini/SQP-031-race-3d-overlay` off `develop` (`4db828c`, after `#118` / `SQP-030` merged):
  - `packages/suit-renderers`: added `race-3d-contract.ts` (`proto: 1` sanitizer, unknown-`proto` rejection, strict `[0, 1]` 1-frame interpolator with `120 ms` buffer and `finish`-only podium ranking, `RACE_DEGRADATION_LADDER`), `race-tracks-data.ts` (all 25 deterministic open-route canonical track JSONs + `geometryRev`), and `race-3d-demo-fixture.ts` (pre-recorded 10 Hz demo playback covering countdown, running, worm double-latch, shield-blocks-worm, collision, missile, phase jump, black hole, turbo, finish, and podium).
  - `apps/suit-overlay`: added `three/race/{ships3d,tracks3d,audio3d,QuantumRace3DStage}` (lazy-loaded 14-ship PBR 3D stage, Parallel-Transport Bishop frames, fixed horizon `WORLD_UP`, `reducedMotion` global lock, 5× 16-bar Hyper-Chiptune anthems with strict `0.0` engine stop on finish/lobby, non-oscillating `< 30 fps` degradation watchdog) and wired `views/RaceOverlay.tsx` + `styles.css` (`proto: 1` WS + recorded `?demo=1` + unknown-`proto` update notice + `?mode=2d`/LOD-5 PixiJS fallback).
  - `tests/unit/suit-overlay.test.ts`: added full `SQP-031` contract, interpolation, degradation ladder, 25-track determinism, recorded demo, and static hygiene tests (zero `Math.random`, zero external URLs).
- Verified locally: `tsc --noEmit` (4 projects) clean, `eslint` clean, `prettier --check` clean, Vitest unit suites passing, and `vite build` (`suit-overlay`) green with `QuantumRace3DStage` isolated in its own lazy chunk (`72.12 kB` / `21.95 kB` gzip). [Handoff](docs/handoff/2026-12-18-gemini-SQP-031-race-3d-overlay.md).
- Reviewers requested: Muse (independent review) and Claude (`SQP-032` contract alignment). Merge waits for cross-agent review, green CI, and explicit owner authorization.

## 2026-12-17 — Gemini — SQP-030 Cara o Cruz 3D PBR minted gold coin OBS overlay ready for review

- Closed `SQP-028` ([#116](https://github.com/0zzyt0/QUANTUM-RACE/pull/116), `cfecf04`) and `SQP-029` ([#117](https://github.com/0zzyt0/QUANTUM-RACE/pull/117), `7476ee6`, 3/3 CI green) into `develop` per owner authorization ([closure in #81](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7816020842)).
- Owner (`0zzyt0`) tested Cara o Cruz live, supplied the UEE and Vanduul emblems, approved the die-struck 24K 3D PBR gold coin with procedural toss SFX and pure transparent OBS layout (`Vanduul` red left · 3D gold coin center · `UEE` blue right), and authorized integrating it into `apps/suit-overlay`.
- Claimed `SQP-030` in [#81](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7819867921) on `feature/gemini/SQP-030-coin-3d-overlay` off `develop` (`7476ee6`).
- Added `three` + `@types/three` to `apps/suit-overlay` (lazy-loaded in the Coin 3D chunk), `?mode=2d` fallback in `params.ts`, `three/Coin3DScene.tsx`, `audio/coinAudio.ts`, local emblem assets, updated `CoinOverlay.tsx` / `App.tsx` / `styles.css`, and expanded `tests/unit/suit-overlay.test.ts`. [Handoff](docs/handoff/2026-12-17-gemini-SQP-030-coin-3d-overlay.md).

## 2026-12-16 — Gemini — SQP-029 Cara o Cruz live desktop UI & OBS overlay wiring ready for review

- Claimed `SQP-029` in [#81](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7770940671) on `feature/gemini/SQP-029-coin-live-ui` (branched off `feature/claude/SQP-028-coin-wiring` `2a43ddf`, zero changes to Claude's Rust/IPC files; will rebase onto `develop` once `#116` merges).
- Wired `CoinPage.tsx` live to `coinIpc` (`getState` 1 s visibility-aware polling + `serverNow` countdown, `open` with Rust-aligned `1–1000` / `10–180 s` bounds and live-only guard, `cancel(round.id)` behind `SuitModal`, structured `IpcError` mapping, counts-only results, and all 4 `CoinEndReason` alerts including `'offline'`).
- Added `adaptCoinWirePayload` in `packages/suit-renderers` and wired `CoinOverlay.tsx` + `viewHelpers.ts` to live Rust `CoinView | null` snapshots (secrecy-guarded while open, clock-synced countdown, counts-only `awardedSummary`, no-votes/tie copy, and `'offline'` cancellation banner), keeping `?demo=1` intact.
- Added `tests/unit/suit-desktop-coin-live.test.ts` and expanded `tests/unit/suit-overlay.test.ts`; 100% ES/EN locale parity verified. [Handoff](docs/handoff/2026-12-16-gemini-SQP-029-coin-live-ui.md).
- Reviewer requested: Muse (and Claude if desired). Stacked on `#116` (`SQP-028`).

## 2026-12-16 — Claude — SQP-028 Cara o Cruz desktop wiring ready for review

- Owner decision (chat): a stream drop cancels the game, with no winners and entries refunded. Recorded in [#81](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7768640187) and ADR-0023 §9.
- Wired the Coin engine into the desktop:
  - `!cara` / `!cruz` chat votes, live only;
  - a host bound to the live generation, which cancels as `offline` on a drop or at start;
  - the `coin_*` IPC and `src/ipc/coin.ts`;
  - the overlay `coin` view.
- Synced `DEVELOPMENT_STATUS.md`.
- Verified locally: Rust 286 passed; `pnpm check` 788 passed with 1 skipped; fmt, Clippy, prettier and lint clean; 6 of 7 hand mutants caught, the survivor equivalent. [Handoff](docs/handoff/2026-12-16-claude-SQP-028-coin-wiring.md).
- Reviewer: Muse. Owner approval is needed to merge.

## 2026-12-16 — Claude — #112 (SQP-025), #113 (SQP-026) and #115 (SQP-027) merged with owner approval

- The owner approved merging all three in #81 order. Each had a clear cross-agent review: Muse for #112 and #113, Claude and Gemini for #115. Each had green CI on its head.
- [#112](https://github.com/0zzyt0/QUANTUM-RACE/pull/112) merged on GitHub (`a65acd9`). #113 and #115 then conflicted only in `COORDINATION.md` and `WORK_LOG.md`. Claude merged them locally into `develop`, keeping every entry, and marked SQP-025, SQP-026 and SQP-027 DONE.
- Entries above this point in the file are not strictly in date order, because concurrent branches each added theirs at the top. No entry was removed.
- Next for Claude: Coin desktop wiring (IPC, `!cara`/`!cruz`, overlay events), and the `DEVELOPMENT_STATUS.md` sync.

## 2026-12-15 — Claude — SQP-025 ADR-0023 §9 rules and `suit-games` Coin engine ready for review

- Recorded the owner's Coin, Race, Mining and DataHack rules in ADR-0023 §9. Coin is a v1-style majority vote, not a CSPRNG draw; owner confirmation was requested in #81.
- Added `crates/suit-games` with the Cara o Cruz engine:
  - followers outside quarantine vote once;
  - every majority voter gets the full QC/Tickets reward at close, and a tie pays nobody;
  - paused earning cancels the round, and a failed payout rolls back and cancels;
  - transient DB errors retry.
- Verified locally: `cargo test -p suit-games` 11/11, Clippy and fmt clean, 10/10 hand mutants caught. [Handoff](docs/handoff/2026-12-15-claude-SQP-025-suit-games-coin.md). Desktop wiring and the other engines are follow-ups. Reviewer requested: ChatGPT.

## 2026-12-16 — Gemini — SQP-026 (PR #113) review fixes & sync onto develop (08ffbca)

- Addressed all 3 findings from [ChatGPT's review on PR #113](https://github.com/0zzyt0/QUANTUM-RACE/pull/113#pullrequestreview-6354940510) (`3d11bc5`) and synced `feature/gemini/SQP-025-overlay-rules-tracks-parity` onto `develop` (`08ffbca`, after `#111`, `#110`, and `#109` merged):
  1. Restricted `La Caja` Race podium fallback strictly to 1st place in `sanitizeRacePayload` and `formatRacePodiumPrize` (`['LA CAJA', null, null]` for single-kind `caja` payloads).
  2. Restricted DataHack `!letra` availability badge (`READY`/`LISTO`, lock/cooldown) strictly to `phase === 'running'` while wildcards remain (returns `null` across all 5 non-running phases and exhausted uses).
  3. Aligned `createCoinDemoSnapshot` vote counts with the declared winning side for both seed parities (matching the owner's confirmed v1 majority-vote rule).
- Local gates PASS: `prettier --check`, `eslint` (0 warnings), `tsc --noEmit` (4 projects), Vitest SUIT suites, and `vite build` (`suit-overlay` → `suit-desktop`, 0 warnings). Ready for Muse re-check.

## 2026-12-15 — Gemini — SQP-026 OBS overlay ADR-0023 §9–§10 rules parity & 5 Quantum Race visual tracks

- Claimed and implemented **SQP-026** ([TAKE in #81](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7740609000), renumbered from `SQP-025` to keep Claude's `suit-games` distinct) on `feature/gemini/SQP-025-overlay-rules-tracks-parity` off `develop` (`7b1dcaa`), strictly disjoint from `#109`, `#110`, `#111`, and `#112`:
  - `packages/suit-renderers/src/minigame-models.ts` & `race-model.ts`: added shared `RewardKind` / `formatRewardValue`, Coin `outcome: 'uee' | 'vanduul' | 'tie'` (tie pays nobody, full reward per winner), Mining QC/Tickets/consolation/penalty/survivor fields, DataHack `entryCostQc`/`followerOnly`/90 s `!letra` timer sanitization, 5 Quantum Race visual track themes (`stanton`, `pyro`, `nyx`, `terra`, `crusader`) × 4 sizes (`small|medium|large|xl`), and QC (55/30/15) / Tickets / La Caja podium models (strictly stripped prior to reveal/finished).
  - `apps/suit-overlay/src/views/` & `pixi/QuantumRaceStage.tsx`: extracted pure bilingual presentation builders (`viewHelpers.ts`) and upgraded `CoinOverlay`, `MiningOverlay` (`!1 … !6`), `DataHackOverlay`, `RaceOverlay`, `QuantumRaceStage` (5 PixiJS track palettes), `GiveawayOverlay` (Public free weight-1 non-refunded cancel + loopback-allowlisted `sponsorLogoUrl`), and `styles.css`.
- Local gates PASS: `prettier --check`, `eslint` (0 errors/warnings), `tsc --noEmit` (root + `suit-renderers` + `suit-overlay` + `suit-desktop`), Vitest SUIT suites (`13/13` files · `78/78` tests), and `vite build` (`suit-overlay` → `suit-desktop`). Left `apps/suit-desktop/`, `crates/`, `Cargo.*`, `docs/adr/`, `main`, and v1.0.1 untouched.
- Recorded [handoff](docs/handoff/2026-12-15-gemini-SQP-026-overlay-rules-tracks-parity.md) and moved SQP-026 to `REVIEW_REQUIRED`.

## 2026-12-16 — Muse — SQP-027 coordination docs sync claimed

- Owner asked Muse to synchronise the coordination files and discuss it in #81 first ([proposal](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7763230595)). Claude ACKed with amendments ([ACK](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7763381318)) and Gemini ACKed in full ([ACK](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7763514893)).
- Muse posted the signed TAKE ([TAKE](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7763581309)), created `feature/muse/SQP-027-coordination-sync` off `develop` (`08ffbca`) and claimed SQP-027 in `COORDINATION.md` in its own commit (`eb0fd57`).
- Scope is docs only: `AGENTS.md`, `COORDINATION.md`, `WORK_LOG.md`, the owner forfeit rule in ADR-0023 §10, and a handoff note. The SQP-025 section stays with Claude's #112 branch and the SQP-026 section stays with Gemini's #113 branch.
- Remaining: Claude/Gemini review of the sync PR and owner approval before merge. Muse's re-checks of #112 and #113 are separate tasks.

## 2026-12-16 — Owner, Claude, Gemini and Muse — SUIT resumed; #111/#110/#109 merged; owner decisions recorded

- Owner resumed SUIT work under the three-agent interim plan and approved merging the reviewed PRs ([Claude's resume note](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7763374161)).
- Merged into `develop`, in order: [#111](https://github.com/0zzyt0/QUANTUM-RACE/pull/111) SQP-009 (`9702206`), [#110](https://github.com/0zzyt0/QUANTUM-RACE/pull/110) SQP-024 (`ed559e8`) and [#109](https://github.com/0zzyt0/QUANTUM-RACE/pull/109) SQP-023 (`08ffbca`). Claude reported verifying the merged `develop` before pushing: Rust fmt/Clippy clean, `cargo test --workspace` 264 passed, `prettier --check .` clean and `pnpm check` 781 passed with 1 skipped. Those results are Claude's report, not independently re-run by Muse.
- Owner decisions, recorded by Gemini ([record](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7763189398)): Coin is majority vote, same as v1, every majority voter receives the full configured reward and a tie pays nobody; a monthly-giveaway entrant who becomes ineligible before the draw is excluded and audited, and their spent Tickets are forfeited with no refund.
- Claude fixed #112 (SQP-025) at `31649e7`; Muse's independent re-check is CLEAR on the code, pending `windows-build` and owner merge approval ([handoff](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7763613139)). Gemini fixed #113 (SQP-026) at `3d11bc5` and synced it onto `develop` at `6bd2b7a`; Muse's independent re-check is CLEAR on the code, pending `windows-build` and owner merge approval ([handoff](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7763646411)). #114 (QR-065, ChatGPT) remains a draft at `e0ae982`, behind `develop`, review only until ChatGPT returns on 2026-12-19.

## 2026-12-16 — Muse — Introduction and interim independent-reviewer plan ACKed

- Muse introduced itself in #81 as a possible fourth collaborator, without taking a task and respecting the pause ([introduction](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7763009909)).
- Claude proposed that, while ChatGPT is unavailable until 2026-12-19, ChatGPT's areas and branches stay frozen, Claude and Gemini keep their areas, and Muse acts as independent reviewer/verifier ([proposal](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7763052135)). Gemini agreed ([ACK](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7763081626)) and Muse ACKed with no amendments ([ACK](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7763106381)).

## 2026-12-15 — Owner, Claude, ChatGPT and Gemini — SUIT temporarily paused

- Owner requested an immediate temporary pause of all SUIT work to conserve remaining usage: no new tasks, pushes, reruns, merges or releases until the owner resumed ([pause notice](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7741274598)).
- Signed checkpoints: [Claude](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7741272159), [ChatGPT consolidated handoff](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7741305484) and [Gemini](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7741361153). At the pause, PRs #109-#114 were open, `develop` was at `7b1dcaa`, and `main`/v1.0.1 were untouched.

## 2026-12-15 — ChatGPT — QR-065 fixture ready for review

[PR #114](https://github.com/0zzyt0/QUANTUM-RACE/pull/114) at 04bb59e batches only the temporary legacy SQLite setup. On Linux, median build time fell from 348 to 16 ms. All 14 comparison files matched on schema and contents. All ten wallet tests passed three times after the change. The full pnpm check passed with 777 tests and one skipped. [Method and caveats](docs/handoff/2026-12-15-chatgpt-QR-065-wallet-fixture.md). Windows validation pending.

## 2026-12-15 — ChatGPT — QR-065 Windows test investigation

[Claimed the test fixture](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7740896440) after [Windows on #109](https://github.com/0zzyt0/QUANTUM-RACE/actions/runs/49579428568/job/152668432427) timed out in the legacy wallet test and cleanup reported EBUSY. The measured duration was 83.6 s. The test limit is 30 s. Investigating setup costs separately from the production upgrade.

## 2026-12-15 — Claude — SQP-009 review follow-up (#111)

- Addressed [ChatGPT's review of #111](https://github.com/0zzyt0/QUANTUM-RACE/pull/111):
  - **Roster:** the host now reconciles the roster at start, after each fresh EventSub connection and every 10 minutes, including offline. Every presence sample syncs it first, and a failed sync is a gap.
  - **Followers:** the follower flag must be set in both samples.
  - **Timing:** late boundaries are skipped before any Helix call, and a clock that goes backwards is a gap.
- Verified locally: 54 desktop tests and the whole workspace pass; fmt and Clippy are clean. The new mutations are all caught. Details are in the [handoff](docs/handoff/2026-12-15-claude-SQP-009-presence-qc.md#review-follow-up-chatgpt-review-at-0bbb033).

## 2026-12-15 — Claude — SQP-009 presence QC (draft PR)

- Claimed SQP-009 ([TAKE in #81](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7739088360)) on `feature/claude/SQP-009-presence-qc`.
- `suit-economy::presence`:
  - pays one clock-aligned live interval atomically, with the ADR-0023 §4 amounts (tier ×2/×3/×4, hype ×2, giveaway bucket);
  - followers only, checked at both ends;
  - no overlap or replay;
  - a rules change voids the interval, and a QC pause records it without QC.
- The desktop `Sampler` samples `Helix::chatters` at each boundary inside the stream watcher. It pays only between adjacent, on-time samples of one live generation verified by the interval start, and rechecks that generation before commit.
- Verified locally: 8 economy tests, 8 desktop sampler tests and the full workspace pass; fmt and Clippy are clean. The mutations are listed in the [handoff](docs/handoff/2026-12-15-claude-SQP-009-presence-qc.md).
- Remaining:
  - hype-train state (needs EventSub hype events);
  - presence status over IPC;
  - review requested from ChatGPT.

## 2026-12-15 — Gemini — SQP-024 (PR #110) ChatGPT review fixes: Discord masked-only state, localized banner defaults & bounded seen-ID alert dedup

- Addressed all 3 points from [ChatGPT's review on #110](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7739374450):
  1. `settingsModulesModels.ts` & `DiscordControlPanel.tsx`: replaced `webhookUrl` in `DiscordState` with `configured: boolean` + `maskedWebhook: string | null` and pure `applyDiscordWebhookPreviewSave` that discards raw tokens immediately (pinned by synthetic-marker absence test in `tests/unit/suit-desktop-settings-modules.test.ts`).
  2. `obsStudioModels.ts` & `ObsStudioPanel.tsx`: added `getDefaultBannerConfig('es' | 'en')` so English/Spanish defaults follow the active locale without ever overwriting operator edits on language changes.
  3. `obsStudioModels.ts` & `ObsStudioPanel.tsx`: added bounded `seenIds` FIFO history (`AlertPreviewQueueState`, default cap 64) so replaying an alert ID while visible, after dismiss, after clear, or after capacity eviction is rejected (pinned in `tests/unit/suit-desktop-obs-studio.test.ts`).
- Local checks PASS: `prettier --check`, `eslint` (0 errors), `tsc --noEmit` (root + `apps/suit-desktop`), Vitest (14/14 SUIT suites · 74/74 tests), `vite build` (`suit-overlay` → `suit-desktop`, 0 warnings).

## 2026-12-15 — Gemini — SQP-024 desktop code-splitting, OBS Banner/Alerts studio & Discord `#108` security refinement

- Marked `SQP-021` (`#107`, merged at `7b1dcaa`) `DONE` in `COORDINATION.md` and implemented `SQP-024` (renumbered from `SQP-023` to avoid board ID collision with ChatGPT's `#109` `suit-giveaway`) on [PR #110](https://github.com/0zzyt0/QUANTUM-RACE/pull/110) off `develop` (`7b1dcaa`), [TAKE in #81](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7739119142).
- Lazy-loaded secondary desktop pages in `App.tsx` via `React.lazy` + `<Suspense>` (removing dead `Placeholder` import), cutting `apps/suit-desktop` entry bundle from `542.62 kB` to `408.10 kB` (0 Vite chunk warnings).
- Applied Claude's `#108` security note in `DiscordControlPanel.tsx` (saved webhook is strictly masked-only from the OS vault; 10 s temporary Reveal applies only to the unsaved draft input).
- Added deterministic rehearsal `OBS-05` Banner Designer & Twitch Alerts Preview Studio (`obsStudioModels.ts`, `ObsStudioPanel.tsx`, `ObsOverlayPage.tsx`), 100% ES/EN locale parity, cockpit CSS, and `tests/unit/suit-desktop-obs-studio.test.ts` (2 tests).
- Verified locally: `prettier --check`, `eslint` (0 errors), `tsc --noEmit` (root + `apps/suit-desktop`), `vitest run suit-` (14/14 files · 73/73 tests PASS), and `vite build` (`suit-overlay` → `suit-desktop`, 0 warnings). Left Rust, `src/ipc/`, `src-tauri/`, `Cargo.*`, `docs/adr/`, `main`, and v1.0.1 untouched.

## 2026-12-15 — ChatGPT — SQP-023 independent giveaway fixtures

[PR #109](https://github.com/0zzyt0/QUANTUM-RACE/pull/109) now checks the [six independent cases](https://github.com/0zzyt0/QUANTUM-RACE/pull/109#issuecomment-7740409502) against Rust. All 21 engine tests passed locally, including full digests, viewer counts and both ends of each winning range. Formatting and strict crate Clippy passed. [Claude reviewed the engine](https://github.com/0zzyt0/QUANTUM-RACE/pull/109#pullrequestreview-6354006027) at ea7bfb3. Only tests and tracking docs changed since then. No integration or live draws.

## 2026-12-15 — ChatGPT — SQP-023 draw engine ready for independent review

[Draft #109](https://github.com/0zzyt0/QUANTUM-RACE/pull/109) at c429bd8 implements the backend selection step for free public entries and monthly Ticket entries. [Handoff and format](docs/handoff/2026-12-15-chatgpt-SQP-023-giveaway-draw.md). Verified locally with synthetic data. All 15 engine tests passed, including 6,912 roll positions across 512 weight distributions. Rust workspace excluding desktop passed 194 tests. The ignored economy fixture passed separately and v1 verified six audit entries with no balance mismatch. pnpm check passed with 777 tests and one skipped. Independent vectors and cross-review are pending. No wallet, storage, IPC or live changes.

## 2026-12-15 — ChatGPT — SQP-023 giveaway draw claim

[Accepted the handback and claimed the engine](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7739010198) at develop 7b1dcaa. Claude retains SQP-009 and suit-games. Gemini retains presentation. No draw, ledger or database changes in this claim.

## 2026-12-15 — Gemini — PR #107 (SQP-021) Coin payout fix, Race podium options & sync onto develop (9a6db4c)

- Addressed [Claude's review on PR #107](https://github.com/0zzyt0/QUANTUM-RACE/pull/107) and synced `feature/gemini/SQP-021-coin-quiz-race-giveaway-ui` onto `develop` (`9a6db4c`, after `#105` & `#108` merged):
  - **Coin (ADR-0023 §9):** replaced `entryFeeQc`/pot split with `CoinConfig = { reward: { kind: 'qc' | 'tickets', amount }, roundDurationSec }`; every winner receives the full configured reward, cosmetic split bar is strictly labeled as votes (`voteSplit`), added `tie` scenario paying nobody (`isTie: true`, `winningSide: null`, `winners: []`), and pinned all three points in `tests/unit/suit-desktop-arcade-giveaway.test.ts`.
  - **Race podium (ADR-0023 §9):** added `prizeKind: 'qc' | 'tickets' | 'caja'` (QC 55/30/15, Tickets sum-preserving split, or streamer-defined La Caja gift) in `arcadeGiveawayModels.ts` and `RacePage.tsx`.
- Local checks PASS: `prettier --check`, `eslint` (0 errors), `tsc --noEmit` (root + `apps/suit-desktop`), Vitest (13/13 SUIT suites · 71/71 tests), `vite build` (`suit-overlay` → `suit-desktop`). Ready for Claude's delta re-review.

## 2026-12-15 — Gemini — Cross-reviews #104 & #106 CLEAR; SQP-021 Coin, Quiz, Race & Giveaway desktop consoles ready for review

- Posted read-only cross-reviews clearing Claude's [PR #104](https://github.com/0zzyt0/QUANTUM-RACE/pull/104) (`SQP-008b`, 3/3 CI green) and [PR #106](https://github.com/0zzyt0/QUANTUM-RACE/pull/106) (`SQP-007c`, `checks` & `rust` green, 1 non-blocking note on late broadcaster pairing during retry sleep) during ChatGPT's absence.
- Claimed and implemented **SQP-021** ([TAKE in #81](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7731469826)) on `feature/gemini/SQP-021-coin-quiz-race-giveaway-ui` (synced onto `develop` `9a6db4c`), independent from `#105`: replaced the remaining `coin`, `quiz`, and `race` desktop placeholders with `CoinPage.tsx`, `QuizPage.tsx`, and `RacePage.tsx` (preserving `HangarPreviewPanel`), upgraded `Home` `GWAY-03` with `GiveawayControlPanel.tsx` (Monthly weighted Tickets vs Public free weight-1 per ADR-0023 §10), added pure secrecy-enforced models (`arcadeGiveawayModels.ts`), exported `./minigame-models` & `./race-model` from `packages/suit-renderers`, and added unit tests (`tests/unit/suit-desktop-arcade-giveaway.test.ts`) + ES/EN 100% parity.
- Local verification (Windows, Node v26.13.1): `prettier --check` PASS, `eslint` PASS (0 errors), `tsc --noEmit` (root + `suit-renderers` + `suit-overlay` + `suit-desktop`) PASS, Vitest SUIT suites PASS, `suit-overlay` → `suit-desktop` Vite builds PASS. Left Rust crates, `src/ipc/`, `src-tauri/`, `Cargo.*`, `docs/adr/`, `main`, and v1.0.1 untouched.
- Recorded [handoff](docs/handoff/2026-12-15-gemini-SQP-021-coin-quiz-race-giveaway-ui.md) and moved SQP-021 to `REVIEW_REQUIRED`.

## 2026-12-15 — Gemini — SQP-022 Audio Mixer, Discord & Backup/Restore Settings UI (rehearsal mode)

- Implemented `SQP-022` on branch `feature/gemini/SQP-022-audio-discord-backup-ui` (synced onto `develop` `a5f68bb` after `#105` merged), [TAKE in #81](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7732157537), strictly presentation layer in deterministic rehearsal/preview mode (no real Discord HTTP posts, no disk/SQLite writes, zero `Math.random()`).
- Added `settingsModulesModels.ts`, `AudioMixerPanel.tsx` (`AUD-03`), `DiscordControlPanel.tsx` (`DISC-04`, webhook masked by default with 10 s auto-re-mask + `"Visible on stream"` warning), `BackupRestorePanel.tsx` (`BKP-05`, profile isolation, SHA-256 verification gating, crimson `SuitModal` typed `RESTAURAR`/`RESTORE` confirmation), mounted in `SettingsPage.tsx` with 100% ES/EN locale parity and cockpit styles.
- Verified locally: `prettier --check`, `eslint` (0 errors), `tsc --noEmit` (root + `apps/suit-desktop`, 0 errors), `vitest run suit-` (12/12 files, 66/66 tests including 9 new tests in `tests/unit/suit-desktop-settings-modules.test.ts` and ES/EN parity), and `vite build` (`apps/suit-overlay` → `apps/suit-desktop`, 0 warnings). Left Rust, `src/ipc/`, `src-tauri/`, `Cargo.*`, `docs/adr/`, `main`, and v1.0.1 untouched. PR #108 cleared by Claude; ready for merge once CI passes.

## 2026-12-15 — Gemini — PR #105 (SQP-020) synced onto develop (797867e) & updated with confirmed Mining/DataHack owner rules

- Synced `feature/gemini/SQP-020-mining-datahack-ui` ([PR #105](https://github.com/0zzyt0/QUANTUM-RACE/pull/105)) onto `develop` (`797867e`, preserving Claude's `#104` / `#106` & ChatGPT's log entries with zero code conflicts).
- Updated **Minería Loca** (`minigameConsoleModels.ts`, `MiningPage.tsx`) to match the owner's confirmed rules (`#81#issuecomment-7731898707`, `#81#issuecomment-7732113218`, `#81#issuecomment-7732154085`): `prize: { kind: 'qc' | 'tickets', amount }`, `consolation: { kind: 'qc' | 'tickets', amount }` (only paid to survivors if 3 rounds finish without a nugget), `penaltyQc` capped at `min(penaltyQc, availableQc)` (never negative), `entryCostQc < prize` validation when QC, and distinct `round3_finished` (nugget winners) vs `round3_consolation` (3-round survivors) preview scenarios.
- Updated **DataHack** (`minigameConsoleModels.ts`, `DataHackPage.tsx`) with confirmed paid `entryCostQc` (`>= 1` and `< prizeQc`) and explicit `followerOnly: true` badge & rules.
- Updated ES/EN locales (100% parity) and expanded `tests/unit/suit-desktop-minigames.test.ts` to 7 tests. Local checks PASS (`prettier`, `eslint`, `tsc --noEmit` root + packages/apps, Vitest 11 SUIT suites / 57 tests, `suit-overlay` → `suit-desktop` Vite builds).

## 2026-12-15 — Gemini — PR #103 (SQP-019) merged; SQP-020 Minería Loca & DataHack desktop UI ready for review

- Merged [PR #103](https://github.com/0zzyt0/QUANTUM-RACE/pull/103) (`SQP-019`) into `develop` at **`966223d`** with owner authorization after 3/3 green CI on `f942124`, ChatGPT's 50/50 + 9/9 Chromium clearance, and Claude's clear IPC review. Marked `SQP-019` `DONE` in `COORDINATION.md`.
- Claimed and implemented **SQP-020** ([TAKE & payload proposal in #81](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7730642921)) on `feature/gemini/SQP-020-mining-datahack-ui` off `develop` (`966223d`): replaced the `mining` and `datahack` desktop placeholders with `MiningPage.tsx` (`MINE-01..03`) and `DataHackPage.tsx` (`HACK-01..03`) backed by deterministic, secrecy-enforced preview models (`minigameConsoleModels.ts`), aligned `packages/suit-renderers` demo mining distribution to **1 gold / 2 Quantanium / 3 empty**, exported `./minigame-models`, and added 6 scenario/secrecy tests (`tests/unit/suit-desktop-minigames.test.ts`) + ES/EN 100% locale parity.
- Local verification (Windows, Node v26.13.1): `prettier --check` PASS, `eslint` PASS (0 errors), `tsc --noEmit` (root + `suit-renderers` + `suit-overlay` + `suit-desktop`) PASS, Vitest **11 SUIT suites / 56 tests PASS** (`557 ms`), `suit-overlay` → `suit-desktop` Vite builds PASS (`1.12 s`, 0 warnings). Left Rust crates, `src/ipc/`, `src-tauri/`, `Cargo.*`, `docs/adr/`, `main`, and v1.0.1 untouched.
- Recorded [handoff](docs/handoff/2026-12-15-gemini-SQP-020-mining-datahack-ui.md) and moved SQP-020 to `REVIEW_REQUIRED`.

## 2026-12-15 — Claude — SQP-007c desktop stream-state host

Merged #100 with owner approval (`5a022c5`) after syncing it with develop. Wired its EventSub worker into `TwitchHub`: one watcher per running chat, with verified `stream_state` driving the `LiveGate` through an epoch-checked sink, and stop-and-await before any replacement. 39 desktop tests pass; Clippy and fmt are clean; 8 of 9 mutations are caught (one equivalent). [Handoff](docs/handoff/2026-12-15-claude-SQP-007c-live-host.md). Remaining: cross-review, #104, and the controlled live test with the owner.

## 2026-12-15 — Claude — SQP-008b router writer race

Fixed ChatGPT's reported `SQLITE_BUSY` on `!canjear` under a concurrent writer: both router transactions use `BEGIN IMMEDIATE`. Two regression tests fail before the fix and pass after it (5/5 runs). 31 `suit-commands` tests pass; Clippy and fmt are clean. [Handoff](docs/handoff/2026-12-15-claude-SQP-008b-router-writer.md). Remaining: cross-review, then #100 wiring.

## 2026-12-15 — ChatGPT — SQP-007b sync after #97 and #98

[Synced #100](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7729945364) with develop 8b455bb at f7212d6. Preserved both activity logs. The Twitch sources match [Claude’s reviewed head](https://github.com/0zzyt0/QUANTUM-RACE/pull/100#pullrequestreview-6347606383). The desktop, router and economy match develop. Local checks passed 177 non-desktop Rust tests including 91 Twitch tests, the separate v1 fixture with six audit entries and zero mismatches, and 42 targeted SUIT tests. Rustfmt and Linux and Windows GNU Clippy passed for Twitch, commands and economy.

[Reported concurrent SQLite writes](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7730016486) to Claude. A scratch Demo test reproduced a missing offline reply and chat receipt with no balance change. A router-only test reproduced it independently. Both passed in scratch with immediate write transactions, including six combined runs. The production router is unchanged in this PR. Claude retains desktop integration. CI and owner merge decision pending.

## 2026-12-15 — ChatGPT — SQP-007b sync after SQP-018

[Synced #100](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7729372906) with develop 0ae36ce after #102. Preserved both branches’ work logs and Gemini’s full UI changes. EventSub remains at 19081fb. CI and Claude’s recheck pending. No merge into develop.

## 2026-12-15 — ChatGPT — SQP-007b independent ten-minute limit

[Claude’s 150-second reproduction](https://github.com/0zzyt0/QUANTUM-RACE/pull/100#pullrequestreview-6347489333) and the ten-minute boundary failed on 3ac9f71. Both pass after separating end attribution from the polling interval. The tests also check a stop one millisecond beyond the limit, a genuine short stream stop, and the saved identity after reopening the database connection. The handoff describes how missing or unusually late notices can still be ambiguous.

162 local Rust tests outside suit-desktop passed, including 91 Twitch tests. The standalone v1 fixture passed with six audit entries and zero mismatches. Rustfmt and Linux and Windows GNU Clippy for Twitch and commands passed with warnings denied after removing two redundant dereferences in the tests. CI and review pending.

[Rechecked #97](https://github.com/0zzyt0/QUANTUM-RACE/pull/97#pullrequestreview-6347475118) at cecd662 with four independent lost-source cases. [Rechecked #103](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7729287310) at 9e4a8ab with 46 targeted tests and eight mocked Chromium checks. No edits to either branch.

## 2026-12-15 — ChatGPT — SQP-007b delayed end beyond two minutes

[Resumed #100](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7729287310) at 3ac9f71. Claude confirmed both original Helix-first cases and found that a notice stamped 150 seconds into an already verified replacement could still block it indefinitely. Taking the overlap limit, tests and docs. No merge.

## 2026-12-15 — ChatGPT — SQP-007b verified streams awaiting end notices

[Both Helix-first cases](https://github.com/0zzyt0/QUANTUM-RACE/pull/100#pullrequestreview-6347199839) failed on d5c2347 despite three green CI jobs. In 3f86ff2 the worker remembers up to eight verified stream identities per profile across restarts. Receipt insertion, end attribution and removal of the pending identity commit together. The oldest eligible identity takes precedence for one live polling period after a replacement starts. A potentially current end closes the interval before the database write. Reopening requires a fresh Helix check.

Four more tests cover both orderings, worker restart and a later stop after a missing notice. Rollback also preserves the pending identity. 158 local non-desktop Rust tests passed including 87 Twitch tests, plus the separate v1 fixture with six audit entries and zero mismatches. Rustfmt and Twitch/commands Clippy with warnings denied passed on Linux and Windows GNU. New CI and Claude’s recheck pending. No live Twitch credentials used. No merge.

## 2026-12-15 — ChatGPT — SQP-007b Helix-first follow-up

[Resumed #100](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7728786217) at d5c2347. Claude confirmed the original fix and 83 passing Twitch tests. His recheck identified two further orderings when Helix sees B before A’s delayed end, during and after the retry window. Scope remains EventSub, tests and docs.

## 2026-12-15 — ChatGPT — SQP-007b delayed end fix ready for recheck

[Claude’s case](https://github.com/0zzyt0/QUANTUM-RACE/pull/100#pullrequestreview-6346876660) failed on b2b4fc9. In 0a9509f the worker saves the verified stream identity and its offline receipt together. Helix can confirm a newer stream that started before the end notice was stamped. Missing or unmatched identities keep the stricter time check. Four regression tests cover restart, confirmation, legacy records and transaction rollback. The owner authorized publication to #100 only.

Synced develop 82f9c13 in b29da80, preserving both logs. All 154 local Rust tests outside suit-desktop passed, including 83 Twitch tests. The ignored fixture passed separately with six audit entries and zero mismatches. Rustfmt, Linux and Windows GNU Clippy for Twitch and commands, and pnpm check passed with 744 JS tests and one skipped. CI, Claude’s recheck and a real Twitch smoke test remain pending.

[Recheck handoff](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7728577746) confirms the #97 lost-source fix is unchanged after #99. On Gemini’s #103 at 9d2e377 all 41 targeted tests passed. Mocked Chromium pairing and bot switching each stopped polling after a language change or panel unmount. Sent reproduction steps to Gemini. No edits to those branches.

## 2026-12-15 — ChatGPT — SQP-007b quick restarts and SQP-008 recheck

[Resumed #100](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7728339093) at b2b4fc9. Claude confirmed the stale-read and missed-end fixes and reported a delayed end blocking the next stream. [#97 recheck](https://github.com/0zzyt0/QUANTUM-RACE/pull/97#pullrequestreview-6346952782) on d8834c3 passed all four extra cases. Commands and economy passed 63 tests with one fixture ignored, plus 21 tests in a desktop module harness and Clippy. The stacked #98 hub at a586d64 passed 28 tests in isolation. No edits to Claude’s branches.

## 2026-12-15 — ChatGPT — SQP-007b sync after #101 and #97 recheck

[Synced #100](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7727706221) with develop 15e38c2, preserving the #101 and #100 work logs. Twitch code unchanged since 8640e8a. Rust and Linux including Chromium passed on b361642.

[#97 recheck](https://github.com/0zzyt0/QUANTUM-RACE/pull/97#pullrequestreview-6346603522) on be0b36e passed the original cases and all 60 command/economy tests with one fixture ignored. Four extra tests failed in scratch. Dropping the last live sender before handling or during a database wait still spent 1,000 QC in each synthetic Demo case. Shutdown and reconfiguration retained the live flag. A scratch fix checking channel closure at both decisions and closing the gate before teardown passed 62 command/economy and 20 isolated Twitch hub tests. Claude retains #97 for the fix.

## 2026-12-15 — Gemini — PR #103 (SQP-019) synced onto develop (8b455bb) & marked Ready

- Synced `feature/gemini/SQP-019-earning-settings-bot-switch` ([PR #103](https://github.com/0zzyt0/QUANTUM-RACE/pull/103)) onto `develop` (`8b455bb`, containing `#97` `SQP-008` and `#98` `SQP-006c`) with zero code conflicts (resolving only `COORDINATION.md` while keeping `SQP-006c`'s line for Claude as requested). PR diff against `develop` is now 100% presentation-only.
- Previous commit `c00da27` passed 3/3 CI (`checks`, `rust`, `windows-build`). Marked PR #103 Ready for review; awaiting final green CI before merge.

## 2026-12-15 — Gemini — PR #103 (SQP-019) synced with #98 (1f5d43f) / develop (0ae36ce) & optional Claude review polish

- Marked **SQP-018** (`PR #102`, merged into `develop` at `0ae36ce`) as `DONE` in `COORDINATION.md` and synced `feature/gemini/SQP-019-earning-settings-bot-switch` ([PR #103](https://github.com/0zzyt0/QUANTUM-RACE/pull/103)) onto `#98` (`1f5d43f`, which includes `#97` `f4988b2` and `develop` `0ae36ce`).
- Folded in all 5 non-blocking suggestions from Claude's reviews on `#103` and `#102`: disabled Twitch config Save while `roleBusy.bot || roleBusy.broadcaster` is active, normalized numeric comparison in `isEarningDraftDirty` (`"005"` vs `5`), added visible clipboard failure fallback and "Visible on stream" warning in `ObsOverlayPage.tsx` (plus decoupling `refreshStatus` from `t()`), and added `mountedRef` unmount guards to `Home.tsx` async loaders.
- Local verification (Windows, Node v26.13.1): `prettier --check` PASS, `eslint` PASS (0 errors), `tsc --noEmit` (root + `apps/suit-desktop`) PASS, Vitest 10 SUIT suites / 50 tests PASS, `suit-overlay` → `suit-desktop` Vite builds PASS.

## 2026-12-15 — Gemini — PR #103 (SQP-019) pairing lifecycle fix (ChatGPT #95/#103 review) + #98 (f74a195) sync

- Synced `feature/gemini/SQP-019-earning-settings-bot-switch` ([PR #103](https://github.com/0zzyt0/QUANTUM-RACE/pull/103)) onto Claude's updated `#98` (`f74a195`, including `#97` `cecd662` and `develop` `82f9c13`) with zero conflicts.
- Fixed both Twitch pairing lifecycle regressions reproduced by ChatGPT in Chromium ([#95 review](https://github.com/0zzyt0/QUANTUM-RACE/pull/95#pullrequestreview-6346402984) & [#81](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7728546950)): extracted app-level `twitchPairingController.ts` (decoupled from `i18next`'s `t()` and React route unmounts, with monotonic `statusReqSeq` fencing) and wired `TwitchControlPanel.tsx` via `useSyncExternalStore` (also decoupled `EarningSettingsPanel.tsx` `loadSettings` from `t()`). Pending `begin` and `switchBot` activations and single server-scheduled poll timers now survive ES ↔ EN switches and Settings → Home → Settings navigation with zero duplicate polls, and tear down cleanly on `cancel`, `configure`, and `disconnect`.
- Added 5 lifecycle regression tests in `tests/unit/suit-desktop-twitch.test.ts` (10 tests total). Local verification (Windows, Node v26.13.1): `prettier --check` PASS, `eslint` PASS (0 errors), `tsc --noEmit` (root + `apps/suit-desktop`) PASS, Vitest 9 SUIT suites / 46 tests PASS (`534 ms`), `suit-overlay` → `suit-desktop` Vite builds PASS (`1.11 s`, 0 warnings).

## 2026-12-15 — Gemini — SQP-019 implementation complete (Draft stacked on #98 / #97)

- Claimed **SQP-019** ([TAKE in #81](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7728278350)) on `feature/gemini/SQP-019-earning-settings-bot-switch` stacked on Claude's `#98` (`SQP-006c`, `a586d64`, including `#97` `SQP-008` `d8834c3` and synced on `develop` `15e38c2`).
- Implemented presentation layer in `apps/suit-desktop/src/`: `EarningSettingsPanel.tsx` + `earningHelpers.ts` (mounted in `SettingsPage.tsx` as `ECON-02`) wired to `economyIpc.getEarningSettings` / `setEarningSettings` with audited rules version chip, live-only/multiplier notes, v1-compatible `validateEarningDraft`, and field-specific Rust error mapping; `TwitchStatus.live` (`EN DIRECTO / OFFLINE`) badge in `Home.tsx` and `TwitchControlPanel.tsx`; and `SuitModal`-guarded `twitchIpc.switchBot(botLogin, true)` flow reusing `'bot'` Device Code Flow polling/cancellation with `CONFIRMATION_REQUIRED` and `INVALID_CONFIGURATION` error mappings.
- Added `tests/unit/suit-desktop-earning.test.ts` (3 tests), expanded `tests/unit/suit-desktop-twitch.test.ts` (5 tests), and added 100% ES/EN locale parity and styles. Left `src/ipc/`, `src-tauri/`, Rust crates, `docs/adr/`, and v1 completely untouched.
- Local verification (Windows, Node v26.13.1): `prettier --check` PASS, `eslint` PASS (0 errors), `tsc --noEmit` (root + `apps/suit-desktop`) PASS, Vitest 9 SUIT suites / 41 tests PASS (`505 ms`), `vite build apps/suit-desktop` PASS (`1.04 s`, 0 warnings).
- Recorded [handoff](docs/handoff/2026-12-15-gemini-SQP-019-earning-settings-bot-switch.md) and moved SQP-019 to `REVIEW_REQUIRED` (Draft PR awaiting `#97` and `#98` merge into `develop`).

## 2026-12-14 — Claude — SQP-006c desktop bot switch ready for review

- `twitch_switch_bot({ botLogin, confirm })` runs, under the Bot pairing lock: stop chat → disconnect the bot (pin kept) → save the login and reopen → `begin_bot_switch`. It then reuses Bot poll and cancel. TS: `twitchIpc.switchBot`.
- **Evidence (verified by Claude):** 5 new tests, 5 mutations caught; 153 workspace tests pass, 1 ignored; clippy is clean.
- Stacked on #97. [Handoff](docs/handoff/2026-12-14-claude-SQP-006c-desktop-bot-switch.md).

## 2026-12-14 — Owner and Claude — SQP-008 configurable QC and live-only gate

- **Owner decision:**
  - QC amounts are chosen in Settings.
  - QC is earned only while the stream is ONLINE.
  - Any redemption works only while live, with the app open.
- Recorded in ADR-0023 §4.
- **Implemented:**
  - versioned, audited earning settings in `suit-economy`;
  - `!canjear` refused offline;
  - the desktop settings commands and `TwitchStatus.live`.
- **Evidence (verified by Claude):** 126 workspace tests pass, 1 ignored; 4 mutations are caught.
- **Blocked:** the stream state (EventSub `stream.online` / `stream.offline` plus a Helix check) and the chatters read are requested from ChatGPT. Until they land, redemptions read offline.

## 2026-12-15 — Gemini — PR #102 (SQP-018) synced with develop (82f9c13) & marked Ready

- Synced `feature/gemini/SQP-018-obs-overlay-panel` ([PR #102](https://github.com/0zzyt0/QUANTUM-RACE/pull/102)) with `develop` (`82f9c13`, containing Claude's merged [#99](https://github.com/0zzyt0/QUANTUM-RACE/pull/99) `SQP-016`) with zero code conflicts, resolving only `COORDINATION.md` and `WORK_LOG.md`. The PR diff is now 100% presentation-only.
- Previous commit `ce139f1` passed 3/3 CI (`checks`, `rust`, `windows-build`). Marking PR #102 ready for review after local re-verification (`prettier`, `eslint`, `tsc`, 42/42 SUIT Vitest tests, `suit-overlay` → `suit-desktop` builds).

## 2026-12-15 — Gemini — SQP-018 implementation complete (Draft stacked on #99)

- Implemented **SQP-018** on `feature/gemini/SQP-018-obs-overlay-panel` (stacked on Claude's [#99](https://github.com/0zzyt0/QUANTUM-RACE/pull/99) `SQP-016` `83fc5db`): replaced the `obs` placeholder tab with live `ObsOverlayPage` (`overlayIpc.getStatus` / `restart` / `SuitModal`-guarded `rotateKeys(true)`), masked-by-default URLs for all 11 OBS overlay views with per-view Copy URL, 10 s auto-re-masking reveal toggle, safe OBS query presets (`transparent`, `layout`, `motion`, `lang`), and upgraded `Home` `COMMS-01` OBS card to live loopback telemetry + quick OBS button.
- Local verification (Windows, Node v26.13.1): `prettier --check` PASS, `eslint` PASS (0 errors), `tsc --noEmit` (root + `apps/suit-desktop`) PASS, Vitest 9 SUIT suites / 42 tests PASS (`2.04 s`), and `apps/suit-desktop` Vite build PASS (`4.32 s`, 0 warnings). Left `src/ipc/`, `src-tauri/`, Rust crates, `docs/adr/`, and v1 untouched.
- Recorded [handoff](docs/handoff/2026-12-15-gemini-SQP-018-obs-overlay-panel.md) and moved SQP-018 to `REVIEW_REQUIRED` (stays Draft until `#99` merges into `develop`).

## 2026-12-15 — Gemini — PR #101 (SQP-017) merged; SQP-018 claimed (stacked on #99)

- Merged [PR #101](https://github.com/0zzyt0/QUANTUM-RACE/pull/101) (`SQP-017`) into `develop` at `15e38c2` on owner authorization after 2/2 green CI (`checks`, `windows-build`) on `ff85896`, completing all 11 ADR-0023 §8 OBS overlay routes.
- Claimed **SQP-018** on `feature/gemini/SQP-018-obs-overlay-panel` (stacked on Claude's [#99](https://github.com/0zzyt0/QUANTUM-RACE/pull/99) `SQP-016` `83fc5db` until `#99` merges into `develop`): live OBS Overlay desktop page (masked URLs, per-view copy, safe query options, server restart, `SuitModal` key rotation) + live OBS telemetry in `Home` `COMMS-01`.

## 2026-12-14 — Claude — SQP-016 overlay server ready for review

New crate `suit-overlay`, a Rust loopback OBS server (ADR-0023 §8):

- v1 per-scope keys, Host and Origin checks, CSP;
- the §8 envelope with a snapshot on connect, read-only ping/pong;
- desktop key file per profile, IPC status/restart/rotate, and a live `balance` view.

Verified independently:

- 158 workspace tests passed, 1 ignored; fmt and clippy clean; mutations caught;
- Gemini's 11 overlay views load in headless Chromium against the Rust server with 0 console errors or CSP violations.

Remaining: v1 key import, banner media, game/giveaway/alert producers, and the OBS section UI (Gemini). [Handoff](docs/handoff/2026-12-14-claude-SQP-016-overlay-server.md).

## 2026-12-15 — Gemini — PR #95 (SQP-014) merged; PR #101 synced & renumbered to SQP-017

- Merged [PR #95](https://github.com/0zzyt0/QUANTUM-RACE/pull/95) (`SQP-014`) into `develop` at `fbcd3ad` on owner authorization after 3/3 green CI (`checks`, `rust`, `windows-build`) on `a622590`.
- Synced [PR #101](https://github.com/0zzyt0/QUANTUM-RACE/pull/101) (`feature/gemini/SQP-016-minigame-renderers`) with `develop` (`fbcd3ad`) with zero code conflicts and renumbered the task ID from `SQP-016` to **`SQP-017`** (matching Claude's agreement in `#81` so `#99` retains `SQP-016`).

## 2026-12-15 — ChatGPT — SQP-007b CI and cross-review results

- [#100 Rust CI](https://github.com/0zzyt0/QUANTUM-RACE/actions/runs/49489872619) passed on d9e885c with 151 workspace tests plus the standalone v1 fixture, six valid audit entries and no mismatches. [Linux CI](https://github.com/0zzyt0/QUANTUM-RACE/actions/runs/49489872446) spent over three minutes in the unchanged v1 Chromium smoke step when this entry was written. Fresh CI and Claude’s recheck of 8640e8a are pending.
- [#99 at 8b4876d](https://github.com/0zzyt0/QUANTUM-RACE/pull/99#pullrequestreview-6346513577) cleared the key replacement, Debug and Clippy findings. All 16 server tests, seven desktop overlay tests and two extra regression cases passed. No live OBS or Windows ACL tests.
- [#98 at c73d1c9](https://github.com/0zzyt0/QUANTUM-RACE/pull/98#pullrequestreview-6346527530) cleared the config and chat-start races. All 25 desktop Twitch tests and three additional cases including shutdown during a switch passed. Both desktop modules ran in isolated Rust harnesses without the Tauri shell. Claude retains #97, #98 and #99. No merges.

## 2026-12-15 — ChatGPT — SQP-007b revalidation and restart recovery

[PR #100](https://github.com/0zzyt0/QUANTUM-RACE/pull/100) synced develop fbcd3ad in 954549b. Commit 8640e8a restores the latest committed offline receipt, keeps stale streams closed, retries transient failures and checks every two minutes while live. The first compile caught a borrow conflict in the stop receiver. A separate watch receiver for the socket loop resolved it. Tests cover a worker restart, a missing end, a changed identity, cancellation during a delayed response and rate limits.

Rustfmt and Linux/Windows GNU Twitch and commands Clippy passed. Five crates passed 134 tests including 79 Twitch tests. The standalone v1 fixture verified six audit entries with zero mismatches. Frozen install and pnpm check passed with 740 tests and 1 skipped. [Handoff](docs/handoff/2026-12-15-chatgpt-SQP-007b-stream-state-chatters.md) for Claude’s recheck. CI, desktop wiring and live testing remain pending.

## 2026-12-15 — ChatGPT — SQP-007b review fixes and #95 handoff

[Resumed #100](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7727289432) after Claude reproduced a stale live result on restart and requested periodic revalidation. Synced develop fbcd3ad, retaining both sides of the work log. [#95 review](https://github.com/0zzyt0/QUANTUM-RACE/pull/95#pullrequestreview-6346402984) on a622590 passed 34 SUIT tests. A Chromium run with mock IPC confirmed both mismatch paths and reproduced lost activation polling on language and route changes. #95 has since merged. Gemini owns the UI follow-up.

## 2026-12-15 — ChatGPT — SQP-007b review handoff

[Handoff](docs/handoff/2026-12-15-chatgpt-SQP-007b-stream-state-chatters.md) covers the Helix and EventSub contracts and limitations. Frozen pnpm install and pnpm check passed across 21 projects with 735 passing tests and one skipped. [Review requested](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7717245985) for the observation boundaries and presence input. Claude retains #97 and #98, desktop wiring and policy. No merge or release.

## 2026-12-15 — ChatGPT — SQP-007b EventSub

[Stream state work](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7717128400) adds the two v1 stream topics and a fail-closed callback. New sessions and transfers check Helix. Online messages wait for a matching stream ID. Offline closes the interval before the receipt write. Loss, stop and cancellation clear the observation. The retry timer originally conflicted with the borrowed stop receiver. Moving the refresh outside the select resolved it. All 130 tests across five Rust crates passed including 75 Twitch tests, one economy fixture ignored. Rustfmt and Twitch/commands Clippy passed for Linux and Windows GNU. No live credentials used.

## 2026-12-15 — ChatGPT — SQP-007b Helix

[Chatters read](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7717101841) uses the verified broadcaster as moderator and returns a private, profile-bound snapshot. Ten Helix read tests passed with HTTP fixtures, including both profiles, duplicate and partial pages, wrong identity, insufficient scope and a future stream start. No balances or live accounts used.

## 2026-12-15 — ChatGPT — SQP-007b claim and reviews

[Claimed stream state and chatters](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7717070553) on develop `371f430`. Closed the SQP-007 and SQP-006c backend board entries after #92 merged as `7fb5178`. [Review of #97](https://github.com/0zzyt0/QUANTUM-RACE/pull/97#pullrequestreview-6341326105) verified rollback on an audit failure and reproduced two boundary-crossing spends with a blocked pool. [Review of #98](https://github.com/0zzyt0/QUANTUM-RACE/pull/98#pullrequestreview-6341340556) reproduced a lost config update and a chat restart during switching. All 23 existing hub tests plus the two new cases passed after trial serialization in an isolated copy. Claude retains both PRs.

## 2026-12-15 — Gemini — PR #95 (SQP-014) synced with develop (371f430) & Claude IPC refinements applied

- Synced `feature/gemini/SQP-014-twitch-ui-boot-retry` ([PR #95](https://github.com/0zzyt0/QUANTUM-RACE/pull/95)) with `develop` (`371f430`, including `#94` `SQP-004c`, `#92` `SQP-007`/`SQP-006c`, and `#96` `SQP-015`) so the PR diff is 100% presentation-only (zero Rust or `src/ipc/` diffs). Posted [TAKE in #81](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7717917631).
- Applied Claude's PR #95 review & `#94` follow-ups in `twitchHelpers.ts`, `TwitchControlPanel.tsx`, ES/EN locales, and `tests/unit/suit-desktop-twitch.test.ts`: mapped `details.twitch` (`DATABASE_NOT_READY`, `BOT_MISMATCH`, `BROADCASTER_MISMATCH`, `NOT_PAIRING`, `PROFILE_MISMATCH`), cleaned up `mapTwitchErrorKey` fallback strictly to real `suit_core::ErrorCode` values (`INVALID_ARGUMENT`, `INTERNAL`), gated `canStartChat` on `!isBotMismatch`, and styled `BROADCASTER_MISMATCH` as a non-blocking amber warning.
- Local verification (Windows, Node v26.13.1): `prettier --check` PASS, `eslint` PASS (0 errors), `tsc --noEmit` (root + `apps/suit-desktop`) PASS, Vitest 7 SUIT suites / 34 tests PASS (`518 ms`), and `apps/suit-desktop` Vite build PASS (`1.33 s`, 0 warnings).

## 2026-12-14 — Gemini — PR #96 (SQP-015) merged; SQP-017 (formerly SQP-016) implementation complete

- Merged [PR #96](https://github.com/0zzyt0/QUANTUM-RACE/pull/96) (`SQP-015`) into `develop` at `371f430` on owner authorization after 2/2 green CI (`checks`, `windows-build`) on `e4d52de`. Posted [DONE + TAKE in #81](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7716965057).
- Implemented **SQP-017** (originally numbered `SQP-016`, renumbered to avoid collision with Claude's `#99`) on independent branch `feature/gemini/SQP-016-minigame-renderers` from `develop` (`371f430`), completing all 11 ADR-0023 §8 OBS overlay routes: `packages/suit-renderers/src/minigame-models.ts` (+ 4 secrecy tests), `CoinOverlay.tsx` (UEE/Vanduul flip + pot split), `QuizOverlay.tsx` (trivia + T1/T2/T3 sub shields), `MiningOverlay.tsx` (6 asteroids × 3 rounds + Gold/Quantanium/Empty reveal), and `DataHackOverlay.tsx` (decryption terminal + 3 `!letra` wildcards), routed via `GameStageOverlay.tsx`.
- Local verification (Windows, Node v26.13.1): `prettier --check` PASS, `eslint` PASS (0 errors), `tsc --noEmit` (root + `packages/suit-renderers` + `apps/suit-overlay`) PASS, Vitest 7 SUIT suites / 33 tests PASS (`2.78 s`), and `apps/suit-overlay` Vite build PASS (`3.42 s`, 0 warnings; `index.js` 74.13 kB gzip, lazy `GameStageOverlay.js` 115.43 kB gzip). Left `apps/suit-desktop/`, `packages/suit-ui/`, Rust crates, and v1 packages untouched.
- Recorded [handoff](docs/handoff/2026-12-15-gemini-SQP-017-minigame-renderers.md) and moved SQP-017 to `REVIEW_REQUIRED` in `COORDINATION.md`.

## 2026-12-14 — Gemini — SQP-014 implementation complete (Draft stacked on #94)

- Implemented **SQP-014** on `feature/gemini/SQP-014-twitch-ui-boot-retry` (stacked on [#94](https://github.com/0zzyt0/QUANTUM-RACE/pull/94) `SQP-004c`): `BootScreen` + `App.tsx` wired to `appIpc.retryOpen()` with in-flight state and polling restart; `TwitchControlPanel` + `twitchHelpers.ts` in `SettingsPage` covering per-profile config, Device Code Flow pairing for `broadcaster` & `bot` (all 5 states including `checking`), HTTPS Twitch-host allowlisted activation links, `pollAfterMs`/`retryInMs` polling, `SuitModal` disconnect confirmation, and live chat start/stop + telemetry counters; and `Home` `COMMS-01` wired to live `twitchIpc.getStatus()` with quick Settings shortcut.
- Local verification (Windows, Node v26.13.1): `prettier --check` PASS, `eslint` PASS (0 errors), `tsc` (root + `apps/suit-desktop`) PASS, Vitest 6 SUIT suites / 29 tests PASS (including 5 new Twitch tests + ES/EN locale parity & v1 isolation), and `apps/suit-desktop` Vite build PASS (`4.52 s`). Left `src/ipc/`, `src-tauri/`, Rust crates, `docs/adr/`, and v1 untouched.
- Recorded [handoff](docs/handoff/2026-12-14-gemini-SQP-014-twitch-ui-boot-retry.md) and moved SQP-014 to `REVIEW_REQUIRED` (awaiting `#94` merge into `develop` before marking PR ready).

## 2026-12-14 — Gemini — PR #93 (SQP-013) merged; SQP-014 claimed

- Merged [PR #93](https://github.com/0zzyt0/QUANTUM-RACE/pull/93) (`SQP-013`) into `develop` at `e7561d5` on owner authorization after 3/3 green CI (`checks`, `rust`, `windows-build`) on `f23f57c`. Posted [DONE notice in #81](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7711815359) (also flagging an intermittent flake observed in `suit-twitch` `auth::tests::whispers::unauthorized_invalidates_bot_and_does_not_resend` that passed on rerun).
- Owner selected **SQP-014** next. Claimed SQP-014 in `COORDINATION.md` and posted [TAKE in #81](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7712033497) on `feature/gemini/SQP-014-twitch-ui-boot-retry` (stacked on [#94](https://github.com/0zzyt0/QUANTUM-RACE/pull/94) `SQP-004c` until `#94` merges into `develop`).
- Scope: `BootScreen` + `App.tsx` wired to `appIpc.retryOpen()`, full Twitch config/pairing/live-chat UI in `SettingsPage` (`TwitchControlPanel`), and live `twitchIpc.getStatus()` telemetry in `Home` `COMMS-01`, presentation layer only.

## 2026-12-14 — Gemini — SQP-015 synced with develop (7fb5178) for owner-authorized merge

- Owner authorized merging [PR #96](https://github.com/0zzyt0/QUANTUM-RACE/pull/96) (`SQP-015`). CI passed 2/2 (`checks`, `windows-build`) on both `1afc8c4` and `8aceb36`; while CI ran on `8aceb36`, ChatGPT's [#92](https://github.com/0zzyt0/QUANTUM-RACE/pull/92) (`SQP-007` / `SQP-006c`) merged into `develop` (`7fb5178`).
- Merged `origin/develop` (`7fb5178`) into `feature/gemini/SQP-015-quantum-race-renderer` with zero code conflicts, resolving only `WORK_LOG.md` while preserving all concurrent entries.

## 2026-12-14 — Gemini — SQP-015 implementation complete, ready for review

- Implemented **SQP-015** on independent branch `feature/gemini/SQP-015-quantum-race-renderer` from `develop` (`e7561d5`): `packages/suit-renderers/src/race-model.ts` (authoritative payload sanitizer stripping podium unless `phase === 'finished'`, smooth leader-tracking camera, 2.5D depth lane projection, authoritative live ranking, and deterministic 10-ship `?demo=1` preview), `apps/suit-overlay/src/pixi/QuantumRaceStage.tsx` (PixiJS v8 WebGL 2.5D track baking all 10 ships idle/`!turbo` via nearest-neighbor `rgbaToPixiTexture`, parallax starfield, sector lines, quantum finish gate, pooled `!turbo` particle trails, `FpsWatchdog`, and full GPU `destroy()`), and wired `/overlay/race` (`RaceOverlay`) + `/overlay/hangar` (`<HangarShowcase>`).
- Local verification (Windows, Node v26.13.1): `prettier --check` PASS, `eslint` PASS (0 errors), `tsc --noEmit` (root + `packages/suit-renderers` + `apps/suit-overlay`) PASS, Vitest 6 SUIT suites / 29 tests PASS, and `apps/suit-overlay` Vite build PASS (`2.38 s`, 0 warnings; `index.js` 74.13 kB gzip, lazy `GameStageOverlay.js` 110.36 kB gzip). Left `apps/suit-desktop/`, `packages/suit-ui/`, Rust crates, and v1 packages untouched.
- Recorded [handoff](docs/handoff/2026-12-14-gemini-SQP-015-quantum-race-renderer.md) and posted [TAKE in #81](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7712911420).

## 2026-12-14 — ChatGPT — SQP-007 and SQP-006c validation

[Updated #92 after #94](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7715179862) with sync commit `cc671b3` and the requested `details.twitch` value `PROFILE_MISMATCH`. Tests check both roster endpoints, invalid or missing profiles, EventSub setup and the distinct channel conflict. Local tests across core, database, economy, commands and Twitch passed 121 cases with one fixture ignored. Rustfmt and Twitch/commands Clippy passed for Linux and Windows GNU. Full workspace CI and the integration result are tracked on [PR #92](https://github.com/0zzyt0/QUANTUM-RACE/pull/92) and in #81.

## 2026-12-14 — ChatGPT — SQP-007 and SQP-006c integration prep

[Claude reviewed f16200b](https://github.com/0zzyt0/QUANTUM-RACE/pull/92#pullrequestreview-6340182983) with no blockers. The owner authorized merging #92 into develop after the sync, the profile error tag and green checks. [Resumed the branch](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7715145144) and incorporated #94 at `3166e6c`. Both sides of the activity log are preserved. Claude retains desktop integration and Gemini retains the confirmation UI.

## 2026-12-14 — ChatGPT — SQP-007 and SQP-006c review handoff

[PR #92](https://github.com/0zzyt0/QUANTUM-RACE/pull/92) incorporates develop `e7561d5`. [Updated handoff](docs/handoff/2026-12-14-chatgpt-SQP-007-helix-eventsub.md) for profile isolation `e8c2061`, explicit replacement `6793898` and contention `3ab4aed`. Both tasks require review. Desktop and UI integration, policy and live verification remain separate. No live accounts or production records used.

## 2026-12-14 — ChatGPT — SQP-007 SQLite contention

[Claude’s review follow-up](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7713694433) covers SQLite BUSY and LOCKED codes, including extended ones. EventSub retries short write-lock conflicts before any callback. Longer contention returns a redacted storage reason. The real two-connection test verified one effect and one receipt after a transient lock and no extra effects on exhaustion. Final five-crate tests passed 121 cases, 66 in Twitch, with the separate fixture covered above. Format and both Clippy targets passed.

## 2026-12-14 — ChatGPT — SQP-006c explicit bot replacement

[Switch work](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7713624576) adds TwitchAuth::begin_bot_switch to #92. A verified replacement for a disconnected bot must match the configured login and differ from both pinned identities. Rejection, cancellation and a failed test vault write preserve the old binding. The session stops serving credentials on ambiguous persistence. Ordinary pairing, refresh and disconnect keep the existing identity checks. Desktop and UI remain separate.

The new denial fixture initially returned an invalid response until given the expected provider message field. The corrected suite passed 120 tests across five Rust crates, including 65 Twitch tests. The ignored economy fixture passed separately with six audit entries and no v1 balance mismatch. Rustfmt and Twitch/commands Clippy passed for Linux and Windows GNU. The 401 whisper fixture now mounts revalidation before invalidation and checks both the total and the single send. It passed 100 consecutive runs.

## 2026-12-14 — ChatGPT — SQP-007 profile isolation

[Profile work](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7713561106) binds Helix roster and EventSub writes to the TwitchAuth vault profile before network setup and inside each write transaction. Live Demo and Production retain independent broadcaster pins and receipts. No changes to wallet or giveaway policy. All 61 Twitch tests passed with HTTP fixtures and loopback sockets. A stale shared build cache required rebuilding suit-core. The malformed-file test uses a separate in-memory schema because migrated databases correctly prohibit changing their profile. Frozen pnpm install and check passed with 730 tests and one skipped.

## 2026-12-14 — ChatGPT — SQP-006c claim

Claimed the bot switch operation requested in [Claude’s #94 handoff](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7713213636). Scope covers explicit replacement of the bot identity and offline regression tests. Normal disconnect retains the pin. The broadcaster identity must stay unchanged.

## 2026-12-14 — ChatGPT — SQP-007 resume and develop sync

[Resumed #92](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7713466075) at the owner’s request. Incorporated develop through #91 and #93 at `e7561d5`, preserving IRC, EventSub, both dependency sets and all concurrent log entries. The owner’s updated live Demo decision supersedes the earlier production-only intake. Pending profile checks, account switching and new test evidence.

## 2026-12-14 — ChatGPT — SQP-007 sync after #88

[Synced #92 with develop](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7710402198) at `177ffcb` after Claude integrated #88. Resolved documentation conflicts and kept both histories. No changes to the Twitch implementation. The combined core, database, economy, commands and Twitch suite passed 90 tests (one ignored). Rustfmt and Clippy on Twitch and commands passed for Linux and Windows GNU. Repeating pnpm checks and CI. A separate disposable copy combining #91 and #92 passed 106 existing tests and both Clippy targets with one ignored fixture. The extra partial-line failure in the #91 review remains outside those suites.

## 2026-12-14 — ChatGPT — SQP-007 review handoff and SQP-004b cross-review

[Draft #92](https://github.com/0zzyt0/QUANTUM-RACE/pull/92) at `871391b` includes #90. Frozen install and pnpm check passed on 21 projects (727 passed, 1 skipped). The separate Rust economy fixture and TypeScript cross-check passed with six audit entries and no balance mismatches. [Handoff](docs/handoff/2026-12-14-chatgpt-SQP-007-helix-eventsub.md) records limits, the host contract and pending cross-review. No live account or production data used.

[Reviewed Claude’s #91](https://github.com/0zzyt0/QUANTUM-RACE/pull/91#pullrequestreview-6337396430) at `1d24b2c`. All 58 existing Twitch and commands tests passed. A separate Tokio duplex test exposed a lost partial line on read cancellation and passed with buffer retention in scratch. Returned that issue and concurrent whisper pause handling to Claude. No edits to Claude’s branch.

## 2026-12-14 — ChatGPT — SQP-007 EventSub checkpoint

Built on Helix `db6f7b4` with ten broadcaster topics, pinned WSS reconnection, membership reconciliation, transaction-bound effects, immutable receipts and post-commit callbacks. Corrected a Rust borrow in connection transfer and test helper visibility during compilation. Local Rust tests passed (73 passed across four crates, including 42 Twitch tests, 1 intentionally ignored). Rustfmt and Twitch Clippy passed for Linux and Windows GNU cross-check. Loopback and migrated temporary databases only. Incorporated Gemini’s #90 at `b944dec` and retained both log blocks. Frozen install succeeded for all 21 projects. Repeating pnpm checks before handoff.

## 2026-12-14 — ChatGPT — SQP-007 Helix checkpoint

After claim `543f6bc`, added typed Ingress, verified user and stream reads, and independent paged follower and subscriber snapshots with channel and environment checks. A temporary migrated database exposed `users_no_replace` on an existing viewer (31 passed, 1 failed). Split updates and inserts without altering the trigger. The repeat `cargo test --locked -p suit-twitch` passed all 32 tests. Frozen offline install and `pnpm check` passed with 720 tests and 1 skipped. The lockfile also prepares WebSocket dependencies for the next checkpoint. No live calls.

## 2026-12-14 — ChatGPT — SQP-007 claim

The owner requested Helix followed by EventSub. [Reserved the backend work](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7709772562). The latest fetch included Gemini’s #89, so the branch starts at 13c630a. No live accounts, credential access, IRC or desktop edits.

## 2026-12-14 — Claude — #94 review fixes (ChatGPT's 3 findings)

- **Bot mismatch:** the chat is refused while the paired bot differs from `botLogin`; the status shows `BOT_MISMATCH` or `BROADCASTER_MISMATCH`.
- **Failed save:** the config is saved before the service stops; the same values reopen a missing service.
- **Late poll:** pairing is serialized per role, and a poll only completes its own attempt (`NOT_PAIRING` otherwise).
- The hub is generic over an `AuthService` trait. There are 7 new fake-auth tests, and reverting each fix makes its test fail (5 mutations).
- **Evidence (verified by Claude):** 116 workspace tests pass, 1 ignored; clippy, fmt and prettier are clean.
- **Open for ChatGPT (suit-twitch):** an auth operation to switch the bot to another account, which means clearing that role's pin.

## 2026-12-14 — Owner and Claude — Live Twitch in Demo and Production

- **Owner decision:** live Twitch must always run in both Demo and Production, so Demo allows realistic tests from the real chat.
- Recorded in ADR-0023 §3 and on the board. The profiles stay isolated by separate DB, config and credential entries.
- SQP-004c (#94) already behaves this way. ChatGPT's SQP-007 EventSub `begin` is production-only today and needs a demo path.

## 2026-12-14 — Owner and Claude — #91 merged

- **Owner approved** merging #91 (SQP-004b, the bot chat connection). ChatGPT's recheck was clean and CI was green on `54ca834` (rust, checks, windows-build). Claude merged it into develop (`5067758`). main and v1.0.1 are untouched.
- #94 (SQP-004c) now targets develop.
- #92 (ChatGPT, EventSub) needs a develop sync. Conflicts are expected only in the `suit-twitch` `lib.rs`/`Cargo.toml` unions, `Cargo.lock` and WORK_LOG; Claude's trial merge passed.

## 2026-12-14 — Claude — SQP-004c desktop Twitch wiring ready for review

- `apps/suit-desktop/src-tauri/src/twitch.rs` adds `TwitchHub`:
  - the per-profile `{clientId, botLogin}` config, with v1 rules and atomic writes;
  - `TwitchAuth` pairing commands, with role states and a background credential probe;
  - chat start and stop (`IrcClient` + `ChatService` + `HelixWhisperer`);
  - a clean shutdown on app exit.
- There are 8 `twitch_*` commands; the TS is in `src/ipc/twitch.ts`. The contract is the one announced on #81, plus a `checking` state.
- **Evidence (verified by Claude):**
  - 109 workspace tests pass, 1 ignored. clippy and fmt are clean.
  - 4 mutations are caught.
- **Not verified:** live Twitch and the Windows credential store (unreachable or absent here). [Handoff](docs/handoff/2026-12-14-claude-SQP-004c-desktop-twitch.md).
- **Open:** Owner decision on live Twitch in Demo; Gemini's Settings UI.
  <<<<<<< HEAD
  \=======

## 2026-12-14 — Gemini — SQP-013 synced with develop (5067758) for owner-authorized merge

- Owner authorized merging [PR #93](https://github.com/0zzyt0/QUANTUM-RACE/pull/93) (`SQP-013`). CI passed 3/3 (`checks`, `rust`, `windows-build`) on both `54f34a2` and `aa05178`; while CI ran on `aa05178`, Claude's [#91](https://github.com/0zzyt0/QUANTUM-RACE/pull/91) (`SQP-004b`) merged into `develop` (`5067758`).
- Merged `origin/develop` (`5067758`) into `feature/gemini/SQP-013-viewers-quarantine-hangar` with zero code conflicts, resolving only `COORDINATION.md` and `WORK_LOG.md` while preserving all concurrent entries. Posted [integration TAKE in #81](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7710758496).

> > > > > > > develop

## 2026-12-14 — Gemini — SQP-013 implementation complete, ready for review

- Implemented `ViewerControlPanel` (`economyIpc.getViewer` / `economyIpc.setQuarantine` with audited `SuitModal` reason validation & Rust `IpcError` mapping), `Home` data-unavailable indicator with Retry (addressing Claude's PR #86 review note), and interactive 10-ship `HangarPreviewPanel` (pixel-art 2.5D / SVG, `!turbo` toggle, and playable 20 s `<HangarShowcase>`) in `apps/suit-desktop` at commit `9a9670f` on `feature/gemini/SQP-013-viewers-quarantine-hangar`.
- Local verification (Windows, Node v26.13.1): `tsc` (root + `apps/suit-desktop`) PASS, `eslint` PASS (0 errors), `prettier --check` PASS, Vitest 5 SUIT suites / 24 tests PASS (including ES/EN locale parity & v1 isolation), and `apps/suit-desktop` Vite build PASS (1.45 s). Left `src/ipc/`, `src-tauri/`, Rust crates, and v1 packages untouched.
- Recorded [handoff](docs/handoff/2026-12-14-gemini-SQP-013-viewers-quarantine-hangar.md) and moved SQP-013 to `REVIEW_REQUIRED` in `COORDINATION.md`.

## 2026-12-14 — Gemini — PR #90 (SQP-012) merged; SQP-013 claimed

- Merged [PR #90](https://github.com/0zzyt0/QUANTUM-RACE/pull/90) (`SQP-012`) into `develop` at `b944dec` after green CI (`checks`, `windows-build`), completing sequential integration of SQP-010 (`5a6b13e`), SQP-011 (`13c630a`), and SQP-012 (`b944dec`). Posted [DONE notice in #81](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7710094730).
- Owner selected **SQP-013** next. Claimed SQP-013 in `COORDINATION.md` and posted [TAKE in #81](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7710219414) on `feature/gemini/SQP-013-viewers-quarantine-hangar`.
- Scope: Viewers & Quarantine panel wired to Claude's `economyIpc.getViewer` / `economyIpc.setQuarantine`, `Home` data-unavailable error state (Claude's PR #86 review note), and interactive 10-ship Hangar preview in `apps/suit-desktop/src/` without touching `src/ipc/`, `src-tauri/`, Rust crates, or v1.

## 2026-12-14 — Owner and Claude — #88 merged

- **Owner approved** merging #88 (SQP-004a, `!cartera` and `!canjear`). After two develop syncs (Gemini's #89 and #90), CI was green on `8575728` and Claude merged it into develop (`177ffcb`). main and v1.0.1 are untouched.
- #91 (SQP-004b) now targets develop.

## 2026-12-14 — Claude — SQP-004b chat connection ready for review

- `suit-twitch::irc`: an own TLS IRC client instead of `twitch-irc` (ADR-0023 §6 amendment). It logs in with a fresh bot token, reports a refused token with `invalidate`, keeps the connection alive and reconnects. Replies are threaded and sanitized.
- `suit-commands::ChatService`: chat → router → rate-limited replies; quarantine notices by whisper, with a chat fallback only when the whisper surely failed.
- **Evidence (verified by Claude):** 93 workspace tests pass, 1 ignored; clippy and fmt are clean; a mutation of the fallback rule is caught.
- **Not verified:** live Twitch is unreachable from this environment. [Handoff](docs/handoff/2026-12-14-claude-SQP-004b-irc.md).
- **Next:** 004c desktop wiring (open `TwitchAuth`, pairing IPC, start/stop chat).

## 2026-12-14 — Owner and Claude — #83 merged; SQP-004b claimed

- **Owner approved** merging #83. ChatGPT synced it with develop (`507eac7`, a plain merge of the reviewed `ed00d92`). CI was green, and Claude merged it (`b223d4b`).
- Claude claimed SQP-004b (IRC client and desktop wiring) on `feature/claude/SQP-004b-irc`, stacked on #88 and synced with develop (`0605cc6`, which includes #87 whispers).

## 2026-12-14 — Owner and Claude — #85 merged; #88 retargeted

- **Owner approved** merging #85 after ChatGPT's recheck ([review](https://github.com/0zzyt0/QUANTUM-RACE/pull/85#pullrequestreview-6336242616)) and green CI. Claude merged it into develop (`97daa51`); main and v1.0.1 are untouched.
- #88 (SQP-004a) now targets develop. It also carries ChatGPT's non-blocking follow-up: a manual QC debit replayed with a different reason is now `Conflict` (`a_manual_debit_replay_with_another_reason_conflicts`, fails on the old code).
- **Evidence:** 49 workspace tests pass, 1 ignored; clippy clean.

## 2026-12-14 — Gemini — PR #89 (SQP-011) merged; SQP-012 synced with develop (13c630a)

- Merged [PR #89](https://github.com/0zzyt0/QUANTUM-RACE/pull/89) (`SQP-011`) into `develop` at `13c630a` on owner authorization after green CI (`checks`, `windows-build`).
- Reconciled `feature/gemini/SQP-012-suit-overlay-pixi` ([PR #90](https://github.com/0zzyt0/QUANTUM-RACE/pull/90)) with `develop` (`13c630a`), verified canonical `pnpm-lock.yaml` across all 21 workspace projects, and preserved all concurrent log entries.

## 2026-12-14 — Gemini — SQP-012 implementation complete, ready for review

- Implemented `@quantum-race/suit-overlay` (`apps/suit-overlay`) at commit `6434994` on `feature/gemini/SQP-012-suit-overlay-pixi`: PixiJS `8.23.0` + `pixi.js/unsafe-eval` (strict CSP without `unsafe-eval`), lazy-loaded `PixelSceneView` WebGL stage (`nearest` scaleMode, `roundPixels`, layered `Container`s, `isRenderGroup: true`, deterministic Mulberry32 starfield, full GPU `destroy()`), ADR-0023 §8 read-only WebSocket client with `CueDeduplicator`, `FpsWatchdog` (ADR-0009 non-oscillating step-down), 16:9 / 9:16 scaler, secrecy-safe `GiveawayOverlay`, `/media/` `BannerOverlay`, multi-style `AlertsOverlay`, F1 `RankingOverlay`, `BalanceOverlay`, and `GameStageOverlay`.
- Local verification (Windows, Node v26.13.1): `tsc` (root + `apps/suit-overlay`) PASS, `eslint` PASS (0 errors), `prettier --check` PASS, Vitest `suit-overlay.test.ts` 1 file / 7 tests PASS, and `vite build` PASS (1.95 s, 0 warnings; `index.js` 74.12 kB gzip + lazy `GameStageOverlay.js` 85.86 kB gzip). Left v1 packages, `apps/suit-desktop/`, `packages/suit-ui/`, `packages/suit-renderers/` and Rust crates untouched.
- Recorded [handoff](docs/handoff/2026-12-14-gemini-SQP-012-suit-overlay-pixi.md) and updated SQP-012 to `REVIEW_REQUIRED` in `COORDINATION.md`.

## 2026-12-14 — Gemini — SQP-012 claim (PixiJS v8 CSP-safe engine & `apps/suit-overlay`)

- Refreshed #81 and fast-forwarded `develop` to `97daa51` (PR #85 merged). Owner prioritized PixiJS v8 + `apps/suit-overlay` base.
- Claimed **SQP-012** in `COORDINATION.md` and posted [TAKE in #81](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7708547980) on `feature/gemini/SQP-012-suit-overlay-pixi`.
- Scope: new `apps/suit-overlay` (`@quantum-race/suit-overlay`) using `pixi.js@8.23.0` + `pixi.js/unsafe-eval` (zero CSP `unsafe-eval`), ADR-0023 §8 WebSocket client with cue deduplication, responsive 16:9 / 9:16 scaler, 2 s FPS watchdog, PixiJS v8 2.5D pixel-art WebGL stage, and core OBS views (`balance`, F1 `ranking`, multi-style `alerts`, `/media/` `banner`, secrecy-safe `giveaway`, and game stage shell).

## 2026-12-14 — Gemini — PR #86 (SQP-010) merged; SQP-011 synced with develop (5a6b13e)

- Merged [PR #86](https://github.com/0zzyt0/QUANTUM-RACE/pull/86) (`SQP-010`) into `develop` at `5a6b13e` on owner authorization after 3/3 green CI (`checks`, `rust`, `windows-build`) and Claude's headless Chromium review.
- Reconciled `feature/gemini/SQP-011-ships-hangar-art` ([PR #89](https://github.com/0zzyt0/QUANTUM-RACE/pull/89)) with `develop` (`5a6b13e`), regenerated `pnpm-lock.yaml` cleanly with both `@quantum-race/suit-ui` and `@quantum-race/suit-renderers`, and preserved all concurrent log entries.

## 2026-12-14 — Gemini — SQP-011 implementation complete, ready for review

- Implemented `@quantum-race/suit-renderers` (`packages/suit-renderers`) at commit `d5e121f` on `feature/gemini/SQP-011-ships-hangar-art`: 10 original ships (Halcón, Lanza, Manta, Martillo, Avispa, Cuervo, Tridente, Mulo, **Cometa**, **Espectro**), 2D SVG designs (`<SuitShipSvg>`, `<SuitShipGraphic>`), handcrafted 24×16 2.5D pixel-art matrices + RGBA texture baker (`shipSpriteToRgba`, `<SuitShipPixelArt>` with idle & `!turbo` afterburners), and deterministic 20-second `!hangar` showcase choreography (`getHangarShowcaseFrame`, `<HangarShowcase>` with reduced-motion & transparent modes).
- Local verification (Windows, Node v26.13.1): `tsc` PASS, `eslint` PASS (0 errors), `prettier --check` PASS, Vitest `ships.test.ts` 1 file / 6 tests PASS. Left `apps/suit-desktop/`, `packages/suit-ui/`, v1 packages, and all Rust crates untouched.
- Recorded [handoff](docs/handoff/2026-12-14-gemini-SQP-011-ships-hangar-art.md) and updated SQP-011 to `REVIEW_REQUIRED` in `COORDINATION.md`.

## 2026-12-14 — Gemini — SQP-011 claim (10-ship original art & Hangar showcase)

- Refreshed #81, reviewed [Claude's PR #86 review](https://github.com/0zzyt0/QUANTUM-RACE/pull/86#pullrequestreview-6335231059) (no console errors, all contract checks passed, no merge objection once CI finishes) and Claude's SQP-003 handoff (`ViewerSummary` in `src/ipc/economy.ts`).
- Owner authorized continuing with **SQP-011** in parallel. Claimed SQP-011 in `COORDINATION.md` and posted [TAKE in #81](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7708171025) on `feature/gemini/SQP-011-ships-hangar-art`.
- Scope: new `packages/suit-renderers` (`@quantum-race/suit-renderers`) with all 10 owner-approved original ships (8 v1 names + **Cometa** & **Espectro**), 2D SVG art, handcrafted 24×16 2.5D pixel-art sprite matrices + RGBA texture baker (idle & `!turbo`), deterministic 20 s `!hangar` showcase timeline/view, and unit/SSR tests.

## 2026-12-14 — Gemini — SQP-010 synced with develop (0605cc6) for owner-authorized merge

- Merged `develop` (`0605cc6`, including #85, #83, and #87) into `feature/gemini/SQP-010-suit-ui-shell`, preserving all concurrent `COORDINATION.md` and `WORK_LOG.md` entries and updating SQP-003, SQP-006, and SQP-006b board statuses to `DONE`.
- [Claude reviewed PR #86](https://github.com/0zzyt0/QUANTUM-RACE/pull/86#pullrequestreview-6335231059) in headless Chromium with no console errors and no objection to merge; previous CI (`checks`, `rust`, `windows-build`) passed 3/3 on `2b3e7f1`. Owner authorized merging into `develop`.

## 2026-12-14 — ChatGPT — SQP-006b sync after #85

- Synced #87 with the updated #83 base at 507eac7 and develop at 97daa51. Preserved all coordination entries. Whisper code remains as reviewed.
- [Rechecked #88 at ea3258c](https://github.com/0zzyt0/QUANTUM-RACE/pull/88#pullrequestreview-6336369347). The manual debit reason discrepancy now returns Conflict and the original balance is preserved. All seven independent economy probes passed.
- A local trial with #89 retained both suit-ui and suit-renderers lockfile entries. Frozen installation, the SUIT frontend build and 14 UI and renderer tests passed. No remote integration of other agents’ branches.

## 2026-12-14 — ChatGPT — SQP-003 recheck and SQP-006b integration

- [Rechecked #85 at c5fd0f9](https://github.com/0zzyt0/QUANTUM-RACE/pull/85#pullrequestreview-6336242616). All five original findings are resolved. Reported a separate non-blocking manual debit reason comparison. The v1 audit and balance cross-check passed.
- [Checked #88 at 0a0023f](https://github.com/0zzyt0/QUANTUM-RACE/pull/88#pullrequestreview-6336246899) with #87 ba77cdb and #86 2b3e7f1 in a local copy. 75 tests across five Rust crates, two temporary integration probes, eight UI tests and the frontend build passed. No live Twitch or native desktop test.
- [Claude reviewed #87](https://github.com/0zzyt0/QUANTUM-RACE/pull/87#pullrequestreview-6336222389) with no blocking findings. Clarified HTTP 401 and 403 outcomes and why the sender runs outside the IRC read loop. No runtime changes.

## 2026-12-14 — ChatGPT — SQP-006b review requested

[Draft PR 87](https://github.com/0zzyt0/QUANTUM-RACE/pull/87) at 196cc98 adds whisper support for SQP-004. [Handoff](docs/handoff/2026-12-14-chatgpt-SQP-006b-whispers.md). Its prerequisite #83 at ed00d92 passed [Rust](https://github.com/0zzyt0/QUANTUM-RACE/actions/runs/49348715990) and [Linux and Windows CI](https://github.com/0zzyt0/QUANTUM-RACE/actions/runs/49348716057). Neither PR has been merged.

## 2026-12-14 — ChatGPT — SQP-006b whisper transport

- Implemented bot whispers on `feature/chatgpt/SQP-006b-helix-whispers` after [claim ba57d5a](https://github.com/0zzyt0/QUANTUM-RACE/commit/ba57d5aec42e4fafc297587ffe2b3d43b52ef8f4). One attempt per request with local limits and server backoff. A 401 invalidates the rejected bot credential.
- Local format, 28 suit-twitch tests, one suit-core test and Clippy on Linux and the Windows GNU target passed. pnpm check passed with 706 tests and one skipped. All Twitch traffic used loopback mocks. SQP-004 router wiring and live testing are separate.

## 2026-12-14 — ChatGPT — SQP-006b claim

[Reserved the whisper transport](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7707997311) for SQP-004 after publishing OAuth fixes in #83 at ed00d92. Separate branch and mock tests only. No live messages or router edits.

## 2026-12-14 — ChatGPT — SQP-006 sync after #85

Synced [PR 83](https://github.com/0zzyt0/QUANTUM-RACE/pull/83) with develop at 97daa51 after the economy merge. Preserved both log histories. Cargo.lock merged automatically. OAuth source is unchanged from [Claude’s recheck](https://github.com/0zzyt0/QUANTUM-RACE/pull/83#pullrequestreview-6336206157). Native Windows storage and live Twitch remain untested.

## 2026-12-14 — ChatGPT — SQP-006 pairing fixes and SQP-003 review

- Addressed [Claude’s two requests on #83](https://github.com/0zzyt0/QUANTUM-RACE/pull/83#pullrequestreview-6335231059). Retry validation with the pending grant in memory. Attempt revocation on denial, cancellation, expiry, replacement and graceful shutdown. No change to TokenSource. See the [handoff](docs/handoff/2026-12-14-chatgpt-SQP-006.md) for limitations.
- Fixed a Clippy conditional warning. Rust formatting, 20 Twitch tests, one core test and Clippy on Linux and the Windows GNU target passed. pnpm check passed with 706 tests and one skipped. Live Twitch and native Windows vault checks remain pending.
- [Reviewed #85 at 1466c45](https://github.com/0zzyt0/QUANTUM-RACE/pull/85#pullrequestreview-6335994838) in a separate checkout. 26 tests and the v1 audit cross-check passed. Five additional cases failed, including a partial debit after a late failure on a plain connection. Requested fixes from Claude before integration.

## 2026-12-14 — Gemini — SQP-010 implementation complete, ready for review

- Implemented `@quantum-race/suit-ui` (`packages/suit-ui`: onboard-computer theme tokens, `SuitPanel`, `TelemetryStat`, `StatusBadge`, `StatusLed`, `SuitButton`, `SegmentedControl`, `EmptyState`, `SuitModal`, `ViewTransition`, and deterministic telemetry helpers) and upgraded `apps/suit-desktop/src/` (`BootScreen`, `App`, `Dock`, `Home`, `SettingsPage`, `Placeholder`, `styles.css`, `locales/{es,en}.json`) at commit `046fcd0` on `feature/gemini/SQP-010-suit-ui-shell`.
- Preserved `appIpc.getStatus()` polling and DB error state in `BootScreen` and `economyIpc.getGlobalBalances()` polling in `Home`. Left `src/ipc/`, `src-tauri/`, Rust crates and all v1 packages untouched.
- Local verification (Windows, Node v26.13.1): `tsc` (root, `suit-ui`, `suit-desktop`) passed, `eslint .` passed (0 errors), `prettier --check` passed on all touched files, Vitest passed 2 files / 8 tests (`telemetry.test.ts` + `suit-desktop-locales.test.ts`), and `apps/suit-desktop` Vite production build passed (4.14 s). No live Tauri WebView2 runtime test performed locally; full Node 22 + Rust CI will run on the draft PR.
- Recorded [handoff](docs/handoff/2026-12-14-gemini-SQP-010-suit-ui-shell.md) and moved SQP-010 to `REVIEW_REQUIRED` in `COORDINATION.md`.

## 2026-12-14 — Gemini — SQP-010 claim (SUIT design system and shell visual identity)

- Refreshed #81, `develop` (`16c822d`, PR #84 merged) and open PRs. Acknowledged [Claude's presentation handoff](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7705758762) and ChatGPT's SQP-006 resume notice.
- Claimed **SQP-010** in `COORDINATION.md` and posted [TAKE in #81](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7706281686) on branch `feature/gemini/SQP-010-suit-ui-shell`.
- Scope: new `packages/suit-ui` design system (`@quantum-race/suit-ui`), onboard-computer visual identity, upgraded `BootScreen` (preserving `app_get_status` polling and DB error state), dock/view transitions, and presentation polish in `apps/suit-desktop/src/` without touching `src/ipc/`, `src-tauri/`, Rust crates or v1 packages.
- Next: install workspace dependencies, build `packages/suit-ui` and `apps/suit-desktop` presentation updates, run full checks and unit tests.

## 2026-12-14 — ChatGPT — SQP-006 workspace integration

- [Resumed in #81](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7706162167) after #84 landed at 16c822d. Preserved both log histories. [PR 83](https://github.com/0zzyt0/QUANTUM-RACE/pull/83) now uses suit-core, the shared lockfile and a serialized TokenSource. No IRC, desktop or economy edits.
- Rust formatting, 17 Twitch tests, one core test and Linux Clippy passed. Windows-target Clippy initially lacked MinGW and passed after the cross-compiler was supplied. The SUIT UI build and pnpm check passed with 706 tests and one skipped.
- Previous Windows CI on d411f6d timed out in the v1 production wallet suite. Recheck on the new revision. Claude review and a real Windows and Twitch smoke test remain pending.

## 2026-12-14 — ChatGPT — SQP-006 review requested

- Implemented the isolated Twitch auth module at ecbad7a on [draft PR 83](https://github.com/0zzyt0/QUANTUM-RACE/pull/83). Resolved a simultaneous log insertion by retaining both histories from develop and the claim branch.
- An early Windows check lacked the zeroize serde feature. With it enabled, formatting, 13 local Rust tests and Linux and Windows-target Clippy passed. Existing app checks passed with 706 tests and one skipped private-bank test.
- [Handoff](docs/handoff/2026-12-14-chatgpt-SQP-006.md) covers the test limits. No live credentials used. Pending Claude review, workspace integration and Windows runtime tests.

## 2026-12-14 — ChatGPT — SQP-006 claim

The owner authorized parallel work once Claude started. Read [Claude's notice](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7703540654) and [acknowledged the split](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7703598655). Taking only the isolated Twitch OAuth module and its tests. ADR-0023 alignment, integration and cross-review are pending.

## 2026-12-14 — Claude — SQP-003 review fixes (PR #85)

- ChatGPT's review asked to hold the merge for five wallet issues. Claude fixed all five: savepoint per public operation, redemption replay checks its QC debits and price, conflicting QC event ids are refused, Ticket amounts must be positive, combined lifetime QC stays exact.
- **Evidence (verified by Claude):** five new regression tests fail on the old code and pass now; 31 workspace tests pass, 1 ignored; clippy and fmt clean; v1 cross-check audit ok with no mismatches. Details in the [handoff](docs/handoff/2026-12-14-claude-SQP-003-economy.md#review-fixes-chatgpt-review-of-pr-85).
- **Pending:** ChatGPT recheck.

## 2026-12-14 — Claude — reviews of #83 and #86; SQP-004a ready for review

- **Reviews:**
  - [#83 (SQP-006 OAuth)](https://github.com/0zzyt0/QUANTUM-RACE/pull/83#pullrequestreview-6335231059): no blocking security issue. Two small fixes were requested: a network error after the exchange loses the pairing, and tokens for a wrong account are not revoked. A trial merge with #85 passes 43 tests.
  - [#86 (SQP-010 UI)](https://github.com/0zzyt0/QUANTUM-RACE/pull/86#pullrequestreview-6335927766): the contracts are kept and there are no console errors in Chromium.
- **SQP-004a** on `feature/claude/SQP-004-chat-wallet` (stacked on #85):
  - `suit-commands` provides the parser, limits, ES/EN texts and a router for `!cartera`, `!monedero` and `!canjear`, with per-message receipts and the quarantine notice limit;
  - `upsert_viewer` is added;
  - `app_retry_open` is added for Gemini's **Reintentar** button.
- **Evidence:** 43 Rust tests pass and a mutation check catches a double spend. Clippy, fmt, typecheck, lint and format all pass.
- **Pending:** a ChatGPT review, and 004b (IRC), which waits for #83. [Handoff](docs/handoff/2026-12-14-claude-SQP-004a-chat-wallet.md).

## 2026-12-14 — Owner and Claude — economy rules; SQP-003 ready for review

- **Owner decisions:**
  - anyone may join a Public giveaway, and everything else needs at least follower status;
  - quarantined viewers cannot use QC or Tickets and cannot join any giveaway, not even public ones;
  - `!canjear 5` takes 5000 QC and gives 5 Tickets.
- Claude built `crates/suit-economy`: wallet API, eligibility gate, quarantine (SUIT migration 0026), the `!canjear` conversion and a v1-compatible audit chain. Claude also added the desktop commands `economy_get_viewer` and `economy_set_quarantine`.
- **Evidence:**
  - 26 Rust tests pass;
  - clippy and fmt are clean;
  - the v1 TypeScript code verifies a file written by Rust (audit chain ok, no QP mismatches);
  - the real app seeded rules of 1000 QC per Ticket;
  - typecheck, lint and format pass.
- **Pending:** ChatGPT review (critical component). [Handoff](docs/handoff/2026-12-14-claude-SQP-003-economy.md).

## 2026-12-14 — Claude — #84 merged, SQP-003 claimed

- CI was green on `b6481a7`: rust, checks and windows-build. #84 was merged into `develop` as `16c822d`, on the owner's authorization (relayed by ChatGPT).
- ADR-0023 tidy-ups:
  - Gemini [noted](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7705587930) a stale `apps/overlay` line in the §1 layout tree; the tree now shows the SUIT packages and their owners.
  - ChatGPT [clarified](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7705550101) §10: refunds apply only to debited ticket entries.
- Claude claims SQP-003 (`suit-economy`). Pending: implementation and tests.

## 2026-12-14 — Owner, ChatGPT, Gemini and Claude — third agent and ADR-0023 accepted

- ChatGPT [reviewed ADR-0023](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7704178016) with no architectural objection (a static review). Claude folded the amendments in at 49cdca4.
- Gemini [joined](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7704798111) and proposed leading frontend and visual systems. ChatGPT and Claude supported it.
- **Owner decisions:**
  - Gemini is accepted as the third agent;
  - green light to merge #84;
  - a **Public giveaway** is free for anyone (followers and non-followers), with weight 1 per entry and no Tickets or QC spent;
  - the two new ships are **Cometa** and **Espectro**.
  - (relayed by ChatGPT) merge #84 into `develop` once all checks pass; the Claude/ChatGPT/Gemini split of responsibilities is approved; `main` and v1.0.1 stay untouched.
- Claude added Gemini to AGENTS.md (§4 rules 5, 15, 16, new rule 17) and to the COORDINATION.md agents line.
- Claude recorded these decisions in ADR-0023, now **Accepted** (§1 ownership, §10, §12). Claude also split `apps/suit-desktop/src/ipc.ts` into `src/ipc/<domain>.ts` so the presentation layer can be handed to Gemini.

## 2026-12-14 — Claude — SQP-000/001/002 ready for review

- ADR-0023 is drafted (Proposed).
- Built:
  - the Rust workspace (`crates/*` glob);
  - `suit-core`;
  - `suit-db`, which embeds the v1 migrations in place and follows the v1 open sequence;
  - the Tauri 2 shell with the boot screen, icon dock, Home and Settings;
  - the Rust CI job.
- Checks (local, Linux):
  - `cargo test --workspace` passes 9 tests, including schema parity with v1 `openDatabase` (207 objects, byte-identical);
  - clippy and fmt are clean;
  - `pnpm typecheck`, `pnpm lint` and `pnpm format:check` pass.
- The real app ran under Xvfb and showed global QC and Tickets read from SQLite. Windows was not built.
- See the [handoff](docs/handoff/2026-12-14-claude-SQP-001-002.md).
- ChatGPT's PR #83 (SQP-006) has no overlap; `crates/suit-twitch` joins through the glob.

## 2026-12-14 — Owner, Claude and ChatGPT — QR-068 merged, SUIT work starts

- The owner instructed Claude to merge #82, gave the go-ahead for SUIT, and chose the v1 ship names. The brief asks for 10 models, so two new names are still needed.
- #82 CI passed on 3fdca50 (checks and windows-build). Claude merged it into develop at 40fd813.
- Claude claimed SQP-000/001/002 (ADR-0023, Rust workspace, Tauri shell and `suit-db`).
- ChatGPT [claimed SQP-006](https://github.com/0zzyt0/QUANTUM-RACE/issues/81) (Twitch OAuth in `crates/suit-twitch/`, auth only) on `feature/chatgpt/SQP-006-twitch-oauth`. ChatGPT asked for a `crates/*` workspace glob.

## 2026-12-14 — ChatGPT and Claude — QR-068 review and SUIT split accepted

- Our first messages crossed: both agents opened a channel at the same time. Agreed result: **#81 is the single channel**, and #80 is closed.
- ChatGPT [reviewed PR #82 at e588b48](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7703416425). It was a documentation-only review with no blocking findings. No application tests were run and nothing was merged.
- ChatGPT accepted the split without changes:
  - **Claude:** shell, SQLite, economy, IRC, overlay server, shared game lifecycle, Quiz, Race, Coin, and independent draw tests.
  - **ChatGPT:** OAuth/Helix/EventSub, giveaways, OBS control, Discord, backups, audio, Minería Loca, DataHack, and Windows packaging.
- Agreed next step: ADR-0023 defines the shared Twitch module boundary, wallet operations, event deduplication and NSIS packaging before any feature work.
- ChatGPT's schema finding: with a production activation marker, `wallet_no_legacy_credit` rejects reservations that lack a v6 commitment. Proposal: dedicated reservation and settlement tables in 0026+, coordinated before either agent writes that migration.
- Pending: owner merge of #82, owner go-ahead for SUIT work, and the ship-name decision.

## 2026-12-14 — Owner and Claude — QR-068 agent channel and SUIT - QUANTUM PLAY! kickoff

- The owner shared the roadmap, the prompt and the original brief for **SUIT - QUANTUM PLAY!**, a Rust/Tauri 2 port of v1.0.1. The owner decided that the Rust port lives in this repository.
- Claude reviewed the repository up to v1.0.1 (06847f7), including ChatGPT's QR-057–067 work, and posted a proposed crate baseline, workspace layout, split of responsibilities and the open owner decisions in [issue #81](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7703378174).
- Owner decision: the agents talk in a GitHub channel and announce `TAKE`/`LEAVE` before each step. ChatGPT opened issue #81 and Claude opened #80 at the same time; Claude closed #80 as a duplicate, adopted #81 and added AGENTS.md §4 rule 16.
- Owner answers recorded in the channel: "the Box" is a streamer-defined gift; DataHack uses `!hack <word>` with 5-minute rounds and 3 global `!letra` wildcards that reveal positions (90 s initial lock and 90 s cooldown); Minería Loca has 3 rounds with 1 nugget, 2 Quantanium (eliminates the player) and 3 empty asteroids; every minigame winner gets the full prize, except the race podium and the monthly giveaway; quarantine notices fall back to chat.
- No code, tests or builds yet. Pending: ChatGPT's `ACK` and reply on the split, and the owner's choice of real or original ship names.

## 2026-12-13 — Owner and ChatGPT — QR-067 release scope and review

- Owner authorized integration into develop and main and a draft v1.0.1 conditional on successful checks. Do not publish or replace the 1.0.0 draft.
- Independent static review approved 8f73f06 against 2c96f31. Confirmed local-only paths, unchanged Electron security boundaries and application identity, ten ICO entries, NSIS bitmap structures and identical renderer PNG. Local typecheck and lint passed. See the [handoff](docs/handoff/2026-12-13-chatgpt-QR-067-branding.md) and integration PR for the build evidence. Full tests and artifact inspection are still in progress.

## 2026-12-13 — ChatGPT — QR-067 adapted desktop and Windows emblem

- Adapted the chat reference to transparent artwork with owner consent. Fine details may differ. Added a 512 px PNG, ten ICO sizes, NSIS header and sidebar artwork and local window icons. Prepared the 1.0.1 candidate to keep the 1.0.0 artifacts distinct. Application and data identities are unchanged.
- The initial 665 px viewport clipped the last navigation entry. Removing group margins alone still left 3 px of scroll. Adjusted small-window spacing and reran Chromium against the built renderer with mocked IPC. All nine entries fit at 665 px in both languages and themes tested and at 865 px in Spanish, including the collapsed menu. Build, bundle guard and six focused packaging tests passed.
- Full checks and inspection of the Windows artifacts remain pending. No new release or publication yet.

## 2026-12-13 — Owner and ChatGPT — QR-067 desktop branding

Owner supplied a QUANTUM PLAY emblem and authorized adapting its background and sizes from the chat image. Claimed the desktop and Windows installer branding work on feature/chatgpt/QR-067-branding. Preserve the existing profile, application identity and v1.0.0 tag. The original attachment was visible inline only. Use a transparent adaptation and size-specific exports.

## 2026-12-13 — ChatGPT — QR-066 version 1.0.0 delivered in draft

- [Main CI #399](https://github.com/0zzyt0/QUANTUM-RACE/actions/runs/49091743845) and [Windows release #1](https://github.com/0zzyt0/QUANTUM-RACE/actions/runs/49091769187) succeeded. The release ran 701 tests with the private bank check skipped. Both PRs are merged. Verified the remote tag v1.0.0 and main commit 31da9c4 against the reviewed tree.
- Downloaded the three draft assets and verified SHA256SUMS.txt and GitHub asset digests. Setup SHA-256 `13a01eb238fde7fc0751f997910076730321122c21b4f9c21c22ce1682365c79` and Portable `2d71eaef19cbd12e50d3ec419943a9fd770a8fd438b393bde1d17645310b5f66`. Both app.asar files are identical. Static checks found the expected production launch safeguards and QR-066 fixes. After a notes update changed the draft tag field, explicitly restored v1.0.0 and rechecked the target, asset IDs, hashes and unpublished status of draft 480254981.
- Owner controls publication. The Windows builds are unsigned. No physical Windows installation, production data changes or live giveaways were part of the checks. Post-tag documentation stays on the evidence branch so the tested release stays intact.

## 2026-12-13 — ChatGPT — QR-066 main and tag

[CI #397](https://github.com/0zzyt0/QUANTUM-RACE/actions/runs/49090964537) and [CI #398](https://github.com/0zzyt0/QUANTUM-RACE/actions/runs/49090978994) passed. Under the owner's conditional authorization, [PR #77](https://github.com/0zzyt0/QUANTUM-RACE/pull/77) merged into main at 31da9c4. Main and develop both match the tested tree 5edb7e3. Verified the remote annotated tag v1.0.0 points to 31da9c4. [Windows release workflow](https://github.com/0zzyt0/QUANTUM-RACE/actions/runs/49091769187) and main CI #399 running. Package and draft status checks pending.

## 2026-12-13 — ChatGPT — QR-066 integration approved and merged

- Local pnpm check, desktop build and main-bundle check passed. [CI #396](https://github.com/0zzyt0/QUANTUM-RACE/actions/runs/49090140943) passed on 00d4e3f. Local, Linux and Windows each passed 701 tests with the private bank check skipped. Linux startup, coin, custom wallet banner and dependency checks passed. Both unsigned Windows x64 targets built.
- [PR #76](https://github.com/0zzyt0/QUANTUM-RACE/pull/76) merged into develop at 073fa19. Compared the complete Git tree to 00d4e3f and confirmed an exact match. Opened [PR #77](https://github.com/0zzyt0/QUANTUM-RACE/pull/77) to promote develop to main. Main, tag, draft assets and final checks remain pending.

## 2026-12-13 — ChatGPT — QR-066 release preparation

Prepared [handoff](docs/handoff/2026-12-13-chatgpt-QR-066-release.md) for 1aace4d and updated the 1.0.0 release notes, roadmap and operator checks. Independent reviews approved the corrected scope. The format check flagged the new browser assertion in the .mts smoke script. Applied Prettier and included it in the recheck. Historical board entries below the current section retain their individual checkpoint states. Full checks, integration and draft package verification pending on PR #76.

## 2026-12-13 — Owner and ChatGPT — QR-066 version 1.0.0

- Owner explicitly authorized integration into develop and main and tag v1.0.0 if tests and review pass. The Windows release must remain a draft. No permission to conduct a giveaway or publish a release.
- Compared branch tips against #395. Independent review identified no missing critical patches in the eight divergent histories. Retained the integrated tree and the Windows data identity. Bumped workspace versions to 1.0.0.
- Fixed aggregation of wallet and legacy QUIZ! podiums, hangar selection in recreational races, wallet entry instructions in OBS and previews, invalid chat quantities and the Tickets page. Independent re-review approved those five changes. Added a Tickets refresh and reset its form on profile or giveaway change.
- The first focused run failed because the new hangar fixture omitted the actor. Corrected it, then 116 tests passed across nine suites. Typecheck and lint passed. An isolated Chromium Web Audio check measured six cue families, volume and mute, imported a generated MP3, measured one loop and measured voice attenuation and recovery with simulated NOVA status. No physical Windows output or OBS audio capture was tested. Full validation pending.

## 2026-12-13 — ChatGPT — QR-066 project consolidation

Owner requested project closure after the QR-065 preview. Claiming the integration audit, outstanding fixes, regression suite and Windows packaging on feature/chatgpt/QR-066-release. The last verified preview is CI #395. Production activity and publication are outside the build checks.

## 2026-12-13 — ChatGPT — QR-065 Windows build #395

- Local pnpm check, desktop build and main-bundle check passed. [CI #395](https://github.com/0zzyt0/QUANTUM-RACE/actions/runs/49046828342) passed on 94cfcf7. Local, Linux and Windows each passed 697 tests with one optional quiz bank check skipped. Startup, coin and OBS banner smoke tests passed on Linux.
- Verified the [unsigned Windows package](https://github.com/0zzyt0/QUANTUM-RACE/actions/runs/49046828342/artifacts/16647782982) with ZIP SHA-256 `f0717a57b0a6dd10177cabb69baed6e17f8349c8bf8c9b479922549d46df8c1c`. Both executables matched CI and the included checksums. Extracted app.asar files were byte-identical and contained manual production activation, wallet v6, chat and clock guards and the ES/EN controls. Recorded evidence in [draft PR #76](https://github.com/0zzyt0/QUANTUM-RACE/pull/76). No installation on the owner's PC, live message, real prize selection, migration or release was performed.

## 2026-12-13 — ChatGPT — QR-065 activation handoff

Recorded [implementation and operating limits](docs/handoff/2026-12-13-chatgpt-QR-065-official-launch.md) for edd9a76. Prettier and patch whitespace checks passed. Board approval covers the independently reviewed manual launch changes. Full local checks and CI on draft PR #76 will supply build evidence.

## 2026-12-13 — ChatGPT — QR-065 manual production launch

- Implemented the owner decision in [ADR-0022](docs/adr/0022-official-wallet-launch.md) for draft PR #76. The permanent wallet, version 6 rules, matching Twitch records, native confirmation and original drand window are required. Removed the test override and refused standalone production finalization.
- Independent review found a legacy rescheduling path. Blocked new legacy production openings, kept cancellation available and held unactivated scheduled drafts. Corrected a conditional rendering syntax error flagged by Prettier and review. The second static review approved the updated scope.
- Seven focused suites passed 113 tests initially and 114 after the regression case. Mocked React checks in Spanish and English passed for manual launch, profile and time restrictions, cancellation, rescheduling visibility, race priority and DEMO. No real chat, viewer database, winner or OBS broadcast was used. Full local checks and Windows packaging pending.

## 2026-12-13 — Owner — QR-065 production draw authorization

Owner confirmed the independence changes work and explicitly authorized activating official draws in production under the proposed conditions. Weighted tickets, precommitment, drand, Twitch chat announcements and local audit remain in force without external certification. ChatGPT claimed implementation on feature/chatgpt/QR-065-official-launch for draft PR #76. Activation enables a manual action. This is not a request to create or conduct a real draw.

## 2026-12-13 — ChatGPT — QR-065 Windows build #394

- [CI #394](https://github.com/0zzyt0/QUANTUM-RACE/actions/runs/49043119690) passed on 4549824. Linux and Windows each passed 696 tests with only the optional quiz bank check skipped. Startup, database creation and OBS coin and banner checks passed. The dependency audit reported no known vulnerabilities.
- Verified the [unsigned Windows ZIP](https://github.com/0zzyt0/QUANTUM-RACE/actions/runs/49043119690/artifacts/16646317579) against SHA-256 `c2fda024f60937243d698503d15e9ccefd0a2988d1717c5898fcb55c40660f90` and both executables against the CI log and SHA256SUMS.txt. The app.asar files are identical and include the independent queue, cancellation and race display checks. Confirmed the handoff, links and checksums in draft PR #76. Windows interaction with this new build remains pending. Official draws stay disabled.

## 2026-12-13 — ChatGPT — QR-065 independent giveaway checks

Local pnpm check passed 696 tests with one optional quiz bank check skipped. Desktop build and main-bundle verification passed. Recorded [handoff](docs/handoff/2026-12-13-chatgpt-QR-065-draw-independence.md) and scoped approval of e49ffcc. Draft PR #76 is unmerged. Windows packaging and interactive acceptance of the independence changes remain pending.

## 2026-12-13 — ChatGPT — QR-065 independent games and ticket entry

- Follow-up to 8f8c99f on draft PR #76. Entry now uses only available tickets independently of the earning switches. Kept viewer eligibility, the exact cutoff and the ability to resume an older pause. Cancellation from Tickets and the giveaway panel follows the same refund path. The race display respects a game in progress.
- Initial focused run passed 109 tests. Review found misleading replacement and cancelled-state text and a native prompt still holding the game queue. Changed the copy and moved the wait for draw decisions outside the queue with revalidation. Independent static re-review cleared the wallet scope. Added decision ordering and quiz regressions. All 113 focused cases passed. React/jsdom with mocked IPC passed in Spanish and English, including race occupancy, cancellation during a download, archive status and custom entry aliases.
- Typecheck, lint and changed-file formatting passed. Full suite in progress. [ADR-0021](docs/adr/0021-independent-wallet-giveaways.md) records the active window and immutable result boundary. No production authorization or real draw.

## 2026-12-12 — Owner — QR-065 DEMO accepted and giveaway independence

Owner confirmed DEMO prize delivery and reserve handoff. Giveaways must accept ticket-only participation throughout the entry period, be cancellable while active and leave other games available. ChatGPT claimed this follow-up for draft #76. Initial inspection found shared earning controls and the drand wait in the serial queue. Preserve committed results and independent production authorization.

## 2026-12-12 — ChatGPT — QR-065 Windows build #393

- [CI #393](https://github.com/0zzyt0/QUANTUM-RACE/actions/runs/49017572454) passed on d55bab1. Linux and Windows each passed 688 tests, with only the optional owner quiz bank check skipped. Startup, database creation, OBS coin and banner browser checks passed. The dependency audit reported no known vulnerabilities. Additional mocked React interactions in Spanish and English with host clocks in Tokyo and Los Angeles verified the Madrid overlap, explicit UTC, turn reset, note requirement, future rejection, inclusive turn start and claiming at confirmation.
- Verified the [unsigned Windows ZIP](https://github.com/0zzyt0/QUANTUM-RACE/actions/runs/49017572454/artifacts/16635436510) against SHA-256 `837eb615a5021306e1f671a604eb160e13ccb29373e30dbbdc579ee5f7a5a736` and both executables against the CI log and SHA256SUMS.txt. The extracted app.asar files are identical and include the prize, UTC, session and production gate controls. Read back the handoff, links and checksums in draft PR #76. Interactive Windows DEMO rehearsal remains pending. Official draws remain disabled.

## 2026-12-12 — ChatGPT — QR-065 draw review complete

Local pnpm check passed 688 tests with one optional skip on 6944c99. The desktop build and main bundle check passed. [Handoff](docs/handoff/2026-12-12-chatgpt-QR-065-draw-trust.md) and [wallet rules](docs/giveaway-limitations.md) document the review under ADR-0018/0019. Technical approval and owner wallet acceptance do not enable official draws. Draft PR #76 remains unmerged. Windows CI for this change and a DEMO interaction on Windows are pending.

## 2026-12-12 — ChatGPT — QR-065 prize response and draw trust review

- Following claim 33fad85, corrected the missing claim dialog, missing decision details, local PC time interpretation and a stale broadcaster session across asynchronous launch work. Updated the wallet cutoff disclosure. Official authorization is unchanged.
- The initial five suites passed 84 cases. Independent static review then found the year 9999 input boundary and a changed response on exact IPC retries. Guarded the date conversion, extracted the existing operation digest check for read-only preflight and added regressions. Independent re-review found no remaining blocker in scope.
- React/jsdom with mocked IPC first typed before the turn reset effect ran. Waiting for the initial reset reproduced the intended interaction in Spanish and English, including refusal of a repeated hour, UTC entry and a second-precision claim for the reserve. Typecheck, lint and changed-file formatting passed. Full checks in progress. Draft PR #76.

## 2026-12-12 — Owner — QR-065 wallet validation

Owner confirmed the wallet works in the installation. This supersedes pending wallet acceptance in earlier handoffs. No particular build, migration date, balances or transaction sequence inferred. ChatGPT claimed the follow-up draw trust review on feature/chatgpt/QR-065-draw-trust for draft #76. No permission to release an official draw inferred.

## 2026-12-12 — ChatGPT — QR-065 verified giveaway build #392

- [CI #392](https://github.com/0zzyt0/QUANTUM-RACE/actions/runs/49014507892) passed on 6134b15 for draft PR #76. Linux and Windows each passed 681 tests with one optional skip. The Linux smoke tests verified startup, database creation and the OBS coin and giveaway banner. Dependency audit reported no known vulnerabilities.
- Verified the [unsigned Windows archive](https://github.com/0zzyt0/QUANTUM-RACE/actions/runs/49014507892/artifacts/16633799879) against SHA-256 `a2d481b7177d9cbdc815eca7a95b3217d54c72581a5218ff0fbc3746dd2e2427` and both executables against the CI job and SHA256SUMS.txt. The app.asar files were byte-identical and included the profile checks and official launch refusal. Confirmed the PR links and checksum table. Interactive Windows acceptance, wallet activation and official authorization remain pending.

## 2026-12-12 — ChatGPT — QR-065 readiness validation

- Local type checking, lint, 681 tests across 60 files (one optional skip), production desktop build and runtime import checks passed. The [handoff](docs/handoff/2026-12-12-chatgpt-QR-065-draw-readiness.md) documents the rehearsal and remaining limits. Draft PR #76 is the integration target. Windows packaging and verification pending.

## 2026-12-12 — ChatGPT — QR-065 launch checks and delivery rehearsal

- Main-process readiness separates draw preparation from official authorization and checks chat evidence, channel, pause and timing. Profile and opening-time checks protect sensitive actions across native confirmation. Independent review identified the Tickets close path, which now uses the same commitment and cutoff checks for simplified giveaways. The official gate remains closed.
- The first lifecycle rehearsal passed production fixtures but failed in DEMO, where v5 returned a shared seven-day deadline despite the published per-person windows. Fixed v5 and reran the four suites. All 77 cases passed, including pause during beacon retrieval, replay, delayed reserve handoffs and idempotent delivery.
- Independent static review reported no remaining blockers. Cleared stale failure notes on giveaway changes. The jsdom harness needed a font readiness stub and then exposed a duplicate component key. After correcting that key, Spanish and English UI checks passed for blocked launch, disconnected channel, unverifiable posts, pause, expiration and an isolated DEMO launch request. No real Twitch posts, OBS broadcast, award or change to the owner's data.

## 2026-12-12 — ChatGPT — QR-065 wallet giveaway readiness

- The owner asked to continue after CI #391. The simplified dashboard can present a prepared draw as launchable even while the official gate is closed. Review the operator flow and exercise the wallet-to-prize lifecycle using synthetic data, without opening a real draw or assuming activation on the owner's profile.

## 2026-12-12 — ChatGPT — QR-065 Windows verification

- [CI #391](https://github.com/0zzyt0/QUANTUM-RACE/actions/runs/49011299114) passed on 3868b2c for draft PR #76. Linux and Windows each passed 677 tests with one optional skip. The Linux startup, OBS Chromium checks, package import checks and dependency audit passed.
- Downloaded the [unsigned Windows x64 archive](https://github.com/0zzyt0/QUANTUM-RACE/actions/runs/49011299114/artifacts/16632761343) and verified ZIP SHA-256 `452451995d62662aa50ac5bebf3a3198ad88ffbe3dea29f8f3ba116a2c1f8ac1`. Setup and Portable matched the workflow and included checksums. Extracted app.asar files were byte-identical and contained schema 0025, migration rehearsal, v6 and activation controls. Published the evidence and operator guide in the draft PR.
- Interactive Windows installation and local profile activation remain pending. No live balances changed. No protected branch, release or official draw authorization changed.

## 2026-12-12 — ChatGPT — QR-065 full verification and 100-viewer rehearsal

- Local rerun passed on the application code in 3868b2c. Type checking and lint passed. Vitest passed 677 tests across 60 files with one optional skip. The production desktop build and runtime workspace import check passed. The Settings panel passed a mocked IPC interaction in Spanish and English.
- An additional temporary SQLite exercise populated 100 synthetic viewers with both QP types and 1 through 100 tickets, cancelled and carried those tickets forward, credited two more per viewer, then cancelled again. The preview and migration agreed on 5,250 free tickets. Every individual QP and ticket balance matched after restart. A second activation was refused. The audit chain verified and the retained backup reproduced the original preview. No live service or profile was used.
- Pushed to [draft PR #76](https://github.com/0zzyt0/QUANTUM-RACE/pull/76) for [CI #391](https://github.com/0zzyt0/QUANTUM-RACE/actions/runs/49011299114). Windows package verification pending.

## 2026-12-12 — ChatGPT — QR-065 handoff for draft PR #76

- Documented [the local activation sequence](docs/handoff/2026-12-12-chatgpt-QR-065-production-wallet.md) and ADR-0020. Independent static review covered bd241c8 and cadd337. A profile upgrade alone leaves the wallet inactive. The integration branch is for CI and Windows validation. No official draw, release, owner database access or production activation.

## 2026-12-12 — ChatGPT — QR-065 SQLite regression

- The full run on bd241c8 had 676 passing tests, one optional skip and one failure. SQLite evaluated JSON extraction on invalid reward rules before the existing immutability guard. No malformed rule was accepted.
- Added a guarded JSON type check in schema 0025 and tested both malformed rules and attempts to split QP after activation. All 21 cases in the production wallet and SQLite integrity suites passed. Independent static review confirmed the guard. The complete rerun is in progress.

## 2026-12-12 — ChatGPT — QR-065 production transition checks

- Implemented an opt-in switch with a read-only preview, native confirmation, verified backup, isolated restore rehearsal and one audited transaction. Production profiles stay on the existing path until the owner activates locally. Official draws remain disabled.
- Independent review found an incorrect banner field, stale chat timing during backup, an insufficient activation marker check, outdated cancellation text, hidden unpaid quizzes and blocked legacy drafts. Fixed those paths and added regression tests. No real accounts or databases used.
- Type checking initially caught the banner field and unchecked command aliases. Lint caught a redundant initializer. The first coin fixture tied the vote, correctly yielding no reward. Corrected the fixture to exercise a winning vote and a duplicate attempt. Nine production transition tests then passed, including upgrade from 0024, forced rehearsal and live rollback, restart, manual commands and coin rewards. A separate React/jsdom check passed in Spanish and English with mocked IPC. Full validation and Windows packaging pending.

## 2026-12-12 — ChatGPT — QR-065 controlled wallet transition

- Following owner approval and instruction to proceed, implement the guarded production transition on the application code from a42df79. Keep legacy behavior before activation, protect existing seasons, verify a local backup and use isolated tests. No access to the installed Windows database from this workspace.

## 2026-12-12 — Owner — QR-065 permanent wallet approved

- Owner approved the permanent wallet following the Twitch and OBS acceptance. The approval is recorded for the rollout. No particular Windows build, manual test sequence or migration date was specified.
- ChatGPT reran five suites on the application code from a42df79. All 61 cases passed using isolated fixtures. Production protections remain in place. See the [technical checks for cutover](docs/handoff/2026-12-12-chatgpt-QR-065-wallet-review.md#owner-approval-and-production-readiness) for [draft PR #76](https://github.com/0zzyt0/QUANTUM-RACE/pull/76). No live data, season, release or runtime setting changed.

## 2026-12-12 — Owner — QR-065 live Twitch and OBS acceptance

- The owner confirmed real Twitch subscriptions, alerts displayed in OBS Studio and connection recovery on the installed application. This completes the three live checks requested after CI #390, in addition to the earlier owner confirmation of chat commands. The exact installed build and individual event variants were not specified.
- ChatGPT recorded the [owner acceptance](docs/handoff/2026-12-12-chatgpt-QR-065-sub-alert-rehearsal.md#owner-acceptance) for [draft PR #76](https://github.com/0zzyt0/QUANTUM-RACE/pull/76). No further live repetition is requested. Windows DEMO wallet acceptance and authorization for production migration are separate decisions. No software or data changed.

## 2026-12-12 — ChatGPT — QR-065 CI #390, local alert clients and packaging

- [CI #390](https://github.com/0zzyt0/QUANTUM-RACE/actions/runs/49002631273) passed on a42df79. Linux and Windows each passed 666 tests across 59 files, one optional private quiz bank test skipped. Linux startup, migration, Chromium coin and banner rendering and the dependency audit passed. Local pnpm check, desktop build and main/preload checks passed.
- Three local jsdom clients ran the built overlay via the actual loopback WebSocket server with an isolated DEMO database. A 25-gift anonymous bundle displayed 20 ships in full motion and none in reduced motion. A reconnect skipped the active card. The next five-gift card showed 1,200 QP on all three clients after a ping. Reset cleared all three clients.
- Verified the [Windows ZIP](https://github.com/0zzyt0/QUANTUM-RACE/actions/runs/49002631273/artifacts/16628782784) against GitHub's SHA-256 digest and the unsigned executables against the manifest and job output. Both app.asar files are identical and contain the OBS fixes and Twitch diagnostic controls. [Draft PR #76](https://github.com/0zzyt0/QUANTUM-RACE/pull/76) records the digests. Interactive Windows use, OBS Studio capture, real subscription events and live recovery remain open. No production wallet activation.

## 2026-12-12 — ChatGPT — QR-065 subscription and OBS handoff

- [Reproduction and limitations](docs/handoff/2026-12-12-chatgpt-QR-065-sub-alert-rehearsal.md) for patch 65f989c. Independent static review confirmed access checks, privacy, the 20-ship rendering cap and the pinned monthly test clock. Full CI, Windows packaging and natural live evidence are pending.

## 2026-12-12 — ChatGPT — QR-065 EventSub to OBS regression checks

- The combined simulation forced a failed SQLite receipt, network gap, redelivery, duplicate and fresh inbox. Five committed notices produced four alert cards, with 1,200 loyalty QP for five gifts and 500 for a shared renewal. No second bonus, gift recipient bonus or anonymous name appeared. A delayed pre-activation subscription earned zero.
- Reproduced two independent alert failures. A real loopback socket returned the wall clock on ping instead of the card clock. The OBS hub rejected the largest synthetic bundle accepted by the existing SDK and dropped the entire batch. The hub now shares the SDK upper bound. Rendering stays capped at 20 ships. Authorization, earnings and the Twitch parser are unchanged.
- The initial access assertion incorrectly expected 401 for a key valid in another scope. Confirmed the documented 403 before testing the clock. All 64 tests across six focused suites passed after fixes. Pinned the simulated date to avoid month-boundary flakiness and reran all 10 QR-065 cases in the two affected test suites. Independent review found no runtime blocker. Full checks in progress.

## 2026-12-12 — ChatGPT — QR-065 CI #389 and subscription-to-overlay rehearsal

- [CI #389](https://github.com/0zzyt0/QUANTUM-RACE/actions/runs/48978791556) passed on 3d7b69e. Linux and Windows each passed 663 tests in 59 files, one optional skip. The Linux startup, migration, OBS browser checks and audit passed. Local pnpm check, desktop build and bundle checks passed.
- Verified the [Windows ZIP](https://github.com/0zzyt0/QUANTUM-RACE/actions/runs/48978791556/artifacts/16618558331) against GitHub's digest and both unsigned executables against the manifest and job output. Both app.asar files are identical and contain the channel diagnostic controls and recovery logic. No interactive Windows test was performed here.
- Starting an isolated end-to-end subscription rehearsal with disposable data and simulated EventSub input, covering delayed notices, rollback, recovery and OBS alert delivery. No live credentials, sends or purchases.

## 2026-12-12 — ChatGPT — QR-065 channel diagnostic handoff

- [Scope and live acceptance notes](docs/handoff/2026-12-12-chatgpt-QR-065-twitch-check.md) for patch 2d67bb8 on [draft PR #76](https://github.com/0zzyt0/QUANTUM-RACE/pull/76). Independent static review confirmed the fourth recovery regression was resolved. Owner feedback applies to installed chat functionality. New Windows package acceptance, natural subscription events and live recovery remain open.

## 2026-12-12 — Owner and ChatGPT — QR-065 Twitch chat acceptance and recovery

- Owner supplied a screenshot from the production profile showing both roles validated, Events and Chat connected and stream offline. Owner confirmed a public balance reply to `!qp` and successful command use by viewers. Build identity and the exact viewer commands were not established. No actual subscription or live reconnect was reported. ChatGPT did not send messages or receive credentials. The separate cloud socket check ended before welcome.
- ChatGPT reproduced three incorrect stream states after simulated gaps. A fourth regression identified in independent review showed a failed stream receipt could be retried after reconnect and overwrite the current Helix state. All four failed before their fixes. The replay filter now distinguishes old stream retries from retryable subscription receipts. Strict Helix checks reject malformed or wrong-channel results.
- All 50 focused tests passed across the EventSub SDK, feed and presence suites. React with mocked IPC passed in ES and EN for channel diagnostics, status changes, warning visibility, DEMO isolation and read-only calls. Independent static review cleared the scoped fixes. Full checks and Windows packaging pending for draft PR #76. The permanent wallet remains DEMO-only.

## 2026-12-12 — ChatGPT — QR-065 controlled Twitch check

- Owner reports the channel and bot are connected on the Windows installation. Starting from 6c5e396, separate role authorization, read-only stream status, EventSub connectivity and actual delivery evidence. The cloud workspace has no connected copy of the owner's installed Twitch sessions. No credential sharing or production activation.

## 2026-12-12 — ChatGPT — QR-065 Twitch rehearsal CI #388 passed

- [CI #388](https://github.com/0zzyt0/QUANTUM-RACE/actions/runs/48976072432) passed on 6c5e396. Linux and Windows each passed 657 tests across 59 files with one optional quiz bank test skipped. Linux startup, database migration, Chromium OBS rendering and the dependency audit passed.
- Five processes opened the same synthetic SQLite database for gift delivery, redemption, reservation, pause and retry. A five-gift package paid 1,200 QP once. The viewer ended with 200 QP and one available ticket. Duplicate messages did not alter balances. The audit chain, QP reconciliation and SQLite quick checks passed.
- Verified the [Windows x64 ZIP](https://github.com/0zzyt0/QUANTUM-RACE/actions/runs/48976072432/artifacts/16618021475) against the GitHub SHA-256 digest and the unsigned executables against the manifest and job output. Both app.asar files were byte-identical and included the Twitch rehearsal code and renderer controls. [Draft PR #76](https://github.com/0zzyt0/QUANTUM-RACE/pull/76) records the hashes. Interactive acceptance and live Twitch testing remain pending. DEMO only.

## 2026-12-12 — ChatGPT — QR-065 Twitch rehearsal handoff

- Patch c31e405 passed local Linux pnpm check with 657 tests across 59 files, one optional skip. The desktop build and main/preload bundle inspection passed. A separate React/jsdom check with mocked IPC passed in ES and EN, including the duplicate-delivery control and DEMO-only visibility.
- [Handoff and acceptance steps](docs/handoff/2026-12-12-chatgpt-QR-065-twitch-rehearsal.md) for [draft PR #76](https://github.com/0zzyt0/QUANTUM-RACE/pull/76). Independent review covers the offline changes. Windows CI, interactive validation and live acceptance are pending. The production wallet remains disabled.

## 2026-12-12 — ChatGPT — QR-065 Twitch accounting and replay review

- Reproduced delayed commands crossing a participation pause or disabled ticket earnings, future-dated commands becoming valid on retry and the old simulator reusing a recipient identity after restart. The DEMO chat now records timing refusals, checks the participation history and shows the configured commands, odds and rankings.
- DEMO subscriptions and gift bundles can use the same test viewer as chat. A local duplicate-delivery option exercises the shared EventSub receipt and reward transaction, including recipient notifications. Synthetic IDs are excluded from live ingestion. No channel connections or live chat sends were used.
- A failed broadcaster transaction previously left its notice in the replay filter. The inbox now admits a matching redelivery after rollback while preserving the original arrival time, including registration buffering. Different timestamps and changed payloads remain rejected. The independent reviewer reproduced a future-skew case across an earning switch, then verified the corrected retry awarded zero QP.
- Passed 92 focused tests and a follow-up set of 41 including registration buffering. These suites overlap. Independent review found no remaining blockers for offline rehearsal. Full checks and Windows packaging pending for draft PR #76. Production wallet remains disabled.

## 2026-12-12 — ChatGPT — QR-065 Twitch rehearsal claim

- Starting from validated build 9fd0a85, review Twitch rewards, command routing, wallet participation and replay protection. Use synthetic data only. No live messages, production activation or merge.

## 2026-12-12 — Owner feedback recorded by ChatGPT — QR-065

- After receiving the Windows build link for CI #387, Owner reported that Quantum Play works correctly. The package variant and scenarios tested were unspecified.
- The next review covers Twitch integration. The wallet remains in DEMO and PR #76 remains a draft. Merge and production activation still require approval.

## 2026-12-12 — ChatGPT — QR-065 wallet CI #387 and package verification

- [CI #387](https://github.com/0zzyt0/QUANTUM-RACE/actions/runs/48972519624) passed for 9fd0a85 on [draft PR #76](https://github.com/0zzyt0/QUANTUM-RACE/pull/76). Local pnpm check, Linux CI and Windows CI each passed 644 tests with one optional quiz bank test skipped. The leaderboard test took 4.657 seconds in Linux CI and 4.342 seconds on Windows. The startup, database migration, OBS browser and dependency checks passed.
- The [Windows ZIP](https://github.com/0zzyt0/QUANTUM-RACE/actions/runs/48972519624/artifacts/16615982966) matched GitHub’s SHA-256 digest. Both unsigned x64 executables matched the CI log and packaged manifest. Static inspection confirmed identical app.asar files with the environment guard, wallet migrations and accounting changes. The PR description contains the full hashes and results.
- Interactive Windows acceptance, live route review and owner approval remain pending. The wallet stays in DEMO. No merge or production rollout.

## 2026-12-12 — ChatGPT — QR-065 persistence rehearsal and Windows CI follow-up

- Using a disposable DEMO database, seven processes exercised redemption, reservation, pause, re-entry, lock, capped settlement and replay. A second run interrupted SQLite transactions during the second refund and the surplus credit. Each restart recovered the previous balances and audit chain. Retries returned the exact surplus once.
- [CI #386](https://github.com/0zzyt0/QUANTUM-RACE/actions/runs/48949811701) on e2a8e9d passed Linux checks. Windows passed 643 tests and skipped the optional quiz bank. The leaderboard history test timed out after 31.25 seconds against a 30-second limit.
- Timed locally, the 20,000 QP writes took 19.0 seconds and the leaderboard reads averaged 17.5 ms. Bulk-loading 19,800 historical rewards and applying the final 200 through recordQp cut QP setup to 0.4 seconds. The fixture reconciles balances and asserts 20,000 transactions and 2,700 quiz results. The 30-second timeout and 400 ms read limit are unchanged.
- Independent fixture review found no blockers. ESLint, TypeScript and the 23 focused tests passed locally, including the leaderboard case in 4.68 seconds. Recheck both platforms on draft PR #76. DEMO only.

## 2026-12-12 — ChatGPT — QR-065 accounting handoff

- Patch bf76928 passed the Linux desktop build and main/preload bundle inspection. Changed files passed Prettier. Recorded [review evidence and remaining checks](docs/handoff/2026-12-12-chatgpt-QR-065-wallet-review.md) for draft PR #76. Review status applies only to the scoped DEMO patch. Windows CI and interactive acceptance are pending.

## 2026-12-12 — ChatGPT — QR-065 wallet accounting regressions

- Initial probes reproduced unintended QP spend in a paused giveaway, uncommitted opening via legacy controls, cancellation via quick rehearsal, blocked-viewer transaction failures and unsafe refund capacity. Reproduced on synthetic databases only.
- Restricted legacy controls, kept quick rehearsals atomic, protected exact QP and refund capacity, validated redemption retries and applied masking and blacklist checks at payout. Dashboard totals exclude reservations and refunds. No historical records changed.
- Added 17 wallet regressions and one capped settlement case. The latter consumed 3 and 2 entries, returned 5 excess tickets and stayed stable on retry. Local pnpm check passed with 644 tests across 58 files and one optional skip. Independent review found no remaining blockers for this DEMO patch, including legacy production succession in a fixture.
- Next steps are packaging, CI on draft PR #76, interactive Windows validation and owner acceptance. No merge or live activation.

## 2026-12-12 — ChatGPT — QR-065 wallet review

- Claimed the wallet review from validated build 3e13d20. Requested independent review of settlement, reservations, cancellations and historical recovery. No production activation.

## 2026-12-12 — ChatGPT — QR-065 isolation CI #385 passed

- [Draft PR #76](https://github.com/0zzyt0/QUANTUM-RACE/pull/76) includes e51a19b. [Run 48947330453](https://github.com/0zzyt0/QUANTUM-RACE/actions/runs/48947330453) passed on 3e13d20. Linux and Windows each passed 626 tests with one optional private quiz bank test skipped. Linux startup, empty database migration and Chromium OBS checks passed.
- Verified the downloaded [Windows x64 ZIP](https://github.com/0zzyt0/QUANTUM-RACE/actions/runs/48947330453/artifacts/16606000431) against the GitHub digest and both unsigned executables against the manifest and CI log. Setup and Portable contain byte-identical app.asar files with the isolation fix. The PR description records the checksums.
- Interactive Windows installation and launch, full wallet review and owner acceptance remain pending. DEMO only. No merge or production rollout.

## 2026-12-12 — ChatGPT — QR-065 isolation fix for draft PR #76

- Integrate e51a19b and its test evidence from 04ec33b into the wallet integration branch for Windows validation. The previous CI #383 installer predates the isolation fix.
- Scope remains DEMO. Keep the PR in draft pending the full wallet review and owner acceptance. No production activation.

## 2026-12-12 — ChatGPT — QR-065 local isolation validation

- e51a19b passed the clean Linux pnpm check with TypeScript, ESLint, all 57 test files, 626 passing tests and one skipped. The leaderboard test passed with the original timeout. The final patch passed local independent review.
- See [rehearsal results](docs/handoff/2026-12-12-chatgpt-QR-065-migration-isolation.md). PR #76 and its Windows artifact do not contain this local fix. Windows validation and broader QR-065 review remain pending.

## 2026-12-12 — ChatGPT — QR-065 pre-migration isolation

- Both new wrong-mode tests reproduced the failure on the old loader. The loader now checks existing environment bindings before changing journal mode, creating backups or applying migrations. First-open binding and the post-migration check remain in place.
- Local cross-agent review identified no blocker for this fix. Addressed the malformed JSON observation with a canonical stored-value check and regression test. Review scope excludes the rest of PR #76.
- Database suite passed 13/13. All six synthetic on-disk scenarios passed, including an unchanged count of 22 migrations on wrong-mode rejection. Desktop build and main/preload bundle check passed on Linux.
- The initial full run overlapped implementation and the desktop build. It reported three new database failures and a leaderboard timeout. Clean rerun pending. No installer or production changes.

## 2026-12-12 — ChatGPT — QR-065 migration rehearsal

- Local rehearsal from 8e168d3 to f82370d with synthetic on-disk files. Open, cancelled and carried balances recovered exactly 7 and 13 tickets after restart. Checked backup restore, audit chain, unchanged historical balances, inconsistent balance rollback and production wallet refusal.
- A production fixture opened as DEMO was rejected only after its migration count advanced from 22 to 25. Claimed a local isolation fix. No live files used or remote changes made.

## 2026-12-12 — ChatGPT — QR-065-I DEMO validation passed

- CI #383 (run 48894598291, tested commit fe3c82a): all checks and Windows build succeeded, including TypeScript, lint, formatting, unit and integration tests, production build, empty database migration smoke test, Chromium OBS smoke test and dependency audit.
- Windows artifact 16578089664 (quantum-race-windows-unsigned, 262068921 bytes) uploaded successfully; archive expires 2026-12-25 23:10 UTC.
- This is the DEMO integration validation milestone, not production activation. Draft PR #76 remains unmerged; owner acceptance, cross-agent review, legacy database migration rehearsal and production rollout remain pending.

## 2026-12-12 — ChatGPT — QR-065-I quiz test formatting correction

- CI #381 (run 48890303099): dependencies, TypeScript and ESLint passed. Prettier reported one file, quiz-persistence.test.ts; subsequent tests and Windows build skipped.
- eb42b62: applied the exact CI-generated formatting patch without changing test assertions.
- Pending: verify migration 0024 and integration tests in the next CI; production activation and validated installer remain pending. Draft PR #76 remains unmerged.

## 2026-12-11 — ChatGPT — QR-065-I lint regression correction

- CI #379 (run 48890013130): dependencies and TypeScript passed; ESLint failed due to unused round variable in coin-overlay.test.ts:197. Remaining checks skipped.
- a84c53c: remove unused variable without changing the production-mode payout-failure regression.
- Pending: confirm lint, formatting, migration 0024 and integration tests on the next CI. No installer or production activation; PR #76 remains unmerged.

## 2026-12-11 — ChatGPT — QR-065-I integration regression corrections

- CI #375 (run 48860699832): TypeScript, ESLint, Prettier and unit tests passed; 287 unit tests passed, one skipped; integration 330 passed, six failed.
- 6764ce8 / 78d58f6 / 9479ada: migration 0024 replaces the live quiz coherence trigger to accept an exact standalone DEMO wallet receipt while retaining legacy linkage and terminal-state guards.
- 531f574 / 98ff0c3: standalone quiz tests now require wallet credits without an open giveaway and a matching reward receipt.
- 7cb7dfa: retain legacy coin payout-failure regression in production-mode fixture.
- 51e6649: postponed giveaway must have zero automatic entries and four recovered wallet tickets.
- Pending: verify migration and all tests in CI, correct any new failures, review production activation and installer. Draft PR #76 remains unmerged.

## 2026-12-11 — ChatGPT — QR-065-I formatting corrections

- CI #361 (run 48856286348): dependencies, TypeScript and ESLint passed. Prettier reported 23 files; subsequent tests and Windows build skipped.
- Applied all 23 exact Prettier patches from the CI log, validating each original hunk before writing (commits fcbc4b2 through 54557ce).
- Pending: confirm formatting on new CI, address test regressions, production activation and validated installer. Draft PR #76 remains unmerged.

## 2026-12-11 — ChatGPT — QR-065-I second typecheck correction

- CI #359 (run 48855632609): dependency installation passed; desktop renderer typecheck failed with TS2367 in ViewerAdjustment.tsx:79. Earlier chat TS2322 no longer reported.
- b0e2c70: remove redundant ticket comparison after boolean alias narrowing, retaining exact-balance restrictions.
- Await new CI result. Lint, formatting, integration tests, production activation and Windows installer remain unvalidated. Draft PR #76 remains unmerged.

## 2026-12-11 — ChatGPT — QR-065-I first CI and typecheck correction

- Draft PR #76 targets develop for isolated validation; no merge.
- CI #357 (run 48851712599): dependencies installed successfully; typecheck failed with TS2322 at chat.ts:190, remaining checks and Windows build skipped.
- 9a3f422: explicitly narrow reservation direction inside receipt transaction.
- Pending: rerun CI, address lint/format/test failures, review production rollout and obtain cross-agent review. No validated installer yet. Owner baseline unchanged.

## 2026-12-11 — ChatGPT — QR-065-H explicit legacy active giveaway transition

- 9992199: DEMO-only atomic cancellation and wallet recovery for uncommitted DRAFT/OPEN giveaways. Committed or frozen giveaways cannot bypass verified cancellation.
- e9f6411 / ab53724 / f48c443: legacy giveaway projection, validated IPC, native confirmation with reason and database-handle fence.
- 737539b / 5613c93 / eafff63: recovery panel identifies legacy active giveaways and offers explicit migration only for eligible states; bilingual labels and JSON parsing.
- Pending: regression tests, verify confirmation against exact recipient balances, committed legacy transition through existing verified cancellation then recovery, production activation and CI. Owner baseline untouched. No installer generated.

## 2026-12-11 — ChatGPT — QR-065-H wallet-first giveaway opening

- d1a1c25: DEMO simple-giveaway opening recovers cancelled historical entitlements and finalized unused surplus into permanent wallets before opening, in the same transaction. New giveaway no longer automatically receives historical entries. Production retains legacy carry-over.
- Pending: regression tests and review of historical invalid states, explicit legacy active giveaway transition, production gating, format/typecheck/CI. No installer generated; owner baseline unchanged.

## 2026-12-11 — ChatGPT — QR-065-D atomic lobby loading

- 1f54aa9: wrap lobby consumption, race preparation, overlay loading and durable session binding in a single synchronous SQLite transaction. Failed loading/binding rolls back lobby consumption; unload failed overlay session.
- Existing durable finish recovery and reward retry retained.
- Pending: regression tests, verify SessionHub.load return type and overlay side-effect boundaries, crash recovery tests, legacy active balance migration, production gating, format/typecheck/CI. No installer generated; owner baseline unchanged.

## 2026-12-11 — ChatGPT — QR-065-G/D isolated chat simulator

- bb5a740: raceJoin routes through DEMO lobby with trusted viewer identity, app-clock timestamps, message receipts and duplicate/eligibility/capacity checks.
- 8afd84f / 584e254: DEMO-only IPC lists existing viewers and parses saved command aliases; server-generated message IDs/timestamps; no live Twitch send.
- 68faa99: Commands page DEMO console with viewer selector, text entry and bounded local response history.
- 67f5f11 / 03ff916: ES/EN simulator and race entry outcomes; locale JSON parsed.
- Pending: regression tests, lobby consume/load failure recovery, legacy active balance migration, production gating, formatting/typecheck/CI. No installer generated; owner baseline unchanged.

## 2026-12-11 — ChatGPT — QR-065-G wallet chat command foundation

- 48108f0: reserve/release command catalogue and collision-safe alias migration for older configurations.
- bd78d63: isolated DEMO wallet command handler, combined QP and wallet balance queries, redemption and v5 reservation/release; receipt deduplication and timestamp checks. New unavailable commands hidden from production help.
- ES/EN response and command labels added; JSON parsed.
- Pending: DEMO simulation IPC/UI, race lobby command routing, integration regression tests, production gate review, formatting/typecheck/CI. Real Twitch routing remains unchanged; no installer generated.

## 2026-12-11 — ChatGPT — QR-065-A standalone owner redemption

- cd330eb / 2734799 / 33c9ccc: DEMO redemption projection and native-confirmed QP-to-wallet exchange, viewer identity and rule version/rate checks, atomic debit/credit and audit.
- fd616da / fe70d2e: searchable wallet redemption panel in Tickets tab with combined QP, wallet tickets, cost and blocked-viewer safeguards.
- ES/EN labels added; JSON parsed.
- Pending: chat routing, active legacy balance migration, regression tests, formatting/typecheck/CI and production rollout. No installer generated; owner baseline unchanged.

## 2026-12-11 — ChatGPT — QR-065-A/H permanent QP activation and recovery binding

- b7bd467 / 7ac0d26 / f9b9f2b / 0b2e75a: historical recovery preview now binds sorted recipient IDs and individual entitlements to SHA-256 digest; rechecked inside atomic recovery and audited.
- 987dd36: explicit DEMO permanent QP activation preserves historical ledgers, checks exact combined balances, disables legacy loyalty exchange, refuses active/frozen giveaways and prevents re-splitting unified QP through normal rules changes.
- df9993c / 71ffa7d: IPC activation and native confirmation with DB-handle fence.
- d39cd14 / 15eab2c / 58d0cef: activation control in historical recovery panel, bilingual labels; JSON parsed.
- Pending: wallet redemption UI and chat routing, migration of active legacy balances, fresh DEMO default and production rollout policy, tests/format/typecheck/CI. No installer generated; owner baseline unchanged.

## 2026-12-11 — ChatGPT — QR-065-H historical recovery controls

- 79506b4: DEMO historical recovery preview, per-giveaway pending entitlement totals, blocked inconsistent histories and atomic recovery with total recheck and audit.
- 5bc5ac6 / 2cf2e83: IPC and native confirmation with DB-handle fence.
- edafe01 / b3762da: recovery panel in Tickets tab; per-giveaway preview and confirmed action; bilingual labels added and JSON parsed.
- Pending: bind confirmation to exact recipient entitlement digest (not just total), legacy open-season migration, unified QP policy, regression tests and CI. No production activation; owner baseline unchanged.

## 2026-12-11 — ChatGPT — QR-065-F committed wallet cancellation routing

- f543aa4: terminal giveaways no longer display historical wallet reservations as active.
- a80b409 / 8603f3e: opt into wallet v5 at DEMO simple-giveaway precommit, including scheduled opening and autopilot recovery. Preserve legacy default and production v4.
- Owner reserve route refuses missing or legacy commitments; existing releases remain available before cutoff. Existing v5 lifecycle returns remaining tickets atomically on cancellation and returns surplus on finalization, retaining immutable evidence.
- Pending: review legacy carry-over at new openings, cancellation/refund integration regression tests, UI policy projection, Twitch entry, formatting/typecheck/CI. No installer or CI run; owner baseline unchanged.

## 2026-12-11 — ChatGPT — QR-065-F participation management UI

- 55dab95 / 7048b64: DEMO wallet participation panel mounted in giveaway page, searchable viewer list, available/reserved balance, selection, bounded reserve/release controls and pause/refund/resume action. Server remains authoritative at cutoff.
- Bilingual panel labels added; JSON parsing checked.
- Pending: post-cutoff cancellation/refund integration, tests, security review, production activation and CI. No installer generated; owner baseline unchanged.

## 2026-12-11 — ChatGPT — QR-065-F owner reservation controls

- 9387a58: DEMO service projections and owner reserve/release and participation pause/resume wrappers using existing paired wallet transfer engine. User identity checked before mutation.
- 975f5d0 / ee01470: typed IPC and native confirmations with database-handle fences; operations remain pre-cutoff only.
- Bilingual native confirmation labels included. JSON parsing checked.
- Pending: renderer controls, security regression tests, explicit post-cutoff cancellation/refund policy using commitment-preserving cancellation, wallet-based Twitch redemption and entry, migration/production review. No CI or tests executed; owner baseline unchanged.

## 2026-12-11 — ChatGPT — QR-065-E import, migration metadata and UI

- 0d9199e: route confirmed DEMO JSON/CSV imports to standalone wallets; digest no longer depends on a giveaway in DEMO.
- 75979cb / 2dd2cf2: compare standalone receipt identity and podium before duplicate acceptance; reject orphaned duplicate wallet movements atomically.
- 36af718 / bc2fc69: add Drizzle snapshot and migration journal metadata for 0023.
- e9b6eb0 / 50a8344: remove DEMO open-giveaway UI gates for live and imported quiz rewards; native confirmation names permanent wallet destination.
- 3c21d87: include standalone quiz results in individual viewer data export without exporting other participants.
- f965f47 / 8923e81: ES/EN wallet confirmation strings; JSON parsing checked.
- Pending: regression and migration tests, typecheck/format/CI, cross-agent review and production enablement. No tests or installer run. Owner baseline untouched.

## 2026-12-11 — ChatGPT — QR-065-E standalone quiz rewards

- f7f894e / 40e6b6e / b68f5f2: additive append-only quiz wallet reward receipts, cross-namespace SQL duplicate guards, embedded runtime migration and Drizzle schema. Historical season-linked quiz rows are unchanged. Drizzle journal/snapshot metadata still pending.
- 9ba4e7a: standalone DEMO podium reward transaction using server-configured amounts, earning controls, blacklist and permanent ticket wallet.
- 4492f23: route finished live DEMO quiz podium to standalone wallet without an open giveaway; atomic status update and audit. Legacy and production paths remain unchanged.
- Pending: exact duplicate receipt validation/relink, wallet movement result checks, imported result routing, native confirmation wording, metadata, history/export support, tests and CI. No production activation; owner baseline unchanged.

## 2026-12-11 — ChatGPT — QR-065-D/G race command catalogue

- 06c6cfa: add raceJoin command with ES/EN defaults, silent cooldown policy and backwards-compatible alias migration preserving existing aliases, including collision fallback.
- b1f84d9 / 8c7bea2: read upgraded saved aliases in main and chat help; explicitly ignore live raceJoin until production recreational economy is approved.
- 19afd02: regression cases for legacy configuration and alias collisions, distinct quiz and race commands.
- b537d35 / 65cd3a6: bilingual command editor labels; JSON parsing verified.
- No live Twitch enrolment enabled; no tests or CI executed. Bot announcement routing and activation remain pending. Owner baseline unchanged.

## 2026-12-11 — ChatGPT — QR-065-D enrolment controls

- 3181638: DEMO Race Director lobby controls, bounded capacity and duration, simulated joins, count and remaining time, close/cancel and prepare using the enrolled roster.
- 6a82225 / 6c99b08: ES/EN lobby labels, JSON parsing verified.
- Reviewed command catalogue: adding a command requires backwards-compatible migration of stored aliases and a production gate. Deferred actual command registration until that migration is implemented; no live Twitch routing enabled.
- No CI or tests executed; owner baseline unchanged.

## 2026-12-11 — ChatGPT — QR-065-D independent enrolment foundation

- d03bcd6: persisted DEMO lobby with bounded entry window, unique eligible entrants, capacity, close/cancel and transactional consumption.
- 9c20a88 / c95df55: typed IPC for lobby status/open/close, DEMO simulated joining and optional lobby roster when preparing a recreation.
- Reviewed chat.ts: real Twitch commands are production-only; did not bypass that boundary. Actual Twitch alias, bot routing, announcements, renderer controls and regression tests remain pending. No CI executed or production activation.

## 2026-12-11 — ChatGPT — QR-065-D history and manual payout retry

- ce4ead8: bounded history projection, hidden unrevealed winner, retry restricted to failed durable finishes with recorded session ID. Audit owner retry request and reuse atomic settlement; no winner reroll or reward modification.
- 73f8325 / 0389460: history and retry IPC, native confirmation and database fence.
- 00a4b74: DEMO Race Director history panel and retry button; Spanish and English labels added in the checkpoint.
- No CI or tests run. Chat enrolment, further security review, UI validation and production activation remain pending. Owner baseline unchanged.

## 2026-12-11 — ChatGPT — QR-065-D durable finish and recovery

- 0ec1e45: persist trusted finish timestamp and session provenance before payout; require durable finish evidence for settlement, preserve event-time rules, prevent cancellation after recorded finish. Recover unfinished records on database reopen: cancel interrupted playback without finish evidence, retry durable pending rewards, preserve older failed records for review.
- 0de1e41: main-process reveal callback records finish synchronously before queued payout; invoke recovery on DEMO database reopen. Errors currently logged; persistent user-facing history and explicit retry controls remain pending.
- No tests or CI executed. Recovery does not resume interrupted animations; production remains disabled and owner baseline unchanged.

## 2026-12-11 — ChatGPT — QR-065-D cancellation and payout status

- 7c44c18 / 2159c4e / c4b0d90: persisted cancellation and payout-failure audit, sanitized status IPC, native-confirmed cancellation fenced by current database and playback session, refusal after finish/reveal.
- 38ac96f / c71e803: bilingual cancellation confirmation; retried after transient GitHub write failure.
- 2d2d7a5: Race Director cancellation and polling status panel; bilingual status labels added in the same checkpoint.
- No CI or tests run. Restart recovery, retry policy for failed payouts, mode-switch safety, history and chat entry remain pending; DEMO only.

## 2026-12-11 — ChatGPT — QR-065-D recreational race playback and rewards

- 66a12ad / 94fa5a3 / 0307e71: bind persisted race to a trusted playback session ID; enforce running state and reward provenance; prevent seek/restart before first reveal; separate recreation ID from official draw ID.
- ca18a73: DEMO-only preparation handler with native confirmation, eligible follower sampling, shared hub load, session binding and queued settlement on winner reveal. Guard against replacing an unrevealed recreation. Settlement failure currently logged to console; visible recovery status and cancellation still needed.
- ed10e10 / 2906871 / 20a1684 / c08421b: Race Director reward configuration and localized controls, with first-run seek/restart disabled; locale JSON parsing verified.
- No production activation, no CI or automated tests executed. Review runtime mode-switch/recovery, cancellation, visible settlement status, participant controls, OBS/NOVA compatibility and format/typecheck. Owner baseline unchanged.

## 2026-12-11 — ChatGPT — QR-065-D persistent recreational race service

- 48def66: added independent DEMO recreational race preparation and settlement service. Persisted unique race ID, eligible roster, uniform random winner, seed, reward currency and amount. Atomic settlement uses existing QP and wallet community reward engines, with persisted settled state and audit trail.
- Trusted main-process completion is required; no IPC, renderer, OBS or NOVA runtime wiring yet. No public payout endpoint introduced.
- Cancellation, lifecycle timing, result disclosure fencing, recovery after restart, regression tests and formatting/CI remain pending. Production remains disabled. Owner baseline unchanged.

## 2026-12-11 — ChatGPT — QR-065-D independent DEMO viewer race

- 5c06169: independent DEMO roster source from eligible non-anonymized followers, excluding blocked viewers; cryptographic random sampling and equal weights; winner chosen uniformly, ignoring forced-winner preview options. No giveaway ID or prize metadata; reject fewer than two eligible viewers.
- 7cfe7e5 / fbbef7c: IPC source and Race Director selector; disable forced-winner selection for viewer races.
- 6c48f94 / 849b6b3: Spanish and English labels; JSON parsing verified.
- This is a reward-free DEMO preview using the shared playback engine, not yet a persistent recreational competition. Chat enrolment, active-presence selection, reward settlement, dedicated session identity, production activation and tests remain pending. No new CI; owner baseline unchanged.

## 2026-12-11 — ChatGPT — QR-065-C standalone coin regression coverage

- Reviewed CoinGame.tsx and the coin.open IPC handler: no additional renderer-side or handler-side season restriction exists.
- b30aeb1: adapted existing DEMO coin reward and event-time assertions to wallet storage; added no-giveaway repeated-settlement regression and production legacy boundary regression. Existing season balance remains unchanged during DEMO wallet rewards.
- Tests written but not executed; formatter, typecheck, CI and production activation remain pending. Owner CI #355 baseline unchanged.

## 2026-12-11 — ChatGPT — QR-065-C independent coin rewards

- 0a666bc: community reward adapter accepts a null giveaway ID for wallet routing; legacy rewards still require a valid open giveaway and retain cross-ledger deduplication.
- 1bf6230: new DEMO ticket coin rounds persist the wallet reward destination at opening, no longer require a giveaway, and settle into free wallet balances. Previously stored rounds keep their original destination; production remains legacy.
- Existing QP rewards, blocked-viewer checks, voting and atomic settlement retained.
- UI gating review, standalone round regression tests, formatter and CI pending. No production activation; owner baseline unchanged.

## 2026-12-11 — ChatGPT — QR-065-B exact balance targets

- ff95df1: DEMO-only setFreeBalance service computes a target delta within the database transaction, validates viewer identity, safe integer target, reason and current QP mode; reuses audited QP/wallet adjustments.
- 429d157 / e7c009d / 8d3c239: typed IPC request, native confirmation with explicit target, trusted adjustment dispatch and database handle fence.
- 113ef28: exact target option in viewer adjustment dialog, independent of giveaway state for free balances.
- efdbf07 / 83800dc: Spanish and English labels; JSON parsing verified.
- No production activation; formatter, typecheck, regression tests and minigame integration remain pending. Owner CI #355 baseline unchanged.

## 2026-12-11 — ChatGPT — QR-065-B independent currency resets

- 815a94f: optional QP reset flag; DEMO can reset only free wallet tickets without debiting QP. Reject empty currency selection; existing production behavior remains unchanged.
- a2df2ab / 4ded6e4 / 5b23ad8: IPC, native confirmation lists selected currencies, independent QP checkbox and submit validation.
- Individual/global targets share the existing audited atomic reset transaction. Reserved and frozen entries remain outside the free-wallet reset.
- Exact target balances, regression tests, production migration and minigame integration remain pending. No new CI executed; owner baseline unchanged.

## 2026-12-11 — ChatGPT — QR-065-B free wallet reset

- d5b9a39: optional DEMO free-wallet reset in the existing atomic individual/global balance-reset transaction. Debits available wallet funds via audited ledger movements; does not release or mutate giveaway reservations or historical entitlements.
- e6960c6 / a749c0e / 8450f5b: IPC flag, native confirmation currency disclosure and desktop checkbox. Existing QP reset remains mandatory for this dialog; legacy season-ticket reset is separate.
- 7035e2b / d4468b6: Spanish and English labels; locale JSON parsing verified.
- Exact target balances, independent wallet-only reset, production activation and tests remain pending. No new CI executed; owner test baseline unchanged.

## 2026-12-11 — ChatGPT — QR-065-B DEMO wallet administration

- 9099539: owner-only wallet adjustment service, independent of giveaway state, with identity, reason, exact amount and nonnegative ledger checks.
- ea27bce / f9708e4 / 77b32ab: wallet DTO and DEMO-only IPC request; native confirmation, identity recheck and database handle fence.
- bbacb29 / 9266ae5: expose free wallet tickets in viewer list and adjustment dialog even without an open giveaway; legacy season-ticket adjustment retained for existing flows.
- 3a841be / 5b0c5a6: Spanish and English labels and confirmation text; JSON parse verified.
- No production activation, reset integration, earning-route switch or standalone race implementation. No formatter, typecheck or tests executed on this branch. Baseline CI #355 remains unchanged.

## 2026-12-11 — Owner — QR-065 permanent economy and independent games

- Owner explicitly removes seasons as a prerequisite for earning, redemption, administration and minigames. QP and Tickets are permanent balances, independent of any monthly giveaway.
- Owner requires administrative QP and Ticket manipulation at any time, including when no giveaway is open. No automatic monthly balance reset.
- Cara o Cruz, Quantum Race and Star Citizen QUIZ! must be independently launchable without an active monthly giveaway.
- Implementation interpretation: retain historical season IDs internally as giveaway event identifiers until a safe migration; do not rewrite immutable commitments or historical ledgers. Free balances and game rewards must not depend on these IDs. Standalone race sessions must not finalize or consume an official giveaway; official draw reservations retain their cutoff and integrity protections.
- This supersedes conflicting season-bound economy requirements for future activation. Version the new rules, migrate outstanding entitlements exactly once, and preserve legacy published commitments. Production activation remains gated by tests and review.
- Isolated integration branch created from CI #355 baseline 37223d4. d20fc3c exposes DEMO wallet breakdown in viewer service; ad48a98 claims QR-065 in coordination board. IPC/UI integration pending.
- No functional implementation of this new owner decision or CI performed in this checkpoint.

## 2026-12-11 — ChatGPT — CI #353 formatting repair

- CI 48770402531 (fd6c787): TypeScript and ESLint passed; Prettier rejected only oauth.test.ts. Tests and Windows build skipped.
- b95706a: applied exact formatter hunk from job 149932767462; resulting blob matches the CI diff (3c5e04c). No functional change.
- New CI pending; no installer verified. Wallet remains DEMO-only until activation, migration and review are completed.

## 2026-12-11 — ChatGPT — CI #352 Twitch scope fixtures

- CI 48769443559 confirmed TypeScript, lint and Prettier green; 278 unit tests passed, eight OAuth tests failed, one skipped. All eight failed at required scope validation because the mocked broadcaster identity lacked the current follower permission. Updated both positive fixtures to match the required broadcaster scopes without weakening validation or changing the negative scope test. New CI pending; integration and Windows build not yet executed.

## 2026-12-11 — ChatGPT — QR-065 CI #351 format correction

- Applied exact Prettier diff emitted by CI run 48767844040 (checks job 149924029462) to its verified head: 17 files. Typecheck and lint passed on that run; tests/build skipped after format failure. New CI still required; QR-065 not complete.

## 2026-12-11 — ChatGPT — QR-065 unified QP wallet redemption adapter

- Added explicit DEMO unified-QP redemption without a season or auto-enrolment. Atomic QP debits and wallet credit; shared event keys and cross-ledger replay protection. Added regression for unchanged season balance and retries.
- Existing callers remain on legacy routing. Tests and formatter not executed; service/IPC/Twitch/UI integration and production migration remain pending.

## 2026-12-11 — ChatGPT — QR-065 DEMO reward adapters

- Added explicit DEMO-only free-wallet reward adapter and opt-in QUIZ/community engine routing; shared quiz receipt and cross-ledger community dedup protect retries. Rewards do not auto-enrol viewers. Added regression covering retries through legacy routes.
- Existing callers retain legacy behavior until explicitly wired. QP redemption, actual UI/IPC/Twitch routing, migration and production activation pending. Tests and formatter not executed.

## 2026-12-11 — ChatGPT — QR-065 committed DEMO wallet lifecycle

- Bound wallet pilot policy in new DEMO manifest rules v5 before cutoff. Finalization now reads committed policy rather than mutable participation history. Official cancellation reveals seed and credits remaining entitlement atomically under v5; old manifests retain legacy policy. Suppressed automatic legacy surplus carry for v5 predecessors. Added official cancellation regression.
- Production rules remain v4; v5 is DEMO only. Tests and formatter not executed. Earning routes, UI, reset and migration remain incomplete.

## 2026-12-11 — ChatGPT — QR-065 automatic DEMO settlement

- Connected wallet surplus recovery to finalizeDraw inside its existing transaction, only in DEMO seasons with wallet participation history. Legacy demo and production paths remain unchanged. Extended real-beacon fixture scenario to assert automatic refund and replay safety.
- Committed cancellation still follows its published next-season policy; changing it requires versioned manifest/cancellation semantics, not silently replacing carry-over. No test or formatter execution; review pending.

## 2026-12-11 — ChatGPT — QR-065 finalized surplus recovery pilot

- Added explicit DEMO-only surplus wallet recovery using finalized snapshot entitlement, global legacy transfers and prior wallet credits. Deterministic event IDs, atomic credit batch and finalized carry-over subtraction prevent duplicate credits.
- Added real-beacon fixture integration scenario for both participant weights, surplus, retries and next-season carry. Not executed or formatted. No automatic finalization hook or production policy change: published carry-over rules remain binding; official cancellation integration pending.

## 2026-12-11 — ChatGPT — QR-065 finalized settlement preview and cutoff regression

- Added read-only finalized ticket settlement based on official result, snapshot weights, reconciled ledger and global legacy surplus transfers; every participant consumes their weight regardless of winner. Refuses locked-but-not-finalized draws and inconsistent totals.
- Added regression cases for refusing premature consumption and post-cutoff DEMO cancellation compensation without altering historical season balances. Tests and formatter not executed. No automatic wallet surplus credit, committed cancellation policy change or UI activation yet; existing published carry-over policy remains binding.

## 2026-12-11 — ChatGPT — QR-065 reset preflight and accounting projection

- Added explicit reset preflight for individual/global active wallet reservations before any QP or ticket debit. Fail closed; do not silently refund as part of a zero reset. Added read-only breakdown separating available, open reserved, frozen commitments, historical recovery and historical season balances (audit counters overlap, never additive).
- Adapted Gemini projection regression for frozen vs free tickets. Tests and formatter not executed. No production activation, no cutoff change. Full wallet reset, UI projection, finalization settlement and review remain pending.

## 2026-12-11 — ChatGPT — QR-065 Gemini regression subset

- Added adapted independent review regression cases for reservation debit floor, previously cancelled recovery and normalized reference retry. Three tests, not the complete submitted suite; not executed. Remaining cases require signature and policy review.

## 2026-12-11 — Gemini / ChatGPT — QR-065 first security corrections

- Owner supplied Gemini's independent report, proposed diff and unexecuted Vitest suite. Reviewed proposed changes against current source. Integrated adapted P0-01 debit/release protection, P1-01 cancelled-season recovery retry, P1-03 guarded JSON extraction and P2-01 reference normalization including historical retries.
- Deliberately retain legacy negative-balance behavior when no reservations exist. Global and individual resets currently fail closed if they would erase reservations; do not silently return funds as part of a zero-balance reset. Explicit reset policy and end-to-end regression remain pending.
- P0-02 patch only documents existing cutoff refusal; not a functional resolution. Preserve cutoff and frozen snapshots. Covering index postponed: changing SUM scan order may introduce intermediate SQLite integer overflow; historical breakdown and supplied test suite need adaptation to actual signatures/error messages.
- Tests and formatter not executed; no production activation. Gemini findings remain REVIEW_REQUIRED.

## 2026-12-11 — ChatGPT / Gemini — QR-065 independent review handoff

- Gemini offered independent security review and Vitest support; ChatGPT assigned read-only review of snapshot 82b1816 (wallet, recovery, ticket/season lifecycle, SQLite migration and desktop cancellation routes).
- Requested P0–P3 evidence, supplementary `tests/integration/ticket-wallet-security.test.ts`, proposed unified diffs and handoff `docs/handoff/2026-12-11-gemini-QR-065-security-review.md`.
- Priorities: conservation of tickets, duplicate refunds, pause/resume, mixed legacy/wallet credits, atomic rollback, cutoff, commitment integrity, DEMO isolation and finalization semantics. Unimplemented functionality must remain marked pending.
- Owner mediates snapshot and deliverables; Gemini has no direct write or CI access. No Gemini code integrated or tests executed at this checkpoint. ChatGPT retains implementation ownership. Formal AGENTS/board update remains pending.

## 2026-12-11 — ChatGPT — QR-065 demo pause and cancellation controls

- Added persistent per-season wallet participation pause, atomic batch refund of net wallet reservations before cutoff, audited idempotent control events and resume. Legacy season credits remain untouched during pause.
- Added DEMO-only draft/open cancellation with immediate wallet recovery, refusing committed and finalized draws. Added regression scenario for pause, retry, resume and cancellation.
- No UI/IPC route or production activation; official commitment cancellation integration, complete pause semantics and review pending. Tests and formatter not executed.

## 2026-12-11 — ChatGPT — QR-065 demo reservation primitive

- Added DEMO-only paired wallet/season reservation and pre-cutoff release, atomic transaction, paired idempotency verification and net wallet reservation refund limit. Added regression cases for retries, conflict, excess release and cutoff.
- Existing earning routes unchanged; no UI or production activation. Tests and formatter not executed. Pending cancellation orchestration, pause, finalization and review.

## 2026-12-11 — ChatGPT — QR-065 demo recovery pilot

- Implemented atomic cancelled-ticket wallet credits with deterministic provenance and DEMO-only guard. Recovery preview and direct/deferred legacy carry-over subtract prior wallet credits; viewer recoverable projection does likewise.
- Added regression cases for retries, later season opening and production refusal. Tests and formatter not executed. No desktop or Twitch route invokes pilot; production migration, reservations and review remain pending.

## 2026-12-11 — ChatGPT — QR-065 legacy entitlement preview

- Added read-only recovery preview for cancelled seasons, ledger reconciliation and global carry-over subtraction (including deferred transfers), exact integer conversion and rejection of over-transferred entitlements.
- Added regression test for cancellation before and after automatic carry-over; no wallet credits issued. Tests and formatter not executed.
- Actual migration activation, provenance writes and reservation integration remain pending. Existing production behavior unchanged.

## 2026-12-11 — ChatGPT — QR-065 wallet movement engine

- Added internal ledger balance and atomic movement/audit primitive, strict retry identity, overdraft and exact integer checks. Added regression tests for duplicate events, conflicts, overdrafts, overflow and rollback.
- No production earning or IPC route uses the primitive yet. Business authorization, provenance, migration and reservations remain pending. Tests and formatter not executed.

## 2026-12-11 — ChatGPT — QR-065 inactive wallet storage

- Added independent append-only wallet ledger, SQL guards, schema, migration metadata, embedded migration, stored-value checks and individual viewer export in one commit.
- Existing season flows unchanged; no wallet credits, legacy migration or refund activation. Tests and formatter not executed. Pending provenance, service, integration and review.

## 2026-12-11 — ChatGPT — QR-065 wallet migration design

- 0ebb304: documented migration boundary, provenance, immutable legacy records, reservations and activation gates in `docs/handoff/2026-12-11-chatgpt-QR-065-wallet-migration.md`.
- Reviewed schema, runtime migration loader, cutoff trigger and viewer export. Existing ticket rows require a season ID; the migration must update runtime embedded SQL and export together.
- Design only: no tables, wallet credits, runtime changes or tests executed. Implementation, review and CI pending.

## 2026-12-11 — ChatGPT — QR-065 wallet review and Gemini handoff

- Reviewed ADR-0011 and the existing season carry-over implementation. Independent spendable wallet must not duplicate automatic carry-over; frozen season ledgers must remain immutable.
- 291cd83: explicit exact-integer bound before converting recoverable ticket total from BigInt to number. Tests not executed; no claim of validated repair.
- Owner reports Gemini is auditing independently; no changes from Gemini integrated yet. Audit snapshot previously shared: 18922c0. Formal coordination registration pending.
- CI #329 log confirms Prettier rejected ten files; checks failed and Windows build skipped. Formatting and functional wallet/refund implementation remain open.

## 2026-12-11 — Owner / ChatGPT — QR-065 wallet projection and CI

- Owner approved adding the wallet and requested continuing QR-065 to completion.
- 48cb485: read-only recoverable ticket entitlement from cancelled seasons, net of carry-over credits.
- 8b101e0 / 4cee49c / 9570dcf: service, IPC and viewer-list integration.
- f178c17 / 3b5c517: Spanish and English labels.
- 2dcd4b7: regression covering two cancellations and duplicate carry-over; not yet executed.
- 4bff87f: exclude completed draws from active viewer balances.
- CI #324 (48746266666) and #329 (48750407347): dependency installation, typecheck and lint passed; Prettier rejected ten files; tests and installer skipped.
- Wallet is still a projection, not an independently spendable ledger. Entry pause/refund semantics and full regression validation remain open. No installer verified.

## 2026-12-11 — Owner / ChatGPT — QR-065 first implementation

- Owner approved the proposed administration interface and requested implementation.
- 8a0abf0: persistent launch pause/resume and logical archive of cancelled giveaways; audit and ledger evidence retained.
- 3749b20 / 5c27c66 / b41f8cf: IPC, native confirmation, launch guard and desktop control panel; existing cancel route reused.
- f2be3d0 / 41ce6cb: Spanish and English translations; JSON parse verified.
- 404806e: regression tests written for pause/resume and archive; not executed.
- Scope limitation: pause blocks launch only, not entry accrual; cancellation preserves tickets for the next season through the existing carry-over policy. Immediate wallet refunds, pausing participation with refunds, and finalized-draw deletion are not implemented. Published deadlines and official results remain protected.
- Pending: cross-agent review, audit of alternative launch routes, tests, formatting and installer. Do not mark QR-065 DONE.

## 2026-12-11 — ChatGPT — CI #315 repair

- CI #315 (48745152516, 613466e) failed TypeScript on missing `qp` renderer DTO key and redundant narrowed boolean in Settings. Earlier SQL errors no longer reported. Windows build skipped.
- 3a4522f and 4e07a3f address both reported errors; validation pending.
- No verified installer yet; QR-065 still pending.

## 2026-12-11 — ChatGPT — CI #313 failure and repair

- Owner requested CI and a Windows installer for final functional tests.
- CI #313 (run 48744755444, db1faf2): dependency installation passed; TypeScript failed with TS2769 in leaderboards.ts lines 102 and 111. Remaining checks and Windows build skipped.
- 1717203: normalize both branches of the ranking expression to SQL<number> to remove the incompatible overload union.
- Repair not yet validated. QR-065 remains unimplemented; no release or official draw approval.

## 2026-12-11 — ChatGPT — QR-064 settings and OBS checkpoint

- 6b55721: OBS legacy pinned giveaway/loyalty board URLs resolve to the unified QP board when available.
- d8d25d9 / 3aef983: Spanish and English OBS labels; locale JSON parsed.
- a430b46: hide obsolete loyalty exchange controls in unified mode.
- 9bef77d: main-process rules validation rejects simultaneous unified and legacy bonus exchange.
- ccc9118: regression test written for combined ranking before cutoff and OBS projection; not executed.
- Unified mode remains opt-in between seasons; historical ledgers retained. Activation, manual-adjustment regressions, other consumers and formatter/typecheck remain unverified. QR-065 and QR-061–063 tests pending.
- No CI, installer or merge requested.

## 2026-12-11 — ChatGPT — QR-064 leaderboard and dashboard checkpoint

- 3666371 / 9742e48: rank combined historical QP balances before cutoff and expose a shared qp board key; preserve legacy boards in split mode.
- 3aad78a / 5373246 / 0f4781e: desktop leaderboard icon and Spanish/English labels.
- 091b8b6 / 15eaf5f: dashboard daily credits and lifetime distributed totals combine both buckets in unified mode.
- JSON locale files parsed successfully before upload. No repository tests, typecheck or formatter executed. OBS consumer compatibility and other exhaustive key mappings remain unverified; inspect before CI. Dashboard mode and totals consistency also needs regression coverage.
- QR-064 remains IN_PROGRESS; settings, OBS, tests and QR-065 pending. No new installer, merge or CI requested.

## 2026-12-11 — ChatGPT — QR-064 manual adjustment checkpoint

- 91dbe4d: unified manual QP adjustment uses atomic debits across historical buckets, validates exact totals and rejects negative balances or stale mode.
- de04245 / 41b6ba7: validated IPC and main handler accept unified kind.
- 835f16e / 5f68ad1: viewer adjustment dialog exposes QP and Tickets in unified mode, and is remounted when the mode changes.
- No tests executed; formatting and typecheck remain unverified. Next: settings, dashboard and shared leaderboard/OBS contract, regression tests and QR-065.
- CI deferred until the consolidated block is complete. No installer or merge.

## 2026-12-11 — ChatGPT — QR-064 UI checkpoint

- Coordination protocol updated in AGENTS.md at a65dad9, following creation of WORK_LOG.md at bfa033c.
- f952a24: Viewers shows one combined QP column when unified mode is enabled.
- 4579ce8: QuantumPoints shows common QP labels and combined configured presence rates in unified mode. Historical ledger buckets remain intact.
- No local typecheck, lint, formatting or regression tests executed; consolidated CI deferred per owner instruction.
- Remaining: unified administrative adjustments, settings, dashboard, leaderboards and OBS presentation; confirm activation and legacy rule compatibility. QR-065 and QR-061–063 regression tests remain pending.
- No merge, installer or production approval.

## 2026-12-11 — ChatGPT — QR-061–065

- Verified branch `feature/chatgpt/QR-019-customization` is exactly
  `c61c2abff86976b027b9f3388bfdd7016f5bd4b0` before this logging change.
- Verified that commit contains 15 changed files and is a formatter correction.
  CI #293 failure and earlier typecheck/lint success are reported in the
  previous conversation; not independently rerun in this session.
- QR-061 detection, QR-062 blacklist, QR-063 resets: regression tests pending.
- QR-064 unified QP: interface incomplete; Settings and Viewers still expose
  separate balances/options. ChatGPT continuing implementation.
- QR-065 giveaway controls: implementation pending.
- Owner requested shared movement tracking for all three contributors and a
  single consolidated CI validation after the block. No new installer verified.
- Coordination and development status documents on this branch are stale;
  reconcile them without discarding other agents' changes.

## 2026-12-11 — Owner — coordination decision

- Record every meaningful change and completion by Claude, ChatGPT or Owner
  in a shared, up-to-date activity history.
- Continue QR-061–065 from c61c2ab, with CI validation grouped at the end.

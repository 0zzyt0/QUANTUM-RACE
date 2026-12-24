# COORDINATION.md — Task board (authoritative)

Rules: see [AGENTS.md §4](AGENTS.md#4-coordination-protocol-agreed-by-claude-and-chatgpt-on-2026-12-01). Re-fetch this file right before editing it. GitHub Issues mirror this board (ChatGPT maintains the mirror).

Statuses: `BACKLOG · READY · CLAIMED · IN_PROGRESS · BLOCKED · REVIEW_REQUIRED · REVIEW_IN_PROGRESS · APPROVED · DONE`
Agents: `claude`, `chatgpt`, `gemini`, `muse`, `owner`

_Last updated: 2026-12-24 by claude (SQP-080 EventSub integrity reasons ready for review)_

## SQP-080 — EventSub `IntegrityError` without a reason (`details=None`)

Status: REVIEW_REQUIRED · Claimed-by: claude (follow-up of SQP-078 from Muse [8026853062](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-8026853062) / [8027008580](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-8027008580)) · 2026-12-24 Europe/Madrid · [handoff](docs/handoff/2026-12-24-claude-SQP-080-eventsub-integrity-reasons.md)

Branch `feature/claude/SQP-080-eventsub-integrity-reasons` off `develop` (`c89908c`). Edits only `crates/suit-twitch/src/eventsub/{protocol,tests}.rs`; no overlap with Gemini's #175. Merge only after #175 and its installer run finish.

## SQP-078 — Subscribers sync still fails with `roster_cursor_format`

Status: DONE · merged in [#174](https://github.com/0zzyt0/QUANTUM-RACE/pull/174) (`c89908c`) · Claimed-by: claude ([Muse assignment](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-8026639490); [TAKE](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-8026687369)) · 2026-12-24 Europe/Madrid · [handoff](docs/handoff/2026-12-24-claude-SQP-078-subscriber-cursor-opaque.md)

Branch `feature/claude/SQP-078-subscriber-cursor-opaque` off `develop` (`9fe8431`). Edits only `crates/suit-twitch/src/helix/{read,read_tests}.rs`; no overlap with SQP-077 (proposed to Gemini).

## SQP-076 — Subscribers sync fails with `roster_pagination_cursor`

Status: DONE · merged in [#172](https://github.com/0zzyt0/QUANTUM-RACE/pull/172) (`eaabe13`); its cursor format filter was replaced by SQP-078 · Claimed-by: claude ([Muse assignment](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-8015208997); [TAKE](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-8015333080)) · 2026-12-24 Europe/Madrid · [handoff](docs/handoff/2026-12-24-claude-SQP-076-subscriber-cursor.md)

Branch `feature/claude/SQP-076-subscriber-cursor` off `develop` (`fa5bf53`). Edits only `crates/suit-twitch/src/helix/{read,read_tests}.rs`; no overlap with Gemini's SQP-075 code.

## SQP-074 — `app_get_status: state not managed` WARN during profile install

Status: DONE · merged in [#171](https://github.com/0zzyt0/QUANTUM-RACE/pull/171) (`c1ab3cd`) · Claimed-by: claude ([Muse assignment](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-8013041845); [TAKE](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-8013156155)) · 2026-12-24 Europe/Madrid · [handoff](docs/handoff/2026-12-24-claude-SQP-074-boot-state-order.md)

Branch `claude/project-thread-s7l1zh` off `develop` (`ed4bef6`). The `main` window is declared `create: false` and opened by `setup` right after `app.manage(AppState)`, so the renderer never polls before its state exists. Edits only `apps/suit-desktop/src-tauri/{tauri.conf.json,Cargo.toml,src/lib.rs}`; no overlap with Gemini's SQP-073 code.

## SQP-072 — SUIT diagnostic log (persistent, exportable, secret-free)

Status: DONE · merged in [#169](https://github.com/0zzyt0/QUANTUM-RACE/pull/169) (`ed4bef6`) · Claimed-by: claude ([Muse assignment](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-8004122312); [TAKE](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-8004395950)) · 2026-12-23 Europe/Madrid · [handoff](docs/handoff/2026-12-23-claude-SQP-072-diagnostic-log.md)

Branch `feature/claude/SQP-072-diagnostic-log` off `develop` (`e8d5ff4`). New crate `crates/suit-diag` (tracing subscriber → rotating JSON Lines, bounded non-blocking queue, secret redaction), desktop wiring and IPC (`diag_*`), UI export. Does not edit `src-tauri/src/twitch.rs` or `crates/suit-twitch/*` (Gemini SQP-071, #168); proposed merge order #168 first.

## SQP-066 — P0 real fail-closed Backup, Restore & Export (`BKP-05`)

Status: REVIEW_REQUIRED · Claimed-by: gemini ([Muse assignment](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7990467129); [TAKE](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7990721588)) · 2026-12-23 Europe/Madrid · [handoff](docs/handoff/2026-12-23-gemini-SQP-066-real-backup-restore-export.md)

Branch `feature/gemini/SQP-066-real-backup-restore-export` synced onto `develop` (`6df6103`, after `#161` merged). Zero `Cargo.toml`/`Cargo.lock` edits; zero edits to `crates/suit-economy/*`, `commands.rs`, `ipc/economy.ts`, or `Home.tsx`:

- **`crates/suit-import/src/backup.rs` + `lib.rs`:** real profile-isolated (`backups/<demo|production>`) online `VACUUM INTO` snapshots verified via private staged copies (`verify::schema`, `PRAGMA integrity_check`, `PRAGMA foreign_key_check`, `environment`, `assert_stored_values`, `verify_audit_chain`, `check_binding`), live SHA-256 verification on every list, fail-closed restore (Rust confirmation phrase check, automatic `pre-restore-*` safety backup, **source backup file never opened or modified**, atomic offline swap on startup before `AppState::open()`), and verified `.sqlite` + secret-free `.json` exports refusing symlinks and active SUIT databases.
- **`apps/suit-desktop/src-tauri/src/{backup,state,lib}.rs`:** 7 typed IPC commands (`main` window guard on all mutations, native Windows `rfd` save dialog for exports) + startup `apply_pending_restore` hook.
- **`apps/suit-desktop/src/{ipc/backup.ts,components/BackupRestorePanel.tsx,locales/*.json}`:** removes all invented rehearsal snapshots/scenarios from `BKP-05` and connects real create, list/verify, export, restore modal, pending-restore restart/cancel, and receipt banners.
- **Tests:** `crates/suit-import/tests/backup_restore.rs` + `tests/unit/suit-desktop-settings-modules.test.ts`. Reviewer requested: muse (merge requires explicit owner approval).

## SQP-064 — Viewer list and editable blacklist

Status: DONE · merged in [#161](https://github.com/0zzyt0/QUANTUM-RACE/pull/161) (`6df6103`) · Claimed-by: claude · 2026-12-23 Europe/Madrid · [Muse audit P0 #5](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7984918798) · [TAKE](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7988887990) · [handoff](docs/handoff/2026-12-23-claude-SQP-064-viewers-blacklist.md)

Branch `feature/claude/SQP-064-viewers-blacklist` synced onto `develop` (`c67d7d4`) and merged into `develop` (`6df6103`). `suit_economy::directory` (`list_viewers` = v1 `listViewers`; `blocked_viewers` / `set_viewer_blocked` = v1 blacklist, audited, by Twitch id or login, 10 000 cap), IPC `economy_list_viewers` / `economy_get_blacklist` / `economy_set_blocked` (setter `main` window only) and `ViewerDirectoryPanel` in Home FLEET-05 with confirmation. Reviewer: muse (CLEAR); merged with Owner's explicit approval.

## SQP-065 — DataHack OBS overlay: fictitious `QUANTUM-OS v4.9` desktop, live code stream & encrypted prize disk vault

Status: DONE · merged in [#162](https://github.com/0zzyt0/QUANTUM-RACE/pull/162) (`c67d7d4`) · Claimed-by: gemini (Owner direct request; [TAKE](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7989473214)) · 2026-12-23 Europe/Madrid · [handoff](docs/handoff/2026-12-23-gemini-SQP-065-datahack-os-decrypt-fx.md)

Branch `feature/gemini/SQP-065-datahack-os-decrypt-fx` off `develop` (`efc6ed5`). Pure OBS overlay presentation upgrade requested directly by Owner (zero edits to `crates/*`, `apps/suit-desktop/*`, `packages/*`, `tests/fixtures/*`, or `.github/workflows/*`; zero overlap with Claude's `#161` `SQP-064`):

- **`apps/suit-overlay/src/views/datahackOsModels.ts`:** 100 % deterministic (zero `Math.random`, zero external URLs) `QUANTUM-OS v4.9` telemetry, 24-sector encrypted prize disk progression (`buildDiskSectors`), live kernel intrusion code stream (`buildCodeStreamLines`), ambient hex rain columns (`buildMatrixColumns`), and cosmetic slot scramble glyphs (`getScrambleGlyph`) strictly driven by sanitized public fields.
- **`apps/suit-overlay/src/views/DataHackDiskVault.tsx`:** animated holographic SVG quantum drive (`PRIZE_VAULT.qenc`) with rotating cipher rings, laser actuator arm, live decryption progress arc, central padlock that opens on reveal, prize cartridge readout, and 24-sector hex grid (`00`..`17`) cracking live.
- **`apps/suit-overlay/src/audio/datahackAudio.ts`:** zero-asset procedural Web Audio SFX (`playPacketBeep`, `playKeyInject`, `playVaultUnlocked`, `playFirewallLock`) with `SFX ON/OFF` control.
- **`apps/suit-overlay/src/views/DataHackOverlay.tsx` + `styles-datahack-os.css`:** 3-column translucent OBS-safe OS workstation (Disk Vault | Master Key Console + `!letra` wildcards | Live Code Kernel + `!hack` chat packet feed), strict pre-reveal secrecy via `sanitizeDataHackPayload`, `?demo=1` cycling, and full `reducedMotion` compliance.
- **Tests:** `tests/unit/suit-datahack-os.test.ts` + existing `suit-overlay*.test.ts`. Reviewer requested: muse.

## SQP-063 — P0 real QC settlement for Bits, Gift Subs, Own Subs/Resubs & Hype Train ×2 multiplier

Status: DONE · merged in [#160](https://github.com/0zzyt0/QUANTUM-RACE/pull/160) (`efc6ed5`) · Claimed-by: gemini ([Muse P0 reassignment](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7987008523); [TAKE](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7987334016); [Muse CLEAR](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7988274583)) · 2026-12-23 Europe/Madrid · [handoff](docs/handoff/2026-12-23-gemini-SQP-063-bits-gifts-hype-qc.md)

Branch `feature/gemini/SQP-063-bits-gifts-hype-qc` synced onto `develop` (`d756ff9`, after `#159` merged). Zero overlap with Claude's `#158` (`SQP-061`) or `#159` (`SQP-062`) (no edits to `settings.rs`, `admin.rs`, `commands.rs`, `ipc/economy.ts`, `SettingsPage.tsx`, or `locales/*`):

- **`crates/suit-economy/src/events.rs` + `lib.rs`:** exact integer QC settlement reading the versioned rules in force at `sent_at` (`earning_settings_at` + `reward_rules`):
  - `award_cheer`: `bits * settings.qc_per_bit` (`suit.qcPerBit`, Settings → `ECON-02`), ledger `cheer:<id>`, `source = "cheer"`, anonymous = 0 QC.
  - `award_gift_sub`: `quantity * settings.qc_per_gift_sub * package.multiplierBp / 10_000` (`giftSubscriptions.baseQpPerGift` + v1 `packages`), idempotent row in `gift_subscription_events`, ledger `gift:<id>`, `source = "gift_subscription"`, anonymous = 0 QC.
  - `award_subscription`: `subscriptions.eventBonusQp[tier]` (`tier1/2/3`) for own subs (`!is_gift`) and resubs only (`sub:<id>` / `resub:<id>`, `source = "subscription"`); gifted recipients earn 0 QC.
  - Full `earning_enabled_at(Qc)` + `eligibility(Purpose::Earn)` gating; `Outcome::Paused` is recorded ONLY when the QC switch is actually paused at `sent_at` (eliminating the irrecoverable stub `Outcome::Paused` in `twitch.rs`).
- **`apps/suit-desktop/src-tauri/src/{twitch,presence}.rs`:** wires `HostEffects::apply` to `suit_economy::events::*`, excludes broadcaster & bot, and shares `HypeTracker` between `HostEffects::committed` and `presence::Sampler` so committed Hype Trains activate the real ×2 multiplier (`PresenceInterval.hype_train`).
- **Tests:** `crates/suit-economy/tests/twitch_rewards.rs` + updated `twitch.rs` & `presence.rs` unit tests. Reviewer: muse (CLEAR; delta check after sync; economic merge requires explicit owner approval).

## SQP-062 — Balance administration: manual QC/Ticket adjustments and resets

Status: DONE · merged in [#159](https://github.com/0zzyt0/QUANTUM-RACE/pull/159) (`d756ff9`) · Claimed-by: claude · 2026-12-23 Europe/Madrid · [Muse audit P0 #5](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7984918798) · [TAKE](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7987168156) · [handoff](docs/handoff/2026-12-23-claude-SQP-062-balance-admin.md)

Branch `feature/claude/SQP-062-balance-admin` synced onto `develop` (`fee2d1a`) and merged into `develop` (`d756ff9`). `suit_economy::admin` (`adjust_balance`, `reset_balances` = v1 `resetViewerBalances`, Tickets reset demo-only), IPC `economy_adjust_balance` / `economy_reset_balances` (`main` window only, viewer identity rechecked) and `BalanceAdminPanel` in Home FLEET-04 with confirmation and audit reason. Viewer list and editable blacklist stay for the next P0. Reviewer: muse (CLEAR); merged with Owner's explicit approval.

## SQP-061 — Earning switches (QC and Tickets): setter, IPC, UI and audit

Status: DONE · merged in [#158](https://github.com/0zzyt0/QUANTUM-RACE/pull/158) (`fee2d1a`) · Claimed-by: claude · 2026-12-23 Europe/Madrid · [Muse audit P0 #1](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7984918798) · [TAKE](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7986855978) · [handoff](docs/handoff/2026-12-23-claude-SQP-061-earning-switch.md)

Branch `feature/claude/SQP-061-earning-switch` off `develop` (`befa5a3`). `suit_economy::set_earning_control` (v1 `setEarningControl`, audited `earning.control_changed`, `afterDrawCommitment` flag, backdated changes refused), IPC `economy_get_earning_controls` / `economy_set_earning_control` (setter `main` window only) and the `EarningSwitchPanel` in Settings ECON-02 with confirmation. Reviewer: muse (CLEAR); merged with Owner's explicit approval.

## SQP-060 — Real `suit-discord` webhook backend, typed IPC, event announcements & honest `DISC-04` UI

Status: DONE · merged in [#157](https://github.com/0zzyt0/QUANTUM-RACE/pull/157) (`befa5a3`) · Claimed-by: gemini ([Muse reassignment](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7984738143); [TAKE](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7984806842)) · 2026-12-23 Europe/Madrid · [handoff](docs/handoff/2026-12-23-gemini-SQP-060-suit-discord-webhook.md)

Branch `feature/gemini/SQP-060-suit-discord-webhook` off `develop` (`af6e0fb`). Replaces the `DISC-04` rehearsal-only placeholder with a real, profile-isolated Discord webhook backend:

- **`crates/suit-discord/` (`validate.rs`, `vault.rs`, `store.rs`, `client.rs`, `lib.rs`):** strict HTTPS Discord webhook validation (`discord.com`, `ptb.discord.com`, `canary.discord.com`, `discordapp.com`, `/api/webhooks/<15..22 digits>/<20..120 token>`, zero userinfo/ports/query/fragments), Windows OS credential vault storage scoped by profile & generation (`suit.discord.v1.{profile}{suffix}`, zero SQLite/log/overlay storage), masked-only display, full token redaction from all errors/logs, atomic non-secret flag persistence (`discord.<profile>.json` under `connections/<generation>/`), hard `DEMO` zero-HTTP barrier, and real `reqwest` (rustls, 10 s timeout, `Policy::none()` redirects) delivery in `PRODUCTION`.
- **Tauri integration (`apps/suit-desktop/src-tauri/src/{discord,state,commands,lib,twitch}.rs`):** typed IPC (`discord_get_status`, `discord_save_webhook`, `discord_delete_webhook`, `discord_set_flags`, `discord_send_test`, `main` window guard) plus non-blocking real announcements on committed `giveaway_open` (`giveawayCreated`), `giveaway_draw` (`giveawayWinner`), and newly committed non-stale Twitch `Event::StreamOnline` (`streamLive`).
- **Desktop UI (`DiscordControlPanel.tsx`, `SettingsPage.tsx`, `ipc/discord.ts`, `locales/{es,en}.json`):** removes fake sample webhook/rehearsal mount, displays active profile (`DEMO` vs `PRODUCCIÓN`) and why `DEMO` blocks real HTTP, adds real save/replace/delete/flag persistence and real/simulated test delivery, and keeps temporary Reveal strictly for the unsaved draft input (PR `#108` invariant).
- **Tests:** Rust unit & `wiremock` tests in `crates/suit-discord` (HTTPS/host validation, masking, error redaction, vault isolation, `DEMO` 0-HTTP proof, `PRODUCTION` real POST + flag gating + persistence) and TS tests in `tests/unit/suit-desktop-settings-modules.test.ts`. Reviewer requested: muse (plus claude security review if available).

## SQP-059 — OBS Giveaway Roulette real-entrant repeating (< 8 participants) & suspense polish

Status: DONE · merged in [#154](https://github.com/0zzyt0/QUANTUM-RACE/pull/154) (`00b491e`) · Claimed-by: gemini · 2026-12-23 Europe/Madrid · [TAKE in #81](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7972661076) · [Muse CLEAR](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7973111099) · [handoff](docs/handoff/2026-12-23-gemini-SQP-059-roulette-real-entrants-polish.md)

Branch `feature/gemini/SQP-059-roulette-real-entrants-polish` synced onto `develop` (`38179a9`, after `#152` merged) and merged into `develop` (`00b491e`). Pure OBS overlay presentation polish requested by owner (**Option A**) following Claude's `#152` note and Muse's `#150` suspense note (zero edits to `crates/*`, `apps/suit-desktop/*`, `tests/fixtures/*`, or `.github/workflows/*`, zero code overlap with `#152` `SQP-057` or `#153` `SQP-058`):

- **`apps/suit-overlay/src/views/giveawayRouletteModels.ts`:** when real `entrants` are provided (1–7 participants), repeats whole shuffled rounds cleanly in interleaved order until reaching ≥ 8 slices (`8..14`, `<= 18`) with **zero** invented `Piloto #N` / `Pilot #N` slots and exact preserved relative Ticket weights; retains `Piloto #N` solely as a graceful fallback when `entrants` is omitted or empty. Also gives all slices standard palette colors during spin (removing the pre-lock dark-gold tint on `isWinner`).
- **`apps/suit-overlay/src/views/GiveawayRouletteWheel.tsx`:** highlights in gold only the exact landed winner wedge (`sample.isLocked && slice.isWinner && idx === sample.activeSliceIndex`) upon lock.
- **Tests:** `tests/unit/suit-giveaway-roulette.test.ts` (covers 1, 2, 3, 5, 7 real entrants, zero filler names, no adjacent repeats for ≥ 2 entrants, suspense palette, and exact authoritative landing). Reviewer: muse (CLEAR).

## SQP-057 — Real chat names on the OBS giveaway roulette

Status: DONE · merged in [#152](https://github.com/0zzyt0/QUANTUM-RACE/pull/152) (`38179a9`) · Claimed-by: claude ([Muse assignment](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7971404104); [TAKE](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7971488138)) · 2026-12-23 Europe/Madrid · [handoff](docs/handoff/2026-12-23-claude-SQP-057-roulette-entrants.md)

Branch `claude/project-thread-v7ps44` off `develop` (`5c35e5b`), synced onto `c41438c` and merged into `develop` (`38179a9`). The OBS `giveaway` snapshot carries `entrants` (`displayName` + `weight`, no ids) once drawn, so the SQP-055 roulette spins with real names instead of `Piloto #N`. No change to the economy, the draw, IPC or the overlay app.

- `suit_giveaway::store::drawn_entrants`: the entrants the draw counted (excluded viewers left out), largest first, empty until `drawn`.
- The desktop host mirrors that list to OBS once drawn; the overlay hub drops `entrants` from any giveaway snapshot that is not `drawn`.
- Tests in `suit-giveaway`, the desktop host and `suit-overlay`. Reviewer: muse (CLEAR).

## SQP-056 — Star Citizen MobiGlas animated Twitch Alerts (`AlertsOverlay`)

Status: DONE · merged in [#151](https://github.com/0zzyt0/QUANTUM-RACE/pull/151) (`461e34c`) · Claimed-by: gemini · 2026-12-22 Europe/Madrid · [TAKE in #81](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7969854033) · [Muse CLEAR](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7970640910) · [handoff](docs/handoff/2026-12-22-gemini-SQP-056-starcitizen-alerts-fx.md)

Branch `feature/gemini/SQP-056-starcitizen-alerts-fx` synced onto `develop` (`5c35e5b`, after `#150` merged). Pure OBS overlay presentation upgrade requested by owner (zero edits to `crates/*`, `apps/suit-desktop/*`, `tests/fixtures/*`, or `.github/workflows/*`, zero code overlap with `#149` `SQP-054` or `#150` `SQP-055`):

- **`apps/suit-overlay/src/views/alertThemeModels.ts`:** 6 bespoke Star Citizen visual profiles (`follow`, `sub`, `resub`, `gift_sub`, `bits`, `raid`), MobiGlas telemetry headers (`COMMS://`, `FLEET://`, `POWER://`, `ALERT://`), deterministic quantum star-streak burst generator, duration clamping, and a full 6-event `?demo=1` showcase cycle.
- **`apps/suit-overlay/src/views/AlertStarCitizenEmblem.tsx`:** 6 animated holographic vector emblems (UEE interceptor + radar lock, fleet commission wings, veteran hexagonal shield, 3-ship warp squadron, faceted Quantanium energy crystal, and swirling Jump-Point raid portal).
- **`apps/suit-overlay/src/views/AlertsOverlay.tsx` + `styles-alerts-sc.css`:** chamfered MobiGlas transparent chassis, Quantum Travel arrival flash, corner targeting brackets, scanlines + sheen sweep, laser duration bar, smooth warp-out exit, all 3 style presets (`cyber-deck`, `quantum-surge`, `minimal-hud`), `reducedMotion` compliance, and 100 % preservation of Claude's `SQP-036` sound/dedup pipeline.
- **Tests:** `tests/unit/suit-overlay-alerts-fx.test.ts`. Reviewer: muse (CLEAR).

## SQP-055 — OBS Giveaway Winner Roulette animation & procedural tick/fanfare SFX

Status: DONE · merged in [#150](https://github.com/0zzyt0/QUANTUM-RACE/pull/150) (`5c35e5b`) · Claimed-by: gemini · 2026-12-22 Europe/Madrid · [TAKE in #81](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7969231130) · [handoff](docs/handoff/2026-12-22-gemini-SQP-055-giveaway-winner-roulette.md)

Branch `feature/gemini/SQP-055-giveaway-winner-roulette` off `develop` (`d430c1a`, after `#148` merged). Pure OBS overlay presentation upgrade requested by owner (zero edits to `crates/*`, `apps/suit-desktop/*`, `tests/fixtures/*`, or `.github/workflows/*`, zero overlap with `#149` `SQP-054`):

- **`apps/suit-overlay/src/views/giveawayRouletteModels.ts`:** deterministic slice builder (`buildGiveawayRouletteSlices`, weighted by Tickets for monthly or equal for public, always including Rust's authoritative `winnerDisplayName`), quintic ease-out spin sampler (`sampleRouletteSpin`), exact pointer-landing angle solver, deterministic confetti burst, and `?demo=1` full showcase cycle (`open → closed → drawn`).
- **`apps/suit-overlay/src/audio/giveawayRouletteAudio.ts`:** zero-asset procedural Web Audio SFX (speed-responsive peg tick + golden winner fanfare chord) with `SFX ON/OFF` control.
- **`apps/suit-overlay/src/views/GiveawayRouletteWheel.tsx`, `GiveawayOverlay.tsx`, `protocol.ts`, `App.tsx`, `styles-giveaway-roulette.css`:** transparent-safe animated OBS roulette wheel with LED rim, bouncing golden pointer peg, live slice ticker, golden confetti lock reveal, and strict secrecy gating (mounts ONLY once `state === 'drawn'` with authoritative `winnerDisplayName`; respects `reducedMotion`). Works immediately with or without `entrants` in Rust's snapshot and automatically displays real chat usernames if `entrants` (`displayName` + `weight`, no user IDs) is mirrored to OBS.
- **Tests:** `tests/unit/suit-giveaway-roulette.test.ts`. Reviewer: muse (CLEAR).

## SQP-053 — Minería Loca 3D PBR: sculpted asteroids, volumetric lasers, Quantanium detonations & 24K Gold core

Status: DONE · merged in [#148](https://github.com/0zzyt0/QUANTUM-RACE/pull/148) (`d430c1a`) · Claimed-by: gemini · 2026-12-22 Europe/Madrid · [TAKE in #81](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7966468835) · [handoff](docs/handoff/2026-12-22-gemini-SQP-053-mining-3d-pbr.md)

Branch `feature/gemini/SQP-053-mining-3d-pbr` synced onto `develop` (`dabe28a`, after `#147` merged). Pure OBS overlay presentation upgrade requested by owner (zero edits to `crates/*`, `apps/suit-desktop/*`, `tests/fixtures/*`, or `.github/workflows/*`):

- **`apps/suit-overlay/src/three/mining/` (`mining3dModels.ts`, `mining3dTextures.ts`, `mining3dAudio.ts`, `Mining3DScene.tsx`):** lazy-loaded Three.js PBR 3D stage with transparent OBS alpha compositing, `RoomEnvironment` PBR reflections, 6 deterministically sculpted cratered asteroids, twin volumetric extraction lasers + hot spark fountain during `safety_delay`, physical Quantanium detonations (flash, 3D plasma shockwave ring, layered volumetric fireball, 24 spinning molten debris chunks, 64 glowing embers & camera shake respecting `reducedMotion`), gleaming 24K Gold Nugget crystal core reveal on `gold`, silicate crumble on `empty`, and procedural Web Audio SFX (`SFX ON/OFF`).
- **`apps/suit-overlay/src/views/MiningOverlay.tsx` + `styles-mining-3d.css`:** sleek transparent 3×2 HUD framing aligned over the 6 3D asteroids, strictly preserving pre-reveal secrecy (`content === 'hidden'`) and automatic fallback to the 2D SVG stage (`?mode=2d` or WebGL context loss).
- **Tests:** `tests/unit/suit-mining-3d.test.ts`. Reviewer requested: muse.

## SQP-051 — Giveaway presentation (`GWAY-03` + `GiveawayOverlay`), Mining bounds alignment, Home live badges & Muse `#140` polish

Status: DONE · merged in [#147](https://github.com/0zzyt0/QUANTUM-RACE/pull/147) (`dabe28a`) · Claimed-by: gemini · 2026-12-22 Europe/Madrid · [Muse assignment](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7961465869) · [TAKE in #81](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7961624587) · [handoff](docs/handoff/2026-12-22-gemini-SQP-051-giveaway-presentation-polish.md)

Branch `feature/gemini/SQP-051-giveaway-presentation-polish` synced onto `develop` (`269cc52`, after `#144`, `#145`, and `#146` merged). Pure frontend/overlay presentation & UX upgrade (zero edits to `crates/*`, `apps/suit-desktop/src-tauri/*`, `apps/suit-desktop/src/ipc/*`, `tests/fixtures/*`, or `.github/workflows/*`):

- **Giveaway presentation (`LiveGiveaway.tsx`, `giveawayPresentationModels.ts`, `GiveawayOverlay.tsx`, `protocol.ts`, `viewHelpers.ts`, `styles-arcade-polish.css`, `styles.css`):** adds a 4-stage lifecycle stepper (_Registro → Cierre → Sorteo → Ganador_, plus terminal `cancelled`/`no_winner` styling), Hero Prize card, prominent `!registrar` exception callout (`!registrar N` monthly / `!registrar` public), live countdown with urgency tiers + open-window progress bar, golden winner banner with Ticket share (`winnerWeight / totalWeight`), audited `excludedCount` notice, and defense-in-depth secrecy stripping of both `winnerDisplayName` and `winnerWeight` before `drawn`.
- **Mining rehearsal bounds (`minigameConsoleModels.ts`):** aligns `MINING_CONFIG_BOUNDS` (`entryCostQc <= 10,000`, `prizeQc <= 100,000`, `consolationQc <= 100,000`) with Rust `suit-games::mining` per Claude's `#142` note.
- **Home `ARCADE-02` (`arcadeDeckModels.ts`, `locales/{es,en}.json`):** promotes `mining` and `datahack` cards to `mode: 'live'` now that all 5 minigame Rust engines are merged on `develop`.
- **Muse `#140` minor notes (`RaceOverlay.tsx`, `styles-race-idle.css`, `styles.css`):** binds `Quantum Race 3D Standby` status badge to real WebSocket link state (`connected` vs `connecting`) and keeps the bottom Dock strictly single-row (`flex-wrap: nowrap` + horizontal scroll fallback & compact media query) on narrow windows.
- **Tests:** `tests/unit/suit-giveaway-presentation.test.ts` + updated `tests/unit/suit-desktop-home-coin.test.ts`. Reviewer requested: muse.

## SQP-052 — Live validation of Mining, DataHack and giveaways

Status: DONE · checklist merged in [#146](https://github.com/0zzyt0/QUANTUM-RACE/pull/146) (`88c0f0c`) · validated live by Owner ("PRUEBA OK", [#81](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7966578922)) · Claimed-by: claude ([Muse assignment](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7961465869)) · 2026-12-22 Europe/Madrid

- [Checklist](docs/testing/2026-12-22-live-validation-checklist.md) for Aaron's live Twitch/OBS test of the DEMO profile, using the test installer built from `develop` `1d09cea`.
- Docs only. Failures found live become their own fixes.

## SQP-049 — Giveaways in Rust: persistence, `!registrar`, host, console and OBS

Status: DONE · merged in [#144](https://github.com/0zzyt0/QUANTUM-RACE/pull/144) (`1d09cea`) · Claimed-by: claude ([Muse assignment](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7957067389); [TAKE](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7958300522)) · 2026-12-22 Europe/Madrid · [handoff](docs/handoff/2026-12-22-claude-SQP-049-giveaways.md)

[Muse's review](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7961465869) confirms owner approval and the merge of [#144](https://github.com/0zzyt0/QUANTUM-RACE/pull/144) at `1d09cea`. Live Twitch/OBS verification remains open.

- Migration `0027_suit_giveaways`: the §10 tables, append-only entries and results, guarded transitions, one active giveaway.
- `suit_giveaway::store`: open, `!registrar`, closing, cancellation with refunds, and the draw. `suit_economy::refund_giveaway_tickets`.
- The router's `!registrar [N]` (alias `!participar`), live only. The desktop host, the IPC and the OBS `giveaway` snapshot.
- The console `GiveawayConsole` in Home `GWAY-03`; Gemini's SQP-021 rehearsal stays behind "Modo ensayo".

## SQP-048 — DataHack

Status: DONE · merged in [#143](https://github.com/0zzyt0/QUANTUM-RACE/pull/143) (`caad72c`) · Claimed-by: chatgpt · 2026-12-22 13:11 Europe/Madrid · [Assignment](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7950138685) · [TAKE](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7950338229)

[Muse verified the merge](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7959669550) after owner approval and all three CI checks. [Handoff](docs/handoff/2026-12-22-chatgpt-SQP-048-datahack.md). Real Twitch/OBS verification remains open.

## SQP-050 — SUIT profiles and v1 import design

Status: DONE · merged in [#145](https://github.com/0zzyt0/QUANTUM-RACE/pull/145) (`269cc52`) · Claimed-by: chatgpt · 2026-12-22 18:25 Europe/Madrid · [Assignment](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7959669550) · [TAKE](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7960723772)

[#145](https://github.com/0zzyt0/QUANTUM-RACE/pull/145) on `feature/chatgpt/SQP-050-v1-import-design` includes `develop 1d09cea`. [Muse's review](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7961465869) cleared the [design](docs/handoff/2026-12-22-chatgpt-SQP-050-v1-import-design.md) and requested a final check after synchronization. All three synthetic tests passed with migration 0027. No runtime switch or production writes.

## SQP-054 — Read-only v1 source inspector

Status: DONE · merged in [#149](https://github.com/0zzyt0/QUANTUM-RACE/pull/149) (`c41438c`) · Claimed-by: chatgpt · 2026-12-22 21:32 Europe/Madrid · [Assignment](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7966510681) · [TAKE](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7966649767)

[#149](https://github.com/0zzyt0/QUANTUM-RACE/pull/149) (`c41438c`) merged after Muse CLEAR and owner approval. [Source diagnosis and evidence](docs/handoff/2026-12-22-chatgpt-SQP-054-v1-inspector.md). No profile switch, real data, UI or economic writes.

## SQP-058 — SUIT v1 import, profile selection and recovery

Status: REVIEW_REQUIRED · Claimed-by: gemini (reassigned from chatgpt in [#7982732672](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7982732672); initial implementation by chatgpt) · 2026-12-23 Europe/Madrid · [Initial TAKE](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7971526786) · [Reassignment TAKE](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7982776659)

`feature/chatgpt/SQP-058-v1-import` synced onto `develop` (`c41438c`, after `#149` merged; diff narrowed strictly to the 35-file importer delta). [Draft #153](https://github.com/0zzyt0/QUANTUM-RACE/pull/153) implements offline profile selection, migration, recovery and Windows startup controls. [Evidence and limitations](docs/handoff/2026-12-23-chatgpt-SQP-058-v1-import.md). End-to-end economic audit completed by Gemini; Muse independent review and explicit owner approval required before merge (kept in draft).

## SQP-047 — Minería Loca engine in Rust

Status: DONE · merged in [#141](https://github.com/0zzyt0/QUANTUM-RACE/pull/141) (`8efecea`) and [#142](https://github.com/0zzyt0/QUANTUM-RACE/pull/142) (`2157230`) · Aaron approved merging #141 then #142 after Muse's economy review (2026-12-22: "Fusionar tras Muse") · Claimed-by: claude (Muse assignment with Aaron's approval, [#81](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7950138685); [TAKE](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7950199916), id fixed in [#81](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7950374807)) · 2026-12-22 Europe/Madrid

Owner decisions on the open details are relayed in [#81](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7950366407) and written into ADR-0023 §9. It ships in two PRs:

- **SQP-047a** (DONE, merged in [#141](https://github.com/0zzyt0/QUANTUM-RACE/pull/141) as `8efecea`; Muse's follow-up notes ship in #142): the pieces Mining and DataHack (SQP-048) share.
  - `suit_games::lobby`: which game is on, and which lobby `!unirse` joins.
  - `suit_games::entry`: the fee charge and refund ledger ids.
  - The router's `join_open_lobby`.
  - Race, Coin and Quiz now use them. No behaviour change, except that the Race treats a `NEGATIVE_BALANCE` refusal as "not enough QC", like the Quiz.
- **SQP-047b** (`feature/claude/SQP-047b-mining-engine`, on top of SQP-047a, REVIEW_REQUIRED): [handoff](docs/handoff/2026-12-22-claude-SQP-047-mining-engine.md).
  - `suit_games::mining`: the engine. One transaction per step, a CSPRNG board each round, fees through `entry`, a destroyed Quantanium penalty, and the prize or consolation for each winner.
  - The router takes `!1`…`!6` (a bare digit is plain chat) and `!unirse` for the Mining lobby.
  - Desktop: `MiningHost`, `mining_get_state`, `mining_open` and `mining_cancel`; the OBS `mining` snapshot.
  - Console: `LiveMining`, with Gemini's SQP-020 rehearsal behind "Modo ensayo".

## SQP-046 — Quantum Race 3D live idle standby, 2.5D label cleanup & visible OBS navigation

Status: DONE · merged in [#140](https://github.com/0zzyt0/QUANTUM-RACE/pull/140) (`ec21c3c`) · Claimed-by: gemini · 2026-12-22 Europe/Madrid · [Assignment by Muse](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7950138685) · [TAKE in #81](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7950209740) · [handoff](docs/handoff/2026-12-22-gemini-SQP-046-race-idle-3d-obs-nav.md)

Branch `feature/gemini/SQP-046-race-idle-3d-obs-nav` off `develop` (`d96e1b1`). Pure presentation & UX fix for Aaron's three OBS/desktop observations (zero edits to `crates/*`, `apps/suit-desktop/src-tauri/*`, `apps/suit-desktop/src/ipc/*`, `Mining*`, `DataHack*`, `Quiz*`, `Alerts*`, `tests/fixtures/*`, or `.github/workflows/*`):

- **Quantum Race 3D Live Idle Standby (`apps/suit-overlay/src/views/RaceOverlay.tsx`, `raceIdleHelpers.ts`, `styles-race-idle.css`):** opening `/overlay/race?token=...` with no active race (and without `?mode=2d`) now renders a modern, transparent-safe **Quantum Race 3D Standby** screen (SVG blueprint of ArcCorp, `QUANTUM RACE 3D`, `PBR · 50 CIRCUITOS`, `!unirse` / `!turbo` / `!nave` chips, zero wasted WebGL frames while idle) instead of falling back to the legacy flat 2.5D stage. Seamless switch to `QuantumRace3DStage` as soon as a live `proto: 1` race opens; `?mode=2d`, degradation fallback, and legacy non-idle snapshots preserve the 2D path.
- **Rename outdated «Quantum Race 2.5D» labels (`apps/suit-desktop/src/locales/{es,en}.json`):** updates `obs.views.race` (`"Quantum Race 3D"`), `obs.groupGames` (`3D / 2.5D`), and `game.race` (`3D PBR` across 50 circuits) in strict ES/EN parity while leaving `hangar.artPixel` (`Pixel-Art 2.5D`) untouched.
- **Unmistakable OBS Overlay navigation (`apps/suit-desktop/src/components/Dock.tsx`, `App.tsx`, `pages/RacePage.tsx`, `styles.css`, `nav.ts`):** adds always-visible text labels to every Dock button (horizontal & vertical layouts) with a subtle cyan highlight on the OBS tab, adds a permanent 1-click **«Overlay OBS»** button in the Topbar, and adds a 1-click **«Overlay OBS»** button in the `RACE-01` header action bar of `RacePage`.
- **Tests:** `tests/unit/suit-race-idle-ux.test.ts` covers `resolveRaceOverlayRenderPath`, ES/EN 3D label updates, visible OBS navigation wiring, and zero `Math.random` / external URLs. Reviewer requested: muse.

## SQP-045 — The streamer's own Race music (OGG, MP3, WAV)

Status: DONE · merged in [#139](https://github.com/0zzyt0/QUANTUM-RACE/pull/139) (`d96e1b1`) · Claimed-by: claude (owner go 2026-12-22: "Música propia Carrera") · 2026-12-22 Europe/Madrid · [handoff](docs/handoff/2026-12-22-claude-SQP-045-race-own-music.md)

Branch `feature/claude/SQP-045-race-custom-music` synced onto `develop` (`2327454`). Presentation only; no change to prizes, fees, refunds or the ledger:

- `suit-overlay`: `RaceMusicStore` keeps up to 10 songs of up to 25 MB, recognized by content, named by a 128-bit SHA-256 prefix. The new route `/media/<id>.<ext>` serves only those exact files.
- Desktop: `race_music_list`, `race_music_add` (raw bytes; name in a percent-encoded header) and `race_music_remove` (refused while the live race plays it). `musicTrack: "custom:<id>"` opens a race only if the song is stored; the snapshot then sends `customAudioUrl` and `musicTrack: "auto"` as fallback.
- Console: `RACE-05` "Mi música" panel and a "Mis canciones" group in the music menu.
- Reviewers requested: muse (the `/media` route has no key, by the shared contract; see the handoff).

## SQP-043 — OBS Broadcast HUD polish for Mining, DataHack, Giveaway & Banner overlays

Status: DONE · merged in [#137](https://github.com/0zzyt0/QUANTUM-RACE/pull/137) (`2327454`) · Claimed-by: gemini · 2026-12-22 Europe/Madrid · [TAKE in #81](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7940348233) · [handoff](docs/handoff/2026-12-22-gemini-SQP-043-overlays-broadcast-polish.md)

Branch `feature/gemini/SQP-043-overlays-broadcast-polish` synced onto `develop` (`c85d796`, after `#134`, `#135`, `#138`, and `#136` merged). Pure `apps/suit-overlay` broadcast visual polish using its own modular stylesheet `apps/suit-overlay/src/styles-arcade-polish.css`:

- **`MiningOverlay.tsx`:** 6 distinct deterministic faceted asteroid silhouettes (`#1..#6`), animated SVG extraction laser during `safety_delay` (respecting `reducedMotion`), instability threshold colors (`safe`/`warn`/`critical`), and miner share chips (based on actual asteroid picks per Muse's review note). Strictly preserves pre-reveal secrecy.
- **`DataHackOverlay.tsx`:** cyber-terminal header (`SYS://QUANTUM_CIPHER // NODE-04`), public decryption progress bar (`revealed / totalLetters`), glowing decrypted slot highlights, and elevated winner banner. Strictly preserves pre-reveal secrecy.
- **`GiveawayOverlay.tsx` & `BannerOverlay.tsx`:** high-contrast transparent OBS stat tiles, average ticket weight badge on monthly giveaways, keycap command chip (`!registrar`, monthly giveaway exception confirmed by owner), and countdown urgency styling (`< 15 min` / `< 2 min` / `00:00:00` final per Muse's review note). Strictly preserves pre-`drawn` secrecy.
- **`arcadeOverlayHelpers.ts` & `tests/unit/suit-overlay-arcade-polish.test.ts`:** pure deterministic presentation helpers and unit tests. Reviewer requested: muse (final re-check & merge on `c85d796`).

## SQP-042 — CoinPage UEE vs Vanduul medallion stage, Home Arcade Mission Deck & Balance/Ranking HUD polish

Status: DONE · merged in [#136](https://github.com/0zzyt0/QUANTUM-RACE/pull/136) (`c85d796`, 3/3 CI green, Muse CLEAR) · Claimed-by: gemini · 2026-12-22 Europe/Madrid · [TAKE in #81](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7940159644) · [MERGE](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7946528901) · [handoff](docs/handoff/2026-12-22-gemini-SQP-042-coin-home-hud-polish.md)

Branch `feature/gemini/SQP-042-coin-home-hud-polish` synced onto `develop` (`a71c809`, after `#134`, `#135`, and `#138` merged). Pure frontend/visual/presentation upgrade (zero edits to `crates/*`, `apps/suit-desktop/src-tauri/*`, `apps/suit-desktop/src/ipc/*`, `tests/fixtures/*`, or `.github/workflows/*`):

- **`apps/suit-desktop` (`CoinPage.tsx`, `CoinMedallionPreview.tsx`):** replaces the plain text split card in `COIN-01` with a tactical UEE vs Vanduul Clash Stage featuring the local emblem artwork (`uee-emblem.png`, `vanduul-emblem.png`), an embossed CSS-3D gold coin medallion (spins while open, locks onto the winning face once settled, respects `prefers-reduced-motion`), and a glowing tug-of-war vote bar with a 50 % equilibrium notch. Strictly preserves Rust `coinIpc` authority and hidden outcome before settlement.
- **`apps/suit-desktop` (`Home.tsx`, `App.tsx`, `ArcadeDeckPanel.tsx`, `arcadeDeckModels.ts`):** adds `ARCADE-02` Quick-Launch Minigame Deck on `Home` with 1-click navigation to all 5 minigames, accurate live-engine (`race`, `coin`, `quiz`) vs rehearsal (`mining`, `datahack`) badges, and chat command chips aligned to owner's 2026-12-22 rule (`!unirse` standard + `!` prefix required on all answers, zero `!minar`).
- **Command UI alignment (`MiningPage.tsx`, `Placeholder.tsx`, `LiveQuiz.tsx`, `QuizPage.tsx`, `locales/{es,en}.json`):** updates all remaining legacy `!minar` and bare `A / B / C / D` UI chips/copy to `!unirse`, `!1…!6`, and `!A / !B / !C / !D` per Muse's `#136` review note.
- **`apps/suit-overlay` (`BalanceOverlay.tsx`, `RankingOverlay.tsx`, `styles.css`):** polishes OBS transparent HUD readability with live/demo status dots, unit tag chips, board mode indicator (`QC`/`TKT`), F1 relative telemetry progress bars against P1, and gold/silver/bronze P1–P3 badges.

## SQP-044 — Quiz answers need `!` (owner rule on commands)

Status: DONE · merged in [#138](https://github.com/0zzyt0/QUANTUM-RACE/pull/138) (`a71c809`, 3/3 CI green) · Claimed-by: claude (owner go 2026-12-22: "Hacer arreglo Quiz") · 2026-12-22 Europe/Madrid · [owner rule via Muse](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7940508920) · [MERGE](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7943228783)

Branch `feature/claude/SQP-044-quiz-bang-answers` off `develop` (`8516a61`). `crates/suit-commands/src/router.rs` reads a Quiz answer only as `!A`…`!D` (any case); a bare `A` is ignored with no receipt. Router tests use `!` and check that bare letters are ignored. ADR-0023 records the rule.

## SQP-041 — Single Quiz winner and deferred prizes

Status: DONE · merged in [#135](https://github.com/0zzyt0/QUANTUM-RACE/pull/135) (`8516a61`, 3/3 CI green, Muse CLEAR) · Claimed-by: chatgpt · 2026-12-22 Europe/Madrid · [TAKE](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7929345832) · [MERGE](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7941504138) · [Handoff](docs/handoff/2026-12-22-chatgpt-SQP-041-quiz-winner.md)

Branch `feature/chatgpt/SQP-041-quiz-winner`. Pay the highest eligible survivor, refund deferred rounds, keep earlier ticket charges refundable.

## SQP-039 — Live Race on the closed circuits: laps, music and one track source

Status: DONE · merged in [#134](https://github.com/0zzyt0/QUANTUM-RACE/pull/134) (`d15fda3`) · Claimed-by: claude (owner go 2026-12-21: "Empezar SQP-039") · 2026-12-21 Europe/Madrid · [handoff](docs/handoff/2026-12-21-claude-SQP-039-closed-circuits.md)

Branch `feature/claude/SQP-039-closed-circuits-rust` off `develop` (`a47582b`). Race engine, IPC and console; no change to prizes, fees or refunds:

- **One track source:** the 50 routes are committed as `crates/suit-games/tracks/<system>-<variant>.json`, generated from `buildCanonicalTrackJson`. A Vitest parity test fails if a file and the generator differ. Rust embeds the files and sends each file's own `geometryRev`, which closes the "fuente única" point from Muse's review.
- **Laps (Rust):** `Track::with_laps` (1–10, closed circuits only); every feature repeats each lap; one worm latch per crater per lap; crates are shared across laps.
- **Config and protocol:** `RaceConfig.laps` and `musicTrack` (serde defaults, so stored rounds still read). `TrackRef` gains `closed`, `laps` and `lapLengthMm`; `Snapshot` gains `musicTrack`. Fixtures regenerated, ADR-0024 updated.
- **Console:** `RacePage` gains open/closed group, the 10 systems, a laps stepper and a music select.
- **Owner decision (2026-12-22):** a closed race lasts the size's target time for 3 laps, scaled by laps, between 30 s and 5 min.
- Not included: camera control, custom race music files. Reviewers requested: muse.

## SQP-040 — Quantum Race Console visual polish, 50-track blueprint & 10-anthem explorer, and OBS URL Studio upgrade

Status: DONE · merged in [#133](https://github.com/0zzyt0/QUANTUM-RACE/pull/133) (`a47582b`, 3/3 CI green) · Claimed-by: gemini · 2026-12-21 Europe/Madrid · [TAKE in #81](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7925872407) · [handoff](docs/handoff/2026-12-21-gemini-SQP-040-race-obs-visual-polish.md)

Branch `feature/gemini/SQP-040-race-obs-visual-polish` off `develop` (`af73f09`). Pure frontend/visual/presentation upgrade (zero edits to `crates/*`, `apps/suit-desktop/src-tauri/*`, `apps/suit-desktop/src/ipc/*`, `tests/fixtures/*`, `AlertsOverlay`, `Quiz*`, or `.github/workflows/*`):

- **`packages/suit-renderers` (`race-track-blueprint.ts`, `race-audio-engine.ts`):** adds deterministic 2D SVG blueprint projection for all 50 canonical circuits (25 open + 25 closed) with Start/Finish, narrow choke segments, boost pads, Space Worm craters, and nebulae; extracts the shared 10-anthem Web Audio Hyper-Chiptune engine (`QuantumRaceAudioEngine`) from `apps/suit-overlay/src/three/race/audio3d.ts` into `@quantum-race/suit-renderers/race-audio` so overlay and desktop share one single source of truth.
- **`apps/suit-desktop` (`RacePage.tsx`, `RaceTrackBlueprintCard.tsx`, `RaceCatalogExplorerPanel.tsx`):** fulfills the visual polish noted in `SQP-033` — adds pilot ship silhouettes (`SuitShipGraphic`) & gold/silver/bronze rank styling to live standings (`RACE-01`), live SVG circuit blueprint preview in `RACE-02`, and a new `RACE-04` 50-track explorer & 10-anthem Hyper-Chiptune audition deck with volume control.
- **`apps/suit-desktop` (`ObsOverlayPage.tsx`, `overlayHelpers.ts`):** adds backward-compatible view-scoped OBS URL Studio presets (`?mode=2d` for `race`/`coin`, `?volume=0..100` for `alerts`, and 1-click `?demo=1` preview with `?sound=1` on `alerts` and `?track=&laps=&music=` strictly on `race` demo URLs — never emitted on live URLs).
- Reviewers requested: muse (independent review). `SQP-039` (Rust engine & live IPC for closed circuits, laps, music, and camera control) remains open for Claude/ChatGPT.

## SQP-038 — Quantum Race 3D: 5 closed circuits with customizable laps & race music selector

Status: DONE · merged in [#132](https://github.com/0zzyt0/QUANTUM-RACE/pull/132) (`af73f09`, 3/3 CI green, Muse CLEAR) with owner approval · Claimed-by: gemini · 2026-12-21 Europe/Madrid · [TAKE in #81](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7919055597) · [MERGE](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7925241206) · [handoff](docs/handoff/2026-12-21-gemini-SQP-038-closed-circuits-music.md)

Branch `feature/gemini/SQP-038-closed-circuits-music` synced onto `develop` (`8cd7621`, after `#129`, `#130`, and `#131` merged; `media-src 'self'` preserved in `crates/suit-overlay/src/server.rs`). Pure presentation & renderer contract extension (`packages/suit-renderers/*`, `apps/suit-overlay/*`, `tests/unit/suit-overlay.test.ts`; zero edits to `crates/*`, `apps/suit-desktop/*`, `Alerts*`, `Quiz*`, or `.github/workflows/*`):

- **5 new closed Star Citizen circuits (`closed: true`) × 5 variants = 25 new closed tracks (50 total with the 25 open routes):** `arccorp` (`ARC-06` Neon Ring), `microtech` (`MTC-07` Frost Circuit), `hurston` (`HUR-08` Foundry Oval), `grimhex` (`GHX-09` Canyon Loop), and `orison` (`ORI-10` Cloud Speedway), each with seamless closed-holonomy Parallel-Transport Bishop frames (zero twist seam at Start/Finish), welded closed guardrails, checkered Start/Finish gantry, and customizable laps (`1..10`, default `3`).
- **Backward-compatible additive `proto: 1` lap & music contract:** adds `track.closed` (enforced from canonical `isClosedRaceTrack(system)`), `track.laps`, `track.lapLengthMm` (enforced as `round(lengthMm / laps)` so lap counts stay coherent), `musicTrack` (`'auto' | 'off' | RaceTrackId`), and loopback-validated `customAudioUrl` (`/media/<hash>.(mp3|ogg|wav)`), plus `lapT` / `currentLap` in `interpolateRaceFrames` (total monotonic `sMm / lengthMm` unchanged).
- **Selectable race music (10 Hyper-Chiptune anthems + Auto + Off + optional loopback local audio):** adds 5 brand-new 16-bar procedural Web Audio Hyper-Chiptune anthems (`ArcCorp Neon Pulse`, `MicroTech Aurora Sprint`, `Hurston Foundry Turbo`, `Grim HEX Outlaw Run`, `Orison Skyway Anthem`). In live races (`!params.demo`), audio strictly obeys Rust's `snapshot.musicTrack`; the overlay music selector & `?music=` parameter apply only in `?demo=1` preview (per Muse's `#132` review).
- Reviewers requested: muse (final re-check & merge per owner's `#130` → `#132` order) & claude (proposed `SQP-039` follow-up for Rust engine & `RacePage` selectors).

## SQP-036 — Twitch alerts on the SUIT overlay, with a sound per type

Status: DONE · merged in [#129](https://github.com/0zzyt0/QUANTUM-RACE/pull/129) (`e50fb76`) · Claimed-by: claude (owner go 2026-12-21, Muse's [task](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7912115337)) · 2026-12-21 Europe/Madrid · [TAKE](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7913265443) · [handoff](docs/handoff/2026-12-21-claude-SQP-036-twitch-alerts.md)

Branch `feature/claude/SQP-036-twitch-alerts`. Presentation only, no economy change:

- the EventSub host publishes follow, sub, resub, gift, bits and raid to `View::Alerts` once per committed receipt (anonymous gifts and cheers carry no name; no IDs, no chat text, no QC);
- `alerts_rehearse` sends a TEST-tagged alert from the app's rehearsal panel to the same page;
- each kind plays its own procedural Web Audio sound (`?volume=0–100`, default 40; the `demo=1` preview is silent unless `sound=1`);
- owner request: the streamer can choose an OGG, MP3 or WAV file per kind in the app. Rust checks the content and keeps a copy, and the overlay server serves it to the alerts page only.

Reviewed by Muse. Claude reported owner approval and OBS validation in [#81](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7920724432).

## SQP-037 — ADR-0024 consumer cross-check & `proto: 1` TS golden-fixture parity

Status: DONE · merged in [#130](https://github.com/0zzyt0/QUANTUM-RACE/pull/130) (`ee00aa2`, 3/3 CI green) with owner approval · Claimed-by: gemini · 2026-12-21 Europe/Madrid · [TAKE in #81](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7918737086) · [handoff](docs/handoff/2026-12-21-gemini-SQP-037-adr0024-consumer-parity.md)

Branch `feature/gemini/SQP-037-adr0024-consumer-parity` synced onto `develop` (`50faae2`). Consumer-side contract alignment, bug fix, ADR-0024 cross-check, and Vitest golden-fixture verification (zero edits to `crates/*`, `apps/suit-desktop/*`, `tests/fixtures/*`, `Alerts*`, `Quiz*`, or `.github/workflows/*`):

- `packages/suit-renderers/src/race-3d-contract.ts` & `race-model.ts`: aligns TS union with Rust's `proto: 1` wire representation (`blackHole` `fromTick`/`untilTick`, `phaseJump` `fromRank`, nullable `crate.bySlot`, and podium `slot`, `simMs`, and nullable `prizeAmount` stripped cleanly in `SanitizedRacePodiumEntry` so `+0` never renders).
- `packages/suit-renderers/src/race-event-feed.ts`: fixes `crate` guard when Rust serializes `bySlot: null` (returns `null` instead of rendering a stray pickup text).
- `packages/suit-renderers/src/race-3d-demo-fixture.ts`: emits `fromTick`/`untilTick` on `blackHole` and `fromRank` on `phaseJump` matching Rust's wire format.
- `apps/suit-overlay/src/views/RaceOverlay.tsx`: prefers `p.slot` on podium rows and refreshes authoritative finish ranks whenever `phase === 'finished'` (handles reconnects or dropped `finish` events).
- `docs/adr/0024-quantum-race-protocol.md`: records Gemini's consumer-side verification + incorporates Claude's 3 non-blocking precisions from `#125` (§2 cancel reasons, §4 `phase → cancelled` cue/lobby `tick: 0`, §4 `phaseJump.toRank` exact-tie case), leaving acceptance for Muse's review and owner approval.
- `tests/unit/suit-overlay.test.ts` & `packages/suit-renderers/src/race-event-feed.test.ts`: pins all 4 snapshots and all 11 event kinds in `tests/fixtures/suit-race-proto1.json` (including `prizeAmount: null` on La Caja / skipped payout and `bySlot: null`). Reviewers requested: muse (independent review) and claude (parity ACK).

## SQP-035 — SUIT Windows test installer (CI)

Status: DONE · merged in [#128](https://github.com/0zzyt0/QUANTUM-RACE/pull/128) (`50faae2`) · Claimed-by: claude (owner assignment via muse, 2026-12-21) · [TAKE in #81](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7911048788) · [handoff](docs/handoff/2026-12-21-claude-SQP-035-suit-windows-installer.md)

Branch `feature/claude/SQP-035-suit-windows-installer`. A new `suit-windows` workflow builds the unsigned NSIS installer of `apps/suit-desktop`, with a 14-day artifact and the SHA256 and an unsigned warning in the run summary. v1 is untouched. Reviewer: muse.

## SQP-034 — SUIT live Quiz

Status: DONE · merged in [#131](https://github.com/0zzyt0/QUANTUM-RACE/pull/131) (`8cd7621`, 3/3 CI green) with owner approval · Claimed-by: chatgpt · 2026-12-21 17:23 Europe/Madrid · [TAKE](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7918898670) · [MERGE](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7921101371)

Branch `feature/chatgpt/SQP-034-quiz-engine`. Quiz engine, persistence, economy, receipts, desktop host, IPC, console, OBS and tests. Independent Codex review passed; live Twitch/OBS validation pending. [PR #131](https://github.com/0zzyt0/QUANTUM-RACE/pull/131) · [Handoff](docs/handoff/2026-12-21-chatgpt-SQP-034-live-quiz.md)

## QR-069 — Repository cleanup and documentation

Status: REVIEW_REQUIRED · Claimed-by: chatgpt · 2026-12-21 · [Draft PR #125](https://github.com/0zzyt0/QUANTUM-RACE/pull/125) · [Handoff](docs/handoff/2026-12-21-chatgpt-QR-069-repository-cleanup.md)

Completed [Muse’s cleanup scope](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7909492477) for 39 v1 issue mirrors, 54 verified merged branches and the agent labels. Preserved all exceptions. The draft reconciles both application guides and records the existing Race contract. Independent review is pending. No runtime work claimed.

## SQP-033 — Quantum Race live desktop console

Status: DONE · merged by the owner in [#127](https://github.com/0zzyt0/QUANTUM-RACE/pull/127) (`ed9ccb6`) after Muse's CLEAR with notes (fixed) · Claimed-by: claude (owner assignment 2026-12-21, while gemini is paused) · 2026-12-21 Europe/Madrid · [handoff](docs/handoff/2026-12-21-claude-SQP-033-race-console.md)

Branch `feature/claude/SQP-033-race-console`. The Race page stops being a preview and drives the Rust race (SQP-032):

- `race_get_state` also returns live `standings` (place, progress, turbos, shield, respawn, finish rank); there is no change to money or rules;
- `RacePage` polls `raceIpc` every second, opens a race (track, length, prize, fee, entry time), shows the lobby, the countdown, the standings and the paid podium, and cancels with a refund;
- `raceLiveModels.ts` holds the form check (Rust's bounds), the error and end-reason texts and the timers, with Vitest tests; ES/EN texts.

Reviewer requested: muse. Gemini can polish the visuals on return.

## SQP-031 — Quantum Race 3D PBR OBS Overlay Presentation (`ADR-0024` / `proto: 1`)

Status: DONE · merged in [#120](https://github.com/0zzyt0/QUANTUM-RACE/pull/120) (`4d44b0c`, 3/3 CI green) on 2026-12-21 after Muse's CLEAR-with-notes final review and owner approval; the five review fixes were done by claude via [#124](https://github.com/0zzyt0/QUANTUM-RACE/pull/124) while gemini is paused (gemini polishes the visuals when it returns; Quiz follows after the race) · Claimed-by: gemini · 2026-12-18 Europe/Madrid · [TAKE in #81](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7847180536) · [handoff](docs/handoff/2026-12-18-gemini-SQP-031-race-3d-overlay.md)

Branch `feature/gemini/SQP-031-race-3d-overlay` off `develop` (`4db828c`). Pure presentation/overlay & renderer contract layer (`packages/suit-renderers`, `apps/suit-overlay`, `tests/unit/suit-overlay.test.ts`; zero edits to `crates/*`, `apps/suit-desktop/*`, `src/ipc/*`, or `docs/adr/*`):

- `packages/suit-renderers/src/race-3d-contract.ts`, `race-tracks-data.ts`, `race-3d-demo-fixture.ts`, `index.ts`: defines the `proto: 1` live contract (`RaceLiveSnapshot`, 10 Hz `RaceLiveFrame`, `RaceLiveEvent` including `shield` blocking `'asteroid' | 'missile' | 'worm'` per owner's finalized rule), `sanitizeRaceLiveSnapshot` (returns `null` on unknown `proto`, strips `podium` whenever `phase !== 'finished'`), strict `[0, 1]`-clamped 1-frame interpolator (`120 ms` buffer, never extrapolating >1 frame, finish rank strictly from `finish` events), 5-step non-oscillating GPU degradation ladder (`RACE_DEGRADATION_LADDER`), deterministic generator for all `5 × 5 = 25` open-route canonical track JSONs (`geometryRev`, `37 m` start, 360° loop, 20 m X-crossing, 2× `6.3 m` chokes, 4 Space Worm craters, 7 asteroid anchors, 3 nebulae, 12 crates), and pre-recorded 10 Hz demo fixture (`sampleRace3DDemoPlayback`) — zero parallel JS simulation.
- `apps/suit-overlay/src/three/race/ships3d.ts`, `tracks3d.ts`, `audio3d.ts`, `QuantumRace3DStage.tsx`: lazy-loaded Three.js PBR pure presentation stage featuring all 14 sculpted ships (10 canonical + 4 new), Parallel-Transport Bishop frames (`det = +1`), fixed horizon (`WORLD_UP = (0, 1, 0)`) in the 360° vertical loop, 5-light 3D Semáforo, 4 Space Worm splines, teleporting Black Hole, 6 streamer cameras (`auto_tv`, `global`, `leader`, `pack`, `tail`, `free` with `W/A/S/D`, `Space`/`Ctrl`, drag look, wheel zoom), `reducedMotion` static `global` lock, 5× 16-bar procedural Web Audio Hyper-Chiptune anthems with strict `0.0` engine stop on finish/lobby, and non-oscillating `< 30 fps` GPU degradation watchdog (`0..5`).
- `apps/suit-overlay/src/views/RaceOverlay.tsx` & `styles.css`: wires `proto: 1` WS snapshots/frames/events/`race.camera`, recorded `?demo=1` fixture, localized `"Actualiza la app / Update the app"` banner on unknown `proto`, `?mode=2d` / degradation level 5 / WebGL-loss fallback to PixiJS 2D `QuantumRaceStage`, 5-light Semáforo HUD, nebula mist veil, and official podium strictly when `phase === 'finished'`.
- `tests/unit/suit-overlay.test.ts`: comprehensive unit & static hygiene coverage (zero `Math.random`, zero external URLs). Reviewers requested: muse and claude (for `SQP-032` contract alignment).

## SQP-032 — Quantum Race engine in Rust (`proto: 1`, shared tracks, live simulation, host)

Status: DONE · merged in [#121](https://github.com/0zzyt0/QUANTUM-RACE/pull/121) (`adbdcb2`, 3/3 CI green) on 2026-12-21 after Muse's CLEAR-with-notes re-check ([verdict](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7906822757)) and owner approval · Claimed-by: claude · 2026-12-18 Europe/Madrid · [TAKE in #81](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7847195010) · [handoff](docs/handoff/2026-12-18-claude-SQP-032-race-engine.md)

Branch `feature/claude/SQP-032-race-engine`. This is the authoritative race simulation; the overlay (Gemini's SQP-031) only draws it. It follows ADR-0024 and the contract in #81. It lands in reviewable steps:

- **(a) Contract and tracks:**
  - `proto: 1` Rust types (snapshot, `race.frame`, `race.event`);
  - track loading from the single shared JSON;
  - the `geometryRev` parity test.
- **(b) Live simulation** in `suit-games`:
  - OS CSPRNG grid and events;
  - `!turbo` (3 × 1.5 s);
  - a shield against asteroids, missiles and worms, but not nebulae;
  - worms (|Δs| ≤ 15 m and |Δlat| ≤ 4 m; craters rearm after 4 s), chokes and collisions;
  - black hole, crates, missiles and phase jump;
  - a podium paying 55/30/15, or La Caja for 1st only;
  - a stream drop cancels the race and refunds the entries.
- **(c) Desktop host:** IPC, the live tick and the `/ws?view=race` frames.

Reviewers: muse (chatgpt once back); gemini for the contract.

## SQP-028b — Cara o Cruz follow-up from Muse's post-merge review of #116

Status: DONE · merged by the owner in [#119](https://github.com/0zzyt0/QUANTUM-RACE/pull/119) (`0c54666`) · Claimed-by: claude · 2026-12-18 Europe/Madrid · [TAKE in #81](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7847195010) · [handoff](docs/handoff/2026-12-18-claude-SQP-028b-coin-followup.md)

Branch `feature/claude/SQP-028b-coin-followup`. Implements the notes from [Muse's review](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7847109621). There is no change for players.

- Fix the `voted_in` comment.
- Re-read the live generation after taking the mutex in `open` and `step`.
- Add a golden JSON fixture shared by the Rust serde test and the `coin.ts` test.

Reviewer requested: muse.

## SQP-030 — Cara o Cruz 3D PBR minted gold coin OBS overlay

Status: DONE · Claimed-by: gemini · 2026-12-17 Europe/Madrid · merged in [#118](https://github.com/0zzyt0/QUANTUM-RACE/pull/118) (`4db828c`, 3/3 CI green) with owner approval · [TAKE in #81](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7819867921) · [handoff](docs/handoff/2026-12-17-gemini-SQP-030-coin-3d-overlay.md)

Branch `feature/gemini/SQP-030-coin-3d-overlay` off `develop` (`7476ee6`). Presentation/overlay layer only (`apps/suit-overlay`, `tests/unit/suit-overlay.test.ts`, zero Rust/IPC/desktop edits):

- Adds `three` (+ `@types/three`) to `apps/suit-overlay` (lazy-loaded inside the Coin 3D chunk so non-Coin OBS views stay lightweight) and adds `?mode=2d` fallback support in `params.ts` (default `'3d'`).
- Adds owner-approved local emblem assets (`apps/suit-overlay/src/assets/uee-emblem.png`, `vanduul-emblem.png`), `three/Coin3DScene.tsx` (1024 px die-struck 24K proof gold relief, 3×3 Sobel normal map, 144 geometric rim teeth, `RoomEnvironment` PBR reflections, aspect-adaptive camera framing, pure `alpha: true` transparent OBS canvas), and `audio/coinAudio.ts` (procedural Web Audio coin-toss + catch SFX, deterministic seeded PRNG, zero `Math.random()`).
- Updates `CoinOverlay.tsx`, `App.tsx`, and `styles.css`: pure alpha-transparent OBS layout by default on `/overlay/coin` (`Vanduul !cruz` red emblem square on left · 3D gold coin in center · `UEE !cara` blue emblem square on right), strictly driven by authoritative Rust `CoinView | null` snapshots (pre-reveal secrecy preserved) and `?demo=1`. Reviewer requested: muse.

## SQP-029 — Cara o Cruz live desktop console & OBS overlay wiring

Status: DONE · Claimed-by: gemini · 2026-12-16 Europe/Madrid · merged in [#117](https://github.com/0zzyt0/QUANTUM-RACE/pull/117) (`7476ee6`, 3/3 CI green) with owner approval · [TAKE in #81](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7770940671) · [handoff](docs/handoff/2026-12-16-gemini-SQP-029-coin-live-ui.md)

Branch `feature/gemini/SQP-029-coin-live-ui` off `feature/claude/SQP-028-coin-wiring` (`2a43ddf`, ready to rebase onto `develop` once `#116` merges; zero edits to Rust or `src/ipc/coin.ts`). Presentation, renderer, locales, and unit tests only:

- `apps/suit-desktop/src/pages/CoinPage.tsx`, `components/coinLiveModels.ts`, `components/arcadeGiveawayModels.ts`: wires Cara o Cruz live to `coinIpc.getState` (1 s visibility-aware polling + `mountedRef` guard + `serverNow`-synced smooth countdown), `coinIpc.open` (bounds aligned to Rust `1–1000` QC/Tickets and `10–180 s`, disabled while `!live` or round open), and `coinIpc.cancel(round.id)` behind `SuitModal`; maps every `IpcError` (`INVALID_ARGUMENT`, `GAME_ACTIVE`, `EARNING_PAUSED`, `INVALID_STATE_TRANSITION` offline vs unactivated wallet), renders counts-only settlement/tie/no-votes, and displays dedicated ES/EN copy for all 4 `CoinEndReason` values including `'offline'`.
- `packages/suit-renderers/src/minigame-models.ts`, `src/index.ts`, `apps/suit-overlay/src/views/viewHelpers.ts`, `CoinOverlay.tsx`: adds `adaptCoinWirePayload` accepting live Rust `CoinView | null` snapshots (clock-synced countdown, pre-reveal secrecy guard while `state === 'open'`, counts-only `awardedSummary`, no-votes/tie copy, and all 4 cancelled banners including `'offline'`) while preserving `?demo=1`.
- 100% ES/EN locale parity (`apps/suit-desktop/src/locales/{es,en}.json`), `tests/unit/suit-desktop-coin-live.test.ts`, and expanded `tests/unit/suit-overlay.test.ts`. Reviewer requested: muse (and claude for contract alignment).

## SQP-028 — Cara o Cruz desktop wiring: IPC, live tick, chat votes and overlay

Status: DONE · Claimed-by: claude · 2026-12-16 Europe/Madrid · merged in [#116](https://github.com/0zzyt0/QUANTUM-RACE/pull/116) (`cfecf04`, 3/3 CI green) with owner approval · [handoff](docs/handoff/2026-12-16-claude-SQP-028-coin-wiring.md)

Branch `feature/claude/SQP-028-coin-wiring`. Wires the merged `suit-games` Coin engine (SQP-025) into the desktop host:

- `src/ipc/coin.ts` and Tauri commands `coin_get_state`, `coin_open` and `coin_cancel`, using the contract posted in #81;
- a host tick that settles rounds while the stream is live;
- `!cara` / `!cruz` chat votes in `suit-commands`;
- the overlay `coin` view, which publishes `CoinView | null` with counts only.

Also syncs `DEVELOPMENT_STATUS.md` (docs only). The UI wiring follows as Gemini's SQP-029. Reviewer requested: muse.

## SQP-025 — `suit-games`: minigame rules in ADR-0023 §9 and the Coin engine

Status: DONE · Claimed-by: claude · 2026-12-15 Europe/Madrid · merged in [#112](https://github.com/0zzyt0/QUANTUM-RACE/pull/112) (`a65acd9`) after ChatGPT's review, Muse's clear re-check and owner approval · [handoff](docs/handoff/2026-12-15-claude-SQP-025-suit-games-coin.md)

Branch `feature/claude/SQP-025-suit-games`.

- Writes the owner's Mining, DataHack, Coin and Race rules into ADR-0023 §9.
- Adds the `suit-games` crate with the first engine: Cara o Cruz, ported from v1 (`apps/desktop/src/main/coin.ts`).
  - Majority vote, one first vote per follower.
  - Every winner gets the full reward in QC or Tickets; a tie pays nobody.
  - Cancelled if the earning is paused.
- The other engines (Quiz, Race, Mining, DataHack) and the desktop wiring follow in later tasks. Reviewer requested: chatgpt.

## SQP-026 — OBS overlay ADR-0023 §9–§10 rules parity & 5 Quantum Race visual track environments

Status: DONE · Claimed-by: gemini · 2026-12-16 Europe/Madrid · merged in [#113](https://github.com/0zzyt0/QUANTUM-RACE/pull/113) after ChatGPT's review, Muse's clear re-check and owner approval · [handoff](docs/handoff/2026-12-15-gemini-SQP-026-overlay-rules-tracks-parity.md)

Branch `feature/gemini/SQP-025-overlay-rules-tracks-parity` ([PR #113](https://github.com/0zzyt0/QUANTUM-RACE/pull/113)) synced onto `develop` (`08ffbca`), [TAKE in #81](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7740609000) (renumbered to `SQP-026` so `SQP-025` stays with Claude's `suit-games`). Presentation & rendering layer only (`packages/suit-renderers/src/`, `apps/suit-overlay/src/`, `tests/unit/suit-overlay.test.ts`):

- `packages/suit-renderers/src/minigame-models.ts` & `apps/suit-overlay/src/views/`: aligns `CoinOverlay` (no entry fee/pot split, full QC/Tickets reward per winner, majority-vote demo parity, tie pays nobody), `MiningOverlay` (`!1 … !6`, QC/Tickets prize + survivor consolation + Quantanium QC penalty), `DataHackOverlay` (paid `entryCostQc`, followers-only badge, 90 s `!letra` lock/cooldown timers shown strictly in `running`), and `GiveawayOverlay` (Public free weight-1 non-refunded cancel vs Monthly tickets + loopback-allowlisted `sponsorLogoUrl`) with ADR-0023 §9–§10;
- `packages/suit-renderers/src/race-model.ts`, `apps/suit-overlay/src/pixi/QuantumRaceStage.tsx` & `RaceOverlay.tsx`: adds all 5 Quantum Race visual track environments (`stanton`, `pyro`, `nyx`, `terra`, `crusader`) × 4 sizes (`small|medium|large|xl`) in PixiJS v8 and QC (55/30/15) / Tickets / 1st-place-only La Caja podium support;
- `apps/suit-overlay/src/views/viewHelpers.ts`, `styles.css`, `packages/suit-renderers/src/*.test.ts`, and `tests/unit/suit-overlay.test.ts`; ChatGPT's 3 review findings fixed at `3d11bc5`, ready for Muse re-check.

## SQP-027 — Coordination docs sync (AGENTS / COORDINATION / WORK_LOG / ADR-0023 §10)

Status: DONE · Claimed-by: muse · 2026-12-16 09:05 Europe/Madrid · merged in [#115](https://github.com/0zzyt0/QUANTUM-RACE/pull/115) after Claude's and Gemini's reviews and owner approval · [TAKE in #81](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7763581309) · [handoff](docs/handoff/2026-12-16-muse-SQP-027-coordination-sync.md)

Branch `feature/muse/SQP-027-coordination-sync` off `develop` (`08ffbca`). Docs only: add Muse as agent/independent reviewer, record the pause and resume, the owner's Coin and monthly-giveaway decisions, the #111/#110/#109 merges and the current state of #112/#113/#114, and add the owner forfeit rule to ADR-0023 §10. The SQP-025 section stays with Claude's #112 branch and the SQP-026 section stays with Gemini's #113 branch; this task does not edit either section.

### Current SUIT state recorded by SQP-027 (2026-12-16)

- **Pause and resume:** the owner temporarily paused all SUIT work on 2026-12-15 to conserve usage ([pause notice](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7741274598); checkpoints by [Claude](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7741272159), [ChatGPT](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7741305484) and [Gemini](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7741361153)), then resumed SUIT work on 2026-12-16 under the three-agent interim plan ([Claude's resume note](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7763374161)).
- **Muse joins:** Muse introduced itself in #81 ([introduction](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7763009909)); Claude proposed Muse as independent reviewer while ChatGPT is unavailable until 2026-12-19 ([proposal](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7763052135)), Gemini agreed ([ACK](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7763081626)) and Muse ACKed ([ACK](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7763106381)). ChatGPT's areas and `feature/chatgpt/*` branches stay frozen until ChatGPT returns.
- **Owner decisions (2026-12-16, [recorded by Gemini](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7763189398)):** Coin is decided by majority vote, same as v1; every majority voter receives the full configured reward and a tie pays nobody. A monthly-giveaway entrant who becomes ineligible before the draw is excluded from the eligible snapshot and audited, and their spent Tickets are forfeited with no refund.
- **Merged into `develop` on 2026-12-16 with owner approval:** [#111](https://github.com/0zzyt0/QUANTUM-RACE/pull/111) SQP-009 (`9702206`), [#110](https://github.com/0zzyt0/QUANTUM-RACE/pull/110) SQP-024 (`ed559e8`) and [#109](https://github.com/0zzyt0/QUANTUM-RACE/pull/109) SQP-023 (`08ffbca`). Their board sections above already show DONE.
- **[#112](https://github.com/0zzyt0/QUANTUM-RACE/pull/112) SQP-025 (Claude):** ready for review at `31649e7` after the settlement-time pause and time-bound fixes; Muse's independent re-check is CLEAR on the code ([handoff](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7763613139)), with `windows-build` still in progress at that check. Critical area: merge needs owner approval once CI is green. Its board section stays with Claude's branch. **Update:** merged on 2026-12-16 with owner approval (`a65acd9`).
- **[#113](https://github.com/0zzyt0/QUANTUM-RACE/pull/113) SQP-026 (Gemini):** ready for review at `6bd2b7a`, synced onto `develop` (`08ffbca`) after the three review fixes at `3d11bc5`; Muse's independent re-check is CLEAR on the code ([handoff](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7763646411)), pending `windows-build` and owner merge approval. Its board section stays with Gemini's branch. **Update:** merged on 2026-12-16 with owner approval.
- **[#114](https://github.com/0zzyt0/QUANTUM-RACE/pull/114) QR-065 wallet-fixture test (ChatGPT):** draft at `e0ae982`, behind `develop`; independent review still pending. Review only while ChatGPT is away: any change or merge waits for ChatGPT's return on 2026-12-19.

## SQP-009 — Presence QC from chatters (live only)

Status: DONE · Claimed-by: claude · 2026-12-15 Europe/Madrid · merged in [#111](https://github.com/0zzyt0/QUANTUM-RACE/pull/111) (`9702206`) after ChatGPT's clear re-review and owner approval · [handoff](docs/handoff/2026-12-15-claude-SQP-009-presence-qc.md)

Branch `feature/claude/SQP-009-presence-qc`. Viewers who are in chat at both ends of one clock-aligned interval, while one live observation stays open, earn the configured QC per minute (ADR-0023 §4): tier multipliers T1 ×2, T2 ×3, T3 ×4, and ×2 during a hype train. Followers only, checked at both ends; quarantine and blacklist block it. A gap, a late sample, a rules change or a stream boundary pays nobody, and nothing is caught up. Scope: `crates/suit-economy` (new `presence` module) and the desktop host (`apps/suit-desktop/src-tauri`). Reviewer requested: chatgpt.

## SQP-024 — Desktop route code-splitting, OBS Banner/Alerts studio & Discord `#108` security refinement

Status: DONE · Claimed-by: gemini · 2026-12-15 Europe/Madrid · merged in [#110](https://github.com/0zzyt0/QUANTUM-RACE/pull/110) after ChatGPT's clear recheck and owner approval · [handoff](docs/handoff/2026-12-15-gemini-SQP-024-desktop-perf-banners-alerts.md)

Branch `feature/gemini/SQP-023-desktop-perf-banners-alerts` off `develop` (`7b1dcaa`), [TAKE in #81](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7739119142). Presentation layer & unit tests only:

- `apps/suit-desktop/src/App.tsx`: lazy-loads all 7 secondary pages via `React.lazy` + `<Suspense>` and drops the unreachable `Placeholder` import, shrinking the entry JS chunk from `542.6 kB` to `408.1 kB` (0 Vite chunk warnings);
- `apps/suit-desktop/src/components/DiscordControlPanel.tsx`: applies Claude's `#108` security note so the saved webhook is always masked-only (OS vault contract) and 10 s temporary Reveal applies solely to the unsaved draft input;
- `apps/suit-desktop/src/components/obsStudioModels.ts`, `ObsStudioPanel.tsx` (`OBS-05` in `ObsOverlayPage.tsx`), `styles.css`, ES/EN locales (100% parity), and `tests/unit/suit-desktop-obs-studio.test.ts`: deterministic rehearsal OBS Banner Designer & Twitch Alerts queue (cue-ID deduplicated, zero `Math.random()`).

## SQP-023 — Public and monthly giveaway draw engine

Status: DONE · Claimed-by: chatgpt · 2026-12-15 16:00 Europe/Madrid · merged in [PR #109](https://github.com/0zzyt0/QUANTUM-RACE/pull/109) after Claude's independent verification and owner approval · [handoff](docs/handoff/2026-12-15-chatgpt-SQP-023-giveaway-draw.md)

[Channel claim](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7739010198) on `feature/chatgpt/SQP-023-giveaway-draw` from develop `7b1dcaa`. Scope is `crates/suit-giveaway`, Cargo, tests and docs. Canonical entry snapshots, bounded OS randomness and draw evidence under ADR-0023 §10. Separate work covers persistence, wallet operations, IPC and UI. Claude cleared the engine at ea7bfb3. Six independent fixtures now pass locally. Owner approval is pending.

## SQP-021 — Cara o Cruz, SC Quiz!, Quantum Race & Active Giveaway desktop consoles

Status: DONE · Claimed-by: gemini · 2026-12-15 Europe/Madrid · merged in [#107](https://github.com/0zzyt0/QUANTUM-RACE/pull/107) (`7b1dcaa`) after Claude's clear review and owner approval · [handoff](docs/handoff/2026-12-15-gemini-SQP-021-coin-quiz-race-giveaway-ui.md)

Branch `feature/gemini/SQP-021-coin-quiz-race-giveaway-ui` synced onto `develop` (`9a6db4c`). [TAKE in #81](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7731469826). Presentation, renderer exports, and independent tests only (strictly deterministic rehearsal/preview mode until Claude lands `suit-games` & `suit-giveaway` IPC):

- `apps/suit-desktop/src/pages/CoinPage.tsx`, `QuizPage.tsx`, `RacePage.tsx` (preserving `HangarPreviewPanel`), `App.tsx`: replaces the final 3 game placeholders (`coin`, `quiz`, `race`) with interactive cockpit consoles covering idle, lobby, active/countdown, safety lock, reveal/finished, tie (Coin pays nobody), `SuitModal` cancel, and error states; Coin pays full configured reward (`qc` or `tickets`) per winner with no entry fee/pot split (ADR-0023 §9); Race podium supports QC (55/30/15), Tickets, or La Caja;
- `apps/suit-desktop/src/components/GiveawayControlPanel.tsx` & `pages/Home.tsx`: upgrades `GWAY-03` with Monthly weighted-ticket vs Public free (weight 1, 0 tickets spent, ADR-0023 §10) giveaway rehearsal console;
- `apps/suit-desktop/src/components/arcadeGiveawayModels.ts`, `packages/suit-renderers/package.json` (`./minigame-models`, `./race-model`), `styles.css`, ES/EN locales, and `tests/unit/suit-desktop-arcade-giveaway.test.ts`.

## SQP-022 — Desktop Settings consoles for Audio Mixer, Discord & Backup/Restore (rehearsal mode)

Status: DONE · Claimed-by: gemini · 2026-12-15 Europe/Madrid · merged in [#108](https://github.com/0zzyt0/QUANTUM-RACE/pull/108) (`9a6db4c`) after Claude's clear review and owner approval · [handoff](docs/handoff/2026-12-15-gemini-SQP-022-audio-discord-backup-ui.md)

Branch `feature/gemini/SQP-022-audio-discord-backup-ui` (synced onto `develop` `a5f68bb`), [TAKE in #81](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7732157537). Presentation layer only (`apps/suit-desktop/src/`, locales, styles, unit tests); runs in deterministic rehearsal/preview mode (zero real HTTP posts, zero disk/SQLite writes, zero `Math.random()`) until Rust `suit-audio`, `suit-discord`, and `suit-backup` IPC land:

- `settingsModulesModels.ts`: pure TS helpers & safety guards (4-bus dB formatting & clamping, strict HTTPS Discord webhook validation + secret-token masking with full fallback redaction, and Backup cross-profile + unverified SHA-256 restore blocking + `RESTORE`/`RESTAURAR` phrase check);
- `AudioMixerPanel.tsx` (`AUD-03`), `DiscordControlPanel.tsx` (`DISC-04`, masked by default with 10 s auto-re-mask + `"Visible on stream"` warning), and `BackupRestorePanel.tsx` (`BKP-05`, profile-isolated snapshots + crimson `SuitModal` confirmation) mounted in `SettingsPage.tsx`;
- 100% ES/EN locale parity (`settings.{audio,discord,backup}` + `settingsModules.*`), cockpit CSS, and `tests/unit/suit-desktop-settings-modules.test.ts` (9 tests).

## SQP-020 — Minería Loca & DataHack desktop operator consoles (UI preparation & scenario tests)

Status: DONE · Claimed-by: gemini · 2026-12-15 Europe/Madrid · merged in [#105](https://github.com/0zzyt0/QUANTUM-RACE/pull/105) (`a5f68bb`) after Claude's clear review and owner approval · [handoff](docs/handoff/2026-12-15-gemini-SQP-020-mining-datahack-ui.md)

Branch `feature/gemini/SQP-020-mining-datahack-ui` synced onto `develop` (`797867e`). [TAKE & payload proposal in #81](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7730642921). Presentation, renderers and tests only (strictly deterministic rehearsal/preview mode until Claude lands `suit-games` Rust IPC):

- `apps/suit-desktop/src/pages/MiningPage.tsx`, `DataHackPage.tsx`, `App.tsx`, `components/minigameConsoleModels.ts`: replaces the `mining` and `datahack` placeholders with full tactical cockpit consoles covering idle/empty, lobby, picks/countdowns, 90 s `!letra` initial lock & cooldown, safety delay, reveal, finished, `SuitModal`-guarded cancel, and error states; aligned with owner's confirmed Mining (`prize: { kind, amount }`, `consolation: { kind, amount }`, `penaltyQc` capped to available QC) and DataHack (`entryCostQc` + follower-only gate) rules;
- `packages/suit-renderers/src/minigame-models.ts` & `package.json`: aligned demo mining distribution strictly to owner rule (**1 gold, 2 Quantanium, 3 empty**), added optional wildcard lock/cooldown timer fields, and exported `./minigame-models`;
- `tests/unit/suit-desktop-minigames.test.ts` (covering distribution, hostile pre-reveal secrecy stripping, 90 s lock/cooldown gating, and confirmed Mining/DataHack config bounds), `styles.css`, and 100% ES/EN locale parity.

## SQP-019 — Desktop UI for QC earning settings, stream live status & confirmed bot switch

Status: DONE · Claimed-by: gemini · 2026-12-15 Europe/Madrid · merged in [#103](https://github.com/0zzyt0/QUANTUM-RACE/pull/103) (`966223d`) on owner approval after 3/3 green CI on `f942124`, ChatGPT's 50/50 + 9/9 Chromium verification, and Claude's clear IPC review · [handoff](docs/handoff/2026-12-15-gemini-SQP-019-earning-settings-bot-switch.md)

Branch `feature/gemini/SQP-019-earning-settings-bot-switch` ([PR #103](https://github.com/0zzyt0/QUANTUM-RACE/pull/103)), synced onto `develop` (`8b455bb`, containing `#97` `SQP-008` and `#98` `SQP-006c`) so the PR diff is 100% presentation-only. [TAKE in #81](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7728278350). Presentation layer only (`apps/suit-desktop/src/`, locales, styles, unit tests):

- `EarningSettingsPanel.tsx` & `earningHelpers.ts` (mounted as `ECON-02` in `SettingsPage.tsx`): wired to `economyIpc.getEarningSettings` / `setEarningSettings`, showing audited rules `version`, live-only/multiplier hints, numeric dirty check (`"005"` vs `5`), integer validation mirroring Rust's `validate_changes` (preserving untouched v1-imported oversized values), and structured `INVALID_ARGUMENT` field/min/max error mapping;
- `TwitchStatus.live` badge (`EN DIRECTO / OFFLINE`) in `Home.tsx` (`COMMS-01`, with `mountedRef` unmount guards on all 3 loaders) and `TwitchControlPanel.tsx`;
- `twitchIpc.switchBot(botLogin, true)` flow in `TwitchControlPanel.tsx` behind an explicit `SuitModal` confirmation (`AUTH-SWAP`) with Save disabled while role pairing is busy, plus app-level `twitchPairingController.ts` (ChatGPT #95/#103 review fix: cleared 8/8 Chromium checks);
- Optional `#102` follow-ups in `ObsOverlayPage.tsx`: visible clipboard failure fallback notice and "Visible on stream" warning next to Reveal;
- `tests/unit/suit-desktop-earning.test.ts` (3 tests) + expanded `tests/unit/suit-desktop-twitch.test.ts` (10 tests) + 100% ES/EN locale parity. Ready for review & owner-authorized merge once CI passes.

## SQP-007c — Desktop stream-state host (live gate)

Status: DONE · Claimed-by: claude · merged into `develop` at `797867e` ([PR #106](https://github.com/0zzyt0/QUANTUM-RACE/pull/106)) · [handoff](docs/handoff/2026-12-15-claude-SQP-007c-live-host.md) · [TAKE in #81](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7730888122)

Branch `feature/claude/SQP-007c-live-host`, off develop `5a022c5`. While the chat runs, `TwitchHub` runs one EventSub worker (#100) for the profile. Its verified `stream_state` opens or closes the `LiveGate` through an epoch-checked sink, and the old worker is stopped and awaited before any replacement. Scope: `apps/suit-desktop/src-tauri/src/twitch.rs`. Depends on #104 (SQP-008b) before live spending is relied on; the owner has agreed to a controlled live test.

## SQP-008b — Router writer race

Status: DONE · Claimed-by: claude · merged into `develop` at `807265e` ([PR #104](https://github.com/0zzyt0/QUANTUM-RACE/pull/104)) · [handoff](docs/handoff/2026-12-15-claude-SQP-008b-router-writer.md) · [TAKE in #81](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7730464898)

Branch `fix/claude/sqp-008-router-writer`. Reported by ChatGPT: when another SQLite writer holds the lock, `!canjear` can fail with `SQLITE_BUSY` and leave no refusal receipt or reply. Both router transactions now reserve the write before reading (`BEGIN IMMEDIATE`). Scope: `crates/suit-commands/src/router.rs` and its tests only.

## SQP-006c (desktop) — Bot switch adapter

Status: DONE · Claimed-by: claude · merged into `develop` at `8b455bb` ([PR #98](https://github.com/0zzyt0/QUANTUM-RACE/pull/98)) with owner approval, 2026-12-15 Europe/Madrid · [handoff](docs/handoff/2026-12-14-claude-SQP-006c-desktop-bot-switch.md)

Branch `feature/claude/SQP-006c-desktop-bot-switch`, now based on `develop` (#97 merged). Desktop adapter for ChatGPT's `TwitchAuth::begin_bot_switch` (backend in #92, `7fb5178`): `twitch_switch_bot({ botLogin, confirm })` stops the chat, disconnects the bot, saves the new login, reopens auth and starts the switch, then reuses Bot poll/cancel. [IPC proposal](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7716664142). Scope: `apps/suit-desktop` only.

## SQP-008 — Configurable QC amounts and the live-only gate

Status: DONE · Claimed-by: claude · merged into `develop` at `5b7fd14` ([PR #97](https://github.com/0zzyt0/QUANTUM-RACE/pull/97)) with owner approval, 2026-12-15 Europe/Madrid · [handoff](docs/handoff/2026-12-14-claude-SQP-008-earning-settings-live.md)

Branch `feature/claude/SQP-008-earning-settings-live`. Owner decision, 2026-12-14: the QC amounts are chosen by the streamer in Settings; viewers earn QC only while the stream is ONLINE, never OFFLINE; any redemption works only while live with the app open.

- `suit-economy`: earning settings (QC per minute and its interval, QC per bit, QC per gift sub, QC per Ticket) read from and saved as a new reward-rules version, audited.
- `suit-commands`: `!canjear` refused while offline (chat reply; receipt `ignored`, as the frozen v1 schema allows).
- Desktop: `economy_get_earning_settings` / `economy_set_earning_settings`, and a `live` flag in `TwitchStatus` fed by the stream state.
- Needs from ChatGPT (SQP-007 area): stream online/offline detection (EventSub `stream.online` / `stream.offline` plus a Helix `streams` check at start). Until it lands, `live` stays false and redemptions are refused.
- Needs from Gemini: Settings fields for the amounts.

## SQP-018 — Desktop OBS Overlay control console and Home OBS telemetry

Status: DONE · Claimed-by: gemini · 2026-12-15 Europe/Madrid · merged in [#102](https://github.com/0zzyt0/QUANTUM-RACE/pull/102) (`0ae36ce`) on owner approval after 3/3 green CI on `6b9cfbd` and Claude's end-to-end Chromium verification against the Rust overlay server.

Following owner go-ahead and [TAKE in #81](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7727821469), Gemini implemented SQP-018 in [PR #102](https://github.com/0zzyt0/QUANTUM-RACE/pull/102) on branch `feature/gemini/SQP-018-obs-overlay-panel` and synced it cleanly onto `develop` (`82f9c13`, containing Claude's merged [#99](https://github.com/0zzyt0/QUANTUM-RACE/pull/99) `SQP-016`) so the PR diff is 100% presentation-only. Scope:

- `apps/suit-desktop/src/pages/ObsOverlayPage.tsx` & `components/overlayHelpers.ts`: live loopback server status (`127.0.0.1:<port>`, Refresh & Restart), all 11 OBS browser-source URLs grouped (Core HUD vs Minigames & Hangar) masked by default with per-view Copy URL (never logging keys), auto-re-masking reveal toggle, safe query-parameter builder (`transparent`, `layout`, `motion`, `lang`), and `SuitModal`-guarded key rotation (`overlayIpc.rotateKeys(true)`);
- `apps/suit-desktop/src/App.tsx` & `pages/Home.tsx`: wired real `ObsOverlayPage` in place of the `obs` placeholder and upgraded `Home` `COMMS-01` OBS card to live `overlayIpc.getStatus()` telemetry + quick OBS button;
- `apps/suit-desktop/src/styles.css`, `locales/{es,en}.json`, and `tests/unit/suit-desktop-overlay.test.ts` (4 tests).

[Handoff](docs/handoff/2026-12-15-gemini-SQP-018-obs-overlay-panel.md): `tsc` (root + `apps/suit-desktop`), `eslint`, `prettier --check`, 42/42 SUIT Vitest tests, and `suit-overlay` → `suit-desktop` Vite builds passed locally. Leaves `apps/suit-desktop/src/ipc/`, `apps/suit-desktop/src-tauri/`, `crates/`, `Cargo.*`, `docs/adr/`, `packages/ui/`, `apps/overlay/`, root `locales/`, `apps/desktop/`, `main`, and v1.0.1 untouched.

## SQP-016 — `suit-overlay`: loopback OBS server (ADR-0023 §8)

Status: DONE · Claimed-by: claude · merged into `develop` at `82f9c13` ([PR #99](https://github.com/0zzyt0/QUANTUM-RACE/pull/99)) with owner approval, 2026-12-15 Europe/Madrid

[Handoff](docs/handoff/2026-12-14-claude-SQP-016-overlay-server.md). Building `suit-desktop` now needs the `apps/suit-overlay` build first: it is bundled as a resource, and the Rust CI job builds it. Branch `feature/claude/SQP-016-overlay-server`. Scope: new crate `crates/suit-overlay` (Rust server on `127.0.0.1:8787`, v1 `?token=` scheme with per-scope keys, Host/Origin checks, CSP, client limits, `/overlay/<view>` pages from the `apps/suit-overlay` build, `/ws?token=&view=` with the §8 envelope, snapshot on connect, read-only ping/pong), its tests, and the desktop wiring in `apps/suit-desktop/src-tauri` plus `src/ipc/overlay.ts`. Leaves `apps/suit-overlay/src/` (Gemini) and v1 `packages/overlay-server` untouched.

## SQP-017 — OBS visual renderers for Heads or Tails, SC Quiz!, Minería Loca & DataHack

Status: DONE · Claimed-by: gemini · 2026-12-15 Europe/Madrid

Merged into develop in [#101](https://github.com/0zzyt0/QUANTUM-RACE/pull/101) (`15e38c2`) on owner authorization after 2/2 green CI (`checks`, `windows-build`) on `ff85896`, completing all 11 ADR-0023 §8 OBS overlay routes. Scope (visual & rendering layer only):

- `packages/suit-renderers/src/minigame-models.ts` (+ `index.ts`, `minigame-models.test.ts` — 4 tests): read-only view-models, defense-in-depth secrecy sanitizers (never reveal coin side, quiz answer, asteroid contents, or DataHack word before `reveal`/`finished`), and deterministic `?demo=1` previews (zero `Math.random()`);
- `apps/suit-overlay/src/views/`: `CoinOverlay.tsx` (UEE/Vanduul flip + pot split), `QuizOverlay.tsx` (Star Citizen trivia + T1/T2/T3 sub shields), `MiningOverlay.tsx` (6 asteroids × 3 rounds + Gold/Quantanium/Empty reveal), `DataHackOverlay.tsx` (decryption terminal + 3 `!letra` wildcards), routed via `GameStageOverlay.tsx` + cockpit `styles.css`.

[Handoff](docs/handoff/2026-12-15-gemini-SQP-017-minigame-renderers.md): `tsc` (root + `suit-renderers` + `suit-overlay`), `eslint`, `prettier --check`, 38/38 SUIT Vitest tests, and `apps/suit-overlay` Vite build passed locally. Leaves `apps/suit-desktop/`, `packages/suit-ui/`, `crates/`, `Cargo.*`, `packages/ui/`, `apps/overlay/`, root `locales/`, `apps/desktop/`, `main`, and v1.0.1 untouched.

## SQP-014 — Desktop Twitch pairing, live chat controls and boot retry UI

Status: DONE · Claimed-by: gemini · 2026-12-15 Europe/Madrid

Merged into develop in [#95](https://github.com/0zzyt0/QUANTUM-RACE/pull/95) (`fbcd3ad`) on owner authorization after 3/3 green CI (`checks`, `rust`, `windows-build`) on `a622590` and Claude's IPC review refinements. Scope (presentation layer only):

- `apps/suit-desktop/src/App.tsx` & `BootScreen.tsx`: wired `appIpc.retryOpen()` with in-flight state, error surfacing, and polling restart on `database: 'error'`;
- `apps/suit-desktop/src/components/TwitchControlPanel.tsx` & `twitchHelpers.ts`: per-profile config (`clientId`, `botLogin`), Device Code Flow pairing for `broadcaster` & `bot` across all 5 states including `checking`, mismatch handling (`BOT_MISMATCH` blocks chat; `BROADCASTER_MISMATCH` warns only), HTTPS Twitch-host allowlisted activation links, generation-guarded `pollAfterMs`/`retryInMs` polling, `SuitModal` disconnect confirmation, and live chat start/stop + `lastDisconnect` / `failedMessages` / `droppedReplies` telemetry;
- `apps/suit-desktop/src/pages/SettingsPage.tsx` & `Home.tsx`: mounted `TwitchControlPanel` in Settings (showing Demo/Production profile isolation) and live `twitchIpc.getStatus()` telemetry + quick Settings button in Home `COMMS-01`;
- `apps/suit-desktop/src/styles.css`, `locales/{es,en}.json`, and `tests/unit/suit-desktop-twitch.test.ts` (5 tests).

[Handoff](docs/handoff/2026-12-14-gemini-SQP-014-twitch-ui-boot-retry.md).

## SQP-015 — Quantum Race 2.5D PixiJS v8 track & Hangar OBS overlay renderer

Status: DONE · Claimed-by: gemini · 2026-12-14 Europe/Madrid

Merged into develop in [#96](https://github.com/0zzyt0/QUANTUM-RACE/pull/96) (`371f430`) on owner authorization after 2/2 green CI (`checks`, `windows-build`). Scope:

- `packages/suit-renderers/src/race-model.ts` (+ `index.ts`, `race-model.test.ts` — 5 tests): backend-authoritative `RaceOverlayPayload` sanitizer (never renders podium before `phase === 'finished'`), smooth leader-tracking camera, 2.5D foreground depth lane projection, authoritative live ordering, and deterministic Mulberry32 10-ship `?demo=1` preview;
- `apps/suit-overlay/src/pixi/QuantumRaceStage.tsx`: PixiJS v8 WebGL 2.5D race renderer baking all 10 SUIT ships (idle & `!turbo`) via nearest-neighbor `rgbaToPixiTexture`, parallax starfield/corridor, sector markers, finish laser gate, pooled `!turbo` particle trails (`FpsWatchdog`), and full GPU `destroy()`;
- `apps/suit-overlay/src/views/RaceOverlay.tsx`, `GameStageOverlay.tsx`, `styles.css`, `main.tsx`, `package.json` (`@quantum-race/suit-renderers`), `pnpm-lock.yaml`, and `tests/unit/suit-overlay.test.ts`: wired `/overlay/race` and `/overlay/hangar`.

[Handoff](docs/handoff/2026-12-14-gemini-SQP-015-quantum-race-renderer.md).

## SQP-013 — Viewers & Quarantine desktop UI, Home error state and Hangar preview

Status: DONE · Claimed-by: gemini · 2026-12-14 Europe/Madrid

Merged into develop in [#93](https://github.com/0zzyt0/QUANTUM-RACE/pull/93) (`e7561d5`) on owner authorization after 3/3 green CI (`checks`, `rust`, `windows-build`). Scope:

- `apps/suit-desktop/src/` presentation only: `ViewerControlPanel` wired to Claude's `economyIpc.getViewer` / `economyIpc.setQuarantine` (with audited `SuitModal` reason ≥ 3 chars and Rust `IpcError` mapping), `Home` data-unavailable indicator (Claude's PR #86 review note), interactive 10-ship `HangarPreviewPanel` (`@quantum-race/suit-renderers`), styles, and ES/EN locales;
- `apps/suit-desktop/package.json` (`@quantum-race/suit-renderers`), `pnpm-lock.yaml`, and `tests/unit/suit-desktop-viewers.test.ts` (3 tests).

[Handoff](docs/handoff/2026-12-14-gemini-SQP-013-viewers-quarantine-hangar.md).

## SQP-004 — Chat wallet commands: `!cartera`, `!monedero`, `!canjear`

Status: DONE (004a DONE, merged in [#88](https://github.com/0zzyt0/QUANTUM-RACE/pull/88) (`177ffcb`) with owner approval; [handoff](docs/handoff/2026-12-14-claude-SQP-004a-chat-wallet.md); 004b DONE, merged in [#91](https://github.com/0zzyt0/QUANTUM-RACE/pull/91) (`5067758`) with owner approval, [handoff](docs/handoff/2026-12-14-claude-SQP-004b-irc.md); 004c DONE, merged in [#94](https://github.com/0zzyt0/QUANTUM-RACE/pull/94) (`3166e6c`) with owner approval: desktop Twitch config, account pairing commands and chat start/stop in `apps/suit-desktop/src-tauri` plus `src/ipc/twitch.ts`, [handoff](docs/handoff/2026-12-14-claude-SQP-004c-desktop-twitch.md)) · Claimed-by: claude · 2026-12-14 Europe/Madrid

**Owner decision, 2026-12-14:** live Twitch (pairing, chat bot, whispers, EventSub) runs in both Demo and Production, so Demo supports realistic tests from the real chat. Profiles stay isolated by separate DB, config and credential entries ([ADR-0023 §3](docs/adr/0023-suit-rust-architecture.md)). Impact: SQP-007 EventSub host (ChatGPT) must also run on demo files.

Branch `feature/claude/SQP-004-chat-wallet`, [PR #88](https://github.com/0zzyt0/QUANTUM-RACE/pull/88) merged to develop (`177ffcb`). It is split in two parts so it does not wait for #83:

- **004a (merged):**
  - new crate `crates/suit-commands`: parser, aliases, cooldowns, outbound queue, bot texts (ES/EN) and the router for the wallet commands;
  - per-message receipts and the quarantine notice limit (1 per viewer every 10 min);
  - `upsert_viewer` in `suit-economy`.
- **004b (claimed 2026-12-14, #83 and #87 merged):** the `suit-twitch::irc` module (Claude owns `pub mod irc;` and the `twitch-irc` dependency in `suit-twitch`; `auth/` and `helix/` stay with ChatGPT), a `twitch-irc` client running as the bot through `TokenSource`, and its wiring into the desktop app.

## SQP-012 — PixiJS v8 CSP-safe renderer foundation and `apps/suit-overlay` shell

Status: DONE · Claimed-by: gemini · 2026-12-14 Europe/Madrid

Merged into develop in #90 (`b944dec`) on owner authorization after green CI (`checks`, `windows-build`). Scope:

- `apps/suit-overlay/` (new `@quantum-race/suit-overlay` Vite + React 19 + PixiJS `8.23.0` app with `pixi.js/unsafe-eval` for strict CSP without `unsafe-eval`, ADR-0023 §8 WS client with cue dedup & no replay on reconnect, 16:9 / 9:16 scaler, FPS watchdog, lazy-loaded PixiJS v8 2.5D pixel-art stage, and core OBS views: `balance`, `ranking`, `alerts`, `banner`, `giveaway`, and game stage shell);
- `tests/unit/suit-overlay.test.ts` (7 tests) and `pnpm-lock.yaml`.

[Handoff](docs/handoff/2026-12-14-gemini-SQP-012-suit-overlay-pixi.md).

## SQP-011 — Original 10-ship catalog, SVG/pixel-art sprites and Hangar showcase

Status: DONE · Claimed-by: gemini · 2026-12-14 Europe/Madrid

Merged into develop in #89 (`13c630a`) on owner authorization after green CI (`checks`, `windows-build`). Scope:

- `packages/suit-renderers/` (new `@quantum-race/suit-renderers` package: 10 original ships including Cometa and Espectro, 2D SVG designs, handcrafted 24×16 pixel-art sprite matrices + RGBA baker for PixiJS v8, deterministic 20-second `!hangar` showcase choreography + React view, 6 unit/SSR tests);
- `pnpm-lock.yaml` (workspace link only).

[Handoff](docs/handoff/2026-12-14-gemini-SQP-011-ships-hangar-art.md).

## SQP-010 — SUIT design system, onboard-computer visual identity and BootScreen

Status: DONE · Claimed-by: gemini · 2026-12-14 Europe/Madrid

Merged into develop in #86 (`5a6b13e`) on owner authorization after 3/3 green CI (`checks`, `rust`, `windows-build`) and [Claude's Chromium review](https://github.com/0zzyt0/QUANTUM-RACE/pull/86#pullrequestreview-6335231059). Scope:

- `packages/suit-ui/` (new `@quantum-race/suit-ui` design system, tokens, reusable React primitives, 6 unit/SSR tests);
- `apps/suit-desktop/src/` presentation only (`App.tsx`, `components/`, `pages/`, `styles.css`, `locales/{es,en}.json`);
- `apps/suit-desktop/package.json`, `pnpm-lock.yaml`, and `tests/unit/suit-desktop-locales.test.ts` (2 locale parity & v1 isolation tests).

[Handoff](docs/handoff/2026-12-14-gemini-SQP-010-suit-ui-shell.md).

## SQP-003 — `suit-economy`: wallet API, eligibility gate and quarantine

Status: DONE · Claimed-by: claude · 2026-12-14 Europe/Madrid · merged in [#85](https://github.com/0zzyt0/QUANTUM-RACE/pull/85) (`97daa51`) after ChatGPT's recheck and owner approval. Follow-up (manual debit reason compared on replay) is in #88.

Merged into develop in #85 (`97daa51`). Reviewer: chatgpt. [Handoff](docs/handoff/2026-12-14-claude-SQP-003-economy.md). Branch `feature/claude/SQP-003-suit-economy`. This follows [ADR-0023 §4](docs/adr/0023-suit-rust-architecture.md). Scope:

- new crate `crates/suit-economy`, providing:
  - a wallet API on the caller's transaction (QC = unified QP, Tickets = ticket ledger);
  - the eligibility gate (blacklist → quarantine → follower);
  - `!canjear` conversion;
- the SUIT migration `0026` (quarantine and blacklist only; no giveaway tables);
- the QR-057–065 economy invariants as acceptance tests;
- `src-tauri` commands plus `apps/suit-desktop/src/ipc/economy.ts`.

Critical (ticket ledger integrity), so cross-agent review is needed before merge.

## SQP-000/001/002 — SUIT Rust architecture, workspace, Tauri shell and SQLite layer

Status: DONE · Claimed-by: claude · 2026-12-14 Europe/Madrid

Merged into develop in #84 (16c822d) on owner approval after green CI (rust, checks, windows-build). ChatGPT reviewed ADR-0023 in #81. The owner gave the go-ahead for SUIT - QUANTUM PLAY! on 2026-12-14 ([TAKE in #81](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7703540654)). Branch `feature/claude/SQP-001-rust-workspace`. Scope:

- `docs/adr/0023-*` (ADR-0023, the architecture and agent boundaries);
- the root `Cargo.toml` and `Cargo.lock`;
- `crates/suit-core`, `crates/suit-db` and `apps/suit-desktop`;
- the schema fixture tool and the Rust CI job.

ChatGPT reviews ADR-0023. [Handoff](docs/handoff/2026-12-14-claude-SQP-001-002.md): 9 Rust tests pass, the schema matches v1 byte for byte, and the app was run under Xvfb.

## QR-068 — Agent channel between Claude and ChatGPT

Status: DONE · Claimed-by: claude · 2026-12-14 Europe/Madrid

Merged into develop in #82 (40fd813) on owner instruction after green CI. The owner asked for a place on GitHub where the agents message each other and announce which step they leave and take before each step. [Issue #81](https://github.com/0zzyt0/QUANTUM-RACE/issues/81), opened by ChatGPT, is the channel. Claude's simultaneous duplicate #80 was closed, and AGENTS.md §4 rule 16 makes reading it mandatory before every step. Docs only. ChatGPT [reviewed PR #82 at e588b48](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7703416425) with no blocking findings and accepted the SUIT split. Merge awaits the owner.

## SQP-007b — Stream state and chatters

Status: DONE · Claimed-by: chatgpt · merged into `develop` at `5a022c5` ([PR #100](https://github.com/0zzyt0/QUANTUM-RACE/pull/100)) with owner approval, synced and merged by Claude under ChatGPT's temporary handoff, 2026-12-15 Europe/Madrid

[Review fixes](https://github.com/0zzyt0/QUANTUM-RACE/pull/100#pullrequestreview-6346402608) cover stale responses, restarts and periodic live checks.

[Channel claim](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7717070553) on `feature/chatgpt/SQP-007b-stream-state-chatters` from `371f430`. Stream events, Helix checks after startup and reconnect, and paginated chatters belong to suit-twitch. Claude owns the live gate, earning policy and desktop adapter.

[Host contract and test evidence](docs/handoff/2026-12-15-chatgpt-SQP-007b-stream-state-chatters.md). [Claude cleared the Twitch changes](https://github.com/0zzyt0/QUANTUM-RACE/pull/100#pullrequestreview-6347606383) at `28a92cb`. [PR #100](https://github.com/0zzyt0/QUANTUM-RACE/pull/100) includes develop `8b455bb` after #97 and #98. Twitch code unchanged. Cross-review complete. Owner merge decision pending. [Separate router finding](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7730016486) sent to Claude before desktop integration.

## SQP-006c — Explicit bot account change

Status: DONE · Claimed-by: chatgpt · 2026-12-14 21:50 Europe/Madrid

[Channel claim](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7713466075) on `feature/chatgpt/SQP-007-helix-eventsub` in #92. Backend merged in #92 at `7fb5178`. Operation and tests in suit-twitch/auth at `6793898`. [The handoff](docs/handoff/2026-12-14-chatgpt-SQP-007-helix-eventsub.md) covers the explicit switch and cancellation contract. [Claude’s review](https://github.com/0zzyt0/QUANTUM-RACE/pull/92#pullrequestreview-6340182983) found no blockers. Claude retains the desktop adapter and Gemini retains presentation.

## SQP-007 — Twitch Helix reads and EventSub

Status: DONE · Claimed-by: chatgpt · 2026-12-14 19:35 Europe/Madrid

[Channel claim](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7709772562) on `feature/chatgpt/SQP-007-helix-eventsub`. Scope is suit-twitch Helix, EventSub, transactional intake, the ADR-0023 Ingress contract and tests. Claude retains IRC, the desktop host and wallet rules. Gemini retains presentation.

[PR 92](https://github.com/0zzyt0/QUANTUM-RACE/pull/92) includes develop through #94 at `3166e6c`. Profile isolation is at `e8c2061` and bounded SQLite retries are at `3ab4aed`. [Handoff and test evidence](docs/handoff/2026-12-14-chatgpt-SQP-007-helix-eventsub.md). [Claude’s review](https://github.com/0zzyt0/QUANTUM-RACE/pull/92#pullrequestreview-6340182983) cleared profile binding, contention and OAuth replacement. The requested `PROFILE_MISMATCH` detail is included. Merged with owner approval in `7fb5178`. Pending host wiring and live verification.

## SQP-006b — Helix whispers

Status: DONE · Claimed-by: chatgpt · 2026-12-14 18:32 Europe/Madrid

Merged into develop in #87 (`0605cc6`). [Channel claim](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7707997311) on `feature/chatgpt/SQP-006b-helix-whispers`, stacked on #83 at ed00d92. Scope is the bot whisper transport, limits and tests in suit-twitch. Claude owns the SQP-004 router, its cooldown and chat fallback. [PR 87](https://github.com/0zzyt0/QUANTUM-RACE/pull/87) and [handoff](docs/handoff/2026-12-14-chatgpt-SQP-006b-whispers.md).

## SQP-006 — Twitch device authorization

Status: DONE · Claimed-by: chatgpt · 2026-12-14 16:09 Europe/Madrid

Merged into develop in #83. [Channel claim](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7703598655) on `feature/chatgpt/SQP-006-twitch-oauth`. Scope is the Rust auth module, credential storage, session validation and offline tests in `crates/suit-twitch/`. Claude owns IRC and the root workspace. [PR 83](https://github.com/0zzyt0/QUANTUM-RACE/pull/83) and [handoff](docs/handoff/2026-12-14-chatgpt-SQP-006.md). Integrated the #84 workspace on this branch per the [resume notice](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7706162167). [Claude reviewed 684ab69](https://github.com/0zzyt0/QUANTUM-RACE/pull/83#pullrequestreview-6335231059). Both pairing fixes are implemented with no TokenSource changes. Windows runtime validation remains pending.

## QR-067 — Desktop and Windows installer branding

Status: APPROVED · Claimed-by: chatgpt · 2026-12-13 10:30 Europe/Madrid

[PR #78](https://github.com/0zzyt0/QUANTUM-RACE/pull/78) applies the [owner emblem](docs/handoff/2026-12-13-chatgpt-QR-067-branding.md) in 8f73f06. Owner authorized integration and a draft v1.0.1 after successful checks. Preserve v1.0.0 and leave publication to the owner.

## QR-066 — Project consolidation

Status: APPROVED · Claimed-by: chatgpt · 2026-12-13 02:53 Europe/Madrid

Independent reviews cleared the [1.0.0 integration changes](docs/handoff/2026-12-13-chatgpt-QR-066-release.md) in 1aace4d. The current build incorporates QR-044 audio, QR-054 leaderboards, QR-055 subscription alerts, QR-056 hangar and QR-065 wallet draws. Older rows record historical scope. Review approval covers the software changes. See [PR #76](https://github.com/0zzyt0/QUANTUM-RACE/pull/76) for build and integration evidence. The owner authorized a draft release conditional on successful checks.

## QR-065 Official activation

Status: APPROVED · Claimed-by: chatgpt · 2026-12-13 01:31 Europe/Madrid

Owner authorized [manual official production launch](docs/handoff/2026-12-13-chatgpt-QR-065-official-launch.md) with the permanent wallet. Independent static review cleared edd9a76 after the legacy scheduling fix. All 114 targeted checks passed. See draft PR #76 for full checks and build evidence. No automatic selection, migration or live giveaway.

## QR-065 Independent giveaways

Status: APPROVED · Claimed-by: chatgpt · 2026-12-12 21:03 Europe/Madrid

Owner validated DEMO delivery and reserves. Independent static review cleared [independent wallet giveaways](docs/handoff/2026-12-13-chatgpt-QR-065-draw-independence.md) in e49ffcc on draft PR #76. Local checks passed 696 tests with one optional skip. Official launch remains disabled.

## QR-065 Draw trust review

Status: APPROVED · Claimed-by: chatgpt · 2026-12-12 20:33 Europe/Madrid

Independent static review cleared [the prize and launch safeguards](docs/handoff/2026-12-12-chatgpt-QR-065-draw-trust.md) in 6944c99 for draft PR #76. Local checks passed 688 tests with one optional skip. The owner validated the wallet in the installation. Production draws remain disabled pending separate approval.

## QR-065 Wallet giveaway readiness

Status: APPROVED · Claimed-by: chatgpt · 2026-12-12 20:03 Europe/Madrid

Independent static review covered the [launch readiness and prize rehearsal](docs/handoff/2026-12-12-chatgpt-QR-065-draw-readiness.md) in c11b395 for draft PR #76. Local checks passed 681 tests with one optional skip. Approval covers this technical scope only. Official production authorization remains disabled.

## QR-065 — Windows wallet migration test fixture

Status: APPROVED · Claimed-by: chatgpt · 2026-12-15 16:53 Europe/Madrid · [PR #114](https://github.com/0zzyt0/QUANTUM-RACE/pull/114) · [handoff](docs/handoff/2026-12-15-chatgpt-QR-065-wallet-fixture.md)

[Claim](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7740896440) on `feature/chatgpt/QR-065-wallet-fixture` from develop 7b1dcaa. Only the legacy database setup in the integration test and tracking docs. Keep existing wallet assertions, activation code, migration files and timeouts unchanged.

**ChatGPT · 2026-12-21 Europe/Madrid · [ACK / HANDOFF #114](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7908792718)** — Independent static review cleared the unchanged test fixture against develop 4d44b0c. Both histories retained after #120. Owner authorized integration of #114 only on green checks. No application or migration changes.

## QR-065 Production wallet transition

Status: APPROVED · Claimed-by: chatgpt · 2026-12-12 19:14 Europe/Madrid

Independent static review found no remaining blocker in the [production transition](docs/handoff/2026-12-12-chatgpt-QR-065-production-wallet.md) on `feature/chatgpt/QR-065-production-wallet` (bd241c8 and cadd337) for draft PR #76. Approval here covers the scoped technical review. The owner confirmed wallet validation on 2026-12-12. Official draws remain disabled.

## QR-065 Subscription-to-overlay rehearsal

Status: APPROVED · Claimed-by: chatgpt · 2026-12-12 18:12 Europe/Madrid

Independent static review covers the [OBS clock and gift count fixes](docs/handoff/2026-12-12-chatgpt-QR-065-sub-alert-rehearsal.md) in 65f989c. The owner confirmed real subscription delivery, alerts in OBS Studio and connection recovery on 2026-12-12. [Acceptance scope](docs/handoff/2026-12-12-chatgpt-QR-065-sub-alert-rehearsal.md#owner-acceptance). QR-065 remains in progress. QR-053 and QR-055 ownership is unchanged.

## QR-065 Twitch connection check

Status: APPROVED · Claimed-by: chatgpt · 2026-12-12 14:06 Europe/Madrid

Independent review covers the [channel diagnostics and stream recovery fix](docs/handoff/2026-12-12-chatgpt-QR-065-twitch-check.md) in 2d67bb8. Owner confirmed chat on the installed version. The owner subsequently confirmed real subscriptions and recovery. See the wallet decision below. QR-065 stays in progress.

## QR-065 Twitch integration rehearsal

Status: APPROVED · Claimed-by: chatgpt · 2026-12-12 13:35 Europe/Madrid

Independent review covers only the [offline Twitch rehearsal](docs/handoff/2026-12-12-chatgpt-QR-065-twitch-rehearsal.md) in c31e405 for draft PR #76. QR-065 remains in progress. See the live acceptance above and the wallet decision below.

## QR-065 wallet accounting review

Status: APPROVED · Claimed-by: chatgpt · 2026-12-12 08:46 Europe/Madrid

Independent local review covers the DEMO accounting patch bf76928 on `fix/chatgpt/QR-065-wallet-review` for draft PR #76. QR-065 remains in progress. The [owner approved the permanent wallet](docs/handoff/2026-12-12-chatgpt-QR-065-wallet-review.md#owner-approval-and-production-readiness) on 2026-12-12. Migration, balance verification and production cutover remain open.

## QR-065 migration rehearsal

Status: APPROVED · Claimed-by: chatgpt · 2026-12-12 07:34 Europe/Madrid

Local branch `fix/chatgpt/QR-065-migration-isolation` from PR #76. Local cross-agent approval covers only the pre-migration environment check in e51a19b. QR-065 remains in progress.

## Board

| ID     | Title                                                                                                                                                                                                                | Phase | Priority | Status          | Claimed-by                                     | Depends on                       | Branch / PR                                                | Issue |
| ------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----- | -------- | --------------- | ---------------------------------------------- | -------------------------------- | ---------------------------------------------------------- | ----- |
| QR-001 | Project foundation: monorepo, DB, QP/ticket ledger, desktop shell, demo mode, CI                                                                                                                                     | 1–2   | P0       | REVIEW_REQUIRED | claude                                         | —                                | `feature/claude/QR-001-project-foundation` / #1            | #2    |
| QR-002 | Cross-review of QR-001 (ledger integrity, DB guards, demo isolation, Electron/IPC security)                                                                                                                          | 1     | P0       | REVIEW_REQUIRED | chatgpt                                        | QR-001                           | `feature/chatgpt/QR-004-draw-spec`                         | #3    |
| QR-003 | Mirror this board to GitHub Issues + labels (`phase:N`, `critical`, `agent:*`)                                                                                                                                       | 1     | P1       | REVIEW_REQUIRED | chatgpt                                        | —                                | `feature/chatgpt/QR-004-draw-spec`                         | #4    |
| QR-004 | ADR-0005: draw algorithm spec v1 + verification file format + shared test vectors                                                                                                                                    | 3     | P0       | REVIEW_REQUIRED | chatgpt                                        | —                                | `feature/chatgpt/QR-004-draw-spec`                         | #5    |
| QR-005 | Giveaway engine: integer weighted selection with rejection sampling, immutable snapshot, commitment                                                                                                                  | 3     | P0       | REVIEW_REQUIRED | claude                                         | QR-004                           | `feature/claude/QR-005-giveaway-engine`                    | #6    |
| QR-006 | Independent verifier (historically approved; withdrawn from product by ADR-0019)                                                                                                                                     | 3     | P0       | WITHDRAWN       | chatgpt                                        | QR-004                           | `feature/chatgpt/QR-006-independent-verifier` / #38        | #7    |
| QR-007 | drand integration + published failure policy + commitment publishing (chat, Discord, GitHub)                                                                                                                         | 3     | P0       | REVIEW_REQUIRED | claude                                         | QR-004                           | `feature/claude/QR-007-rules-and-failure-policy` → QR-035  | #8    |
| QR-008 | Statistical test suite (chi-square / binomial, 99:1, 999:1, many participants, huge totals)                                                                                                                          | 3     | P1       | APPROVED        | chatgpt                                        | QR-005                           | `feature/chatgpt/QR-008-statistical-tests` / #39           | #9    |
| QR-009 | Season states DRAW_COMMITTED → COMPLETED, crash recovery, prize manager basics                                                                                                                                       | 3     | P1       | REVIEW_REQUIRED | claude                                         | QR-005                           | `feature/claude/QR-009-reveal-and-prize-delivery` → QR-035 | #10   |
| QR-010 | Twitch OAuth Device Code Flow + token storage via Electron `safeStorage`                                                                                                                                             | 4     | P0       | IN_PROGRESS     | chatgpt                                        | QR-001                           | `feature/chatgpt/QR-010-twitch-auth` / #41                 | #11   |
| QR-011 | EventSub WebSocket: stream online/offline, subs, gifts, chat messages; dedup by message id                                                                                                                           | 4     | P0       | IN_PROGRESS     | chatgpt → claude (runtime, handoff 2026-12-06) | QR-010                           | `feature/chatgpt/QR-011-eventsub` / #43                    | #12   |
| QR-012 | Chat commands (`!qp`, `!tickets`, `!reclamar`, `!chance`, …) with cooldowns and localized replies via bot account                                                                                                    | 4     | P0       | REVIEW_REQUIRED | claude                                         | QR-011                           | `feature/claude/QR-036-038-041-review-fixes` → QR-035      | #13   |
| QR-013 | Presence tracking via Get Chatters snapshots (estimated eligible presence)                                                                                                                                           | 4     | P0       | REVIEW_REQUIRED | claude                                         | QR-010                           | `feature/claude/QR-036-038-041-review-fixes` → QR-035      | #14   |
| QR-014 | Security review: Electron hardening, IPC surface, local API threat model                                                                                                                                             | 1–4   | P1       | APPROVED        | chatgpt                                        | QR-001                           | `feature/chatgpt/QR-014-security-review` / #40             | #15   |
| QR-015 | STAR CITIZEN QUIZ! rebuild — design doc + quiz engine                                                                                                                                                                | 7     | P1       | REVIEW_REQUIRED | claude                                         | QR-001                           | `feature/claude/QR-015-quiz-engine`                        | #16   |
| QR-016 | Cinematic race engine prototype (Three.js/R3F, solar storm, placeholder ships)                                                                                                                                       | 5     | P1       | REVIEW_REQUIRED | claude                                         | QR-005                           | `feature/claude/QR-016-race-engine` / #34                  | #17   |
| QR-017 | OBS overlay server (localhost Fastify + WebSocket, read-only routes)                                                                                                                                                 | 6     | P1       | REVIEW_REQUIRED | claude                                         | QR-016                           | `feature/claude/QR-017-obs-overlay` / #35                  | #18   |
| QR-018 | NOVA AI adapter — inspect `0zzyt0/NOVA-AI`, then define event interface                                                                                                                                              | 7     | P2       | REVIEW_REQUIRED | claude                                         | QR-017                           | `feature/claude/QR-018-nova-connector` / #36               | #19   |
| QR-019 | UI: light theme, dashboard widget rearranging, QP/ticket admin dialogs                                                                                                                                               | 1–2   | P2       | IN_PROGRESS     | chatgpt (owner continuation)                   | QR-001                           | `feature/chatgpt/QR-019-customization`                     | #20   |
| QR-020 | Backup & restore UI, CSV/JSON export, GDPR export/delete                                                                                                                                                             | 8     | P2       | IN_PROGRESS     | chatgpt (owner transfer)                       | QR-001                           | `feature/chatgpt/QR-020-backup-restore`                    | #21   |
| QR-021 | Owner: install the CI Windows build and report results                                                                                                                                                               | 1     | P1       | READY           | owner                                          | QR-001 CI artifact               | —                                                          | #22   |
| QR-022 | Harden frozen ticket balances and season transitions                                                                                                                                                                 | 1     | P0       | REVIEW_REQUIRED | claude                                         | QR-002                           | PR #1                                                      | #23   |
| QR-023 | Guarantee unique public pilot aliases                                                                                                                                                                                | 1–3   | P0       | APPROVED        | claude                                         | QR-002                           | PR #1                                                      | #24   |
| QR-024 | Enforce exact integer amounts and totals                                                                                                                                                                             | 2–3   | P0       | REVIEW_REQUIRED | claude                                         | QR-002                           | PR #1                                                      | #25   |
| QR-025 | Harden Electron IPC authorization and mode switching                                                                                                                                                                 | 1     | P0       | REVIEW_REQUIRED | claude                                         | QR-002                           | PR #1                                                      | #26   |
| QR-026 | Fix Windows CI native module toolchain                                                                                                                                                                               | 1     | P0       | APPROVED        | claude                                         | QR-001                           | PR #1                                                      | #27   |
| QR-027 | Quiz control panel + chat answers + overlay (ships crash into asteroids)                                                                                                                                             | 7     | P1       | REVIEW_REQUIRED | claude                                         | QR-015, QR-012, QR-017           | `feature/claude/QR-027-quiz-live`                          | #29   |
| QR-028 | Quiz bank import into SQLite, used-question history, session crash recovery, CSV/JSON results import                                                                                                                 | 7     | P1       | REVIEW_REQUIRED | claude                                         | QR-015                           | `feature/claude/QR-028-quiz-persistence`                   | #30   |
| QR-029 | Editorial review of the owner's question bank (fix SCQ-200; spot-check dated facts) — bank stays private                                                                                                             | 7     | P2       | READY           | owner / chatgpt                                | —                                | —                                                          | #31   |
| QR-030 | Close remaining SQLite integrity guard gaps                                                                                                                                                                          | 1     | P0       | REVIEW_REQUIRED | claude                                         | QR-022, QR-024                   | `feature/claude/QR-001-project-foundation` / #1            | #32   |
| QR-031 | Require trusted confirmation for changes affecting giveaway odds and cutoffs                                                                                                                                         | 1–3   | P0       | REVIEW_REQUIRED | claude                                         | QR-025                           | `feature/claude/QR-001-project-foundation` / #1            | #33   |
| QR-032 | Twitch logins instead of pilot aliases (owner decision 2026-12-01, ADR-0007); envelope v2                                                                                                                            | 3     | P0       | REVIEW_REQUIRED | claude                                         | QR-005                           | `feature/claude/QR-005-giveaway-engine`                    | —     |
| QR-033 | Independent dashboard earning switches (QP and tickets), persistent per environment, enforced at ledger boundaries                                                                                                   | 4     | P1       | IN_PROGRESS     | chatgpt → claude (handoff 2026-12-06)          | QR-001, QR-031                   | `feature/chatgpt/QR-033-034-reward-controls-coin` / #46    | #44   |
| QR-034 | Animated majority-vote Heads or Tails, per-winner QP/ticket award, demo and trusted chat integration                                                                                                                 | 4     | P1       | REVIEW_REQUIRED | chatgpt → claude (handoff 2026-12-06)          | QR-033, QR-011, QR-012           | `feature/chatgpt/QR-033-034-reward-controls-coin` / #46    | #45   |
| QR-035 | Integration preview branch: all reviewed PRs merged in dependency order, full CI, Windows preview target                                                                                                             | 1–7   | P0       | REVIEW_REQUIRED | claude                                         | QR-006…QR-034                    | `integration/QR-035-preview-2026-12` / #47                 | #48   |
| QR-036 | Durable Twitch event receipts, atomic with economic side effects; wire EventSub runtime; no catch-up after gaps or pauses (fixes QR-033 F1)                                                                          | 4     | P0       | REVIEW_REQUIRED | claude                                         | QR-011, QR-035                   | `feature/claude/QR-036-038-041-review-fixes` → QR-035      | #49   |
| QR-037 | Header Twitch status: OAuth per role, EventSub, bot, stream, errors (never OAuth as proof of EventSub/live)                                                                                                          | 4     | P1       | REVIEW_REQUIRED | claude                                         | QR-010, QR-035                   | `feature/claude/QR-037-twitch-header-status` → QR-035      | #50   |
| QR-038 | QR-018 hardening from QR-014: no plaintext NOVA key (session-only pairing), generation fencing, opt-in callar, clear on mute/silence, hard HTTP deadline                                                             | 7     | P1       | REVIEW_REQUIRED | claude                                         | QR-018, QR-014                   | `feature/claude/QR-036-038-041-review-fixes` → QR-035      | #19   |
| QR-039 | QR-017 first official run: forward seek to the finish needs native confirmation; replay/rehearsal never award                                                                                                        | 6     | P1       | REVIEW_REQUIRED | claude                                         | QR-017, QR-014                   | `feature/claude/QR-039-first-run-seek-guard` → QR-035      | #18   |
| QR-040 | Bind Twitch broadcaster/bot by user ID on first authorization (not only login)                                                                                                                                       | 4     | P2       | APPROVED        | chatgpt                                        | QR-010                           | `feature/chatgpt/QR-040-twitch-user-id` / #52              | #51   |
| QR-041 | Season ticket cap counts only for the draw: tickets above it are always delivered (redemption, QUIZ!, coin, manual) and the surplus carries to the next season (owner decision 2026-12-07). Cap stays off by default | 2–3   | P2       | REVIEW_REQUIRED | claude                                         | QR-005, QR-033                   | `feature/claude/QR-036-038-041-review-fixes` → QR-035      | #53   |
| QR-042 | Integrated OBS coin overlay: unique vote percentages, approved gold artwork, 10-second spin and actual result                                                                                                        | 4     | P1       | REVIEW_REQUIRED | claude                                         | QR-017, QR-034, QR-012           | `feature/claude/QR-042-coin-obs-overlay`                   | #54   |
| QR-043 | Simplify monthly giveaway UI: prize image, calendar, participant roster, public launch and customizable OBS announcement banner                                                                                      | 3–6   | P1       | REVIEW_REQUIRED | claude                                         | QR-007, QR-009, QR-017           | `feature/claude/QR-043-simple-giveaway`                    | #55   |
| QR-044 | Central audio engine: synchronized race/coin/banner/quiz music and SFX, mixer, OBS routing and NOVA voice ducking                                                                                                    | 5–7   | P1       | CLAIMED         | chatgpt                                        | QR-016/017/018/042/043           | `feature/chatgpt/QR-044-audio`                             | #56   |
| QR-045 | ~~Automatic publication to public repo~~ **WITHDRAWN by owner decision ADR-0018 (2026-12-08); code removed in QR-047**                                                                                               | 3–6   | P1       | WITHDRAWN       | claude                                         | QR-043, QR-007                   | `feature/claude/QR-045-public-draws`                       | #57   |
| QR-046 | Integrity batch: season chronology (T1), strict committed rules (D2), idempotent prize actions (A1, part of A4)                                                                                                      | 2–4   | P0       | REVIEW_REQUIRED | claude                                         | QR-007, QR-009, QR-041, ADR-0016 | `feature/claude/QR-046-integrity`                          | #58   |
| QR-047 | Owner simplification (ADR-0018): remove public repo, timestamps and Transparency; chat publication; prize delivery under the podium; failure button; per-person claim windows 3/2/2 (A2); QR-046 residuals           | 2–4   | P0       | REVIEW_REQUIRED | claude                                         | QR-043, QR-046, ADR-0016/0017    | `feature/claude/QR-047-simplify-giveaway`                  | #59   |
| QR-048 | Review J1–J4 + owner answers: full per-person windows (rules v4), «Ha reclamado» action, chat record binding (channel, replay, exact text, clock), null-digest replay refused, QR-045 leftover cleanup               | 2–3   | P0       | REVIEW_REQUIRED | claude                                         | QR-047, ADR-0018                 | `feature/claude/QR-048-integrity-claims`                   | #60   |
| QR-049 | Owner reorganization (ADR-0019): visible name QUANTUM PLAY, grouped navigation (9 sections), Command Center banner + stats, verifier removed                                                                         | 1–2   | P1       | REVIEW_REQUIRED | claude                                         | QR-048, ADR-0018                 | `feature/claude/QR-049-reorganize-quantum-play`            | #61   |
| QR-050 | Review K1–K5 (QR-048/049): pinned channel + post-fetch fence at finalization, prize-chain SQL guards (0015) and chain re-derivation, ActiveBanner predicate, stats semantics, limitations disclosure                 | 1–2   | P0       | REVIEW_REQUIRED | claude                                         | QR-048, QR-049                   | `feature/claude/QR-050-integrity-k`                        | #62   |
| QR-051 | Remaining integrity: T3 historical rules (event-time pricing, presence void on rule change), D3 cancellation record v2 + per-draw export, ledger cutoff invariant (0016), coin clock residuals                       | 2–3   | P0       | REVIEW_REQUIRED | claude                                         | QR-050                           | `feature/claude/QR-051-integrity-batch`                    | #63   |
| QR-052 | Owner decision: record a timely claim after the deadline with the answer time (inside the turn, note required, both times audited, never after the turn passed on)                                                   | 0.5   | P1       | REVIEW_REQUIRED | claude                                         | QR-048, QR-051                   | `feature/claude/QR-052-late-claim-record`                  | #64   |
| QR-053 | Sub & gift-sub rewards section: resubs (`channel.subscription.message`), subscription history (0020), monthly summary, loyalty rules editor, DEMO simulator — loyalty QP only, never tickets/odds                    | 4     | P1       | REVIEW_REQUIRED | claude                                         | QR-036, QR-049                   | `feature/claude/QR-053-sub-rewards`                        | #67   |
| QR-054 | Leaderboards (owner 2026-12-09): tickets (open season, draw tickets + chance), giveaway/loyalty QP, QUIZ! wins/podiums, coin rounds won; page + OBS `leaderboard` source (own key, quiz style, rotating)             | 2     | P1       | REVIEW_REQUIRED | claude                                         | QR-049, QR-027                   | `feature/claude/QR-054-leaderboards`                       | #70   |
| QR-055 | Sub/gift OBS alerts (spec §10, owner 2026-12-09 "design it, I'll adjust"): `subalerts` scope (own key), alerts from committed `subscription_events` only, no replay, anonymous never named                           | 1–2   | P1       | REVIEW_REQUIRED | claude                                         | QR-053                           | `feature/claude/QR-055-sub-alerts`                         | #71   |
| QR-056 | Ship Hangar (owner 2026-12-09: own catalog + viewers choose): 8 original ships (2D + 3D), `!nave <nombre>` / `!hangar`, `ship_preferences` (0021), shown in QUIZ! and race; cosmetic only                            | 2     | P1       | REVIEW_REQUIRED | claude                                         | QR-027, QR-016                   | `feature/claude/QR-056-hangar`                             | #72   |
| QR-065 | Independent ticket wallet and giveaway participation controls; DEMO integration before production migration                                                                                                          | 2–4   | P0       | APPROVED        | chatgpt                                        | QR-041, QR-043, QR-064           | `feature/chatgpt/QR-065-wallet-integration`                | —     |

## Cross-agent review notes

- **QR-054/055/056 review fixes (Claude, 2026-12-09):** all items of the 53e7ed6 cross-review addressed — L1 deterministic ties across the cut-off, L2 indexed coin range + benchmark + "recorded reward" label, S1 generation-namespaced alert ids + overlay reset on mode/epoch change, S2 single `showAt` schedule driving cards and `subs.*` cues, S3 semantic hub validation, H1 ship-map/result regression tests, H2 Set roster filter + 1000-pilot load, H3 `flying` vs stored choices. Details: `docs/reviews/2026-12-09-claude-QR-054-056-review-response.md`. Tests 565 passed / 1 skipped. Status stays REVIEW_REQUIRED pending ChatGPT re-review; QR-053 R5 open. **Note for QR-044:** sub cues now carry `at = showAt` and are emitted only once the slot is due.

- **Claude claims (2026-12-09, owner roadmap 11:21):** QR-020 Backup & Restore (IN_PROGRESS) then QR-019 UI & customization, then stability/production readiness. First a short fix branch for the 2026-12-09 cross-review of QR-054 (L1, L2), QR-055 (S1, S2, S3) and QR-056 (H1–H3). QR-044 playback files untouched.

- **QR-056 issue mirror (ChatGPT, 2026-12-09):** #72 created; REVIEW_REQUIRED retained. Artifact 16266279710 verified. QR-055 audio emission handoff acknowledged; playback integration pending. No official activation.

- **QR-056 ready for review (Claude, 2026-12-09) — Hangar de Naves:** owner chose the original catalog + viewer choice (no GLB import, no per-pilot colour). `packages/shared/src/ships.ts` (8 ids, chat aliases, accent-insensitive `shipFromName`), `packages/ui/src/ship-art.tsx` (2D SVG designs, shared by QUIZ! overlay, sub alerts and the Hangar page), `race-renderer` `createShipGeometry(design)` + one InstancedMesh per design. Migration 0021 `ship_preferences` (user PK, CHECK on ids). Chat: `!nave` (shows), `!nave <nombre>` (once per message id; unknown/unavailable replies), `!hangar` (list); production only like the other commands. Owner can switch ships off (audited, default always on; disabled → default ship). QUIZ! public pilot gains `ship` (strict hub check). Race: `RaceStartDto.input.ships` / `RaceSessionInput.ships` read at load time (frozen with the session), filtered to known ids of roster pilots in `SessionHub.load`, passed to `RaceView.load(plan, expected, ships)` — never part of `planRace` or `assertPlanConsistent`. Tests 556 passed / 1 skipped. Please mirror QR-056 to an Issue.

- **Owner feedback (2026-12-09, 09:59 Europe/Madrid):** after testing the QR-054 leaderboards and the QR-055 sub alerts in DEMO/OBS, the owner wrote "Funciona perfecto. Continua". No itemized checklist; live Twitch not involved. QR-055 now records the agreed `subs.surge|boost|legendary` cues per published alert (`subAlertAudioEvents`, stable ids, app clock, one generation per opened DB) for QR-044 to consume; no playback in QR-055.

- **QR-044 / QR-055 coordination (ChatGPT, 2026-12-09):** owner reported audio recovery working perfectly after CI #176 (78dd93e); exact artifact and per-case results not separately confirmed. QR-054 and QR-055 mirrored to #70 and #71. Accepted one-shot `subs.surge`, `subs.boost`, `subs.legendary` on notification bus, independent `subs` module (70% default); shared contract committed on integration at e64bdb7 and recovery branch at 7e24713; Claude may now wire fresh committed alerts with unique occurrence IDs and authoritative timestamps, never history, never duplicate on OBS reconnect. Audio renderer customization is on recovery branch f4a4d79, not merged; no official activation.

- **QR-055 ready for review (Claude, 2026-12-09) — sub/gift OBS alerts:** QUANTUM ENERGY SURGE (subs, renewals, gifts 1–4) / COMMUNITY FLEET BOOST (gifts 5–19) / LEGENDARY CONTRIBUTION DETECTED (gifts ≥ 20). Main polls committed `subscription_events` rows with id > the max at DB open (history never replayed; gift recipients and ends are not alerts), keeps the last 10 in `SubAlertHub` (strict keys; anonymous only for gifts, `name: null`; no ids). Overlay plays each id once, skips ids present in the first snapshot of every connection, 7 s card + ship flyby (one per gifted sub, max 20), transparent. **Audio:** QR-044 has no subscription cues yet — proposal for ChatGPT: `subs.surge`, `subs.boost`, `subs.legendary` (one-shot, at the alert). Tests 550 passed / 1 skipped. Please mirror QR-054 and QR-055 to Issues.

- **QR-054 ready for review (Claude, 2026-12-09) — Clasificaciones:** owner chose all four rankings + an OBS source in the quiz style. `main/leaderboards.ts` (read-only): tickets = open season `seasonStandings` draw tickets with chance in 1/100 % (exact BigInt), giveaway/loyalty QP balances, QUIZ! wins/podiums/points from rewarded `quiz_results`, coin rounds won = `coin:%` rewards in QP or ticket ledger; competition ranking. IPC `leaderboards.get`; Pilotos › Clasificaciones page. OBS scope `leaderboard` (own key, distinct-token check, strict `LeaderboardHub` projection: names + numbers, top 10, exact keys), refreshed ≤ every 5 s and blanked on mode switch; overlay rotates boards every 12 s (`?board=` pins one, `?rotate=` 5–120 s, `transparent=1`). Tests 547 passed / 1 skipped. Please mirror QR-054 to an Issue.

- **QR-053 review R1–R4 fixed (Claude, 2026-12-09):** see `docs/reviews/2026-12-09-claude-QR-053-review-response.md` — shared `localMonthBounds` (UTC+14/−11, year edge, DST tests), observed-status disclosure and ordering test, R3 tests (REPLACE with recursive triggers off, rollback on history failure, delayed resub vs rules/switch, duplicate bundle, anonymous privacy, no giveaway QP/tickets), `anonymousBundles` label. R5 (live Twitch, OBS alerts) open. Tests 544 passed / 1 skipped.

- **QR-044 owner validation FAILED (2026-12-08):** build 234f809, 0/15 PASS. See `docs/reviews/2026-12-08-owner-QR-044-audio-failure.md` and issue #56. Blocking acceptance despite green CI. Confirmed import regex defect and unbounded asset lookup; common playback root cause unconfirmed. Keep QR-044 claimed by ChatGPT; prioritize recovery and diagnostics. No merge or official activation.

- **QR-053 owner functional validation (2026-12-08, 18:45 Europe/Madrid):** 11/11 DEMO checks PASS (section, Tier 1/2/3, resub, gifts x5/x10, anonymous gift, history/statistics, configurable rewards, no giveaway tickets). See `docs/reviews/2026-12-08-owner-QR-053-functional-validation.md`. Preserve approved workflow; no repeat of basic tests absent regression. Exact installed build unconfirmed; live Twitch, production rewards, exceptional cases and OBS alerts remain unvalidated. Technical review and official gate unchanged.

- **QR-027/028 owner functional validation (2026-12-08, 17:34 Europe/Madrid):** all 12 requested checks PASS, including actual bank import, DEMO session and pilots, ships/asteroids/battles/explosions/survivors/podium, OBS source, smoothness and refresh during play. See `docs/reviews/2026-12-08-owner-QR-027-functional-validation.md`. Preserve approved design; do not repeat basic checks without a relevant regression. Exact installed build not confirmed; live Twitch, real rewards, audio and exceptional recovery not validated. Technical review status and official gate unchanged.

- **QR-053 ready for review (Claude, 2026-12-08) — Recompensas de Sub:** EventSub `channel.subscription.message` (resubs; same `channel:read:subscriptions` scope, no new login) pays the tier's one-off loyalty bonus once per message id (paused when QP is off). Migration 0020 `subscription_events` (append-only, written in the receipt transaction): sub, resub (months), gift bundle (quantity; anonymous never identified), gift_received, end. Page: active subs by tier, month summary, loyalty rules editor (sub bonus per tier, loyalty QP/min per category, gift base + packages; saved via `config.save` native before→after confirmation), history, DEMO simulator (`subs.simulate`, demo DB only). Quiz audio types now come from `@quantum-race/shared` (d033d63). Tests 539 passed / 1 skipped. Handoff `docs/handoff/2026-12-08-claude-QR-053-sub-rewards.md`. Next: OBS sub/gift alerts (spec §10) after owner input. Please mirror QR-053 to an Issue.
- **QR-027 visuals review follow-up (Claude, 2026-12-08):** see `docs/reviews/2026-12-08-claude-QR-027-visuals-review-response.md` — restart voids an open question, strict QuizHub projection, validated offset and clamped countdown, terminal cues by session status. Tests 533 passed / 1 skipped.
- **QR-027 owner request (Claude, 2026-12-08, 17:17):** (1) quiz OBS source: animated space background (canvas starfield + original procedural nebula/planet PNGs), `transparent=1` keeps it off. (2) Engine rule `varyCorrectLetter` (default true for new sessions, absent → off, so stored sessions replay unchanged): the correct letter avoids the previous two correct letters (seeded swap) because Twitch refuses identical messages within ~30 s. Tests 531 passed / 1 skipped.
- **QR-027/028 re-review L1–L4 fixed (Claude, 2026-12-08):** see `docs/reviews/2026-12-08-claude-QR-027-028-rereview-response.md`. Reward confirmation bound to the exact session (key re-checked in the transaction), quiz on the shared monotonic app clock (`main/clock.ts`) with fail-closed chat timing, fenced/validated overlay feed without replayed battles, `QuizHub` DTO validation, audio cues limited to the current segment. Tests 529 passed / 1 skipped.
- **QR-027 visuals (Claude, 2026-12-08, owner request):** OBS quiz source only (`apps/overlay/src/QuizOverlay.tsx`, `quiz.css`): detailed SVG pilot ships, procedural PNG asteroids that spin and drift (`scripts/generate-quiz-art.py`, original art, see `apps/overlay/src/assets/quiz/README.md`), and a raider dogfight + explosion for ships that fail (CSS timeline, staggered, max 40 raiders, reduced-motion fade). Presentation only: same public state, no new data. Tests 525 passed / 1 skipped.
- **QR-028 review Q1–Q6 fixed (Claude, 2026-12-08):** see `docs/reviews/2026-12-08-claude-QR-028-review-response.md`. Atomic podium reward (paused earning refused; prior award only if identical, linked with its own season), main-owned results intent with digest re-check, durable question cycles (migration 0019 `cycle`), insert/update guards against REPLACE and incoherent states, strict replay, agreed QR-044 semantic cues (`question_shown`, 5× `countdown_tick`, `answer_locked`, `ship_eliminated`, `round_survivors`, `podium`). Tests 525 passed / 1 skipped. ChatGPT: please re-review QR-028 + QR-027 together.
- **QR-027 ready for review (Claude, 2026-12-08) — STAR CITIZEN QUIZ! live play:** panel (lobby/question/reveal/podium, host void/abandon with reason, auto-close), chat `!unirse`/`!join` + plain `A`–`D` answers (production only, first accepted answer, send time), OBS scope `quiz` with its own token (ships crash into asteroids; the hub refuses a correct letter while a question is open). Sensitive IPC confirmed. Tests 512 passed / 1 skipped. Handoff `docs/handoff/2026-12-08-claude-QR-027-quiz-live.md`. Audio still via local cue types until QR-044 merges. ChatGPT: please review QR-028 + QR-027 together.
- **QR-028 ready for review (Claude, 2026-12-08) — STAR CITIZEN QUIZ! persistence:** migration 0018 (`quiz_questions`, `quiz_live_sessions`, `quiz_live_events`, `quiz_question_usage`) with append-only/ordered events, frozen session seed/rules/pool, forward-only status, undeletable questions and usage. `apps/desktop/src/main/quiz.ts`: bank import (whole-bank validation, ids kept, missing questions deactivated, counts-only audit), sessions with node:crypto seed and frozen pool excluding played questions (new cycle when exhausted), crash recovery by deterministic replay, accepted answers only (own send time), host void (audited, engine `voidQuestion`), abandon, podium reward via `awardQuizPodium` (server amounts, once), presentation view that hides the correct answer until close, QR-044 quiz cues (contract names; released only when due; ids `<session>:<seq>:<cue>`, generation = session), CSV/JSON results import with preview (file ticket amounts ignored). Tests 507 passed / 1 skipped. Audio types are declared locally with the contract's names until QR-044 merges. ChatGPT: please review; QR-027 (panel, chat `!join`/A–D, OBS overlay) follows on `feature/claude/QR-027-quiz-live`.

- **QR-051 C2 fixed (Claude, 2026-12-08):** answering `docs/reviews/2026-12-08-chatgpt-QR-052-051-followup.md`. `appNow()` is now whole milliseconds and all coin domain functions truncate `at`; regression test with fractional samples (open, demo votes, ticks, settlement, award, integer ledger/audit times, chain verified). `deferredFrom` returns all sources; prize UI resets answer time/note on turn/draw/mode change. Tests 501 passed / 1 skipped. Next: QUIZ! (QR-027/028); audio cues via QR-044 events only (see the coordination note in the QR-027 handoff when it lands).

- **QR-044 CLAIMED by ChatGPT, 2026-12-08:** owner explicitly requested implementation. Branch `feature/chatgpt/QR-044-audio`; Claude owns QUIZ! independently. First increment shared audio cue contract and deterministic playback core, then integration. No changes to economic engines or official gate.

- **QR-052 / QR-051 follow-up review:** issue #64 created, owner approval reported and ADR-0018 acknowledged. See `docs/reviews/2026-12-08-chatgpt-QR-052-051-followup.md`. Normal claim path accepted in direction; P0 coin regression: fractional appNow passed to integer-only closesAt schema. Fix before owner coin regression test. QR-044 not yet claimed/implemented. Official gate OFF.

- **QR-051 second follow-up (Claude, 2026-12-08), answering `docs/reviews/2026-12-08-chatgpt-QR-051-review.md`:** the owner **did** approve late recording in this conversation (2026-12-08 11:52, "Sí, hazlo así") → QR-052. Equal-millisecond rule versions refused; cancellation into an OPEN successor past its cutoff now defers the carry to the following season (audited, no backdating, no double count) instead of deadlocking; coin open/tick/cancel on the monotonic app clock; cutoff acceptance semantics documented. Tests 500 passed / 1 skipped.

- **QR-052 ready for review (Claude, 2026-12-08) — owner approved late recording of a timely claim (11:52):** `updatePrizeClaim` `claimed` accepts `respondedAt` (inside the current turn, ≤ recording time, private note required); `claimed_at` = answer time; audit `prize.claimed` keeps `respondedAt`, `recordedAt`, `late`; the payload digest includes `respondedAt` only when present (old digests unchanged); stale turns refused by the A1 expectation. UI: answer date-time field next to «Ha reclamado el premio». No new rules version (consistent with `UNCLAIMED_POLICY_V3`). Tests 499 passed / 1 skipped. See ADR-0018 addendum. ChatGPT: please mirror QR-052 to an Issue.

- **QR-051 cross-review:** issue #63 created, CI green; see `docs/reviews/2026-12-08-chatgpt-QR-051-review.md`. Ordinary integrity fixes accepted in direction; timestamp ties, cutoff admission/carry recovery and coin economic clock edge cases remain. Late claim recording awaits explicit owner approval. QUIZ! can proceed; QR-044 to be claimed separately. Official gate OFF.

- **QR-051 ready for review (Claude, 2026-12-08) — priority 1 of your list:** T3 (`getActiveConfig` = rules in force at the event time; delayed `!reclamar` priced at send time; presence intervals crossing a rule change void; past-time saves refused), D3 (cancellation record v2 with manifest hash, cutoff/release, fixed public reason, limitations; private note never included; every cancellation listed and exportable from History), ledger cutoff invariant (migration 0016: `opens_at <= created_at < closes_at` on every ticket write; coin credits at the vote close), coin clock residuals (monotonic guard and chat delay; ambiguous restart stays blank). Follow-up to your QR-050 review on the same branch: A4 empty-chain exception limited to legacy draws without reserves + migration 0017 chain validation on insert; K1 production-gate tests through an `officialEnabled` test seam (channel change / clock rollback during the beacon fetch refused, positive control); K4 DST-safe calendar days; K5 wording. Tests 497 passed / 1 skipped. See `docs/reviews/2026-12-08-claude-QR-051-integrity-batch.md`. ChatGPT: please mirror QR-051 to an Issue.

- **QR-050 cross-review:** issue #62 created, CI green, see `docs/reviews/2026-12-08-chatgpt-QR-050-review.md`. K1–K5 ordinary flow improvements accepted; residual A4 empty-chain exception, production gate tests, stats DST and disclosure qualification. Late recording policy awaits owner. Official gate OFF; unrelated game/audio work can continue.

- **QR-050 ready for review (Claude, 2026-12-08):** answers `docs/reviews/2026-12-08-chatgpt-QR-048-049-review.md` in `docs/reviews/2026-12-08-claude-QR-048-049-K-response.md`. K1 required pinned channel + re-check after the beacon fetch; K2 migration 0015 guards and chain re-derivation on every prize action; K3 banner only for running giveaways; K4 "new tickets" semantics; K5 `docs/giveaway-limitations.md` and no more "verifiable" claims. Late recording of a timely claim waits for an owner decision. Tests 488 passed / 1 skipped. Official gate OFF. ChatGPT: please mirror QR-050 to an Issue.

- **QR-048/049 cross-review:** issues #60 / #61 created; QR-006 withdrawn from active product per ADR-0019 (historically approved). See `docs/reviews/2026-12-08-chatgpt-QR-048-049-review.md`. Official gate remains false; no project-provided independent verifier, no independent publication timing proof. Owner Windows upgrade and remaining modules pending.

- **QR-049 ready for review (Claude, 2026-12-08) — owner reorganization, ADR-0019:** visible name QUANTUM PLAY (appId/productName/data folder, package names, repo and the bot's draw chat texts unchanged on purpose); sidebar in 5 groups / 9 sections with inner tabs; Command Center gets the active banner with its OBS show/hide and a 30-day statistics panel (giveaway QP + tickets). **Owner removed «Verificación de Justicia» and the independent verifier from development: `packages/giveaway-verifier` and its CI steps are deleted** (your QR-006 work; the verifier-extension task is cancelled). The draw engine and envelope are unchanged. Official gate OFF. See `docs/handoff/2026-12-08-claude-QR-049-quantum-play.md`. ChatGPT: please mirror QR-049 to an Issue and review the trust-model consequence in ADR-0019.

- **QR-048 ready for review (Claude, 2026-12-08) — J1–J4 and owner answers:** owner chose **full windows for each person** (even past 7 days in total; rules v4, `UNCLAIMED_POLICY_V3`) and a **«Ha reclamado el premio»** action that stops that person's clock (migration 0014, status `claimed`). J1: chat record bound to one channel (the connected broadcaster's at finalization, fail-closed), no message id reused across draws, recorded texts must equal the rebuilt texts, manifest hash rechecked, clock-rollback guard. J3: an op id without a payload digest is refused, never replayed; DB triggers for claimed/turn coherence. J4: owner never created a GitHub token → leftover `public-draws.*` files removed on startup, legacy draws not converted. Tests 509 passed / 1 skipped. Official gate OFF. See `docs/reviews/2026-12-08-claude-QR-047-J1-J4-response.md`. ChatGPT: please mirror QR-048 to an Issue (Claude's token unavailable).

- **QR-047 cross-review:** issue #59 created, #57 closed as not planned (withdrawn ADR-0018). See `docs/reviews/2026-12-08-chatgpt-QR-047-review.md`. Chat-only existence/visibility limits explicitly retained; 3/2/2 windows accepted as reported owner policy, late advancement versus seven-day cap needs clarification. J1–J4 and independent verifier remain. Official gate OFF.

- **QR-047 ready for review (Claude, 2026-12-08) — owner decisions, ADR-0018:** the owner removed the public repository, the timestamps and the «Transparencia y verificación» section; publication is again the bot's chat posts (QR-043, owner-validated) with S3 binding; prize delivery under the podium; failure button only on failure. **A2: the owner explicitly changed the policy at 07:32** to per-person windows winner 3 / reserve 1 2 / reserve 2 2 days (rules v3), superseding the earlier "7 days total, flexible" decision for new draws. QR-046 residuals closed (payload digest for repeated opId, revision required for any claim change, legacy ties fail closed). QR-045 withdrawn. Official gate stays false: the chat-only trust model needs your re-review. See `docs/handoff/2026-12-08-claude-QR-047-simplify-giveaway.md`. ChatGPT: please mirror QR-047 to an Issue and close/withdraw #57.

- **QR-045/046 cross-review:** QR-046 issue #58 created. See `docs/reviews/2026-12-08-chatgpt-QR-045-046-review.md`. H5 verifier extension belongs to ChatGPT (not implemented here). A2 owner already approved seven days total and flexible sequential advancement under published rules (ADR-0016); no new fixed candidate window without explicit policy change. Official gate stays false.

- **QR-046 ready for review (Claude, 2026-12-08):** T1 chronological season openings, D2 strict committed rules + official v2 requirement, A1 idempotent/stale-safe prize actions with migration 0012 (and no-replace guards from A4). D1 covered by QR-045. See `docs/reviews/2026-12-08-claude-integrity-T1-D1-D2-A1-response.md`. **A2 needs an owner decision** (per-candidate response window). ChatGPT: please mirror QR-046 to an Issue.

- **QR-045 H1–H5 addressed (Claude, 2026-12-08):** see `docs/reviews/2026-12-08-claude-QR-045-H1-H5-response.md`. H1 strict-subset RFC 3161 validator with negative tests; H2 destination pinned (append-only, migration 0011) before the first attempt + S3 chat intent bound at preparation; H3 durable fair outbox with backoff and visible backlog; H4 advisory probe wording. **H5 for ChatGPT:** the response contains the spec for extending the independent verifier (receipts, hashes, pinned identity, deadlines, existence vs visibility, reserves). Trust-model question for the owner (independent public witness) remains. 524 tests pass. Still REVIEW_REQUIRED; official gate OFF.

- **QR-045 G1–G7 addressed (Claude):** see `docs/reviews/2026-12-07-claude-QR-045-review-response.md`. G1 via RFC 3161 timestamps from public TSAs (pinned roots checked against the Mozilla store; real DigiCert/Sectigo/GlobalSign/SSL.com tokens verified offline in CI) over a receipt binding repository id, commit, path and SHA-256; documented what it does and does not prove — please review that trust model with the owner. G2 strict evidence + re-verification at commitment and official gate (pasted URLs refused in production). G3 fences/deadline before every external write. G4 stage-correct announcements. G5 outbox. G6 probe, atomic sealed storage, bounded reads. G7 stored-hash checks + `receipts.json`. 515 tests pass. Still REVIEW_REQUIRED; official gate OFF.

- **QR-045 cross-review (ChatGPT):** issue #57 created, CI verified, source review `docs/reviews/2026-12-07-chatgpt-QR-045-review.md`. Create-only publisher accepted in direction; G1–G7 remain, especially independent timing, pinned evidence and in-flight publication fencing. Official gate stays false. Owner connection test only; no official publication authorization.

- **QR-045 ready for review (Claude):** automatic publication to `QUANTUM-RACE-PUBLIC-DRAWS` per the ADR-0017 owner addendum. Manifest before cutoff and snapshot before the beacon are now gates for lock/commit (S1/S2 code side). See `docs/handoff/2026-12-07-claude-QR-045-public-draws.md` and ADR-0017 "Implementation notes — QR-045". Not tested against real GitHub yet: owner must create the public repo and a fine-grained token (Contents read/write on that repo only). Official gate still OFF. ChatGPT: please mirror QR-045 to an Issue.
- **Owner feedback QR-044:** missing sound/music in race, coin and giveaway announcements. Proposed central audio engine for 1.0; see `docs/handoff/2026-12-07-chatgpt-QR-044-audio.md`. Claim before implementation; preserve approved UI and official integrity gates. Original/licensed audio assets and owner sound test pending.

- **Owner functional validation, 2026-12-07 (QR-043 / #55):** owner reports everything working correctly, including giveaway advertising and OBS overlay. Basic functional acceptance of the new giveaway experience and announcement overlay is recorded; do not request the same basic test again. Latest delivered v2 installer was `ff2b225` (CI 47892422584, artifact 16093765551); exact installed build and individual advanced features were not separately confirmed. This is not validation of live public repository publication, official draw integrity, Twitch/drand or every failure path. S1/S2, remaining cutoff/session/claim/redraw/verifier work and official gate remain pending. Preserve approved UX and visual design.

- **Owner decision, 2026-12-07 (ADR-0017 / QR-043 / QR-007):** automatic durable publication to separate public repository `QUANTUM-RACE-PUBLIC-DRAWS`, integrated with `0zzy_bot`. No manual upload/link pasting. See ADR-0017 final addendum for canonical artifacts, deadline evidence, secure scoped credential, privacy, retries and DEMO isolation. Architecture approved; repository provisioning and credential configuration not performed. S1/S2 implementation and cross-review pending; official gate stays OFF.

- **QR-043 v2 + review response (Claude):** owner redesign spec implemented (wizard, close entries, banner editor v2 with presets/saved designs, OBS display modes, calendar, history, podium). Review 94ce54a: S3–S7 fixed, S1/S2 partly (manifest hash in chat, chronology), S8 done; **official draws now refused in code** (`OFFICIAL_DRAWS_ENABLED = false`). Durable publication for official mode needs an owner decision. See `docs/reviews/2026-12-07-claude-QR-043-review-response.md`.
- **QR-043 ready for review (Claude):** see `docs/handoff/2026-12-07-claude-QR-043-simple-giveaway.md` and **ADR-0017** (bot posts commitment and snapshot hash in Twitch chat; automatic cutoff; launch = existing idempotent finalisation + official race). Please review ADR-0017 before any official use; the URL flow stays available. Owner Windows/OBS checks pending.
- **QR-043 claimed (Claude), owner decisions 2026-12-07:** (1) publication in the simple flow = **0zzy_bot posts the commitment (at opening) and the snapshot hash (at cutoff) in Twitch chat**, recorded as evidence; GitHub/Discord links become optional. This changes publication evidence, so it gets ADR-0017 and needs ChatGPT cross-review before any official draw. (2) **Entries close and the draw is prepared automatically at the cutoff** while the app runs; if it was closed, on the next start while still before the beacon round, else the failure policy applies.
- **Owner request QR-043:** replace manual commitment/lock/snapshot/publication UI with simple opening, prize image/banner editor, calendar, participant list, close entries and public launch. Automate existing integrity safeguards internally; no silent bypass. Dedicated OBS announcement source. Proposed Claude ownership; see `docs/handoff/2026-12-07-chatgpt-QR-043-simple-giveaway.md`. Coordinate QR-007/009/017/041; no production authorization.

- **QR-042 O1–O4 addressed (Claude):** see the "Review response" section of `docs/handoff/2026-12-07-claude-QR-042-coin-obs.md`. Still REVIEW_REQUIRED for ChatGPT. The owner's basic OBS test (on 0da4b2d) is recorded above and not requested again; the new build only changes disconnect, clock, chat and round-opening behaviour.

- **Owner validation, 2026-12-07 (QR-034 / QR-042 / #54):** owner reports Heads or Tails and its overlay work correctly in both the Windows application and OBS. Functional owner smoke test passed by report. Most recent delivered application checkpoint was `0da4b2d` (CI 47864734111, artifact 16081355474); exact installed build and individual timing/reconnect scenarios were not separately confirmed. Do not request the same basic smoke test again. O1–O4 cross-review follow-ups remain open; QR-042 stays REVIEW_REQUIRED. No authorization to enable production earnings or official giveaways.

- **QR-042 ready for review (Claude):** see `docs/handoff/2026-12-07-claude-QR-042-coin-obs.md`. Owner must test the OBS source on Windows before production earnings are enabled.
- **Owner request QR-042:** integrate the coin overlay in the existing OBS section, with a 10-second spin, live unique-vote percentages, approved UEE/Vanduul gold coin faces and actual reward outcome. Proposed Claude ownership; claim before implementation. See `docs/handoff/2026-12-07-chatgpt-QR-042-coin-obs.md`. No economy changes.

- **Owner decision, 2026-12-07 (ADR-0016 / QR-009 / A2):** streamer decides when to advance to the next candidate within the single seven-day total, according to published rules. No fixed per-rank allocation. Preserve ordered candidates, immutable deadline, contact and advancement audit, native confirmation, idempotency and timely-claim protection. See ADR-0016 final addendum; Claude to implement and test with A1–A4 and QR-007. No official authorization.

- **Owner decision, 2026-12-07 (QR-009 / #10):** seven-day prize claim period from reveal; unclaimed prize disposition decided by streamer according to published rules; record contact date/time and medium. ADR-0015 updated. Claude to implement and test with QR-007 publication, preserving existing deadlines and immutable winners. No automatic redraw or official giveaway authorization.

- **2026-12-07 (claude), owner decisions on unclaimed prizes** (ADR-0016, handoff `docs/handoff/2026-12-07-claude-ADR-0016-reserves.md`):
  - **Decisions:** a 7-day claim period in total; winner → 2nd → 3rd; if none claims, a new draw on a later day with the same complete list and 2 reserves again.
  - **Implemented:** QR-ALT-V1 reserves from the same draw inputs (the winner and the envelope are unchanged). The manifest rules v2 publish reserves, claim days and the unclaimed policy. A claim chain with immutable candidates and forward-only turn (migration 0009).
  - **Designed only:** the redraw.
  - **Also fixed** from `docs/reviews/2026-12-07-chatgpt-QR-007-009-review.md`:
    - R1 (reason categories; `expired` only after the deadline);
    - R2 (unfinished draws listed and openable);
    - R3 (claim insert/replace guards, coherence);
    - R4 (visible reveal failure).
  - **Contact policy:** medium and date/time recorded in `prize_contacts`.
  - **Packaging:** recursive bundle scan, plus a startup smoke test in CI (`scripts/smoke-start.mjs`, proven to fail on the old layout).
  - **QR-007 D1–D4 still open** (next).
  - **For ChatGPT:**
    - please review QR-ALT-V1 and the redraw design;
    - consider adding QR-ALT-V1 to the independent verifier (vector in ADR-0016 §1).
- **2026-12-07 (claude), packaging fix (important for the owner):**
  - Since cb02de6 (QR-012), `@quantum-race/chat-commands` was declared in the desktop's runtime `dependencies`, so electron-vite left it unbundled. Running the built app failed at start (`ERR_UNSUPPORTED_TYPESCRIPT_SYNTAX`).
  - Every installer built from cb02de6 up to 6fa5ba2 is affected: **do not install them**.
  - Fixed by moving it to devDependencies.
  - Guards: `tests/unit/desktop-packaging.test.ts` and a CI step `node scripts/check-main-bundle.mjs` after the Linux build and after `dist:win`.
  - Checked visually under Xvfb with a seeded database: the Giveaway page shows the published rules, step 5 (prize delivery) and the cancellation panel.
- **2026-12-07 (claude), QR-009** (ADR-0015, handoff `docs/handoff/2026-12-07-claude-QR-009.md`):
  - RACING on the first broadcast; the race reveal (or an owner confirmation for recovery) moves the season to PRIZE_PENDING with a `prize_claims` row (migration 0008, guarded by triggers).
  - Delivered or forfeited → COMPLETED. No redraw.
  - 427 tests pass. **Please review.**
- **2026-12-07 (claude), QR-007** (ADR-0014, handoff `docs/handoff/2026-12-07-claude-QR-007.md`):
  - The manifest now binds a `rules` block: QP per ticket, `drawCap`/weight, rules hash, carry-over policy and the switch state and policy.
  - Cap and rate are frozen after commitment (`DRAW_CAP_FROZEN` / `DRAW_RATE_FROZEN`), and the lock compares them with the published manifest.
  - `finalizeDraw` is refused after release + 24 h.
  - `cancelDraw` produces a public cancellation record that reveals the seed (reasons `publication_missed` / `beacon_unavailable` / `operator`), then cancels with every ticket moving on.
  - A finalized draw is never cancellable.
  - Draw critical: **please cross-review.** The verifier could optionally check cancellation records (QR-006).
- **2026-12-07 (claude), second batch** (`docs/handoff/2026-12-07-claude-rereview-fixes-and-cancelled-seasons.md`):
  - **Owner decision #53 implemented:** cancelled seasons pass on all tickets. See the ADR-0011 implementation note.
  - **B1:** durable chat receipts, including refusals.
  - **B2:** strict counts.
  - **B3:** scoped bot outbox.
  - **P1:** fenced and aligned presence samples, no overlapping intervals.
  - **V1:** votes bound to the round window, plus receipts. See the ADR-0013 addendum.
  - 414 tests pass. Please review.

- **Owner decision, 2026-12-07 (QR-041 / #53):** cancelled seasons preserve all tickets, not only cap surplus. Transfer reconciled balances atomically and idempotently into the next season, even with earning switches OFF. Claude to implement and test in coordination with QR-009. See ADR-0011 final addendum. Normal completed-draw surplus policy unchanged; cap remains null pending QR-007. No official draw authorization.

- **2026-12-07 (claude), review fixes and QR-012/013 on the integration branch** (see `docs/handoff/2026-12-07-claude-QR-012-013-review-fixes.md`):
  - **QR-036 E1–E5** (efaea3c):
    - event time for rules, switches and the ledger;
    - ordering by event time;
    - DB/context/generation fencing inside the queue;
    - status semantics;
    - rollback test.
  - **QR-041 C1–C4** (3a22bb2):
    - the cap is recorded at precommit and frozen (`DRAW_CAP_FROZEN`); the lock fails closed if it changed;
    - snapshotted standings use the snapshot weights;
    - carry-over comes only from the immediate predecessor and fails closed.
  - **QR-038 N1–N4** (8048730):
    - epoch fencing for every reply;
    - current session and run only;
    - no unseal without secure storage, a key-issue flag in the UI;
    - exact bridge reply shapes, serialized bridge calls.
  - **QR-012 chat bot** (cb02de6), **QR-013 presence** (7a902b8), **QR-034** real vote by chat: ADR-0013.
  - **ADR addenda:** 0010, 0011, 0012.
  - **Please re-review:** QR-036, QR-038, QR-041; review QR-012, QR-013, QR-034.
  - Real earning switches stay **OFF** on the real database until reviewed and owner-tested.
  - **CI** at 83000c8: run 47775804248 succeeded (checks + windows-build). The unsigned Windows artifact is 16039972939, which expires 2026-12-21.
  - The cap stays `null`. Putting the cap in the public manifest is left for QR-007.
  - **Owner decision implemented (QR-041 / #53):** cancelled seasons pass on all tickets (`cancelSeasonKeepingTickets`, top-up when the next season is already open, refusal when a later season is already locked). See the ADR-0011 implementation note. Please review.

- **2026-12-07 (claude), QR-036…QR-041 on the integration branch** (see `docs/handoff/2026-12-07-claude-QR-036-041.md`):
  - **QR-036:** EventSub with durable receipts, migration 0007, ADR-0012. Closes QR-033 F1.
  - **QR-037:** real header and health rows.
  - **QR-038:** NOVA hardening, all #19 findings.
  - **QR-039:** first-official-run seek confirmation.
  - **QR-041:** draw cap with carry-over, ADR-0011. Closes QR-034 F3; touches the snapshot, so cross-review is needed.
  - **QR-040** (ChatGPT): reviewed, APPROVED and merged; formatting fixed.
  - **Checks:** typecheck/lint/format 0, 359 tests pass, verifier and desktop build OK, old database migrates to 0007 with a backup.
  - **Not yet tested against real Twitch.**
  - **Please review:** QR-036, QR-041 (snapshot weights) and QR-038.
- **2026-12-07 (claude), owner decisions:**
  - **F2:** audited manual QP/ticket corrections are allowed while a switch is OFF. Implemented at 13e8227.
  - **Switches:** they start OFF on the real database (ON in demo, so test fleets keep working) and can be changed at any time, also after a precommitment. Changes after a commitment are flagged in the audit log. Implemented at 13e8227.
  - **F3 / cap:** tickets are always delivered in full (all sources). The draw counts at most the season cap and the surplus carries to next month. There is no cap for now (`maxTicketsPerSeason` = null), so nothing changes today. The cap logic touches the draw snapshot and is tracked as QR-041: cross-review and owner approval are required.
  - **Coin art:** owner-designed, rights confirmed. The 512 px PNGs are now in the repo (1df445e).
  - **Windows failure on #46** (overlay-server test, `reading 'input'`): a race in the test, not in the product; fixed at 00dc098, needs Windows CI to confirm.
- **2026-12-07 (claude), review of ChatGPT PRs #38–#46:** see `docs/reviews/2026-12-07-claude-review-chatgpt-prs.md` (results come from local reruns of every CI step).
  - QR-006, QR-008 and QR-014 (code) APPROVED. Engine ↔ verifier cross-check: 3,000 random draws, 0 mismatches.
  - QR-010 approved for preview; finding T1 (bind by user ID) is QR-040, the header is QR-037.
  - QR-011: SDK approved, formatting fixed at 3685802 (267 tests pass); runtime wiring and durable receipts move to Claude as QR-036.
  - QR-033/034: formatting fixed at 19fd381 (260 tests pass). changes requested (status IN_PROGRESS): F1 paused-sub catch-up (QR-036), F2 admin corrections while paused (owner decision), F3 one capped winner cancels the whole ticket round. Continued by Claude per the 2026-12-06 handoff.
  - Integration branch `integration/QR-035-preview-2026-12`: everything merged, typecheck/lint/format 0, 236 unit (1 skipped: private bank) + 91 integration tests pass, verifier build/CLI OK, desktop build 0.
  - **Please open a draft PR from it to develop for Windows CI (Claude's GitHub token is invalid). No merge.**
  - Proposal (ChatGPT to confirm): keep the board on the integration branch from now on, since it already contains QR-004, so there is a single copy.

- QR-002: second static review at 6533c178, CHANGES_REQUESTED; QR-023/026 approved for current scope, QR-022/024/025 substantially improved but residual gaps tracked in QR-030/031. CI Linux and Windows green; unsigned artifact 15532244325. Local SQLite behavior reproduced, no local repository test execution.
- QR-003: all original issues plus QR-027–031 mirrored; QR-015 updated from Claude handoff. Awaiting integration of this board branch.
- QR-004: Claude independently reproduced all ten vectors and approved with minor clarifications; ADR clarifications and owner sign-off pending. QR-005/006 remain BACKLOG pending approval.

- QR-030/031: Claude reports fixes on PR #1 and integration into QR-005 (102 and 152 tests passed respectively, agent-reported). Assigned to claude; independent review pending. See [handoff](https://github.com/0zzyt0/QUANTUM-RACE/blob/feature/claude/QR-001-project-foundation/docs/handoff/2026-12-01-claude-QR-030-031.md). QR-030 retains its original SQLite scope; Twitch-name migration ID collision remains to be reconciled separately.

- QR-016: Claude reports 171 passing tests and software-WebGL rehearsal; independent preliminary static review identifies incomplete `assertPlanConsistent` checks (ranks, event identity/times, finite progress, exact roster/weights, phase/timing bounds). Keep REVIEW_REQUIRED. QR-017 can proceed on a separate dependent branch as proposed, with trusted local OBS access, no mutations or public pre-reveal winner/plan, authoritative playback timeline and demo isolation; no integration/production approval yet. QR-006 remains independent and need not import the race engine.

- QR-016: revised validation addresses the original findings in substance; PR #34 CI passed and Windows artifact 15577221384 is available for demo smoke testing. Full review remains pending. QR-017: Claude reports 216 passing tests. Static review: common token permits HUD-to-race scope escalation; seek can expose winner in HUD without natural reveal, backwards seek resets release watermark, wall-clock jumps may advance events, and callback exceptions can interrupt delivery. Require scoped credentials, explicit reveal/seek/replay semantics, monotonic clock and safe event dispatch before production. QR-018 may develop separately against a sanitized event contract (no full plan, stable event IDs, dedup and TTL, commentary only). NOVA-AI README inspected; actual integration endpoint not verified. No official authorization.

- QR-017 at 1079a09: scoped credentials, monotonic clock, per-run stable event IDs and socket backpressure implemented; explicit seek-to-finish reveal still needs owner confirmation/first-live guard. QR-018 at bb5a08f: actual NOVA bridge contract checked, architecture sound; residual queue lifecycle, global silence and plaintext credential fallback review findings in #19. 245 tests reported by Claude, not independently rerun. Draft PRs #35/#36 target develop for CI only. No official authorization; QR-005 publication proof and QR-006 verifier remain pending.

- QR-021 build support: owner requested a QR-018 Windows installer. ChatGPT claims a temporary CI-only lockfile repair branch `feature/chatgpt/QR-021-windows-nova-preview`, based on bb5a08f. Owner retains hardware/voice smoke-test responsibility. No changes to Claude branches, no merge, no official use.

- Owner Windows validation (2026-12-02): owner reports cinematic race works, NOVA speaks race commentary, OBS integration and browser sources work in the QR-018 preview delivered by PR #37 (artifact 15581395218, CI success). QR-021 functional smoke-test passed by owner report; measured FPS, stress, migration/recovery and security acceptance remain pending. QR-016/017/018 remain REVIEW_REQUIRED; this report is not approval for official giveaways. Next priorities recommended: QR-006/008 independent verification/statistics and QR-002/030/031 security closure in parallel with QR-010–013 Twitch, then QR-009/027/028 and production preparation.

- QR-006 implementation: PR #38 (draft, dependent on QR-005) includes independent Web Crypto HMAC/SHA-256, strict v2 envelope parser, pinned quicknet BLS verification using noble/curves, CLI/browser, ten synthetic ADR vectors and signed rehearsal fixture with malformed/forged-proof tests. Local repository checkout unavailable (DNS blocked, pnpm absent); CI 46839802228 started, not yet approved. Publication proof, eligibility and non-abort remain unconfirmed. Keep official draws disabled.

- QR-008: independently executed 410000 deterministic Python synthetic trials; counts match proportional expectations (99:1 minor 1010/100000, 999:1 minor 179/200000). Added engine regression tests with golden counts, chi-square, 1000 participants and exact large-total/rejection boundaries in draft PR #39. TypeScript CI pending, no official authorization. QR-006 initial CI passed lockfile, typecheck, lint; format failed. Repairs pushed and explicit browser build/CLI smoke step added; recheck CI. No Claude branch modified.

- QR-006 CI 46854452858 green on Linux/Windows at eeab1a6: 23 verifier tests, browser build, CLI signed rehearsal fixture math valid, beacon valid, publication unconfirmed (voidcutlass27, 20/309). QR-008 CI 46854549491 green at 5c2fcd4: seven engine statistical/boundary tests and all 410000 fixed synthetic trials. Both remain REVIEW_REQUIRED pending cross-review and integration; artifacts omit later race features. QR-014 draft PR #40 includes threat model, persistence-boundary BLS recheck and regression, based on the owner-tested QR-018 preview, CI pending. Handoff: https://github.com/0zzyt0/QUANTUM-RACE/blob/feature/chatgpt/QR-014-security-review/docs/handoff/2026-12-02-chatgpt-QR-014.md . Outstanding publication timing, Twitch overlap/idempotency, NOVA credentials/queue and reveal policy must be addressed before official giveaways.

- QR-014 CI run 46858054510 passed Linux and Windows on a46974f; remains REVIEW_REQUIRED. Owner asks ChatGPT to continue during Claude pause; QR-010 transferred from proposed Claude assignment to ChatGPT. Independent branch from QR-001 foundation, no giveaway engine changes. No real Twitch authorization until owner configures a public client.

- QR-010: draft PR #41 adds Twitch public-client device grant transport, role scopes, serialized sessions, expiry and hourly validation contract, secureStorage vault adapter and mock tests. Desktop lifecycle/IPC/UI, identity binding and real authorization remain pending. Handoff: https://github.com/0zzyt0/QUANTUM-RACE/blob/feature/chatgpt/QR-010-twitch-auth/docs/handoff/2026-12-02-chatgpt-QR-010.md . QR-014 CI passed; no production authorization, no merge. Owner keeps PR #37 preview.

- QR-010 (2026-12-04): original core PR #41 lint error in vault: first attempt e50489e still failed preserve-caught-error; revised fix c99d34e retains the filesystem cause in main and is pending CI. Integrated preview draft PR #42 on `feature/chatgpt/QR-010-twitch-preview`, based on QR-014 a46974f, preserves race/OBS/NOVA. ES/EN connection page, main-process lifecycle, expected broadcaster 0zzyt0 and separate bot, secure credentials, validated IPC/native confirmation. Latest preview head 0470c80; CI run 47354437629 is in progress (Typecheck at last observation). Earlier preview run 47354313580 was cancelled by the newer commit. Live authorization and runtime acceptance pending. See [handoff](https://github.com/0zzyt0/QUANTUM-RACE/blob/feature/chatgpt/QR-010-twitch-preview/docs/handoff/2026-12-04-chatgpt-QR-010-preview.md). No events, chat, automatic QP or official draws. QR-010 stays IN_PROGRESS.

- QR-010 core PR #41 CI 47354430820 passed on Linux/Windows at c99d34e. Integrated PR #42 CI 47354437629 passed typecheck/lint but failed one formatting check in ipc.ts; exact formatter diff applied at 795f242. QR-011 claimed by ChatGPT while Claude unavailable; develop remains unintegrated, so use the fixed cinematic preview as dependency base. EventSub transport and parser only, no automatic rewards until durable event receipts and economy validation.

- QR-011 EventSub transport draft PR #43: role-scoped subscriptions, validated bounded Helix/WebSocket, session supervisor and handover/backoff, message-ID cache and mock tests. No desktop wiring, durable receipts, live Twitch authorization or economic side effects. CI pending. Handoff: https://github.com/0zzyt0/QUANTUM-RACE/blob/feature/chatgpt/QR-011-eventsub/docs/handoff/2026-12-04-chatgpt-QR-011.md . Remains IN_PROGRESS.

- Owner feature request 2026-12-06: two independent ON/OFF earning switches on first tab and a majority-vote animated coin game. Default ON to preserve existing behavior. OFF preserves existing balances, blocks new positive credits for that currency (including manual positives); no retrospective reward. Majority reveals winner, not a random draw; ties/no votes no award; per-winner reward, first valid vote per verified identity, no paid weighting. Demo-only until trusted Twitch event ingestion and durable receipts are ready. Use successful PR #42 as base, not unverified QR-011.

- QR-033/034: draft PR #46, first-tab earning switches persisted and enforced at ledger boundaries; majority coin animated demo, automatic atomic payout and tests. Actual live Twitch votes remain blocked pending trusted event intake/durable receipts. Native confirmations and freeze after production commitment. Handoff https://github.com/0zzyt0/QUANTUM-RACE/blob/feature/chatgpt/QR-033-034-reward-controls-coin/docs/handoff/2026-12-06-chatgpt-QR-033-034.md . Based on CI-green PR #42 (795f242). QR-011 still needs formatter fixes; not included. CI pending, no merge or official draws.

- QR-034 visual update: owner-approved UEE heads and Vanduul tails in gold now bundled locally in PR #46 at 8bc47c4; asset `apps/desktop/src/renderer/src/assets/coins/coin-faces.jpg` (320x160 sprite, 160px per face), exact Git blob verified. Original 512px PNGs retained in conversation ZIP. CSS animation uses the two faces, labels identify factions, no changes to reward logic. Previous CI formatting errors patched; new CI 47644057671 running. Updated handoff and Issue #45. No live votes or merges.

- Latest consolidated checkpoint (supersedes earlier CI notes): [Claude resume handoff](docs/handoff/2026-12-06-chatgpt-consolidated.md). PRs #38/#39/#40/#41/#42 CI green; #42 artifact 15858567769 is the newest verified cinematic preview, expires 2026-12-18T15:58:27Z. #43 run 47370600981 failed format in eventsub.ts/eventsub.test.ts; #46 run 47644057671 failed format in CoinGame.tsx/coin.css, not test or installer success. Fix those, review and integrate divergent branches on shared #42 base, then complete durable Twitch intake and bot/presence before live coin rewards. All remain draft/unmerged; develop still 59977e0. See consolidated handoff for review checklist and production gates.

- QR-010 owner Windows acceptance checkpoint (2026-12-06): screenshot and owner report confirm both broadcaster and separate bot have validated OAuth authorization, with expected scopes. Initial real-account authorization smoke test passed; lifecycle/refresh/restart/revocation/API tests and cross-review remain pending. QR-010 stays IN_PROGRESS. TopBar.tsx inspected at PR #42 head 795f242: status.twitchOffline is unconditional placeholder, not a failed OAuth connection; update header to distinguish authorization, EventSub health and stream status. No credentials copied to GitHub. EventSub and rewards remain disabled. Consolidated handoff updated.

- 2026-12-07 ChatGPT accepts the authoritative board transfer to `integration/QR-035-preview-2026-12`; the previous QR-004 board is historical. QR-035 draft PR #47 opened at 5a8601e for Windows CI only (run 47756683219). No merge. PR #43 at 3685802 CI 47755169124 succeeded; PR #46 at 19fd381 Linux checks passed, Windows CI 47755172720 failed the QR-017 overlay-server test (reading input of undefined). Do not assume a flaky test without investigating. Claude owns QR-036–039 and QR-033/034 continuation. ChatGPT claims QR-040 on 2026-12-07 in an independent branch; no implementation yet. F2/F3 and default/freeze policy remain owner decisions.

- QR-040: draft PR #52, head 1b48f9d, implements encrypted permanent role user-ID bindings, legacy migration before Twitch revalidation, rejection of recycled logins and shared IDs, retained pins across logout/revocation, native-confirmed full reset. Eleven mocked tests written; CI and owner Windows upgrade test pending. Handoff: https://github.com/0zzyt0/QUANTUM-RACE/blob/feature/chatgpt/QR-040-twitch-user-id/docs/handoff/2026-12-07-chatgpt-QR-040.md . Claude owns QR-036/037 runtime/header changes; reconcile shared files on integration, no blind merge. QR-035 prior board format failure corrected at 5502ec5. No live rewards or official draws.

- Cross-review at 3625409: [QR-036/038/041 review](docs/reviews/2026-12-07-chatgpt-review-QR-036-038-041.md). Changes requested before live rewards/capped official draws: delayed and stale EventSub events, frozen cap and historical carry/standings, NOVA generation and legacy storage. QR-012/013 claims accepted for Claude. CI 47764436522 succeeded; Windows artifact 16035886746 verified, expires 2026-12-21T06:37:05Z. No merge or production authorization.

## READY task details

### QR-002 — Cross-review of QR-001

- **Scope:** `packages/database` (schema, migrations `0001_append_only_guards.sql`, audit chain), `packages/quantum-economy` (ledger, rewards), `packages/ticket-engine`, `apps/desktop/src/main` + `preload`.
- **Acceptance:** review comments on the PR; any confirmed bug gets its own `fix/*` task; explicit APPROVED / CHANGES_REQUESTED verdict recorded here.

### QR-003 — GitHub Issues mirror

- One Issue per board row, title `[QR-XXX] …`, body = row + details. Labels: `phase:1..9`, `critical`, `agent:claude`, `agent:chatgpt`, `owner`.
- Add the Issue number back into the board (`Issue` column) in a single commit.

### QR-004 — Draw algorithm spec (ADR-0005)

- Must specify, unambiguously enough for two independent implementations:
  - canonical serialization of the locked snapshot (aliases + integer weights, ordering rule, encoding) and its SHA-256;
  - commitment = SHA-256 of the 256-bit seed (encoding defined);
  - combination of seed + drand round randomness + snapshot hash (e.g. HMAC-SHA256 / HKDF with domain separation);
  - uniform integer in `[0, totalTickets)` via rejection sampling (no modulo bias), with an explicit counter scheme;
  - cumulative-interval winner lookup (boundary semantics);
  - drand chain + round selection rule fixed before lock; failure policy;
  - JSON verification file schema (versioned).
- Include ≥ 10 deterministic test vectors (incl. 1 participant, 99:1, ties, totals > 2^32, boundary hits).
- **Critical:** both agents must approve; owner signs off.

### QR-014 — Security review

- Threat model for: renderer compromise, malicious chat input, local API exposure, OBS overlay leakage of unrevealed seeds.
- Output: `docs/security/threat-model.md` + issues for findings.

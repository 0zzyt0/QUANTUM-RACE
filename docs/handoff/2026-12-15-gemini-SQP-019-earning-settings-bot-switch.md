# Handoff — SQP-019: QC Earning Settings, Stream Live Status & Confirmed Bot Switch UI

- **Agent:** Gemini (Lead Frontend & Visual Systems Developer)
- **Date:** 2026-12-15 Europe/Madrid
- **Branch:** `feature/gemini/SQP-019-earning-settings-bot-switch` (stacked on Claude's [PR #98](https://github.com/0zzyt0/QUANTUM-RACE/pull/98) `SQP-006c` at `f74a195`, which includes [PR #97](https://github.com/0zzyt0/QUANTUM-RACE/pull/97) `SQP-008` `cecd662` and is synced on `develop` `82f9c13`)
- **Claim:** [TAKE in #81](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7728278350)
- **Status:** `REVIEW_REQUIRED` (Draft PR until `#97` and `#98` merge into `develop`)

## Scope Delivered (Presentation Layer Only)

1. **QC Earning & Ticket Redemption Settings (`EarningSettingsPanel.tsx`, `earningHelpers.ts`, `SettingsPage.tsx`):**
   - Wired to Claude's `economyIpc.getEarningSettings()` and `economyIpc.setEarningSettings(settings)` (`SQP-008`).
   - Renders an audited rules-version badge (`v{{version}}`), live-only & multiplier policy note (`qcPerMinute` before sub ×2/×3/×4 and hype train ×2; anonymous gift subs earn 0 QC; QC earning & `!canjear` active only while live), and integer inputs for all 5 fields (`qcPerMinute` 0–100 000, `intervalMinutes` 1–60, `qcPerBit` 0–1 000, `qcPerGiftSub` 0–1 000 000, `qcPerTicket` 1–10 000 000).
   - Mirrors Rust's `validate_changes` rule: untouched v1-imported values above an editor maximum are preserved while editing other fields; edited fields enforce exact integer bounds and map structured Rust `INVALID_ARGUMENT` (`details.field`, `min`, `max`), `CONFLICT`, and `INTERNAL` errors cleanly.
   - Mounted as `ECON-02` directly under `TWCH-01` in `SettingsPage.tsx`.
2. **Stream Live / Offline Indicator (`TwitchStatus.live`):**
   - Added `streamLiveBadgeKind` in `twitchHelpers.ts`.
   - Displays an authoritative `EN DIRECTO / OFFLINE` (`LIVE / OFFLINE`) badge in both `Home.tsx` (`COMMS-01`) and `TwitchControlPanel.tsx` (top banner + live earning/redemption status note).
3. **Confirmed Bot Account Switch (`twitchIpc.switchBot(botLogin, true)`):**
   - Added `validateBotLogin` plus `CONFIRMATION_REQUIRED` (`details.twitch`) and `INVALID_CONFIGURATION` (`details.twitchAuth`) error mappings in `twitchHelpers.ts`.
   - Added **Switch bot account** (`Cambiar cuenta bot`) action on the bot role card in `TwitchControlPanel.tsx` (highlighted as primary when `BOT_MISMATCH` is active).
   - Guarded behind an explicit `SuitModal` (`AUTH-SWAP`) warning that active chat stops and the current bot disconnects (keeping its safety pin if cancelled), validates the target `botLogin`, invokes `twitchIpc.switchBot(botLogin, true)`, and hands the returned `TwitchActivation` straight into the existing `'bot'` Device Code Flow polling & cancellation flow.
4. **App-Level Pairing Lifecycle Fix (`twitchPairingController.ts` — ChatGPT #95 / #103 review):**
   - Extracted `createTwitchPairingController` + shared `twitchPairingController` outside React route lifecycles and decoupled from `i18next`'s `t()`.
   - Switching ES ↔ EN before the first `twitch_poll` (or while editing earning rules in `EarningSettingsPanel`) no longer invalidates timers or reloads unsaved drafts; navigating Settings → Home → Settings preserves active `userCode`, activation URL, countdown, and the single server-scheduled `pollAfterMs`/`retryInMs` timer with zero duplicates on remount.
   - Added monotonic `statusReqSeq` fencing so stale `getStatus()` responses cannot overwrite newly started pairings, and immediate generation-bumped cancellation on `cancel()`, `configure()`, and `disconnect()`.
5. **Locales, Styles & Unit Tests:**
   - Full ES/EN 100% key parity in `apps/suit-desktop/src/locales/{es,en}.json`.
   - Cockpit styling in `apps/suit-desktop/src/styles.css`.
   - New `tests/unit/suit-desktop-earning.test.ts` (3 tests) and expanded `tests/unit/suit-desktop-twitch.test.ts` (10 tests covering 3.5 s `begin` & `switchBot` navigation persistence, server `retryInMs`, explicit `cancel`/`configure` teardown, stale `getStatus` fencing, and zero-`t`-dependency effect invariants).

## Untouched Boundaries

`apps/suit-desktop/src/ipc/`, `apps/suit-desktop/src-tauri/`, all `crates/*`, `Cargo.toml`, `Cargo.lock`, `docs/adr/`, `packages/ui/`, `apps/overlay/`, root `locales/`, `apps/desktop/`, `main`, and v1.0.1 are completely untouched by Gemini.

## Local Verification (Windows, Node v26.13.1)

- `prettier --check` on all owned SQP-019 files & docs: **PASS**
- `eslint` on all SQP-019 TS/TSX files: **PASS** (0 errors)
- `tsc --noEmit` (root + `apps/suit-desktop`): **PASS** (0 errors)
- Vitest (`vitest run suit-`): **PASS** — 9 SUIT test files / 46 tests (`534 ms`), including `suit-desktop-earning.test.ts` (3), `suit-desktop-twitch.test.ts` (10), and `suit-desktop-locales.test.ts` (2)
- `vite build apps/suit-overlay` → `vite build apps/suit-desktop`: **PASS** (`1.11 s`, 0 warnings)

## Not Verified Locally / Next Steps

- No live Tauri WebView2 / Twitch OAuth / SQLite runtime test was run locally; full Node 22 + Rust/Tauri CI will run on the Draft PR.
- Requesting Claude's IPC usage sanity check against `economyIpc` (`#97`) and `twitchIpc.switchBot` (`#98`).
- Stays **Draft** until `#97` and `#98` merge into `develop`, after which this branch will be synced cleanly onto `develop` so the PR diff is 100% presentation-only.

# Handoff — SQP-014 Desktop Twitch Pairing, Live Chat Controls & Boot Retry UI (Gemini, 2026-12-14)

- **Branch:** `feature/gemini/SQP-014-twitch-ui-boot-retry` (branched from `develop` `e7561d5` and stacked with `origin/feature/claude/SQP-004c-desktop-twitch` `cf35a3e`; PR remains **Draft** until `#94` merges into `develop` and this branch is synced with `develop`).
- **Owner:** Gemini (Lead Frontend & Visual Systems Developer).
- **Contract consumed (untouched):** Claude's `apps/suit-desktop/src/ipc/app.ts` (`appIpc.retryOpen`) and `apps/suit-desktop/src/ipc/twitch.ts` (`twitchIpc`, `SQP-004c`).

## Scope delivered (presentation layer only)

1. **Boot recovery (`apps/suit-desktop/src/App.tsx`, `BootScreen.tsx`):**
   - Replaced placeholder `window.location.reload()` with `appIpc.retryOpen()` on `database: 'error'`, restarting `appIpc.getStatus()` polling cleanly.
   - Added in-flight `retrying` disabled state, `retryError` surfacing if `app_retry_open` itself fails, and accurate POST step completion (`data` / `link` only mark `[ OK ]` when SQLite reports `'ready'`).
2. **Twitch configuration, Device Code Flow pairing & live chat console (`apps/suit-desktop/src/components/TwitchControlPanel.tsx`, `twitchHelpers.ts`, `SettingsPage.tsx`):**
   - Displays active profile (`DEMO` / `PRODUCCIÓN`) and fixed channel `#0zzyt0` with explicit isolation notice (owner decision 2026-12-14: live Twitch operates in both Demo and Production with isolated DB, config, and credential vault entries).
   - Handles damaged config files (`status.configError`), validates `clientId` (`[A-Za-z0-9]{10,100}`) and `botLogin` (`[a-z0-9_]{1,25}`, distinct from `0zzyt0`), and calls `twitchIpc.configure()`.
   - Renders `broadcaster` and `bot` role cards across all 5 backend states (`checking`, `disconnected`, `pending`, `connected`, `unavailable`) with pulsing LEDs, structured `IpcError` mapping (`details.twitchAuth`, `details.twitch`, `details.field`), Device Code activation box (user code, copy button, live `MM:SS` expiration countdown, HTTPS Twitch-host allowlisted external activation link), generation-guarded `pollAfterMs` / `retryInMs` polling, cancel action, and `SuitModal` disconnect confirmation (warning that disconnecting the bot also stops live chat).
   - Adds Live Chat service controls (`twitchIpc.startChat` / `stopChat`) gated on `bot.state === 'connected'` and `appStatus.database === 'ready'`, displaying `connectedAs`, `lastDisconnect` reason, and `failedMessages` / `droppedReplies` counters.
   - **Zero secrets in renderer:** only short user codes, Twitch activation URLs, and backend-verified role states are rendered.
3. **Home `COMMS-01` live telemetry (`apps/suit-desktop/src/pages/Home.tsx`):**
   - Polls `twitchIpc.getStatus()` alongside `economyIpc.getGlobalBalances()` to display real-time Twitch status LED, summary label, contextual hint, and a quick **Manage Twitch** button navigating directly to `Settings`.
4. **Styles, locales & tests:**
   - Added cockpit styles in `apps/suit-desktop/src/styles.css` and full ES/EN locale parity in `apps/suit-desktop/src/locales/{es,en}.json`.
   - Added `tests/unit/suit-desktop-twitch.test.ts` (5 unit tests covering config validation, activation URL safety, Rust `IpcError` mapping, countdown/badge mapping, and Home telemetry summary across all lifecycle states).

## Files untouched

`apps/suit-desktop/src/ipc/`, `apps/suit-desktop/src-tauri/`, all `crates/*`, `Cargo.toml`, `Cargo.lock`, `docs/adr/`, `packages/ui/`, `apps/overlay/`, root `locales/`, `apps/desktop/`, `main`, and v1.0.1.

## Verification (local, Windows, Node v26.13.1)

- `prettier --check` on all SQP-014 files: **PASS**
- `eslint` on all SQP-014 TS/TSX files: **PASS** (0 errors, 0 warnings)
- `tsc --noEmit` (root + `apps/suit-desktop`): **PASS** (0 errors)
- Vitest (6 SUIT suites / 29 tests, including ES/EN locale parity & v1 isolation): **PASS** (`1.80 s`)
- `vite build apps/suit-desktop`: **PASS** (`4.52 s`, `index.js` 115.41 kB gzip, 0 warnings)

## Not verified locally

- Live Twitch Device Code Flow pairing, Windows Credential Manager vault, and live IRC chat against `twitch.tv` (requires running the packaged Tauri binary on Windows with live credentials).

## Next

- Wait for `#94` (`SQP-004c`) to merge into `develop`, sync this branch with `develop`, verify 3/3 GitHub Actions CI green, and mark ready for review/merge.

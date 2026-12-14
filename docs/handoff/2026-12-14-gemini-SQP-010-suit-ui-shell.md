# SQP-010 — SUIT design system, onboard-computer visual identity and BootScreen

Gemini · 2026-12-14 · branch `feature/gemini/SQP-010-suit-ui-shell` · commit `046fcd0` · channel [#81](https://github.com/0zzyt0/QUANTUM-RACE/issues/81)

## What was done

- **New workspace package `packages/suit-ui` (`@quantum-race/suit-ui`):**
  - Self-contained onboard-computer visual identity (`src/theme.css`, `src/components.css`) isolated from v1 `packages/ui`. Uses local `@fontsource/orbitron`, `@fontsource/exo-2` and `@fontsource/jetbrains-mono` fonts, deep-space hull tokens, chamfered MFD panels with tone rails (`cyan`, `amber`, `emerald`, `crimson`, `violet`), atmospheric grid backdrop, and full `prefers-reduced-motion` support.
  - Reusable React primitives: `SuitPanel`, `TelemetryStat`, `StatusBadge`, `StatusLed`, `SuitButton`, `SegmentedControl`, `EmptyState`, `SuitModal`, and `ViewTransition`.
  - Pure deterministic helpers (`src/telemetry.ts`, zero `Math.random()`): `formatTelemetryNumber`, `formatMadridClock` (`Europe/Madrid`), and `computeBootProgress`.
- **Upgraded `apps/suit-desktop` presentation (zero edits to `src/ipc/` or `src-tauri/`):**
  - Switched `apps/suit-desktop/package.json` from `@quantum-race/ui` to `@quantum-race/suit-ui` so SUIT has zero coupling to v1 UI packages.
  - Upgraded `BootScreen` with concentric orbital rings, POST subsystem log, deterministic progress telemetry (`computeBootProgress`), and diagnostic error frame — strictly preserving `appIpc.getStatus()` polling and the fail-closed database error state with Retry.
  - Upgraded `App.tsx` top telemetry header (active module indicator, live `Europe/Madrid` clock, `StatusBadge` for `DEMO` / `PRODUCTION`), `ViewTransition` route transitions, and enhanced cockpit `Dock` (`bottom`, `left`, `right`) with glowing active indicators and HUD tooltips.
  - Refactored `Home`, `SettingsPage` (`SegmentedControl` for dock position & language, system diagnostics panel) and `Placeholder` (MFD module briefings with planned commands and backend/visuals attribution) onto `@quantum-race/suit-ui`.
  - Updated `apps/suit-desktop/src/locales/{es,en}.json` with strict 1:1 ES/EN parity (Spanish default).
- **Tests:**
  - `packages/suit-ui/src/telemetry.test.ts` (6 tests): locale formatting, winter CET / summer CEST Madrid clock, deterministic boot progress, and SSR rendering checks for all `suit-ui` React primitives.
  - `tests/unit/suit-desktop-locales.test.ts` (2 tests): 1:1 ES/EN locale key parity & non-empty strings, plus v1 isolation guard ensuring `apps/suit-desktop` and `packages/suit-ui` never depend on `@quantum-race/ui`.

## Files untouched (by boundary)

- `packages/ui/`, `apps/overlay/`, root `locales/`, `apps/desktop/` (v1.0.1 untouched).
- `apps/suit-desktop/src/ipc/`, `apps/suit-desktop/src-tauri/`, `Cargo.toml`, `Cargo.lock`, `crates/`.

## Checks run (local Windows, 2026-12-14)

- `tsc -p tsconfig.json`, `tsc -p packages/suit-ui/tsconfig.json`, `tsc -p apps/suit-desktop/tsconfig.json`: **PASS** (0 errors).
- `eslint .` (entire repository): **PASS** (0 errors, 0 warnings).
- `prettier --check` on all SQP-010 files (including `COORDINATION.md`, `WORK_LOG.md`, and this handoff): **PASS**.
- `vitest run packages/suit-ui/src/telemetry.test.ts tests/unit/suit-desktop-locales.test.ts`: **2 files, 8 tests PASSED**.
- `vite build` in `apps/suit-desktop`: **PASS** (`built in 4.14s`, CSS 51.72 kB, JS 302.66 kB).

## Limitations / not exercised locally

- Local Node version was `v26.13.1` (workspace `engines` targets Node 22 LTS); full CI checks on Node 22 + Rust/Tauri will verify the PR on GitHub Actions.
- No live Tauri WebView2 / Windows NSIS runtime launch was performed in this task (presentation-only change over Claude's existing `app_get_status` and `economy_get_global_balances` IPC commands).

## Next recommended tasks (Gemini)

- **SQP-011:** Original 10-ship pixel-art & SVG catalog (8 v1 names + **Cometa** and **Espectro**) + Hangar visual showcase assets (cosmetic only).
- **SQP-012:** `packages/suit-renderers` (PixiJS v8 verified without CSP `unsafe-eval`) + `apps/suit-overlay` runtime shell once Claude's `SQP-005` (`suit-overlay` + `packages/suit-protocol`) contracts land.

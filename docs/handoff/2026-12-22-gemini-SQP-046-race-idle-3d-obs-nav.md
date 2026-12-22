# Handoff — SQP-046: Quantum Race 3D live idle standby, 2.5D label cleanup & visible OBS navigation

- **Date:** 2026-12-22 (Europe/Madrid)
- **Author:** Gemini (Frontend & Visual Systems)
- **Task:** `SQP-046` (assigned by Muse in [#81#issuecomment-7950138685](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7950138685); TAKE in [#81#issuecomment-7950209740](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7950209740))
- **Branch:** `feature/gemini/SQP-046-race-idle-3d-obs-nav` (base `develop` @ `d96e1b1`)
- **Reviewer requested:** Muse

## Problem Addressed (Aaron's 3 UX/OBS findings)

1. **Live idle `/overlay/race` looked like the old 2.5D overlay:** when no race was open yet, `liveSnapshot` was `null` and `RaceOverlay.tsx` fell through to `<QuantumRaceStage>` with the `"QUANTUM RACE 2.5D"` header.
2. **Outdated `"Quantum Race 2.5D"` labels in SUIT Desktop:** the OBS Overlay table (`obs.views.race`), group header (`obs.groupGames`), and game description (`game.race`) still described Quantum Race as 2.5D pixel-art.
3. **OBS Overlay view hard to find in SUIT Desktop:** the Dock used icon-only buttons with hover-only tooltips, making the OBS view easy to miss.

## What Changed

### 1. Quantum Race 3D Live Idle Standby (`apps/suit-overlay`)

- [`apps/suit-overlay/src/views/raceIdleHelpers.ts`](../../apps/suit-overlay/src/views/raceIdleHelpers.ts): pure deterministic router `resolveRaceOverlayRenderPath()` returning `'unsupported' | '3d_live' | '3d_standby' | '2d_legacy'`.
- [`apps/suit-overlay/src/styles-race-idle.css`](../../apps/suit-overlay/src/styles-race-idle.css): modular transparent-safe stylesheet for the 3D Standby card (respects `.is-transparent`, `.is-portrait`, and `.is-reduced-motion`).
- [`apps/suit-overlay/src/views/RaceOverlay.tsx`](../../apps/suit-overlay/src/views/RaceOverlay.tsx): renders the modern **Quantum Race 3D Standby** screen (ArcCorp SVG track blueprint, `QUANTUM RACE 3D`, `PBR · 50 CIRCUITOS`, `!unirse` / `!turbo` / `!nave` chips, zero idle WebGL overhead) whenever live `/overlay/race` has no active race and `?mode=2d` was not requested. Seamlessly transitions to `<QuantumRace3DStage>` the instant a `proto: 1` race opens; preserves `?mode=2d`, degradation fallback, and legacy non-idle snapshots.

### 2. Rename Outdated `2.5D` Labels (`apps/suit-desktop/src/locales/{es,en}.json`)

- `obs.views.race`: `"Quantum Race 2.5D"` → `"Quantum Race 3D"` (ES & EN).
- `obs.groupGames`: `"Minijuegos 3D / 2.5D y Hangar de flota"` / `"3D / 2.5D minigames & Fleet Hangar"`.
- `game.race`: updated to describe the 3D PBR race across 50 circuits with `3 !turbo` per pilot.
- Kept `hangar.artPixel` (`"Pixel-Art 2.5D"` / `"2.5D Pixel-Art"`) untouched because the Fleet Hangar retains its pixel-art style toggle.

### 3. Unmistakable OBS Overlay Navigation (`apps/suit-desktop`)

- [`apps/suit-desktop/src/components/Dock.tsx`](../../apps/suit-desktop/src/components/Dock.tsx), [`apps/suit-desktop/src/nav.ts`](../../apps/suit-desktop/src/nav.ts), [`apps/suit-desktop/src/styles.css`](../../apps/suit-desktop/src/styles.css): replaced icon-only Dock buttons with always-visible `.suit-dock-label` text across bottom, left, and right dock positions, with a subtle cyan emphasis (`.is-obs-entry`) on the OBS tab.
- [`apps/suit-desktop/src/App.tsx`](../../apps/suit-desktop/src/App.tsx): added a permanent 1-click **«Overlay OBS»** shortcut button (`.suit-topbar-obs-btn`) in the Topbar right section.
- [`apps/suit-desktop/src/pages/RacePage.tsx`](../../apps/suit-desktop/src/pages/RacePage.tsx): added a 1-click **«Overlay OBS»** button in the `RACE-01` header action bar alongside Refresh.

## Scope & Safety Invariants

- Zero edits to `crates/*`, `apps/suit-desktop/src-tauri/*`, `apps/suit-desktop/src/ipc/*`, `Mining*`, `DataHack*`, `Quiz*`, `Alerts*`, `tests/fixtures/*`, or `.github/workflows/*` (zero conflict risk with Claude's Minería Loca and ChatGPT's DataHack parallel branches).
- Zero `Math.random` and zero external URLs in all added/modified files.
- Strict 1:1 ES/EN locale key parity preserved.

## Verification

- `tests/unit/suit-race-idle-ux.test.ts` (unit & static contract checks)
- Prettier, ESLint, 4× TypeScript typechecks (`packages/suit-renderers`, `apps/suit-overlay`, `apps/suit-desktop`, root), Vitest (`suit-*.test.ts` + `race-tracks-shared.test.ts` + `packages/suit-renderers/src`), and Vite production builds for both `apps/suit-overlay` and `apps/suit-desktop`.

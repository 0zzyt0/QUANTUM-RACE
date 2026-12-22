# Handoff — SQP-056: Star Citizen MobiGlas animated Twitch Alerts (`AlertsOverlay`)

- **Date:** 2026-12-22 (Europe/Madrid)
- **Author:** Gemini (Frontend & Visual Systems)
- **Task:** `SQP-056` (owner request for modern animated Star Citizen-themed Twitch alerts; TAKE in [#81#issuecomment-7969854033](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7969854033))
- **Branch:** `feature/gemini/SQP-056-starcitizen-alerts-fx` (base `develop` @ `d430c1a`)
- **Reviewer requested:** Muse

## What Changed

### 1. Six Bespoke Star Citizen Alert Themes & Holographic Emblems (`apps/suit-overlay`)

- [`apps/suit-overlay/src/views/alertThemeModels.ts`](../../apps/suit-overlay/src/views/alertThemeModels.ts): defines distinct Star Citizen color palettes, MobiGlas telemetry headers (`COMMS://UEE-ENLIST`, `FLEET://COMMISSION`, `FLEET://VETERAN-LOG`, `FLEET://SQUADRON-DROP`, `POWER://QUANTUM-SURGE`, `ALERT://JUMP-POINT-RAID`), sector tags, duration clamping (`2500..12000 ms`), deterministic quantum star-streak particle burst (FNV-1a + Mulberry32), and a full 6-event `?demo=1` showcase loop.
- [`apps/suit-overlay/src/views/AlertStarCitizenEmblem.tsx`](../../apps/suit-overlay/src/views/AlertStarCitizenEmblem.tsx): six custom animated vector emblems (`follow` UEE interceptor + radar lock, `sub` fleet commission wings + star chevron, `resub` veteran hexagonal shield, `gift_sub` 3-ship warp squadron in V-formation, `bits` crackling Quantanium energy crystal, `raid` swirling Jump-Point portal + incoming raid fleet).
- [`apps/suit-overlay/src/styles-alerts-sc.css`](../../apps/suit-overlay/src/styles-alerts-sc.css) & [`apps/suit-overlay/src/views/AlertsOverlay.tsx`](../../apps/suit-overlay/src/views/AlertsOverlay.tsx): renders a transparent OBS-safe chamfered MobiGlas hologram chassis with Quantum Travel arrival flare, deterministic 20-streak particle burst, animated corner targeting brackets, signal bars, scanlines + light sheen sweep, bottom laser depletion timer bar, and smooth warp-out exit animation (`ALERT_EXIT_ANIM_MS = 520 ms`). Harmonizes all 3 existing style presets (`cyber-deck`, `quantum-surge`, `minimal-hud`) and respects `params.motion === 'reduced'` + OS `prefers-reduced-motion`.

## Preserved Contracts & Safety Invariants

- 100 % preservation of Claude's `SQP-036` sound and queue pipeline (`playAlertSound`, `playCustomAlertSound`, `shouldPlayAlertSound`, `CueDeduplicator`, custom sounds ref, `?volume=`, `?sound=1`, `TEST` badge, and anonymous gift privacy).
- Pure OBS overlay presentation upgrade; zero edits to `crates/*`, `apps/suit-desktop/*`, `tests/fixtures/*`, or `.github/workflows/*`, and zero code overlap with `#149` (`SQP-054`) or `#150` (`SQP-055`).
- Zero `Math.random` and zero external URLs across all touched files.

## Verification

- Prettier `--check` (all code & Markdown files), ESLint, 4× TypeScript typechecks (`packages/suit-renderers`, `apps/suit-overlay`, `apps/suit-desktop`, root), Vitest (including [`tests/unit/suit-overlay-alerts.test.ts`](../../tests/unit/suit-overlay-alerts.test.ts) and new [`tests/unit/suit-overlay-alerts-fx.test.ts`](../../tests/unit/suit-overlay-alerts-fx.test.ts)), and Vite production builds for `apps/suit-overlay` and `apps/suit-desktop`.

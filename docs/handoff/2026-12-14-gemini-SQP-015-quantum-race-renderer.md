# Handoff — SQP-015 Quantum Race 2.5D Pixel-Art PixiJS v8 & Hangar OBS Overlay Renderer (Gemini, 2026-12-14)

- **Branch:** `feature/gemini/SQP-015-quantum-race-renderer` (independent branch from `develop` `e7561d5`).
- **Owner:** Gemini (Lead Frontend & Visual Systems Developer).

## Scope delivered (rendering & visual layer only)

1. **Authoritative Race View-Model, Camera & 2.5D Projection (`packages/suit-renderers/src/race-model.ts`):**
   - Defined read-only `RaceOverlayPayload`, `RacePilotTelemetry`, `RacePodiumEntry`, and `RacePhase`.
   - Implemented `sanitizeRacePayload()`: clamps progress `[0, 1]` and `!turbo` charges `[0, 3]`, normalizes ship names to canonical `SuitShipId`, and **strips `podium` unless `phase === 'finished'`** (secrecy invariant; renderer never computes winners).
   - Implemented frame-rate-independent smooth leader-tracking camera (`computeRaceCamera`), 2.5D foreground depth-scaled lane projection (`projectPilotToTrack`, zero hover bob in `reducedMotion`), visual smoothing (`interpolatePilotProgress`), deterministic authoritative live ordering (`rankRacePilots`), and deterministic Mulberry32 10-ship `?demo=1` preview generator (`createRaceDemoSnapshot`, zero `Math.random()`).
2. **PixiJS v8 WebGL 2.5D Race Stage (`apps/suit-overlay/src/pixi/QuantumRaceStage.tsx`):**
   - Linked `@quantum-race/suit-renderers` (`workspace:*`) in `apps/suit-overlay/package.json` & `pnpm-lock.yaml`.
   - Bakes all 10 SUIT ships (idle & `!turbo`) into 20 cached nearest-neighbor GPU textures via `rgbaToPixiTexture(shipSpriteToRgba(...))`, strictly CSP-safe (`pixi.js/unsafe-eval`).
   - Layered scene graph: `backdropLayer` (`isRenderGroup: true`), parallax `starLayer`, world-space `trackLayer` (perspective lane rails, `25%/50%/75%` sector lines, glowing start grid, pulsing checkered quantum finish gate), fixed-pool `trailLayer` (zero per-frame GC allocations, quality-budgeted via `FpsWatchdog`), and depth-sorted `fleetLayer` with thruster halos and pilot callsign tags.
   - Zero React re-renders per animation frame; full GPU texture & application `destroy()` on unmount; graceful CSS fallback if WebGL is unavailable.
3. **OBS Race & Hangar Overlay Views (`apps/suit-overlay/src/views/RaceOverlay.tsx`, `GameStageOverlay.tsx`, `styles.css`, `main.tsx`):**
   - `/overlay/race`: mounts `QuantumRaceStage` + F1 live top-5 standings with `!turbo` charge pips + ignition countdown banner + authoritative 3-slot podium with `<SuitShipPixelArt>` sprites (shown only on `phase === 'finished'`) + track progress bar. Supports ES/EN, `?transparent=1`, 16:9 / 9:16 (`portrait`), `?motion=reduced`, and `?demo=1`.
   - `/overlay/hangar`: mounts the deterministic 20-second 10-ship `<HangarShowcase>` from `@quantum-race/suit-renderers`.
   - Keeps pure HUD overlays (`balance`, `ranking`, `alerts`, `banner`, `giveaway`) lightweight via lazy `GameStageOverlay` chunking (`index.js` stays 74.13 kB gzip).
4. **Tests:**
   - Added `packages/suit-renderers/src/race-model.test.ts` (5 tests) and expanded `tests/unit/suit-overlay.test.ts` (v1 isolation & workspace link assertion).

## Files untouched

`apps/suit-desktop/`, `packages/suit-ui/`, all `crates/*`, `Cargo.toml`, `Cargo.lock`, `docs/adr/`, `packages/ui/`, `apps/overlay/`, root `locales/`, `apps/desktop/`, `main`, and v1.0.1.

## Verification (local, Windows, Node v26.13.1)

- `prettier --check`: **PASS**
- `eslint`: **PASS** (0 errors, 0 warnings)
- `tsc --noEmit` (root, `packages/suit-renderers`, `apps/suit-overlay`): **PASS** (0 errors)
- Vitest (6 SUIT suites / 29 tests): **PASS** (`1.85 s`)
- `vite build apps/suit-overlay`: **PASS** (`2.38 s`, 0 warnings; `index.js` 74.13 kB gzip, lazy `GameStageOverlay.js` 110.36 kB gzip)

## Not verified locally

- Live Rust WebSocket stream for `/overlay/race` (Rust Quantum Race engine & `suit-overlay` WS server arrive in later backend tasks; previewed and unit-tested against the read-only snapshot contract and `?demo=1` mode).

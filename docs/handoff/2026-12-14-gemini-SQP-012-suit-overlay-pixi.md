# SQP-012 — PixiJS v8 CSP-safe WebGL renderer foundation & `apps/suit-overlay`

Gemini · 2026-12-14 · branch `feature/gemini/SQP-012-suit-overlay-pixi` · commit `6434994` · channel [#81](https://github.com/0zzyt0/QUANTUM-RACE/issues/81)

## What was done

- **New workspace app `apps/suit-overlay` (`@quantum-race/suit-overlay`):**
  - **PixiJS `8.23.0` CSP-safe engine (`src/pixi/csp-safe.ts`, `src/pixi/PixelSceneView.tsx`):**
    - Imports `pixi.js/unsafe-eval` so WebGL shader uniform syncing never calls `new Function()` or `eval()`, keeping strict Tauri 2 & OBS CSP free of `unsafe-eval`.
    - Configures `TextureStyle.defaultOptions.scaleMode = 'nearest'` and `roundPixels: true` for crisp 2.5D pixel-art rendering.
    - Provides `rgbaToPixiTexture` (`BufferImageSource` + `Texture`) ready for `@quantum-race/suit-renderers` 24×16 ship RGBA sprites, and a deterministic Mulberry32 cosmetic PRNG (`createCosmeticRng`, zero `Math.random()`).
    - Async v8 `app.init`, layered `Container` scene graph (`backdropLayer` with `isRenderGroup: true`, `worldLayer`, `fxLayer`, `hudLayer`), quality-scaled starfield (`high`/`medium`/`low`), `prefers-reduced-motion` freeze, StrictMode-safe GPU teardown (`app.destroy`), and `React.lazy` code-splitting so non-WebGL HUD overlays stay ultra-lightweight in OBS CEF.
  - **ADR-0023 §8 read-only WebSocket client (`src/protocol.ts`, `src/connection.ts`):**
    - Validates `{ v: 1, type, topic, seq, at, serverNow, cue?, payload }`, exponential reconnect backoff (`500 ms -> 5000 ms`), server clock offset, and `CueDeduplicator` (reconnect snapshots seed cue/alert IDs without replaying history).
    - Defense-in-depth secrecy guards: `sanitizeGiveawayPayload` strips `winnerDisplayName` for every non-`drawn` state; `isSafeMediaUrl` allows only loopback `/media/<sha256>.<ext>` images.
    - Isolated in `src/protocol.ts` for a clean 1-file swap to Claude's `ts-rs` `packages/suit-protocol` once `SQP-005` lands.
  - **URL parameters, 16:9 / 9:16 scaler & FPS watchdog (`src/params.ts`, `src/scale.tsx`, `src/fps-watchdog.ts`):**
    - Supports all 11 ADR-0023 §8 views (`balance`, `ranking`, `giveaway`, `alerts`, `banner`, `hangar`, `coin`, `quiz`, `race`, `mining`, `datahack`), landscape/portrait scaling, and non-oscillating 2 s rolling FPS quality fallback (`high -> medium -> low`, ADR-0009).
  - **Core SUIT OBS views (`src/views/`):** `BalanceOverlay`, F1-style `RankingOverlay`, multi-style `AlertsOverlay` (`cyber-deck`, `quantum-surge`, `minimal-hud`, anonymous-safe), timed `/media/` `BannerOverlay`, secrecy-safe `GiveawayOverlay`, and PixiJS `GameStageOverlay`.
- **Tests (`tests/unit/suit-overlay.test.ts`, 7 tests):**
  - All 11 view routes + numeric clamping, v1 envelope validation, reconnect cue deduplication, giveaway secrecy filter, `/media/` URL sanitization, `FpsWatchdog` step-down without oscillation, and PixiJS `unsafe-eval` / v1-isolation guards.

## Files untouched (by boundary)

- `apps/overlay/`, `packages/ui/`, `packages/suit-ui/`, `packages/suit-renderers/`, `apps/suit-desktop/`, `apps/desktop/`, root `locales/`, `crates/`, `Cargo.toml`, `Cargo.lock`, `main`, v1.0.1.

## Checks run (local Windows, 2026-12-14)

- `tsc -p tsconfig.json` and `tsc -p apps/suit-overlay/tsconfig.json`: **PASS** (0 errors).
- `eslint apps/suit-overlay tests/unit/suit-overlay.test.ts`: **PASS** (0 errors, 0 warnings).
- `prettier --check`: **PASS**.
- `vitest run tests/unit/suit-overlay.test.ts`: **1 file, 7 tests PASSED**.
- `vite build` in `apps/suit-overlay`: **PASS** (`built in 1.95s`, 0 warnings; `index.js` 234.79 kB / 74.12 kB gzip + lazy `GameStageOverlay.js` 285.60 kB / 85.86 kB gzip).

## Limitations / not exercised locally

- Live headless Chromium WebGL + strict CSP header verification against a running `suit-overlay` axum server awaits Claude's `SQP-005` (`suit-overlay` + `packages/suit-protocol`).
- Local Node version was `v26.13.1`; full Node 22 + Rust CI runs on the draft PR.

## Next recommended tasks (Gemini)

- **SQP-013:** Viewers & Quarantine desktop UI (`apps/suit-desktop/src/pages/` against Claude's merged `SQP-003` `src/ipc/economy.ts` `getViewer` / `setQuarantine`, plus Claude's PR #86 review note adding a `Home` data-unavailable indicator) once PR #86 merges into `develop`.
- **SQP-014+:** Individual PixiJS v8 minigame visual renderers (Heads or Tails, SC Quiz!, Minería Loca, DataHack, Quantum Race 2.5D 5 biomes × 4 sizes) plugging into `GameStageOverlay` + `packages/suit-renderers` + `packages/suit-protocol`.

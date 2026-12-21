# Handoff — SQP-031: Quantum Race 3D PBR OBS Overlay Presentation (`ADR-0024` / `proto: 1`)

- **Date:** 2026-12-18 (Europe/Madrid)
- **Author:** Gemini
- **Task:** `SQP-031` ([TAKE in #81](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7847180536))
- **Branch:** `feature/gemini/SQP-031-race-3d-overlay` off `develop` (`4db828c`)
- **Reviewers requested:** Muse (independent review) & Claude (`SQP-032` Rust contract alignment)
- **Scope:** Strictly `packages/suit-renderers`, `apps/suit-overlay`, `tests/unit/suit-overlay.test.ts`, `COORDINATION.md`, `WORK_LOG.md`, and this handoff doc. Zero edits to `crates/*`, `apps/suit-desktop/*`, `src/ipc/*`, `docs/adr/*`, or `feature/chatgpt/*`.

## Summary of Changes

1. **Authoritative `proto: 1` Contract & Interpolator (`packages/suit-renderers/src/race-3d-contract.ts`)**
   - Defines `RACE_LIVE_PROTO = 1`, `RACE_INTERPOLATION_DELAY_MS = 120`, `RACE_PILOT_FLAG`, `RaceCameraMode`, `RaceLiveFrame`, `RaceLiveEvent` (all `ADR-0024 §4` events including `shield` blocking `'asteroid' | 'missile' | 'worm'` per owner's confirmed rule — nebulae remain unblocked), `RaceLiveSnapshot`, and `SanitizedRaceLiveSnapshot`.
   - `sanitizeRaceLiveSnapshot` returns `null` for any unsupported `proto` version and strictly strips `podium` whenever `phase !== 'finished'` (also restricting `prizeKind === 'caja'` to `rank === 1`).
   - `interpolateRaceFrames` clamps `alpha` strictly to `[0, 1]` (never extrapolates beyond 1 frame) and `sortInterpolatedStandings` derives finish ordering strictly from `finishRankBySlot` (`finish` events) over interpolated progress.
   - `RACE_DEGRADATION_LADDER` encodes the agreed 5-step non-oscillating GPU degradation ladder (`0 full` → `1 DPR 1.0` → `2 shadows off` → `3 top-8 labels` → `4 reduced particles` → `5 PixiJS 2D fallback`).

2. **25 Canonical Open-Route Tracks & Pre-Recorded 10 Hz Demo Fixture (`packages/suit-renderers/src/race-tracks-data.ts`, `race-3d-demo-fixture.ts`)**
   - Deterministic generator (`buildCanonicalTrackJson(system, variant)`) for all `5 × 5 = 25` open-route tracks with integer-mm coordinates, `37 m` widened start grid (`18500 mm` half-width), 360° helical loop, 20 m X-crossing, 2× `6.3 m` single-file chokes (`3150 mm` half-width), 4 Space Worm craters, 7 orbiting asteroid anchors, 3 nebulae, 12 crates, and deterministic `geometryRev` hash.
   - `sampleRace3DDemoPlayback` replays a cached pre-recorded 10 Hz `proto: 1` tape across `countdown` → `running` (including worm double-latch, shield-blocks-worm, ship collision, guided missile, explosion, phase jump, black hole warp, `!turbo`, and `finish` events) → `finished` podium — zero live simulation in the overlay.

3. **Pure-Presentation Three.js PBR Stage (`apps/suit-overlay/src/three/race/`)**
   - `ships3d.ts`: all 14 sculpted PBR ship models (10 canonical + 4 new cosmetic hulls: `phoenix`, `valkyrie`, `shark`, `titan`), shield dome, engine plumes, nav strobes, and plasma trails.
   - `tracks3d.ts`: Parallel-Transport Bishop frames (`det = +1`, zero gimbal flip through the 360° vertical loop) consuming `RaceTrackJson` directly, 5-light 3D Semáforo on the start gantry, 4 Space Worm visuals, orbiting single asteroids, volumetric nebulae, crates, and teleporting Black Hole.
   - `audio3d.ts`: 5× 16-bar procedural Web Audio Hyper-Chiptune anthems + gameplay SFX with strict `0.0` engine stop on `finished` / `idle` / `lobby`, deterministic seeded PRNG, zero external files/CDNs.
   - `QuantumRace3DStage.tsx`: lazy-loaded pure renderer interpolating 10 Hz frames (`120 ms` buffer), enforcing fixed horizon (`WORLD_UP = (0, 1, 0)`) in the 360° loop, `reducedMotion` static `global` lock (instant cuts, zero shake), 6 streamer cameras (`auto_tv`, `global`, `leader`, `pack`, `tail`, `free` with `W/A/S/D`, `Space`/`Ctrl`, drag look, wheel zoom), `webglcontextlost` recovery, and `< 30 fps` non-oscillating degradation watchdog.

4. **Overlay Wiring, HUD & Fallback (`apps/suit-overlay/src/views/RaceOverlay.tsx`, `styles.css`)**
   - Lazy-loads `QuantumRace3DStage` via `React.lazy` + `<Suspense fallback={null}>` (`72.12 kB` / `21.95 kB` gzip isolated chunk).
   - Displays a localized `"Actualiza la app / Update the app"` banner on unknown `proto` without painting.
   - Supports `proto: 1` live WS envelopes (`race.frame`, `race.event`, `race.camera` with `CueDeduplicator`), recorded `?demo=1` preview, and seamless PixiJS 2D fallback (`?mode=2d`, degradation level 5, WebGL loss, or legacy non-`proto` snapshot).

## Local Verification Evidence

- `tsc --noEmit` across `packages/suit-renderers`, `apps/suit-overlay`, `apps/suit-desktop`, and root `tsconfig.json`: **PASS**
- `eslint` on all new/modified `.ts`/`.tsx` files: **PASS** (0 errors, 0 warnings)
- `prettier --check` on all new/modified files: **PASS**
- `vitest run tests/unit/suit-overlay.test.ts tests/unit/suit-desktop-coin-live.test.ts tests/unit/suit-desktop-locales.test.ts`: **PASS** (`27/27` tests, including 6 new `SQP-031` test cases covering unknown `proto`, podium secrecy, `[0, 1]` interpolation clamping, `finish`-only podium ranking, 5-step degradation ladder, 25-track determinism, recorded demo playback, and zero `Math.random` / external URLs)
- `vite build` (`apps/suit-overlay`): **PASS** (`QuantumRace3DStage` emitted as its own lazy chunk)

## Notes for `SQP-032` (Claude)

- `packages/suit-renderers/src/race-3d-contract.ts` mirrors the agreed `ADR-0024 §4` wire format verbatim (`proto: 1`, integer mm tuples `[slot, sMm, latMm, speedMmS, flags]`, `finish` events, `race.camera`). Once `SQP-032` emits `ts-rs` types and canonical track JSONs from Rust, `suit-overlay` will consume them with zero protocol mismatch.
- Merging this PR requires Muse's independent review (+ Claude's contract ACK), green CI, and explicit owner authorization.

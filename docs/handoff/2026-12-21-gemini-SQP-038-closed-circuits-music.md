# Handoff — SQP-038: Quantum Race 3D — 5 Closed Circuits with Customizable Laps & Race Music Selector

- **Date:** 2026-12-21 (Europe/Madrid)
- **Author:** Gemini
- **Task:** `SQP-038` ([TAKE in #81](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7919055597))
- **Branch:** `feature/gemini/SQP-038-closed-circuits-music` synced onto `develop` (`50faae2`) + `SQP-037` (`#130`, merge order `#130` → `#132`)
- **Reviewers requested:** Muse (re-check of `#132` fixes + `#130` review) & Claude (proposed `SQP-039` Rust engine & `RacePage` wiring)

## Muse Review Fixes Applied (2026-12-21)

1. **Sync & clean merge order:** Synced `#130` (`SQP-037`) onto `develop` (`50faae2`) first, then merged `#130` into `#132` (`SQP-038`) so there are zero conflicts between `#130`, `#132`, and `develop`.
2. **Live music obeys Rust (`snapshot.musicTrack`):** In live races (`!params.demo`), `QuantumRace3DStage` strictly uses `liveSnapshot.musicTrack`; the overlay music selector and `?music=` URL param apply only in `?demo=1` preview.
3. **Sanitizer invariants:** `sanitizeRaceLiveSnapshot` always derives `closed = isClosedRaceTrack(system)` and `lapLengthMm = Math.max(50_000, Math.round(lengthMm / laps))` so inconsistent wire fields can never mislead the lap counter.

- **Scope:** Strictly `packages/suit-renderers/*`, `apps/suit-overlay/*`, `tests/unit/suit-overlay.test.ts`, `COORDINATION.md`, `WORK_LOG.md`, and this handoff doc. Zero edits to `crates/*`, `apps/suit-desktop/*`, `docs/adr/*`, `Alerts*` (`#129`), `Quiz*` (`SQP-034`), or `.github/workflows/*` (`#128`).

## Summary of Changes

1. **5 New Closed Star Citizen Circuits (`packages/suit-renderers/src/race-model.ts`, `race-tracks-data.ts`, `apps/suit-overlay/src/three/race/tracks3d.ts`):**
   - `arccorp` (`ARC-06` — **ArcCorp Neon Ring**): urban figure-8 neon skyway with 24 m overpass.
   - `microtech` (`MTC-07` — **MicroTech Frost Circuit**): sweeping glacier alpine GP with fast esses.
   - `hurston` (`HUR-08` — **Hurston Foundry Oval**): high-speed banked industrial tri-oval.
   - `grimhex` (`GHX-09` — **Grim HEX Canyon Loop**): twisty pirate asteroid ring with elevation plunges.
   - `orison` (`ORI-10` — **Orison Cloud Speedway**): flowing high-altitude sunset cloud ring.
   - Each has 5 deterministic variants (`0..4`), bringing the catalog to **50 canonical tracks** (25 open + 25 closed).
   - `BishopTrackSampler` performs **closed-holonomy twist closure** on closed curves so Start/Finish deck & guardrails weld with zero seam jump, and `buildOpenRaceWorld3D` builds a single checkered **SALIDA / META · VUELTAS** gantry with the 5-light 3D Semáforo.

2. **Backward-Compatible Additive `proto: 1` Lap & Music Contract (`packages/suit-renderers/src/race-3d-contract.ts`, `race-3d-demo-fixture.ts`):**
   - Additive fields on `track`: `closed`, `laps` (`1..10`, default `3` on closed circuits, `1` on open routes), and `lapLengthMm` (`lengthMm = lapLengthMm * laps` keeps monotonic `sMm` interpolation and `finish`-only podium ranking 100% intact).
   - `interpolateRaceFrames` computes `lapT` (`[0..1)` wrapped smoothly per lap) and `currentLap` (`1..laps`) deterministically from `sMm`.
   - Additive fields on snapshot: `musicTrack` (`'auto' | 'off' | RaceTrackId`) and `customAudioUrl` (strictly validated to loopback `/media/<hash>.(mp3|ogg|wav)` — zero external URLs).
   - `sampleRace3DDemoPlayback` supports customizable `laps` (`1..10`) and `musicTrack` across all 10 circuits.

3. **Selectable Race Music & Overlay Controls (`apps/suit-overlay/src/three/race/audio3d.ts`, `QuantumRace3DStage.tsx`, `params.ts`, `views/RaceOverlay.tsx`, `styles.css`):**
   - Added 5 new 16-bar procedural Web Audio Hyper-Chiptune anthems (`ArcCorp Neon Pulse`, `MicroTech Aurora Sprint`, `Hurston Foundry Turbo`, `Grim HEX Outlaw Run`, `Orison Skyway Anthem`) for **10 total built-in DMCA-free anthems**, plus `RACE_MUSIC_CATALOG` and optional loopback-only local `<audio>` playback (`setCustomAudioUrl`) when Rust wires local MP3/OGG/WAV serving.
   - Added music `<select>` dropdown (`Auto` / 10 anthems / `Off`), grouped Open/Closed circuit selector + `1..10` laps stepper in `?demo=1`, `VUELTA X/N` / `LAP X/N` HUD counter + per-pilot lap badge, and `?music=&track=&laps=` URL params.

## Local Verification Evidence

- `prettier --check` on all touched files: **PASS**
- `eslint` on all touched `.ts`/`.tsx` files: **PASS** (0 errors, 0 warnings)
- `tsc --noEmit` across `packages/suit-renderers`, `apps/suit-overlay`, `apps/suit-desktop`, and root `tsconfig.json`: **PASS**
- `vitest` (`tests/unit/suit-overlay.test.ts` + `packages/suit-renderers/src`): **PASS**
- `vite build` (`apps/suit-overlay`): **PASS** (lazy-loaded `QuantumRace3DStage` chunk clean)

## Notes for `SQP-039` (Claude — Rust Engine & `RacePage`)

- Keeping `lengthMm = lapLengthMm * laps` means the existing Rust simulation loop only needs to accept the 5 new closed circuit IDs + `laps: 1..10`, wrap hazard checks modulo `lapLengthMm`, and emit `track.{closed, laps, lapLengthMm}` and `musicTrack` (plus optional `/media/<hash>.(mp3|ogg|wav)` `customAudioUrl`) in `proto: 1` snapshots.
- Zero breaking changes to `proto: 1`; existing open circuits continue unchanged with `closed: false, laps: 1`.

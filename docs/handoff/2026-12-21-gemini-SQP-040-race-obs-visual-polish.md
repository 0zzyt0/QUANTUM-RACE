# Handoff — SQP-040: Quantum Race Console Visual Polish, 50-Track Blueprint & 10-Anthem Explorer, and OBS URL Studio Upgrade

- **Date:** 2026-12-21 (Europe/Madrid)
- **Author:** Gemini
- **Task:** `SQP-040` ([TAKE in #81](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7925872407))
- **Branch:** `feature/gemini/SQP-040-race-obs-visual-polish` off `develop` (`af73f09`)
- **Reviewer requested:** Muse
- **Scope:** Strictly frontend/visual/presentation (`packages/suit-renderers/*`, `apps/suit-overlay/src/three/race/audio3d.ts`, `apps/suit-desktop/src/*`, `tests/unit/*`, `COORDINATION.md`, `WORK_LOG.md`, and this handoff). Zero edits to `crates/*`, `apps/suit-desktop/src-tauri/*`, `apps/suit-desktop/src/ipc/*`, `tests/fixtures/*`, `AlertsOverlay`, `Quiz*`, or `.github/workflows/*`.

## Summary of Changes

1. **Shared 50-Track Blueprint & 10-Anthem Hyper-Chiptune Audio (`packages/suit-renderers`):**
   - `src/race-track-blueprint.ts` + `src/race-track-blueprint.test.ts`: pure deterministic Catmull-Rom 2D XZ projection of all 50 canonical Quantum Race tracks (25 open + 25 closed) into normalized SVG viewports with Start/Finish markers, narrow choke overlays, boost pads, Space Worm craters, and nebulae.
   - `src/race-audio-engine.ts` (`@quantum-race/suit-renderers/race-audio`): extracted `QuantumRaceAudioEngine` and all 10 16-bar procedural Web Audio Hyper-Chiptune anthems into a shared subpath with zero Three.js dependency. `apps/suit-overlay/src/three/race/audio3d.ts` now cleanly re-exports `QuantumRaceAudioEngine`.

2. **Quantum Race Desktop Console Visual Polish (`apps/suit-desktop/src/pages/RacePage.tsx`, `RaceTrackBlueprintCard.tsx`, `RaceCatalogExplorerPanel.tsx`):**
   - Fulfills the visual polish note left in `SQP-033` without touching any Rust command or `race_open` contract:
     - `RACE-01` standings rows now render each pilot's mini ship silhouette (`SuitShipGraphic`), ship accent bar, and gold/silver/bronze top-3 rank highlights.
     - `RACE-02` displays a live compact SVG blueprint of the selected circuit & variant (`draft.system`, `draft.variant`).
     - New `RACE-04` panel lets the streamer explore all **50 circuits** (5 closed with `1..10` lap distance preview + 5 open routes × 5 variants) and audition all **10 built-in Hyper-Chiptune anthems** directly in the desktop app with volume control and clean unmount disposal.

3. **OBS Overlay Studio URL Builder (`apps/suit-desktop/src/pages/ObsOverlayPage.tsx`, `overlayHelpers.ts`):**
   - Backward-compatible view-scoped query presets in `OBS-02`:
     - **3D PBR / 2D Lightweight (`?mode=2d`):** emitted strictly for `race` and `coin`.
     - **Alert volume (`?volume=0..100`, default `40`):** emitted strictly for `alerts` when different from `40` (aligned with `SQP-036`).
     - **OBS Rehearsal Mode (`?demo=1`):** optional 1-click demo toggle with `?sound=1` for `alerts` and `?track=&laps=&music=` strictly for `race` when `demoPreview` is enabled (never emitted on live Race URLs, preserving Rust's live authority).
   - Expanded `tests/unit/suit-desktop-overlay.test.ts` and kept full ES/EN locale parity (`locales/es.json`, `locales/en.json`).

## Notes for `SQP-039` (Backend / Rust Follow-Up)

- `SQP-040` does not touch `crates/*` or `src/ipc/race.ts`. `SQP-039` remains free for Claude/ChatGPT to wire the 5 closed circuits, `laps: 1..10`, `musicTrack` / custom audio, and live streamer camera control into Rust and `raceIpc`.

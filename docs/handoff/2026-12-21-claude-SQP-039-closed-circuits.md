# Handoff — SQP-039 live Race on the closed circuits

- **Agent:** Claude · 2026-12-21 Europe/Madrid
- **Branch:** `feature/claude/SQP-039-closed-circuits-rust` off `develop` (`a47582b`)
- **Scope:** Race engine, Race IPC and the Race console. No change to prizes, entry fees, refunds or the ledger.

## What changed

1. **One track source.** `crates/suit-games/tracks/<system>-<variant>.json` holds all 50 routes, written from `buildCanonicalTrackJson` (`packages/suit-renderers`). `tests/unit/race-tracks-shared.test.ts` asserts each file equals the generator, so the overlay and the engine cannot drift. Regenerate after a deliberate change with `UPDATE_RACE_TRACKS=1 pnpm vitest run tests/unit/race-tracks-shared.test.ts`.
2. **Rust track (`race/track.rs`).** The files are embedded with `include_str!`. `track::load(system, variant, laps)` checks that the file matches the route. `with_laps` allows 1–10 laps on closed circuits only; `local`, `lap_of` and `crossing` make features repeat per lap. The old built-in generator is kept for tests only.
3. **Simulation (`race/sim.rs`).** Asteroids, craters and crates use `track.crossing`. A ship latches once per crater per lap (bit `crater + lap × craters`, at most 64). A crate is shared by all laps. `race_ms_for(size, track)` sets the race length.
4. **Config and protocol.** `RaceConfig` gains `laps` (default 1) and `musicTrack` (default `auto`), so rounds stored before this still read. `check_config` accepts the 10 systems, laps 1 on open routes and 1–10 on circuits, and a known music track. `TrackRef` gains `closed`, `laps` and `lapLengthMm`; `Snapshot` gains `musicTrack`. Both fixtures were regenerated; ADR-0024 is updated.
5. **Desktop.** `race.rs` loads the shared track and sends its `geometryRev`. `RacePage` has an open/closed group, the systems of that group, a laps stepper (closed only), a music select and the expected duration.

## Owner decision (2026-12-22)

How long a race on a closed circuit lasts. Approved by Aaron: 3 laps take the size's target (60/90/120/150 s), scaled by laps, between 30 s and 5 min. Example: Medium, 5 laps = 150 s.

## Tests

- `cargo test --workspace`: 367 passed. New: all 50 files load with their revision; laps only on circuits; a 3-lap race places everyone and crates are picked on several laps; a worm latches once per crater on each lap; config bounds; old stored config reads as 1 lap and `auto`; the desktop snapshot of a 4-lap Orison race.
- Clippy (`-D warnings`) and fmt clean.
- `pnpm check`: 85 files, 842 passed, 1 skipped.
- Browser check of the form: it sends `{"system":"arccorp","laps":5,"musicTrack":"pyro",…}`.

## Not included

- Camera control from the console.
- Custom race music files (like the alert sounds).

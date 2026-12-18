# Handoff — SQP-032 Quantum Race engine (steps a and b)

- Agent: Claude · 2026-12-18 Europe/Madrid · Branch `feature/claude/SQP-032-race-engine`
- Reviewers: Muse (independent review), Gemini (contract with SQP-031 / #120). Merge needs the owner.

## What is in this PR

**(a) Contract.** `crates/suit-games/src/race/proto.rs` holds the `proto: 1` types: snapshot, `race.frame` and `race.event`.

- It is aligned with the overlay contract in #120 (`race-3d-contract.ts`).
- The golden fixture `tests/fixtures/suit-race-proto1.json` pins the format.
- The overlay hub publishes events under the sub-topics `race.frame` and `race.event`, which share the view's `seq`.

**(b) Simulation.** `race/track.rs` and `race/sim.rs` hold a pure simulation; there is no database yet.

- **Track.** The track comes from the shared `RaceTrackJson` schema:
  - `s = t × lengthMm`, read as an exact decimal, with no floating point;
  - chokes taper in and out over 20 m;
  - nebula clouds extend ±25 m around their anchor.
- **Ticks.** The simulation runs live in 100 ms ticks, in integer mm, mm/s and per-mille factors.
- **Randomness.** Every random choice uses `RaceRng`, which is the OS CSPRNG (`getrandom`) in production. That covers grid order, random ships, each pilot's form (±4 %) and per-second jitter (±3 %), lanes, asteroid phases, black-hole position, collision direction and exact finish ties. No race can be replayed from a seed.
- **Owner rules implemented:**
  - Entries close at countdown, and the grid forms then: random order, rows of 4.
  - Subscribers start with 1 shield. A shield absorbs an asteroid, a missile or a worm, not a nebula.
  - `!turbo`: 3 uses of 1.5 s each, only while `running`. The host checks quarantine before calling it.
  - Worms:
    - a worm latches the crossing ship for 2.0 s at 0.38×;
    - it also latches ship B if |Δs| ≤ 15 m and |Δlat| ≤ 4 m;
    - a crater rearms after 4 s, and a ship latches at most once per crater.
  - Explosions are never a DNF: the ship respawns very slowly and recovers exponentially.
  - The black hole teleports every 3 s.
  - The podium pays 55/30/15. The split rounds down, every leftover unit goes to 1st, and the total is always paid. La Caja goes to 1st only.
  - `cancel()` ends a race with no places (stream drop or owner).
- **Tests.** There are 30 race tests, and the full Rust suite (319 tests) passes with fmt and Clippy clean. The tests cover:
  - every rule above, and a full race with 12 ships across 20 random races;
  - ships staying within the track width on every frame;
  - races coming out different each time;
  - the time cap;
  - an RNG failure, which returns an error and does not panic.

## Values approved by the owner (2026-12-18)

The owner approved every value below on 2026-12-18 ("Valores aprobados"). Each one is a named constant in `sim.rs` marked owner-approved, so changing one later is a one-line edit.

| Rule                   | Default                                                                                                            |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------ |
| Race length by size    | Set by the host. Proposal: small 60 s, medium 90 s, large 120 s, xl 150 s                                          |
| Turbo strength         | 1.5× speed for the 1.5 s                                                                                           |
| Nebula                 | 0.7× speed while inside                                                                                            |
| Black hole             | 0.5× speed within 40 m                                                                                             |
| Asteroid               | Crosses the track every 4 s; hits within 3 m                                                                       |
| Explosion              | Stopped 1.5 s, restarts at 20 % and recovers about 15 % of the gap per tick (~90 % in 1.5 s)                       |
| Crates                 | The 12 from the track; picked within 3 m; back after 10 s                                                          |
| Shield crate           | Gives a shield if the ship has none (1 at most)                                                                    |
| Missile                | Homes on the nearest rival ahead (behind if none); 150 m/s, 0.5–2 s; shield absorbs it, otherwise explosion        |
| Phase jump             | Collector goes just ahead of 4th; old 4th braked to 0.6× for 2 s; does nothing from 1st–4th or if 4th has finished |
| Collisions             | Shove 0.6 m sideways; rear ship loses 20 % speed; reported once per second per pair                                |
| Chokes                 | Single file with a 6 m gap; no overtaking inside                                                                   |
| Fewer than 3 finishers | Missing shares go to 1st (total always paid)                                                                       |
| Time cap               | 4× the target length; the rest place by distance                                                                   |

## Next (step c)

- Persistence:
  - entries and fees, with an append-only ledger;
  - payouts through `suit-economy`;
  - refund every entry on cancel or a stream drop, exactly once.
- Desktop host: the countdown, the 10 Hz tick loop, `!unirse` / `!turbo` in the router, IPC and the `/ws?view=race` snapshot and frames.
- Once #120 is in `develop`:
  - export the 25 tracks to `crates/suit-games/tracks/*.json`;
  - set `geometryRev` to the SHA-256 of the file bytes;
  - add a Vitest parity test.

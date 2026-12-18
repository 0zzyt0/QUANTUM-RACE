# Handoff — SQP-032 Quantum Race engine (steps a, b and c)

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

## Step c: money, chat, desktop host

**Wallet.** `suit-economy` gets `refund_qc` and the `MINIGAME_REFUND` source.

- A refund returns a `debit_qc` charge to the same buckets, exactly once.
- It is the viewer's own QC coming back. So it works while earnings are paused and for a quarantined viewer, and it does not count as lifetime QC.
- Only `refund_qc` may write that source. Three mutants of these rules are caught by the tests.

**Race record.** `suit-games/race/round.rs` holds the stored race, in `application_settings` with an audit entry per step.

- `open_race` checks the config:
  - known track and variant 0–4;
  - QC prize 1–100000, Tickets 1–1000, or La Caja with a label;
  - fee 0–10000 QC, and lower than a QC prize;
  - lobby 15–600 s.
- `join_race` takes the fee with the entry. Followers only; quarantined viewers cannot join. The subscriber shield comes from the synced subscription status. The grid holds 32 pilots at most.
- `start_countdown` closes entries. If nobody joined, the race is cancelled as `noPilots`.
- `finish_race` pays 55/30/15 and always pays the total.
  - La Caja goes to 1st as an audited `race.caja_claim`.
  - A winner who can no longer earn is skipped.
  - If the prize's earning is paused, the race is cancelled and refunded instead.
- `cancel_race` and `cancel_stale_race` refund every fee once.

**Chat.**

- `!unirse` charges the fee once per message (receipt `chat.race.join`), only inside the live observation, and rolls back if the observation changes before commit. The bot answers "you're on the grid", "not enough QC", "not a follower", or the quarantine notice.
- `!turbo` is silent. An eligible pilot of the running race is passed to the host.

**Desktop host.** `src-tauri/src/race.rs` runs the race:

- the race is bound to the live observation it opened in;
- when the lobby time ends, the grid is formed (CSPRNG) and the 10 s countdown starts;
- the simulation then runs at 10 Hz until the podium is paid;
- a drop, a new observation or an app restart cancels it as `offline` and refunds everything.

The overlay gets:

- a `proto: 1` snapshot on each phase change and every second;
- `race.frame` every tick;
- `race.event`, each with a unique `cue`.

**IPC.** `race_get_state`, `race_open(config)` and `race_cancel(id)`, typed in `src/ipc/race.ts`. A golden fixture `tests/fixtures/suit-race-ipc.json` is checked by Rust and Vitest.

**Checks.**

- Rust: 341 tests passed; fmt and Clippy clean.
- `pnpm check`: 799 passed, 1 skipped.
- prettier: clean.

## Still to do

- **Tracks.** Until #120 is in `develop`, the host uses a provisional built-in track: the v9 layout of Gemini's generator, with `geometryRev` `builtin-v9`. After #120:
  - export the 25 tracks to `crates/suit-games/tracks/*.json`;
  - set `geometryRev` to the SHA-256 of the file bytes;
  - add a Vitest parity test.
- **Ships.** `!unirse` gives a random ship. A command to choose a ship can come later.
- **Console page (Gemini).** The race page on top of `raceIpc`.

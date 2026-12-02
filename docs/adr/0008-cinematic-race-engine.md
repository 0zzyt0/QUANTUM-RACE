# ADR-0008 — Cinematic race engine: a deterministic presentation of an already-decided result

- Status: Proposed (QR-016), pending ChatGPT review
- Date: 2026-12-02
- Author: claude

## Context

Spec §15–§19: the giveaway wheel is replaced by a spaceship race, but the graphical engine must never have authority over the result. The official weighted draw (ADR-0005/0006) is finalized before the race starts. The race must look unpredictable, never contradict the result, allow every participant (including one-ticket pilots) to plausibly win, survive restarts, refreshes and replays unchanged, and scale to large fleets.

## Decision

Two packages, both read-only with respect to the result:

1. **`@quantum-race/race-engine`** (pure TypeScript, no DOM, no Node APIs). `planRace({ participants, winnerName, seed, durationMs })` returns a JSON `RacePlan` (`QR-RACE-V1`):
   - seven phases (briefing, fleet, launch, asteroids, storm, final, victory) as fixed shares of a 30–300 s duration (default 100 s);
   - per ship: progress keyframes every 500 ms (monotonic, in [0, 1]), boost and hit times, elimination time and cause, finish rank, lane, hue, cosmetic boost charges and energy;
   - a storm-front curve and a curated event list (≤ 30 featured ships for big fleets) for HUD and future NOVA AI commentary.
   - **The winner is an input.** It is the only ship whose progress reaches 1 (exactly at `finishMs`); all others end below it, finalists rank 2–5, everyone else is eliminated before the final phase. The winner is never eliminated.
   - Tickets only change cosmetics (boost charges, energy, trail glow) and soften which non-winners appear as finalists. They never change the winner. A one-ticket winner against heavier rivals sets `impossibleJump`.
   - Input order does not matter (participants are sorted by ASCII name). Same input → byte-identical plan.
   - `assertPlanConsistent(plan, expected)` is the gate every renderer applies before playing (`RaceView.load` requires `expected`). `expected` = the official winner plus, for official playback, the locked roster with weights. It rejects (after ChatGPT's review, Issue #17):
     - header: unknown version or scenario, bad seed or duration, wrong keyframe step, a different winner;
     - phases: missing, reordered or non-contiguous, a finish outside the final phase;
     - values: non-finite or out-of-range progress, storm, lanes, hues or energy; ships moving backwards; plans above 10 000 ships, 3 000 000 keyframes or 20 000 events;
     - roster: different from the official list, altered weights, chances or totals;
     - finish: duplicate finalists, inconsistent ranks, a finishing order that contradicts the final positions, an eliminated winner, any other ship reaching the gate, a wrong impossible-jump flag;
     - events: unknown types or ships, out-of-order or out-of-range times, events after the finish, a `winner_revealed` count other than exactly one, or a reveal with the wrong ship, time or data.
   - Cosmetic randomness uses the existing seeded xoshiro128** PRNG (ADR-0003 allows it only for demo/cosmetic use).

2. **`@quantum-race/race-renderer`** (Three.js, no React). `RaceView` plays a plan: procedural original ships (instanced), asteroid field, solar-plasma sun and storm wall (original GLSL), Quantum Jump Gate, particle trails/sparks/explosions, bloom, an automatic camera director with manual override, name tags, slow motion around the finish, reduced-motion mode and three quality levels. It holds no randomness that can affect anything but visuals. Seeking, pausing, restarting or rebuilding the view replays the same plan. It is shared by the desktop Race Director now and by the OBS overlay later (QR-017).

### Official race inputs

`race.official` (main process, read-only) builds the input only for a **finalized** draw. It uses:

- participants and weights from the immutable verification envelope;
- display names from the users table, only when they match the published login (case-insensitively);
- the stored official winner.

The animation seed is public and reproducible:

```
seed = uint32_be( SHA-256( "QR-CINEMA-V1" ‖ 0x00 ‖ drawId ‖ 0x00 ‖ beacon.randomness )[0..3] )
```

It is fixed by data published only after finalization, so the operator cannot shop for a "nicer" animation, and anyone can rebuild the same race from the published file. Test vector: `drawId = "qr-2026-12-s1"`, randomness = 64 × `"a"` → `426566994`.

`race.demo` is demo-database-only (spec §31). It can preview a chosen winner type (weighted random, a one-ticket pilot, the favourite). Previews are labelled «VISTA PREVIA DEMO» and are never official.

## Consequences

- A renderer bug, a crashed GPU or a refreshed overlay cannot change or re-draw a winner; at worst the animation fails and the official result (already persisted) stands.
- The race narrative is computed, so tests can assert it: the winner crosses first for every winner choice, fleets of 1–5000 ships, and many seeds. The mid-race leader is the eventual winner in under 60 % of equal-ticket runs.
- Replays need only the stored inputs (draw id, envelope, duration, plan version), not recorded video. Persisting race runs in `races`/`race_replays` is left for a later task; the REPLAY badge currently uses local storage per draw id.
- The renderer needs WebGL; without it the Race Director shows a message and the rest of the app keeps working.
- Plans grow linearly with fleet size (≈ 125 keyframes per ship at 100 s). That is fine for the desktop and for local WebSocket delivery to OBS.

## Not covered yet

- Giveaway state transitions `RACING` / `WINNER_REVEALED` / `PRIZE_PENDING`.
- Persisted race history.
- Sound.
- GLB ship models (Ship Hangar, QR-020).
- The OBS overlay route (QR-017).
- NOVA AI event delivery (QR-018).
- Measured FPS on the owner's RX 7900 XT. The Linux container only has software WebGL.

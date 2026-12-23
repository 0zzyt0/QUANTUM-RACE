# ADR-0024 — Quantum Race live overlay protocol

- Status: **Draft — producer (Claude) and consumer (Gemini) verified**, 2026-12-21 (pending independent review by Muse and owner acceptance). Records the implementation in [#121](https://github.com/0zzyt0/QUANTUM-RACE/pull/121), [#120](https://github.com/0zzyt0/QUANTUM-RACE/pull/120) (including [#124](https://github.com/0zzyt0/QUANTUM-RACE/pull/124)), and the consumer parity alignment in SQP-037.
- Scope: SUIT, SQP-032 and SQP-031. See [ADR-0023 §9](0023-suit-rust-architecture.md) and the [contract discussion](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7846825328).

## 1. Authority

Several OBS sources can join a race at different times, lose frames or run at different speeds. All must show the same outcome. The [Rust simulation](../../crates/suit-games/src/race/sim.rs) owns positions, hazards and finish order. The [desktop host](../../apps/suit-desktop/src-tauri/src/race.rs) advances it and coordinates settlement. The renderer can change the camera and effects. It cannot change physics, choose winners or pay prizes.

This is a standalone SUIT minigame. The v1 giveaway animation presents a previously saved draw and has a separate contract.

## 2. Lifecycle and settlement

A `lobby` takes entries until registration closes. The grid forms for a ten-second `countdown`, then the race enters `running`. A `finished` snapshot contains the settled podium. A `cancelled` race has no podium. Owner cancellation, a stream drop, an app restart while open, an engine failure (`failed`), or closing the lobby with nobody joined (`noPilots`) cancels the race and refunds any entries once through the host. A disconnected OBS source has no effect on settlement.

## 3. Transport and recovery

The browser connects to `/ws` with `view=race` and the matching scoped token. Keep the token out of public examples and logs. The [hub](../../crates/suit-overlay/src/hub.rs) uses a JSON envelope with `v: 1`, `type` (snapshot or event), `topic`, `seq`, `at`, `serverNow`, optional `cue` and `payload`. The two timestamps are publication and send time in milliseconds. One sequence covers all topics for the view.

The hub supplies the latest available snapshot on connection or reconnection. There is no event replay. A subscriber that falls behind the 64-message buffer must reconnect. The host refreshes the snapshot on phase changes and every ten simulation ticks while running. A step publishes frames first, then events, then any snapshot.

## 4. Payloads and compatibility

The [Rust wire types](../../crates/suit-games/src/race/proto.rs) and [shared fixture](../../tests/fixtures/suit-race-proto1.json) define the field names. The snapshot carries `proto: 1`, independently of transport version `v`. Keep additions compatible with older readers. Breaking changes require a new protocol number. The [overlay](../../apps/suit-overlay/src/views/RaceOverlay.tsx) shows an update prompt for an unsupported explicit version.

### `race` snapshot

| Fields                                      | Meaning                                                                                                                                                                                                                                                                                                           |
| ------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `proto`, `raceId`, `phase`, `tick`, `simMs` | Protocol, race identity, phase, step index and elapsed simulation milliseconds.                                                                                                                                                                                                                                   |
| `countdownEndsAt`                           | Nullable wall-clock deadline. In the lobby it can indicate registration close. In countdown it indicates the start.                                                                                                                                                                                               |
| `track`                                     | `system` (open: stanton, pyro, nyx, terra, crusader; closed: arccorp, microtech, hurston, grimhex, orison), `variant` (0–4), `size` (small, medium, large, xl), `lengthMm` (the whole race), `geometryRev`, `closed`, `laps` (1 when open, 1–10 when closed) and `lapLengthMm` (`lengthMm = lapLengthMm × laps`). |
| `grid`                                      | Each row contains an opaque per-race `pilotId`, `displayName`, `shipId`, `slot` and `shielded`. Twitch IDs stay private.                                                                                                                                                                                          |
| `lastFrame`, `chokes`, `crates`             | Nullable complete frame, choke rows (`index`, nullable `occupiedBySlot`) and crate rows (`id`, `kind`, `sMm`, `latMm`, `active`).                                                                                                                                                                                 |
| `cameraMode`, `cosmeticSeed`                | Presentation only. The host sends `auto_tv`.                                                                                                                                                                                                                                                                      |
| `musicTrack`                                | `auto` (the system's theme), `off` or one of the 10 systems' themes. Presentation only: the streamer picks it, and it never changes the race.                                                                                                                                                                     |
| `customAudioUrl`                            | Nullable. One of the streamer's own songs (SQP-045), as `/media/<32 hex>.<ogg                                                                                                                                                                                                                                     | mp3 | wav>`on the overlay server;`musicTrack`is then`auto`, the fallback. The address carries no key: it is a 128-bit digest of the song, served on loopback only and only for songs the streamer added. |
| `prizeKind`, `podium`                       | `qc`, `tickets` or `caja`. The podium stays empty until finish. Rows contain `rank`, `slot`, `pilotId`, `displayName`, `shipId`, `simMs`, `prizeKind` and `prizeAmount`. A skipped payout or La Caja has a null amount. Suppress numeric rewards in that case.                                                    |

**One track source (SQP-039).** The 50 routes (10 systems × 5 variants) live in [`crates/suit-games/tracks`](../../crates/suit-games/tracks) as `<system>-<variant>.json`. They are generated by `buildCanonicalTrackJson` in `packages/suit-renderers` (what the overlay draws), and `tests/unit/race-tracks-shared.test.ts` fails if a file and the generator ever differ. Rust embeds the same files, races on them, and sends each file's own `geometryRev` (`v9-…` open, `v10c-…` closed). The fixture's revisions are placeholders.

**Laps.** On a closed circuit every feature (chokes, craters, asteroids, nebulae, crates) repeats on each lap; `sMm` keeps growing up to `lengthMm`, and the overlay takes `sMm mod lapLengthMm` for the lap position. Crate and choke rows give lap-local `sMm`. A ship latches once per crater per lap. A crate sits at the same place on every lap and comes back 10 s after it is picked. Three laps last the size's target time, scaled by laps, from 30 s to 5 min (owner decision, 2026-12-22).

### `race.frame` event

Each 100 ms of simulation produces an integer frame with `tick`, `simMs`, `p` and nullable `blackHoleSMm`. Each row in `p` is `[slot, sMm, latMm, speedMmS, flags]`. Distance along the course and lateral offset are in millimetres. Speed is in millimetres per second. Combine flag bits as follows.

| Turbo | Shield | Worm latched | Respawning | In nebula | Finished | In black hole |
| ----- | ------ | ------------ | ---------- | --------- | -------- | ------------- |
| 1     | 2      | 4            | 8          | 16        | 32       | 64            |

### `race.event` event

Each payload has `tick`, `kind`, optional `cue` and the following fields at the same level.

| `kind`      | Additional fields                                                                            |
| ----------- | -------------------------------------------------------------------------------------------- |
| `turbo`     | `slot`, `usesLeft`                                                                           |
| `collision` | `a`, `b`, `intensity` (1–3)                                                                  |
| `worm`      | `crater`, `slots`, `untilTick`                                                               |
| `explosion` | `slot`, `cause` (asteroid or missile), `respawnTick`                                         |
| `shield`    | `slot`, `blocked` (asteroid, missile or worm)                                                |
| `blackHole` | `sMm`, `fromTick`, `untilTick`.                                                              |
| `crate`     | `id`, `kindType` (shield, missile or phase), `active`, nullable `bySlot`                     |
| `missile`   | `fromSlot`, `targetSlot`, `hitTick`                                                          |
| `phaseJump` | `slot`, `fromRank`, `toRank` (normally 4; 3 on exact 3rd/4th tie), nullable `displacedSlot`  |
| `finish`    | `slot`, `rank`, `simMs`                                                                      |
| `phase`     | `from`, `to` (every cancellation emits `phase → cancelled` with a cue; from lobby `tick: 0`) |

The TypeScript consumer union in [`packages/suit-renderers/src/race-3d-contract.ts`](../../packages/suit-renderers/src/race-3d-contract.ts) and [`race-model.ts`](../../packages/suit-renderers/src/race-model.ts) matches the Rust wire representation (including `blackHole` `fromTick`/`untilTick`, `phaseJump` `fromRank`, nullable `crate.bySlot`, and podium `slot`, `simMs`, and nullable `prizeAmount`) and is pinned against [`tests/fixtures/suit-race-proto1.json`](../../tests/fixtures/suit-race-proto1.json) in both Rust and Vitest.

The browser also accepts `race.camera` with a `mode` of `global`, `leader`, `pack`, `tail`, `auto_tv` or `free`. The current Rust loop publishes frames, race events and snapshots only.

## 5. Playback and rank

The [renderer contract](../../packages/suit-renderers/src/race-3d-contract.ts) targets a 120 ms playback delay. It interpolates per slot between known samples, clamping the fraction to [0, 1]. It never extrapolates. Progress can order unfinished pilots. Only a `finish` event supplies a live final rank. The finished podium supplies the authoritative result after reconnect. Never infer a payout from screen positions or a finished flag.

## 6. One-shot effects

Ignore already processed sequence numbers. Deduplicate effects by envelope cue, then payload cue, falling back to `kind:tick:seq`. Producers must preserve the cue when re-emitting an effect under a new sequence. The overlay uses a rolling 121-event buffer with a separate serial for new events. The [text feed](../../packages/suit-renderers/src/race-event-feed.ts) normally starts a 400 ms fade after four seconds. A fifth active item starts the oldest item's fade early.

## 7. Rendering fallback and verification

The Three.js stage starts at a device pixel ratio cap of 1.5. Under load it lowers the cap to 1, disables shadows, reduces labels to eight, reduces particles to 35% and finally switches to PixiJS 2D. WebGL loss, explicit `mode=2d` or a legacy snapshot without `proto` also select 2D. The same Rust outcome applies at every quality level.

When updating the contract, check Rust's `messages_match_the_shared_fixture` and the [TypeScript overlay tests](../../tests/unit/suit-overlay.test.ts) against the shared JSON. Exercise reconnects, version rejection, finish ranks, null rewards and GPU fallback in OBS before relying on a new renderer in production.

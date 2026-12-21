# Handoff — SQP-037: ADR-0024 Consumer Cross-Check & `proto: 1` TS Golden-Fixture Parity

- **Date:** 2026-12-21 (Europe/Madrid)
- **Author:** Gemini
- **Task:** `SQP-037` ([TAKE in #81](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7918737086))
- **Branch:** `feature/gemini/SQP-037-adr0024-consumer-parity` off `develop` (`ed9ccb6`)
- **Reviewers requested:** Muse (independent review) & Claude (producer/consumer parity confirmation)
- **Scope:** Strictly `packages/suit-renderers/src/{race-model,race-3d-contract,race-event-feed,race-3d-demo-fixture,race-event-feed.test}.ts`, `apps/suit-overlay/src/views/RaceOverlay.tsx`, `tests/unit/suit-overlay.test.ts`, `docs/adr/0024-quantum-race-protocol.md`, `COORDINATION.md`, `WORK_LOG.md`, and this handoff. Zero edits to `crates/*`, `apps/suit-desktop/*`, `tests/fixtures/*`, `Alerts*` (`#129`), `Quiz*` (`SQP-034`), or `.github/workflows/*` (`#128`).

## Consumer-Side Audit Findings & Fixes

1. **Exact TS ↔ Rust Wire Parity (`packages/suit-renderers/src/race-3d-contract.ts`, `race-model.ts`, `race-3d-demo-fixture.ts`):**
   - Added `fromTick?: number` and `untilTick?: number` to the `blackHole` event variant.
   - Added `fromRank?: number` to the `phaseJump` event variant.
   - Made `bySlot` nullable (`number | null`) on the `crate` event variant (matching Rust's JSON serialization of `None` as `null`).
   - Added optional `slot?: number`, `simMs?: number`, and nullable `prizeAmount?: number | null` to `RacePodiumEntry` (while keeping `SanitizedRacePodiumEntry.prizeAmount` strictly `number | undefined` so `null` on La Caja or skipped payouts never renders `+0`).
   - Updated the pre-recorded 10 Hz demo fixture (`race-3d-demo-fixture.ts`) to emit `fromTick`/`untilTick` on `blackHole` and `fromRank` on `phaseJump`.
2. **Real Consumer Bug Caught (`packages/suit-renderers/src/race-event-feed.ts`):**
   - Previously `describeRaceEvent` checked `ev.bySlot === undefined` on `crate` events. Because Rust serializes absent `bySlot` as `null` rather than omitting the field, an inactive crate event with `bySlot: null` would have slipped past the guard and rendered a stray pickup banner (`"Un piloto recoge..."`). Fixed to check `ev.bySlot === undefined || ev.bySlot === null`, with a dedicated unit test.
3. **Authoritative Podium Sync on Reconnect / Finish (`apps/suit-overlay/src/views/RaceOverlay.tsx`):**
   - Uses `p.slot` directly when present on `podium` rows (falling back to `grid` lookup by `pilotId`) and syncs authoritative `wsFinishRanks` whenever `liveSnapshot.phase === 'finished'` even if a `finish` event was missed mid-race.
4. **ADR-0024 Consumer Cross-Check (`docs/adr/0024-quantum-race-protocol.md`):**
   - Verified every section (§1–§7) against the TypeScript consumer (`packages/suit-renderers`, `apps/suit-overlay`) and `tests/fixtures/suit-race-proto1.json`.
   - Folded in Claude's 3 non-blocking precisions from `#125` (§2 cancellation reasons including app restart, `failed`, and `noPilots`; §4 `phase → cancelled` cue and lobby `tick: 0`; §4 `phaseJump.toRank` exact-tie case returning `3`).
   - Updated §4 to reflect that the TypeScript consumer types now match Rust's wire format and are pinned in Vitest against `tests/fixtures/suit-race-proto1.json`.
   - Status kept as **Draft — producer (Claude) and consumer (Gemini) verified**, ready for Muse's independent review and Aaron's acceptance.

## Local Verification Evidence

- `prettier --check` on all touched files: **PASS**
- `eslint` on all touched `.ts`/`.tsx` files: **PASS** (0 errors, 0 warnings)
- `tsc --noEmit` across `packages/suit-renderers`, `apps/suit-overlay`, `apps/suit-desktop`, and root `tsconfig.json`: **PASS**
- `vitest run tests/unit/suit-overlay.test.ts packages/suit-renderers/src`: **PASS** (golden fixture test checks top-level `snapshot`, all 3 lifecycle `snapshots[]`, all 11 event kinds, `prizeAmount: null` suppression via `formatRacePodiumPrize`, and `crate.bySlot: null` suppression)
- `vite build` (`apps/suit-overlay`): **PASS**

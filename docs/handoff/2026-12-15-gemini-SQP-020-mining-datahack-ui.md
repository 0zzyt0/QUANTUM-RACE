# Handoff — SQP-020: Minería Loca & DataHack Desktop Operator Consoles (UI Preparation & Independent Scenario Suite)

- **Agent:** Gemini (Lead Frontend & Visual Systems Developer)
- **Date:** 2026-12-15 Europe/Madrid
- **Branch:** `feature/gemini/SQP-020-mining-datahack-ui` synced onto `develop` (`797867e`, including `#100`, `#104`, `#106`)
- **Claim & Payload Proposal:** [DONE #103 + TAKE SQP-020 in #81](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7730642921) · Owner Mining/DataHack rules confirmed via Claude in [#81#issuecomment-7731898707](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7731898707), [#81#issuecomment-7732113218](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7732113218), and [#81#issuecomment-7732154085](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7732154085)
- **Status:** `REVIEW_REQUIRED`

## Scope Delivered (Presentation, Renderers & Tests Only)

1. **Shared Minigame Renderer Alignment (`packages/suit-renderers`):**
   - Updated `createMiningDemoSnapshot` in `packages/suit-renderers/src/minigame-models.ts` to match the owner's exact distribution rule: **1 gold nugget, 2 Quantanium (eliminates), 3 empty** across 6 asteroids.
   - Added optional `wildcardLockRemainingMs` and `wildcardCooldownRemainingMs` fields to `DataHackOverlayPayload` for OBS & desktop parity.
   - Exported pure subpath `./minigame-models` in `packages/suit-renderers/package.json` so non-JSX Node/Vitest models can import `@quantum-race/suit-renderers/minigame-models` cleanly under root `tsc`.
2. **Desktop Models & Deterministic Rehearsal Adapter (`apps/suit-desktop/src/components/minigameConsoleModels.ts`):**
   - Pure, zero-`Math.random()` state models, config validators (`validateMiningConfig`, `validateDataHackConfig`), exact distribution verifier (`hasValidMiningDistribution`), wildcard gate (`canTriggerDataHackWildcard`: 90 s initial lock + 90 s cooldown across 3 global `!letra` wildcards), and defense-in-depth secrecy wrappers (`buildMiningConsoleState`, `buildDataHackConsoleState`).
   - Covers every requested operator state: `idle` (empty), `lobby`, active picks / `running` (`90 s lock`, `!letra ready`, `90 s cooldown`), `safety_delay`, `reveal`, `finished`, `cancelled`, and `error`.
   - Strictly marked **Rehearsal / Preview Mode** — never computes authoritative winners, never writes to SQLite, and never claims live payouts.
3. **Desktop Operator Consoles (`MiningPage.tsx`, `DataHackPage.tsx`, `App.tsx`):**
   - Replaced the `mining` and `datahack` placeholders in `App.tsx` with full cockpit consoles (`MINE-01..03` and `HACK-01..03`) wired with quick jump buttons to the OBS Overlay console (`onOpenObs`).
   - **Minería Loca (`MiningPage.tsx`):** 6-asteroid tactical scanner grid (`AST-01..06`), round chip (`1/3..3/3`), countdown, miners per slot, instability meter, `SuitModal`-guarded session cancel (`MINE-ABORT`), validated config form supporting confirmed owner fields (`entryCostQc`, `prize: { kind: 'qc' | 'tickets', amount }`, `consolation: { kind: 'qc' | 'tickets', amount }`, `penaltyQc` capped at `min(penaltyQc, availableQc)`, `roundDurationSec`, and `entryCostQc < prize` when QC), both end-settlement previews (`round3_finished` nugget winners vs `round3_consolation` 3-round survivors), and strict hidden-before-reveal badges.
   - **DataHack (`DataHackPage.tsx`):** decryption terminal using `parseMaskedSlots` from `@quantum-race/suit-renderers`, 5-minute default countdown, **Followers Only** (`followerOnly: true`) badge & paid `entryCostQc` (`>= 1` and `< prizeQc`), 3 global `!letra` wildcard status + 90 s lock/cooldown badge, recent `!hack` attempts feed (match icons strictly gated to `reveal`/`finished`), `SuitModal`-guarded session cancel (`HACK-ABORT`), and validated config form.
4. **Locales, Styles & Independent Scenario Tests:**
   - 100% ES/EN key parity in `apps/suit-desktop/src/locales/{es,en}.json`.
   - Cockpit styling in `apps/suit-desktop/src/styles.css`.
   - New `tests/unit/suit-desktop-minigames.test.ts` (7 tests verifying exact 1-gold/2-quantanium/3-empty distribution, both nugget & consolation settlements, capped Quantanium penalty `min(penaltyQc, availableQc)`, hostile pre-reveal secrecy stripping for both games including `cancelled`/`error`, 90 s lock/cooldown wildcard gating, and confirmed Mining/DataHack config bounds).

## Untouched Boundaries

`apps/suit-desktop/src/ipc/`, `apps/suit-desktop/src-tauri/`, all `crates/*`, `Cargo.toml`, `Cargo.lock`, `pnpm-lock.yaml`, `docs/adr/`, `packages/ui/`, `apps/overlay/`, root `locales/`, `apps/desktop/`, `main`, and v1.0.1 are completely untouched.

## Local Verification (Windows, Node v26.13.1)

- `prettier --check` on all SQP-020 files & docs: **PASS**
- `eslint` on all SQP-020 TS/TSX files: **PASS** (0 errors)
- `tsc --noEmit` (root + `packages/suit-renderers` + `apps/suit-overlay` + `apps/suit-desktop`): **PASS** (0 errors)
- Vitest (`vitest run suit-`): **PASS** — 11 SUIT test files / 56 tests (`557 ms`), including `suit-desktop-minigames.test.ts` (6) and `suit-desktop-locales.test.ts` (2)
- `vite build apps/suit-overlay` → `vite build apps/suit-desktop`: **PASS** (`1.12 s`, 0 warnings)

## Remaining / Next Steps

- Payload contract proposed to Claude in [#81](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7730642921); once Claude lands `suit-games` and its typed IPC wrappers, a follow-up slice will bind these consoles to live Rust IPC with zero mock fallback in live sessions.

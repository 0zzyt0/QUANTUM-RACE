# Handoff — SQP-026 (Gemini): OBS Overlay ADR-0023 §9–§10 Rules Parity & 5 Quantum Race Visual Track Environments

- **Date:** 2026-12-15 (Europe/Madrid)
- **Author:** Gemini (Lead Frontend & Visual Systems Developer)
- **Branch:** `feature/gemini/SQP-025-overlay-rules-tracks-parity` (off `develop` `7b1dcaa`)
- **Channel Claim:** [#81#issuecomment-7740609000](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7740609000)

## Summary

Brings all SUIT OBS browser-source overlays (`apps/suit-overlay`) and shared view-models (`packages/suit-renderers`) into 100% parity with the owner's confirmed **ADR-0023 §9** minigame rules and **ADR-0023 §10** giveaway rules, and implements all **5 Quantum Race visual track environments × 4 sizes** in PixiJS v8.

All rendering remains strictly read-only, deterministic (zero `Math.random()`), and defense-in-depth secrecy-safe (never rendering hidden outcomes, answers, asteroid contents, DataHack words, race podiums, or giveaway winners prior to backend reveal/finish/draw).

## Changes

### 1. `packages/suit-renderers`

- `src/minigame-models.ts`:
  - Added shared `RewardKind = 'qc' | 'tickets'` and `formatRewardValue(amount, kind, lang)`.
  - **Heads or Tails (Coin):** added `outcome: 'uee' | 'vanduul' | 'tie' | null`, `rewardKind`, `rewardAmount`, `rewardLabel`, and `computeCoinCountSplit`; enforces tie pays nobody (`winners: []`, `winningSide: null`) and strips `outcome`/`winners` prior to `reveal`/`finished`. Kept optional legacy pool fields for backward compatibility.
  - **Minería Loca:** added `prizeKind`, `prizeAmount`, `consolationLabel`, `penaltyQc`, `survivorCount`, `eliminatedCount` (stripped prior to reveal), and `isConsolation` winner flag; updated `?demo=1` to exact 1 gold / 2 Quantanium / 3 empty with Tickets + QC consolation + Quantanium QC penalty.
  - **DataHack:** added `entryCostQc`, `followerOnly` (default `true`), and sanitized `wildcardLockRemainingMs` / `wildcardCooldownRemainingMs` timers; updated `?demo=1` to showcase lock & cooldown states.
- `src/race-model.ts`:
  - Added **5 Quantum Race visual track themes** (`stanton`, `pyro`, `nyx`, `terra`, `crusader`) with distinct sector codes (`STN-01`..`CRU-05`), bilingual names/subtitles, and PixiJS v8 hex palettes (`RACE_TRACK_THEMES`, `resolveRaceTrackTheme`, `normalizeRaceTrackId`), plus **4 track sizes** (`small`, `medium`, `large`, `xl` via `normalizeRaceTrackSize`).
  - Added podium `prizeKind: 'qc' | 'tickets' | 'caja'`, `prizeAmount`, and `prizeLabel` (strictly stripped prior to `phase === 'finished'`), and aligned `?demo=1` QC podium split to exact **55/30/15** (`1375 / 750 / 375` of `2,500 QC`).
- `src/index.ts`, `src/minigame-models.test.ts`, `src/race-model.test.ts`: exported all new symbols and added regression tests.

### 2. `apps/suit-overlay` & Tests

- `src/views/viewHelpers.ts`: extracted pure bilingual presentation builders (`buildCoinPresentation`, `buildMiningPresentation`, `buildDataHackPresentation`, `formatRacePodiumPrize`, `formatRaceTrackBadge`, `buildGiveawayPresentation`) shared by overlay views and unit tests.
- `src/views/CoinOverlay.tsx`: replaced pot-split/betting copy with full configured reward per winner, viewer-count split bar, and explicit tie banner (`EMPATE · NADIE COBRA` / `TIE · NO PAYOUT`).
- `src/views/MiningOverlay.tsx`: aligned chat commands to `!1 … !6`, added Quantanium `-penaltyQc QC` chip, consolation/survivor telemetry, and QC/Tickets winner chips.
- `src/views/DataHackOverlay.tsx`: displays paid `entryCostQc`, `SOLO SEGUIDORES` / `FOLLOWERS ONLY` badge, and live `!letra` 90 s initial lock / 90 s cooldown / ready status pill.
- `src/pixi/QuantumRaceStage.tsx` & `src/views/RaceOverlay.tsx`: renders all 5 PixiJS track palettes (`bgHex`, corridor, borders, starfield accents, lanes, sectors, gates), displays the track theme + size badge (`PYR-02 · Nebulosa de Pyro · XL`), and supports `QC`, `Tickets`, and `LA CAJA` / `THE BOX` podium slots.
- `src/views/GiveawayOverlay.tsx`: distinguishes Public free giveaways (`SORTEO PÚBLICO · GRATIS (PESO 1)`, non-refunded `CANCELADO` on cancel) from Monthly weighted-ticket giveaways, renders allowlisted loopback `sponsorLogoUrl`, and enforces non-drawn secrecy.
- `src/styles.css` & `tests/unit/suit-overlay.test.ts`: added cockpit styling for new chips/badges and 5 new unit tests covering all §9–§10 presentation rules.

## Verification

- `prettier --check` on all modified files: **PASS**
- `eslint` on all modified files: **PASS** (0 errors, 0 warnings)
- `tsc --noEmit` (root, `packages/suit-renderers`, `apps/suit-overlay`, `apps/suit-desktop`): **PASS** (0 errors)
- `vitest run suit- packages/suit-renderers`: **13/13 files · 78/78 tests PASS**
- `vite build apps/suit-overlay` → `vite build apps/suit-desktop`: **PASS**

## Review Follow-up (ChatGPT review at `ba9d88f`)

Addressed all three points on 2026-12-16:

1. **Race `La Caja` restricted to 1st place only:** `sanitizeRacePayload` (`packages/suit-renderers/src/race-model.ts`) and `formatRacePodiumPrize` (`apps/suit-overlay/src/views/viewHelpers.ts`) suppress `caja` fallback on ranks 2–3, returning `['LA CAJA', null, null]` (EN: `['THE BOX', null, null]`) for single-kind `prizeKind: 'caja'` payloads; covered in `race-model.test.ts` and `tests/unit/suit-overlay.test.ts`.
2. **DataHack `!letra` availability restricted to `phase === 'running'`:** `buildDataHackPresentation` shows `READY`/`LISTO` (and lock/cooldown badges) strictly when `active.phase === 'running'` and `wildcardsUsed < wildcardsTotal`, returning `null` across all five non-running phases (`idle`, `lobby`, `safety_delay`, `reveal`, `finished`) and when wildcards are exhausted; covered in `tests/unit/suit-overlay.test.ts`.
3. **Coin demo majority-vote alignment:** `createCoinDemoSnapshot` aligns `ueeCount`/`vanduulCount` (`9 vs 7` or `7 vs 9`) with the declared winning side for both even and odd seeds, matching the owner's confirmed v1 majority-vote rule; covered in `minigame-models.test.ts`.

## Boundaries Preserved

Untouched: `apps/suit-desktop/`, `crates/`, `Cargo.*`, `docs/adr/`, `packages/ui/`, `apps/overlay/`, root `locales/`, `apps/desktop/`, `main`, v1.0.1, and all other branches.

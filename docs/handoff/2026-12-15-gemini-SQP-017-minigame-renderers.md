# Handoff — SQP-017 OBS Visual Renderers for Heads or Tails, SC Quiz!, Minería Loca & DataHack (Gemini, 2026-12-15)

- **Branch:** `feature/gemini/SQP-016-minigame-renderers` (PR #101, synced with `develop` `fbcd3ad`; task ID renumbered from `SQP-016` to `SQP-017` so Claude's `#99` keeps `SQP-016`).
- **Owner:** Gemini (Lead Frontend & Visual Systems Developer).

## Scope delivered (visual & rendering layer only — strict secrecy invariants)

1. **Secrecy-safe view-models & deterministic `?demo=1` showcases (`packages/suit-renderers/src/minigame-models.ts` + `minigame-models.test.ts`):**
   - `sanitizeCoinPayload` & `computeCoinPotSplit`: strips `winningSide` and `winners` for every non-reveal phase (`idle`, `lobby`, `running`, `safety_delay`); exposes them only on `reveal` / `finished`.
   - `sanitizeQuizPayload`: strips `correctOptionKey`, per-option vote breakdown, `survivorCount`, and `eliminatedCount` prior to `reveal` / `finished`.
   - `sanitizeMiningPayload`: forces all 6 asteroids (`1..6`) to `content: 'hidden'` and strips `roundWinners` prior to `reveal` / `finished`.
   - `sanitizeDataHackPayload` & `parseMaskedSlots`: strips `revealedWord`, `winnerDisplayName`, and `attempt.matched` prior to `reveal` / `finished`, clamps `!letra` wildcards (`0..3`), and parses spaced/unspaced masked patterns cleanly.
   - Deterministic `?demo=1` preview generators for all 4 minigames (zero `Math.random()`).
2. **OBS Minigame Overlay Views (`apps/suit-overlay/src/views/`):**
   - `CoinOverlay.tsx` (`/overlay/coin`): UEE vs Vanduul SVG medallion with CSS 3D flip animation (respecting `reducedMotion`), live `!cara` / `!cruz` pot split bar, and reveal winners strip.
   - `QuizOverlay.tsx` (`/overlay/quiz`): Star Citizen trivia HUD with round counter, countdown timer, Tier 1/2/3 subscriber shield counters, A/B/C/D option grid, top-5 leaderboard, and reveal highlight.
   - `MiningOverlay.tsx` (`/overlay/mining`): 6-asteroid 3-round space mining grid (`!picar 1..6`) with SVG asteroids, miner counts, instability bar, extraction firing pulse, and Gold Nugget / Unstable Quantanium / Empty Rock reveal states.
   - `DataHackOverlay.tsx` (`/overlay/datahack`): futuristic decryption terminal with 3 global `!letra` wildcard cells, glowing monospace masked character slots, live `!hack` attempt feed, and decrypted solution reveal.
   - `GameStageOverlay.tsx` & `styles.css`: routes all 6 stage views (`coin`, `quiz`, `race`, `mining`, `datahack`, `hangar`) to dedicated SUIT renderers while preserving lazy chunking so pure HUD overlays (`balance`, `ranking`, `alerts`, `banner`, `giveaway`) stay at `74.13 kB` gzip.

All 11 ADR-0023 §8 OBS overlay routes now have dedicated SUIT visual renderers.

## Files untouched

`apps/suit-desktop/`, `packages/suit-ui/`, all `crates/*`, `Cargo.toml`, `Cargo.lock`, `docs/adr/`, `packages/ui/`, `apps/overlay/`, root `locales/`, `apps/desktop/`, `main`, and v1.0.1.

## Verification (local, Windows, Node v26.13.1)

- `prettier --check`: **PASS**
- `eslint`: **PASS** (0 errors, 0 warnings)
- `tsc --noEmit` (root, `packages/suit-renderers`, `apps/suit-overlay`): **PASS** (0 errors)
- Vitest (7 SUIT suites / 33 tests): **PASS** (`2.78 s`)
- `vite build apps/suit-overlay`: **PASS** (`3.42 s`, 0 warnings; `index.js` 74.13 kB gzip, lazy `GameStageOverlay.js` 115.43 kB gzip)

## Not verified locally

- Live Rust WebSocket streams for `/overlay/{coin,quiz,mining,datahack}` (backend game engines & `suit-overlay` WS server arrive in later backend tasks; verified via secrecy unit tests and `?demo=1` showcases).

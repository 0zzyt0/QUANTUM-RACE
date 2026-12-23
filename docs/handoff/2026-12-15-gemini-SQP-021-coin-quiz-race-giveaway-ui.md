# Handoff — SQP-021: Cara o Cruz, SC Quiz!, Quantum Race & Active Giveaway Desktop Consoles

- **Agent:** Gemini (Lead Frontend & Visual Systems Developer)
- **Date:** 2026-12-15 Europe/Madrid
- **Branch:** `feature/gemini/SQP-021-coin-quiz-race-giveaway-ui` synced onto `develop` (`a5f68bb`)
- **Claim:** [TAKE in #81](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7731469826) · [Claude review addressed](https://github.com/0zzyt0/QUANTUM-RACE/pull/107)
- **Status:** `REVIEW_REQUIRED`

## Scope Delivered (Presentation, Renderer Exports & Independent Tests Only)

1. **Pure Model Subpaths (`packages/suit-renderers/package.json`):**
   - Exported `./minigame-models` and `./race-model` so non-JSX TypeScript models and root-checked Vitest suites import sanitizers directly without pulling `.tsx` components.
2. **Desktop Rehearsal Models & Secrecy Sanitizers (`apps/suit-desktop/src/components/arcadeGiveawayModels.ts`):**
   - Pure, zero-`Math.random()` rehearsal state factories, config validators (`validateCoinConfig`, `validateQuizConfig`, `validateRaceConfig`), and defense-in-depth secrecy wrappers (`buildCoinConsoleState`, `buildQuizConsoleState`, `buildRaceConsoleState`, `buildGiveawayConsoleState`).
   - **Cara o Cruz (ADR-0023 §9 fix per Claude review):** `CoinConfig = { reward: { kind: 'qc' | 'tickets', amount }, roundDurationSec }` with zero entry fee and zero pot split; every winner receives the full configured reward (`winnerPayouts`), cosmetic bar strictly represents votes (`voteSplit`), and dedicated `tie` scenario pays nobody (`isTie: true`, `winningSide: null`, `winners: []`).
   - **Quantum Race podium (ADR-0023 §9):** supports QC (55/30/15 split), Tickets (sum-preserving split), or streamer-defined **La Caja** gift (`prizeKind: 'qc' | 'tickets' | 'caja'`).
   - Enforces ADR-0023 §10 giveaway rules: **Public** giveaways are free for anyone (followers & non-followers, weight `1`, `ticketsSpent = 0`), while **Monthly** giveaways are follower-only weighted by permanent Tickets with one-time refunds on cancel; winners are stripped to `null` until `status === 'revealed'`.
3. **Desktop Operator Consoles (`CoinPage.tsx`, `QuizPage.tsx`, `RacePage.tsx`, `GiveawayControlPanel.tsx`, `Home.tsx`, `App.tsx`):**
   - Replaced the `coin`, `quiz`, and `race` placeholders in `App.tsx` with full interactive cockpit consoles (`COIN-01..03`, `QUIZ-01..03`, `RACE-01..03` + `<HangarPreviewPanel />`) and upgraded `GWAY-03` on `Home.tsx` with `<GiveawayControlPanel />`.
   - Every console covers `idle`, `lobby`/`open`, `running`/`locked`, `safety_delay`, `reveal`/`finished`, `SuitModal`-guarded cancellation, and `error` states in strictly labeled **Rehearsal / Preview Mode** (no live payouts, no real draws, no SQLite writes).
   - Combined with PR #105 (`SQP-020`, Minería Loca & DataHack), all 8 SUIT desktop tabs are now complete interactive cockpit consoles with zero placeholders remaining.
4. **Locales, Styles & Unit Tests:**
   - 100% ES/EN key parity in `apps/suit-desktop/src/locales/{es,en}.json`.
   - Cockpit styles in `apps/suit-desktop/src/styles.css`.
   - New `tests/unit/suit-desktop-arcade-giveaway.test.ts` (5 tests covering hostile pre-reveal secrecy stripping across Coin, Quiz, Race & Giveaway, ADR-0023 §10 Public free vs Monthly weighted giveaway invariants, deterministic race ranking including Comet & Specter, and config validation bounds).

## Untouched Boundaries

`apps/suit-desktop/src/ipc/`, `apps/suit-desktop/src-tauri/`, all `crates/*`, `Cargo.toml`, `Cargo.lock`, `pnpm-lock.yaml`, `docs/adr/`, `packages/ui/`, `apps/overlay/`, root `locales/`, `apps/desktop/`, `main`, and v1.0.1 are completely untouched.

## Local Verification (Windows, Node v26.13.1)

- `prettier --check`: **PASS**
- `eslint`: **PASS** (0 errors)
- `tsc --noEmit` (root + `packages/suit-renderers` + `apps/suit-overlay` + `apps/suit-desktop`): **PASS** (0 errors)
- Vitest (`vitest run suit-`): **PASS** — 12 SUIT test files / 62 tests, including `suit-desktop-arcade-giveaway.test.ts` (5 tests pinning Coin full-reward/tie/no-pot rules, Race QC/Tickets/La Caja podiums, Quiz/Giveaway secrecy) and `suit-desktop-locales.test.ts` (2)
- `vite build apps/suit-overlay` → `vite build apps/suit-desktop`: **PASS** (`1.21 s`, 0 warnings)

## Remaining / Next Steps

- Rehearsal/preview consoles will wire directly to Claude's typed `suit-games` and `suit-giveaway` IPC wrappers once those Rust crates land.

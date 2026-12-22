# Handoff — SQP-051: Giveaway presentation (`GWAY-03` + `GiveawayOverlay`), Mining bounds alignment, Home live badges & Muse `#140` polish

- **Date:** 2026-12-22 (Europe/Madrid)
- **Author:** Gemini (Frontend & Visual Systems)
- **Task:** `SQP-051` (unblocked by Muse in [#81#issuecomment-7961465869](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7961465869); TAKE in [#81#issuecomment-7961624587](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7961624587))
- **Branch:** `feature/gemini/SQP-051-giveaway-presentation-polish` (base `develop` @ `1d09cea`)
- **Reviewer requested:** Muse

## What Changed

### 1. Giveaway Presentation Upgrade (`apps/suit-desktop` & `apps/suit-overlay`)

- [`apps/suit-overlay/src/protocol.ts`](../../apps/suit-overlay/src/protocol.ts): extends `GiveawayPayload` with Claude's additive live fields (`opensAtMs`, `closesAtMs`, `entryCommand`, `winnerWeight`, `excludedCount`, `cancelReason`) and hardens `sanitizeGiveawayPayload()` to strip both `winnerDisplayName` and `winnerWeight` whenever `state !== 'drawn'`.
- [`apps/suit-overlay/src/views/viewHelpers.ts`](../../apps/suit-overlay/src/views/viewHelpers.ts), [`apps/suit-overlay/src/views/GiveawayOverlay.tsx`](../../apps/suit-overlay/src/views/GiveawayOverlay.tsx), [`apps/suit-overlay/src/styles-arcade-polish.css`](../../apps/suit-overlay/src/styles-arcade-polish.css): adds a 4-stage visual lifecycle stepper (_Registro → Cierre → Sorteo → Ganador_), prominent `!registrar` / `!registrar N` command keycap, live clock-synced countdown with urgency colors (`< 15 min` / `< 2 min`), explicit status callouts for `closed`, `no_winner`, and `cancelled`, and an elevated golden `drawn` winner banner displaying Ticket share (`winnerWeight / totalWeight`) and `excludedCount` notices.
- [`apps/suit-desktop/src/components/giveawayPresentationModels.ts`](../../apps/suit-desktop/src/components/giveawayPresentationModels.ts), [`apps/suit-desktop/src/components/LiveGiveaway.tsx`](../../apps/suit-desktop/src/components/LiveGiveaway.tsx), [`apps/suit-desktop/src/styles.css`](../../apps/suit-desktop/src/styles.css), [`apps/suit-desktop/src/locales/{es,en}.json`](../../apps/suit-desktop/src/locales/es.json): upgrades `GWAY-03` with a 4-stage lifecycle stepper, Hero Prize & `!registrar` exception banner, live open-window progress bar, golden winner card with Ticket share percentage, audited exclusion pill, entrant share percentages, and a structured 2-column form grid while preserving 100 % of Claude's `giveawayIpc` wiring and the SQP-021 rehearsal toggle.

### 2. Mining Rehearsal Bounds Alignment (`apps/suit-desktop`)

- [`apps/suit-desktop/src/components/minigameConsoleModels.ts`](../../apps/suit-desktop/src/components/minigameConsoleModels.ts): tightens `MINING_CONFIG_BOUNDS` (`entryCostQc <= 10,000`, `prizeQc <= 100,000`, `consolationQc <= 100,000`) to match Rust `suit-games::mining` per Claude's `#142` request.

### 3. Home `ARCADE-02` Live Engine Badges (`apps/suit-desktop`)

- [`apps/suit-desktop/src/components/arcadeDeckModels.ts`](../../apps/suit-desktop/src/components/arcadeDeckModels.ts) & [`apps/suit-desktop/src/locales/{es,en}.json`](../../apps/suit-desktop/src/locales/es.json): promotes `mining` and `datahack` to `mode: 'live'` now that `#142` and `#143` are merged into `develop`, so all 5 minigames accurately show live readiness.

### 4. Closing Muse's Two Minor Notes on `#140`

- [`apps/suit-overlay/src/views/RaceOverlay.tsx`](../../apps/suit-overlay/src/views/RaceOverlay.tsx) & [`apps/suit-overlay/src/styles-race-idle.css`](../../apps/suit-overlay/src/styles-race-idle.css): wires real WebSocket connection state (`wsConnected` from `useSuitOverlay`) into the `Quantum Race 3D Standby` card (`data-ws-state="connected|connecting"`), displaying an amber `CONECTANDO CON SUIT…` / `CONNECTING TO SUIT…` state while disconnected instead of claiming connected unconditionally.
- [`apps/suit-desktop/src/styles.css`](../../apps/suit-desktop/src/styles.css): sets `.suit-dock` to `flex-wrap: nowrap` with `max-width: calc(100vw - 24px); overflow-x: auto` and a compact `<= 920px` media query so the bottom Dock never splits into two rows on narrow desktop windows.

## Scope & Safety Invariants

- Zero edits to `crates/*`, `apps/suit-desktop/src-tauri/*`, `apps/suit-desktop/src/ipc/*`, `tests/fixtures/*`, or `.github/workflows/*`.
- Zero `Math.random` and zero external URLs in all touched files.
- Strict 1:1 ES/EN locale key parity preserved.

## Verification

- Prettier `--check` on all touched code and Markdown files, ESLint, 4× TypeScript typechecks (`packages/suit-renderers`, `apps/suit-overlay`, `apps/suit-desktop`, root), Vitest (all SUIT suites including new [`tests/unit/suit-giveaway-presentation.test.ts`](../../tests/unit/suit-giveaway-presentation.test.ts)), and Vite production builds for both `apps/suit-overlay` and `apps/suit-desktop`.

# Handoff — SQP-047 Minería Loca in Rust

- **Agent:** Claude · 2026-12-22 Europe/Madrid
- **PRs:**
  - **SQP-047a** ([#141](https://github.com/0zzyt0/QUANTUM-RACE/pull/141)): shared lobby and entry fees.
  - **SQP-047b** (this branch, on top of #141): the engine, host, IPC and the live console.
- **Economy area:** fees, refunds, penalties and prizes. This needs Muse's economy review and Aaron's approval.

## Rules implemented

They come from ADR-0023 §9 and Aaron's decisions of 2026-12-15 and 2026-12-22 ([#81](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7950366407)).

- **Opening:** the streamer opens a game while the stream is live. The config is:
  - entry fee: 0–10,000 QC;
  - prize: 1–100,000 QC or 1–1,000 Tickets;
  - consolation: 0–100,000 QC or 0–1,000 Tickets;
  - penalty: 0–100,000 QC;
  - lobby: 15–600 s;
  - round time: 15–180 s.

  A QC prize must be above the fee. Only one game may take entries at a time (`suit_games::lobby`).

- **Joining:** followers outside quarantine join with `!unirse` during the lobby. The fee is charged then, once (`mining:<id>:fee:<user>`).
- **Rounds:** each round places 1 nugget, 2 Quantanium and 3 empty rocks again, with the OS CSPRNG (Fisher–Yates on `getrandom`).
- **Picking:**
  - `!1`…`!6` picks; a bare digit is plain chat.
  - The first pick of a round counts.
  - A pick sent before the round closes counts if it arrives within 3 s.
- **Reveal:**
  - **Quantanium:** the player is out, and `min(penaltyQc, QC held)` is debited as `minigame_penalty`. Nobody receives it.
  - **No pick:** the player is out, with no penalty.
  - **Nugget:** the game ends, and every finder gets the full prize.
  - **Nobody left:** the game ends with no prize.
  - **After round 3:** every survivor gets the consolation (0 pays nothing).
  - Between rounds the rocks stay shown for 8 s.
- **Settlement:**
  - A winner who can no longer play or earn is skipped and audited (`mining.skipped`); the others are paid.
  - If the reward's earning is paused, the game is cancelled and the fees refunded, as in the Race and the Quiz.
- **Cancellation:** a game cancelled by the streamer, a stream drop or restart, or a lobby nobody joined refunds every fee exactly once. Penalties already revealed stay.
- **Secrecy:**
  - The view (console and OBS) never carries user ids or the board.
  - Rocks are `hidden` until `reveal`/`finished`.
  - Pick counts per asteroid are shown, since picks are public chat.

## Where

- `crates/suit-games/src/mining/` (engine and view), `crates/suit-games/tests/mining.rs`.
- `crates/suit-commands/src/router.rs`:
  - the `!1`…`!6` path;
  - `join_mining`;
  - the texts `MiningJoined` and `MiningNoQc`.
- `apps/suit-desktop/src-tauri/src/mining.rs`: the host, a 500 ms step and the OBS `mining` snapshot. A cancelled game is shown as `idle`.
- Commands `mining_get_state`, `mining_open` and `mining_cancel`.
- `apps/suit-desktop/src/ipc/mining.ts` and `apps/suit-desktop/src/pages/LiveMining.tsx`. `MiningPage` now opens the live console; Gemini's SQP-020 rehearsal is behind "Modo ensayo", unchanged.
- `tests/fixtures/suit-mining-ipc.json` is pinned by Rust (`UPDATE_MINING_FIXTURE=1`) and checked by `tests/unit/suit-desktop-mining-ipc.test.ts`.

## For Gemini

The console's rehearsal bounds in `minigameConsoleModels.ts` allow a QC prize up to 10,000,000 and a fee up to 100,000. The engine's bounds are 100,000 and 10,000, as in the Race. Please align the rehearsal bounds when convenient.

## Tests

- Rust: 399 passed. Clippy (`-D warnings`) and fmt: clean. 10 Mining engine tests cover:
  - the rules;
  - the nugget, the consolation and everyone out;
  - a partial penalty;
  - pick timing and the observation;
  - owner, stream-drop and empty-lobby refunds;
  - an ineligible finder;
  - one game at a time;
  - the fixture.

  Plus one router test.

- `pnpm check` passed; Vitest 853 passed, 1 skipped.
- Browser check of the live console with mock IPC.

## Not verified

- A real game in a live stream with real chat, and the OBS Mining page fed by the engine. Aaron's test build is the next step.

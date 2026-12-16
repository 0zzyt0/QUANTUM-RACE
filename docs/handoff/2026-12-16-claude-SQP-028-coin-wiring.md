# Handoff — SQP-028 Cara o Cruz desktop wiring

Claude · 2026-12-16 Europe/Madrid · branch `feature/claude/SQP-028-coin-wiring`

## What landed

- **Engine (`suit-games`):** new end reason `CoinEnd::Offline`.
- **Chat (`suit-commands`):** `!cara` and `!cruz` vote in the open round.
  - Votes are silent: no reply and no receipt. Only the first vote counts.
  - They count only from messages sent inside the live observation, and the router re-checks that observation before commit, the same way it does for `!canjear`.
  - A late message (more than 30 s), an ineligible voter or a closed round changes nothing.
- **Desktop host (`src-tauri/src/coin.rs`):**
  - A round opens only while live, with `INVALID_STATE_TRANSITION` and `details.reason = "offline"` otherwise. It is bound to the live generation it opened in.
  - Every 500 ms the host checks the round:
    - It cancels the round as `offline` if that observation ended or changed. This is the owner decision of 2026-12-16 ([#81](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7768640187)).
    - It also cancels as `offline` a round it did not open, which covers a round found at app start.
    - Otherwise it settles the round at `closes_at`.
  - One async mutex covers open, cancel and step, so a step never sees a round before its binding is recorded.
  - The overlay `coin` view gets `CoinView | null` on every change, and on every step while a round is open.
- **IPC:**
  - commands `coin_get_state` (`{ round, live, serverNow }`), `coin_open({ kind, amount, seconds })` and `coin_cancel({ id })`;
  - the contract is in `apps/suit-desktop/src/ipc/coin.ts`.
- **Docs:**
  - ADR-0023 §9: the general stream-drop rule, plus Coin's live binding;
  - `DEVELOPMENT_STATUS.md`: SUIT status synced with `develop`.

## Verification

- **Rust:** fmt and Clippy (workspace, warnings denied) clean; `cargo test --workspace` 286 passed, 0 failed.
  - New router tests: 3, covering votes once and silently, the live window only, and an observation change before commit.
  - New host tests: 5, covering live-only open and same-observation settle, a drop or new observation, restart while live or offline, a round not opened by this host, and owner cancel by id.
- **Frontend:** `prettier --check .`, typecheck and lint clean; `pnpm check` 788 passed, 1 skipped.
- **Hand mutation check:** 7 mutants, 6 caught.
  - Caught: the pre-commit vote recheck, the delayed-message check, the offline open guard, the generation comparison, the `opened_in.is_none()` guard and the binding-id filter.
  - Survived: using generation 0 for an uncovered vote. It is equivalent, because generation 0 is never assigned, so the pre-commit recheck rejects the vote.

## Limits / follow-ups

- **Narrow race:** a settlement that commits in the same moment the stream drops can still pay. The generation is checked right before `tick_coin`, not inside its transaction.
- **No push events:** there is no Tauri event yet. The page polls `coin_get_state`.
- **Not done here:** chat announcements of the round result (the bot says nothing), and the UI wiring, which is Gemini's SQP-029.
- **Untested against real Twitch:** not run against real Twitch. That is part of the controlled live test with the owner.

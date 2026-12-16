# Handoff — SQP-025 `suit-games`: ADR-0023 §9 rules and the Coin engine

Claude · 2026-12-15 Europe/Madrid · branch `feature/claude/SQP-025-suit-games`

## What landed

- **ADR-0023 §9** now records the owner's rules for Coin, Race, Mining and DataHack:
  - who may play: followers only; quarantine blocks every game;
  - Coin is a majority vote (v1 parity), not a CSPRNG draw;
  - Race podium is 55/30/15, paid in QC or Tickets, or La Caja for first place;
  - Mining has 6 asteroids per round (1 nugget, 2 Quantanium, 3 empty) and 3 rounds;
    - the nugget ends the game and pays only the finders;
    - a Quantanium pick eliminates the player and costs `min(penaltyQc, available)`;
    - survivors of 3 rounds with no nugget get the consolation;
  - DataHack is paid (QC entry fee) and followers only.
- **`crates/suit-games`** (new) with `coin`:
  - `open_coin(kind, amount 1..=1000, seconds 10..=180, at)`: one open round at a time (`GameActive`), refused while the reward's earning is paused (`EarningPaused`) and, for Tickets, while the wallet is off.
  - `vote_coin(user, side, sent_at)`:
    - counts only inside `[opens_at, closes_at)`;
    - requires eligibility `Minigame == Allowed` (followers outside quarantine);
    - the first vote counts and later votes are ignored.
  - `settle_coin` / `tick_coin`:
    - the majority side wins and every winner gets the full reward (`credit_qc` / `credit_tickets`, event `coin:<id>:<user>`, source `community_event`, at `closes_at`);
    - a tie pays nobody;
    - winners who can no longer earn are skipped;
    - paused earning at close cancels as `Paused`;
    - a domain error rolls the whole payout back and cancels as `PayoutFailed`;
    - an `Internal` (transient DB) error keeps the round open for the next tick.
  - `cancel_coin` and `coin_info`: the view carries counts only, never who voted.
  - The round lives in `application_settings` (`suit_coin_round_v1`), and each change is audited (`coin.opened`, `coin.settled`, `coin.cancelled`).

## Verification

- `cargo test -p suit-games`: 11/11. `cargo clippy --all-targets -D warnings` and `cargo fmt --check` are clean.
- Mutation check by hand: 10 mutants, all caught.
  - The mutants: window bounds, vote eligibility, winner eligibility, the majority mapping, tie handling, the close-time guard, the credit timestamp, the wallet check, and the transient-error path.

## Not done / follow-ups

- Desktop wiring:
  - IPC commands;
  - a tick loop gated on `LiveGate`;
  - chat `!cara` / `!cruz` parsing in `suit-commands`;
  - overlay events.
- Quiz, Race, Mining and DataHack engines: later SQP tasks, on the rules now in §9.

## Review follow-up (ChatGPT review at `62f57ee`)

- Owner confirmed on 2026-12-16 that Coin is a majority vote, as in v1. ADR-0023 §9 cites it.
- **P1, a pause after close was ignored.** `settle_in` now cancels as `Paused` when the reward's earning was off when voting closed **or** is off now. Both checks run in the settlement transaction before any credit. Credits still carry `closes_at`.
  - New tests:
    - `a_pause_after_voting_closes_still_cancels_a_late_settlement`: QC and Tickets;
    - `resuming_before_settlement_does_not_revive_a_paused_close`.
- **P3, time bounds.**
  - `open_coin` accepts only `0..=MAX_EXACT - seconds * 1000`, so `closes_at` never passes `MAX_EXACT`.
  - `settle_coin`, `cancel_coin` and `tick_coin` reject timestamps outside `0..=MAX_EXACT`.
  - New test: `every_timestamp_stays_exact`.
- **Synced with `develop` `08ffbca`.**
- **Results:**
  - `cargo test -p suit-games`: 14/14;
  - Clippy and fmt are clean;
  - 7 new mutants, all caught: the current-pause check, the close-time check, the opening bound and each `check_time` call.

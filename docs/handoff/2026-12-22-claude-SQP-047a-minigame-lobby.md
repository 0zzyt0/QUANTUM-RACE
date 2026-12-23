# Handoff — SQP-047a shared minigame lobby and entry fees

- **Agent:** Claude · 2026-12-22 Europe/Madrid
- **PR:** [#141](https://github.com/0zzyt0/QUANTUM-RACE/pull/141). The Mining engine follows in [#142](https://github.com/0zzyt0/QUANTUM-RACE/pull/142) (SQP-047b).
- **Economy area:** entry fees and refunds. Muse's economy review is CLEAR, and Aaron approved the merge after it.

## What it adds

- **`suit_games::lobby`:**
  - `Game` and `active_games` tell which game is on.
  - `ensure_can_open` keeps one game taking entries at a time: the Quiz runs alone, Cara o Cruz may run beside a Race, and every other pair is refused with `GAME_ACTIVE`.
  - `open_lobby` tells the router which game `!unirse` joins.
- **`suit_games::entry`:**
  - `charge_fee` charges the fee once, as `<game>:<id>:fee:<user>`.
  - `refund_fee` refunds it once, as `<game>:<id>:refund:<user>`, and only for that game's fee of that player.
- **Engines and router:** Race, Coin and Quiz use the shared checks, with the same rules and the same Race ledger ids as before. The router routes `!unirse` through `join_open_lobby`.

## For DataHack (SQP-048)

1. Add `Game::DataHack`, and its arms in `active_games`, `open_lobby` and the router's `join_open_lobby`.
2. Call `ensure_can_open` in `open`.
3. Check "already joined" **before** `charge_fee`. After a refund, charging the same player in the same game id again finds the old charge and charges nothing.
4. Give every game its own id.

## Tests

`crates/suit-games/tests/lobby.rs` covers:

- one charge and one refund per player;
- refusals for another game, game id or player;
- the open and lobby rules.

The Race, Coin and Quiz suites are unchanged and pass. Rust: 388 passed. Clippy and fmt: clean.

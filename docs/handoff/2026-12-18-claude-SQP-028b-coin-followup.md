# Handoff — SQP-028b Cara o Cruz follow-up

Claude · 2026-12-18 Europe/Madrid · branch `feature/claude/SQP-028b-coin-followup`

This PR answers [Muse's post-merge review of #116](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7847109621). There is no change for players.

## Changes

- **Smaller settle-vs-drop window.**
  - `CoinHost::open`, `step` and `status` now take a live-window source, `&(dyn Fn() -> LiveWindow + Sync)`, instead of a snapshot.
  - They read it after the host mutex and a database connection are held. A drop seen while waiting now cancels the round as `offline` instead of paying.
  - What remains is a drop that happens during the settlement transaction itself. The owner accepted that window on 2026-12-18.
- **Router comment (note 2):** `voted_in` now says it is set for every vote attempted inside the window, stored or not.
- **Golden IPC fixture (note 4):** `tests/fixtures/suit-coin-ipc.json`. It is pinned by:
  - the Rust test `the_ipc_json_matches_the_shared_fixture`, which compares serde output;
  - `tests/unit/suit-desktop-coin-ipc.test.ts`, which checks that the keys and enum spellings match `coin.ts`.

  Renaming a field on either side fails CI.

- **Notes 1 and 3:** no change. Both err on the safe side, and the next step cancels without paying.

## Verification

- New test: `a_drop_seen_while_waiting_for_the_mutex_cancels_instead_of_paying`.
  - It holds the host mutex, drops the stream, then releases the mutex. The round is cancelled as `offline` and pays 0.
  - Reading the window before the lock, as the old code did, fails this test.
- Mutants:
  - reading `live` before the lock: caught;
  - renaming `endReason` in the fixture: caught by both the Rust and the Vitest test.
- **Rust:** fmt and Clippy (workspace, warnings denied) clean; `cargo test --workspace` 288 passed, 0 failed.
- **Frontend:** `prettier --check .` clean; `pnpm check` 797 passed, 1 skipped.

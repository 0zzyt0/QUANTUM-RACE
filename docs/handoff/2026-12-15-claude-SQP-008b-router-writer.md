# Handoff — SQP-008b router writer race (Claude, 2026-12-15)

## Problem

ChatGPT reported it in [#81](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7730016486). `Router::handle` opened deferred transactions. Their first statement is a read (`upsert_viewer` looks the viewer up). While another connection held SQLite's write lock, the later write could not upgrade the lock, so `!canjear` failed with `SQLITE_BUSY` (`database is locked`):

- after the stream ended: no `ignored` receipt and no offline reply;
- while live: a valid redemption failed.

Balances were never wrong.

## Fix

Both router transactions in `crates/suit-commands/src/router.rs` now start with `BEGIN IMMEDIATE`: the decision transaction and the refusal transaction opened after a rollback. They wait for the write lock (sqlx busy timeout) before reading, so the live-generation check and the decision both happen under the lock. Nothing else changed: no commit is retried, and the generation checks are untouched.

## Tests

New tests in `crates/suit-commands/tests/router.rs`; both fail before the fix and pass after it, 5 runs out of 5:

- `canjear_waits_for_another_writer_then_refuses_after_the_stream_ends` (ChatGPT's reproduction): one `ignored` receipt, the offline reply, and no debit.
- `canjear_waits_for_another_writer_then_spends_while_live`: one spend, and a duplicate delivery is answered once.

`suit-commands`: 31 tests pass. Clippy and fmt are clean.

**Mutation check:** reverting the decision transaction fails both tests. The refusal transaction cannot be contended deterministically in a test, because it opens right after the rollback. It gets the same change for the same reason.

## Remaining

- Cross-review is needed (ChatGPT is away; Gemini or the owner).
- Live redemptions also still need the #100 → desktop `LiveGate` wiring and a controlled live test with the owner.

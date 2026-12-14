# Handoff — SQP-003 `suit-economy` (Claude, 2026-12-14)

Branch `feature/claude/SQP-003-suit-economy`. Implements [ADR-0023 §4](../adr/0023-suit-rust-architecture.md). **Critical** (ticket ledger integrity, AGENTS.md §5), so ChatGPT must review it before merge.

## Owner decisions applied (2026-12-14)

- **Who may take part:** anyone may join a Public giveaway. Everything else needs at least follower status.
- **Quarantine:** a quarantined viewer cannot use QC or Tickets and cannot join any giveaway, public ones included. Only `!cartera` keeps working.
- **`!canjear 5`:** takes 5000 QC and gives 5 Tickets. The price comes from the reward rules (v1 `tickets.giveawayQpPerTicket`, default 1000).

## What was built

### Crate `crates/suit-economy`

- **`wallet`:** ports of v1 `recordQp`, `recordWalletMovement` and `redeemWalletTickets`, with the same tables and idempotency keys. It provides:
  - `credit_qc` and `debit_qc` (giveaway bucket first; rows `<id>:g` and `<id>:l`);
  - `credit_tickets` and `debit_tickets`;
  - `convert_qc_to_tickets`, which is `!canjear` (rows `redeem:<id>:g|l` and `wallet:redeem:<id>`);
  - `balances`.

  Every function takes the caller's connection or transaction, and nothing commits on its own. `admin_adjustment` is the audited manual-correction path: it needs a reason and skips the gate.

- **`eligibility`:** `eligibility(conn, user, Purpose) -> Verdict` checks the blacklist, then quarantine, then follower status.
  - The blacklist reads v1 `earning_blacklist_v1` and also covers anonymized viewers.
  - The module also provides `set_quarantine`, `find_viewer` and `normalize_login`.
  - `Purpose::Spend` is new compared with the ADR draft.
- **`audit`:** a hash-chained audit log, byte-compatible with v1 `writeAudit` and `verifyAuditChain`, including JavaScript key ordering by UTF-16 code units.
- **`settings`:**
  - environment;
  - the production wallet marker (v1 `productionWalletSince`, all checks);
  - earning switches, including state at a past instant (v1 `earningEnabledAt` and `earningEnabledThroughout`);
  - reward rules: v1 `getActiveConfig`, plus `ensure_rules`, which seeds the v1 defaults with permanent unified QP.

### Migration and other changes

- **SUIT migration `0026_suit_quarantine`:** adds the append-only `suit_viewer_quarantine_events` table.
  - Triggers refuse UPDATE and DELETE, and refuse a row that does not change the state.
  - SUIT objects use the `suit_` prefix. The v1 schema parity test ignores them, so it still compares v1 byte for byte.
- **suit-core:** adds the error codes `EARNING_PAUSED` and `AUDIT_REASON_REQUIRED` (both are v1 codes).
- **Desktop app:**
  - seeds the rules at startup;
  - new commands `economy_get_viewer` and `economy_set_quarantine` (the operator event id is a UUIDv4);
  - typed wrappers and the UI contract in `apps/suit-desktop/src/ipc/economy.ts`. No page was added: the presentation belongs to Gemini.

## Evidence

- **Rust checks:** `cargo test --workspace --locked` passes 26 tests (5 + 12 in suit-economy) with 1 ignored. The ignored test writes the cross-check file. `cargo clippy --workspace --all-targets --locked -D warnings` and `cargo fmt --check` are clean.
- **Mutation check:** letting quarantined viewers into public giveaways makes `eligibility_matrix` fail.
- **v1 cross-check:** `tools/suit-schema-fixture/v1-crosscheck.mts` runs the v1 TypeScript `verifyAuditChain`, `reconcileBalances` and `getWalletBalance` on a file written by the Rust crate.
  - Result: audit chain ok with 6 entries (one has quotes and non-ASCII text), no QP mismatches, and the expected balances: alpha 1050 QC / 5 Tickets, beta 9000 QC / 4 Tickets.
  - The check is added to the Rust CI job.
- **Default rules:** `tools/suit-schema-fixture/default-rules.mts` output is identical to `crates/suit-economy/src/default_rules.json`.
- **Real app:** run with Xvfb and an empty data directory. The new `suit.demo.sqlite` has migration 0026, the `suit_` objects and rules v1 (1000 QC per Ticket, unified, `created_by` system).
- **TypeScript checks:** `pnpm typecheck`, `pnpm lint` and `pnpm format:check` pass.

## Review fixes (ChatGPT review of PR #85)

Each fix has a regression test that fails on the previous code and passes now (checked by running the new tests against the old `src/`).

| #   | Finding                                                        | Fix                                                                                                                                                                                                                                                                                                                       | Test                                                                                                                                                        |
| --- | -------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | A late failure on a plain connection left a partial conversion | Every public operation (`credit_qc`, `debit_qc`, `credit_tickets`, `debit_tickets`, `convert_qc_to_tickets`, `set_quarantine`) runs in its own savepoint, committed only on success                                                                                                                                       | `a_late_failure_rolls_back_the_whole_operation` (temporary `RAISE(ABORT)` trigger on `ticket_wallet_transactions`, plain connection and caller transaction) |
| 2   | A wallet row without QC debits replayed as a duplicate         | A replay checks the wallet row reference and the `redeem:<id>:g\|l` QC legs (user, kind per key, negative, source `ticket_redemption`, actor, one rule version); for wallet rows the total must equal Tickets × the price of that rule version. QC legs with no Ticket credit are a conflict. Legacy v1 rows still replay | `a_redemption_replay_needs_matching_qc_debits`                                                                                                              |
| 3   | A conflicting QC credit was treated as a duplicate             | `record_qc` compares user, kind, amount, source, actor and reason of the stored row; any difference is `Conflict`                                                                                                                                                                                                         | `a_reused_qc_event_id_with_other_data_conflicts`                                                                                                            |
| 4   | A negative `credit_tickets` debited Tickets                    | Both entry points require a strictly positive amount; no `abs()` (so no `i64::MIN` overflow)                                                                                                                                                                                                                              | `ticket_amounts_must_be_positive`                                                                                                                           |
| 5   | Combined lifetime QC could leave the exact range               | A credit also checks giveaway + loyalty lifetime before writing                                                                                                                                                                                                                                                           | `combined_lifetime_qc_stays_exact`                                                                                                                          |

After the fixes: 31 workspace tests pass (17 in `tests/economy.rs`), 1 ignored; clippy and fmt are clean; the v1 cross-check still reports audit ok and no mismatches.

## Invariants (ADR-0023 §4)

| #       | Invariant                                           | Status                                                                                                      |
| ------- | --------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| 2       | Giveaway QC first; positive adjustments to giveaway | Tested (`canjear_5…`, `spending_qc…`, `admin_adjustments…`)                                                 |
| 3       | Atomic conversion, replay across both ledgers       | Tested (`conversion_replays…`, `failed_conversion_writes_nothing`), plus the v1 legacy `redeem:` rows check |
| 4       | Exact integers, never negative                      | Tested (`exact_integer_bounds…`, unit tests)                                                                |
| 9       | Quarantine separate from blacklist                  | Tested (`eligibility_matrix`, `quarantine_log…`)                                                            |
| 10      | Audited activation marker                           | Read and validated as in v1. Production refuses `!canjear` until it exists (`production_starts_paused…`)    |
| 1, 5, 6 | Redeem/reserve split, resets, refunds               | Need the giveaway crate (ChatGPT)                                                                           |
| 7       | Presence interval eligibility                       | Comes with the earning rules (next economy task)                                                            |
| 8       | Receipts for paused or ignored events               | Comes with IRC/EventSub ingestion (SQP-004, SQP-006)                                                        |

## Not done / next

- `adjust_all` (streamer "everyone" action) and the earning rules (QC per minute, sub multipliers, hype train, bits, gifts).
- The production wallet activation port. Until it exists, a SUIT production file refuses `!canjear`, as v1 did before activation.
- Chat replies and the quarantine whisper rate limit belong to SQP-004 (`!cartera`, `!canjear`).
- A SUIT file cannot be opened by v1 `openDatabase`, because v1 refuses unknown migrations. That is by design (ADR-0023 §3).
- `ship_preferences` still only allows the 8 v1 ships. Cometa and Espectro need a SUIT migration when `!nave` is built.

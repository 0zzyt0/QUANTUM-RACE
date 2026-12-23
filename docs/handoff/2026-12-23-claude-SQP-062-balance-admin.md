# Handoff — SQP-062 balance administration

- **Agent:** Claude · 2026-12-23 Europe/Madrid
- **Branch:** `feature/claude/SQP-062-balance-admin`, off `develop` (`befa5a3`). Independent of SQP-061 (#158).
- **Assignment:** P0 #5 (balances part) in [Muse's audit](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7984918798) and [assignments](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7986407277) · [TAKE](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7987168156).
- **Problem:** the wallet had audited admin adjustments, but no IPC or UI reached them, and there was no reset.

## What changed

- **`suit_economy::admin` (new):**
  - `adjust_balance(user, kind: qc|tickets, delta, reason, actor, event_id, at)`: a signed, non-zero [`ADMIN_ADJUSTMENT`] through the existing `credit_*` / `debit_*`. It works while earnings are paused and for any viewer, but never below zero. The reason must be 3–500 characters. QC is audited as `qp.manual_adjustment`, Tickets as `wallet.movement`. A retry with the same event id is a duplicate.
  - `reset_balances(ResetRequest { user | all, qc, tickets, reason, operation, … })` follows v1 `resetViewerBalances`. Each balance goes to zero through admin debits keyed `reset:<operation>:<user>:qc|tickets`, plus one `balances.reset` audit entry. It is all or nothing, and history is never deleted.
  - Tickets are the permanent wallet, which v1 only resets in a demo file, so a Tickets reset in production is refused (`INVALID_STATE_TRANSITION`). Tickets already entered in a giveaway are no longer in the wallet and are not touched.
  - The audit payload uses the v1 keys: `qp`, `wallet` (SUIT Tickets) and `tickets: false` (v1 season tickets).
- **Tauri:** `economy_adjust_balance { login, userId, kind, amount, reason }` returns the updated viewer. `economy_reset_balances { target: { login, userId } | null, qc, tickets, reason }` returns `{ users, changed }`. Both answer only the `main` window, and both check inside the transaction that the login still names `userId` (`CONFLICT` otherwise).
- **Desktop UI:** `BalanceAdminPanel` sits inside the Home viewer panel (FLEET-04):
  - Adjust QC or Tickets (add or remove an amount).
  - Reset this viewer.
  - Reset everyone, which also needs `RESET` typed.
  - Every write goes through a confirmation dialog with an audit reason. The Tickets checkbox is disabled outside Demo. Home's global totals reload after a change. Strings are in es/en.

## Tests

- `crates/suit-economy/tests/admin.rs` (5):
  - adds and removes QC and Tickets, with audit rows and an intact chain;
  - a duplicate retry changes nothing;
  - balances never go negative;
  - the reason is required (3–500 characters);
  - an unknown viewer is refused;
  - adjustments work while production earnings are paused;
  - reset of one viewer and of everyone, with the `balances.reset` payload, history kept and an intact chain;
  - a production Tickets reset is refused and changes nothing, while a QC-only reset works.
- `tests/unit/suit-desktop-balance-admin.test.ts` (5):
  - amount parsing;
  - the demo-only Tickets rule;
  - error mapping;
  - es/en parity;
  - the commands are registered, and the writes happen only from the confirmation dialog.
- Local results:
  - `pnpm check`: 97 files, 893 passed, 1 skipped;
  - `cargo fmt --check` OK;
  - `cargo clippy --workspace -D warnings` OK, including `src-tauri`;
  - `cargo test --workspace` all passed.

## What Aaron should test

1. Home → FLEET-04: look up a viewer, add 100 QC with a reason, then remove 30. The balance shows 70.
2. Try to remove more than the balance: the operation is refused and the balance does not change.
3. Demo: reset this viewer with QC and Tickets selected; both show 0.
4. Production: the Tickets checkbox is disabled; a QC reset works.
5. "Reset everyone" requires typing `RESET`.

## Out of scope

- Viewer list and editable blacklist: the next P0, in another PR.
- Bits, gift subs and hype (ChatGPT), and P1/P2 work.

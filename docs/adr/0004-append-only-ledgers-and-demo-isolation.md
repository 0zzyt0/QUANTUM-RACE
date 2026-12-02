# ADR-0004: Append-only ledgers, DB-enforced entry lock, isolated demo database

- Status: Accepted (2026-12-01)

## Decision

- `quantum_transactions`, `ticket_transactions` and `audit_logs` reject UPDATE/DELETE via triggers. Corrections are new compensating rows with an audit reason.
- Cached balances (`quantum_balances`, `ticket_balances`) are written in the same transaction as the ledger row and can be verified with `reconcileBalances`.
- `ticket_transactions` inserts and `ticket_balances` writes are rejected by triggers unless the season is `OPEN`. A partial unique index allows only one `OPEN` season.
- Every database file stores its environment (`production` | `demo`) on creation; opening it as the other environment throws. The desktop app uses `quantum-race.sqlite` and `quantum-race.demo.sqlite`. The simulator calls `assertDemo`.
- The audit log is a SHA-256 hash chain over canonical JSON. It is tamper-evident only; external publication provides stronger accountability.

## Consequences

- Recovery from operator mistakes is always additive and visible.
- Migrations that need to rewrite ledger rows must explicitly drop and recreate triggers inside the migration and document why.

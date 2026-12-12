# ADR-0020 — Opt-in production wallet

Owner approved the permanent wallet on 2026-12-12. This decision describes the implementation in draft PR #76. Activation is local to one production database.

## Boundary

Upgrading to schema 0025 installs integrity guards. The existing production economy remains in use until an owner confirms a migration. An existing unified QP setting alone cannot indicate that historical tickets have been settled. The successful production activation is a unique, append-only audit record with its time, review digest, totals and backup identity.

The owner sees the current price, outstanding tickets and number of recipients. The native dialog explains that subscription and gift QP become spendable and defaults to cancellation. The application preserves QP transactions and balances, switches redemption to combined QP, and disables the old separate loyalty exchange. The change is permanent within the application. Official draw authorization is independent.

## Guarantees

- No draft, open, locked or committed draw can cross the boundary. An open coin round or unpaid quiz must also be resolved. Completed snapshots and published rules remain unchanged.
- Verify SQLite and ledger integrity, eligibility for each historical credit and the review digest. Create a verified local backup. Restore an isolated copy and run the same migration before committing anything to the original. Refuse changes during backup, repeat all checks inside an immediate transaction, and compare actual credits with the per-viewer plan.
- For cancelled seasons recover the remaining balance. For finalized draws consume the immutable snapshot weight. Subtract earlier carry-over in both cases. Block inconsistent or partially populated production wallets. Keep all existing transactions.
- Version 6 commits the new reservation policy for subsequent production giveaways. Only reserved tickets enter the draw. Refund cancelled entries and unused excess once. Version 5 stays restricted to DEMO. Existing production commitments keep their original interpretation.
- Ignore wallet commands sent or received before the live activation time. Game rewards accrue to the wallet independently of a giveaway. No automatic registration, change to earning switches, network publication or external notification is part of migration.

## Recovery

A failed rehearsal leaves the original unchanged. A failed live transaction rolls back its marker, rules and credits together. A successful activation cannot be repeated. Retain the verified backup outside the scheduled rotation. Review audit evidence and any subsequent ledger activity before considering recovery. Restoring a historical database would discard later activity and requires a separate operator decision.

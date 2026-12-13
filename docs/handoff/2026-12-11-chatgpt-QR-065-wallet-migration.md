# QR-065 — Wallet migration design (review draft)

Status: proposed implementation plan, not an activated economy change.
Baseline: 779da7f.

## Existing constraints

Ticket transactions require a season ID. Database triggers prevent writes outside
the OPEN season entry window. ADR-0011 preserves cancelled balances by carrying
them into the next eligible season. Historical balances and draw snapshots must
remain unchanged.

## Incremental implementation

1. Introduce a separate append-only wallet ledger, with unique event IDs,
   integer deltas, user foreign keys, and nonnegative reconciled balances.
   Protect against UPDATE, DELETE and INSERT OR REPLACE bypasses.
2. Introduce a provenance record for each legacy season entitlement moved to
   the wallet, keyed by source season and user. Calculate outstanding amounts
   from exact ledger values less all previously credited carry-over and wallet
   transfers. Reconcile source balances before crediting. Reject inconsistencies.
3. Switch automatic carry-over and wallet recovery together, in one migration
   boundary. Never enable both payout mechanisms for the same entitlement.
   Preserve existing deferred transfers and capped-draw surplus.
4. Move new earning, redemption and admin adjustment routes to the wallet.
   Preserve idempotency, earning switches, blacklist, QP costs and audit events.
5. Reserve wallet tickets into an eligible OPEN season atomically with the
   corresponding season credit. Unreserve only before the entry cutoff.
   Reject changes to a committed/frozen snapshot. Cancellation after cutoff
   restores eligible entitlements through provenance, not edits to frozen rows.
6. Finalized draws consume their snapshot weight; only eligible surplus remains.
   Archive completed draws without removing evidence or reversing consumption.

## Migration and validation gates

- No automatic destructive migration or historical transaction rewrite.
- Existing season must not silently change its published rules. Activate the
  new economic model at a safe season boundary; keep legacy operation until
  all affected routes have been migrated and cross-reviewed.
- Update schema, SQL migration, migration journal and embedded runtime
  migrations together; include stored-value checks and viewer export.
- Tests: repeated cancellation, partial carry, deferred carry, retry/restart,
  multiple cancelled seasons, exact integer boundaries, concurrent redemption,
  insufficient wallet funds, cutoff, frozen draw, completed draw, DEMO isolation.
- Review with Claude/Gemini and obtain owner approval before official use.

This proposal does not yet create tables, credit wallet funds or change runtime
behavior. Implementation and CI remain pending.

# QR-020 — Privacy and retention gate

Status: partial; not GDPR erasure certification.

The structured export and DEMO-only profile pseudonymisation are implemented. The owner has reported general validation. CI 265 passed on adbfeda (artifact 16395641011). Production deletion is deliberately not exposed.

## Data handling

- Mutable profile: login, display name, follower and subscription state.
- Linked personal records: Twitch ID, presence, reward transactions, tickets, quiz results, ship preferences, event receipts.
- Immutable commitments: draw entries, published manifests and results, hash-chained audit, ledger history.
- Unstructured records: free-text reasons, contact notes, quiz answers where applicable, cached or logged identifiers.
- External copies: Twitch chat, published files, exported reports, backups and OBS recordings.

Pseudonymisation is reversible through retained identifiers and historical records. It must not be represented as erasure. An operator must assess the applicable retention basis, existing claims, public commitments and all external copies. Do not silently rewrite immutable records or destroy backups.

## Release gate

- Add inventory and retention review for production; record only non-identifying workflow metadata.
- Any future destructive erasure must have a documented scope, applicable retention policy, authenticated request and explicit operator approval.
- Test referential integrity, ledger reconciliation, draw verification and prevention of accidental re-identification.
- Keep production erasure disabled until the policy and implementation are reviewed.
- No official draw activation or release authorization inferred from functional acceptance.

## Owner decisions — 2026-12-10

- Returning viewers start from zero, without restoring prior QP or tickets.
- A pending prize must be settled or explicitly declined before erasure. Winner declines → second candidate; second declines → third; third declines → retain prize for a later draw.
- Ordinary backup retention: 90 days (age-based, not merely 90 files). Restore must not resurrect previously erased personal data. Existing manual copies need separate inventory and review.
- Requests arrive privately to the owner; identity verification, approval and execution are manual administrator operations, not chat commands or viewer self-service.
- Preserve historical draw verification and required accounting records. Assess lawful retention of any remaining identifiable records, and review external copies and publications. The 90-day policy does not itself establish a legal basis for keeping all personal data.
- No production erasure until implementation passes integrity, re-entry, prize handling and restore regression tests. This approval defines product policy, not permission to erase any actual viewer now.

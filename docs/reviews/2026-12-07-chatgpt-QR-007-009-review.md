# QR-007 / QR-009 cross-review — 2026-12-07

Reviewed b3af99eaf86657f5ce99a968aea9944134349fa3. PR #47 draft, unmerged.
CI 47832676854 succeeded; Windows unsigned artifact 16066237114, expires
2026-12-21T13:44:20Z. Static inspection, no independent execution or Windows
startup test by ChatGPT. Claude reports a packaging startup regression in
artifacts cb02de6 through 6fa5ba2; supersede those artifacts.

## Packaging

Accept the workspace dependency correction and static bundle guard in principle.
Add packaged executable startup smoke testing, including migration on a copied DB,
rather than treating a bundle scan as proof of startup. The scan currently only
inspects top-level main/preload JS files; recursively inspect chunks if applicable.

## QR-007 — changes requested before official activation

Accept the committed rate/cap fields, same-round 24-hour limit, immutable result
and atomic cancellation/carry-over design. Remaining findings:

- D1 (P0): confirmPublications checks only HTTPS-shaped strings and local
  confirmation before release, not evidence that the manifest was published
  before cutoff and snapshot before beacon release. Introduce separate durable
  manifest/snapshot attestations, verify externally accessible bytes/hash and
  trusted publication times where available, or explicitly require documented
  human evidence before official finalization. Do not equate local recordedAt
  with external publication. Check exact state and idempotent retry.
- D2 (P0): committedRules checks rate/cap/version/weight only, not rulesHash,
  carryOver or earningSwitches shapes/policy, and accepts integer strings beyond
  Number safe range. Strict schema and canonical/hash verification; check cap
  against immutable snapshot at verifier boundary. Bind complete eligibility and
  paid-advantage rules or disclose which rules remain outside commitment.
  Legacy manifests cannot silently authorize capped official draws.
- D3 (P1): cancellation record has category but omits written explanation,
  manifestHash and explicit cutoff/release data; lastCancellation exposes only
  latest record, UI 30-day window. Provide durable per-draw export and public
  publication evidence, not just copy-ready text. Avoid publishing private notes;
  use separate sanitized public reason. A revealed seed proves commitment
  consistency, not genuine beacon outage or absence of selective cancellation.
  Never label an elapsed deadline as independently verified beacon unavailability.
- D4 (P0): T1 season chronology remains relevant to cancellation/carry-over;
  preserve existing accepted arithmetic and enforce chronological invariant.
  T3 rule-version policy remains relevant to delayed economic events.

## QR-009 — changes requested before official prize delivery

Accept immutable-result lifecycle, atomic reveal+claim creation, idempotent
ordinary transitions, no redraw on forfeiture. Remaining findings:

- R1 (P0): updatePrizeClaim allows forfeited before claimDeadlineAt. The test
  forfeits at AFTER+2 with note 'no answer in 14 days'. Distinguish documented
  voluntary refusal/disqualification from expired claim; enforce deadline for
  expiry, require owner-approved published claim policy and trusted confirmation.
  Do not auto-forfeit. Claim period and unclaimed-prize disposition await owner.
- R2 (P1): giveawayStatus resolves only current open or latest noncancelled
  season. An older pending prize or failed draw can disappear from UI when next
  season opens. Add explicit season/draw selector, pending-prize list and
  per-draw recovery/cancellation export. Test overlapping lifecycle states.
- R3 (P1): migration 0008 claims identity immutability but lacks explicit
  no-replace INSERT guard and matching stored draw/winner constraint. SQLite
  INSERT OR REPLACE behavior depends on recursive_triggers. Enforce matching
  finalized draw/season/winner, forbid replacement and validate status/timestamp
  coherence and reason on closure. Test raw SQL replacement and mismatched
  existing user, rollback and old DB migration. Check actual season state in
  updatePrizeClaim; advance should compare expected from state.
- R4 (P1): reveal callback errors swallowed; expose recoverable failure and
  owner recovery state. Distinguish race presentation from actual audience
  delivery. Test crash/restart between reveal and persistence and mode switches.
  Do not imply delivered prize merely because a record was marked.

## Previous review

B1/B2 and V1 accepted on ordinary paths; one verified Twitch user = one first
vote per round, no weighting or duplicates. B3/P1 substantially improved;
T1–T3 remain as documented in third review. The compared application changes
since f8f2e3f do not include fixes to these underlying modules. No need to
reopen accepted receipt/majority/carry arithmetic.

## Next

Coordinate QR-006 cancellation verifier extension as a separate task/branch;
verify seed SHA-256, canonical schema, optional original manifest and snapshot
hash correspondence and deadline consistency. Clearly report what is not
verified (external publication, reasons, eligibility). Keep existing v2 draw
envelope and algorithm compatible. No implementation claimed in this review.

Production switches OFF during initial smoke test; cap null pending review,
no official draws or merges to develop/main. Owner decisions on claim period
and unclaimed prize still open.

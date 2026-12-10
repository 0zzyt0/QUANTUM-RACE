# QR-045 cross-review — 2026-12-07

Reviewed integration 689cf9baef266b9d713bb543f78ce4c4e4fd7c69, CI
47905195934 checks and windows-build successful; unsigned Windows artifact 16097248452. Claude reports 500 passed / 1 skipped. Static inspection only;
no independent test execution, actual GitHub credential, publication or Windows
run. QR-044 remains audio; formatter-only handoff change acknowledged.

## Accepted direction

Separate public repository, create-only Contents PUT without sha, same-byte
retry and conflict rejection, anonymous commit-pinned read-back, canonical
manifest/snapshot bytes, reveal-gated verification/result via existing claim,
DEMO no external publication, migration 0010 additive, sensitive IPC and
OS-sealed token are meaningful improvements. Official service gate stays false.
S1 code path substantially improved; S2 evidence not yet sufficient.

## Findings

- G1 P0 timing: providerAt is commit.committer.date (operator-influenced),
  not independently attested first public availability. Raw anonymous read-back
  proves bytes available when checked, local readBackAt is not trusted time.
  Obtain independent timestamped public observation/receipt binding repo ID,
  commit/path/hash before cutoff/release (or explicitly review alternate trust
  model with owner). Forks/stars alone do not prove timely publication.
  Retain verifiable evidence with result and independent verifier; document limits.
- G2 P0 evidence boundary: RepoEvidence lacks repo ID/fullName; recordRepoPublication
  accepts any matching GitHub owner/repo URL and does not validate rawUrl against
  exact expected origin/path/commit. manifestPublished/snapshotPublished check
  presence only; commitWithPublicEvidence rechecks ack chronology, not all evidence
  fields/deadlines/bytes or same pinned destination. Bind immutable destination
  identity per draw, strict schema finite safe timestamps, exact URLs, hash and
  chronological constraints at insertion and commitment/finalization boundary.
  Do not let legacy URL/chat/manual routes bypass future official gate.
- G3 P0 external side effects: runAutopilot checks DB before/after publish but
  publishFile performs multiple awaits and recursive retries without intent fence
  before PUT. Config/token can change during request; destination recheck only at
  start; no captured deadline passed to publisher. Fence draw/state/DB/config
  generation before each external write and after await, carry deadline into
  publisher, refuse late PUT/retry; account for already-in-flight writes (cannot
  undo), record outcome/reconcile safely. Pin repo and branch for each draw,
  do not split manifest and snapshot across destinations. Verify anonymous repo
  identity as well, not merely HTTP OK; check default branch drift. Avoid stale
  chat send (S3 remains). Test cancellation, mode/config change during awaits.
- G4 P1 announcement bug: want.find selects first unpublished announcement even
  if stale; when chat_open was missed and season is already closed, stale branch
  skips it but blocks chat_closed and chat_result every pass. Choose eligible
  current announcement first, mark obsolete as skipped. Check cutoff at send
  and keep link intact under 500-char truncation; use immutable correct stage link.
- G5 P1 lifecycle: autopilot only latestSimpleSeasonId, so older unfinished
  result/cancellation publication can be stranded when next giveaway opens.
  Durable per-draw outbox/reconciliation; retry historical records independent
  of new season, no premature reveal, add tests. Redraw artifacts pending.
- G6 P1 credentials/network: fine-grained prefix does not prove scope; setup
  instructions restrict Contents read/write to dedicated repo, verify actual
  permission with real API (push flag alone may not establish token's Contents
  grant). Renderer necessarily receives typed secret transiently; clarify no
  return in DTO, clear input, redact IPC errors, verify secure storage on unseal,
  atomic config+sealed secret update and strict persisted config validation.
  Bound streaming response bytes before allocating (json uses text then limit,
  raw uses arrayBuffer), total operation deadline and cancellation; Contents API
  large-file GET encoding behavior needs explicit handling/test or smaller limit.
- G7 P1 recovery/privacy: verify actual published canonical manifest and snapshot
  hashes match stored hashes; no seed before public reveal; public result reserves
  depend on still-open A1-A4 chain integrity. Public cancellation/verification
  evidence must remain available, include publication receipts and original
  manifest/snapshot links; independent verifier extension still pending. Provide
  participant notice of public login/weight disclosure.

Owner can configure dedicated repo and test connection only; DEMO UI regression
appropriate. No official draw or real earnings; no real giveaway publication
for a test without explicit authorization. QR-045 REVIEW_REQUIRED. D1-D4,
T1/T3, S3 residual, A1-A4, redraw, verifier and coin clock residuals remain.

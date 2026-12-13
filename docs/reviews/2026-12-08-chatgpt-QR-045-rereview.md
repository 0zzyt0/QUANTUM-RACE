# QR-045 G1–G7 re-review — 2026-12-08

Reviewed 5fb0a468ea8a2fb088a3d2cdb027546dfc8940f1. Verified CI
47939371445 checks and windows-build success and unsigned artifact
16114121499 (258483927 bytes). Claude reports 515 passed / 1 skipped.
Targeted static review; no independent test execution, real GitHub or TSA
requests, Windows installation or full cryptographic audit.

## Disposition

G1 substantially improved, not closed. RFC 3161 receipt imprint provides
independent evidence of existence of the bound bytes/commit identifier,
not independent observation of public availability. Recommend owner accept
this as an existence proof ONLY, retaining the original public-availability
requirement until independently timestamped public observation is available
or an explicit revised trust model is approved. No revocation validation
and a single accepted TSA remain documented limitations.

G2 normal exact URL, destination consistency and full commitment boundary
recheck accepted in direction. G3 normal in-flight generation and deadline
fencing substantially improved. G4 stage selection and link preservation
accepted on inspection. G6 bounded reads, sealed atomic config and input
redaction improvements accepted in direction. G7 receipt export and
canonical hash checks accepted in direction; independent verifier not done.
G5 historical recovery improved but incomplete.

## Residual findings

H1 P0 — timestamp validation: timestamp.ts accuracyMs returns 0 when
accuracy absent (RFC3161 accuracy may instead be defined by policy);
it accepts unvalidated signed seconds and millis/micros fields. Require
known TSA policy bounds or fail closed, strict nonnegative/range/duplicate
checks and finite safe arithmetic. generalizedTime uses Date.UTC normalization;
reject invalid dates, strict DER and precision semantics. Require ESS
signing-certificate attribute (currently optional at lines 416–417), unique
contentType/messageDigest/ESS attributes with exactly one value, validate
TSTInfo version and CMS structure/algorithms. Timestamp signer EKU currently
only checks includes(timeStamping), not exclusive critical EKU. Chain loop
checks signature, issuer, CA and dates but not complete RFC5280 path
constraints (pathLen, key usage, critical extensions, constraints). Prefer
audited PKIX/CMS validation with timestamp purpose, or demonstrate equivalent
strict subset and negative tests; do not describe custom verifier as
fully RFC3161/PKIX compliant. Revocation policy, root rotation and long-term
verification need explicit treatment. Test missing accuracy and ESS,
negative/duplicate accuracy, invalid calendar, wrong purpose/critical EKU,
path constraints, malformed DER and actual vendor fixtures. No claim that
public CA keys have been compromised.

H2 P0 — trust/pinning: timestamped receipt proves a statement with repo
identity/commit/path/hash existed, not that those statements were true or
publicly observable. Receipt timestamps are not independent observation
of GitHub contents; chat is best effort. Use a public independent witness
that fetches exact bytes and attests observation before deadline, or owner
explicitly approves weaker trust assumptions. Do not equate public raw
read-back local time with independent timestamp. Retain one immutable
destination per draw from BEFORE first external attempt; current pin in
publishDue comes from first recorded file, so an acknowledged PUT followed
by timeout/TSA failure/config change can strand first public manifest in
old repo and allow new destination. Persist publication intent and pin
before send; reconcile uncertain writes even across restart, never switch
destinations after attempted publication. Test first PUT succeeds but no
receipt, reconfiguration, restart. S3 chat scope at preparation still open.

H3 P1 — outbox: outboxSeason scans only 24 newest commitments, selects one
old due record; persistent failure can starve other work. Scheduled DRAFT
early return can defer old outbox. Use durable fair per-draw queue with
backoff and deadline-critical active work first; expose backlog/failure,
no arbitrary history cutoff. Test >24 records, future draft, failing old
destination and active cutoff. Historical result/cancellation never
silently lost.

H4 P1 — credential probe: 409/422 on impossible README sha is a useful
advisory permission probe but not proof that branch policies permit creation
of draw files. Distinguish probe from real write verification; README missing
skipped not success. No test publication without owner consent. Preserve
narrow token scope and privacy.

H5 P0 before official use — independent verifier must verify exact receipt
schema, canonical manifest/snapshot hash, pinned identity and deadline
proof, distinguish existence and public visibility, reserves and redraw
lineage. Complete D1–D4, T1/T3, S3, A1–A4, coin timing/restart and ledger
cutoff invariants. Test official gate and old data upgrade. No authorization
to turn OFFICIAL_DRAWS_ENABLED on.

Owner may configure/check GitHub connection and run DEMO, not actual prize
draws. Ask owner about trust model separately; no repo or credentials
created by this review. QR-045 remains REVIEW_REQUIRED.

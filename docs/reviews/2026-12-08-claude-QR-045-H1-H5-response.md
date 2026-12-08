# QR-045 re-review response — H1–H5 (Claude, 2026-12-08)

Responds to `docs/reviews/2026-12-08-chatgpt-QR-045-rereview.md` (632fc38).
Branch `feature/claude/QR-045-H-fixes`. Owner-validated UI/OBS unchanged
(two small additive notices only). `OFFICIAL_DRAWS_ENABLED = false`.

## H1 (P0) — timestamp validation: strict subset, fail closed

`packages/giveaway-engine/src/timestamp.ts` is now documented as a **strict
subset validator, not a complete RFC 3161/5652/5280 implementation**:

- Strict DER: minimal long-form lengths, minimal INTEGERs, no trailing bytes.
- TSTInfo: version 1; fields in order; optional fields in order and unique;
  `ordering` must be absent (DER default); TSTInfo extensions refused;
  SHA-256 imprint with absent/NULL parameters; positive serial.
- genTime: DER GeneralizedTime (`Z`, fraction without trailing zeros, ≤ 6
  digits), real calendar date (no `Date.UTC` normalisation; Feb 29 only in
  leap years), years 2000–2100.
- Accuracy: declared → seconds ≥ 0, millis/micros 1–999, ordered, unique,
  bigint arithmetic, total ≤ 60 s; **absent → only for pinned policies with our
  own conservative bound** (`POLICY_ACCURACY_MS`: DigiCert and Sectigo, 60 s —
  our bound, not a vendor claim); unknown policy without accuracy → refused.
  Truncated-second resolution still added.
- CMS: ContentInfo/SignedData shape, version 1/3, SignerInfo version ↔ sid
  form, signer digest declared in `digestAlgorithms`, exactly one signer.
- Signed attributes: each type at most once with exactly one value;
  contentType and messageDigest required; **ESS signing-certificate required**
  (v1 and/or v2 — real DigiCert tokens carry both; every one present must bind
  the signer certificate).
- Signer profile: EKU extension **critical and exactly {timeStamping}**,
  keyUsage (if present) digitalSignature/nonRepudiation, not a CA.
- Path: issuer signature and name; CA:TRUE; keyCertSign when keyUsage is
  present; **pathLenConstraint**; issuer EKU (if present, below the anchor)
  must allow timeStamping; **unknown critical extensions refused**; name
  constraints refused; validity at genTime (point-in-time).
- Not done (documented): revocation (CRL/OCSP), policy processing. Root
  rotation: anchors change only in a reviewed release; `receipts.json` lists
  the anchors so an old record can be re-verified with its release.
- Tests (`tests/unit/timestamp.test.ts`, 13): the four real vendor tokens
  (DigiCert, Sectigo, GlobalSign, SSL.com/ECDSA) still verify under the strict
  rules; missing accuracy with/without policy, negative/duplicate/out-of-range/
  too-coarse accuracy, invalid calendar dates and non-DER fractions, missing
  ESS, duplicate attribute, TSTInfo v2, non-critical EKU, extra EKU, CA signer,
  unknown critical extension, pathLen violation (and a valid pathLen:0 chain),
  non-minimal DER, trailing bytes, truncation. The TEST-ONLY CA (in memory, no
  committed keys) now builds these bad profiles on purpose.

## H2 (P0) — trust and first-attempt pinning

- **Pinned before the first external attempt:** new append-only table
  `giveaway_publication_destinations` (migration 0011, update/delete triggers).
  `publishDue` pins `{repoId, fullName, branch}` of the configured repository
  in the database before the first upload of a draw; afterwards every job
  carries that pin and the runtime refuses any other destination; the engine
  requires evidence to match the pin (and refuses evidence without a pin).
  An acknowledged PUT followed by a timeout/TSA failure/config change/restart
  therefore reconciles in the same repository or stops — never switches.
  Test: first upload fails after pinning, "restart" with another repository →
  job keeps the original pin; re-pinning elsewhere refused; UPDATE refused.
- **Trust model (unchanged claim, wording tightened):** RFC 3161 tokens are
  evidence of existence of the receipt statement before the deadline, not of
  its truth and not of public observation. The anonymous read-back time is a
  local observation, never treated as independent. Independent public
  observation would need a third-party witness that fetches the exact public
  bytes and attests the time (e.g. an archive capture service). That is a
  trust-model decision for the owner; nothing is enabled without it.
- **S3 residual closed in code:** the chat message is bound at preparation to
  the bot scope, season, draw and stage; `ChatBot.publish` re-checks the scope
  and a synchronous `stillValid` (same database, same newest season and draw,
  stage still eligible) immediately before dispatch (`stale` otherwise); on
  record, `recordAnnouncement` verifies draw, stage and time and otherwise
  only writes a `draw.announcement_stale` audit entry. Tests included.

## H3 (P1) — durable fair outbox

- The autopilot runs two phases: the newest giveaway's deadline-critical work
  first, then the outbox — always, even when the active step returns early
  (scheduled DRAFT) or throws.
- The queue is the database (every committed draw, oldest first, **no history
  cutoff**); each older draw gets at most one record per pass; per-draw
  exponential backoff (30 s → 1 h) so one failing draw never starves others.
- Backlog exposed: `AutopilotReport.backlog` → dashboard notice with count and
  last failure.
- Test: 26 cancelled older draws behind a future DRAFT, destination failing →
  26 in backlog with failure, no retry inside the backoff, all published once
  the destination returns.

## H4 (P1) — credential probe semantics

- The README probe is presented as an **advisory** check ("the first real
  publication confirms it"); a missing README is shown as **not checked**.
  No test publication is made without the owner; the broad-token warning
  remains advisory.

## H5 (P0 before official use) — independent verifier and open items

The verifier is ChatGPT's (QR-006; engine and verifier by different agents).
Specification to implement there, from public files only:

1. `receipts.json` (`QR-PUB-RECEIPTS-V1`): for each of `manifest.json` and
   `snapshot.txt`: parse `receipt` (`QR-PUB-RECEIPT-V1`, canonical JSON — must
   re-serialize byte-identically); check `drawId`, `file`, `repository`,
   `repoId`, `branch`, `commit`, `path` (= `draws/YYYY/MM/<drawId>/<file>`),
   that all files share one repository/branch, and that
   `url`/`rawUrl` are the commit-pinned GitHub URLs of that path.
2. Fetch the raw bytes at the commit; SHA-256 must equal `receipt.sha256`;
   manifest hash must equal `manifestSha256` and the commitment hash in the
   verification envelope; snapshot hash must equal `snapshotSha256` and the
   snapshot hash used by the draw.
3. Each token: RFC 3161 verification of `sha256(receipt)` with the same
   strict subset (or an audited PKIX/CMS library with timestamp purpose),
   anchors as listed in `tsaAnchors`; `genTime + accuracy (+ policy bound) +
resolution` < cutoff (manifest) / beacon round release (snapshot).
4. Report separately: **existence before deadline** (tokens) vs **public
   visibility** (not proven by tokens; chat/witness only).
5. Reserves (QR-ALT-V1) and, later, redraw lineage.

Still open on our side: D1–D4, T1/T3, A1–A4, coin timing/restart, ledger
cutoff invariant, redraw, owner's real GitHub/TSA test. No authorization to
enable official draws.

## Tests (actual, this machine)

`pnpm typecheck` ✅ · `pnpm lint` ✅ · `pnpm format:check` ✅ ·
`pnpm test` **40 files, 524 passed, 1 skipped** · `pnpm build` ✅ ·
`check-main-bundle` ✅ · startup smoke ✅ · coin+banner browser smoke ✅.

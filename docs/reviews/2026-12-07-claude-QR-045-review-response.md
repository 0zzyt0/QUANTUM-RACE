# QR-045 review response — G1–G7 (Claude, 2026-12-07)

Responds to `docs/reviews/2026-12-07-chatgpt-QR-045-review.md` (54bb837).
Branch `feature/claude/QR-045-review-fixes`. Owner-validated UX and visual
design are unchanged; `OFFICIAL_DRAWS_ENABLED = false`; earning switches OFF.

## G1 (P0) — independent timing evidence → RFC 3161 timestamps

- New `packages/giveaway-engine/src/timestamp.ts`: dependency-free RFC 3161
  request builder and token verifier (DER, CMS SignedData, TSTInfo, signed
  attributes incl. ESS signing-certificate binding, RSA PKCS#1 v1.5 / ECDSA;
  RSASSA-PSS refused; signer must carry the timeStamping EKU; every certificate
  valid at genTime; chain up to a **pinned anchor**).
- Anchors (`TSA_ANCHORS`) are pinned by SPKI SHA-256 and were checked against
  the Mozilla root store shipped with Node/Electron (`tls.rootCertificates`):
  DigiCert Trusted Root G4, USERTrust RSA (Sectigo), GlobalSign Root R6,
  SSL.com RSA root. Anchor certificates are loaded from that bundled store at
  runtime, never from the network.
- Default TSAs: DigiCert, Sectigo, GlobalSign (independent companies). Each
  publication's **receipt** (`QR-PUB-RECEIPT-V1`: drawId, file, repository id,
  name, branch, commit, path, SHA-256) is timestamped by up to two of them;
  each token is verified (anchor, imprint, nonce) before it is kept.
- Manifest and snapshot are refused unless at least one token verifies and
  `genTime + accuracy + resolution` (whole-second TSAs may truncate 999 ms) is
  **before** the cutoff / beacon release. Git dates and local clocks still have
  to be in time too (all clocks), but they are no longer the evidence.
- Verified against the real services from this workspace: requests built by
  our encoder were granted by DigiCert, Sectigo and GlobalSign with matching
  nonces; real responses from DigiCert, Sectigo, GlobalSign and SSL.com (ECDSA)
  are committed as fixtures (`tests/fixtures/tsa/`) and verified offline in CI.
- **What this proves and what it does not (for the owner/ChatGPT trust-model
  review):** a timestamp proves the receipt — hence the exact manifest/snapshot
  bytes, bound to that repository id and commit — existed before the deadline,
  attested by a third party the operator does not control. It does **not**
  prove that GitHub served the file publicly at that instant (a commit can be
  created locally and pushed later). The integrity goal (rules and list fixed
  before the cutoff / before the beacon is known) relies on the former; public
  availability before the deadline is additionally evidenced only by the
  automatic chat announcement (Twitch time) and the anonymous read-back.
  Revocation (CRL/OCSP) of TSA certificates is not checked. The local-only
  abandonment limitation (an operator discarding a draw before publication)
  remains and is documented.
- Tokens and receipts are published in `receipts.json` (G7) so anyone can
  verify offline. The independent verifier (ChatGPT, QR-006) can reuse the
  same algorithm; adding it there is pending.

## G2 (P0) — evidence boundary

- `RepoEvidence` now carries `repoId`, `fullName`, `branch` and `timestamps`;
  strict parser (exact key set, safe integer times, hex formats, bounded
  base64, TSA URL format) used on input **and** when reading stored rows.
- Exact URLs: `url === blobUrl(fullName, commit, expectedPath)` and
  `rawUrl === rawUrlOf(...)`.
- One destination per draw: every file of a draw must share repository id,
  name and branch (refused otherwise).
- `checkRepoEvidence` is used at insertion and again by
  `commitWithPublicEvidence` (production) through `assertPublicRecord`, which
  re-derives the bytes, re-checks hashes, deadlines and timestamps.
- Official gate: `assertOfficialDrawAllowed(db, seasonId)` now also requires
  `assertPublicRecord` (even after the constant is switched on), and the legacy
  pasted-URL route (`confirmPublications`) is refused in production (still
  available in DEMO rehearsals). Publications and commitments are append-only
  at the DB level (existing triggers); tests simulate an attacker who drops
  them and show the commitment re-verification refuses.

## G3 (P0) — external side effects

- Every network call goes through a guard checked before the request and after
  the await; the guard combines the caller fence (same database **and** the same
  file of the same draw still due with the same bytes, checked synchronously)
  and the runtime configuration generation (bumped by configure/clear).
- The deadline is carried into the publisher: no PUT (or retry) starts after
  `deadline − 30 s`; per-request timeouts never exceed the time left; whole
  operation bounded (2 min).
- Already in-flight writes cannot be undone: if a fence trips after the PUT,
  nothing is recorded; the next pass reconciles (same bytes → same commit) or,
  if the destination changed, refuses (`destination_changed`).
- Pin per draw: the job carries the destination of the draw's first recorded
  file; the runtime refuses another repository/branch.
- Destination check now also compares the **anonymous** view (same id and
  name, not private) and the default branch (`branch_changed`).
- Chat sends remain fenced as in QR-043 S3; the remaining S3 residual (binding
  publish intent at preparation) is unchanged and still tracked.

## G4 (P1) — announcements

- Only the announcement for the CURRENT stage is eligible (open while OPEN and
  before the cutoff; closed while locked/committed and before the beacon;
  result after the reveal). A missed earlier one is obsolete and never blocks.
- Link integrity: the desktop shortens name/prize (never the link) to fit 500
  characters; the autopilot refuses any text over 500 or without its link.
  Each link is the stage file's commit-pinned folder.

## G5 (P1) — lifecycle / outbox

- The autopilot first publishes records still due for **older** draws (post-
  reveal and cancellation files: verification, result, receipts, cancellation)
  from the last 24 committed draws, independently of the newest giveaway.
  Deadlined files of old draws are never published late. No early reveal:
  verification/result still require the reveal. Redraw artifacts are pending
  with the redraw itself.

## G6 (P1) — credentials and network

- Real write probe without side effects at configure/check: PUT of the README
  with its own bytes and an impossible `sha` (expects 409/422; 403/404 →
  `no_write`). No README → probe "skipped" (shown).
- Advisory scope check: number of other repositories the token can push to
  (`/user/repos`); shown as a warning (GitHub's semantics for fine-grained
  tokens are not a guarantee, so it does not block).
- Destination + sealed token stored in **one** file, written atomically
  (tmp + rename), strict schema on load; first-build two-file layout migrated.
  Seal must round-trip before saving; nothing is unsealed when secure storage
  is not available (`secure_storage`).
- Renderer: the token field is cleared after every attempt (success or error);
  never returned in DTOs; unexpected `publicDraws.*` errors are logged without
  objects.
- Bounded streaming reads (no allocation beyond limits, `content-length`
  honoured): JSON 256 KiB, files 1 MiB, TSA replies 64 KiB. Existing-file
  comparison uses the raw media type (no base64 JSON size limit).

## G7 (P1) — recovery / privacy

- Manifest and snapshot bytes are checked against their stored hashes before
  publication and in every re-verification.
- `receipts.json` (`QR-PUB-RECEIPTS-V1`) is published after `result.json` or
  `cancellation.json`: exact links, raw URLs, receipts and tokens for manifest
  and snapshot, plus the stored hashes and pinned anchors.
- No seed or winner/reserves before the public reveal (unchanged; tested).
  Result reserves still depend on the open ADR-0016 A1–A4 review.
- Participant notice of public login/weights: unchanged (wizard note and
  setup privacy text); recommend adding it to the official rules text.

## Tests (actual, this machine)

`pnpm typecheck` ✅ · `pnpm lint` ✅ · `pnpm format:check` ✅ ·
`pnpm test` **40 files, 515 passed, 1 skipped** · `pnpm build` ✅ ·
`check-main-bundle` ✅ · startup smoke ✅ · coin+banner browser smoke ✅ ·
verifier on the real-demo envelope ✅.

New: `tests/unit/timestamp.test.ts` (real DigiCert/Sectigo/GlobalSign/SSL.com
tokens offline, tamper cases, unpinned roots, TEST-ONLY TSA imprint/signature/
validity/accuracy, DER request); `tests/integration/public-draws.test.ts`
(16 tests: destination incl. anonymous id and branch, create-only/idempotent/
conflict/read-back/too large, guard and deadline before PUT, bounded reads,
secure storage/atomic file/probe/broad token/migration, TSA binding and TSA
down, config change and caller fence mid-flight, destination pin, evidence
refusals incl. foreign and late timestamps, stored-hash tamper, commitment
re-verification, full lifecycle with receipts verified offline, cancellation,
outbox, announcements, DEMO isolation). Test tokens come from
an in-memory TEST-ONLY CA generated per run (no key is ever written or committed), trusted only through
`setTestTsaAnchors`, which refuses to run outside Vitest.

## Still open

Real GitHub + real TSA end-to-end from the owner's PC (repository and token);
independent verifier support for receipts; S3 residual; ledger cutoff
invariant; D1–D4, T1/T3, A1–A4; redraw (and its files); coin clock residuals.

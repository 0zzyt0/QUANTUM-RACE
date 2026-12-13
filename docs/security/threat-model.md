# QUANTUM RACE — security threat model (QR-014)

2026-12-02 — ChatGPT. Preliminary static review of the owner-tested Windows
preview at 8bc7733 (QR-018 plus lockfile correction). Security fixes proposed
on this independent branch only. No authorization for real-prize draws.

## Trust boundaries and assets

- Untrusted: Twitch chat text, login/display names, external events, imported
  quiz questions, browser overlays, renderer IPC payloads, network responses.
- Trusted for execution: Electron main, validated database services, OS
  credential storage and the pinned quicknet BLS key. The owner/local OS
  administrator can still access local data; this is not remote attestation.
- Sensitive assets: Twitch OAuth credentials, NOVA pairing key, scoped OBS
  credentials, draw seed before reveal, eligibility snapshot, ledger and
  official result. Never send secrets or private Twitch IDs to OBS or NOVA.
- Public evidence: manifest, canonical snapshot hash, signed beacon and
  verification envelope. Public math does not prove complete eligibility,
  timely publication or that the operator never abandoned an unfavorable draw.

## Existing controls confirmed in source

- Electron main window uses context isolation, sandbox, web security and
  no Node integration. Navigation/webview creation denied. Exact main-frame
  IPC origin and WebContents identity, Zod contracts and serialized dispatch.
- Sensitive ledger, rules, mode and giveaway mutations require main-process
  native confirmation. Paid advantages are disabled by default.
- SQLite append-only guards, recursive triggers enabled and verified,
  integer bounds, pre-migration backups and integrity checks.
- Separate demo and production database paths; mode switching unloads race.
- Draw seed commitment, snapshot reconciliation, pinned BLS verification,
  integer-weight selection and persisted result before cinematic playback.
- OBS bound to loopback with Host/Origin checks and separate scope keys;
  HUD and NOVA receive only released events, not the trusted race plan.
- NOVA uses the existing localhost speech bridge with fixed text templates,
  not an AI prompt or game-command channel.

These controls are not proof that all production requirements are satisfied.

## Findings and acceptance criteria

### P0 — publication evidence and immutable rules (QR-007, issue 8)

Current confirmPublications accepts two HTTPS URLs after cutoff and before
beacon release. It does not prove the manifest was published before cutoff,
the snapshot before release, or all required publication channels were used.
A timestamp asserted by the operator is not external evidence.

Require immutable manifest and rules hash, explicit pre-cutoff publication
record and separate snapshot publication record, required Twitch/Discord/GitHub
references, public failure/cancellation record and clear distinction between
operator attestation and independent external verification. Verify exact
committed round and enforce the documented same-round 24-hour retry policy.
Do not reroll, silently change round or allow a late snapshot. Freeze changes
that affect eligibility and odds once the rules are published.

### P0 — beacon verification at persistence boundary (QR-005 / QR-014)

VerifiedBeacon has a TypeScript brand but contains mutable buffers and proof.
The previous finalization trusted those fields and used an arithmetic-only
envelope self-check. A mutated, internally consistent proof could pass the
arithmetic check without a genuine BLS signature. This is a service-boundary
defense-in-depth finding, not a demonstrated remote exploit.

Proposed fix in this branch: reverify the proof against the committed round
inside finalizeDraw, compare the previously verified bytes, and exclusively
use the freshly verified bytes and proof. Regression covers tampered proof,
inconsistent buffer, no persisted result on failure, and subsequent valid
finalization. CI required; no production approval.

### P0 — Twitch economy idempotency (QR-011 / QR-013)

Presence reward deduplicates event ID but not overlapping intervals from
different sources. Subscription status is updated before event duplicate
detection; stale events could overwrite newer membership status.
These are service-level findings; actual Twitch integration is still pending.

Require atomic event receipt and side effects, ordered status changes,
overlap-safe eligible presence, reconnect without catch-up credit, channel
identity binding, scopes, token revocation, expired token handling, no tokens
in logs, and tests for duplicates and out-of-order deliveries. Do not equate
chat presence with actual watched minutes.

### P1 — NOVA credential and speech queue (QR-018, issue 19)

Never persist an unencrypted key (including Linux basic_text backend).
Allow session-only pairing when secure storage is unavailable. Use native
confirmation for endpoint changes. Clear all pending speech on explicit
silence/mute, fence in-flight responses by session/run/config generation,
and do not let old retries resurrect an ended queue. Global NOVA callar
may interrupt unrelated speech; opt in, serialize before winner speech,
honor broadcast delay. HTTP acceptance is not audible delivery.
Use hard overall HTTP deadlines and validated, bounded responses.

### P1 — official first-play reveal (QR-017, issue 18)

Seek-to-finish intentionally reveals winner even when paused. Disallow
forward seek to the finish on the first official run, or require explicit
native confirmation. Persist playback/reveal transitions (QR-009).
Replay and rehearsal must be marked and must not trigger another award.

### P1 — independent verifier and local recovery (QR-006, QR-020)

QR-006 verifies arithmetic and the pinned BLS signature independently.
It shares the noble BLS primitive with the engine, but not protocol code.
Publication remains unconfirmed. Verify externally published commitments,
preserve original files, test recovery from interrupted writes/migrations
and verify the audit chain. A local hash chain is not independent proof
against an administrator who can replace the whole database.

## Production gate

Before a real-prize draw: close P0 findings, review QR-002/030/031 and
QR-005/006/007/008/009, test Twitch events and recovery, review credentials
and OBS/NOVA reveal rules, obtain explicit owner approval, and check
applicable rules and platform requirements. Paid advantages remain off
unless reviewed. Owner-tested animation, OBS and real voice are functional
acceptance, not security approval.

## Evidence and limits

Static source review, not penetration testing or an audit certification.
QR-006 and QR-008 CI succeeded separately on Linux and Windows; those
branches are not integrated into this preview branch. Current security
regression awaits CI. No changes to Claude branches, no merges.

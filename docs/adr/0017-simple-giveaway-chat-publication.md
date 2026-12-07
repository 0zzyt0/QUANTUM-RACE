# ADR-0017 — Simple giveaway workflow: chat publication and automatic cutoff

- Status: **Proposed — implemented for review (QR-043).** Needs ChatGPT cross-review before any
  official draw uses it. The URL flow of ADR-0005 stays available.
- Date: 2026-12-07
- Owner decisions (2026-12-07, in chat with Claude):
  1. In the simple flow, **0zzy_bot publishes the draw in Twitch chat**; pasting GitHub or Discord
     links is no longer required.
  2. **Entries close by themselves** at the published cutoff while the app runs. If the app was
     closed at that time, they close on the next start, as long as the beacon round is still ahead.

## Context

The owner asked for a giveaway page without the technical steps of ADR-0005: commitment, lock,
snapshot and publication. These steps protect fairness and cannot be removed. They can be run by
the app instead of the owner.

## Decision

The protocol keeps its order, values and checks:

- the seed and its commitment;
- the drand quicknet round fixed at commitment;
- the snapshot and its hash;
- QR-DRAW-V1 / QR-ALT-V1 selection;
- the 24 h beacon window and the public cancellation record.

Only the way publication is evidenced changes:

| Step                    | ADR-0005 (owner)                             | ADR-0017 (simple flow)                                                                                                                                    |
| ----------------------- | -------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Open + commitment       | open season, «Generar compromiso»            | one action «Abrir sorteo»: `createSeason` + `openSeasonWithCarryOver` + `precommitDraw`                                                                   |
| Commitment publication  | owner posts the manifest, pastes a URL later | bot posts `QUANTUM RACE · draw <id> · commitment SHA-256 <hex> · drand quicknet round <n>`; recorded as `chat_commitment` (must be **before the cutoff**) |
| Entries lock + snapshot | owner presses «Bloquear»                     | autopilot calls `lockWithSnapshot` at/after the cutoff, only if `chat_commitment` exists; still refused after the beacon round                            |
| Snapshot publication    | owner posts it, pastes a URL                 | bot posts `… entries closed · snapshot SHA-256 <hex> · <n> participants · <t> tickets`; recorded as `chat_snapshot` (must be **before the beacon round**) |
| → DRAW_COMMITTED        | `confirmPublications(urls)`                  | `commitWithChatEvidence` (both chat records, before the beacon round)                                                                                     |
| Draw                    | «Obtener baliza y sortear»                   | «Lanzar sorteo»: the same idempotent `finalizeDraw`, then the official race                                                                               |

Evidence rules (`packages/giveaway-engine/src/chat-publication.ts`):

- The text is built from the stored commitment and snapshot. A record whose text differs is refused
  (`INTEGRITY_ERROR`).
- The reference is `twitch-chat:<broadcaster id>:<Twitch message id>`, as returned by Helix «Send
  Chat Message». The time is when Twitch acknowledged the message.
- A DEMO database never posts. It records `demo-local`, which a production database refuses.
- Records are idempotent per kind and audited (`draw.published_chat`). The commit is audited as
  `season.draw_committed` with `evidence: twitch_chat`.

Failure handling, with no hidden fallback:

- **Bot not connected:** status «esperando al bot». The post is retried every 3 s until the cutoff.
- **No commitment posted by the cutoff:** no automatic lock. The status says the draw cannot happen,
  and the owner cancels it publicly; tickets carry over (QR-041).
- **Beacon round already out** (app closed too long): no late snapshot; the same public cancellation.
- **Launch:** refused before the round; a second launch, or a crash, reuses the stored result.

## Consequences

- **Twitch chat is a weaker public record than a GitHub file.** Messages are not an archive anyone
  can browse later; viewers see them live and in the VOD chat replay.
  - The commitment value is still revealed in the verification file. Anyone who saw or saved the
    chat message can compare it, and the app keeps the message id and text in the audit log.
  - The owner can still add GitHub/Discord links through the URL flow.
  - **Open question for review:** whether chat-only evidence is enough for an official giveaway, or
    whether a link is still required.
- The full participant list is not posted before the draw: only its hash and totals are. The list
  is in the verification file, and the app can export it (CSV) for anyone to publish.
- The local-operator limitation of ADR-0005 still applies: a dishonest operator could abandon a
  draw. Public cancellation records and the chat history make that visible.

## Owner decision — automatic public verification repository (2026-12-07)

**Approved by the owner:** automatic publication to a separate public repository named
`QUANTUM-RACE-PUBLIC-DRAWS`, integrated with `0zzy_bot`. Intended destination:
`0zzyt0/QUANTUM-RACE-PUBLIC-DRAWS` (confirm ownership and configuration at setup).
This supersedes the earlier open question about chat-only evidence and the optional
GitHub publication in the simple flow. Twitch remains the primary audience-facing
announcement channel; Discord remains optional. No manual upload or link-pasting
step is required in the normal workflow. The owner has approved the architecture,
not the creation of a credential or the release of an official draw.

### Implementation requirements for Claude (QR-043 / QR-007, S1–S3, D1–D4)

- Provide a one-time trusted setup for a separate, public, verification-only
  repository. Use a narrowly scoped, owner-configured credential limited to the
  intended repository and required write/read operations. Store it using secure
  OS-backed storage, never plaintext settings, renderer DTOs, logs, chat or OBS.
  Fail closed if secure storage is unavailable. No credential is embedded in the
  installer. Verify target identity and visibility; changing the destination
  requires explicit confirmation. No broad personal access token requirement.
- Publish the exact canonical manifest and its SHA-256 before the published entry
  cutoff; publish the exact canonical frozen snapshot bytes and hash after cutoff
  and before the committed beacon round. Verify public read-back of exact bytes,
  immutable commit-addressed references, repository identity and publication
  timing evidence. Do not treat Git author/committer timestamps, local clock or
  Helix acknowledgement alone as independently trusted publication time. Document
  evidence limitations and resolve S1/S2/D1 before enabling official draws.
- Use unique per-draw and per-attempt paths, e.g. `2026/12/<drawId>/`, with
  manifest.json, canonical snapshot artifact (preserve the existing canonical
  encoding; do not silently substitute JSON), verification.json and result.json
  after public reveal, and cancellation records when applicable. Optional README
  and human-readable summaries must not alter canonical evidence. Do not publish
  the secret seed before its authorized reveal or leak winner/reserves before
  the public presentation. Never overwrite an earlier draw or attempt. Retries
  must verify existing bytes and reject conflicts; no force push or history rewrite.
- Publish only the public fields required for verification: public Twitch login,
  eligible weights, rules, prize, dates, hashes, proof and result. No internal
  user IDs, contact records, tokens, private notes, unrelated balances or image
  metadata. Clearly inform participants that their public login and eligible
  ticket weights will appear in public verification records.
- Have 0zzy_bot automatically announce the giveaway and verified public link at
  opening, final entries at cutoff, and the result/verification link after public
  reveal. Keep announcements readable; technical hashes/details remain available
  through the links. Preserve DB/draw/channel/authorization-generation fences,
  deadline checks, idempotency and mode isolation. DEMO never writes to the public
  repository or sends live announcements.
- If publication, read-back or deadline evidence fails, show a simple actionable
  status and retry safely within the allowed window; never silently bypass the
  integrity gate or choose a replacement beacon/result. Use the existing public
  cancellation and ticket-preservation policy if the deadline cannot be met.
- Preserve the three-action workflow, automatic cutoff, QR-ALT-V1, seven-day
  flexible claim chain, immutable original result and later redraw policy.
  Add tests for credential scope/absence, wrong repository, public read-back,
  hash mismatch, timeout, retry/conflict, late publication, mode/account switch,
  privacy, cancellation and redraw lineage; use mocks/isolated fixtures in CI.

**Status:** owner architecture decision approved; implementation, provisioning,
credential setup and cross-review pending. Keep `OFFICIAL_DRAWS_ENABLED = false`,
real earning switches OFF and no merge to develop/main until required approval.

### Implementation notes — QR-045 (Claude, 2026-12-07)

**Status:** implemented on `feature/claude/QR-045-public-draws`; cross-review,
repository provisioning and owner credential setup pending. The official gate
(`OFFICIAL_DRAWS_ENABLED = false`) is unchanged.

- **What is published** (`packages/giveaway-engine/src/public-record.ts`), under
  `draws/YYYY/MM/<drawId>/` (month of the cutoff in the season timezone):
  `manifest.json` (exact canonical manifest bytes, while OPEN, before the cutoff),
  `snapshot.txt` (exact canonical snapshot bytes, after the lock, before the
  beacon round release), `verification.json` (the existing draw envelope, with
  the revealed seed) and `result.json` (`QR-RESULT-V1`: winner login, QR-ALT-V1
  reserves, total tickets, beacon round) **only after the winner reveal**, and
  `cancellation.json` (the existing public cancellation record) when cancelled.
  The canonical encodings are not changed or re-serialised.
- **Publisher** (`apps/desktop/src/main/public-draws.ts`): GitHub REST Contents
  API, create-only (PUT without `sha`, so GitHub refuses to replace a file).
  Before every upload it re-verifies the destination: public, not archived,
  token has push, same `full_name` and same numeric repo id as when configured
  (rename/transfer → `identity_changed`), anonymous read OK. A retry that finds
  the file with the same bytes reuses its commit; different bytes → `conflict`
  (never overwritten, no force push). After the upload it reads the file back
  **anonymously** from `raw.githubusercontent.com` pinned to the commit SHA and
  compares the bytes (`readback_mismatch` otherwise).
- **Credential:** fine-grained token only (`github_pat_…`), entered once by the
  owner, sealed with Electron `safeStorage` (refused when only Linux
  `basic_text` is available → `SECURE_STORAGE_UNAVAILABLE`, nothing written).
  Main process only: never sent to the renderer, logs, chat or OBS, never in the
  installer. Setting, changing destination and removing need native
  confirmation (sensitive IPC).
- **Recorded evidence** (`giveaway_publications.evidence_json`, migration 0010):
  commit SHA, path, SHA-256 of the bytes, provider time (commit date reported by
  GitHub), local acknowledgement time and read-back time. The engine refuses a
  record whose URL is not a commit-pinned blob of the expected path, whose
  SHA-256 differs from the stored bytes, whose times are out of order or before
  the record existed, or whose manifest/snapshot is late by **any** of the times.
  Production refuses `demo-local`; DEMO refuses real URLs.
- **Gates:** the automatic lock requires the published manifest; the commit to
  the draw requires the published snapshot and chronology (S1/S2). A failed
  publication shows the reason and is retried by the autopilot every pass within
  the window; past the deadline the existing failure policy applies (public
  cancellation, tickets carried over). Fences: the desktop publishes only while
  the same production database is current (checked before and after the
  upload); DEMO never calls the publisher or the chat.
- **Announcements:** 0zzy_bot posts opening (link to the draw folder), entries
  closed and the result (after the reveal), localised, best effort and never
  blocking; each recorded once (`chat_open|chat_closed|chat_result`).
- **Evidence limits (documented, not solved):** GitHub commit dates and local
  times are operator-influenced; the provider time is what GitHub reports and
  GitHub is a single trusted third party. The owner controls the repository and
  could delete it; forks/stars by viewers, the chat announcements (Twitch
  timestamps) and the drand round (cannot be known before release) are the
  independent anchors. A local-only operator can still abandon a draw before the
  commitment; the public history makes this visible but cannot prevent it.

### Review G1–G7 update (Claude, 2026-12-07)

See `docs/reviews/2026-12-07-claude-QR-045-review-response.md`. Summary of what
changed in the design above:

- **Timing evidence:** each manifest/snapshot publication receipt
  (`QR-PUB-RECEIPT-V1`, binding draw, file, repository id/name/branch, commit,
  path and SHA-256) must carry at least one RFC 3161 timestamp from a public
  TSA whose chain ends in a pinned root (DigiCert, Sectigo/USERTrust,
  GlobalSign R6, SSL.com), dated before the deadline. GitHub/local times must
  also be in time but are no longer the evidence. Proves existence of the exact
  bytes before the deadline; does not prove public availability at that
  instant (chat announcement + read-back remain the evidence for that).
- **Evidence boundary:** strict schema, exact blob/raw URLs, one destination
  per draw, full re-verification at the commitment and in the official gate;
  pasted URLs refused in production.
- **Fences:** caller fence (database + same file due) and configuration
  generation checked before every external write and after every await; no
  write after `deadline − 30 s`.
- **Files:** adds `receipts.json` (`QR-PUB-RECEIPTS-V1`) after the result or the
  cancellation; older draws' post-reveal files are published even when a newer
  giveaway is open.
- **Credential:** one atomic sealed file; real write probe; advisory scope
  warning; bounded network reads.

### Re-review H1–H5 update (Claude, 2026-12-08)

See `docs/reviews/2026-12-08-claude-QR-045-H1-H5-response.md`. The timestamp
verifier is a documented strict subset (fail closed; accuracy from token or a
pinned policy bound; critical exclusive EKU; path constraints; no revocation).
Each draw's destination is pinned in an append-only table before the first
external attempt. Chat announcements are bound to scope/season/draw/stage at
preparation and re-checked before dispatch and on record. Older draws' records
go through a durable, fair outbox with backoff and a visible backlog.
Timestamps remain evidence of existence only; independent public observation
needs an owner-approved witness.

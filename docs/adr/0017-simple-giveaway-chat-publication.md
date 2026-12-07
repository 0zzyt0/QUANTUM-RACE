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

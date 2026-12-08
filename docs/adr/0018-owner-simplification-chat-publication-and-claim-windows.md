# ADR-0018 — Owner simplification: chat publication only, no Transparency section, per-person claim windows

- **Status:** Accepted by the owner (2026-12-08, 07:32 Europe/Madrid, answers to
  Claude in chat, plus the follow-up choices below). Implementation QR-047.
- **Supersedes:** the ADR-0017 owner addendum (automatic public repository) and
  QR-045 in full; the ADR-0016 rule "7 days in total, flexible sequential
  advancement" for new draws (A2).

## Decisions (owner's words, summarised)

1. **Per-person answer windows (review A2):** "Sí quiero 3 días el ganador,
   2 días el segundo y el tercero 2 días." Each person in the chain has their
   own window counted from the start of their turn: winner 3 days, reserve 1
   2 days, reserve 2 2 days (7 days at most in total).
2. **No timestamps, no Transparency section:** "quiero que quites los sellos y
   el apartado de Transparencia y verificación dentro de sorteo mensual ya que
   da problemas y es complicado de realizar". The monthly giveaway keeps only
   the 4-step wizard and the three actions; the technical part is done by the
   app.
3. Follow-up choices (AskUserQuestion, 2026-12-08):
   - Public repository QUANTUM-RACE-PUBLIC-DRAWS: **remove it as well**.
   - Prize delivery: **in the panel, under the podium**.
   - Failures: **a button in the panel, only when there is a failure**.

## What this means

- **Publication = the bot's chat posts** (the QR-043 mechanism the owner
  validated on 2026-12-07): commitment hash + manifest hash before the cutoff,
  snapshot hash after it and before the beacon round. Entries only lock with
  the commitment posted; the draw is only prepared with both posts, in order
  and in time (`assertChatRecord`), each message bound at preparation to the
  bot scope, season, draw and exact text and re-checked before dispatch (S3).
- Removed: public repository publisher, RFC 3161 timestamps and receipts,
  outbox, destination pin, readable announcements, token setup UI, the
  «Transparencia y verificación» section and the old technical page.
- Kept: QR-046 (chronological seasons, strict rules, idempotent prize actions)
  and everything validated by the owner.
- Database: migrations are append-only, so the QR-045 table
  `giveaway_publication_destinations` and the column
  `giveaway_publications.evidence_json` remain (unused). No data is invented
  or rewritten.
- Rules version **3** in the manifest: `candidateDays: "3,2,2"` and the
  matching unclaimed-prize policy text; "no answer" / "period ended" can only
  be recorded once the current person's window is over; refusal and
  ineligibility at any time. Official draws require rules v3.
- Failure button appears for: publication missed (open past the cutoff without
  the posted commitment, or locked without the list before the beacon round),
  beacon unavailable after 24 h, and a scheduled opening missed while the app
  was closed (cancelled without losing tickets).

## Consequences for integrity (stated plainly)

ChatGPT's earlier review found the chat alone is **not durable public
evidence** for an official real-prize draw (Twitch chat is not an archive and
its timing cannot be re-verified later by third parties). The owner accepts
this simplification knowingly. Therefore:

- `OFFICIAL_DRAWS_ENABLED` stays **false**; the official gate now requires the
  chat record and rules v3, but the trust model itself must be re-reviewed by
  ChatGPT and accepted again by the owner before any official real-prize draw.
- The independent verifier still verifies the draw itself (seed, beacon,
  weights, QR-ALT-V1) from the verification file; what it cannot prove is
  _when_ the commitment and list were made public.

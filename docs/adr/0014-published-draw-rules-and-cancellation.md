# ADR-0014 — Draw rules in the public manifest; 24 h window; public cancellation record

- Status: Proposed (QR-007). Needs ChatGPT cross-review; it touches the official draw.
- Date: 2026-12-07
- Author: claude
- Extends: ADR-0005 v1. The draw algorithm, the HMAC derivation and the verification envelope are **unchanged**.

## Context

- ADR-0005 requires the manifest to bind the "rules/eligibility". It also requires the committed round to be retried for up to 24 h, and a failure or cancellation to be recorded publicly with the seed revealed.
- ChatGPT's review of QR-041 (C2) asked for the draw cap and the rules policy to be published immutably before any capped draw.
- The owner's decisions of 2026-12-07 must be disclosed:
  - the switches can change at any time;
  - the surplus above the cap carries over;
  - a cancelled season keeps all its tickets.

## Decision

1. **`rules` block in the manifest** (additive; the manifest schema stays `"2"`, and older manifests have no `rules`):

   ```json
   "rules": {
     "version": "1",
     "rulesHash": "<sha256 hex of the season rules text, UTF-8> | null",
     "giveawayQpPerTicket": "1000",
     "drawCap": "10" | null,
     "weight": "min(tickets,drawCap)" | "tickets",
     "carryOver": "<published policy text>",
     "earningSwitches": { "atCommit": { "qp": true, "tickets": true }, "policy": "<published policy text>" }
   }
   ```

   - The season rules text cannot be edited after creation, so `rulesHash` is stable.
   - `weight` must match `drawCap`; `committedRules` rejects any inconsistency.

2. **Frozen after commitment.**
   - The app refuses rule changes to `maxTicketsPerSeason` (`DRAW_CAP_FROZEN`) and `giveawayQpPerTicket` (`DRAW_RATE_FROZEN`) while the open season's draw is committed.
   - `lockWithSnapshot` compares both values with the **published manifest**, falling back to the audit entry for older commitments, and fails closed on any difference.
   - Anyone can check that every published snapshot weight is ≤ `drawCap`.
3. **24 h window.**
   - `finalizeDraw` refuses (`DRAW_WINDOW_EXPIRED`) after `release + 24 h`.
   - Retries inside the window are manual, using the same round and the same button. Nothing finalizes on its own, so no result is produced without the owner present.
   - The page shows the deadline.
4. **Public cancellation (`cancelDraw`).** The record is canonical JSON:

   ```json
   { "schemaVersion": "1", "kind": "QR-DRAW-V1-CANCELLED", "drawId": "…", "commitment": "…",
     "seed": "<revealed hex>", "targetRound": "…", "snapshotHash": "…" | null,
     "totalTickets": "…" | null, "reason": "beacon_unavailable" | "publication_missed" | "operator",
     "cancelledAtUnixMs": "…", "ticketPolicy": "all-tickets-move-to-next-season" }
   ```

   - **Reasons:**
     - `publication_missed`: entries are locked but the publications were not confirmed before the release.
     - `beacon_unavailable`: the draw is committed and the 24 h window has passed.
     - `operator`: any other cancellation before finalization. A written reason is required, and the ordinary «Cancelar temporada» routes here when a commitment exists.
   - **Checks before revealing:** the seed must match the commitment, and a draw with a result can never be cancelled.
   - **In the same transaction:** the season is cancelled with every ticket moving on (ADR-0011) and the record is audited (`draw.cancelled`).
   - **On the Giveaway page:** the record and a chat line are shown ready to publish, for 30 days.

## Consequences

- Rules that change the odds are public and fixed before the cutoff.
- A failed or abandoned draw leaves a verifiable public trace: SHA-256(seed) = commitment. There is no reroll.
- **Still out of scope:**
  - Independent verification of cancellation records in the public verifier (QR-006 owner, optional).
  - Timestamp checks of the publications (human review in v1).
  - QR-009 states after finalization: disqualification and prize handling.

# ADR-0015 — After the official result: reveal, prize delivery, completion

- Status: Proposed (QR-009). Needs ChatGPT cross-review.
- Date: 2026-12-07
- Author: claude
- Related: ADR-0005 (no rerolls), ADR-0008/0009 (race session), ADR-0014 (cancellation before finalization).

## Decision

1. **States**
   - `DRAW_FINALIZED → RACING`: on the first broadcast of the official (or rehearsal) race, in `markRaceStarted`.
   - `RACING → WINNER_REVEALED → PRIZE_PENDING`: when the race session releases its `winner_revealed` event. This covers a replay, a seek confirmed under QR-039, and a race reloaded after a restart.
   - **Owner fallback:** if the app closed during the race or the winner was announced without a race, the owner confirms with «El ganador ya se anunció» (native confirmation).
   - `PRIZE_PENDING → COMPLETED`: when the prize is marked `delivered` or `forfeited`.
   - Every step is idempotent and audited, and none can read or change anything but the stored result.
2. **Prize claim (`prize_claims`, migration 0008).**
   - One row per season, created at the reveal: draw id, winner user id, the prize as announced, and a deadline (reveal + 14 days, `PRIZE_CLAIM_DAYS`).
   - Status `pending → contacted → delivered | forfeited`. Triggers forbid other transitions, any change after closing, identity changes and deletion.
   - The note is private, and a reason is required to forfeit. The UI warns never to store redemption codes or personal data there.
3. **No redraw.**
   - A forfeited prize completes the season, and the official result stays as it is (ADR-0005 v1).
   - What happens to an unclaimed prize (next month, a new giveaway) is the owner's published rule. A new draw would need a new commitment.
4. **Cancellation.** A finalized draw can never be cancelled (season transition table and `cancelDraw`), so there is no ambiguity with QR-041 carry-over.
5. **Crash recovery.**
   - Finalization stays idempotent: it returns the stored result.
   - The race reloads from the stored envelope and is labelled REPLAY after its first broadcast.
   - If the reveal was not recorded because of the crash, the owner confirms it.

## Open owner questions

- The claim period: 14 days is a default, not yet a setting.
- What to do with a forfeited prize.
- Whether "contacted" needs a channel record. It is free text in the private note for now.

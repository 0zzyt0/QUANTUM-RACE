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
   - One row per season, created at the reveal: draw id, winner user id, the prize as announced, and a deadline (reveal + 7 days, owner-approved policy (current implementation still uses 14 days until updated)).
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

## Owner decisions — approved 2026-12-07

- **Claim period:** seven days from the winner reveal (replace the existing 14-day default).
- **Unclaimed prize:** the streamer decides its disposition according to the rules published for that giveaway. No automatic redraw or reassignment of the stored winner.
- **Contact:** record the date/time and communication medium used to contact the winner.

## Implementation requirements for Claude

- Update `PRIZE_CLAIM_DAYS`, UI and ES/EN wording, published rules and tests. Preserve existing claim deadlines; do not silently shorten a previously announced claim period. Coordinate legacy/demo claims explicitly if needed.
- Prevent expiry-based forfeiture before the seven-day deadline. Expiry does not automatically forfeit the prize; require an audited streamer decision and native confirmation. Any exceptional early closure requires a separately justified, published rule and must not be disguised as expiry.
- Record contact date/time and medium as structured private fields or append-only contact records, with audit history. Suggested media: Twitch whisper, Discord, email, other. These are implementation suggestions, not additional owner decisions. Do not store redemption codes or unnecessary personal contact details.
- Publish the seven-day period and unclaimed-prize policy before the draw, in coordination with QR-007. Any future giveaway using the unclaimed prize requires its own new commitment; no rerolls.
- Test deadline boundaries, early expiry refusal, contact recording, restart/retry, migration and preservation of old deadlines, older pending prizes and immutable results. Address the remaining R1–R4 findings in the cross-review.

Owner policy approved; implementation, CI and cross-review pending. No official giveaway authorization or merge to develop/main.

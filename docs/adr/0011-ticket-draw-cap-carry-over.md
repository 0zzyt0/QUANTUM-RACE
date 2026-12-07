# ADR-0011 — The season ticket cap is a draw cap; the surplus carries over

- Status: Proposed (QR-041), owner decision of 2026-12-07; needs ChatGPT cross-review and owner approval before any official draw uses a cap
- Date: 2026-12-07
- Author: claude

## Context

`tickets.maxTicketsPerSeason` used to be an **earning** limit:

- `!reclamar` refused to go above it;
- the QUIZ! podium trimmed its prize;
- community rewards (Heads or Tails) failed. A single capped winner made the whole coin round roll back and get cancelled (review finding F3).

The owner decided on 2026-12-07:

> Tickets won are always delivered in full, even above the cap. The cap is subtracted for the draw, so the viewer keeps the surplus for the next month. Applies to all ticket sources. No cap for now.

## Decision

1. **Always deliver.** Redemption, QUIZ! podium, community/coin rewards and manual adjustments never refuse or trim because of `maxTicketsPerSeason`.
   - The earning switches (QR-033) still apply.
   - The separate loyalty-bonus cap (`loyaltyBonus.maxBonusTicketsPerSeason`, a paid-advantage limit, ADR-0002) is unchanged.
2. **Draw weight.** At lock (`lockWithSnapshot`), each participant's weight is `min(tickets, cap)`.
   - The cap comes from the rules in force at lock time and is recorded in the `draw.snapshot_captured` audit entry (`drawCap`).
   - The public snapshot therefore lists the weights that count. ADR-0005 and the independent verifier are unchanged: they verify the published weights.
3. **Carry-over.** `openSeasonWithCarryOver` opens a season and, in the same transaction, credits the previous **locked** season's surplus (`tickets − weight that counted`):
   - source: new ticket source `carry_over`;
   - event id: `carry:<fromSeason>:<user>`, so it is idempotent;
   - audited as `season.carry_over`;
   - it is not an earning, so it is allowed with the tickets switch OFF;
   - what counted is read from the previous draw's snapshot entries, or, if that season was locked without a draw, from the cap of the rules in force when it closed.
4. **Cancelled seasons carry nothing.** The owner can change this later.
5. **Probabilities.** Standings, the dashboard, `!chance` (later) and race previews use the tickets that count (`drawTickets`).
6. **Default.** `null` (no cap). With no cap nothing changes in practice: every ticket counts in its own month.

## Consequences

- No viewer ever loses tickets they won, and one capped winner can no longer cancel a coin round for everyone (closes F3).
- A whale is limited to the cap per draw. The surplus is not lost; it gives them a head start next month.
- The official rules must explain the cap and the carry-over before a real-prize season uses a cap.
- Changing the cap during an open season changes its odds. It goes through the QR-031 trusted before → after confirmation, like any rule change.
- This touches the draw snapshot, a critical component: cross-review and owner approval are required before an official draw with a cap.

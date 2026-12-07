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
4. **Cancelled seasons preserve all tickets.** Owner approval 2026-12-07; implementation pending (see final addendum).
5. **Probabilities.** Standings, the dashboard, `!chance` (later) and race previews use the tickets that count (`drawTickets`).
6. **Default.** `null` (no cap). With no cap nothing changes in practice: every ticket counts in its own month.

## Consequences

- No viewer ever loses tickets they won, and one capped winner can no longer cancel a coin round for everyone (closes F3).
- A whale is limited to the cap per draw. The surplus is not lost; it gives them a head start next month.
- The official rules must explain the cap and the carry-over before a real-prize season uses a cap.
- Changing the cap during an open season changes its odds. It goes through the QR-031 trusted before → after confirmation, like any rule change.
- This touches the draw snapshot, a critical component: cross-review and owner approval are required before an official draw with a cap.

## Addendum — ChatGPT cross-review C1–C4 (2026-12-07)

These points replace the parts of the Decision above that they contradict.

- **C1, C2: the cap is fixed at the commitment.**
  - `precommitDraw` records the cap in force in its `draw.precommitted` audit entry (`drawCap`).
  - Once the open season's draw is committed, any rule change that alters `maxTicketsPerSeason` is refused (`RULES_FROZEN` / `DRAW_CAP_FROZEN`). No confirmation can override this.
  - `lockWithSnapshot` fails closed (`INTEGRITY_ERROR`) if the cap in force at lock differs from the committed one, for example after a write that bypassed the services.
  - Commitments made before this change carry no `drawCap` and are not checked.
  - The cap is **not yet part of the public manifest**. Publishing it (or a rules hash) is for QR-007; the HMAC algorithm is unchanged.
  - Until then the cap stays `null`. An official capped draw needs owner approval plus external publication of the cap.
- **C3: snapshotted standings.** For a season with a draw snapshot, standings, `!chance` and previews use the snapshot weights, not the current rules. A mismatch between balances and snapshot entries fails closed.
- **C4: carry-over policy.**
  - Only the **immediate predecessor** can carry over: the latest season by opening date that was ever opened, excluding `DRAFT`.
  - The target season must be `OPEN`.
  - A `CANCELLED` predecessor passes on **all** its tickets (owner decision, implemented; see the last section).
  - A predecessor still open is refused. The database allows only one `OPEN` season, so this is a defensive check.
  - The predecessor's balances must reconcile with its ledger.
  - A locked predecessor must have a draw snapshot (a bare `lockEntries` lock is refused), and every holder must have exactly one matching entry with `0 < weight ≤ tickets`.
  - There is **no recomputation from today's rules**. This replaces "or, if that season was locked without a draw, from the cap of the rules in force when it closed": `getActiveConfig` does not return historical versions.

## Owner decision — cancelled seasons (2026-12-07)

The owner explicitly approved preserving **all tickets** when a season is
cancelled. This supersedes the earlier cancellation policy, not the normal
completed-draw cap policy. Implementation and cross-review are pending.

For Claude (QR-041, coordinated with QR-009):

- When a season is cancelled without a completed draw, transfer each viewer's
  entire reconciled ticket balance to the next season, including any surplus
  carried from earlier seasons. Do not apply a draw cap to this transfer.
- Preserve the original ledger and cancellation audit. Use atomic, idempotent
  carry-over with source-season and viewer identity; never duplicate a transfer
  already applied. Carry-over is not new earning and works with switches OFF.
- Keep the immediate-predecessor rule and prevent skipped or out-of-order
  seasons from losing or duplicating balances. Test consecutive cancellations,
  cancellation before and after snapshot, restart/retry, and no open successor.
- If a result has already been finalized or a prize awarded, do not treat it as
  an ordinary cancelled draw; coordinate the state transition with QR-009 and
  prevent double participation. Escalate ambiguous existing partial transfers.
- Normal completed draws still carry only surplus above the applicable cap.
  The cap remains null until QR-007 and the required review/publication.

No authorization for official giveaways is implied by this policy decision.

### Implementation (claude, 2026-12-07)

- **Who carries what.** `carryOverInto` treats the immediate predecessor as follows:
  - A drawn predecessor (locked or later) owes only its surplus above the cap, read from the snapshot.
  - A `CANCELLED` predecessor owes **every** reconciled ticket, without any cap, including tickets it had itself received as carry-over.
  - Amounts already carried from that predecessor (same `reference = season:<id>`) are subtracted. A top-up uses the deterministic id `carry:<prev>:<user>:all`.
  - If more was carried than is owed, or an id collides, the carry fails closed (`INTEGRITY_ERROR`).
- **Which seasons count.** "Ever opened" means not `DRAFT`. For a `CANCELLED` season it also needs a `season.open` audit entry, so a draft cancelled without opening never hides the real predecessor.
- **Cancellation (`cancelSeasonKeepingTickets`, used by the app).** The cancellation is atomic:
  - With no later opened season, the tickets move when the next season opens.
  - If the immediate successor is `OPEN`, the tickets move into it at once, topping up any surplus already carried. This covers a drawn season abandoned after the next month opened.
  - If a later season has already closed its entries, the cancellation is **refused**. The owner resolves it by hand, because frozen balances cannot receive tickets.
- **Finalized draws.** `DRAW_FINALIZED` and later states cannot be cancelled (season transition table), so a finalized result is never treated as an ordinary cancellation. Prize states stay with QR-009.
- Carry-over is not earning: it works with the switches OFF.
- **Tests** (`tests/integration/ticket-cap.test.ts`):
  - cancellation with switches OFF and no successor (29 of 29 tickets carried, retry adds 0);
  - cancellation after snapshot with the successor open (15 + 10 = 25);
  - cancellation refused after the successor locked;
  - chain Feb drawn → Mar cancelled → Apr cancelled → May, with a cancelled draft in between (18 tickets arrive intact).

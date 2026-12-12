# ADR-0021 — Independent wallet giveaways

The owner confirmed DEMO prize delivery and reserve handoff on 2026-12-12 and required independent games, ticket-only participation throughout the entry period and cancellation of an active giveaway. This decision extends ADR-0020. It does not activate a wallet or authorize an official draw.

## Entry and settlement

- On a wallet profile, a viewer reserves available tickets explicitly. There is no QP debit and no automatic purchase when funds are insufficient. Converting QP into tickets remains a separate action. A game reward goes to the wallet without changing a reservation.
- The entry interval starts at opening and ends immediately before the published cutoff. Reservation and withdrawal use the same interval. Eligibility, audited viewer blocks and replay protection remain in force. A blocked viewer can still withdraw before cutoff.
- Pausing ticket earnings or the launch cannot close entries. The old mass pause and refund control is unavailable for new changes. An operator can still resume an existing pause left by an earlier build.
- The owner can cancel a scheduled, open, locked or committed draw, including while awaiting drand. Cancellation records a reason, preserves the audit trail and returns all outstanding wallet reservations exactly once. A replacement needs new entries. Only the counted weight is consumed on finalization, with excess returned under the committed rules. An already stored result and the ensuing prize chain remain immutable.
- Older commitments retain their own published rules. No historical ledger, snapshot, result or chat text is rewritten.

## Independence

The Electron process validates actions in its serial queue. Waiting for native giveaway decisions and signed beacon retrieval happens outside the queue so chat, game timers and votes can proceed. A pending cancellation decision takes precedence over committing the result. The application rechecks the database, target and applicable Twitch context inside the queue before writing. A late beacon cannot revive a cancelled draw.

The official presentation and recreational races share a display. An active race has priority. The draw remains available to retry within the original time limit if a race takes the display while the beacon is in flight. No game is stopped or settled by cancelling a draw.

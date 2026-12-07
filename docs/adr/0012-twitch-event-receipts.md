# ADR-0012 — Durable Twitch event receipts and the live EventSub feed

- Status: Proposed (QR-036), pending ChatGPT review; not yet tested against real Twitch
- Date: 2026-12-07
- Author: claude

## Context

QR-011 (ChatGPT) built a careful EventSub protocol layer:

- strict payload validation;
- a pinned reconnect host;
- session and channel binding;
- an in-memory replay filter.

It was deliberately not wired to the economy. The handoff required, before any automatic reward:

- atomic receipts;
- persistent duplicate detection across restarts;
- verified ids and channel binding;
- no duplicate gift rewards;
- no catch-up after gaps.

The QR-033 review also found that a subscription seen while QP earning was OFF would pay if Twitch delivered it again after the switch went ON (F1).

## Decision

1. **Table `twitch_event_receipts`** (migration 0007):
   - columns: `message_id` (primary key), event type, Twitch user id, outcome (`applied` | `paused` | `ignored`), sent and received times;
   - triggers make it append-only, refuse `INSERT OR REPLACE` and validate the outcome and integer times.
2. **`processTwitchNotice`** handles one notice in **one transaction**: receipt plus effect.
   - A message id with a receipt is never processed again, also after a restart.
   - Effects:
     - stream online/offline: state only;
     - own subscription: loyalty bonus;
     - received gift subscription: nothing for the recipient;
     - subscription end: status;
     - gift: bonus to the gifter; anonymous gifts are never attributed.
   - Viewers are upserted by their **Twitch user id**. The SDK normaliser now also keeps login and display name, which are needed to create a viewer.
   - Events that arrive while QP earning is OFF get a `paused` receipt, so they can never pay later (closes F1).
   - Only the production database receives real events. A demo database never does: those events are simply not observed.
   - Chat messages have no effect yet (commands are QR-012) and are not stored.
3. **`TwitchEventFeed`** runs one broadcaster EventSub WebSocket, using the QR-011 SDK unchanged in behaviour.
   - It runs only while the broadcaster account is connected **and** the real database is open. Any change of account or mode tears it down.
   - Notices are applied through the main serial queue, the same one IPC uses.
   - A lost connection is a gap:
     - nothing is replayed or rewarded later;
     - the stream state becomes "unknown" until the next event;
     - after a revocation the feed stops until the account changes.
   - Its state feeds the header (QR-037). OAuth alone is never shown as proof of events or of a live stream.
4. The bot's chat connection is added with the chat commands (QR-012), and presence with QR-013.

## Consequences

- At-most-once economic effect per Twitch message id, durable and auditable.
- Events missed during a gap are lost by design (Twitch does not replay them). This matches the spec: no retrospective rewards for unobserved periods.
- Receipts grow by one row per economic event; chat is not stored.
- **Real-Twitch validation is still required** (owner): a real subscription or gift, a reconnect, a token expiry and a revocation.

## Addendum — ChatGPT cross-review E1–E5 (2026-12-07)

- **E1 Event time.**
  - Every effect is judged at `eventAt = min(sentAt, receivedAt)`, for rules, switches and the ledger timestamp alike.
  - The earning switches are rebuilt from the audited `earning.control_changed` history (`earningEnabledAt`, and `earningEnabledThroughout` for presence intervals).
  - An event sent while OFF never pays, even if it is delivered or processed after the switch is back ON. Its receipt is `paused`, a zero-award receipt.
  - There is no catch-up for unknown intervals.
- **E2 Ordering.**
  - Subscription status and viewer names are only overwritten by an event at least as recent as the stored one (`updatedAt <= eventAt`). An older end can no longer clear a newer subscription, and vice versa.
  - Stream state is updated by event time, and only after the receipt succeeded.
  - Distinct message ids are distinct purchases; only identical ids are duplicates.
- **E3 Fencing.**
  - Each notice captures the open database instance, the account/channel context key and the feed generation on arrival.
  - These are re-checked inside the serial queue, immediately before the write.
  - Teardown bumps the generation synchronously. A disconnect, re-bind or production → demo → production switch therefore drops stale work, even before the next tick.
- **E4 Status.**
  - Authorization retries are driven by a session generation; the token is not part of any public status.
  - `processed` counts only production effects.
  - The initial live state is reconciled with Get Streams. Presence never credits time before that.
- **E5 Subscriptions and rollback.**
  - The feed creates exactly one subscription per event type and channel on its own socket.
  - EventSub may still redeliver; identical message ids are handled by the receipts.
  - A failure inside the transaction rolls back the receipt and every write, so a retry applies once.
  - Retention: receipts keep only the Twitch user id, needed for at-most-once. Retention and deletion policy is QR-009 / privacy work.

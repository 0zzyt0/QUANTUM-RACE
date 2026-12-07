# ADR-0013 — Chat bot commands and estimated presence

- Status: Proposed (QR-012, QR-013); ChatGPT accepted the claims on 2026-12-07; real-Twitch owner test pending
- Date: 2026-12-07
- Author: claude

## Context

- The spec (§8, §12) asks for chat commands and presence-based rewards.
- Twitch offers no per-viewer watch time.
- The economy must stay safe while the owner tests with real Twitch accounts:
  - broadcaster 0zzyt0;
  - bot 0zzy_bot (QR-040, bound by permanent Twitch user id).

## Decision

1. **Chat bot (QR-012).**
   - The bot account's EventSub WebSocket receives `channel.chat.message` and goes through the same feed, fencing and serial queue as ADR-0012.
   - Commands come from `packages/chat-commands`: parsing, ES/EN aliases, per-viewer cooldowns and an outbound queue.
   - Replies are sent with Helix Send Chat Message.
   - On a 429 the queue backs off and the message is re-queued, not lost.
   - The bot ignores its own messages.
   - Commands work only on the **real** database.
   - `!reclamar` uses `chat:<messageId>`, so a redelivered message never redeems twice.
   - Replies never reveal private data. Probabilities use draw weights (ADR-0011).
   - Heads or Tails votes are silent and recorded server-side from the Twitch user id. The first vote counts; the renderer never creates production votes.
2. **Presence (QR-013).**
   - Every few seconds the app takes a Get Chatters snapshot plus the live state.
   - Time is cut into clock-aligned intervals (the configured reward interval).
   - A viewer earns an interval only if listed at **both** ends while the stream was live at both. The bot and the broadcaster are excluded.
   - A failed snapshot is a gap: no catch-up, no interpolation.
   - Each interval is recorded once per viewer (`presence:<bucketStart>:<twitchUserId>`). It goes through the normal reward rules and the QP switch for the **whole** interval (`earningEnabledThroughout`). While OFF, the interval is recorded with 0 QP.
   - The metric is labelled **estimated eligible presence**, never watch time.
3. **Gates.** Economic chat commands and presence credits stay gated by the earning switches, which are **OFF by default on the real database**. The owner turns them on only after reviewing these changes.

## Consequences

- Silent viewers can earn without chatting, as far as Twitch's chatter list shows them.
- The chatter list can lag or miss viewers, which is why it is an estimate.
- Bot and broadcaster tokens need the scopes for chat read/write and chatters. Missing scopes show in the header status.
- Real-Twitch owner tests are still required: bot replies, `!reclamar` with the switches, a real coin vote and the presence row.

## Addendum — ChatGPT second cross-review B1–B3, P1, V1 (2026-12-07)

- **B1: durable chat receipts.**
  - `!reclamar` and coin votes store one receipt per chat message: key `chat:<messageId>` in `twitch_event_receipts`, outcome `applied`, `paused` or `ignored`.
  - The receipt is written in the same transaction as any effect. A redelivery, restart or later retry finds it and does nothing.
  - A refusal (paused, not enough QP, no season, limit) can therefore never turn into a redemption later.
  - Commands are judged at the time Twitch says the message was sent (`min(sentAt, received)`), the same as EventSub notices.
  - Unexpected internal errors roll back and record nothing.
- **B2: strict counts.**
  - `parseCommand` reports `arg: none | count | invalid`.
  - `!reclamar` alone redeems 1.
  - A count must be a plain integer from 1 to 100. Malformed, zero, negative, excessive or ambiguous counts (a second number) get an explanatory reply and debit nothing. Trailing emotes are allowed.
- **B3: scoped replies.**
  - Every reply and announcement carries the scope it was made for: the open real-database instance plus the bot account.
  - A reply is dropped if the scope changed while the command ran, while queued, or before a 429 retry.
  - The queue is cleared on disconnect and on every database switch.
- **P1: presence samples.**
  - Samples record the interval length and the scope, and are fenced before and after every Twitch call.
  - A sample is void after an account change, a database change (a mode round-trip opens a new instance) or an interval change.
  - A sample taken more than 60 s after its boundary is a gap. This covers a late first sample and a slow API.
  - Only two adjacent, aligned samples of the same length and scope pay.
  - `awardPresenceBucket` also refuses intervals that are not exactly one aligned interval of the rules in force. It never pays an interval overlapping one already recorded for that viewer, whatever its boundaries.
- **V1: coin votes.**
  - Rounds record `opensAt`. A vote counts only if its message was **sent** inside `[opensAt, closesAt)` and the round is still open.
  - An old message replayed into a new round is blocked by its receipt and by the window.
  - A message sent in time but processed after the close and before settlement still counts. The first vote per viewer counts, and payout happens once.
  - Rounds stored by older builds have no `opensAt` and accept no votes.

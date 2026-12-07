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

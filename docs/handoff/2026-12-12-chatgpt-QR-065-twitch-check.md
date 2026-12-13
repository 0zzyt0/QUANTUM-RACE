# QR-065 — Twitch chat acceptance and channel recovery

Patch [2d67bb8](https://github.com/0zzyt0/QUANTUM-RACE/commit/2d67bb8b51aef7e6b200e5dc1dce79935969d795) for [draft PR #76](https://github.com/0zzyt0/QUANTUM-RACE/pull/76).

## Owner evidence

The owner showed both OAuth roles validated and both EventSub connections active in production with the stream offline. The owner confirmed a successful `!qp` balance reply and reported successful commands from viewers. This validates chat on the installed version. The screenshot does not establish a build hash. We have no live evidence for a new subscription, gift or recovery from a network interruption. No credentials, balances or viewer identifiers are needed.

## Changes and checks

- Desktop main `twitch-feed.ts` and `index.ts` bind the feeds to the database instance and both relevant authorization generations. A network gap invalidates the stream snapshot. On reconnect the broadcaster checks Helix again. Earlier promises and old stream retries cannot replace the refreshed state. A directed transfer without a gap keeps its current state.
- Twitch SDK `eventsub.ts` and `eventsub-connection.ts` retain the first connection gap number for replay filtering. A matching redelivery of a failed subscription write can still use the original arrival time. `helix-read.ts` requires either an empty stream list or a live record for the requested channel. Failure leaves stream status unknown and breaks the presence sampling interval.
- The existing `twitch.info` response, shared IPC type, Twitch settings page and ES/EN locales expose only aggregate channel counters. They reset when the feed is rebuilt and survive automatic reconnects within that feed. Existing bot totals can cover a longer period. New subscription events include gift recipients. Each gift bundle is counted once. Paused events overlap the event categories. None of these counters represents a QP payout.
- Four simulated recovery cases failed before their respective fixes. All 50 focused cases passed in the two EventSub SDK suites and the Twitch events and presence integration suites. Mocked React/IPC checks passed in both languages for read-only access, the live indicator, gap warnings and DEMO visibility. Independent static review cleared the recovery and diagnostic changes after the failed stream retry regression was addressed. See PR #76 for full CI and Windows build evidence.

## Next live check

When a subscription or gift occurs naturally, compare the change in Settings and Connections → Twitch → Channel diagnostics with Subscription Rewards history. A gift bundle and individual recipients are separate notices. If a network interruption occurs, check the gap indicator and compare the refreshed stream state with Twitch. No purchase, deliberate outage, change to earnings or new public chat message is required. Missed events are not reconstructed. The permanent wallet still requires separate production approval.

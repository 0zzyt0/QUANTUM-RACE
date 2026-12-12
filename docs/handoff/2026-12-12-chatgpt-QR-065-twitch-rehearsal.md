# QR-065 — Offline Twitch wallet rehearsal

Patch `c31e405` for [draft PR #76](https://github.com/0zzyt0/QUANTUM-RACE/pull/76). The previous Windows build was `9fd0a85` (CI #387). The owner reported that build worked. This patch keeps the permanent wallet and the subscription simulator in DEMO.

## How to reproduce

1. Use a disposable DEMO profile with permanent QP and earnings enabled, the default gift table and 1,000 QP per ticket. Choose a test viewer with zero balances.
2. In Subscription Rewards select that viewer, check the duplicate-delivery option and simulate five gifted subscriptions. Expect one award of 1,200 QP and five recipient subscriptions. Recipients receive no purchase bonus. An anonymous purchase earns no points.
3. In Settings and Connections → Commands select the same viewer. Use the saved aliases. With the defaults, `!qp` shows 1,200 QP. Send `!reclamar 1` and check for 200 QP and one available ticket. The viewer has no automatic entry.
4. Open a wallet giveaway and send `!participar 1`. Verify `!tickets`, `!chance` and `!ranking`. Use `!retirar 1` before cutoff and check the available balance. Repeating an actual chat command creates a new request. Only redelivery of the same message ID counts as a duplicate.

## Implementation and evidence

- Desktop main `sub-rewards.ts` and `twitch-events.ts` construct synthetic subscription notices locally and use the same atomic receipt, history and QP operations as broadcaster notifications. The main process validates viewer identity and generates fresh numeric IDs for new profiles. A bundle rolls back if any recipient fails. Real notifications cannot enter the DEMO handler via the live feed.
- The subscription and command panels, IPC contract, alias list and ES/EN locales expose the isolated flow. Desktop `chat.ts` rejects delayed reservations across pauses. Commands refused for clock skew cannot apply later on replay.
- The Twitch SDK and desktop feed retain socket arrival time during registration, queuing and matching broadcaster redelivery. A failed atomic write can be retried if Twitch redelivers the same normalized event with the same ID and timestamp in the same inbox. Success, changed payloads and in-flight duplicates stay filtered. No missed-event reconstruction, automated resend or chat replay was added.
- Linux `pnpm check` passed 657 tests across 59 files, one optional private quiz bank test skipped. Thirteen new tests cover the wallet flow, broadcaster rollback, registration buffering and retry timing in `twitch-wallet.test.ts`, `twitch-events.test.ts` and both EventSub SDK suites. Desktop build and bundle inspection passed.
- A separate local React smoke check used jsdom with mocked IPC. Both languages passed viewer selection, gift redelivery, custom alias, reply and production-mode hiding checks. Independent review found no remaining offline blockers. See the draft PR for CI and Windows package evidence.

## Remaining work

Run the new Windows build interactively. A controlled live test of account binding, bot replies, actual subscription events, disconnects and reconnects remains pending. No real messages, credentials, purchases or viewer data were used. No production wallet activation, production migration or merge was performed.

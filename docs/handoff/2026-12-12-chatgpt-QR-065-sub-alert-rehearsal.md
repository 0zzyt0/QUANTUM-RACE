# QR-065 — Subscription history and OBS alert rehearsal

Patch [65f989c](https://github.com/0zzyt0/QUANTUM-RACE/commit/65f989cf82716c6656dbd6e2440509ac2eac3cb2) for [draft PR #76](https://github.com/0zzyt0/QUANTUM-RACE/pull/76), following the [Twitch diagnostics build](2026-12-12-chatgpt-QR-065-twitch-check.md) in CI #389.

## Reproduce locally

Run `pnpm exec vitest run tests/integration/twitch-events.test.ts tests/integration/overlay-server.test.ts tests/integration/sub-alerts.test.ts tests/integration/audio-sub-alerts.test.ts tests/integration/twitch-wallet.test.ts tests/integration/sub-rewards.test.ts`. All 64 tests passed locally. The two changed test files also passed their 10 QR-065 cases with the synthetic wall time pinned for the monthly summary. See the draft PR for the full check and Windows CI evidence.

## Results

The Twitch event test uses fake sockets, the real parser and an in-memory SQLite fixture. A failed receipt rolled back the gift and the viewer record. After reconnect, a matching delivery and a duplicate led to one award of 1,200 loyalty QP. A shared renewal added 500. A subscription sent while QP was off, a gift recipient and an anonymous purchase earned zero. The monthly total was 1,700. Five committed notices yielded four alert cards and four scheduled audio cues. No anonymous purchaser or gift recipient appeared on the cards. Repeating the gift with a fresh inbox yielded no extra award or card.

Two regressions failed before the patch. In `packages/overlay-server/src/server.ts` the real loopback socket now uses the same presentation clock for subalert pongs and snapshots. A key for a different source still receives HTTP 403. In `packages/overlay-server/src/sub-alerts.ts` a synthetic count of 10,000 no longer blanks the following card. This is the existing SDK validation ceiling, not a claim about purchasable bundles. The hub rejects 10,001. Rendering remains capped at 20 ships.

Independent static review found no remaining blockers for these changes. No change to reward rules, authorization, ticket accounting or production activation.

## Owner acceptance

On 2026-12-12 the owner confirmed all three live checks on the installed application.

- Real Twitch subscriptions arrived.
- Subscription alerts appeared in OBS Studio.
- The connection recovered after an interruption.

This is owner-reported functional acceptance. The exact installed build, breakdown by event type and recovery timing were not specified. The simulated gift and QP figures above remain test data. CI #390 on a42df79 passed 666 tests in Linux and Windows with one optional skip per platform.

The remaining [Windows DEMO rehearsal](2026-12-12-chatgpt-QR-065-wallet-review.md#remaining-work) covers redemption, reservation, pause, refund, restart and a capped draw. Any production transition requires a separate review and explicit approval at a safe season boundary.

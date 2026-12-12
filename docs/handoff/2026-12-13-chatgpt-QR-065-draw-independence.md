# QR-065 — Independent wallet giveaways

[Patch e49ffcc](https://github.com/0zzyt0/QUANTUM-RACE/commit/e49ffcc75c5aad0cb11c45a475b215d3730a9cf3) for [draft PR #76](https://github.com/0zzyt0/QUANTUM-RACE/pull/76). The owner confirmed DEMO prize delivery and reserve handoff on 2026-12-12. This supersedes that pending item in the previous review.

## Behaviour and implementation

- [ADR-0021](../adr/0021-independent-wallet-giveaways.md) and [viewer rules](../giveaway-limitations.md) cover the wallet policy. New reservations transfer tickets already held, even with earning or launch paused. The chat and ticket engine keep viewer eligibility, reserve limits, replay protection, release and cutoff checks. There is no automatic conversion from QP. The viewer can still choose a separate redemption.
- The giveaway dashboard shows the configured entry and withdrawal commands. The old mass refund and pause action is removed from IPC and the UI. A pre-existing pause can still be resumed. The Tickets tab also supports cancellation after commitment.
- Main-process handlers, IPC schemas and the draw scheduler release the serial queue during native giveaway decisions and network waits, then revalidate the target. An accepted cancellation wins over a late beacon. A dismissed cancellation leaves the request running. The shared display gives an ongoing race priority. A retry uses the original commitment and cutoff.
- The stored result is final. Cancellation through any active stage uses the existing audited cancellation path. Wallet reservations return once, with no entry in a replacement. Earlier commitments and profiles without the opt-in migration retain their original accounting.

## Verification

Seven targeted suites passed 113 tests. These cover live-profile accounting with synthetic inputs, entry at opening and just before cutoff, rejection at cutoff, insufficient tickets despite available QP, blocked users, late beacon delivery, launch retry and game progress. Tests cancel during a quiz question, a recreational race and a coin vote. Both dialog decisions allow chat and quiz jobs to run. The review findings and re-review are in WORK_LOG.md.

Local pnpm check passed 696 tests with one optional quiz bank check skipped. The production desktop build and main-bundle check passed. A mocked React/jsdom interaction in both languages checked the disabled launch while racing, custom aliases, cancellation payload during a pending launch, and the archive option after cancellation.

## Limits and next step

No user database, real viewer message, winner or live OBS session was used. The production launch switch remains off. Test the Windows build in DEMO with a few wallet tickets and a game in progress. Reserve a subset, cancel the draw, then compare the wallet and QP before any game payout. The game should finish and pay independently. No production migration is part of this test.

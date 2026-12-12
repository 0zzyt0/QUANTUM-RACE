# QR-065 — Wallet giveaway readiness and prize rehearsal

[Patch c11b395](https://github.com/0zzyt0/QUANTUM-RACE/commit/c11b395f992f3996780b22e4eb7011c5300cc143) for [draft PR #76](https://github.com/0zzyt0/QUANTUM-RACE/pull/76). Follows [the production wallet](2026-12-12-chatgpt-QR-065-production-wallet.md) and [the owner's publication and prize policy](../adr/0018-owner-simplification-chat-publication-and-claim-windows.md).

## What changed

- The main process reports whether the entry list has been prepared, whether the recorded chat messages and channel match, and whether the release window is open. Pending approval, pause and expiration keep launch disabled. This check is read-only and never requests a beacon.
- The monthly giveaway page warns before preparation in production. Real chat posts and reservations remain possible. The launch button remains disabled while official authorization is pending. The Spanish and English labels distinguish a prepared list from a launchable draw.
- Main-process handlers and IPC schemas bind sensitive controls to the displayed profile and existing season's opening time. The Tickets tab follows the same cutoff and publication rules as the dashboard for simple draws. A pause is checked before and after the beacon request.
- Prize delivery now honors the committed three, two and two day windows in DEMO wallet rehearsals as well as production wallet draws. A late handoff still starts a full turn. No change to weights, selection, the official gate or earlier published commitments.

## Verification

The four integration suites passed 77 cases. The new cases in `tests/integration/simple-giveaway.test.ts` exercise stale targets, alternate close, channel mismatch, timing, pause during fetch, a single stored result, race replay, handoff through both reserves and idempotent delivery. The initial DEMO regression and the UI harness findings are recorded in WORK_LOG.md. Independent static review cleared the patches. A separate React/jsdom interaction with mocked IPC passed for both languages.

A recorded Quicknet round and synthetic participants exercised the existing isolated test seam. The default production call refused before fetching the beacon. No real Twitch message, winner, prize or stream was involved.

## Remaining checks

Use DEMO for a full interactive rehearsal. The [owner subsequently validated the wallet](2026-12-12-chatgpt-QR-065-draw-trust.md) on 2026-12-12. Keep official draws disabled pending the outstanding reviews and explicit approval under ADR-0018. Twitch chat is the selected publication channel. Its historical timing cannot be independently established from the local message records alone.

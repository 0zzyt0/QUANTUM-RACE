# QR-065 — Prize delivery and official draw trust review

[Patch 6944c99](https://github.com/0zzyt0/QUANTUM-RACE/commit/6944c9981ef40a39a3c5654589ace07b87ae0a81) for [draft PR #76](https://github.com/0zzyt0/QUANTUM-RACE/pull/76). The owner confirmed the installed wallet on 2026-12-12. This supersedes pending acceptance in the earlier handoffs. The specific build, activation time and transaction history were not reported.

## Scope of the review

Under ADR-0018, ADR-0019 and ADR-0020, an official result would rely on the operator's machine and the bot's Twitch messages. The app checks the stored commitment, manifest and frozen list against the recorded messages, channel, ordering and deadlines. It requires the committed rules version and checks the signed beacon for the chosen round before computing a result. The race presents the stored result. The default production gate remains **off**. A prepared list does not authorize launch.

**Verdict.** Suitable for continued DEMO rehearsal. No independent proof of publication or roster completeness is available. The bot's message references and local clock do not establish that the announcements were visible at the claimed time. Local records and the hash chain cannot rule out deletion, rollback or abandonment by someone controlling the PC. A valid beacon signature cannot resolve these limitations. Recording a timely answer later relies on the operator's private evidence. No external verifier or timestamp was added.

Confirming wallet functionality does not accept those limitations for a real prize. The owner should review the [Spanish rules and disclosure](../giveaway-limitations.md), including the effect of subscription and gift QP on ticket availability. A decision to enable official draws requires separate explicit authorization. Until then, rehearse only in DEMO. Opening a production giveaway can still publish messages and accept reservations.

## Changes

- Desktop main process, `draw-guards.ts` and `index.ts` — bind both launch paths to the same open database and broadcaster authorization across confirmation and beacon retrieval. Reconnecting even the same channel invalidates that attempt. Retry uses the existing commitment.
- `PrizeDelivery.tsx` and `shared/prize-time.ts` — use the giveaway timezone, display the valid window and support explicit UTC during repeated hours. Entering a previous answer requires a note. Unparseable, ambiguous, future and out-of-turn responses do not turn into a claim at the current time.
- Shared IPC, native confirmations and both locales — check the requested action, turn, revision and target, then show the person, rank and relevant time, contact method or reason. Evidence stays private. The giveaway engine shares its existing operation digest with the read-only replay check. The transaction still repeats its checks on write.
- No changes to ledger values, draw selection, historical manifests or canonical bot posts.

## Verification

The five focused suites initially passed 84 cases. Independent static review exposed a date boundary and a changed response to exact IPC retries. Both fixes passed re-review. Regression coverage in `draw-guards.test.ts` and both simple giveaway integration suites includes Madrid daylight transitions, a half-hour overlap, extreme dates, stale turns, private evidence, conflicting retries and a session or database replacement during beacon retrieval. React/jsdom with mocked IPC passed in Spanish and English, including UTC correction and the reserve's exact response second.

Local `pnpm check` passed with 688 tests and one optional skip. The production desktop build and main-bundle check passed.

## Next check

In a Windows DEMO rehearsal, open the podium, record contact, then record a response inside the current turn. Verify the native dialog shows the correct person and time. Cancelling must preserve the turn. Confirming should stop the clock and leave delivery pending. This review used synthetic data and a recorded beacon. No live chat post, prize or real winner was involved.

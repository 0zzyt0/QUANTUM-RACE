# QR-065 — Production wallet transition

[Implementation bd241c8](https://github.com/0zzyt0/QUANTUM-RACE/commit/bd241c8de35ef1e75433ab1fd8986f80a6ad6fca) for [draft PR #76](https://github.com/0zzyt0/QUANTUM-RACE/pull/76). See [ADR-0020](../adr/0020-production-wallet.md) and the [owner approval](2026-12-12-chatgpt-QR-065-wallet-review.md#owner-approval-and-production-readiness).

## Changes

- Desktop main process and shared IPC handle preflight, confirmation and backup. A new Settings panel shows the price, season and recipient counts, outstanding tickets and the backup filename. UI text is available in Spanish and English.
- Database migration 0025 adds guards and allows verified production quiz payouts. Wallet recovery, ticket, giveaway lifecycle and prize delivery modules support the new production rules. Existing commits, QP balances, winning weights and prize records stay intact.
- Chat, manual wallet actions, the quiz and coin rewards use the active profile. Older unpaid quizzes remain reachable in the admin panel after the OBS timeout. Legacy drafts can be cancelled explicitly from Tickets.

## Local acceptance

1. Close the older app. Use a single instance of the reviewed Windows build with the intended production profile. Check the existing balances before opening Settings → General and rules → Permanent wallet.
2. Run the balance and giveaway check. Resolve pending drafts, draws, coin games or unpaid quizzes through their usual controls. A draft can be found under Monthly giveaway → Tickets. A stale plan needs a fresh check. Do not edit the database to bypass a refusal.
3. Review the counts and price. Subscription and gift QP become redeemable, which can increase prize odds. Confirm only when the rules suit the channel. The native dialog defaults to cancellation. The app creates a verified pre-wallet backup and rehearses on a copy before switching.
4. Keep the backup. Verify the activation audit record, combined QP, free ticket totals and unchanged earning switches after restart. A redemption adds available tickets. Entry and release are separate viewer actions. The default commands are `!tickets`, `!reclamar 1`, `!participar 1` and `!retirar 1`. A paid redemption spends QP. No public test message is required for activation.

## Verification and limits

Independent static review found no remaining blocker after fixes. The [SQLite follow-up cadd337](https://github.com/0zzyt0/QUANTUM-RACE/commit/cadd33733f987abd73a58bb37fd3a14056458a15) preserves the existing malformed-rule guard and enforces Boolean policy values. All 21 tests in the SQLite integrity and production transition suites passed together after this fix. The initial SQLite, TypeScript, lint and tied-vote fixture failures are recorded in WORK_LOG.md. The new production suite passed nine isolated cases, including schema upgrade, interrupted writes, rehearsal failure, changed data, restart, backup reopening, game rewards, manual operations and Twitch command replay. The simple giveaway and quiz suites exercise production wallet settlement. React/jsdom checks passed in Spanish and English against mocked IPC.

No owner database, credential, Twitch message or live OBS session was used. The owner has approved the wallet concept. The [owner subsequently validated the wallet](2026-12-12-chatgpt-QR-065-draw-trust.md) on 2026-12-12. The official production draw gate remains disabled. No merge or release.

# QR-065 — DEMO wallet accounting review

Patch `bf76928` on `fix/chatgpt/QR-065-wallet-review` for [draft PR #76](https://github.com/0zzyt0/QUANTUM-RACE/pull/76). Baseline `3e13d20` passed CI #385. The review used synthetic databases. Production wallet activation remains disabled.

## Findings and changes

- Desktop main services, renderer controls, shared IPC and ES/EN locales now keep scheduled draws on the opening path that commits their rules. Legacy simulator controls could spend QP during a pause, and quick rehearsal could cancel a committed draw before failing. The latter operation is now transactional. A legacy production fixture can still open its successor after lock.
- Ticket engine wallet and ticket ledgers now reserve exact integer capacity for refunds and validate the identity and quantity of replayed legacy redemptions. No past entries or snapshots were rewritten.
- The QP ledger and Settings enforce exact combined balances across activation and later credits. Frozen draws prevent mode changes. Simulated chat uses the send-time rate and displays separate balances before unification.
- Database blacklist and privacy checks work in nested transactions and protect outstanding tickets. Simulator, coin and quiz payouts exclude masked users. Dashboard and leaderboard queries include new wallet awards without counting reservations and refunds as new earnings.

## Evidence

- `tests/integration/wallet-review.test.ts` adds 17 tests for reservations, release, cancellation, replay, accounting limits, masking, payouts and legacy compatibility. `tests/integration/simple-giveaway.test.ts` adds a capped result. With 8 and 2 reserved and a per-viewer limit of 3, the snapshot counted 3 and 2 and the first viewer recovered 5 exactly once.
- Linux `pnpm check` passed typechecking, lint and all 58 test files with 644 passed and one optional private quiz bank test skipped. The desktop build, `node scripts/check-main-bundle.mjs` and Prettier checks passed. Fastify reported an existing request logging deprecation warning.
- Independent review reproduced the original failure paths and found no remaining blockers for this DEMO patch after retesting. See the draft PR for remote CI and package evidence.

## Restart and CI follow-up

Seven separate processes ran the wallet flow on a disposable SQLite database, from redemption through replay. A second exercise terminated the test process inside the transaction for the second refund and later during surplus settlement. On each restart the prior committed state was intact. Retrying recovered balances of 8 and 2 on pause, then 5 and 0 after finalization. SQLite quick checks and audit verification passed. This was a headless Linux exercise.

[Run #386](https://github.com/0zzyt0/QUANTUM-RACE/actions/runs/48949811701) passed on Linux. Windows timed out preparing the history in `tests/integration/leaderboards.test.ts`. The updated test preloads earlier coin rewards, exercises the final credit for all 200 players and reconciles the complete history. It verifies all 20,000 rewards and 900 three-player podiums before the same five timed reads. Both time limits are unchanged. The two focused suites passed 23 tests locally. See PR #76 for the replacement run.

## Remaining work

Run an interactive Windows DEMO rehearsal on a disposable profile. Redeem QP, reserve tickets, pause and refund, restart, then settle a second capped draw. Check displayed balances, charts and persisted audit entries. Review any existing inconsistent historical balances separately. No automatic repair was attempted. Live Twitch routes, real viewer data and production migration were outside this test. This checklist predates the following owner decision.

## Owner approval and production readiness

On 2026-12-12 the owner approved the permanent wallet. No exact build, manual test sequence or migration date was reported. The approval is recorded. [Draft PR #76](https://github.com/0zzyt0/QUANTUM-RACE/pull/76) still uses the legacy economy in production.

ChatGPT reran the five integration suites for ticket wallets, wallet security, Twitch wallet commands, wallet accounting and simple giveaways on the application code from a42df79. All 61 tests passed using isolated fixtures, including blocked production writes and migration, duplicate protection, refunds and frozen draws. This run did not inspect any live balance.

### Technical checks for the transition

1. Keep the current published rules until the relevant season is resolved. Check for scheduled, open, locked or committed draws and outstanding deferred transfers. Preserve finalized snapshots.
2. Before modifying live data, verify a restorable backup. Rehearse on an isolated copy with external services disabled. Compare each viewer's recorded balances with the ledgers and flag discrepancies for review.
3. Review the DEMO restrictions in the desktop services, chat and simple giveaway paths together with the ticket engine wallet and recovery code. Switch legacy carry-over and wallet migration at the same boundary. Count only outstanding entitlements after previous carry-over and recovery credits. Preserve QP history.
4. Verify that retry and restart add no duplicate credit, that totals reconcile and that audit and database checks pass. Require independent technical review before deploying the changed paths. No automatic migration or release was performed with this approval.

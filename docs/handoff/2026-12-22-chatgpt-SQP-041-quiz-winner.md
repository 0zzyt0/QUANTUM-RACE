# SQP-041 — One Quiz prize

ChatGPT · 2026-12-22 Europe/Madrid · [Draft PR #135](https://github.com/0zzyt0/QUANTUM-RACE/pull/135) · [Owner decisions](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7929345832) · [Implementation c157bd9](https://github.com/0zzyt0/QUANTUM-RACE/commit/c157bd99978739dcf96e40942592b6859a8148ea)

## Operator flow

1. Load a private bank locally. Set the entry to zero for free play or charge QC. Configure one full prize in QC or tickets. The previous first prize of six tickets remains the default. Timers, automatic progression and optional acknowledged shields work as in [SQP-034](2026-12-21-chatgpt-SQP-034-live-quiz.md).
2. The highest eligible survivor wins. The operator and OBS see the actual rank even when the recipient is outside the visible top five.
3. No correct answer in the entire game or no eligible survivor means a refund for every entry, including eliminated players. The audit records the reason, currency and amount. **Reuse deferred prize** copies the last deferred game's terms into the next form. The operator explicitly opens a new game. No prize accumulates and no automatic payout is scheduled.

## Review map

- `crates/suit-games/src/quiz` validates openings separately from reading saved games. The existing IPC layout uses `feeKind: "qc"` and `prizes: [amount, 0, 0]` for new rounds. The old layout remains readable so a restart can reverse a legacy ticket charge.
- The guarded settlement transaction checks both participation and earning eligibility before the credit. Only one event key is available per game. The winner field is independent of the displayed rankings. The live guard still rolls back staged awards before refunding after a generation change.
- Desktop IPC and the two Quiz pages, the shared renderer model, OBS and ES/EN copy handle the winner and both deferral reasons. No changes to the wallet implementation, the giveaway or other game rules.

## Verification

- `cargo test --locked -p suit-games -p suit-commands -p suit-economy` passed 152 tests. Two ignored writers generate the v1 cross-check and Race fixture. All 11 Quiz integration cases passed, including rank six, lost eligibility, collective misses, deferred prize audit, replay, cutoff, restart, pause, shield and legacy ticket refund coverage.
- Rust formatting and Clippy on those three crates passed with warnings denied. Three focused TypeScript IPC tests passed. Both SUIT web builds passed.
- A local headless Chromium smoke test with synthetic IPC and WebSocket data verified the entry and award request, sixth-ranked winner, manual reuse and both OBS deferral reasons in ES and EN. No private bank, live Twitch, real wallet or physical OBS capture was used.
- Review the full suite and CI on the PR. Next, Muse should independently review settlement, restart compatibility and the public snapshot. The owner decides on integration.

## Sync after [#134](https://github.com/0zzyt0/QUANTUM-RACE/pull/134) on 2026-12-22

Merged `develop` at `d15fda3` into the Quiz branch. Only the board and activity log conflicted. Verified both sets of locale changes and both test configurations. Rust formatting passed, 157 tests passed across the same three crates and the two fixture writers remained ignored. The Quiz IPC and shared track suites passed all five tests. See [#135 checks](https://github.com/0zzyt0/QUANTUM-RACE/pull/135/checks) for the full run.

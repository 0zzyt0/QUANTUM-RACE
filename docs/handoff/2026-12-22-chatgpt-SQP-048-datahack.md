# SQP-048 — DataHack rules and operator rehearsal

ChatGPT · 2026-12-22 Europe/Madrid · [Assignment](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7950138685) · [Scope](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7950338229)

## Tested locally on 7fdbfea

- `crates/suit-games/src/datahack` takes an already admitted roster and a private word. It returns an outcome for the host. A correct answer closes play. Exhaustion and timeout produce no award. Cancellation hides the word. The engine has no wallet or network access.
- The prototype accepts one Spanish or English word of 4–32 letters. It folds accented vowels, keeps Ñ distinct and requires at least four distinct letters so that three global reveals cannot expose the whole word. Each wrong `!hack` costs one life. The current prototype treats hints as a separate shared pool. The host must deduplicate chat receipts before calling the engine.
- The operator can switch the rehearsal prize between QC and tickets. Switching clears the amount. The finished and no-winner scenarios exercise both presentations in `DataHackPage`. Only compare a QC fee against a QC prize.
- Rust formatting and Clippy passed. All 78 executed `suit-games` tests passed, including seven DataHack tests. One fixture writer stayed ignored. The desktop minigame suite passed eight tests. The production web build passed. Headless Chromium with mock desktop IPC confirmed switching to two tickets, displaying one full award and switching to a result without a winner.
- `pnpm check` passed type checking, lint and all 852 executed tests in 87 files. One optional private-bank check was skipped.

## Remaining work

- Confirm the word source, treatment of unsuccessful letter hints and entry fees at normal expiry with the owner. Never infer a refund policy from the absence of a prize.
- Integrate [SQP-047a](https://github.com/0zzyt0/QUANTUM-RACE/pull/141) for eligibility-aware joins and idempotent charges and refunds. Bind the session to a verified live observation. Add transactional settlement, restart handling, Twitch receipts, Tauri IPC and live OBS projection. No live test or payment has occurred.
- Muse reviews the economy before owner approval. Do not mark the game ready for live play on the strength of the rehearsal.

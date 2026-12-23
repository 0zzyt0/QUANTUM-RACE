# SQP-034 — Live Quiz

ChatGPT · 2026-12-21 Europe/Madrid · [PR #131](https://github.com/0zzyt0/QUANTUM-RACE/pull/131) · `feature/chatgpt/SQP-034-quiz-engine` into `develop`. Implementation in `2c627ea`, `c3e5812` and `d911ed3`. Independent reviewer requested: Muse. Owner approval required before merge.

## Operator flow

1. Use the existing rehearsal button for a local preview. The rehearsal never sends game commands. For a live session, the host requires a verified live stream, enabled prize earnings and an active wallet if tickets are used.
2. Select the local v2.0 JSON bank. It is read at opening, capped at 4 MiB and 5,000 questions. Never commit a real bank. Only a synthetic two-question sample is in `tests/fixtures/suit-quiz-bank.json`.
3. Configure the entry fee and three podium amounts. Each side can use QC or tickets independently. Zero entry means free. A same-currency fee must be below first prize. Subscriber shields default off. Each activation requires an explicit paid-advantage acknowledgement, recorded with the frozen rules in the opening audit.
4. Open the lobby. Followers join with `!unirse` or `!join`. The latter never charges for Race. The first valid A–D or !A–!D answer counts. Send time determines eligibility. Delivery grace cannot admit a late send. The answer, explanation and counts appear at reveal. Progression after reveal is automatic.
5. The host pays eligible podium places at the end. Cancelling by id, losing the stream, restarting mid-game, missing the minimum or pausing prizes cancels with refunds. A different live generation during settlement rolls back the whole podium before refunds.

## Decisions and defaults

- [Owner decisions](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7918935797): automatic advance and configurable QC or ticket entry and prizes.
- Based on the [v1 rules](../design/quiz.md): three-player minimum, elimination, collective miss costs no lives, points then response time then join order within survival groups. T1/T2/T3 shields absorb 1/2/3 misses when enabled. Up to 200 pilots.
- Owner-approved initial values: 60 s lobby, 20 s answers, 2 s delivery grace, 5 s reveal, 25 questions, free entry, 6/4/2 tickets. Timers, maximum questions and amounts are adjustable. Question selection uses the OS RNG, excludes the previous two correct letters and excludes already displayed question IDs until the bank cycles.

## Review map

- `crates/suit-games/src/quiz/` owns the private round in profile SQLite, scoring, wallet transitions and public projection. Coin and Race refuse opening during a Quiz and the inverse is enforced. `suit-economy` derives a ticket reversal from the matching user's original fee. `suit-commands` commits accepted answers and entry receipts with the game writes.
- Desktop `src-tauri/src/quiz.rs` holds the host mutex. `quiz_get_state`, `quiz_open` and `quiz_cancel` connect to `src/ipc/quiz.ts`, `LiveQuiz.tsx` and the shared Quiz stage. OBS receives the same projection, with cancellation mapped to idle plus the end reason. The operator selects the bank via a file input, so the operator's own webview handles the input. Public snapshots never include the bank.
- After cancellation the host retains the last round, including its private deck, in the local profile until replaced. This is live play, without v1 external results import or an editor.

## Follow-up after syncing #130

An independent Codex review identified a rejected-answer replay and a reconnection window before the next host tick. Quiz attempts now retain ignored receipts for participants, and the router checks the opening observation against the live generation and verification timestamp. A replay after lifting quarantine cannot change the podium. A stale lobby cannot collect fees. The tests also cover the quarantine whisper cooldown and the last two correct letters.

## Verification

- `cargo test --locked -p suit-games -p suit-commands -p suit-economy` passed 147 tests. Two ignored writers: the v1 economy file was generated separately and passed the TypeScript cross-check with zero mismatches. The Race protocol fixture writer was left off.
- Targeted Clippy with warnings denied, Rust formatting and Windows GNU cross-compilation of the Tauri host passed.
- `pnpm check` passed type checking, lint and 824 tests across 81 files. One optional private-bank check skipped. Both SUIT production web builds passed.
- Next: verify GitHub CI, review the money path and public projection, then try the signed-in Twitch/OBS workflow on Windows. No live stream, real bank or actual payout was used here.

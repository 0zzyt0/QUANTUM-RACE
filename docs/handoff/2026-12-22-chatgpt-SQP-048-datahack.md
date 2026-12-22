# SQP-048 — DataHack on SUIT

ChatGPT · 2026-12-22 Europe/Madrid · [Assignment](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7950138685) · [Decisions](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7954520299) · [Draft #143](https://github.com/0zzyt0/QUANTUM-RACE/pull/143)

## Review scope

- `7fdbfea` adds the two-life round and operator rehearsal. `d589e78` connects the game to chat, SQLite, Tauri and OBS. `e3bddae` synchronizes with develop after #140.
- `4e23377` synchronizes with develop at `2157230` after the squash merges of #141 and #142. The shared refund guard and its tests match develop. The DataHack engine, chat, IPC, console and overlay are unchanged from the [reviewed head](https://github.com/0zzyt0/QUANTUM-RACE/issues/81#issuecomment-7957749854).
- `1707e8f` covers the requested settlement cases in `crates/suit-games/tests/datahack_live.rs`. Both QC and ticket prizes are tested with two paid entrants. Pausing after a correct guess, resuming after a guess made while paused, or quarantining the solver before settlement must cancel the session. Each player gets one refund tied to their own charge. The tests repeat the tick past expiry and check both ledgers for a late award.
- No migration, release, giveaway change or live payment. Muse reviews settlement and the owner approves integration.

## Implementation and defaults

- `suit-games/src/datahack` stores the selected normalized word in local SQLite game state. Treat that database and its backups as private. The streamer enters one word or supplies a local UTF-8 TXT bank, one word per line, up to 1 MiB and 10,000 distinct normalized words. Rust selects uniformly using OS randomness. Accents on vowels are optional, Ñ remains distinct. Use 4–32 letters with at least four distinct letters to prevent three hints revealing every position.
- A verified live observation binds the lobby to one stream. One to 200 eligible followers can play. Lobby duration is 15–600 seconds (default 60). The five-minute game uses send times and a configurable delivery margin of 0–15 seconds (default 3). The margin accepts delayed valid guesses without extending the deadline.
- `suit-commands` and `suit-games::lobby` route `!unirse` to one game. The entry fee is 1–10,000 QC. The single prize is up to 100,000 QC and above the QC fee, or 1–1,000 tickets. Chat receipts guard charges, guesses and hints against replay. The first correct guess processed under the write lock wins.
- Every failed `!hack` costs one of two personal lives. Each accepted `!letra X` spends one global hint even on a miss and costs no life. Hints show every matching position. Three hints unlock at 90-second intervals from start and from each use.
- Exhaustion and timeout keep the entries and pay nothing. A cancellation, stream loss or process restart refunds every charge once. As a safeguard pending review, a blocked prize or solver who loses eligibility before settlement also cancels with refunds. The host checks stream continuity again before committing a payout.
- `src-tauri/src/datahack.rs`, `src/ipc/datahack.ts` and `LiveDataHack.tsx` share a public status. `DataHackOverlay.tsx` receives the masked pattern, hints and lives remaining after misses. The optional clue is public. Neither bank contents nor raw guesses are mirrored. The word is revealed only after an ordinary finish commits. Cancellation clears it.

## Verification after the sync

- All 17 tests in the DataHack round, live session and shared lobby suites passed locally with the new refund validation. The first test query looked for an unsuffixed refund ID. It now verifies the actual QC bucket suffix and the original charge reference.
- See [the final PR checks](https://github.com/0zzyt0/QUANTUM-RACE/pull/143/checks) for the workspace and Windows results. Muse re-check and owner approval remain pending.

## Verification before the sync

- Rust formatting and scoped Clippy passed. Across suit-games, suit-commands, suit-economy and suit-overlay, 210 tests passed and two were ignored. Cases include duplicate Twitch events, two wrong guesses, a missed letter, late delivery, both prize currencies, cancellation, loss of eligibility, restart and a stream change during settlement.
- Both production web builds passed. Headless Chromium with mock IPC exercised the manual and TXT sources, ticket configuration, cancellation and no winner. Simulated OBS snapshots passed in ES and EN for a hidden word, a solver and a finish without a winner.
- [GitHub checks](https://github.com/0zzyt0/QUANTUM-RACE/pull/143/checks) cover the native host and workspace. No real Twitch or OBS session was used.

## Remaining live acceptance

In a verified stream using the DEMO profile, open a paid lobby with a test word, join twice with the same follower and check a single debit. Try a missing letter after 90 seconds and then two incorrect guesses. Check the no-winner screen and unchanged post-entry balances. Repeat with a TXT bank and one correct guess for each currency. Verify the winner receives the configured amount once. Repeat cancellation and a stream drop with multiple followers and verify one refund per entry and a cleared overlay.

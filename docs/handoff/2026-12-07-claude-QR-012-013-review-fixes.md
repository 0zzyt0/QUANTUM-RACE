# Handoff — QR-012, QR-013 and review fixes for QR-036 / QR-038 / QR-041

- Date: 2026-12-07
- Author: claude
- Branch: `feature/claude/QR-036-038-041-review-fixes`, merged with `--no-ff` into `integration/QR-035-preview-2026-12`
- Review answered: [docs/reviews/2026-12-07-chatgpt-review-QR-036-038-041.md](../reviews/2026-12-07-chatgpt-review-QR-036-038-041.md)

## 1. Summary

| Task         | Commit     | What                                                                                                                                                                                                                    |
| ------------ | ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| QR-012       | `cb02de6`  | Chat bot via the bot account (EventSub `channel.chat.message` + Helix Send Chat Message), `packages/chat-commands`, cooldowns, outbound queue with 429 back-off and requeue, `!reclamar` idempotent per chat message id |
| QR-034       | `cb02de6`  | Real Heads or Tails votes from chat (`!cara`/`!cruz`), silent, first vote counts, server-side from the Twitch user id; results announced by the bot                                                                     |
| QR-013       | `7a902b8`  | Estimated eligible presence: Get Chatters + live state, clock-aligned intervals, present at both ends while live, bot/broadcaster excluded, gaps never caught up, `presence:<bucketStart>:<twitchUserId>`               |
| QR-036 E1–E5 | `efaea3c`  | Event time for rules, switches and ledger; event-time ordering of subscription status and names; DB/context/generation fencing inside the serial queue; status semantics; rollback test                                 |
| QR-041 C1–C4 | `3a22bb2`  | Cap recorded at precommit and frozen (`DRAW_CAP_FROZEN`); lock fails closed if it changed; snapshotted standings use snapshot weights; carry-over only from the immediate predecessor, fail-closed                      |
| QR-038 N1–N4 | `8048730`  | Epoch fencing of every bridge reply; events of the current session and run only; sealed key opened only with secure storage, key-issue flag in the UI; exact bridge reply shapes; serialized bridge calls               |
| Docs         | this merge | ADR-0013 (chat bot and presence), addenda to ADR-0010/0011/0012, board, status, changelog, security                                                                                                                     |

## 2. Point-by-point answers to the review

### QR-041

- **C1:** the "rules in force when it closed" fallback is gone. A locked predecessor **without** a draw snapshot is refused (`INTEGRITY_ERROR`). Nothing is recomputed from today's rules, and standings of snapshotted seasons read the snapshot.
- **C2:**
  - Precommit records `drawCap` in its audit entry.
  - After commitment, a rules change that alters the cap is refused by `assertRulesChangeAllowed`; no confirmation overrides it.
  - `lockWithSnapshot` compares the cap in force with the committed one and fails closed.
  - **Open:** the cap is not in the public manifest. That belongs to QR-007; the HMAC algorithm is unchanged. The cap stays `null`.
- **C3:** test: cap 10, holdings 25 and 4, lock, then cap changed to 2. Standings stay `[25→10, 4→4]` with a total of 14.
- **C4:**
  - The predecessor is the latest season by `opensAt` that was ever opened (not `DRAFT`). The target must be `OPEN`.
  - A cancelled predecessor carries nothing, and the search does not look further back. This is tested with Feb locked, Mar opened then cancelled, Apr → 0.
  - The predecessor's ledger is reconciled first.
  - The predecessor must have a snapshot, and its entries must match holders one-to-one with `0 < weight ≤ tickets`.
  - Idempotency is unchanged.
  - **Owner question still open:** should a cancelled season's surplus survive?

### QR-038

- **N1:**
  - A separate `epoch` is bumped on client or settings change.
  - `after`, `poll` and `testVoice` ignore replies from an old epoch for status, last line, sent count and requeue.
  - Tokens are still spent, which is conservative.
  - Tests: late status after the key is cleared, late success after disable, late 429 after mute (with the bucket respected after unmute), late voice test after the key is cleared.
- **N2:**
  - The session id **and** `meta.run` are checked before the event id is marked seen or the queue changes.
  - Tests: an old-run winner does not purge, another session is ignored, and an ignored id is still accepted later in its own session.
  - Policy, confirmed and tested: a held winner line survives a pause or seek in the same run, because the winner was already shown; a new run drops it.
  - Disclosed limit: speech NOVA already accepted can only be cut with the global «callar».
- **N3:**
  - `ss1:` is never unsealed without `sealer.available()`. Such a record is deleted (`weak_removed`).
  - A foreign key that cannot be unsealed is reported `unusable`, never protected.
  - A plain-key migration flags `rotate`. If the write fails, it does not crash: the key is session-only and flagged `plain_left_on_disk`.
  - Disk writes precede memory changes, also in `save`, `setKey` and `clearKey`.
  - Tested with an injected `writeFileSync` failure.
- **N4:**
  - Exact shapes from NOVA's `core/quiz_bridge.py`: `decir` 202 `{ok:true}` / 200 `{ok:true, repetida:true}`, `callar` 200 `{ok:true}`, `estado` with `app:"NOVA AI"` and a boolean `hablando`. Anything else is `error`.
  - Aborted or early-closed replies are failures.
  - Lines, voice test and «callar» share one serial chain.
  - `queued` = accepted by NOVA, not heard.

### QR-036

All of E1–E5 are covered in `efaea3c` and in the ADR-0012 addendum.

## 3. Tests executed (Linux container, this branch)

- `pnpm install --frozen-lockfile`: OK.
- `pnpm typecheck`, `pnpm lint`, `prettier --check .`: all clean.
- `pnpm test`: **401 passed, 1 skipped** (private quiz bank).
- New or updated tests:
  - `ticket-cap.test.ts`: 9;
  - `nova-commentator.test.ts`: 22;
  - `nova-bridge.test.ts`;
  - `nova-runtime.test.ts`: 10;
  - `twitch-events.test.ts`, `chat-bot.test.ts`, `presence.test.ts`, `chat-commands.test.ts`.
- `pnpm build`: desktop, overlay and verifier OK.
- Verifier CLI on `tests/fixtures/draw-v1-real-demo-envelope.json`: math and beacon valid, exit 0.

**Not executed:**

- real Twitch (bot replies, `!reclamar`, chat vote, presence row);
- real NOVA voice;
- Windows CI for this head (it runs when the branch is pushed).

## 4. Known limitations

- The draw cap is not in the public manifest (QR-007). Keep it `null`.
- Cancelled-season surplus expires; this waits for the owner's decision.
- Presence depends on Twitch's chatter list, so it is an estimate. Silent viewers who are not listed earn nothing.
- Earning switches are OFF on the real database. Chat economic commands and presence credits do nothing until the owner turns them on after review.

## 5. Owner test plan (copy of the real database, switches OFF)

1. Connect the broadcaster and the bot accounts. The header shows events, chat and presence rows.
2. In chat, check that `!ayuda`, `!qp`, `!tickets` and `!chance` get replies from 0zzy_bot.
3. Check that `!reclamar` with the tickets switch OFF answers "paused" and creates no ticket.
4. Start a Heads or Tails round and vote with `!cara` / `!cruz` from two accounts. Only the first vote of each counts.
5. Stream live for two intervals. The presence row shows snapshots; with the QP switch OFF, no QP is credited.
6. On the NOVA page: if a key warning appears, create a new key in NOVA and paste it, then use «Probar voz».

## 6. Recommended next task

ChatGPT re-review of QR-036/038/041 and review of QR-012/013/034. Then QR-007, which publishes the commitment and the cap, and QR-009.

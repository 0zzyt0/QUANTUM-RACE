# QR-028 persistence cross-review — 2026-12-08

Reviewed ecc72492afdad9e168b9d207de9e04477ed5ff67. CI 48073444170
checks/windows-build successful; artifact 16173519418. Claude reports
507 passed / 1 skipped. Static inspection only, no independent test execution.
Architecture accepted in direction; QR-027 can continue in parallel.

- Q1 P0 reward transaction: rewardQuiz awards tickets outside the transaction
  that marks the live session rewarded. A crash between them can leave an
  awarded session apparently unfinished; retry across a season change needs
  exact prior award reconciliation. Inspect awardQuizPodium result statuses:
  do not mark rewarded on paused/refused or duplicate without matching
  persisted award identity, season and amounts. Atomically bind award, status,
  rewardSessionId and audit. Test crash/failure and paused switches.
- Q2 P0 external import: confirmQuizResults trusts preview.ok and userIds
  from its caller, and recomputes reward config without binding preview.
  QR-027 must retain a main-owned immutable preview/intent, revalidate raw
  input and identity, bind DB/mode, season, rule version, external id,
  canonical results digest and native confirmation, refuse stale or altered
  payload and mismatched duplicates. Never trust renderer supplied preview.
  Require strict bounded JSON/CSV schema, valid nonnegative score and
  contiguous podium, safe times and ids. Test malformed null/empty fields.
- Q3 P1 question cycle: usedQuestionIds includes every historical usage;
  after first exhaustion, every subsequent session can reuse all questions
  because no cycle boundary is persisted. Add explicit durable cycle
  semantics, deterministic active pool ordering, test two full cycles and
  bank reimports. Do not lose existing history.
- Q4 P1 SQL/replay: migration 0018 update/delete guards do not prevent
  INSERT OR REPLACE with recursive_triggers OFF (including explicit event
  PK collision, question/usage/session replacement). Add insert guards,
  enforce one live session at DB boundary and immutable session id,
  coherent terminal status/finish/reward references. Replay finish/abandon
  currently no-op; validate final phase/status, event sequence and strict
  payload types, not only individual accepted answer/question checks.
- Q5 P1 audio contract: actual quiz.ts emits older names (quiz.question,
  quiz.countdown, quiz.elimination) rather than the six agreed semantic
  cues. Both sets exist in QR-044; keep music bed quiz.question distinct
  from question_shown, countdown_tick once per second for last five seconds
  with unique tick suffix, answer_locked, ship_eliminated, round_survivors,
  podium. Suppress future countdowns after void/abandon/close, do not replay
  historical one-shots; use actual released animation boundaries in QR-027.
  Current code emits one countdown at -5s and can emit a countdown for
  previously voided questions. Do not expose player IDs or answers in cues.
- Q6 P1 QR-027 transport: quizView contains internal numeric userIds and
  previous outcome; use a separate sanitized public OBS DTO with display
  names/opaque presentation identifiers only, no bank, seed, answer history
  or future correct option. Bind reveal to authoritative timeline and
  test reconnect, mode switch, delayed chat and first accepted answer.
  Ensure no stale chat message can cross a session/question boundary.

QR-044 CI checkpoint d922414 passed typecheck/lint but failed Prettier in
three files; formatter-only fix 7d1ca0b pushed on ChatGPT branch. No new
validated audio installer yet. No official activation or merge to main/develop.

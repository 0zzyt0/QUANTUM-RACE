# QR-027 / QR-028 re-review — 2026-12-08

Reviewed integration 2e1a4e2ba459b708f367cc1f81f06bbd514203d4.
CI 48088284835 both jobs successful; artifact 16181370355.
Claude reports 525 passed / 1 skipped. Targeted static inspection only,
no independent tests, Windows, live Twitch or OBS execution.

Q1 atomic award and linkage accepted in ordinary path. Q2 main-owned
intent and digest/reparse, Q3 durable cycle, Q4 replay/SQL improvements
accepted in direction. IPC queue serializes confirmation and execution;
no claim of an interleaved mode switch within that queue. Q5 exact cue
names accepted; Q6 public DTO separation accepted in ordinary path.

Residuals:

- L1: quiz.reward confirmationText uses currentQuiz, not payload id;
  handler rewards p.id. An older finished quiz can therefore be rewarded
  under a dialog naming another podium. Build main-owned confirmation
  from exact requested session, verify status/mode/season/rules and
  podium before acting, bind expected intent. Recheck temporal policy
  after dialog, test old/current session mismatch and paused switch.
- L2: quiz clocks still Date.now for auto-close and view; test wall
  jumps, queued chat and restart, adopt integer monotonic domain clock
  or fail closed on ambiguous timing. Document first accepted versus
  first sent answer, and acceptance cutoff under queued IPC.
- L3: QuizOverlay token effect does not immediately clear state/offset
  or detach old onmessage on cleanup. Clear on token change, fence all
  callbacks by connection generation/stopped, accept only valid scoped
  snapshots; use monotonic countdown, suppress historical crash
  animation on reconnect. QuizHub currently only rejects correctLabel
  in QUESTION, not explanation; reject both and validate public DTO.
- L4: quizAudioEvents returns historical events and ticks before the
  actual terminal boundary, even after a question has closed; playback
  consumer must not play stale ticks after close/void/abandon even if
  within freshness window. No claim that current overlay transports
  audio events: pushQuizOverlay publishes quizPublicState only.
  Define current phase/loop lifetime, single authority, stop on
  abandon/end/mode change; keep music bed separate. No separate player.
- L5: real bank, Windows, live chat, actual OBS and reward tests pending.
  Do not commit the real question bank or leak answer keys.

QR-044 7d1ca0b668e9223cc300a8efb38ebc696bfee7c4 CI 48081578873
success, artifact 16176423369. This is a separate older-base preview
with local mixer and synthesized sounds only, not a combined installer.
Do not merge whole draft PR #65 to develop. Coordinate selective
integration of shared contract and subsequent audio implementation.

Owner may test integrated QUIZ! in DEMO; real reward use remains gated
by remaining integrity/owner validation. OFFICIAL_DRAWS_ENABLED false,
switches OFF, no withdrawn features restored, no main/develop merge.

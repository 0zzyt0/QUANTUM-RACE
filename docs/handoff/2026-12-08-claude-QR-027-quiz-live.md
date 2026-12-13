# Handoff — QR-027 STAR CITIZEN QUIZ! live play (Claude, 2026-12-08)

Branch: `feature/claude/QR-027-quiz-live` (based on the integration branch after QR-028). Status: **REVIEW_REQUIRED**.

## What was built

- **Desktop panel** `apps/desktop/src/renderer/src/pages/QuizGame.tsx` (route `quiz`): game / bank / results tabs; lobby, question with countdown and live answer count, close, reveal, podium + confirmed reward, host void/abandon with mandatory reason, fleet list. Demo buttons: +10 pilots, simulated answers (70 % correct).
- **Main process** (`apps/desktop/src/main/index.ts`, `quiz.ts`): IPC `quiz.*` (schemas in `shared/ipc.ts`); `quiz.reward`, `quiz.abandon`, `quiz.confirmResults` are in `SENSITIVE_METHODS` and ask for confirmation. Bank import via file dialog (5 MB limit), results import (1 MB). Automatic close of a timed-out question from the existing app timer (`quizDue`). `quizPublicState` / `currentQuiz` build the sanitized OBS state.
- **Chat:** `!unirse`/`!join` (silent) → `joinQuiz`; strict answer parser `parseQuizAnswer` (`A`–`D`, optional `!`, ≤8 chars) → `handleQuizAnswer` (production only, existing viewer only, receipt `chat.quiz_answer`, `at = min(sentAt, receivedAt)`). EventSub chat messages now carry an optional `subscriber` flag (badges `subscriber`/`founder`) — informational only, it gives no advantage.
- **OBS:** new scope `quiz` in `packages/overlay-server` (`QuizHub`, own token, distinct-token check); `apps/overlay/src/QuizOverlay.tsx` + `quiz.css` (cards + SVG asteroid field, crash animation for pilots eliminated in the last question). Overlays page shows the URL, token mask, client count and preview.
- **Shared:** `packages/shared/src/quiz-overlay.ts` (`QuizPublicState`, `QUIZ_OVERLAY_MAX_PILOTS = 200`).
- Locales es/en (`quiz.*`, `quizOverlay.*`, overlay view texts, chat help mentions `!unirse`).

## Safety properties

- The correct letter/explanation never leave the main process before the question is closed: `quizView` hides them, `quizPublicState` nulls them during QUESTION, and `QuizHub.update()` throws if a QUESTION state carries a correct letter.
- Ticket amounts come only from the server config (`awardQuizPodium`, once). Imported files never set amounts.
- Demo mode never reads chat answers; demo pilots use ids `990000+n` in the isolated demo DB.

## Audio (QR-044)

Unchanged from QR-028: `quizAudioEvents` emits only the contract cue names with ids `<session>:<seq>:<cue>`. The types are still declared locally; switch to `packages/shared/src/audio.ts` once QR-044 merges. No playback or mixing in the QUIZ!.

## Tests

- `tests/integration/quiz-live.test.ts` (5): answer parser; join/answer once inside the window; demo ignores chat; public state hides the answer and the hub refuses an early correct letter; overlay server quiz scope and token-sharing refusal.
- Full suite: **512 passed / 1 skipped** (42 files). `pnpm typecheck`, `pnpm lint`, `prettier --check` clean.
- Manual: Electron screenshots of lobby, question and reveal (panel + OBS preview) in demo mode.

## Not done / limits

- Not validated on Windows with a live Twitch chat and real OBS.
- The overlay shows 40 labels at most; larger fleets are represented by ships without labels.
- Audio contract switch pending QR-044.

## Suggested review focus

Answer-window logic in `handleQuizAnswer`, the public-state sanitizing, the auto-close path, and the new IPC confirmations.

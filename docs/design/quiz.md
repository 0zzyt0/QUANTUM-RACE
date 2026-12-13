# STAR CITIZEN QUIZ! — Design (QR-015)

Status: engine implemented (`packages/quiz-engine`); persistence, crash recovery, bank import and results import implemented (QR-028, `apps/desktop/src/main/quiz.ts`); UI/chat/overlay in progress (QR-027). Owner decisions marked **[owner]**; proposed defaults marked **[default]** (configurable, owner can change).

## 1. Concept

A live elimination quiz played from Twitch chat. Every participant is a ship flying through an asteroid field; a wrong answer means the ship **crashes into an asteroid**. The last pilots standing take the podium and receive giveaway tickets. **[owner]**

## 2. Question bank

- Format: the owner's JSON v2.0 (`title, language, version, levels[], questions[]`), 4 levels — `FACIL` 100 pts, `MEDIA` 200, `DIFICIL` 350, `MUY_DIFICIL` 500 — 4 options A–D per question. **[owner]**
- Validation: `validateBank()` (errors block use; warnings are editorial). CLI: `pnpm quiz:validate <bank.json>`.
- **Privacy of answers:** the repository is public, so real banks are **never committed** (`.gitignore` blocks `star_citizen_quiz*.json|txt`, `*.quizbank.json`, `private/`). The bank is imported into the local database from the app (QR-028).
- First validation of the owner's bank (2026-12-01): 320 questions, 80 per level, correct letters perfectly balanced (80 × A/B/C/D), **0 errors**, 1 warning: `SCQ-200` gives the answer away ("…contener el planeta Terra?" → "Terra").

## 3. Game flow

1. **LOBBY** — viewers type `!join` (alias `!unirse`) **[default]**. Minimum 3 players **[default]**.
2. **QUESTION** — question + 4 shuffled options on screen; answer window **20 s** **[default]**. Viewers answer in chat with `A`, `B`, `C`, `D` (or `!a`…`!d`), case-insensitive.
3. **REVEAL** — correct answer + explanation; crashed ships animate; shields flash.
4. Repeat until the end condition → **FINISHED** → podium → tickets.

Schedule **[default]**: 3 FACIL → 3 MEDIA → 3 DIFICIL → MUY_DIFICIL until the end. If a level runs out, the next harder level is used (then easier).

## 4. Rules

| Rule                             | Value                                                                                                                                                    |
| -------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Answers counted                  | Only the **first** valid answer per player per question; edits ignored; late answers ignored (window closes server-side).                                |
| Wrong answer                     | Eliminated (ship crashes) **[owner]**                                                                                                                    |
| No answer                        | Counts as wrong **[default]** — otherwise idle viewers would survive                                                                                     |
| Subscriber shield                | One extra life per game for subscribers **[owner]**; implemented as a switch **OFF by default** (`EconomyConfig.quiz.subscriberShieldEnabled`, ADR-0002) |
| Everyone fails the same question | Nobody is eliminated and no shield is spent **[default]**                                                                                                |
| Scoring                          | Correct answer = question points; response time of correct answers accumulates for tie-breaks                                                            |
| End                              | ≤ 1 pilot alive, or 25 questions played, or bank exhausted **[default]**                                                                                 |
| Repeats                          | Questions used in previous sessions are excluded until the bank is exhausted (QR-028 stores history)                                                     |

## 5. Podium and tickets

Ranking: survivors first (score ↓, time ↑); then eliminated players by how long they lasted (eliminated later = better), then score ↓, time ↑; join order as final deterministic tie-break.

Tickets: 1st **6**, 2nd **4**, 3rd **2** **[owner]**, awarded by `awardQuizPodium` from the server configuration (never from the client), once per quiz session (unique `quizId`), only while a giveaway season is OPEN.

## 6. Fairness and audit

- The engine is a pure state machine: no clock, no I/O. A **session seed** (from `node:crypto`) drives question choice and option shuffling and is stored, so any game can be replayed exactly.
- Option order is shuffled per question, so memorising letters from the bank does not help.
- Answers are timestamped by the app when the chat message arrives (EventSub `channel.chat.message`), not by the viewer.
- Moderators cannot answer on behalf of others; the streamer can void a question (audited) if it was wrong.

## 7. Pending tasks

- QR-027 and QR-028 are implemented (sections 8 and 9). Still open: switch the quiz cue types to the shared `packages/shared/src/audio.ts` contract when QR-044 merges; real Windows/OBS validation with live chat.
- Editorial: fix `SCQ-200`; the bank's own notes recommend editorial review before real-prize games.

## 8. Persistence and recovery (QR-028)

- **Bank:** `importQuizBank` validates the whole bank (errors refuse it), keeps question ids across imports (so history survives), updates changed questions and deactivates missing ones (never deleted). The audit log keeps counts only.
- **Session:** seed (node:crypto), rules (shield switch from the rules in force) and the frozen question pool are stored at creation; the pool excludes questions played in any earlier session, and a new cycle starts when all were played.
- **Events:** `join`, `question`, `answer` (accepted only, with the message send time), `close`, `void`, `finish`, `abandon` — append-only and numbered. `loadQuiz` replays them through the engine to rebuild the exact game after a crash; a divergence fails closed.
- **Host void:** the open question counts as played but nobody scores, loses a shield or falls; reason required, audited.
- **Rewards:** `rewardQuiz` gives the podium its tickets once through `awardQuizPodium` (server amounts, earning switches, season window).
- **Presentation:** `quizView` never contains the correct answer or explanation before the question is closed.
- **Audio (QR-044 contract):** the QUIZ! only emits cues — `quiz.welcome`, `quiz.question`, `quiz.countdown` (last 5 s), `quiz.correct` / `quiz.incorrect`, `quiz.elimination`, `quiz.podium`, `quiz.end` — with ids `<session>:<seq>:<cue>`, generation = session id, released only when their time has come. Playback, mixing and OBS routing are ChatGPT's engine.
- **External results (spec §13):** JSON payload or CSV (`twitchUserId,username,position,score`) → preview (unknown viewers, duplicates, invalid rows; tickets from the server config, never from the file) → confirm once per external quiz id.

## 9. Live play (QR-027)

- **Panel (`Star Citizen QUIZ!`):** tabs _Game_, _Question bank_, _Import results_. Game: create a quiz (lobby), next question, countdown with live answer count, close (or automatic close when time runs out — the app timer calls `closeQuizQuestion` as `system`), reveal with who crashed, podium and a confirmed reward. Host control: void the question or abandon the game, both with a mandatory reason (audited). Fleet list with score, shields and crashed pilots.
- **Chat:** `!unirse` / `!join` joins the open lobby (silent, once per message id). A message that is only `A`–`D` (optionally `!a`) is an answer: production only, an existing viewer only, the first accepted answer counts, with the message send time (never later than receipt). Demo mode ignores chat; demo pilots and answers come from panel buttons.
- **OBS (`/overlay/quiz`, own token):** lobby, question, reveal and podium cards over an asteroid field with one ship per pilot; ships that fail crash into an asteroid. At most 200 pilots in the public state, 40 labels on screen. The hub refuses a state that carries the correct letter while the question is open, and the server refuses a quiz token equal to another scope's token.
- **Public state (`QuizPublicState`):** names only (≤25 chars), no Twitch ids, no answers of individual pilots, correct letter and explanation only after close.

## 10. Review hardening (QR-028 review, migration 0019)

- Reward = one transaction (award, status, season, reward link, audit); paused ticket earning refuses; an earlier identical award is linked, a different one refused.
- Results import = main-owned intent with a digest; confirm re-parses and refuses any change; strict row checks and contiguous podium.
- Question cycles are stored per session (`cycle`); pools are ordered by id.
- Database guards against `INSERT OR REPLACE` and incoherent states; replay checks payload types and the final status.
- Audio cues follow the QR-044 semantic names (see `docs/reviews/2026-12-08-claude-QR-028-review-response.md`).

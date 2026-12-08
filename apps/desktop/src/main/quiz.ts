/**
 * QR-028 — STAR CITIZEN QUIZ! persistence: question bank import, live sessions
 * with crash recovery, history of used questions, podium rewards and the
 * import of results from an external quiz (CSV/JSON with preview).
 *
 * The game rules live in the pure engine (`@quantum-race/quiz-engine`). Here a
 * session is stored as seed + rules + the frozen question pool + an append-only
 * list of events; `loadSession` replays them to rebuild the exact game after a
 * crash or restart. Only ACCEPTED answers are stored.
 *
 * Privacy: the bank contains the answers. It is stored only in the local
 * database (never in the repository, the audit log or any public output), and
 * the presentation state never contains the correct answer before the question
 * is closed.
 */
import { createHash, randomInt, randomUUID } from 'node:crypto';
import { and, asc, eq, inArray } from 'drizzle-orm';
import {
  type Db,
  getActiveConfig,
  getEnvironment,
  quizLiveEvents,
  quizLiveSessions,
  quizQuestions,
  quizQuestionUsage,
  users,
  writeAudit,
} from '@quantum-race/database';
import {
  DEFAULT_QUIZ_RULES,
  type OptionId,
  type QuestionOutcome,
  QuizGame,
  type QuizQuestion,
  type QuizRules,
  questionSchema,
  validateBank,
} from '@quantum-race/quiz-engine';
import { awardQuizPodium, getOpenSeason } from '@quantum-race/ticket-engine';
import { DomainError, QUIZ_OVERLAY_MAX_PILOTS } from '@quantum-race/shared';
import type { QuizInput } from '@quantum-race/overlay-server';

/**
 * QUIZ! cues of the QR-044 shared audio contract (ChatGPT,
 * `packages/shared/src/audio.ts` on `feature/chatgpt/QR-044-audio`). Declared
 * here with the same names and shape until that contract is merged; then these
 * become `AudioCue` / `AudioEvent` from `@quantum-race/shared`.
 */
export type AudioCue =
  | 'quiz.welcome'
  | 'quiz.question'
  | 'quiz.countdown'
  | 'quiz.correct'
  | 'quiz.incorrect'
  | 'quiz.elimination'
  | 'quiz.podium'
  | 'quiz.end';
export interface AudioEvent {
  id: string;
  generation: string;
  cue: AudioCue;
  at: number;
}

const sha256 = (s: string) => createHash('sha256').update(s, 'utf8').digest('hex');

// ---------------------------------------------------------------- bank import

export interface BankImportResult {
  ok: boolean;
  errors: Array<{ questionId?: string; code: string; message: string }>;
  warnings: Array<{ questionId?: string; code: string; message: string }>;
  added: number;
  updated: number;
  unchanged: number;
  deactivated: number;
  active: number;
}

/**
 * Import (or re-import) the owner's bank. A bank with errors is refused as a
 * whole. Questions keep their id across imports, so the used-question history
 * survives; questions missing from the new bank are deactivated, never deleted.
 */
export function importQuizBank(db: Db, raw: unknown, actor: string, at: number): BankImportResult {
  const report = validateBank(raw);
  const base = {
    errors: report.errors,
    warnings: report.warnings,
    added: 0,
    updated: 0,
    unchanged: 0,
    deactivated: 0,
  };
  if (!report.ok || !report.bank) return { ok: false, ...base, active: activeCount(db) };
  const bank = report.bank;
  return db.transaction((tx) => {
    const t = tx as unknown as Db;
    const existing = new Map(
      t
        .select({
          id: quizQuestions.id,
          hash: quizQuestions.contentHash,
          active: quizQuestions.active,
        })
        .from(quizQuestions)
        .all()
        .map((r) => [r.id, r]),
    );
    const res = { ...base };
    const inBank = new Set<string>();
    for (const q of bank.questions) {
      inBank.add(q.id);
      const json = JSON.stringify(q);
      const hash = sha256(json);
      const prev = existing.get(q.id);
      const values = {
        difficulty: q.difficulty,
        category: q.category,
        questionJson: json,
        contentHash: hash,
        active: 1,
        bankTitle: bank.title,
        bankVersion: bank.version,
        importedAt: at,
      };
      if (!prev) {
        t.insert(quizQuestions)
          .values({ id: q.id, ...values })
          .run();
        res.added++;
      } else if (prev.hash !== hash || prev.active !== 1) {
        t.update(quizQuestions).set(values).where(eq(quizQuestions.id, q.id)).run();
        res.updated++;
      } else {
        res.unchanged++;
      }
    }
    for (const [id, r] of existing) {
      if (!inBank.has(id) && r.active === 1) {
        t.update(quizQuestions).set({ active: 0 }).where(eq(quizQuestions.id, id)).run();
        res.deactivated++;
      }
    }
    // Counts only: the audit log never holds questions or answers.
    writeAudit(t, {
      action: 'quiz.bank_imported',
      actor,
      targetType: 'quiz_bank',
      targetId: `${bank.title} ${bank.version}`,
      payload: {
        added: res.added,
        updated: res.updated,
        unchanged: res.unchanged,
        deactivated: res.deactivated,
        warnings: res.warnings.length,
      },
      at,
    });
    return { ok: true, ...res, active: activeCount(t) };
  });
}

function activeCount(db: Db): number {
  return db
    .select({ id: quizQuestions.id })
    .from(quizQuestions)
    .where(eq(quizQuestions.active, 1))
    .all().length;
}

export interface BankStatus {
  active: number;
  perLevel: Record<string, number>;
  /** Active questions not played yet in the current cycle. */
  unused: number;
  bank: { title: string; version: string; importedAt: number } | null;
}

export function quizBankStatus(db: Db): BankStatus {
  const rows = db
    .select({
      id: quizQuestions.id,
      difficulty: quizQuestions.difficulty,
      title: quizQuestions.bankTitle,
      version: quizQuestions.bankVersion,
      importedAt: quizQuestions.importedAt,
    })
    .from(quizQuestions)
    .where(eq(quizQuestions.active, 1))
    .all();
  const perLevel: Record<string, number> = {};
  for (const r of rows) perLevel[r.difficulty] = (perLevel[r.difficulty] ?? 0) + 1;
  const used = usedQuestionIds(db);
  const latest = rows.reduce<(typeof rows)[number] | null>(
    (a, r) => (!a || r.importedAt > a.importedAt ? r : a),
    null,
  );
  return {
    active: rows.length,
    perLevel,
    unused: rows.filter((r) => !used.has(r.id)).length,
    bank: latest
      ? { title: latest.title, version: latest.version, importedAt: latest.importedAt }
      : null,
  };
}

function usedQuestionIds(db: Db): Set<string> {
  return new Set(
    db
      .select({ q: quizQuestionUsage.questionId })
      .from(quizQuestionUsage)
      .all()
      .map((r) => r.q),
  );
}

// ---------------------------------------------------------------- sessions

type EventType = 'join' | 'question' | 'answer' | 'close' | 'void' | 'finish' | 'abandon';
type Status = 'lobby' | 'running' | 'finished' | 'rewarded' | 'abandoned';

interface Session {
  id: string;
  mode: 'production' | 'demo';
  seed: number;
  rules: QuizRules;
  status: Status;
  seasonId: number | null;
  createdAt: number;
  finishedAt: number | null;
  rewardSessionId: number | null;
}

export interface LiveQuiz {
  session: Session;
  game: QuizGame;
  events: Array<{ seq: number; type: EventType; at: number; payload: Record<string, unknown> }>;
}

const LIVE: Status[] = ['lobby', 'running'];

/** The quiz being played (lobby or running), if any. */
export function activeQuizId(db: Db): string | null {
  const row = db
    .select({ id: quizLiveSessions.id })
    .from(quizLiveSessions)
    .where(inArray(quizLiveSessions.status, LIVE))
    .get();
  return row?.id ?? null;
}

/** The most recent session (any status), for the panel and the overlay. */
export function latestQuizId(db: Db): string | null {
  const row = db
    .select({ id: quizLiveSessions.id })
    .from(quizLiveSessions)
    .orderBy(asc(quizLiveSessions.createdAt))
    .all()
    .at(-1);
  return row?.id ?? null;
}

/**
 * Start a new quiz in its lobby. The pool is every active question not played
 * in previous sessions; when the bank is exhausted, a new cycle starts with all
 * of them. Seed from node:crypto.
 */
export function createQuiz(db: Db, actor: string, at: number): LiveQuiz {
  at = Math.trunc(at);
  const id = db.transaction((tx) => {
    const t = tx as unknown as Db;
    if (activeQuizId(t)) {
      throw new DomainError('INVALID_STATE_TRANSITION', 'a quiz is already being played');
    }
    const active = t
      .select({ id: quizQuestions.id, json: quizQuestions.questionJson })
      .from(quizQuestions)
      .where(eq(quizQuestions.active, 1))
      .all();
    if (active.length === 0) {
      throw new DomainError('NOT_FOUND', 'import the question bank first');
    }
    const used = usedQuestionIds(t);
    const fresh = active.filter((q) => !used.has(q.id));
    const pool = (fresh.length > 0 ? fresh : active).map((q) => JSON.parse(q.json) as QuizQuestion);
    const config = getActiveConfig(t, at);
    const rules: QuizRules = {
      ...DEFAULT_QUIZ_RULES,
      subscriberShield: config.quiz.subscriberShieldEnabled,
    };
    const sid = randomUUID();
    t.insert(quizLiveSessions)
      .values({
        id: sid,
        mode: getEnvironment(t),
        seed: randomInt(1, 2 ** 31 - 1),
        rulesJson: JSON.stringify(rules),
        poolJson: JSON.stringify(pool),
        status: 'lobby',
        seasonId: null,
        createdAt: at,
        updatedAt: at,
      })
      .run();
    writeAudit(t, {
      action: 'quiz.created',
      actor,
      targetType: 'quiz',
      targetId: sid,
      payload: { pool: pool.length, newCycle: fresh.length === 0, shield: rules.subscriberShield },
      at,
    });
    return sid;
  });
  return loadQuiz(db, id);
}

/** Rebuild a session by replaying its events through the engine (crash recovery). */
export function loadQuiz(db: Db, id: string): LiveQuiz {
  const row = db.select().from(quizLiveSessions).where(eq(quizLiveSessions.id, id)).get();
  if (!row) throw new DomainError('NOT_FOUND', 'quiz not found');
  const rules = JSON.parse(row.rulesJson) as QuizRules;
  const pool = (JSON.parse(row.poolJson) as unknown[]).map((q) => questionSchema.parse(q));
  const game = new QuizGame(pool, rules, row.seed);
  const events = db
    .select()
    .from(quizLiveEvents)
    .where(eq(quizLiveEvents.sessionId, id))
    .orderBy(asc(quizLiveEvents.seq))
    .all()
    .map((e) => ({
      seq: e.seq,
      type: e.type as EventType,
      at: e.at,
      payload: JSON.parse(e.payloadJson) as Record<string, unknown>,
    }));
  for (const e of events) applyEvent(game, e);
  return {
    session: {
      id: row.id,
      mode: row.mode as Session['mode'],
      seed: row.seed,
      rules,
      status: row.status as Status,
      seasonId: row.seasonId,
      createdAt: row.createdAt,
      finishedAt: row.finishedAt,
      rewardSessionId: row.rewardSessionId,
    },
    game,
    events,
  };
}

function applyEvent(
  game: QuizGame,
  e: { type: EventType; at: number; payload: Record<string, unknown> },
): void {
  const p = e.payload;
  switch (e.type) {
    case 'join':
      if (
        !game.join({
          userId: Number(p.userId),
          displayName: String(p.name),
          isSubscriber: p.sub === true,
        })
      ) {
        throw new DomainError('INTEGRITY_ERROR', 'quiz replay diverged (join)');
      }
      return;
    case 'question': {
      const q = game.startQuestion(e.at);
      if (q.question.id !== p.questionId) {
        throw new DomainError('INTEGRITY_ERROR', 'quiz replay diverged (question)');
      }
      return;
    }
    case 'answer':
      if (game.submitAnswer(Number(p.userId), String(p.label), e.at) !== 'accepted') {
        throw new DomainError('INTEGRITY_ERROR', 'quiz replay diverged (answer)');
      }
      return;
    case 'close':
      game.closeQuestion(e.at);
      return;
    case 'void':
      game.voidQuestion();
      return;
    case 'finish':
    case 'abandon':
      return;
  }
}

function append(
  t: Db,
  quiz: LiveQuiz,
  type: EventType,
  payload: Record<string, unknown>,
  at: number,
): void {
  const seq = quiz.events.length + 1;
  t.insert(quizLiveEvents)
    .values({ sessionId: quiz.session.id, seq, type, payloadJson: JSON.stringify(payload), at })
    .run();
  quiz.events.push({ seq, type, at, payload });
}

function live(db: Db, id: string): LiveQuiz {
  const quiz = loadQuiz(db, id);
  if (!LIVE.includes(quiz.session.status)) {
    throw new DomainError('INVALID_STATE_TRANSITION', 'this quiz is not being played');
  }
  if (quiz.session.mode !== getEnvironment(db)) {
    throw new DomainError('INTEGRITY_ERROR', 'this quiz belongs to the other mode');
  }
  return quiz;
}

function assertForward(quiz: LiveQuiz, at: number): void {
  const last = quiz.events.at(-1)?.at ?? quiz.session.createdAt;
  if (!Number.isSafeInteger(at) || at < last) {
    throw new DomainError('INVALID_ARGUMENT', 'the clock is behind the last quiz event');
  }
}

export type JoinResult = 'joined' | 'already' | 'closed';

/** A viewer joins in the lobby (`!join`). */
export function joinQuiz(
  db: Db,
  id: string,
  viewer: { userId: number; displayName: string; isSubscriber: boolean },
  at: number,
): JoinResult {
  at = Math.trunc(at);
  return db.transaction((tx) => {
    const t = tx as unknown as Db;
    const quiz = live(t, id);
    if (quiz.game.phase !== 'LOBBY') return 'closed';
    if (quiz.game.players.has(viewer.userId)) return 'already';
    assertForward(quiz, at);
    const u = t.select({ id: users.id }).from(users).where(eq(users.id, viewer.userId)).get();
    if (!u) throw new DomainError('NOT_FOUND', 'unknown viewer');
    append(
      t,
      quiz,
      'join',
      { userId: viewer.userId, name: viewer.displayName, sub: viewer.isSubscriber },
      at,
    );
    return 'joined';
  });
}

/** Show the next question (from the lobby, or after a reveal). */
export function nextQuestion(db: Db, id: string, actor: string, at: number): LiveQuiz {
  at = Math.trunc(at);
  db.transaction((tx) => {
    const t = tx as unknown as Db;
    const quiz = live(t, id);
    assertForward(quiz, at);
    const q = quiz.game.startQuestion(at); // validates phase and minimum players
    append(t, quiz, 'question', { questionId: q.question.id }, at);
    t.insert(quizQuestionUsage)
      .values({ questionId: q.question.id, sessionId: id, usedAt: at })
      .run();
    if (quiz.session.status === 'lobby') {
      t.update(quizLiveSessions)
        .set({ status: 'running', updatedAt: at })
        .where(eq(quizLiveSessions.id, id))
        .run();
      writeAudit(t, {
        action: 'quiz.started',
        actor,
        targetType: 'quiz',
        targetId: id,
        payload: { players: quiz.game.players.size },
        at,
      });
    }
  });
  return loadQuiz(db, id);
}

/**
 * A chat answer. Only the first valid answer inside the window counts; only
 * accepted answers are stored. `at` is the chat message's send time.
 */
export function answerQuiz(db: Db, id: string, userId: number, raw: string, at: number) {
  at = Math.trunc(at);
  return db.transaction((tx) => {
    const t = tx as unknown as Db;
    const quiz = live(t, id);
    const res = quiz.game.submitAnswer(userId, raw, at);
    if (res === 'accepted') {
      const label = quiz.game.current!.answers.get(userId)!.label;
      // Stored with its own send time (answers may arrive out of order); the
      // engine already checked it lies inside this question's window.
      append(t, quiz, 'answer', { userId, label }, at);
    }
    return res;
  });
}

/** Close the open question once its window has passed: scores, shields, crashes. */
export function closeQuizQuestion(db: Db, id: string, actor: string, at: number): QuestionOutcome {
  at = Math.trunc(at);
  return db.transaction((tx) => {
    const t = tx as unknown as Db;
    const quiz = live(t, id);
    assertForward(quiz, at);
    const outcome = quiz.game.closeQuestion(at);
    append(t, quiz, 'close', {}, at);
    if (quiz.game.phase === 'FINISHED') finish(t, quiz, actor, at);
    return outcome;
  });
}

/** The host voids the open question (audited): nobody scores or falls. */
export function voidQuizQuestion(
  db: Db,
  id: string,
  actor: string,
  reason: string,
  at: number,
): QuestionOutcome {
  at = Math.trunc(at);
  if (reason.trim().length < 3) throw new DomainError('AUDIT_REASON_REQUIRED', 'reason required');
  return db.transaction((tx) => {
    const t = tx as unknown as Db;
    const quiz = live(t, id);
    assertForward(quiz, at);
    const outcome = quiz.game.voidQuestion();
    append(t, quiz, 'void', {}, at);
    writeAudit(t, {
      action: 'quiz.question_voided',
      actor,
      targetType: 'quiz',
      targetId: id,
      payload: { number: outcome.number, questionId: outcome.questionId, reason: reason.trim() },
      at,
    });
    if (quiz.game.phase === 'FINISHED') finish(t, quiz, actor, at);
    return outcome;
  });
}

function finish(t: Db, quiz: LiveQuiz, actor: string, at: number): void {
  append(t, quiz, 'finish', {}, at);
  t.update(quizLiveSessions)
    .set({ status: 'finished', finishedAt: at, updatedAt: at })
    .where(eq(quizLiveSessions.id, quiz.session.id))
    .run();
  writeAudit(t, {
    action: 'quiz.finished',
    actor,
    targetType: 'quiz',
    targetId: quiz.session.id,
    payload: { podium: quiz.game.podium(), questions: quiz.game.outcomes.length },
    at,
  });
}

/** End the quiz early without rewards (audited). */
export function abandonQuiz(db: Db, id: string, actor: string, reason: string, at: number): void {
  at = Math.trunc(at);
  if (reason.trim().length < 3) throw new DomainError('AUDIT_REASON_REQUIRED', 'reason required');
  db.transaction((tx) => {
    const t = tx as unknown as Db;
    const quiz = loadQuiz(t, id);
    if (!['lobby', 'running', 'finished'].includes(quiz.session.status)) {
      throw new DomainError('INVALID_STATE_TRANSITION', 'this quiz cannot be abandoned');
    }
    if (LIVE.includes(quiz.session.status)) append(t, quiz, 'abandon', {}, at);
    t.update(quizLiveSessions)
      .set({ status: 'abandoned', updatedAt: at })
      .where(eq(quizLiveSessions.id, id))
      .run();
    writeAudit(t, {
      action: 'quiz.abandoned',
      actor,
      targetType: 'quiz',
      targetId: id,
      payload: { reason: reason.trim(), status: quiz.session.status },
      at,
    });
  });
}

/**
 * Give the podium its tickets (6/4/2 by default, from the server config only),
 * once, into the giveaway season that is OPEN now. Uses `awardQuizPodium`, so
 * the earning switches, the season window and the one-reward-per-quiz rule
 * all apply.
 */
export function rewardQuiz(db: Db, id: string, actor: string, at: number) {
  at = Math.trunc(at);
  const quiz = loadQuiz(db, id);
  if (quiz.session.status !== 'finished') {
    throw new DomainError('INVALID_STATE_TRANSITION', 'the quiz has not finished');
  }
  if (quiz.session.mode !== getEnvironment(db)) {
    throw new DomainError('INTEGRITY_ERROR', 'this quiz belongs to the other mode');
  }
  const season = getOpenSeason(db);
  if (!season) throw new DomainError('SEASON_LOCKED', 'no giveaway is open to receive the tickets');
  const result = awardQuizPodium(db, getActiveConfig(db, at), {
    quizId: `live:${id}`,
    eventId: `quiz-live:${id}`,
    seasonId: season.id,
    completedAt: quiz.session.finishedAt ?? at,
    results: quiz.game.podium(),
    at,
  });
  db.transaction((tx) => {
    const t = tx as unknown as Db;
    t.update(quizLiveSessions)
      .set({ status: 'rewarded', seasonId: season.id, updatedAt: at })
      .where(and(eq(quizLiveSessions.id, id), eq(quizLiveSessions.status, 'finished')))
      .run();
    writeAudit(t, {
      action: 'quiz.rewarded',
      actor,
      targetType: 'quiz',
      targetId: id,
      payload: { seasonId: season.id, status: result.status, awarded: result.awarded },
      at,
    });
  });
  return result;
}

// ---------------------------------------------------------------- presentation

export interface QuizViewPlayer {
  userId: number;
  name: string;
  alive: boolean;
  shields: number;
  score: number;
  eliminatedAt: number | null;
}

/**
 * What the panel and the overlay may show. The correct answer appears only
 * after the question is closed (review: never before its scheduled reveal).
 */
export interface QuizView {
  id: string;
  mode: 'production' | 'demo';
  status: Status;
  phase: QuizGame['phase'];
  players: QuizViewPlayer[];
  alive: number;
  question: {
    number: number;
    level: string;
    category: string;
    text: string;
    options: Array<{ label: OptionId; text: string }>;
    openedAt: number;
    closesAt: number;
    answered: number;
    /** Only once closed. */
    correctLabel: OptionId | null;
    explanation: string | null;
  } | null;
  last: QuestionOutcome | null;
  podium: Array<{ position: number; userId: number; name: string; score: number }>;
  questionsPlayed: number;
}

export function quizView(quiz: LiveQuiz): QuizView {
  const { game, session } = quiz;
  const c = game.current;
  const revealed = !!c && game.phase !== 'QUESTION';
  const name = (uid: number) => game.players.get(uid)?.displayName ?? '';
  return {
    id: session.id,
    mode: session.mode,
    status: session.status,
    phase: game.phase,
    players: [...game.players.values()].map((p) => ({
      userId: p.userId,
      name: p.displayName,
      alive: p.alive,
      shields: p.shields,
      score: p.score,
      eliminatedAt: p.eliminatedAt,
    })),
    alive: game.alivePlayers().length,
    question: c
      ? {
          number: c.number,
          level: c.question.difficulty,
          category: c.question.category,
          text: c.question.question,
          options: c.options.map((o) => ({ label: o.label, text: o.text })),
          openedAt: c.openedAt,
          closesAt: c.closesAt,
          answered: c.answers.size,
          correctLabel: revealed ? c.correctLabel : null,
          explanation: revealed ? c.question.explanation || null : null,
        }
      : null,
    last: game.outcomes.at(-1) ?? null,
    podium:
      game.phase === 'FINISHED' ? game.podium().map((p) => ({ ...p, name: name(p.userId) })) : [],
    questionsPlayed: game.outcomes.length,
  };
}

/**
 * QR-044 shared contract: the QUIZ! only emits cues; ChatGPT's engine plays
 * them. Stable ids (`<session>:<seq>:<cue>`), generation = session id, and
 * each cue's time is on the presentation timeline. Only cues whose time has
 * come (`at <= now`) are returned, so a cue can never announce a reveal early.
 */
export function quizAudioEvents(quiz: LiveQuiz, now: number): AudioEvent[] {
  const out: AudioEvent[] = [];
  const gen = quiz.session.id;
  const push = (seq: number | string, cue: AudioCue, at: number) => {
    if (at <= now) out.push({ id: `${gen}:${seq}:${cue}`, generation: gen, cue, at });
  };
  push(0, 'quiz.welcome', quiz.session.createdAt);
  let outcomeIdx = 0;
  for (const e of quiz.events) {
    if (e.type === 'question') {
      push(e.seq, 'quiz.question', e.at);
      const closesAt = e.at + quiz.session.rules.answerWindowMs;
      // Countdown: the last 5 seconds of the answer window.
      push(`${e.seq}-cd`, 'quiz.countdown', closesAt - 5_000);
    } else if (e.type === 'close') {
      const o = quiz.game.outcomes[outcomeIdx++];
      if (!o) continue;
      push(e.seq, o.correct.length > 0 ? 'quiz.correct' : 'quiz.incorrect', e.at);
      if (o.eliminated.length > 0) push(`${e.seq}-x`, 'quiz.elimination', e.at);
    } else if (e.type === 'void') {
      outcomeIdx++;
    } else if (e.type === 'finish') {
      push(e.seq, 'quiz.podium', e.at);
    } else if (e.type === 'abandon') {
      push(e.seq, 'quiz.end', e.at);
    }
  }
  return out;
}

// ---------------------------------------------------------------- results import

export interface ImportedResult {
  twitchUserId: string;
  username: string;
  position: number;
  score: number;
}

export interface ResultsPreview {
  quizId: string;
  completedAt: number;
  rows: Array<ImportedResult & { userId: number | null; tickets: number; problem: string | null }>;
  ok: boolean;
}

/**
 * Parse an external quiz result (spec §13): the JSON payload
 * `{eventId?, quizId, completedAt, results:[{twitchUserId, username, position, score}]}`
 * or a CSV with header `twitchUserId,username,position,score` (quiz id and
 * completion time are then given by the owner). Ticket amounts are never read
 * from the file.
 */
export function parseQuizResults(
  text: string,
  kind: 'json' | 'csv',
  meta?: { quizId: string; completedAt: number },
): { quizId: string; completedAt: number; results: ImportedResult[] } {
  if (kind === 'json') {
    let data: unknown;
    try {
      data = JSON.parse(text);
    } catch {
      throw new DomainError('INVALID_ARGUMENT', 'the file is not valid JSON');
    }
    const d = data as Record<string, unknown>;
    const quizId = String(d.quizId ?? '');
    const completedAt = Date.parse(String(d.completedAt ?? ''));
    const results = Array.isArray(d.results) ? d.results : [];
    if (!quizId || !Number.isFinite(completedAt)) {
      throw new DomainError('INVALID_ARGUMENT', 'quizId and completedAt are required');
    }
    return { quizId, completedAt, results: results.map(resultRow) };
  }
  if (!meta?.quizId || !Number.isFinite(meta.completedAt)) {
    throw new DomainError('INVALID_ARGUMENT', 'quiz id and completion time are required');
  }
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  const header = (lines.shift() ?? '').split(',').map((h) => h.trim());
  const col = (name: string) => header.indexOf(name);
  if (['twitchUserId', 'username', 'position', 'score'].some((h) => col(h) < 0)) {
    throw new DomainError(
      'INVALID_ARGUMENT',
      'CSV header must be twitchUserId,username,position,score',
    );
  }
  return {
    quizId: meta.quizId,
    completedAt: meta.completedAt,
    results: lines.map((l) => {
      const c = l.split(',').map((x) => x.trim());
      return resultRow({
        twitchUserId: c[col('twitchUserId')],
        username: c[col('username')],
        position: c[col('position')],
        score: c[col('score')],
      });
    }),
  };
}

function resultRow(r: unknown): ImportedResult {
  const o = (r ?? {}) as Record<string, unknown>;
  return {
    twitchUserId: String(o.twitchUserId ?? ''),
    username: String(o.username ?? '').slice(0, 60),
    position: Number(o.position),
    score: Number(o.score),
  };
}

/** Preview before confirming: who is who, what each podium place receives, problems. */
export function previewQuizResults(
  db: Db,
  parsed: { quizId: string; completedAt: number; results: ImportedResult[] },
  at: number,
): ResultsPreview {
  const table = getActiveConfig(db, at).quiz.podiumTickets;
  const tickets = (p: number) =>
    p === 1 ? table.first : p === 2 ? table.second : p === 3 ? table.third : 0;
  const seenPos = new Set<number>();
  const seenUser = new Set<string>();
  const rows = parsed.results.map((r) => {
    let problem: string | null = null;
    if (!/^[0-9]{1,20}$/.test(r.twitchUserId)) problem = 'invalid_twitch_id';
    else if (!Number.isSafeInteger(r.position) || r.position < 1) problem = 'invalid_position';
    else if (!Number.isSafeInteger(r.score)) problem = 'invalid_score';
    else if (seenPos.has(r.position)) problem = 'duplicate_position';
    else if (seenUser.has(r.twitchUserId)) problem = 'duplicate_player';
    seenPos.add(r.position);
    seenUser.add(r.twitchUserId);
    const u = db
      .select({ id: users.id })
      .from(users)
      .where(eq(users.twitchUserId, r.twitchUserId))
      .get();
    if (!problem && !u) problem = 'unknown_viewer';
    return { ...r, userId: u?.id ?? null, tickets: problem ? 0 : tickets(r.position), problem };
  });
  const podium = rows.filter((r) => r.position >= 1 && r.position <= 3);
  const ok =
    parsed.completedAt <= at + 5 * 60_000 &&
    podium.length > 0 &&
    rows.every((r) => r.problem === null);
  return { quizId: parsed.quizId, completedAt: parsed.completedAt, rows, ok };
}

/** Confirm a previewed import: awards once per external quiz id (server config amounts). */
export function confirmQuizResults(db: Db, preview: ResultsPreview, actor: string, at: number) {
  at = Math.trunc(at);
  if (!preview.ok)
    throw new DomainError('INVALID_ARGUMENT', 'fix the problems in the preview first');
  const season = getOpenSeason(db);
  if (!season) throw new DomainError('SEASON_LOCKED', 'no giveaway is open to receive the tickets');
  const result = awardQuizPodium(db, getActiveConfig(db, at), {
    quizId: `import:${preview.quizId}`,
    eventId: `quiz-import:${preview.quizId}`,
    seasonId: season.id,
    completedAt: preview.completedAt,
    results: preview.rows.map((r) => ({ userId: r.userId!, position: r.position, score: r.score })),
    at,
  });
  writeAudit(db, {
    action: 'quiz.results_imported',
    actor,
    targetType: 'quiz',
    targetId: preview.quizId,
    payload: { seasonId: season.id, status: result.status, awarded: result.awarded },
    at,
  });
  return result;
}

// ---------------------------------------------------------------- OBS source

/**
 * QR-027: the sanitized public state for the OBS quiz source. Twitch display
 * names, flags and the question on screen; the correct letter only once the
 * question is closed; no ids, no individual answers, no bank.
 */
export function quizPublicState(quiz: LiveQuiz): QuizInput {
  const v = quizView(quiz);
  const order = [...quiz.game.players.values()].sort((a, b) => a.joinOrder - b.joinOrder);
  const pilots = order.slice(0, QUIZ_OVERLAY_MAX_PILOTS).map((p) => ({
    n: p.joinOrder,
    name: p.displayName.slice(0, 25),
    alive: p.alive,
    shields: p.shields,
    crashedAt: p.eliminatedAt,
  }));
  const last = v.last;
  const lastNumber = v.question?.number ?? null;
  const crashed =
    last && last.number === lastNumber && v.phase !== 'QUESTION'
      ? last.eliminated
          .map((uid) => quiz.game.players.get(uid)?.joinOrder)
          .filter((n): n is number => n !== undefined)
      : [];
  return {
    session: v.id,
    mode: v.mode,
    phase: v.status === 'abandoned' ? 'ABANDONED' : v.phase,
    pilots,
    hiddenPilots: Math.max(0, order.length - pilots.length),
    alive: v.alive,
    question: v.question
      ? {
          number: v.question.number,
          level: v.question.level,
          category: v.question.category,
          text: v.question.text,
          options: v.question.options,
          openedAt: v.question.openedAt,
          closesAt: v.question.closesAt,
          answered: v.question.answered,
          correctLabel: v.phase === 'QUESTION' ? null : v.question.correctLabel,
          explanation: v.phase === 'QUESTION' ? null : v.question.explanation,
          voided: !!(last && last.number === v.question.number && last.voidedByHost),
        }
      : null,
    crashed,
    podium: v.podium.map((p) => ({
      position: p.position,
      name: p.name.slice(0, 25),
      score: p.score,
    })),
  };
}

/**
 * The quiz the OBS source and the panel follow: the live one, else the most
 * recent one if it ended less than `keepMs` ago (so the podium stays on screen).
 */
export function currentQuiz(db: Db, now: number, keepMs = 10 * 60_000): LiveQuiz | null {
  const id = activeQuizId(db) ?? latestQuizId(db);
  if (!id) return null;
  const quiz = loadQuiz(db, id);
  if (LIVE.includes(quiz.session.status)) return quiz;
  const row = db
    .select({ updatedAt: quizLiveSessions.updatedAt })
    .from(quizLiveSessions)
    .where(eq(quizLiveSessions.id, id))
    .get();
  return row && now - row.updatedAt <= keepMs ? quiz : null;
}

/** Auto-close: the open question whose window has passed (null if nothing to do). */
export function quizDue(db: Db, now: number): string | null {
  const id = activeQuizId(db);
  if (!id) return null;
  const quiz = loadQuiz(db, id);
  const c = quiz.game.current;
  return quiz.game.phase === 'QUESTION' && c && now >= c.closesAt ? id : null;
}

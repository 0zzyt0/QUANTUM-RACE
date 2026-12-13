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
import { and, asc, eq, inArray, max } from 'drizzle-orm';
import {
  type Db,
  earningEnabledAt,
  getActiveConfig,
  getEnvironment,
  walletEnabled,
  quizLiveEvents,
  quizLiveSessions,
  quizQuestions,
  quizQuestionUsage,
  quizResults,
  quizSessions,
  quizWalletRewards,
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
import {
  awardQuizPodium,
  awardStandaloneQuizPodium,
  getOpenSeason,
} from '@quantum-race/ticket-engine';
import {
  DEFAULT_SHIP,
  type ShipId,
  type AudioCue,
  type AudioEvent,
  DomainError,
  QUIZ_OVERLAY_MAX_PILOTS,
} from '@quantum-race/shared';
import type { QuizInput } from '@quantum-race/overlay-server';

/** QUIZ! audio uses the QR-044 shared contract (cues only; playback is QR-044's). */
type QuizCue = Extract<AudioCue, `quiz.${string}`>;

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
  const used = usedQuestionIds(db, currentCycle(db));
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

/** The question cycle of the most recent session (1 before any session). */
function currentCycle(db: Db): number {
  return (
    db
      .select({ c: max(quizLiveSessions.cycle) })
      .from(quizLiveSessions)
      .get()?.c ?? 1
  );
}

/** Questions already played in a cycle (review Q3: cycles are durable). */
function usedQuestionIds(db: Db, cycle: number): Set<string> {
  return new Set(
    db
      .select({ q: quizQuestionUsage.questionId })
      .from(quizQuestionUsage)
      .innerJoin(quizLiveSessions, eq(quizLiveSessions.id, quizQuestionUsage.sessionId))
      .where(eq(quizLiveSessions.cycle, cycle))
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
  cycle: number;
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
 * yet in the current cycle; when the cycle is exhausted, the session opens the
 * next cycle with all active questions (stored on the session, so it lasts).
 * The pool is ordered by question id (deterministic); seed from node:crypto.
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
      .orderBy(asc(quizQuestions.id))
      .all();
    if (active.length === 0) {
      throw new DomainError('NOT_FOUND', 'import the question bank first');
    }
    const cycle = currentCycle(t);
    const used = usedQuestionIds(t, cycle);
    const fresh = active.filter((q) => !used.has(q.id));
    const newCycle = fresh.length === 0;
    const pool = (newCycle ? active : fresh).map((q) => JSON.parse(q.json) as QuizQuestion);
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
        cycle: newCycle ? cycle + 1 : cycle,
      })
      .run();
    writeAudit(t, {
      action: 'quiz.created',
      actor,
      targetType: 'quiz',
      targetId: sid,
      payload: {
        pool: pool.length,
        cycle: newCycle ? cycle + 1 : cycle,
        newCycle,
        shield: rules.subscriberShield,
      },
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
  replay(game, events, row.status as Status);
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
      cycle: row.cycle,
    },
    game,
    events,
  };
}

const diverged = (what: string): never => {
  throw new DomainError('INTEGRITY_ERROR', `quiz replay diverged (${what})`);
};

/** Payload keys allowed per event type, with their checks (review Q4: strict types). */
const PAYLOAD: Record<EventType, Record<string, (v: unknown) => boolean>> = {
  join: {
    userId: (v) => Number.isSafeInteger(v) && (v as number) > 0,
    name: (v) => typeof v === 'string' && v.length > 0 && v.length <= 100,
    sub: (v) => typeof v === 'boolean',
  },
  question: { questionId: (v) => typeof v === 'string' && v.length > 0 && v.length <= 100 },
  answer: {
    userId: (v) => Number.isSafeInteger(v) && (v as number) > 0,
    label: (v) => v === 'A' || v === 'B' || v === 'C' || v === 'D',
  },
  close: {},
  void: {},
  finish: {},
  abandon: {},
};

function checkPayload(type: EventType, p: Record<string, unknown>): void {
  const spec = PAYLOAD[type];
  if (!spec) diverged('event type');
  const keys = Object.keys(p);
  if (keys.length !== Object.keys(spec).length) diverged(`${type} payload`);
  for (const k of keys) if (!spec[k] || !spec[k](p[k])) diverged(`${type} payload`);
}

/**
 * Rebuild the game from its events and check that the stored status agrees
 * with them (review Q4): numbered 1…n, strict payloads, `finish` only when the
 * engine says the game is over, nothing after a terminal event.
 */
function replay(
  game: QuizGame,
  events: Array<{ seq: number; type: EventType; at: number; payload: Record<string, unknown> }>,
  status: Status,
): void {
  let terminal: 'finish' | 'abandon' | null = null;
  events.forEach((e, i) => {
    if (e.seq !== i + 1 || !Number.isSafeInteger(e.at)) diverged('sequence');
    if (terminal) diverged('event after the end');
    checkPayload(e.type, e.payload);
    const p = e.payload;
    switch (e.type) {
      case 'join':
        if (
          game.phase !== 'LOBBY' ||
          !game.join({
            userId: p.userId as number,
            displayName: p.name as string,
            isSubscriber: p.sub as boolean,
          })
        ) {
          diverged('join');
        }
        return;
      case 'question': {
        const q = game.startQuestion(e.at);
        if (q.question.id !== p.questionId) diverged('question');
        return;
      }
      case 'answer':
        if (game.submitAnswer(p.userId as number, p.label as string, e.at) !== 'accepted') {
          diverged('answer');
        }
        return;
      case 'close':
        game.closeQuestion(e.at);
        return;
      case 'void':
        game.voidQuestion();
        return;
      case 'finish':
        if (game.phase !== 'FINISHED') diverged('finish');
        terminal = 'finish';
        return;
      case 'abandon':
        if (game.phase === 'FINISHED') diverged('abandon');
        terminal = 'abandon';
        return;
    }
  });
  const ok =
    status === 'lobby'
      ? game.phase === 'LOBBY' && !terminal
      : status === 'running'
        ? game.phase !== 'LOBBY' && game.phase !== 'FINISHED' && !terminal
        : status === 'finished' || status === 'rewarded'
          ? terminal === 'finish'
          : terminal !== null; // abandoned: from the game (abandon) or after it ended (finish)
  if (!ok) diverged('status');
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
    // A join sent before this quiz existed (delayed chat) never enters it.
    if (quiz.game.phase !== 'LOBBY' || at < quiz.session.createdAt) return 'closed';
    if (quiz.game.players.has(viewer.userId)) return 'already';
    // Joins are stored in arrival order; keep their time from going backwards.
    at = Math.max(at, quiz.events.at(-1)?.at ?? quiz.session.createdAt);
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
 * An earlier reward record for `quizId`: it must be exactly this podium
 * (same event id, players, places and scores), else the data is inconsistent.
 */
/** Standalone receipt comparison: a reused identifier must represent the same podium. */
function existingWalletReward(
  db: Db,
  quizId: string,
  eventId: string,
  podium: Array<{ userId: number; position: number; score: number }>,
) {
  const receipt = db
    .select()
    .from(quizWalletRewards)
    .where(eq(quizWalletRewards.quizId, quizId))
    .get();
  const byEvent = db
    .select()
    .from(quizWalletRewards)
    .where(eq(quizWalletRewards.eventId, eventId))
    .get();
  if (!receipt && !byEvent) return null;
  const signature = (rows: Array<{ userId: number; position: number; score: number }>) =>
    rows
      .filter((r) => r.position >= 1 && r.position <= 3)
      .map((r) => `${r.position}:${r.userId}:${r.score}`)
      .sort()
      .join();
  if (
    !receipt ||
    byEvent?.id !== receipt.id ||
    receipt.eventId !== eventId ||
    signature(JSON.parse(receipt.resultsJson)) !== signature(podium)
  ) {
    throw new DomainError(
      'INTEGRITY_ERROR',
      'this quiz was already rewarded with different results',
    );
  }
  return receipt;
}

function existingReward(
  t: Db,
  quizId: string,
  eventId: string,
  podium: Array<{ userId: number; position: number; score: number }>,
): { id: number; seasonId: number } | null {
  const rec = t
    .select({ id: quizSessions.id, eventId: quizSessions.eventId, seasonId: quizSessions.seasonId })
    .from(quizSessions)
    .where(eq(quizSessions.quizId, quizId))
    .get();
  const byEvent = t
    .select({ id: quizSessions.id })
    .from(quizSessions)
    .where(eq(quizSessions.eventId, eventId))
    .get();
  if (!rec && !byEvent) return null;
  const key = (r: { userId: number; position: number; score: number }) =>
    `${r.position}:${r.userId}:${r.score}`;
  const want = podium
    .filter((r) => r.position >= 1 && r.position <= 3)
    .map(key)
    .sort();
  const have = rec
    ? t
        .select({
          userId: quizResults.userId,
          position: quizResults.position,
          score: quizResults.score,
        })
        .from(quizResults)
        .where(eq(quizResults.quizSessionId, rec.id))
        .all()
        .map(key)
        .sort()
    : [];
  if (!rec || rec.eventId !== eventId || byEvent?.id !== rec.id || have.join() !== want.join()) {
    throw new DomainError(
      'INTEGRITY_ERROR',
      'this quiz was already rewarded with different results',
    );
  }
  return { id: rec.id, seasonId: rec.seasonId };
}

/**
 * Give the podium its tickets (6/4/2 by default, from the server config only),
 * once, into the giveaway season that is OPEN now. Review Q1: the award, the
 * session status, its link to the reward record and the audit entry are one
 * transaction; ticket earning switched off refuses (nothing is marked); a
 * previous award is only accepted if it is exactly this podium, and then the
 * session is linked to it (its own season), never paid again.
 */
/**
 * What the owner is asked to confirm before a podium reward (re-review L1):
 * built from the EXACT session requested, never from "the current quiz".
 * `key` binds the session, mode, podium, receiving season, rule version and
 * ticket amounts; `rewardQuiz` refuses if any of them changed after the dialog.
 */
export interface RewardExpectation {
  id: string;
  podium: Array<{ position: number; name: string; score: number }>;
  tickets: { first: number; second: number; third: number };
  seasonId: number | null;
  key: string;
}

function rewardKey(
  t: Db,
  quiz: LiveQuiz,
  at: number,
): Omit<RewardExpectation, 'key'> & { key: string } {
  const name = (uid: number) => quiz.game.players.get(uid)?.displayName ?? '';
  const podium = quiz.game.podium();
  const config = getActiveConfig(t, at);
  const seasonId = walletEnabled(t) ? null : (getOpenSeason(t)?.id ?? null);
  const tickets = { ...config.quiz.podiumTickets };
  const key = sha256(
    JSON.stringify({
      id: quiz.session.id,
      mode: quiz.session.mode,
      wallet: walletEnabled(t),
      status: quiz.session.status,
      podium,
      seasonId,
      rules: config.version,
      tickets,
    }),
  );
  return {
    id: quiz.session.id,
    podium: podium.map((p) => ({ position: p.position, name: name(p.userId), score: p.score })),
    tickets,
    seasonId,
    key,
  };
}

/** The confirmation for rewarding THIS session (refuses one that cannot be rewarded). */
export function rewardExpectation(db: Db, id: string, at: number): RewardExpectation {
  const quiz = loadQuiz(db, id);
  if (quiz.session.status !== 'finished') {
    throw new DomainError('INVALID_STATE_TRANSITION', 'the quiz has not finished');
  }
  if (quiz.session.mode !== getEnvironment(db)) {
    throw new DomainError('INTEGRITY_ERROR', 'this quiz belongs to the other mode');
  }
  return rewardKey(db, quiz, Math.trunc(at));
}

export function rewardQuiz(
  db: Db,
  id: string,
  actor: string,
  at: number,
  expected?: RewardExpectation,
) {
  at = Math.trunc(at);
  return db.transaction((tx) => {
    const t = tx as unknown as Db;
    const quiz = loadQuiz(t, id);
    if (quiz.session.status !== 'finished') {
      throw new DomainError('INVALID_STATE_TRANSITION', 'the quiz has not finished');
    }
    if (quiz.session.mode !== getEnvironment(t)) {
      throw new DomainError('INTEGRITY_ERROR', 'this quiz belongs to the other mode');
    }
    if (expected && (expected.id !== id || rewardKey(t, quiz, at).key !== expected.key)) {
      throw new DomainError(
        'INVALID_STATE_TRANSITION',
        'the quiz, the open giveaway or the rules changed after the confirmation',
      );
    }
    const quizId = `live:${id}`;
    const eventId = `quiz-live:${id}`;
    const podium = quiz.game.podium();
    const prior = existingReward(t, quizId, eventId, podium);
    let status: 'applied' | 'duplicate';
    let awarded: Array<{ userId: number; tickets: number }> = [];
    let link: { id: number; seasonId: number };
    if (prior) {
      status = 'duplicate';
      link = prior;
    } else if (walletEnabled(t)) {
      const existing = existingWalletReward(t, quizId, eventId, podium);
      const result = existing
        ? {
            status: 'duplicate' as const,
            awarded: [] as Array<{ userId: number; tickets: number }>,
          }
        : awardStandaloneQuizPodium(t, getActiveConfig(t, at), {
            quizId,
            eventId,
            completedAt: quiz.session.finishedAt ?? at,
            results: podium,
            at,
          });
      if (!existing && result.status !== 'applied')
        throw new DomainError('INTEGRITY_ERROR', 'standalone podium already rewarded');
      t.update(quizLiveSessions)
        .set({ status: 'rewarded', seasonId: null, rewardSessionId: null, updatedAt: at })
        .where(and(eq(quizLiveSessions.id, id), eq(quizLiveSessions.status, 'finished')))
        .run();
      writeAudit(t, {
        action: 'quiz.rewarded',
        actor,
        targetType: 'quiz',
        targetId: id,
        payload: {
          seasonId: null,
          destination: 'wallet',
          status: result.status,
          awarded: result.awarded,
        },
        at,
      });
      return result;
    } else {
      if (!earningEnabledAt(t, 'tickets', at)) {
        throw new DomainError('SEASON_LOCKED', 'ticket earning is paused; reward the podium later');
      }
      const season = getOpenSeason(t);
      if (!season) {
        throw new DomainError('SEASON_LOCKED', 'no giveaway is open to receive the tickets');
      }
      const result = awardQuizPodium(t, getActiveConfig(t, at), {
        quizId,
        eventId,
        seasonId: season.id,
        completedAt: quiz.session.finishedAt ?? at,
        results: podium,
        at,
      });
      if (result.status !== 'applied') {
        throw new DomainError('INTEGRITY_ERROR', 'the podium reward was not applied');
      }
      status = 'applied';
      awarded = result.awarded;
      link = existingReward(t, quizId, eventId, podium)!;
    }
    t.update(quizLiveSessions)
      .set({ status: 'rewarded', seasonId: link.seasonId, rewardSessionId: link.id, updatedAt: at })
      .where(and(eq(quizLiveSessions.id, id), eq(quizLiveSessions.status, 'finished')))
      .run();
    writeAudit(t, {
      action: 'quiz.rewarded',
      actor,
      targetType: 'quiz',
      targetId: id,
      payload: { seasonId: link.seasonId, rewardSessionId: link.id, status, awarded },
      at,
    });
    return { status, awarded };
  });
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
 * them. Stable ids (`<session>:<seq>:<cue>`, ticks `<session>:<seq>:<n>:…`),
 * generation = session id, times on the authoritative event timeline. Only
 * cues whose time has come (`at <= now`) are returned, so a cue can never
 * announce a reveal early. No player ids or answers in any cue.
 *
 * Lifetimes (re-review L4) — the list only holds the CURRENT segment, so a
 * consumer can never pick up a stale cue:
 * - lobby: `quiz.welcome` (lobby music);
 * - running: `quiz.question` (music bed: from the first question until the
 *   podium/end cue or a generation change), plus the cues of the latest
 *   question only — `quiz.question_shown`, `quiz.countdown_tick` × 5 (last 5 s,
 *   only while the question is still open: none once it was closed, voided or
 *   abandoned), and at the close `quiz.answer_locked`, `quiz.ship_eliminated`
 *   (ships fell) and `quiz.round_survivors` (the game goes on);
 * - finished: the final question's `quiz.answer_locked` / `quiz.ship_eliminated`
 *   (when it ended by a close), then `quiz.podium`; abandoned (by session
 *   status, also after the end): `quiz.end` only.
 * `quiz.ship_eliminated` marks the START of the battle sequence on screen (the
 * explosions are staggered after it); it is not one cue per explosion.
 */
export function quizAudioEvents(quiz: LiveQuiz, now: number): AudioEvent[] {
  const out: AudioEvent[] = [];
  const gen = quiz.session.id;
  const push = (key: string, cue: QuizCue, at: number) => {
    if (at <= now) out.push({ id: `${gen}:${key}:${cue}`, generation: gen, cue, at });
  };
  const events = quiz.events.filter((e) => e.at <= now);
  const terminal = events.find((e) => e.type === 'finish' || e.type === 'abandon');
  // The session status decides the ending (an abandon after the end stores no event).
  if (quiz.session.status === 'abandoned') {
    const at = terminal?.at ?? quiz.events.at(-1)?.at ?? quiz.session.createdAt;
    push(String(terminal?.seq ?? 'end'), 'quiz.end', at);
    return out;
  }
  if (terminal) {
    // Finished: the last question's close cues (the final battle), then the podium.
    const close = [...events].reverse().find((e) => e.seq < terminal.seq && e.type === 'close');
    const o = quiz.game.outcomes.at(-1);
    if (close && close.seq === terminal.seq - 1) {
      push(String(close.seq), 'quiz.answer_locked', close.at);
      if (o && o.eliminated.length > 0) push(String(close.seq), 'quiz.ship_eliminated', close.at);
    }
    push(String(terminal.seq), 'quiz.podium', terminal.at);
    return out;
  }
  const questions = events.filter((e) => e.type === 'question');
  if (questions.length === 0) {
    push('0', 'quiz.welcome', quiz.session.createdAt);
    return out;
  }
  push(String(questions[0]!.seq), 'quiz.question', questions[0]!.at);
  const q = questions.at(-1)!;
  push(String(q.seq), 'quiz.question_shown', q.at);
  const end = events.find((e) => e.seq > q.seq && e.type !== 'answer');
  if (!end) {
    const closesAt = q.at + quiz.session.rules.answerWindowMs;
    for (let n = 5; n >= 1; n--) {
      const tick = closesAt - n * 1_000;
      if (tick >= q.at) push(`${q.seq}:${n}`, 'quiz.countdown_tick', tick);
    }
    return out;
  }
  if (end.type !== 'close') return out; // voided: nothing else for this question
  const number = questions.length;
  const o = quiz.game.outcomes[number - 1];
  push(String(end.seq), 'quiz.answer_locked', end.at);
  if (o && o.eliminated.length > 0) push(String(end.seq), 'quiz.ship_eliminated', end.at);
  push(String(end.seq), 'quiz.round_survivors', end.at);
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
  /** Problems of the whole file (podium with gaps, bad time…). */
  problems: string[];
  ok: boolean;
}

const MAX_RESULT_ROWS = 1000;
const QUIZ_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,99}$/;
/** Earliest completion time accepted (2020-01-01 UTC). */
const MIN_COMPLETED_AT = Date.UTC(2020, 0, 1);

/** A whole non-negative number, from a number or a string of digits; else NaN. */
function wholeNumber(v: unknown): number {
  if (typeof v === 'number') return Number.isSafeInteger(v) && v >= 0 ? v : NaN;
  if (typeof v === 'string' && /^\s*[0-9]{1,15}\s*$/.test(v)) return Number(v.trim());
  return NaN;
}

function resultRow(r: unknown): ImportedResult {
  const o = (r && typeof r === 'object' ? r : {}) as Record<string, unknown>;
  const id = o.twitchUserId;
  return {
    twitchUserId:
      typeof id === 'string'
        ? id.trim()
        : typeof id === 'number' && Number.isSafeInteger(id) && id > 0
          ? String(id)
          : '',
    username: typeof o.username === 'string' ? o.username.trim() : '',
    position: wholeNumber(o.position),
    score: wholeNumber(o.score),
  };
}

/**
 * Parse an external quiz result (spec §13): the JSON payload
 * `{eventId?, quizId, completedAt, results:[{twitchUserId, username, position, score}]}`
 * or a CSV with header `twitchUserId,username,position,score` (quiz id and
 * completion time are then given by the owner). Ticket amounts are never read
 * from the file. Malformed rows are kept and flagged in the preview (review
 * Q2), never coerced into valid values.
 */
export function parseQuizResults(
  text: string,
  kind: 'json' | 'csv',
  meta?: { quizId: string; completedAt: number },
): { quizId: string; completedAt: number; results: ImportedResult[] } {
  let quizId: string;
  let completedAt: number;
  let rows: unknown[];
  if (kind === 'json') {
    let data: unknown;
    try {
      data = JSON.parse(text);
    } catch {
      throw new DomainError('INVALID_ARGUMENT', 'the file is not valid JSON');
    }
    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      throw new DomainError('INVALID_ARGUMENT', 'the file must be a JSON object');
    }
    const d = data as Record<string, unknown>;
    quizId = typeof d.quizId === 'string' ? d.quizId.trim() : '';
    completedAt =
      typeof d.completedAt === 'string' &&
      /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})$/.test(d.completedAt)
        ? Date.parse(d.completedAt)
        : NaN;
    if (!Array.isArray(d.results)) {
      throw new DomainError('INVALID_ARGUMENT', 'results must be a list');
    }
    rows = d.results;
  } else {
    quizId = (meta?.quizId ?? '').trim();
    completedAt = meta?.completedAt ?? NaN;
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
    rows = lines.map((l) => {
      const c = l.split(',');
      if (c.length !== header.length) return {};
      const cell = (name: string) => c[col(name)]!.trim();
      return {
        twitchUserId: cell('twitchUserId'),
        username: cell('username'),
        position: cell('position'),
        score: cell('score'),
      };
    });
  }
  if (!QUIZ_ID_RE.test(quizId)) {
    throw new DomainError('INVALID_ARGUMENT', 'a valid quiz id is required');
  }
  if (!Number.isSafeInteger(completedAt)) {
    throw new DomainError('INVALID_ARGUMENT', 'a valid completion time is required');
  }
  if (rows.length === 0 || rows.length > MAX_RESULT_ROWS) {
    throw new DomainError('INVALID_ARGUMENT', `between 1 and ${MAX_RESULT_ROWS} results`);
  }
  return { quizId, completedAt, results: rows.map(resultRow) };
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
    if (!/^[1-9][0-9]{0,19}$/.test(r.twitchUserId)) problem = 'invalid_twitch_id';
    // eslint-disable-next-line no-control-regex
    else if (!r.username || r.username.length > 60 || /[\u0000-\u001f\u007f]/.test(r.username))
      problem = 'invalid_name';
    else if (!Number.isSafeInteger(r.position) || r.position < 1) problem = 'invalid_position';
    else if (!Number.isSafeInteger(r.score) || r.score < 0) problem = 'invalid_score';
    else if (seenPos.has(r.position)) problem = 'duplicate_position';
    else if (seenUser.has(r.twitchUserId)) problem = 'duplicate_player';
    if (Number.isSafeInteger(r.position)) seenPos.add(r.position);
    if (r.twitchUserId) seenUser.add(r.twitchUserId);
    const u = problem
      ? undefined
      : db.select({ id: users.id }).from(users).where(eq(users.twitchUserId, r.twitchUserId)).get();
    if (!problem && !u) problem = 'unknown_viewer';
    return { ...r, userId: u?.id ?? null, tickets: problem ? 0 : tickets(r.position), problem };
  });
  const problems: string[] = [];
  const places = rows.filter((r) => r.position >= 1 && r.position <= 3).map((r) => r.position);
  const expected = Math.min(3, rows.length);
  for (let p = 1; p <= expected; p++) {
    if (!places.includes(p)) {
      problems.push('podium_gap');
      break;
    }
  }
  if (parsed.completedAt > at + 5 * 60_000) problems.push('future_time');
  if (parsed.completedAt < MIN_COMPLETED_AT) problems.push('invalid_time');
  const ok = problems.length === 0 && places.length > 0 && rows.every((r) => r.problem === null);
  return { quizId: parsed.quizId, completedAt: parsed.completedAt, rows, problems, ok };
}

/**
 * What the owner saw and confirmed (review Q2). Built and kept by the main
 * process only; confirming re-reads the raw file and refuses if anything
 * changed since the preview: mode, open season, reward rules, viewers or the
 * results themselves.
 */
export interface ResultsIntent {
  text: string;
  kind: 'json' | 'csv';
  meta?: { quizId: string; completedAt: number };
  preview: ResultsPreview;
  digest: string;
  createdAt: number;
}

const INTENT_TTL_MS = 30 * 60_000;

function intentDigest(db: Db, preview: ResultsPreview, at: number): string {
  return sha256(
    JSON.stringify({
      mode: getEnvironment(db),
      wallet: walletEnabled(db),
      seasonId: walletEnabled(db) ? null : (getOpenSeason(db)?.id ?? null),
      ruleVersion: getActiveConfig(db, at).version,
      quizId: preview.quizId,
      completedAt: preview.completedAt,
      ok: preview.ok,
      rows: preview.rows.map((r) => [
        r.twitchUserId,
        r.userId,
        r.position,
        r.score,
        r.tickets,
        r.problem,
      ]),
      problems: preview.problems,
    }),
  );
}

export function prepareQuizResults(
  db: Db,
  text: string,
  kind: 'json' | 'csv',
  meta: { quizId: string; completedAt: number } | undefined,
  at: number,
): ResultsIntent {
  at = Math.trunc(at);
  const preview = previewQuizResults(db, parseQuizResults(text, kind, meta), at);
  return { text, kind, meta, preview, digest: intentDigest(db, preview, at), createdAt: at };
}

/** Confirm a previewed import: awards once per external quiz id (server config amounts). */
export function confirmQuizResults(db: Db, intent: ResultsIntent, actor: string, at: number) {
  at = Math.trunc(at);
  return db.transaction((tx) => {
    const t = tx as unknown as Db;
    if (at < intent.createdAt || at - intent.createdAt > INTENT_TTL_MS) {
      throw new DomainError(
        'INVALID_ARGUMENT',
        'the preview is out of date; import the file again',
      );
    }
    const preview = previewQuizResults(
      t,
      parseQuizResults(intent.text, intent.kind, intent.meta),
      at,
    );
    if (intentDigest(t, preview, at) !== intent.digest) {
      throw new DomainError(
        'INVALID_ARGUMENT',
        'the preview is out of date; import the file again',
      );
    }
    if (!preview.ok) {
      throw new DomainError('INVALID_ARGUMENT', 'fix the problems in the preview first');
    }
    const quizId = `import:${preview.quizId}`;
    const eventId = `quiz-import:${preview.quizId}`;
    const podium = preview.rows.map((r) => ({
      userId: r.userId!,
      position: r.position,
      score: r.score,
    }));
    if (
      existingReward(t, quizId, eventId, podium) ||
      existingWalletReward(t, quizId, eventId, podium)
    ) {
      return {
        status: 'duplicate' as const,
        awarded: [] as Array<{ userId: number; tickets: number }>,
      };
    }
    if (!earningEnabledAt(t, 'tickets', at)) {
      throw new DomainError('SEASON_LOCKED', 'ticket earning is paused; import the results later');
    }
    if (walletEnabled(t)) {
      const result = awardStandaloneQuizPodium(t, getActiveConfig(t, at), {
        quizId,
        eventId,
        completedAt: preview.completedAt,
        results: podium,
        at,
      });
      if (result.status === 'applied') {
        writeAudit(t, {
          action: 'quiz.results_imported',
          actor,
          targetType: 'quiz',
          targetId: preview.quizId,
          payload: { seasonId: null, destination: 'wallet', ...result },
          at,
        });
      }
      return result;
    }
    const season = getOpenSeason(t);
    if (!season) {
      throw new DomainError('SEASON_LOCKED', 'no giveaway is open to receive the tickets');
    }
    const result = awardQuizPodium(t, getActiveConfig(t, at), {
      quizId,
      eventId,
      seasonId: season.id,
      completedAt: preview.completedAt,
      results: podium,
      at,
    });
    if (result.status !== 'applied') {
      throw new DomainError('INTEGRITY_ERROR', 'the podium reward was not applied');
    }
    writeAudit(t, {
      action: 'quiz.results_imported',
      actor,
      targetType: 'quiz',
      targetId: preview.quizId,
      payload: { seasonId: season.id, status: result.status, awarded: result.awarded },
      at,
    });
    return { status: 'applied' as const, awarded: result.awarded };
  });
}

// ---------------------------------------------------------------- OBS source

/**
 * QR-027: the sanitized public state for the OBS quiz source. Twitch display
 * names, flags and the question on screen; the correct letter only once the
 * question is closed; no ids, no individual answers, no bank.
 */
export function quizPublicState(
  quiz: LiveQuiz,
  /** QR-056: each pilot's hangar ship (cosmetic); absent → the default ship. */
  ships: ReadonlyMap<number, ShipId> = new Map(),
): QuizInput {
  const v = quizView(quiz);
  const order = [...quiz.game.players.values()].sort((a, b) => a.joinOrder - b.joinOrder);
  const pilots = order.slice(0, QUIZ_OVERLAY_MAX_PILOTS).map((p) => ({
    n: p.joinOrder,
    name: p.displayName.slice(0, 25),
    alive: p.alive,
    shields: p.shields,
    crashedAt: p.eliminatedAt,
    ship: ships.get(p.userId) ?? DEFAULT_SHIP,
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
export function adminQuiz(db: Db, now: number): LiveQuiz | null {
  // OBS keeps its short display timeout. Administrators must still be able
  // to settle or explicitly abandon older, unpaid sessions.
  const active = activeQuizId(db);
  if (active) return loadQuiz(db, active);
  const unpaid = db
    .select({ id: quizLiveSessions.id })
    .from(quizLiveSessions)
    .where(eq(quizLiveSessions.status, 'finished'))
    .orderBy(asc(quizLiveSessions.finishedAt), asc(quizLiveSessions.id))
    .limit(1)
    .get();
  return unpaid ? loadQuiz(db, unpaid.id) : currentQuiz(db, now);
}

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

/**
 * Re-review L2 (restart): an answer window cannot be trusted across an app
 * restart (the app clock is re-anchored to the PC clock). A question still
 * open when the app starts is voided — nobody scores or falls — with an
 * audited reason. Returns the quiz id, or null if nothing was open.
 */
export function voidOpenQuestionAfterRestart(db: Db, at: number): string | null {
  const id = activeQuizId(db);
  if (!id) return null;
  const quiz = loadQuiz(db, id);
  if (quiz.game.phase !== 'QUESTION' || quiz.session.mode !== getEnvironment(db)) return null;
  const last = quiz.events.at(-1)?.at ?? quiz.session.createdAt;
  voidQuizQuestion(
    db,
    id,
    'system',
    'app restarted during the question',
    Math.max(Math.trunc(at), last),
  );
  return id;
}

/** Auto-close: the open question whose window has passed (null if nothing to do). */
export function quizDue(db: Db, now: number): string | null {
  const id = activeQuizId(db);
  if (!id) return null;
  const quiz = loadQuiz(db, id);
  const c = quiz.game.current;
  return quiz.game.phase === 'QUESTION' && c && now >= c.closesAt ? id : null;
}

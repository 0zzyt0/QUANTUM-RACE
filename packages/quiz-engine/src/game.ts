/**
 * STAR CITIZEN QUIZ! elimination game — pure, deterministic state machine.
 *
 * No I/O, no clocks, no randomness of its own: the caller passes `now` and a
 * session seed (generated with node:crypto and stored, so any game can be replayed
 * and audited). The renderer only displays state; it never decides outcomes.
 *
 * Rules (defaults, all configurable — see docs/design/quiz.md):
 * - Players join during LOBBY. Each question has 4 options, shown in a shuffled order.
 * - One answer per player per question; only the first one counts; late answers are ignored.
 * - Correct: + question points; response time accumulates for tie-breaks.
 * - Wrong or no answer: a subscriber with a shield loses the shield instead; anyone else is eliminated.
 * - If EVERY alive player fails the same question, nobody is eliminated and no shield is spent.
 * - The game ends when ≤ `endWhenAliveAtMost` players remain, the question cap is reached,
 *   or the bank runs out. Podium: survivors by score, then eliminated players by how long they lasted.
 */
import { createPrng, DomainError, type Prng } from '@quantum-race/shared';
import type { LevelId, OptionId, QuizQuestion } from './bank.js';

export interface QuizRules {
  answerWindowMs: number;
  /** Question schedule: N questions per level, in order. After it, `finalLevel` repeats. */
  schedule: Array<{ level: LevelId; questions: number }>;
  finalLevel: LevelId;
  maxQuestions: number;
  endWhenAliveAtMost: number;
  unansweredIsWrong: boolean;
  noEliminationWhenAllFail: boolean;
  /** Owner switch (EconomyConfig.quiz.subscriberShieldEnabled). Off by default. */
  subscriberShield: boolean;
  shieldsPerSubscriber: number;
  minPlayers: number;
  /**
   * Owner request 2026-12-08: Twitch refuses the same message from the same
   * user within ~30 s, so the correct letter never repeats the previous
   * question's (and avoids the one before when possible). Absent in sessions
   * stored before this rule → off, so their replay is unchanged.
   */
  varyCorrectLetter?: boolean;
}

export const DEFAULT_QUIZ_RULES: QuizRules = {
  answerWindowMs: 20_000,
  schedule: [
    { level: 'FACIL', questions: 3 },
    { level: 'MEDIA', questions: 3 },
    { level: 'DIFICIL', questions: 3 },
  ],
  finalLevel: 'MUY_DIFICIL',
  maxQuestions: 25,
  endWhenAliveAtMost: 1,
  unansweredIsWrong: true,
  noEliminationWhenAllFail: true,
  subscriberShield: false,
  shieldsPerSubscriber: 1,
  minPlayers: 3,
  varyCorrectLetter: true,
};

export type QuizPhase = 'LOBBY' | 'QUESTION' | 'REVEAL' | 'FINISHED';

export interface QuizPlayer {
  userId: number;
  displayName: string;
  isSubscriber: boolean;
  joinOrder: number;
  alive: boolean;
  shields: number;
  score: number;
  correctAnswers: number;
  /** Sum of response times of correct answers (ms) — lower wins ties. */
  correctTimeMs: number;
  /** Question number (1-based) at which the player was eliminated. */
  eliminatedAt: number | null;
}

export interface PresentedOption {
  label: OptionId;
  originalId: OptionId;
  text: string;
}

export interface CurrentQuestion {
  number: number;
  question: QuizQuestion;
  options: PresentedOption[];
  correctLabel: OptionId;
  openedAt: number;
  closesAt: number;
  answers: Map<number, { label: OptionId; at: number }>;
}

export interface QuestionOutcome {
  number: number;
  questionId: string;
  correctLabel: OptionId;
  correct: number[];
  shieldSaved: number[];
  eliminated: number[];
  voidedBecauseAllFailed: boolean;
  /** QR-028: the host voided this question (wrong or unclear); nobody scores or falls. */
  voidedByHost?: boolean;
}

export type AnswerResult =
  'accepted' | 'duplicate' | 'not_playing' | 'eliminated' | 'closed' | 'invalid';

export class QuizGame {
  readonly rules: QuizRules;
  readonly seed: number;
  phase: QuizPhase = 'LOBBY';
  readonly players = new Map<number, QuizPlayer>();
  current: CurrentQuestion | null = null;
  readonly outcomes: QuestionOutcome[] = [];
  readonly usedQuestionIds = new Set<string>();
  private readonly prng: Prng;
  /** Correct letters of the questions shown so far (for `varyCorrectLetter`). */
  private readonly recentCorrect: OptionId[] = [];
  private readonly pool: Map<LevelId, QuizQuestion[]>;

  constructor(
    questions: readonly QuizQuestion[],
    rules: QuizRules,
    seed: number,
    excludeQuestionIds: Iterable<string> = [],
  ) {
    if (rules.answerWindowMs < 3000)
      throw new DomainError('INVALID_ARGUMENT', 'answer window too short');
    this.rules = rules;
    this.seed = seed;
    this.prng = createPrng(seed);
    const excluded = new Set(excludeQuestionIds);
    this.pool = new Map();
    for (const q of questions) {
      if (excluded.has(q.id)) continue;
      const list = this.pool.get(q.difficulty) ?? [];
      list.push(q);
      this.pool.set(q.difficulty, list);
    }
  }

  // ---- Lobby ----------------------------------------------------------------

  join(p: { userId: number; displayName: string; isSubscriber: boolean }): boolean {
    if (this.phase !== 'LOBBY' || this.players.has(p.userId)) return false;
    const shields =
      this.rules.subscriberShield && p.isSubscriber ? this.rules.shieldsPerSubscriber : 0;
    this.players.set(p.userId, {
      userId: p.userId,
      displayName: p.displayName,
      isSubscriber: p.isSubscriber,
      joinOrder: this.players.size,
      alive: true,
      shields,
      score: 0,
      correctAnswers: 0,
      correctTimeMs: 0,
      eliminatedAt: null,
    });
    return true;
  }

  alivePlayers(): QuizPlayer[] {
    return [...this.players.values()].filter((p) => p.alive);
  }

  // ---- Questions ------------------------------------------------------------

  private levelFor(number: number): LevelId {
    let n = number;
    for (const s of this.rules.schedule) {
      if (n <= s.questions) return s.level;
      n -= s.questions;
    }
    return this.rules.finalLevel;
  }

  private pickQuestion(level: LevelId): QuizQuestion | null {
    // Prefer the scheduled level; fall back to harder, then easier levels.
    const order: LevelId[] = ['FACIL', 'MEDIA', 'DIFICIL', 'MUY_DIFICIL'];
    const idx = order.indexOf(level);
    const tryLevels = [level, ...order.slice(idx + 1), ...order.slice(0, idx).reverse()];
    for (const l of tryLevels) {
      const available = (this.pool.get(l) ?? []).filter((q) => !this.usedQuestionIds.has(q.id));
      if (available.length > 0) return available[this.prng.int(0, available.length - 1)]!;
    }
    return null;
  }

  startQuestion(now: number): CurrentQuestion {
    if (this.phase !== 'LOBBY' && this.phase !== 'REVEAL') {
      throw new DomainError('INVALID_STATE_TRANSITION', `cannot start a question in ${this.phase}`);
    }
    if (this.phase === 'LOBBY' && this.players.size < this.rules.minPlayers) {
      throw new DomainError(
        'INVALID_ARGUMENT',
        `at least ${this.rules.minPlayers} players required`,
      );
    }
    const number = this.outcomes.length + 1;
    const q = this.pickQuestion(this.levelFor(number));
    if (!q) throw new DomainError('NOT_FOUND', 'no questions left in the bank');
    this.usedQuestionIds.add(q.id);

    // Fisher–Yates shuffle of the 4 options (deterministic from the session seed).
    const shuffled = [...q.options];
    for (let i = shuffled.length - 1; i > 0; i--) {
      const j = this.prng.int(0, i);
      [shuffled[i], shuffled[j]] = [shuffled[j]!, shuffled[i]!];
    }
    const labels: OptionId[] = ['A', 'B', 'C', 'D'];
    if (this.rules.varyCorrectLetter) {
      // Move the correct option off the last two correct letters (seeded, so
      // replay is exact). Four letters always leave at least two choices.
      const avoid = new Set(this.recentCorrect.slice(-2));
      const at = shuffled.findIndex((o) => o.id === q.correctOptionId);
      if (avoid.has(labels[at]!)) {
        const pool = [0, 1, 2, 3].filter((i) => !avoid.has(labels[i]!));
        const to = pool[this.prng.int(0, pool.length - 1)]!;
        [shuffled[at], shuffled[to]] = [shuffled[to]!, shuffled[at]!];
      }
    }
    const options = shuffled.map((o, i) => ({ label: labels[i]!, originalId: o.id, text: o.text }));
    const correctLabel = options.find((o) => o.originalId === q.correctOptionId)!.label;
    this.recentCorrect.push(correctLabel);

    this.current = {
      number,
      question: q,
      options,
      correctLabel,
      openedAt: now,
      closesAt: now + this.rules.answerWindowMs,
      answers: new Map(),
    };
    this.phase = 'QUESTION';
    return this.current;
  }

  /** Register a chat answer. Only the first valid answer inside the window counts. */
  submitAnswer(userId: number, raw: string, now: number): AnswerResult {
    const c = this.current;
    if (this.phase !== 'QUESTION' || !c || now < c.openedAt || now >= c.closesAt) return 'closed';
    const p = this.players.get(userId);
    if (!p) return 'not_playing';
    if (!p.alive) return 'eliminated';
    const label = parseAnswer(raw);
    if (!label) return 'invalid';
    if (c.answers.has(userId)) return 'duplicate';
    c.answers.set(userId, { label, at: now });
    return 'accepted';
  }

  /** Close the current question, apply scoring / shields / eliminations. */
  closeQuestion(now: number): QuestionOutcome {
    const c = this.current;
    if (this.phase !== 'QUESTION' || !c)
      throw new DomainError('INVALID_STATE_TRANSITION', 'no open question');
    if (now < c.closesAt) throw new DomainError('INVALID_ARGUMENT', 'answer window still open');

    const alive = this.alivePlayers();
    const correct: QuizPlayer[] = [];
    const failed: QuizPlayer[] = [];
    for (const p of alive) {
      const a = c.answers.get(p.userId);
      if (a && a.label === c.correctLabel) correct.push(p);
      else if (a || this.rules.unansweredIsWrong) failed.push(p);
    }

    for (const p of correct) {
      p.score += c.question.points;
      p.correctAnswers += 1;
      p.correctTimeMs += c.answers.get(p.userId)!.at - c.openedAt;
    }

    const voided = this.rules.noEliminationWhenAllFail && correct.length === 0 && failed.length > 0;
    const shieldSaved: number[] = [];
    const eliminated: number[] = [];
    if (!voided) {
      for (const p of failed) {
        if (p.shields > 0) {
          p.shields -= 1;
          shieldSaved.push(p.userId);
        } else {
          p.alive = false;
          p.eliminatedAt = c.number;
          eliminated.push(p.userId);
        }
      }
    }

    const outcome: QuestionOutcome = {
      number: c.number,
      questionId: c.question.id,
      correctLabel: c.correctLabel,
      correct: correct.map((p) => p.userId),
      shieldSaved,
      eliminated,
      voidedBecauseAllFailed: voided,
    };
    this.outcomes.push(outcome);

    const exhausted = !this.pickQuestionAvailable();
    if (
      this.alivePlayers().length <= this.rules.endWhenAliveAtMost ||
      this.outcomes.length >= this.rules.maxQuestions ||
      exhausted
    ) {
      this.phase = 'FINISHED';
    } else {
      this.phase = 'REVEAL';
    }
    return outcome;
  }

  /**
   * QR-028: the host voids the open question (e.g. it was wrong). It counts as
   * played (it is not asked again) but nobody scores, loses a shield or falls.
   */
  voidQuestion(): QuestionOutcome {
    const c = this.current;
    if (this.phase !== 'QUESTION' || !c)
      throw new DomainError('INVALID_STATE_TRANSITION', 'no open question');
    const outcome: QuestionOutcome = {
      number: c.number,
      questionId: c.question.id,
      correctLabel: c.correctLabel,
      correct: [],
      shieldSaved: [],
      eliminated: [],
      voidedBecauseAllFailed: false,
      voidedByHost: true,
    };
    this.outcomes.push(outcome);
    this.phase =
      this.outcomes.length >= this.rules.maxQuestions || !this.pickQuestionAvailable()
        ? 'FINISHED'
        : 'REVEAL';
    return outcome;
  }

  private pickQuestionAvailable(): boolean {
    for (const list of this.pool.values())
      if (list.some((q) => !this.usedQuestionIds.has(q.id))) return true;
    return false;
  }

  /**
   * Final ranking. Survivors first (score ↓, time ↑), then eliminated players
   * by how long they lasted (eliminatedAt ↓, score ↓, time ↑). Join order breaks
   * any remaining tie so the result is always deterministic.
   */
  ranking(): QuizPlayer[] {
    return [...this.players.values()].sort((a, b) => {
      if (a.alive !== b.alive) return a.alive ? -1 : 1;
      if (!a.alive && !b.alive && a.eliminatedAt !== b.eliminatedAt)
        return (b.eliminatedAt ?? 0) - (a.eliminatedAt ?? 0);
      if (a.score !== b.score) return b.score - a.score;
      if (a.correctTimeMs !== b.correctTimeMs) return a.correctTimeMs - b.correctTimeMs;
      return a.joinOrder - b.joinOrder;
    });
  }

  /** Top-3 entries in the shape `awardQuizPodium` expects. */
  podium(): Array<{ userId: number; position: number; score: number }> {
    if (this.phase !== 'FINISHED')
      throw new DomainError('INVALID_STATE_TRANSITION', 'game not finished');
    return this.ranking()
      .slice(0, 3)
      .map((p, i) => ({ userId: p.userId, position: i + 1, score: p.score }));
  }
}

/** Accepts "A", "a", "!a", "!A", " b " … nothing else. */
export function parseAnswer(raw: string): OptionId | null {
  const m = /^\s*!?([abcdABCD])\s*$/.exec(raw);
  return m ? (m[1]!.toUpperCase() as OptionId) : null;
}

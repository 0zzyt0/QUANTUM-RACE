import { describe, expect, it } from 'vitest';
import { readFileSync, existsSync } from 'node:fs';
import {
  DEFAULT_QUIZ_RULES,
  LEVEL_IDS,
  QuizGame,
  parseAnswer,
  validateBank,
  type QuizQuestion,
  type QuizRules,
} from '@quantum-race/quiz-engine';

const POINTS = { FACIL: 100, MEDIA: 200, DIFICIL: 350, MUY_DIFICIL: 500 } as const;

/** Synthetic bank (no real quiz content is ever committed). */
function makeBank(perLevel = 6) {
  const questions: QuizQuestion[] = [];
  let n = 0;
  for (const level of LEVEL_IDS) {
    for (let i = 0; i < perLevel; i++) {
      n++;
      const correct = (['A', 'B', 'C', 'D'] as const)[n % 4]!;
      questions.push({
        id: `TST-${String(n).padStart(3, '0')}`,
        difficulty: level,
        category: 'TEST',
        question: `Test question number ${n}?`,
        options: (['A', 'B', 'C', 'D'] as const).map((id) => ({
          id,
          text: `Option ${id} of ${n}`,
        })),
        correctOptionId: correct,
        correctAnswer: `Option ${correct} of ${n}`,
        explanation: '',
        points: POINTS[level],
        sources: ['https://example.com/source'],
      });
    }
  }
  return {
    title: 'Test bank',
    language: 'es-ES',
    version: '1',
    questionCount: questions.length,
    levels: LEVEL_IDS.map((id) => ({ id, points: POINTS[id], questionCount: perLevel })),
    questions,
  };
}

const rules = (patch: Partial<QuizRules> = {}): QuizRules => ({ ...DEFAULT_QUIZ_RULES, ...patch });

function correctLabel(g: QuizGame) {
  return g.current!.correctLabel;
}
function wrongLabel(g: QuizGame) {
  return (['A', 'B', 'C', 'D'] as const).find((l) => l !== g.current!.correctLabel)!;
}

describe('question bank validation', () => {
  it('accepts a well-formed bank and reports stats', () => {
    const r = validateBank(makeBank());
    expect(r.ok).toBe(true);
    expect(r.errors).toEqual([]);
    expect(r.stats?.questions).toBe(24);
    expect(r.stats?.perLevel).toEqual({ FACIL: 6, MEDIA: 6, DIFICIL: 6, MUY_DIFICIL: 6 });
  });

  it('rejects wrong answers, duplicate ids and duplicate options', () => {
    const b = makeBank();
    b.questions[0]!.correctAnswer = 'something else';
    b.questions[1]!.id = b.questions[2]!.id;
    b.questions[3]!.options[1]!.text = b.questions[3]!.options[0]!.text;
    const r = validateBank(b);
    expect(r.ok).toBe(false);
    expect(r.errors.map((e) => e.code).sort()).toEqual([
      'ANSWER_MISMATCH',
      'DUPLICATE_ID',
      'DUPLICATE_OPTION',
    ]);
  });

  it('warns when the answer is given away by the question', () => {
    const b = makeBank();
    b.questions[0]!.question = 'Which system is known for containing the planet Option D of 1?';
    b.questions[0]!.correctOptionId = 'D';
    b.questions[0]!.correctAnswer = 'Option D of 1';
    const r = validateBank(b);
    expect(r.ok).toBe(true);
    expect(r.warnings.map((w) => w.code)).toContain('ANSWER_IN_QUESTION');
  });

  it('rejects structurally invalid input', () => {
    expect(validateBank({ questions: 'nope' }).ok).toBe(false);
  });

  // Optional local check of the owner's real (private) bank: QR_QUIZ_BANK=/path/bank.json pnpm test
  const real = process.env.QR_QUIZ_BANK;
  it.skipIf(!real || !existsSync(real))('owner bank has no blocking errors', () => {
    const r = validateBank(JSON.parse(readFileSync(real!, 'utf8')));
    expect(r.errors).toEqual([]);
  });
});

describe('answer parsing', () => {
  it.each([
    ['A', 'A'],
    ['b', 'B'],
    ['!c', 'C'],
    ['  !D ', 'D'],
    ['E', null],
    ['ab', null],
    ['la A', null],
    ['', null],
  ])('%j → %j', (raw, expected) => {
    expect(parseAnswer(raw)).toBe(expected);
  });
});

describe('quiz game', () => {
  const bank = makeBank().questions;

  function lobby(r = rules(), players = 4) {
    const g = new QuizGame(bank, r, 42);
    for (let i = 1; i <= players; i++)
      g.join({ userId: i, displayName: `P${i}`, isSubscriber: i === 1 });
    return g;
  }

  it('is deterministic for a given seed (replayable)', () => {
    const a = lobby();
    const b = lobby();
    a.startQuestion(0);
    b.startQuestion(0);
    expect(a.current!.question.id).toBe(b.current!.question.id);
    expect(a.current!.options).toEqual(b.current!.options);
  });

  it('follows the difficulty schedule and never repeats a question', () => {
    const g = lobby(
      rules({
        maxQuestions: 12,
        schedule: [
          { level: 'FACIL', questions: 2 },
          { level: 'MEDIA', questions: 2 },
        ],
      }),
    );
    const levels: string[] = [];
    let t = 0;
    while (g.phase !== 'FINISHED') {
      g.startQuestion(t);
      levels.push(g.current!.question.difficulty);
      for (const p of g.alivePlayers()) g.submitAnswer(p.userId, correctLabel(g), t + 1000);
      t += 30_000;
      g.closeQuestion(t);
    }
    expect(levels.slice(0, 5)).toEqual(['FACIL', 'FACIL', 'MEDIA', 'MEDIA', 'MUY_DIFICIL']);
    expect(new Set(g.outcomes.map((o) => o.questionId)).size).toBe(g.outcomes.length);
  });

  it('shuffles options but keeps the correct answer text', () => {
    const g = lobby();
    g.startQuestion(0);
    const c = g.current!;
    const shown = c.options.find((o) => o.label === c.correctLabel)!;
    expect(shown.text).toBe(c.question.correctAnswer);
  });

  it('eliminates wrong and silent players; only the first answer counts; late answers are ignored', () => {
    const g = lobby();
    g.startQuestion(0);
    expect(g.submitAnswer(2, correctLabel(g), 1000)).toBe('accepted');
    expect(g.submitAnswer(2, wrongLabel(g), 1500)).toBe('duplicate');
    expect(g.submitAnswer(3, wrongLabel(g), 2000)).toBe('accepted');
    expect(g.submitAnswer(1, correctLabel(g), 2500)).toBe('accepted');
    expect(g.submitAnswer(4, correctLabel(g), 25_000)).toBe('closed'); // after the window
    expect(g.submitAnswer(99, 'A', 3000)).toBe('not_playing');
    const o = g.closeQuestion(20_000);
    expect(o.correct.sort()).toEqual([1, 2]);
    expect(o.eliminated.sort()).toEqual([3, 4]);
    expect(g.players.get(2)!.score).toBe(g.current!.question.points);
  });

  it('subscriber shield is OFF by default', () => {
    const g = lobby();
    expect(g.players.get(1)!.shields).toBe(0);
  });

  it('with the shield enabled, a subscriber survives one mistake', () => {
    const g = lobby(rules({ subscriberShield: true }));
    expect(g.players.get(1)!.shields).toBe(1);
    g.startQuestion(0);
    g.submitAnswer(1, wrongLabel(g), 1000);
    g.submitAnswer(2, correctLabel(g), 1000);
    const o = g.closeQuestion(20_000);
    expect(o.shieldSaved).toEqual([1]);
    expect(g.players.get(1)!.alive).toBe(true);
    expect(g.players.get(1)!.shields).toBe(0);
    g.startQuestion(30_000);
    g.submitAnswer(1, wrongLabel(g), 31_000);
    g.submitAnswer(2, correctLabel(g), 31_000);
    g.closeQuestion(50_000);
    expect(g.players.get(1)!.alive).toBe(false);
  });

  it('if everyone fails, nobody is eliminated and no shield is spent', () => {
    const g = lobby(rules({ subscriberShield: true }));
    g.startQuestion(0);
    for (const p of g.alivePlayers()) g.submitAnswer(p.userId, wrongLabel(g), 1000);
    const o = g.closeQuestion(20_000);
    expect(o.voidedBecauseAllFailed).toBe(true);
    expect(g.alivePlayers()).toHaveLength(4);
    expect(g.players.get(1)!.shields).toBe(1);
  });

  it('podium: survivor first, then the players who lasted longest; ties by score then speed', () => {
    const g = lobby(rules(), 5);
    // Q1: 5 is eliminated; 3 and 4 correct but 3 faster.
    g.startQuestion(0);
    g.submitAnswer(1, correctLabel(g), 1000);
    g.submitAnswer(2, correctLabel(g), 1000);
    g.submitAnswer(3, correctLabel(g), 2000);
    g.submitAnswer(4, correctLabel(g), 5000);
    g.closeQuestion(20_000);
    // Q2: 3 and 4 eliminated together (same score → 3 ranks higher because faster).
    g.startQuestion(30_000);
    g.submitAnswer(1, correctLabel(g), 31_000);
    g.submitAnswer(2, correctLabel(g), 32_000);
    g.closeQuestion(50_000);
    // Q3: 2 eliminated → 1 is the only survivor → game over.
    g.startQuestion(60_000);
    g.submitAnswer(1, correctLabel(g), 61_000);
    g.submitAnswer(2, wrongLabel(g), 61_000);
    g.closeQuestion(80_000);
    expect(g.phase).toBe('FINISHED');
    expect(g.podium()).toEqual([
      { userId: 1, position: 1, score: expect.any(Number) },
      { userId: 2, position: 2, score: expect.any(Number) },
      { userId: 3, position: 3, score: expect.any(Number) },
    ]);
  });

  it('requires a minimum number of players and refuses illegal transitions', () => {
    const g = lobby(rules(), 2);
    expect(() => g.startQuestion(0)).toThrow(/at least 3/);
    const ok = lobby();
    expect(() => ok.closeQuestion(0)).toThrow();
    ok.startQuestion(0);
    expect(() => ok.closeQuestion(5_000)).toThrow(/still open/);
    expect(ok.join({ userId: 77, displayName: 'late', isSubscriber: false })).toBe(false);
  });

  it('ends when the bank runs out of questions', () => {
    const small = makeBank(1).questions; // 4 questions total
    const g = new QuizGame(small, rules({ maxQuestions: 99 }), 7);
    for (let i = 1; i <= 3; i++) g.join({ userId: i, displayName: `P${i}`, isSubscriber: false });
    let t = 0;
    while (g.phase !== 'FINISHED') {
      g.startQuestion(t);
      for (const p of g.alivePlayers()) g.submitAnswer(p.userId, correctLabel(g), t + 1);
      t += 30_000;
      g.closeQuestion(t);
    }
    expect(g.outcomes).toHaveLength(4);
  });

  it('excludes questions already used in earlier sessions', () => {
    const g = new QuizGame(
      bank,
      rules(),
      1,
      bank
        .filter((q) => q.difficulty === 'FACIL')
        .slice(0, 5)
        .map((q) => q.id),
    );
    for (let i = 1; i <= 3; i++) g.join({ userId: i, displayName: `P${i}`, isSubscriber: false });
    g.startQuestion(0);
    expect(g.current!.question.id).toBe(bank.filter((q) => q.difficulty === 'FACIL')[5]!.id);
  });
});

describe('correct letter variety (owner request: Twitch blocks repeated messages)', () => {
  /** Play `count` questions where everyone always answers correctly (nobody falls). */
  function letters(seed: number, patch: Partial<QuizRules> = {}, count = 20) {
    const bank = validateBank(makeBank(6)).bank!;
    const g = new QuizGame(
      bank.questions,
      rules({ maxQuestions: count, endWhenAliveAtMost: 0, ...patch }),
      seed,
    );
    for (let u = 1; u <= 3; u++) g.join({ userId: u, displayName: `P${u}`, isSubscriber: false });
    const out: string[] = [];
    let t = 0;
    for (let i = 0; i < count && g.phase !== 'FINISHED'; i++) {
      g.startQuestion(t);
      out.push(correctLabel(g));
      for (let u = 1; u <= 3; u++) g.submitAnswer(u, correctLabel(g), t + 1);
      t += 30_000;
      g.closeQuestion(t);
    }
    return out;
  }

  it('never repeats the previous two correct letters, over many seeds', () => {
    const seen = { A: 0, B: 0, C: 0, D: 0 } as Record<string, number>;
    for (let seed = 1; seed <= 200; seed++) {
      const l = letters(seed);
      expect(l.length).toBeGreaterThan(5);
      for (let i = 1; i < l.length; i++) {
        expect(l[i]).not.toBe(l[i - 1]);
        if (i >= 2) expect(l[i]).not.toBe(l[i - 2]);
      }
      for (const x of l) seen[x]!++;
    }
    // Still varied: every letter is used a fair share of the time.
    const total = Object.values(seen).reduce((a, b) => a + b, 0);
    for (const v of Object.values(seen)) expect(v / total).toBeGreaterThan(0.2);
  });

  it('is deterministic per seed and off for sessions stored without the rule', () => {
    expect(letters(42)).toEqual(letters(42));
    expect(letters(42, { varyCorrectLetter: undefined })).not.toEqual(letters(42));
  });
});

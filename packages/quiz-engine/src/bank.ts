/**
 * STAR CITIZEN QUIZ! question bank: schema + validation.
 *
 * The format matches the owner's bank (`star_citizen_quiz_completo.json`, v2.0).
 * IMPORTANT: real banks contain the answers and must NEVER be committed to the
 * public repository — they are imported into the local database at runtime.
 */
import { z } from 'zod';

export const LEVEL_IDS = ['FACIL', 'MEDIA', 'DIFICIL', 'MUY_DIFICIL'] as const;
export type LevelId = (typeof LEVEL_IDS)[number];
export const OPTION_IDS = ['A', 'B', 'C', 'D'] as const;
export type OptionId = (typeof OPTION_IDS)[number];

const optionSchema = z.object({
  id: z.enum(OPTION_IDS),
  text: z.string().trim().min(1).max(120),
});

export const questionSchema = z.object({
  id: z.string().regex(/^[A-Z0-9][A-Z0-9_-]{0,31}$/, 'id must be like SCQ-001'),
  difficulty: z.enum(LEVEL_IDS),
  category: z.string().trim().min(1).max(40),
  question: z.string().trim().min(5).max(300),
  options: z.array(optionSchema).length(4),
  correctOptionId: z.enum(OPTION_IDS),
  correctAnswer: z.string().trim().min(1),
  explanation: z.string().trim().max(500).optional().default(''),
  points: z.number().int().positive(),
  sources: z.array(z.string().url()).optional().default([]),
});

export const bankSchema = z.object({
  title: z.string().min(1),
  language: z.string().min(2),
  version: z.string().min(1),
  questionCount: z.number().int().nonnegative(),
  levels: z
    .array(
      z.object({
        id: z.enum(LEVEL_IDS),
        points: z.number().int().positive(),
        questionCount: z.number().int().nonnegative(),
      }),
    )
    .min(1),
  notes: z.string().optional(),
  questions: z.array(questionSchema).min(1),
});

export type QuizQuestion = z.infer<typeof questionSchema>;
export type QuestionBank = z.infer<typeof bankSchema>;

export interface BankIssue {
  severity: 'error' | 'warning';
  questionId?: string;
  code: string;
  message: string;
}

export interface BankReport {
  ok: boolean;
  bank: QuestionBank | null;
  errors: BankIssue[];
  warnings: BankIssue[];
  stats: {
    questions: number;
    perLevel: Record<string, number>;
    perCategory: Record<string, number>;
    correctLetterDistribution: Record<OptionId, number>;
  } | null;
}

const norm = (s: string) => s.trim().toLocaleLowerCase('es').normalize('NFC');

/**
 * Validate a parsed JSON value as a question bank. Errors make the bank unusable;
 * warnings are editorial issues the owner should review before real-prize games.
 */
export function validateBank(input: unknown): BankReport {
  const parsed = bankSchema.safeParse(input);
  if (!parsed.success) {
    return {
      ok: false,
      bank: null,
      errors: parsed.error.issues.slice(0, 50).map((i) => ({
        severity: 'error' as const,
        code: 'SCHEMA',
        message: `${i.path.join('.')}: ${i.message}`,
      })),
      warnings: [],
      stats: null,
    };
  }
  const bank = parsed.data;
  const errors: BankIssue[] = [];
  const warnings: BankIssue[] = [];
  const levelPoints = new Map(bank.levels.map((l) => [l.id, l.points]));

  const seenIds = new Set<string>();
  const seenText = new Map<string, string>();
  const perLevel: Record<string, number> = {};
  const perCategory: Record<string, number> = {};
  const letters: Record<OptionId, number> = { A: 0, B: 0, C: 0, D: 0 };

  for (const q of bank.questions) {
    if (seenIds.has(q.id))
      errors.push({
        severity: 'error',
        questionId: q.id,
        code: 'DUPLICATE_ID',
        message: 'duplicate question id',
      });
    seenIds.add(q.id);

    const ids = q.options.map((o) => o.id).join('');
    if (ids !== 'ABCD')
      errors.push({
        severity: 'error',
        questionId: q.id,
        code: 'OPTION_ORDER',
        message: `options must be A,B,C,D (got ${ids})`,
      });

    const texts = q.options.map((o) => norm(o.text));
    if (new Set(texts).size !== 4)
      errors.push({
        severity: 'error',
        questionId: q.id,
        code: 'DUPLICATE_OPTION',
        message: 'two options have the same text',
      });

    const correct = q.options.find((o) => o.id === q.correctOptionId);
    if (!correct || norm(correct.text) !== norm(q.correctAnswer)) {
      errors.push({
        severity: 'error',
        questionId: q.id,
        code: 'ANSWER_MISMATCH',
        message: 'correctAnswer does not match the text of correctOptionId',
      });
    }

    const lp = levelPoints.get(q.difficulty);
    if (lp === undefined)
      errors.push({
        severity: 'error',
        questionId: q.id,
        code: 'UNKNOWN_LEVEL',
        message: `level ${q.difficulty} not declared`,
      });
    else if (lp !== q.points)
      warnings.push({
        severity: 'warning',
        questionId: q.id,
        code: 'POINTS_MISMATCH',
        message: `points ${q.points} differ from level (${lp})`,
      });

    const qt = norm(q.question);
    const dupOf = seenText.get(qt);
    if (dupOf)
      warnings.push({
        severity: 'warning',
        questionId: q.id,
        code: 'DUPLICATE_QUESTION',
        message: `same text as ${dupOf}`,
      });
    seenText.set(qt, q.id);

    if (correct && correct.text.trim().length > 3) {
      const word = new RegExp(
        `(^|[^\\p{L}\\p{N}])${norm(correct.text).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^\\p{L}\\p{N}]|$)`,
        'u',
      );
      if (word.test(qt))
        warnings.push({
          severity: 'warning',
          questionId: q.id,
          code: 'ANSWER_IN_QUESTION',
          message: `the correct answer "${correct.text}" appears in the question`,
        });
    }
    if (q.sources.length === 0)
      warnings.push({
        severity: 'warning',
        questionId: q.id,
        code: 'NO_SOURCE',
        message: 'no source listed',
      });

    perLevel[q.difficulty] = (perLevel[q.difficulty] ?? 0) + 1;
    perCategory[q.category] = (perCategory[q.category] ?? 0) + 1;
    letters[q.correctOptionId] += 1;
  }

  if (bank.questionCount !== bank.questions.length) {
    warnings.push({
      severity: 'warning',
      code: 'COUNT_MISMATCH',
      message: `questionCount ${bank.questionCount} but ${bank.questions.length} questions`,
    });
  }
  for (const l of bank.levels) {
    if ((perLevel[l.id] ?? 0) !== l.questionCount) {
      warnings.push({
        severity: 'warning',
        code: 'LEVEL_COUNT_MISMATCH',
        message: `level ${l.id} declares ${l.questionCount}, has ${perLevel[l.id] ?? 0}`,
      });
    }
  }

  return {
    ok: errors.length === 0,
    bank,
    errors,
    warnings,
    stats: {
      questions: bank.questions.length,
      perLevel,
      perCategory,
      correctLetterDistribution: letters,
    },
  };
}

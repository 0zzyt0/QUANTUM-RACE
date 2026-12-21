import { describe, it, expect } from 'vitest';
import {
  sanitizeQuizPayload,
  type QuizOverlayPayload,
} from '../../packages/suit-renderers/src/minigame-models';
import type { LiveQuizConfig, QuizStatus } from '../../apps/suit-desktop/src/ipc/quiz';
import fixture from '../fixtures/suit-quiz-ipc.json';

describe('SQP-034 live Quiz', () => {
  it('pins the same public lobby fields as Rust', () => {
    const fields: Record<keyof LiveQuizConfig, true> = {
      fee: true,
      feeKind: true,
      prizeKind: true,
      prizes: true,
      lobbySeconds: true,
      questionSeconds: true,
      revealSeconds: true,
      safetySeconds: true,
      rounds: true,
      shields: true,
      acknowledgeAdvantage: true,
    };
    const status = fixture;
    const keys: Record<keyof QuizStatus, true> = { live: true, quiz: true };
    expect(Object.keys(status).sort()).toEqual(Object.keys(keys).sort());
    expect(status.quiz.config.prizes).toHaveLength(3);
    expect(Object.keys(status.quiz.config).sort()).toEqual(Object.keys(fields).sort());
    expect(status.quiz?.options).toEqual([]);
    expect(status.quiz).not.toHaveProperty('correctOptionKey');
  });
  it('withholds both the explanation and vote breakdown through chat grace', () => {
    const input: QuizOverlayPayload = {
      phase: 'running',
      round: 1,
      totalRounds: 2,
      participantCount: 3,
      question: 'Synthetic',
      options: [{ key: 'A', label: 'One', votes: 2 }],
      correctOptionKey: 'A',
      explanation: 'Synthetic explanation',
    };
    for (const phase of ['lobby', 'running', 'safety_delay'] as const) {
      const v = sanitizeQuizPayload({ ...input, phase });
      expect(v.correctOptionKey).toBeNull();
      expect(v.explanation).toBeUndefined();
      expect(v.options[0]?.votes).toBeUndefined();
    }
    const v = sanitizeQuizPayload({ ...input, phase: 'reveal' });
    expect(v.correctOptionKey).toBe('A');
    expect(v.explanation).toBe('Synthetic explanation');
    expect(v.options[0]?.votes).toBe(2);
  });
});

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
    expect(status.quiz.config.prizes).toEqual([6, 0, 0]);
    expect(status.quiz.config.feeKind).toBe('qc');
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
  it('only shows the confirmed award, including a survivor outside the top five', () => {
    const winner = { rank: 6, displayName: 'Pilot6', paid: 6, score: 100 };
    const input: QuizOverlayPayload = {
      phase: 'finished',
      round: 1,
      totalRounds: 1,
      participantCount: 6,
      question: 'Synthetic',
      options: [],
      winner,
      leaderboard: Array.from({ length: 6 }, (_, i) => ({
        rank: i + 1,
        displayName: 'Pilot' + (i + 1),
        score: 100,
      })),
    };
    const v = sanitizeQuizPayload(input);
    expect(v.leaderboard).toHaveLength(5);
    expect(v.winner).toEqual(winner);
    for (const phase of ['lobby', 'running', 'safety_delay', 'reveal', 'idle'] as const) {
      expect(sanitizeQuizPayload({ ...input, phase }).winner).toBeUndefined();
    }
    for (const end of ['noCorrectAnswers', 'noEligibleSurvivor', 'offline', 'owner']) {
      expect(sanitizeQuizPayload({ ...input, end }).winner).toBeUndefined();
    }
  });
});

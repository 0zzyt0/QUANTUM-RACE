import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { SanitizedQuizPayload } from '../../packages/suit-renderers/src/minigame-models';
import {
  QUIZ_OPTION_THEMES,
  QUIZ_VISUAL_CATALOG,
  buildQuizTvDemoSnapshot,
  computeQuizVotePct,
  resolveQuizVisualRound,
} from '../../apps/suit-overlay/src/views/quizTvModels';

const ROOT = resolve(process.cwd());

function makePayload(overrides: Partial<SanitizedQuizPayload> = {}): SanitizedQuizPayload {
  return {
    phase: 'running',
    round: 5,
    totalRounds: 10,
    participantCount: 18,
    remainingMs: 12_000,
    category: 'STAR CITIZEN',
    question: '¿Qué equipo aparece en el escáner?',
    options: [
      { key: 'A', label: 'Anvil Carrack' },
      { key: 'B', label: 'Behring P4-AR' },
      { key: 'C', label: 'Armadura ADP' },
      { key: 'D', label: 'Pyro Multi-Tool' },
    ],
    correctOptionKey: null,
    leaderboard: [],
    tvVisual: { enabled: true, effect: 'pixelated', everyN: 5 },
    ...overrides,
  };
}

describe('SQP-069 SC Quiz! TV Game-Show & Visual Mystery Rounds', () => {
  it('assigns distinct vibrant TV colors to letters A, B, C and D', () => {
    const keys = ['A', 'B', 'C', 'D'] as const;
    const accents = new Set(keys.map((k) => QUIZ_OPTION_THEMES[k].accentHex));
    expect(accents.size).toBe(4);
  });

  it('covers all 4 Star Citizen visual categories: ship, weapon, armor, gadget', () => {
    const cats = new Set(QUIZ_VISUAL_CATALOG.map((item) => item.category));
    expect([...cats].sort()).toEqual(['armor', 'gadget', 'ship', 'weapon']);
  });

  it('activates the visual mystery scanner every 5 questions with chosen pixelated or distorted effect', () => {
    expect(resolveQuizVisualRound(makePayload({ round: 1 }))).toBeNull();
    expect(resolveQuizVisualRound(makePayload({ round: 4 }))).toBeNull();

    const r5Pix = resolveQuizVisualRound(
      makePayload({ round: 5, tvVisual: { enabled: true, effect: 'pixelated', everyN: 5 } }),
    );
    expect(r5Pix).not.toBeNull();
    expect(r5Pix?.effect).toBe('pixelated');

    const r10Dist = resolveQuizVisualRound(
      makePayload({ round: 10, tvVisual: { enabled: true, effect: 'distorted', everyN: 5 } }),
    );
    expect(r10Dist).not.toBeNull();
    expect(r10Dist?.effect).toBe('distorted');

    expect(
      resolveQuizVisualRound(
        makePayload({ round: 5, tvVisual: { enabled: false, effect: 'pixelated', everyN: 5 } }),
      ),
    ).toBeNull();
  });

  it('never leaks or alters the chosen visual based on correctOptionKey (strict secrecy)', () => {
    const a = resolveQuizVisualRound(makePayload({ round: 5, correctOptionKey: 'A' }));
    const d = resolveQuizVisualRound(makePayload({ round: 5, correctOptionKey: 'D' }));
    const hidden = resolveQuizVisualRound(makePayload({ round: 5, correctOptionKey: null }));
    expect(a?.item.id).toBe(hidden?.item.id);
    expect(d?.item.id).toBe(hidden?.item.id);
  });

  it('computes safe vote percentages and alternates standard + Round-5 visual demos', () => {
    expect(computeQuizVotePct(0, 0)).toBe(0);
    expect(computeQuizVotePct(15, 20)).toBe(75);

    const std = buildQuizTvDemoSnapshot(2_000, 'es', 'pixelated');
    expect(std.round).toBe(4);
    expect(std.correctOptionKey).toBeNull();

    const visHidden = buildQuizTvDemoSnapshot(17_000, 'es', 'distorted');
    expect(visHidden.round).toBe(5);
    expect(visHidden.phase).toBe('running');
    expect(visHidden.correctOptionKey).toBeNull();
    expect(visHidden.tvVisual?.effect).toBe('distorted');

    const visReveal = buildQuizTvDemoSnapshot(27_000, 'es', 'distorted');
    expect(visReveal.phase).toBe('reveal');
    expect(visReveal.correctOptionKey).toBe('A');
  });

  it('keeps all Quiz TV overlay files free of external URLs and Math.random', () => {
    for (const rel of [
      'apps/suit-overlay/src/views/QuizOverlay.tsx',
      'apps/suit-overlay/src/views/QuizVisualScanner.tsx',
      'apps/suit-overlay/src/views/quizTvModels.ts',
      'apps/suit-overlay/src/audio/quizAudio.ts',
      'apps/suit-overlay/src/styles-quiz-tv.css',
    ]) {
      const src = readFileSync(resolve(ROOT, rel), 'utf8');
      expect(src, `${rel} must not contain external URLs`).not.toMatch(/https?:\/\//i);
      expect(src, `${rel} must not call Math.random`).not.toMatch(/Math\.random/);
    }
  });
});

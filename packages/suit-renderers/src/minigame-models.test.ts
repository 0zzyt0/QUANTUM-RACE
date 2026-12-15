import { describe, expect, it } from 'vitest';
import {
  COIN_DEMO_CYCLE_MS,
  DATAHACK_DEMO_CYCLE_MS,
  MINING_DEMO_CYCLE_MS,
  QUIZ_DEMO_CYCLE_MS,
  computeCoinPotSplit,
  createCoinDemoSnapshot,
  createDataHackDemoSnapshot,
  createMiningDemoSnapshot,
  createQuizDemoSnapshot,
  formatTimerSeconds,
  parseMaskedSlots,
  sanitizeCoinPayload,
  sanitizeDataHackPayload,
  sanitizeMiningPayload,
  sanitizeQuizPayload,
  type MinigamePhase,
} from './minigame-models';

const NON_REVEAL_PHASES: readonly MinigamePhase[] = ['idle', 'lobby', 'running', 'safety_delay'];

describe('SQP-017 Heads or Tails (Coin) sanitizer & demo', () => {
  it('never leaks winningSide or winners prior to reveal/finished', () => {
    for (const phase of NON_REVEAL_PHASES) {
      const s = sanitizeCoinPayload({
        phase,
        potQc: 1000,
        ueeCount: 4,
        vanduulCount: 6,
        ueePoolQc: 400,
        vanduulPoolQc: 600,
        winningSide: 'uee',
        winners: [{ displayName: 'Leaky', payoutQc: 250 }],
      });
      expect(s.winningSide).toBeNull();
      expect(s.winners).toEqual([]);
    }

    const revealed = sanitizeCoinPayload({
      phase: 'reveal',
      potQc: 1000,
      ueeCount: 4,
      vanduulCount: 6,
      ueePoolQc: 400,
      vanduulPoolQc: 600,
      winningSide: 'vanduul',
      winners: [{ displayName: 'Ace', payoutQc: 300 }],
    });
    expect(revealed.winningSide).toBe('vanduul');
    expect(revealed.winners).toHaveLength(1);
    expect(computeCoinPotSplit(0, 0)).toEqual({ ueePct: 50, vanduulPct: 50 });
    expect(computeCoinPotSplit(750, 250)).toEqual({ ueePct: 75, vanduulPct: 25 });
    expect(createCoinDemoSnapshot(2500, 42)).toEqual(
      createCoinDemoSnapshot(2500 + COIN_DEMO_CYCLE_MS, 42),
    );
  });
});

describe('SQP-017 SC Quiz! sanitizer & demo', () => {
  it('never leaks correctOptionKey, votes or survivor counts before reveal', () => {
    for (const phase of NON_REVEAL_PHASES) {
      const s = sanitizeQuizPayload({
        phase,
        round: 2,
        totalRounds: 5,
        participantCount: 15,
        question: 'Test?',
        options: [
          { key: 'A', label: 'One', votes: 10 },
          { key: 'B', label: 'Two', votes: 5 },
        ],
        correctOptionKey: 'A',
        survivorCount: 10,
        eliminatedCount: 5,
      });
      expect(s.correctOptionKey).toBeNull();
      expect(s.options[0]?.votes).toBeUndefined();
      expect(s.survivorCount).toBeUndefined();
    }

    const revealed = sanitizeQuizPayload({
      phase: 'finished',
      round: 5,
      totalRounds: 5,
      participantCount: 15,
      question: 'Test?',
      options: [{ key: 'B', label: 'Anvil', votes: 12 }],
      correctOptionKey: 'B',
      survivorCount: 12,
      eliminatedCount: 3,
    });
    expect(revealed.correctOptionKey).toBe('B');
    expect(revealed.options[0]?.votes).toBe(12);
    expect(revealed.survivorCount).toBe(12);

    const demoEs = createQuizDemoSnapshot(12_000, 'es', 99);
    expect(demoEs.phase).toBe('reveal');
    expect(demoEs.correctOptionKey).toBe('B');
    expect(demoEs).toEqual(createQuizDemoSnapshot(12_000 + QUIZ_DEMO_CYCLE_MS, 'es', 99));
  });
});

describe('SQP-017 Minería Loca sanitizer & demo', () => {
  it('forces all 6 asteroids to hidden and strips roundWinners prior to reveal', () => {
    for (const phase of NON_REVEAL_PHASES) {
      const s = sanitizeMiningPayload({
        phase,
        round: 1,
        totalRounds: 3,
        participantCount: 12,
        asteroids: [
          { slot: 1, minersCount: 3, instabilityPct: 40, content: 'gold' },
          { slot: 2, minersCount: 2, instabilityPct: 90, content: 'quantanium' },
        ],
        roundWinners: [{ displayName: 'LeakyMiner', rewardQc: 500 }],
      });
      expect(s.asteroids).toHaveLength(6);
      expect(s.asteroids.every((a) => a.content === 'hidden')).toBe(true);
      expect(s.roundWinners).toEqual([]);
    }

    const revealed = sanitizeMiningPayload({
      phase: 'reveal',
      round: 2,
      totalRounds: 3,
      participantCount: 12,
      asteroids: [
        { slot: 1, minersCount: 3, instabilityPct: 40, content: 'gold' },
        { slot: 2, minersCount: 2, instabilityPct: 90, content: 'quantanium' },
      ],
      roundWinners: [{ displayName: 'AceMiner', rewardQc: 400 }],
    });
    expect(revealed.asteroids[0]?.content).toBe('gold');
    expect(revealed.asteroids[1]?.content).toBe('quantanium');
    expect(revealed.roundWinners).toHaveLength(1);
    expect(createMiningDemoSnapshot(4000, 12)).toEqual(
      createMiningDemoSnapshot(4000 + MINING_DEMO_CYCLE_MS, 12),
    );
  });
});

describe('SQP-017 DataHack sanitizer, slot parser & demo', () => {
  it('never leaks revealedWord, winnerDisplayName or attempt match before reveal', () => {
    for (const phase of NON_REVEAL_PHASES) {
      const s = sanitizeDataHackPayload({
        phase,
        participantCount: 9,
        maskedPattern: '_ U _ _ T U M',
        wildcardsUsed: 5,
        wildcardsTotal: 3,
        revealedLetters: ['u', 't'],
        recentAttempts: [{ displayName: 'H1', guess: 'quantum', matched: true }],
        revealedWord: 'QUANTUM',
        winnerDisplayName: 'H1',
      });
      expect(s.revealedWord).toBeNull();
      expect(s.winnerDisplayName).toBeNull();
      expect(s.recentAttempts[0]?.matched).toBeUndefined();
      expect(s.wildcardsUsed).toBe(3);
      expect(s.revealedLetters).toEqual(['U', 'T']);
    }

    const revealed = sanitizeDataHackPayload({
      phase: 'reveal',
      participantCount: 9,
      maskedPattern: 'Q U A N T U M',
      wildcardsUsed: 2,
      wildcardsTotal: 3,
      recentAttempts: [{ displayName: 'Orion_K', guess: 'quantum', matched: true }],
      revealedWord: 'quantum',
      winnerDisplayName: 'Orion_K',
    });
    expect(revealed.revealedWord).toBe('QUANTUM');
    expect(revealed.winnerDisplayName).toBe('Orion_K');
    expect(revealed.recentAttempts[0]?.matched).toBe(true);

    expect(parseMaskedSlots('_ U _ T').map((c) => c.kind)).toEqual([
      'blank',
      'letter',
      'blank',
      'letter',
    ]);
    expect(formatTimerSeconds(65_100)).toBe('01:06');
    expect(createDataHackDemoSnapshot(5000, 7)).toEqual(
      createDataHackDemoSnapshot(5000 + DATAHACK_DEMO_CYCLE_MS, 7),
    );
  });
});

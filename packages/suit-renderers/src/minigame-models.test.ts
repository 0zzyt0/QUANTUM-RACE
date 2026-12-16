import { describe, expect, it } from 'vitest';
import {
  COIN_DEMO_CYCLE_MS,
  DATAHACK_DEMO_CYCLE_MS,
  MINING_DEMO_CYCLE_MS,
  QUIZ_DEMO_CYCLE_MS,
  computeCoinCountSplit,
  computeCoinPotSplit,
  createCoinDemoSnapshot,
  createDataHackDemoSnapshot,
  createMiningDemoSnapshot,
  createQuizDemoSnapshot,
  formatRewardValue,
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

  it('enforces ADR-0023 §9 tie pays nobody, strips pre-reveal outcome, and formats QC/Tickets rewards', () => {
    const preRevealTie = sanitizeCoinPayload({
      phase: 'safety_delay',
      ueeCount: 5,
      vanduulCount: 5,
      rewardKind: 'tickets',
      rewardAmount: 2,
      outcome: 'tie',
      winners: [
        { displayName: 'ShouldNotAppear', payoutQc: 0, payoutAmount: 2, payoutKind: 'tickets' },
      ],
    });
    expect(preRevealTie.outcome).toBeNull();
    expect(preRevealTie.winningSide).toBeNull();
    expect(preRevealTie.winners).toEqual([]);

    const revealedTie = sanitizeCoinPayload({
      phase: 'reveal',
      ueeCount: 5,
      vanduulCount: 5,
      rewardKind: 'tickets',
      rewardAmount: 2,
      outcome: 'tie',
      winners: [{ displayName: 'MustBeStrippedOnTie', payoutQc: 300 }],
    });
    expect(revealedTie.outcome).toBe('tie');
    expect(revealedTie.winningSide).toBeNull();
    expect(revealedTie.winners).toEqual([]);

    expect(computeCoinCountSplit(9, 3)).toEqual({ ueePct: 75, vanduulPct: 25 });
    expect(formatRewardValue(1, 'tickets', 'es')).toBe('1 Ticket');
    expect(formatRewardValue(2, 'tickets', 'en')).toBe('2 Tickets');
    expect(formatRewardValue(300, 'qc', 'en')).toBe('300 QC');

    // Demo vote counts must agree with the majority-vote winner for both seed parities
    const evenDemo = createCoinDemoSnapshot(11_000, 20261214);
    expect(evenDemo.outcome).toBe('uee');
    expect(evenDemo.winningSide).toBe('uee');
    expect(evenDemo.ueeCount).toBeGreaterThan(evenDemo.vanduulCount);

    const oddDemo = createCoinDemoSnapshot(11_000, 20261215);
    expect(oddDemo.outcome).toBe('vanduul');
    expect(oddDemo.winningSide).toBe('vanduul');
    expect(oddDemo.vanduulCount).toBeGreaterThan(oddDemo.ueeCount);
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

    const demoReveal = createMiningDemoSnapshot(14_000, 12);
    expect(demoReveal.asteroids.filter((a) => a.content === 'gold')).toHaveLength(1);
    expect(demoReveal.asteroids.filter((a) => a.content === 'quantanium')).toHaveLength(2);
    expect(demoReveal.asteroids.filter((a) => a.content === 'empty')).toHaveLength(3);
    expect(demoReveal.prizeKind).toBe('tickets');
    expect(demoReveal.survivorCount).toBe(12);

    const preRevealMining = sanitizeMiningPayload({
      phase: 'running',
      round: 1,
      totalRounds: 3,
      participantCount: 10,
      survivorCount: 8,
      eliminatedCount: 2,
      asteroids: [],
    });
    expect(preRevealMining.survivorCount).toBeUndefined();
    expect(preRevealMining.eliminatedCount).toBeUndefined();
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

    const hackGated = sanitizeDataHackPayload({
      phase: 'running',
      participantCount: 12,
      entryCostQc: 50,
      followerOnly: true,
      maskedPattern: '_ U _ _',
      wildcardsUsed: 0,
      wildcardLockRemainingMs: 90_000,
      wildcardCooldownRemainingMs: -500,
    });
    expect(hackGated.entryCostQc).toBe(50);
    expect(hackGated.followerOnly).toBe(true);
    expect(hackGated.wildcardLockRemainingMs).toBe(90_000);
    expect(hackGated.wildcardCooldownRemainingMs).toBeNull();
  });
});

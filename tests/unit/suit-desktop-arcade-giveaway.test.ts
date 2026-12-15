import { describe, expect, it } from 'vitest';
import {
  arcadeBadgeKind,
  buildCoinConsoleState,
  buildGiveawayConsoleState,
  buildQuizConsoleState,
  buildRaceConsoleState,
  createCoinPreviewScenario,
  createGiveawayPreviewScenario,
  createQuizPreviewScenario,
  createRacePreviewScenario,
  giveawayBadgeKind,
  validateCoinConfig,
  validateQuizConfig,
  validateRaceConfig,
  type CoinScenarioId,
  type QuizScenarioId,
  type RaceScenarioId,
} from '../../apps/suit-desktop/src/components/arcadeGiveawayModels';

describe('SQP-021 Coin, Quiz, Race & Giveaway secrecy and scenario invariants', () => {
  it('keeps Coin winning side and winners hidden before reveal, including hostile payloads', () => {
    const hiddenScenarios: readonly CoinScenarioId[] = [
      'idle',
      'lobby',
      'running',
      'safety_delay',
      'cancelled',
      'error',
    ];
    for (const id of hiddenScenarios) {
      const state = createCoinPreviewScenario(id);
      expect(state.overlay.winningSide).toBeNull();
      expect(state.overlay.winners).toEqual([]);
    }

    const hostile = buildCoinConsoleState('running', {
      phase: 'running',
      potQc: 1000,
      ueeCount: 4,
      vanduulCount: 4,
      ueePoolQc: 500,
      vanduulPoolQc: 500,
      winningSide: 'vanduul',
      winners: [{ displayName: 'Leaked', payoutQc: 250 }],
    });
    expect(hostile.overlay.winningSide).toBeNull();
    expect(hostile.overlay.winners).toEqual([]);

    const reveal = createCoinPreviewScenario('reveal');
    expect(reveal.overlay.winningSide).toBe('uee');
    expect(reveal.overlay.winners.length).toBeGreaterThan(0);
    expect(reveal.split.ueePct + reveal.split.vanduulPct).toBe(100);
  });

  it('keeps Quiz correct option and vote counts hidden before reveal/finished', () => {
    const hiddenScenarios: readonly QuizScenarioId[] = [
      'idle',
      'lobby',
      'running',
      'safety_delay',
      'cancelled',
      'error',
    ];
    for (const id of hiddenScenarios) {
      const state = createQuizPreviewScenario(id, 'es');
      expect(state.overlay.correctOptionKey).toBeNull();
      expect(state.overlay.options.every((o) => o.votes === undefined)).toBe(true);
    }

    const hostile = buildQuizConsoleState(
      'running',
      {
        phase: 'running',
        round: 1,
        totalRounds: 5,
        participantCount: 10,
        question: 'Test?',
        options: [
          { key: 'A', label: 'Opt A', votes: 8 },
          { key: 'B', label: 'Opt B', votes: 2 },
        ],
        correctOptionKey: 'A',
      },
      1000,
    );
    expect(hostile.overlay.correctOptionKey).toBeNull();
    expect(hostile.overlay.options[0]?.votes).toBeUndefined();

    const reveal = createQuizPreviewScenario('reveal', 'en');
    expect(reveal.overlay.correctOptionKey).toBe('B');
    expect(reveal.overlay.options[1]?.votes).toBe(14);
  });

  it('keeps Quantum Race podium hidden until finished and ranks standings deterministically', () => {
    const hiddenScenarios: readonly RaceScenarioId[] = [
      'idle',
      'lobby',
      'countdown',
      'running',
      'safety_delay',
      'cancelled',
      'error',
    ];
    for (const id of hiddenScenarios) {
      const state = createRacePreviewScenario(id);
      expect(state.overlay.podium).toEqual([]);
    }

    const running = createRacePreviewScenario('running');
    expect(running.standings[0]?.shipId).toBe('comet');
    expect(running.standings[1]?.shipId).toBe('specter');

    const hostile = buildRaceConsoleState(
      'safety_delay',
      {
        phase: 'safety_delay',
        trackLength: 1000,
        elapsedMs: 30_000,
        pilots: [],
        podium: [{ rank: 1, pilotId: 'p1', displayName: 'Early', shipId: 'comet', prizeQc: 1000 }],
      },
      1000,
    );
    expect(hostile.overlay.podium).toEqual([]);

    const finished = createRacePreviewScenario('finished');
    expect(finished.overlay.podium).toHaveLength(3);
    expect(finished.overlay.podium[0]?.rank).toBe(1);
  });

  it('enforces ADR-0023 §10 Public free (weight 1, 0 tickets) vs Monthly weighted Giveaway secrecy', () => {
    const pub = createGiveawayPreviewScenario('open_public');
    expect(pub.kind).toBe('public');
    expect(pub.ticketsSpent).toBe(0);
    expect(pub.totalWeight).toBe(pub.participantCount);
    expect(pub.entries.every((e) => e.weight === 1)).toBe(true);
    expect(pub.entries.some((e) => !e.isFollower)).toBe(true);
    expect(pub.winnerDisplayName).toBeNull();

    const monthly = createGiveawayPreviewScenario('open_monthly');
    expect(monthly.kind).toBe('monthly');
    expect(monthly.ticketsSpent).toBe(64);
    expect(monthly.winnerDisplayName).toBeNull();

    // Hostile public giveaway trying to spend tickets or expose winner before revealed is neutralized.
    const hostile = buildGiveawayConsoleState({
      status: 'locked',
      kind: 'public',
      prizeTitle: 'Public Box',
      participantCount: 5,
      totalWeight: 99,
      ticketsSpent: 50,
      entries: [{ displayName: 'Guest', weight: 10, isFollower: false }],
      winnerDisplayName: 'Leaked_Winner',
      winnerWeight: 10,
    });
    expect(hostile.ticketsSpent).toBe(0);
    expect(hostile.totalWeight).toBe(5);
    expect(hostile.entries[0]?.weight).toBe(1);
    expect(hostile.winnerDisplayName).toBeNull();
    expect(hostile.winnerWeight).toBeNull();

    const revealed = createGiveawayPreviewScenario('revealed');
    expect(revealed.winnerDisplayName).toBe('Valkiria_01');
    expect(revealed.winnerWeight).toBe(12);
  });

  it('validates Coin, Quiz, and Race operator configs and badge mappings', () => {
    expect(validateCoinConfig({ entryFeeQc: '150', roundDurationSec: '30' }).ok).toBe(true);
    expect(validateCoinConfig({ entryFeeQc: '-1', roundDurationSec: '30' })).toMatchObject({
      ok: false,
      field: 'entryFeeQc',
      reason: 'outOfRange',
    });

    expect(
      validateQuizConfig({ prizeQc: '1500', totalRounds: '5', questionDurationSec: '25' }).ok,
    ).toBe(true);
    expect(
      validateQuizConfig({ prizeQc: '1500', totalRounds: '0', questionDurationSec: '25' }),
    ).toMatchObject({ ok: false, field: 'totalRounds', reason: 'outOfRange' });

    expect(validateRaceConfig({ entryFeeQc: '100', prizeQc: '3000' }).ok).toBe(true);
    expect(validateRaceConfig({ entryFeeQc: 'abc', prizeQc: '3000' })).toMatchObject({
      ok: false,
      field: 'entryFeeQc',
      reason: 'notInteger',
    });

    expect(arcadeBadgeKind('running')).toBe('online');
    expect(arcadeBadgeKind('countdown')).toBe('standby');
    expect(arcadeBadgeKind('error')).toBe('error');
    expect(giveawayBadgeKind('open')).toBe('online');
    expect(giveawayBadgeKind('locked')).toBe('standby');
    expect(giveawayBadgeKind('error')).toBe('error');
  });
});

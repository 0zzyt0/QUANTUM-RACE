import { describe, expect, it } from 'vitest';
import {
  arcadeBadgeKind,
  buildCoinConsoleState,
  buildGiveawayConsoleState,
  buildQuizConsoleState,
  buildRaceConsoleState,
  computeRacePodiumSplit,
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
  it('enforces Coin ADR-0023 §9 rules: full reward per winner (QC/Tickets), no pot/entry fee, and tie pays nobody', () => {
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
      expect(state.winnerPayouts).toEqual([]);
      expect(state.isTie).toBe(false);
      expect(state.overlay.entryFeeQc).toBe(0);
      expect(state.overlay.potQc).toBe(0);
    }

    // Hostile pre-reveal payload attempting to leak winning side, tie flag, or pot is neutralized.
    const hostile = buildCoinConsoleState(
      'running',
      {
        phase: 'running',
        entryFeeQc: 500,
        potQc: 1000,
        ueeCount: 4,
        vanduulCount: 4,
        ueePoolQc: 500,
        vanduulPoolQc: 500,
        winningSide: 'vanduul',
        winners: [{ displayName: 'Leaked', payoutQc: 250 }],
      },
      { reward: { kind: 'qc', amount: 300 }, isTie: true },
    );
    expect(hostile.overlay.winningSide).toBeNull();
    expect(hostile.overlay.winners).toEqual([]);
    expect(hostile.winnerPayouts).toEqual([]);
    expect(hostile.isTie).toBe(false);
    expect(hostile.overlay.entryFeeQc).toBe(0);
    expect(hostile.overlay.potQc).toBe(0);

    // Reveal with QC reward: every winner receives the EXACT full configured reward (never split).
    const revealQc = createCoinPreviewScenario('reveal', {
      reward: { kind: 'qc', amount: 400 },
      roundDurationSec: 30,
    });
    expect(revealQc.isTie).toBe(false);
    expect(revealQc.overlay.winningSide).toBe('uee');
    expect(revealQc.overlay.entryFeeQc).toBe(0);
    expect(revealQc.overlay.potQc).toBe(0);
    expect(revealQc.winnerPayouts.length).toBeGreaterThan(1);
    for (const w of revealQc.winnerPayouts) {
      expect(w.payout).toEqual({ kind: 'qc', amount: 400 });
    }
    for (const w of revealQc.overlay.winners) {
      expect(w.payoutQc).toBe(400);
    }
    expect(revealQc.voteSplit.ueePct + revealQc.voteSplit.vanduulPct).toBe(100);

    // Reveal with Tickets reward: every winner receives the full Ticket amount.
    const revealTickets = createCoinPreviewScenario('reveal', {
      reward: { kind: 'tickets', amount: 2 },
      roundDurationSec: 30,
    });
    expect(
      revealTickets.winnerPayouts.every(
        (w) => w.payout.kind === 'tickets' && w.payout.amount === 2,
      ),
    ).toBe(true);

    // Tie scenario: pays nobody and exposes no winning side.
    const tie = createCoinPreviewScenario('tie', {
      reward: { kind: 'qc', amount: 500 },
      roundDurationSec: 30,
    });
    expect(tie.isTie).toBe(true);
    expect(tie.overlay.winningSide).toBeNull();
    expect(tie.overlay.winners).toEqual([]);
    expect(tie.winnerPayouts).toEqual([]);
    expect(tie.voteSplit).toEqual({ ueePct: 50, vanduulPct: 50 });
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

  it('keeps Quantum Race podium hidden until finished and supports QC (55/30/15), Tickets, and La Caja', () => {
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
      expect(state.podiumRewards).toEqual([]);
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
      { prizeKind: 'qc', prizeAmount: 1000 },
    );
    expect(hostile.overlay.podium).toEqual([]);
    expect(hostile.podiumRewards).toEqual([]);

    // QC 55/30/15 split
    expect(computeRacePodiumSplit(3000)).toEqual([1650, 900, 450]);
    const finishedQc = createRacePreviewScenario('finished', {
      entryFeeQc: 100,
      prizeKind: 'qc',
      prizeAmount: 3000,
      cajaLabel: '',
    });
    expect(finishedQc.overlay.podium).toHaveLength(3);
    expect(finishedQc.podiumRewards[0]?.rewardLabel).toContain('QC');

    // Tickets podium split preserves sum cleanly
    expect(computeRacePodiumSplit(5)).toEqual([3, 2, 0]);
    expect(computeRacePodiumSplit(10)).toEqual([6, 3, 1]);
    const finishedTickets = createRacePreviewScenario('finished', {
      entryFeeQc: 50,
      prizeKind: 'tickets',
      prizeAmount: 10,
      cajaLabel: '',
    });
    expect(finishedTickets.podiumRewards[0]?.rewardLabel).toBe('+6 Tickets');
    expect(finishedTickets.podiumRewards[2]?.rewardLabel).toBe('+1 Ticket');

    // La Caja awards streamer-defined gift to #1
    const finishedCaja = createRacePreviewScenario('finished', {
      entryFeeQc: 0,
      prizeKind: 'caja',
      prizeAmount: 0,
      cajaLabel: 'Caja Sorpresa RSI',
    });
    expect(finishedCaja.podiumRewards[0]?.rewardLabel).toBe('Caja Sorpresa RSI');
    expect(finishedCaja.podiumRewards[1]?.rewardLabel).toBe('');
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

  it('validates Coin (QC/Tickets), Quiz, and Race (QC/Tickets/La Caja) configs and badge mappings', () => {
    expect(
      validateCoinConfig({ rewardKind: 'qc', rewardAmount: '250', roundDurationSec: '30' }),
    ).toEqual({
      ok: true,
      config: { reward: { kind: 'qc', amount: 250 }, roundDurationSec: 30 },
    });
    expect(
      validateCoinConfig({ rewardKind: 'tickets', rewardAmount: '2', roundDurationSec: '45' }),
    ).toEqual({
      ok: true,
      config: { reward: { kind: 'tickets', amount: 2 }, roundDurationSec: 45 },
    });
    expect(
      validateCoinConfig({ rewardKind: 'qc', rewardAmount: '0', roundDurationSec: '30' }),
    ).toMatchObject({ ok: false, field: 'rewardAmount', reason: 'outOfRange' });

    expect(
      validateQuizConfig({ prizeQc: '1500', totalRounds: '5', questionDurationSec: '25' }).ok,
    ).toBe(true);
    expect(
      validateQuizConfig({ prizeQc: '1500', totalRounds: '0', questionDurationSec: '25' }),
    ).toMatchObject({ ok: false, field: 'totalRounds', reason: 'outOfRange' });

    expect(
      validateRaceConfig({
        entryFeeQc: '100',
        prizeKind: 'qc',
        prizeAmount: '3000',
        cajaLabel: '',
      }).ok,
    ).toBe(true);
    expect(
      validateRaceConfig({
        entryFeeQc: '0',
        prizeKind: 'caja',
        prizeAmount: '0',
        cajaLabel: 'Caja Estelar',
      }),
    ).toEqual({
      ok: true,
      config: { entryFeeQc: 0, prizeKind: 'caja', prizeAmount: 0, cajaLabel: 'Caja Estelar' },
    });
    expect(
      validateRaceConfig({
        entryFeeQc: '0',
        prizeKind: 'caja',
        prizeAmount: '0',
        cajaLabel: '   ',
      }),
    ).toMatchObject({ ok: false, field: 'cajaLabel', reason: 'required' });
    expect(
      validateRaceConfig({
        entryFeeQc: 'abc',
        prizeKind: 'qc',
        prizeAmount: '3000',
        cajaLabel: '',
      }),
    ).toMatchObject({ ok: false, field: 'entryFeeQc', reason: 'notInteger' });

    expect(arcadeBadgeKind('running')).toBe('online');
    expect(arcadeBadgeKind('countdown')).toBe('standby');
    expect(arcadeBadgeKind('error')).toBe('error');
    expect(giveawayBadgeKind('open')).toBe('online');
    expect(giveawayBadgeKind('locked')).toBe('standby');
    expect(giveawayBadgeKind('error')).toBe('error');
  });
});

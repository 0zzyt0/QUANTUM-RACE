import { describe, expect, it } from 'vitest';
import {
  DATAHACK_COOLDOWN_MS,
  DATAHACK_DEFAULT_DURATION_SEC,
  DATAHACK_INITIAL_LOCK_MS,
  DATAHACK_WILDCARDS_TOTAL,
  MINING_DISTRIBUTION,
  MINING_TOTAL_ROUNDS,
  buildDataHackConsoleState,
  buildMiningConsoleState,
  canTriggerDataHackWildcard,
  computeQuantaniumPenalty,
  createDataHackPreviewScenario,
  createMiningPreviewScenario,
  hasValidMiningDistribution,
  lifecycleBadgeKind,
  validateDataHackConfig,
  validateMiningConfig,
  type DataHackScenarioId,
  type MiningScenarioId,
} from '../../apps/suit-desktop/src/components/minigameConsoleModels';
import { createMiningDemoSnapshot } from '../../packages/suit-renderers/src/minigame-models';

describe('SQP-020 Minería Loca desktop console & secrecy invariants', () => {
  it('enforces exact owner rule distribution (1 gold, 2 quantanium, 3 empty) and both end settlements', () => {
    expect(MINING_TOTAL_ROUNDS).toBe(3);
    expect(MINING_DISTRIBUTION).toEqual({ gold: 1, quantanium: 2, empty: 3 });

    const r1Reveal = createMiningPreviewScenario('round1_reveal');
    expect(r1Reveal.overlay.asteroids).toHaveLength(6);
    expect(hasValidMiningDistribution(r1Reveal.overlay.asteroids)).toBe(true);
    expect(r1Reveal.settlementKind).toBe('none');
    expect(r1Reveal.overlay.roundWinners).toEqual([]);

    // Nugget win: ends immediately; ONLY nugget finders receive the full prize each.
    const nuggetWin = createMiningPreviewScenario('round3_finished');
    expect(hasValidMiningDistribution(nuggetWin.overlay.asteroids)).toBe(true);
    expect(nuggetWin.settlementKind).toBe('nugget_winners');
    expect(nuggetWin.overlay.roundWinners).toHaveLength(2);
    expect(nuggetWin.overlay.roundWinners.every((w) => w.rewardQc === nuggetWin.prize.amount)).toBe(
      true,
    );

    // 3 rounds with no nugget found -> remaining survivors get consolation (QC or Tickets).
    const consolationEnd = createMiningPreviewScenario('round3_consolation');
    expect(consolationEnd.overlay.round).toBe(3);
    expect(hasValidMiningDistribution(consolationEnd.overlay.asteroids)).toBe(true);
    expect(consolationEnd.settlementKind).toBe('consolation_survivors');
    expect(consolationEnd.overlay.roundWinners).toHaveLength(2);

    // OBS renderer demo snapshot also matches 1 gold / 2 quantanium / 3 empty on reveal.
    const obsDemoReveal = createMiningDemoSnapshot(15_000);
    expect(obsDemoReveal.phase).toBe('reveal');
    expect(hasValidMiningDistribution(obsDemoReveal.asteroids)).toBe(true);
  });

  it('caps Quantanium penalty to min(penaltyQc, availableQc) so balances never go negative', () => {
    expect(computeQuantaniumPenalty(500, 150)).toBe(150);
    expect(computeQuantaniumPenalty(80, 150)).toBe(80);
    expect(computeQuantaniumPenalty(0, 150)).toBe(0);
    expect(computeQuantaniumPenalty(-25, 150)).toBe(0);
    expect(computeQuantaniumPenalty(300, 0)).toBe(0);
  });

  it('never leaks asteroid contents or winners before reveal/finished, including cancelled/error', () => {
    const preRevealScenarios: readonly MiningScenarioId[] = [
      'idle',
      'lobby',
      'round1_picks',
      'safety_delay',
      'cancelled',
      'error',
    ];

    for (const id of preRevealScenarios) {
      const state = createMiningPreviewScenario(id);
      expect(state.overlay.asteroids.every((a) => a.content === 'hidden')).toBe(true);
      expect(state.overlay.roundWinners).toEqual([]);
      expect(state.settlementKind).toBe('none');
    }

    // Even if a hostile/buggy raw payload injects contents during `running`, sanitizer strips them.
    const hostile = buildMiningConsoleState(
      'running',
      {
        phase: 'running',
        round: 1,
        totalRounds: 3,
        participantCount: 10,
        asteroids: [
          { slot: 1, minersCount: 2, instabilityPct: 20, content: 'gold' },
          { slot: 2, minersCount: 2, instabilityPct: 90, content: 'quantanium' },
          { slot: 3, minersCount: 2, instabilityPct: 10, content: 'empty' },
          { slot: 4, minersCount: 2, instabilityPct: 10, content: 'empty' },
          { slot: 5, minersCount: 1, instabilityPct: 90, content: 'quantanium' },
          { slot: 6, minersCount: 1, instabilityPct: 10, content: 'empty' },
        ],
        roundWinners: [{ displayName: 'Leaked_Pilot', rewardQc: 9999 }],
      },
      {
        sessionId: 's1',
        entryCostQc: 50,
        prize: { kind: 'qc', amount: 1000 },
        consolation: { kind: 'tickets', amount: 1 },
        penaltyQc: 100,
        settlementKind: 'nugget_winners',
        survivorCount: 10,
        eliminatedCount: 0,
      },
    );
    expect(hostile.overlay.asteroids.every((a) => a.content === 'hidden')).toBe(true);
    expect(hostile.overlay.roundWinners).toEqual([]);
    expect(hostile.settlementKind).toBe('none');
  });

  it('validates Minería Loca prize/consolation (QC or Tickets), penaltyQc, and entry < prize bounds', () => {
    expect(
      validateMiningConfig({
        entryCostQc: '100',
        prizeKind: 'qc',
        prizeAmount: '2500',
        consolationKind: 'tickets',
        consolationAmount: '1',
        penaltyQc: '150',
        roundDurationSec: '45',
      }),
    ).toEqual({
      ok: true,
      config: {
        entryCostQc: 100,
        prize: { kind: 'qc', amount: 2500 },
        consolation: { kind: 'tickets', amount: 1 },
        penaltyQc: 150,
        roundDurationSec: 45,
      },
    });

    // Rejects entry cost >= QC prize.
    expect(
      validateMiningConfig({
        entryCostQc: '500',
        prizeKind: 'qc',
        prizeAmount: '500',
        consolationKind: 'qc',
        consolationAmount: '100',
        penaltyQc: '100',
        roundDurationSec: '45',
      }),
    ).toMatchObject({ ok: false, field: 'entryCostQc', reason: 'entryNotBelowPrize' });

    // Ticket prize allows QC entry fee cleanly.
    expect(
      validateMiningConfig({
        entryCostQc: '200',
        prizeKind: 'tickets',
        prizeAmount: '2',
        consolationKind: 'qc',
        consolationAmount: '100',
        penaltyQc: '75',
        roundDurationSec: '45',
      }),
    ).toMatchObject({
      ok: true,
      config: { prize: { kind: 'tickets', amount: 2 }, consolation: { kind: 'qc', amount: 100 } },
    });

    expect(
      validateMiningConfig({
        entryCostQc: '10.5',
        prizeKind: 'qc',
        prizeAmount: '2500',
        consolationKind: 'tickets',
        consolationAmount: '1',
        penaltyQc: '150',
        roundDurationSec: '45',
      }),
    ).toMatchObject({ ok: false, field: 'entryCostQc', reason: 'notInteger' });

    expect(
      validateMiningConfig({
        entryCostQc: '0',
        prizeKind: 'qc',
        prizeAmount: '2500',
        consolationKind: 'tickets',
        consolationAmount: '1',
        penaltyQc: '-5',
        roundDurationSec: '45',
      }),
    ).toMatchObject({ ok: false, field: 'penaltyQc', reason: 'outOfRange' });
  });
});

describe('SQP-020 DataHack desktop console, wildcard gating & secrecy invariants', () => {
  it('enforces 5-minute default, follower-only paid entry, 3 wildcards, 90 s lock and 90 s cooldown', () => {
    expect(DATAHACK_DEFAULT_DURATION_SEC).toBe(300);
    expect(DATAHACK_WILDCARDS_TOTAL).toBe(3);
    expect(DATAHACK_INITIAL_LOCK_MS).toBe(90_000);
    expect(DATAHACK_COOLDOWN_MS).toBe(90_000);

    const locked = createDataHackPreviewScenario('running_locked');
    expect(locked.followerOnly).toBe(true);
    expect(locked.entryCostQc).toBeGreaterThan(0);
    expect(locked.wildcardLockRemainingMs).toBeGreaterThan(0);
    expect(canTriggerDataHackWildcard(locked)).toBe(false);

    const ready = createDataHackPreviewScenario('running_wildcard_ready');
    expect(ready.wildcardLockRemainingMs).toBe(0);
    expect(ready.wildcardCooldownRemainingMs).toBe(0);
    expect(canTriggerDataHackWildcard(ready)).toBe(true);

    const cooldown = createDataHackPreviewScenario('running_cooldown');
    expect(cooldown.wildcardCooldownRemainingMs).toBeGreaterThan(0);
    expect(canTriggerDataHackWildcard(cooldown)).toBe(false);

    const reveal = createDataHackPreviewScenario('reveal');
    expect(canTriggerDataHackWildcard(reveal)).toBe(false);
    expect(reveal.overlay.revealedWord).toBe('QUANTUM');
    expect(reveal.overlay.winnerDisplayName).toBe('Orion_K');
  });

  it('never leaks hidden word, winner or attempt match flags before reveal/finished', () => {
    const preRevealScenarios: readonly DataHackScenarioId[] = [
      'idle',
      'lobby',
      'running_locked',
      'running_wildcard_ready',
      'running_cooldown',
      'safety_delay',
      'cancelled',
      'error',
    ];

    for (const id of preRevealScenarios) {
      const state = createDataHackPreviewScenario(id);
      expect(state.overlay.revealedWord).toBeNull();
      expect(state.overlay.winnerDisplayName).toBeNull();
      for (const att of state.overlay.recentAttempts) {
        expect(att.matched).toBeUndefined();
      }
    }

    // Even if a hostile raw payload injects revealedWord during `running`, sanitizer strips it.
    const hostile = buildDataHackConsoleState(
      'running',
      {
        phase: 'running',
        participantCount: 12,
        maskedPattern: '_ _ _ _ _ _ _',
        wildcardsUsed: 0,
        wildcardsTotal: 3,
        recentAttempts: [{ displayName: 'Pilot', guess: 'SECRET', matched: true }],
        revealedWord: 'SECRET',
        winnerDisplayName: 'Pilot',
      },
      { sessionId: 'h1', entryCostQc: 50, prize: { kind: 'qc', amount: 1200 }, durationSec: 300 },
    );
    expect(hostile.overlay.revealedWord).toBeNull();
    expect(hostile.overlay.winnerDisplayName).toBeNull();
    expect(hostile.overlay.recentAttempts[0]?.matched).toBeUndefined();
  });

  it('keeps QC fees independent of ticket counts and ends unsolved games without a winner', () => {
    const draft = {
      entryCostQc: '50',
      prizeKind: 'tickets' as const,
      prizeAmount: '2',
      durationSec: '300',
      category: 'DRIVE',
    };
    const result = validateDataHackConfig(draft);
    if (!result.ok) throw new Error(result.reason);
    const solved = createDataHackPreviewScenario('finished', result.config);
    expect(solved.prize).toEqual({ kind: 'tickets', amount: 2 });
    expect(solved.overlay.prizeLabel).toBe('2 Tickets');
    const missed = createDataHackPreviewScenario('no_winner', result.config);
    expect(missed.overlay.winnerDisplayName).toBeNull();
    expect(missed.overlay.recentAttempts.some((a) => a.matched)).toBe(false);
    expect(missed.overlay.revealedWord).toBe('QUANTUM');
    for (const prizeAmount of ['0', '1001', '1.2'])
      expect(validateDataHackConfig({ ...draft, prizeAmount }).ok).toBe(false);
  });

  it('validates DataHack paid entry, entry < prize, duration, category and lifecycle badges', () => {
    expect(
      validateDataHackConfig({
        entryCostQc: '50',
        prizeKind: 'qc',
        prizeAmount: '1500',
        durationSec: '300',
        category: 'DRIVE',
      }),
    ).toEqual({
      ok: true,
      config: {
        entryCostQc: 50,
        prize: { kind: 'qc', amount: 1500 },
        durationSec: 300,
        category: 'DRIVE',
        followerOnly: true,
      },
    });

    // Owner rule: DataHack is never free (entryCostQc >= 1).
    expect(
      validateDataHackConfig({
        entryCostQc: '0',
        prizeKind: 'qc',
        prizeAmount: '1500',
        durationSec: '300',
        category: 'DRIVE',
      }),
    ).toMatchObject({ ok: false, field: 'entryCostQc', reason: 'outOfRange' });

    // Owner rule: entry fee must be lower than prize.
    expect(
      validateDataHackConfig({
        entryCostQc: '1500',
        prizeKind: 'qc',
        prizeAmount: '1500',
        durationSec: '300',
        category: 'DRIVE',
      }),
    ).toMatchObject({ ok: false, field: 'entryCostQc', reason: 'entryNotBelowPrize' });

    expect(
      validateDataHackConfig({
        entryCostQc: '50',
        prizeKind: 'qc',
        prizeAmount: '1500',
        durationSec: '30',
        category: 'DRIVE',
      }),
    ).toMatchObject({ ok: false, field: 'durationSec', reason: 'outOfRange' });

    expect(
      validateDataHackConfig({
        entryCostQc: '50',
        prizeKind: 'qc',
        prizeAmount: '1500',
        durationSec: '300',
        category: 'X'.repeat(45),
      }),
    ).toMatchObject({ ok: false, field: 'category', reason: 'tooLong' });

    expect(lifecycleBadgeKind('running')).toBe('online');
    expect(lifecycleBadgeKind('lobby')).toBe('standby');
    expect(lifecycleBadgeKind('safety_delay')).toBe('standby');
    expect(lifecycleBadgeKind('error')).toBe('error');
    expect(lifecycleBadgeKind('cancelled')).toBe('offline');
    expect(lifecycleBadgeKind('idle')).toBe('offline');
  });
});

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
  it('enforces exact owner rule distribution (1 gold, 2 quantanium, 3 empty) on reveal', () => {
    expect(MINING_TOTAL_ROUNDS).toBe(3);
    expect(MINING_DISTRIBUTION).toEqual({ gold: 1, quantanium: 2, empty: 3 });

    const r1Reveal = createMiningPreviewScenario('round1_reveal');
    expect(r1Reveal.overlay.asteroids).toHaveLength(6);
    expect(hasValidMiningDistribution(r1Reveal.overlay.asteroids)).toBe(true);

    const r3Finished = createMiningPreviewScenario('round3_finished');
    expect(r3Finished.overlay.round).toBe(3);
    expect(hasValidMiningDistribution(r3Finished.overlay.asteroids)).toBe(true);
    expect(r3Finished.overlay.roundWinners).toHaveLength(1);
    expect(r3Finished.overlay.roundWinners[0]?.rewardQc).toBe(r3Finished.prizeQc);

    // OBS renderer demo snapshot also matches 1 gold / 2 quantanium / 3 empty on reveal.
    const obsDemoReveal = createMiningDemoSnapshot(15_000);
    expect(obsDemoReveal.phase).toBe('reveal');
    expect(hasValidMiningDistribution(obsDemoReveal.asteroids)).toBe(true);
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
        prizeQc: 1000,
        survivorCount: 10,
        eliminatedCount: 0,
      },
    );
    expect(hostile.overlay.asteroids.every((a) => a.content === 'hidden')).toBe(true);
    expect(hostile.overlay.roundWinners).toEqual([]);
  });

  it('validates Minería Loca operator configuration bounds', () => {
    expect(
      validateMiningConfig({ entryCostQc: '100', prizeQc: '2500', roundDurationSec: '45' }),
    ).toEqual({
      ok: true,
      config: { entryCostQc: 100, prizeQc: 2500, roundDurationSec: 45 },
    });

    expect(
      validateMiningConfig({ entryCostQc: '10.5', prizeQc: '2500', roundDurationSec: '45' }),
    ).toMatchObject({ ok: false, field: 'entryCostQc', reason: 'notInteger' });

    expect(
      validateMiningConfig({ entryCostQc: '0', prizeQc: '2500', roundDurationSec: '10' }),
    ).toMatchObject({ ok: false, field: 'roundDurationSec', reason: 'outOfRange' });
  });
});

describe('SQP-020 DataHack desktop console, wildcard gating & secrecy invariants', () => {
  it('enforces 5-minute default, 3 wildcards, 90 s initial lock and 90 s cooldown gating', () => {
    expect(DATAHACK_DEFAULT_DURATION_SEC).toBe(300);
    expect(DATAHACK_WILDCARDS_TOTAL).toBe(3);
    expect(DATAHACK_INITIAL_LOCK_MS).toBe(90_000);
    expect(DATAHACK_COOLDOWN_MS).toBe(90_000);

    const locked = createDataHackPreviewScenario('running_locked');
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
      { sessionId: 'h1', prizeQc: 1200, durationSec: 300 },
    );
    expect(hostile.overlay.revealedWord).toBeNull();
    expect(hostile.overlay.winnerDisplayName).toBeNull();
    expect(hostile.overlay.recentAttempts[0]?.matched).toBeUndefined();
  });

  it('validates DataHack operator configuration and maps lifecycle badge kinds', () => {
    expect(
      validateDataHackConfig({ prizeQc: '1500', durationSec: '300', category: 'DRIVE' }),
    ).toEqual({
      ok: true,
      config: { prizeQc: 1500, durationSec: 300, category: 'DRIVE' },
    });

    expect(
      validateDataHackConfig({ prizeQc: '1500', durationSec: '30', category: 'DRIVE' }),
    ).toMatchObject({ ok: false, field: 'durationSec', reason: 'outOfRange' });

    expect(
      validateDataHackConfig({
        prizeQc: '1500',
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

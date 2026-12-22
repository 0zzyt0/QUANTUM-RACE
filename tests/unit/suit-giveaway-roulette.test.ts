import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  DEMO_GIVEAWAY_ENTRANTS,
  ROULETTE_SPIN_DURATION_MS,
  buildGiveawayRouletteSlices,
  buildRouletteConfetti,
  computeRouletteTargetRotationDeg,
  findActiveSliceIndex,
  sampleDemoGiveawayPhase,
  sampleRouletteSpin,
} from '../../apps/suit-overlay/src/views/giveawayRouletteModels';

const ROOT = resolve(import.meta.dirname, '..', '..');

describe('SQP-055 OBS Giveaway Winner Roulette models, fairness & determinism', () => {
  it('always includes the authoritative Rust winner and lands the pointer squarely on their slice', () => {
    const slices = buildGiveawayRouletteSlices({
      winnerDisplayName: 'Cmdr_Valkyrie',
      winnerWeight: 24,
      entrants: DEMO_GIVEAWAY_ENTRANTS,
      participantCount: DEMO_GIVEAWAY_ENTRANTS.length,
      isPublic: false,
      seedText: 'gway-monthly-1',
      lang: 'es',
    });

    expect(slices.length).toBe(DEMO_GIVEAWAY_ENTRANTS.length);
    expect(slices[0]?.startAngleDeg).toBe(0);
    expect(slices[slices.length - 1]?.endAngleDeg).toBeCloseTo(360, 6);

    const winners = slices.filter((s) => s.isWinner);
    expect(winners).toHaveLength(1);
    expect(winners[0]?.label).toBe('Cmdr_Valkyrie');

    const targetDeg = computeRouletteTargetRotationDeg(slices, 'gway-monthly-1:Cmdr_Valkyrie');
    expect(targetDeg).toBeGreaterThanOrEqual(6 * 360);

    // At spin end, pointer MUST land strictly on the authoritative winner slice
    const finalSample = sampleRouletteSpin(
      ROULETTE_SPIN_DURATION_MS,
      targetDeg,
      slices,
      ROULETTE_SPIN_DURATION_MS,
      false,
    );
    expect(finalSample.isLocked).toBe(true);
    expect(slices[finalSample.activeSliceIndex]?.isWinner).toBe(true);
    expect(slices[findActiveSliceIndex(slices, targetDeg)]?.label).toBe('Cmdr_Valkyrie');

    // Reduced motion locks immediately on the winner slice at elapsedMs = 0
    const reducedSample = sampleRouletteSpin(0, targetDeg, slices, ROULETTE_SPIN_DURATION_MS, true);
    expect(reducedSample.isLocked).toBe(true);
    expect(slices[reducedSample.activeSliceIndex]?.isWinner).toBe(true);
  });

  it('gracefully handles snapshots without entrants or with an underdog winner outside top entrants', () => {
    const noEntrantsSlices = buildGiveawayRouletteSlices({
      winnerDisplayName: 'SoloWinner',
      winnerWeight: 3,
      entrants: null,
      participantCount: 14,
      isPublic: false,
      seedText: 'gway-live-2',
      lang: 'es',
    });

    expect(noEntrantsSlices.length).toBeGreaterThanOrEqual(8);
    expect(noEntrantsSlices.some((s) => s.isWinner && s.label === 'SoloWinner')).toBe(true);
    const target = computeRouletteTargetRotationDeg(noEntrantsSlices, 'gway-live-2:SoloWinner');
    expect(noEntrantsSlices[findActiveSliceIndex(noEntrantsSlices, target)]?.isWinner).toBe(true);

    const underdogSlices = buildGiveawayRouletteSlices({
      winnerDisplayName: 'LuckyOneTicket',
      winnerWeight: 1,
      entrants: DEMO_GIVEAWAY_ENTRANTS,
      participantCount: 60,
      isPublic: false,
      seedText: 'gway-underdog',
      lang: 'en',
    });
    expect(underdogSlices.some((s) => s.isWinner && s.label === 'LuckyOneTicket')).toBe(true);
  });

  it('cycles demo phases deterministically and produces repeatable confetti bursts', () => {
    expect(sampleDemoGiveawayPhase(500)).toBe('open');
    expect(sampleDemoGiveawayPhase(4_500)).toBe('closed');
    expect(sampleDemoGiveawayPhase(8_000)).toBe('drawn');

    const a = buildRouletteConfetti('gway-1:Pilot', 20);
    const b = buildRouletteConfetti('gway-1:Pilot', 20);
    expect(a).toEqual(b);
    expect(a).toHaveLength(20);
  });

  it('keeps all SQP-055 roulette files deterministic, secrecy-gated and free of external URLs', () => {
    const files = [
      'apps/suit-overlay/src/views/giveawayRouletteModels.ts',
      'apps/suit-overlay/src/views/GiveawayRouletteWheel.tsx',
      'apps/suit-overlay/src/audio/giveawayRouletteAudio.ts',
      'apps/suit-overlay/src/styles-giveaway-roulette.css',
      'apps/suit-overlay/src/views/GiveawayOverlay.tsx',
    ];
    for (const rel of files) {
      const src = readFileSync(resolve(ROOT, rel), 'utf8');
      expect(src, `${rel} must never call Math.random`).not.toMatch(/Math\.random/);
      expect(src, `${rel} must never embed external URLs`).not.toMatch(/https?:\/\//i);
    }

    const overlaySrc = readFileSync(
      resolve(ROOT, 'apps/suit-overlay/src/views/GiveawayOverlay.tsx'),
      'utf8',
    );
    expect(overlaySrc).toContain("safe.state === 'drawn' && Boolean(safe.winnerDisplayName)");
  });
});

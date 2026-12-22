import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseMaskedSlots } from '../../packages/suit-renderers/src/minigame-models';
import {
  ASTEROID_SILHOUETTES,
  computeBannerUrgency,
  computeDataHackProgress,
  computeGiveawayAvgWeight,
  getAsteroidSilhouette,
  getInstabilityTone,
} from '../../apps/suit-overlay/src/views/arcadeOverlayHelpers';

const ROOT = resolve(__dirname, '../..');

describe('SQP-043 OBS broadcast polish helpers (Mining, DataHack, Giveaway & Banner)', () => {
  it('provides 6 distinct deterministic asteroid silhouettes and instability thresholds', () => {
    expect(ASTEROID_SILHOUETTES).toHaveLength(6);
    expect(new Set(ASTEROID_SILHOUETTES.map((s) => s.polygon)).size).toBe(6);

    expect(getAsteroidSilhouette(1).slot).toBe(1);
    expect(getAsteroidSilhouette(6).slot).toBe(6);
    expect(getAsteroidSilhouette(99).slot).toBe(6);
    expect(getAsteroidSilhouette(0).slot).toBe(1);

    expect(getInstabilityTone(0)).toBe('safe');
    expect(getInstabilityTone(39)).toBe('safe');
    expect(getInstabilityTone(40)).toBe('warn');
    expect(getInstabilityTone(74)).toBe('warn');
    expect(getInstabilityTone(75)).toBe('critical');
    expect(getInstabilityTone(100)).toBe('critical');
  });

  it('computes DataHack decryption progress strictly from public masked slots', () => {
    expect(computeDataHackProgress(parseMaskedSlots(''))).toEqual({
      revealed: 0,
      totalLetters: 0,
      pct: 0,
    });
    expect(computeDataHackProgress(parseMaskedSlots('S _ A _ / _ I T I Z _ N'))).toEqual({
      revealed: 7,
      totalLetters: 11,
      pct: 64,
    });
    expect(computeDataHackProgress(parseMaskedSlots('QUANTUM'))).toEqual({
      revealed: 7,
      totalLetters: 7,
      pct: 100,
    });
  });

  it('classifies Banner countdown urgency and Giveaway average ticket weight cleanly', () => {
    expect(computeBannerUrgency(null)).toBe('normal');
    expect(computeBannerUrgency(0)).toBe('normal');
    expect(computeBannerUrgency(3_600_000)).toBe('normal');
    expect(computeBannerUrgency(600_000)).toBe('soon');
    expect(computeBannerUrgency(90_000)).toBe('final');

    expect(computeGiveawayAvgWeight(40, 120, false)).toBe('3.0');
    expect(computeGiveawayAvgWeight(40, 40, true)).toBeNull();
    expect(computeGiveawayAvgWeight(0, 0, false)).toBeNull();
  });

  it('keeps all SQP-043 overlay files deterministic and free of external URLs', () => {
    const files = [
      'apps/suit-overlay/src/views/arcadeOverlayHelpers.ts',
      'apps/suit-overlay/src/views/MiningOverlay.tsx',
      'apps/suit-overlay/src/views/DataHackOverlay.tsx',
      'apps/suit-overlay/src/views/GiveawayOverlay.tsx',
      'apps/suit-overlay/src/views/BannerOverlay.tsx',
      'apps/suit-overlay/src/styles-arcade-polish.css',
    ];
    for (const rel of files) {
      const src = readFileSync(resolve(ROOT, rel), 'utf8');
      expect(src, `${rel} must never call Math.random`).not.toMatch(/Math\.random/);
      expect(src, `${rel} must never embed external URLs`).not.toMatch(/https?:\/\//);
    }
  });
});

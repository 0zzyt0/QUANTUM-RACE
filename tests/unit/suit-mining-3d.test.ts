import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  MINING_3D_SLOT_LAYOUTS,
  createMiningRng,
  getMining3DSlotLayout,
  resolveMiningAsteroidVisualState,
  sampleQuantaniumExplosion,
} from '../../apps/suit-overlay/src/three/mining/mining3dModels';

const ROOT = resolve(import.meta.dirname, '..', '..');

describe('SQP-053 Minería Loca 3D PBR stage models, secrecy & explosion curves', () => {
  it('defines 6 distinct deterministic 3D asteroid slots aligned in a 3x2 formation', () => {
    expect(MINING_3D_SLOT_LAYOUTS).toHaveLength(6);
    expect(MINING_3D_SLOT_LAYOUTS.map((s) => s.slot)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(getMining3DSlotLayout(0).slot).toBe(1);
    expect(getMining3DSlotLayout(99).slot).toBe(6);

    const rngA = createMiningRng(20261222);
    const rngB = createMiningRng(20261222);
    const seqA = Array.from({ length: 8 }, () => rngA());
    const seqB = Array.from({ length: 8 }, () => rngB());
    expect(seqA).toEqual(seqB);
    for (const v of seqA) {
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
  });

  it('never reveals gold/quantanium/empty visual states before reveal or finished (secrecy invariant)', () => {
    const preRevealPhases = ['idle', 'lobby', 'running', 'safety_delay'] as const;
    for (const phase of preRevealPhases) {
      expect(resolveMiningAsteroidVisualState({ content: 'gold', minersCount: 3 }, phase)).not.toBe(
        'gold_burst',
      );
      expect(
        resolveMiningAsteroidVisualState({ content: 'quantanium', minersCount: 3 }, phase),
      ).not.toBe('quantanium_detonate');
      expect(
        resolveMiningAsteroidVisualState({ content: 'empty', minersCount: 3 }, phase),
      ).not.toBe('empty_crumble');
    }

    expect(
      resolveMiningAsteroidVisualState({ content: 'hidden', minersCount: 4 }, 'safety_delay'),
    ).toBe('drilling');
    expect(
      resolveMiningAsteroidVisualState({ content: 'hidden', minersCount: 0 }, 'safety_delay'),
    ).toBe('idle');
    expect(resolveMiningAsteroidVisualState({ content: 'hidden', minersCount: 2 }, 'running')).toBe(
      'targeting',
    );

    expect(resolveMiningAsteroidVisualState({ content: 'gold', minersCount: 2 }, 'reveal')).toBe(
      'gold_burst',
    );
    expect(
      resolveMiningAsteroidVisualState({ content: 'quantanium', minersCount: 2 }, 'reveal'),
    ).toBe('quantanium_detonate');
    expect(resolveMiningAsteroidVisualState({ content: 'empty', minersCount: 0 }, 'finished')).toBe(
      'empty_crumble',
    );
  });

  it('computes bounded, smooth Quantanium shockwave, fireball, debris and camera trauma curves', () => {
    const atIgnition = sampleQuantaniumExplosion(0.05);
    const midBlast = sampleQuantaniumExplosion(0.6);
    const aftermath = sampleQuantaniumExplosion(3.0);

    expect(atIgnition.flashIntensity).toBeGreaterThan(0.7);
    expect(atIgnition.cameraTrauma).toBeGreaterThan(0.7);
    expect(midBlast.shockwaveScale).toBeGreaterThan(atIgnition.shockwaveScale);
    expect(midBlast.debrisDistance).toBeGreaterThan(atIgnition.debrisDistance);
    expect(aftermath.shockwaveOpacity).toBe(0);
    expect(aftermath.fireballOpacity).toBe(0);
    expect(aftermath.cameraTrauma).toBe(0);
    expect(aftermath.debrisDistance).toBeGreaterThan(midBlast.debrisDistance);
  });

  it('keeps all SQP-053 3D Mining modules deterministic, lazy-loaded and free of external URLs', () => {
    const files = [
      'apps/suit-overlay/src/three/mining/mining3dModels.ts',
      'apps/suit-overlay/src/three/mining/mining3dTextures.ts',
      'apps/suit-overlay/src/three/mining/mining3dAudio.ts',
      'apps/suit-overlay/src/three/mining/Mining3DScene.tsx',
      'apps/suit-overlay/src/views/MiningOverlay.tsx',
      'apps/suit-overlay/src/styles-mining-3d.css',
    ];
    for (const rel of files) {
      const src = readFileSync(resolve(ROOT, rel), 'utf8');
      expect(src, `${rel} must never use Math.random`).not.toMatch(/Math\.random/);
      expect(src, `${rel} must never embed external URLs`).not.toMatch(/https?:\/\//i);
    }

    const overlaySrc = readFileSync(
      resolve(ROOT, 'apps/suit-overlay/src/views/MiningOverlay.tsx'),
      'utf8',
    );
    expect(overlaySrc).toContain("import('../three/mining/Mining3DScene')");
    expect(overlaySrc).toContain('data-mining-mode="3d"');
    expect(overlaySrc).toContain('data-mining-mode="2d"');
  });
});

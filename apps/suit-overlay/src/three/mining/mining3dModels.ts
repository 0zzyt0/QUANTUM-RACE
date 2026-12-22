export type Mining3DSlot = 1 | 2 | 3 | 4 | 5 | 6;
export type Mining3DPhase = 'idle' | 'lobby' | 'running' | 'safety_delay' | 'reveal' | 'finished';
export type Mining3DContent = 'hidden' | 'gold' | 'quantanium' | 'empty';

export type MiningAsteroidVisualState =
  'idle' | 'targeting' | 'drilling' | 'gold_burst' | 'quantanium_detonate' | 'empty_crumble';

export interface Mining3DSlotLayout {
  slot: Mining3DSlot;
  x: number;
  y: number;
  z: number;
  baseRadius: number;
  spinX: number;
  spinY: number;
  spinZ: number;
  bobPhase: number;
}

/**
 * 3x2 cinematic perspective formation aligned cleanly with the 6 overlay HUD cells.
 * Slightly staggered in Z so each asteroid catches distinct rim lighting and depth.
 */
export const MINING_3D_SLOT_LAYOUTS: readonly Mining3DSlotLayout[] = [
  {
    slot: 1,
    x: -4.25,
    y: 1.55,
    z: 0.15,
    baseRadius: 1.06,
    spinX: 0.16,
    spinY: 0.28,
    spinZ: 0.08,
    bobPhase: 0.2,
  },
  {
    slot: 2,
    x: 0.0,
    y: 1.62,
    z: -0.2,
    baseRadius: 1.09,
    spinX: -0.14,
    spinY: 0.25,
    spinZ: 0.11,
    bobPhase: 1.4,
  },
  {
    slot: 3,
    x: 4.25,
    y: 1.55,
    z: 0.12,
    baseRadius: 1.05,
    spinX: 0.19,
    spinY: -0.24,
    spinZ: 0.07,
    bobPhase: 2.6,
  },
  {
    slot: 4,
    x: -4.25,
    y: -1.62,
    z: 0.22,
    baseRadius: 1.08,
    spinX: -0.18,
    spinY: -0.26,
    spinZ: -0.09,
    bobPhase: 3.7,
  },
  {
    slot: 5,
    x: 0.0,
    y: -1.56,
    z: -0.14,
    baseRadius: 1.04,
    spinX: 0.15,
    spinY: 0.3,
    spinZ: -0.1,
    bobPhase: 4.9,
  },
  {
    slot: 6,
    x: 4.25,
    y: -1.62,
    z: 0.18,
    baseRadius: 1.07,
    spinX: -0.16,
    spinY: -0.22,
    spinZ: 0.12,
    bobPhase: 5.8,
  },
] as const;

export function getMining3DSlotLayout(slot: number): Mining3DSlotLayout {
  const idx = Math.max(0, Math.min(MINING_3D_SLOT_LAYOUTS.length - 1, Math.floor(slot) - 1));
  return MINING_3D_SLOT_LAYOUTS[idx] ?? MINING_3D_SLOT_LAYOUTS[0]!;
}

/** Deterministic Mulberry32 PRNG (seeded, fully repeatable). */
export function createMiningRng(seed: number): () => number {
  let state = Math.floor(seed) >>> 0 || 0x9e3779b9;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Resolves the 3D presentation state of one asteroid strictly from public
 * sanitized payload fields. Never reveals hidden content before reveal/finished.
 */
export function resolveMiningAsteroidVisualState(
  asteroid: { content: Mining3DContent; minersCount: number },
  phase: Mining3DPhase,
): MiningAsteroidVisualState {
  if (phase === 'reveal' || phase === 'finished') {
    if (asteroid.content === 'gold') return 'gold_burst';
    if (asteroid.content === 'quantanium') return 'quantanium_detonate';
    if (asteroid.content === 'empty') return 'empty_crumble';
  }
  if (phase === 'safety_delay' && asteroid.minersCount > 0) {
    return 'drilling';
  }
  if ((phase === 'running' || phase === 'lobby') && asteroid.minersCount > 0) {
    return 'targeting';
  }
  return 'idle';
}

export interface MiningExplosionSample {
  /** Normalized progress `0..1` of the primary detonation burst (first 2.2 s). */
  burstT: number;
  /** Core flash intensity (`0..1`) peaking sharply right after ignition. */
  flashIntensity: number;
  /** Expanding plasma shockwave ring scale (`0.4 .. 5.2`). */
  shockwaveScale: number;
  /** Expanding shockwave ring opacity (`0..1`). */
  shockwaveOpacity: number;
  /** Volumetric fireball scale (`0.2 .. 3.1`). */
  fireballScale: number;
  /** Volumetric fireball opacity (`0..1`). */
  fireballOpacity: number;
  /** Radial debris distance multiplier (`0..3.6`). */
  debrisDistance: number;
  /** Camera trauma amplitude (`0..1`, rapidly decaying over 0.9 s). */
  cameraTrauma: number;
}

/**
 * Smooth physically-inspired animation curves for Quantanium detonations.
 * Pure deterministic function of elapsed seconds since reveal ignition.
 */
export function sampleQuantaniumExplosion(elapsedSec: number): MiningExplosionSample {
  const t = Math.max(0, Number.isFinite(elapsedSec) ? elapsedSec : 0);
  const burstT = Math.min(1, t / 2.2);

  // Instant blinding flash that decays exponentially in ~0.45s
  const flashIntensity = t < 0.04 ? t / 0.04 : Math.exp(-(t - 0.04) * 5.2);

  // Rapidly expanding shockwave ring over 1.35s
  const shockT = Math.min(1, t / 1.35);
  const shockEase = 1 - Math.pow(1 - shockT, 3);
  const shockwaveScale = 0.45 + shockEase * 4.8;
  const shockwaveOpacity = shockT >= 1 ? 0 : Math.pow(1 - shockT, 1.55);

  // Fireball blooms aggressively then cools and fades over 1.85s
  const fireT = Math.min(1, t / 1.85);
  const fireEase = 1 - Math.pow(1 - fireT, 2.6);
  const fireballScale = 0.25 + fireEase * 2.85;
  const fireballOpacity =
    fireT >= 1 ? 0 : fireT < 0.14 ? fireT / 0.14 : Math.pow(1 - (fireT - 0.14) / 0.86, 1.8);

  // Debris shoots outward with space drag-like ease so chunks stay visible in frame
  const debrisEase = 1 - Math.exp(-t * 1.45);
  const debrisDistance = debrisEase * 3.1 + Math.min(t * 0.14, 0.7);

  // Camera shake decays cleanly over ~0.95s
  const cameraTrauma = t > 1.0 ? 0 : Math.pow(Math.max(0, 1 - t / 0.95), 2.2);

  return {
    burstT,
    flashIntensity: Math.max(0, Math.min(1, flashIntensity)),
    shockwaveScale,
    shockwaveOpacity: Math.max(0, Math.min(1, shockwaveOpacity)),
    fireballScale,
    fireballOpacity: Math.max(0, Math.min(1, fireballOpacity)),
    debrisDistance,
    cameraTrauma: Math.max(0, Math.min(1, cameraTrauma)),
  };
}

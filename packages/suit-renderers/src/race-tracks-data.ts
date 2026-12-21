import type { RaceCrateKind } from './race-3d-contract';
import type { RaceTrackId } from './race-model';

export interface RaceNarrowZoneJson {
  startT: number;
  endT: number;
  halfWidthMm: number;
}

export interface RaceCrateAnchorJson {
  id: string;
  kind: RaceCrateKind;
  t: number;
  latMm: number;
}

export interface RaceTrackJson {
  system: RaceTrackId;
  variant: number;
  variantName: string;
  /** Control points along the open route in integer millimeters [xMm, yMm, zMm]. */
  controlPointsMm: readonly (readonly [number, number, number])[];
  baseHalfWidthMm: number;
  startHalfWidthMm: number;
  narrowZones: readonly RaceNarrowZoneJson[];
  rampsT: readonly number[];
  boostsT: readonly number[];
  wormCraters: readonly { index: number; t: number; latMm: number }[];
  asteroidAnchorsT: readonly number[];
  nebulaeT: readonly number[];
  crates: readonly RaceCrateAnchorJson[];
  lengthMm: number;
  /** Deterministic content revision hash (swaps cleanly to SHA-256 JSON hash in SQP-032). */
  geometryRev: string;
}

const SYSTEM_SEED_BASE: Record<RaceTrackId, number> = {
  stanton: 101,
  pyro: 202,
  nyx: 303,
  terra: 404,
  crusader: 505,
};

export const RACE_VARIANT_NAMES: readonly string[] = [
  'Variante 1 · Loop Cuántico y Cruce X',
  'Variante 2 · Descenso Invertido y Embudo',
  'Variante 3 · Doble Estrechamiento Orbital',
  'Variante 4 · Salto en Espiral y Gusanos',
  'Variante 5 · Caos Gravitatorio 360°',
] as const;

/** Deterministic seeded PRNG (Mulberry32) for track coordinates & cosmetic effects only. */
export function createDeterministicRng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) | 0;
    let t = Math.imul(s ^ (s >>> 15), 1 | s);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Fast deterministic FNV-1a 64-bit hex digest over canonical track JSON for geometryRev parity. */
function computeGeometryHash(payload: unknown): string {
  const str = JSON.stringify(payload);
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ (ch + i), 0x01000193) >>> 0;
  }
  return `v9-${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}`;
}

/**
 * Generates the canonical integer-millimeter v9 track definition for any of the
 * 25 Star Citizen routes (`5 systems × 5 variants`):
 *  - Widened 37 m starting grid (`startHalfWidthMm: 18500`)
 *  - Full 360° Vertical Loop-the-Loop (helical lateral shift for zero overlap)
 *  - 20 m Overpass / Underpass X-Crossing
 *  - 2 Single-File Narrow Choke Zones (`6.3 m` wide = `3150 mm` half-width)
 *  - 4 Space Worm burrow craters, 7 single-asteroid anchors, 3 space nebulae, 12 power-up crates.
 *
 * Ready to be exported into `crates/suit-games/tracks/<system>-<variant>.json` during SQP-032!
 */
export function buildCanonicalTrackJson(system: RaceTrackId, variantIndex: number): RaceTrackJson {
  const v = ((Math.floor(variantIndex) % 5) + 5) % 5;
  const seedBase = SYSTEM_SEED_BASE[system] ?? 101;
  const rng = createDeterministicRng(seedBase * 1009 + v * 7919 + 42);
  const flipDir = v % 2 === 0 ? 1 : -1;
  const baseY = v === 1 ? 36 : 16;
  const pts: Array<[number, number, number]> = [];
  const pushM = (x: number, y: number, z: number) => {
    pts.push([Math.round(x * 1000), Math.round(y * 1000), Math.round(z * 1000)]);
  };

  // 1. Widened straight launch grid (holds 12–24+ ships cleanly)
  pushM(0, baseY, 0);
  pushM(0, baseY, -54);
  pushM(0, baseY, -112);

  // 2. Opening S-bends
  const bendAmp = (64 + (v % 3) * 20) * flipDir;
  const elevWave = v === 3 ? 16 : 9;
  pushM(bendAmp * 0.55, baseY + elevWave * 0.4, -180);
  pushM(bendAmp, baseY - elevWave * 0.3, -252);
  pushM(bendAmp * 0.35, baseY + elevWave * 0.6, -326);

  // Straight alignment into 360° Vertical Loop
  const loopX = bendAmp * 0.15;
  const loopY = baseY + 4;
  const loopZ = -415;
  pushM(loopX, loopY, loopZ + 42);
  pushM(loopX, loopY, loopZ);

  // 3. 360° Vertical Loop-the-Loop (Radius = 35..38 m, helical shift = 28 m)
  const loopR = 35 + (v % 2) * 3;
  const loopShift = 28 * flipDir;
  const loopSteps = 12;
  for (let k = 1; k <= loopSteps; k++) {
    const theta = (k / loopSteps) * Math.PI * 2;
    const x = loopX + loopShift * (k / loopSteps);
    const y = loopY + loopR * (1 - Math.cos(theta));
    const z = loopZ - loopR * Math.sin(theta);
    pushM(x, y, z);
  }
  const postLoopX = loopX + loopShift;
  pushM(postLoopX, loopY, loopZ - 64);

  // 4. Narrow Choke Zone #1 approach
  const midX = postLoopX - flipDir * (26 + rng() * 14);
  pushM(midX, loopY + 6, loopZ - 140);
  pushM(midX - flipDir * 24, loopY - 2, loopZ - 220);

  // 5. Overpass / Underpass X-Crossing (20 m vertical clearance)
  const cx = midX;
  const cy = loopY - 4;
  const cz = loopZ - 340;
  const cs = flipDir;
  pushM(cx - cs * 58, cy, cz + 58);
  pushM(cx, cy, cz);
  pushM(cx + cs * 68, cy + 2, cz - 68);
  pushM(cx + cs * 134, cy + 8, cz - 86);
  pushM(cx + cs * 162, cy + 16, cz - 4);
  pushM(cx + cs * 118, cy + 21, cz + 68);
  pushM(cx + cs * 58, cy + 21, cz + 58);
  pushM(cx, cy + 20, cz);
  pushM(cx - cs * 66, cy + 18, cz - 68);

  // 6. Narrow Choke Zone #2 + Grand Finish Sprint
  const endX = cx - cs * 72;
  const endY = cy + 14;
  const zAfter = cz - 145;
  pushM(endX, endY, zAfter);
  pushM(endX + cs * (40 + v * 6), endY - 5, zAfter - 82);
  pushM(endX - cs * (28 + v * 5), endY + 4, zAfter - 165);
  pushM(endX * 0.4, endY, zAfter - 245);
  pushM(endX * 0.25, endY, zAfter - 325);
  pushM(endX * 0.25, endY, zAfter - 405);

  // Estimate polyline arc length in integer mm
  let lengthMm = 0;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1]!;
    const b = pts[i]!;
    lengthMm += Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
  }

  const wormRng = createDeterministicRng(seedBase * 331 + v * 997);
  const wormTs = [0.13, 0.495, 0.675, 0.875] as const;
  const wormCraters = wormTs.map((t, index) => ({
    index,
    t,
    latMm: Math.round((wormRng() - 0.5) * 8400),
  }));

  const crateSpec: readonly { t: number; kind: RaceCrateKind }[] = [
    { t: 0.075, kind: 'shield' },
    { t: 0.115, kind: 'missile' },
    { t: 0.19, kind: 'phase' },
    { t: 0.34, kind: 'shield' },
    { t: 0.425, kind: 'missile' },
    { t: 0.48, kind: 'phase' },
    { t: 0.55, kind: 'shield' },
    { t: 0.62, kind: 'missile' },
    { t: 0.7, kind: 'phase' },
    { t: 0.805, kind: 'missile' },
    { t: 0.86, kind: 'shield' },
    { t: 0.915, kind: 'phase' },
  ];

  const crates: RaceCrateAnchorJson[] = crateSpec.map((c, idx) => ({
    id: `crate-${idx}`,
    kind: c.kind,
    t: c.t,
    latMm: Math.round(((idx % 3) - 1) * (c.t > 0.39 && c.t < 0.48 ? 600 : 3800)),
  }));

  const baseData = {
    system,
    variant: v,
    variantName: RACE_VARIANT_NAMES[v] ?? RACE_VARIANT_NAMES[0]!,
    controlPointsMm: pts,
    baseHalfWidthMm: 9800,
    startHalfWidthMm: 18500,
    narrowZones: [
      { startT: 0.4, endT: 0.47, halfWidthMm: 3150 },
      { startT: 0.77, endT: 0.84, halfWidthMm: 3150 },
    ],
    rampsT: [0.15, 0.52, 0.89],
    boostsT: [0.09, 0.21, 0.37, 0.6, 0.72, 0.92],
    wormCraters,
    asteroidAnchorsT: [0.1, 0.18, 0.35, 0.53, 0.63, 0.72, 0.9],
    nebulaeT: [0.165, 0.59, 0.855],
    crates,
    lengthMm: Math.round(lengthMm),
  };

  return {
    ...baseData,
    geometryRev: computeGeometryHash(baseData),
  };
}

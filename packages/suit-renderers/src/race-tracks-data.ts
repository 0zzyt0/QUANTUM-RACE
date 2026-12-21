import type { RaceCrateKind } from './race-3d-contract';
import { isClosedRaceTrack, type RaceTrackId } from './race-model';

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
  /** True for the 5 closed-loop lap circuits (`arccorp`, `microtech`, `hurston`, `grimhex`, `orison`). */
  closed: boolean;
  variant: number;
  variantName: string;
  /** Control points along the track in integer millimeters [xMm, yMm, zMm]. */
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
  /** Length of one complete circuit traversal (single lap for closed tracks) in integer mm. */
  lengthMm: number;
  /** Deterministic content revision hash. */
  geometryRev: string;
}

const SYSTEM_SEED_BASE: Record<RaceTrackId, number> = {
  stanton: 101,
  pyro: 202,
  nyx: 303,
  terra: 404,
  crusader: 505,
  arccorp: 606,
  microtech: 707,
  hurston: 808,
  grimhex: 909,
  orison: 1010,
};

export const RACE_VARIANT_NAMES: readonly string[] = [
  'Variante 1 · Loop Cuántico y Cruce X',
  'Variante 2 · Descenso Invertido y Embudo',
  'Variante 3 · Doble Estrechamiento Orbital',
  'Variante 4 · Salto en Espiral y Gusanos',
  'Variante 5 · Caos Gravitatorio 360°',
] as const;

export const RACE_CLOSED_VARIANT_NAMES: readonly string[] = [
  'GP 1 · Anillo Clásico y Paso Elevado',
  'GP 2 · Chicanes Rápidas y Embudo',
  'GP 3 · Figura 8 con Cruce Aéreo',
  'GP 4 · Curvas Peraltadas de Alta Velocidad',
  'GP 5 · Circuito Técnico de Resistencia',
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
function computeGeometryHash(payload: unknown, closed: boolean): string {
  const str = JSON.stringify(payload);
  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < str.length; i++) {
    const ch = str.charCodeAt(i);
    h1 = Math.imul(h1 ^ ch, 0x01000193) >>> 0;
    h2 = Math.imul(h2 ^ (ch + i), 0x01000193) >>> 0;
  }
  const prefix = closed ? 'v10c' : 'v9';
  return `${prefix}-${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}`;
}

/**
 * Generates closed-loop control points in integer mm for each of the 5 closed Star Citizen
 * circuits (`arccorp`, `microtech`, `hurston`, `grimhex`, `orison`) × 5 variants.
 * Every circuit has a clean Start/Finish straight at `t = 0` (`z` pointing `-Z`), zero self-intersection,
 * and clear vertical clearance (`>= 20 m`) on overpasses.
 */
function buildClosedControlPointsMm(
  system: RaceTrackId,
  v: number,
  rng: () => number,
): Array<[number, number, number]> {
  const pts: Array<[number, number, number]> = [];
  const pushM = (x: number, y: number, z: number) => {
    pts.push([Math.round(x * 1000), Math.round(y * 1000), Math.round(z * 1000)]);
  };

  const flip = v % 2 === 0 ? 1 : -1;
  const baseY = 18 + (v % 3) * 4;
  const rxBase = 230 + v * 14;
  const rzBase = 290 + (v % 3) * 22;

  if (system === 'arccorp') {
    // ArcCorp Neon Ring — Urban Figure-8 / Skyline Chicane Ring with 22 m Neon Overpass
    const w = (240 + v * 16) * flip;
    const d = 290 + (v % 3) * 20;
    const h = 24;
    pushM(0, baseY, 70);
    pushM(0, baseY, -70);
    pushM(w * 0.28, baseY + 4, -d * 0.62);
    pushM(w * 0.88, baseY + 12, -d * 0.96);
    pushM(w * 1.12, baseY + 18, -d * 0.42);
    pushM(w * 0.62, baseY + h, -d * 0.08);
    pushM(0, baseY + h, 0); // 24 m overpass directly above Start/Finish straight!
    pushM(-w * 0.65, baseY + h - 4, d * 0.14);
    pushM(-w * 1.08, baseY + 14, d * 0.62);
    pushM(-w * 0.72, baseY + 6, d * 1.02);
    pushM(-w * 0.18, baseY + 2, d * 0.86);
    pushM(w * 0.24, baseY, d * 0.56);
    pushM(0, baseY, d * 0.36);
    return pts;
  }

  if (system === 'hurston') {
    // Hurston Foundry Oval — High-speed banked Tri-Oval / Kidney Speedway
    const rx = (275 + v * 18) * flip;
    const rz = 240 + (v % 2) * 35;
    const n = 16;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      // Start straight at i=0 along -Z (x ~ 0)
      const indent = Math.sin(a * 2 + v * 0.5) * (36 + v * 6);
      const x = Math.sin(a) * rx + Math.sin(a * 3) * 24 * flip;
      const z = -Math.cos(a) * rz + indent;
      const y =
        baseY + Math.sin(a * 2) * (12 + v * 2) + (i === 0 || i === 1 || i === n - 1 ? 0 : 4);
      pushM(x, y, z);
    }
    return pts;
  }

  if (system === 'grimhex') {
    // Grim HEX Canyon Loop — Twisty pirate asteroid circuit with double hairpins & elevation plunges
    const s = flip;
    const k = 1 + v * 0.06;
    pushM(0, baseY, 80);
    pushM(0, baseY, -80);
    pushM(s * 60 * k, baseY - 10, -210 * k);
    pushM(s * 210 * k, baseY - 18, -280 * k);
    pushM(s * 310 * k, baseY + 6, -160 * k);
    pushM(s * 175 * k, baseY + 22, -70 * k);
    pushM(s * 295 * k, baseY + 14, 90 * k);
    pushM(s * 235 * k, baseY - 8, 250 * k);
    pushM(s * 65 * k, baseY - 14, 290 * k);
    pushM(-s * 130 * k, baseY + 8, 235 * k);
    pushM(-s * 215 * k, baseY + 18, 95 * k);
    pushM(-s * 120 * k, baseY + 10, -35 * k);
    pushM(-s * 195 * k, baseY + 2, -175 * k);
    pushM(-s * 85 * k, baseY, 150 * k);
    return pts;
  }

  if (system === 'microtech') {
    // MicroTech Frost Circuit — Sweeping Alpine Glacier Grand Prix Loop with fast esses
    const n = 18;
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      const chicane = Math.sin(a * 4 + v) * (28 + (v % 3) * 8);
      const x = (Math.sin(a) * rxBase + chicane) * flip;
      const z = -Math.cos(a) * rzBase + Math.cos(a * 3) * 32;
      const y = baseY + Math.sin(a * 3 + 0.4) * (18 + v * 2.5) + Math.cos(a) * 10;
      pushM(x, y, z);
    }
    return pts;
  }

  // Orison Cloud Speedway — Flowing high-altitude sunset skyway with sweeping grand curves
  const n = 16;
  const jitter = 18 + rng() * 14;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    const lobe = 1 + 0.22 * Math.cos(a * 3 - v * 0.7);
    const x = Math.sin(a) * (rxBase + 35) * lobe * flip;
    const z = -Math.cos(a) * (rzBase + 18) * lobe;
    const y = baseY + 14 + Math.sin(a * 2 + v * 0.4) * jitter + Math.cos(a * 3) * 8;
    pushM(x, y, z);
  }
  return pts;
}

/**
 * Generates the canonical integer-millimeter track definition for any of the
 * 50 Star Citizen routes:
 *  - 5 Open point-to-point routes (`stanton`, `pyro`, `nyx`, `terra`, `crusader` × 5 variants)
 *  - 5 Closed-loop lap circuits (`arccorp`, `microtech`, `hurston`, `grimhex`, `orison` × 5 variants)
 */
export function buildCanonicalTrackJson(system: RaceTrackId, variantIndex: number): RaceTrackJson {
  const v = ((Math.floor(variantIndex) % 5) + 5) % 5;
  const closed = isClosedRaceTrack(system);
  const seedBase = SYSTEM_SEED_BASE[system] ?? 101;
  const rng = createDeterministicRng(seedBase * 1009 + v * 7919 + 42);
  let pts: Array<[number, number, number]> = [];

  if (closed) {
    pts = buildClosedControlPointsMm(system, v, rng);
  } else {
    const flipDir = v % 2 === 0 ? 1 : -1;
    const baseY = v === 1 ? 36 : 16;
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
  }

  // Estimate polyline arc length in integer mm (including closing segment for closed circuits)
  let lengthMm = 0;
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1]!;
    const b = pts[i]!;
    lengthMm += Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
  }
  if (closed && pts.length > 2) {
    const first = pts[0]!;
    const last = pts[pts.length - 1]!;
    lengthMm += Math.hypot(first[0] - last[0], first[1] - last[1], first[2] - last[2]);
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

  const variantName = closed
    ? (RACE_CLOSED_VARIANT_NAMES[v] ?? RACE_CLOSED_VARIANT_NAMES[0]!)
    : (RACE_VARIANT_NAMES[v] ?? RACE_VARIANT_NAMES[0]!);

  const baseData = {
    system,
    closed,
    variant: v,
    variantName,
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
    geometryRev: computeGeometryHash(baseData, closed),
  };
}

import {
  RACE_CLOSED_TRACK_IDS,
  RACE_OPEN_TRACK_IDS,
  RACE_TRACK_IDS,
  isClosedRaceTrack,
  type RaceTrackId,
} from './race-model';
import { buildCanonicalTrackJson, type RaceTrackJson } from './race-tracks-data';

export interface BlueprintPoint2D {
  x: number;
  y: number;
}

export interface BlueprintNarrowSegment {
  startT: number;
  endT: number;
  pathD: string;
}

export interface RaceTrackBlueprint {
  system: RaceTrackId;
  closed: boolean;
  variant: number;
  variantName: string;
  geometryRev: string;
  width: number;
  height: number;
  /** Length of one full circuit traversal (single lap for closed tracks) in kilometers. */
  lengthKm: number;
  /** Smooth SVG polyline/path for the circuit deck (`Z`-closed for closed tracks). */
  pathD: string;
  startPoint: BlueprintPoint2D;
  finishPoint: BlueprintPoint2D;
  narrowSegments: readonly BlueprintNarrowSegment[];
  wormPoints: readonly BlueprintPoint2D[];
  nebulaPoints: readonly BlueprintPoint2D[];
  boostPoints: readonly BlueprintPoint2D[];
  counts: {
    worms: number;
    nebulae: number;
    narrowZones: number;
    crates: number;
    boosts: number;
    asteroids: number;
  };
}

export interface RaceBlueprintOptions {
  width?: number;
  height?: number;
  padding?: number;
  samples?: number;
}

function catmullRom1D(p0: number, p1: number, p2: number, p3: number, t: number): number {
  const t2 = t * t;
  const t3 = t2 * t;
  return (
    0.5 *
    (2 * p1 +
      (-p0 + p2) * t +
      (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 +
      (-p0 + 3 * p1 - 3 * p2 + p3) * t3)
  );
}

/**
 * Evaluates a canonical track's top-down XZ projection at normalized `t` in `[0, 1]`.
 * Pure deterministic Catmull-Rom math (zero Three.js or DOM dependency).
 */
function sampleTrackXZ(
  pts: readonly (readonly [number, number, number])[],
  closed: boolean,
  tRaw: number,
): { x: number; z: number } {
  const n = pts.length;
  if (n === 0) return { x: 0, z: 0 };
  if (n === 1) return { x: pts[0]![0], z: pts[0]![2] };

  if (closed) {
    const wrapped = ((tRaw % 1) + 1) % 1;
    const scaled = wrapped * n;
    const i1 = Math.floor(scaled) % n;
    const localT = scaled - Math.floor(scaled);
    const p0 = pts[(i1 - 1 + n) % n]!;
    const p1 = pts[i1]!;
    const p2 = pts[(i1 + 1) % n]!;
    const p3 = pts[(i1 + 2) % n]!;
    return {
      x: catmullRom1D(p0[0], p1[0], p2[0], p3[0], localT),
      z: catmullRom1D(p0[2], p1[2], p2[2], p3[2], localT),
    };
  }

  const clamped = Math.max(0, Math.min(1, tRaw));
  const segCount = n - 1;
  const scaled = clamped * segCount;
  const i1 = Math.min(segCount - 1, Math.floor(scaled));
  const localT = scaled - i1;
  const p0 = pts[Math.max(0, i1 - 1)]!;
  const p1 = pts[i1]!;
  const p2 = pts[Math.min(n - 1, i1 + 1)]!;
  const p3 = pts[Math.min(n - 1, i1 + 2)]!;
  return {
    x: catmullRom1D(p0[0], p1[0], p2[0], p3[0], localT),
    z: catmullRom1D(p0[2], p1[2], p2[2], p3[2], localT),
  };
}

function roundCoord(v: number): number {
  return Math.round(v * 10) / 10;
}

function pointsToSvgPath(points: readonly BlueprintPoint2D[], closed: boolean): string {
  if (points.length === 0) return '';
  const head = points[0]!;
  let d = `M ${head.x} ${head.y}`;
  for (let i = 1; i < points.length; i++) {
    const p = points[i]!;
    d += ` L ${p.x} ${p.y}`;
  }
  return closed ? `${d} Z` : d;
}

/**
 * Projects any of the 50 canonical Quantum Race tracks into a deterministic 2D SVG blueprint
 * suitable for `RacePage`, `ObsOverlayPage`, and catalog previews.
 */
export function buildRaceTrackBlueprint(
  system: RaceTrackId,
  variant: number,
  options: RaceBlueprintOptions = {},
): RaceTrackBlueprint {
  const width = Math.max(80, Math.round(options.width ?? 320));
  const height = Math.max(60, Math.round(options.height ?? 160));
  const padding = Math.max(
    6,
    Math.min(Math.min(width, height) / 4, Math.round(options.padding ?? 18)),
  );
  const samples = Math.max(32, Math.min(240, Math.round(options.samples ?? 120)));

  const safeVariant = Math.max(0, Math.min(4, Math.floor(variant)));
  const track: RaceTrackJson = buildCanonicalTrackJson(system, safeVariant);
  const closed = track.closed;

  const rawSamples: { x: number; z: number }[] = [];
  for (let i = 0; i < samples; i++) {
    const t = closed ? i / samples : i / (samples - 1);
    rawSamples.push(sampleTrackXZ(track.controlPointsMm, closed, t));
  }

  let minX = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let minZ = Number.POSITIVE_INFINITY;
  let maxZ = Number.NEGATIVE_INFINITY;
  for (const pt of rawSamples) {
    if (pt.x < minX) minX = pt.x;
    if (pt.x > maxX) maxX = pt.x;
    if (pt.z < minZ) minZ = pt.z;
    if (pt.z > maxZ) maxZ = pt.z;
  }

  const spanX = Math.max(1, maxX - minX);
  const spanZ = Math.max(1, maxZ - minZ);
  // Rotate open tracks whose dominant axis is Z into landscape orientation so the SVG fills nicely.
  const rotate90 = !closed && spanZ > spanX * 1.15;
  const effSpanX = rotate90 ? spanZ : spanX;
  const effSpanY = rotate90 ? spanX : spanZ;

  const innerW = width - padding * 2;
  const innerH = height - padding * 2;
  const scale = Math.min(innerW / effSpanX, innerH / effSpanY);
  const offsetX = padding + (innerW - effSpanX * scale) / 2;
  const offsetY = padding + (innerH - effSpanY * scale) / 2;

  const projectXZ = (pt: { x: number; z: number }): BlueprintPoint2D => {
    const nx = rotate90 ? pt.z - minZ : pt.x - minX;
    const ny = rotate90 ? pt.x - minX : pt.z - minZ;
    return {
      x: roundCoord(offsetX + nx * scale),
      y: roundCoord(offsetY + ny * scale),
    };
  };

  const projectAtT = (t: number): BlueprintPoint2D =>
    projectXZ(sampleTrackXZ(track.controlPointsMm, closed, t));

  const mainPoints = rawSamples.map(projectXZ);
  const pathD = pointsToSvgPath(mainPoints, closed);
  const startPoint = projectAtT(0);
  const finishPoint = closed ? startPoint : projectAtT(1);

  const narrowSegments: BlueprintNarrowSegment[] = track.narrowZones.map((zone) => {
    const segPts: BlueprintPoint2D[] = [];
    const steps = 12;
    for (let i = 0; i <= steps; i++) {
      const t = zone.startT + ((zone.endT - zone.startT) * i) / steps;
      segPts.push(projectAtT(t));
    }
    return {
      startT: zone.startT,
      endT: zone.endT,
      pathD: pointsToSvgPath(segPts, false),
    };
  });

  return {
    system: track.system,
    closed,
    variant: track.variant,
    variantName: track.variantName,
    geometryRev: track.geometryRev,
    width,
    height,
    lengthKm: Math.round((track.lengthMm / 1_000_000) * 100) / 100,
    pathD,
    startPoint,
    finishPoint,
    narrowSegments,
    wormPoints: track.wormCraters.map((w) => projectAtT(w.t)),
    nebulaPoints: track.nebulaeT.map((t) => projectAtT(t)),
    boostPoints: track.boostsT.map((t) => projectAtT(t)),
    counts: {
      worms: track.wormCraters.length,
      nebulae: track.nebulaeT.length,
      narrowZones: track.narrowZones.length,
      crates: track.crates.length,
      boosts: track.boostsT.length,
      asteroids: track.asteroidAnchorsT.length,
    },
  };
}

/** Convenience list of all 10 circuits grouped by open vs closed for catalog UIs. */
export const RACE_CIRCUIT_GROUPS = {
  open: RACE_OPEN_TRACK_IDS,
  closed: RACE_CLOSED_TRACK_IDS,
  all: RACE_TRACK_IDS,
  isClosed: isClosedRaceTrack,
} as const;

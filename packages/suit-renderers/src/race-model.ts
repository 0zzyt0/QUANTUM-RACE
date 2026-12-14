import { DEFAULT_SUIT_SHIP, SUIT_SHIPS, suitShipFromName, type SuitShipId } from './ships';

export type RacePhase = 'idle' | 'lobby' | 'countdown' | 'running' | 'safety_delay' | 'finished';

export interface RacePilotTelemetry {
  /** Stable public pilot identifier (never private viewer PII). */
  id: string;
  displayName: string;
  shipId: SuitShipId | string;
  lane: number;
  /** Authoritative race progress in [0, 1] computed by the Rust backend. */
  progress: number;
  /** Visual speed indicator (units/sec) used strictly for thruster/trail intensity. */
  speed: number;
  /** Whether a `!turbo` burst is visually active right now. */
  turboActive: boolean;
  /** Remaining `!turbo` charges (0..3). */
  turbosLeft: number;
  /** Authoritative finish position (1, 2, 3...) set only by the Rust backend. */
  finishedRank?: number | null;
}

export interface RacePodiumEntry {
  rank: 1 | 2 | 3;
  pilotId: string;
  displayName: string;
  shipId: SuitShipId | string;
  prizeQc?: number;
}

export interface RaceOverlayPayload {
  phase: RacePhase;
  trackLength: number;
  elapsedMs: number;
  countdownSec?: number | null;
  entryFeeQc?: number;
  prizeLabel?: string;
  cosmeticSeed?: number;
  headline?: string;
  pilots: readonly RacePilotTelemetry[];
  /** Populated and rendered ONLY when `phase === 'finished'`. */
  podium?: readonly RacePodiumEntry[];
}

export interface SanitizedRacePilot extends Omit<RacePilotTelemetry, 'shipId'> {
  shipId: SuitShipId;
}

export interface SanitizedRacePodiumEntry extends Omit<RacePodiumEntry, 'shipId'> {
  shipId: SuitShipId;
}

export interface SanitizedRacePayload extends Omit<
  RaceOverlayPayload,
  'pilots' | 'podium' | 'trackLength'
> {
  trackLength: number;
  pilots: readonly SanitizedRacePilot[];
  podium: readonly SanitizedRacePodiumEntry[];
}

export const RACE_WORLD_START_X = 180;
export const RACE_FINISH_PADDING_X = 260;

function clamp(v: number, min: number, max: number): number {
  if (!Number.isFinite(v)) return min;
  return Math.max(min, Math.min(max, v));
}

/**
 * Defense-in-depth sanitizer: clamps progress/turbos, normalizes ship IDs,
 * and NEVER exposes podium data unless `phase === 'finished'`.
 */
export function sanitizeRacePayload(payload: RaceOverlayPayload): SanitizedRacePayload {
  const trackLength =
    Number.isFinite(payload.trackLength) && payload.trackLength > 0 ? payload.trackLength : 1000;
  const allowFinishRank =
    payload.phase === 'running' || payload.phase === 'safety_delay' || payload.phase === 'finished';

  const pilots: SanitizedRacePilot[] = payload.pilots.map((p, index) => ({
    id: p.id,
    displayName: p.displayName,
    shipId: suitShipFromName(p.shipId) ?? DEFAULT_SUIT_SHIP,
    lane: Number.isFinite(p.lane) && p.lane >= 0 ? Math.floor(p.lane) : index,
    progress: clamp(p.progress, 0, 1),
    speed: Math.max(0, Number.isFinite(p.speed) ? p.speed : 0),
    turboActive: Boolean(p.turboActive),
    turbosLeft: Math.round(clamp(p.turbosLeft, 0, 3)),
    finishedRank:
      allowFinishRank && typeof p.finishedRank === 'number' && p.finishedRank > 0
        ? Math.floor(p.finishedRank)
        : null,
  }));

  const podium: SanitizedRacePodiumEntry[] =
    payload.phase === 'finished' && Array.isArray(payload.podium)
      ? payload.podium.slice(0, 3).map((entry) => ({
          rank: entry.rank,
          pilotId: entry.pilotId,
          displayName: entry.displayName,
          shipId: suitShipFromName(entry.shipId) ?? DEFAULT_SUIT_SHIP,
          prizeQc:
            typeof entry.prizeQc === 'number' && Number.isFinite(entry.prizeQc)
              ? Math.max(0, Math.floor(entry.prizeQc))
              : undefined,
        }))
      : [];

  return {
    ...payload,
    trackLength,
    elapsedMs: Math.max(0, Number.isFinite(payload.elapsedMs) ? payload.elapsedMs : 0),
    pilots,
    podium,
  };
}

/** Deterministic live ordering using authoritative finishedRank first, then progress. */
export function rankRacePilots(pilots: readonly SanitizedRacePilot[]): SanitizedRacePilot[] {
  return [...pilots].sort((a, b) => {
    const aDone = a.finishedRank !== null && a.finishedRank !== undefined;
    const bDone = b.finishedRank !== null && b.finishedRank !== undefined;
    if (aDone && bDone) return (a.finishedRank as number) - (b.finishedRank as number);
    if (aDone) return -1;
    if (bDone) return 1;
    if (b.progress !== a.progress) return b.progress - a.progress;
    return a.lane - b.lane;
  });
}

export interface TrackMetrics {
  startX: number;
  finishX: number;
  trackPx: number;
  maxCameraX: number;
}

export function getTrackMetrics(trackLength: number, viewportWidth: number): TrackMetrics {
  const safeLen = Math.max(200, Number.isFinite(trackLength) ? trackLength : 1000);
  const trackPx = Math.max(2400, Math.round(safeLen * 3.2));
  const startX = RACE_WORLD_START_X;
  const finishX = startX + trackPx;
  const maxCameraX = Math.max(0, finishX + RACE_FINISH_PADDING_X - Math.max(320, viewportWidth));
  return { startX, finishX, trackPx, maxCameraX };
}

/**
 * Smooth frame-rate-independent leader-tracking camera with subtle pack blend
 * and look-ahead, strictly clamped to track bounds.
 */
export function computeRaceCamera(params: {
  pilots: readonly SanitizedRacePilot[];
  trackLength: number;
  viewportWidth: number;
  prevCameraX: number;
  dtSec: number;
  reducedMotion?: boolean;
}): number {
  const { pilots, trackLength, viewportWidth, prevCameraX, dtSec, reducedMotion = false } = params;
  const metrics = getTrackMetrics(trackLength, viewportWidth);
  if (pilots.length === 0) return 0;

  const progresses = pilots.map((p) => p.progress).sort((a, b) => b - a);
  const leaderProgress = progresses[0] ?? 0;
  const midProgress = progresses[Math.floor(progresses.length / 2)] ?? leaderProgress;
  const focusProgress = leaderProgress * 0.72 + midProgress * 0.28;
  const focusWorldX = metrics.startX + focusProgress * metrics.trackPx;

  const lookAheadAnchor = Math.max(320, viewportWidth) * 0.62;
  const targetX = clamp(focusWorldX - lookAheadAnchor, 0, metrics.maxCameraX);

  if (reducedMotion || dtSec <= 0) return targetX;
  const safeDt = Math.min(0.1, dtSec);
  const alpha = 1 - Math.exp(-5.5 * safeDt);
  return clamp(prevCameraX + (targetX - prevCameraX) * alpha, 0, metrics.maxCameraX);
}

export interface ProjectedPilot {
  worldX: number;
  screenX: number;
  screenY: number;
  scale: number;
  depth: number;
  zIndex: number;
}

/**
 * Projects an authoritative pilot progress and lane into 2.5D viewport space
 * with foreground depth scaling and optional micro-hover oscillation.
 */
export function projectPilotToTrack(params: {
  progress: number;
  lane: number;
  laneCount: number;
  trackLength: number;
  viewportWidth: number;
  viewportHeight: number;
  cameraX: number;
  elapsedSec: number;
  turboActive: boolean;
  reducedMotion?: boolean;
}): ProjectedPilot {
  const {
    progress,
    lane,
    laneCount,
    trackLength,
    viewportWidth,
    viewportHeight,
    cameraX,
    elapsedSec,
    turboActive,
    reducedMotion = false,
  } = params;

  const metrics = getTrackMetrics(trackLength, viewportWidth);
  const clampedProgress = clamp(progress, 0, 1);
  const worldX = metrics.startX + clampedProgress * metrics.trackPx;
  const screenX = Math.round(worldX - cameraX);

  const safeLaneCount = Math.max(1, laneCount);
  const safeLane = clamp(lane, 0, safeLaneCount - 1);
  const depth = safeLaneCount > 1 ? safeLane / (safeLaneCount - 1) : 0.5;

  const corridorTop = Math.round(viewportHeight * 0.22);
  const corridorBottom = Math.round(viewportHeight * 0.78);
  const laneSpan = Math.max(40, corridorBottom - corridorTop);
  const baseY = corridorTop + depth * laneSpan;
  const bob = reducedMotion
    ? 0
    : Math.sin(elapsedSec * 4.2 + safeLane * 1.15) * (turboActive ? 1.5 : 3.0);

  const densityFactor = safeLaneCount > 8 ? 0.88 : 1;
  const baseScale = Math.max(2, Math.min(4, (viewportHeight / 340) * densityFactor));
  const scale = Number((baseScale * (0.86 + depth * 0.28)).toFixed(2));

  return {
    worldX,
    screenX,
    screenY: Math.round(baseY + bob),
    scale,
    depth,
    zIndex: Math.floor(safeLane) + 1,
  };
}

/** Frame-rate-independent visual smoothing towards authoritative backend progress. */
export function interpolatePilotProgress(
  visualProgress: number,
  authoritativeProgress: number,
  dtSec: number,
  reducedMotion = false,
): number {
  const target = clamp(authoritativeProgress, 0, 1);
  if (reducedMotion || dtSec <= 0 || Math.abs(target - visualProgress) > 0.35) {
    return target;
  }
  const alpha = 1 - Math.exp(-10 * Math.min(0.1, dtSec));
  return clamp(visualProgress + (target - visualProgress) * alpha, 0, 1);
}

function createMulberry32(seed: number): () => number {
  let state = seed >>> 0 || 0x9e3779b9;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const DEMO_PILOT_NAMES = [
  'Valkiria_01',
  'Orion_K',
  'Nébula_X',
  'Kestrel_9',
  'Vega_Prime',
  'Draco_Zero',
  'Lyra_Star',
  'Solstice',
  'Cometa_Ace',
  'Espectro_7',
] as const;

export const RACE_DEMO_CYCLE_MS = 28_000;

/**
 * Purely cosmetic deterministic 10-ship race preview used ONLY when `?demo=1`
 * is explicitly passed in the OBS browser source URL. Never used for real races.
 */
export function createRaceDemoSnapshot(elapsedMs: number, seed = 20261214): SanitizedRacePayload {
  const cycleMs = ((elapsedMs % RACE_DEMO_CYCLE_MS) + RACE_DEMO_CYCLE_MS) % RACE_DEMO_CYCLE_MS;
  const rng = createMulberry32(seed);

  const shipCurves = SUIT_SHIPS.map((ship, idx) => {
    const baseRate = 0.044 + rng() * 0.011;
    const waveFreq = 0.45 + rng() * 0.55;
    const wavePhase = rng() * Math.PI * 2;
    const turboTimes = [3_500 + rng() * 3_200, 9_000 + rng() * 3_600, 14_500 + rng() * 3_400].sort(
      (a, b) => a - b,
    );
    return {
      ship,
      name: DEMO_PILOT_NAMES[idx] ?? `Pilot_${idx + 1}`,
      baseRate,
      waveFreq,
      wavePhase,
      turboTimes,
    };
  });

  if (cycleMs < 3_000) {
    const countdownSec = Math.max(1, Math.ceil((3_000 - cycleMs) / 1000));
    return {
      phase: 'countdown',
      trackLength: 1000,
      elapsedMs: cycleMs,
      countdownSec,
      entryFeeQc: 100,
      prizeLabel: '2.500 QC',
      cosmeticSeed: seed,
      pilots: shipCurves.map((c, lane) => ({
        id: `demo-${c.ship.id}`,
        displayName: c.name,
        shipId: c.ship.id,
        lane,
        progress: 0,
        speed: 0,
        turboActive: false,
        turbosLeft: 3,
        finishedRank: null,
      })),
      podium: [],
    };
  }

  const raceTimeMs = Math.min(cycleMs - 3_000, 19_000);
  const raceSec = raceTimeMs / 1000;
  const isFinished = cycleMs >= 22_000;

  const evaluated = shipCurves.map((c, lane) => {
    let turboBonus = 0;
    let turboActive = false;
    let turbosUsed = 0;
    for (const startMs of c.turboTimes) {
      const endMs = startMs + 1_300;
      if (raceTimeMs >= startMs) turbosUsed += 1;
      if (raceTimeMs >= startMs && raceTimeMs <= endMs) {
        turboActive = true;
        turboBonus += ((raceTimeMs - startMs) / 1_300) * 0.065;
      } else if (raceTimeMs > endMs) {
        turboBonus += 0.065;
      }
    }

    const wave = Math.sin(raceSec * c.waveFreq + c.wavePhase) * 0.015;
    const rawProgress = clamp(raceSec * c.baseRate + turboBonus + wave, 0, 1);
    const speed = rawProgress >= 1 ? 0 : c.baseRate * 1000 + (turboActive ? 420 : 0);

    return {
      id: `demo-${c.ship.id}`,
      displayName: c.name,
      shipId: c.ship.id,
      lane,
      progress: isFinished ? Math.min(1, Math.max(rawProgress, 0.78)) : rawProgress,
      speed,
      turboActive: !isFinished && turboActive && rawProgress < 1,
      turbosLeft: Math.max(0, 3 - turbosUsed),
      finishedRank: null as number | null,
    };
  });

  // Assign deterministic finish ranks for demo showcase
  const ranked = rankRacePilots(evaluated);
  const rankMap = new Map<string, number>();
  ranked.forEach((p, idx) => {
    if (isFinished || p.progress >= 1) {
      rankMap.set(p.id, idx + 1);
    }
  });

  const pilots: SanitizedRacePilot[] = evaluated.map((p) => {
    const rank = rankMap.get(p.id) ?? null;
    return {
      ...p,
      progress: isFinished && rank === 1 ? 1 : p.progress,
      finishedRank: rank,
    };
  });

  const finalRanked = rankRacePilots(pilots);
  const prizes = [1500, 700, 300] as const;
  const podium: SanitizedRacePodiumEntry[] = isFinished
    ? finalRanked.slice(0, 3).map((p, idx) => ({
        rank: (idx + 1) as 1 | 2 | 3,
        pilotId: p.id,
        displayName: p.displayName,
        shipId: p.shipId,
        prizeQc: prizes[idx],
      }))
    : [];

  return {
    phase: isFinished ? 'finished' : 'running',
    trackLength: 1000,
    elapsedMs: cycleMs,
    countdownSec: null,
    entryFeeQc: 100,
    prizeLabel: '2.500 QC',
    cosmeticSeed: seed,
    pilots,
    podium,
  };
}

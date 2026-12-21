import { DEFAULT_SUIT_SHIP, SUIT_SHIPS, suitShipFromName, type SuitShipId } from './ships';

export type RacePhase =
  | 'idle'
  | 'lobby'
  | 'countdown'
  | 'running'
  | 'safety_delay'
  | 'finished'
  /** `proto: 1` only: owner cancel or stream drop; nobody is paid and entries are refunded. */
  | 'cancelled';
export type RaceOpenTrackId = 'stanton' | 'pyro' | 'nyx' | 'terra' | 'crusader';
export type RaceClosedTrackId = 'arccorp' | 'microtech' | 'hurston' | 'grimhex' | 'orison';
export type RaceTrackId = RaceOpenTrackId | RaceClosedTrackId;
export type RaceTrackSize = 'small' | 'medium' | 'large' | 'xl';
export type RacePrizeKind = 'qc' | 'tickets' | 'caja';

export const RACE_OPEN_TRACK_IDS: readonly RaceOpenTrackId[] = [
  'stanton',
  'pyro',
  'nyx',
  'terra',
  'crusader',
];

export const RACE_CLOSED_TRACK_IDS: readonly RaceClosedTrackId[] = [
  'arccorp',
  'microtech',
  'hurston',
  'grimhex',
  'orison',
];

export const RACE_TRACK_IDS: readonly RaceTrackId[] = [
  ...RACE_OPEN_TRACK_IDS,
  ...RACE_CLOSED_TRACK_IDS,
];

export const RACE_MIN_LAPS = 1;
export const RACE_MAX_LAPS = 10;
export const RACE_DEFAULT_CLOSED_LAPS = 3;

export function isClosedRaceTrack(trackId: RaceTrackId): boolean {
  return (RACE_CLOSED_TRACK_IDS as readonly string[]).includes(trackId);
}

export function clampRaceLaps(raw: unknown, closed: boolean): number {
  if (!closed) return 1;
  const n = Math.floor(Number(raw));
  if (!Number.isFinite(n) || n < RACE_MIN_LAPS) return RACE_DEFAULT_CLOSED_LAPS;
  return Math.min(RACE_MAX_LAPS, n);
}

export const RACE_TRACK_SIZES: readonly RaceTrackSize[] = ['small', 'medium', 'large', 'xl'];

export interface RaceTrackTheme {
  id: RaceTrackId;
  closed: boolean;
  sectorCode: string;
  name: { es: string; en: string };
  subtitle: { es: string; en: string };
  bgHex: number;
  corridorHex: number;
  borderTopHex: number;
  borderBottomHex: number;
  laneHex: number;
  sectorHex: number;
  starAccentHex: number;
  finishGlowHex: number;
  accentCss: string;
}

export const RACE_TRACK_THEMES: Record<RaceTrackId, RaceTrackTheme> = {
  stanton: {
    id: 'stanton',
    closed: false,
    sectorCode: 'STN-01',
    name: { es: 'Corredor Stanton', en: 'Stanton Corridor' },
    subtitle: { es: 'Autopista Cuántica Orbital', en: 'Orbital Quantum Highway' },
    bgHex: 0x040912,
    corridorHex: 0x081529,
    borderTopHex: 0x00e0ff,
    borderBottomHex: 0x9568ff,
    laneHex: 0x00e0ff,
    sectorHex: 0x9568ff,
    starAccentHex: 0x00e0ff,
    finishGlowHex: 0x00e5a0,
    accentCss: '#00e0ff',
  },
  pyro: {
    id: 'pyro',
    closed: false,
    sectorCode: 'PYR-02',
    name: { es: 'Nebulosa de Pyro', en: 'Pyro Nebula' },
    subtitle: { es: 'Tormenta Solar Inestable', en: 'Unstable Solar Flare' },
    bgHex: 0x120608,
    corridorHex: 0x260d12,
    borderTopHex: 0xff7a2f,
    borderBottomHex: 0xff3b5c,
    laneHex: 0xff9b42,
    sectorHex: 0xff3b5c,
    starAccentHex: 0xffb020,
    finishGlowHex: 0xffb020,
    accentCss: '#ff7a2f',
  },
  nyx: {
    id: 'nyx',
    closed: false,
    sectorCode: 'NYX-03',
    name: { es: 'Cinturón de Nyx', en: 'Nyx Asteroid Belt' },
    subtitle: { es: 'Desfiladero Glaciar de Delamar', en: 'Delamar Glacial Drift' },
    bgHex: 0x050e10,
    corridorHex: 0x0b2124,
    borderTopHex: 0x00e5a0,
    borderBottomHex: 0x5be3ff,
    laneHex: 0x00e5a0,
    sectorHex: 0x5be3ff,
    starAccentHex: 0x6bffd1,
    finishGlowHex: 0x00e5a0,
    accentCss: '#00e5a0',
  },
  terra: {
    id: 'terra',
    closed: false,
    sectorCode: 'TER-04',
    name: { es: 'Órbita de Terra', en: 'Terra Orbital' },
    subtitle: { es: 'Circuito Imperial Prime', en: 'Prime Imperial Circuit' },
    bgHex: 0x060918,
    corridorHex: 0x0f1938,
    borderTopHex: 0xffc847,
    borderBottomHex: 0x3ba7ff,
    laneHex: 0x6ec3ff,
    sectorHex: 0xffc847,
    starAccentHex: 0xffd773,
    finishGlowHex: 0xffc847,
    accentCss: '#ffc847',
  },
  crusader: {
    id: 'crusader',
    closed: false,
    sectorCode: 'CRU-05',
    name: { es: 'Nubes de Crusader', en: 'Crusader Cloud Deck' },
    subtitle: { es: 'Atmósfera Alta de Orison', en: 'Orison Upper Atmosphere' },
    bgHex: 0x100818,
    corridorHex: 0x221133,
    borderTopHex: 0xff62b0,
    borderBottomHex: 0x00d9ff,
    laneHex: 0xd17bff,
    sectorHex: 0xff62b0,
    starAccentHex: 0xff9bd2,
    finishGlowHex: 0x00e5a0,
    accentCss: '#ff62b0',
  },
  arccorp: {
    id: 'arccorp',
    closed: true,
    sectorCode: 'ARC-06',
    name: { es: 'Anillo Neón ArcCorp', en: 'ArcCorp Neon Ring' },
    subtitle: { es: 'Circuito Cerrado Área 18', en: 'Area 18 Closed Circuit' },
    bgHex: 0x07061a,
    corridorHex: 0x131032,
    borderTopHex: 0x00f5ff,
    borderBottomHex: 0xff2a85,
    laneHex: 0x00f5ff,
    sectorHex: 0xff2a85,
    starAccentHex: 0xf472b6,
    finishGlowHex: 0x00f5ff,
    accentCss: '#00f5ff',
  },
  microtech: {
    id: 'microtech',
    closed: true,
    sectorCode: 'MTC-07',
    name: { es: 'Circuito Glaciar MicroTech', en: 'MicroTech Frost Circuit' },
    subtitle: { es: 'Anillo Helado New Babbage', en: 'New Babbage Ice Loop' },
    bgHex: 0x041220,
    corridorHex: 0x0c243c,
    borderTopHex: 0x7dd3fc,
    borderBottomHex: 0x34d399,
    laneHex: 0xbae6fd,
    sectorHex: 0x34d399,
    starAccentHex: 0xa7f3d0,
    finishGlowHex: 0x7dd3fc,
    accentCss: '#7dd3fc',
  },
  hurston: {
    id: 'hurston',
    closed: true,
    sectorCode: 'HUR-08',
    name: { es: 'Óvalo Fundición Hurston', en: 'Hurston Foundry Oval' },
    subtitle: { es: 'Anillo Industrial Lorville', en: 'Lorville Industrial Ring' },
    bgHex: 0x150a04,
    corridorHex: 0x2a1409,
    borderTopHex: 0xf59e0b,
    borderBottomHex: 0xef4444,
    laneHex: 0xfbbf24,
    sectorHex: 0xef4444,
    starAccentHex: 0xfde047,
    finishGlowHex: 0xf59e0b,
    accentCss: '#f59e0b',
  },
  grimhex: {
    id: 'grimhex',
    closed: true,
    sectorCode: 'GHX-09',
    name: { es: 'Cañón Pirata Grim HEX', en: 'Grim HEX Canyon Loop' },
    subtitle: { es: 'Anillo de Asteroides Yela', en: 'Yela Pirate Asteroid Ring' },
    bgHex: 0x11050c,
    corridorHex: 0x240b18,
    borderTopHex: 0xff3b5c,
    borderBottomHex: 0xa855f7,
    laneHex: 0xfb7185,
    sectorHex: 0xa855f7,
    starAccentHex: 0xfda4af,
    finishGlowHex: 0xff3b5c,
    accentCss: '#ff3b5c',
  },
  orison: {
    id: 'orison',
    closed: true,
    sectorCode: 'ORI-10',
    name: { es: 'Circuito Aéreo Orison', en: 'Orison Cloud Speedway' },
    subtitle: { es: 'Anillo Flotante al Atardecer', en: 'Sunset Skyway Ring' },
    bgHex: 0x140b1e,
    corridorHex: 0x261538,
    borderTopHex: 0xfb7185,
    borderBottomHex: 0x38bdf8,
    laneHex: 0xfda4af,
    sectorHex: 0x38bdf8,
    starAccentHex: 0xfef08a,
    finishGlowHex: 0xfb7185,
    accentCss: '#fb7185',
  },
};

export function normalizeRaceTrackId(trackId?: string | null): RaceTrackId {
  if (!trackId) return 'stanton';
  const key = trackId.trim().toLowerCase();
  if (key in RACE_TRACK_THEMES) return key as RaceTrackId;
  return 'stanton';
}

export function resolveRaceTrackTheme(trackId?: string | null): RaceTrackTheme {
  return RACE_TRACK_THEMES[normalizeRaceTrackId(trackId)];
}

export function normalizeRaceTrackSize(size?: string | null): RaceTrackSize {
  if (!size) return 'medium';
  const key = size.trim().toLowerCase();
  if (key === 'small' || key === 's') return 'small';
  if (key === 'large' || key === 'l') return 'large';
  if (key === 'xl' || key === 'xlarge') return 'xl';
  return 'medium';
}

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
  slot?: number;
  pilotId: string;
  displayName: string;
  shipId: SuitShipId | string;
  simMs?: number;
  prizeQc?: number;
  /** Confirmed ADR-0023 §9 podium prize kind (`qc`, `tickets`, or `caja`). */
  prizeKind?: RacePrizeKind;
  /** Rust sends `null` for La Caja and skipped payouts; sanitizers strip `null` so "+0" is never shown. */
  prizeAmount?: number | null;
  prizeLabel?: string;
}

export interface RaceOverlayPayload {
  phase: RacePhase;
  trackId?: RaceTrackId | string;
  trackSize?: RaceTrackSize | string;
  trackLength: number;
  elapsedMs: number;
  countdownSec?: number | null;
  entryFeeQc?: number;
  prizeKind?: RacePrizeKind;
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

export interface SanitizedRacePodiumEntry extends Omit<RacePodiumEntry, 'shipId' | 'prizeAmount'> {
  shipId: SuitShipId;
  prizeAmount?: number;
}

export interface SanitizedRacePayload extends Omit<
  RaceOverlayPayload,
  'trackId' | 'trackSize' | 'pilots' | 'podium' | 'trackLength'
> {
  trackId: RaceTrackId;
  trackSize: RaceTrackSize;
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

  const defaultPrizeKind: RacePrizeKind | undefined =
    payload.prizeKind === 'qc' || payload.prizeKind === 'tickets' || payload.prizeKind === 'caja'
      ? payload.prizeKind
      : undefined;

  const podium: SanitizedRacePodiumEntry[] =
    payload.phase === 'finished' && Array.isArray(payload.podium)
      ? payload.podium.slice(0, 3).map((entry) => {
          const explicitKind: RacePrizeKind | undefined =
            entry.prizeKind === 'qc' || entry.prizeKind === 'tickets' || entry.prizeKind === 'caja'
              ? entry.prizeKind
              : undefined;
          // ADR-0023 §9: La Caja is awarded exclusively to 1st place.
          const inheritedKind: RacePrizeKind | undefined =
            defaultPrizeKind === 'caja' && entry.rank !== 1 ? undefined : defaultPrizeKind;
          const prizeKind: RacePrizeKind | undefined =
            explicitKind === 'caja' && entry.rank !== 1
              ? undefined
              : (explicitKind ?? inheritedKind);
          return {
            rank: entry.rank,
            slot:
              typeof entry.slot === 'number' && Number.isFinite(entry.slot) && entry.slot >= 0
                ? Math.floor(entry.slot)
                : undefined,
            pilotId: entry.pilotId,
            displayName: entry.displayName,
            shipId: suitShipFromName(entry.shipId) ?? DEFAULT_SUIT_SHIP,
            simMs:
              typeof entry.simMs === 'number' && Number.isFinite(entry.simMs) && entry.simMs >= 0
                ? Math.floor(entry.simMs)
                : undefined,
            prizeQc:
              typeof entry.prizeQc === 'number' && Number.isFinite(entry.prizeQc)
                ? Math.max(0, Math.floor(entry.prizeQc))
                : undefined,
            prizeKind,
            prizeAmount:
              typeof entry.prizeAmount === 'number' && Number.isFinite(entry.prizeAmount)
                ? Math.max(0, Math.floor(entry.prizeAmount))
                : undefined,
            prizeLabel: typeof entry.prizeLabel === 'string' ? entry.prizeLabel.trim() : undefined,
          };
        })
      : [];

  return {
    ...payload,
    trackId: normalizeRaceTrackId(payload.trackId),
    trackSize: normalizeRaceTrackSize(payload.trackSize),
    trackLength,
    elapsedMs: Math.max(0, Number.isFinite(payload.elapsedMs) ? payload.elapsedMs : 0),
    prizeKind: defaultPrizeKind,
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
  const trackId = RACE_TRACK_IDS[Math.abs(Math.floor(seed)) % RACE_TRACK_IDS.length] ?? 'stanton';
  const trackSize: RaceTrackSize = 'medium';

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
      trackId,
      trackSize,
      trackLength: 1000,
      elapsedMs: cycleMs,
      countdownSec,
      entryFeeQc: 100,
      prizeKind: 'qc',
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
  // ADR-0023 §9: QC podium split 55% / 30% / 15% of 2,500 QC
  const prizes = [1375, 750, 375] as const;
  const podium: SanitizedRacePodiumEntry[] = isFinished
    ? finalRanked.slice(0, 3).map((p, idx) => ({
        rank: (idx + 1) as 1 | 2 | 3,
        pilotId: p.id,
        displayName: p.displayName,
        shipId: p.shipId,
        prizeQc: prizes[idx],
        prizeKind: 'qc' as const,
        prizeAmount: prizes[idx],
      }))
    : [];

  return {
    phase: isFinished ? 'finished' : 'running',
    trackId,
    trackSize,
    trackLength: 1000,
    elapsedMs: cycleMs,
    countdownSec: null,
    entryFeeQc: 100,
    prizeKind: 'qc',
    prizeLabel: '2.500 QC',
    cosmeticSeed: seed,
    pilots,
    podium,
  };
}

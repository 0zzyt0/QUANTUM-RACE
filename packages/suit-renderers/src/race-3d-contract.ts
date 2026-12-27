import { DEFAULT_SUIT_SHIP, suitShipFromName } from './ships';
import {
  RACE_TRACK_IDS,
  clampRaceLaps,
  isClosedRaceTrack,
  normalizeRaceTrackId,
  normalizeRaceTrackSize,
  type RacePhase,
  type RacePodiumEntry,
  type RacePrizeKind,
  type RaceTrackId,
  type RaceTrackSize,
  type SanitizedRacePodiumEntry,
} from './race-model';

/** Authoritative Quantum Race live WebSocket protocol version (ADR-0024 §4). */
export const RACE_LIVE_PROTO = 1 as const;

/** Playback interpolation buffer behind latest 10 Hz frame (100–150 ms per ADR-0024 §5). */
export const RACE_INTERPOLATION_DELAY_MS = 120;

/** Bitmask flags in `RaceFrameTuple[4]` (integer, 10 Hz). */
export const RACE_PILOT_FLAG = {
  TURBO: 1 << 0,
  SHIELD: 1 << 1,
  WORM_LATCHED: 1 << 2,
  RESPAWNING: 1 << 3,
  IN_NEBULA: 1 << 4,
  FINISHED: 1 << 5,
  IN_BLACK_HOLE: 1 << 6,
} as const;

export type RaceCameraMode = 'global' | 'leader' | 'pack' | 'tail' | 'auto_tv' | 'free';

export const RACE_CAMERA_MODES: readonly RaceCameraMode[] = [
  'global',
  'leader',
  'pack',
  'tail',
  'auto_tv',
  'free',
] as const;

export type RaceMusicTrackId = 'auto' | 'off' | RaceTrackId;

export const RACE_MUSIC_TRACK_IDS: readonly RaceMusicTrackId[] = [
  'auto',
  ...RACE_TRACK_IDS,
  'off',
] as const;

export interface RaceMusicCatalogEntry {
  id: RaceTrackId;
  title: string;
  bpm: number;
}

export const RACE_MUSIC_CATALOG: readonly RaceMusicCatalogEntry[] = [
  { id: 'stanton', title: 'Stanton Hyperdrive', bpm: 158 },
  { id: 'pyro', title: 'Pyro Volcanic Overdrive', bpm: 164 },
  { id: 'nyx', title: 'Nyx Neon Velocity', bpm: 150 },
  { id: 'terra', title: 'Terra Grand Prix', bpm: 160 },
  { id: 'crusader', title: 'Crusader Starlight Rush', bpm: 154 },
  { id: 'arccorp', title: 'ArcCorp Neon Pulse', bpm: 162 },
  { id: 'microtech', title: 'MicroTech Aurora Sprint', bpm: 156 },
  { id: 'hurston', title: 'Hurston Foundry Turbo', bpm: 168 },
  { id: 'grimhex', title: 'Grim HEX Outlaw Run', bpm: 166 },
  { id: 'orison', title: 'Orison Skyway Anthem', bpm: 154 },
] as const;

export function normalizeRaceMusicTrack(raw: unknown): RaceMusicTrackId {
  if (typeof raw === 'string') {
    const key = raw.trim().toLowerCase();
    if ((RACE_MUSIC_TRACK_IDS as readonly string[]).includes(key)) {
      return key as RaceMusicTrackId;
    }
  }
  return 'auto';
}

/** Resolves the effective built-in anthem id (`null` when muted/off). */
export function resolveEffectiveMusicTrack(
  selected: RaceMusicTrackId,
  trackSystem: RaceTrackId,
): RaceTrackId | null {
  if (selected === 'off') return null;
  if (selected === 'auto') return trackSystem;
  return selected;
}

/** Validates safe loopback local audio served by `suit-overlay` (`/media/<hash>.(mp3|ogg|wav)`). */
export function isSafeLoopbackAudioUrl(url: string | null | undefined): url is string {
  if (!url || typeof url !== 'string') return false;
  return /^\/media\/[a-f0-9]{16,64}\.(mp3|ogg|wav)$/i.test(url);
}

export type RaceCrateKind = 'shield' | 'missile' | 'phase';

/** Compact integer tuple per pilot in 10 Hz `race.frame`. */
export type RaceFrameTuple = readonly [
  slot: number,
  sMm: number,
  latMm: number,
  speedMmS: number,
  flags: number,
];

export interface RaceLiveFrame {
  tick: number;
  simMs: number;
  p: readonly RaceFrameTuple[];
  /** Optional active Black Hole centerline position in mm (teleports every 3 s in Rust). */
  blackHoleSMm?: number | null;
}

export interface RaceTrackHeader {
  system: RaceTrackId;
  variant: number;
  size: RaceTrackSize;
  lengthMm: number;
  geometryRev: string;
  /** True for the 5 closed-loop lap circuits (`arccorp`, `microtech`, `hurston`, `grimhex`, `orison`). */
  closed?: boolean;
  /** Configured lap count (`1` for open routes, `1..10` for closed circuits). */
  laps?: number;
  /** Single-lap length in mm for closed circuits (`lengthMm = lapLengthMm * laps`). */
  lapLengthMm?: number;
}

export interface SanitizedRaceTrackHeader extends RaceTrackHeader {
  closed: boolean;
  laps: number;
  lapLengthMm: number;
}

export interface RaceGridEntry {
  pilotId: string;
  displayName: string;
  shipId: string;
  slot: number;
  shielded: boolean;
}

export interface RaceCrateState {
  id: string;
  kind: RaceCrateKind;
  sMm: number;
  latMm: number;
  active: boolean;
}

export interface RaceChokeState {
  index: number;
  occupiedBySlot: number | null;
}

export type RaceLiveEvent =
  | { kind: 'turbo'; tick: number; slot: number; usesLeft: number; cue?: string }
  | {
      kind: 'collision';
      tick: number;
      a: number;
      b: number;
      intensity: 1 | 2 | 3;
      cue?: string;
    }
  | {
      kind: 'worm';
      tick: number;
      crater: number;
      slots: readonly [number] | readonly [number, number];
      untilTick: number;
      cue?: string;
    }
  | {
      kind: 'explosion';
      tick: number;
      slot: number;
      cause: 'asteroid' | 'missile';
      respawnTick: number;
      cue?: string;
    }
  | {
      /** Shield protects against explosive impacts (asteroid, missile) AND Space Worms (not nebulae). */
      kind: 'shield';
      tick: number;
      slot: number;
      blocked: 'asteroid' | 'missile' | 'worm';
      cue?: string;
    }
  | { kind: 'finish'; tick: number; slot: number; rank: number; simMs: number; cue?: string }
  | { kind: 'phase'; tick: number; from: RacePhase; to: RacePhase; cue?: string }
  | {
      kind: 'blackHole';
      tick: number;
      sMm: number;
      fromTick?: number;
      untilTick?: number;
      cue?: string;
    }
  | {
      kind: 'crate';
      tick: number;
      id: string;
      kindType: RaceCrateKind;
      active: boolean;
      /** Rust serializes `null` when absent (e.g. crate spawn/rearm). */
      bySlot?: number | null;
      cue?: string;
    }
  | {
      kind: 'missile';
      tick: number;
      fromSlot: number;
      targetSlot: number;
      hitTick: number;
      cue?: string;
    }
  | {
      kind: 'phaseJump';
      tick: number;
      slot: number;
      fromRank?: number;
      toRank: number;
      displacedSlot: number | null;
      cue?: string;
    };

export interface RaceLiveSnapshot {
  proto: number;
  raceId: string;
  phase: RacePhase;
  track: RaceTrackHeader;
  grid: readonly RaceGridEntry[];
  tick: number;
  simMs: number;
  /** Optional wall-clock ms when 10 s countdown ends (5 s Semáforo sync). */
  countdownEndsAt?: number | null;
  lastFrame: RaceLiveFrame | null;
  chokes?: readonly RaceChokeState[];
  crates?: readonly RaceCrateState[];
  cameraMode?: RaceCameraMode;
  /** Selected race soundtrack (`'auto'` follows track, `'off'` silences BGM, or any of the 10 built-in anthems). */
  musicTrack?: RaceMusicTrackId;
  /** Optional local loopback `/media/<hash>.(mp3|ogg|wav)` track served by SUIT (zero external URLs). */
  customAudioUrl?: string | null;
  cosmeticSeed: number;
  prizeLabel?: string;
  prizeKind?: RacePrizeKind;
  /** Present and rendered ONLY when `phase === 'finished'`. */
  podium?: readonly RacePodiumEntry[];
}

export interface SanitizedRaceLiveSnapshot {
  proto: typeof RACE_LIVE_PROTO;
  raceId: string;
  phase: RacePhase;
  track: SanitizedRaceTrackHeader;
  grid: readonly RaceGridEntry[];
  tick: number;
  simMs: number;
  countdownEndsAt: number | null;
  lastFrame: RaceLiveFrame | null;
  chokes: readonly RaceChokeState[];
  crates: readonly RaceCrateState[];
  cameraMode: RaceCameraMode;
  musicTrack: RaceMusicTrackId;
  customAudioUrl: string | null;
  cosmeticSeed: number;
  prizeLabel?: string;
  prizeKind?: RacePrizeKind;
  podium: readonly SanitizedRacePodiumEntry[];
}

export interface InterpolatedPilotState {
  slot: number;
  pilotId: string;
  displayName: string;
  shipId: string;
  /** Normalized total race progress [0..1] derived strictly from interpolated `sMm / lengthMm`. */
  progress: number;
  /** Normalized position [0..1] around the 3D track geometry (wraps per lap on closed circuits). */
  lapT: number;
  /** Authoritative 1-based current lap (`1..laps`, always `1` on open routes). */
  currentLap: number;
  /** Lateral offset in meters derived from `latMm / 1000`. */
  laneMeters: number;
  speedMS: number;
  flags: number;
  turboActive: boolean;
  shielded: boolean;
  wormLatched: boolean;
  respawning: boolean;
  inNebula: boolean;
  inBlackHole: boolean;
  finished: boolean;
  /** Authoritative finish rank derived ONLY from `finish` events / finished podium (never interpolation!). */
  finishRank: number | null;
}

export interface RaceDegradationProfile {
  level: 0 | 1 | 2 | 3 | 4 | 5;
  dprCap: number;
  shadows: boolean;
  labelLimit: number;
  particleScale: number;
  fallback2d: boolean;
}

/**
 * 5-step non-oscillating GPU degradation ladder before 2D fallback (ADR-0024 §7):
 *  0 = full PBR (DPR <= 1.5, shadows, all labels, full particles)
 *  1 = DPR -> 1.0
 *  2 = shadows off
 *  3 = labels top-8 + camera-focused only
 *  4 = reduced particles
 *  5 = fallback to PixiJS 2D
 */
export const RACE_DEGRADATION_LADDER: readonly RaceDegradationProfile[] = [
  { level: 0, dprCap: 1.5, shadows: true, labelLimit: 24, particleScale: 1.0, fallback2d: false },
  { level: 1, dprCap: 1.0, shadows: true, labelLimit: 24, particleScale: 1.0, fallback2d: false },
  { level: 2, dprCap: 1.0, shadows: false, labelLimit: 24, particleScale: 1.0, fallback2d: false },
  { level: 3, dprCap: 1.0, shadows: false, labelLimit: 8, particleScale: 1.0, fallback2d: false },
  { level: 4, dprCap: 1.0, shadows: false, labelLimit: 8, particleScale: 0.35, fallback2d: false },
  { level: 5, dprCap: 1.0, shadows: false, labelLimit: 8, particleScale: 0.0, fallback2d: true },
] as const;

export function getRaceDegradationProfile(level: number): RaceDegradationProfile {
  const idx = Math.max(0, Math.min(RACE_DEGRADATION_LADDER.length - 1, Math.floor(level)));
  return RACE_DEGRADATION_LADDER[idx] ?? RACE_DEGRADATION_LADDER[0]!;
}

/** Type guard detecting a v1 (`proto: 1`) live Race snapshot vs legacy 2.5D payload. */
export function isRaceLiveSnapshotCandidate(raw: unknown): raw is { proto: unknown } {
  return typeof raw === 'object' && raw !== null && 'proto' in raw;
}

export function isSupportedRaceProto(raw: unknown): boolean {
  return isRaceLiveSnapshotCandidate(raw) && raw.proto === RACE_LIVE_PROTO;
}

export function normalizeRaceCameraMode(raw: unknown): RaceCameraMode {
  if (typeof raw === 'string' && (RACE_CAMERA_MODES as readonly string[]).includes(raw)) {
    return raw as RaceCameraMode;
  }
  return 'auto_tv';
}

/**
 * Sanitizes an authoritative `proto: 1` live snapshot.
 * Returns `null` if `proto !== 1` so the overlay displays "Update app" instead of painting corrupt state.
 * Strictly strips `podium` whenever `phase !== 'finished'` (secrecy invariant).
 */
export function sanitizeRaceLiveSnapshot(raw: unknown): SanitizedRaceLiveSnapshot | null {
  if (!isSupportedRaceProto(raw)) return null;
  const s = raw as RaceLiveSnapshot;
  const validPhases: readonly RacePhase[] = [
    'idle',
    'lobby',
    'countdown',
    'running',
    'safety_delay',
    'finished',
    'cancelled',
  ];
  const phase: RacePhase = validPhases.includes(s.phase) ? s.phase : 'idle';
  const system = normalizeRaceTrackId(s.track?.system);
  // Always derive `closed` from the canonical circuit and enforce `lapLengthMm = round(lengthMm / laps)`
  // so inconsistent wire hints can never cause a misleading lap counter (Muse #132 review).
  const closed = isClosedRaceTrack(system);
  const laps = clampRaceLaps(s.track?.laps, closed);
  const lengthMm = Math.max(100_000, Math.round(Number(s.track?.lengthMm) || 2_200_000));
  const lapLengthMm = Math.max(50_000, Math.round(lengthMm / laps));
  const variant = ((Math.floor(Number(s.track?.variant) || 0) % 5) + 5) % 5;

  const podium: SanitizedRacePodiumEntry[] =
    phase === 'finished' && Array.isArray(s.podium)
      ? s.podium
          .filter((e) => e && (e.rank === 1 || e.rank === 2 || e.rank === 3))
          .slice(0, 3)
          .map((e, idx) => ({
            rank: e.rank,
            slot:
              typeof e.slot === 'number' && Number.isFinite(e.slot) && e.slot >= 0
                ? Math.floor(e.slot)
                : undefined,
            pilotId: String(e.pilotId ?? `podium-${idx}`).slice(0, 32),
            displayName: String(e.displayName ?? '').slice(0, 32),
            shipId: suitShipFromName(e.shipId) ?? DEFAULT_SUIT_SHIP,
            simMs:
              typeof e.simMs === 'number' && Number.isFinite(e.simMs) && e.simMs >= 0
                ? Math.floor(e.simMs)
                : undefined,
            prizeQc:
              e.prizeQc !== undefined ? Math.max(0, Math.round(Number(e.prizeQc) || 0)) : undefined,
            prizeKind: e.prizeKind === 'caja' && e.rank !== 1 ? undefined : e.prizeKind,
            prizeAmount:
              // Rust sends `null` for La Caja and for a skipped place: never show "+0".
              typeof e.prizeAmount === 'number' && Number.isFinite(e.prizeAmount)
                ? Math.max(0, Math.round(e.prizeAmount))
                : undefined,
            prizeLabel: typeof e.prizeLabel === 'string' ? e.prizeLabel.slice(0, 40) : undefined,
          }))
      : [];

  return {
    proto: RACE_LIVE_PROTO,
    raceId: String(s.raceId ?? 'race-0').slice(0, 48),
    phase,
    track: {
      system,
      variant,
      size: normalizeRaceTrackSize(s.track?.size),
      lengthMm,
      geometryRev: String(s.track?.geometryRev ?? '').slice(0, 64),
      closed,
      laps,
      lapLengthMm,
    },
    grid: Array.isArray(s.grid)
      ? s.grid.slice(0, 32).map((g, idx) => ({
          pilotId: String(g.pilotId ?? `p-${idx}`).slice(0, 32),
          displayName: String(g.displayName ?? `Pilot ${idx + 1}`).slice(0, 28),
          shipId: String(g.shipId ?? 'falcon').slice(0, 24),
          slot: Math.max(0, Math.floor(Number(g.slot) || idx)),
          shielded: Boolean(g.shielded),
        }))
      : [],
    tick: Math.max(0, Math.floor(Number(s.tick) || 0)),
    simMs: Math.max(0, Math.floor(Number(s.simMs) || 0)),
    countdownEndsAt: typeof s.countdownEndsAt === 'number' ? s.countdownEndsAt : null,
    lastFrame: s.lastFrame && Array.isArray(s.lastFrame.p) ? s.lastFrame : null,
    chokes: Array.isArray(s.chokes) ? s.chokes : [],
    crates: Array.isArray(s.crates) ? s.crates : [],
    cameraMode: normalizeRaceCameraMode(s.cameraMode),
    musicTrack: normalizeRaceMusicTrack(s.musicTrack),
    customAudioUrl: isSafeLoopbackAudioUrl(s.customAudioUrl) ? s.customAudioUrl : null,
    cosmeticSeed: (Number(s.cosmeticSeed) || 20261218) >>> 0,
    prizeLabel: typeof s.prizeLabel === 'string' ? s.prizeLabel.slice(0, 40) : undefined,
    prizeKind: s.prizeKind,
    podium,
  };
}

/**
 * Pure 1-frame interpolator (100–150 ms playback buffer behind latest 10 Hz Rust frame).
 * NEVER extrapolates beyond `alpha = 1.0`, and derives final podium/finish rank ONLY
 * from `finishRankBySlot` populated by authoritative `finish` events (ADR-0024 §5).
 */
export interface RaceFrameSamplePair {
  prevFrame: RaceLiveFrame | null;
  nextFrame: RaceLiveFrame | null;
  renderSimMs: number;
}

/**
 * Multi-frame ring buffer + drift-smoothed playback clock for 10 Hz authoritative Rust frames
 * rendered at 60–144 FPS (`SQP-083`).
 *
 * Why a ring buffer (instead of a 2-frame pair): with `RACE_INTERPOLATION_DELAY_MS = 120 ms`
 * and 100 ms ticks, the buffered playback cursor (`latestSimMs - 120 ms`) falls *before*
 * `prevFrame` (`latestSimMs - 100 ms`) for 20 ms after every tick, causing a 10 Hz freeze +
 * 20% teleport jump. Keeping the last `capacity` frames (default 8 = 800 ms) lets the smooth
 * playback cursor always bracket the exact adjacent `[frameA, frameB]` pair with zero freezes,
 * zero jumps, and strict clamping (`renderSimMs <= latest.simMs`, zero extrapolation per ADR-0024 §5).
 */
export class RaceFrameBuffer {
  private readonly capacity: number;
  private readonly delayMs: number;
  private readonly frames: RaceLiveFrame[] = [];
  private latestReceivedAtMs = 0;
  private playbackSimMs = 0;
  private lastSampleWallMs = 0;
  private initialized = false;
  private readonly scratch: RaceFrameSamplePair = {
    prevFrame: null,
    nextFrame: null,
    renderSimMs: 0,
  };

  constructor(options?: { capacity?: number; delayMs?: number }) {
    this.capacity = Math.max(3, Math.floor(options?.capacity ?? 8));
    this.delayMs = Math.max(0, options?.delayMs ?? RACE_INTERPOLATION_DELAY_MS);
  }

  get size(): number {
    return this.frames.length;
  }

  get latest(): RaceLiveFrame | null {
    return this.frames.length > 0 ? this.frames[this.frames.length - 1]! : null;
  }

  reset(): void {
    this.frames.length = 0;
    this.latestReceivedAtMs = 0;
    this.playbackSimMs = 0;
    this.lastSampleWallMs = 0;
    this.initialized = false;
  }

  push(frame: RaceLiveFrame | null | undefined, receivedAtMs: number): void {
    if (!frame) return;
    const prev = this.frames.length > 0 ? this.frames[this.frames.length - 1] : undefined;
    if (prev) {
      if (frame.simMs === prev.simMs && frame.tick === prev.tick) return;
      // New race or demo loop wrap: reset buffer cleanly
      if (frame.simMs < prev.simMs) {
        this.reset();
      }
    }
    this.frames.push(frame);
    if (this.frames.length > this.capacity) {
      this.frames.shift();
    }
    this.latestReceivedAtMs = receivedAtMs;
    if (!this.initialized) {
      this.playbackSimMs = Math.max(0, frame.simMs - this.delayMs);
      this.lastSampleWallMs = receivedAtMs;
      this.initialized = true;
    }
  }

  sample(nowMs: number): Readonly<RaceFrameSamplePair> {
    const len = this.frames.length;
    if (len === 0) {
      this.scratch.prevFrame = null;
      this.scratch.nextFrame = null;
      this.scratch.renderSimMs = 0;
      return this.scratch;
    }
    const oldest = this.frames[0]!;
    const latest = this.frames[len - 1]!;
    if (len === 1) {
      this.playbackSimMs = latest.simMs;
      this.lastSampleWallMs = nowMs;
      this.scratch.prevFrame = latest;
      this.scratch.nextFrame = latest;
      this.scratch.renderSimMs = latest.simMs;
      return this.scratch;
    }

    const dtMs =
      this.lastSampleWallMs > 0 ? Math.max(0, Math.min(80, nowMs - this.lastSampleWallMs)) : 0;
    this.lastSampleWallMs = nowMs;

    // Estimated authoritative sim clock with bounded elapsed time since last frame arrival
    const sinceLatestMs = Math.max(0, Math.min(this.delayMs + 60, nowMs - this.latestReceivedAtMs));
    const targetSimMs = Math.max(
      oldest.simMs,
      Math.min(latest.simMs, latest.simMs + sinceLatestMs - this.delayMs),
    );

    const err = targetSimMs - this.playbackSimMs;
    if (Math.abs(err) > 350) {
      // Snap on initial sync, tab-resume, or race seek
      this.playbackSimMs = targetSimMs;
    } else {
      // Advance smoothly at 1.0× wall clock with gentle proportional drift correction
      const slew = err * Math.min(1, dtMs * 0.009);
      this.playbackSimMs += dtMs + slew;
    }

    // Strict ADR-0024 §5 clamp: never rewind past oldest buffered frame or extrapolate past latest
    this.playbackSimMs = Math.max(oldest.simMs, Math.min(latest.simMs, this.playbackSimMs));

    // Locate exact bracketing pair [frameA, frameB] covering playbackSimMs
    let idx = len - 2;
    for (let i = 0; i < len - 1; i++) {
      if (this.frames[i + 1]!.simMs >= this.playbackSimMs) {
        idx = i;
        break;
      }
    }

    this.scratch.prevFrame = this.frames[idx]!;
    this.scratch.nextFrame = this.frames[idx + 1]!;
    this.scratch.renderSimMs = this.playbackSimMs;
    return this.scratch;
  }
}

export function interpolateRaceFrames(
  grid: readonly RaceGridEntry[],
  lengthMm: number,
  prevFrame: RaceLiveFrame | null,
  nextFrame: RaceLiveFrame | null,
  renderSimMs: number,
  finishRankBySlot: ReadonlyMap<number, number>,
  trackMeta?: { closed?: boolean; laps?: number; lapLengthMm?: number },
): InterpolatedPilotState[] {
  const safeLen = Math.max(1, lengthMm);
  const closed = Boolean(trackMeta?.closed);
  const laps = closed ? Math.max(1, Math.min(10, Math.floor(trackMeta?.laps ?? 1))) : 1;
  const lapLen = closed
    ? Math.max(1, Math.round(trackMeta?.lapLengthMm ?? safeLen / laps))
    : safeLen;
  const frameA = prevFrame ?? nextFrame;
  const frameB = nextFrame ?? prevFrame;
  if (!frameA || !frameB) {
    return grid.map((g) => ({
      slot: g.slot,
      pilotId: g.pilotId,
      displayName: g.displayName,
      shipId: g.shipId,
      progress: 0.015,
      lapT: 0.015,
      currentLap: 1,
      laneMeters: 0,
      speedMS: 0,
      flags: g.shielded ? RACE_PILOT_FLAG.SHIELD : 0,
      turboActive: false,
      shielded: g.shielded,
      wormLatched: false,
      respawning: false,
      inNebula: false,
      inBlackHole: false,
      finished: false,
      finishRank: finishRankBySlot.get(g.slot) ?? null,
    }));
  }

  const span = frameB.simMs - frameA.simMs;
  // Strictly clamp alpha to [0, 1] -> NEVER extrapolates more than 1 frame!
  const alpha = span > 0 ? Math.max(0, Math.min(1, (renderSimMs - frameA.simMs) / span)) : 1;

  const mapA = new Map<number, RaceFrameTuple>();
  for (const row of frameA.p) mapA.set(row[0], row);
  const mapB = new Map<number, RaceFrameTuple>();
  for (const row of frameB.p) mapB.set(row[0], row);

  return grid.map((g) => {
    const a = mapA.get(g.slot) ?? mapB.get(g.slot);
    const b = mapB.get(g.slot) ?? mapA.get(g.slot);
    const sMm = a && b ? a[1] + (b[1] - a[1]) * alpha : 0;
    const latMm = a && b ? a[2] + (b[2] - a[2]) * alpha : 0;
    const speedMmS = a && b ? a[3] + (b[3] - a[3]) * alpha : 0;
    const flags = b ? b[4] : a ? a[4] : 0;
    const finishRank = finishRankBySlot.get(g.slot) ?? null;
    const progress = Math.max(0, Math.min(1, sMm / safeLen));

    let lapT = progress;
    let currentLap = 1;
    if (closed) {
      const clampedS = Math.max(0, sMm);
      if (clampedS >= safeLen) {
        currentLap = laps;
        lapT = 0.012;
      } else {
        currentLap = Math.min(laps, Math.floor(clampedS / lapLen) + 1);
        lapT = (clampedS % lapLen) / lapLen;
      }
    }

    return {
      slot: g.slot,
      pilotId: g.pilotId,
      displayName: g.displayName,
      shipId: g.shipId,
      progress,
      lapT,
      currentLap,
      laneMeters: latMm / 1000,
      speedMS: speedMmS / 1000,
      flags,
      turboActive: (flags & RACE_PILOT_FLAG.TURBO) !== 0,
      shielded: (flags & RACE_PILOT_FLAG.SHIELD) !== 0,
      wormLatched: (flags & RACE_PILOT_FLAG.WORM_LATCHED) !== 0,
      respawning: (flags & RACE_PILOT_FLAG.RESPAWNING) !== 0,
      inNebula: (flags & RACE_PILOT_FLAG.IN_NEBULA) !== 0,
      inBlackHole: (flags & RACE_PILOT_FLAG.IN_BLACK_HOLE) !== 0,
      finished: finishRank !== null || (flags & RACE_PILOT_FLAG.FINISHED) !== 0,
      finishRank,
    };
  });
}

/** Sorts live standings: authoritative `finishRank` ALWAYS wins over interpolated progress! */
export function sortInterpolatedStandings(
  pilots: readonly InterpolatedPilotState[],
): InterpolatedPilotState[] {
  return [...pilots].sort((a, b) => {
    if (a.finishRank !== null && b.finishRank !== null) return a.finishRank - b.finishRank;
    if (a.finishRank !== null) return -1;
    if (b.finishRank !== null) return 1;
    return b.progress - a.progress || a.slot - b.slot;
  });
}

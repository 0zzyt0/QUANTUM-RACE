/**
 * SQP-033 — Pure helpers for the live Quantum Race desktop console.
 * They follow Claude's SQP-032 IPC contract (`apps/suit-desktop/src/ipc/race.ts`)
 * and the bounds that `suit-games` `check_config` enforces.
 */
import { isIpcError } from '../ipc/core';
import type {
  RaceConfig,
  RaceEndReason,
  RaceMusicTrack,
  RacePrizeKind,
  RaceSize,
  RaceSystem,
  RaceView,
} from '../ipc/race';
import type { RaceConsoleStatus } from './arcadeGiveawayModels';

/** The 10 s countdown between the lobby and the start (Rust `COUNTDOWN_MS`). */
export const RACE_COUNTDOWN_MS = 10_000;

/** Same limits as Rust `check_config` (`crates/suit-games/src/race/round.rs`). */
export const LIVE_RACE_BOUNDS = {
  entryFeeQc: { min: 0, max: 10_000 },
  prizeQc: { min: 1, max: 100_000 },
  prizeTickets: { min: 1, max: 1_000 },
  lobbySeconds: { min: 15, max: 600 },
  variant: { min: 0, max: 4 },
  laps: { min: 1, max: 10 },
  cajaLabelMaxLen: 60,
} as const;

export const RACE_OPEN_SYSTEMS: readonly RaceSystem[] = [
  'stanton',
  'pyro',
  'nyx',
  'terra',
  'crusader',
];
/** Raced over laps (SQP-039). */
export const RACE_CLOSED_SYSTEMS: readonly RaceSystem[] = [
  'arccorp',
  'microtech',
  'hurston',
  'grimhex',
  'orison',
];
export const RACE_SYSTEMS: readonly RaceSystem[] = [...RACE_OPEN_SYSTEMS, ...RACE_CLOSED_SYSTEMS];
export const RACE_MUSIC_TRACKS: readonly RaceMusicTrack[] = ['auto', 'off', ...RACE_SYSTEMS];

const CUSTOM_SONG_RE = /^custom:([0-9a-f]{32})$/;

/** `custom:<id>` for one of the streamer's songs (SQP-045). */
export function customSongTrack(id: string): RaceMusicTrack {
  return `custom:${id}`;
}

/** The song id of a `custom:<id>` choice, or `null`. */
export function customSongId(track: string): string | null {
  return CUSTOM_SONG_RE.exec(track)?.[1] ?? null;
}

/** A built-in choice or the streamer's song: what Rust `check_config` accepts. */
export function isRaceMusicTrack(track: string): track is RaceMusicTrack {
  return (RACE_MUSIC_TRACKS as readonly string[]).includes(track) || customSongId(track) !== null;
}

export type RaceSongErrorKey = 'tooLarge' | 'unsupported' | 'full' | 'inUse' | 'unknown' | 'failed';

/** The locale key under `race.music.errors` for a refused song. */
export function raceSongErrorKey(e: unknown): RaceSongErrorKey {
  if (isIpcError(e) && typeof e.details === 'object' && e.details !== null) {
    switch ((e.details as { raceMusic?: unknown }).raceMusic) {
      case 'TOO_LARGE':
        return 'tooLarge';
      case 'UNSUPPORTED_FORMAT':
        return 'unsupported';
      case 'FULL':
        return 'full';
      case 'IN_USE':
        return 'inUse';
      case 'UNKNOWN_SONG':
        return 'unknown';
    }
  }
  return 'failed';
}

/** "Mi tema.mp3" → "Mi tema": the name a picked file starts with. */
export function songNameFromFile(fileName: string, maxLen: number): string {
  const base = fileName.replace(/\.[A-Za-z0-9]{1,5}$/, '').trim();
  return [...base].slice(0, maxLen).join('');
}
/** Laps a closed circuit starts with. */
export const DEFAULT_CLOSED_LAPS = 3;

export function isClosedRaceSystem(system: RaceSystem): boolean {
  return RACE_CLOSED_SYSTEMS.includes(system);
}
export const RACE_SIZES: readonly RaceSize[] = ['small', 'medium', 'large', 'xl'];
/** Target race length per size, in seconds. */
export const RACE_SIZE_SECONDS: Record<RaceSize, number> = {
  small: 60,
  medium: 90,
  large: 120,
  xl: 150,
};

/** Same as Rust `race_ms_for`: 3 laps take the size's target, 30 s–5 min. */
export function raceTargetSeconds(size: RaceSize, system: RaceSystem, laps: number): number {
  const target = RACE_SIZE_SECONDS[size];
  if (!isClosedRaceSystem(system)) return target;
  return Math.min(300, Math.max(30, Math.floor((target * laps) / 3)));
}

/** Laps after a system change: open routes run once, circuits keep a valid count. */
export function lapsForSystem(system: RaceSystem, laps: number): number {
  if (!isClosedRaceSystem(system)) return 1;
  const b = LIVE_RACE_BOUNDS.laps;
  return laps > b.min && laps <= b.max ? laps : DEFAULT_CLOSED_LAPS;
}

export interface LiveRaceDraft {
  system: RaceSystem;
  variant: number;
  size: RaceSize;
  prizeKind: RacePrizeKind;
  prizeAmount: string;
  cajaLabel: string;
  entryFeeQc: string;
  lobbySeconds: string;
  laps: number;
  musicTrack: RaceMusicTrack;
}

export const DEFAULT_LIVE_RACE_DRAFT: LiveRaceDraft = {
  system: 'stanton',
  variant: 0,
  size: 'medium',
  prizeKind: 'qc',
  prizeAmount: '3000',
  cajaLabel: '',
  entryFeeQc: '100',
  lobbySeconds: '60',
  laps: 1,
  musicTrack: 'auto',
};

export type LiveRaceField =
  'prizeAmount' | 'cajaLabel' | 'entryFeeQc' | 'lobbySeconds' | 'variant' | 'laps' | 'musicTrack';

export type LiveRaceValidation =
  | { ok: true; config: RaceConfig }
  | {
      ok: false;
      field: LiveRaceField;
      reason: 'notInteger' | 'outOfRange' | 'required' | 'tooLong' | 'feeNotBelowPrize';
      min?: number;
      max?: number;
    };

const INTEGER_RE = /^\d+$/;

function parseInteger(raw: string): number | null {
  const trimmed = raw.trim();
  if (!INTEGER_RE.test(trimmed)) return null;
  const n = Number(trimmed);
  return Number.isSafeInteger(n) ? n : null;
}

function bounded(
  field: LiveRaceField,
  raw: string,
  b: { min: number; max: number },
): { ok: true; value: number } | Extract<LiveRaceValidation, { ok: false }> {
  const n = parseInteger(raw);
  if (n === null) return { ok: false, field, reason: 'notInteger', ...b };
  if (n < b.min || n > b.max) return { ok: false, field, reason: 'outOfRange', ...b };
  return { ok: true, value: n };
}

/** Builds the `race_open` config from the form, or names the first invalid field. */
export function validateLiveRaceConfig(draft: LiveRaceDraft): LiveRaceValidation {
  const v = LIVE_RACE_BOUNDS.variant;
  if (!Number.isInteger(draft.variant) || draft.variant < v.min || draft.variant > v.max) {
    return { ok: false, field: 'variant', reason: 'outOfRange', ...v };
  }
  const lapBounds = isClosedRaceSystem(draft.system) ? LIVE_RACE_BOUNDS.laps : { min: 1, max: 1 };
  if (!Number.isInteger(draft.laps) || draft.laps < lapBounds.min || draft.laps > lapBounds.max) {
    return { ok: false, field: 'laps', reason: 'outOfRange', ...lapBounds };
  }
  if (!isRaceMusicTrack(draft.musicTrack)) {
    return { ok: false, field: 'musicTrack', reason: 'required' };
  }
  let prizeAmount = 0;
  let cajaLabel: string | null = null;
  if (draft.prizeKind === 'caja') {
    const label = draft.cajaLabel.trim();
    if (!label) return { ok: false, field: 'cajaLabel', reason: 'required' };
    if ([...label].length > LIVE_RACE_BOUNDS.cajaLabelMaxLen) {
      return {
        ok: false,
        field: 'cajaLabel',
        reason: 'tooLong',
        max: LIVE_RACE_BOUNDS.cajaLabelMaxLen,
      };
    }
    cajaLabel = label;
  } else {
    const prize = bounded(
      'prizeAmount',
      draft.prizeAmount,
      draft.prizeKind === 'tickets' ? LIVE_RACE_BOUNDS.prizeTickets : LIVE_RACE_BOUNDS.prizeQc,
    );
    if (!prize.ok) return prize;
    prizeAmount = prize.value;
  }
  const fee = bounded('entryFeeQc', draft.entryFeeQc, LIVE_RACE_BOUNDS.entryFeeQc);
  if (!fee.ok) return fee;
  if (draft.prizeKind === 'qc' && fee.value >= prizeAmount) {
    return { ok: false, field: 'entryFeeQc', reason: 'feeNotBelowPrize' };
  }
  const lobby = bounded('lobbySeconds', draft.lobbySeconds, LIVE_RACE_BOUNDS.lobbySeconds);
  if (!lobby.ok) return lobby;
  return {
    ok: true,
    config: {
      system: draft.system,
      variant: draft.variant,
      size: draft.size,
      prizeKind: draft.prizeKind,
      prizeAmount,
      cajaLabel,
      entryFeeQc: fee.value,
      lobbySeconds: lobby.value,
      laps: draft.laps,
      musicTrack: draft.musicTrack,
    },
  };
}

export type RaceErrorKey =
  | 'race.errors.invalidArgument'
  | 'race.errors.songMissing'
  | 'race.errors.gameActive'
  | 'race.errors.earningPaused'
  | 'race.errors.offline'
  | 'race.errors.walletNotActivated'
  | 'race.errors.cancelFailed'
  | 'race.errors.loadFailed'
  | 'race.errors.unknown';

function hasOfflineReason(details: unknown): boolean {
  if (typeof details !== 'object' || details === null) return false;
  return (details as { reason?: unknown }).reason === 'offline';
}

/** Maps a Rust `IpcError` from `race_open` / `race_cancel` / `race_get_state` to a locale key. */
export function mapRaceIpcError(
  error: unknown,
  context: 'load' | 'open' | 'cancel' = 'open',
): RaceErrorKey {
  const fallback: RaceErrorKey =
    context === 'load'
      ? 'race.errors.loadFailed'
      : context === 'cancel'
        ? 'race.errors.cancelFailed'
        : 'race.errors.unknown';
  if (!isIpcError(error)) return fallback;
  switch (error.code) {
    case 'INVALID_ARGUMENT':
      if (context === 'cancel') return 'race.errors.cancelFailed';
      return raceSongErrorKey(error) === 'unknown'
        ? 'race.errors.songMissing'
        : 'race.errors.invalidArgument';
    case 'GAME_ACTIVE':
      return 'race.errors.gameActive';
    case 'EARNING_PAUSED':
      return 'race.errors.earningPaused';
    case 'INVALID_STATE_TRANSITION':
      return hasOfflineReason(error.details)
        ? 'race.errors.offline'
        : 'race.errors.walletNotActivated';
    default:
      return fallback;
  }
}

/** The ES/EN key that explains why a race ended without a podium. */
export function raceEndReasonKey(reason: RaceEndReason | null | undefined): string {
  switch (reason) {
    case 'offline':
      return 'race.endReason.offline';
    case 'paused':
      return 'race.endReason.paused';
    case 'failed':
      return 'race.endReason.failed';
    case 'noPilots':
      return 'race.endReason.noPilots';
    case 'owner':
    default:
      return 'race.endReason.owner';
  }
}

/** The console LED / phase label for the live race. */
export function deriveRaceBadge(race: RaceView | null): RaceConsoleStatus {
  if (!race) return 'idle';
  return race.phase;
}

/** Lobby, countdown or running: the race can still be cancelled (and refunded). */
export function isRaceInProgress(race: RaceView | null): race is RaceView {
  return (
    race !== null &&
    (race.phase === 'lobby' || race.phase === 'countdown' || race.phase === 'running')
  );
}

/**
 * Milliseconds left of the current stage against Rust's `serverNow`: the
 * lobby until entries close, the countdown until the start. 0 otherwise.
 */
export function computeRaceRemainingMs(
  race: RaceView | null,
  serverNow: number,
  elapsedSinceSyncMs: number,
): number {
  if (!race || !Number.isFinite(serverNow)) return 0;
  let deadline: number | null = null;
  if (race.phase === 'lobby') deadline = race.lobbyClosesAt;
  else if (race.phase === 'countdown' && race.countdownAt !== null) {
    deadline = race.countdownAt + RACE_COUNTDOWN_MS;
  }
  if (deadline === null || !Number.isFinite(deadline)) return 0;
  const elapsed = Number.isFinite(elapsedSinceSyncMs) ? Math.max(0, elapsedSinceSyncMs) : 0;
  return Math.max(0, deadline - (serverNow + elapsed));
}

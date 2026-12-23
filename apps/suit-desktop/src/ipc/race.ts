/** `race_*` commands. Owner: Claude (SQP-032, ADR-0023 §9, ADR-0024). */
import { invoke } from './core';

/** The 5 open routes, then the 5 closed circuits (SQP-039). */
export type RaceSystem =
  | 'stanton'
  | 'pyro'
  | 'nyx'
  | 'terra'
  | 'crusader'
  | 'arccorp'
  | 'microtech'
  | 'hurston'
  | 'grimhex'
  | 'orison';
/**
 * `auto` plays the system's theme; `off` is silent; `custom:<id>` plays one
 * of the streamer's own songs (SQP-045). Presentation only.
 */
export type RaceMusicTrack = 'auto' | 'off' | RaceSystem | `custom:${string}`;
export type RaceSize = 'small' | 'medium' | 'large' | 'xl';
export type RacePrizeKind = 'qc' | 'tickets' | 'caja';
export type RacePhase = 'lobby' | 'countdown' | 'running' | 'finished' | 'cancelled';
/**
 * Why a race ended without a podium (every entry fee was refunded):
 * - `owner`: the streamer cancelled it;
 * - `offline`: the stream dropped or reconnected, or the app restarted mid-race;
 * - `paused`: the prize's earning was paused at the finish;
 * - `failed`: the race could not be run or paid;
 * - `noPilots`: nobody joined before the countdown.
 */
export type RaceEndReason = 'owner' | 'offline' | 'paused' | 'failed' | 'noPilots';

/** What the streamer sets. */
export interface RaceConfig {
  system: RaceSystem;
  /** Route variant, 0–4. */
  variant: number;
  /** Target length: small 60 s, medium 90 s, large 120 s, xl 150 s. */
  size: RaceSize;
  prizeKind: RacePrizeKind;
  /** Split 55/30/15 (QC 1–100000, Tickets 1–1000); 0 for La Caja. */
  prizeAmount: number;
  /** La Caja only: what it is (1–60 characters). `null` otherwise. */
  cajaLabel: string | null;
  /** 0–10000 QC per pilot, charged on `!unirse`; lower than a QC prize. */
  entryFeeQc: number;
  /** 15–600 s of `!unirse` before the 10 s countdown. */
  lobbySeconds: number;
  /**
   * 1 on open routes; 1–10 on closed circuits. A closed race lasts the
   * size's target for 3 laps, scaled by laps (30 s–5 min).
   */
  laps: number;
  musicTrack: RaceMusicTrack;
}

export interface RacePlaced {
  rank: number;
  pilotId: string;
  displayName: string;
  /** QC or Tickets paid; `null` for La Caja. */
  amount: number | null;
  /** `false`: the winner could no longer earn (quarantined…) and was skipped. */
  paid: boolean;
}

/** One race as the console sees it. No viewer ids. */
export interface RaceView {
  id: string;
  phase: RacePhase;
  config: RaceConfig;
  opensAt: number;
  /** `!unirse` closes here and the countdown starts. */
  lobbyClosesAt: number;
  countdownAt: number | null;
  startedAt: number | null;
  endedAt: number | null;
  endReason: RaceEndReason | null;
  /** Display names, in joining order. */
  pilots: string[];
  /** Up to 3 places once `finished`; La Caja: 1st only. */
  podium: RacePlaced[];
  /** Fees refunded by a cancel. */
  refunded: number;
}

/** One pilot in the live order. Information only: the paid places are `podium`. */
export interface RaceStanding {
  /** 1-based place right now. */
  place: number;
  displayName: string;
  shipId: string;
  /** 0–1000 of the track; 1000 once finished. */
  progressPermille: number;
  turbosLeft: number;
  turbo: boolean;
  shield: boolean;
  /** Exploded and respawning (never out of the race). */
  respawning: boolean;
  /** Rank at the finish line, once crossed. */
  finishedRank: number | null;
}

export interface RaceState {
  /** The live race, or the last one that ended (`null` before the first). */
  race: RaceView | null;
  /** A race may be opened only while the stream is live. */
  live: boolean;
  serverNow: number;
  /** The grid in race order from the countdown on; empty in the lobby and after the end. */
  standings: RaceStanding[];
}

/** Poll `getState` about once a second while the page is visible. */
export const raceIpc = {
  getState: () => invoke<RaceState>('race_get_state'),
  /**
   * Errors: `INVALID_ARGUMENT`, `GAME_ACTIVE`, `EARNING_PAUSED`,
   * `INVALID_STATE_TRANSITION` (Tickets without the activated wallet, or
   * `details.reason === 'offline'` while the stream is not live).
   */
  open: (config: RaceConfig) => invoke<RaceView>('race_open', { config }),
  /** Cancels race `id` only and refunds every fee. Errors: `INVALID_ARGUMENT`. */
  cancel: (id: string) => invoke<RaceView>('race_cancel', { id }),
};

export type RaceSongFormat = 'ogg' | 'mp3' | 'wav';

/** A song of the streamer's own, kept by Rust (SQP-045). */
export interface StoredRaceSong {
  /** 32 hex digits; a race plays it with `musicTrack: "custom:<id>"`. */
  id: string;
  name: string;
  format: RaceSongFormat;
  bytes: number;
}

export interface RaceMusicStatus {
  songs: StoredRaceSong[];
  /** Largest accepted file, in bytes. */
  maxBytes: number;
  maxSongs: number;
  /** Longest display name, in characters. */
  maxName: number;
}

/**
 * Why a song was refused: `INVALID_ARGUMENT` with `details.raceMusic` =
 * `UNSUPPORTED_FORMAT` (not OGG, MP3 or WAV, judged by the content),
 * `TOO_LARGE`, `FULL` or `UNKNOWN_SONG`; `INVALID_STATE_TRANSITION` with
 * `IN_USE` when the live race plays it. `race_open` answers `UNKNOWN_SONG`
 * for a `custom:` song that is not stored.
 */
export type RaceMusicRefusal =
  'UNSUPPORTED_FORMAT' | 'TOO_LARGE' | 'FULL' | 'UNKNOWN_SONG' | 'IN_USE';

export const raceMusicIpc = {
  list: () => invoke<RaceMusicStatus>('race_music_list'),
  /**
   * Adds the picked file's bytes as a song named `name`. Only the bytes are
   * sent, never a path; Rust checks the format from the content.
   */
  add: (name: string, bytes: Uint8Array) =>
    invoke<RaceMusicStatus>('race_music_add', bytes, {
      headers: { 'x-race-song-name': encodeURIComponent(name) },
    }),
  remove: (id: string) => invoke<RaceMusicStatus>('race_music_remove', { id }),
};

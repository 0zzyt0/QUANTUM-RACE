/** `alerts_*` commands. Owner: Claude (SQP-036). */
import { invoke } from './core';

/** Twitch alert kinds the OBS alerts page shows, each with its own sound. */
export type AlertKind = 'follow' | 'sub' | 'resub' | 'gift_sub' | 'bits' | 'raid';

export const ALERT_KINDS: readonly AlertKind[] = [
  'follow',
  'sub',
  'resub',
  'gift_sub',
  'bits',
  'raid',
];

export interface AlertRehearsal {
  /** `false`: the overlay server is down, so no OBS page can show it. */
  overlayRunning: boolean;
}

export type AlertSoundFormat = 'ogg' | 'mp3' | 'wav';

/** A sound file the streamer chose for one kind. */
export interface StoredAlertSound {
  kind: AlertKind;
  format: AlertSoundFormat;
  bytes: number;
  version: string;
}

export interface AlertSoundsStatus {
  /** Kinds missing here play their built-in sound. */
  sounds: StoredAlertSound[];
  /** Largest accepted file, in bytes. */
  maxBytes: number;
}

/**
 * Why a file was refused: `INVALID_ARGUMENT` with
 * `details.alertSound` = `UNSUPPORTED_FORMAT` (not OGG, MP3 or WAV, judged
 * by the content), `TOO_LARGE` or `UNKNOWN_KIND`.
 */
export type AlertSoundRefusal = 'UNSUPPORTED_FORMAT' | 'TOO_LARGE' | 'UNKNOWN_KIND';

export const alertsIpc = {
  /**
   * Sends a test alert to the OBS alerts page (`/overlay/alerts`). It uses
   * made-up names and shows a TEST tag; it touches no data.
   */
  rehearse: (kind: AlertKind) => invoke<AlertRehearsal>('alerts_rehearse', { kind }),
  getSounds: () => invoke<AlertSoundsStatus>('alerts_get_sounds'),
  /**
   * Uses the picked file's bytes as the sound of `kind`. Only the bytes are
   * sent, never a path; Rust checks the format from the content.
   */
  setSound: (kind: AlertKind, bytes: Uint8Array) =>
    invoke<AlertSoundsStatus>('alerts_set_sound', bytes, { headers: { 'x-alert-kind': kind } }),
  /** Back to the built-in sound. */
  clearSound: (kind: AlertKind) => invoke<AlertSoundsStatus>('alerts_clear_sound', { kind }),
};

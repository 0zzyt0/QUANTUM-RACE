/** `alerts_*` commands. Owner: Claude (SQP-036). */
import { invoke } from './core';

/** Twitch alert kinds the OBS alerts page shows, each with its own sound. */
export type AlertKind = 'follow' | 'sub' | 'resub' | 'gift_sub' | 'bits' | 'raid';

export interface AlertRehearsal {
  /** `false`: the overlay server is down, so no OBS page can show it. */
  overlayRunning: boolean;
}

export const alertsIpc = {
  /**
   * Sends a test alert to the OBS alerts page (`/overlay/alerts`). It uses
   * made-up names and shows a TEST tag; it touches no data.
   */
  rehearse: (kind: AlertKind) => invoke<AlertRehearsal>('alerts_rehearse', { kind }),
};

/** `overlay_*` commands. Owner: Claude (SQP-016, ADR-0023 §8). */
import { invoke } from './core';

/** OBS pages, as in `apps/suit-overlay/src/protocol.ts`. */
export type OverlayView =
  | 'balance'
  | 'ranking'
  | 'giveaway'
  | 'alerts'
  | 'banner'
  | 'hangar'
  | 'coin'
  | 'quiz'
  | 'race'
  | 'mining'
  | 'datahack';

/**
 * One OBS browser-source URL. It carries the key of its scope: show it masked
 * by default and only copy it on request; never log it.
 */
export interface OverlayUrl {
  view: OverlayView;
  url: string;
}

/**
 * Refused OBS WebSocket auth/origin attempt tracked by Rust (`SQP-077`).
 * Never contains keys or raw query strings.
 */
export interface OverlayRejection {
  view: string;
  status: number;
  reason: string;
  atMs: number;
  count: number;
}

/**
 * The loopback overlay server (`127.0.0.1:<port>`).
 *
 * - `running: false` with `error`: the app keeps working without OBS (port
 *   taken, overlay build missing). Offer `restart`.
 * - `urls` are listed even when it is not running, so OBS can be set up first.
 * - `rejectedSources` lists OBS views currently refused (e.g. 401 old key).
 */
export interface OverlayStatus {
  running: boolean;
  port: number;
  error: string | null;
  urls: OverlayUrl[];
  rejectedSources?: OverlayRejection[];
}

export const overlayIpc = {
  getStatus: () => invoke<OverlayStatus>('overlay_get_status'),
  restart: () => invoke<OverlayStatus>('overlay_restart'),
  /**
   * New keys for every scope; each OBS source must be updated afterwards.
   * Requires `confirm: true`, otherwise `INVALID_ARGUMENT` with
   * `details.overlay = "CONFIRMATION_REQUIRED"`.
   */
  rotateKeys: (confirm: boolean) => invoke<OverlayStatus>('overlay_rotate_keys', { confirm }),
};

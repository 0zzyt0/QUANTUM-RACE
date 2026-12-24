import {
  RACE_MUSIC_TRACK_IDS,
  type RaceMusicTrackId,
} from '@quantum-race/suit-renderers/race-3d-contract';
import {
  RACE_MAX_LAPS,
  RACE_MIN_LAPS,
  RACE_TRACK_IDS,
  isClosedRaceTrack,
  type RaceTrackId,
} from '@quantum-race/suit-renderers/race-model';
import type { IpcError, OverlayRejection, OverlayStatus, OverlayView } from '../ipc';

export type OverlayLedStatus = 'online' | 'offline' | 'standby' | 'error';

export type ObsLayoutPreset = 'auto' | 'landscape' | 'portrait';
export type ObsMotionPreset = 'auto' | 'reduced';
export type ObsLangPreset = 'es' | 'en';
export type ObsRenderModePreset = '3d' | '2d';
export type ObsHangarArtPreset = 'svg' | 'pixel';

/** Default alert volume matching `SQP-036` (`apps/suit-overlay/src/params.ts`). */
export const DEFAULT_OBS_ALERT_VOLUME = 40;

export interface ObsUrlOptions {
  transparent: boolean;
  layout: ObsLayoutPreset;
  motion: ObsMotionPreset;
  lang: ObsLangPreset;
  /** 3D/2D render mode for 3D-capable views (`race`, `coin`). Default `'3d'`. */
  renderMode?: ObsRenderModePreset;
  /** Hangar art style (`svg` default, `?art=pixel` fallback override, SQP-079). */
  hangarArt?: ObsHangarArtPreset;
  /** Alert sound volume (`0..100`, default `40`) applied strictly to `alerts`. */
  alertVolume?: number;
  /** Offline OBS preview mode (`?demo=1`) for safe testing before going live. */
  demoPreview?: boolean;
  /** When `demoPreview` is on, plays alert sounds in `alerts` (`?sound=1`). */
  demoAlertSound?: boolean;
  /** Optional `race` demo-only circuit (`?track=`, never emitted on live URLs). */
  demoRaceTrack?: RaceTrackId;
  /** Optional `race` demo-only closed-circuit lap count (`?laps=1..10`). */
  demoRaceLaps?: number;
  /** Optional `race` demo-only music track (`?music=`, never emitted on live URLs). */
  demoRaceMusic?: RaceMusicTrackId;
}

export const DEFAULT_OBS_URL_OPTIONS: ObsUrlOptions = {
  transparent: true,
  layout: 'auto',
  motion: 'auto',
  lang: 'es',
};

export interface OverlayViewMeta {
  view: OverlayView;
  group: 'core' | 'games';
  scope: string;
  recommendedSize: string;
}

export const OVERLAY_VIEW_META: readonly OverlayViewMeta[] = [
  { view: 'balance', group: 'core', scope: 'hud', recommendedSize: '800 × 240' },
  { view: 'ranking', group: 'core', scope: 'leaderboard', recommendedSize: '520 × 680' },
  { view: 'giveaway', group: 'core', scope: 'hud', recommendedSize: '820 × 520' },
  { view: 'alerts', group: 'core', scope: 'subalerts', recommendedSize: '820 × 340' },
  { view: 'banner', group: 'core', scope: 'banner', recommendedSize: '1920 × 1080' },
  { view: 'race', group: 'games', scope: 'race', recommendedSize: '1920 × 1080' },
  { view: 'hangar', group: 'games', scope: 'race', recommendedSize: '1920 × 1080' },
  { view: 'coin', group: 'games', scope: 'coin', recommendedSize: '1920 × 1080' },
  { view: 'quiz', group: 'games', scope: 'quiz', recommendedSize: '1920 × 1080' },
  { view: 'mining', group: 'games', scope: 'mining', recommendedSize: '1920 × 1080' },
  { view: 'datahack', group: 'games', scope: 'datahack', recommendedSize: '1920 × 1080' },
];

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]', '::1']);

/** Ensures an overlay URL strictly points to local loopback HTTP. */
export function isLoopbackOverlayUrl(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    return parsed.protocol === 'http:' && LOOPBACK_HOSTS.has(parsed.hostname);
  } catch {
    return false;
  }
}

/**
 * Appends safe OBS query parameters while preserving the backend-issued scope
 * `token` and loopback origin untouched.
 *
 * View-scoped parameters:
 * - `?mode=2d`: only on 3D-capable views (`race`, `coin`).
 * - `?volume=0..100`: only on `alerts` when different from the 40 % default.
 * - `?demo=1` (plus `?sound=1` on `alerts` and `?track=&laps=&music=` on `race`):
 *   strictly when `demoPreview` is enabled so live Race URLs always obey Rust.
 */
export function buildObsSourceUrl(
  baseUrl: string,
  options: ObsUrlOptions,
  explicitView?: OverlayView,
): string {
  try {
    const parsed = new URL(baseUrl);
    const pathView = parsed.pathname.replace(/^\/overlay\//, '').replace(/\/$/, '');
    const view = explicitView ?? pathView;

    if (options.transparent) parsed.searchParams.set('transparent', '1');
    else parsed.searchParams.delete('transparent');

    if (options.layout !== 'auto') parsed.searchParams.set('layout', options.layout);
    else parsed.searchParams.delete('layout');

    if (options.motion === 'reduced') parsed.searchParams.set('motion', 'reduced');
    else parsed.searchParams.delete('motion');

    if (options.lang === 'en') parsed.searchParams.set('lang', 'en');
    else parsed.searchParams.delete('lang');

    if ((view === 'race' || view === 'coin') && options.renderMode === '2d') {
      parsed.searchParams.set('mode', '2d');
    } else {
      parsed.searchParams.delete('mode');
    }

    if (view === 'hangar' && options.hangarArt === 'pixel') {
      parsed.searchParams.set('art', 'pixel');
    } else {
      parsed.searchParams.delete('art');
    }

    if (view === 'alerts' && typeof options.alertVolume === 'number') {
      const vol = Math.max(0, Math.min(100, Math.round(options.alertVolume)));
      if (vol !== DEFAULT_OBS_ALERT_VOLUME) parsed.searchParams.set('volume', String(vol));
      else parsed.searchParams.delete('volume');
    } else {
      parsed.searchParams.delete('volume');
    }

    if (options.demoPreview) {
      parsed.searchParams.set('demo', '1');
      if (view === 'alerts' && options.demoAlertSound) {
        parsed.searchParams.set('sound', '1');
      } else {
        parsed.searchParams.delete('sound');
      }

      if (view === 'race') {
        const track =
          options.demoRaceTrack &&
          (RACE_TRACK_IDS as readonly string[]).includes(options.demoRaceTrack)
            ? options.demoRaceTrack
            : null;
        if (track) parsed.searchParams.set('track', track);
        else parsed.searchParams.delete('track');

        if (track && isClosedRaceTrack(track) && typeof options.demoRaceLaps === 'number') {
          const laps = Math.max(
            RACE_MIN_LAPS,
            Math.min(RACE_MAX_LAPS, Math.floor(options.demoRaceLaps)),
          );
          parsed.searchParams.set('laps', String(laps));
        } else {
          parsed.searchParams.delete('laps');
        }

        if (
          options.demoRaceMusic &&
          options.demoRaceMusic !== 'auto' &&
          (RACE_MUSIC_TRACK_IDS as readonly string[]).includes(options.demoRaceMusic)
        ) {
          parsed.searchParams.set('music', options.demoRaceMusic);
        } else {
          parsed.searchParams.delete('music');
        }
      } else {
        parsed.searchParams.delete('track');
        parsed.searchParams.delete('laps');
        parsed.searchParams.delete('music');
      }
    } else {
      parsed.searchParams.delete('demo');
      parsed.searchParams.delete('sound');
      parsed.searchParams.delete('track');
      parsed.searchParams.delete('laps');
      parsed.searchParams.delete('music');
    }

    return parsed.toString();
  } catch {
    return baseUrl;
  }
}

/**
 * Redacts the `token` query parameter so OBS source keys are never exposed in
 * clear text on screen during a stream or screen share (ADR-0023 §8).
 */
export function maskOverlayUrl(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.searchParams.has('token')) {
      parsed.searchParams.set('token', '••••••••');
    }
    return decodeURIComponent(parsed.toString());
  } catch {
    return rawUrl.replace(/([?&]token=)[^&]*/i, '$1••••••••');
  }
}

export function mapOverlayErrorKey(err: IpcError): string {
  const details =
    err.details && typeof err.details === 'object'
      ? (err.details as Record<string, unknown>)
      : null;
  if (details?.overlay === 'CONFIRMATION_REQUIRED') {
    return 'obs.errors.confirmationRequired';
  }
  if (err.code === 'INTERNAL') {
    return 'obs.errors.unavailable';
  }
  return 'obs.errors.generic';
}

export interface ObsLinkSummary {
  led: OverlayLedStatus;
  badge: OverlayLedStatus;
  stateKey: string;
  hintKey: string;
  hintParams?: Record<string, string>;
}

export interface ObsRejectionSummary {
  views: string[];
  totalCount: number;
  hasKeyError: boolean;
}

/** Summarizes rejected OBS sources (`SQP-077`) without exposing any secret/key. */
export function summarizeObsRejections(
  rejectedSources?: readonly OverlayRejection[] | null,
): ObsRejectionSummary {
  if (!rejectedSources || rejectedSources.length === 0) {
    return { views: [], totalCount: 0, hasKeyError: false };
  }
  const views = rejectedSources.map((r) => r.view);
  const totalCount = rejectedSources.reduce((sum, r) => sum + r.count, 0);
  const hasKeyError = rejectedSources.some(
    (r) =>
      r.status === 401 || r.reason === 'wrong_or_missing_key' || r.reason === 'key_wrong_scope',
  );
  return { views, totalCount, hasKeyError };
}

/** Derives Home COMMS-01 OBS link telemetry from authoritative `overlay_get_status`. */
export function summarizeObsLink(
  status: OverlayStatus | null,
  loadError: IpcError | null,
): ObsLinkSummary {
  if (loadError) {
    return {
      led: 'error',
      badge: 'error',
      stateKey: 'home.dataUnavailable',
      hintKey: 'obs.summary.loadError',
    };
  }
  if (!status) {
    return {
      led: 'standby',
      badge: 'standby',
      stateKey: 'obs.summary.checking',
      hintKey: 'obs.summary.checkingHint',
    };
  }
  const endpoint = `127.0.0.1:${status.port}`;
  if (status.running) {
    const rejections = summarizeObsRejections(status.rejectedSources);
    if (rejections.views.length > 0) {
      return {
        led: 'standby',
        badge: 'standby',
        stateKey: 'obs.summary.keyRejected',
        hintKey: 'obs.summary.keyRejectedHint',
        hintParams: {
          views: rejections.views.join(', '),
          count: String(rejections.totalCount),
        },
      };
    }
    return {
      led: 'online',
      badge: 'online',
      stateKey: 'obs.summary.running',
      hintKey: 'obs.summary.runningHint',
      hintParams: { endpoint, count: String(status.urls.length) },
    };
  }
  return {
    led: 'error',
    badge: 'error',
    stateKey: 'obs.summary.stopped',
    hintKey: 'obs.summary.stoppedHint',
    hintParams: { endpoint },
  };
}

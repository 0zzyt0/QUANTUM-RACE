import type { IpcError, OverlayStatus, OverlayView } from '../ipc';

export type OverlayLedStatus = 'online' | 'offline' | 'standby' | 'error';

export type ObsLayoutPreset = 'auto' | 'landscape' | 'portrait';
export type ObsMotionPreset = 'auto' | 'reduced';
export type ObsLangPreset = 'es' | 'en';

export interface ObsUrlOptions {
  transparent: boolean;
  layout: ObsLayoutPreset;
  motion: ObsMotionPreset;
  lang: ObsLangPreset;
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
  { view: 'banner', group: 'core', scope: 'banner', recommendedSize: '820 × 320' },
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
 * Appends safe OBS query parameters (`transparent`, `layout`, `motion`, `lang`)
 * while preserving the backend-issued scope `token` and loopback origin untouched.
 */
export function buildObsSourceUrl(baseUrl: string, options: ObsUrlOptions): string {
  try {
    const parsed = new URL(baseUrl);
    if (options.transparent) parsed.searchParams.set('transparent', '1');
    else parsed.searchParams.delete('transparent');

    if (options.layout !== 'auto') parsed.searchParams.set('layout', options.layout);
    else parsed.searchParams.delete('layout');

    if (options.motion === 'reduced') parsed.searchParams.set('motion', 'reduced');
    else parsed.searchParams.delete('motion');

    if (options.lang === 'en') parsed.searchParams.set('lang', 'en');
    else parsed.searchParams.delete('lang');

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

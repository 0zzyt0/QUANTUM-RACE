import { ALL_HUD_PARTS, type HudLayout, type HudPart } from '@quantum-race/ui';
import type { Quality } from '@quantum-race/race-renderer';

export const VIEWS = [
  'race',
  'standings',
  'countdown',
  'winner',
  'alerts',
  'prize',
  'coin',
  'banner',
  'quiz',
  'leaderboard',
  'subalerts',
] as const;
export type View = (typeof VIEWS)[number];

export interface OverlayParams {
  view: View | null;
  token: string;
  lang: 'es' | 'en';
  layout: HudLayout | 'auto';
  transparent: boolean;
  quality: Quality | 'auto';
  fps: number;
  scale: number;
  hudScale: number;
  hud: readonly HudPart[];
  labels: boolean;
  /** Coin source (QR-042): `reduced` keeps the timing without rotation. */
  motion: 'auto' | 'reduced' | 'full';
  /** Banner source (QR-043): render even when hidden, no countdown (PNG export). */
  exportMode: boolean;
  /** Banner: overlay card (default) or full-frame poster (PNG export). */
  variant: 'overlay' | 'poster';
  /** Leaderboard (QR-054): pin one board (else they rotate) and seconds per board. */
  board: string | null;
  rotate: number;
}

const num = (v: string | null, def: number, min: number, max: number) => {
  const n = Number(v);
  return v !== null && Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : def;
};

/** Parse the browser-source URL. Unknown values fall back to safe defaults. */
export function readParams(loc: Location): OverlayParams {
  const q = new URLSearchParams(loc.search);
  const view = loc.pathname.replace(/^\/overlay\//, '').replace(/\/$/, '');
  const hudParam = q.get('hud');
  const hud =
    hudParam === null
      ? ALL_HUD_PARTS
      : hudParam === 'none'
        ? []
        : hudParam
            .split(',')
            .filter((p): p is HudPart => (ALL_HUD_PARTS as readonly string[]).includes(p));
  const quality = q.get('quality');
  const layout = q.get('layout');
  return {
    view: (VIEWS as readonly string[]).includes(view) ? (view as View) : null,
    token: q.get('token') ?? '',
    lang: q.get('lang') === 'en' ? 'en' : 'es',
    layout: layout === 'portrait' || layout === 'landscape' ? layout : 'auto',
    transparent: q.get('transparent') === '1',
    quality: quality === 'low' || quality === 'medium' || quality === 'high' ? quality : 'auto',
    fps: num(q.get('fps'), 60, 15, 144),
    scale: num(q.get('scale'), 1, 0.5, 1),
    hudScale: num(q.get('hudScale'), 1, 0.5, 3),
    hud,
    labels: q.get('labels') !== '0',
    motion:
      q.get('motion') === 'reduced' ? 'reduced' : q.get('motion') === 'full' ? 'full' : 'auto',
    exportMode: q.get('export') === '1',
    variant: q.get('variant') === 'poster' ? 'poster' : 'overlay',
    board: q.get('board'),
    rotate: num(q.get('rotate'), 12, 5, 120),
  };
}

import { SUIT_OVERLAY_VIEWS, type SuitOverlayView } from './protocol';

export type OverlayQuality = 'high' | 'medium' | 'low';
export type OverlayLayout = 'landscape' | 'portrait' | 'auto';
export type OverlayMotion = 'auto' | 'reduced' | 'full';
export type AlertVisualStyle = 'cyber-deck' | 'quantum-surge' | 'minimal-hud';
export type OverlayRenderMode = '3d' | '2d';

export interface SuitOverlayParams {
  view: SuitOverlayView | null;
  token: string;
  lang: 'es' | 'en';
  layout: OverlayLayout;
  transparent: boolean;
  quality: OverlayQuality | 'auto';
  fps: number;
  scale: number;
  motion: OverlayMotion;
  style: AlertVisualStyle;
  /** Render mode for 3D-capable overlays (`coin` defaults to `'3d'`, `?mode=2d` selects lightweight 2D fallback). */
  mode: OverlayRenderMode;
  /** Offline preview mode (`?demo=1`) for local visual verification without backend WS. */
  demo: boolean;
  /** Alert sound volume, 0–100 (`?volume=`, default 40); 0 mutes (SQP-036). */
  volume: number;
  /** `?sound=1`: the `demo=1` preview plays its sounds too (silent otherwise). */
  sound: boolean;
}

/** Prudent by default: alerts sit under the stream's own audio. */
export const DEFAULT_ALERT_VOLUME = 40;

function clampNum(raw: string | null, fallback: number, min: number, max: number): number {
  if (raw === null || raw.trim() === '') return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function isView(v: string): v is SuitOverlayView {
  return (SUIT_OVERLAY_VIEWS as readonly string[]).includes(v);
}

/** Parse OBS browser-source URL (`/overlay/<view>?token=...`). Unknown params fall back safely. */
export function readOverlayParams(loc: { pathname: string; search: string }): SuitOverlayParams {
  const q = new URLSearchParams(loc.search);
  const pathView = loc.pathname.replace(/^\/overlay\//, '').replace(/\/$/, '');
  const rawView = pathView || (q.get('view') ?? '');
  const quality = q.get('quality');
  const layout = q.get('layout');
  const motion = q.get('motion');
  const style = q.get('style');

  return {
    view: isView(rawView) ? rawView : null,
    token: q.get('token') ?? '',
    lang: q.get('lang') === 'en' ? 'en' : 'es',
    layout: layout === 'portrait' || layout === 'landscape' ? layout : 'auto',
    transparent: q.get('transparent') === '1',
    quality: quality === 'low' || quality === 'medium' || quality === 'high' ? quality : 'auto',
    fps: clampNum(q.get('fps'), 60, 15, 144),
    scale: clampNum(q.get('scale'), 1, 0.5, 1),
    motion: motion === 'reduced' || motion === 'full' ? motion : 'auto',
    style: style === 'quantum-surge' || style === 'minimal-hud' ? style : 'cyber-deck',
    mode: q.get('mode') === '2d' ? '2d' : '3d',
    demo: q.get('demo') === '1',
    volume: Math.round(clampNum(q.get('volume'), DEFAULT_ALERT_VOLUME, 0, 100)),
    sound: q.get('sound') === '1',
  };
}

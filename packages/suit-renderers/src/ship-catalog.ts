/**
 * SQP-079 — Data-driven extensible ship catalog & SVG asset validator.
 *
 * Keeps the 10 current SUIT ships as `DEFAULT_SHIP_CATALOG` (zero invented
 * ships) while allowing future ships (e.g. Aaron's upcoming 10 new models)
 * to be registered purely by data (`id`, `name`, `role`, `chatCommand`,
 * `aliases`, `palette`, `svgAsset`, `pixelMatrix`) without rewriting any
 * overlay or Hangar component.
 */
import {
  SHIP_SPRITE_HEIGHT,
  SHIP_SPRITE_MATRICES,
  SHIP_SPRITE_WIDTH,
  VALID_SPRITE_TOKENS,
} from './ship-sprite-matrices';
import {
  DEFAULT_SUIT_SHIP,
  SUIT_SHIPS,
  isSuitShipId,
  type SuitShipId,
  type SuitShipPalette,
} from './ships';

export type HangarArtMode = 'svg' | 'vector' | 'pixel';

export type ShipSvgFallbackReason =
  'svg_missing' | 'svg_corrupt' | 'svg_unsafe_url' | 'svg_load_error';

export interface ShipSvgPathSpec {
  d: string;
  fill?: string;
  stroke?: string;
  strokeWidth?: number;
  opacity?: number;
}

export interface ShipSvgAsset {
  /** Safe relative or loopback `.svg` asset URL (or sanitized `data:image/svg+xml`). */
  url?: string;
  /** Declarative vector paths (`viewBox="-54 -28 106 56"`) so new ships need zero TSX code. */
  paths?: readonly ShipSvgPathSpec[];
  /** Optional engine glow anchors `[x, y]` for declarative SVG ships. */
  engines?: ReadonlyArray<readonly [number, number]>;
}

export interface ShipCatalogEntry {
  id: string;
  name: { es: string; en: string };
  role: { es: string; en: string };
  chatCommand: string;
  aliases: readonly string[];
  palette: SuitShipPalette;
  /** Built-in core vector renderer key (present on the 10 core ships). */
  builtinVectorId?: SuitShipId;
  /** Data-driven SVG asset (URL or declarative vector paths) for new/custom ships. */
  svgAsset?: ShipSvgAsset;
  /** Optional 24x16 pixel-art matrix; falls back to core sprite tinted by `palette` if omitted. */
  pixelMatrix?: readonly string[];
}

export type ResolvedShipSvg =
  | { kind: 'builtin'; shipId: SuitShipId }
  | { kind: 'url'; url: string }
  | {
      kind: 'paths';
      paths: readonly ShipSvgPathSpec[];
      engines: ReadonlyArray<readonly [number, number]>;
    }
  | { kind: 'fallback'; reason: ShipSvgFallbackReason };

const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '[::1]', '::1']);
const SAFE_SVG_PATH_D = /^[MmLlHhVvCcSsQqTtAaZz0-9.,+\-\s]+$/;
const UNSAFE_DATA_SVG_RE = /<script|javascript:|on[a-z]+\s*=|<foreignObject/i;

export function normalizeHangarArtMode(raw?: string | null): 'svg' | 'pixel' {
  if (!raw) return 'svg';
  const v = raw.trim().toLowerCase();
  if (v === 'pixel') return 'pixel';
  return 'svg';
}

/** Validates that a custom SVG URL is strictly relative, loopback HTTP, or safe inline SVG data. */
export function validateShipSvgUrl(
  rawUrl: string,
): { ok: true; url: string } | { ok: false; reason: 'svg_unsafe_url' | 'svg_corrupt' } {
  const trimmed = rawUrl.trim();
  if (!trimmed) {
    return { ok: false, reason: 'svg_corrupt' };
  }
  for (let i = 0; i < trimmed.length; i += 1) {
    const code = trimmed.charCodeAt(i);
    if (code < 0x20 || code === 0x7f) {
      return { ok: false, reason: 'svg_unsafe_url' };
    }
  }

  const lower = trimmed.toLowerCase();
  if (lower.startsWith('data:image/svg+xml')) {
    const commaIdx = trimmed.indexOf(',');
    if (commaIdx < 0) {
      return { ok: false, reason: 'svg_corrupt' };
    }
    const meta = lower.slice(0, commaIdx);
    const payload = trimmed.slice(commaIdx + 1);
    let decoded: string;
    try {
      decoded = meta.includes(';base64')
        ? globalThis.atob(payload.replace(/\s+/g, ''))
        : decodeURIComponent(payload);
    } catch {
      return { ok: false, reason: 'svg_corrupt' };
    }
    if (UNSAFE_DATA_SVG_RE.test(decoded)) {
      return { ok: false, reason: 'svg_unsafe_url' };
    }
    if (!decoded.includes('<svg')) {
      return { ok: false, reason: 'svg_corrupt' };
    }
    return { ok: true, url: trimmed };
  }

  if (
    lower.startsWith('javascript:') ||
    lower.startsWith('vbscript:') ||
    lower.startsWith('data:')
  ) {
    return { ok: false, reason: 'svg_unsafe_url' };
  }

  if (lower.startsWith('http://') || lower.startsWith('https://')) {
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol !== 'http:' || !LOOPBACK_HOSTS.has(parsed.hostname)) {
        return { ok: false, reason: 'svg_unsafe_url' };
      }
      if (parsed.pathname.includes('..') || !parsed.pathname.toLowerCase().endsWith('.svg')) {
        return { ok: false, reason: 'svg_corrupt' };
      }
      return { ok: true, url: trimmed };
    } catch {
      return { ok: false, reason: 'svg_corrupt' };
    }
  }

  // Relative asset path (e.g. `/ships/custom.svg` or `assets/ships/custom.svg`).
  if (trimmed.startsWith('//') || trimmed.includes('\\') || trimmed.includes('..')) {
    return { ok: false, reason: 'svg_unsafe_url' };
  }
  const pathOnly = trimmed.split(/[?#]/, 1)[0] ?? '';
  if (!pathOnly.toLowerCase().endsWith('.svg')) {
    return { ok: false, reason: 'svg_corrupt' };
  }
  return { ok: true, url: trimmed };
}

export function isValidPixelMatrix(matrix?: readonly string[]): matrix is readonly string[] {
  if (!matrix || matrix.length !== SHIP_SPRITE_HEIGHT) return false;
  for (const row of matrix) {
    if (row.length !== SHIP_SPRITE_WIDTH) return false;
    for (const ch of row) {
      if (!VALID_SPRITE_TOKENS.has(ch)) return false;
    }
  }
  return true;
}

/** Resolves a ship's SVG source or returns the concrete reason to fall back to Pixel Art. */
export function resolveShipSvgAsset(entry: ShipCatalogEntry): ResolvedShipSvg {
  if (entry.svgAsset?.url !== undefined) {
    const check = validateShipSvgUrl(entry.svgAsset.url);
    return check.ok ? { kind: 'url', url: check.url } : { kind: 'fallback', reason: check.reason };
  }
  if (entry.svgAsset?.paths !== undefined) {
    const paths = entry.svgAsset.paths;
    if (
      paths.length === 0 ||
      paths.some((p) => !p.d || !p.d.trim() || !SAFE_SVG_PATH_D.test(p.d))
    ) {
      return { kind: 'fallback', reason: 'svg_corrupt' };
    }
    return {
      kind: 'paths',
      paths,
      engines: entry.svgAsset.engines ?? [],
    };
  }
  if (entry.builtinVectorId && isSuitShipId(entry.builtinVectorId)) {
    return { kind: 'builtin', shipId: entry.builtinVectorId };
  }
  return { kind: 'fallback', reason: 'svg_missing' };
}

/** Core 20 ships mapped into the extensible catalog format. */
export const DEFAULT_SHIP_CATALOG: readonly ShipCatalogEntry[] = SUIT_SHIPS.map((spec) => ({
  ...spec,
  builtinVectorId: spec.id,
  pixelMatrix: SHIP_SPRITE_MATRICES[spec.id],
}));

/**
 * Builds a validated ship catalog combining the core fleet with any data-only
 * additions (for Aaron's upcoming 10 new ships). Duplicate or malformed entries
 * are skipped safely without crashing the Hangar overlay.
 */
export function createShipCatalog(
  extraShips: readonly ShipCatalogEntry[] = [],
  baseCatalog: readonly ShipCatalogEntry[] = DEFAULT_SHIP_CATALOG,
): readonly ShipCatalogEntry[] {
  const result: ShipCatalogEntry[] = [...baseCatalog];
  const seen = new Set(result.map((s) => s.id));
  for (const raw of extraShips) {
    const id = raw.id.trim().toLowerCase();
    if (!id || seen.has(id)) continue;
    if (!raw.name.es.trim() || !raw.name.en.trim() || !raw.chatCommand.trim()) continue;
    seen.add(id);
    result.push({
      ...raw,
      id,
      pixelMatrix: isValidPixelMatrix(raw.pixelMatrix)
        ? raw.pixelMatrix
        : SHIP_SPRITE_MATRICES[DEFAULT_SUIT_SHIP],
    });
  }
  return result;
}

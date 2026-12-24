import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_SHIP_CATALOG,
  DEFAULT_SUIT_SHIP,
  HANGAR_SHOWCASE_DURATION_MS,
  HangarShowcase,
  SHIP_SPRITE_HEIGHT,
  SHIP_SPRITE_MATRICES,
  SHIP_SPRITE_WIDTH,
  SUIT_SHIPS,
  SUIT_SHIP_IDS,
  SuitShipArt,
  SuitShipGraphic,
  SuitShipPixelArt,
  VALID_SPRITE_TOKENS,
  createShipCatalog,
  getHangarShowcaseFrame,
  getSuitShip,
  isSuitShipId,
  normalizeHangarArtMode,
  resolveShipSvgAsset,
  shipSpriteToPixelRects,
  shipSpriteToRgba,
  suitShipFromName,
  validateShipSvgUrl,
  type ShipArtFallbackEvent,
  type ShipCatalogEntry,
} from './index';

describe('SQP-011 10-ship original catalog (ADR-0023 §12)', () => {
  it('contains all 20 owner-approved models including the 10 new Star Citizen-inspired ships', () => {
    expect(SUIT_SHIP_IDS).toHaveLength(20);
    expect(SUIT_SHIPS).toHaveLength(20);
    expect(DEFAULT_SUIT_SHIP).toBe('falcon');
    expect(getSuitShip('comet').name.es).toBe('Cometa');
    expect(getSuitShip('specter').name.es).toBe('Espectro');
    expect(getSuitShip('kestrel').name.es).toBe('Cernícalo');
    expect(getSuitShip('bison').name.es).toBe('Bisonte');
    expect(getSuitShip('bastion').name.es).toBe('Bastión');
    expect(getSuitShip('pulsar').name.es).toBe('Púlsar');

    const seenAliases = new Set<string>();
    for (const ship of SUIT_SHIPS) {
      expect(isSuitShipId(ship.id)).toBe(true);
      expect(ship.name.es.trim().length).toBeGreaterThan(0);
      expect(ship.name.en.trim().length).toBeGreaterThan(0);
      expect(ship.role.es.trim().length).toBeGreaterThan(0);
      expect(ship.role.en.trim().length).toBeGreaterThan(0);
      expect(ship.palette.accent).toMatch(/^#[0-9a-f]{6}$/i);
      for (const alias of ship.aliases) {
        expect(seenAliases.has(alias), `duplicate alias ${alias}`).toBe(false);
        seenAliases.add(alias);
      }
    }
  });

  it('resolves accented Spanish and English ship names and rejects invalid input', () => {
    expect(suitShipFromName('Halcón')).toBe('falcon');
    expect(suitShipFromName('  COMETA ')).toBe('comet');
    expect(suitShipFromName('Espectro')).toBe('specter');
    expect(suitShipFromName('spectre')).toBe('specter');
    expect(suitShipFromName('Tridente')).toBe('trident');
    expect(suitShipFromName('Cernícalo')).toBe('kestrel');
    expect(suitShipFromName('Dragón')).toBe('dragon');
    expect(suitShipFromName('Púlsar')).toBe('pulsar');
    expect(suitShipFromName('Serafín')).toBe('seraph');
    expect(suitShipFromName('Bastión')).toBe('bastion');
    expect(suitShipFromName('unknown-ship')).toBeNull();
    expect(suitShipFromName('')).toBeNull();
    expect(suitShipFromName('a'.repeat(40))).toBeNull();
  });
});

describe('SQP-011 24x16 2.5D pixel-art sprite matrices and RGBA baker', () => {
  it('validates exact 24x16 geometry and palette tokens for every ship', () => {
    for (const id of SUIT_SHIP_IDS) {
      const rows = SHIP_SPRITE_MATRICES[id];
      expect(rows, `${id} row count`).toHaveLength(SHIP_SPRITE_HEIGHT);
      for (let y = 0; y < rows.length; y++) {
        const row = rows[y]!;
        expect(row.length, `${id} row ${y} width`).toBe(SHIP_SPRITE_WIDTH);
        for (const ch of row) {
          expect(VALID_SPRITE_TOKENS.has(ch), `${id} invalid token "${ch}"`).toBe(true);
        }
      }
    }
  });

  it('bakes 1536-byte RGBA textures and expands thruster pixels when turbo is active', () => {
    const expectedBytes = SHIP_SPRITE_WIDTH * SHIP_SPRITE_HEIGHT * 4;
    const countOpaque = (buf: Uint8ClampedArray) => {
      let n = 0;
      for (let i = 3; i < buf.length; i += 4) {
        if ((buf[i] ?? 0) > 0) n++;
      }
      return n;
    };

    for (const id of SUIT_SHIP_IDS) {
      const idle = shipSpriteToRgba(id, { turbo: false });
      const turbo = shipSpriteToRgba(id, { turbo: true });
      expect(idle.width).toBe(SHIP_SPRITE_WIDTH);
      expect(idle.height).toBe(SHIP_SPRITE_HEIGHT);
      expect(idle.data.byteLength).toBe(expectedBytes);
      expect(turbo.data.byteLength).toBe(expectedBytes);
      expect(countOpaque(idle.data), `${id} non-empty hull`).toBeGreaterThan(40);
      expect(countOpaque(turbo.data), `${id} turbo expansion`).toBeGreaterThan(
        countOpaque(idle.data),
      );

      const rects = shipSpriteToPixelRects(id, { turbo: true });
      expect(rects.length).toBeGreaterThan(10);
      for (const r of rects) {
        expect(r.x).toBeGreaterThanOrEqual(0);
        expect(r.x + r.w).toBeLessThanOrEqual(SHIP_SPRITE_WIDTH);
        expect(r.y).toBeGreaterThanOrEqual(0);
        expect(r.y + r.h).toBeLessThanOrEqual(SHIP_SPRITE_HEIGHT);
      }
    }
  });
});

describe('SQP-011 20-second Hangar showcase choreography and SSR renderers', () => {
  it('visits all 20 ships deterministically across the 40 s timeline', () => {
    const visited = new Set<string>();
    const slotMs = HANGAR_SHOWCASE_DURATION_MS / SUIT_SHIPS.length;

    for (let i = 0; i < SUIT_SHIPS.length; i++) {
      const enter = getHangarShowcaseFrame(i * slotMs + 100);
      const mid = getHangarShowcaseFrame(i * slotMs + slotMs * 0.5);
      const exit = getHangarShowcaseFrame(i * slotMs + slotMs * 0.9);

      expect(enter.phase).toBe('enter');
      expect(mid.phase).toBe('spotlight');
      expect(mid.offsetX).toBe(0);
      expect(exit.phase).toBe('exit');
      expect(exit.turbo).toBe(true);
      visited.add(mid.activeShip.id);
    }

    expect(visited.size).toBe(20);
    expect(getHangarShowcaseFrame(HANGAR_SHOWCASE_DURATION_MS).finished).toBe(true);
    expect(getHangarShowcaseFrame(-500).activeIndex).toBe(0);
  });

  it('renders SVG, pixel-art and HangarShowcase cleanly in normal and reduced-motion modes', () => {
    for (const id of SUIT_SHIP_IDS) {
      const svgHtml = renderToStaticMarkup(
        createElement(SuitShipGraphic, { shipId: id, turbo: true }),
      );
      const pxHtml = renderToStaticMarkup(
        createElement(SuitShipPixelArt, { shipId: id, turbo: true }),
      );
      expect(svgHtml).toContain(`data-ship="${id}"`);
      expect(pxHtml).toContain('shape-rendering="crispEdges"');
    }

    // Spotlight on Cometa (index 8 -> 16,000–18,000 ms across 40 s / 20 ships)
    const liveHtml = renderToStaticMarkup(
      createElement(HangarShowcase, { elapsedMs: 17_000, locale: 'es', artMode: 'pixel' }),
    );
    expect(liveHtml).toContain('Cometa');
    expect(liveHtml).toContain('!nave cometa');
    expect(liveHtml).toContain('09 / 20');

    // Reduced-motion static grid renders all 20 models at once
    const staticHtml = renderToStaticMarkup(
      createElement(HangarShowcase, {
        elapsedMs: 0,
        locale: 'en',
        artMode: 'vector',
        reducedMotion: true,
      }),
    );
    expect(staticHtml).toContain('Comet');
    expect(staticHtml).toContain('Specter');
    expect(staticHtml).toContain('Albatross');
    expect(staticHtml).toContain('Bastion');
    expect(staticHtml).toContain('suit-hangar-static-grid');
  });
});

describe('SQP-079 Hangar SVG default, Pixel Art fallback & data-driven extensible catalog', () => {
  it('defaults HangarShowcase to SVG for all 20 ships and keeps the 20-ship catalog intact', () => {
    expect(DEFAULT_SHIP_CATALOG).toHaveLength(20);
    expect(normalizeHangarArtMode(undefined)).toBe('svg');
    expect(normalizeHangarArtMode('svg')).toBe('svg');
    expect(normalizeHangarArtMode('vector')).toBe('svg');
    expect(normalizeHangarArtMode('pixel')).toBe('pixel');
    expect(normalizeHangarArtMode('invalid')).toBe('svg');

    // Default artMode (omitted) renders SVG vector artwork, not pixel art
    const defaultHtml = renderToStaticMarkup(
      createElement(HangarShowcase, { elapsedMs: 1_000, locale: 'es' }),
    );
    expect(defaultHtml).toContain('data-art-mode="svg"');
    expect(defaultHtml).toContain('data-ship="falcon"');
    expect(defaultHtml).not.toContain('data-art-fallback-reason');

    // Reduced-motion default renders all 20 ships in SVG mode
    const staticDefaultHtml = renderToStaticMarkup(
      createElement(HangarShowcase, { elapsedMs: 0, locale: 'es', reducedMotion: true }),
    );
    expect(staticDefaultHtml.match(/data-art-mode="svg"/g)).toHaveLength(20);
  });

  it('validates SVG URLs safely and falls back to Pixel Art with concrete reason on missing/corrupt/unsafe SVG', () => {
    expect(validateShipSvgUrl('/ships/custom.svg')).toEqual({
      ok: true,
      url: '/ships/custom.svg',
    });
    expect(validateShipSvgUrl('http://127.0.0.1:8787/media/ship01.svg')).toEqual({
      ok: true,
      url: 'http://127.0.0.1:8787/media/ship01.svg',
    });
    expect(validateShipSvgUrl('javascript:alert(1)')).toEqual({
      ok: false,
      reason: 'svg_unsafe_url',
    });
    expect(validateShipSvgUrl('https://evil.example/ship.svg')).toEqual({
      ok: false,
      reason: 'svg_unsafe_url',
    });
    expect(validateShipSvgUrl('/ships/../secret.svg')).toEqual({
      ok: false,
      reason: 'svg_unsafe_url',
    });
    expect(validateShipSvgUrl('/ships/not-svg.png')).toEqual({
      ok: false,
      reason: 'svg_corrupt',
    });
    expect(validateShipSvgUrl('data:image/svg+xml,<svg><script>alert(1)</script></svg>')).toEqual({
      ok: false,
      reason: 'svg_unsafe_url',
    });
    const unsafeB64 = globalThis.btoa('<svg><script>alert(1)</script></svg>');
    expect(validateShipSvgUrl(`data:image/svg+xml;base64,${unsafeB64}`)).toEqual({
      ok: false,
      reason: 'svg_unsafe_url',
    });
    const validB64 = globalThis.btoa('<svg viewBox="0 0 10 10"><path d="M0 0L10 10"/></svg>');
    expect(validateShipSvgUrl(`data:image/svg+xml;base64,${validB64}`)).toEqual({
      ok: true,
      url: `data:image/svg+xml;base64,${validB64}`,
    });
    expect(validateShipSvgUrl('data:image/svg+xml;base64,!!!not-base64!!!')).toEqual({
      ok: false,
      reason: 'svg_corrupt',
    });

    const baseExtra: ShipCatalogEntry = {
      id: 'aurora-test',
      name: { es: 'Aurora Test', en: 'Aurora Test' },
      role: { es: 'Prototipo', en: 'Prototype' },
      chatCommand: '!nave aurora-test',
      aliases: ['aurora-test'],
      palette: {
        accent: '#38bdf8',
        accentLight: '#bae6fd',
        accentDark: '#0369a1',
        engine: '#7dd3fc',
      },
      pixelMatrix: SHIP_SPRITE_MATRICES.falcon,
    };

    const cases: readonly { ship: ShipCatalogEntry; expectedReason: string }[] = [
      { ship: { ...baseExtra, svgAsset: undefined }, expectedReason: 'svg_missing' },
      {
        ship: { ...baseExtra, svgAsset: { paths: [] } },
        expectedReason: 'svg_corrupt',
      },
      {
        ship: {
          ...baseExtra,
          svgAsset: { paths: [{ d: 'M0,0 <script>alert(1)</script>' }] },
        },
        expectedReason: 'svg_corrupt',
      },
      {
        ship: { ...baseExtra, svgAsset: { url: 'https://evil.example/ship.svg' } },
        expectedReason: 'svg_unsafe_url',
      },
    ];

    const warnSpy = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      for (const tc of cases) {
        const events: ShipArtFallbackEvent[] = [];
        expect(resolveShipSvgAsset(tc.ship)).toEqual({
          kind: 'fallback',
          reason: tc.expectedReason,
        });

        const html = renderToStaticMarkup(
          createElement(SuitShipArt, {
            ship: tc.ship,
            artMode: 'svg',
            onFallback: (ev) => events.push(ev),
          }),
        );
        // Never blank: falls back cleanly to Pixel Art with concrete reason
        expect(html).toContain('data-art-mode="pixel"');
        expect(html).toContain(`data-art-fallback-reason="${tc.expectedReason}"`);
        expect(html).toContain('shape-rendering="crispEdges"');
        expect(events).toEqual([{ shipId: 'aurora-test', reason: tc.expectedReason }]);
      }
      expect(warnSpy).toHaveBeenCalledTimes(cases.length);
    } finally {
      warnSpy.mockRestore();
    }
  });

  it('renders an 11th data-only ship in HangarShowcase without touching overlay code', () => {
    const newShip: ShipCatalogEntry = {
      id: 'gladius-data',
      name: { es: 'Gladius Datos', en: 'Data Gladius' },
      role: { es: 'Caza ligero', en: 'Light Fighter' },
      chatCommand: '!nave gladius-data',
      aliases: ['gladius-data'],
      palette: {
        accent: '#f97316',
        accentLight: '#fed7aa',
        accentDark: '#9a3412',
        engine: '#fdba74',
      },
      svgAsset: {
        paths: [
          { d: 'M-30,0 L28,-8 L38,0 L28,8 Z', fill: '#f97316' },
          { d: 'M-10,-14 L12,-5 L-6,-4 Z', fill: '#9a3412' },
          { d: 'M-10,14 L12,5 L-6,4 Z', fill: '#9a3412' },
        ],
        engines: [[-30, 0]],
      },
      pixelMatrix: SHIP_SPRITE_MATRICES.falcon,
    };

    const extended = createShipCatalog([newShip]);
    expect(extended).toHaveLength(21);

    // Last slot (index 20 of 21) spotlights the data-only ship in SVG mode
    const slotMs = HANGAR_SHOWCASE_DURATION_MS / extended.length;
    const lastSlotMidMs = 20 * slotMs + slotMs * 0.5;
    const frame = getHangarShowcaseFrame(lastSlotMidMs, HANGAR_SHOWCASE_DURATION_MS, extended);
    expect(frame.activeIndex).toBe(20);
    expect(frame.totalShips).toBe(21);
    expect(frame.activeShip.id).toBe('gladius-data');

    const html = renderToStaticMarkup(
      createElement(HangarShowcase, {
        elapsedMs: lastSlotMidMs,
        locale: 'es',
        ships: extended,
      }),
    );
    expect(html).toContain('Gladius Datos');
    expect(html).toContain('!nave gladius-data');
    expect(html).toContain('21 / 21');
    expect(html).toContain('data-art-mode="svg"');
    expect(html).toContain('data-ship="gladius-data"');
    expect(html).not.toContain('data-art-fallback-reason');
  });
});

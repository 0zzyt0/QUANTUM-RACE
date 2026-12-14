import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SUIT_SHIP,
  HANGAR_SHOWCASE_DURATION_MS,
  HangarShowcase,
  SHIP_SPRITE_HEIGHT,
  SHIP_SPRITE_MATRICES,
  SHIP_SPRITE_WIDTH,
  SUIT_SHIPS,
  SUIT_SHIP_IDS,
  SuitShipGraphic,
  SuitShipPixelArt,
  VALID_SPRITE_TOKENS,
  getHangarShowcaseFrame,
  getSuitShip,
  isSuitShipId,
  shipSpriteToPixelRects,
  shipSpriteToRgba,
  suitShipFromName,
} from './index';

describe('SQP-011 10-ship original catalog (ADR-0023 §12)', () => {
  it('contains all 10 owner-approved models including Cometa and Espectro', () => {
    expect(SUIT_SHIP_IDS).toHaveLength(10);
    expect(SUIT_SHIPS).toHaveLength(10);
    expect(DEFAULT_SUIT_SHIP).toBe('falcon');
    expect(getSuitShip('comet').name.es).toBe('Cometa');
    expect(getSuitShip('specter').name.es).toBe('Espectro');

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
  it('visits all 10 ships deterministically across the 20 s timeline', () => {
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

    expect(visited.size).toBe(10);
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

    // Spotlight on Cometa (index 8 -> 16,000–18,000 ms)
    const liveHtml = renderToStaticMarkup(
      createElement(HangarShowcase, { elapsedMs: 17_000, locale: 'es', artMode: 'pixel' }),
    );
    expect(liveHtml).toContain('Cometa');
    expect(liveHtml).toContain('!nave cometa');
    expect(liveHtml).toContain('09 / 10');

    // Reduced-motion static grid renders all 10 models at once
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
    expect(staticHtml).toContain('suit-hangar-static-grid');
  });
});

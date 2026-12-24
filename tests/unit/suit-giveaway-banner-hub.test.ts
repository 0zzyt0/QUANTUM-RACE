import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  LIVE_BANNER_BOUNDS,
  LIVE_BANNER_FORMATS,
  LIVE_BANNER_TONES,
  createDefaultLiveBannerConfig,
  mapBannerImageErrorKey,
  syncBannerFromGiveaway,
  validateLiveBannerConfig,
} from '../../apps/suit-desktop/src/components/giveawayBannerModels';
import { isSafeBannerMediaPath, resolveBannerMediaSrc } from '../../apps/suit-overlay/src/protocol';
import { NAV } from '../../apps/suit-desktop/src/nav';

const ROOT = resolve(process.cwd());

describe('SQP-068 SORTEO Dock tab & Live Holographic OBS Banner Editor', () => {
  it('registers the dedicated giveaway tab in the bottom Dock navigation', () => {
    const routes = NAV.flat().map((item) => item.route);
    expect(routes).toContain('giveaway');
    expect(routes.indexOf('giveaway')).toBeGreaterThan(routes.indexOf('datahack'));
    expect(routes.indexOf('giveaway')).toBeLessThan(routes.indexOf('obs'));
  });

  it('validates and sanitizes all 4 formats, transparent background, and hologram flag', () => {
    expect(LIVE_BANNER_FORMATS).toEqual(['bar', 'card', 'hero', 'ticker']);
    expect(LIVE_BANNER_TONES).toEqual(['cyan', 'amber', 'violet', 'emerald']);

    const base = createDefaultLiveBannerConfig({
      tag: 'SORTEO',
      title: 'Sorteo Flota Quantum',
      prizeLabel: 'Aegis Gladius',
      subtitle: 'Participa ahora',
      entryCommand: '!registrar',
    });

    const sanitized = validateLiveBannerConfig({
      ...base,
      format: 'hero',
      tone: 'violet',
      transparentBg: true,
      hologram: true,
      tag: '  HOLO\nEVENTO  ',
      title: 'Gran\tSorteo\r\nEstelar',
    });

    expect(sanitized).toEqual({
      ok: true,
      config: {
        ...base,
        format: 'hero',
        tone: 'violet',
        transparentBg: true,
        hologram: true,
        tag: 'HOLO EVENTO',
        title: 'Gran Sorteo Estelar',
      },
    });

    expect(validateLiveBannerConfig({ ...base, title: '   ' })).toMatchObject({
      ok: false,
      field: 'title',
      reason: 'required',
    });

    expect(
      validateLiveBannerConfig({
        ...base,
        prizeLabel: 'P'.repeat(LIVE_BANNER_BOUNDS.prizeLabelMaxLen + 1),
      }),
    ).toMatchObject({ ok: false, field: 'prizeLabel', reason: 'tooLong' });
  });

  it('syncs banner fields from an active giveaway while keeping format, transparency, and hologram', () => {
    const current = createDefaultLiveBannerConfig({
      tag: 'OLD',
      title: 'Old',
      prizeLabel: 'Old prize',
      subtitle: 'Keep subtitle',
      entryCommand: '!registrar',
    });
    current.format = 'ticker';
    current.transparentBg = true;
    current.hologram = true;

    const synced = syncBannerFromGiveaway(
      current,
      {
        id: 'g-1',
        name: 'Sorteo Mensual Noviembre',
        state: 'open',
        isPublic: false,
        prizeLabel: 'RSI Zeus Mk II',
        opensAtMs: 1_000,
        closesAtMs: 1_800_000_000_000,
        participantCount: 12,
        totalWeight: 48,
        entryCommand: '!registrar',
        winnerDisplayName: null,
        winnerWeight: null,
        excludedCount: null,
        cancelReason: null,
        entrants: [],
      },
      { publicTag: 'PÚBLICO', monthlyTag: 'MENSUAL · TICKETS' },
    );

    expect(synced.format).toBe('ticker');
    expect(synced.transparentBg).toBe(true);
    expect(synced.hologram).toBe(true);
    expect(synced.tag).toBe('MENSUAL · TICKETS');
    expect(synced.title).toBe('Sorteo Mensual Noviembre');
    expect(synced.prizeLabel).toBe('RSI Zeus Mk II');
    expect(synced.entryCommand).toBe('!registrar N');
    expect(synced.closesAtMs).toBe(1_800_000_000_000);
  });

  it('keeps BannerOverlay free of external URLs and Math.random', () => {
    const src = readFileSync(
      resolve(ROOT, 'apps/suit-overlay/src/views/BannerOverlay.tsx'),
      'utf8',
    );
    const css = readFileSync(resolve(ROOT, 'apps/suit-overlay/src/styles-banner-holo.css'), 'utf8');
    expect(src).not.toMatch(/https?:\/\//i);
    expect(src).not.toMatch(/Math\.random/);
    expect(src).toContain('resolveBannerMediaSrc');
    expect(src).toContain('GiveawayBannerCanvas');
    expect(css).not.toMatch(/https?:\/\//i);
  });

  it('validates SQP-081 managed banner image IDs, error mapping, and key-gated overlay URLs', () => {
    const validPrize = `${'a'.repeat(64)}.png`;
    const validLogo = `${'b'.repeat(64)}.webp`;
    const base = createDefaultLiveBannerConfig({
      tag: 'SORTEO',
      title: 'Sorteo Flota Quantum',
      prizeLabel: 'Aegis Gladius',
      subtitle: 'Participa ahora',
      entryCommand: '!registrar',
    });

    const ok = validateLiveBannerConfig({
      ...base,
      prizeImage: validPrize,
      logoImage: validLogo,
      prizeValue: '90 USD',
    });
    expect(ok.ok).toBe(true);
    if (ok.ok) {
      expect(ok.config.prizeImage).toBe(validPrize);
      expect(ok.config.logoImage).toBe(validLogo);
      expect(ok.config.prizeValue).toBe('90 USD');
    }

    // Invalid/traversal image IDs are stripped safely.
    const stripped = validateLiveBannerConfig({
      ...base,
      prizeImage: '../secret.png',
      logoImage: 'https://evil.example/logo.png',
    });
    expect(stripped.ok).toBe(true);
    if (stripped.ok) {
      expect(stripped.config.prizeImage).toBeNull();
      expect(stripped.config.logoImage).toBeNull();
    }

    expect(
      mapBannerImageErrorKey({
        code: 'INVALID_ARGUMENT',
        message: 'rejected',
        details: { bannerImage: 'TOO_LARGE' },
      }),
    ).toBe('giveawayHub.banner.errors.imageTooLarge');
    expect(
      mapBannerImageErrorKey({
        code: 'INVALID_ARGUMENT',
        message: 'rejected',
        details: { bannerImage: 'UNSUPPORTED_FORMAT' },
      }),
    ).toBe('giveawayHub.banner.errors.imageFormat');
    expect(
      mapBannerImageErrorKey({
        code: 'INVALID_ARGUMENT',
        message: 'rejected',
        details: { bannerImage: 'INVALID_DIMENSIONS' },
      }),
    ).toBe('giveawayHub.banner.errors.imageDimensions');

    const safePath = `/banner-media/${validPrize}`;
    expect(isSafeBannerMediaPath(safePath)).toBe(true);
    expect(isSafeBannerMediaPath('/banner-media/../secret.png')).toBe(false);
    expect(isSafeBannerMediaPath(`/banner-media/${'a'.repeat(64)}.svg`)).toBe(false);
    expect(resolveBannerMediaSrc(safePath, 'BANNER_KEY_123')).toBe(
      `${safePath}?token=BANNER_KEY_123`,
    );
    expect(resolveBannerMediaSrc(safePath, '')).toBeNull();
    expect(resolveBannerMediaSrc('https://evil.example/img.png', 'BANNER_KEY_123')).toBeNull();
  });
});

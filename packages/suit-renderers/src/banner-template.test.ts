import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  BANNER_ELEMENT_KEYS,
  BANNER_PRESETS,
  DEFAULT_BANNER_TEMPLATE,
  GiveawayBannerCanvas,
  applyBannerPreset,
  bannerFontStack,
  formatBannerCountdown,
  isBannerImageId,
  normalizeBannerTemplate,
} from './index';

describe('SQP-081 v1-parity BannerTemplate schema, 7 presets, and 1920x1080 canvas', () => {
  it('supports all 7 v1 presets while preserving headline and 13 element toggles', () => {
    expect(BANNER_PRESETS).toHaveLength(7);
    expect(BANNER_ELEMENT_KEYS).toHaveLength(13);

    const customBase = normalizeBannerTemplate({
      headline: 'Titular propio',
      showValue: true,
      showBranding: false,
    });
    for (const preset of BANNER_PRESETS) {
      const next = applyBannerPreset(customBase, preset);
      expect(next.headline).toBe('Titular propio');
      expect(next.showValue).toBe(true);
      expect(next.showBranding).toBe(false);
      expect(next.accent).toMatch(/^#[0-9A-F]{6}$/);
    }
  });

  it('normalizes out-of-range values, sanitizes customFont, and validates managed image IDs', () => {
    const normalized = normalizeBannerTemplate({
      titleSize: 999,
      letterSpacing: -99,
      outline: 99,
      imageZoom: 12,
      brightness: 10,
      contrast: 999,
      accent: 'javascript:alert(1)',
      customFont: 'Arial; url(https://evil.example)',
    });
    expect(normalized.titleSize).toBe(140);
    expect(normalized.letterSpacing).toBe(-2);
    expect(normalized.outline).toBe(6);
    expect(normalized.imageZoom).toBe(3);
    expect(normalized.brightness).toBe(50);
    expect(normalized.contrast).toBe(150);
    expect(normalized.accent).toBe(DEFAULT_BANNER_TEMPLATE.accent);
    expect(normalized.customFont).toBe('Arial urlhttpsevilexample');
    expect(bannerFontStack({ font: 'orbitron', customFont: 'Impact' })).toContain('"Impact"');

    const goodId = `${'a'.repeat(64)}.png`;
    expect(isBannerImageId(goodId)).toBe(true);
    expect(isBannerImageId(`${'0'.repeat(64)}.webp`)).toBe(true);
    expect(isBannerImageId(`${'f'.repeat(64)}.jpg`)).toBe(true);
    expect(isBannerImageId(`${'a'.repeat(64)}.svg`)).toBe(false);
    expect(isBannerImageId('../secret.png')).toBe(false);
    expect(isBannerImageId('short.png')).toBe(false);
    expect(formatBannerCountdown(90_061_000)).toBe('1 d 01:01:01');
  });

  it('renders GiveawayBannerCanvas cleanly with and without prize/logo images across modes', () => {
    const withImages = renderToStaticMarkup(
      createElement(GiveawayBannerCanvas, {
        locale: 'es',
        tag: 'SORTEO MENSUAL',
        title: 'Sorteo Flota Quantum',
        prizeLabel: 'Aegis Gladius',
        prizeValue: '90 USD',
        subtitle: 'Participa ahora desde el chat',
        entryCommand: '!registrar',
        mode: 'demo',
        participantCount: 15,
        totalTickets: 45,
        closesAtMs: 1_800_000_000_000,
        nowMs: 1_799_996_400_000,
        prizeImageSrc: '/banner-media/' + 'a'.repeat(64) + '.png?token=abc',
        logoImageSrc: '/banner-media/' + 'b'.repeat(64) + '.webp?token=abc',
        template: { ...DEFAULT_BANNER_TEMPLATE, showValue: true },
        variant: 'overlay',
      }),
    );
    expect(withImages).toContain('data-banner-has-image="1"');
    expect(withImages).toContain('data-banner-has-logo="1"');
    expect(withImages).toContain('data-banner-prize-image="1"');
    expect(withImages).toContain('data-banner-logo-image="1"');
    expect(withImages).toContain('DEMO');
    expect(withImages).toContain('90 USD');
    expect(withImages).toContain('!registrar');
    expect(withImages).toContain('QUANTUM PLAY');

    const withoutImages = renderToStaticMarkup(
      createElement(GiveawayBannerCanvas, {
        locale: 'en',
        title: 'Clean Compact Banner',
        prizeLabel: 'Ship Pack',
        prizeImageSrc: null,
        logoImageSrc: null,
        template: {
          ...DEFAULT_BANNER_TEMPLATE,
          showImage: true,
          showLogo: true,
          showBranding: false,
        },
        variant: 'compact',
      }),
    );
    expect(withoutImages).toContain('data-banner-layout="compact"');
    expect(withoutImages).toContain('data-banner-has-image="0"');
    expect(withoutImages).toContain('data-banner-has-logo="0"');
    expect(withoutImages).not.toContain('QUANTUM PLAY');

    const hiddenByToggle = renderToStaticMarkup(
      createElement(GiveawayBannerCanvas, {
        locale: 'es',
        title: 'Hidden Image Toggle',
        prizeImageSrc: '/banner-media/' + 'a'.repeat(64) + '.png?token=abc',
        logoImageSrc: '/banner-media/' + 'b'.repeat(64) + '.webp?token=abc',
        template: { ...DEFAULT_BANNER_TEMPLATE, showImage: false, showLogo: false },
        variant: 'poster',
      }),
    );
    expect(hiddenByToggle).toContain('data-banner-has-image="0"');
    expect(hiddenByToggle).toContain('data-banner-has-logo="0"');
  });
});

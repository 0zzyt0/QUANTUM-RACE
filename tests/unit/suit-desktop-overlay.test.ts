import { describe, expect, it } from 'vitest';
import {
  DEFAULT_OBS_URL_OPTIONS,
  OVERLAY_VIEW_META,
  buildObsSourceUrl,
  isLoopbackOverlayUrl,
  mapOverlayErrorKey,
  maskOverlayUrl,
  summarizeObsLink,
} from '../../apps/suit-desktop/src/components/overlayHelpers';

describe('SQP-018 OBS Overlay URL masking, presets & telemetry helpers', () => {
  it('masks scope tokens in OBS URLs by default so secrets never leak on screen', () => {
    const secret = 'AbCdEfGhIjKlMnOpQrStUvWxYz0123456789-_ABCD';
    const raw = `http://127.0.0.1:8787/overlay/race?token=${secret}&transparent=1`;
    const masked = maskOverlayUrl(raw);

    expect(masked).not.toContain(secret);
    expect(masked).toContain('token=••••••••');
    expect(masked).toContain('transparent=1');
    expect(masked).toContain('http://127.0.0.1:8787/overlay/race');
  });

  it('appends safe OBS query presets while preserving token and loopback origin', () => {
    const base = 'http://127.0.0.1:8787/overlay/coin?token=SECRET_SCOPE_KEY_1234567890';
    const withDefaults = buildObsSourceUrl(base, DEFAULT_OBS_URL_OPTIONS);
    expect(withDefaults).toContain('token=SECRET_SCOPE_KEY_1234567890');
    expect(withDefaults).toContain('transparent=1');
    expect(withDefaults).not.toContain('layout=');
    expect(withDefaults).not.toContain('motion=');
    expect(withDefaults).not.toContain('lang=');

    const custom = buildObsSourceUrl(base, {
      transparent: false,
      layout: 'portrait',
      motion: 'reduced',
      lang: 'en',
    });
    expect(custom).toContain('token=SECRET_SCOPE_KEY_1234567890');
    expect(custom).not.toContain('transparent=');
    expect(custom).toContain('layout=portrait');
    expect(custom).toContain('motion=reduced');
    expect(custom).toContain('lang=en');
  });

  it('only accepts loopback HTTP URLs and covers all 11 ADR-0023 §8 overlay views', () => {
    expect(OVERLAY_VIEW_META).toHaveLength(11);
    expect(isLoopbackOverlayUrl('http://127.0.0.1:8787/overlay/balance?token=abc')).toBe(true);
    expect(isLoopbackOverlayUrl('http://localhost:8787/overlay/race?token=abc')).toBe(true);
    expect(isLoopbackOverlayUrl('https://evil.example/overlay/race?token=abc')).toBe(false);
    expect(isLoopbackOverlayUrl('javascript:alert(1)')).toBe(false);
  });

  it('maps overlay_* IPC errors and summarizes Home COMMS-01 OBS status', () => {
    expect(
      mapOverlayErrorKey({
        code: 'INVALID_ARGUMENT',
        message: 'confirm',
        details: { overlay: 'CONFIRMATION_REQUIRED' },
      }),
    ).toBe('obs.errors.confirmationRequired');
    expect(mapOverlayErrorKey({ code: 'INTERNAL', message: 'boom' })).toBe(
      'obs.errors.unavailable',
    );
    expect(mapOverlayErrorKey({ code: 'OTHER', message: 'oops' })).toBe('obs.errors.generic');

    expect(summarizeObsLink(null, { code: 'IPC', message: 'err' }).led).toBe('error');
    expect(summarizeObsLink(null, null).led).toBe('standby');

    expect(
      summarizeObsLink(
        {
          running: true,
          port: 8787,
          error: null,
          urls: [{ view: 'balance', url: 'http://127.0.0.1:8787/overlay/balance?token=x' }],
        },
        null,
      ),
    ).toMatchObject({
      led: 'online',
      badge: 'online',
      stateKey: 'obs.summary.running',
      hintParams: { endpoint: '127.0.0.1:8787', count: '1' },
    });

    expect(
      summarizeObsLink({ running: false, port: 8787, error: 'port in use', urls: [] }, null),
    ).toMatchObject({
      led: 'error',
      badge: 'error',
      stateKey: 'obs.summary.stopped',
    });
  });
});

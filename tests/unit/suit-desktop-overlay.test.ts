import { describe, expect, it } from 'vitest';
import {
  DEFAULT_OBS_ALERT_VOLUME,
  DEFAULT_OBS_URL_OPTIONS,
  OVERLAY_VIEW_META,
  buildObsSourceUrl,
  isLoopbackOverlayUrl,
  mapOverlayErrorKey,
  maskOverlayUrl,
  summarizeObsLink,
  summarizeObsRejections,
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

  it('scopes SQP-040 renderMode, alertVolume, and demo preview params strictly to matching views', () => {
    const raceBase = 'http://127.0.0.1:8787/overlay/race?token=SECRET_RACE';
    const coinBase = 'http://127.0.0.1:8787/overlay/coin?token=SECRET_COIN';
    const alertsBase = 'http://127.0.0.1:8787/overlay/alerts?token=SECRET_ALERTS';
    const quizBase = 'http://127.0.0.1:8787/overlay/quiz?token=SECRET_QUIZ';

    // 2D mode only applies to race & coin, never to alerts or quiz
    const opts2d = { ...DEFAULT_OBS_URL_OPTIONS, renderMode: '2d' as const, alertVolume: 75 };
    expect(buildObsSourceUrl(raceBase, opts2d, 'race')).toContain('mode=2d');
    expect(buildObsSourceUrl(raceBase, opts2d, 'race')).not.toContain('volume=');
    expect(buildObsSourceUrl(coinBase, opts2d, 'coin')).toContain('mode=2d');
    expect(buildObsSourceUrl(alertsBase, opts2d, 'alerts')).not.toContain('mode=');
    expect(buildObsSourceUrl(alertsBase, opts2d, 'alerts')).toContain('volume=75');
    expect(buildObsSourceUrl(quizBase, opts2d, 'quiz')).not.toContain('mode=');
    expect(buildObsSourceUrl(quizBase, opts2d, 'quiz')).not.toContain('volume=');

    // Default alertVolume (40%) is omitted to keep URLs clean
    expect(
      buildObsSourceUrl(
        alertsBase,
        { ...DEFAULT_OBS_URL_OPTIONS, alertVolume: DEFAULT_OBS_ALERT_VOLUME },
        'alerts',
      ),
    ).not.toContain('volume=');

    // Live Race URL NEVER emits demo/track/laps/music even if demo fields are populated
    const liveWithDemoFields = buildObsSourceUrl(
      raceBase,
      {
        ...DEFAULT_OBS_URL_OPTIONS,
        demoPreview: false,
        demoRaceTrack: 'arccorp',
        demoRaceLaps: 5,
        demoRaceMusic: 'hurston',
      },
      'race',
    );
    expect(liveWithDemoFields).not.toContain('demo=');
    expect(liveWithDemoFields).not.toContain('track=');
    expect(liveWithDemoFields).not.toContain('laps=');
    expect(liveWithDemoFields).not.toContain('music=');

    // Demo Race URL includes closed-circuit track, laps & music; omits laps for open routes
    const demoClosedRace = buildObsSourceUrl(
      raceBase,
      {
        ...DEFAULT_OBS_URL_OPTIONS,
        demoPreview: true,
        demoRaceTrack: 'arccorp',
        demoRaceLaps: 5,
        demoRaceMusic: 'hurston',
      },
      'race',
    );
    expect(demoClosedRace).toContain('demo=1');
    expect(demoClosedRace).toContain('track=arccorp');
    expect(demoClosedRace).toContain('laps=5');
    expect(demoClosedRace).toContain('music=hurston');
    expect(demoClosedRace).not.toContain('sound=');

    const demoOpenRace = buildObsSourceUrl(
      raceBase,
      {
        ...DEFAULT_OBS_URL_OPTIONS,
        demoPreview: true,
        demoRaceTrack: 'stanton',
        demoRaceLaps: 5,
        demoRaceMusic: 'auto',
      },
      'race',
    );
    expect(demoOpenRace).toContain('demo=1');
    expect(demoOpenRace).toContain('track=stanton');
    expect(demoOpenRace).not.toContain('laps=');
    expect(demoOpenRace).not.toContain('music=');

    // Alerts demo URL supports ?sound=1 and never gets Race params
    const demoAlerts = buildObsSourceUrl(
      alertsBase,
      {
        ...DEFAULT_OBS_URL_OPTIONS,
        demoPreview: true,
        demoAlertSound: true,
        demoRaceTrack: 'arccorp',
      },
      'alerts',
    );
    expect(demoAlerts).toContain('demo=1');
    expect(demoAlerts).toContain('sound=1');
    expect(demoAlerts).not.toContain('track=');
  });

  it('surfaces SQP-077 rejected OBS sources (401 old key) in Home COMMS-01 and rejection summary', () => {
    expect(summarizeObsRejections([])).toEqual({ views: [], totalCount: 0, hasKeyError: false });

    const rejected = [
      {
        view: 'race',
        status: 401,
        reason: 'wrong_or_missing_key',
        atMs: 2_000,
        count: 176,
      },
      {
        view: 'coin',
        status: 401,
        reason: 'wrong_or_missing_key',
        atMs: 1_900,
        count: 44,
      },
    ];
    expect(summarizeObsRejections(rejected)).toEqual({
      views: ['race', 'coin'],
      totalCount: 220,
      hasKeyError: true,
    });

    const link = summarizeObsLink(
      {
        running: true,
        port: 8787,
        error: null,
        urls: [{ view: 'race', url: 'http://127.0.0.1:8787/overlay/race?token=CURRENT_KEY' }],
        rejectedSources: rejected,
      },
      null,
    );
    expect(link).toEqual({
      led: 'standby',
      badge: 'standby',
      stateKey: 'obs.summary.keyRejected',
      hintKey: 'obs.summary.keyRejectedHint',
      hintParams: { views: 'race, coin', count: '220' },
    });
  });

  it('scopes SQP-079 hangarArt preset strictly to hangar (omits default svg, emits ?art=pixel)', () => {
    const hangarBase = 'http://127.0.0.1:8787/overlay/hangar?token=SECRET_HANGAR';
    const raceBase = 'http://127.0.0.1:8787/overlay/race?token=SECRET_RACE';

    const defaultHangar = buildObsSourceUrl(
      hangarBase,
      { ...DEFAULT_OBS_URL_OPTIONS, hangarArt: 'svg' },
      'hangar',
    );
    expect(defaultHangar).toContain('token=SECRET_HANGAR');
    expect(defaultHangar).not.toContain('art=');

    const pixelHangar = buildObsSourceUrl(
      hangarBase,
      { ...DEFAULT_OBS_URL_OPTIONS, hangarArt: 'pixel' },
      'hangar',
    );
    expect(pixelHangar).toContain('token=SECRET_HANGAR');
    expect(pixelHangar).toContain('art=pixel');

    const raceWithPixelHangar = buildObsSourceUrl(
      raceBase,
      { ...DEFAULT_OBS_URL_OPTIONS, hangarArt: 'pixel' },
      'race',
    );
    expect(raceWithPixelHangar).not.toContain('art=');
  });
});

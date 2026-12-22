import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { resolveRaceOverlayRenderPath } from '../../apps/suit-overlay/src/views/raceIdleHelpers';

const ROOT = resolve(import.meta.dirname, '..', '..');

describe('SQP-046 Quantum Race 3D live idle standby & OBS navigation UX', () => {
  it('routes live idle /overlay/race (without ?mode=2d) to 3d_standby instead of 2d_legacy', () => {
    expect(
      resolveRaceOverlayRenderPath({
        unsupportedProto: false,
        hasLiveSnapshot: false,
        want3D: true,
        degradationFallback2d: false,
        isDemo: false,
        hasLegacyNonIdleSnapshot: false,
      }),
    ).toBe('3d_standby');
  });

  it('routes active proto:1 snapshots straight to 3d_live', () => {
    expect(
      resolveRaceOverlayRenderPath({
        unsupportedProto: false,
        hasLiveSnapshot: true,
        want3D: true,
        degradationFallback2d: false,
        isDemo: false,
        hasLegacyNonIdleSnapshot: false,
      }),
    ).toBe('3d_live');
  });

  it('routes unsupported protocol versions to unsupported banner', () => {
    expect(
      resolveRaceOverlayRenderPath({
        unsupportedProto: true,
        hasLiveSnapshot: false,
        want3D: true,
        degradationFallback2d: false,
        isDemo: false,
        hasLegacyNonIdleSnapshot: false,
      }),
    ).toBe('unsupported');
  });

  it('preserves 2d_legacy when ?mode=2d, degradation fallback, demo 2D, or legacy non-idle snapshot is active', () => {
    expect(
      resolveRaceOverlayRenderPath({
        unsupportedProto: false,
        hasLiveSnapshot: false,
        want3D: false,
        degradationFallback2d: false,
        isDemo: false,
        hasLegacyNonIdleSnapshot: false,
      }),
    ).toBe('2d_legacy');

    expect(
      resolveRaceOverlayRenderPath({
        unsupportedProto: false,
        hasLiveSnapshot: false,
        want3D: true,
        degradationFallback2d: true,
        isDemo: false,
        hasLegacyNonIdleSnapshot: false,
      }),
    ).toBe('2d_legacy');

    expect(
      resolveRaceOverlayRenderPath({
        unsupportedProto: false,
        hasLiveSnapshot: false,
        want3D: true,
        degradationFallback2d: false,
        isDemo: true,
        hasLegacyNonIdleSnapshot: false,
      }),
    ).toBe('2d_legacy');

    expect(
      resolveRaceOverlayRenderPath({
        unsupportedProto: false,
        hasLiveSnapshot: false,
        want3D: true,
        degradationFallback2d: false,
        isDemo: false,
        hasLegacyNonIdleSnapshot: true,
      }),
    ).toBe('2d_legacy');
  });

  it('renames outdated Quantum Race 2.5D labels to 3D in ES & EN while keeping Hangar 2.5D art toggle', () => {
    const es = JSON.parse(
      readFileSync(resolve(ROOT, 'apps/suit-desktop/src/locales/es.json'), 'utf8'),
    ) as {
      hangar: { artPixel: string };
      game: { race: string };
      obs: { groupGames: string; views: { race: string } };
    };
    const en = JSON.parse(
      readFileSync(resolve(ROOT, 'apps/suit-desktop/src/locales/en.json'), 'utf8'),
    ) as typeof es;

    expect(es.obs.views.race).toBe('Quantum Race 3D');
    expect(en.obs.views.race).toBe('Quantum Race 3D');
    expect(es.obs.groupGames).toContain('3D');
    expect(en.obs.groupGames).toContain('3D');
    expect(es.game.race).toContain('3D PBR');
    expect(en.game.race).toContain('3D PBR');
    expect(es.game.race).not.toContain('2.5D');
    expect(en.game.race).not.toContain('2.5D');
    // Fleet Hangar legitimately keeps its Pixel-Art 2.5D style toggle
    expect(es.hangar.artPixel).toContain('2.5D');
    expect(en.hangar.artPixel).toContain('2.5D');
  });

  it('renders visible labels in Dock and 1-click OBS navigation in Topbar and RacePage header', () => {
    const dockSrc = readFileSync(
      resolve(ROOT, 'apps/suit-desktop/src/components/Dock.tsx'),
      'utf8',
    );
    const appSrc = readFileSync(resolve(ROOT, 'apps/suit-desktop/src/App.tsx'), 'utf8');
    const raceSrc = readFileSync(resolve(ROOT, 'apps/suit-desktop/src/pages/RacePage.tsx'), 'utf8');

    expect(dockSrc).toContain('suit-dock-label');
    expect(dockSrc).toContain('is-obs-entry');
    expect(appSrc).toContain('suit-topbar-obs-btn');
    expect(appSrc).toContain("t('nav.obs')");
    expect(raceSrc).toContain("{t('nav.obs')}");
  });

  it('keeps new SQP-046 overlay modules free of Math.random and external network URLs', () => {
    const files = [
      'apps/suit-overlay/src/views/raceIdleHelpers.ts',
      'apps/suit-overlay/src/styles-race-idle.css',
      'apps/suit-overlay/src/views/RaceOverlay.tsx',
    ];
    for (const rel of files) {
      const src = readFileSync(resolve(ROOT, rel), 'utf8');
      expect(src, `${rel} must stay deterministic`).not.toMatch(/Math\.random/);
      expect(src, `${rel} must not embed external URLs`).not.toMatch(/https?:\/\//i);
    }
  });
});

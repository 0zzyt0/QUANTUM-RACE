import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { AlertKind } from '../../apps/suit-overlay/src/protocol';
import {
  ALERT_EXIT_ANIM_MS,
  DEMO_ALERT_SHOWCASE,
  STAR_CITIZEN_ALERT_THEMES,
  buildAlertQuantumParticles,
  getStarCitizenAlertTheme,
  resolveAlertDurationMs,
} from '../../apps/suit-overlay/src/views/alertThemeModels';

const ROOT = resolve(import.meta.dirname, '..', '..');
const ALL_KINDS: readonly AlertKind[] = ['follow', 'sub', 'resub', 'gift_sub', 'bits', 'raid'];

describe('SQP-056 Star Citizen MobiGlas Twitch Alerts animations & themes', () => {
  it('provides a distinct Star Citizen visual theme and telemetry code for every alert kind', () => {
    expect(Object.keys(STAR_CITIZEN_ALERT_THEMES).sort()).toEqual([...ALL_KINDS].sort());
    const codes = new Set(ALL_KINDS.map((k) => getStarCitizenAlertTheme(k).telemetryCode));
    const colors = new Set(ALL_KINDS.map((k) => getStarCitizenAlertTheme(k).primaryHex));
    expect(codes.size).toBe(ALL_KINDS.length);
    expect(colors.size).toBe(ALL_KINDS.length);

    for (const kind of ALL_KINDS) {
      const theme = getStarCitizenAlertTheme(kind);
      expect(theme.telemetryCode).toContain('://');
      expect(theme.defaultDurationMs).toBeGreaterThanOrEqual(2500);
      expect(theme.defaultDurationMs).toBeLessThanOrEqual(12_000);
    }
  });

  it('clamps alert duration cleanly and leaves room for smooth warp-out exit', () => {
    expect(ALERT_EXIT_ANIM_MS).toBeGreaterThan(200);
    expect(resolveAlertDurationMs('follow', 500)).toBe(2500);
    expect(resolveAlertDurationMs('raid', 99_000)).toBe(12_000);
    expect(resolveAlertDurationMs('raid')).toBe(7500);
    expect(resolveAlertDurationMs('gift_sub', 5400)).toBe(5400);
  });

  it('generates deterministic quantum particles and showcases all 6 alert kinds in demo mode', () => {
    const a = buildAlertQuantumParticles('alert-1:raid', 20);
    const b = buildAlertQuantumParticles('alert-1:raid', 20);
    expect(a).toEqual(b);
    expect(a).toHaveLength(20);
    for (const p of a) {
      expect(p.distancePx).toBeGreaterThan(0);
      expect(p.lengthPx).toBeGreaterThan(0);
    }

    expect(DEMO_ALERT_SHOWCASE.map((item) => item.kind).sort()).toEqual([...ALL_KINDS].sort());
  });

  it('preserves SQP-036 alert audio/dedup pipeline and keeps files free of Math.random and external URLs', () => {
    const files = [
      'apps/suit-overlay/src/views/alertThemeModels.ts',
      'apps/suit-overlay/src/views/AlertStarCitizenEmblem.tsx',
      'apps/suit-overlay/src/views/AlertsOverlay.tsx',
      'apps/suit-overlay/src/styles-alerts-sc.css',
    ];
    for (const rel of files) {
      const src = readFileSync(resolve(ROOT, rel), 'utf8');
      expect(src, `${rel} must never call Math.random`).not.toMatch(/Math\.random/);
      expect(src, `${rel} must never embed external URLs`).not.toMatch(/https?:\/\//i);
    }

    const alertsSrc = readFileSync(
      resolve(ROOT, 'apps/suit-overlay/src/views/AlertsOverlay.tsx'),
      'utf8',
    );
    expect(alertsSrc).toContain('playCustomAlertSound');
    expect(alertsSrc).toContain('playAlertSound');
    expect(alertsSrc).toContain('shouldPlayAlertSound');
    expect(alertsSrc).toContain('CueDeduplicator');
  });
});

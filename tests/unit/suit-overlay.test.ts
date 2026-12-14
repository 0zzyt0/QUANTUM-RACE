import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { FpsWatchdog } from '../../apps/suit-overlay/src/fps-watchdog';
import { readOverlayParams } from '../../apps/suit-overlay/src/params';
import {
  CueDeduplicator,
  SUIT_OVERLAY_VIEWS,
  isSafeMediaUrl,
  parseOverlayEnvelope,
  sanitizeGiveawayPayload,
} from '../../apps/suit-overlay/src/protocol';

const ROOT = resolve(import.meta.dirname, '..', '..');

describe('SQP-012 suit-overlay URL parameters', () => {
  it('parses all 11 ADR-0023 §8 views and clamps numeric parameters safely', () => {
    for (const view of SUIT_OVERLAY_VIEWS) {
      const p = readOverlayParams({
        pathname: `/overlay/${view}`,
        search:
          '?token=abc123&lang=en&transparent=1&fps=240&scale=0.1&quality=medium&style=quantum-surge',
      });
      expect(p.view).toBe(view);
      expect(p.token).toBe('abc123');
      expect(p.lang).toBe('en');
      expect(p.transparent).toBe(true);
      expect(p.fps).toBe(144);
      expect(p.scale).toBe(0.5);
      expect(p.quality).toBe('medium');
      expect(p.style).toBe('quantum-surge');
    }

    const fallback = readOverlayParams({ pathname: '/overlay/unknown', search: '' });
    expect(fallback.view).toBeNull();
    expect(fallback.lang).toBe('es');
    expect(fallback.fps).toBe(60);
    expect(fallback.quality).toBe('auto');
  });
});

describe('SQP-012 ADR-0023 §8 envelope, cue dedup & secrecy guards', () => {
  it('validates v1 envelopes and rejects malformed messages', () => {
    const ok = parseOverlayEnvelope({
      v: 1,
      type: 'event',
      topic: 'alerts',
      seq: 7,
      at: 1700000000000,
      serverNow: 1700000000050,
      cue: 'alert:sub:123',
      payload: { items: [] },
    });
    expect(ok).not.toBeNull();
    expect(ok?.cue).toBe('alert:sub:123');

    expect(
      parseOverlayEnvelope({ v: 2, type: 'snapshot', topic: 'balance', seq: 0, at: 0 }),
    ).toBeNull();
    expect(
      parseOverlayEnvelope({ v: 1, type: 'other', topic: 'balance', seq: 0, at: 0 }),
    ).toBeNull();
    expect(
      parseOverlayEnvelope({ v: 1, type: 'snapshot', topic: 'balance', seq: -1, at: 0 }),
    ).toBeNull();
    expect(
      parseOverlayEnvelope({ v: 1, type: 'event', topic: 'alerts', seq: 1, at: 1, cue: 99 }),
    ).toBeNull();
  });

  it('seeds reconnect snapshot cues without firing them and deduplicates repeats', () => {
    const dedup = new CueDeduplicator(4);
    dedup.seed(['cue-1', 'cue-2']);
    expect(dedup.accept('cue-1')).toBe(false);
    expect(dedup.accept('cue-2')).toBe(false);
    expect(dedup.accept('cue-3')).toBe(true);
    expect(dedup.accept('cue-3')).toBe(false);
    expect(dedup.accept(null)).toBe(false);
  });

  it('strips giveaway winnerDisplayName for every non-drawn state (secrecy invariant)', () => {
    const states = ['scheduled', 'open', 'closed', 'cancelled', 'no_winner'] as const;
    for (const state of states) {
      const sanitized = sanitizeGiveawayPayload({
        name: 'Monthly',
        state,
        isPublic: false,
        prizeLabel: 'Ship',
        participantCount: 10,
        totalWeight: 20,
        winnerDisplayName: 'LeakyWinner',
      });
      expect(sanitized.winnerDisplayName).toBeNull();
    }

    const drawn = sanitizeGiveawayPayload({
      name: 'Monthly',
      state: 'drawn',
      isPublic: false,
      prizeLabel: 'Ship',
      participantCount: 10,
      totalWeight: 20,
      winnerDisplayName: 'OfficialWinner',
    });
    expect(drawn.winnerDisplayName).toBe('OfficialWinner');
  });

  it('accepts only loopback /media/<hash>.<ext> URLs for banner & giveaway images', () => {
    expect(isSafeMediaUrl('/media/0123456789abcdef0123456789abcdef.png')).toBe(true);
    expect(isSafeMediaUrl('/media/abcdef0123456789.webp')).toBe(true);
    expect(isSafeMediaUrl('https://evil.example/img.png')).toBe(false);
    expect(isSafeMediaUrl('javascript:alert(1)')).toBe(false);
    expect(isSafeMediaUrl('/media/../secret.png')).toBe(false);
    expect(isSafeMediaUrl('/media/file.svg')).toBe(false);
  });
});

describe('SQP-012 FPS watchdog (ADR-0009 non-oscillating fallback)', () => {
  it('steps down high -> medium -> low after two consecutive degraded windows and never oscillates up', () => {
    const wd = new FpsWatchdog({ targetFps: 60, initialQuality: 'high', windowMs: 2000 });
    expect(wd.quality).toBe('high');

    // Feed 30 FPS (33.33 ms/frame) for 1st 2s window -> streak=1, stays high
    for (let i = 0; i < 60; i++) {
      expect(wd.sample(34)).toBeNull();
    }
    expect(wd.quality).toBe('high');

    // Feed 30 FPS for 2nd consecutive 2s window -> steps down to medium
    let stepped: string | null = null;
    for (let i = 0; i < 60; i++) {
      const r = wd.sample(34);
      if (r) stepped = r;
    }
    expect(stepped).toBe('medium');
    expect(wd.quality).toBe('medium');

    // Recovery to 60 FPS keeps medium (no upward oscillation)
    for (let i = 0; i < 125; i++) {
      expect(wd.sample(16.6)).toBeNull();
    }
    expect(wd.quality).toBe('medium');

    // Two more degraded windows step down to low
    for (let w = 0; w < 2; w++) {
      for (let i = 0; i < 60; i++) {
        wd.sample(34);
      }
    }
    expect(wd.quality).toBe('low');
  });
});

describe('SQP-012 PixiJS CSP safety & v1 isolation', () => {
  it('imports pixi.js/unsafe-eval for strict CSP and stays decoupled from v1 overlay/ui', () => {
    const cspSafe = readFileSync(resolve(ROOT, 'apps/suit-overlay/src/pixi/csp-safe.ts'), 'utf8');
    expect(cspSafe).toContain("import 'pixi.js/unsafe-eval'");

    const pkg = JSON.parse(
      readFileSync(resolve(ROOT, 'apps/suit-overlay/package.json'), 'utf8'),
    ) as { dependencies?: Record<string, string> };

    expect(pkg.dependencies?.['pixi.js']).toBeDefined();
    expect(pkg.dependencies?.['@quantum-race/suit-renderers']).toBe('workspace:*');
    expect(pkg.dependencies?.['@quantum-race/ui']).toBeUndefined();
    expect(pkg.dependencies?.['@quantum-race/race-renderer']).toBeUndefined();
  });
});

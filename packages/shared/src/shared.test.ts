import { describe, expect, it } from 'vitest';
import {
  createPrng,
  DEFAULT_ECONOMY_CONFIG,
  economyConfigSchema,
  localDayKey,
  localMonthBounds,
  pilotAlias,
  zonedTimeToUtc,
} from './index.js';

describe('seeded PRNG (cosmetic/demo only)', () => {
  it('is deterministic for a given seed', () => {
    const a = createPrng(42);
    const b = createPrng(42);
    const seqA = Array.from({ length: 20 }, () => a.next());
    const seqB = Array.from({ length: 20 }, () => b.next());
    expect(seqA).toEqual(seqB);
    expect(seqA.every((x) => x >= 0 && x < 1)).toBe(true);
  });

  it('int() stays inside the inclusive range', () => {
    const p = createPrng(7);
    for (let i = 0; i < 2000; i++) {
      const v = p.int(1, 6);
      expect(v).toBeGreaterThanOrEqual(1);
      expect(v).toBeLessThanOrEqual(6);
    }
  });
});

describe('timezone helpers (Europe/Madrid)', () => {
  it('month bounds use local midnight in winter (UTC+1)', () => {
    const b = localMonthBounds(Date.UTC(2026, 11, 15), 'Europe/Madrid');
    expect(new Date(b.start).toISOString()).toBe('2026-11-30T23:00:00.000Z');
    expect(new Date(b.end).toISOString()).toBe('2026-12-31T23:00:00.000Z');
  });

  it('month bounds use local midnight in summer (UTC+2)', () => {
    const b = localMonthBounds(Date.UTC(2026, 6, 15), 'Europe/Madrid');
    expect(new Date(b.start).toISOString()).toBe('2026-06-30T22:00:00.000Z');
    expect(new Date(b.end).toISOString()).toBe('2026-07-31T22:00:00.000Z');
  });

  it('handles the DST change month (March 2027)', () => {
    const b = localMonthBounds(Date.UTC(2027, 2, 15), 'Europe/Madrid');
    expect(new Date(b.start).toISOString()).toBe('2027-02-28T23:00:00.000Z');
    expect(new Date(b.end).toISOString()).toBe('2027-03-31T22:00:00.000Z');
  });

  it('day keys roll over at local midnight', () => {
    expect(localDayKey(Date.UTC(2026, 11, 1, 22, 59), 'Europe/Madrid')).toBe('2026-12-01');
    expect(localDayKey(Date.UTC(2026, 11, 1, 23, 0), 'Europe/Madrid')).toBe('2026-12-02');
    expect(zonedTimeToUtc(2026, 12, 2, 0, 0, 'Europe/Madrid')).toBe(Date.UTC(2026, 11, 1, 23, 0));
  });
});

describe('economy config', () => {
  it('defaults are valid and keep paid advantages OFF', () => {
    const c = economyConfigSchema.parse(DEFAULT_ECONOMY_CONFIG);
    expect(c.tickets.loyaltyBonus.enabled).toBe(false);
    expect(c.quiz.subscriberShieldEnabled).toBe(false);
    expect(c.tickets.giveawayQpPerTicket).toBe(1000);
    expect(c.quiz.podiumTickets).toEqual({ first: 6, second: 4, third: 2 });
  });

  it('rejects fractional amounts', () => {
    const bad = structuredClone(DEFAULT_ECONOMY_CONFIG) as {
      presence: { giveawayQpPerMinute: number };
    };
    bad.presence.giveawayQpPerMinute = 1.5;
    expect(() => economyConfigSchema.parse(bad)).toThrow();
  });
});

describe('pilot aliases', () => {
  it('are stable per salt and differ across salts', () => {
    expect(pilotAlias('123', 's1')).toBe(pilotAlias('123', 's1'));
    expect(pilotAlias('123', 's1')).toMatch(/^[A-Z]+-[0-9A-HJKMNP-TV-Z]{6}$/);
    expect(pilotAlias('123', 's1', 1)).not.toBe(pilotAlias('123', 's1', 0));
    expect(pilotAlias('123', 's1')).not.toBe(pilotAlias('123', 's2'));
  });
});

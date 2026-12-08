/** QR-050 review K4: the statistics window counts calendar days, DST-safe. */
import { describe, expect, it } from 'vitest';
import { lastLocalDays, localDayKey } from '@quantum-race/shared';

const TZ = 'Europe/Madrid';

describe('lastLocalDays', () => {
  it('lists each calendar day once across the spring and autumn DST changes', () => {
    // 2026-03-29 (spring forward) and 2026-10-25 (fall back) in Madrid.
    for (const now of [Date.UTC(2026, 2, 30, 0, 30), Date.UTC(2026, 9, 26, 0, 30)]) {
      const { days, since } = lastLocalDays(now, TZ, 30);
      expect(days).toHaveLength(30);
      expect(new Set(days).size).toBe(30);
      expect(days.at(-1)).toBe(localDayKey(now, TZ));
      // `since` is the local midnight that starts the first day.
      expect(localDayKey(since, TZ)).toBe(days[0]);
      expect(localDayKey(since - 1, TZ)).not.toBe(days[0]);
    }
  });

  it('just after local midnight the current day is included', () => {
    const now = Date.UTC(2026, 11, 7, 23, 0, 1); // 2026-12-08 00:00:01 Madrid
    const { days } = lastLocalDays(now, TZ, 2);
    expect(days).toEqual(['2026-12-07', '2026-12-08']);
  });
});

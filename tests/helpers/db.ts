import { openDatabase, getActiveConfig, setSetting, type Db } from '@quantum-race/database';
import type { DataEnvironment, EconomyConfig } from '@quantum-race/shared';
import { upsertViewer } from '@quantum-race/quantum-economy';
import { createSeason, openSeason } from '@quantum-race/ticket-engine';

/** 2026-12-10T12:00:00Z — inside the December 2026 season. */
export const T0 = Date.UTC(2026, 11, 10, 12, 0, 0);
export const DEC_OPEN = Date.UTC(2026, 10, 30, 23, 0, 0); // 2026-12-01 00:00 Madrid
export const JAN_OPEN = Date.UTC(2026, 11, 31, 23, 0, 0); // 2027-01-01 00:00 Madrid

/**
 * In-memory DB for tests. Earnings start OFF on a real (production) DB (owner
 * decision 2026-12-07); most tests exercise earning behaviour, so they switch
 * both on here. Pass `{ earnings: 'default' }` to test the real defaults.
 */
export async function memoryDb(
  environment: DataEnvironment = 'production',
  opts: { earnings?: 'on' | 'default' } = {},
) {
  const opened = await openDatabase({ filename: ':memory:', environment, now: () => T0 });
  const db = opened.db;
  if ((opts.earnings ?? 'on') === 'on') {
    setSetting(db, 'earning_controls', { qp: true, tickets: true }, T0);
  }
  const config = getActiveConfig(db, T0);
  return { opened, db, config };
}

export function viewer(db: Db, n: number, isFollower = false) {
  return upsertViewer(
    db,
    { twitchUserId: String(100000 + n), login: `pilot${n}`, displayName: `Pilot${n}`, isFollower },
    T0,
  );
}

export function openDecemberSeason(db: Db) {
  const s = createSeason(db, {
    name: 'December 2026',
    opensAt: DEC_OPEN,
    closesAt: JAN_OPEN,
    drawAt: JAN_OPEN + 20 * 3600_000,
    timezone: 'Europe/Madrid',
    actor: 'test',
    at: T0,
  });
  return openSeason(db, s.id, 'test', T0);
}

export function withConfig(base: EconomyConfig, patch: (c: EconomyConfig) => void): EconomyConfig {
  const c = structuredClone(base);
  patch(c);
  return c;
}

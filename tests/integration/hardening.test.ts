/**
 * Regression tests for the QR-002 review findings (QR-022, QR-023, QR-024).
 * Many of them use raw SQL on purpose: the database itself must refuse.
 */
import { describe, expect, it } from 'vitest';
import { MAX_EXACT_INT, exactSum } from '@quantum-race/shared';
import { getSetting } from '@quantum-race/database';
import { recordQp, upsertViewer, getQpBalance } from '@quantum-race/quantum-economy';
import {
  adjustTickets,
  createSeason,
  lockEntries,
  openSeason,
  redeemTickets,
  seasonStandings,
} from '@quantum-race/ticket-engine';
import { seedDemoFleet } from '@quantum-race/simulator';
import type { Db } from '@quantum-race/database';
import { memoryDb, openDecemberSeason, T0, viewer, DEC_OPEN, JAN_OPEN } from '../helpers/db.js';

function fund(db: Db, userId: number, amount: number, id = 'f') {
  recordQp(db, {
    eventId: `${id}-${userId}`,
    userId,
    kind: 'giveaway',
    amount,
    source: 'demo',
    ruleVersion: 1,
    actor: 't',
    at: T0,
  });
}

function lockedSeasonWithTickets(db: Db, config: Parameters<typeof redeemTickets>[1]) {
  const a = openDecemberSeason(db);
  const v = viewer(db, 1);
  fund(db, v.id, 5000);
  redeemTickets(db, config, {
    eventId: 'm1',
    userId: v.id,
    seasonId: a.id,
    count: 3,
    actor: 'chat',
    at: T0,
  });
  lockEntries(db, a.id, 'owner', T0);
  const b = createSeason(db, {
    name: 'January',
    opensAt: JAN_OPEN,
    closesAt: JAN_OPEN + 31 * 86_400_000,
    drawAt: JAN_OPEN + 32 * 86_400_000,
    timezone: 'Europe/Madrid',
    actor: 't',
    at: T0,
  });
  openSeason(db, b.id, 'owner', T0);
  return { a, b, v };
}

describe('QR-022 frozen ticket balances and season transitions', () => {
  it('a locked balance row cannot be moved to an OPEN season (identity is immutable)', async () => {
    const { db, config } = await memoryDb();
    const { a, b } = lockedSeasonWithTickets(db, config);
    expect(() =>
      db.$client.exec(`UPDATE ticket_balances SET season_id = ${b.id} WHERE season_id = ${a.id}`),
    ).toThrow(/IMMUTABLE|SEASON_LOCKED/);
    expect(
      (
        db.$client.prepare('SELECT tickets FROM ticket_balances WHERE season_id = ?').get(a.id) as {
          tickets: number;
        }
      ).tickets,
    ).toBe(3);
  });

  it('a balance row cannot change owner even in an OPEN season', async () => {
    const { db, config } = await memoryDb();
    const s = openDecemberSeason(db);
    const v1 = viewer(db, 1);
    const v2 = viewer(db, 2);
    fund(db, v1.id, 2000);
    redeemTickets(db, config, {
      eventId: 'm',
      userId: v1.id,
      seasonId: s.id,
      count: 2,
      actor: 'chat',
      at: T0,
    });
    expect(() =>
      db.$client.exec(`UPDATE ticket_balances SET user_id = ${v2.id} WHERE user_id = ${v1.id}`),
    ).toThrow(/IMMUTABLE/);
  });

  it('a locked season cannot be reopened, skipped forward, re-windowed or deleted with raw SQL', async () => {
    const { db, config } = await memoryDb();
    const { a } = lockedSeasonWithTickets(db, config);
    expect(() =>
      db.$client.exec(`UPDATE giveaway_seasons SET state = 'OPEN' WHERE id = ${a.id}`),
    ).toThrow(/INVALID_STATE_TRANSITION/);
    expect(() =>
      db.$client.exec(`UPDATE giveaway_seasons SET state = 'COMPLETED' WHERE id = ${a.id}`),
    ).toThrow(/INVALID_STATE_TRANSITION/);
    expect(() =>
      db.$client.exec(`UPDATE giveaway_seasons SET closes_at = closes_at + 1 WHERE id = ${a.id}`),
    ).toThrow(/SEASON_LOCKED/);
    expect(() => db.$client.exec(`DELETE FROM giveaway_seasons WHERE id = ${a.id}`)).toThrow(
      /APPEND_ONLY/,
    );
  });

  it('a DRAFT season cannot jump straight to ENTRIES_LOCKED', async () => {
    const { db } = await memoryDb();
    const s = createSeason(db, {
      name: 'x',
      opensAt: DEC_OPEN,
      closesAt: JAN_OPEN,
      drawAt: JAN_OPEN,
      timezone: 'Europe/Madrid',
      actor: 't',
      at: T0,
    });
    expect(() =>
      db.$client.exec(`UPDATE giveaway_seasons SET state = 'ENTRIES_LOCKED' WHERE id = ${s.id}`),
    ).toThrow(/INVALID_STATE_TRANSITION/);
  });

  it('locking reconciles cached balances with the ledger and refuses on mismatch', async () => {
    const { db, config } = await memoryDb();
    const s = openDecemberSeason(db);
    const v = viewer(db, 1);
    fund(db, v.id, 2000);
    redeemTickets(db, config, {
      eventId: 'm',
      userId: v.id,
      seasonId: s.id,
      count: 2,
      actor: 'chat',
      at: T0,
    });
    // Tamper with the cache while the season is still OPEN (allowed by triggers).
    db.$client.exec(`UPDATE ticket_balances SET tickets = 500 WHERE user_id = ${v.id}`);
    expect(() => lockEntries(db, s.id, 'owner', T0)).toThrow(/do not match the ledger/);
    expect(
      (
        db.$client.prepare('SELECT state FROM giveaway_seasons WHERE id = ?').get(s.id) as {
          state: string;
        }
      ).state,
    ).toBe('OPEN');
  });
});

describe('QR-032 public names are Twitch logins (aliases removed)', () => {
  it('the alias column and alias salt no longer exist', async () => {
    const { db } = await memoryDb();
    viewer(db, 1);
    const cols = (
      db.$client.prepare('PRAGMA table_info(users)').all() as Array<{ name: string }>
    ).map((c) => c.name);
    expect(cols).not.toContain('alias');
    expect(getSetting(db, 'alias_salt')).toBeUndefined();
  });

  it('the Twitch login follows renames, while the Twitch user id stays immutable', async () => {
    const { db } = await memoryDb('demo');
    const v = viewer(db, 1);
    const renamed = upsertViewer(
      db,
      { twitchUserId: v.twitchUserId, login: 'NewName_2026', displayName: 'NewName_2026' },
      T0 + 1,
    );
    expect(renamed.login).toBe('newname_2026');
    expect(() =>
      db.$client.prepare("UPDATE users SET twitch_user_id = '1' WHERE id = ?").run(v.id),
    ).toThrow(/IMMUTABLE/);
    seedDemoFleet(db, { size: 200, distribution: 'equal', seed: 5, at: T0 });
    const bad = db.$client.prepare("SELECT login FROM users WHERE login GLOB '*[^a-z0-9_]*'").all();
    expect(bad).toEqual([]);
  });
});

describe('QR-024 exact integer amounts and totals', () => {
  it('exactSum refuses totals beyond 2^53 - 1', () => {
    expect(exactSum([MAX_EXACT_INT - 1, 1], 't')).toBe(MAX_EXACT_INT);
    expect(() => exactSum([MAX_EXACT_INT, 1], 't')).toThrow(/exact integer range/);
  });

  it('refuses amounts and balances outside the exact range, without partial writes', async () => {
    const { db } = await memoryDb();
    const v = viewer(db, 1);
    expect(() =>
      recordQp(db, {
        eventId: 'big',
        userId: v.id,
        kind: 'giveaway',
        amount: 2 ** 53,
        source: 'demo',
        ruleVersion: 1,
        actor: 't',
        at: T0,
      }),
    ).toThrow(/exact integer/);
    recordQp(db, {
      eventId: 'max',
      userId: v.id,
      kind: 'giveaway',
      amount: MAX_EXACT_INT,
      source: 'demo',
      ruleVersion: 1,
      actor: 't',
      at: T0,
    });
    expect(() =>
      recordQp(db, {
        eventId: 'one',
        userId: v.id,
        kind: 'giveaway',
        amount: 1,
        source: 'demo',
        ruleVersion: 1,
        actor: 't',
        at: T0,
      }),
    ).toThrow(/exact integer/);
    expect(getQpBalance(db, v.id).giveawayQp).toBe(MAX_EXACT_INT);
    expect(
      db.$client
        .prepare("SELECT COUNT(*) AS n FROM quantum_transactions WHERE event_id = 'one'")
        .get(),
    ).toEqual({ n: 0 });
  });

  it('the database refuses out-of-range values written with raw SQL', async () => {
    const { db } = await memoryDb();
    const v = viewer(db, 1);
    expect(() =>
      db.$client.exec(
        `INSERT INTO quantum_transactions (event_id, user_id, kind, amount, source, rule_version, actor, created_at) VALUES ('raw', ${v.id}, 'giveaway', 1152921504606846976, 'demo', 1, 't', 0)`,
      ),
    ).toThrow(/RANGE/);
    expect(() =>
      db.$client.exec(
        `INSERT INTO quantum_transactions (event_id, user_id, kind, amount, source, rule_version, actor, created_at) VALUES ('raw2', ${v.id}, 'giveaway', 1.5, 'demo', 1, 't', 0)`,
      ),
    ).toThrow(/RANGE/);
    expect(() =>
      db.$client.exec(
        `INSERT INTO quantum_balances (user_id, giveaway_qp, loyalty_qp, lifetime_giveaway_qp, lifetime_loyalty_qp, updated_at) VALUES (${v.id}, 9007199254740992, 0, 0, 0, 0)`,
      ),
    ).toThrow(/RANGE/);
  });

  it('season totals that would exceed the exact range are refused (fail closed before snapshotting)', async () => {
    const { db } = await memoryDb();
    const s = openDecemberSeason(db);
    const a = viewer(db, 1);
    const b = viewer(db, 2);
    adjustTickets(db, {
      eventId: 'a',
      userId: a.id,
      seasonId: s.id,
      amount: MAX_EXACT_INT - 5,
      reason: 'overflow test',
      actor: 'owner',
      at: T0,
    });
    adjustTickets(db, {
      eventId: 'b',
      userId: b.id,
      seasonId: s.id,
      amount: MAX_EXACT_INT - 5,
      reason: 'overflow test',
      actor: 'owner',
      at: T0,
    });
    expect(() => seasonStandings(db, s.id)).toThrow(/exact integer range/);
  });
});

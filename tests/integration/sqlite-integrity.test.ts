/**
 * QR-030 regression tests (re-review of PR #1). Every attack below runs raw SQL
 * against the REAL application connection returned by `openDatabase`, so the
 * pragmas and migrations under test are exactly the ones the app uses.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  getActiveConfig,
  openDatabase,
  saveConfig,
  setSetting,
  type Db,
} from '@quantum-race/database';
import { getQpBalance, recordQp } from '@quantum-race/quantum-economy';
import { lockEntries, redeemTickets } from '@quantum-race/ticket-engine';
import { memoryDb, openDecemberSeason, T0, viewer } from '../helpers/db.js';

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

/** A database with one viewer, QP, tickets and audit rows in an OPEN season. */
async function populated() {
  const ctx = await memoryDb();
  const season = openDecemberSeason(ctx.db);
  const v = viewer(ctx.db, 1);
  fund(ctx.db, v.id, 5000);
  redeemTickets(ctx.db, ctx.config, {
    eventId: 'r1',
    userId: v.id,
    seasonId: season.id,
    count: 2,
    actor: 'chat',
    at: T0,
  });
  return { ...ctx, season, v, sql: ctx.db.$client };
}

const TX_COLS =
  'id, event_id, user_id, kind, amount, source, rule_version, reason, actor, created_at';
const TT_COLS =
  'id, event_id, user_id, season_id, amount, source, reference, reason, actor, created_at';

describe('QR-030 REPLACE cannot bypass append-only and immutability guards', () => {
  it('the application connection runs with recursive_triggers ON', async () => {
    const { sql } = await populated();
    expect(sql.pragma('recursive_triggers', { simple: true })).toBe(1);
  });

  for (const recursive of ['ON', 'OFF'] as const) {
    it(`ledger, audit, user and rule rows cannot be replaced (recursive_triggers ${recursive})`, async () => {
      const { sql } = await populated();
      // OFF simulates a manual SQL session that did not enable the pragma:
      // the duplicate-key triggers must hold on their own (defence in depth).
      sql.pragma(`recursive_triggers = ${recursive}`);
      const attacks = [
        `INSERT OR REPLACE INTO quantum_transactions (${TX_COLS})
           SELECT id, event_id, user_id, kind, 999999, source, rule_version, reason, actor, created_at
             FROM quantum_transactions LIMIT 1`,
        `REPLACE INTO ticket_transactions (${TT_COLS})
           SELECT id, event_id, user_id, season_id, 500, source, reference, reason, actor, created_at
             FROM ticket_transactions LIMIT 1`,
        `INSERT OR REPLACE INTO audit_logs SELECT * FROM audit_logs ORDER BY id LIMIT 1`,
        `INSERT OR REPLACE INTO users (twitch_user_id, login, display_name, is_follower, created_at, updated_at)
           SELECT twitch_user_id, 'evil', 'Evil', 0, created_at, updated_at FROM users LIMIT 1`,
        `INSERT OR REPLACE INTO reward_rules SELECT * FROM reward_rules LIMIT 1`,
      ];
      for (const attack of attacks) {
        expect(() => sql.exec(attack), attack).toThrow(/DUPLICATE_KEY|APPEND_ONLY|IMMUTABLE/);
      }
      expect(sql.prepare('SELECT SUM(amount) FROM quantum_transactions').pluck().get()).toBe(
        5000 - 2000,
      );
      expect(sql.prepare('SELECT login FROM users').pluck().get()).toBe('pilot1');
    });
  }

  it('cached balances, quiz rows and the environment binding cannot be replaced', async () => {
    const { sql, db, season, v } = await populated();
    expect(() =>
      sql.exec(`INSERT OR REPLACE INTO quantum_balances (user_id, giveaway_qp, loyalty_qp,
                  lifetime_giveaway_qp, lifetime_loyalty_qp, updated_at) VALUES (${v.id}, 0, 0, 0, 0, 1)`),
    ).toThrow(/APPEND_ONLY/);
    expect(() =>
      sql.exec(
        `REPLACE INTO application_settings (key, value_json, updated_at) VALUES ('environment', '"demo"', 1)`,
      ),
    ).toThrow(/IMMUTABLE/);
    lockEntries(db, season.id, 'owner', T0);
    expect(() =>
      sql.exec(`INSERT OR REPLACE INTO ticket_balances (user_id, season_id, tickets, loyalty_bonus_tickets, updated_at)
                VALUES (${v.id}, ${season.id}, 50, 0, 1)`),
    ).toThrow(/APPEND_ONLY|SEASON_LOCKED/);
    expect(getQpBalance(db, v.id).giveawayQp).toBe(3000);
  });
});

describe('QR-030 stored values are exact, non-negative integers', () => {
  it('cached balances and lifetime counters refuse REAL, text and negative values on insert and update', async () => {
    const { sql, db, v, season } = await populated();
    // Text that SQLite's INTEGER affinity converts losslessly ('12') is stored as an
    // integer and is therefore fine; everything below would be stored wrongly.
    const bad = ['1.5', "'1.5'", "'abc'", 'NULL', '-1', '9007199254740992'];
    for (const value of bad) {
      for (const col of [
        'giveaway_qp',
        'loyalty_qp',
        'lifetime_giveaway_qp',
        'lifetime_loyalty_qp',
      ]) {
        expect(() =>
          sql.exec(`UPDATE quantum_balances SET ${col} = ${value} WHERE user_id = ${v.id}`),
        ).toThrow(/RANGE|CHECK/);
      }
      for (const col of ['tickets', 'loyalty_bonus_tickets']) {
        expect(() =>
          sql.exec(
            `UPDATE ticket_balances SET ${col} = ${value} WHERE user_id = ${v.id} AND season_id = ${season.id}`,
          ),
        ).toThrow(/RANGE|CHECK/);
      }
    }
    const w = viewer(db, 2);
    for (const value of bad) {
      expect(() =>
        sql.exec(`INSERT INTO quantum_balances (user_id, giveaway_qp, loyalty_qp, lifetime_giveaway_qp,
                    lifetime_loyalty_qp, updated_at) VALUES (${w.id}, 0, 0, ${value}, 0, 1)`),
      ).toThrow(/RANGE|CHECK/);
      expect(() =>
        sql.exec(`INSERT INTO ticket_balances (user_id, season_id, tickets, loyalty_bonus_tickets, updated_at)
                  VALUES (${w.id}, ${season.id}, ${value}, 0, 1)`),
      ).toThrow(/RANGE|CHECK/);
    }
  });

  it('ledger references, quiz rewards and season timestamps refuse non-integers', async () => {
    const { sql, v, season } = await populated();
    expect(() =>
      sql.exec(`INSERT INTO quantum_transactions (event_id, user_id, kind, amount, source, rule_version, actor, created_at)
                VALUES ('x1', ${v.id}, 'giveaway', 10, 'demo', 1.5, 't', 1)`),
    ).toThrow(/RANGE/);
    expect(() =>
      sql.exec(`INSERT INTO ticket_transactions (event_id, user_id, season_id, amount, source, actor, created_at)
                VALUES ('x2', ${v.id}, ${season.id}, 1, 'demo', 't', 1.25)`),
    ).toThrow(/RANGE/);
    expect(() =>
      sql.exec(`INSERT INTO giveaway_seasons (name, state, opens_at, closes_at, draw_at, timezone, created_at, updated_at)
                VALUES ('x', 'DRAFT', 1, 2, 2.5, 'UTC', 1, 1)`),
    ).toThrow(/RANGE/);
    sql.exec(`INSERT INTO quiz_sessions (quiz_id, event_id, season_id, completed_at, rewarded_at, rule_version)
              VALUES ('q1', 'qe1', ${season.id}, 1, 1, 1)`);
    expect(() =>
      sql.exec(`INSERT INTO quiz_results (quiz_session_id, user_id, position, score, tickets_awarded)
                VALUES (1, ${v.id}, 1, 900, 6.5)`),
    ).toThrow(/RANGE/);
    sql.exec(`INSERT INTO quiz_results (quiz_session_id, user_id, position, score, tickets_awarded)
              VALUES (1, ${v.id}, 1, 900, 6)`);
    expect(() => sql.exec('UPDATE quiz_results SET tickets_awarded = 60')).toThrow(/APPEND_ONLY/);
    expect(() => sql.exec('DELETE FROM quiz_sessions')).toThrow(/APPEND_ONLY/);
  });
});

describe('QR-030 reward-rule versions and the environment binding are immutable', () => {
  it('rule versions cannot be edited, deleted, reused or mislabelled; new versions still work', async () => {
    const { sql, db, config } = await populated();
    expect(() => sql.exec(`UPDATE reward_rules SET config_json = '{}'`)).toThrow(/IMMUTABLE/);
    expect(() => sql.exec('DELETE FROM reward_rules')).toThrow(/IMMUTABLE/);
    const json = (version: number, labelled = version) =>
      JSON.stringify({ ...config, version: labelled }).replaceAll("'", "''");
    expect(() =>
      sql.exec(
        `INSERT INTO reward_rules VALUES (${config.version}, '${json(config.version)}', 1, 'x')`,
      ),
    ).toThrow(/DUPLICATE_KEY|IMMUTABLE/);
    expect(() => sql.exec(`INSERT INTO reward_rules VALUES (0, '${json(0)}', 1, 'x')`)).toThrow(
      /IMMUTABLE/,
    );
    expect(() => sql.exec(`INSERT INTO reward_rules VALUES (9, '${json(9, 8)}', 1, 'x')`)).toThrow(
      /IMMUTABLE/,
    );
    expect(() => sql.exec(`INSERT INTO reward_rules VALUES (9, 'not json', 1, 'x')`)).toThrow(
      /IMMUTABLE/,
    );
    const { version: _v, ...rest } = config;
    void _v;
    const next = saveConfig(db, rest, 'owner', T0);
    expect(next.version).toBe(config.version + 1);
    expect(getActiveConfig(db, T0).version).toBe(config.version + 1);
  });

  it('the production/demo binding cannot be changed, renamed, removed or forged', async () => {
    const { sql } = await populated();
    expect(() =>
      sql.exec(`UPDATE application_settings SET value_json = '"demo"' WHERE key = 'environment'`),
    ).toThrow(/IMMUTABLE/);
    expect(() =>
      sql.exec(`UPDATE application_settings SET key = 'env_old' WHERE key = 'environment'`),
    ).toThrow(/IMMUTABLE/);
    expect(() => sql.exec(`DELETE FROM application_settings WHERE key = 'environment'`)).toThrow(
      /IMMUTABLE/,
    );
    sql.exec(`INSERT INTO application_settings VALUES ('other', '1', 1)`);
    expect(() =>
      sql.exec(`UPDATE application_settings SET key = 'environment' WHERE key = 'other'`),
    ).toThrow(/IMMUTABLE|UNIQUE/);
    // ordinary settings remain editable
    sql.exec(`UPDATE application_settings SET value_json = '2' WHERE key = 'other'`);
  });
});

describe('QR-030 existing databases fail closed on invalid historical values', () => {
  const dirs: string[] = [];
  afterEach(() => {
    for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
  });

  async function tamperedFile(tamper: (sql: Db['$client']) => void): Promise<string> {
    const dir = mkdtempSync(join(tmpdir(), 'qr030-'));
    dirs.push(dir);
    const filename = join(dir, 'quantum.sqlite');
    const first = await openDatabase({ filename, environment: 'production', now: () => T0 });
    getActiveConfig(first.db, T0);
    setSetting(first.db, 'earning_controls', { qp: true, tickets: true }, T0);
    const v = viewer(first.db, 1);
    fund(first.db, v.id, 1000);
    // Simulate a database written by an older build or a manual SQL session
    // that dropped the guards: the stored value is already wrong on disk.
    tamper(first.db.$client);
    first.close();
    return filename;
  }

  const cases: Array<[string, (sql: Db['$client']) => void]> = [
    [
      'fractional cached balance',
      (sql) => {
        sql.exec('DROP TRIGGER quantum_bal_values_upd');
        sql.exec('UPDATE quantum_balances SET giveaway_qp = 1.5');
      },
    ],
    [
      'negative lifetime counter',
      (sql) => {
        sql.exec('DROP TRIGGER quantum_bal_values_upd');
        sql.exec('UPDATE quantum_balances SET lifetime_giveaway_qp = -5');
      },
    ],
    [
      'mislabelled reward rules',
      (sql) => {
        sql.exec('DROP TRIGGER reward_rules_no_update');
        sql.exec(`UPDATE reward_rules SET config_json = json_set(config_json, '$.version', 99)`);
      },
    ],
  ];

  for (const [name, tamper] of cases) {
    it(`refuses to open a database with a ${name}`, async () => {
      const filename = await tamperedFile(tamper);
      await expect(
        openDatabase({ filename, environment: 'production', now: () => T0 }),
      ).rejects.toMatchObject({
        code: 'INTEGRITY_ERROR',
      });
    });
  }

  it('an untampered file reopens normally', async () => {
    const filename = await tamperedFile(() => undefined);
    const again = await openDatabase({ filename, environment: 'production', now: () => T0 });
    expect(getQpBalance(again.db, 1).giveawayQp).toBe(1000);
    again.close();
  });
});

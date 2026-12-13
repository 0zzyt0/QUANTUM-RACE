import { describe, expect, it } from 'vitest';
import { mkdtempSync, existsSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import {
  MIGRATIONS,
  openDatabase,
  writeAudit,
  verifyAuditChain,
  saveConfig,
  getActiveConfig,
} from '@quantum-race/database';
import { seedDemoFleet, simulateTick } from '@quantum-race/simulator';
import { seasonStandings } from '@quantum-race/ticket-engine';
import { reconcileBalances } from '@quantum-race/quantum-economy';
import { memoryDb, T0 } from '../helpers/db.js';

function tmp() {
  return mkdtempSync(join(tmpdir(), 'qr-test-'));
}

describe('database lifecycle', () => {
  it('migrates a fresh file and records applied migrations', async () => {
    const dir = tmp();
    const o = await openDatabase({ filename: join(dir, 'qr.sqlite'), environment: 'production' });
    expect(o.appliedMigrations.length).toBeGreaterThanOrEqual(2);
    expect(o.backupPath).toBeNull();
    o.close();
    const again = await openDatabase({
      filename: join(dir, 'qr.sqlite'),
      environment: 'production',
    });
    expect(again.appliedMigrations).toEqual([]);
    again.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it('backs up automatically before applying a pending migration', async () => {
    const dir = tmp();
    const file = join(dir, 'qr.sqlite');
    const o = await openDatabase({ filename: file, environment: 'production' });
    o.close();
    // Simulate an older install that has not applied the latest migration yet.
    const raw = new Database(file);
    raw.prepare("DELETE FROM database_migrations WHERE id LIKE '0001_%'").run();
    for (const t of raw
      .prepare("SELECT name FROM sqlite_master WHERE type='trigger'")
      .all() as Array<{ name: string }>) {
      raw.exec(`DROP TRIGGER ${t.name}`);
    }
    raw.exec('DROP INDEX giveaway_seasons_single_open');
    raw.close();
    const reopened = await openDatabase({
      filename: file,
      environment: 'production',
      now: () => 123,
    });
    expect(reopened.appliedMigrations).toHaveLength(1);
    expect(reopened.backupPath).not.toBeNull();
    expect(existsSync(reopened.backupPath!)).toBe(true);
    expect(readdirSync(join(dir, 'backups'))).toContain('pre-migration-123.sqlite');
    reopened.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it('demo and production files are strictly isolated', async () => {
    const dir = tmp();
    const demoFile = join(dir, 'demo.sqlite');
    const prodFile = join(dir, 'prod.sqlite');
    (await openDatabase({ filename: demoFile, environment: 'demo' })).close();
    (await openDatabase({ filename: prodFile, environment: 'production' })).close();
    await expect(openDatabase({ filename: demoFile, environment: 'production' })).rejects.toThrow(
      /demo/,
    );
    await expect(openDatabase({ filename: prodFile, environment: 'demo' })).rejects.toThrow(
      /production/,
    );
    rmSync(dir, { recursive: true, force: true });
  });

  it.each(['production', 'demo'] as const)(
    'refuses a legacy %s file in the other mode before WAL, backup or wallet migrations',
    async (environment) => {
      const dir = tmp();
      const filename = join(dir, 'legacy.sqlite');
      const other = environment === 'demo' ? 'production' : 'demo';
      try {
        const legacy = new Database(filename);
        const prior = MIGRATIONS.filter((m) => m.id < '0022');
        try {
          legacy.pragma('journal_mode = DELETE');
          legacy.exec(
            'CREATE TABLE database_migrations (id TEXT PRIMARY KEY NOT NULL, applied_at INTEGER NOT NULL)',
          );
          for (const migration of prior) {
            legacy.exec(migration.sql);
            legacy.prepare('INSERT INTO database_migrations VALUES (?, ?)').run(migration.id, T0);
          }
          legacy
            .prepare(
              "INSERT INTO application_settings (key, value_json, updated_at) VALUES ('environment', ?, ?)",
            )
            .run(JSON.stringify(environment), T0);
        } finally {
          legacy.close();
        }

        await expect(openDatabase({ filename, environment: other })).rejects.toMatchObject({
          code: environment === 'demo' ? 'DEMO_ONLY' : 'PRODUCTION_ONLY',
        });
        expect(existsSync(join(dir, 'backups'))).toBe(false);
        const unchanged = new Database(filename, { readonly: true });
        try {
          expect(unchanged.pragma('journal_mode', { simple: true })).toBe('delete');
          expect(unchanged.prepare('SELECT COUNT(*) FROM database_migrations').pluck().get()).toBe(
            prior.length,
          );
          expect(
            unchanged
              .prepare("SELECT 1 FROM sqlite_master WHERE name='ticket_wallet_transactions'")
              .get(),
          ).toBeUndefined();
        } finally {
          unchanged.close();
        }

        const upgraded = await openDatabase({ filename, environment });
        try {
          expect(upgraded.appliedMigrations).toContain('0022_ticket_wallet');
          expect(upgraded.backupPath).not.toBeNull();
        } finally {
          upgraded.close();
        }
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    },
  );

  it('reports an invalid environment binding before migrating a damaged file', async () => {
    const dir = tmp();
    const filename = join(dir, 'damaged.sqlite');
    try {
      const raw = new Database(filename);
      try {
        raw.exec(
          'CREATE TABLE application_settings (key TEXT PRIMARY KEY, value_json TEXT NOT NULL)',
        );
        raw.exec("INSERT INTO application_settings VALUES ('environment', 'broken')");
      } finally {
        raw.close();
      }
      await expect(openDatabase({ filename, environment: 'demo' })).rejects.toMatchObject({
        code: 'INTEGRITY_ERROR',
      });
      expect(existsSync(join(dir, 'backups'))).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('the simulator refuses to touch a production database', async () => {
    const { db } = await memoryDb('production');
    expect(() => seedDemoFleet(db, { size: 10, distribution: 'equal', seed: 1, at: T0 })).toThrow(
      /demo/,
    );
    expect(() => simulateTick(db, 1, T0)).toThrow(/demo/);
  });
});

describe('audit chain', () => {
  it('detects tampering with a past entry', async () => {
    const dir = tmp();
    const file = join(dir, 'a.sqlite');
    const o = await openDatabase({ filename: file, environment: 'production' });
    for (let i = 0; i < 5; i++)
      writeAudit(o.db, { action: 'test', actor: 'x', payload: { i }, at: T0 + i });
    expect(verifyAuditChain(o.db)).toEqual({ ok: true, entries: 5, firstBrokenId: null });
    o.close();
    // An attacker with file access drops the trigger and edits history:
    const raw = new Database(file);
    raw.exec('DROP TRIGGER audit_logs_no_update');
    raw.exec(`UPDATE audit_logs SET payload_json = '{"i":99}' WHERE id = 3`);
    raw.close();
    const re = await openDatabase({ filename: file, environment: 'production' });
    expect(verifyAuditChain(re.db)).toMatchObject({ ok: false, firstBrokenId: 3 });
    re.close();
    rmSync(dir, { recursive: true, force: true });
  });

  it('rule changes create a new version and audit paid-advantage toggles', async () => {
    const { db, config } = await memoryDb();
    const { version: _v, ...rest } = config;
    const next = saveConfig(
      db,
      {
        ...rest,
        tickets: { ...rest.tickets, loyaltyBonus: { ...rest.tickets.loyaltyBonus, enabled: true } },
      },
      'owner',
      T0,
    );
    expect(next.version).toBe(2);
    // Review T3: the rules in force at T0 (when it was saved) and later.
    expect(getActiveConfig(db, T0).tickets.loyaltyBonus.enabled).toBe(true);
    const row = db.$client
      .prepare("SELECT payload_json FROM audit_logs WHERE action = 'reward_rules.updated'")
      .get() as { payload_json: string };
    expect(JSON.parse(row.payload_json).paidAdvantageToggles).toEqual({
      loyaltyBonusEnabled: true,
    });
  });
});

describe('demo simulator', () => {
  it.each([10, 100, 1000])(
    'seeds a fleet of %i with one exactly-one-ticket pilot',
    async (size) => {
      const { db } = await memoryDb('demo');
      const r = seedDemoFleet(db, { size, distribution: 'realistic', seed: 3, at: T0 });
      const { standings, totalTickets } = seasonStandings(db, r.seasonId);
      expect(standings).toHaveLength(size);
      expect(totalTickets).toBe(r.tickets);
      expect(standings.some((s) => s.tickets === 1)).toBe(true);
      expect(reconcileBalances(db)).toEqual([]);
    },
  );

  it('simulated ticks keep the ledger consistent', async () => {
    const { db } = await memoryDb('demo');
    seedDemoFleet(db, { size: 50, distribution: 'whale', seed: 9, at: T0 });
    for (let i = 1; i <= 20; i++) simulateTick(db, 1000 + i, T0 + i * 5 * 60_000);
    expect(reconcileBalances(db)).toEqual([]);
  });
});

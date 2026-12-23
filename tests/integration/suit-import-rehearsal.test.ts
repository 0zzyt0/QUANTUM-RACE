// SQP-050: exercise storage assumptions on disposable files before implementing the Rust importer.
import Database from 'better-sqlite3';
import { constants, copyFileSync, mkdtempSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect, it, onTestFinished } from 'vitest';
import {
  getActiveConfig,
  getEnvironment,
  inspectBackup,
  openDatabase,
  productionWalletSince,
  verifyAuditChain,
} from '@quantum-race/database';
import { getQpBalance, reconcileBalances, recordQp } from '@quantum-race/quantum-economy';
import { getWalletBalance, recordWalletMovement } from '@quantum-race/ticket-engine';
import {
  activateProductionWallet,
  previewWalletTransition,
} from '../../apps/desktop/src/main/wallet-transition.js';
import { T0, viewer } from '../helpers/db.js';

const migrations = fileURLToPath(new URL('../../crates/suit-db/migrations/', import.meta.url));

function applySuitMigrations(db: Database.Database) {
  const files = readdirSync(migrations)
    .filter((file) => file.endsWith('.sql'))
    .sort();
  const record = db.prepare('INSERT INTO database_migrations (id, applied_at) VALUES (?, ?)');
  for (const file of files) {
    db.transaction(() => {
      db.exec(readFileSync(join(migrations, file), 'utf8'));
      record.run(file.slice(0, -4), T0 + 10);
    })();
  }
}

function sandbox() {
  const dir = mkdtempSync(join(tmpdir(), 'suit-import-test-'));
  const handles: Database.Database[] = [];
  onTestFinished(() => {
    for (const db of handles.reverse()) if (db.open) db.close();
    rmSync(dir, { recursive: true, force: true });
  });
  function keep(db: Database.Database) {
    handles.push(db);
    return db;
  }
  async function snapshot(db: Database.Database, name: string) {
    const path = join(dir, name);
    await db.backup(path);
    const copy = keep(new Database(path, { fileMustExist: true }));
    expect(copy.pragma('journal_mode=DELETE', { simple: true })).toBe('delete');
    expect(copy.pragma('quick_check', { simple: true })).toBe('ok');
    expect(copy.pragma('foreign_key_check')).toEqual([]);
    copy.close();
    return path;
  }
  return { dir, keep, snapshot };
}

for (const environment of ['demo', 'production'] as const) {
  it(`migrates only a private copy of committed ${environment} v1 balances, audit and receipts`, async () => {
    const { dir, keep, snapshot } = sandbox();
    const filename = join(dir, 'legacy.sqlite');
    const { db } = await openDatabase({ filename, environment, now: () => T0 });
    const writer = keep(db.$client);
    writer.pragma('wal_autocheckpoint=0');
    getActiveConfig(db, T0);
    const { id: userId } = viewer(db, 1, true);
    if (environment === 'production') {
      const plan = previewWalletTransition(db, T0 + 1);
      if (plan.state !== 'ready') throw new Error(plan.state);
      await activateProductionWallet(db, dir, plan.digest, () => T0 + 1);
    }
    const activation = productionWalletSince(db);
    expect(activation).toBe(environment === 'production' ? T0 + 1 : null);
    writer.pragma('wal_checkpoint(TRUNCATE)');
    const before = readFileSync(filename);
    // Keep v1 open so the following writes are only in the WAL.
    for (const kind of ['giveaway', 'loyalty'] as const) {
      recordQp(db, {
        eventId: kind,
        userId,
        kind,
        amount: kind === 'giveaway' ? 80 : 20,
        actor: 'test',
        source: 'admin_adjustment',
        ruleVersion: getActiveConfig(db, T0 + 2).version,
        at: T0 + 2,
      });
    }
    recordWalletMovement(db, {
      userId,
      eventId: 'reward:1',
      amount: 3,
      source: 'admin_adjustment',
      actor: 'owner',
      at: T0 + 3,
    });
    writer.exec(
      "INSERT INTO twitch_event_receipts VALUES('message:1','chat.test','7001','applied',5,5)",
    );
    const wal = readFileSync(filename + '-wal');
    expect(wal.length).toBeGreaterThan(0);
    const source = keep(new Database(filename, { readonly: true, fileMustExist: true }));
    source.pragma('query_only=ON');
    source.pragma('trusted_schema=OFF');
    writer.exec(
      "BEGIN; INSERT INTO twitch_event_receipts VALUES('pending','chat.test','7001','applied',6,6)",
    );
    const review = await snapshot(source, 'review.sqlite');
    writer.exec('ROLLBACK');
    const info = await inspectBackup(review, environment);
    // Optional bridge to the Rust integration test. Export only this synthetic
    // standalone snapshot, never the live writer or an existing installation.
    const crosscheck = process.env.SUIT_V1_IMPORT_CROSSCHECK;
    if (crosscheck) {
      copyFileSync(review, join(crosscheck, `${environment}.sqlite`), constants.COPYFILE_EXCL);
    }
    expect(info.migrations).toBe(26);
    await expect(
      inspectBackup(review, environment === 'demo' ? 'production' : 'demo'),
    ).rejects.toThrow(/environment/);
    const reviewed = keep(new Database(review, { readonly: true, fileMustExist: true }));
    const staged = await snapshot(reviewed, 'candidate.sqlite');
    reviewed.close();
    const { db: candidate } = await openDatabase({ filename: staged, environment });
    const copy = keep(candidate.$client);
    applySuitMigrations(copy);
    expect(copy.pragma('quick_check', { simple: true })).toBe('ok');
    expect(copy.pragma('foreign_key_check')).toEqual([]);
    expect(getEnvironment(candidate)).toBe(environment);
    expect(productionWalletSince(candidate)).toBe(activation);
    expect(verifyAuditChain(candidate).ok).toBe(true);
    expect(reconcileBalances(candidate)).toEqual([]);
    expect(getQpBalance(candidate, userId)).toEqual({
      giveawayQp: 80,
      loyaltyQp: 20,
      lifetimeGiveawayQp: 80,
      lifetimeLoyaltyQp: 20,
    });
    expect(getWalletBalance(candidate, userId)).toBe(3);
    for (const table of [
      'users',
      'application_settings',
      'audit_logs',
      'reward_rules',
      'quantum_transactions',
      'quantum_balances',
      'ticket_wallet_transactions',
      'twitch_event_receipts',
    ]) {
      const sql = `SELECT * FROM ${table} ORDER BY 1`;
      expect(copy.prepare(sql).all()).toEqual(source.prepare(sql).all());
    }
    expect(() =>
      copy.exec(
        "INSERT INTO twitch_event_receipts VALUES('message:1','chat.test','7001','applied',7,7)",
      ),
    ).toThrow(/DUPLICATE_KEY|UNIQUE/);
    expect(() => copy.exec('UPDATE ticket_wallet_transactions SET amount=5')).toThrow(
      /APPEND_ONLY/,
    );
    const applied = copy.prepare('SELECT id FROM database_migrations WHERE id=?');
    for (const id of ['0026_suit_quarantine', '0027_suit_giveaways']) {
      expect(applied.get(id)).toEqual({ id });
    }
    for (const table of ['suit_giveaways', 'suit_giveaway_entries', 'suit_giveaway_results']) {
      expect(copy.prepare(`SELECT COUNT(*) FROM ${table}`).pluck().get()).toBe(0);
    }
    expect(source.prepare('SELECT COUNT(*) FROM database_migrations').pluck().get()).toBe(26);
    expect(await inspectBackup(review, environment)).toEqual(info);
    expect(readFileSync(filename).equals(before)).toBe(true);
    expect(readFileSync(filename + '-wal').equals(wal)).toBe(true);
  });
}

it('restores a SUIT safety copy and shows why equal balances cannot authorize replacement', async () => {
  const { dir, keep, snapshot } = sandbox();
  const { db } = await openDatabase({
    filename: join(dir, 'suit.sqlite'),
    environment: 'production',
    now: () => T0,
  });
  const target = keep(db.$client);
  applySuitMigrations(target);
  target.exec("INSERT INTO twitch_event_receipts VALUES('old','chat.test','7001','applied',1,1)");
  const safety = keep(
    new Database(await snapshot(target, 'safety.sqlite'), { readonly: true, fileMustExist: true }),
  );
  const restored = keep(
    new Database(await snapshot(safety, 'restore-test.sqlite'), {
      readonly: true,
      fileMustExist: true,
    }),
  );
  const receipts = (conn: Database.Database) =>
    conn.prepare('SELECT * FROM twitch_event_receipts ORDER BY message_id').all();
  expect(receipts(restored)).toEqual(receipts(target));
  expect(restored.prepare('SELECT * FROM database_migrations ORDER BY id').all()).toEqual(
    target.prepare('SELECT * FROM database_migrations ORDER BY id').all(),
  );
  target.exec("INSERT INTO twitch_event_receipts VALUES('new','chat.test','7001','applied',2,2)");
  expect(receipts(target)).not.toEqual(receipts(restored));
  expect(receipts(safety)).toEqual(receipts(restored));
});

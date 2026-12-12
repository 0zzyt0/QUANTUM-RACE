import Database from 'better-sqlite3';
import { eq } from 'drizzle-orm';
import { drizzle, type BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import { existsSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { DomainError, type DataEnvironment } from '@quantum-race/shared';
import * as schema from './schema.js';
import { MIGRATIONS } from './migrations.generated.js';

export type Db = BetterSQLite3Database<typeof schema> & { $client: Database.Database };

export interface OpenDatabaseOptions {
  /** File path, or ':memory:' for tests. */
  filename: string;
  /**
   * Which data environment this file holds. Demo and production data live in
   * DIFFERENT files; opening a file with the wrong environment is refused.
   */
  environment: DataEnvironment;
  /** Directory for automatic pre-migration backups. Defaults to `<db dir>/backups`. */
  backupDir?: string;
  now?: () => number;
}

export interface OpenedDatabase {
  db: Db;
  environment: DataEnvironment;
  appliedMigrations: string[];
  backupPath: string | null;
  close(): void;
}

const ENV_KEY = 'environment';

function applyPragmas(client: Database.Database, inMemory: boolean): void {
  if (!inMemory) client.pragma('journal_mode = WAL');
  client.pragma('foreign_keys = ON');
  // QR-030: with recursive_triggers OFF (SQLite's default), `INSERT OR REPLACE`
  // deletes the conflicting row WITHOUT firing DELETE triggers, bypassing the
  // append-only guards. Migration 0004 also refuses duplicate keys directly.
  client.pragma('recursive_triggers = ON');
  client.pragma('busy_timeout = 5000');
  client.pragma('synchronous = NORMAL');
  if (client.pragma('recursive_triggers', { simple: true }) !== 1) {
    throw new DomainError('INTEGRITY_ERROR', 'SQLite recursive_triggers could not be enabled');
  }
}

const MAX_EXACT = '9007199254740991';
const bad = (col: string, nonNegative = true): string =>
  `typeof(${col}) IS NOT 'integer' OR abs(${col}) > ${MAX_EXACT}` +
  (nonNegative ? ` OR ${col} < 0` : '');

/**
 * Invariants every stored value must satisfy. Databases written by an older
 * build, a manual SQL session or a corrupted copy are refused on open
 * ("fail closed") instead of being silently read with wrong numbers (QR-030).
 */
const STORED_VALUE_CHECKS: ReadonlyArray<{ name: string; sql: string }> = [
  {
    name: 'quantum_transactions',
    sql: `SELECT COUNT(*) FROM quantum_transactions WHERE ${bad('amount', false)} OR amount = 0
            OR ${bad('rule_version')} OR ${bad('created_at')} OR kind NOT IN ('giveaway','loyalty')`,
  },
  {
    name: 'ticket_transactions',
    sql: `SELECT COUNT(*) FROM ticket_transactions WHERE ${bad('amount', false)} OR amount = 0 OR ${bad('created_at')}`,
  },
  {
    name: 'ticket_wallet_transactions',
    sql: `SELECT COUNT(*) FROM ticket_wallet_transactions WHERE ${bad('amount', false)} OR amount = 0 OR ${bad('created_at')}`,
  },
  {
    name: 'quantum_balances',
    sql: `SELECT COUNT(*) FROM quantum_balances WHERE ${bad('giveaway_qp')} OR ${bad('loyalty_qp')}
            OR ${bad('lifetime_giveaway_qp')} OR ${bad('lifetime_loyalty_qp')}`,
  },
  {
    name: 'ticket_balances',
    sql: `SELECT COUNT(*) FROM ticket_balances WHERE ${bad('tickets')} OR ${bad('loyalty_bonus_tickets')}`,
  },
  {
    name: 'quiz_results',
    sql: `SELECT COUNT(*) FROM quiz_results WHERE ${bad('tickets_awarded')} OR ${bad('position')} OR position < 1`,
  },
  {
    name: 'giveaway_seasons',
    sql: `SELECT COUNT(*) FROM giveaway_seasons WHERE ${bad('opens_at')} OR ${bad('closes_at')} OR ${bad('draw_at')}`,
  },
  {
    name: 'reward_rules',
    sql: `SELECT COUNT(*) FROM reward_rules WHERE ${bad('version')} OR version < 1 OR CASE WHEN json_valid(config_json)
            THEN json_extract(config_json, '$.version') IS NOT version ELSE 1 END`,
  },
  {
    name: 'environment',
    sql: `SELECT COUNT(*) FROM application_settings WHERE key = 'environment' AND value_json NOT IN ('"production"', '"demo"')`,
  },
];

/** Throws INTEGRITY_ERROR listing every table that holds an invalid stored value. */
export function assertStoredValues(client: Database.Database): void {
  const failing: string[] = [];
  for (const check of STORED_VALUE_CHECKS) {
    const n = client.prepare(check.sql).pluck().get() as number;
    if (n > 0) failing.push(`${check.name} (${n})`);
  }
  if (failing.length > 0) {
    throw new DomainError('INTEGRITY_ERROR', 'Database holds invalid stored values', {
      tables: failing,
    });
  }
}

/** Corruption detection: throws if SQLite's quick integrity check fails. */
export function assertIntegrity(client: Database.Database): void {
  const rows = client.pragma('quick_check') as Array<{ quick_check: string }>;
  const ok = rows.length === 1 && rows[0]?.quick_check === 'ok';
  if (!ok) {
    throw new DomainError('INTEGRITY_ERROR', 'Database integrity check failed', {
      results: rows.map((r) => r.quick_check).slice(0, 10),
    });
  }
}

function pendingMigrations(client: Database.Database): typeof MIGRATIONS {
  client.exec(
    'CREATE TABLE IF NOT EXISTS database_migrations (id TEXT PRIMARY KEY NOT NULL, applied_at INTEGER NOT NULL)',
  );
  const applied = new Set(
    (client.prepare('SELECT id FROM database_migrations').all() as Array<{ id: string }>).map(
      (r) => r.id,
    ),
  );
  return MIGRATIONS.filter((m) => !applied.has(m.id));
}

/** Returns false for a file that has not been bound yet. */
function checkEnvironmentBinding(client: Database.Database, expected: DataEnvironment): boolean {
  const row = client
    .prepare('SELECT value_json FROM application_settings WHERE key = ?')
    .get(ENV_KEY) as { value_json: string } | undefined;
  if (!row) return false;
  // Use the same canonical encodings as the SQLite guard and stored-value checks.
  if (row.value_json !== '"demo"' && row.value_json !== '"production"') {
    throw new DomainError('INTEGRITY_ERROR', 'invalid database environment');
  }
  const stored = row.value_json === '"demo"' ? 'demo' : 'production';
  if (stored !== expected) {
    throw new DomainError(
      stored === 'demo' ? 'DEMO_ONLY' : 'PRODUCTION_ONLY',
      `Database file belongs to the "${stored}" environment, refused to open as "${expected}"`,
    );
  }
  return true;
}

export async function openDatabase(opts: OpenDatabaseOptions): Promise<OpenedDatabase> {
  const now = opts.now ?? Date.now;
  const inMemory = opts.filename === ':memory:';
  const existed = !inMemory && existsSync(opts.filename);
  if (!inMemory) mkdirSync(dirname(opts.filename), { recursive: true });

  const client = new Database(opts.filename);
  try {
    // WAL, automatic backups and migrations can all persist changes before open returns.
    if (
      existed &&
      client
        .prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='application_settings'")
        .get()
    ) {
      checkEnvironmentBinding(client, opts.environment);
    }
    applyPragmas(client, inMemory);
    if (existed) assertIntegrity(client);

    const pending = pendingMigrations(client);
    let backupPath: string | null = null;
    if (existed && pending.length > 0) {
      const dir = opts.backupDir ?? join(dirname(opts.filename), 'backups');
      mkdirSync(dir, { recursive: true });
      backupPath = join(dir, `pre-migration-${now()}.sqlite`);
      await client.backup(backupPath);
    }

    const insert = client.prepare('INSERT INTO database_migrations (id, applied_at) VALUES (?, ?)');
    for (const m of pending) {
      client.transaction(() => {
        for (const stmt of m.sql.split('--> statement-breakpoint')) {
          if (stmt.trim()) client.exec(stmt);
        }
        insert.run(m.id, now());
      })();
    }

    // Bind new files and recheck the environment after any asynchronous backup.
    if (!checkEnvironmentBinding(client, opts.environment)) {
      client
        .prepare('INSERT INTO application_settings (key, value_json, updated_at) VALUES (?, ?, ?)')
        .run(ENV_KEY, JSON.stringify(opts.environment), now());
    }

    assertStoredValues(client);

    const db = drizzle(client, { schema }) as Db;
    return {
      db,
      environment: opts.environment,
      appliedMigrations: pending.map((m) => m.id),
      backupPath,
      close: () => client.close(),
    };
  } catch (e) {
    client.close();
    throw e;
  }
}

/** Returns the environment the DB file is bound to. */
export function getEnvironment(db: Db): DataEnvironment {
  // Query builder (not $client) so this also works inside a transaction object.
  const row = db
    .select({ v: schema.applicationSettings.valueJson })
    .from(schema.applicationSettings)
    .where(eq(schema.applicationSettings.key, ENV_KEY))
    .get();
  if (!row) throw new DomainError('INTEGRITY_ERROR', 'environment setting missing');
  return JSON.parse(row.v) as DataEnvironment;
}

export function assertDemo(db: Db): void {
  if (getEnvironment(db) !== 'demo') {
    throw new DomainError(
      'DEMO_ONLY',
      'This operation is only allowed on the isolated demo database',
    );
  }
}

/** Online backup to a file (used by Backup & Restore). */
export async function backupTo(db: Db, destination: string): Promise<void> {
  mkdirSync(dirname(destination), { recursive: true });
  await db.$client.backup(destination);
}

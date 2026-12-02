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
  client.pragma('busy_timeout = 5000');
  client.pragma('synchronous = NORMAL');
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

export async function openDatabase(opts: OpenDatabaseOptions): Promise<OpenedDatabase> {
  const now = opts.now ?? Date.now;
  const inMemory = opts.filename === ':memory:';
  const existed = !inMemory && existsSync(opts.filename);
  if (!inMemory) mkdirSync(dirname(opts.filename), { recursive: true });

  const client = new Database(opts.filename);
  try {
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

    // Environment guard: bind the file to production or demo on first open.
    const row = client
      .prepare('SELECT value_json FROM application_settings WHERE key = ?')
      .get(ENV_KEY) as { value_json: string } | undefined;
    if (!row) {
      client
        .prepare('INSERT INTO application_settings (key, value_json, updated_at) VALUES (?, ?, ?)')
        .run(ENV_KEY, JSON.stringify(opts.environment), now());
    } else {
      const stored = JSON.parse(row.value_json) as DataEnvironment;
      if (stored !== opts.environment) {
        throw new DomainError(
          stored === 'demo' ? 'DEMO_ONLY' : 'PRODUCTION_ONLY',
          `Database file belongs to the "${stored}" environment, refused to open as "${opts.environment}"`,
        );
      }
    }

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

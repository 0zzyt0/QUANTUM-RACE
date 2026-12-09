import Database from 'better-sqlite3';
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { lstat, link, rm } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { DomainError, type DataEnvironment } from '@quantum-race/shared';
import { assertIntegrity, assertStoredValues, backupTo, type Db } from './connection.js';
import { MIGRATIONS } from './migrations.generated.js';

export interface BackupInfo {
  environment: DataEnvironment;
  bytes: number;
  sha256: string;
  migrations: number;
}

async function digest(filename: string): Promise<string> {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(filename)) hash.update(chunk);
  return hash.digest('hex');
}

/** Inspect without migrating, repairing or binding an unknown database. */
export async function inspectBackup(filename: string, expected: DataEnvironment): Promise<BackupInfo> {
  const stat = await lstat(filename);
  if (!stat.isFile() || stat.size === 0) {
    throw new DomainError('INVALID_ARGUMENT', 'Not a regular database backup');
  }
  const client = new Database(filename, { readonly: true, fileMustExist: true });
  try {
    client.pragma('query_only = ON');
    client.pragma('trusted_schema = OFF');
    assertIntegrity(client);
    const mode = client
      .prepare("SELECT value_json FROM application_settings WHERE key = 'environment'")
      .pluck()
      .get();
    if (mode !== JSON.stringify(expected)) {
      throw new DomainError('INVALID_ARGUMENT', 'Backup belongs to a different environment');
    }
    const ids = client.prepare('SELECT id FROM database_migrations').pluck().all();
    const known = new Set(MIGRATIONS.map((m) => m.id));
    if (ids.length !== known.size || ids.some((id) => !known.has(String(id)))) {
      throw new DomainError('INVALID_ARGUMENT', 'Backup schema does not match this build');
    }
    assertStoredValues(client);
    if (client.pragma('foreign_key_check').length !== 0) {
      throw new DomainError('INTEGRITY_ERROR', 'Backup has broken foreign keys');
    }
  } finally {
    client.close();
  }
  return {
    environment: expected,
    bytes: stat.size,
    sha256: await digest(filename),
    migrations: MIGRATIONS.length,
  };
}

/** Online SQLite snapshot, verified before publication; never overwrites a file. */
export async function createBackup(
  db: Db,
  destination: string,
  environment: DataEnvironment,
): Promise<BackupInfo> {
  const temp = join(dirname(destination), '.qr-backup-' + randomUUID() + '.sqlite');
  try {
    await backupTo(db, temp);
    const info = await inspectBackup(temp, environment);
    // Atomic no-clobber publication in the same directory.
    await link(temp, destination);
    return info;
  } finally {
    await rm(temp, { force: true });
  }
}

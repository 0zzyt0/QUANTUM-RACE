import Database from 'better-sqlite3';
import { createHash, randomUUID } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { lstat, link, rm, copyFile, rename } from 'node:fs/promises';
import { constants } from 'node:fs';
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

/** A portable backup cannot depend on uncheckpointed journal contents. */
async function assertNoJournal(filename: string): Promise<void> {
  for (const suffix of ['-wal', '-journal']) {
    try {
      const stat = await lstat(filename + suffix);
      if (!stat.isFile() || stat.size > 0) {
        throw new DomainError('INVALID_ARGUMENT', 'Backup depends on an external journal');
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
  }
}

/** Inspect without migrating, repairing or binding an unknown database. */
export async function inspectBackup(
  filename: string,
  expected: DataEnvironment,
): Promise<BackupInfo> {
  const stat = await lstat(filename);
  if (!stat.isFile() || stat.size === 0) {
    throw new DomainError('INVALID_ARGUMENT', 'Not a regular database backup');
  }
  await assertNoJournal(filename);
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
    const violations = client.pragma('foreign_key_check');
    if (!Array.isArray(violations) || violations.length !== 0) {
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
    const snapshot = new Database(temp, { fileMustExist: true });
    try {
      if (snapshot.pragma('journal_mode = DELETE', { simple: true }) !== 'delete') {
        throw new DomainError('INTEGRITY_ERROR', 'Could not make backup self-contained');
      }
    } finally {
      snapshot.close();
    }
    const info = await inspectBackup(temp, environment);
    // Atomic no-clobber publication in the same directory.
    await link(temp, destination);
    return info;
  } finally {
    await rm(temp, { force: true });
  }
}

/** Stage a self-contained snapshot before the owner confirms the restore. */
export async function stageDemoRestore(source: string, staged: string): Promise<BackupInfo> {
  const stat = await lstat(source);
  if (!stat.isFile() || stat.size === 0 || stat.size > 2 * 1024 ** 3) {
    throw new DomainError('INVALID_ARGUMENT', 'Invalid backup file');
  }
  await assertNoJournal(source);
  await copyFile(source, staged, constants.COPYFILE_EXCL);
  try {
    return await inspectBackup(staged, 'demo');
  } catch (error) {
    await rm(staged, { force: true });
    throw error;
  }
}

/**
 * Replace a CLOSED demo database. A durable safety snapshot must already exist.
 * The caller owns the staged file and must reopen the previous copy on failure.
 */
export async function replaceClosedDemo(
  staged: string,
  destination: string,
  safety: string,
  expectedHash: string,
): Promise<void> {
  const info = await inspectBackup(staged, 'demo');
  if (info.sha256 !== expectedHash) {
    throw new DomainError('INTEGRITY_ERROR', 'Staged backup changed');
  }
  await inspectBackup(safety, 'demo');
  // A read-only connection to a WAL-mode file can leave SHM behind even
  // after closing. Open exclusively for maintenance, checkpoint and switch
  // to DELETE mode; SQLite itself refuses if another connection holds a lock.
  const target = new Database(destination, { fileMustExist: true });
  try {
    const mode = target
      .prepare("SELECT value_json FROM application_settings WHERE key = 'environment'")
      .pluck()
      .get();
    if (mode !== '"demo"') {
      throw new DomainError('INVALID_ARGUMENT', 'Target is not DEMO');
    }
    const journal = target.pragma('journal_mode = DELETE', { simple: true });
    if (journal !== 'delete') {
      throw new DomainError('INVALID_ARGUMENT', 'Could not close WAL journal');
    }
  } finally {
    target.close();
  }
  // Never remove a nonempty WAL or SHM ourselves.
  for (const suffix of ['-wal', '-shm']) {
    try {
      const stat = await lstat(destination + suffix);
      if (stat.size > 0) {
        throw new DomainError('INVALID_ARGUMENT', 'Database sidecar still present');
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
  }
  await rename(staged, destination);
}

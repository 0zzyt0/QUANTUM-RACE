import { mkdir, readdir, lstat, unlink } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import type { DataEnvironment } from '@quantum-race/shared';
import { createBackup, inspectBackup } from './backup.js';
import type { Db } from './connection.js';

const DAY_MS = 86_400_000;

export interface ScheduledBackup {
  name: string;
  createdAt: number;
  bytes: number;
}

/** Only recognize files created by this scheduler, never manual or safety copies. */
export async function listScheduledBackups(
  root: string,
  mode: DataEnvironment,
): Promise<ScheduledBackup[]> {
  const dir = join(root, mode);
  await mkdir(dir, { recursive: true });
  const result: ScheduledBackup[] = [];
  for (const entry of await readdir(dir, { withFileTypes: true })) {
    const match = /^auto-(\d{13})-[a-f0-9-]{36}\.sqlite$/.exec(entry.name);
    if (!entry.isFile() || !match) continue;
    const stat = await lstat(join(dir, entry.name));
    if (!stat.isFile()) continue;
    result.push({ name: entry.name, createdAt: Number(match[1]), bytes: stat.size });
  }
  return result.sort((a, b) => b.createdAt - a.createdAt);
}

/** At most one daily backup for the open environment; tolerate wall clock rollback. */
export async function runDailyBackup(
  db: Db,
  root: string,
  mode: DataEnvironment,
  now: number,
): Promise<boolean> {
  const history = await listScheduledBackups(root, mode);
  if (!Number.isSafeInteger(now) || now < 1_000_000_000_000 || now > 9_999_999_999_999) {
    throw new RangeError('Invalid backup timestamp');
  }
  if (history.some((entry) => entry.createdAt <= now && now - entry.createdAt < DAY_MS)) {
    return false;
  }
  const filename = join(root, mode, `auto-${now}-${randomUUID()}.sqlite`);
  await createBackup(db, filename, mode);
  return true;
}

/** Prune only scheduler-owned copies, after verifying the newest recovery point. */
export async function pruneScheduledBackups(
  root: string,
  mode: DataEnvironment,
  keep: number,
): Promise<number> {
  if (!Number.isInteger(keep) || keep < 2 || keep > 365) {
    throw new RangeError('Invalid backup retention');
  }
  const history = await listScheduledBackups(root, mode);
  if (history.length <= keep) return 0;
  const dir = join(root, mode);
  for (const entry of history.slice(0, keep)) {
    await inspectBackup(join(dir, entry.name), mode);
  }
  let removed = 0;
  for (const entry of history.slice(keep)) {
    const file = join(dir, entry.name);
    await inspectBackup(file, mode);
    await unlink(file);
    removed += 1;
  }
  return removed;
}

/** Owner-approved ordinary retention: 90 elapsed days, not 90 files.
 * Preserve the last verified recovery point if no recent copy exists.
 * Manual and pre-restore safety copies require separate review.
 */
export const BACKUP_RETENTION_DAYS = 90;

export async function pruneExpiredScheduledBackups(
  root: string,
  mode: DataEnvironment,
  now: number,
): Promise<number> {
  if (!Number.isSafeInteger(now) || now < 1_000_000_000_000 || now > 9_999_999_999_999) {
    throw new RangeError('Invalid backup timestamp');
  }
  const history = await listScheduledBackups(root, mode);
  const cutoff = now - BACKUP_RETENTION_DAYS * DAY_MS;
  const recent = history.filter((entry) => entry.createdAt > cutoff && entry.createdAt <= now);
  const expired = history.filter((entry) => entry.createdAt <= cutoff);
  if (!expired.length) return 0;
  if (!recent.length) throw new Error('No recent recovery point; retention suspended');
  const dir = join(root, mode);
  await inspectBackup(join(dir, recent[0]!.name), mode);
  for (const entry of expired) {
    await inspectBackup(join(dir, entry.name), mode);
  }
  for (const entry of expired) {
    await unlink(join(dir, entry.name));
  }
  return expired.length;
}

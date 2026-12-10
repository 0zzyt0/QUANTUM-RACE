import { describe, expect, it } from 'vitest';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  createBackup,
  listScheduledBackups,
  pruneScheduledBackups,
  pruneExpiredScheduledBackups,
  runDailyBackup,
} from '@quantum-race/database';
import { memoryDb, T0 } from '../helpers/db.js';

const DAY = 86_400_000;

describe('QR-020 scheduled backup retention', () => {
  it('creates daily backups and separates environments and manual files', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'qr-scheduled-'));
    const demo = await memoryDb('demo');
    const prod = await memoryDb('production');
    try {
      expect(await runDailyBackup(demo.db, dir, 'demo', T0)).toBe(true);
      expect(await runDailyBackup(demo.db, dir, 'demo', T0 + DAY - 1)).toBe(false);
      expect(await runDailyBackup(demo.db, dir, 'demo', T0 + DAY)).toBe(true);
      expect(await runDailyBackup(demo.db, dir, 'demo', T0 + 2 * DAY)).toBe(true);
      expect(await runDailyBackup(prod.db, dir, 'production', T0)).toBe(true);
      await createBackup(demo.db, join(dir, 'demo', 'manual.sqlite'), 'demo');
      expect(await pruneScheduledBackups(dir, 'demo', 2)).toBe(1);
      expect((await listScheduledBackups(dir, 'demo')).map((r) => r.createdAt)).toEqual([
        T0 + 2 * DAY,
        T0 + DAY,
      ]);
      expect(await listScheduledBackups(dir, 'production')).toHaveLength(1);
      const { access } = await import('node:fs/promises');
      await expect(access(join(dir, 'demo', 'manual.sqlite'))).resolves.toBeUndefined();
    } finally {
      demo.opened.close();
      prod.opened.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('does not prune when a retained recovery point is corrupt', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'qr-retention-'));
    const { opened, db } = await memoryDb('demo');
    try {
      for (let i = 0; i < 3; i++) {
        await runDailyBackup(db, dir, 'demo', T0 + i * DAY);
      }
      const history = await listScheduledBackups(dir, 'demo');
      await writeFile(join(dir, 'demo', history[1]!.name), 'corrupt');
      await expect(pruneScheduledBackups(dir, 'demo', 2)).rejects.toThrow();
      expect(await listScheduledBackups(dir, 'demo')).toHaveLength(3);
    } finally {
      opened.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('does not let a future timestamp suppress backups after clock rollback', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'qr-clock-'));
    const { opened, db } = await memoryDb('demo');
    try {
      expect(await runDailyBackup(db, dir, 'demo', T0 + DAY)).toBe(true);
      expect(await runDailyBackup(db, dir, 'demo', T0)).toBe(true);
      expect(await runDailyBackup(db, dir, 'demo', T0 + 1)).toBe(false);
    } finally {
      opened.close();
      await rm(dir, { recursive: true, force: true });
    }
  });
});

describe('90-day scheduled retention', () => {
  it('expires by elapsed days rather than count and retains a recent recovery point', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'qr-retention-days-'));
    const { opened, db } = await memoryDb('demo');
    try {
      await runDailyBackup(db, dir, 'demo', T0);
      await runDailyBackup(db, dir, 'demo', T0 + DAY);
      await expect(pruneExpiredScheduledBackups(dir, 'demo', T0 + 92 * DAY)).rejects.toThrow();
      expect(await listScheduledBackups(dir, 'demo')).toHaveLength(2);
      await runDailyBackup(db, dir, 'demo', T0 + 90 * DAY);
      expect(await pruneExpiredScheduledBackups(dir, 'demo', T0 + 90 * DAY)).toBe(1);
      expect((await listScheduledBackups(dir, 'demo')).map((row) => row.createdAt)).toEqual([
        T0 + 90 * DAY,
        T0 + DAY,
      ]);
    } finally {
      opened.close();
      await rm(dir, { recursive: true, force: true });
    }
  });
});

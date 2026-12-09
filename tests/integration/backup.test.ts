import { describe, expect, it } from 'vitest';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createBackup, inspectBackup, openDatabase, getEnvironment } from '@quantum-race/database';
import { memoryDb, viewer } from '../helpers/db.js';

describe('QR-020 verified SQLite backups', () => {
  it('creates a consistent snapshot without replacing an existing backup', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'qr-backup-'));
    const { opened, db } = await memoryDb('demo');
    try {
      viewer(db, 1);
      const file = join(dir, 'demo.sqlite');
      const info = await createBackup(db, file, 'demo');
      expect(info.bytes).toBeGreaterThan(0);
      expect(info.sha256).toMatch(/^[a-f0-9]{64}$/);
      expect(await inspectBackup(file, 'demo')).toEqual(info);
      viewer(db, 2);
      await expect(createBackup(db, file, 'demo')).rejects.toThrow();
      expect(await inspectBackup(file, 'demo')).toEqual(info);
      const copy = await openDatabase({ filename: file, environment: 'demo' });
      try {
        expect(getEnvironment(copy.db)).toBe('demo');
        expect(copy.db.$client.prepare('SELECT count(*) FROM users').pluck().get()).toBe(1);
      } finally {
        copy.close();
      }
    } finally {
      opened.close();
      await rm(dir, { recursive: true, force: true });
    }
  });

  it('rejects a different environment and damaged files', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'qr-backup-'));
    const { opened, db } = await memoryDb('demo');
    try {
      const file = join(dir, 'demo.sqlite');
      await createBackup(db, file, 'demo');
      await expect(inspectBackup(file, 'production')).rejects.toThrow(/environment/);
      const bad = join(dir, 'bad.sqlite');
      await writeFile(bad, 'not a database');
      await expect(inspectBackup(bad, 'demo')).rejects.toThrow();
      await expect(inspectBackup(join(dir, 'missing.sqlite'), 'demo')).rejects.toThrow();
    } finally {
      opened.close();
      await rm(dir, { recursive: true, force: true });
    }
  });
});

import { describe, expect, it } from 'vitest';
import {
  exportViewerData,
  exportReport,
  pseudonymizeDemoViewer,
  verifyAuditChain,
} from '@quantum-race/database';
import { memoryDb, viewer, T0 } from '../helpers/db.js';
import { upsertViewer } from '@quantum-race/quantum-economy';

describe('QR-020 viewer privacy', () => {
  it('exports only the requested viewer and excludes unrelated identities', async () => {
    const { opened, db } = await memoryDb('demo');
    try {
      const first = viewer(db, 1);
      viewer(db, 2);
      const report = exportViewerData(db, first.twitchUserId);
      expect(JSON.parse(report).viewer.login).toBe('pilot1');
      expect(report).not.toContain('pilot2');
      expect(report).not.toContain('100002');
      expect(() => exportViewerData(db, '999999')).toThrow();
    } finally {
      opened.close();
    }
  });

  it('masks DEMO names idempotently and prevents later events from restoring them', async () => {
    const { opened, db } = await memoryDb('demo');
    try {
      const first = viewer(db, 1);
      const alias = pseudonymizeDemoViewer(db, first.twitchUserId, T0 + 1);
      expect(alias).toMatch(/^private_[a-f0-9]{16}$/);
      expect(pseudonymizeDemoViewer(db, first.twitchUserId, T0 + 2)).toBe(alias);
      const updated = upsertViewer(
        db,
        { twitchUserId: first.twitchUserId, login: 'pilot1', displayName: 'Pilot1' },
        T0 + 3,
      );
      expect(updated.id).toBe(first.id);
      expect(updated.login).toBe(alias);
      expect(JSON.parse(exportReport(db, 'viewers', 'json')).rows).toEqual([]);
      expect(verifyAuditChain(db).ok).toBe(true);
    } finally {
      opened.close();
    }
  });

  it('rejects invalid identifiers and leaves the database unchanged', async () => {
    const { opened, db } = await memoryDb('demo');
    try {
      const first = viewer(db, 1);
      for (const id of ['', 'not-a-number', '1'.repeat(21), '999999']) {
        expect(() => pseudonymizeDemoViewer(db, id, T0 + 1)).toThrow();
        expect(() => exportViewerData(db, id)).toThrow();
      }
      expect(JSON.parse(exportViewerData(db, first.twitchUserId)).viewer.login).toBe('pilot1');
      expect(verifyAuditChain(db).ok).toBe(true);
    } finally {
      opened.close();
    }
  });

  it('refuses production masking without changing the viewer', async () => {
    const { opened, db } = await memoryDb('production');
    try {
      const first = viewer(db, 1);
      expect(() => pseudonymizeDemoViewer(db, first.twitchUserId, T0 + 1)).toThrow();
      expect(JSON.parse(exportViewerData(db, first.twitchUserId)).viewer.login).toBe('pilot1');
    } finally {
      opened.close();
    }
  });
});

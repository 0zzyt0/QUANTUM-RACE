import { describe, expect, it } from 'vitest';
import { assertAdjustmentContext } from '../../apps/desktop/src/main/services.js';
import { memoryDb, viewer, openDecemberSeason } from '../helpers/db.js';

describe('QR-019 adjustment context', () => {
  it('refuses mismatched environments, identities and missing ticket seasons', async () => {
    const { opened, db } = await memoryDb('demo');
    try {
      const first = viewer(db, 1);
      const context = {
        userId: first.id,
        twitchUserId: first.twitchUserId,
        mode: 'demo' as const,
      };
      expect(() => assertAdjustmentContext(db, context, false)).not.toThrow();
      expect(() =>
        assertAdjustmentContext(db, { ...context, mode: 'production' }, false),
      ).toThrow();
      expect(() =>
        assertAdjustmentContext(db, { ...context, twitchUserId: '100002' }, false),
      ).toThrow();
      expect(() => assertAdjustmentContext(db, context, true)).toThrow();
      const season = openDecemberSeason(db);
      expect(() =>
        assertAdjustmentContext(db, { ...context, seasonId: season.id }, true),
      ).not.toThrow();
      expect(() =>
        assertAdjustmentContext(db, { ...context, seasonId: season.id + 1 }, true),
      ).toThrow();
    } finally {
      opened.close();
    }
  });
});

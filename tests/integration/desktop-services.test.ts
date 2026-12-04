import { describe, expect, it } from 'vitest';
import * as svc from '../../apps/desktop/src/main/services';
import { getActiveConfig } from '@quantum-race/database';
import { memoryDb, T0 } from '../helpers/db.js';

describe('desktop service layer (headless)', () => {
  it('builds a consistent dashboard from a demo fleet', async () => {
    const { db } = await memoryDb('demo');
    svc.createMonthly(db, 'Test prize', T0);
    const seeded = svc.demoSeed(db, 50, 'realistic', T0);
    svc.demoTicks(db, 5, T0);
    const d = svc.getDashboard(db, T0);
    expect(d.mode).toBe('demo');
    expect(d.viewers).toBe(50);
    expect(d.season?.state).toBe('OPEN');
    expect(d.season?.prizeSummary).toBe('Test prize');
    expect(d.seasonTickets).toBeGreaterThanOrEqual(seeded.tickets);
    expect(d.dailyGiveawayQp).toHaveLength(14);
    expect(d.health).toMatchObject({ database: 'ok', auditChain: 'ok', ledgerMismatches: 0 });
    const top = d.topPilots[0]!;
    expect(Number(top.probability)).toBeCloseTo((top.tickets / d.seasonTickets) * 100, 1);
  });

  it('refuses to enable a paid advantage without explicit acknowledgement', async () => {
    const { db } = await memoryDb();
    const cfg = structuredClone(getActiveConfig(db, T0));
    cfg.tickets.loyaltyBonus.enabled = true;
    expect(() => svc.saveRules(db, cfg, false, T0)).toThrow(/PAID_ADVANTAGE_ACK_REQUIRED/);
    expect(svc.saveRules(db, cfg, true, T0).tickets.loyaltyBonus.enabled).toBe(true);
    // Disabling again needs no acknowledgement.
    cfg.tickets.loyaltyBonus.enabled = false;
    expect(svc.saveRules(db, cfg, false, T0).version).toBe(3);
  });

  it('viewer search escapes LIKE wildcards', async () => {
    const { db } = await memoryDb('demo');
    svc.demoSeed(db, 10, 'equal', T0);
    expect(svc.listViewers(db, '%', 50, 0).total).toBe(0);
    expect(svc.listViewers(db, '', 50, 0).total).toBe(10);
  });
});

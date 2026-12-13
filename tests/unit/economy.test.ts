import { describe, expect, it } from 'vitest';
import {
  adjustQp,
  awardGiftSubscriptions,
  awardPresence,
  getQpBalance,
  giftLoyaltyQp,
  onSubscription,
  reconcileBalances,
  recordQp,
} from '@quantum-race/quantum-economy';
import { ensurePresencePolicy, getActiveConfig, verifyAuditChain } from '@quantum-race/database';
import { DEFAULT_ECONOMY_CONFIG } from '@quantum-race/shared';
import { memoryDb, T0, viewer, withConfig } from '../helpers/db.js';

const FIVE_MIN = 5 * 60_000;

describe('gift subscription loyalty table (spec §10 defaults)', () => {
  it.each([
    [1, 200],
    [5, 1200],
    [10, 2600],
    [20, 6000],
    [50, 18000],
    [100, 40000],
  ])('x%i → %i QP', (qty, qp) => {
    expect(giftLoyaltyQp(DEFAULT_ECONOMY_CONFIG, qty)).toBe(qp);
  });

  it('non-standard quantities use the largest tier not above them', () => {
    expect(giftLoyaltyQp(DEFAULT_ECONOMY_CONFIG, 7)).toBe(1680); // 7 × 200 × 1.2
    expect(giftLoyaltyQp(DEFAULT_ECONOMY_CONFIG, 3)).toBe(600); // x1 tier
    expect(giftLoyaltyQp(DEFAULT_ECONOMY_CONFIG, 250)).toBe(100000); // x100 tier
  });

  it('rejects zero / fractional quantities', () => {
    expect(() => giftLoyaltyQp(DEFAULT_ECONOMY_CONFIG, 0)).toThrow();
    expect(() => giftLoyaltyQp(DEFAULT_ECONOMY_CONFIG, 1.5)).toThrow();
  });
});

describe('presence rewards', () => {
  it('owner presence policy appends a version and preserves existing balances', async () => {
    const { db, config } = await memoryDb();
    const v = viewer(db, 1);
    const input = {
      userId: v.id,
      startedAt: T0 - FIVE_MIN,
      endedAt: T0,
      method: 'demo' as const,
    };
    awardPresence(db, config, { ...input, eventId: 'old' });
    const before = getQpBalance(db, v.id);
    const next = ensurePresencePolicy(db, T0 + 1);
    expect(next.version).toBe(config.version + 1);
    expect(next.presence.loyaltyQpPerMinute.follower).toBe(10);
    expect(ensurePresencePolicy(db, T0 + 2).version).toBe(next.version);
    expect(getActiveConfig(db, T0)).toEqual(config);
    expect(getQpBalance(db, v.id)).toEqual(before);
    for (const category of ['regular', 'follower', 'tier1', 'tier2', 'tier3'] as const) {
      const r = awardPresence(db, next, {
        ...input,
        startedAt: T0 + FIVE_MIN,
        endedAt: T0 + 2 * FIVE_MIN,
        eventId: 'new-' + category,
        category,
      });
      expect(r.giveawayQp).toBe(0);
      expect(r.loyaltyQp).toBe(
        category === 'regular' ? 0 : next.presence.loyaltyQpPerMinute[category] * 5,
      );
    }
    expect(verifyAuditChain(db).ok).toBe(true);
  });

  it('giveaway QP is identical for every category; multipliers only affect loyalty', async () => {
    const { db, config } = await memoryDb();
    const expected = { regular: 50, follower: 50, tier1: 75, tier2: 100, tier3: 150 } as const;
    let n = 0;
    for (const category of ['regular', 'follower', 'tier1', 'tier2', 'tier3'] as const) {
      const v = viewer(db, n++);
      const r = awardPresence(db, config, {
        eventId: `p-${category}`,
        userId: v.id,
        startedAt: T0 - FIVE_MIN,
        endedAt: T0,
        method: 'demo',
        category,
      });
      expect(r.giveawayQp).toBe(50);
      expect(r.loyaltyQp).toBe(expected[category]);
    }
  });

  it('derives tier from subscription status', async () => {
    const { db, config } = await memoryDb();
    const v = viewer(db, 1);
    onSubscription(db, config, {
      eventId: 's1',
      userId: v.id,
      tier: 'tier3',
      isGift: false,
      at: T0,
    });
    const r = awardPresence(db, config, {
      eventId: 'p1',
      userId: v.id,
      startedAt: T0 - FIVE_MIN,
      endedAt: T0,
      method: 'demo',
    });
    expect(r.loyaltyQp).toBe(150);
    expect(r.giveawayQp).toBe(50);
  });

  it('duplicate presence events are ignored', async () => {
    const { db, config } = await memoryDb();
    const v = viewer(db, 1);
    const input = {
      eventId: 'dup',
      userId: v.id,
      startedAt: T0 - FIVE_MIN,
      endedAt: T0,
      method: 'demo' as const,
    };
    awardPresence(db, config, input);
    expect(awardPresence(db, config, input).status).toBe('duplicate');
    expect(getQpBalance(db, v.id).giveawayQp).toBe(50);
  });

  it('applies the daily giveaway cap per local day', async () => {
    const { db, config } = await memoryDb();
    const capped = withConfig(config, (c) => {
      c.presence.dailyGiveawayQpCap = 120;
    });
    const v = viewer(db, 1);
    const r1 = awardPresence(db, capped, {
      eventId: 'a',
      userId: v.id,
      startedAt: T0 - FIVE_MIN,
      endedAt: T0,
      method: 'demo',
    });
    const r2 = awardPresence(db, capped, {
      eventId: 'b',
      userId: v.id,
      startedAt: T0,
      endedAt: T0 + FIVE_MIN,
      method: 'demo',
    });
    const r3 = awardPresence(db, capped, {
      eventId: 'c',
      userId: v.id,
      startedAt: T0 + FIVE_MIN,
      endedAt: T0 + 2 * FIVE_MIN,
      method: 'demo',
    });
    expect([r1.giveawayQp, r2.giveawayQp, r3.giveawayQp]).toEqual([50, 50, 20]);
    // next local day resets the cap
    const r4 = awardPresence(db, capped, {
      eventId: 'd',
      userId: v.id,
      startedAt: T0 + 86_400_000 - FIVE_MIN,
      endedAt: T0 + 86_400_000,
      method: 'demo',
    });
    expect(r4.giveawayQp).toBe(50);
  });

  it('rejects over-long intervals (no offline catch-up)', async () => {
    const { db, config } = await memoryDb();
    const v = viewer(db, 1);
    expect(() =>
      awardPresence(db, config, {
        eventId: 'x',
        userId: v.id,
        startedAt: T0 - 3600_000,
        endedAt: T0,
        method: 'demo',
      }),
    ).toThrow(/longer than allowed/);
  });
});

describe('subscriptions and gifts', () => {
  it('received gift subs grant no purchase bonus; own subs do', async () => {
    const { db, config } = await memoryDb();
    const a = viewer(db, 1);
    const b = viewer(db, 2);
    expect(
      onSubscription(db, config, {
        eventId: 'e1',
        userId: a.id,
        tier: 'tier1',
        isGift: true,
        at: T0,
      }).loyaltyQp,
    ).toBe(0);
    expect(
      onSubscription(db, config, {
        eventId: 'e2',
        userId: b.id,
        tier: 'tier1',
        isGift: false,
        at: T0,
      }).loyaltyQp,
    ).toBe(500);
  });

  it('gift QP goes to the purchaser as LOYALTY only, once per event', async () => {
    const { db, config } = await memoryDb();
    const g = viewer(db, 1);
    const input = {
      eventId: 'gift-1',
      gifterUserId: g.id,
      isAnonymous: false,
      tier: 'tier1' as const,
      quantity: 10,
      at: T0,
    };
    expect(awardGiftSubscriptions(db, config, input).loyaltyQp).toBe(2600);
    expect(awardGiftSubscriptions(db, config, input).status).toBe('duplicate');
    const bal = getQpBalance(db, g.id);
    expect(bal.loyaltyQp).toBe(2600);
    expect(bal.giveawayQp).toBe(0);
  });

  it('anonymous gifts are recorded without QP', async () => {
    const { db, config } = await memoryDb();
    const r = awardGiftSubscriptions(db, config, {
      eventId: 'anon',
      gifterUserId: null,
      isAnonymous: true,
      tier: 'tier1',
      quantity: 5,
      at: T0,
    });
    expect(r).toEqual({ status: 'applied', loyaltyQp: 0 });
  });
});

describe('ledger integrity', () => {
  it('never allows negative balances', async () => {
    const { db } = await memoryDb();
    const v = viewer(db, 1);
    expect(() =>
      recordQp(db, {
        eventId: 'neg',
        userId: v.id,
        kind: 'giveaway',
        amount: -1,
        source: 'admin_adjustment',
        ruleVersion: 1,
        actor: 't',
        at: T0,
      }),
    ).toThrow(/negative/);
  });

  it('ledger rows are append-only at the database level', async () => {
    const { db } = await memoryDb();
    const v = viewer(db, 1);
    recordQp(db, {
      eventId: 'x',
      userId: v.id,
      kind: 'giveaway',
      amount: 10,
      source: 'demo',
      ruleVersion: 1,
      actor: 't',
      at: T0,
    });
    expect(() => db.$client.exec('UPDATE quantum_transactions SET amount = 999999')).toThrow(
      /APPEND_ONLY/,
    );
    expect(() => db.$client.exec('DELETE FROM quantum_transactions')).toThrow(/APPEND_ONLY/);
  });

  it('manual adjustments require a reason and are audited', async () => {
    const { db } = await memoryDb();
    const v = viewer(db, 1);
    expect(() =>
      adjustQp(db, {
        eventId: 'a1',
        userId: v.id,
        kind: 'giveaway',
        amount: 100,
        ruleVersion: 1,
        actor: 'admin',
        reason: '',
        at: T0,
      }),
    ).toThrow(/reason/);
    adjustQp(db, {
      eventId: 'a2',
      userId: v.id,
      kind: 'giveaway',
      amount: 100,
      ruleVersion: 1,
      actor: 'admin',
      reason: 'stream outage compensation',
      at: T0,
    });
    const audit = db.$client
      .prepare("SELECT action FROM audit_logs WHERE action = 'qp.manual_adjustment'")
      .all();
    expect(audit).toHaveLength(1);
    expect(verifyAuditChain(db).ok).toBe(true);
  });

  it('cached balances reconcile with the ledger', async () => {
    const { db, config } = await memoryDb();
    const v = viewer(db, 1);
    awardPresence(db, config, {
      eventId: 'p',
      userId: v.id,
      startedAt: T0 - FIVE_MIN,
      endedAt: T0,
      method: 'demo',
    });
    expect(reconcileBalances(db)).toEqual([]);
    db.$client.exec(`UPDATE quantum_balances SET giveaway_qp = 9999 WHERE user_id = ${v.id}`);
    expect(reconcileBalances(db)).toEqual([
      { userId: v.id, kind: 'giveaway', cached: '9999', ledger: '50' },
    ]);
  });
});

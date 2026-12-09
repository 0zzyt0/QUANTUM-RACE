/**
 * QR-053 — "Recompensas de Sub": resubs from EventSub, the subscription history,
 * the monthly summary and the DEMO simulator. Loyalty QP only.
 */
import { describe, expect, it } from 'vitest';
import { setEarningControl, type Db } from '@quantum-race/database';
import { getQpBalance } from '@quantum-race/quantum-economy';
import type { Notification } from '@quantum-race/twitch-sdk';
import { processTwitchNotice } from '../../apps/desktop/src/main/twitch-events';
import { simulateSubEvent, subOverview } from '../../apps/desktop/src/main/sub-rewards';
import { memoryDb, T0 } from '../helpers/db.js';

const user = (id: string, name: string) => ({
  userId: id,
  login: name.toLowerCase(),
  displayName: name,
});
const notice = (messageId: string, event: Notification, at = T0) => ({
  messageId,
  sentAt: at,
  event,
});
const qpOf = (db: Db, twitchId: string) => {
  const r = db.$client.prepare('SELECT id FROM users WHERE twitch_user_id = ?').get(twitchId) as
    { id: number } | undefined;
  return r ? getQpBalance(db, r.id) : null;
};

describe('QR-053 subscription rewards', () => {
  it('pays new subs and resubs once (loyalty only), records gifts, gift recipients and ends', async () => {
    const { db, config } = await memoryDb('production');
    const sub = {
      type: 'channel.subscribe',
      ...user('7001', 'Ana'),
      tier: '1000',
      isGift: false,
    } as const;
    expect(processTwitchNotice(db, notice('m1', sub), T0)).toBe('applied');
    const resub = {
      type: 'channel.subscription.message',
      ...user('7002', 'Bruno'),
      tier: '2000',
      months: 14,
    } as const;
    expect(processTwitchNotice(db, notice('m2', resub), T0 + 1)).toBe('applied');
    expect(processTwitchNotice(db, notice('m2', resub), T0 + 2)).toBe('duplicate');
    expect(qpOf(db, '7002')).toMatchObject({
      loyaltyQp: config.subscriptions.eventBonusQp.tier2,
      giveawayQp: 0,
    });
    const gift = {
      type: 'channel.subscription.gift',
      userId: '7003',
      user: { login: 'carla', displayName: 'Carla' },
      tier: '1000',
      quantity: 5,
      anonymous: false,
    } as const;
    processTwitchNotice(db, notice('m3', gift), T0 + 3);
    processTwitchNotice(
      db,
      notice('m4', { ...gift, userId: null, user: null, anonymous: true }),
      T0 + 4,
    );
    processTwitchNotice(
      db,
      notice('m5', {
        type: 'channel.subscribe',
        ...user('7004', 'Dani'),
        tier: '1000',
        isGift: true,
      }),
      T0 + 5,
    );
    processTwitchNotice(
      db,
      notice('m6', { type: 'channel.subscription.end', ...user('7001', 'Ana'), tier: '1000' }),
      T0 + 6,
    );
    const ov = subOverview(db, T0 + 10);
    expect(ov.active).toEqual({ tier1: 1, tier2: 1, tier3: 0, gifted: 1 });
    expect(ov.month).toMatchObject({
      subs: 1,
      resubs: 1,
      giftBundles: 2,
      giftedSubs: 10,
      anonymousGifts: 1,
    });
    expect(ov.recent.map((r) => r.kind)).toEqual(['end', 'gift', 'gift', 'resub', 'sub']);
    const anon = ov.recent.find((r) => r.kind === 'gift' && r.anonymous)!;
    expect(anon).toMatchObject({ name: null, loyaltyQp: 0 });
    expect(ov.recent.find((r) => r.kind === 'resub')).toMatchObject({ months: 14, name: 'Bruno' });
    // Recipients are counted as active subs but not listed one by one.
    expect(ov.recent.some((r) => r.kind === 'gift_received')).toBe(false);
    // Append-only history.
    expect(() => db.$client.prepare('DELETE FROM subscription_events').run()).toThrow(
      /APPEND_ONLY/,
    );
    expect(() => db.$client.prepare('UPDATE subscription_events SET loyalty_qp = 1').run()).toThrow(
      /APPEND_ONLY/,
    );
  });

  it('a resub sent while QP earning is off is recorded as paused and pays nothing', async () => {
    const { db } = await memoryDb('production');
    setEarningControl(db, 'qp', false, 'owner', T0 - 1);
    const resub = {
      type: 'channel.subscription.message',
      ...user('7100', 'Eva'),
      tier: '3000',
      months: 3,
    } as const;
    expect(processTwitchNotice(db, notice('p1', resub), T0)).toBe('paused');
    expect(qpOf(db, '7100')!.loyaltyQp).toBe(0);
    expect(subOverview(db, T0 + 1).recent[0]).toMatchObject({ outcome: 'paused', loyaltyQp: 0 });
  });

  it('the simulator works only in DEMO and uses the same rules', async () => {
    const demo = await memoryDb('demo');
    const r = simulateSubEvent(demo.db, { kind: 'gift', tier: 'tier1', quantity: 10 }, T0);
    expect(r.loyaltyQp).toBe(2600); // default x10 package: 10 × 200 × 1.3
    simulateSubEvent(demo.db, { kind: 'resub', tier: 'tier3' }, T0 + 1);
    const ov = subOverview(demo.db, T0 + 2);
    expect(ov.month).toMatchObject({ giftBundles: 1, giftedSubs: 10, resubs: 1 });
    expect(ov.active.gifted).toBe(10);
    expect(ov.recent.every((x) => x.outcome === 'demo')).toBe(true);
    const prod = await memoryDb('production');
    expect(() => simulateSubEvent(prod.db, { kind: 'sub', tier: 'tier1' }, T0)).toThrow(/DEMO/);
  });
});

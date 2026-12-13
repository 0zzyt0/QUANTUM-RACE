/**
 * QR-053 — "Recompensas de Sub": resubs from EventSub, the subscription history,
 * the monthly summary and the DEMO simulator. Loyalty QP only.
 */
import { describe, expect, it } from 'vitest';
import { getActiveConfig, saveConfig, setEarningControl, type Db } from '@quantum-race/database';
import { getQpBalance } from '@quantum-race/quantum-economy';
import type { Notification } from '@quantum-race/twitch-sdk';
import { processTwitchNotice } from '../../apps/desktop/src/main/twitch-events';
import { simulateSubEvent, subOverview } from '../../apps/desktop/src/main/sub-rewards';
import { localMonthBounds } from '@quantum-race/shared';
import { memoryDb, openDecemberSeason, T0 } from '../helpers/db.js';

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
      anonymousBundles: 1,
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

describe('QR-053 review R1–R4', () => {
  const count = (db: Db, q: string) => (db.$client.prepare(q).get() as { c: number }).c;

  it('R1: month bounds hold in far-east zones, at month and year edges and across DST', () => {
    for (const tz of [
      'Pacific/Kiritimati',
      'Pacific/Auckland',
      'Europe/Madrid',
      'Pacific/Pago_Pago',
    ]) {
      // 1 January 00:30 local → same month, year boundary.
      const jan = localMonthBounds(Date.UTC(2027, 0, 1, 12), tz);
      expect(jan.end).toBeGreaterThan(jan.start);
      const fmt = (ms: number) =>
        new Intl.DateTimeFormat('en-CA', {
          timeZone: tz,
          year: 'numeric',
          month: '2-digit',
          day: '2-digit',
          hour: '2-digit',
          minute: '2-digit',
          hourCycle: 'h23',
        }).format(ms);
      expect(fmt(jan.start)).toMatch(/-01, 00:00$/);
      expect(fmt(jan.end)).toMatch(/-01, 00:00$/);
      expect(fmt(jan.start - 1)).toMatch(/-(28|29|30|31), 23:59$/);
    }
    // Madrid, March (DST starts) and October (DST ends): 31 days ± 1 hour.
    const mar = localMonthBounds(Date.UTC(2027, 2, 15), 'Europe/Madrid');
    expect(mar.end - mar.start).toBe(31 * 86_400_000 - 3_600_000);
    const oct = localMonthBounds(Date.UTC(2027, 9, 15), 'Europe/Madrid');
    expect(oct.end - oct.start).toBe(31 * 86_400_000 + 3_600_000);
  });

  it('R2: a delayed end older than a newer sub never cancels it', async () => {
    const { db } = await memoryDb('production');
    processTwitchNotice(
      db,
      notice(
        's-new',
        { type: 'channel.subscribe', ...user('7200', 'Fer'), tier: '2000', isGift: false },
        T0 + 10,
      ),
      T0 + 10,
    );
    // An end sent earlier but delivered later.
    processTwitchNotice(
      db,
      notice(
        's-old-end',
        { type: 'channel.subscription.end', ...user('7200', 'Fer'), tier: '1000' },
        T0 + 5,
      ),
      T0 + 20,
    );
    expect(subOverview(db, T0 + 30).active).toMatchObject({ tier2: 1, tier1: 0 });
  });

  it('R3: history failure rolls back the reward and the receipt', async () => {
    const { db } = await memoryDb('production');
    // Occupy the history id so the reward's history row fails.
    db.$client
      .prepare(
        "INSERT INTO subscription_events (event_id, kind, loyalty_qp, outcome, at) VALUES ('m-x', 'sub', 0, 'applied', ?)",
      )
      .run(T0);
    const sub = {
      type: 'channel.subscribe',
      ...user('7300', 'Gal'),
      tier: '1000',
      isGift: false,
    } as const;
    expect(() => processTwitchNotice(db, notice('m-x', sub), T0)).toThrow(/APPEND_ONLY/);
    expect(qpOf(db, '7300')).toBeNull(); // viewer not even created
    expect(
      count(db, "SELECT count(*) AS c FROM twitch_event_receipts WHERE message_id = 'm-x'"),
    ).toBe(0);
    expect(count(db, 'SELECT count(*) AS c FROM quantum_transactions')).toBe(0);
  });

  it('R3: INSERT OR REPLACE is refused (recursive triggers off)', async () => {
    const { db } = await memoryDb('production');
    db.$client.pragma('recursive_triggers = OFF'); // REPLACE then skips delete triggers
    expect(db.$client.pragma('recursive_triggers', { simple: true })).toBe(0);
    const ins = (id: string) =>
      db.$client
        .prepare(
          "INSERT OR REPLACE INTO subscription_events (event_id, kind, loyalty_qp, outcome, at) VALUES (?, 'sub', 5, 'applied', ?)",
        )
        .run(id, T0);
    ins('dup');
    expect(() => ins('dup')).toThrow(/APPEND_ONLY/);
    const row = db.$client
      .prepare("SELECT id FROM subscription_events WHERE event_id = 'dup'")
      .get() as { id: number };
    expect(() =>
      db.$client
        .prepare(
          "INSERT OR REPLACE INTO subscription_events (id, event_id, kind, loyalty_qp, outcome, at) VALUES (?, 'other', 'sub', 0, 'applied', ?)",
        )
        .run(row.id, T0),
    ).toThrow(/APPEND_ONLY/);
  });

  it('R3: a delayed resub keeps the rules and switch of its send time; duplicates and privacy', async () => {
    const { db } = await memoryDb('production');
    const season = openDecemberSeason(db);
    const resub = (id: string, uid: string, sent: number) =>
      notice(
        id,
        { type: 'channel.subscription.message', ...user(uid, `U${uid}`), tier: '1000', months: 5 },
        sent,
      );
    const before = getActiveConfig(db, T0).subscriptions.eventBonusQp.tier1;
    // Rules change at T0+100; a resub sent at T0+50 but processed later keeps the old bonus.
    const cfg = getActiveConfig(db, T0);
    saveConfig(
      db,
      {
        ...cfg,
        subscriptions: {
          ...cfg.subscriptions,
          eventBonusQp: { ...cfg.subscriptions.eventBonusQp, tier1: 999 },
        },
      },
      'owner',
      T0 + 100,
    );
    processTwitchNotice(db, resub('r-old', '7400', T0 + 50), T0 + 200);
    expect(qpOf(db, '7400')!.loyaltyQp).toBe(before);
    processTwitchNotice(db, resub('r-new', '7401', T0 + 150), T0 + 200);
    expect(qpOf(db, '7401')!.loyaltyQp).toBe(999);
    // QP switched off at T0+300: a resub sent before still pays, one sent after does not.
    setEarningControl(db, 'qp', false, 'owner', T0 + 300);
    expect(processTwitchNotice(db, resub('r-pre', '7402', T0 + 250), T0 + 400)).toBe('applied');
    expect(processTwitchNotice(db, resub('r-post', '7403', T0 + 350), T0 + 400)).toBe('paused');
    expect(qpOf(db, '7402')!.loyaltyQp).toBe(999);
    expect(qpOf(db, '7403')!.loyaltyQp).toBe(0);
    setEarningControl(db, 'qp', true, 'owner', T0 + 500);
    // Duplicate gift bundle: one reward, one history row.
    const gift = {
      type: 'channel.subscription.gift',
      userId: '7404',
      user: { login: 'h', displayName: 'H' },
      tier: '1000',
      quantity: 10,
      anonymous: false,
    } as const;
    expect(processTwitchNotice(db, notice('g1', gift, T0 + 600), T0 + 600)).toBe('applied');
    expect(processTwitchNotice(db, notice('g1', gift, T0 + 600), T0 + 601)).toBe('duplicate');
    expect(count(db, "SELECT count(*) AS c FROM subscription_events WHERE event_id = 'g1'")).toBe(
      1,
    );
    expect(qpOf(db, '7404')!.loyaltyQp).toBe(2600);
    // Anonymous: no user row, no identity anywhere in the history.
    const users0 = count(db, 'SELECT count(*) AS c FROM users');
    processTwitchNotice(
      db,
      notice('g2', { ...gift, userId: null, user: null, anonymous: true }, T0 + 700),
      T0 + 700,
    );
    expect(count(db, 'SELECT count(*) AS c FROM users')).toBe(users0);
    expect(
      db.$client
        .prepare(
          "SELECT user_id AS u, anonymous AS a FROM subscription_events WHERE event_id = 'g2'",
        )
        .get(),
    ).toEqual({ u: null, a: 1 });
    // Never giveaway QP or tickets.
    expect(count(db, 'SELECT coalesce(sum(giveaway_qp), 0) AS c FROM quantum_balances')).toBe(0);
    expect(
      count(db, `SELECT count(*) AS c FROM ticket_transactions WHERE season_id = ${season.id}`),
    ).toBe(0);
  });
});

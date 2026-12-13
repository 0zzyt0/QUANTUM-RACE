/**
 * QR-036: live Twitch events → economy, with durable receipts.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  openDatabase,
  setEarningControl,
  setSetting,
  twitchEventReceipts,
  type Db,
} from '@quantum-race/database';
import { getQpBalance } from '@quantum-race/quantum-economy';
import type { Notification, SocketCallbacks } from '@quantum-race/twitch-sdk';
import { SubAlertHub } from '@quantum-race/overlay-server';
import {
  lastSubEventId,
  subAlertsSince,
  subAlertAudioEvents,
  subOverview,
} from '../../apps/desktop/src/main/sub-rewards';
import { processTwitchNotice } from '../../apps/desktop/src/main/twitch-events';
import { TwitchEventFeed } from '../../apps/desktop/src/main/twitch-feed';
import { memoryDb, T0 } from '../helpers/db.js';

const sub = (over: Partial<Extract<Notification, { type: 'channel.subscribe' }>> = {}) =>
  ({
    type: 'channel.subscribe',
    userId: '5001',
    login: 'newsub',
    displayName: 'NewSub',
    tier: '1000',
    isGift: false,
    ...over,
  }) as Notification;

const userQp = (db: Db, twitchId: string) => {
  const row = db.$client.prepare('SELECT id FROM users WHERE twitch_user_id = ?').get(twitchId) as
    { id: number } | undefined;
  return row ? getQpBalance(db, row.id) : null;
};

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});

describe('QR-036 processTwitchNotice: durable receipts', () => {
  it('pays a subscription once, also after redelivery and an app restart', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'qr036-'));
    dirs.push(dir);
    const filename = join(dir, 'quantum.sqlite');
    const first = await openDatabase({ filename, environment: 'production', now: () => T0 });
    setSetting(first.db, 'earning_controls', { qp: true, tickets: true }, T0);
    const n = { messageId: 'msg-sub-1', sentAt: T0, event: sub() };
    expect(processTwitchNotice(first.db, n, T0)).toBe('applied');
    const paid = userQp(first.db, '5001')!.loyaltyQp;
    expect(paid).toBeGreaterThan(0);
    expect(processTwitchNotice(first.db, n, T0 + 1)).toBe('duplicate');
    first.close();
    const again = await openDatabase({ filename, environment: 'production', now: () => T0 });
    expect(processTwitchNotice(again.db, n, T0 + 2)).toBe('duplicate');
    expect(userQp(again.db, '5001')!.loyaltyQp).toBe(paid);
    again.close();
  });

  it('an event received while QP is OFF never pays later (QR-033 F1)', async () => {
    const { db } = await memoryDb('production', { earnings: 'default' }); // both OFF
    const n = { messageId: 'msg-sub-2', sentAt: T0, event: sub() };
    expect(processTwitchNotice(db, n, T0)).toBe('paused');
    setEarningControl(db, 'qp', true, 'owner', T0 + 1);
    expect(processTwitchNotice(db, n, T0 + 2)).toBe('duplicate');
    expect(userQp(db, '5001')!.loyaltyQp).toBe(0);
  });

  it('gifts reward the gifter once; anonymous gifts and gift recipients get nothing', async () => {
    const { db } = await memoryDb();
    const gift = {
      type: 'channel.subscription.gift',
      userId: '6001',
      user: { login: 'giver', displayName: 'Giver' },
      tier: '1000',
      quantity: 5,
      anonymous: false,
    } as Notification;
    expect(processTwitchNotice(db, { messageId: 'g1', sentAt: T0, event: gift }, T0)).toBe(
      'applied',
    );
    expect(processTwitchNotice(db, { messageId: 'g1', sentAt: T0, event: gift }, T0)).toBe(
      'duplicate',
    );
    expect(userQp(db, '6001')!.loyaltyQp).toBe(1200);
    const anon = {
      type: 'channel.subscription.gift',
      userId: null,
      user: null,
      tier: '1000',
      quantity: 1,
      anonymous: true,
    } as Notification;
    expect(processTwitchNotice(db, { messageId: 'g2', sentAt: T0, event: anon }, T0)).toBe(
      'applied',
    );
    // The recipient's own subscribe event (is_gift) pays nothing.
    processTwitchNotice(
      db,
      { messageId: 'g3', sentAt: T0, event: sub({ userId: '7001', login: 'lucky', isGift: true }) },
      T0,
    );
    expect(userQp(db, '7001')!.loyaltyQp).toBe(0);
    const receipts = db.select().from(twitchEventReceipts).all();
    expect(receipts.map((r) => r.messageId).sort()).toEqual(['g1', 'g2', 'g3']);
    expect(receipts.find((r) => r.messageId === 'g2')!.twitchUserId).toBeNull();
  });

  it('demo never receives real events; chat is not stored', async () => {
    const demo = await memoryDb('demo');
    expect(processTwitchNotice(demo.db, { messageId: 'd1', sentAt: T0, event: sub() }, T0)).toBe(
      'not_production',
    );
    expect(demo.db.select().from(twitchEventReceipts).all()).toHaveLength(0);
    const { db } = await memoryDb();
    const chat = {
      type: 'channel.chat.message',
      userId: '1',
      login: 'a',
      displayName: 'A',
      chatId: 'c1',
      text: '!qp',
    } as Notification;
    expect(processTwitchNotice(db, { messageId: 'c1', sentAt: T0, event: chat }, T0)).toBe(
      'ignored',
    );
    expect(db.select().from(twitchEventReceipts).all()).toHaveLength(0);
  });

  it('receipts are append-only', async () => {
    const { db } = await memoryDb();
    processTwitchNotice(db, { messageId: 'r1', sentAt: T0, event: sub() }, T0);
    const sql = db.$client;
    expect(() => sql.prepare("UPDATE twitch_event_receipts SET outcome = 'paused'").run()).toThrow(
      /APPEND_ONLY/,
    );
    expect(() => sql.prepare('DELETE FROM twitch_event_receipts').run()).toThrow(/APPEND_ONLY/);
    expect(() =>
      sql
        .prepare(
          "INSERT OR REPLACE INTO twitch_event_receipts VALUES ('r1','x',NULL,'applied',1,1)",
        )
        .run(),
    ).toThrow();
  });
});

/** A fake Twitch EventSub endpoint driven by the test. */
function fakeTwitch() {
  let cb: SocketCallbacks | null = null;
  let opened = 0;
  let seq = 0;
  const now = () => Date.now();
  const frame = (type: string, payload: unknown, extra: Record<string, unknown> = {}) =>
    JSON.stringify({
      metadata: {
        message_id: `m-${++seq}`,
        message_type: type,
        message_timestamp: new Date(now()).toISOString(),
        ...extra,
      },
      payload,
    });
  return {
    get opened() {
      return opened;
    },
    openSocket: (_url: string, callbacks: SocketCallbacks) => {
      opened++;
      cb = callbacks;
      return { close: () => (cb = null) };
    },
    welcome: () =>
      cb?.message(
        frame('session_welcome', {
          session: { id: 'sess1', status: 'connected', keepalive_timeout_seconds: 30 },
        }),
      ),
    notify: (type: string, event: Record<string, unknown>, id: string, sentAt = now()) =>
      cb?.message(
        JSON.stringify({
          metadata: {
            message_id: id,
            message_type: 'notification',
            message_timestamp: new Date(sentAt).toISOString(),
            subscription_type: type,
            subscription_version: '1',
          },
          payload: {
            subscription: {
              id: `sub-${type.replaceAll('.', '_')}`,
              status: 'enabled',
              type,
              version: '1',
              condition: { broadcaster_user_id: '42' },
            },
            event: { broadcaster_user_id: '42', ...event },
          },
        }),
      ),
    drop: () => cb?.closed(),
  };
}

describe('QR-036 TwitchEventFeed', () => {
  function databaseFeed(db: Db, tw: ReturnType<typeof fakeTwitch>, now = () => performance.now()) {
    return new TwitchEventFeed({
      context: () => ({
        clientId: 'abcdefghij1234567890',
        channelId: '42',
        userId: '42',
        token: () => 't',
      }),
      production: () => true,
      apply: async (n, _current, receivedAt) => processTwitchNotice(db, n, receivedAt),
      openSocket: tw.openSocket,
      subscribe: async (_ctx, _session, plan) => `sub-${plan.type.replaceAll('.', '_')}`,
      now,
    });
  }

  it('QR-065: keeps rewards, history and OBS in sync across rollback, reconnect and replay', async () => {
    const { db } = await memoryDb('production', { earnings: 'default' });
    const tw = fakeTwitch();
    let now = 0;
    const feed = databaseFeed(db, tw, () => now);
    const settle = () => new Promise((resolve) => setTimeout(resolve, 0));
    const at = T0 + 10_000;
    const start = lastSubEventId(db);
    const viewer = { user_id: '501', user_login: 'pilot', user_name: 'Pilot', tier: '1000' };
    const gift = () =>
      tw.notify(
        'channel.subscription.gift',
        { ...viewer, total: 5, is_anonymous: false },
        'gift',
        at - 200,
      );
    // Keep all notices inside one Madrid month, even on a month boundary in CI.
    const wall = vi.spyOn(Date, 'now').mockReturnValue(at);
    try {
      setEarningControl(db, 'qp', true, 'owner', at - 500);
      feed.tick();
      tw.welcome();
      await settle();
      db.$client.exec(
        "CREATE TEMP TRIGGER fail_gift BEFORE INSERT ON twitch_event_receipts BEGIN SELECT RAISE(ABORT,'write failure'); END",
      );
      gift();
      await settle();
      expect(lastSubEventId(db)).toBe(start);
      expect(userQp(db, '501')).toBeNull();
      db.$client.exec('DROP TRIGGER fail_gift');
      tw.drop();
      now += 1100;
      feed.tick();
      tw.welcome();
      await settle();
      gift();
      gift();
      tw.notify('channel.subscribe', { ...viewer, is_gift: false }, 'paused', at - 600);
      tw.notify(
        'channel.subscription.message',
        { ...viewer, cumulative_months: 8 },
        'resub',
        at - 100,
      );
      tw.notify(
        'channel.subscribe',
        {
          ...viewer,
          user_id: '502',
          user_login: 'recipient',
          user_name: 'Recipient',
          is_gift: true,
        },
        'received',
        at - 90,
      );
      tw.notify(
        'channel.subscription.gift',
        { ...viewer, user_name: 'Hidden', total: 20, is_anonymous: true },
        'anonymous',
        at - 80,
      );
      await settle();
      expect(feed.diagnostics()).toMatchObject({
        subscriptions: 3,
        giftBundles: 2,
        paused: 1,
        gaps: 1,
        processingErrors: 1,
      });
      expect(db.select().from(twitchEventReceipts).all()).toHaveLength(5);
      expect(userQp(db, '501')).toMatchObject({ loyaltyQp: 1700, giveawayQp: 0 });
      expect(userQp(db, '502')?.loyaltyQp).toBe(0);
      expect(subOverview(db, at).month).toEqual({
        subs: 1,
        resubs: 1,
        giftBundles: 2,
        giftedSubs: 25,
        anonymousBundles: 1,
        loyaltyQp: 1700,
      });
      const { alerts, lastId } = subAlertsSince(db, start, 'g1', { now: at, nextFree: 0 });
      expect(alerts.map((a) => [a.kind, a.name, a.loyaltyQp])).toEqual([
        ['gift', 'Pilot', 1200],
        ['sub', 'Pilot', 0],
        ['resub', 'Pilot', 500],
        ['gift', null, 0],
      ]);
      const hub = new SubAlertHub(() => at);
      hub.update({ mode: 'production', alerts });
      expect(JSON.stringify(hub.current())).not.toMatch(/Hidden|Recipient|user_id|messageId/);
      expect(subAlertAudioEvents(alerts, 'g1', at).map((e) => e.cue)).toEqual(['subs.boost']);
      expect(subAlertAudioEvents(alerts, 'g1', alerts[3]!.showAt).map((e) => e.cue)).toEqual([
        'subs.boost',
        'subs.surge',
        'subs.surge',
        'subs.legendary',
      ]);
      feed.stop();
      feed.tick();
      tw.welcome();
      await settle();
      gift(); // New inbox, same durable receipt.
      await settle();
      expect(feed.diagnostics()?.giftBundles).toBe(0);
      expect(userQp(db, '501')?.loyaltyQp).toBe(1700);
      expect(subAlertsSince(db, lastId, 'g2', { now: at, nextFree: 0 }).alerts).toEqual([]);
    } finally {
      wall.mockRestore();
      feed.stop();
    }
  });

  it('QR-065: an accepted maximum gift size does not blank the OBS queue', async () => {
    const { db } = await memoryDb('production');
    const tw = fakeTwitch();
    const feed = databaseFeed(db, tw);
    try {
      feed.tick();
      tw.welcome();
      await new Promise((r) => setTimeout(r, 0));
      tw.notify(
        'channel.subscription.gift',
        { tier: '1000', is_anonymous: true, total: 10_000 },
        'large',
      );
      tw.notify(
        'channel.subscribe',
        { user_id: '503', user_login: 'pilot', user_name: 'Pilot', tier: '1000', is_gift: false },
        'later',
      );
      await new Promise((r) => setTimeout(r, 0));
      const { alerts } = subAlertsSince(db, 0, 'g1', { now: Date.now(), nextFree: 0 });
      expect(alerts.map((a) => a.quantity)).toEqual([10_000, null]);
      const hub = new SubAlertHub();
      hub.update({ mode: 'production', alerts });
      expect(hub.current().alerts).toHaveLength(2);
      expect(() =>
        hub.update({ mode: 'production', alerts: [{ ...alerts[0]!, quantity: 10_001 }] }),
      ).toThrow(/invalid/);
    } finally {
      feed.stop();
    }
  });

  it('QR-065: permits redelivery after rollback and deduplicates after commit', async () => {
    const { db } = await memoryDb('production');
    const tw = fakeTwitch();
    const feed = databaseFeed(db, tw);
    feed.tick();
    tw.welcome();
    const tick = () => new Promise((r) => setTimeout(r, 0));
    await tick();
    const sentAt = Date.now();
    const deliver = () =>
      tw.notify(
        'channel.subscribe',
        { user_id: '771', user_login: 'retry', user_name: 'Retry', tier: '1000', is_gift: false },
        'retry1',
        sentAt,
      );
    db.$client.exec(
      "CREATE TEMP TRIGGER fail_once BEFORE INSERT ON twitch_event_receipts BEGIN SELECT RAISE(ABORT,'write failure'); END",
    );
    deliver();
    await tick();
    expect(feed.info().error).toBe('processing');
    expect(feed.diagnostics()).toMatchObject({ subscriptions: 0, processingErrors: 1 });
    expect(userQp(db, '771')).toBeNull();
    expect(db.select().from(twitchEventReceipts).all()).toHaveLength(0);
    db.$client.exec('DROP TRIGGER fail_once');
    deliver();
    await tick();
    deliver();
    await tick();
    expect(userQp(db, '771')?.loyaltyQp).toBe(500);
    expect(db.select().from(twitchEventReceipts).all()).toHaveLength(1);
    expect(feed.stats()).toMatchObject({ processed: 1, duplicates: 1 });
    expect(feed.diagnostics()).toMatchObject({ subscriptions: 1, processingErrors: 1 });
    feed.stop();
  });

  it('connects only for a connected broadcaster on the real database, and applies notices', async () => {
    const tw = fakeTwitch();
    let production = true;
    let connected = true;
    const applied: string[] = [];
    const feed = new TwitchEventFeed({
      context: () =>
        connected
          ? { clientId: 'abcdefghij1234567890', channelId: '42', userId: '42', token: () => 't' }
          : null,
      production: () => production,
      apply: async (n) => (applied.push(n.messageId), 'applied'),
      openSocket: tw.openSocket,
      subscribe: async (_ctx, _session, plan) => `sub-${plan.type.replaceAll('.', '_')}`,
    });
    feed.tick();
    expect(feed.info().state).toBe('connecting');
    tw.welcome();
    await new Promise((r) => setTimeout(r, 0)); // subscriptions resolve
    expect(feed.info()).toEqual({ state: 'connected', stream: 'unknown', error: null });
    tw.notify('stream.online', { id: '9', started_at: new Date().toISOString() }, 'n1');
    tw.notify(
      'channel.subscribe',
      { user_id: '77', user_login: 'v', user_name: 'V', tier: '1000', is_gift: false },
      'n2',
    );
    tw.notify(
      'channel.subscribe',
      { user_id: '77', user_login: 'v', user_name: 'V', tier: '1000', is_gift: false },
      'n2',
    ); // redelivered: dropped by the in-memory filter, and by the receipt anyway
    await new Promise((r) => setTimeout(r, 0));
    expect(applied).toEqual(['n1', 'n2']);
    expect(feed.info().stream).toBe('online');

    tw.drop(); // connection lost: a gap, stream state no longer known
    feed.tick();
    expect(feed.info()).toMatchObject({ state: 'reconnecting', stream: 'unknown' });

    production = false; // switched to demo: no feed at all
    feed.tick();
    expect(feed.info().state).toBe('off');
    production = true;
    connected = false;
    feed.tick();
    expect(feed.info().state).toBe('off');
    feed.stop();
  });
});

describe('QR-036 review fixes (E1, E2, E5)', () => {
  it('E1: distinct events are judged by the switch state at EVENT time', async () => {
    const { db } = await memoryDb('production', { earnings: 'default' }); // OFF
    setEarningControl(db, 'qp', true, 'owner', T0 + 10_000);
    // Sent while OFF, processed after ON (queued/delayed): pays nothing.
    expect(
      processTwitchNotice(
        db,
        { messageId: 'e1-a', sentAt: T0 + 5_000, event: sub({ userId: '9101', login: 'early' }) },
        T0 + 20_000,
      ),
    ).toBe('paused');
    expect(userQp(db, '9101')!.loyaltyQp).toBe(0);
    // Sent while ON, processed after OFF: still pays (it happened while ON).
    setEarningControl(db, 'qp', false, 'owner', T0 + 30_000);
    expect(
      processTwitchNotice(
        db,
        { messageId: 'e1-b', sentAt: T0 + 25_000, event: sub({ userId: '9102', login: 'late' }) },
        T0 + 40_000,
      ),
    ).toBe('applied');
    expect(userQp(db, '9102')!.loyaltyQp).toBeGreaterThan(0);
  });

  it('E2: an older subscription end delivered late never clears a newer subscription', async () => {
    const { db } = await memoryDb();
    const end = {
      type: 'channel.subscription.end',
      userId: '9201',
      login: 'renamed',
      displayName: 'Renamed',
      tier: '1000',
    } as Notification;
    processTwitchNotice(
      db,
      { messageId: 's-new', sentAt: T0 + 2_000, event: sub({ userId: '9201', login: 'current' }) },
      T0 + 3_000,
    );
    processTwitchNotice(db, { messageId: 'end-old', sentAt: T0 + 1_000, event: end }, T0 + 4_000);
    const row = db.$client
      .prepare(
        'SELECT s.tier AS tier, u.login AS login FROM subscription_status s JOIN users u ON u.id = s.user_id WHERE u.twitch_user_id = ?',
      )
      .get('9201') as { tier: string | null; login: string };
    expect(row).toEqual({ tier: 'tier1', login: 'current' }); // neither tier nor name went back
    processTwitchNotice(db, { messageId: 'end-new', sentAt: T0 + 5_000, event: end }, T0 + 6_000);
    expect(
      (
        db.$client
          .prepare(
            'SELECT s.tier AS tier FROM subscription_status s JOIN users u ON u.id = s.user_id WHERE u.twitch_user_id = ?',
          )
          .get('9201') as { tier: string | null }
      ).tier,
    ).toBeNull();
  });

  it('E5: a failing effect rolls back the receipt too, and a retry applies once', async () => {
    const { db } = await memoryDb();
    const bad = {
      type: 'channel.subscription.gift',
      userId: '9301',
      user: { login: 'giver', displayName: 'Giver' },
      tier: '1000',
      quantity: 0, // the economy refuses it
      anonymous: false,
    } as Notification;
    expect(() =>
      processTwitchNotice(db, { messageId: 'g-x', sentAt: T0, event: bad }, T0),
    ).toThrow();
    expect(db.select().from(twitchEventReceipts).all()).toHaveLength(0);
    expect(userQp(db, '9301')).toBeNull(); // the viewer upsert rolled back as well
    const good = { ...bad, quantity: 1 } as Notification;
    expect(processTwitchNotice(db, { messageId: 'g-x', sentAt: T0, event: good }, T0)).toBe(
      'applied',
    );
    expect(processTwitchNotice(db, { messageId: 'g-x', sentAt: T0, event: good }, T0)).toBe(
      'duplicate',
    );
  });
});

describe('QR-036 review fixes (E3, E4): feed fencing and recovery', () => {
  function session(
    live: () => Promise<boolean>,
    apply: () => Promise<unknown> = async () => 'applied',
  ) {
    const tw = fakeTwitch();
    let now = 0;
    const feed = new TwitchEventFeed({
      context: () => ({
        clientId: 'abcdefghij1234567890',
        channelId: '42',
        userId: '42',
        token: () => 't',
      }),
      production: () => true,
      apply,
      live,
      now: () => now,
      openSocket: tw.openSocket,
      subscribe: async (_c, _s, plan) => `sub-${plan.type.replaceAll('.', '_')}`,
    });
    const settle = () => new Promise((r) => setTimeout(r, 0));
    const connect = async () => {
      feed.tick();
      tw.welcome();
      await settle();
      feed.tick();
      await settle();
    };
    const reconnect = async () => {
      tw.drop();
      now += 1_100;
      await connect();
    };
    return { tw, feed, connect, settle, reconnect };
  }

  it('QR-065: refreshes the stream after a gap even after a previous stream notification', async () => {
    const { tw, feed, connect, settle, reconnect } = session(async () => false);
    await connect();
    tw.notify('stream.online', { id: '9', started_at: new Date().toISOString() }, 'online');
    await settle();
    expect(feed.info().stream).toBe('online');
    await reconnect();
    expect(feed.info()).toMatchObject({ state: 'connected', stream: 'offline' });
    feed.stop();
  });

  it('QR-065: ignores a Helix response left in flight across a gap', async () => {
    let finish!: (live: boolean) => void;
    let calls = 0;
    const { feed, connect, reconnect, settle } = session(async () =>
      ++calls === 1 ? new Promise<boolean>((resolve) => (finish = resolve)) : false,
    );
    await connect();
    await reconnect();
    expect(feed.info().stream).toBe('offline');
    finish(true);
    await settle();
    expect(feed.info().stream).toBe('offline');
    feed.stop();
  });

  it('QR-065: a late pre-gap stream receipt cannot replace the refreshed state', async () => {
    let finish!: (outcome: string) => void;
    const { tw, feed, connect, settle, reconnect } = session(
      async () => false,
      async () => new Promise<string>((resolve) => (finish = resolve)),
    );
    await connect();
    tw.notify('stream.online', { id: '9', started_at: new Date().toISOString() }, 'late');
    await reconnect();
    finish('applied');
    await settle();
    expect(feed.info().stream).toBe('offline');
    feed.stop();
  });

  it('QR-065: after a gap, allows failed subscription retries but rejects old stream retries', async () => {
    let calls = 0;
    const { tw, feed, connect, settle, reconnect } = session(
      async () => false,
      async () => {
        if (++calls <= 2) throw new Error('transaction rolled back');
        return 'applied';
      },
    );
    await connect();
    const sentAt = Date.now();
    const deliver = () => {
      tw.notify(
        'stream.online',
        { id: '9', started_at: new Date(sentAt).toISOString() },
        'old-stream',
        sentAt,
      );
      tw.notify(
        'channel.subscribe',
        { user_id: '567', user_login: 'viewer', user_name: 'Viewer', tier: '1000', is_gift: false },
        'old-sub',
        sentAt,
      );
    };
    deliver();
    await settle();
    expect(feed.diagnostics()?.processingErrors).toBe(2);
    await reconnect();
    deliver();
    await settle();
    expect(feed.info().stream).toBe('offline');
    expect(feed.diagnostics()?.subscriptions).toBe(1);
    expect(calls).toBe(3);
    feed.stop();
  });

  it('QR-065: a current stream event wins over the simultaneous Helix check', async () => {
    let finish!: (live: boolean) => void;
    const { tw, feed, connect, settle } = session(
      async () => new Promise<boolean>((resolve) => (finish = resolve)),
    );
    await connect();
    tw.notify('stream.online', { id: '9', started_at: new Date().toISOString() }, 'current');
    await settle();
    finish(false);
    await settle();
    expect(feed.info().stream).toBe('online');
    feed.stop();
  });

  it('QR-065: counts recorded events once per scope without viewer data or extra actions', async () => {
    const tw = fakeTwitch();
    let scope = 'first';
    let production = true;
    let applied = 0;
    const feed = new TwitchEventFeed({
      context: () => ({
        clientId: 'abcdefghij1234567890',
        channelId: '42',
        userId: '42',
        token: () => 't',
      }),
      production: () => production,
      scope: () => scope,
      apply: async () => (++applied === 1 ? 'paused' : 'applied'),
      openSocket: tw.openSocket,
      subscribe: async (_c, _s, plan) => `sub-${plan.type.replaceAll('.', '_')}`,
    });
    feed.tick();
    tw.welcome();
    await new Promise((r) => setTimeout(r, 0));
    const giver = { user_id: '456', user_login: 'giver', user_name: 'Giver', tier: '1000' };
    for (let i = 0; i < 2; i++)
      tw.notify('channel.subscription.gift', { ...giver, total: 5, is_anonymous: false }, 'gift1');
    tw.notify('channel.subscribe', { ...giver, user_id: '567', is_gift: true }, 'sub1');
    await new Promise((r) => setTimeout(r, 0));
    tw.drop();
    expect(feed.diagnostics()).toEqual({
      subscriptions: 1,
      giftBundles: 1,
      paused: 1,
      gaps: 1,
      processingErrors: 0,
      protocolErrors: 0,
    });
    scope = 'second';
    expect(feed.diagnostics()).toBeUndefined();
    expect(feed.info().state).toBe('off');
    feed.tick();
    expect(feed.diagnostics()).toMatchObject({
      subscriptions: 0,
      giftBundles: 0,
      paused: 0,
      gaps: 0,
    });
    production = false;
    expect(feed.diagnostics()).toBeUndefined();
    expect(applied).toBe(2);
    feed.stop();
  });

  it('a notice of a torn-down connection is stale; initial stream state comes from Helix', async () => {
    const tw = fakeTwitch();
    let production = true;
    const checks: Array<() => boolean> = [];
    const feed = new TwitchEventFeed({
      context: () => ({
        clientId: 'abcdefghij1234567890',
        channelId: '42',
        userId: '42',
        token: () => 't',
      }),
      production: () => production,
      apply: async (_n, stillCurrent) => (checks.push(stillCurrent), 'applied'),
      openSocket: tw.openSocket,
      subscribe: async (_c, _s, plan) => `sub-${plan.type.replaceAll('.', '_')}`,
      live: async () => true,
    });
    feed.tick();
    tw.welcome();
    await new Promise((r) => setTimeout(r, 0));
    feed.tick(); // online → seeds the stream state from Helix
    await new Promise((r) => setTimeout(r, 0));
    expect(feed.info()).toMatchObject({ state: 'connected', stream: 'online' });
    tw.notify(
      'channel.subscribe',
      { user_id: '77', user_login: 'v', user_name: 'V', tier: '1000', is_gift: false },
      'q1',
    );
    expect(checks).toHaveLength(1);
    expect(checks[0]!()).toBe(true);
    production = false; // switched to demo before the queued write runs
    feed.tick();
    expect(checks[0]!()).toBe(false); // the queued write must not happen
    feed.stop();
  });

  it('after a revocation it retries the same account once a minute', async () => {
    const tw = fakeTwitch();
    let now = 0;
    let fail = true;
    const feed = new TwitchEventFeed({
      context: () => ({
        clientId: 'abcdefghij1234567890',
        channelId: '42',
        userId: '42',
        token: () => 't',
      }),
      production: () => true,
      apply: async () => 'applied',
      openSocket: tw.openSocket,
      subscribe: async (_c, _s, plan) => {
        if (fail) {
          const { EventSubRequestError } = await import('@quantum-race/twitch-sdk');
          throw new EventSubRequestError(401);
        }
        return `sub-${plan.type.replaceAll('.', '_')}`;
      },
      now: () => now,
    });
    feed.tick();
    tw.welcome();
    await new Promise((r) => setTimeout(r, 0));
    feed.tick();
    expect(feed.info()).toMatchObject({ state: 'error', error: 'authorization' });
    fail = false; // the owner re-authorised the same account
    now += 30_000;
    feed.tick(); // under a minute since the failure: still waiting
    expect(feed.info().state).toBe('error');
    now += 31_000;
    feed.tick(); // a minute later: rebuilds the connection
    tw.welcome();
    await new Promise((r) => setTimeout(r, 0));
    feed.tick();
    expect(feed.info().state).toBe('connected');
    expect(feed.info().error).toBeNull();
    feed.stop();
  });
});

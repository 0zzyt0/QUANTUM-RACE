/**
 * QR-036: live Twitch events → economy, with durable receipts.
 */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import {
  openDatabase,
  setEarningControl,
  setSetting,
  twitchEventReceipts,
  type Db,
} from '@quantum-race/database';
import { getQpBalance } from '@quantum-race/quantum-economy';
import type { Notification, SocketCallbacks } from '@quantum-race/twitch-sdk';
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
    notify: (type: string, event: Record<string, unknown>, id: string) =>
      cb?.message(
        JSON.stringify({
          metadata: {
            message_id: id,
            message_type: 'notification',
            message_timestamp: new Date(now()).toISOString(),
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

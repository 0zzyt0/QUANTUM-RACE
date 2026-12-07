/**
 * QR-013: estimated eligible presence from Twitch chat snapshots.
 */
import { describe, expect, it } from 'vitest';
import { setEarningControl, type Db } from '@quantum-race/database';
import { getQpBalance } from '@quantum-race/quantum-economy';
import { getChatters, getStreamLive, type Chatter } from '@quantum-race/twitch-sdk';
import {
  PresenceTracker,
  awardPresenceBucket,
  type BucketAward,
} from '../../apps/desktop/src/main/presence';
import { memoryDb, T0 } from '../helpers/db.js';

const MIN = 60_000;
const c = (id: string): Chatter => ({ userId: id, login: `v${id}`, displayName: `V${id}` });
const qp = (db: Db, twitchId: string) => {
  const row = db.$client.prepare('SELECT id FROM users WHERE twitch_user_id = ?').get(twitchId) as
    { id: number } | undefined;
  return row ? getQpBalance(db, row.id) : null;
};

describe('QR-013 awardPresenceBucket', () => {
  it('credits each viewer once per interval at the flat giveaway rate', async () => {
    const { db } = await memoryDb();
    const b: BucketAward = { bucketStart: T0, bucketEnd: T0 + 5 * MIN, viewers: [c('1'), c('2')] };
    expect(awardPresenceBucket(db, b)).toEqual({ rewarded: 2, duplicates: 0 });
    expect(awardPresenceBucket(db, b)).toEqual({ rewarded: 0, duplicates: 2 });
    expect(qp(db, '1')!.giveawayQp).toBe(50); // 5 min × 10 QP
  });

  it('with QP OFF the interval is consumed with 0 QP (no catch-up); demo gets nothing', async () => {
    const { db } = await memoryDb('production', { earnings: 'default' });
    const b: BucketAward = { bucketStart: T0, bucketEnd: T0 + 5 * MIN, viewers: [c('1')] };
    awardPresenceBucket(db, b);
    setEarningControl(db, 'qp', true, 'owner', T0 + 6 * MIN);
    expect(awardPresenceBucket(db, b).duplicates).toBe(1);
    expect(qp(db, '1')!.giveawayQp).toBe(0);
    const demo = await memoryDb('demo');
    expect(awardPresenceBucket(demo.db, b)).toEqual({ rewarded: 0, duplicates: 0 });
  });
});

describe('QR-013 PresenceTracker', () => {
  function rig() {
    let now = T0 - (T0 % (5 * MIN)) + 10_000; // 10 s after a boundary
    let live = true;
    let chatters: Chatter[] = [];
    let fail = false;
    const awarded: BucketAward[] = [];
    const t = new PresenceTracker({
      context: () => ({
        clientId: 'abcdefghij1234567890',
        channelId: '42',
        userId: '42',
        token: () => 't',
      }),
      botUserId: () => '99',
      production: () => true,
      intervalMinutes: () => 5,
      award: async (b) => (awarded.push(b), { rewarded: b.viewers.length, duplicates: 0 }),
      live: async () => {
        if (fail) throw new Error('down');
        return live;
      },
      chatters: async () => chatters,
      now: () => now,
    });
    return {
      t,
      awarded,
      next: () => (now += 5 * MIN),
      set: (o: { live?: boolean; chatters?: Chatter[]; fail?: boolean }) => {
        if (o.live !== undefined) live = o.live;
        if (o.chatters) chatters = o.chatters;
        if (o.fail !== undefined) fail = o.fail;
      },
    };
  }

  it('rewards only viewers seen at both ends of a live interval, never the bot or streamer', async () => {
    const r = rig();
    r.set({ chatters: [c('1'), c('2'), c('42'), c('99')] });
    await r.t.tick();
    expect(r.t.info().state).toBe('waiting');
    await r.t.tick(); // same interval: nothing new
    r.next();
    r.set({ chatters: [c('1'), c('3'), c('42'), c('99')] });
    await r.t.tick();
    expect(r.awarded).toHaveLength(1);
    expect(r.awarded[0]!.viewers.map((v) => v.userId)).toEqual(['1']);
    expect(r.awarded[0]!.bucketEnd - r.awarded[0]!.bucketStart).toBe(5 * MIN);
    expect(r.t.info()).toMatchObject({ state: 'counting', viewers: 2, lastRewarded: 1 });
  });

  it('a failed snapshot or an offline stream is a gap: no reward, no catch-up', async () => {
    const r = rig();
    r.set({ chatters: [c('1')] });
    await r.t.tick();
    r.next();
    r.set({ fail: true });
    await r.t.tick(); // gap
    expect(r.t.info().state).toBe('error');
    r.next();
    r.set({ fail: false });
    await r.t.tick(); // previous snapshot missing → nothing
    r.next();
    await r.t.tick(); // now rewarded again
    r.next();
    r.set({ live: false });
    await r.t.tick(); // offline at the end → interval not rewarded
    expect(r.awarded).toHaveLength(1);
    expect(r.t.info().state).toBe('offline');
  });
});

describe('QR-013 Helix reads', () => {
  it('paginates chatters, skips malformed entries and reads live state', async () => {
    const pages = [
      {
        data: [
          { user_id: '1', user_login: 'a', user_name: 'A' },
          { user_id: 'x', user_login: 'bad', user_name: 'Bad' },
        ],
        pagination: { cursor: 'c1' },
      },
      { data: [{ user_id: '2', user_login: 'b', user_name: 'B' }], pagination: {} },
    ];
    const urls: string[] = [];
    const transport = (async (url: string) => {
      urls.push(url);
      return new Response(JSON.stringify(pages[urls.length - 1]), { status: 200 });
    }) as unknown as typeof fetch;
    const list = await getChatters('abcdefghij1234567890', 't', '42', '42', transport);
    expect(list.map((x) => x.userId)).toEqual(['1', '2']);
    expect(urls[1]).toContain('after=c1');
    const live = (async () =>
      new Response(JSON.stringify({ data: [{ type: 'live' }] }), {
        status: 200,
      })) as unknown as typeof fetch;
    expect(await getStreamLive('abcdefghij1234567890', 't', '42', live)).toBe(true);
    const off = (async () =>
      new Response(JSON.stringify({ data: [] }), { status: 200 })) as unknown as typeof fetch;
    expect(await getStreamLive('abcdefghij1234567890', 't', '42', off)).toBe(false);
    const denied = (async () => new Response('{}', { status: 401 })) as unknown as typeof fetch;
    await expect(getChatters('abcdefghij1234567890', 't', '42', '42', denied)).rejects.toThrow();
  });
});

describe('QR-013 + review E1: presence needs the switch ON for the whole interval', () => {
  it('an interval during which QP was switched ON pays nothing', async () => {
    const { db } = await memoryDb('production', { earnings: 'default' });
    setEarningControl(db, 'qp', true, 'owner', T0 + 2 * MIN);
    awardPresenceBucket(db, { bucketStart: T0, bucketEnd: T0 + 5 * MIN, viewers: [c('1')] });
    expect(qp(db, '1')!.giveawayQp).toBe(0);
    awardPresenceBucket(db, {
      bucketStart: T0 + 5 * MIN,
      bucketEnd: T0 + 10 * MIN,
      viewers: [c('1')],
    });
    expect(qp(db, '1')!.giveawayQp).toBe(50);
  });
});

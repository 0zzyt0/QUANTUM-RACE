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

const rig = () => rigP();

function rigP() {
  let now = T0 - (T0 % (5 * MIN)) + 10_000; // 10 s after a boundary
  let live = true;
  let chatters: Chatter[] = [];
  let fail = false;
  let scope: string | null = 'db1|me';
  let minutes = 5;
  let gate: Promise<void> | null = null;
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
    scope: () => scope,
    intervalMinutes: () => minutes,
    award: async (b, stillCurrent) => {
      if (!stillCurrent()) return { rewarded: 0, duplicates: 0 };
      awarded.push(b);
      return { rewarded: b.viewers.length, duplicates: 0 };
    },
    live: async () => {
      if (gate) await gate;
      if (fail) throw new Error('down');
      return live;
    },
    chatters: async () => chatters,
    now: () => now,
  });
  return {
    t,
    awarded,
    next: () => (now += minutes * MIN),
    advance: (ms: number) => (now += ms),
    now: () => now,
    setScope: (x: string | null) => (scope = x),
    setMinutes: (m: number) => (minutes = m),
    /** Hold the next Twitch answer until released. */
    hold: () => {
      let release!: () => void;
      gate = new Promise<void>((r) => (release = r));
      return () => {
        gate = null;
        release();
      };
    },
    set: (o: { live?: boolean; chatters?: Chatter[]; fail?: boolean }) => {
      if (o.live !== undefined) live = o.live;
      if (o.chatters) chatters = o.chatters;
      if (o.fail !== undefined) fail = o.fail;
    },
  };
}

describe('QR-013 PresenceTracker', () => {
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

describe('QR-013 second cross-review P1', () => {
  it('a deferred Twitch answer across an account or mode change is discarded', async () => {
    const r = rigP();
    r.set({ chatters: [c('1')] });
    const release = r.hold();
    const pending = r.t.tick();
    r.setScope('db2|me'); // demo and back, or another account, while waiting
    release();
    await pending;
    r.next();
    await r.t.tick(); // the old sample must not start an interval
    expect(r.awarded).toHaveLength(0);
    r.next();
    await r.t.tick();
    expect(r.awarded).toHaveLength(1);
  });

  it('a mode round-trip between two samples pays nothing for that interval', async () => {
    const r = rigP();
    r.set({ chatters: [c('1')] });
    await r.t.tick();
    r.setScope(null);
    await r.t.tick();
    r.setScope('db2|me');
    r.next();
    await r.t.tick();
    expect(r.awarded).toHaveLength(0);
  });

  it('a changed interval length invalidates samples; no overlapping payment', async () => {
    const r = rigP();
    r.set({ chatters: [c('1')] });
    await r.t.tick();
    r.setMinutes(10);
    r.advance(10 * MIN - ((r.now() + 0) % (10 * MIN)) + 5_000); // next 10-min boundary
    await r.t.tick();
    expect(r.awarded).toHaveLength(0);
    r.next();
    await r.t.tick();
    expect(r.awarded).toHaveLength(1);
    expect(r.awarded[0]!.bucketEnd - r.awarded[0]!.bucketStart).toBe(10 * MIN);
  });

  it('a late first sample (far from its boundary) cannot open an interval', async () => {
    const r = rigP();
    r.set({ chatters: [c('1')] });
    r.advance(3 * MIN); // the app started 3 min into the interval
    await r.t.tick();
    expect(r.t.info().state).toBe('waiting');
    r.advance(2 * MIN); // next boundary, on time
    await r.t.tick();
    expect(r.awarded).toHaveLength(0);
    expect(r.t.info().state).toBe('waiting');
    r.next();
    await r.t.tick();
    expect(r.awarded).toHaveLength(1);
  });

  it('pause/resume of the stream: an interval with an offline end pays nobody', async () => {
    const r = rigP();
    r.set({ chatters: [c('1')] });
    await r.t.tick();
    r.next();
    r.set({ live: false });
    await r.t.tick();
    r.next();
    r.set({ live: true });
    await r.t.tick();
    expect(r.awarded).toHaveLength(0);
  });

  it('awardPresenceBucket refuses misaligned or wrong-length intervals and overlaps', async () => {
    const { db } = await memoryDb();
    const v = [c('1')];
    expect(
      awardPresenceBucket(db, { bucketStart: T0 + MIN, bucketEnd: T0 + 6 * MIN, viewers: v }),
    ).toEqual({ rewarded: 0, duplicates: 0 }); // not on a boundary
    expect(
      awardPresenceBucket(db, { bucketStart: T0, bucketEnd: T0 + 10 * MIN, viewers: v }),
    ).toEqual({ rewarded: 0, duplicates: 0 }); // not the configured length
    expect(
      awardPresenceBucket(db, { bucketStart: T0, bucketEnd: T0 + 5 * MIN, viewers: v }).rewarded,
    ).toBe(1);
    awardPresenceBucket(db, { bucketStart: T0 - 5 * MIN, bucketEnd: T0, viewers: [c('2')] });
    // Simulate an earlier interval with different boundaries (rule change).
    db.$client
      .prepare(
        `INSERT INTO presence_intervals (event_id, user_id, category, started_at, ended_at, minutes, method)
         SELECT 'legacy', id, 'regular', ?, ?, 10, 'chatters_snapshot' FROM users WHERE twitch_user_id = '2'`,
      )
      .run(T0 + 5 * MIN, T0 + 15 * MIN);
    expect(
      awardPresenceBucket(db, {
        bucketStart: T0 + 10 * MIN,
        bucketEnd: T0 + 15 * MIN,
        viewers: [c('2')],
      }),
    ).toEqual({ rewarded: 0, duplicates: 1 }); // overlaps the 10-min legacy row
  });
});

describe('QR-051 (T3) presence and rule changes', () => {
  it('an interval during which the rules changed pays nobody, even with the same length', async () => {
    const { saveConfig, getActiveConfig } = await import('@quantum-race/database');
    const { db } = await memoryDb();
    const cfg = getActiveConfig(db, T0);
    // Same interval length, new price, saved in the middle of an interval.
    saveConfig(
      db,
      {
        ...cfg,
        presence: { ...cfg.presence, giveawayQpPerMinute: cfg.presence.giveawayQpPerMinute + 5 },
      },
      'owner',
      T0 + 2 * MIN,
    );
    expect(
      awardPresenceBucket(db, { bucketStart: T0, bucketEnd: T0 + 5 * MIN, viewers: [c('7')] }),
    ).toEqual({ rewarded: 0, duplicates: 0 });
    // The next interval, entirely under the new rules, pays.
    expect(
      awardPresenceBucket(db, {
        bucketStart: T0 + 5 * MIN,
        bucketEnd: T0 + 10 * MIN,
        viewers: [c('7')],
      }).rewarded,
    ).toBe(1);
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
      new Response(JSON.stringify({ data: [{ type: 'live', user_id: '42' }] }), {
        status: 200,
      })) as unknown as typeof fetch;
    expect(await getStreamLive('abcdefghij1234567890', 't', '42', live)).toBe(true);
    for (const data of [
      [null],
      [{}],
      [{ type: 'live', user_id: '77' }],
      [{ type: 'offline', user_id: '42' }],
    ]) {
      const malformed = async () => Response.json({ data });
      await expect(getStreamLive('abcdefghij1234567890', 't', '42', malformed)).rejects.toThrow(
        'Helix read failed',
      );
    }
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

import { getActiveConfig, getEnvironment, type Db } from '@quantum-race/database';
import { awardPresence, upsertViewer } from '@quantum-race/quantum-economy';
import { getChatters, getStreamLive, type Chatter } from '@quantum-race/twitch-sdk';
import type { FeedContext } from './twitch-feed.js';

export interface BucketAward {
  bucketStart: number;
  bucketEnd: number;
  viewers: Chatter[];
}

export interface BucketResult {
  rewarded: number;
  duplicates: number;
}

/**
 * QR-013: credit ESTIMATED eligible presence for one clock-aligned interval to
 * every viewer that Twitch listed in chat at BOTH ends of it while the stream
 * was live. One transaction; one presence row per viewer and interval
 * (`presence:<bucketStart>:<twitchUserId>`), so it can never be paid twice and
 * intervals can never overlap. With QP earning OFF the interval is recorded
 * with 0 QP (no catch-up later). Real database only.
 */
export function awardPresenceBucket(db: Db, input: BucketAward): BucketResult {
  if (getEnvironment(db) !== 'production') return { rewarded: 0, duplicates: 0 };
  return db.transaction((tx) => {
    const t = tx as unknown as Db;
    const config = getActiveConfig(t, input.bucketEnd);
    let rewarded = 0;
    let duplicates = 0;
    for (const c of input.viewers) {
      const v = upsertViewer(
        t,
        { twitchUserId: c.userId, login: c.login, displayName: c.displayName },
        input.bucketEnd,
      );
      const r = awardPresence(t, config, {
        eventId: `presence:${input.bucketStart}:${c.userId}`,
        userId: v.id,
        startedAt: input.bucketStart,
        endedAt: input.bucketEnd,
        method: 'chatters_snapshot',
      });
      if (r.status === 'duplicate') duplicates++;
      else rewarded++;
    }
    return { rewarded, duplicates };
  });
}

interface Snapshot {
  bucket: number;
  live: boolean;
  chatters: Map<string, Chatter>;
}

export interface PresenceDeps {
  /** Broadcaster context (token with moderator:read:chatters) or null. */
  context: () => FeedContext | null;
  /** Bot user id, never rewarded. */
  botUserId: () => string | null;
  production: () => boolean;
  /** Minutes per interval (rules in force). */
  intervalMinutes: () => number;
  /** Apply one interval (through the main serial queue). */
  award: (input: BucketAward) => Promise<BucketResult>;
  live?: (ctx: FeedContext) => Promise<boolean>;
  chatters?: (ctx: FeedContext) => Promise<Chatter[]>;
  now?: () => number;
}

export interface PresenceStatus {
  state: 'off' | 'waiting' | 'counting' | 'offline' | 'error';
  /** Viewers in chat at the last snapshot (estimate), null if unknown. */
  viewers: number | null;
  /** Viewers credited for the last completed interval. */
  lastRewarded: number | null;
}

/**
 * Takes a snapshot (live? + chatters) at every interval boundary and rewards
 * the interval between two consecutive successful live snapshots. A failed or
 * missing snapshot is a gap: that interval pays nobody, and nothing is caught
 * up later. Not «watch time»: an estimate of eligible presence in chat.
 */
export class PresenceTracker {
  private last: Snapshot | null = null;
  private busy = false;
  private timer: ReturnType<typeof setInterval> | null = null;
  private status: PresenceStatus = { state: 'off', viewers: null, lastRewarded: null };

  constructor(private readonly deps: PresenceDeps) {}

  start(): void {
    if (!this.timer) this.timer = setInterval(() => void this.tick(), 15_000);
    void this.tick();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  info(): PresenceStatus {
    return { ...this.status };
  }

  /** Call often; acts once per interval boundary. */
  async tick(): Promise<void> {
    if (this.busy) return;
    const ctx = this.deps.production() ? this.deps.context() : null;
    if (!ctx) {
      this.last = null;
      this.status = { state: 'off', viewers: null, lastRewarded: null };
      return;
    }
    const size = Math.max(1, this.deps.intervalMinutes()) * 60_000;
    const now = (this.deps.now ?? Date.now)();
    const bucket = Math.floor(now / size);
    if (this.last && this.last.bucket === bucket) return;
    this.busy = true;
    try {
      const snap = await this.snapshot(ctx, bucket);
      const prev = this.last;
      this.last = snap;
      if (!snap) {
        this.status = { ...this.status, state: 'error', viewers: null };
        return;
      }
      this.status = {
        ...this.status,
        state: snap.live ? 'counting' : 'offline',
        viewers: snap.live ? snap.chatters.size : null,
      };
      if (!prev || prev.bucket !== bucket - 1 || !prev.live || !snap.live) {
        if (snap.live && (!prev || prev.bucket !== bucket - 1)) this.status.state = 'waiting';
        return;
      }
      const both = [...snap.chatters.values()].filter((c) => prev.chatters.has(c.userId));
      const r = await this.deps.award({
        bucketStart: prev.bucket * size,
        bucketEnd: bucket * size,
        viewers: both,
      });
      this.status.lastRewarded = r.rewarded;
    } catch {
      this.status = { ...this.status, state: 'error' };
    } finally {
      this.busy = false;
    }
  }

  private async snapshot(ctx: FeedContext, bucket: number): Promise<Snapshot | null> {
    try {
      const live = await (
        this.deps.live ?? ((c) => getStreamLive(c.clientId, c.token(), c.channelId))
      )(ctx);
      const chatters = new Map<string, Chatter>();
      if (live) {
        const list = await (
          this.deps.chatters ?? ((c) => getChatters(c.clientId, c.token(), c.channelId, c.userId))
        )(ctx);
        const skip = new Set([ctx.channelId, this.deps.botUserId() ?? '']);
        for (const c of list) if (!skip.has(c.userId)) chatters.set(c.userId, c);
      }
      return { bucket, live, chatters };
    } catch {
      return null; // gap
    }
  }
}

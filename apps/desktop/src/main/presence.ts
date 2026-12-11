import { and, eq, gt, lt } from 'drizzle-orm';
import {
  getActiveConfig,
  getEnvironment,
  rulesChangedBetween,
  presenceIntervals,
  users,
  isEarningBlocked,
  type Db,
} from '@quantum-race/database';
import { awardPresence, upsertViewer } from '@quantum-race/quantum-economy';
import { getChatters, getStreamLive, type Chatter } from '@quantum-race/twitch-sdk';
import type { FeedContext } from './twitch-feed.js';

export interface BucketAward {
  bucketStart: number;
  bucketEnd: number;
  viewers: Chatter[];
  followers?: Map<string, number>;
}

export interface BucketResult {
  rewarded: number;
  duplicates: number;
}

/** A boundary sample is usable only if taken within this time of the boundary. */
export const MAX_SAMPLE_SKEW_MS = 60_000;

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
    // Review P1: the interval must be exactly one interval of the rules in
    // force, aligned to the clock; a sample from before a rule change is void.
    const size = config.presence.intervalMinutes * 60_000;
    if (input.bucketEnd - input.bucketStart !== size || input.bucketStart % size !== 0) {
      return { rewarded: 0, duplicates: 0 };
    }
    // Review T3: an interval during which the rules changed is void, even if
    // its length is unchanged (it would mix two prices).
    if (rulesChangedBetween(t, input.bucketStart, input.bucketEnd)) {
      return { rewarded: 0, duplicates: 0 };
    }
    if (input.followers) {
      for (const u of t.select().from(users).all()) {
        if (u.anonymizedAt !== null) continue;
        t.update(users)
          .set({ isFollower: input.followers.has(u.twitchUserId) })
          .where(eq(users.id, u.id))
          .run();
      }
    }
    let rewarded = 0;
    let duplicates = 0;
    for (const c of input.viewers) {
      const v = upsertViewer(
        t,
        {
          twitchUserId: c.userId,
          login: c.login,
          displayName: c.displayName,
          ...(input.followers ? { isFollower: input.followers.has(c.userId) } : {}),
        },
        input.bucketEnd,
      );
      if (isEarningBlocked(t, v.id)) continue;
      if (
        input.followers &&
        (!input.followers.has(c.userId) || input.followers.get(c.userId)! > input.bucketStart)
      )
        continue;
      // Never two presence intervals that overlap for the same viewer, even
      // with different boundaries (interval length changed between them).
      const overlap = t
        .select({ id: presenceIntervals.id })
        .from(presenceIntervals)
        .where(
          and(
            eq(presenceIntervals.userId, v.id),
            lt(presenceIntervals.startedAt, input.bucketEnd),
            gt(presenceIntervals.endedAt, input.bucketStart),
          ),
        )
        .get();
      if (overlap) {
        duplicates++;
        continue;
      }
      const r = awardPresence(t, config, {
        eventId: `presence:${input.bucketStart}:${c.userId}`,
        userId: v.id,
        startedAt: input.bucketStart,
        endedAt: input.bucketEnd,
        method: 'chatters_snapshot',
      });
      if (r.status === 'duplicate') duplicates++;
      else if (r.giveawayQp > 0 || r.loyaltyQp > 0) rewarded++;
    }
    return { rewarded, duplicates };
  });
}

interface Snapshot {
  bucket: number;
  /** Interval length (ms) the sample was taken for. */
  size: number;
  /** Account + database it was taken under. */
  scope: string;
  live: boolean;
  chatters: Map<string, Chatter>;
  followers?: Map<string, number>;
}

export interface PresenceDeps {
  /** Broadcaster context (token with moderator:read:chatters) or null. */
  context: () => FeedContext | null;
  /** Bot user id, never rewarded. */
  botUserId: () => string | null;
  production: () => boolean;
  /**
   * Identity of the broadcaster account + open real database, or null (review
   * P1). Samples are only combined, and intervals only paid, within one scope.
   */
  scope: () => string | null;
  /** Minutes per interval (rules in force). */
  intervalMinutes: () => number;
  /**
   * Apply one interval (through the main serial queue); `stillCurrent` must be
   * re-checked inside the queue right before writing.
   */
  award: (input: BucketAward, stillCurrent: () => boolean) => Promise<BucketResult>;
  live?: (ctx: FeedContext) => Promise<boolean>;
  chatters?: (ctx: FeedContext) => Promise<Chatter[]>;
  followers?: (ctx: FeedContext) => Promise<Map<string, number>>;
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

  /** Forget every sample (gap, account or mode change). Nothing is caught up. */
  reset(): void {
    this.last = null;
  }

  /**
   * Call often; acts once per interval boundary. Fenced before and after every
   * await (review P1): a sample taken under another account, database or
   * interval length is discarded, and so is one taken too far from its
   * boundary (late first sample, slow API) — that interval simply pays nobody.
   */
  async tick(): Promise<void> {
    if (this.busy) return;
    const ctx = this.deps.production() ? this.deps.context() : null;
    const scope = ctx ? this.deps.scope() : null;
    if (!ctx || !scope) {
      this.last = null;
      this.status = { state: 'off', viewers: null, lastRewarded: null };
      return;
    }
    const clock = this.deps.now ?? Date.now;
    const size = Math.max(1, this.deps.intervalMinutes()) * 60_000;
    const started = clock();
    const bucket = Math.floor(started / size);
    if (this.last && (this.last.scope !== scope || this.last.size !== size)) this.last = null;
    if (this.last && this.last.bucket === bucket) return;
    this.busy = true;
    const same = () =>
      this.deps.production() &&
      this.deps.scope() === scope &&
      Math.max(1, this.deps.intervalMinutes()) * 60_000 === size;
    try {
      const snap = await this.snapshot(ctx, bucket, size, scope);
      const ended = clock();
      if (!same()) {
        this.last = null; // the world changed while we were asking Twitch
        this.status = { ...this.status, state: 'waiting' };
        return;
      }
      const prev = this.last;
      const aligned =
        snap !== null &&
        started - bucket * size <= MAX_SAMPLE_SKEW_MS &&
        ended - bucket * size <= MAX_SAMPLE_SKEW_MS;
      // A misaligned sample is a gap too: it cannot stand for this boundary.
      this.last = aligned ? snap : null;
      if (!snap) {
        this.status = { ...this.status, state: 'error', viewers: null };
        return;
      }
      this.status = {
        ...this.status,
        state: snap.live ? 'counting' : 'offline',
        viewers: snap.live ? snap.chatters.size : null,
      };
      const adjacent =
        aligned &&
        prev !== null &&
        prev.bucket === bucket - 1 &&
        prev.size === size &&
        prev.scope === scope;
      if (!adjacent || !prev.live || !snap.live) {
        if (snap.live && !adjacent) this.status.state = 'waiting';
        return;
      }
      const both = [...snap.chatters.values()].filter(
        (c) => prev.chatters.has(c.userId) && (!prev.followers || prev.followers.has(c.userId)),
      );
      if (this.deps.followers && (!snap.followers || !prev.followers)) return;
      const r = await this.deps.award(
        {
          bucketStart: prev.bucket * size,
          bucketEnd: bucket * size,
          viewers: both,
          followers: snap.followers,
        },
        same,
      );
      this.status.lastRewarded = r.rewarded;
    } catch {
      this.status = { ...this.status, state: 'error' };
    } finally {
      this.busy = false;
    }
  }

  private async snapshot(
    ctx: FeedContext,
    bucket: number,
    size: number,
    scope: string,
  ): Promise<Snapshot | null> {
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
      const followers = live && this.deps.followers ? await this.deps.followers(ctx) : undefined;
      return { bucket, size, scope, live, chatters, followers };
    } catch {
      return null; // gap
    }
  }
}

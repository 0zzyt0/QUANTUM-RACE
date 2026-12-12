import {
  EventSubConnection,
  EventSubInbox,
  createSubscription,
  openEventSubSocket,
  subscriptionPlan,
  type SocketFactory,
  type SubscriptionPlan,
} from '@quantum-race/twitch-sdk';
import type { TwitchEventsDto } from '../shared/ipc.js';
import type { NoticeOutcome, TwitchNotice } from './twitch-events.js';

export interface FeedContext {
  clientId: string;
  /** Channel (= broadcaster) Twitch user id. */
  channelId: string;
  /** The account whose token opens this connection (broadcaster or bot). */
  userId: string;
  token: () => string;
}

export interface FeedDeps {
  /** broadcaster: stream/sub/gift events; bot: chat messages (QR-012). */
  role?: 'broadcaster' | 'bot';
  /** Context for that role, or null when the account is not connected. */
  context: () => FeedContext | null;
  /** True only while the REAL (production) database is open. */
  production: () => boolean;
  /**
   * Apply one notice (through the main serial queue). `stillCurrent` must be
   * checked INSIDE the queue, right before writing: false once this connection
   * was torn down or rebuilt (review E3).
   */
  apply: (
    notice: TwitchNotice,
    stillCurrent: () => boolean,
    receivedAt: number,
  ) => Promise<NoticeOutcome | unknown>;
  /** Initial live state when the connection comes up (Helix Get Streams, review E4). */
  live?: (ctx: FeedContext) => Promise<boolean>;
  openSocket?: SocketFactory;
  subscribe?: (
    ctx: FeedContext,
    sessionId: string,
    plan: SubscriptionPlan,
    signal: AbortSignal,
  ) => Promise<string>;
  now?: () => number;
}

/**
 * Live Twitch event feed (QR-036): one EventSub WebSocket for the broadcaster
 * (stream online/offline, subscriptions, subscription end, gifts).
 *
 * - Runs only while the broadcaster is connected AND the real database is
 *   open; demo never receives real events. Any change (account, mode) closes
 *   the socket and starts again from scratch.
 * - Every notice goes through `processTwitchNotice` (durable receipt, atomic
 *   with its effect). A lost connection is a gap: missed events are NOT
 *   replayed or rewarded later, and the stream state becomes unknown.
 * - Chat (bot account) is connected with the chat commands (QR-012).
 */
export class TwitchEventFeed {
  private conn: EventSubConnection | null = null;
  private key: string | null = null;
  private stream: TwitchEventsDto['stream'] = 'unknown';
  private error: string | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private processed = 0;
  /** Bumped on every teardown: notices of an older connection are stale. */
  private generation = 0;
  private lastStreamAt = -Infinity;
  private authFailedAt: number | null = null;
  private seeded = false;

  constructor(private readonly deps: FeedDeps) {}

  start(): void {
    if (this.timer) return;
    this.timer = setInterval(() => this.tick(), 1000);
    this.tick();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.teardown(null);
  }

  private teardown(key: string | null): void {
    this.generation++;
    this.conn?.stop();
    this.conn = null;
    this.key = key;
    this.stream = 'unknown';
    this.lastStreamAt = -Infinity;
    this.seeded = false;
  }

  /** Called every second: follows account/mode changes and drives timeouts. */
  tick(): void {
    const ctx = this.deps.production() ? this.deps.context() : null;
    const want = ctx ? `${ctx.clientId}:${ctx.channelId}:${ctx.userId}` : null;
    if (want !== this.key) {
      this.teardown(want);
      this.error = null;
      if (ctx) this.build(ctx);
    }
    const conn = this.conn;
    if (!conn || !ctx) return;
    conn.tick();
    const state = conn.view().state;
    if (state !== 'online') {
      this.stream = 'unknown'; // events may have been missed
      this.seeded = false;
    } else if (!this.seeded) {
      this.seeded = true;
      void this.seed(ctx, this.generation);
    }
    if (state === 'authorization_required') {
      this.error = 'authorization';
      // Same account re-authorised meanwhile? Retry once a minute (review E4).
      const now = (this.deps.now ?? (() => performance.now()))();
      this.authFailedAt ??= now;
      if (now - this.authFailedAt >= 60_000) {
        this.authFailedAt = null;
        const key = this.key;
        this.teardown(key);
        this.build(ctx);
      }
    } else {
      this.authFailedAt = null;
      if (state === 'online' && this.error === 'authorization') this.error = null;
    }
  }

  /** Initial stream state from Helix when the feed comes online (broadcaster only). */
  private async seed(ctx: FeedContext, generation: number): Promise<void> {
    if ((this.deps.role ?? 'broadcaster') !== 'broadcaster' || !this.deps.live) return;
    try {
      const live = await this.deps.live(ctx);
      // Only if no event arrived meanwhile and the connection is the same.
      if (generation === this.generation && this.lastStreamAt === -Infinity) {
        this.stream = live ? 'online' : 'offline';
      }
    } catch {
      /* stays unknown */
    }
  }

  private build(ctx: FeedContext): void {
    const inbox = new EventSubInbox();
    const plans = subscriptionPlan(this.deps.role ?? 'broadcaster', ctx.channelId, ctx.userId);
    const subscribe =
      this.deps.subscribe ??
      ((c: FeedContext, sessionId: string, plan: SubscriptionPlan, signal: AbortSignal) =>
        createSubscription(c.clientId, c.token(), sessionId, plan, fetch, signal));
    this.conn = new EventSubConnection(
      inbox,
      plans,
      this.deps.openSocket ?? openEventSubSocket,
      (sessionId, plan, signal) => subscribe(ctx, sessionId, plan, signal),
      (notice) => this.onNotice(notice, inbox),
      this.deps.now,
    );
    this.conn.start();
  }

  private onNotice(n: TwitchNotice & { receivedAt: number }, inbox: EventSubInbox): void {
    const generation = this.generation;
    const stillCurrent = () => generation === this.generation;
    void this.deps
      .apply(
        { messageId: n.messageId, sentAt: n.sentAt, event: n.event },
        stillCurrent,
        n.receivedAt,
      )
      .then((outcome) => {
        if (!stillCurrent()) return;
        if (outcome === 'applied' || outcome === 'paused' || outcome === 'ignored') {
          this.processed++;
        }
        // Stream state follows EVENT time, and only once the event was accepted (E2/E4).
        if (
          (n.event.type === 'stream.online' || n.event.type === 'stream.offline') &&
          (outcome === 'applied' || outcome === undefined) &&
          n.sentAt >= this.lastStreamAt
        ) {
          this.lastStreamAt = n.sentAt;
          this.stream = n.event.type === 'stream.online' ? 'online' : 'offline';
        }
      })
      .catch(() => {
        if (!stillCurrent()) return;
        // Only broadcaster events have the atomic receipt/effect contract.
        // Leave chat cooldowns and delivery alone. Never request a replay.
        if (this.deps.role !== 'bot') inbox.allowRedelivery(n);
        this.error = 'processing';
      });
  }

  info(): Omit<TwitchEventsDto, 'chat' | 'presence'> {
    const v = this.conn?.view();
    const state: TwitchEventsDto['state'] = !v
      ? 'off'
      : v.state === 'online'
        ? 'connected'
        : v.state === 'connecting' || v.state === 'subscribing'
          ? 'connecting'
          : v.state === 'authorization_required'
            ? 'error'
            : v.state === 'stopped'
              ? 'off'
              : 'reconnecting';
    return { state, stream: state === 'connected' ? this.stream : 'unknown', error: this.error };
  }

  /** Diagnostics for tests and logs (no identifiers). */
  stats() {
    const v = this.conn?.view();
    return {
      processed: this.processed,
      gaps: v?.gaps ?? 0,
      duplicates: v?.duplicates ?? 0,
      frames: v?.frames ?? 0,
      notifications: v?.notifications ?? 0,
      ignored: v?.ignored ?? 0,
      protocolErrors: v?.protocolErrors ?? 0,
    };
  }
}

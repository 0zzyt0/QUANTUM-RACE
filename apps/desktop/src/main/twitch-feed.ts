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
  /** Apply one notice (through the main serial queue). */
  apply: (notice: TwitchNotice) => Promise<NoticeOutcome | unknown>;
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
    this.conn?.stop();
    this.conn = null;
    this.key = key;
    this.stream = 'unknown';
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
    if (!conn) return;
    conn.tick();
    const state = conn.view().state;
    if (state !== 'online') this.stream = 'unknown'; // events may have been missed
    if (state === 'authorization_required') this.error = 'authorization';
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
      (notice) => this.onNotice(notice),
      this.deps.now,
    );
    this.conn.start();
  }

  private onNotice(n: TwitchNotice): void {
    if (n.event.type === 'stream.online') this.stream = 'online';
    else if (n.event.type === 'stream.offline') this.stream = 'offline';
    void this.deps
      .apply({ messageId: n.messageId, sentAt: n.sentAt, event: n.event })
      .then(() => {
        this.processed++;
      })
      .catch(() => {
        // Nothing was written (the transaction rolled back). Fixed category only.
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
  stats(): { processed: number; gaps: number; duplicates: number } {
    const v = this.conn?.view();
    return { processed: this.processed, gaps: v?.gaps ?? 0, duplicates: v?.duplicates ?? 0 };
  }
}

import { EVENTSUB_URL, type EventSubInbox, type Frame, type SubscriptionPlan } from './eventsub.js';
import { EventSubRequestError } from './eventsub-helix.js';

type Notice = Extract<Frame, { kind: 'notification' }>;

export interface SocketCallbacks {
  message(text: string): void;
  closed(): void;
}

/** A real adapter must enforce TLS, bounded text frames, automatic Pong and no redirects. */
export interface SocketPort {
  close(): void;
}

export type SocketFactory = (url: string, callbacks: SocketCallbacks) => SocketPort;
export type Subscribe = (
  sessionId: string,
  plan: SubscriptionPlan,
  signal: AbortSignal,
) => Promise<string>;

interface Connection {
  socket: SocketPort | null;
  sessionId: string | null;
  deadline: number;
  keepaliveMs: number;
  ready: boolean;
  abort: AbortController;
  buffered: { raw: string; receivedAt: number }[];
}

export type ConnectionState =
  | 'stopped'
  | 'connecting'
  | 'subscribing'
  | 'online'
  | 'reconnecting'
  | 'backoff'
  | 'authorization_required';

export interface ConnectionView {
  state: ConnectionState;
  notifications: number;
  frames: number;
  ignored: number;
  protocolErrors: number;
  duplicates: number;
  gaps: number;
}

const WELCOME_TIMEOUT = 10_000;
const RECONNECT_TIMEOUT = 30_000;
const MAX_BUFFERED = 128;

/**
 * One connection per authorized role. The caller owns tick() and token
 * validation. No economic effects: the synchronous sink is diagnostic only.
 * A network loss is an explicit gap, never an implied replay.
 */
export class EventSubConnection {
  private active: Connection | null = null;
  private replacement: Connection | null = null;
  private state: ConnectionState = 'stopped';
  private running = false;
  private retryAt = 0;
  private failures = 0;
  private notifications = 0;
  private frames = 0;
  private ignored = 0;
  private protocolErrors = 0;
  private duplicates = 0;
  private gaps = 0;

  constructor(
    private readonly inbox: EventSubInbox,
    private readonly plans: readonly SubscriptionPlan[],
    private readonly openSocket: SocketFactory,
    private readonly subscribe: Subscribe,
    private readonly onNotice: (notice: Notice) => void,
    private readonly now: () => number = () => performance.now(),
  ) {
    if (plans.length < 1 || plans.length > 10) throw new Error('invalid subscription plan');
  }

  view(): ConnectionView {
    return {
      state: this.state,
      notifications: this.notifications,
      frames: this.frames,
      ignored: this.ignored,
      protocolErrors: this.protocolErrors,
      duplicates: this.duplicates,
      gaps: this.gaps,
    };
  }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.failures = 0;
    this.open(EVENTSUB_URL, false);
  }

  stop(): void {
    this.running = false;
    this.state = 'stopped';
    this.releaseAll();
  }

  tick(): void {
    if (!this.running) return;
    const now = this.now();
    if (
      (this.active && now >= this.active.deadline) ||
      (this.replacement && now >= this.replacement.deadline)
    ) {
      this.fail();
    } else if (this.state === 'backoff' && now >= this.retryAt) {
      this.open(EVENTSUB_URL, false);
    }
  }

  private open(url: string, replacing: boolean): void {
    const slot: Connection = {
      socket: null,
      sessionId: null,
      deadline: this.now() + (replacing ? RECONNECT_TIMEOUT : WELCOME_TIMEOUT),
      keepaliveMs: 0,
      ready: false,
      abort: new AbortController(),
      buffered: [],
    };
    if (replacing) this.replacement = slot;
    else this.active = slot;
    this.state = replacing ? 'reconnecting' : 'connecting';
    try {
      const socket = this.openSocket(url, {
        message: (text) => this.receive(slot, text),
        closed: () => {
          if (this.current(slot)) this.fail();
        },
      });
      if (this.current(slot)) slot.socket = socket;
      else socket.close();
    } catch {
      if (this.current(slot)) this.fail();
    }
  }

  private current(slot: Connection): boolean {
    return this.running && (slot === this.active || slot === this.replacement);
  }

  private dispose(slot: Connection | null, unregister = true): void {
    if (!slot) return;
    slot.abort.abort();
    if (unregister && slot.sessionId) this.inbox.removeSession(slot.sessionId);
    slot.buffered = [];
    slot.socket?.close();
  }

  private releaseAll(): void {
    const old = this.active;
    const next = this.replacement;
    this.active = null;
    this.replacement = null;
    this.dispose(old);
    this.dispose(next);
  }

  private fail(auth = false, rateLimited = false): void {
    if (!this.running) return;
    this.gaps++;
    this.releaseAll();
    if (auth) {
      this.running = false;
      this.state = 'authorization_required';
      return;
    }
    this.failures++;
    this.state = 'backoff';
    const delay = Math.min(30_000, 1000 * 2 ** Math.min(this.failures - 1, 5));
    this.retryAt = this.now() + (rateLimited ? 60_000 : delay);
  }

  private receive(slot: Connection, raw: string, bufferedAt?: number): void {
    if (!this.current(slot)) return;
    try {
      if (slot.sessionId && !slot.ready) {
        if (Buffer.byteLength(raw, 'utf8') > 64 * 1024 || slot.buffered.length >= MAX_BUFFERED) {
          throw new Error('subscription buffer limit');
        }
        slot.buffered.push({ raw, receivedAt: this.inbox.arrivalTime() });
        return;
      }
      this.frames++;
      const frame = this.inbox.receive(raw, slot.sessionId, bufferedAt, this.gaps);
      if (slot.sessionId === null && frame.kind !== 'welcome') {
        throw new Error('welcome required');
      }
      if (frame.kind === 'welcome') {
        slot.sessionId = frame.sessionId;
        slot.keepaliveMs = frame.keepaliveMs;
        slot.deadline = this.now() + slot.keepaliveMs;
        if (slot === this.replacement) {
          const old = this.active;
          if (!old?.sessionId || !old.ready) throw new Error('no ready session to transfer');
          this.inbox.transfer(old.sessionId, frame.sessionId);
          slot.ready = true;
          this.active = slot;
          this.replacement = null;
          this.dispose(old, false);
          this.state = 'online';
          this.failures = 0;
        } else {
          this.state = 'subscribing';
          void this.register(slot);
        }
        return;
      }
      switch (frame.kind) {
        case 'notification':
          this.notifications++;
          slot.deadline = this.now() + slot.keepaliveMs + 1000;
          this.onNotice(frame);
          break;
        case 'duplicate':
          this.duplicates++;
          slot.deadline = this.now() + slot.keepaliveMs + 1000;
          break;
        case 'keepalive':
          slot.deadline = this.now() + slot.keepaliveMs + 1000;
          break;
        case 'reconnect':
          if (!this.replacement && slot === this.active && slot.ready) {
            // Keep the old socket alive until the new welcome transfers the subscriptions.
            slot.deadline = this.now() + RECONNECT_TIMEOUT;
            this.open(frame.url, true);
          }
          break;
        case 'revocation':
          this.fail(true);
          break;
        case 'ignored':
          this.ignored++;
          break;
      }
    } catch {
      this.protocolErrors++;
      this.fail();
    }
  }

  private async register(slot: Connection): Promise<void> {
    try {
      const sessionId = slot.sessionId!;
      // A fresh welcome requires subscriptions; a directed reconnect does not.
      await Promise.all(
        this.plans.map(async (plan) => {
          const subId = await this.subscribe(sessionId, plan, slot.abort.signal);
          if (this.current(slot)) this.inbox.register(subId, sessionId, plan);
        }),
      );
      if (!this.current(slot)) return;
      slot.ready = true;
      slot.deadline = this.now() + slot.keepaliveMs + 1000;
      this.state = 'online';
      this.failures = 0;
      const buffered = slot.buffered;
      slot.buffered = [];
      for (const { raw, receivedAt } of buffered) this.receive(slot, raw, receivedAt);
    } catch (error) {
      if (!this.current(slot)) return;
      const status = error instanceof EventSubRequestError ? error.status : 0;
      this.fail(status === 401 || status === 403, status === 429);
    }
  }
}

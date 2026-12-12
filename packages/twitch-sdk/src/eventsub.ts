/** EventSub v1 protocol boundary. No DB writes, reward grants or network side effects. */
import type { Role } from './oauth.js';

export const EVENTSUB_URL = 'wss://eventsub.wss.twitch.tv/ws';
export const EVENTSUB_TYPES = [
  'stream.online',
  'stream.offline',
  'channel.subscribe',
  'channel.subscription.end',
  'channel.subscription.gift',
  // QR-053: resubscriptions (channel.subscribe is only sent for NEW subs).
  'channel.subscription.message',
  'channel.chat.message',
] as const;
export type EventType = (typeof EVENTSUB_TYPES)[number];

export interface SubscriptionPlan {
  type: EventType;
  version: '1';
  condition: { broadcaster_user_id: string; user_id?: string };
}

export function subscriptionPlan(
  role: Role,
  channelId: string,
  actorId: string,
): SubscriptionPlan[] {
  id(channelId);
  id(actorId);
  if (role === 'broadcaster') {
    if (channelId !== actorId) throw new Error('wrong broadcaster');
    return EVENTSUB_TYPES.filter((type) => type !== 'channel.chat.message').map((type) => ({
      type,
      version: '1',
      condition: { broadcaster_user_id: channelId },
    }));
  }
  if (channelId === actorId) throw new Error('bot must be separate');
  return [
    {
      type: 'channel.chat.message',
      version: '1',
      condition: { broadcaster_user_id: channelId, user_id: actorId },
    },
  ];
}

const LIMIT_BYTES = 64 * 1024;
const MAX_AGE_MS = 10 * 60_000;
const FUTURE_SKEW_MS = 60_000;
const SEEN_LIMIT = 50_000;

function object(v: unknown): Record<string, unknown> {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error('invalid object');
  return v as Record<string, unknown>;
}

function str(v: unknown, max = 256): string {
  if (typeof v !== 'string' || v.length === 0 || v.length > max) throw new Error('invalid text');
  return v;
}

function id(v: unknown): string {
  const value = str(v, 32);
  if (/[^0-9]/.test(value)) throw new Error('invalid Twitch ID');
  return value;
}

function opaque(v: unknown): string {
  const value = str(v, 128);
  if (/[^a-zA-Z0-9_-]/.test(value)) throw new Error('invalid identifier');
  return value;
}

/** Twitch login (lower case) — needed to create a viewer on first sight (QR-036). */
function login(v: unknown): string {
  const value = str(v, 25);
  if (!/^[a-z0-9_]{1,25}$/.test(value)) throw new Error('invalid Twitch login');
  return value;
}

/** Display names are untrusted text: bounded here, sanitised again by the economy. */
function displayName(v: unknown): string {
  return str(v, 100);
}

function bool(v: unknown): boolean {
  if (typeof v !== 'boolean') throw new Error('invalid boolean');
  return v;
}

function tier(v: unknown): '1000' | '2000' | '3000' {
  if (v !== '1000' && v !== '2000' && v !== '3000') throw new Error('invalid tier');
  return v;
}

function date(v: unknown): number {
  const value = str(v, 64);
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,9})?Z$/.test(value)) {
    throw new Error('invalid UTC timestamp');
  }
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) throw new Error('invalid timestamp');
  return ms;
}

/** Never follow arbitrary hosts, downgrade TLS, credentials or fragments. */
export function reconnectUrl(v: unknown): string {
  const raw = str(v, 4096);
  const u = new URL(raw);
  if (
    u.protocol !== 'wss:' ||
    u.hostname !== 'eventsub.wss.twitch.tv' ||
    u.port ||
    u.username ||
    u.password ||
    u.hash
  ) {
    throw new Error('invalid reconnect URL');
  }
  return raw;
}

export type Notification =
  | { type: 'stream.online'; startedAt: number; streamId: string }
  | { type: 'stream.offline' }
  | {
      type: 'channel.subscribe';
      userId: string;
      login: string;
      displayName: string;
      tier: ReturnType<typeof tier>;
      isGift: boolean;
    }
  | {
      type: 'channel.subscription.end';
      userId: string;
      login: string;
      displayName: string;
      tier: ReturnType<typeof tier>;
    }
  | {
      type: 'channel.subscription.gift';
      userId: string | null;
      /** Null for anonymous gifts: never identify the anonymous purchaser. */
      user: { login: string; displayName: string } | null;
      tier: ReturnType<typeof tier>;
      quantity: number;
      anonymous: boolean;
    }
  | {
      /** A resubscription shared in chat (never a received gift). */
      type: 'channel.subscription.message';
      userId: string;
      login: string;
      displayName: string;
      tier: ReturnType<typeof tier>;
      /** Total months subscribed (Twitch `cumulative_months`). */
      months: number;
    }
  | {
      type: 'channel.chat.message';
      userId: string;
      login: string;
      displayName: string;
      chatId: string;
      text: string;
      /** QR-027: the chatter shows a subscriber (or founder) badge. Display only. */
      subscriber?: boolean;
    };

export type Frame =
  | { kind: 'welcome'; sessionId: string; keepaliveMs: number }
  | { kind: 'keepalive' }
  | { kind: 'reconnect'; url: string }
  | { kind: 'revocation'; subscriptionId: string; reason: string }
  | {
      kind: 'notification';
      messageId: string;
      sentAt: number;
      receivedAt: number;
      event: Notification;
    }
  | { kind: 'duplicate' }
  | { kind: 'ignored' };

interface Registered extends SubscriptionPlan {
  sessionId: string;
}

function notification(type: EventType, event: Record<string, unknown>): Notification {
  switch (type) {
    case 'stream.online':
      return { type, startedAt: date(event.started_at), streamId: id(event.id) };
    case 'stream.offline':
      return { type };
    case 'channel.subscribe':
      return {
        type,
        userId: id(event.user_id),
        login: login(event.user_login),
        displayName: displayName(event.user_name),
        tier: tier(event.tier),
        isGift: bool(event.is_gift),
      };
    case 'channel.subscription.end':
      return {
        type,
        userId: id(event.user_id),
        login: login(event.user_login),
        displayName: displayName(event.user_name),
        tier: tier(event.tier),
      };
    case 'channel.subscription.gift': {
      const anonymous = bool(event.is_anonymous);
      const n = event.total;
      if (typeof n !== 'number' || !Number.isSafeInteger(n) || n < 1 || n > 10_000) {
        throw new Error('invalid gift quantity');
      }
      return {
        type,
        userId: anonymous ? null : id(event.user_id),
        user: anonymous
          ? null
          : { login: login(event.user_login), displayName: displayName(event.user_name) },
        tier: tier(event.tier),
        quantity: n,
        anonymous,
      };
    }
    case 'channel.subscription.message': {
      const m = event.cumulative_months;
      if (typeof m !== 'number' || !Number.isSafeInteger(m) || m < 1 || m > 1200) {
        throw new Error('invalid months');
      }
      return {
        type,
        userId: id(event.user_id),
        login: login(event.user_login),
        displayName: displayName(event.user_name),
        tier: tier(event.tier),
        months: m,
      };
    }
    case 'channel.chat.message':
      return {
        type,
        userId: id(event.chatter_user_id),
        login: login(event.chatter_user_login),
        displayName: displayName(event.chatter_user_name),
        chatId: opaque(event.message_id),
        text: str(object(event.message).text, 2000),
        subscriber:
          Array.isArray(event.badges) &&
          event.badges.some((b: unknown) => {
            const id = (b as { set_id?: unknown } | null)?.set_id;
            return id === 'subscriber' || id === 'founder';
          }),
      };
  }
}

/**
 * Shared across the broadcaster and bot connections. Register only subscription
 * IDs returned by successful authenticated Helix requests. No renderer access.
 * Memory replay filtering is diagnostic; durable atomic receipts are still
 * mandatory before connecting this to rewards or chat command side effects.
 */
export class EventSubInbox {
  private readonly registered = new Map<string, Registered>();
  private readonly seen = new Map<
    string,
    { sentAt: number; receivedAt: number; firstGap: number; retry?: string }
  >();

  constructor(private readonly now: () => number = Date.now) {}

  register(subscriptionId: string, sessionId: string, plan: SubscriptionPlan): void {
    opaque(subscriptionId);
    opaque(sessionId);
    if (this.registered.has(subscriptionId) || this.registered.size >= 32) {
      throw new Error('subscription registry conflict');
    }
    this.registered.set(subscriptionId, {
      type: plan.type,
      version: plan.version,
      condition: { ...plan.condition },
      sessionId,
    });
  }

  /** Allow one matching redelivery after a failed atomic write. Retain the
   * first arrival time so clock skew cannot move a retry across an earning switch.
   * Keep the normalized payload only for pending failed broadcaster events. */
  allowRedelivery(
    notice: Pick<
      Extract<Frame, { kind: 'notification' }>,
      'messageId' | 'sentAt' | 'receivedAt' | 'event'
    >,
  ): void {
    const entry = this.seen.get(notice.messageId);
    if (
      entry &&
      entry.sentAt === notice.sentAt &&
      entry.receivedAt === notice.receivedAt &&
      notice.event.type !== 'channel.chat.message'
    ) {
      entry.retry = JSON.stringify(notice.event);
    }
  }

  /** On a successful Twitch-directed reconnect; do not resubscribe. */
  transfer(oldId: string, newId: string): void {
    opaque(oldId);
    opaque(newId);
    for (const entry of this.registered.values()) {
      if (entry.sessionId === oldId) entry.sessionId = newId;
    }
  }

  /** On a lost connection, remove registrations; a fresh welcome needs new subscriptions. */
  removeSession(sessionId: string): void {
    for (const [key, entry] of this.registered) {
      if (entry.sessionId === sessionId) this.registered.delete(key);
    }
  }

  /** Wall time for frames waiting for subscription registration. */
  arrivalTime(): number {
    return this.now();
  }

  receive(raw: string, sessionId: string | null, bufferedAt?: number, gaps = 0): Frame {
    if (Buffer.byteLength(raw, 'utf8') > LIMIT_BYTES) throw new Error('frame too large');
    const root = object(JSON.parse(raw));
    const meta = object(root.metadata);
    const payload = object(root.payload);
    // Twitch notification IDs can be padded base64/base64url, not just UUIDs.
    // Preserve the exact opaque value for replay filtering and durable receipts.
    const messageId = str(meta.message_id, 256);
    if (!/^[a-zA-Z0-9_+/-]+={0,2}$/.test(messageId)) {
      throw new Error('invalid message identifier');
    }
    const sentAt = date(meta.message_timestamp);
    const now = this.now();
    const receivedAt = bufferedAt ?? now;
    if (
      sentAt < now - MAX_AGE_MS ||
      sentAt > now + FUTURE_SKEW_MS ||
      sentAt < receivedAt - MAX_AGE_MS ||
      sentAt > receivedAt + FUTURE_SKEW_MS
    ) {
      return { kind: 'ignored' };
    }
    switch (meta.message_type) {
      case 'session_welcome': {
        if (sessionId !== null) throw new Error('unexpected welcome');
        const session = object(payload.session);
        const timeout = session.keepalive_timeout_seconds;
        if (
          session.status !== 'connected' ||
          typeof timeout !== 'number' ||
          !Number.isInteger(timeout) ||
          timeout < 1 ||
          timeout > 600
        ) {
          throw new Error('invalid welcome');
        }
        return { kind: 'welcome', sessionId: opaque(session.id), keepaliveMs: timeout * 1000 };
      }
      case 'session_keepalive':
        return sessionId ? { kind: 'keepalive' } : { kind: 'ignored' };
      case 'session_reconnect': {
        const session = object(payload.session);
        if (!sessionId || session.id !== sessionId || session.status !== 'reconnecting') {
          return { kind: 'ignored' };
        }
        return { kind: 'reconnect', url: reconnectUrl(session.reconnect_url) };
      }
      case 'notification':
      case 'revocation':
        break;
      default:
        return { kind: 'ignored' };
    }

    const sub = object(payload.subscription);
    const subId = opaque(sub.id);
    const registered = this.registered.get(subId);
    if (!registered || registered.sessionId !== sessionId) return { kind: 'ignored' };
    const condition = object(sub.condition);
    if (
      sub.type !== registered.type ||
      sub.version !== registered.version ||
      meta.subscription_type !== registered.type ||
      meta.subscription_version !== registered.version ||
      condition.broadcaster_user_id !== registered.condition.broadcaster_user_id ||
      condition.user_id !== registered.condition.user_id
    ) {
      throw new Error('subscription mismatch');
    }
    if (meta.message_type === 'revocation') {
      const reason = str(sub.status);
      this.registered.delete(subId);
      return { kind: 'revocation', subscriptionId: subId, reason };
    }
    if (sub.status !== 'enabled') throw new Error('subscription not enabled');
    const event = object(payload.event);
    if (event.broadcaster_user_id !== registered.condition.broadcaster_user_id) {
      throw new Error('wrong channel');
    }
    // Shared Chat can forward a message from another channel. Never treat it
    // as a local command or presence signal in this channel.
    if (
      registered.type === 'channel.chat.message' &&
      event.source_broadcaster_user_id !== null &&
      event.source_broadcaster_user_id !== undefined &&
      event.source_broadcaster_user_id !== registered.condition.broadcaster_user_id
    ) {
      return { kind: 'ignored' };
    }
    const normalized = notification(registered.type, event);
    for (const [key, entry] of this.seen) {
      if (entry.sentAt + MAX_AGE_MS < now) this.seen.delete(key);
    }
    const prior = this.seen.get(messageId);
    if (prior) {
      if (!prior.retry || prior.sentAt !== sentAt || prior.retry !== JSON.stringify(normalized))
        return { kind: 'duplicate' };
      // The next Helix snapshot supersedes failed stream transitions from a
      // previous connection. Subscription receipts remain safe to retry.
      if (
        prior.firstGap !== gaps &&
        (normalized.type === 'stream.online' || normalized.type === 'stream.offline')
      )
        return { kind: 'duplicate' };
      delete prior.retry;
    } else {
      // Never evict unexpired IDs to accept a replay. Pause and reconcile instead.
      if (this.seen.size >= SEEN_LIMIT) throw new Error('replay cache capacity');
      this.seen.set(messageId, { sentAt, receivedAt, firstGap: gaps });
    }
    return {
      kind: 'notification',
      messageId,
      sentAt,
      receivedAt: prior?.receivedAt ?? receivedAt,
      event: normalized,
    };
  }
}

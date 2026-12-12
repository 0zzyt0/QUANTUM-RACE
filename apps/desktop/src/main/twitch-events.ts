import { eq } from 'drizzle-orm';
import {
  assertDemo,
  subscriptionEvents,
  getActiveConfig,
  earningEnabledAt,
  getEnvironment,
  twitchEventReceipts,
  type Db,
} from '@quantum-race/database';
import {
  awardGiftSubscriptions,
  onSubscription,
  onSubscriptionEnd,
  upsertViewer,
} from '@quantum-race/quantum-economy';
import type { Notification } from '@quantum-race/twitch-sdk';
import type { SubTier } from '@quantum-race/shared';
import { DomainError } from '@quantum-race/shared';

export type SubEventKind = 'sub' | 'resub' | 'gift' | 'gift_received' | 'end';

export interface SubEventRow {
  eventId: string;
  userId: number | null;
  kind: SubEventKind;
  tier: SubTier | null;
  quantity?: number | null;
  months?: number | null;
  anonymous?: boolean;
  loyaltyQp: number;
  outcome: 'applied' | 'paused' | 'demo';
  at: number;
}

/** Record one history row (same transaction as the reward; once per event id). */
function recordSubEvent(db: Db, row: SubEventRow): void {
  db.insert(subscriptionEvents)
    .values({
      eventId: row.eventId,
      userId: row.userId,
      kind: row.kind,
      tier: row.tier,
      quantity: row.quantity ?? null,
      months: row.months ?? null,
      anonymous: row.anonymous ?? false,
      loyaltyQp: Math.max(0, Math.trunc(row.loyaltyQp)),
      outcome: row.outcome,
      at: Math.trunc(row.at),
    })
    .run();
}

export interface TwitchNotice {
  messageId: string;
  sentAt: number;
  event: Notification;
}

export type NoticeOutcome = 'applied' | 'paused' | 'ignored' | 'duplicate' | 'not_production';

const TIER: Record<'1000' | '2000' | '3000', SubTier> = {
  '1000': 'tier1',
  '2000': 'tier2',
  '3000': 'tier3',
};

/**
 * QR-036: apply ONE EventSub notification to the economy with a DURABLE
 * receipt, in a single transaction.
 *
 * - A message id that has a receipt is never processed again (redelivery,
 *   Twitch replay or a restart): no double rewards.
 * - Every economic event gets a receipt even when it pays nothing (earning
 *   switch OFF → `paused`), so turning the switch on later can never pay an
 *   event that arrived while it was off (QR-033 finding F1).
 * - Only the real (production) database receives real Twitch events. A demo
 *   database never does; those events are simply not observed.
 * - Chat commands use the bot connection and their own chat message receipts.
 */
export function processTwitchNotice(db: Db, n: TwitchNotice, at: number): NoticeOutcome {
  if (getEnvironment(db) !== 'production') return 'not_production';
  if (n.messageId.startsWith('demo-sub:')) return 'ignored';
  return applyNotice(db, n, at, false);
}

type SyntheticSubscription = Extract<
  Notification,
  { type: 'channel.subscribe' | 'channel.subscription.message' | 'channel.subscription.gift' }
>;

/** Only the local simulator constructs this subset. The live feed never calls this entry point. */
export function processDemoSubscription(
  db: Db,
  n: TwitchNotice & { event: SyntheticSubscription },
  at: number,
): NoticeOutcome {
  assertDemo(db);
  if (!n.messageId.startsWith('demo-sub:'))
    throw new DomainError('INVALID_ARGUMENT', 'invalid simulator event');
  return applyNotice(db, n, at, true);
}

function applyNotice(db: Db, n: TwitchNotice, at: number, demo: boolean): NoticeOutcome {
  const e = n.event;
  if (e.type === 'channel.chat.message') return 'ignored';
  return db.transaction((tx) => {
    const t = tx as unknown as Db;
    const seen = t
      .select({ id: twitchEventReceipts.messageId })
      .from(twitchEventReceipts)
      .where(eq(twitchEventReceipts.messageId, n.messageId))
      .get();
    if (seen) return 'duplicate';

    // Effects are judged at EVENT time (Twitch's message timestamp, already
    // bounded by the SDK to [now−10 min, now+60 s]), never at processing time:
    // a delayed or queued event cannot slip through an OFF→ON change (review E1).
    const eventAt = Math.min(Math.trunc(n.sentAt), at);
    const config = getActiveConfig(t, eventAt);
    const qpOn = earningEnabledAt(t, 'qp', eventAt);
    let outcome: 'applied' | 'paused' | 'ignored' = 'applied';
    let twitchUserId: string | null = null;
    switch (e.type) {
      case 'stream.online':
      case 'stream.offline':
        // State only (header); presence rewards will key on it in QR-013.
        break;
      case 'channel.subscribe': {
        twitchUserId = e.userId;
        const v = upsertViewer(
          t,
          { twitchUserId: e.userId, login: e.login, displayName: e.displayName },
          eventAt,
        );
        const r = onSubscription(t, config, {
          eventId: n.messageId,
          userId: v.id,
          tier: TIER[e.tier],
          isGift: e.isGift,
          at: eventAt,
        });
        // A received gift never pays the recipient; an own sub pays only if QP is on.
        if (!e.isGift && !qpOn) outcome = 'paused';
        recordSubEvent(t, {
          eventId: n.messageId,
          userId: v.id,
          kind: e.isGift ? 'gift_received' : 'sub',
          tier: TIER[e.tier],
          loyaltyQp: r.loyaltyQp,
          outcome: outcome === 'paused' ? 'paused' : demo ? 'demo' : 'applied',
          at: eventAt,
        });
        break;
      }
      case 'channel.subscription.message': {
        // QR-053: a resub pays the same one-off loyalty bonus as a new sub.
        twitchUserId = e.userId;
        const v = upsertViewer(
          t,
          { twitchUserId: e.userId, login: e.login, displayName: e.displayName },
          eventAt,
        );
        const r = onSubscription(t, config, {
          eventId: n.messageId,
          userId: v.id,
          tier: TIER[e.tier],
          isGift: false,
          at: eventAt,
        });
        if (!qpOn) outcome = 'paused';
        recordSubEvent(t, {
          eventId: n.messageId,
          userId: v.id,
          kind: 'resub',
          tier: TIER[e.tier],
          months: e.months,
          loyaltyQp: r.loyaltyQp,
          outcome: outcome === 'paused' ? 'paused' : demo ? 'demo' : 'applied',
          at: eventAt,
        });
        break;
      }
      case 'channel.subscription.end': {
        twitchUserId = e.userId;
        const v = upsertViewer(
          t,
          { twitchUserId: e.userId, login: e.login, displayName: e.displayName },
          eventAt,
        );
        onSubscriptionEnd(t, v.id, eventAt);
        recordSubEvent(t, {
          eventId: n.messageId,
          userId: v.id,
          kind: 'end',
          tier: TIER[e.tier],
          loyaltyQp: 0,
          outcome: 'applied',
          at: eventAt,
        });
        break;
      }
      case 'channel.subscription.gift': {
        let gifter: number | null = null;
        if (!e.anonymous && e.userId && e.user) {
          twitchUserId = e.userId;
          gifter = upsertViewer(
            t,
            { twitchUserId: e.userId, login: e.user.login, displayName: e.user.displayName },
            eventAt,
          ).id;
        }
        const g = awardGiftSubscriptions(t, config, {
          eventId: n.messageId,
          gifterUserId: gifter,
          isAnonymous: e.anonymous,
          tier: TIER[e.tier],
          quantity: e.quantity,
          at: eventAt,
        });
        if (gifter !== null && !qpOn) outcome = 'paused';
        recordSubEvent(t, {
          eventId: n.messageId,
          userId: gifter,
          kind: 'gift',
          tier: TIER[e.tier],
          quantity: e.quantity,
          anonymous: gifter === null,
          loyaltyQp: g.loyaltyQp,
          outcome: outcome === 'paused' ? 'paused' : demo ? 'demo' : 'applied',
          at: eventAt,
        });
        break;
      }
      default:
        outcome = 'ignored';
    }
    t.insert(twitchEventReceipts)
      .values({
        messageId: n.messageId,
        eventType: e.type,
        twitchUserId,
        outcome,
        sentAt: Math.trunc(n.sentAt),
        receivedAt: Math.trunc(at),
      })
      .run();
    return outcome;
  });
}

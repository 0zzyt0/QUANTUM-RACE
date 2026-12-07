import { eq } from 'drizzle-orm';
import {
  getActiveConfig,
  getEarningControls,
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
 * - Chat messages have no economic effect yet (commands are QR-012), so they
 *   are not stored (no receipt flood).
 */
export function processTwitchNotice(db: Db, n: TwitchNotice, at: number): NoticeOutcome {
  if (getEnvironment(db) !== 'production') return 'not_production';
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

    const config = getActiveConfig(t, at);
    const qpOn = getEarningControls(t).qp;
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
          at,
        );
        onSubscription(t, config, {
          eventId: n.messageId,
          userId: v.id,
          tier: TIER[e.tier],
          isGift: e.isGift,
          at,
        });
        // A received gift never pays the recipient; an own sub pays only if QP is on.
        if (!e.isGift && !qpOn) outcome = 'paused';
        break;
      }
      case 'channel.subscription.end': {
        twitchUserId = e.userId;
        const v = upsertViewer(
          t,
          { twitchUserId: e.userId, login: e.login, displayName: e.displayName },
          at,
        );
        onSubscriptionEnd(t, v.id, at);
        break;
      }
      case 'channel.subscription.gift': {
        let gifter: number | null = null;
        if (!e.anonymous && e.userId && e.user) {
          twitchUserId = e.userId;
          gifter = upsertViewer(
            t,
            { twitchUserId: e.userId, login: e.user.login, displayName: e.user.displayName },
            at,
          ).id;
        }
        awardGiftSubscriptions(t, config, {
          eventId: n.messageId,
          gifterUserId: gifter,
          isAnonymous: e.anonymous,
          tier: TIER[e.tier],
          quantity: e.quantity,
          at,
        });
        if (gifter !== null && !qpOn) outcome = 'paused';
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

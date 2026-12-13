import {
  DomainError,
  localDayBounds,
  type EconomyConfig,
  type GiftPackage,
  type SubTier,
  type ViewerCategory,
} from '@quantum-race/shared';
import {
  type Db,
  presenceIntervals,
  giftSubscriptionEvents,
  earningEnabledAt,
  isEarningBlocked,
  earningEnabledThroughout,
} from '@quantum-race/database';
import { eq } from 'drizzle-orm';
import { recordQp, sumCredits } from './ledger.js';
import { setSubscription, viewerCategory } from './viewers.js';

/** Apply an optional daily cap: returns how much of `amount` may still be credited today. */
function capped(amount: number, alreadyToday: number, cap: number | null): number {
  if (cap === null) return amount;
  return Math.max(0, Math.min(amount, cap - alreadyToday));
}

export interface PresenceInput {
  eventId: string;
  userId: number;
  startedAt: number;
  endedAt: number;
  method: 'chatters_snapshot' | 'check_in' | 'chat_activity' | 'demo';
  /** Override category (otherwise derived from subscription/follow status). */
  category?: ViewerCategory;
}

export interface PresenceResult {
  status: 'applied' | 'duplicate';
  minutes: number;
  giveawayQp: number;
  loyaltyQp: number;
}

/**
 * Credit QP for an interval of ESTIMATED eligible presence (not verified watch time).
 * Giveaway QP uses one flat rate for everyone; subscription multipliers only
 * affect loyalty QP.
 */
export function awardPresence(db: Db, config: EconomyConfig, input: PresenceInput): PresenceResult {
  const ms = input.endedAt - input.startedAt;
  if (!Number.isSafeInteger(ms) || ms <= 0) {
    throw new DomainError('INVALID_ARGUMENT', 'presence interval must be positive');
  }
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 1)
    throw new DomainError('INVALID_ARGUMENT', 'presence interval shorter than a minute');
  // Never reward more than one interval's worth of time per event (prevents catch-up abuse).
  if (minutes > config.presence.intervalMinutes * 2) {
    throw new DomainError('INVALID_ARGUMENT', 'presence interval longer than allowed');
  }

  return db.transaction((tx) => {
    const t = tx as unknown as Db;
    const dup = t
      .select({ id: presenceIntervals.id })
      .from(presenceIntervals)
      .where(eq(presenceIntervals.eventId, input.eventId))
      .get();
    if (dup) return { status: 'duplicate', minutes: 0, giveawayQp: 0, loyaltyQp: 0 };

    const category = input.category ?? viewerCategory(t, input.userId);
    t.insert(presenceIntervals)
      .values({
        eventId: input.eventId,
        userId: input.userId,
        category,
        startedAt: input.startedAt,
        endedAt: input.endedAt,
        minutes,
        method: input.method,
      })
      .run();

    const day = localDayBounds(input.endedAt, config.timezone);
    // ON for the whole interval, not just now (QR-036 review E1).
    const enabled =
      !isEarningBlocked(t, input.userId) &&
      earningEnabledThroughout(t, 'qp', input.startedAt, input.endedAt);
    const g = enabled
      ? capped(
          minutes * config.presence.giveawayQpPerMinute,
          sumCredits(t, input.userId, 'giveaway', 'presence', day.start, day.end),
          config.presence.dailyGiveawayQpCap,
        )
      : 0;
    const l = enabled
      ? capped(
          minutes * config.presence.loyaltyQpPerMinute[category],
          sumCredits(t, input.userId, 'loyalty', 'presence', day.start, day.end),
          config.presence.dailyLoyaltyQpCap,
        )
      : 0;
    const base = {
      userId: input.userId,
      source: 'presence' as const,
      ruleVersion: config.version,
      actor: 'system',
      at: input.endedAt,
    };
    if (g > 0) recordQp(t, { ...base, eventId: `${input.eventId}:g`, kind: 'giveaway', amount: g });
    if (l > 0) recordQp(t, { ...base, eventId: `${input.eventId}:l`, kind: 'loyalty', amount: l });
    return { status: 'applied', minutes, giveawayQp: g, loyaltyQp: l };
  });
}

/** Package tier for a gift of `quantity` subs: largest tier with size <= quantity. */
export function giftPackageFor(packages: readonly GiftPackage[], quantity: number): GiftPackage {
  const sorted = [...packages].sort((a, b) => a.size - b.size);
  let chosen = sorted[0]!;
  for (const p of sorted) if (p.size <= quantity) chosen = p;
  return chosen;
}

/** Integer loyalty QP for a gift package (floor; basis-point multiplier). */
export function giftLoyaltyQp(config: EconomyConfig, quantity: number): number {
  if (!Number.isSafeInteger(quantity) || quantity <= 0) {
    throw new DomainError('INVALID_ARGUMENT', 'gift quantity must be a positive integer');
  }
  const pkg = giftPackageFor(config.giftSubscriptions.packages, quantity);
  return Math.floor(
    (quantity * config.giftSubscriptions.baseQpPerGift * pkg.multiplierBp) / 10_000,
  );
}

export interface GiftSubInput {
  /** Twitch EventSub message id of the `channel.subscription.gift` event. */
  eventId: string;
  gifterUserId: number | null;
  isAnonymous: boolean;
  tier: SubTier;
  quantity: number;
  at: number;
}

/**
 * Reward the PURCHASER of a gift bundle with LOYALTY QP (never giveaway QP).
 * Anonymous gifts are recorded without QP and without trying to identify the gifter.
 * Recipients are handled by `onSubscription(isGift=true)`, which grants no bonus.
 */
export function awardGiftSubscriptions(db: Db, config: EconomyConfig, input: GiftSubInput) {
  return db.transaction((tx) => {
    const t = tx as unknown as Db;
    const dup = t
      .select({ id: giftSubscriptionEvents.id })
      .from(giftSubscriptionEvents)
      .where(eq(giftSubscriptionEvents.eventId, input.eventId))
      .get();
    if (dup) return { status: 'duplicate' as const, loyaltyQp: 0 };

    const anonymous = input.isAnonymous || input.gifterUserId === null;
    const qp =
      anonymous || isEarningBlocked(t, input.gifterUserId!) || !earningEnabledAt(t, 'qp', input.at)
        ? 0
        : giftLoyaltyQp(config, input.quantity);
    t.insert(giftSubscriptionEvents)
      .values({
        eventId: input.eventId,
        gifterUserId: anonymous ? null : input.gifterUserId,
        isAnonymous: anonymous,
        tier: input.tier,
        quantity: input.quantity,
        loyaltyQpAwarded: qp,
        ruleVersion: config.version,
        receivedAt: input.at,
      })
      .run();
    if (qp > 0 && input.gifterUserId !== null) {
      recordQp(t, {
        eventId: `gift:${input.eventId}`,
        userId: input.gifterUserId,
        kind: 'loyalty',
        amount: qp,
        source: 'gift_subscription',
        ruleVersion: config.version,
        actor: 'system',
        at: input.at,
      });
    }
    return { status: 'applied' as const, loyaltyQp: qp };
  });
}

export interface SubscriptionInput {
  eventId: string;
  userId: number;
  tier: SubTier;
  /** true when the viewer RECEIVED the sub as a gift — no purchase bonus. */
  isGift: boolean;
  at: number;
}

/** Update subscription status; grant the one-off LOYALTY bonus only for own subs. */
export function onSubscription(db: Db, config: EconomyConfig, input: SubscriptionInput) {
  return db.transaction((tx) => {
    const t = tx as unknown as Db;
    setSubscription(t, input.userId, input.tier, input.isGift, input.at);
    if (input.isGift || isEarningBlocked(t, input.userId) || !earningEnabledAt(t, 'qp', input.at)) {
      return { status: 'applied' as const, loyaltyQp: 0 };
    }
    const amount = config.subscriptions.eventBonusQp[input.tier];
    if (amount <= 0) return { status: 'applied' as const, loyaltyQp: 0 };
    const r = recordQp(t, {
      eventId: `sub:${input.eventId}`,
      userId: input.userId,
      kind: 'loyalty',
      amount,
      source: 'subscription',
      ruleVersion: config.version,
      actor: 'system',
      at: input.at,
    });
    return { status: r.status, loyaltyQp: r.status === 'applied' ? amount : 0 };
  });
}

export function onSubscriptionEnd(db: Db, userId: number, at: number): void {
  setSubscription(db, userId, null, false, at);
}

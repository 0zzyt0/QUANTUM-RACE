/**
 * QR-053 — "Recompensas de Sub": subscription history, monthly summary and the
 * DEMO simulator. Subs, resubs and gift bundles only ever give LOYALTY QP
 * (no automatic ticket or reservation). Amounts come from the
 * reward rules in force (`subscriptions.eventBonusQp`, `giftSubscriptions`).
 */
import { randomUUID, randomInt } from 'node:crypto';
import { and, desc, eq, gt, gte, inArray, isNotNull, lt, ne, sql } from 'drizzle-orm';
import {
  type Db,
  earningEnabledAt,
  getActiveConfig,
  getEnvironment,
  subscriptionEvents,
  subscriptionStatus,
  users,
} from '@quantum-race/database';
import {
  type AudioEvent,
  DomainError,
  SUB_ALERTS_KEPT,
  SUB_ALERT_SLOT_MS,
  type SubAlert,
  type SubTier,
  localMonthBounds,
  subAlertLevel,
} from '@quantum-race/shared';

import { processDemoSubscription, type SubEventKind } from './twitch-events.js';
export type { SubEventKind, SubEventRow } from './twitch-events.js';

export interface SubOverview {
  /**
   * Review R2: subscribers as OBSERVED by this app (events received while it
   * ran), by tier; `gifted` = of those, received as a gift. Not Twitch's
   * official roster: events missed while the app was closed are not here, and
   * Twitch only notifies a renewal when the viewer shares it in chat.
   */
  active: { tier1: number; tier2: number; tier3: number; gifted: number };
  /** This calendar month (configured time zone). */
  month: {
    subs: number;
    resubs: number;
    giftBundles: number;
    giftedSubs: number;
    /** Gift BUNDLES (events) made anonymously — not the number of subs in them. */
    anonymousBundles: number;
    loyaltyQp: number;
  };
  qpEarningOn: boolean;
  recent: Array<{
    id: number;
    kind: SubEventKind;
    name: string | null;
    tier: string | null;
    quantity: number | null;
    months: number | null;
    anonymous: boolean;
    loyaltyQp: number;
    outcome: string;
    at: number;
  }>;
}

export function subOverview(db: Db, at: number, limit = 60): SubOverview {
  const tz = getActiveConfig(db, at).timezone;
  // Review R1: the shared helper handles every time zone and DST change.
  const from = localMonthBounds(at, tz).start;
  const active = { tier1: 0, tier2: 0, tier3: 0, gifted: 0 };
  for (const r of db
    .select({ tier: subscriptionStatus.tier, gift: subscriptionStatus.isGift })
    .from(subscriptionStatus)
    .where(isNotNull(subscriptionStatus.tier))
    .all()) {
    if (r.tier === 'tier1' || r.tier === 'tier2' || r.tier === 'tier3') active[r.tier]++;
    if (r.gift) active.gifted++;
  }
  const rows = db
    .select({
      kind: subscriptionEvents.kind,
      quantity: subscriptionEvents.quantity,
      anonymous: subscriptionEvents.anonymous,
      qp: subscriptionEvents.loyaltyQp,
    })
    .from(subscriptionEvents)
    .where(and(gte(subscriptionEvents.at, from), lt(subscriptionEvents.at, at + 1)))
    .all();
  const month = {
    subs: 0,
    resubs: 0,
    giftBundles: 0,
    giftedSubs: 0,
    anonymousBundles: 0,
    loyaltyQp: 0,
  };
  for (const r of rows) {
    if (r.kind === 'sub') month.subs++;
    if (r.kind === 'resub') month.resubs++;
    if (r.kind === 'gift') {
      month.giftBundles++;
      month.giftedSubs += r.quantity ?? 0;
      if (r.anonymous) month.anonymousBundles++;
    }
    month.loyaltyQp += r.qp;
  }
  const recent = db
    .select({
      id: subscriptionEvents.id,
      kind: subscriptionEvents.kind,
      name: users.displayName,
      tier: subscriptionEvents.tier,
      quantity: subscriptionEvents.quantity,
      months: subscriptionEvents.months,
      anonymous: subscriptionEvents.anonymous,
      loyaltyQp: subscriptionEvents.loyaltyQp,
      outcome: subscriptionEvents.outcome,
      at: subscriptionEvents.at,
    })
    .from(subscriptionEvents)
    .leftJoin(users, eq(users.id, subscriptionEvents.userId))
    // A bundle already shows its gift; one row per recipient would flood the list.
    .where(ne(subscriptionEvents.kind, 'gift_received'))
    .orderBy(desc(subscriptionEvents.at), desc(subscriptionEvents.id))
    .limit(Math.max(1, Math.min(200, limit)))
    .all()
    .map((r) => ({ ...r, kind: r.kind as SubEventKind, name: r.anonymous ? null : r.name }));
  return { active, month, qpEarningOn: earningEnabledAt(db, 'qp', at), recent };
}

export interface SimulateInput {
  kind: 'sub' | 'resub' | 'gift';
  tier: SubTier;
  /** Gift bundles: 1–100. */
  quantity?: number;
  anonymous?: boolean;
  viewer?: { userId: number; twitchUserId: string };
  redeliver?: boolean;
}

function simulatedIdentity(db: Db, label: string, selected?: SimulateInput['viewer']) {
  if (selected) {
    const u = db.select().from(users).where(eq(users.id, selected.userId)).get();
    if (!u || u.anonymizedAt !== null || u.twitchUserId !== selected.twitchUserId) {
      throw new DomainError('CONFLICT', 'DEMO viewer changed');
    }
    return { userId: u.twitchUserId, login: u.login, displayName: u.displayName };
  }
  // The number of rows can repeat across restarts. Never reuse an existing
  // identity when the operator asked for a new simulated viewer.
  let userId: string;
  do {
    userId = String(randomInt(1000000000, 10000000000));
  } while (db.select({ id: users.id }).from(users).where(eq(users.twitchUserId, userId)).get());
  return {
    userId,
    login: `demo_${label}${userId}`.toLowerCase(),
    displayName: `Demo${label}${userId.slice(-4)}`,
  };
}

/** Assemble synthetic notifications locally. IPC never supplies a Twitch payload or receipt key. */
export function simulateSubEvent(db: Db, input: SimulateInput, at: number) {
  if (getEnvironment(db) !== 'demo') {
    throw new DomainError('INVALID_STATE_TRANSITION', 'simulations only exist in DEMO mode');
  }
  at = Math.trunc(at);
  return db.transaction((tx) => {
    const t = tx as unknown as Db;
    const eventId = `demo-sub:${randomUUID()}`;
    const tier = ({ tier1: '1000', tier2: '2000', tier3: '3000' } as const)[input.tier];
    const emit = (
      event: Parameters<typeof processDemoSubscription>[1]['event'],
      messageId = eventId,
    ) => {
      const notice = { messageId, sentAt: at, event };
      const outcome = processDemoSubscription(t, notice, at);
      if (outcome === 'duplicate') throw new DomainError('CONFLICT', 'duplicate DEMO event');
      if (input.redeliver && processDemoSubscription(t, notice, at) !== 'duplicate') {
        throw new DomainError('INTEGRITY_ERROR', 'duplicate notification applied');
      }
    };
    if (input.kind === 'gift') {
      const quantity = input.quantity ?? 1;
      if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > 100) {
        throw new DomainError('INVALID_ARGUMENT', 'gift quantity must be 1–100');
      }
      const gifter = input.anonymous ? null : simulatedIdentity(t, 'Gifter', input.viewer);
      emit({
        type: 'channel.subscription.gift',
        tier,
        quantity,
        anonymous: !gifter,
        userId: gifter?.userId ?? null,
        user: gifter ? { login: gifter.login, displayName: gifter.displayName } : null,
      });
      for (let i = 0; i < quantity; i++) {
        emit(
          { type: 'channel.subscribe', tier, isGift: true, ...simulatedIdentity(t, 'Pilot') },
          `${eventId}:r${i}`,
        );
      }
    } else {
      const identity = simulatedIdentity(t, input.kind === 'sub' ? 'Sub' : 'Resub', input.viewer);
      emit(
        input.kind === 'sub'
          ? { type: 'channel.subscribe', tier, isGift: false, ...identity }
          : { type: 'channel.subscription.message', tier, months: 2, ...identity },
      );
    }
    const row = t
      .select({ loyaltyQp: subscriptionEvents.loyaltyQp })
      .from(subscriptionEvents)
      .where(eq(subscriptionEvents.eventId, eventId))
      .get();
    if (!row) throw new DomainError('INTEGRITY_ERROR', 'missing DEMO reward history');
    return { loyaltyQp: row.loyaltyQp, duplicateIgnored: !!input.redeliver };
  });
}

// ---------------------------------------------------------------- QR-055 OBS alerts

/** Highest history id (alerts only start after it: history is never replayed). */
export function lastSubEventId(db: Db): number {
  return (
    db
      .select({ id: sql<number | null>`max(${subscriptionEvents.id})` })
      .from(subscriptionEvents)
      .get()?.id ?? 0
  );
}

const TIER_NUM = { tier1: 1, tier2: 2, tier3: 3 } as const;

/**
 * New committed subs, renewals and gift bundles after `afterId` (oldest first),
 * as sanitized alerts: the anonymous purchaser is never named, recipients of a
 * gift and sub ends are not alerts, and nothing but the display name leaves.
 */
export function subAlertsSince(
  db: Db,
  afterId: number,
  /** Review S1: one per opened database; namespaces the alert ids. */
  generation: string,
  /** Review S2: presentation schedule — first free slot and the clock now. */
  schedule: { now: number; nextFree: number },
  limit = SUB_ALERTS_KEPT,
) {
  const rows = db
    .select({
      id: subscriptionEvents.id,
      kind: subscriptionEvents.kind,
      tier: subscriptionEvents.tier,
      quantity: subscriptionEvents.quantity,
      months: subscriptionEvents.months,
      anonymous: subscriptionEvents.anonymous,
      loyaltyQp: subscriptionEvents.loyaltyQp,
      at: subscriptionEvents.at,
      name: users.displayName,
      login: users.login,
    })
    .from(subscriptionEvents)
    .leftJoin(users, eq(users.id, subscriptionEvents.userId))
    .where(
      and(
        gt(subscriptionEvents.id, afterId),
        inArray(subscriptionEvents.kind, ['sub', 'resub', 'gift']),
      ),
    )
    .orderBy(subscriptionEvents.id)
    .limit(limit)
    .all();
  let slot = Math.max(Math.trunc(schedule.now), Math.trunc(schedule.nextFree));
  return {
    lastId: rows.at(-1)?.id ?? afterId,
    alerts: rows.map((r): SubAlert => {
      const showAt = slot;
      slot += SUB_ALERT_SLOT_MS;
      const kind = r.kind as SubAlert['kind'];
      const named = !r.anonymous && (r.name || r.login);
      return {
        id: `${generation}:${r.id}`,
        level: subAlertLevel(kind, r.quantity),
        kind,
        name: named ? String(r.name || r.login).slice(0, 25) : null,
        tier: TIER_NUM[(r.tier ?? 'tier1') as keyof typeof TIER_NUM] ?? 1,
        quantity: kind === 'gift' ? (r.quantity ?? 1) : null,
        months: kind === 'resub' ? (r.months ?? null) : null,
        loyaltyQp: r.loyaltyQp,
        at: r.at,
        showAt,
      };
    }),
  };
}

/**
 * QR-055 × QR-044 (agreed contract e64bdb7): one one-shot cue per alert —
 * `subs.surge` / `subs.boost` / `subs.legendary` — with the alert's stable id,
 * stamped when the alert was published (`at`, app clock) under `generation`
 * (one per opened database). Cues only; playback is QR-044's.
 */
export function subAlertAudioEvents(
  alerts: readonly SubAlert[],
  generation: string,
  now: number,
): AudioEvent[] {
  // Review S2: the cue starts with its card (same schedule), never before.
  return alerts
    .filter((a) => a.showAt <= now)
    .map((a) => ({
      id: `${a.id}:subs.${a.level}`,
      generation,
      cue: `subs.${a.level}` as const,
      at: a.showAt,
    }));
}

/** Bounded presentation window. The cursor advances only for scheduled rows. */
export function advanceSubAlertWindow(
  db: Db,
  state: { lastId: number; generation: string; alerts: SubAlert[]; nextFree: number },
  now: number,
): void {
  state.alerts = state.alerts.filter((a) => a.showAt + SUB_ALERT_SLOT_MS > now);
  const capacity = SUB_ALERTS_KEPT - state.alerts.length;
  if (capacity <= 0) return;
  const next = subAlertsSince(
    db,
    state.lastId,
    state.generation,
    { now, nextFree: state.nextFree },
    capacity,
  );
  if (next.alerts.length === 0) return;
  state.lastId = next.lastId;
  state.nextFree = next.alerts.at(-1)!.showAt + SUB_ALERT_SLOT_MS;
  state.alerts = [...state.alerts, ...next.alerts];
}

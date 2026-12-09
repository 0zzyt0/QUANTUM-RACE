/**
 * QR-053 — "Recompensas de Sub": subscription history, monthly summary and the
 * DEMO simulator. Subs, resubs and gift bundles only ever give LOYALTY QP
 * (never giveaway QP, tickets or better odds); the amounts come from the
 * reward rules in force (`subscriptions.eventBonusQp`, `giftSubscriptions`).
 */
import { randomUUID } from 'node:crypto';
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
  awardGiftSubscriptions,
  onSubscription,
  upsertViewer,
} from '@quantum-race/quantum-economy';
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
export function recordSubEvent(db: Db, row: SubEventRow): void {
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
}

let demoSeq = 0;
const demoViewer = (db: Db, label: string, at: number) => {
  demoSeq++;
  const n = Number(
    db
      .select({ c: sql<number>`count(*)` })
      .from(users)
      .get()?.c ?? 0,
  );
  const k = 980_000 + n + demoSeq;
  return upsertViewer(
    db,
    { twitchUserId: String(k), login: `demo_${label}${k}`, displayName: `Demo${label}${k % 1000}` },
    at,
  );
};

/**
 * DEMO only: simulate a sub, resub or gift bundle without Twitch, through the
 * same reward functions the live events use. Never available on the real
 * database.
 */
export function simulateSubEvent(db: Db, input: SimulateInput, at: number) {
  if (getEnvironment(db) !== 'demo') {
    throw new DomainError('INVALID_STATE_TRANSITION', 'simulations only exist in DEMO mode');
  }
  at = Math.trunc(at);
  return db.transaction((tx) => {
    const t = tx as unknown as Db;
    const config = getActiveConfig(t, at);
    const eventId = `demo-sub:${randomUUID()}`;
    if (input.kind === 'gift') {
      const quantity = input.quantity ?? 1;
      if (!Number.isSafeInteger(quantity) || quantity < 1 || quantity > 100) {
        throw new DomainError('INVALID_ARGUMENT', 'gift quantity must be 1–100');
      }
      const gifter = input.anonymous ? null : demoViewer(t, 'Gifter', at);
      const r = awardGiftSubscriptions(t, config, {
        eventId,
        gifterUserId: gifter?.id ?? null,
        isAnonymous: !!input.anonymous,
        tier: input.tier,
        quantity,
        at,
      });
      recordSubEvent(t, {
        eventId,
        userId: gifter?.id ?? null,
        kind: 'gift',
        tier: input.tier,
        quantity,
        anonymous: !!input.anonymous,
        loyaltyQp: r.loyaltyQp,
        outcome: 'demo',
        at,
      });
      // Recipients become subscribers; a received gift never pays them.
      for (let i = 0; i < quantity; i++) {
        const v = demoViewer(t, 'Pilot', at);
        const rid = `${eventId}:r${i}`;
        onSubscription(t, config, {
          eventId: rid,
          userId: v.id,
          tier: input.tier,
          isGift: true,
          at,
        });
        recordSubEvent(t, {
          eventId: rid,
          userId: v.id,
          kind: 'gift_received',
          tier: input.tier,
          loyaltyQp: 0,
          outcome: 'demo',
          at,
        });
      }
      return { loyaltyQp: r.loyaltyQp };
    }
    const v = demoViewer(t, input.kind === 'sub' ? 'Sub' : 'Resub', at);
    const r = onSubscription(t, config, {
      eventId,
      userId: v.id,
      tier: input.tier,
      isGift: false,
      at,
    });
    recordSubEvent(t, {
      eventId,
      userId: v.id,
      kind: input.kind,
      tier: input.tier,
      months: input.kind === 'resub' ? 2 + (demoSeq % 23) : null,
      loyaltyQp: r.loyaltyQp,
      outcome: 'demo',
      at,
    });
    return { loyaltyQp: r.loyaltyQp };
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

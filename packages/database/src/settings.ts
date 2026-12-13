import { and, asc, desc, eq, gt, lte, ne } from 'drizzle-orm';
import {
  DEFAULT_ECONOMY_CONFIG,
  DomainError,
  economyConfigSchema,
  type EconomyConfig,
} from '@quantum-race/shared';
import { getEnvironment, type Db } from './connection.js';
import {
  auditLogs,
  applicationSettings,
  giveawayCommitments,
  giveawaySeasons,
  rewardRules,
} from './schema.js';
import { writeAudit } from './audit.js';

// An append-only audit entry marks the single successful production cutover.
// Unified QP alone is also supported by legacy installations.
export const WALLET_ACTIVATION = 'wallet.production_activated';
export function productionWalletSince(db: Db): number | null {
  if (getEnvironment(db) !== 'production') return null;
  const row = db.select().from(auditLogs).where(eq(auditLogs.action, WALLET_ACTIVATION)).get();
  if (!row) return null;
  const data = JSON.parse(row.payloadJson);
  const hash = /^[a-f0-9]{64}$/;
  if (
    row.actor !== 'owner' ||
    row.targetType !== 'wallet' ||
    row.targetId !== 'production' ||
    !Number.isSafeInteger(row.createdAt) ||
    row.createdAt <= 0 ||
    !data ||
    !hash.test(data.digest) ||
    !hash.test(data.sha256) ||
    !/^pre-wallet-[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}\.sqlite$/.test(data.backup) ||
    ![data.tickets, data.viewers, data.seasons, data.rate].every(
      (n) => Number.isSafeInteger(n) && n >= 0,
    ) ||
    data.rate === 0
  )
    throw new DomainError('INTEGRITY_ERROR', 'invalid wallet activation');
  const rules = db.select().from(rewardRules).orderBy(desc(rewardRules.version)).limit(1).get();
  const tickets = rules && JSON.parse(rules.configJson)?.tickets;
  if (tickets?.unifiedQp !== true || tickets.loyaltyBonus?.enabled !== false)
    throw new DomainError('INTEGRITY_ERROR', 'invalid wallet rules');
  return row.createdAt;
}

export function walletEnabled(db: Db): boolean {
  return getEnvironment(db) === 'demo' || productionWalletSince(db) !== null;
}

export function assertWalletEnabled(db: Db): void {
  if (!walletEnabled(db)) throw new DomainError('INVALID_STATE_TRANSITION', 'wallet not enabled');
}

export function getSetting<T>(db: Db, key: string): T | undefined {
  const row = db.select().from(applicationSettings).where(eq(applicationSettings.key, key)).get();
  return row ? (JSON.parse(row.valueJson) as T) : undefined;
}

export function setSetting(db: Db, key: string, value: unknown, at: number): void {
  db.insert(applicationSettings)
    .values({ key, valueJson: JSON.stringify(value), updatedAt: at })
    .onConflictDoUpdate({
      target: applicationSettings.key,
      set: { valueJson: JSON.stringify(value), updatedAt: at },
    })
    .run();
}

/** Latest reward rules (the ones being edited). Seeds the defaults on first use. */
export function getLatestConfig(db: Db, at: number = Date.now()): EconomyConfig {
  const row = db.select().from(rewardRules).orderBy(desc(rewardRules.version)).limit(1).get();
  if (row) return economyConfigSchema.parse(JSON.parse(row.configJson));
  db.insert(rewardRules)
    .values({
      version: DEFAULT_ECONOMY_CONFIG.version,
      configJson: JSON.stringify(DEFAULT_ECONOMY_CONFIG),
      createdAt: at,
      createdBy: 'system',
    })
    .run();
  return DEFAULT_ECONOMY_CONFIG;
}

/**
 * Review T3 (QR-051): the reward rules IN FORCE at `at` — the newest version
 * saved at or before that moment. Economic work is always priced with the rules
 * of the moment it happened (a chat message's send time, an EventSub event
 * time, the end of a presence interval), so a delayed event never uses a newer
 * price, bonus or paid-advantage policy. A moment before the first saved
 * version uses the first version. Seeds the defaults on first use.
 */
export function getActiveConfig(db: Db, at: number = Date.now()): EconomyConfig {
  const latest = getLatestConfig(db, at);
  const row =
    db
      .select()
      .from(rewardRules)
      .where(lte(rewardRules.createdAt, at))
      .orderBy(desc(rewardRules.version))
      .limit(1)
      .get() ?? db.select().from(rewardRules).orderBy(asc(rewardRules.version)).limit(1).get();
  return row ? economyConfigSchema.parse(JSON.parse(row.configJson)) : latest;
}

/**
 * Review T3: whether a rule version saved by someone took effect inside
 * (from, to]. The defaults seeded on first use are not a change.
 */
export function rulesChangedBetween(db: Db, from: number, to: number): boolean {
  return !!db
    .select({ version: rewardRules.version })
    .from(rewardRules)
    .where(
      and(
        gt(rewardRules.createdAt, from),
        lte(rewardRules.createdAt, to),
        ne(rewardRules.createdBy, 'system'),
      ),
    )
    .limit(1)
    .get();
}

/**
 * Save a NEW version of the reward rules (old versions are kept so every past
 * transaction can be explained by the rule version it references).
 */
export function saveConfig(
  db: Db,
  next: Omit<EconomyConfig, 'version'>,
  actor: string,
  at: number = Date.now(),
  /** Extra audit detail, e.g. the confirmed before/after change list (QR-031). */
  auditDetail: Record<string, unknown> = {},
): EconomyConfig {
  return db.transaction((tx) => {
    const t = tx as unknown as Db;
    const current = getLatestConfig(t, at);
    // Review T3: versions take effect in time order; a save "in the past"
    // (clock behind the latest version) would rewrite history, so it is refused.
    const last = t.select().from(rewardRules).orderBy(desc(rewardRules.version)).limit(1).get();
    // The defaults seeded on first use carry no decision, so they do not count.
    // QR-051 review: strictly later — two versions at the same millisecond would
    // make "the rules in force at t" ambiguous.
    if (last && last.createdBy !== 'system' && at <= last.createdAt) {
      throw new DomainError('INVALID_ARGUMENT', 'the clock is behind the latest rules version');
    }
    const config = economyConfigSchema.parse({ ...next, version: current.version + 1 });
    tx.insert(rewardRules)
      .values({
        version: config.version,
        configJson: JSON.stringify(config),
        createdAt: at,
        createdBy: actor,
      })
      .run();
    const toggles: Record<string, unknown> = {};
    if (config.tickets.loyaltyBonus.enabled !== current.tickets.loyaltyBonus.enabled) {
      toggles.loyaltyBonusEnabled = config.tickets.loyaltyBonus.enabled;
    }
    if (config.quiz.subscriberShieldEnabled !== current.quiz.subscriberShieldEnabled) {
      toggles.subscriberShieldEnabled = config.quiz.subscriberShieldEnabled;
    }
    writeAudit(tx as unknown as Db, {
      action: 'reward_rules.updated',
      actor,
      targetType: 'reward_rules',
      targetId: String(config.version),
      payload: {
        fromVersion: current.version,
        toVersion: config.version,
        paidAdvantageToggles: toggles,
        ...auditDetail,
      },
      at,
    });
    return config;
  });
}

/**
 * Owner's presence policy: no giveaway QP from time in chat, no automatic
 * loyalty QP for non-following regular viewers. Keep the legacy fields for historical rules
 * and backups; append a new rule version rather than rewriting the ledger.
 */
export function normalizePresencePolicy(config: EconomyConfig): EconomyConfig {
  return {
    ...config,
    presence: {
      ...config.presence,
      giveawayQpPerMinute: 0,
      dailyGiveawayQpCap: null,
      loyaltyQpPerMinute: {
        ...config.presence.loyaltyQpPerMinute,
        regular: 0,
        follower: 10,
      },
    },
  };
}

export function ensurePresencePolicy(db: Db, at: number): EconomyConfig {
  const current = getLatestConfig(db, at);
  const next = normalizePresencePolicy(current);
  if (JSON.stringify(current) === JSON.stringify(next)) return current;
  return saveConfig(db, next, 'owner_presence_policy', at, {
    policy: 'follower_and_subscriber_presence',
    affectsOdds: true,
    previousPresence: current.presence,
    nextPresence: next.presence,
  });
}

/** Runtime switches are separate per isolated DB, not renderer state. */
export interface EarningControls {
  qp: boolean;
  tickets: boolean;
}

/**
 * Owner decision 2026-12-07: earnings start OFF on the real (production)
 * database and are switched on from the Command Center. The demo database
 * starts ON so test fleets and previews work out of the box.
 */
export function defaultEarningControls(db: Db): EarningControls {
  const on = getEnvironment(db) === 'demo';
  return { qp: on, tickets: on };
}

export function getEarningControls(db: Db): EarningControls {
  const value = getSetting<unknown>(db, 'earning_controls');
  if (value === undefined) return defaultEarningControls(db);
  if (
    !value ||
    typeof value !== 'object' ||
    !('qp' in value) ||
    !('tickets' in value) ||
    typeof value.qp !== 'boolean' ||
    typeof value.tickets !== 'boolean'
  ) {
    throw new DomainError('INTEGRITY_ERROR', 'invalid earning controls');
  }
  return { qp: value.qp, tickets: value.tickets };
}

/**
 * State of a switch at a past instant (QR-036 review E1), rebuilt from the
 * audit history: the `before` value of the first change AFTER `at`, or the
 * current value if it has not changed since. Lets delayed or queued events be
 * judged by when they happened, not when they were processed.
 */
export function earningEnabledAt(db: Db, kind: keyof EarningControls, at: number): boolean {
  const next = db
    .select({ payload: auditLogs.payloadJson })
    .from(auditLogs)
    .where(
      and(
        eq(auditLogs.action, 'earning.control_changed'),
        eq(auditLogs.targetId, kind),
        gt(auditLogs.createdAt, at),
      ),
    )
    .orderBy(asc(auditLogs.createdAt), asc(auditLogs.id))
    .get();
  if (!next) return getEarningControls(db)[kind];
  const before = (JSON.parse(next.payload) as { before?: Partial<EarningControls> }).before;
  if (typeof before?.[kind] !== 'boolean') {
    throw new DomainError('INTEGRITY_ERROR', 'invalid earning history');
  }
  return before[kind];
}

/**
 * True if the switch was ON for the WHOLE interval [from, to]: ON at `from`
 * and never changed until `to` (presence intervals, QR-013 / review E1).
 */
export function earningEnabledThroughout(
  db: Db,
  kind: keyof EarningControls,
  from: number,
  to: number,
): boolean {
  if (!earningEnabledAt(db, kind, from)) return false;
  const changed = db
    .select({ id: auditLogs.id })
    .from(auditLogs)
    .where(
      and(
        eq(auditLogs.action, 'earning.control_changed'),
        eq(auditLogs.targetId, kind),
        gt(auditLogs.createdAt, from),
        lte(auditLogs.createdAt, to),
      ),
    )
    .get();
  return !changed;
}

/** `at` = when the earning happened (event time); defaults to now. */
export function assertEarningEnabled(db: Db, kind: keyof EarningControls, at?: number): void {
  if (!(at === undefined ? getEarningControls(db)[kind] : earningEnabledAt(db, kind, at))) {
    throw new DomainError('EARNING_PAUSED', `${kind} earnings are paused`, { kind });
  }
}

/** Main process must confirm changes before invoking this service. */
export function setEarningControl(
  db: Db,
  kind: keyof EarningControls,
  enabled: boolean,
  actor: string,
  at: number,
): EarningControls {
  return db.transaction((tx) => {
    const t = tx as unknown as Db;
    const before = getEarningControls(t);
    if (before[kind] === enabled) return before;
    // Owner decision 2026-12-07: the switches can change at any time, also
    // after a real draw is precommitted. Such changes stay visible: the audit
    // entry is flagged so the season's history shows them.
    const committed =
      getEnvironment(t) === 'production' &&
      t
        .select({ id: giveawayCommitments.id })
        .from(giveawayCommitments)
        .innerJoin(giveawaySeasons, eq(giveawaySeasons.id, giveawayCommitments.seasonId))
        .where(eq(giveawaySeasons.state, 'OPEN'))
        .get() !== undefined;
    const after = { ...before, [kind]: enabled };
    setSetting(t, 'earning_controls', after, at);
    writeAudit(t, {
      action: 'earning.control_changed',
      actor,
      targetType: 'earning_controls',
      targetId: kind,
      payload: { before, after, afterDrawCommitment: committed },
      at,
    });
    return after;
  });
}

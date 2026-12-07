import { and, asc, desc, eq, gt, lte } from 'drizzle-orm';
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

/** Active (latest) reward rules. Seeds the defaults on first use. */
export function getActiveConfig(db: Db, at: number = Date.now()): EconomyConfig {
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
    const current = getActiveConfig(tx as unknown as Db, at);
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

import { desc, eq } from 'drizzle-orm';
import {
  DEFAULT_ECONOMY_CONFIG,
  DomainError,
  economyConfigSchema,
  type EconomyConfig,
} from '@quantum-race/shared';
import { getEnvironment, type Db } from './connection.js';
import {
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

export function getEarningControls(db: Db): EarningControls {
  const value = getSetting<unknown>(db, 'earning_controls');
  if (value === undefined) return { qp: true, tickets: true };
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

export function assertEarningEnabled(db: Db, kind: keyof EarningControls): void {
  if (!getEarningControls(db)[kind]) {
    throw new DomainError('INVALID_ARGUMENT', 'EARNING_PAUSED');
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
    // The switches affect real-prize odds: freeze after precommitment.
    if (getEnvironment(t) === 'production') {
      const committed = t
        .select({ id: giveawayCommitments.id })
        .from(giveawayCommitments)
        .innerJoin(giveawaySeasons, eq(giveawaySeasons.id, giveawayCommitments.seasonId))
        .where(eq(giveawaySeasons.state, 'OPEN'))
        .get();
      if (committed)
        throw new DomainError('RULES_FROZEN', 'earning controls frozen after commitment');
    }
    const after = { ...before, [kind]: enabled };
    setSetting(t, 'earning_controls', after, at);
    writeAudit(t, {
      action: 'earning.control_changed',
      actor,
      targetType: 'earning_controls',
      targetId: kind,
      payload: { before, after },
      at,
    });
    return after;
  });
}

/**
 * Application service layer used by the IPC handlers. Pure functions of an open
 * database — no Electron imports — so they can be unit-tested headless.
 */
import { desc, eq } from 'drizzle-orm';
import {
  DomainError,
  economyConfigSchema,
  localDayKey,
  type EconomyConfig,
} from '@quantum-race/shared';
import {
  type Db,
  assertIntegrity,
  auditLogs,
  getActiveConfig,
  getEnvironment,
  giftSubscriptionEvents,
  quantumTransactions,
  quizResults,
  quizSessions,
  saveConfig,
  users,
  verifyAuditChain,
} from '@quantum-race/database';
import { adjustQp, reconcileBalances } from '@quantum-race/quantum-economy';
import {
  adjustTickets,
  cancelSeason,
  createSeason,
  formatProbability,
  getOpenSeason,
  lockEntries,
  monthlySeasonWindow,
  openSeason,
  seasonStandings,
  getSeason,
} from '@quantum-race/ticket-engine';
import { seedDemoFleet, simulateTick } from '@quantum-race/simulator';
import type {
  AuditRow,
  DashboardDto,
  QpTxRow,
  SeasonDto,
  StandingsDto,
  ViewerRow,
} from '../shared/ipc.js';
import { randomInt, randomUUID } from 'node:crypto';

const ADMIN = 'owner';

function toSeasonDto(s: ReturnType<typeof getSeason> | null): SeasonDto | null {
  if (!s) return null;
  return {
    id: s.id,
    name: s.name,
    state: s.state,
    opensAt: s.opensAt,
    closesAt: s.closesAt,
    drawAt: s.drawAt,
    timezone: s.timezone,
    prizeSummary: s.prizeSummary,
  };
}

/** Latest season that is not cancelled (OPEN first). */
function currentSeason(db: Db) {
  return (
    getOpenSeason(db) ??
    (db.$client
      .prepare(
        "SELECT id FROM giveaway_seasons WHERE state <> 'CANCELLED' ORDER BY id DESC LIMIT 1",
      )
      .get() as { id: number } | undefined)
  );
}

function resolveSeason(db: Db) {
  const c = currentSeason(db);
  return c ? getSeason(db, c.id) : null;
}

export function getDashboard(db: Db, now: number): DashboardDto {
  const config = getActiveConfig(db, now);
  const c = db.$client;
  const count = (q: string) => (c.prepare(q).get() as { n: number }).n;
  const season = resolveSeason(db);
  const st = season ? seasonStandings(db, season.id) : { standings: [], totalTickets: 0 };

  const tiers = c
    .prepare(
      'SELECT tier, COUNT(*) AS n FROM subscription_status WHERE tier IS NOT NULL GROUP BY tier',
    )
    .all() as Array<{ tier: string; n: number }>;
  const tierCount = (t: string) => tiers.find((x) => x.tier === t)?.n ?? 0;

  const sums = c
    .prepare(
      'SELECT COALESCE(SUM(lifetime_giveaway_qp),0) AS g, COALESCE(SUM(lifetime_loyalty_qp),0) AS l FROM quantum_balances',
    )
    .get() as { g: number; l: number };

  const latestSubs = db
    .select({
      displayName: users.displayName,
      at: quantumTransactions.createdAt,
      amount: quantumTransactions.amount,
    })
    .from(quantumTransactions)
    .innerJoin(users, eq(users.id, quantumTransactions.userId))
    .where(eq(quantumTransactions.source, 'subscription'))
    .orderBy(desc(quantumTransactions.id))
    .limit(6)
    .all()
    .map((r) => ({
      displayName: r.displayName,
      at: r.at,
      tier:
        r.amount >= config.subscriptions.eventBonusQp.tier3
          ? 'tier3'
          : r.amount >= config.subscriptions.eventBonusQp.tier2
            ? 'tier2'
            : 'tier1',
    }));

  const latestGifts = db
    .select({
      displayName: users.displayName,
      quantity: giftSubscriptionEvents.quantity,
      at: giftSubscriptionEvents.receivedAt,
    })
    .from(giftSubscriptionEvents)
    .leftJoin(users, eq(users.id, giftSubscriptionEvents.gifterUserId))
    .orderBy(desc(giftSubscriptionEvents.id))
    .limit(6)
    .all();

  const latestQuiz = db
    .select({
      displayName: users.displayName,
      position: quizResults.position,
      tickets: quizResults.ticketsAwarded,
      at: quizSessions.rewardedAt,
    })
    .from(quizResults)
    .innerJoin(quizSessions, eq(quizSessions.id, quizResults.quizSessionId))
    .innerJoin(users, eq(users.id, quizResults.userId))
    .orderBy(desc(quizResults.id))
    .limit(6)
    .all();

  // Giveaway QP credited per local day, last 14 days.
  const since = now - 14 * 86_400_000;
  const credits = c
    .prepare(
      "SELECT amount, created_at AS at FROM quantum_transactions WHERE kind = 'giveaway' AND amount > 0 AND created_at >= ?",
    )
    .all(since) as Array<{ amount: number; at: number }>;
  const byDay = new Map<string, number>();
  for (let i = 13; i >= 0; i--) byDay.set(localDayKey(now - i * 86_400_000, config.timezone), 0);
  for (const r of credits) {
    const k = localDayKey(r.at, config.timezone);
    if (byDay.has(k)) byDay.set(k, (byDay.get(k) ?? 0) + r.amount);
  }

  let database: 'ok' | 'error' = 'ok';
  try {
    assertIntegrity(c);
  } catch {
    database = 'error';
  }

  return {
    mode: getEnvironment(db),
    twitch: { connected: false, channel: null, live: false },
    viewers: count('SELECT COUNT(*) AS n FROM users WHERE anonymized_at IS NULL'),
    subscribers: {
      tier1: tierCount('tier1'),
      tier2: tierCount('tier2'),
      tier3: tierCount('tier3'),
    },
    qp: { giveawayDistributed: sums.g, loyaltyDistributed: sums.l },
    season: toSeasonDto(season),
    seasonTickets: st.totalTickets,
    seasonParticipants: st.standings.length,
    topPilots: st.standings.slice(0, 8).map((s) => ({
      alias: s.alias,
      displayName: s.displayName,
      tickets: s.tickets,
      probability: formatProbability(s.tickets, st.totalTickets),
    })),
    latestSubs,
    latestGifts,
    latestQuiz,
    dailyGiveawayQp: [...byDay.entries()].map(([day, qp]) => ({ day, qp })),
    health: {
      database,
      auditChain: verifyAuditChain(db).ok ? 'ok' : 'broken',
      ledgerMismatches: reconcileBalances(db).length,
      overlay: 'not_configured',
    },
  };
}

export function listViewers(
  db: Db,
  search: string,
  limit: number,
  offset: number,
): { rows: ViewerRow[]; total: number } {
  const season = currentSeason(db);
  const like = `%${search.replace(/[%_\\]/g, (m) => `\\${m}`).toLowerCase()}%`;
  const where =
    "WHERE u.anonymized_at IS NULL AND (lower(u.login) LIKE ? ESCAPE '\\' OR lower(u.display_name) LIKE ? ESCAPE '\\' OR u.twitch_user_id = ?)";
  const total = (
    db.$client.prepare(`SELECT COUNT(*) AS n FROM users u ${where}`).get(like, like, search) as {
      n: number;
    }
  ).n;
  const rows = db.$client
    .prepare(
      `SELECT u.id, u.twitch_user_id AS twitchUserId, u.login, u.display_name AS displayName, u.alias,
              CASE WHEN s.tier IS NOT NULL THEN s.tier WHEN u.is_follower THEN 'follower' ELSE 'regular' END AS category,
              COALESCE(b.giveaway_qp, 0) AS giveawayQp, COALESCE(b.loyalty_qp, 0) AS loyaltyQp,
              COALESCE(t.tickets, 0) AS tickets
         FROM users u
         LEFT JOIN subscription_status s ON s.user_id = u.id
         LEFT JOIN quantum_balances b ON b.user_id = u.id
         LEFT JOIN ticket_balances t ON t.user_id = u.id AND t.season_id = ?
         ${where}
         ORDER BY tickets DESC, giveawayQp DESC, u.id
         LIMIT ? OFFSET ?`,
    )
    .all(season?.id ?? -1, like, like, search, limit, offset) as ViewerRow[];
  return { rows, total };
}

export function recentQp(db: Db, limit: number): QpTxRow[] {
  return db
    .select({
      id: quantumTransactions.id,
      displayName: users.displayName,
      kind: quantumTransactions.kind,
      amount: quantumTransactions.amount,
      source: quantumTransactions.source,
      reason: quantumTransactions.reason,
      createdAt: quantumTransactions.createdAt,
    })
    .from(quantumTransactions)
    .innerJoin(users, eq(users.id, quantumTransactions.userId))
    .orderBy(desc(quantumTransactions.id))
    .limit(limit)
    .all();
}

export function manualQpAdjust(
  db: Db,
  input: { userId: number; kind: 'giveaway' | 'loyalty'; amount: number; reason: string },
  now: number,
) {
  const config = getActiveConfig(db, now);
  return adjustQp(db, {
    ...input,
    eventId: `admin-qp-${randomUUID()}`,
    ruleVersion: config.version,
    actor: ADMIN,
    at: now,
  });
}

export function getCurrentSeason(db: Db): SeasonDto | null {
  return toSeasonDto(resolveSeason(db));
}

export function createMonthly(db: Db, prizeSummary: string | undefined, now: number): SeasonDto {
  const config = getActiveConfig(db, now);
  const w = monthlySeasonWindow(now, config.timezone);
  const months = [
    'Enero',
    'Febrero',
    'Marzo',
    'Abril',
    'Mayo',
    'Junio',
    'Julio',
    'Agosto',
    'Septiembre',
    'Octubre',
    'Noviembre',
    'Diciembre',
  ];
  const s = createSeason(db, {
    name: `${months[w.month - 1]} ${w.year}`,
    opensAt: w.opensAt,
    closesAt: w.closesAt,
    drawAt: w.drawAt,
    timezone: config.timezone,
    ...(prizeSummary ? { prizeSummary } : {}),
    actor: ADMIN,
    at: now,
  });
  return toSeasonDto(s)!;
}

export const seasonOps = {
  open: (db: Db, id: number, now: number) => toSeasonDto(openSeason(db, id, ADMIN, now)),
  lock: (db: Db, id: number, now: number) => toSeasonDto(lockEntries(db, id, ADMIN, now)),
  cancel: (db: Db, id: number, reason: string, now: number) =>
    toSeasonDto(cancelSeason(db, id, ADMIN, reason, now)),
};

export function getStandings(db: Db, seasonId?: number): StandingsDto {
  const season = seasonId ? getSeason(db, seasonId) : resolveSeason(db);
  if (!season) return { season: null, totalTickets: 0, rows: [] };
  const st = seasonStandings(db, season.id);
  return {
    season: toSeasonDto(season),
    totalTickets: st.totalTickets,
    rows: st.standings.map((s) => ({
      ...s,
      probability: formatProbability(s.tickets, st.totalTickets, 3),
    })),
  };
}

export function manualTicketAdjust(
  db: Db,
  input: { userId: number; amount: number; reason: string },
  now: number,
) {
  const season = getOpenSeason(db);
  if (!season) throw new DomainError('SEASON_NOT_OPEN', 'no open season');
  return adjustTickets(db, {
    ...input,
    seasonId: season.id,
    eventId: `admin-tk-${randomUUID()}`,
    actor: ADMIN,
    at: now,
  });
}

/** One leaf of the reward rules that a save would change. */
export interface RuleChange {
  path: string;
  before: string;
  after: string;
}

/**
 * What saving `raw` would do, computed in the MAIN process from the database —
 * never from renderer-supplied flags (QR-031). The native dialog shows exactly
 * this, and `applyRulesChange` refuses to save anything else.
 */
export interface RulesChangePlan {
  baseVersion: number;
  changes: RuleChange[];
  /** True when a change alters who can win a real prize or with what weight. */
  affectsOdds: boolean;
  enablesPaidAdvantage: boolean;
  openSeason: { id: number; name: string } | null;
}

/** Rule paths that change giveaway odds (tickets earned, weights or eligibility). */
const ODDS_PREFIXES = [
  'tickets.',
  'quiz.',
  'presence.intervalMinutes',
  'presence.giveawayQpPerMinute',
  'presence.dailyGiveawayQpCap',
  'timezone',
];

function flatten(value: unknown, prefix: string, out: Map<string, string>): void {
  if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
    for (const key of Object.keys(value).sort()) {
      flatten((value as Record<string, unknown>)[key], prefix ? `${prefix}.${key}` : key, out);
    }
    return;
  }
  // Arrays (gift packages) are compared and shown as a whole.
  out.set(prefix, JSON.stringify(value));
}

export function diffRules(before: EconomyConfig, after: EconomyConfig): RuleChange[] {
  const a = new Map<string, string>();
  const b = new Map<string, string>();
  flatten({ ...before, version: 0 }, '', a);
  flatten({ ...after, version: 0 }, '', b);
  const paths = [...new Set([...a.keys(), ...b.keys()])].sort();
  return paths
    .filter((p) => a.get(p) !== b.get(p))
    .map((p) => ({ path: p, before: a.get(p) ?? '—', after: b.get(p) ?? '—' }));
}

function parseProposedRules(db: Db, raw: unknown, now: number) {
  const current = getActiveConfig(db, now);
  const next = economyConfigSchema.parse({ ...(raw as object), version: current.version });
  return { current, next };
}

export function planRulesChange(db: Db, raw: unknown, now: number): RulesChangePlan {
  const { current, next } = parseProposedRules(db, raw, now);
  const changes = diffRules(current, next);
  const open = getOpenSeason(db);
  return {
    baseVersion: current.version,
    changes,
    affectsOdds: changes.some((c) => ODDS_PREFIXES.some((p) => c.path.startsWith(p))),
    enablesPaidAdvantage:
      (next.tickets.loyaltyBonus.enabled && !current.tickets.loyaltyBonus.enabled) ||
      (next.quiz.subscriberShieldEnabled && !current.quiz.subscriberShieldEnabled),
    openSeason: open ? { id: open.id, name: open.name } : null,
  };
}

/** Refusals that no confirmation can override. */
export function assertRulesChangeAllowed(plan: RulesChangePlan): void {
  if (plan.changes.length === 0) throw new DomainError('NO_CHANGES', 'nothing to save');
  if (plan.enablesPaidAdvantage && plan.openSeason) {
    // A payment-linked advantage may only start with a NEW season, never change
    // the odds of a season in which viewers already participated for free.
    throw new DomainError('RULES_FROZEN', 'PAID_ADVANTAGE_MID_SEASON', {
      seasonId: plan.openSeason.id,
    });
  }
}

/**
 * Save new reward rules after the owner confirmed `confirmedBaseVersion`'s plan
 * in the native dialog. Recomputes the plan inside the write so a concurrent
 * change cannot be saved under a confirmation that described something else.
 */
export function applyRulesChange(
  db: Db,
  raw: unknown,
  confirmedBaseVersion: number,
  now: number,
): EconomyConfig {
  const plan = planRulesChange(db, raw, now);
  if (plan.baseVersion !== confirmedBaseVersion) {
    throw new DomainError('CONFLICT', 'rules changed since the confirmation was shown');
  }
  assertRulesChangeAllowed(plan);
  const { next } = parseProposedRules(db, raw, now);
  const { version: _v, ...rest } = next;
  return saveConfig(db, rest, ADMIN, now, {
    changes: plan.changes,
    affectsOdds: plan.affectsOdds,
    openSeasonId: plan.openSeason?.id ?? null,
  });
}

export function listAudit(db: Db, limit: number): AuditRow[] {
  return db
    .select({
      id: auditLogs.id,
      action: auditLogs.action,
      actor: auditLogs.actor,
      targetType: auditLogs.targetType,
      targetId: auditLogs.targetId,
      payloadJson: auditLogs.payloadJson,
      createdAt: auditLogs.createdAt,
      hash: auditLogs.hash,
    })
    .from(auditLogs)
    .orderBy(desc(auditLogs.id))
    .limit(limit)
    .all();
}

export function demoSeed(
  db: Db,
  size: number,
  distribution: 'equal' | 'realistic' | 'whale',
  now: number,
) {
  return seedDemoFleet(db, { size, distribution, seed: randomInt(1, 2 ** 31 - 1), at: now });
}

export function demoTicks(db: Db, count: number, now: number) {
  const interval = getActiveConfig(db, now).presence.intervalMinutes * 60_000;
  let presence = 0;
  for (let i = 0; i < count; i++) {
    const r = simulateTick(db, randomInt(1, 2 ** 31 - 1), now - (count - 1 - i) * interval);
    presence += r.presenceAwards;
  }
  return { ticks: count, presenceAwards: presence };
}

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
  monthlySeasonWindow,
  openSeason,
  seasonStandings,
  getSeason,
} from '@quantum-race/ticket-engine';
import { seedDemoFleet, simulateTick } from '@quantum-race/simulator';
import {
  confirmPublications,
  fetchVerifiedBeacon,
  finalizeDraw,
  getCommitment,
  getOfficialResult,
  getSnapshot,
  lockWithSnapshot,
  precommitDraw,
  roundReleaseUnixMs,
  type FetchLike,
  type SeedVault,
} from '@quantum-race/giveaway-engine';
import { giveawayPublications, assertDemo } from '@quantum-race/database';
import type {
  AuditRow,
  GiveawayStatusDto,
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
  // Official lock = reconcile + freeze + immutable draw snapshot (requires the precommitment).
  lock: (db: Db, id: number, now: number) => {
    lockWithSnapshot(db, { seasonId: id, actor: ADMIN, at: now });
    return toSeasonDto(getSeason(db, id));
  },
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

/** True when saving `raw` would turn ON a payment-linked advantage switch. */
export function enablesPaidAdvantage(db: Db, raw: unknown, now: number): boolean {
  const current = getActiveConfig(db, now);
  const parsed = economyConfigSchema.safeParse({ ...(raw as object), version: current.version });
  if (!parsed.success) return false;
  return (
    (parsed.data.tickets.loyaltyBonus.enabled && !current.tickets.loyaltyBonus.enabled) ||
    (parsed.data.quiz.subscriberShieldEnabled && !current.quiz.subscriberShieldEnabled)
  );
}

/**
 * Save new reward rules. Turning ON a paid-advantage option (loyalty→tickets or
 * subscriber shield) requires an explicit acknowledgement from the owner.
 */
export function saveRules(
  db: Db,
  raw: unknown,
  acknowledgePaidAdvantage: boolean,
  now: number,
): EconomyConfig {
  const current = getActiveConfig(db, now);
  const parsed = economyConfigSchema.parse({ ...(raw as object), version: current.version });
  const enabling =
    (parsed.tickets.loyaltyBonus.enabled && !current.tickets.loyaltyBonus.enabled) ||
    (parsed.quiz.subscriberShieldEnabled && !current.quiz.subscriberShieldEnabled);
  if (enabling && !acknowledgePaidAdvantage) {
    throw new DomainError('INVALID_ARGUMENT', 'PAID_ADVANTAGE_ACK_REQUIRED');
  }
  // Once a draw is committed, the disclosed payment-linked switches cannot change for that season.
  const toggled =
    parsed.tickets.loyaltyBonus.enabled !== current.tickets.loyaltyBonus.enabled ||
    parsed.quiz.subscriberShieldEnabled !== current.quiz.subscriberShieldEnabled;
  const open = getOpenSeason(db);
  if (toggled && open && getCommitment(db, open.id)) {
    throw new DomainError('INVALID_ARGUMENT', 'PAID_ADVANTAGE_FROZEN');
  }
  const { version: _v, ...rest } = parsed;
  return saveConfig(db, rest, ADMIN, now);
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

// ---------------------------------------------------------------------------
// Monthly giveaway (ADR-0005 v1, QR-005)
// ---------------------------------------------------------------------------

export function giveawayStatus(db: Db, now: number): GiveawayStatusDto {
  const season = resolveSeason(db);
  const c = season ? getCommitment(db, season.id) : null;
  const snap = season ? getSnapshot(db, season.id) : null;
  const result = season ? getOfficialResult(db, season.id) : null;
  const manifest = c
    ? (JSON.parse(c.manifestJson) as {
        paidAdvantages: { loyaltyBonusTickets: boolean; quizShield: boolean };
      })
    : null;
  const winner = result
    ? (db
        .select({ n: users.displayName })
        .from(users)
        .where(eq(users.id, result.winnerUserId))
        .get()?.n ?? '')
    : '';
  return {
    now,
    mode: getEnvironment(db),
    season: toSeasonDto(season),
    commitment:
      c && manifest
        ? {
            drawId: c.drawId,
            commitment: c.commitment,
            round: c.targetRound,
            roundReleaseUnixMs: Number(roundReleaseUnixMs(BigInt(c.targetRound))),
            cutoffUnixMs: c.cutoffUnixMs,
            manifestJson: c.manifestJson,
            manifestHash: c.manifestHash,
            paidAdvantages: manifest.paidAdvantages,
          }
        : null,
    snapshot: snap
      ? {
          hash: snap.snapshotHash,
          total: snap.totalTickets,
          participants: snap.participantCount,
          text: snap.snapshotText,
        }
      : null,
    publications: c
      ? db
          .select({ kind: giveawayPublications.kind, url: giveawayPublications.url })
          .from(giveawayPublications)
          .where(eq(giveawayPublications.drawId, c.drawId))
          .all()
      : [],
    result: result
      ? {
          winnerAlias: result.winnerAlias,
          winnerDisplayName: winner,
          winnerTickets: result.winnerWeight,
          totalTickets: result.totalTickets,
          index: result.index,
          counter: result.counter,
          envelopeJson: result.envelopeJson,
        }
      : null,
  };
}

export const giveawayOps = {
  precommit: (db: Db, vault: SeedVault, seasonId: number, now: number) => {
    precommitDraw(db, vault, { seasonId, actor: ADMIN, at: now });
    return giveawayStatus(db, now);
  },
  confirmPublications: (
    db: Db,
    p: { seasonId: number; manifestUrl: string; snapshotUrl: string },
    now: number,
  ) => {
    confirmPublications(db, { ...p, actor: ADMIN, at: now });
    return giveawayStatus(db, now);
  },
  finalize: async (
    db: Db,
    vault: SeedVault,
    seasonId: number,
    now: () => number,
    fetchImpl?: FetchLike,
  ) => {
    const c = getCommitment(db, seasonId);
    if (!c) throw new DomainError('INVALID_STATE_TRANSITION', 'no commitment');
    const existing = getOfficialResult(db, seasonId);
    if (!existing) {
      const beacon = await fetchVerifiedBeacon(BigInt(c.targetRound), fetchImpl);
      finalizeDraw(db, vault, { seasonId, beacon, actor: ADMIN, at: now() });
    }
    return giveawayStatus(db, now());
  },
};

/**
 * DEMO ONLY: a short season (entries close in 90 s, draw ≈ 4 min) with a fresh
 * 50-pilot fleet, so the whole official flow can be rehearsed with a REAL beacon.
 */
export function demoQuickSeason(db: Db, now: number) {
  assertDemo(db);
  const open = getOpenSeason(db);
  if (open) cancelSeason(db, open.id, ADMIN, 'demo: replaced by a quick rehearsal season', now);
  const config = getActiveConfig(db, now);
  const s = createSeason(db, {
    name: 'DEMO — ensayo rápido',
    opensAt: now - 3_600_000,
    closesAt: now + 90_000,
    drawAt: now + 90_000,
    timezone: config.timezone,
    prizeSummary: 'DEMO — premio simulado',
    actor: ADMIN,
    at: now,
  });
  openSeason(db, s.id, ADMIN, now);
  seedDemoFleet(db, {
    size: 50,
    distribution: 'realistic',
    seed: randomInt(1, 2 ** 31 - 1),
    at: now,
  });
  return toSeasonDto(getSeason(db, s.id));
}

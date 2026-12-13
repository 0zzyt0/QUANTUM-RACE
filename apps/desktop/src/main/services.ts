/**
 * Application service layer used by the IPC handlers. Pure functions of an open
 * database — no Electron imports — so they can be unit-tested headless.
 */
import {
  busyGiveaway,
  cancelScheduled,
  cancelOrPostponeActive,
  closeEntries,
  getSimple,
  isGiveawayLaunchPaused,
  latestSimpleSeasonId,
} from './simple-giveaway.js';
import { shipsByLogin } from './hangar.js';
import { desc, eq } from 'drizzle-orm';
import {
  DomainError,
  economyConfigSchema,
  localDayKey,
  lastLocalDays,
  type EconomyConfig,
} from '@quantum-race/shared';
import {
  type Db,
  assertIntegrity,
  auditLogs,
  getActiveConfig,
  getLatestConfig,
  normalizePresencePolicy,
  getEnvironment,
  walletEnabled,
  assertWalletEnabled,
  productionWalletSince,
  isEarningBlocked,
  giftSubscriptionEvents,
  quantumTransactions,
  quizResults,
  quizSessions,
  saveConfig,
  users,
  verifyAuditChain,
  writeAudit,
} from '@quantum-race/database';
import { adjustQp, getQpBalance, reconcileBalances } from '@quantum-race/quantum-economy';
import {
  adjustTickets,
  getTicketBalance,
  cancelSeason,
  createSeason,
  formatProbability,
  getOpenSeason,
  monthlySeasonWindow,
  openSeasonWithCarryOver,
  cancelSeasonKeepingTickets,
  seasonStandings,
  recoverableTickets,
  getUserTicketBreakdown,
  recordWalletMovement,
  getWalletBalance,
  netWalletParticipation,
  redeemWalletTickets,
  previewCancelledTicketRecovery,
  previewFinalizedTicketSettlement,
  recoverCancelledTicketsToWallet,
  recoverFinalizedSurplusToWallet,
  moveWalletParticipation,
  walletParticipationPaused,
  setWalletParticipationPaused,
  getSeason,
} from '@quantum-race/ticket-engine';
import { demoPilots, seedDemoFleet, simulateTick } from '@quantum-race/simulator';
import {
  BEACON_RETRY_WINDOW_MS,
  MIN_CUTOFF_TO_BEACON_MS,
  getChatPublications,
  cancelDraw,
  getPrizeClaim,
  getPrizeContacts,
  markRacing,
  revealWinner,
  updatePrizeClaim,
  type ContactMedium,
  type DeclineReason,
  type PrizeAction,
  cinematicSeedForEnvelope,
  committedRules,
  usesWalletRules,
  confirmPublications,
  lastCancellation,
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
  assertOfficialRules,
  assertChatRecord,
  turnDeadlineOf,
} from '@quantum-race/giveaway-engine';
import { giveawayPublications, assertDemo } from '@quantum-race/database';
import type {
  LaunchReadiness,
  AuditRow,
  GiveawayStatusDto,
  DashboardDto,
  QpTxRow,
  RaceStartDto,
  SeasonDto,
  StandingsDto,
  ViewerRow,
} from '../shared/ipc.js';
import { createHash, randomInt, randomUUID } from 'node:crypto';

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
  const st = season ? seasonStandings(db, season.id, config) : { standings: [], totalTickets: 0 };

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

  // Giveaway QP credited per local day, last 30 days (QR-049: «el último mes»).
  const DAYS = 30;
  // Review K4: calendar days in the configured timezone (DST-safe).
  const window = lastLocalDays(now, config.timezone, DAYS);
  const since = window.since;
  const credits = c
    .prepare(
      config.tickets.unifiedQp === true
        ? 'SELECT amount, created_at AS at FROM quantum_transactions WHERE amount > 0 AND created_at >= ?'
        : "SELECT amount, created_at AS at FROM quantum_transactions WHERE kind = 'giveaway' AND amount > 0 AND created_at >= ?",
    )
    .all(since) as Array<{ amount: number; at: number }>;
  const byDay = new Map<string, number>();
  const ticketByDay = new Map<string, number>();
  for (const k of window.days) {
    byDay.set(k, 0);
    ticketByDay.set(k, 0);
  }
  for (const r of credits) {
    const k = localDayKey(r.at, config.timezone);
    if (byDay.has(k)) byDay.set(k, (byDay.get(k) ?? 0) + r.amount);
  }
  // Review K4: NEW tickets per local day — positive credits from redemption,
  // QUIZ!, coin/community events and positive corrections. Tickets moved between
  // seasons (carry-over) are not new and are left out; negative corrections are
  // not subtracted.
  const ticketCredits = c
    .prepare(
      `SELECT amount, created_at AS at FROM ticket_transactions
        WHERE amount > 0 AND source NOT IN ('carry_over', 'wallet_participation') AND created_at >= ?
        UNION ALL
        SELECT amount, created_at AS at FROM ticket_wallet_transactions
        WHERE amount > 0 AND source IN ('admin_adjustment','redeem_qp','quiz','community_event')
          AND created_at >= ?`,
    )
    .all(since, since) as Array<{ amount: number; at: number }>;
  for (const r of ticketCredits) {
    const k = localDayKey(r.at, config.timezone);
    if (ticketByDay.has(k)) ticketByDay.set(k, (ticketByDay.get(k) ?? 0) + r.amount);
  }

  let database: 'ok' | 'error' = 'ok';
  try {
    assertIntegrity(c);
  } catch {
    database = 'error';
  }

  return {
    mode: getEnvironment(db),
    legacySimulationBlocked: legacyOpeningBlocked(db),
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
      login: s.login,
      displayName: s.displayName,
      tickets: s.tickets,
      probability: formatProbability(s.drawTickets, st.totalTickets),
    })),
    latestSubs,
    latestGifts,
    latestQuiz,
    dailyGiveawayQp: [...byDay.entries()].map(([day, qp]) => ({ day, qp })),
    dailyTickets: [...ticketByDay.entries()].map(([day, tickets]) => ({ day, tickets })),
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
): { rows: ViewerRow[]; total: number; mode: 'demo' | 'production'; seasonId: number | null } {
  // Only active entries count as assigned tickets; completed seasons are history.
  const season = db.$client
    .prepare(
      "SELECT id FROM giveaway_seasons WHERE state IN ('OPEN', 'ENTRIES_LOCKED', 'DRAW_COMMITTED') ORDER BY id DESC LIMIT 1",
    )
    .get() as { id: number } | undefined;
  const like = `%${search.replace(/[%_\\]/g, (m) => `\\${m}`).toLowerCase()}%`;
  const where =
    "WHERE u.anonymized_at IS NULL AND (lower(u.login) LIKE ? ESCAPE '\\' OR lower(u.display_name) LIKE ? ESCAPE '\\' OR u.twitch_user_id = ?)";
  const total = (
    db.$client.prepare(`SELECT COUNT(*) AS n FROM users u ${where}`).get(like, like, search) as {
      n: number;
    }
  ).n;
  const open = getOpenSeason(db);
  const commitment = open ? getCommitment(db, open.id) : null;
  const walletOnly = commitment && usesWalletRules(committedRules(commitment.manifestJson));
  const rows = db.$client
    .prepare(
      `SELECT u.id, u.twitch_user_id AS twitchUserId, u.login, u.display_name AS displayName,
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
  return {
    rows: rows.map((row) => ({
      ...row,
      recoverableTickets: recoverableTickets(db, row.id),
      wallet: walletEnabled(db) ? getUserTicketBreakdown(db, row.id) : undefined,
    })),
    total,
    mode: getEnvironment(db),
    // This ID controls the legacy season adjustment option in the viewer dialog.
    seasonId: walletOnly ? null : (open?.id ?? null),
  };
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

/** Refuse an adjustment drafted against a different database, viewer or season. */
export function assertAdjustmentContext(
  db: Db,
  input: {
    userId: number;
    twitchUserId: string;
    mode: 'demo' | 'production';
    seasonId?: number;
  },
  tickets: boolean,
): void {
  if (getEnvironment(db) !== input.mode) {
    throw new DomainError('CONFLICT', 'Adjustment environment changed');
  }
  const viewer = db.select().from(users).where(eq(users.id, input.userId)).get();
  if (!viewer || viewer.twitchUserId !== input.twitchUserId || viewer.anonymizedAt !== null) {
    throw new DomainError('CONFLICT', 'Adjustment viewer changed');
  }
  if (tickets && (!input.seasonId || getOpenSeason(db)?.id !== input.seasonId)) {
    throw new DomainError('CONFLICT', 'Adjustment season changed');
  }
}

/** Reset balances through append-only, audited debits, never by deleting history. */
export function resetViewerBalances(
  db: Db,
  input: {
    userId?: number;
    twitchUserId?: string;
    mode: 'demo' | 'production';
    reason: string;
    tickets: boolean;
    wallet?: boolean;
    qp?: boolean;
  },
  now: number,
) {
  if (input.wallet || input.qp === false) assertDemo(db);
  if (input.qp === false && !input.wallet && !input.tickets) {
    throw new DomainError('INVALID_ARGUMENT', 'select at least one balance');
  }
  if (getEnvironment(db) !== input.mode) throw new DomainError('CONFLICT', 'mode changed');
  const reason = input.reason.trim();
  if (reason.length < 3 || reason.length > 500)
    throw new DomainError('INVALID_ARGUMENT', 'reason required');
  if (input.userId !== undefined) {
    if (!input.twitchUserId) throw new DomainError('INVALID_ARGUMENT', 'viewer identity required');
    assertAdjustmentContext(
      db,
      { userId: input.userId, twitchUserId: input.twitchUserId, mode: input.mode },
      false,
    );
  }
  return db.$client.transaction(() => {
    const season = getOpenSeason(db);
    if (
      input.tickets &&
      db.$client
        .prepare(
          "SELECT id FROM giveaway_seasons WHERE state IN ('ENTRIES_LOCKED','DRAW_COMMITTED','DRAW_FINALIZED','RACING','WINNER_REVEALED','PRIZE_PENDING') LIMIT 1",
        )
        .get()
    ) {
      throw new DomainError('INVALID_STATE_TRANSITION', 'a draw or prize is protected');
    }
    if (input.tickets && season && getCommitment(db, season.id)) {
      throw new DomainError(
        'INVALID_STATE_TRANSITION',
        'cancel the committed giveaway before resetting ticket balances',
      );
    }
    // Cancelled/locked balances are historical; their carry-over is not erased.
    if (input.tickets && !season)
      throw new DomainError('SEASON_NOT_OPEN', 'no editable ticket season');
    const ids =
      input.userId === undefined
        ? (
            db.$client.prepare('SELECT id FROM users WHERE anonymized_at IS NULL').all() as Array<{
              id: number;
            }>
          ).map((u) => u.id)
        : [input.userId];
    // Do not partially reset QP or silently return reserved tickets into a free wallet.
    // The operator must resolve participation explicitly before a destructive reset.
    if (input.tickets && season) {
      for (const id of ids) {
        if (netWalletParticipation(db, id, season.id) > 0) {
          throw new DomainError(
            'INVALID_STATE_TRANSITION',
            'release wallet reservations before resetting balances',
          );
        }
      }
    }
    const config = getActiveConfig(db, now);
    const operation = randomUUID();
    let changed = 0;
    for (const id of ids) {
      const b = getQpBalance(db, id);
      for (const [kind, amount] of [
        ['giveaway', b.giveawayQp],
        ['loyalty', b.loyaltyQp],
      ] as const) {
        if (input.qp === false || amount <= 0) continue;
        adjustQp(db, {
          eventId: 'reset:' + operation + ':' + id + ':' + kind,
          userId: id,
          kind,
          amount: -amount,
          reason,
          actor: ADMIN,
          ruleVersion: config.version,
          at: now,
        });
        changed++;
      }
      if (input.wallet) {
        const amount = getWalletBalance(db, id);
        if (amount > 0) {
          recordWalletMovement(db, {
            eventId: 'reset:' + operation + ':' + id + ':wallet',
            userId: id,
            amount: -amount,
            source: 'admin_reset',
            reference: reason,
            actor: ADMIN,
            at: now,
          });
          changed++;
        }
      }
      if (input.tickets && season) {
        const amount = getTicketBalance(db, id, season.id).tickets;
        if (amount > 0) {
          adjustTickets(db, {
            eventId: 'reset:' + operation + ':' + id + ':tickets',
            userId: id,
            seasonId: season.id,
            amount: -amount,
            reason,
            actor: ADMIN,
            at: now,
          });
          changed++;
        }
      }
    }
    writeAudit(db, {
      action: 'balances.reset',
      actor: ADMIN,
      targetType: input.userId === undefined ? 'economy' : 'user',
      targetId: String(input.userId ?? 'all'),
      payload: {
        operation,
        reason,
        tickets: input.tickets,
        wallet: input.wallet === true,
        qp: input.qp !== false,
        users: ids.length,
        changed,
        seasonId: season?.id ?? null,
      },
      at: now,
    });
    return { users: ids.length, changed };
  })();
}

export function manualQpAdjust(
  db: Db,
  input: {
    userId: number;
    kind: 'giveaway' | 'loyalty' | 'unified';
    amount: number;
    reason: string;
  },
  now: number,
) {
  const config = getActiveConfig(db, now);
  const eventId = `admin-qp-${randomUUID()}`;
  const base = {
    userId: input.userId,
    reason: input.reason,
    ruleVersion: config.version,
    actor: ADMIN,
    at: now,
  };
  if ((input.kind === 'unified') !== (config.tickets.unifiedQp === true)) {
    throw new DomainError('CONFLICT', 'QP mode changed');
  }
  if (input.kind !== 'unified') {
    return adjustQp(db, { ...base, eventId, kind: input.kind, amount: input.amount });
  }
  return db.$client.transaction(() => {
    const b = getQpBalance(db, input.userId);
    const total = b.giveawayQp + b.loyaltyQp;
    const next = total + input.amount;
    if (
      !Number.isSafeInteger(input.amount) ||
      !Number.isSafeInteger(total) ||
      !Number.isSafeInteger(next) ||
      input.amount === 0
    ) {
      throw new DomainError('INVALID_ARGUMENT', 'invalid unified QP amount');
    }
    if (next < 0) throw new DomainError('INSUFFICIENT_QP', 'insufficient unified QP');
    const giveaway = input.amount > 0 ? input.amount : -Math.min(b.giveawayQp, -input.amount);
    const loyalty = input.amount - giveaway;
    if (giveaway !== 0) {
      adjustQp(db, { ...base, eventId: eventId + ':g', kind: 'giveaway', amount: giveaway });
    }
    if (loyalty !== 0) {
      adjustQp(db, { ...base, eventId: eventId + ':l', kind: 'loyalty', amount: loyalty });
    }
    return { status: 'applied' as const, balance: next };
  })();
}

export function getCurrentSeason(db: Db): SeasonDto | null {
  return toSeasonDto(resolveSeason(db));
}

export function createMonthly(db: Db, prizeSummary: string | undefined, now: number): SeasonDto {
  const config = getActiveConfig(db, now);
  if (productionWalletSince(db) !== null)
    throw new DomainError('INVALID_STATE_TRANSITION', 'use the wallet giveaway wizard');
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

// Scheduled draws must open through openNow, which also commits their rules.
function legacyOpeningBlocked(db: Db): boolean {
  if (productionWalletSince(db) !== null) return true;
  const active = busyGiveaway(db);
  if (!active) return false;
  // ADR-0011 allows the next legacy season after a frozen production snapshot.
  if (getEnvironment(db) === 'production') return active.state === 'DRAFT';
  return active.state !== 'OPEN' || !!getSimple(db, active.id) || !!getCommitment(db, active.id);
}

function assertLegacyOpeningAllowed(db: Db) {
  if (legacyOpeningBlocked(db)) {
    throw new DomainError('GIVEAWAY_RUNNING', 'resolve the scheduled or committed giveaway first');
  }
}

export const seasonOps = {
  open: (db: Db, id: number, now: number) => {
    assertLegacyOpeningAllowed(db);
    if (getSimple(db, id)) throw new DomainError('GIVEAWAY_RUNNING', 'use scheduled opening');
    return toSeasonDto(openSeasonWithCarryOver(db, id, ADMIN, now).season);
  },
  // Official lock = reconcile + freeze + immutable draw snapshot (requires the precommitment).
  lock: (db: Db, id: number, now: number) => {
    if (getSimple(db, id)) return toSeasonDto(closeEntries(db, id, now));
    lockWithSnapshot(db, { seasonId: id, actor: ADMIN, at: now });
    return toSeasonDto(getSeason(db, id));
  },
  // Owner decision 2026-12-07: a cancelled season keeps all its tickets (QR-041).
  // A season whose draw was committed is cancelled publicly (QR-007): the
  // cancellation record with the revealed seed is produced for publication.
  cancel: (db: Db, vault: SeedVault, id: number, reason: string, now: number) => {
    if (getSimple(db, id)) {
      if (getSeason(db, id).state === 'DRAFT') cancelScheduled(db, id, reason, now);
      else cancelOrPostponeActive(db, vault, id, reason, null, now);
      return toSeasonDto(getSeason(db, id));
    }
    if (getCommitment(db, id) && !getOfficialResult(db, id)) {
      cancelDraw(db, vault, {
        seasonId: id,
        reason: 'operator',
        note: reason,
        actor: ADMIN,
        at: now,
      });
      return toSeasonDto(getSeason(db, id));
    }
    // A never-opened draft cannot have earned tickets. It may have a later
    // successor which is already closed and cannot receive legacy carry-over.
    if (getSeason(db, id).state === 'DRAFT' && !getSimple(db, id) && !getCommitment(db, id))
      return toSeasonDto(cancelSeason(db, id, ADMIN, reason, now));
    return toSeasonDto(cancelSeasonKeepingTickets(db, id, ADMIN, reason, now).season);
  },
};

export function getStandings(db: Db, seasonId?: number): StandingsDto {
  let season = seasonId ? getSeason(db, seasonId) : resolveSeason(db);
  // Keep old unresolved drafts reachable from Tickets after a newer result.
  if (
    !seasonId &&
    season &&
    ['DRAW_FINALIZED', 'RACING', 'WINNER_REVEALED', 'PRIZE_PENDING', 'COMPLETED'].includes(
      season.state,
    )
  ) {
    const pending = db.$client
      .prepare(
        "SELECT id FROM giveaway_seasons WHERE state IN ('DRAFT','ENTRIES_LOCKED','DRAW_COMMITTED') ORDER BY id DESC LIMIT 1",
      )
      .get() as { id: number } | undefined;
    if (pending) season = getSeason(db, pending.id);
  }
  if (!season)
    return { mode: getEnvironment(db), season: null, canOpen: false, totalTickets: 0, rows: [] };
  // Probabilities use the tickets that count in the draw (cap, QR-041).
  const st = seasonStandings(db, season.id, getActiveConfig(db, Date.now()));
  return {
    mode: getEnvironment(db),
    season: toSeasonDto(season),
    canOpen: season.state === 'DRAFT' && !legacyOpeningBlocked(db) && !getSimple(db, season.id),
    totalTickets: st.totalTickets,
    rows: st.standings.map((s) => ({
      ...s,
      probability: formatProbability(s.drawTickets, st.totalTickets, 3),
    })),
  };
}

/** Owner-only DEMO wallet adjustment, independent of giveaway state. */
export function setFreeBalance(
  db: Db,
  input: {
    userId: number;
    twitchUserId: string;
    mode: 'demo';
    kind: 'giveaway' | 'loyalty' | 'unified' | 'wallet';
    target: number;
    reason: string;
  },
  now: number,
) {
  assertDemo(db);
  assertAdjustmentContext(db, input, false);
  if (
    !Number.isSafeInteger(input.target) ||
    input.target < 0 ||
    input.reason.trim().length < 3 ||
    input.reason.trim().length > 500
  ) {
    throw new DomainError('INVALID_ARGUMENT', 'invalid target balance or reason');
  }
  return db.$client.transaction(() => {
    const b = getQpBalance(db, input.userId);
    if (
      input.kind !== 'wallet' &&
      (input.kind === 'unified') !== (getActiveConfig(db, now).tickets.unifiedQp === true)
    ) {
      throw new DomainError('CONFLICT', 'QP mode changed');
    }
    const balance =
      input.kind === 'wallet'
        ? getWalletBalance(db, input.userId)
        : input.kind === 'unified'
          ? b.giveawayQp + b.loyaltyQp
          : input.kind === 'giveaway'
            ? b.giveawayQp
            : b.loyaltyQp;
    if (!Number.isSafeInteger(balance)) throw new DomainError('INTEGRITY_ERROR', 'invalid balance');
    const amount = input.target - balance;
    if (amount === 0) return { status: 'unchanged' as const, balance };
    if (input.kind === 'wallet') return manualWalletAdjust(db, { ...input, amount }, now);
    manualQpAdjust(db, { ...input, kind: input.kind, amount }, now);
    return { status: 'applied' as const, balance: input.target };
  })();
}

/** Owner-managed transfers never mint tickets or change frozen draw entries. */
/** Historical entitlements only; never moves live or frozen entries. */
/** Explicit transition for uncommitted legacy giveaways; committed draws use cancelDraw. */
export function legacyGiveawayMigrationView(db: Db) {
  assertDemo(db);
  return (
    db.$client
      .prepare(
        "SELECT id, name, state FROM giveaway_seasons WHERE state IN ('DRAFT', 'OPEN', 'ENTRIES_LOCKED', 'DRAW_COMMITTED') ORDER BY id",
      )
      .all() as Array<{ id: number; name: string; state: string }>
  ).map((s) => {
    const commitment = getCommitment(db, s.id);
    return {
      ...s,
      committed: !!commitment,
      canMigrate: !commitment && ['DRAFT', 'OPEN'].includes(s.state),
      walletRules: commitment ? usesWalletRules(committedRules(commitment.manifestJson)) : false,
    };
  });
}

export function migrateUncommittedGiveaway(db: Db, seasonId: number, reason: string, now: number) {
  assertDemo(db);
  return db.$client.transaction(() => {
    const season = getSeason(db, seasonId);
    if (!['DRAFT', 'OPEN'].includes(season.state) || getCommitment(db, seasonId)) {
      throw new DomainError(
        'INVALID_STATE_TRANSITION',
        'use verified cancellation for committed giveaways',
      );
    }
    cancelSeason(db, seasonId, ADMIN, reason, now);
    const result = recoverCancelledTicketsToWallet(db, seasonId, now);
    writeAudit(db, {
      action: 'wallet.legacy_giveaway_migrated',
      actor: ADMIN,
      targetType: 'season',
      targetId: String(seasonId),
      payload: { reason, ...result },
      at: now,
    });
    return result;
  })();
}

export function walletRecoveryPreview(db: Db) {
  assertDemo(db);
  const seasons = db.$client
    .prepare(
      "SELECT id, name, state FROM giveaway_seasons WHERE state IN ('CANCELLED', 'DRAW_FINALIZED', 'RACING', 'WINNER_REVEALED', 'PRIZE_PENDING', 'COMPLETED') ORDER BY id",
    )
    .all() as Array<{ id: number; name: string; state: string }>;
  return seasons.map((s) => {
    try {
      const rows =
        s.state === 'CANCELLED'
          ? previewCancelledTicketRecovery(db, s.id)
          : previewFinalizedTicketSettlement(db, s.id);
      const pending = rows.filter((r) => r.remaining > 0);
      const tickets = pending.reduce((sum, r) => sum + BigInt(r.remaining), 0n);
      if (tickets > BigInt(Number.MAX_SAFE_INTEGER))
        throw new Error('recovery total outside exact range');
      const digest = createHash('sha256')
        .update(
          JSON.stringify({
            id: s.id,
            state: s.state,
            rows: pending.map((r) => [r.userId, r.remaining]).sort((a, b) => a[0]! - b[0]!),
          }),
        )
        .digest('hex');
      return { ...s, viewers: pending.length, tickets: Number(tickets), digest, blocked: false };
    } catch {
      return { ...s, viewers: 0, tickets: 0, digest: '', blocked: true };
    }
  });
}

export function applyWalletRecovery(
  db: Db,
  seasonId: number,
  expectedTickets: number,
  expectedDigest: string,
  now: number,
) {
  assertDemo(db);
  return db.$client.transaction(() => {
    const row = walletRecoveryPreview(db).find((s) => s.id === seasonId);
    if (
      !row ||
      row.blocked ||
      row.tickets !== expectedTickets ||
      row.digest !== expectedDigest ||
      row.tickets <= 0
    ) {
      throw new DomainError('CONFLICT', 'recovery preview changed or unavailable');
    }
    const result =
      row.state === 'CANCELLED'
        ? recoverCancelledTicketsToWallet(db, seasonId, now)
        : recoverFinalizedSurplusToWallet(db, seasonId, now);
    if (result.tickets !== expectedTickets)
      throw new DomainError('INTEGRITY_ERROR', 'recovery total changed');
    writeAudit(db, {
      action: 'wallet.history_recovered',
      actor: ADMIN,
      targetType: 'season',
      targetId: String(seasonId),
      payload: { ...result, digest: expectedDigest },
      at: now,
    });
    return result;
  })();
}

export function walletRedemptionView(db: Db, now: number) {
  assertWalletEnabled(db);
  const config = getActiveConfig(db, now);
  return {
    version: config.version,
    rate: config.tickets.giveawayQpPerTicket,
    unified: config.tickets.unifiedQp === true,
    rows: db
      .select()
      .from(users)
      .all()
      .filter((u) => u.anonymizedAt === null)
      .map((u) => {
        const b = getQpBalance(db, u.id);
        const qp = b.giveawayQp + b.loyaltyQp;
        if (!Number.isSafeInteger(qp))
          throw new DomainError('INTEGRITY_ERROR', 'combined QP exceeds exact range');
        return {
          userId: u.id,
          twitchUserId: u.twitchUserId,
          login: u.login,
          qp,
          tickets: getWalletBalance(db, u.id),
          blocked: isEarningBlocked(db, u.id),
        };
      }),
  };
}

export function manualWalletRedeem(
  db: Db,
  input: {
    userId: number;
    twitchUserId: string;
    mode: 'demo' | 'production';
    count: number;
    ruleVersion: number;
    rate: number;
  },
  now: number,
) {
  assertWalletEnabled(db);
  assertAdjustmentContext(db, input, false);
  const config = getActiveConfig(db, now);
  if (config.version !== input.ruleVersion || config.tickets.giveawayQpPerTicket !== input.rate) {
    throw new DomainError('CONFLICT', 'redemption price changed');
  }
  return db.$client.transaction(() => {
    const result = redeemWalletTickets(db, config, {
      eventId: randomUUID(),
      userId: input.userId,
      count: input.count,
      actor: ADMIN,
      at: now,
    });
    writeAudit(db, {
      action: 'wallet.admin_redeem',
      actor: ADMIN,
      targetType: 'user',
      targetId: String(input.userId),
      payload: { count: input.count, rate: input.rate, ruleVersion: input.ruleVersion, result },
      at: now,
    });
    return result;
  })();
}

export function walletParticipationView(db: Db, seasonId: number) {
  assertWalletEnabled(db);
  const season = getSeason(db, seasonId);
  const rows = db
    .select()
    .from(users)
    .all()
    .filter((u) => u.anonymizedAt === null)
    .map((u) => ({
      userId: u.id,
      twitchUserId: u.twitchUserId,
      login: u.login,
      available: getWalletBalance(db, u.id),
      reserved: ['OPEN', 'ENTRIES_LOCKED', 'DRAW_COMMITTED'].includes(season.state)
        ? netWalletParticipation(db, u.id, seasonId)
        : 0,
      blocked: isEarningBlocked(db, u.id),
    }))
    .filter((u) => u.available > 0 || u.reserved > 0);
  return {
    seasonId,
    state: season.state,
    closesAt: season.closesAt,
    paused: walletParticipationPaused(db, seasonId),
    rows,
  };
}

export function manualWalletParticipation(
  db: Db,
  input: {
    userId: number;
    twitchUserId: string;
    mode: 'demo' | 'production';
    seasonId: number;
    count: number;
    direction: 'reserve' | 'release';
  },
  now: number,
) {
  assertWalletEnabled(db);
  assertAdjustmentContext(db, input, false);
  const commitment = getCommitment(db, input.seasonId);
  if (
    input.direction === 'reserve' &&
    (!commitment || !usesWalletRules(committedRules(commitment.manifestJson)))
  ) {
    throw new DomainError(
      'INVALID_STATE_TRANSITION',
      'wallet reservations require committed wallet rules',
    );
  }
  return moveWalletParticipation(db, {
    eventId: randomUUID(),
    userId: input.userId,
    seasonId: input.seasonId,
    count: input.count,
    direction: input.direction,
    actor: ADMIN,
    at: now,
  });
}

export function controlWalletParticipation(db: Db, seasonId: number, paused: boolean, now: number) {
  assertWalletEnabled(db);
  return setWalletParticipationPaused(db, {
    seasonId,
    paused,
    eventId: randomUUID(),
    actor: ADMIN,
    at: now,
  });
}

export function manualWalletAdjust(
  db: Db,
  input: {
    userId: number;
    twitchUserId: string;
    mode: 'demo' | 'production';
    amount: number;
    reason: string;
  },
  now: number,
) {
  assertWalletEnabled(db);
  assertAdjustmentContext(db, input, false);
  const reason = input.reason.trim();
  if (reason.length < 3 || reason.length > 500) {
    throw new DomainError('INVALID_ARGUMENT', 'reason required');
  }
  return recordWalletMovement(db, {
    userId: input.userId,
    amount: input.amount,
    source: 'admin_adjustment',
    reference: reason,
    eventId: `admin-wallet-${randomUUID()}`,
    actor: ADMIN,
    at: now,
  });
}

export function manualTicketAdjust(
  db: Db,
  input: { userId: number; amount: number; reason: string },
  now: number,
) {
  const season = getOpenSeason(db);
  if (!season) throw new DomainError('SEASON_NOT_OPEN', 'no open season');
  const commitment = getCommitment(db, season.id);
  if (commitment && usesWalletRules(committedRules(commitment.manifestJson))) {
    throw new DomainError(
      'INVALID_STATE_TRANSITION',
      'adjust the wallet and reserve tickets separately',
    );
  }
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
  /** True when a payment-linked switch changes in either direction. */
  togglesPaidSwitch: boolean;
  /** True when the per-season draw cap changes (QR-041 review C2). */
  changesDrawCap: boolean;
  /** True when the QP → ticket rate changes (published in the manifest, QR-007). */
  changesQpPerTicket: boolean;
  /** The open season's draw is already committed (its manifest disclosed the switches). */
  openSeason: { id: number; name: string; drawCommitted: boolean } | null;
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
  // Review T3: a change is always relative to the LATEST saved version.
  const current = getLatestConfig(db, now);
  const parsed = economyConfigSchema.parse({ ...(raw as object), version: current.version });
  const next =
    current.presence.giveawayQpPerMinute === 0 && current.presence.loyaltyQpPerMinute.regular === 0
      ? normalizePresencePolicy(parsed)
      : parsed;
  return { current, next };
}

/** Permanently enable the combined-QP policy without rewriting ledger history. */
export function enablePermanentQp(db: Db, now: number) {
  assertDemo(db);
  return db.$client.transaction(() => {
    const current = getLatestConfig(db, now);
    if (current.tickets.unifiedQp && !current.tickets.loyaltyBonus.enabled) return current;
    const next = {
      ...current,
      tickets: {
        ...current.tickets,
        unifiedQp: true,
        loyaltyBonus: { ...current.tickets.loyaltyBonus, enabled: false },
      },
    };
    return applyRulesChange(db, next, current.version, now);
  })();
}

export function planRulesChange(db: Db, raw: unknown, now: number): RulesChangePlan {
  const { current, next } = parseProposedRules(db, raw, now);
  if (walletEnabled(db) && current.tickets.unifiedQp && !next.tickets.unifiedQp) {
    throw new DomainError('INVALID_STATE_TRANSITION', 'permanent QP cannot be split again');
  }
  // Settings and the permanent-QP wizard must enforce the same activation boundary.
  if (Boolean(next.tickets.unifiedQp) !== Boolean(current.tickets.unifiedQp)) {
    const active = db.$client
      .prepare(
        "SELECT id FROM giveaway_seasons WHERE state IN ('OPEN', 'ENTRIES_LOCKED', 'DRAW_COMMITTED') LIMIT 1",
      )
      .get();
    if (active)
      throw new DomainError('RULES_FROZEN', 'resolve active giveaway before changing QP mode');
    const invalid = db.$client
      .prepare(
        'SELECT user_id FROM quantum_balances WHERE giveaway_qp > 9007199254740991 - loyalty_qp LIMIT 1',
      )
      .get();
    if (next.tickets.unifiedQp && invalid)
      throw new DomainError('INTEGRITY_ERROR', 'combined QP exceeds exact integer range');
  }
  if (next.tickets.unifiedQp === true && next.tickets.loyaltyBonus.enabled) {
    throw new DomainError('INVALID_ARGUMENT', 'unified QP cannot use legacy loyalty exchange');
  }
  const changes = diffRules(current, next);
  const open = getOpenSeason(db);
  return {
    baseVersion: current.version,
    changes,
    affectsOdds: changes.some((c) => ODDS_PREFIXES.some((p) => c.path.startsWith(p))),
    enablesPaidAdvantage:
      (next.tickets.unifiedQp === true && current.tickets.unifiedQp !== true) ||
      (next.tickets.loyaltyBonus.enabled && !current.tickets.loyaltyBonus.enabled) ||
      (next.quiz.subscriberShieldEnabled && !current.quiz.subscriberShieldEnabled),
    togglesPaidSwitch:
      Boolean(next.tickets.unifiedQp) !== Boolean(current.tickets.unifiedQp) ||
      next.tickets.loyaltyBonus.enabled !== current.tickets.loyaltyBonus.enabled ||
      next.quiz.subscriberShieldEnabled !== current.quiz.subscriberShieldEnabled,
    changesDrawCap: next.tickets.maxTicketsPerSeason !== current.tickets.maxTicketsPerSeason,
    changesQpPerTicket: next.tickets.giveawayQpPerTicket !== current.tickets.giveawayQpPerTicket,
    openSeason: open
      ? { id: open.id, name: open.name, drawCommitted: getCommitment(db, open.id) !== null }
      : null,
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
  if (plan.changesDrawCap && plan.openSeason?.drawCommitted) {
    // The draw cap decides each viewer's weight: fixed once the draw is
    // committed, so it cannot be changed between cutoff and lock (QR-041 C2).
    throw new DomainError('RULES_FROZEN', 'DRAW_CAP_FROZEN', { seasonId: plan.openSeason.id });
  }
  if (plan.changesQpPerTicket && plan.openSeason?.drawCommitted) {
    // Published in the committed manifest (QR-007): fixed until the draw ends.
    throw new DomainError('RULES_FROZEN', 'DRAW_RATE_FROZEN', { seasonId: plan.openSeason.id });
  }
  if (plan.togglesPaidSwitch && plan.openSeason?.drawCommitted) {
    // Once a draw is committed, the disclosed payment-linked switches cannot
    // change for that season in either direction (QR-005).
    throw new DomainError('RULES_FROZEN', 'PAID_ADVANTAGE_FROZEN', {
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
  assertLegacyOpeningAllowed(db);
  return seedDemoFleet(db, { size, distribution, seed: randomInt(1, 2 ** 31 - 1), at: now });
}

export function demoTicks(db: Db, count: number, now: number) {
  assertLegacyOpeningAllowed(db);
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

/** Seasons whose official draw is finalized but not completed (review R2). */
function unfinishedDraws(db: Db): GiveawayStatusDto['unfinished'] {
  return db.$client
    .prepare(
      `SELECT s.id AS seasonId, s.name AS name, s.state AS state
           FROM giveaway_seasons s
          WHERE s.state IN ('DRAW_FINALIZED','RACING','WINNER_REVEALED','PRIZE_PENDING')
             OR (s.state IN ('ENTRIES_LOCKED','DRAW_COMMITTED')
                 AND EXISTS (SELECT 1 FROM giveaway_commitments c WHERE c.season_id = s.id))
          ORDER BY s.opens_at, s.id`,
    )
    .all() as GiveawayStatusDto['unfinished'];
}

export function giveawayStatus(db: Db, now: number, seasonId?: number): GiveawayStatusDto {
  const season = seasonId !== undefined ? getSeason(db, seasonId) : resolveSeason(db);
  const c = season ? getCommitment(db, season.id) : null;
  const snap = season ? getSnapshot(db, season.id) : null;
  const result = season ? getOfficialResult(db, season.id) : null;
  const manifest = c
    ? (JSON.parse(c.manifestJson) as {
        paidAdvantages: { loyaltyBonusTickets: boolean; quizShield: boolean };
      })
    : null;
  const rules = c ? committedRules(c.manifestJson) : null;
  const release = c ? Number(roundReleaseUnixMs(BigInt(c.targetRound))) : 0;
  // Owner decision 2026-12-08: these are the only cases where the panel shows
  // the cancel button (no «Transparencia y verificación» any more).
  const commitmentPosted =
    !!c && getChatPublications(db, season!.id).some((p) => p.kind === 'chat_commitment');
  const failure: GiveawayStatusDto['failure'] =
    result || !season
      ? null
      : season.state === 'DRAFT'
        ? now >= season.closesAt - MIN_CUTOFF_TO_BEACON_MS
          ? 'opening_missed'
          : null
        : !c
          ? null
          : (season.state === 'ENTRIES_LOCKED' && now >= release) ||
              (season.state === 'OPEN' &&
                now >= season.closesAt &&
                (now >= release || !commitmentPosted))
            ? 'publication_missed'
            : season.state === 'DRAW_COMMITTED' && now > release + BEACON_RETRY_WINDOW_MS
              ? 'beacon_unavailable'
              : null;
  const cancelled = lastCancellation(db);
  const claim = season ? getPrizeClaim(db, season.id) : null;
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
            roundReleaseUnixMs: release,
            retryDeadlineUnixMs: release + BEACON_RETRY_WINDOW_MS,
            cutoffUnixMs: c.cutoffUnixMs,
            rules: rules
              ? {
                  drawCap: rules.drawCap,
                  giveawayQpPerTicket: rules.giveawayQpPerTicket,
                  rulesHash: rules.rulesHash,
                }
              : null,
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
          winnerLogin: result.winnerName,
          winnerDisplayName: winner,
          winnerTickets: result.winnerWeight,
          totalTickets: result.totalTickets,
          index: result.index,
          counter: result.counter,
          envelopeJson: result.envelopeJson,
        }
      : null,
    failure,
    lastCancellation: cancelled,
    unfinished: unfinishedDraws(db),
    revealError: null, // filled in by the main process (it owns the race session)
    prize: claim
      ? {
          status: claim.status as 'pending' | 'contacted' | 'claimed' | 'delivered' | 'forfeited',
          contacts: getPrizeContacts(db, claim.id).map((x) => ({
            rank: x.rank,
            medium: x.medium as 'twitch_whisper' | 'discord' | 'email' | 'other',
            at: x.contactedAt,
          })),
          candidates: claim.candidates.map((x) => ({ rank: x.rank, name: x.name })),
          currentRank: claim.currentRank,
          drawId: claim.drawId,
          revision: claim.revision,
          prize: claim.prize,
          deadlineAt: claim.claimDeadlineAt,
          // Review A2: the current person's own window (rules v3), else the total.
          turnDeadlineAt: turnDeadlineOf(db, claim).at,
          turnStartedAt: claim.turnStartedAt ?? claim.createdAt,
          perPersonWindows: turnDeadlineOf(db, claim).perPerson,
          contactedAt: claim.contactedAt,
          claimedAt: claim.claimedAt ?? null,
          closedAt: claim.closedAt,
          note: claim.note,
        }
      : null,
  };
}

/** QR-009: the race revealed the winner of a draw (from the race session). */
export function revealFromRace(db: Db, drawId: string, now: number): boolean {
  return revealWinner(db, { drawId, actor: 'system', at: now }).changed;
}

// Owner authorization 2026-12-13 (ADR-0022). This build permits manual
// production launches under the permanent wallet rules. No runtime override.
export const OFFICIAL_DRAWS_ENABLED = true;

// Only state from the selected database is trusted. A prepared snapshot
// and permission to launch are separate facts, even after the timer expires.
export function launchReadiness(
  db: Db,
  seasonId: number | null,
  at: number,
  channelId: string | null,
): LaunchReadiness {
  const production = getEnvironment(db) === 'production';
  const approvalRequired = production && !OFFICIAL_DRAWS_ENABLED;
  const report = (status: LaunchReadiness['status'], deadlineAt: number | null = null) => ({
    approvalRequired,
    status,
    deadlineAt,
  });
  if (production && !walletEnabled(db)) return report('wallet');
  if (seasonId === null || getSeason(db, seasonId).state !== 'DRAW_COMMITTED')
    return report('pending');
  const commitment = getCommitment(db, seasonId);
  if (!commitment) return report('records');
  const release = Number(roundReleaseUnixMs(BigInt(commitment.targetRound)));
  const deadline = release + BEACON_RETRY_WINDOW_MS;
  if (at > deadline) return report('expired', deadline);
  if (isGiveawayLaunchPaused(db, seasonId)) return report('paused', deadline);
  if (production && !channelId) return report('channel', deadline);
  try {
    if (production) assertOfficialDrawAllowed(db, seasonId, { at, channelId });
    else assertChatRecord(db, seasonId, { at, channelId });
  } catch (error) {
    if (!(error instanceof DomainError)) throw error;
    return report('records', deadline);
  }
  return report(at < release ? 'waiting' : 'ready', deadline);
}

export function walletCancellation(db: Db, seasonId: number) {
  const c = getCommitment(db, seasonId);
  return walletEnabled(db) && !!c && usesWalletRules(committedRules(c.manifestJson));
}

export function assertGiveawayTarget(
  db: Db,
  method: string,
  target: { mode: unknown; seasonId?: unknown; opensAt?: unknown },
  at: number,
  channelId: string | null,
) {
  if (target.mode !== getEnvironment(db))
    throw new DomainError('CONFLICT', 'giveaway profile changed');
  if (
    target.mode === 'production' &&
    !walletEnabled(db) &&
    ['giveaway.openSimple', 'giveaway.reschedule', 'season.createMonthly', 'season.open'].includes(
      method,
    )
  )
    throw new DomainError(
      'OFFICIAL_NOT_APPROVED',
      'official giveaway requires the permanent wallet',
    );
  if (method === 'giveaway.openSimple' || method === 'season.createMonthly') return;
  const id = Number(target.seasonId);
  if (
    ((method === 'giveaway.launch' ||
      method === 'giveaway.cancelScheduled' ||
      method === 'giveaway.reschedule' ||
      method === 'giveaway.control' ||
      method === 'giveaway.closeEntries' ||
      (method === 'season.lock' && getSimple(db, id))) &&
      latestSimpleSeasonId(db) !== id) ||
    getSeason(db, id).opensAt !== target.opensAt
  )
    throw new DomainError('CONFLICT', 'giveaway changed');
  // Production uses the single, fully confirmed launch path with OBS and race guards.
  if (method === 'giveaway.finalize' && target.mode === 'production')
    throw new DomainError('INVALID_STATE_TRANSITION', 'use the confirmed giveaway launch');
  if (method === 'giveaway.launch') {
    const check = launchReadiness(db, id, at, channelId);
    if (check.approvalRequired || check.status === 'wallet')
      throw new DomainError('OFFICIAL_NOT_APPROVED', 'official launch is disabled');
    if (check.status !== 'ready')
      throw new DomainError('INVALID_STATE_TRANSITION', 'draw cannot launch');
  }
}

export function assertOfficialDrawAllowed(
  db: Db,
  seasonId: number,
  /**
   * Review K1 (QR-050): required on every call. `channelId` is the connected
   * broadcaster's pinned channel, or null when Twitch is not connected (the
   * gate then refuses in production); `at` is the caller's clock now.
   */
  opts: { channelId: string | null; at: number },
): void {
  if (getEnvironment(db) !== 'production') return;
  const since = productionWalletSince(db);
  if (!OFFICIAL_DRAWS_ENABLED || since === null)
    throw new DomainError(
      'OFFICIAL_NOT_APPROVED',
      'official giveaway requires the permanent wallet',
    );
  if (!opts.channelId || !Number.isSafeInteger(opts.at))
    throw new DomainError('INTEGRITY_ERROR', 'missing broadcaster or invalid clock');
  // Both bot posts must match this channel, draw and chronology. Pasted
  // links can never substitute for the recorded Twitch receipts.
  assertChatRecord(db, seasonId, opts);
  const c = getCommitment(db, seasonId);
  if (!c || c.createdAt < since || assertOfficialRules(c.manifestJson).version !== '6')
    throw new DomainError('OFFICIAL_NOT_APPROVED', 'official draw requires wallet rules v6');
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
    // In production the bot's chat posts are the only publication route;
    // pasted links stay available for DEMO rehearsals.
    if (getEnvironment(db) === 'production') {
      throw new DomainError(
        'PUBLICATION_MISSING',
        'production uses the publication by the bot in chat',
      );
    }
    confirmPublications(db, { ...p, actor: ADMIN, at: now });
    return giveawayStatus(db, now);
  },
  /**
   * QR-009 recovery: the owner confirms the winner was shown (e.g. the app
   * closed during the race, or it was announced without the race).
   */
  revealWinner: (db: Db, seasonId: number, now: number) => {
    const result = getOfficialResult(db, seasonId);
    if (!result) throw new DomainError('RACE_NOT_READY', 'no finalized draw');
    revealWinner(db, { drawId: result.drawId, actor: ADMIN, at: now });
    return giveawayStatus(db, now, seasonId);
  },
  prize: (
    db: Db,
    p: {
      seasonId: number;
      action: PrizeAction;
      note: string;
      medium?: ContactMedium;
      reason?: DeclineReason;
      /** QR-052: when the person answered, if recorded later. */
      respondedAt?: number;
      expect: { drawId: string; rank: number; revision: number };
      opId: string;
    },
    now: number,
  ) => {
    updatePrizeClaim(db, { ...p, actor: ADMIN, at: now });
    return giveawayStatus(db, now, p.seasonId);
  },
  /** Public cancellation under the failure policy (reason decided from the state). */
  cancelForFailure: (db: Db, vault: SeedVault, seasonId: number, note: string, now: number) => {
    const status = giveawayStatus(db, now, seasonId);
    if (status.season?.id !== seasonId || !status.failure) {
      throw new DomainError('INVALID_STATE_TRANSITION', 'the failure policy does not apply now');
    }
    if (status.failure === 'opening_missed') {
      // Never opened: no seed, no draw; nothing to reveal.
      const text = note.trim();
      if (text.length < 3 || text.length > 500) {
        throw new DomainError(
          'INVALID_ARGUMENT',
          'a written reason (3–500 characters) is required',
        );
      }
      cancelSeasonKeepingTickets(db, seasonId, ADMIN, text, now);
    } else {
      cancelDraw(db, vault, { seasonId, reason: status.failure, note, actor: ADMIN, at: now });
    }
    return giveawayStatus(db, now, seasonId);
  },
  finalize: async (...args: Parameters<typeof prepareFinalization>) =>
    (await prepareFinalization(...args))(),
};

/**
 * Start under the serial queue. Only the beacon retrieval runs outside it.
 * The returned closure does all further database work back inside the queue.
 */
export async function prepareFinalization(
  db: Db,
  vault: SeedVault,
  seasonId: number,
  now: () => number,
  /** Review K1: the pinned broadcaster channel, read again at each check. */
  channel: () => string | null,
  fetchImpl?: FetchLike,
): Promise<() => GiveawayStatusDto> {
  assertOfficialDrawAllowed(db, seasonId, { channelId: channel(), at: now() });
  const c = getCommitment(db, seasonId);
  if (!c) throw new DomainError('INVALID_STATE_TRANSITION', 'no commitment');
  if (getOfficialResult(db, seasonId))
    return () => {
      channel();
      return giveawayStatus(db, now(), seasonId);
    };
  const release = Number(roundReleaseUnixMs(BigInt(c.targetRound)));
  const checkActive = () => {
    const state = getSeason(db, seasonId).state;
    if (state === 'CANCELLED') throw new DomainError('CANCELLED', 'giveaway cancelled');
    if (state !== 'DRAW_COMMITTED' || getCommitment(db, seasonId)?.drawId !== c.drawId)
      throw new DomainError('CONFLICT', 'draw changed during launch');
    if (isGiveawayLaunchPaused(db, seasonId))
      throw new DomainError('INVALID_STATE_TRANSITION', 'giveaway launch is paused');
  };
  checkActive();
  // Refuse a premature or expired request before any network access.
  const requestedAt = now();
  if (!Number.isSafeInteger(requestedAt) || requestedAt < release)
    throw new DomainError('INVALID_STATE_TRANSITION', 'the committed round is not released yet');
  if (requestedAt > release + BEACON_RETRY_WINDOW_MS)
    throw new DomainError('DRAW_WINDOW_EXPIRED', 'the beacon window has passed');
  const beacon = await fetchVerifiedBeacon(BigInt(c.targetRound), fetchImpl);
  return () => {
    // Revalidate the open database and sign-in before touching the captured handle.
    const channelId = channel();
    checkActive();
    const at = now();
    assertOfficialDrawAllowed(db, seasonId, { channelId, at });
    finalizeDraw(db, vault, { seasonId, beacon, actor: ADMIN, at });
    return giveawayStatus(db, now(), seasonId);
  };
}

/**
 * DEMO ONLY: a short season (entries close in 90 s, draw ≈ 4 min) with a fresh
 * 50-pilot fleet, so the whole official flow can be rehearsed with a REAL beacon.
 */
export function demoQuickSeason(db: Db, now: number) {
  assertDemo(db);
  return db.$client.transaction(() => {
    assertLegacyOpeningAllowed(db);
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
    openSeasonWithCarryOver(db, s.id, ADMIN, now);
    seedDemoFleet(db, {
      size: 50,
      distribution: 'realistic',
      seed: randomInt(1, 2 ** 31 - 1),
      at: now,
    });
    return toSeasonDto(getSeason(db, s.id));
  })();
}

// ---------------------------------------------------------------------------
// QR-016 race inputs (read-only)
// ---------------------------------------------------------------------------

/**
 * The race for the current season's FINALIZED draw. Participants and weights
 * come from the immutable verification envelope; the winner is the stored
 * official result; the animation seed is derived from published draw data
 * (ADR-0008). Nothing here can select or alter a winner.
 */
export function officialRaceInput(db: Db, seasonId?: number): RaceStartDto {
  const season = seasonId !== undefined ? getSeason(db, seasonId) : resolveSeason(db);
  const result = season ? getOfficialResult(db, season.id) : null;
  if (!season || !result) {
    throw new DomainError('RACE_NOT_READY', 'no finalized draw for the current season');
  }
  const env = result.envelope;
  const display = new Map<string, string>();
  const rows = db.$client
    .prepare(
      `SELECT e.name AS name, u.display_name AS display FROM giveaway_snapshot_entries e
         JOIN users u ON u.id = e.user_id WHERE e.draw_id = ?`,
    )
    .all(env.drawId) as Array<{ name: string; display: string }>;
  for (const r of rows) display.set(r.name, r.display);
  const participants = env.participants.map((p) => {
    const weight = Number(p.weight);
    if (!Number.isSafeInteger(weight) || weight < 1) {
      throw new DomainError('INTEGRITY_ERROR', `invalid weight for ${p.name}`);
    }
    const shown = display.get(p.name);
    // Show the Twitch display name only when it is the same account name.
    return {
      name: p.name,
      displayName: shown && shown.toLowerCase() === p.name ? shown : p.name,
      weight,
    };
  });
  return {
    kind: getEnvironment(db) === 'production' ? 'official' : 'rehearsal',
    drawId: env.drawId,
    seasonName: season.name,
    prize: season.prizeSummary ?? null,
    input: { participants, winnerName: env.winnerName, seed: cinematicSeedForEnvelope(env) },
  };
}

/**
 * DEMO ONLY race preview. The winner here is a presentation choice made in the
 * isolated demo database (spec §31) and is never an official result.
 */
export function demoRaceInput(
  db: Db,
  p: {
    size: number;
    source: 'season' | 'synthetic' | 'viewers';
    winner: 'weighted' | 'oneTicket' | 'favorite';
    seed?: number;
  },
): RaceStartDto {
  assertDemo(db);
  const season = p.source === 'season' ? resolveSeason(db) : null;
  let participants: RaceStartDto['input']['participants'] = [];
  if (p.source === 'viewers') {
    const eligible = db
      .select()
      .from(users)
      .all()
      .filter((u) => u.anonymizedAt === null && u.isFollower && !isEarningBlocked(db, u.id));
    if (eligible.length < 2) {
      throw new DomainError('RACE_NOT_READY', 'at least two eligible viewers required');
    }
    for (let i = eligible.length - 1; i > 0; i--) {
      const j = randomInt(i + 1);
      [eligible[i], eligible[j]] = [eligible[j]!, eligible[i]!];
    }
    participants = eligible.slice(0, p.size).map((u) => ({
      name: u.login,
      displayName: u.displayName,
      weight: 1,
    }));
  }
  if (p.source === 'season' && season) {
    participants = seasonStandings(db, season.id, getActiveConfig(db, Date.now()))
      .standings.filter((s) => s.drawTickets > 0)
      .map((s) => ({ name: s.login, displayName: s.displayName, weight: s.drawTickets }));
  }
  if (participants.length < 2) {
    participants = demoPilots(p.seed ?? randomInt(0, 0x7fffffff), p.size);
  }
  let winner: { name: string; weight: number };
  if (p.source === 'viewers') {
    winner = participants[randomInt(participants.length)]!;
  } else if (p.winner === 'oneTicket') {
    winner =
      participants.find((x) => x.weight === 1) ??
      participants.reduce((a, b) => (b.weight < a.weight ? b : a));
  } else if (p.winner === 'favorite') {
    winner = participants.reduce((a, b) => (b.weight > a.weight ? b : a));
  } else {
    const total = participants.reduce((sum, x) => sum + x.weight, 0);
    let r = randomInt(0, total);
    winner = participants.find((x) => (r -= x.weight) < 0) as { name: string; weight: number };
  }
  return {
    kind: 'demo',
    drawId: null,
    seasonName: season?.name ?? null,
    prize: season?.prizeSummary ?? null,
    input: {
      participants,
      winnerName: winner.name,
      seed: p.seed ?? randomInt(0, 0xffffffff),
    },
  };
}

// ---------------------------------------------------------------------------
// QR-017 shared playback session
// ---------------------------------------------------------------------------

export type RaceLoadRequest =
  | { kind: 'official'; durationMs: number; seasonId?: number }
  | {
      kind: 'demo';
      durationMs: number;
      size: number;
      source: 'season' | 'synthetic' | 'viewers';
      winner: 'weighted' | 'oneTicket' | 'favorite';
    };

/** True once an official or rehearsal race for `drawId` has been started (audit-backed). */
export function raceAlreadyShown(db: Db, drawId: string): boolean {
  const row = db.$client
    .prepare(
      `SELECT 1 FROM audit_logs WHERE action = 'race.started'
         AND json_extract(payload_json, '$.drawId') = ? LIMIT 1`,
    )
    .get(drawId);
  return row !== undefined;
}

/**
 * Record the first broadcast of an official/rehearsal race. Later loads of the
 * same draw are labelled REPLAY. Returns true when this was the first time.
 */
export function markRaceStarted(
  db: Db,
  drawId: string,
  kind: 'official' | 'rehearsal',
  now: number,
): boolean {
  return db.transaction((tx) => {
    // Same SQLite connection: the outer handle sees this transaction's state.
    // QR-009: the official result goes on air (idempotent; no-op after RACING).
    markRacing(db, { drawId, actor: ADMIN, at: now });
    if (raceAlreadyShown(db, drawId)) return false;
    writeAudit(tx as unknown as Db, {
      action: 'race.started',
      actor: ADMIN,
      targetType: 'giveaway_draw',
      targetId: drawId,
      payload: { drawId, kind },
      at: now,
    });
    return true;
  });
}

/** QR-039: the owner jumped to the finish of an official race's first run. */
export function auditSeekReveal(db: Db, drawId: string, toMs: number, now: number): void {
  writeAudit(db, {
    action: 'race.seek_reveal',
    actor: ADMIN,
    targetType: 'giveaway_draw',
    targetId: drawId,
    payload: { drawId, toMs },
    at: now,
  });
}

/** Build the input and labels for the shared session. Never chooses an official winner. */
export function buildRaceSession(
  db: Db,
  req: RaceLoadRequest,
): {
  input: RaceStartDto['input'] & { durationMs: number };
  meta: {
    kind: RaceStartDto['kind'];
    drawId: string | null;
    seasonName: string | null;
    prize: string | null;
    replay: boolean;
  };
} {
  const dto =
    req.kind === 'official' ? officialRaceInput(db, req.seasonId) : demoRaceInput(db, req);
  // QR-056: the pilots' hangar ships, read now (cosmetic, frozen with this session).
  const ships = Object.fromEntries(
    shipsByLogin(
      db,
      dto.input.participants.map((p) => p.name),
    ),
  );
  return {
    input: { ...dto.input, durationMs: req.durationMs, ships },
    meta: {
      kind: dto.kind,
      drawId: dto.drawId,
      seasonName: dto.seasonName,
      prize: dto.prize,
      replay: dto.drawId !== null && raceAlreadyShown(db, dto.drawId),
    },
  };
}

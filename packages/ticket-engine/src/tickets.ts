import { and, eq, inArray, sql, desc } from 'drizzle-orm';
import {
  DomainError,
  assertExactInt,
  exactSum,
  type EconomyConfig,
  type TicketSource,
} from '@quantum-race/shared';
import {
  type Db,
  assertWalletEnabled,
  assertDemo,
  productionWalletSince,
  getSetting,
  setSetting,
  ticketWalletTransactions,
  ticketBalances,
  ticketTransactions,
  quizSessions,
  quizWalletRewards,
  quizResults,
  users,
  writeAudit,
  auditLogs,
  requireReason,
  assertEarningEnabled,
  isEarningBlocked,
  earningEnabledAt,
  giveawaySeasons,
  giveawaySnapshots,
  giveawaySnapshotEntries,
} from '@quantum-race/database';
import { getQpBalance, recordQp } from '@quantum-race/quantum-economy';
import { cancelSeason, getSeason, openSeason, reconcileSeasonTickets } from './seasons.js';
import {
  previewCancelledTicketRecovery,
  previewFinalizedTicketSettlement,
  recoverCancelledTicketsToWallet,
} from './wallet-recovery.js';
import { awardWalletReward, getWalletBalance, recordWalletMovement } from './wallet.js';

export const MAX_TICKETS_PER_REQUEST = 1000;

function assertOpen(db: Db, seasonId: number, at: number) {
  const s = getSeason(db, seasonId);
  if (s.state !== 'OPEN')
    throw new DomainError('SEASON_NOT_OPEN', `season ${seasonId} is ${s.state}`);
  if (at < s.opensAt || at >= s.closesAt) {
    throw new DomainError('SEASON_NOT_OPEN', 'outside the season entry window');
  }
  return s;
}

export function getTicketBalance(db: Db, userId: number, seasonId: number) {
  const b = db
    .select()
    .from(ticketBalances)
    .where(and(eq(ticketBalances.userId, userId), eq(ticketBalances.seasonId, seasonId)))
    .get();
  return { tickets: b?.tickets ?? 0, loyaltyBonusTickets: b?.loyaltyBonusTickets ?? 0 };
}

interface TicketWrite {
  eventId: string;
  userId: number;
  seasonId: number;
  amount: number;
  source: TicketSource;
  reference?: string;
  reason?: string;
  actor: string;
  at: number;
  /** How many of `amount` were bought with loyalty QP (bonus cap tracking). */
  loyaltyBonusDelta?: number;
}

/** Low-level append + balance update. Caller must hold a transaction. */
function writeTickets(db: Db, w: TicketWrite): number {
  // Audited manual corrections and carried-over tickets are not new earnings:
  // allowed while paused (owner decisions 2026-12-07).
  if (w.amount > 0 && w.source !== 'admin_adjustment' && w.source !== 'carry_over') {
    if (isEarningBlocked(db, w.userId))
      throw new DomainError('EARNING_PAUSED', 'viewer is blocked');
    // A wallet reservation transfers previously earned tickets. Viewer
    // eligibility still applies, but a reward pause must not close entries.
    if (w.source !== 'wallet_participation') assertEarningEnabled(db, 'tickets', w.at);
  }
  const cur = getTicketBalance(db, w.userId, w.seasonId);
  assertExactInt(w.amount, 'ticket amount');
  const next = assertExactInt(cur.tickets + w.amount, 'ticket balance');
  if (next < 0) throw new DomainError('NEGATIVE_BALANCE', 'ticket balance would become negative');
  const bonus = assertExactInt(
    cur.loyaltyBonusTickets + (w.loyaltyBonusDelta ?? 0),
    'bonus tickets',
  );
  db.insert(ticketTransactions)
    .values({
      eventId: w.eventId,
      userId: w.userId,
      seasonId: w.seasonId,
      amount: w.amount,
      source: w.source,
      reference: w.reference ?? null,
      reason: w.reason ?? null,
      actor: w.actor,
      createdAt: w.at,
    })
    .run();
  db.insert(ticketBalances)
    .values({
      userId: w.userId,
      seasonId: w.seasonId,
      tickets: next,
      loyaltyBonusTickets: bonus,
      updatedAt: w.at,
    })
    .onConflictDoUpdate({
      target: [ticketBalances.userId, ticketBalances.seasonId],
      set: { tickets: next, loyaltyBonusTickets: bonus, updatedAt: w.at },
    })
    .run();
  return next;
}

function ticketEventExists(db: Db, eventIds: string[]): boolean {
  return !!db
    .select({ id: ticketTransactions.id })
    .from(ticketTransactions)
    .where(inArray(ticketTransactions.eventId, eventIds))
    .get();
}

/**
 * Owner decision 2026-12-07 (QR-041): `maxTicketsPerSeason` is a DRAW cap, not
 * an earning limit. Tickets are always delivered in full; at most `cap` of a
 * viewer's tickets count in this season's draw, and the surplus is carried to
 * the next season when it opens. `null` = no cap (everything counts).
 */
export function drawTickets(config: EconomyConfig, tickets: number): number {
  const cap = config.tickets.maxTicketsPerSeason;
  return cap === null ? tickets : Math.min(tickets, cap);
}

export interface RedeemInput {
  /** Idempotency key, e.g. the Twitch chat message id of `!reclamar`. */
  eventId: string;
  userId: number;
  seasonId: number;
  count: number;
  actor: string;
  at: number;
}

/** A split redemption can have two ticket rows, but both must identify the same request. */
function legacyRedemptionExists(
  db: Db,
  input: Omit<RedeemInput, 'seasonId'> & { seasonId?: number },
) {
  const g = `redeem:${input.eventId}:g`;
  const l = `redeem:${input.eventId}:l`;
  const rows = db
    .select()
    .from(ticketTransactions)
    .where(inArray(ticketTransactions.eventId, [g, l]))
    .all();
  if (!rows.length) return false;
  if (
    rows.some(
      (row) =>
        row.userId !== input.userId ||
        row.actor !== input.actor ||
        row.seasonId !== (input.seasonId ?? rows[0]!.seasonId) ||
        row.source !== (row.eventId === g ? 'redeem_giveaway_qp' : 'redeem_loyalty_qp') ||
        row.amount <= 0,
    ) ||
    exactSum(
      rows.map((row) => row.amount),
      'legacy redemption',
    ) !== input.count
  ) {
    throw new DomainError('CONFLICT', 'legacy redemption event reused');
  }
  return true;
}

export interface RedeemResult {
  status: 'applied' | 'duplicate';
  tickets: number;
  fromGiveawayQp: number;
  fromLoyaltyQp: number;
  giveawayQpSpent: number;
  loyaltyQpSpent: number;
  ticketBalance: number;
}

/**
 * Atomically convert QP into tickets for an OPEN season.
 * Funding order: giveaway QP first. Only if the owner enabled `loyaltyBonus`,
 * the remainder may be paid with loyalty QP, within its own per-season cap.
 * All-or-nothing: either the full `count` is issued or nothing changes.
 */
export function redeemTickets(db: Db, config: EconomyConfig, input: RedeemInput): RedeemResult {
  if (
    !Number.isSafeInteger(input.count) ||
    input.count < 1 ||
    input.count > MAX_TICKETS_PER_REQUEST
  ) {
    throw new DomainError(
      'INVALID_ARGUMENT',
      `count must be an integer between 1 and ${MAX_TICKETS_PER_REQUEST}`,
    );
  }
  const gKey = `redeem:${input.eventId}:g`;
  const lKey = `redeem:${input.eventId}:l`;

  return db.transaction((tx) => {
    const t = tx as unknown as Db;
    const walletReceipt = t
      .select()
      .from(ticketWalletTransactions)
      .where(eq(ticketWalletTransactions.eventId, `wallet:redeem:${input.eventId}`))
      .get();
    if (walletReceipt) {
      if (
        ticketEventExists(t, [gKey, lKey]) ||
        walletReceipt.userId !== input.userId ||
        walletReceipt.amount !== input.count ||
        walletReceipt.actor !== input.actor ||
        walletReceipt.source !== 'redeem_qp'
      ) {
        throw new DomainError('CONFLICT', 'wallet redemption provenance mismatch');
      }
      return {
        status: 'duplicate',
        tickets: 0,
        fromGiveawayQp: 0,
        fromLoyaltyQp: 0,
        giveawayQpSpent: 0,
        loyaltyQpSpent: 0,
        ticketBalance: getWalletBalance(t, input.userId),
      };
    }
    if (legacyRedemptionExists(t, input)) {
      const bal = getTicketBalance(t, input.userId, input.seasonId);
      return {
        status: 'duplicate',
        tickets: 0,
        fromGiveawayQp: 0,
        fromLoyaltyQp: 0,
        giveawayQpSpent: 0,
        loyaltyQpSpent: 0,
        ticketBalance: bal.tickets,
      };
    }
    assertOpen(t, input.seasonId, input.at);

    if (isEarningBlocked(t, input.userId))
      throw new DomainError('EARNING_PAUSED', 'viewer is blocked');
    assertEarningEnabled(t, 'tickets', input.at);
    // No season-cap refusal: tickets are always delivered (QR-041); the cap applies at lock.
    const cur = getTicketBalance(t, input.userId, input.seasonId);

    const qp = getQpBalance(t, input.userId);
    const gRate = config.tickets.giveawayQpPerTicket;
    if (config.tickets.unifiedQp) {
      const cost = assertExactInt(input.count * gRate, 'ticket cost');
      const available = assertExactInt(qp.giveawayQp + qp.loyaltyQp, 'combined QP');
      if (available < cost) throw new DomainError('INSUFFICIENT_QP', 'not enough QP');
      const gSpent = Math.min(qp.giveawayQp, cost);
      const lSpent = cost - gSpent;
      for (const [kind, amount, eventId] of [
        ['giveaway', gSpent, gKey],
        ['loyalty', lSpent, lKey],
      ] as const) {
        if (amount > 0)
          recordQp(t, {
            eventId,
            userId: input.userId,
            kind,
            amount: -amount,
            source: 'ticket_redemption',
            ruleVersion: config.version,
            actor: input.actor,
            at: input.at,
          });
      }
      const balance = writeTickets(t, {
        eventId: gKey,
        userId: input.userId,
        seasonId: input.seasonId,
        amount: input.count,
        source: 'redeem_giveaway_qp',
        reference: gKey,
        actor: input.actor,
        at: input.at,
      });
      return {
        status: 'applied',
        tickets: input.count,
        fromGiveawayQp: Math.floor(gSpent / gRate),
        fromLoyaltyQp: input.count - Math.floor(gSpent / gRate),
        giveawayQpSpent: gSpent,
        loyaltyQpSpent: lSpent,
        ticketBalance: balance,
      };
    }
    const affordableG = Math.floor(qp.giveawayQp / gRate);
    const fromG = Math.min(input.count, affordableG);
    const fromL = input.count - fromG;

    if (fromL > 0) {
      const lb = config.tickets.loyaltyBonus;
      if (!lb.enabled) {
        throw new DomainError('INSUFFICIENT_QP', 'not enough giveaway QP', {
          needed: input.count * gRate,
          available: qp.giveawayQp,
        });
      }
      if (cur.loyaltyBonusTickets + fromL > lb.maxBonusTicketsPerSeason) {
        throw new DomainError('TICKET_LIMIT_REACHED', 'loyalty bonus ticket limit reached', {
          current: cur.loyaltyBonusTickets,
          max: lb.maxBonusTicketsPerSeason,
        });
      }
      if (qp.loyaltyQp < fromL * lb.loyaltyQpPerTicket) {
        throw new DomainError('INSUFFICIENT_QP', 'not enough giveaway + loyalty QP', {
          neededLoyalty: fromL * lb.loyaltyQpPerTicket,
          availableLoyalty: qp.loyaltyQp,
        });
      }
    }

    const gSpent = fromG * gRate;
    const lSpent = fromL * config.tickets.loyaltyBonus.loyaltyQpPerTicket;
    let balance = cur.tickets;
    if (fromG > 0) {
      recordQp(t, {
        eventId: gKey,
        userId: input.userId,
        kind: 'giveaway',
        amount: -gSpent,
        source: 'ticket_redemption',
        ruleVersion: config.version,
        actor: input.actor,
        at: input.at,
      });
      balance = writeTickets(t, {
        eventId: gKey,
        userId: input.userId,
        seasonId: input.seasonId,
        amount: fromG,
        source: 'redeem_giveaway_qp',
        reference: gKey,
        actor: input.actor,
        at: input.at,
      });
    }
    if (fromL > 0) {
      recordQp(t, {
        eventId: lKey,
        userId: input.userId,
        kind: 'loyalty',
        amount: -lSpent,
        source: 'ticket_redemption',
        ruleVersion: config.version,
        actor: input.actor,
        at: input.at,
      });
      balance = writeTickets(t, {
        eventId: lKey,
        userId: input.userId,
        seasonId: input.seasonId,
        amount: fromL,
        source: 'redeem_loyalty_qp',
        reference: lKey,
        actor: input.actor,
        at: input.at,
        loyaltyBonusDelta: fromL,
      });
    }
    return {
      status: 'applied',
      tickets: input.count,
      fromGiveawayQp: fromG,
      fromLoyaltyQp: fromL,
      giveawayQpSpent: gSpent,
      loyaltyQpSpent: lSpent,
      ticketBalance: balance,
    };
  });
}

export interface AdminTicketInput {
  eventId: string;
  userId: number;
  seasonId: number;
  amount: number;
  reason: string;
  actor: string;
  at: number;
}

/** Net wallet reservation; a negative net indicates inconsistent provenance. */
export function netWalletParticipation(db: Db, userId: number, seasonId: number): number {
  const rows = db
    .select({ amount: ticketTransactions.amount })
    .from(ticketTransactions)
    .where(
      and(
        eq(ticketTransactions.userId, userId),
        eq(ticketTransactions.seasonId, seasonId),
        eq(ticketTransactions.source, 'wallet_participation'),
      ),
    )
    .all();
  const net = exactSum(
    rows.map((row) => row.amount),
    'wallet participation',
  );
  if (net < 0) throw new DomainError('INTEGRITY_ERROR', 'negative wallet reservation');
  return net;
}

/** Audited manual ticket adjustment (positive or negative), only while OPEN. */
export function adjustTickets(db: Db, input: AdminTicketInput) {
  const reason = requireReason(input.reason);
  if (!Number.isSafeInteger(input.amount) || input.amount === 0) {
    throw new DomainError('INVALID_ARGUMENT', 'amount must be a non-zero integer');
  }
  return db.transaction((tx) => {
    const t = tx as unknown as Db;
    if (ticketEventExists(t, [input.eventId])) return { status: 'duplicate' as const };
    assertOpen(t, input.seasonId, input.at);
    if (input.amount < 0) {
      const current = getTicketBalance(t, input.userId, input.seasonId).tickets;
      const reserved = netWalletParticipation(t, input.userId, input.seasonId);
      if (reserved > 0 && exactSum([current, input.amount], 'ticket balance') < reserved) {
        throw new DomainError(
          'INVALID_STATE_TRANSITION',
          'cannot debit below wallet reservations; release reservations first',
        );
      }
    }
    const balance = writeTickets(t, { ...input, reason, source: 'admin_adjustment' });
    writeAudit(t, {
      action: 'tickets.manual_adjustment',
      actor: input.actor,
      targetType: 'user',
      targetId: String(input.userId),
      payload: { seasonId: input.seasonId, amount: input.amount, reason, eventId: input.eventId },
      at: input.at,
    });
    return { status: 'applied' as const, ticketBalance: balance };
  });
}

export interface QuizPodiumEntry {
  userId: number;
  position: number;
  score: number;
}

/** Independent quiz payout, sharing the historical quiz identity namespace. */
export function awardStandaloneQuizPodium(
  db: Db,
  config: EconomyConfig,
  input: Omit<QuizPodiumInput, 'seasonId'>,
) {
  assertWalletEnabled(db);
  const podium = input.results.filter((r) => r.position >= 1 && r.position <= 3);
  if (
    new Set(podium.map((r) => r.position)).size !== podium.length ||
    new Set(podium.map((r) => r.userId)).size !== podium.length ||
    input.results.some(
      (r) =>
        !Number.isSafeInteger(r.position) ||
        r.position < 1 ||
        !Number.isSafeInteger(r.userId) ||
        r.userId < 1 ||
        !Number.isSafeInteger(r.score),
    ) ||
    input.completedAt > input.at + 300000
  ) {
    throw new DomainError('INVALID_ARGUMENT', 'invalid quiz podium');
  }
  return db.transaction((tx) => {
    const t = tx as unknown as Db;
    const legacy = t
      .select({ id: quizSessions.id })
      .from(quizSessions)
      .where(
        sql`${quizSessions.quizId} = ${input.quizId} OR ${quizSessions.eventId} = ${input.eventId}`,
      )
      .get();
    const previous = t
      .select({ id: quizWalletRewards.id })
      .from(quizWalletRewards)
      .where(
        sql`${quizWalletRewards.quizId} = ${input.quizId} OR ${quizWalletRewards.eventId} = ${input.eventId}`,
      )
      .get();
    if (legacy || previous)
      return {
        status: 'duplicate' as const,
        awarded: [] as Array<{ userId: number; tickets: number }>,
      };
    assertEarningEnabled(t, 'tickets', input.at);
    const table = config.quiz.podiumTickets;
    const results = [...podium]
      .sort((a, b) => a.position - b.position)
      .map((r) => ({
        ...r,
        tickets: isEarningBlocked(t, r.userId)
          ? 0
          : r.position === 1
            ? table.first
            : r.position === 2
              ? table.second
              : table.third,
      }));
    t.insert(quizWalletRewards)
      .values({
        quizId: input.quizId,
        eventId: input.eventId,
        completedAt: input.completedAt,
        rewardedAt: input.at,
        ruleVersion: config.version,
        resultsJson: JSON.stringify(results),
      })
      .run();
    for (const r of results) {
      if (r.tickets > 0) {
        const movement = awardWalletReward(t, {
          eventId: `quiz:${input.quizId}:${r.position}`,
          userId: r.userId,
          amount: r.tickets,
          source: 'quiz',
          reference: `quiz:${input.quizId}`,
          actor: 'system',
          at: input.at,
        });
        if (movement.status !== 'applied') {
          throw new DomainError(
            'INTEGRITY_ERROR',
            'wallet reward exists without matching quiz receipt',
          );
        }
      }
    }
    return {
      status: 'applied' as const,
      awarded: results.map(({ userId, tickets }) => ({ userId, tickets })),
    };
  });
}

export interface QuizPodiumInput {
  eventId: string;
  quizId: string;
  seasonId: number;
  completedAt: number;
  results: QuizPodiumEntry[];
  at: number;
}

/**
 * Reward the top three of a completed quiz. Ticket amounts come ONLY from
 * the server's own config — never from the client payload. A quiz session can be
 * rewarded exactly once (unique quizId and eventId).
 */
export function awardQuizPodium(
  db: Db,
  config: EconomyConfig,
  input: QuizPodiumInput,
  options: { toWallet?: boolean } = {},
) {
  if (options.toWallet) assertWalletEnabled(db);
  const podium = input.results.filter((r) => r.position >= 1 && r.position <= 3);
  const positions = new Set(podium.map((r) => r.position));
  const usersSeen = new Set(podium.map((r) => r.userId));
  if (positions.size !== podium.length || usersSeen.size !== podium.length) {
    throw new DomainError(
      'INVALID_ARGUMENT',
      'duplicate positions or participants in quiz results',
    );
  }
  for (const r of input.results) {
    if (!Number.isSafeInteger(r.position) || r.position < 1 || !Number.isSafeInteger(r.score)) {
      throw new DomainError('INVALID_ARGUMENT', 'invalid quiz result entry');
    }
  }
  if (input.completedAt > input.at + 5 * 60_000) {
    throw new DomainError('INVALID_ARGUMENT', 'quiz completion time is in the future');
  }
  const table = config.quiz.podiumTickets;
  const ticketsFor = (p: number) => (p === 1 ? table.first : p === 2 ? table.second : table.third);

  return db.transaction((tx) => {
    const t = tx as unknown as Db;
    const dup = t
      .select({ id: quizSessions.id })
      .from(quizSessions)
      .where(
        sql`${quizSessions.quizId} = ${input.quizId} OR ${quizSessions.eventId} = ${input.eventId}`,
      )
      .get();
    if (dup)
      return {
        status: 'duplicate' as const,
        awarded: [] as Array<{ userId: number; tickets: number }>,
      };
    assertOpen(t, input.seasonId, input.at);

    const session = t
      .insert(quizSessions)
      .values({
        quizId: input.quizId,
        eventId: input.eventId,
        seasonId: input.seasonId,
        completedAt: input.completedAt,
        rewardedAt: input.at,
        ruleVersion: config.version,
      })
      .returning()
      .get();

    const awarded: Array<{ userId: number; tickets: number }> = [];
    for (const r of [...podium].sort((a, b) => a.position - b.position)) {
      const tickets =
        !isEarningBlocked(t, r.userId) && earningEnabledAt(t, 'tickets', input.at)
          ? ticketsFor(r.position) // always in full; the draw cap applies at lock (QR-041)
          : 0;
      t.insert(quizResults)
        .values({
          quizSessionId: session.id,
          userId: r.userId,
          position: r.position,
          score: r.score,
          ticketsAwarded: tickets,
        })
        .run();
      if (tickets > 0 && options.toWallet) {
        awardWalletReward(t, {
          eventId: `quiz:${input.quizId}:${r.position}`,
          userId: r.userId,
          amount: tickets,
          source: 'quiz',
          reference: `quiz:${input.quizId}`,
          actor: 'system',
          at: input.at,
        });
      } else if (tickets > 0) {
        writeTickets(t, {
          eventId: `quiz:${input.quizId}:${r.position}`,
          userId: r.userId,
          seasonId: input.seasonId,
          amount: tickets,
          source: 'quiz',
          reference: `quiz:${input.quizId}`,
          actor: 'system',
          at: input.at,
        });
      }
      awarded.push({ userId: r.userId, tickets });
    }
    return { status: 'applied' as const, awarded };
  });
}

export interface Standing {
  userId: number;
  /** Twitch login (public participant name). */
  login: string;
  displayName: string;
  /** All tickets held this season. */
  tickets: number;
  /** Tickets that count in this season's draw (= tickets without a cap, QR-041). */
  drawTickets: number;
}

/**
 * Draw weights fixed by a season's snapshot (userId → weight), or null when the
 * season has no snapshot yet. Integrity-checked against the frozen balances.
 */
function snapshotWeights(db: Db, seasonId: number): Map<number, number> | null {
  const snap = db
    .select({ drawId: giveawaySnapshots.drawId })
    .from(giveawaySnapshots)
    .where(eq(giveawaySnapshots.seasonId, seasonId))
    .get();
  if (!snap) return null;
  const weights = new Map<number, number>();
  for (const e of db
    .select({ userId: giveawaySnapshotEntries.userId, weight: giveawaySnapshotEntries.weight })
    .from(giveawaySnapshotEntries)
    .where(eq(giveawaySnapshotEntries.drawId, snap.drawId))
    .all()) {
    if (weights.has(e.userId)) {
      throw new DomainError('INTEGRITY_ERROR', 'draw snapshot entries are inconsistent');
    }
    weights.set(e.userId, e.weight);
  }
  return weights;
}

/** Draw weight of a holder in a snapshotted season; fails closed on any mismatch. */
function snapshotWeightFor(weights: Map<number, number>, userId: number, tickets: number): number {
  const w = weights.get(userId);
  if (w === undefined || w <= 0 || w > tickets) {
    throw new DomainError('INTEGRITY_ERROR', 'ticket balances do not match the draw snapshot', {
      userId,
    });
  }
  return w;
}

/**
 * Current ticket distribution. Probability = drawTickets / totalTickets (exact).
 * Once the season has a draw snapshot (QR-041 C3), the draw weights are the
 * snapshot's, not a recomputation from the (possibly changed) current rules.
 */
export function seasonStandings(
  db: Db,
  seasonId: number,
  config?: EconomyConfig,
): { standings: Standing[]; totalTickets: number } {
  const rows = db
    .select({
      userId: ticketBalances.userId,
      tickets: ticketBalances.tickets,
      login: users.login,
      displayName: users.displayName,
    })
    .from(ticketBalances)
    .innerJoin(users, eq(users.id, ticketBalances.userId))
    .where(and(eq(ticketBalances.seasonId, seasonId), sql`${ticketBalances.tickets} > 0`))
    .orderBy(desc(ticketBalances.tickets), ticketBalances.userId)
    .all();
  const weights = snapshotWeights(db, seasonId);
  if (weights && weights.size !== rows.length) {
    throw new DomainError('INTEGRITY_ERROR', 'ticket balances do not match the draw snapshot');
  }
  const standings = rows.map((r) => ({
    ...r,
    drawTickets: weights
      ? snapshotWeightFor(weights, r.userId, r.tickets)
      : config
        ? drawTickets(config, r.tickets)
        : r.tickets,
  }));
  // Probabilities use the tickets that COUNT in the draw. Exact BigInt sum;
  // refuses totals outside the exact integer range (QR-024).
  const totalTickets = exactSum(
    standings.map((r) => r.drawTickets),
    'season ticket total',
  );
  return { standings, totalTickets };
}

/** Seasons whose entries were locked for a draw (tickets frozen, snapshot taken). */
const LOCKED_STATES: readonly string[] = [
  'ENTRIES_LOCKED',
  'DRAW_COMMITTED',
  'DRAW_FINALIZED',
  'RACING',
  'WINNER_REVEALED',
  'PRIZE_PENDING',
  'COMPLETED',
];

/**
 * A season counts in the season chain only if it was ever opened: not DRAFT,
 * and a CANCELLED one only if its audit shows it was opened (a draft that was
 * cancelled never held tickets and must not hide the real predecessor).
 */
const everOpened = sql`(${giveawaySeasons.state} <> 'DRAFT' AND (${giveawaySeasons.state} <> 'CANCELLED' OR EXISTS (
  SELECT 1 FROM audit_logs a WHERE a.action = 'season.open' AND a.target_type = 'season'
  AND a.target_id = CAST(${giveawaySeasons.id} AS TEXT))))`;

type SeasonRow = typeof giveawaySeasons.$inferSelect;

/**
 * QR-046 review (T1, legacy data): seasons opened at the SAME instant make
 * "the immediate predecessor/successor" ambiguous. New openings can no longer
 * tie; an older database that has a tie fails closed here instead of carrying
 * tickets by an arbitrary order (reconcile it by hand first).
 */
function assertNoTie(t: Db, found: SeasonRow | undefined, other: SeasonRow): SeasonRow | undefined {
  if (!found) return found;
  const tied = t
    .select({ id: giveawaySeasons.id })
    .from(giveawaySeasons)
    .where(
      and(
        sql`${giveawaySeasons.id} <> ${found.id}`,
        sql`${giveawaySeasons.id} <> ${other.id}`,
        sql`${giveawaySeasons.opensAt} = ${found.opensAt}`,
        everOpened,
      ),
    )
    .get();
  if (tied) {
    throw new DomainError(
      'INTEGRITY_ERROR',
      'two opened seasons share the same opening time: the carry-over chain is ambiguous',
    );
  }
  return found;
}

function predecessorOf(t: Db, target: SeasonRow): SeasonRow | undefined {
  return assertNoTie(t, predecessorRaw(t, target), target);
}

function predecessorRaw(t: Db, target: SeasonRow): SeasonRow | undefined {
  return t
    .select()
    .from(giveawaySeasons)
    .where(
      and(
        sql`${giveawaySeasons.id} <> ${target.id}`,
        sql`${giveawaySeasons.opensAt} < ${target.opensAt}`,
        everOpened,
      ),
    )
    .orderBy(desc(giveawaySeasons.opensAt), desc(giveawaySeasons.id))
    .get();
}

function successorOf(t: Db, source: SeasonRow): SeasonRow | undefined {
  return assertNoTie(t, successorRaw(t, source), source);
}

function successorRaw(t: Db, source: SeasonRow): SeasonRow | undefined {
  return t
    .select()
    .from(giveawaySeasons)
    .where(
      and(
        sql`${giveawaySeasons.id} <> ${source.id}`,
        sql`${giveawaySeasons.opensAt} > ${source.opensAt}`,
        everOpened,
      ),
    )
    .orderBy(giveawaySeasons.opensAt, giveawaySeasons.id)
    .get();
}

/**
 * QR-041: credit into `seasonId` (must be OPEN) what its IMMEDIATE predecessor
 * (the latest season by opening date that was ever opened) owes forward:
 *
 * - predecessor with a draw (locked or later): the tickets that did NOT count
 *   because of the draw cap, read from its snapshot (never recomputed);
 * - predecessor CANCELLED (owner decision 2026-12-07): ALL its tickets, with no
 *   cap, including what it had itself received as carry-over.
 *
 * What was already carried from that predecessor is subtracted, so a season
 * cancelled after its surplus was carried gets topped up to its full balance.
 * Fail-closed: the predecessor's balances must reconcile with its ledger, a
 * drawn predecessor must have a matching snapshot, and nothing already carried
 * may exceed what is owed. Carry-over is not new earning (works with switches
 * OFF). Idempotent: a repeated call transfers nothing more.
 */
export function carryOverInto(
  db: Db,
  seasonId: number,
  at: number,
): { fromSeasonId: number | null; viewers: number; tickets: number } {
  if (productionWalletSince(db) !== null)
    throw new DomainError('INVALID_STATE_TRANSITION', 'legacy carry-over disabled');
  return db.transaction((tx) => {
    const t = tx as unknown as Db;
    const target = getSeason(t, seasonId);
    if (target.state !== 'OPEN') {
      throw new DomainError('INVALID_STATE_TRANSITION', 'carry-over needs an OPEN season');
    }
    const prev = predecessorOf(t, target);
    if (!prev) return { fromSeasonId: null, viewers: 0, tickets: 0 };
    const cancelled = prev.state === 'CANCELLED';
    if (!cancelled && !LOCKED_STATES.includes(prev.state)) {
      throw new DomainError(
        'INVALID_STATE_TRANSITION',
        'the previous season is still open: lock or cancel it first',
      );
    }
    // better-sqlite3 uses one connection: the raw client runs inside this transaction.
    const mismatches = reconcileSeasonTickets(db, prev.id);
    if (mismatches.length > 0) {
      throw new DomainError(
        'INTEGRITY_ERROR',
        'previous season ticket balances do not match the ledger; carry-over refused',
        { mismatches: mismatches.slice(0, 20) },
      );
    }
    const holders = t
      .select({ userId: ticketBalances.userId, tickets: ticketBalances.tickets })
      .from(ticketBalances)
      .where(and(eq(ticketBalances.seasonId, prev.id), sql`${ticketBalances.tickets} > 0`))
      .all();
    let weights: Map<number, number> | null = null;
    if (!cancelled) {
      weights = snapshotWeights(t, prev.id);
      if (!weights) {
        throw new DomainError(
          'INTEGRITY_ERROR',
          'the previous season was locked without a draw snapshot; carry-over refused',
        );
      }
      if (holders.length !== weights.size) {
        throw new DomainError('INTEGRITY_ERROR', 'ticket balances do not match the draw snapshot');
      }
    }
    // What was already carried from `prev` into this season, per viewer.
    const already = new Map<number, number>();
    for (const r of t
      .select({
        userId: ticketTransactions.userId,
        total: sql<number>`SUM(${ticketTransactions.amount})`,
      })
      .from(ticketTransactions)
      .where(
        and(
          eq(ticketTransactions.seasonId, seasonId),
          eq(ticketTransactions.source, 'carry_over'),
          eq(ticketTransactions.reference, `season:${prev.id}`),
        ),
      )
      .groupBy(ticketTransactions.userId)
      .all()) {
      already.set(r.userId, r.total);
    }
    const holderIds = new Set(holders.map((h) => h.userId));
    for (const userId of already.keys()) {
      if (!holderIds.has(userId)) {
        throw new DomainError('INTEGRITY_ERROR', 'carry-over exceeds what was owed', { userId });
      }
    }
    const pilot =
      !cancelled &&
      !!db.$client
        .prepare(
          "SELECT 1 FROM giveaway_commitments WHERE season_id = ? AND environment = 'demo' AND json_extract(manifest_json, '$.rules.version') = '5'",
        )
        .get(prev.id);
    const cancelledRemaining = cancelled
      ? new Map(previewCancelledTicketRecovery(db, prev.id).map((r) => [r.userId, r.remaining]))
      : null;
    const finalizedRemaining =
      !cancelled && !['ENTRIES_LOCKED', 'DRAW_COMMITTED'].includes(prev.state)
        ? new Map(previewFinalizedTicketSettlement(db, prev.id).map((r) => [r.userId, r.remaining]))
        : null;
    let viewers = 0;
    let tickets = 0;
    for (const b of holders) {
      const owed = weights
        ? b.tickets - snapshotWeightFor(weights, b.userId, b.tickets)
        : b.tickets;
      const done = already.get(b.userId) ?? 0;
      if (done > owed) {
        throw new DomainError('INTEGRITY_ERROR', 'carry-over exceeds what was owed', {
          userId: b.userId,
        });
      }
      const amount = cancelledRemaining
        ? (cancelledRemaining.get(b.userId) ?? 0)
        : finalizedRemaining
          ? (finalizedRemaining.get(b.userId) ?? 0)
          : owed - done;
      if (pilot || amount <= 0) continue;
      // First transfer keeps the historical id; a later top-up (season cancelled
      // after its surplus was carried) gets its own, still deterministic, id.
      const eventId =
        done === 0 ? `carry:${prev.id}:${b.userId}` : `carry:${prev.id}:${b.userId}:all`;
      if (ticketEventExists(t, [eventId])) {
        throw new DomainError('INTEGRITY_ERROR', 'carry-over ledger is inconsistent', {
          userId: b.userId,
        });
      }
      writeTickets(t, {
        eventId,
        userId: b.userId,
        seasonId,
        amount,
        source: 'carry_over',
        reference: `season:${prev.id}`,
        actor: 'system',
        at,
      });
      viewers++;
      tickets += amount;
    }
    if (viewers > 0) {
      writeAudit(t, {
        action: 'season.carry_over',
        actor: 'system',
        targetType: 'season',
        targetId: String(seasonId),
        payload: { fromSeasonId: prev.id, cancelled, viewers, tickets },
        at,
      });
    }
    // Deferred carry (QR-051 review): a season cancelled while `prev` was past
    // its own cutoff could not credit `prev`; its tickets move here, in full,
    // once (reference `season:<cancelled id>`, deterministic ids).
    for (const deferred of deferredFrom(t, prev.id)) {
      const owedRows = previewCancelledTicketRecovery(db, deferred);
      let dv = 0;
      let dt = 0;
      for (const b of owedRows) {
        const eventId = `carry:${deferred}:${b.userId}:deferred`;
        if (ticketEventExists(t, [eventId])) continue; // already moved here
        const amount = b.remaining;
        if (amount <= 0) continue;
        writeTickets(t, {
          eventId,
          userId: b.userId,
          seasonId,
          amount,
          source: 'carry_over',
          reference: `season:${deferred}`,
          actor: 'system',
          at,
        });
        dv++;
        dt += amount;
      }
      if (dv > 0) {
        writeAudit(t, {
          action: 'season.carry_over',
          actor: 'system',
          targetType: 'season',
          targetId: String(seasonId),
          payload: {
            fromSeasonId: deferred,
            cancelled: true,
            deferred: true,
            viewers: dv,
            tickets: dt,
          },
          at,
        });
      }
      viewers += dv;
      tickets += dt;
    }
    return { fromSeasonId: prev.id, viewers, tickets };
  });
}

/**
 * The cancelled seasons whose tickets were deferred past `skippedSeasonId`
 * (audit `tickets.carry_deferred`).
 */
function deferredFrom(db: Db, skippedSeasonId: number): number[] {
  // Drizzle query (the raw client is not available on a transaction handle).
  const rows = db
    .select({ p: auditLogs.payloadJson })
    .from(auditLogs)
    .where(eq(auditLogs.action, 'tickets.carry_deferred'))
    .orderBy(auditLogs.id)
    .all();
  // Every deferred source (review: never silently drop a second record).
  const out: number[] = [];
  for (const r of rows) {
    const p = JSON.parse(r.p) as { fromSeasonId: number; skippedSeasonId: number };
    if (p.skippedSeasonId === skippedSeasonId && !out.includes(p.fromSeasonId)) {
      out.push(p.fromSeasonId);
    }
  }
  return out;
}

/** Open a season and, in the same transaction, carry over what its predecessor owes. */
export function openSeasonWithCarryOver(db: Db, seasonId: number, actor: string, at: number) {
  return db.transaction((tx) => {
    const t = tx as unknown as Db;
    const season = openSeason(t, seasonId, actor, at);
    // Outer handle: carry-over needs the raw client (nested = savepoint).
    const carried = carryOverInto(db, seasonId, at);
    return { season, carried };
  });
}

/**
 * Cancel a season and keep its tickets (owner decision 2026-12-07): if the next
 * season is already OPEN, all tickets move there now (topping up any surplus
 * already carried); if there is no next season yet, they move when it opens.
 * If the next season has already closed its entries, the cancellation is
 * refused: frozen balances cannot receive tickets and a later season would
 * never pick them up, so the owner must resolve it by hand (fail closed).
 */
export function cancelSeasonKeepingTickets(
  db: Db,
  seasonId: number,
  actor: string,
  reason: string,
  at: number,
) {
  return db.transaction((tx) => {
    const t = tx as unknown as Db;
    const season = cancelSeason(t, seasonId, actor, reason, at);
    const next = successorOf(t, getSeason(t, seasonId));
    if (!next) return { season, carried: null, deferred: false };
    const nextPrev = predecessorOf(t, next);
    if (next.state !== 'OPEN' || nextPrev?.id !== seasonId) {
      throw new DomainError(
        'INVALID_STATE_TRANSITION',
        'a later season has already closed its entries: these tickets cannot be moved automatically',
      );
    }
    // QR-051 review: the next season is still OPEN but its own entry window is
    // over, so nothing may be credited to it any more (migration 0016). Never
    // deadlock and never backdate: the cancellation goes ahead and the tickets
    // wait, untouched, for the season AFTER it, which picks them up when it
    // opens (carryOverInto, deferred carry). Audited.
    if (at >= next.closesAt) {
      writeAudit(t, {
        action: 'tickets.carry_deferred',
        actor,
        targetType: 'season',
        targetId: String(seasonId),
        payload: { fromSeasonId: seasonId, skippedSeasonId: next.id },
        at,
      });
      return { season, carried: null, deferred: true };
    }
    return { season, carried: carryOverInto(db, next.id, at), deferred: false };
  });
}

/** QR-065: cancelled tickets still owed to a viewer, net of all transfers.
 * This is a read-only wallet projection over the existing immutable ledgers.
 * Opening the next season consumes the pending entitlement via carryOverInto.
 */
export function recoverableTickets(db: Db, userId: number): number {
  const rows = db.$client
    .prepare(
      `SELECT b.tickets AS held, COALESCE((
         SELECT SUM(t.amount) FROM ticket_transactions t
          WHERE t.user_id = b.user_id AND t.source = 'carry_over'
            AND t.reference = 'season:' || b.season_id
       ), 0) + COALESCE((
         SELECT SUM(w.amount) FROM ticket_wallet_transactions w
          WHERE w.user_id = b.user_id AND w.source = 'cancelled_recovery'
            AND w.reference = 'season:' || b.season_id
       ), 0) AS transferred
       FROM ticket_balances b
       JOIN giveaway_seasons s ON s.id = b.season_id
       WHERE b.user_id = ? AND s.state = 'CANCELLED'`,
    )
    .safeIntegers(true)
    .all(userId) as Array<{ held: bigint; transferred: bigint }>;
  let total = 0n;
  for (const row of rows) {
    if (row.transferred < 0n || row.transferred > row.held) {
      throw new DomainError('INTEGRITY_ERROR', 'cancelled ticket transfer exceeds entitlement');
    }
    total += row.held - row.transferred;
  }
  if (total > BigInt(Number.MAX_SAFE_INTEGER)) {
    throw new DomainError(
      'INTEGRITY_ERROR',
      'recoverable ticket total exceeds exact integer range',
    );
  }
  return assertExactInt(Number(total), 'recoverable tickets');
}

/** Percentage with fixed decimals computed from integers (display only). */
export function formatProbability(tickets: number, total: number, decimals = 2): string {
  if (total <= 0 || tickets <= 0) return '0';
  const scale = 10n ** BigInt(decimals);
  const scaled = (BigInt(tickets) * 100n * scale * 10n) / BigInt(total);
  const rounded = (scaled + 5n) / 10n;
  const intPart = rounded / scale;
  const frac = (rounded % scale).toString().padStart(decimals, '0');
  return decimals > 0 ? `${intPart}.${frac}` : `${intPart}`;
}

/** Exact free community reward, subject to the live gate, entry window and cap. */
export function awardCommunityTickets(
  db: Db,
  config: EconomyConfig,
  input: Omit<AdminTicketInput, 'reason' | 'seasonId'> & {
    reference: string;
    seasonId: number | null;
  },
  options: { toWallet?: boolean } = {},
) {
  if (options.toWallet) assertWalletEnabled(db);
  if (!Number.isSafeInteger(input.amount) || input.amount < 1 || input.amount > 1000) {
    throw new DomainError('INVALID_ARGUMENT', 'invalid community ticket reward');
  }
  return db.transaction((tx) => {
    const t = tx as unknown as Db;
    const walletEvent = t
      .select()
      .from(ticketWalletTransactions)
      .where(eq(ticketWalletTransactions.eventId, `wallet:reward:${input.eventId}`))
      .get();
    if (ticketEventExists(t, [input.eventId])) {
      if (walletEvent) throw new DomainError('INTEGRITY_ERROR', 'reward exists in both ledgers');
      return { status: 'duplicate' as const };
    }
    if (options.toWallet || walletEvent) {
      const result = awardWalletReward(t, { ...input, source: 'community_event' });
      return { status: result.status, ticketBalance: result.balance };
    }
    if (input.seasonId === null) {
      throw new DomainError('SEASON_NOT_OPEN', 'legacy reward requires an open season');
    }
    assertOpen(t, input.seasonId, input.at);
    assertEarningEnabled(t, 'tickets', input.at);
    const balance = writeTickets(t, {
      ...input,
      seasonId: input.seasonId,
      source: 'community_event',
    });
    return { status: 'applied' as const, ticketBalance: balance };
  });
}

/** Paired transfer between the wallet and an open season. */
export function moveWalletParticipation(
  db: Db,
  input: {
    eventId: string;
    userId: number;
    seasonId: number;
    count: number;
    direction: 'reserve' | 'release';
    actor: string;
    at: number;
  },
) {
  assertWalletEnabled(db);
  if (!Number.isSafeInteger(input.count) || input.count <= 0 || !input.eventId.trim()) {
    throw new DomainError('INVALID_ARGUMENT', 'invalid participation movement');
  }
  if (input.direction !== 'reserve' && input.direction !== 'release') {
    throw new DomainError('INVALID_ARGUMENT', 'invalid participation direction');
  }
  const amount = input.direction === 'reserve' ? input.count : -input.count;
  const eventId = `wallet-participation:${input.eventId}`;
  const reference = `season:${input.seasonId}`;
  return db.transaction((tx) => {
    const t = tx as unknown as Db;
    const existing = t
      .select()
      .from(ticketTransactions)
      .where(eq(ticketTransactions.eventId, eventId))
      .get();
    const walletExisting = t
      .select()
      .from(ticketWalletTransactions)
      .where(eq(ticketWalletTransactions.eventId, eventId))
      .get();
    if (existing || walletExisting) {
      if (
        !existing ||
        !walletExisting ||
        existing.userId !== input.userId ||
        existing.seasonId !== input.seasonId ||
        existing.amount !== amount ||
        existing.source !== 'wallet_participation' ||
        existing.actor !== input.actor ||
        walletExisting.userId !== input.userId ||
        walletExisting.amount !== -amount ||
        walletExisting.source !== 'participation' ||
        walletExisting.reference !== reference ||
        walletExisting.actor !== input.actor
      ) {
        throw new DomainError('CONFLICT', 'participation event provenance mismatch');
      }
      return {
        status: 'duplicate' as const,
        wallet: getWalletBalance(t, input.userId),
        reserved: getTicketBalance(t, input.userId, input.seasonId).tickets,
      };
    }
    assertOpen(t, input.seasonId, input.at);
    if (amount > 0 && walletParticipationPaused(t, input.seasonId)) {
      throw new DomainError('EARNING_PAUSED', 'wallet participation is paused');
    }
    if (amount > 0) {
      // A pause or cancellation must be able to refund the entire draw exactly.
      const total = t.get<{ tickets: number }>(
        sql`SELECT COALESCE(SUM(tickets),0) AS tickets FROM ticket_balances WHERE season_id = ${input.seasonId}`,
      );
      assertExactInt((total?.tickets ?? 0) + amount, 'refundable season total');
    }
    if (amount < 0) {
      const net = netWalletParticipation(t, input.userId, input.seasonId);
      if (getTicketBalance(t, input.userId, input.seasonId).tickets < net) {
        throw new DomainError('INTEGRITY_ERROR', 'season balance below wallet reservations');
      }
      if (net < input.count) {
        throw new DomainError('NEGATIVE_BALANCE', 'cannot release more than wallet reservations');
      }
    }
    const result = recordWalletMovement(t, {
      eventId,
      userId: input.userId,
      amount: -amount,
      source: 'participation',
      reference,
      actor: input.actor,
      at: input.at,
    });
    if (result.status !== 'applied') {
      throw new DomainError('INTEGRITY_ERROR', 'wallet participation already exists');
    }
    const reserved = writeTickets(t, {
      ...input,
      eventId,
      amount,
      source: 'wallet_participation',
      reference,
    });
    return { status: 'applied' as const, wallet: result.balance, reserved };
  });
}

/** Separate from the launch-pause control. Only the wallet path uses it. */
export function walletParticipationPaused(db: Db, seasonId: number): boolean {
  const value = getSetting<unknown>(db, `wallet_participation_pause:${seasonId}`);
  if (value !== undefined && typeof value !== 'boolean') {
    throw new DomainError('INTEGRITY_ERROR', 'invalid participation pause state');
  }
  return value === true;
}

/**
 * Pause new wallet reservations and return existing net wallet reservations.
 * Legacy season credits are deliberately untouched by this isolated pilot.
 * The entire batch, setting and audit entry succeed or roll back together.
 */
export function setWalletParticipationPaused(
  db: Db,
  input: { seasonId: number; paused: boolean; eventId: string; actor: string; at: number },
) {
  assertWalletEnabled(db);
  if (!input.eventId.trim() || !input.actor.trim() || typeof input.paused !== 'boolean') {
    throw new DomainError('INVALID_ARGUMENT', 'invalid participation control');
  }
  assertExactInt(input.at, 'participation control time');
  return db.transaction((tx) => {
    const t = tx as unknown as Db;
    const previous = t
      .select({ payload: auditLogs.payloadJson })
      .from(auditLogs)
      .where(
        and(
          eq(auditLogs.action, 'wallet.participation_control'),
          sql`CASE WHEN json_valid(${auditLogs.payloadJson}) THEN json_extract(${auditLogs.payloadJson}, '$.eventId') END = ${input.eventId}`,
        ),
      )
      .get();
    if (previous) {
      const p = JSON.parse(previous.payload) as {
        seasonId: number;
        paused: boolean;
        actor: string;
        refunded: number;
      };
      if (p.seasonId !== input.seasonId || p.paused !== input.paused || p.actor !== input.actor) {
        throw new DomainError('CONFLICT', 'participation control event reused');
      }
      return { status: 'duplicate' as const, refunded: p.refunded };
    }
    assertOpen(t, input.seasonId, input.at);
    if (reconcileSeasonTickets(db, input.seasonId).length) {
      throw new DomainError('INTEGRITY_ERROR', 'season ledger mismatch');
    }
    let refunded = 0;
    setSetting(t, `wallet_participation_pause:${input.seasonId}`, input.paused, input.at);
    if (input.paused) {
      const rows = t
        .select({ userId: ticketTransactions.userId, amount: ticketTransactions.amount })
        .from(ticketTransactions)
        .where(
          and(
            eq(ticketTransactions.seasonId, input.seasonId),
            eq(ticketTransactions.source, 'wallet_participation'),
          ),
        )
        .all();
      const net = new Map<number, number>();
      for (const row of rows) {
        net.set(row.userId, exactSum([net.get(row.userId) ?? 0, row.amount], 'net reservation'));
      }
      for (const [userId, count] of net) {
        if (count < 0) throw new DomainError('INTEGRITY_ERROR', 'negative net reservation');
        if (count === 0) continue;
        const result = moveWalletParticipation(db, {
          eventId: `pause:${input.eventId}:${userId}`,
          userId,
          seasonId: input.seasonId,
          count,
          direction: 'release',
          actor: input.actor,
          at: input.at,
        });
        if (result.status !== 'applied') {
          throw new DomainError('INTEGRITY_ERROR', 'unexpected duplicate pause refund');
        }
        refunded = exactSum([refunded, count], 'pause refunds');
      }
    }
    writeAudit(t, {
      action: 'wallet.participation_control',
      actor: input.actor,
      targetType: 'season',
      targetId: String(input.seasonId),
      payload: {
        eventId: input.eventId,
        seasonId: input.seasonId,
        paused: input.paused,
        actor: input.actor,
        refunded,
      },
      at: input.at,
    });
    return { status: 'applied' as const, refunded };
  });
}

/**
 * DEMO-only cancellation with immediate wallet recovery.
 * Refuse committed draws: their cancellation must go through the giveaway
 * engine to preserve published commitments, seed evidence and failure policy.
 */
export function cancelDemoSeasonToWallet(
  db: Db,
  seasonId: number,
  actor: string,
  reason: string,
  at: number,
) {
  assertDemo(db);
  return db.transaction(() => {
    const current = getSeason(db, seasonId);
    if (current.state === 'CANCELLED') {
      return { season: current, recovered: recoverCancelledTicketsToWallet(db, seasonId, at) };
    }
    if (current.state !== 'OPEN' && current.state !== 'DRAFT') {
      throw new DomainError('INVALID_STATE_TRANSITION', 'use the official draw cancellation path');
    }
    // A precommit may exist while state is still OPEN. Refuse rather than bypass it.
    const committed = db.$client
      .prepare('SELECT 1 FROM giveaway_commitments WHERE season_id = ?')
      .get(seasonId);
    if (committed) {
      throw new DomainError('INVALID_STATE_TRANSITION', 'use the official draw cancellation path');
    }
    const season = cancelSeason(db, seasonId, actor, reason, at);
    const recovered = recoverCancelledTicketsToWallet(db, seasonId, at);
    return { season, recovered };
  });
}

/** Convert unified QP into free wallet tickets without entering a season.
 * Legacy split-QP bonus rules remain on the old route.
 */
export function redeemWalletTickets(
  db: Db,
  config: EconomyConfig,
  input: Omit<RedeemInput, 'seasonId'>,
): RedeemResult {
  assertWalletEnabled(db);
  if (!config.tickets.unifiedQp) {
    throw new DomainError('INVALID_STATE_TRANSITION', 'wallet redemption requires unified QP');
  }
  if (
    !Number.isSafeInteger(input.count) ||
    input.count < 1 ||
    input.count > MAX_TICKETS_PER_REQUEST ||
    !input.eventId.trim()
  ) {
    throw new DomainError('INVALID_ARGUMENT', 'invalid wallet redemption');
  }
  const gKey = `redeem:${input.eventId}:g`;
  const lKey = `redeem:${input.eventId}:l`;
  const eventId = `wallet:redeem:${input.eventId}`;
  return db.transaction((tx) => {
    const t = tx as unknown as Db;
    const existing = t
      .select()
      .from(ticketWalletTransactions)
      .where(eq(ticketWalletTransactions.eventId, eventId))
      .get();
    const legacy = legacyRedemptionExists(t, input);
    if (existing && legacy) {
      throw new DomainError('INTEGRITY_ERROR', 'redemption exists in both ticket ledgers');
    }
    if (existing || legacy) {
      if (
        existing &&
        (existing.userId !== input.userId ||
          existing.amount !== input.count ||
          existing.actor !== input.actor ||
          existing.source !== 'redeem_qp')
      ) {
        throw new DomainError('CONFLICT', 'wallet redemption event reused');
      }
      return {
        status: 'duplicate',
        tickets: 0,
        fromGiveawayQp: 0,
        fromLoyaltyQp: 0,
        giveawayQpSpent: 0,
        loyaltyQpSpent: 0,
        ticketBalance: getWalletBalance(t, input.userId),
      };
    }
    if (isEarningBlocked(t, input.userId)) {
      throw new DomainError('EARNING_PAUSED', 'viewer is blocked');
    }
    assertEarningEnabled(t, 'tickets', input.at);
    const rate = config.tickets.giveawayQpPerTicket;
    const cost = assertExactInt(input.count * rate, 'ticket cost');
    const qp = getQpBalance(t, input.userId);
    if (exactSum([qp.giveawayQp, qp.loyaltyQp], 'combined QP') < cost) {
      throw new DomainError('INSUFFICIENT_QP', 'not enough QP');
    }
    const gSpent = Math.min(qp.giveawayQp, cost);
    const lSpent = cost - gSpent;
    for (const [kind, amount, key] of [
      ['giveaway', gSpent, gKey],
      ['loyalty', lSpent, lKey],
    ] as const) {
      if (!amount) continue;
      const debit = recordQp(t, {
        eventId: key,
        userId: input.userId,
        kind,
        amount: -amount,
        source: 'ticket_redemption',
        ruleVersion: config.version,
        actor: input.actor,
        at: input.at,
      });
      if (debit.status !== 'applied') {
        throw new DomainError('INTEGRITY_ERROR', 'QP redemption already recorded');
      }
    }
    const credit = recordWalletMovement(t, {
      eventId,
      userId: input.userId,
      amount: input.count,
      source: 'redeem_qp',
      reference: input.eventId,
      actor: input.actor,
      at: input.at,
    });
    return {
      status: 'applied',
      tickets: input.count,
      fromGiveawayQp: Math.floor(gSpent / rate),
      fromLoyaltyQp: input.count - Math.floor(gSpent / rate),
      giveawayQpSpent: gSpent,
      loyaltyQpSpent: lSpent,
      ticketBalance: credit.balance,
    };
  });
}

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
  ticketBalances,
  ticketTransactions,
  quizSessions,
  quizResults,
  users,
  writeAudit,
  requireReason,
  assertEarningEnabled,
  earningEnabledAt,
  getActiveConfig,
  giveawaySeasons,
  giveawaySnapshots,
  giveawaySnapshotEntries,
} from '@quantum-race/database';
import { getQpBalance, recordQp } from '@quantum-race/quantum-economy';
import { getSeason, openSeason } from './seasons.js';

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
    assertEarningEnabled(db, 'tickets', w.at);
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
    if (ticketEventExists(t, [gKey, lKey])) {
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

    assertEarningEnabled(t, 'tickets', input.at);
    // No season-cap refusal: tickets are always delivered (QR-041); the cap applies at lock.
    const cur = getTicketBalance(t, input.userId, input.seasonId);

    const qp = getQpBalance(t, input.userId);
    const gRate = config.tickets.giveawayQpPerTicket;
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
export function awardQuizPodium(db: Db, config: EconomyConfig, input: QuizPodiumInput) {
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
      const tickets = earningEnabledAt(t, 'tickets', input.at)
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
      if (tickets > 0) {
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

/** Current ticket distribution. Probability = tickets / totalTickets (exact rational). */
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
  const standings = rows.map((r) => ({
    ...r,
    drawTickets: config ? drawTickets(config, r.tickets) : r.tickets,
  }));
  // Probabilities use the tickets that COUNT in the draw. Exact BigInt sum;
  // refuses totals outside the exact integer range (QR-024).
  const totalTickets = exactSum(
    standings.map((r) => r.drawTickets),
    'season ticket total',
  );
  return { standings, totalTickets };
}

/** Seasons whose entries were locked for a draw (tickets frozen). */
const LOCKED_STATES = [
  'ENTRIES_LOCKED',
  'DRAW_COMMITTED',
  'DRAW_FINALIZED',
  'RACING',
  'WINNER_REVEALED',
  'PRIZE_PENDING',
  'COMPLETED',
] as const;

/**
 * QR-041: credit into `seasonId` (OPEN) the tickets of the previous locked
 * season that did NOT count in its draw because of the draw cap. What counted
 * is read from that draw's snapshot entries; without a snapshot, from the cap
 * of the rules in force when the season closed. Idempotent (`carry:<from>:<user>`).
 * A cancelled previous season carries nothing.
 */
export function carryOverInto(
  db: Db,
  seasonId: number,
  at: number,
): { fromSeasonId: number | null; viewers: number; tickets: number } {
  return db.transaction((tx) => {
    const t = tx as unknown as Db;
    const target = getSeason(t, seasonId);
    const prev = t
      .select()
      .from(giveawaySeasons)
      .where(
        and(
          sql`${giveawaySeasons.id} <> ${seasonId}`,
          sql`${giveawaySeasons.opensAt} < ${target.opensAt}`,
          inArray(giveawaySeasons.state, [...LOCKED_STATES]),
        ),
      )
      .orderBy(desc(giveawaySeasons.opensAt))
      .get();
    if (!prev) return { fromSeasonId: null, viewers: 0, tickets: 0 };
    const snap = t
      .select({ drawId: giveawaySnapshots.drawId })
      .from(giveawaySnapshots)
      .where(eq(giveawaySnapshots.seasonId, prev.id))
      .get();
    const counted = new Map<number, number>();
    if (snap) {
      for (const e of t
        .select({ userId: giveawaySnapshotEntries.userId, weight: giveawaySnapshotEntries.weight })
        .from(giveawaySnapshotEntries)
        .where(eq(giveawaySnapshotEntries.drawId, snap.drawId))
        .all()) {
        counted.set(e.userId, e.weight);
      }
    }
    const capConfig = getActiveConfig(t, prev.closesAt);
    let viewers = 0;
    let tickets = 0;
    for (const b of t
      .select({ userId: ticketBalances.userId, tickets: ticketBalances.tickets })
      .from(ticketBalances)
      .where(and(eq(ticketBalances.seasonId, prev.id), sql`${ticketBalances.tickets} > 0`))
      .all()) {
      const inDraw = snap ? (counted.get(b.userId) ?? 0) : drawTickets(capConfig, b.tickets);
      const surplus = b.tickets - inDraw;
      if (surplus <= 0) continue;
      const eventId = `carry:${prev.id}:${b.userId}`;
      if (ticketEventExists(t, [eventId])) continue;
      writeTickets(t, {
        eventId,
        userId: b.userId,
        seasonId,
        amount: surplus,
        source: 'carry_over',
        reference: `season:${prev.id}`,
        actor: 'system',
        at,
      });
      viewers++;
      tickets += surplus;
    }
    if (viewers > 0) {
      writeAudit(t, {
        action: 'season.carry_over',
        actor: 'system',
        targetType: 'season',
        targetId: String(seasonId),
        payload: { fromSeasonId: prev.id, viewers, tickets },
        at,
      });
    }
    return { fromSeasonId: prev.id, viewers, tickets };
  });
}

/** Open a season and, in the same transaction, carry over the previous season's surplus. */
export function openSeasonWithCarryOver(db: Db, seasonId: number, actor: string, at: number) {
  return db.transaction((tx) => {
    const t = tx as unknown as Db;
    const season = openSeason(t, seasonId, actor, at);
    const carried = carryOverInto(t, seasonId, at);
    return { season, carried };
  });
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
  input: Omit<AdminTicketInput, 'reason'> & { reference: string },
) {
  if (!Number.isSafeInteger(input.amount) || input.amount < 1 || input.amount > 1000) {
    throw new DomainError('INVALID_ARGUMENT', 'invalid community ticket reward');
  }
  return db.transaction((tx) => {
    const t = tx as unknown as Db;
    if (ticketEventExists(t, [input.eventId])) return { status: 'duplicate' as const };
    assertOpen(t, input.seasonId, input.at);
    assertEarningEnabled(t, 'tickets', input.at);
    const balance = writeTickets(t, { ...input, source: 'community_event' });
    return { status: 'applied' as const, ticketBalance: balance };
  });
}

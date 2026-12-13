import { and, eq, sql } from 'drizzle-orm';
import {
  DomainError,
  localMonthBounds,
  zonedTimeToUtc,
  type SeasonState,
} from '@quantum-race/shared';
import { type Db, giveawaySeasons, writeAudit, requireReason } from '@quantum-race/database';

/**
 * Allowed lifecycle transitions. Phase 1 implements the ticket-side states;
 * DRAW_* → COMPLETED are owned by the giveaway-engine (Phase 3) and are listed
 * here so the state machine is complete and testable.
 */
export const SEASON_TRANSITIONS: Record<SeasonState, readonly SeasonState[]> = {
  DRAFT: ['OPEN', 'CANCELLED'],
  OPEN: ['ENTRIES_LOCKED', 'CANCELLED'],
  ENTRIES_LOCKED: ['DRAW_COMMITTED', 'CANCELLED'],
  DRAW_COMMITTED: ['DRAW_FINALIZED', 'CANCELLED'],
  DRAW_FINALIZED: ['RACING'],
  RACING: ['WINNER_REVEALED'],
  WINNER_REVEALED: ['PRIZE_PENDING'],
  PRIZE_PENDING: ['COMPLETED'],
  COMPLETED: [],
  CANCELLED: [],
};

export function canTransition(from: SeasonState, to: SeasonState): boolean {
  return SEASON_TRANSITIONS[from].includes(to);
}

export interface CreateSeasonInput {
  name: string;
  opensAt: number;
  closesAt: number;
  drawAt: number;
  timezone: string;
  prizeSummary?: string;
  rulesText?: string;
  actor: string;
  at: number;
}

export function createSeason(db: Db, input: CreateSeasonInput) {
  if (!input.name.trim()) throw new DomainError('INVALID_ARGUMENT', 'season name required');
  if (!(input.closesAt > input.opensAt && input.drawAt >= input.closesAt)) {
    throw new DomainError('INVALID_ARGUMENT', 'season window must satisfy opens < closes <= draw');
  }
  return db.transaction((tx) => {
    const row = tx
      .insert(giveawaySeasons)
      .values({
        name: input.name.trim(),
        state: 'DRAFT',
        opensAt: input.opensAt,
        closesAt: input.closesAt,
        drawAt: input.drawAt,
        timezone: input.timezone,
        prizeSummary: input.prizeSummary ?? null,
        rulesText: input.rulesText ?? null,
        createdAt: input.at,
        updatedAt: input.at,
      })
      .returning()
      .get();
    writeAudit(tx as unknown as Db, {
      action: 'season.created',
      actor: input.actor,
      targetType: 'season',
      targetId: String(row.id),
      payload: { name: row.name, opensAt: row.opensAt, closesAt: row.closesAt, drawAt: row.drawAt },
      at: input.at,
    });
    return row;
  });
}

/**
 * Monthly season for the calendar month containing `reference` in `timezone`.
 * Closes at local midnight of the 1st of next month; draw defaults to that moment
 * plus `drawDelayHours` (the streamer can reschedule before locking).
 */
export function monthlySeasonWindow(reference: number, timezone: string, drawDelayHours = 20) {
  const m = localMonthBounds(reference, timezone);
  const nextYear = m.month === 12 ? m.year + 1 : m.year;
  const nextMonth = m.month === 12 ? 1 : m.month + 1;
  return {
    opensAt: m.start,
    closesAt: m.end,
    drawAt: zonedTimeToUtc(nextYear, nextMonth, 1, drawDelayHours, 0, timezone),
    year: m.year,
    month: m.month,
  };
}

export function getSeason(db: Db, seasonId: number) {
  const s = db.select().from(giveawaySeasons).where(eq(giveawaySeasons.id, seasonId)).get();
  if (!s) throw new DomainError('NOT_FOUND', `season ${seasonId} not found`);
  return s;
}

export function getOpenSeason(db: Db) {
  return db.select().from(giveawaySeasons).where(eq(giveawaySeasons.state, 'OPEN')).get() ?? null;
}

function transition(
  db: Db,
  seasonId: number,
  to: SeasonState,
  actor: string,
  at: number,
  extra: Record<string, unknown> = {},
) {
  return db.transaction((tx) => {
    const t = tx as unknown as Db;
    const s = getSeason(t, seasonId);
    const from = s.state as SeasonState;
    if (!canTransition(from, to)) {
      throw new DomainError('INVALID_STATE_TRANSITION', `cannot move season from ${from} to ${to}`);
    }
    const res = t
      .update(giveawaySeasons)
      .set({ state: to, updatedAt: at, ...(to === 'ENTRIES_LOCKED' ? { lockedAt: at } : {}) })
      .where(and(eq(giveawaySeasons.id, seasonId), eq(giveawaySeasons.state, from)))
      .run();
    if (res.changes !== 1)
      throw new DomainError('INVALID_STATE_TRANSITION', 'concurrent state change');
    writeAudit(t, {
      action: `season.${to.toLowerCase()}`,
      actor,
      targetType: 'season',
      targetId: String(seasonId),
      payload: { from, to, ...extra },
      at,
    });
    return getSeason(t, seasonId);
  });
}

/**
 * Review T1: seasons open in strict chronological order, never side by side.
 * Against every season that was ever opened (cancelled-after-opening
 * included), the season being opened must
 *  - open strictly LATER (no ties, no backdated opening);
 *  - not run alongside one still accepting entries (OPEN);
 *  - not overlap the entry window of a predecessor that was not cancelled
 *    (a cancelled one stopped taking entries when it was cancelled).
 * So "the immediate predecessor" used by the carry-over is always unique.
 */
export function assertChronologicalOpening(db: Db, seasonId: number): void {
  const s = getSeason(db, seasonId);
  const latest = db.get<{ id: number; state: string; opensAt: number; closesAt: number }>(
    sql`SELECT id, state, opens_at AS opensAt, closes_at AS closesAt FROM giveaway_seasons s
       WHERE s.id <> ${seasonId} AND s.state <> 'DRAFT' AND (s.state <> 'CANCELLED' OR EXISTS (
         SELECT 1 FROM audit_logs a WHERE a.action = 'season.open' AND a.target_type = 'season'
         AND a.target_id = CAST(s.id AS TEXT)))
       ORDER BY s.opens_at DESC, s.id DESC LIMIT 1`,
  );
  if (!latest) return;
  if (!(s.opensAt > latest.opensAt)) {
    throw new DomainError(
      'INVALID_STATE_TRANSITION',
      'seasons open in chronological order: this one would open at or before an earlier opened season',
    );
  }
  if (latest.state === 'OPEN') {
    throw new DomainError('INVALID_STATE_TRANSITION', 'another season is still accepting entries');
  }
  if (latest.state !== 'CANCELLED' && s.opensAt < latest.closesAt) {
    throw new DomainError(
      'INVALID_STATE_TRANSITION',
      'this season would overlap the entry window of the previous one',
    );
  }
}

export function openSeason(db: Db, seasonId: number, actor: string, at: number) {
  return db.transaction((tx) => {
    const t = tx as unknown as Db;
    assertChronologicalOpening(t, seasonId);
    return transition(t, seasonId, 'OPEN', actor, at);
  });
}

export interface TicketMismatch {
  userId: number;
  cached: string;
  ledger: string;
}

/**
 * Compare cached ticket balances with the append-only ticket ledger of a season,
 * using exact BigInt reads (QR-022/QR-024). Empty array = consistent.
 */
export function reconcileSeasonTickets(db: Db, seasonId: number): TicketMismatch[] {
  const rows = db.$client
    .prepare(
      `SELECT u.user_id AS userId,
              COALESCE((SELECT tickets FROM ticket_balances b WHERE b.user_id = u.user_id AND b.season_id = ?), 0) AS cached,
              COALESCE((SELECT SUM(amount) FROM ticket_transactions t WHERE t.user_id = u.user_id AND t.season_id = ?), 0) AS ledger
         FROM (SELECT user_id FROM ticket_transactions WHERE season_id = ?
               UNION SELECT user_id FROM ticket_balances WHERE season_id = ?) u`,
    )
    .safeIntegers(true)
    .all(seasonId, seasonId, seasonId, seasonId) as Array<{
    userId: bigint;
    cached: bigint;
    ledger: bigint;
  }>;
  return rows
    .filter((r) => r.cached !== r.ledger)
    .map((r) => ({
      userId: Number(r.userId),
      cached: r.cached.toString(),
      ledger: r.ledger.toString(),
    }));
}

/**
 * Lock entries. In the SAME transaction the cached balances are reconciled with the
 * ledger; any mismatch aborts the lock (fail closed). After this, NO ticket for the
 * season can be added, removed or modified (DB-enforced). The immutable draw snapshot
 * (QR-005) must be captured inside this same transaction.
 */
export function lockEntries(db: Db, seasonId: number, actor: string, at: number) {
  return db.transaction((tx) => {
    const t = tx as unknown as Db;
    // better-sqlite3 uses one connection: the raw client runs inside this transaction.
    const mismatches = reconcileSeasonTickets(db, seasonId);
    if (mismatches.length > 0) {
      throw new DomainError(
        'INTEGRITY_ERROR',
        'ticket balances do not match the ledger; lock refused',
        {
          mismatches: mismatches.slice(0, 20),
        },
      );
    }
    return transition(t, seasonId, 'ENTRIES_LOCKED', actor, at);
  });
}

export function cancelSeason(db: Db, seasonId: number, actor: string, reason: string, at: number) {
  return transition(db, seasonId, 'CANCELLED', actor, at, { reason: requireReason(reason) });
}

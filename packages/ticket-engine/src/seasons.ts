import { and, eq } from 'drizzle-orm';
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

export function openSeason(db: Db, seasonId: number, actor: string, at: number) {
  return transition(db, seasonId, 'OPEN', actor, at);
}

/** After this, NO ticket for the season can be added, removed or modified (DB-enforced). */
export function lockEntries(db: Db, seasonId: number, actor: string, at: number) {
  return transition(db, seasonId, 'ENTRIES_LOCKED', actor, at);
}

export function cancelSeason(db: Db, seasonId: number, actor: string, reason: string, at: number) {
  return transition(db, seasonId, 'CANCELLED', actor, at, { reason: requireReason(reason) });
}

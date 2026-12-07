/**
 * QR-009: what happens after an official result exists.
 *
 *   DRAW_FINALIZED ──first broadcast──► RACING
 *   RACING ──winner shown (race reveal, or owner confirms)──► WINNER_REVEALED ──► PRIZE_PENDING
 *   PRIZE_PENDING ──delivered | forfeited──► COMPLETED
 *
 * None of this can change the result: the winner is read from the stored,
 * immutable draw. Every step is idempotent (a crash and a retry, or a replayed
 * race, change nothing) and audited.
 */
import { eq } from 'drizzle-orm';
import { DomainError, type SeasonState } from '@quantum-race/shared';
import {
  type Db,
  giveawayCommitments,
  giveawaySeasons,
  prizeClaims,
  writeAudit,
} from '@quantum-race/database';
import { getSeason } from '@quantum-race/ticket-engine';
import { getOfficialResult } from './lifecycle.js';

/** Default time the winner has to claim the prize, from the reveal. */
export const PRIZE_CLAIM_DAYS = 14;

const AFTER_RACING: readonly string[] = ['WINNER_REVEALED', 'PRIZE_PENDING', 'COMPLETED'];

function advance(
  t: Db,
  seasonId: number,
  from: SeasonState,
  to: SeasonState,
  actor: string,
  at: number,
  payload: Record<string, unknown> = {},
): void {
  const res = t
    .update(giveawaySeasons)
    .set({ state: to, updatedAt: at })
    .where(eq(giveawaySeasons.id, seasonId))
    .run();
  if (res.changes !== 1) throw new DomainError('NOT_FOUND', 'season not found');
  writeAudit(t, {
    action: `season.${to.toLowerCase()}`,
    actor,
    targetType: 'season',
    targetId: String(seasonId),
    payload: { from, to, ...payload },
    at,
  });
}

function seasonOfDraw(t: Db, drawId: string): number | null {
  return (
    t
      .select({ seasonId: giveawayCommitments.seasonId })
      .from(giveawayCommitments)
      .where(eq(giveawayCommitments.drawId, drawId))
      .get()?.seasonId ?? null
  );
}

/** First broadcast of the official race: DRAW_FINALIZED → RACING (no-op otherwise). */
export function markRacing(db: Db, input: { drawId: string; actor: string; at: number }): boolean {
  return db.transaction((tx) => {
    const t = tx as unknown as Db;
    const seasonId = seasonOfDraw(t, input.drawId);
    if (seasonId === null) return false; // another database / unknown draw
    if (getSeason(t, seasonId).state !== 'DRAW_FINALIZED') return false;
    advance(t, seasonId, 'DRAW_FINALIZED', 'RACING', input.actor, input.at, {
      drawId: input.drawId,
    });
    return true;
  });
}

/**
 * The winner has been shown (race reveal event, or the owner confirms it after
 * a crash or without a race). Moves to PRIZE_PENDING and opens the prize claim
 * for the stored winner. Idempotent.
 */
export function revealWinner(
  db: Db,
  input: { drawId: string; actor: string; at: number; claimDays?: number },
): { changed: boolean; seasonId: number | null } {
  return db.transaction((tx) => {
    const t = tx as unknown as Db;
    const seasonId = seasonOfDraw(t, input.drawId);
    if (seasonId === null) return { changed: false, seasonId: null };
    const season = getSeason(t, seasonId);
    if (AFTER_RACING.includes(season.state)) return { changed: false, seasonId };
    const result = getOfficialResult(t, seasonId);
    if (!result || result.drawId !== input.drawId) {
      throw new DomainError('RACE_NOT_READY', 'no finalized draw for this race');
    }
    if (season.state === 'DRAW_FINALIZED') {
      advance(t, seasonId, 'DRAW_FINALIZED', 'RACING', input.actor, input.at, {
        drawId: input.drawId,
      });
    } else if (season.state !== 'RACING') {
      throw new DomainError('INVALID_STATE_TRANSITION', `season is ${season.state}`);
    }
    advance(t, seasonId, 'RACING', 'WINNER_REVEALED', input.actor, input.at, {
      drawId: input.drawId,
      winnerName: result.winnerName,
    });
    const days = input.claimDays ?? PRIZE_CLAIM_DAYS;
    if (!Number.isSafeInteger(days) || days < 1 || days > 365) {
      throw new DomainError('INVALID_ARGUMENT', 'invalid claim period');
    }
    t.insert(prizeClaims)
      .values({
        seasonId,
        drawId: input.drawId,
        winnerUserId: result.winnerUserId,
        prize: season.prizeSummary,
        status: 'pending',
        claimDeadlineAt: input.at + days * 86_400_000,
        createdAt: input.at,
        updatedAt: input.at,
      })
      .run();
    advance(t, seasonId, 'WINNER_REVEALED', 'PRIZE_PENDING', input.actor, input.at, {
      drawId: input.drawId,
    });
    return { changed: true, seasonId };
  });
}

export type PrizeAction = 'contacted' | 'delivered' | 'forfeited';

/**
 * Owner records the delivery. `delivered` or `forfeited` closes the season
 * (PRIZE_PENDING → COMPLETED). A forfeited prize is NOT redrawn (ADR-0005 v1:
 * no rerolls); what happens to it is the owner's published rules' business.
 * The note is private; never put redemption codes in it.
 */
export function updatePrizeClaim(
  db: Db,
  input: { seasonId: number; action: PrizeAction; note: string; actor: string; at: number },
) {
  const note = input.note.trim();
  if (note.length > 500) throw new DomainError('INVALID_ARGUMENT', 'note too long');
  if (input.action === 'forfeited' && note.length < 3) {
    throw new DomainError('AUDIT_REASON_REQUIRED', 'a reason is required to forfeit a prize');
  }
  return db.transaction((tx) => {
    const t = tx as unknown as Db;
    const claim = getPrizeClaim(t, input.seasonId);
    if (!claim) throw new DomainError('INVALID_STATE_TRANSITION', 'no prize claim yet');
    if (claim.status === input.action) return claim; // idempotent retry
    if (claim.status === 'delivered' || claim.status === 'forfeited') {
      throw new DomainError('INVALID_STATE_TRANSITION', `prize already ${claim.status}`);
    }
    if (input.action === 'contacted' && claim.status !== 'pending') {
      throw new DomainError('INVALID_STATE_TRANSITION', 'already contacted');
    }
    const closes = input.action !== 'contacted';
    t.update(prizeClaims)
      .set({
        status: input.action,
        contactedAt: input.action === 'contacted' ? input.at : claim.contactedAt,
        closedAt: closes ? input.at : null,
        note: note.length > 0 ? note : claim.note,
        updatedAt: input.at,
      })
      .where(eq(prizeClaims.id, claim.id))
      .run();
    writeAudit(t, {
      action: `prize.${input.action}`,
      actor: input.actor,
      targetType: 'season',
      targetId: String(input.seasonId),
      // The private note stays out of the audit payload's public parts.
      payload: { drawId: claim.drawId, from: claim.status, to: input.action },
      at: input.at,
    });
    if (closes) {
      advance(t, input.seasonId, 'PRIZE_PENDING', 'COMPLETED', input.actor, input.at, {
        drawId: claim.drawId,
        prize: input.action,
      });
    }
    return getPrizeClaim(t, input.seasonId)!;
  });
}

export function getPrizeClaim(db: Db, seasonId: number) {
  return db.select().from(prizeClaims).where(eq(prizeClaims.seasonId, seasonId)).get() ?? null;
}

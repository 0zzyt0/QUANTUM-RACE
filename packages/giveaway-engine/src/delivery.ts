/**
 * QR-009: what happens after an official result exists.
 *
 *   DRAW_FINALIZED ──first broadcast──► RACING
 *   RACING ──winner shown (race reveal, or owner confirms)──► WINNER_REVEALED ──► PRIZE_PENDING
 *   PRIZE_PENDING ──delivered──► COMPLETED
 *   PRIZE_PENDING ──nobody in the chain claims──► (stays; a new draw is due, ADR-0016)
 *
 * Owner decision 2026-12-07 (ADR-0016): the prize passes winner → reserve 2 →
 * reserve 3 (QR-ALT-V1 picks from the same draw), within 7 days in total.
 *
 * None of this can change the result: the winner is read from the stored,
 * immutable draw. Every step is idempotent (a crash and a retry, or a replayed
 * race, change nothing) and audited.
 */
import { and, eq } from 'drizzle-orm';
import { DomainError, type SeasonState } from '@quantum-race/shared';
import {
  type Db,
  giveawayCommitments,
  giveawayDraws,
  giveawaySeasons,
  giveawaySnapshotEntries,
  prizeClaims,
  writeAudit,
} from '@quantum-race/database';
import { getSeason } from '@quantum-race/ticket-engine';
import {
  PRIZE_CLAIM_DAYS_TOTAL,
  committedRules,
  getCommitment,
  getOfficialResult,
} from './lifecycle.js';
import { alternatesFromEnvelope } from './envelope.js';

/** Days to claim, in total for the whole chain, when the manifest says nothing. */
export const PRIZE_CLAIM_DAYS = PRIZE_CLAIM_DAYS_TOTAL;

export interface ClaimCandidate {
  rank: number;
  userId: number;
  name: string;
}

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
    // The chain and the period are the ones published before the draw.
    const c = getCommitment(t, seasonId)!;
    const rules = committedRules(c.manifestJson);
    const reserves = rules?.version === '2' ? Number(rules.alternates) : 0;
    const days = input.claimDays ?? (rules?.claimDays ? Number(rules.claimDays) : PRIZE_CLAIM_DAYS);
    if (!Number.isSafeInteger(days) || days < 1 || days > 365) {
      throw new DomainError('INVALID_ARGUMENT', 'invalid claim period');
    }
    const userOf = (name: string): number => {
      const row = t
        .select({ userId: giveawaySnapshotEntries.userId })
        .from(giveawaySnapshotEntries)
        .where(
          and(
            eq(giveawaySnapshotEntries.drawId, input.drawId),
            eq(giveawaySnapshotEntries.name, name),
          ),
        )
        .get();
      if (!row) throw new DomainError('INTEGRITY_ERROR', `${name} is not in the snapshot`);
      return row.userId;
    };
    const candidates: ClaimCandidate[] = [
      { rank: 1, userId: result.winnerUserId, name: result.winnerName },
      ...alternatesFromEnvelope(result.envelope, reserves).map((a) => ({
        rank: a.rank,
        userId: userOf(a.name),
        name: a.name,
      })),
    ];
    advance(t, seasonId, 'RACING', 'WINNER_REVEALED', input.actor, input.at, {
      drawId: input.drawId,
      winnerName: result.winnerName,
      reserves: candidates.slice(1).map((x) => x.name),
    });
    t.insert(prizeClaims)
      .values({
        seasonId,
        drawId: input.drawId,
        winnerUserId: result.winnerUserId,
        prize: season.prizeSummary,
        status: 'pending',
        candidatesJson: JSON.stringify(candidates),
        currentRank: 1,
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

export type PrizeAction = 'contacted' | 'delivered' | 'declined';

/**
 * Owner records the delivery for the CURRENT candidate of the chain.
 * - `contacted`: the current candidate was contacted.
 * - `delivered`: the current candidate received the prize → COMPLETED.
 * - `declined`: the current candidate did not claim (or the time ran out);
 *   the prize passes to the next reserve, or — after the last one — the claim
 *   is `forfeited` and a new draw is due (ADR-0016). A reason is required.
 * The note is private; never put redemption codes in it.
 */
export function updatePrizeClaim(
  db: Db,
  input: { seasonId: number; action: PrizeAction; note: string; actor: string; at: number },
) {
  const note = input.note.trim();
  if (note.length > 500) throw new DomainError('INVALID_ARGUMENT', 'note too long');
  if (input.action === 'declined' && note.length < 3) {
    throw new DomainError('AUDIT_REASON_REQUIRED', 'a reason is required to pass the prize on');
  }
  return db.transaction((tx) => {
    const t = tx as unknown as Db;
    const claim = getPrizeClaim(t, input.seasonId);
    if (!claim) throw new DomainError('INVALID_STATE_TRANSITION', 'no prize claim yet');
    if (claim.status === 'delivered' || claim.status === 'forfeited') {
      if (claim.status === input.action) return claim; // idempotent retry
      throw new DomainError('INVALID_STATE_TRANSITION', `prize already ${claim.status}`);
    }
    if (input.action === 'contacted' && claim.status !== 'pending') {
      throw new DomainError('INVALID_STATE_TRANSITION', 'already contacted');
    }
    const current = claim.candidates[claim.currentRank - 1]!;
    const last = claim.currentRank >= claim.candidates.length;
    const set =
      input.action === 'contacted'
        ? { status: 'contacted', contactedAt: input.at }
        : input.action === 'delivered'
          ? { status: 'delivered', closedAt: input.at }
          : last
            ? { status: 'forfeited', closedAt: input.at }
            : { status: 'pending', currentRank: claim.currentRank + 1, contactedAt: null };
    t.update(prizeClaims)
      .set({ ...set, note: note.length > 0 ? note : claim.note, updatedAt: input.at })
      .where(eq(prizeClaims.id, claim.id))
      .run();
    writeAudit(t, {
      action:
        input.action === 'declined'
          ? last
            ? 'prize.unclaimed'
            : 'prize.passed_on'
          : `prize.${input.action}`,
      actor: input.actor,
      targetType: 'season',
      targetId: String(input.seasonId),
      // The private note stays out of the audit payload.
      payload: {
        drawId: claim.drawId,
        rank: current.rank,
        name: current.name,
        ...(input.action === 'declined' && !last ? { nextRank: claim.currentRank + 1 } : {}),
      },
      at: input.at,
    });
    if (input.action === 'delivered') {
      advance(t, input.seasonId, 'PRIZE_PENDING', 'COMPLETED', input.actor, input.at, {
        drawId: claim.drawId,
        deliveredTo: current.name,
        rank: current.rank,
      });
    }
    return getPrizeClaim(t, input.seasonId)!;
  });
}

export function getPrizeClaim(db: Db, seasonId: number) {
  const row = db.select().from(prizeClaims).where(eq(prizeClaims.seasonId, seasonId)).get();
  if (!row) return null;
  let candidates = JSON.parse(row.candidatesJson) as ClaimCandidate[];
  if (candidates.length === 0) {
    // A claim opened before migration 0009 has no chain: the winner only.
    const d = db
      .select({ name: giveawayDraws.winnerName })
      .from(giveawayDraws)
      .where(eq(giveawayDraws.drawId, row.drawId))
      .get();
    candidates = [{ rank: 1, userId: row.winnerUserId, name: d?.name ?? '' }];
  }
  return { ...row, candidates };
}

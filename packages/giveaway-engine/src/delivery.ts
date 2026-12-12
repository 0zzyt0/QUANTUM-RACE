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
import { createHash } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { DomainError, type SeasonState } from '@quantum-race/shared';
import {
  type Db,
  canonicalJson,
  giveawayCommitments,
  giveawayDraws,
  giveawaySeasons,
  giveawaySnapshotEntries,
  prizeClaims,
  prizeContacts,
  prizeOperations,
  writeAudit,
} from '@quantum-race/database';
import { getSeason } from '@quantum-race/ticket-engine';
import {
  PRIZE_CLAIM_DAYS_TOTAL,
  committedRules,
  usesWalletRules,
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
 * The prize chain a finalized draw implies: its winner, then the QR-ALT-V1
 * reserves recomputed from the stored envelope, each bound to the snapshot.
 */
function expectedCandidates(
  t: Db,
  drawId: string,
  result: NonNullable<ReturnType<typeof getOfficialResult>>,
  reserves: number,
): ClaimCandidate[] {
  const userOf = (name: string): number => {
    const row = t
      .select({ userId: giveawaySnapshotEntries.userId })
      .from(giveawaySnapshotEntries)
      .where(
        and(eq(giveawaySnapshotEntries.drawId, drawId), eq(giveawaySnapshotEntries.name, name)),
      )
      .get();
    if (!row) throw new DomainError('INTEGRITY_ERROR', `${name} is not in the snapshot`);
    return row.userId;
  };
  return [
    { rank: 1, userId: result.winnerUserId, name: result.winnerName },
    ...alternatesFromEnvelope(result.envelope, reserves).map((a) => ({
      rank: a.rank,
      userId: userOf(a.name),
      name: a.name,
    })),
  ];
}

/**
 * Review K2 (QR-050): the stored chain must be exactly the one the draw
 * implies — same people, same order, nobody added or swapped. Legacy claims
 * opened before the chain existed (empty list) keep the winner only.
 */
function assertChainMatchesDraw(
  t: Db,
  claim: { seasonId: number; drawId: string; candidatesJson: string },
): void {
  const stored = JSON.parse(claim.candidatesJson) as ClaimCandidate[];
  const result = getOfficialResult(t, claim.seasonId);
  const c = getCommitment(t, claim.seasonId);
  if (!result || !c || result.drawId !== claim.drawId) {
    throw new DomainError('INTEGRITY_ERROR', 'the prize chain has no finalized draw');
  }
  const rules = committedRules(c.manifestJson);
  const reserves = rules && rules.version !== '1' ? Number(rules.alternates) : 0;
  // Review QR-050 (A4 residual): an empty chain is accepted only for a genuine
  // legacy claim — one whose committed rules published no reserves (claims
  // opened before the chain existed). Any other empty chain fails closed.
  if (stored.length === 0) {
    if (reserves === 0) return;
    throw new DomainError('INTEGRITY_ERROR', 'the prize chain is missing');
  }
  const expected = expectedCandidates(t, claim.drawId, result, reserves);
  const same =
    stored.length === expected.length &&
    stored.every(
      (x, i) =>
        x.rank === expected[i]!.rank &&
        x.userId === expected[i]!.userId &&
        x.name === expected[i]!.name,
    );
  if (!same) {
    throw new DomainError('INTEGRITY_ERROR', 'the prize chain does not match the official draw');
  }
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
    const reserves = rules && rules.version !== '1' ? Number(rules.alternates) : 0;
    // Review A3: the published period governs; an override only for draws
    // committed without published claim rules (legacy).
    const days = rules?.claimDays ? Number(rules.claimDays) : (input.claimDays ?? PRIZE_CLAIM_DAYS);
    if (!Number.isSafeInteger(days) || days < 1 || days > 365) {
      throw new DomainError('INVALID_ARGUMENT', 'invalid claim period');
    }
    const candidates = expectedCandidates(t, input.drawId, result, reserves);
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
        turnStartedAt: input.at,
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

/**
 * Rules v3 cap each turn at the shared deadline. Rules v4 and both wallet
 * versions preserve each person's full turn. Earlier draws use one deadline.
 */
export function turnDeadlineOf(
  db: Db,
  claim: {
    seasonId: number;
    currentRank: number;
    claimDeadlineAt: number;
    createdAt: number;
    turnStartedAt: number | null;
  },
): { at: number; perPerson: boolean } {
  const c = getCommitment(db, claim.seasonId);
  const rules = c ? committedRules(c.manifestJson) : null;
  if (
    !rules?.candidateDays ||
    (rules.version !== '3' && rules.version !== '4' && !usesWalletRules(rules))
  ) {
    return { at: claim.claimDeadlineAt, perPerson: false };
  }
  const days = Number(rules.candidateDays.split(',')[claim.currentRank - 1] ?? '0');
  const start = claim.turnStartedAt ?? claim.createdAt;
  const end = start + days * 86_400_000;
  // v3 (as published then) capped every window at the total period; v4
  // (owner 2026-12-08) keeps each person's full window.
  return {
    at: rules.version === '3' ? Math.min(end, claim.claimDeadlineAt) : end,
    perPerson: true,
  };
}

export type PrizeAction = 'contacted' | 'claimed' | 'delivered' | 'declined';
export type ContactMedium = 'twitch_whisper' | 'discord' | 'email' | 'other';
/** Public category of why the prize passed on (the private note stays private). */
export type DeclineReason = 'refused' | 'ineligible' | 'no_response' | 'expired';

const MEDIA: readonly string[] = ['twitch_whisper', 'discord', 'email', 'other'];
const REASONS: readonly string[] = ['refused', 'ineligible', 'no_response', 'expired'];

/**
 * Owner records the delivery for the CURRENT candidate of the chain.
 * - `contacted` (medium required): appended to `prize_contacts` with date/time.
 * - `delivered`: the current candidate received the prize → COMPLETED.
 * - `declined` (reason required): refused, ineligible, no answer, or `expired`
 *   — the last one only after the published deadline (review R1). The prize
 *   passes to the next candidate, or after the last one the claim is
 *   `forfeited` (a new draw is due, ADR-0016). Nothing happens automatically.
 * The note is private; never put redemption codes in it.
 */
export function updatePrizeClaim(
  db: Db,
  input: {
    seasonId: number;
    action: PrizeAction;
    note: string;
    medium?: ContactMedium;
    reason?: DeclineReason;
    /**
     * QR-052 (owner 2026-12-08): for `claimed` only — when the person actually
     * answered, if the owner records it later. Must fall inside that person's
     * window and not after the recording time; a note saying how they answered
     * is required. Both times are kept (claim time + recording time in the audit).
     */
    respondedAt?: number;
    /**
     * Review A1: what the owner saw when confirming — the draw, whose turn it
     * was and the claim revision. Anything else changed meanwhile → refused.
     */
    expect: { drawId: string; rank: number; revision: number };
    /** Review A1: one id per owner action; a retry with it changes nothing. */
    opId: string;
    actor: string;
    at: number;
  },
) {
  if (!/^[A-Za-z0-9-]{16,64}$/.test(input.opId)) {
    throw new DomainError('INVALID_ARGUMENT', 'invalid operation id');
  }
  const note = input.note.trim();
  if (note.length > 500) throw new DomainError('INVALID_ARGUMENT', 'note too long');
  if (input.action === 'contacted' && !MEDIA.includes(input.medium ?? '')) {
    throw new DomainError('INVALID_ARGUMENT', 'say how the candidate was contacted');
  }
  if (input.action === 'declined' && !REASONS.includes(input.reason ?? '')) {
    throw new DomainError('AUDIT_REASON_REQUIRED', 'a reason is required to pass the prize on');
  }
  if (input.respondedAt !== undefined) {
    if (input.action !== 'claimed') {
      throw new DomainError('INVALID_ARGUMENT', 'an answer time only goes with «Ha reclamado»');
    }
    if (!Number.isSafeInteger(input.respondedAt) || input.respondedAt > input.at) {
      throw new DomainError('INVALID_ARGUMENT', 'the answer time cannot be in the future');
    }
    if (note.length < 3) {
      throw new DomainError(
        'AUDIT_REASON_REQUIRED',
        'say how and where the person answered (note) when recording it later',
      );
    }
  }
  return db.transaction((tx) => {
    const t = tx as unknown as Db;
    const claim = getPrizeClaim(t, input.seasonId);
    if (!claim) throw new DomainError('INVALID_STATE_TRANSITION', 'no prize claim yet');
    const { replayed, intent } = checkPrizeOperation(t, claim, input);
    if (replayed) return claim;
    if (claim.status === 'delivered' || claim.status === 'forfeited') {
      throw new DomainError('INVALID_STATE_TRANSITION', `prize already ${claim.status}`);
    }
    // Stale command (another action happened since the owner looked): refused.
    if (
      input.expect.drawId !== claim.drawId ||
      input.expect.rank !== claim.currentRank ||
      input.expect.revision !== claim.revision
    ) {
      throw new DomainError(
        'INVALID_STATE_TRANSITION',
        'the prize changed meanwhile: reload and confirm again',
      );
    }
    if (getSeason(t, input.seasonId).state !== 'PRIZE_PENDING') {
      throw new DomainError('INVALID_STATE_TRANSITION', 'the season is not waiting for a prize');
    }
    assertChainMatchesDraw(t, claim);
    // Review A2: with per-person windows (rules v3), "no answer" and "period
    // ended" only once the CURRENT person's window is over; refusal and
    // ineligibility can be recorded at any time.
    const turnEnd = turnDeadlineOf(t, claim);
    if (!Number.isSafeInteger(input.at) || input.at < claim.updatedAt) {
      // Clock rollback guard: never act "before" the last recorded change.
      throw new DomainError('INVALID_ARGUMENT', 'the clock is behind the last prize change');
    }
    const timeBased = input.reason === 'expired' || input.reason === 'no_response';
    // QR-048: an accepted prize is never passed on for lack of an answer or of
    // time (only if the person refuses or turns out not to be eligible).
    if (claim.status === 'claimed' && input.action === 'declined' && timeBased) {
      throw new DomainError(
        'INVALID_STATE_TRANSITION',
        'this person already claimed the prize: deliver it, or record a refusal or ineligibility',
      );
    }
    if (
      claim.status === 'claimed' &&
      (input.action === 'claimed' || input.action === 'contacted')
    ) {
      throw new DomainError('INVALID_STATE_TRANSITION', 'the prize is already claimed');
    }
    // QR-052: the claim counts at the moment the person answered — now, or the
    // stated earlier answer time — which must be inside their own turn.
    const claimAt = input.respondedAt ?? input.at;
    if (input.action === 'claimed' && claimAt > turnEnd.at) {
      throw new DomainError(
        'INVALID_STATE_TRANSITION',
        input.respondedAt === undefined
          ? "this person's window has ended: if they answered in time, record when they answered"
          : 'that answer time is after their deadline',
      );
    }
    if (input.action === 'claimed' && claimAt < (claim.turnStartedAt ?? claim.createdAt)) {
      throw new DomainError('INVALID_ARGUMENT', 'that answer time is before their turn started');
    }
    if (
      input.action === 'declined' &&
      ((turnEnd.perPerson && timeBased) || input.reason === 'expired') &&
      input.at <= turnEnd.at
    ) {
      throw new DomainError(
        'INVALID_STATE_TRANSITION',
        'this person still has time to answer: wait for their deadline or use another reason',
      );
    }
    const current = claim.candidates[claim.currentRank - 1]!;
    const last = claim.currentRank >= claim.candidates.length;
    if (input.action === 'contacted') {
      t.insert(prizeContacts)
        .values({
          claimId: claim.id,
          rank: claim.currentRank,
          medium: input.medium!,
          contactedAt: input.at,
          createdAt: input.at,
        })
        .run();
    }
    const set =
      input.action === 'contacted'
        ? { status: 'contacted', contactedAt: input.at }
        : input.action === 'claimed'
          ? { status: 'claimed', claimedAt: claimAt }
          : input.action === 'delivered'
            ? { status: 'delivered', closedAt: input.at }
            : last
              ? { status: 'forfeited', closedAt: input.at }
              : {
                  status: 'pending',
                  currentRank: claim.currentRank + 1,
                  contactedAt: null,
                  claimedAt: null,
                  turnStartedAt: input.at,
                };
    const res = t
      .update(prizeClaims)
      .set({
        ...set,
        note: note.length > 0 ? note : claim.note,
        updatedAt: input.at,
        revision: claim.revision + 1,
      })
      .where(and(eq(prizeClaims.id, claim.id), eq(prizeClaims.revision, claim.revision)))
      .run();
    if (res.changes !== 1) {
      throw new DomainError('INVALID_STATE_TRANSITION', 'the prize changed meanwhile');
    }
    t.insert(prizeOperations)
      .values({
        opId: input.opId,
        claimId: claim.id,
        action: input.action,
        rank: claim.currentRank,
        revisionAfter: claim.revision + 1,
        at: input.at,
        intentSha256: intent,
      })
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
      // Public categories only: the private note stays out of the audit payload.
      payload: {
        drawId: claim.drawId,
        rank: current.rank,
        name: current.name,
        ...(input.action === 'contacted' ? { medium: input.medium } : {}),
        // QR-052: a timely answer recorded later keeps both times.
        ...(input.action === 'claimed'
          ? { respondedAt: claimAt, recordedAt: input.at, late: claimAt !== input.at }
          : {}),
        ...(input.action === 'declined' ? { reason: input.reason } : {}),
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

/** Every recorded contact of a claim, oldest first (private). */
export function getPrizeContacts(db: Db, claimId: number) {
  return db
    .select()
    .from(prizeContacts)
    .where(eq(prizeContacts.claimId, claimId))
    .orderBy(prizeContacts.id)
    .all();
}

type PrizeIntent = Omit<Parameters<typeof updatePrizeClaim>[1], 'actor' | 'at'>;

/** Read-only check before a native dialog. A retry must never prompt for the next person. */
export function prizeAlreadyRecorded(db: Db, input: PrizeIntent) {
  const claim = getPrizeClaim(db, input.seasonId);
  return !!claim && checkPrizeOperation(db, claim, input).replayed;
}

function checkPrizeOperation(t: Db, claim: { id: number }, input: PrizeIntent) {
  // Idempotent retry of the SAME owner action (same id AND same payload):
  // nothing more happens. A changed payload under a used id is refused.
  const intent = createHash('sha256')
    .update(
      canonicalJson({
        claimId: String(claim.id),
        action: input.action,
        reason: input.reason ?? null,
        medium: input.medium ?? null,
        note: input.note.trim(),
        // Only present for a late record, so older operation digests stay valid.
        ...(input.respondedAt !== undefined ? { respondedAt: String(input.respondedAt) } : {}),
        expect: {
          drawId: input.expect.drawId,
          rank: String(input.expect.rank),
          revision: String(input.expect.revision),
        },
      }),
    )
    .digest('hex');
  const done = t.select().from(prizeOperations).where(eq(prizeOperations.opId, input.opId)).get();
  if (done) {
    if (done.claimId !== claim.id || done.action !== input.action || done.intentSha256 !== intent) {
      // Review J3: an operation recorded before 0013 has no payload digest:
      // a replay is ambiguous, so it is refused too (never re-applied).
      throw new DomainError(
        'DUPLICATE_EVENT',
        done.intentSha256 === null
          ? 'this operation id predates payload checks: reload and act again'
          : 'this operation id was used for another action',
      );
    }
    return { replayed: true, intent };
  }
  return { replayed: false, intent };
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

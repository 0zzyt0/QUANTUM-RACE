import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { asc, isNull } from 'drizzle-orm';
import {
  type Db,
  assertDemo,
  assertEarningEnabled,
  isEarningBlocked,
  getActiveConfig,
  getEarningControls,
  getEnvironment,
  walletEnabled,
  getSetting,
  setSetting,
  writeAudit,
  users,
} from '@quantum-race/database';
import { recordQp } from '@quantum-race/quantum-economy';
import { awardCommunityTickets, getOpenSeason } from '@quantum-race/ticket-engine';
import { DomainError } from '@quantum-race/shared';
import type { CoinDto } from '../shared/ipc.js';
import { COIN_RESULT_MS, COIN_SPIN_MS, type CoinRoundInput } from '@quantum-race/overlay-server';

const KEY = 'coin_round_v1';
const side = z.enum(['heads', 'tails']);
const roundSchema = z.object({
  id: z.string().uuid(),
  state: z.enum(['open', 'settled', 'cancelled']),
  kind: z.enum(['qp', 'tickets']),
  amount: z.number().int().min(1).max(1000),
  seasonId: z.number().int().positive().nullable(),
  walletReward: z.boolean().optional(),
  /** When voting opened (review V1). Absent in rounds stored by older builds. */
  opensAt: z.number().int().positive().optional(),
  closesAt: z.number().int().positive(),
  votes: z.record(z.string().regex(/^[1-9][0-9]*$/), side),
  winner: side.nullable(),
  awarded: z.number().int().nonnegative(),
  /** QR-042: when and why it ended (absent in rounds stored by older builds). */
  endedAt: z.number().int().positive().optional(),
  endReason: z.enum(['owner', 'paused', 'payout_failed']).optional(),
});
type Round = z.infer<typeof roundSchema>;

function read(db: Db): Round | null {
  const value = getSetting<unknown>(db, KEY);
  return value === undefined ? null : roundSchema.parse(value);
}

function view(round: Round | null): CoinDto | null {
  if (!round) return null;
  const votes = Object.values(round.votes);
  const heads = votes.filter((v) => v === 'heads').length;
  return {
    id: round.id,
    state: round.state,
    kind: round.kind,
    amount: round.amount,
    closesAt: round.closesAt,
    heads,
    tails: votes.length - heads,
    winner: round.winner,
    awarded: round.awarded,
  };
}

export function coinInfo(db: Db): CoinDto | null {
  return view(read(db));
}

/**
 * QR-042: sanitized round for the OBS coin overlay — counts only, never who
 * voted. The overlay derives its whole timeline from these stored values.
 */
export function coinOverlayInput(db: Db): CoinRoundInput | null {
  const round = read(db);
  const v = view(round);
  if (!round || !v) return null;
  return {
    id: round.id,
    mode: getEnvironment(db),
    state: round.state,
    kind: round.kind,
    amount: round.amount,
    closesAt: round.closesAt,
    endedAt: round.endedAt,
    endReason: round.endReason,
    heads: v.heads,
    tails: v.tails,
    winner: round.winner,
    awarded: round.awarded,
  };
}

export function openCoin(
  db: Db,
  kind: 'qp' | 'tickets',
  amount: number,
  seconds: number,
  at: number,
): CoinDto {
  // QR-051 review C2: whole milliseconds at the domain boundary (the app's
  // monotonic clock can be fractional).
  at = Math.trunc(at);
  // Real rounds are allowed since QR-012: votes then come only from verified
  // Twitch chatters (voteCoin), never from the renderer.
  if (!Number.isSafeInteger(seconds) || seconds < 10 || seconds > 180) {
    throw new DomainError('INVALID_ARGUMENT', 'invalid voting duration');
  }
  return db.transaction((tx) => {
    const t = tx as unknown as Db;
    const prev = read(t);
    if (prev?.state === 'open') throw new DomainError('INVALID_ARGUMENT', 'round already open');
    // Review O3: no new round while the previous one is still on the OBS
    // timeline (spin + result), so its presentation and its delayed chat
    // announcement are never pre-empted by another round.
    const onScreen =
      prev?.state === 'settled' && prev.winner ? COIN_SPIN_MS + COIN_RESULT_MS : COIN_RESULT_MS;
    if (prev?.endedAt !== undefined && at < prev.endedAt + onScreen) {
      throw new DomainError('COIN_PRESENTING', 'previous coin presentation still on screen');
    }
    assertEarningEnabled(t, kind);
    const walletReward = kind === 'tickets' && walletEnabled(t);
    const season = kind === 'tickets' && !walletReward ? getOpenSeason(t) : null;
    const closesAt = at + seconds * 1000;
    if (
      kind === 'tickets' &&
      !walletReward &&
      (!season || at < season.opensAt || closesAt >= season.closesAt)
    ) {
      throw new DomainError('SEASON_NOT_OPEN', 'ticket round requires an open season');
    }
    const round = roundSchema.parse({
      id: randomUUID(),
      state: 'open',
      kind,
      amount,
      seasonId: season?.id ?? null,
      walletReward,
      opensAt: Math.trunc(at),
      closesAt,
      votes: {},
      winner: null,
      awarded: 0,
    });
    setSetting(t, KEY, round, at);
    writeAudit(t, {
      action: 'coin.opened',
      actor: 'owner',
      targetType: 'coin',
      targetId: round.id,
      payload: { kind, amount, closesAt, seasonId: round.seasonId, walletReward },
      at,
    });
    return view(round)!;
  });
}

/** Demo only: add distinct existing viewers, never fabricate production votes. */
export function demoCoinVotes(db: Db, roundId: string, heads: number, tails: number, at: number) {
  at = Math.trunc(at); // QR-051 review C2
  assertDemo(db);
  return db.transaction((tx) => {
    const t = tx as unknown as Db;
    const round = read(t);
    if (!round || round.id !== roundId || round.state !== 'open' || at >= round.closesAt) {
      throw new DomainError('INVALID_ARGUMENT', 'voting closed');
    }
    if (!Number.isSafeInteger(heads) || !Number.isSafeInteger(tails) || heads < 0 || tails < 0) {
      throw new DomainError('INVALID_ARGUMENT', 'invalid vote counts');
    }
    const ids = t
      .select({ id: users.id })
      .from(users)
      .where(isNull(users.anonymizedAt))
      .orderBy(asc(users.id))
      .limit(10000)
      .all()
      .filter((r) => !Object.hasOwn(round.votes, String(r.id)));
    const n = heads + tails;
    if (n > ids.length || Object.keys(round.votes).length + n > 10000) {
      throw new DomainError('INVALID_ARGUMENT', 'not enough distinct demo viewers');
    }
    for (let i = 0; i < n; i++) round.votes[String(ids[i]!.id)] = i < heads ? 'heads' : 'tails';
    setSetting(t, KEY, round, at);
    return view(round)!;
  });
}

export function cancelCoin(
  db: Db,
  id: string,
  at: number,
  reason: 'owner' | 'paused' | 'payout_failed' = 'owner',
): CoinDto {
  at = Math.trunc(at); // QR-051 review C2
  return db.transaction((tx) => {
    const t = tx as unknown as Db;
    const round = read(t);
    if (!round || round.id !== id || round.state !== 'open') {
      throw new DomainError('INVALID_ARGUMENT', 'round not open');
    }
    round.state = 'cancelled';
    round.endedAt = Math.trunc(at);
    round.endReason = reason;
    setSetting(t, KEY, round, at);
    writeAudit(t, {
      action: 'coin.cancelled',
      actor: reason === 'owner' ? 'owner' : 'system',
      targetType: 'coin',
      targetId: id,
      payload: { reason },
      at,
    });
    return view(round)!;
  });
}

/** Majority is determined before the animation; all credits commit atomically. */
export function settleCoin(db: Db, id: string, at: number): CoinDto {
  at = Math.trunc(at); // QR-051 review C2
  return db.transaction((tx) => {
    const t = tx as unknown as Db;
    const round = read(t);
    if (!round || round.id !== id) throw new DomainError('INVALID_ARGUMENT', 'unknown round');
    if (round.state !== 'open') return view(round)!;
    if (at < round.closesAt) throw new DomainError('INVALID_ARGUMENT', 'voting still open');
    const counts = view(round)!;
    const winner =
      counts.heads === counts.tails ? null : counts.heads > counts.tails ? 'heads' : 'tails';
    if (!getEarningControls(t)[round.kind]) return cancelCoin(t, id, at, 'paused');
    // QR-051 (T3 + ledger cutoff): credits carry the event time of the votes —
    // the moment voting closed — and the rules in force then, not the time the
    // settlement happened to run (a later tick, or after a restart).
    const creditAt = round.closesAt;
    const config = getActiveConfig(t, creditAt);
    if (winner) {
      for (const [user, vote] of Object.entries(round.votes)) {
        if (vote !== winner) continue;
        const userId = Number(user);
        if (!Number.isSafeInteger(userId))
          throw new DomainError('INTEGRITY_ERROR', 'invalid voter');
        if (isEarningBlocked(t, userId)) continue;
        const eventId = `coin:${id}:${user}`;
        const result =
          round.kind === 'qp'
            ? recordQp(t, {
                eventId,
                userId,
                kind: 'giveaway',
                amount: round.amount,
                source: 'community_event',
                actor: 'system',
                ruleVersion: config.version,
                at: creditAt,
              })
            : awardCommunityTickets(
                t,
                config,
                {
                  eventId,
                  userId,
                  seasonId: round.seasonId,
                  amount: round.amount,
                  reference: id,
                  actor: 'system',
                  at: creditAt,
                },
                { toWallet: round.walletReward === true },
              );
        if (result.status !== 'applied') {
          throw new DomainError('INTEGRITY_ERROR', 'unexpected prior coin reward');
        }
        round.awarded++;
      }
    }
    round.state = 'settled';
    round.winner = winner;
    round.endedAt = Math.trunc(at);
    setSetting(t, KEY, round, at);
    writeAudit(t, {
      action: 'coin.settled',
      actor: 'system',
      targetType: 'coin',
      targetId: id,
      payload: {
        winner,
        heads: counts.heads,
        tails: counts.tails,
        awarded: round.awarded,
        amount: round.amount,
        kind: round.kind,
      },
      at,
    });
    return view(round)!;
  });
}

/**
 * Main-process timer only, runs through the same serial queue as IPC.
 * Returns the round when it was settled or cancelled by THIS call (for the
 * chat announcement), otherwise null.
 */
export function tickCoin(db: Db, at: number): CoinDto | null {
  at = Math.trunc(at); // QR-051 review C2
  const round = read(db);
  if (!round || round.state !== 'open' || at < round.closesAt) return null;
  try {
    return settleCoin(db, round.id, at);
  } catch {
    // All writes were rolled back. Do not retry an impossible reward later,
    // and say so on screen (QR-042): never show a reward that was not paid.
    return cancelCoin(db, round.id, at, 'payout_failed');
  }
}

export type VoteOutcome = 'counted' | 'already_voted' | 'no_round' | 'closed';

/**
 * QR-034: one equal vote per verified viewer (internal id resolved from the
 * Twitch user id by the caller). The FIRST vote counts; changes and repeats are
 * ignored. `at` is when the chat message was SENT (review V1): a message sent
 * before this round opened or after it closed never counts, so an old message
 * replayed into a new round cannot vote. Each chat message is also receipted
 * once by the caller (chat.ts), in the same transaction.
 */
export function voteCoin(db: Db, userId: number, side: 'heads' | 'tails', at: number): VoteOutcome {
  at = Math.trunc(at); // QR-051 review C2
  if (!Number.isSafeInteger(userId) || userId < 1) {
    throw new DomainError('INVALID_ARGUMENT', 'invalid voter');
  }
  return db.transaction((tx) => {
    const t = tx as unknown as Db;
    const round = read(t);
    if (!round || round.state !== 'open') return 'no_round';
    if (round.opensAt === undefined || at < round.opensAt || at >= round.closesAt) return 'closed';
    if (isEarningBlocked(t, userId)) return 'closed';
    const key = String(userId);
    if (Object.hasOwn(round.votes, key)) return 'already_voted';
    if (Object.keys(round.votes).length >= 10_000) return 'closed';
    round.votes[key] = side;
    setSetting(t, KEY, round, at);
    return 'counted';
  });
}

import { randomInt, randomUUID } from 'node:crypto';
import { z } from 'zod';
import { desc, eq, like } from 'drizzle-orm';
import {
  type Db,
  applicationSettings,
  assertDemo,
  assertEarningEnabled,
  getActiveConfig,
  getSetting,
  isEarningBlocked,
  setSetting,
  users,
  writeAudit,
} from '@quantum-race/database';
import { recordQp } from '@quantum-race/quantum-economy';
import { awardCommunityTickets } from '@quantum-race/ticket-engine';
import { DomainError } from '@quantum-race/shared';

const schema = z.object({
  id: z.string().uuid(),
  state: z.enum(['ready', 'running', 'settled', 'cancelled']),
  sessionId: z.string().uuid().optional(),
  settlementError: z.boolean().optional(),
  revealedAt: z.number().int().nonnegative().optional(),
  participants: z
    .array(
      z.object({
        userId: z.number().int().positive(),
        name: z.string(),
        displayName: z.string(),
        weight: z.literal(1),
      }),
    )
    .min(2)
    .max(1000),
  winnerId: z.number().int().positive(),
  seed: z.number().int().nonnegative().max(0xffffffff),
  reward: z.enum(['none', 'qp', 'tickets']),
  amount: z.number().int().min(0).max(1000),
});
type Recreation = z.infer<typeof schema>;
const key = (id: string) => `race.recreation.${id}`;

export function prepareRecreationalRace(
  db: Db,
  input: { userIds: number[]; reward: 'none' | 'qp' | 'tickets'; amount: number },
  at: number,
) {
  assertDemo(db);
  if (
    new Set(input.userIds).size !== input.userIds.length ||
    input.userIds.length < 2 ||
    input.userIds.length > 1000 ||
    !Number.isSafeInteger(input.amount) ||
    input.amount < 0 ||
    input.amount > 1000 ||
    (input.reward === 'none' ? input.amount !== 0 : input.amount === 0)
  ) {
    throw new DomainError('INVALID_ARGUMENT', 'invalid recreational race');
  }
  return db.transaction((tx) => {
    const t = tx as unknown as Db;
    if (input.reward !== 'none') assertEarningEnabled(t, input.reward, at);
    const participants = input.userIds.map((id) => {
      const u = t.select().from(users).where(eq(users.id, id)).get();
      if (!u || u.anonymizedAt !== null || !u.isFollower || isEarningBlocked(t, id)) {
        throw new DomainError('INVALID_ARGUMENT', 'ineligible recreational participant');
      }
      return { userId: id, name: u.login, displayName: u.displayName, weight: 1 as const };
    });
    const race = schema.parse({
      id: randomUUID(),
      state: 'ready',
      participants,
      winnerId: participants[randomInt(participants.length)]!.userId,
      seed: randomInt(0, 0x100000000),
      reward: input.reward,
      amount: input.amount,
    });
    setSetting(t, key(race.id), race, at);
    writeAudit(t, {
      action: 'recreation.prepared',
      actor: 'owner',
      targetType: 'recreation',
      targetId: race.id,
      payload: { participants: participants.length, reward: race.reward, amount: race.amount },
      at,
    });
    return race;
  });
}

export function bindRecreationalRace(db: Db, id: string, sessionId: string, at: number) {
  assertDemo(db);
  return db.transaction((tx) => {
    const t = tx as unknown as Db;
    const race = schema.parse(getSetting<unknown>(t, key(id)));
    if (race.id !== id || race.state !== 'ready') {
      throw new DomainError('CONFLICT', 'race cannot be bound');
    }
    race.state = 'running';
    race.sessionId = sessionId;
    setSetting(t, key(id), race, at);
    writeAudit(t, {
      action: 'recreation.bound',
      actor: 'system',
      targetType: 'recreation',
      targetId: id,
      payload: { sessionId },
      at,
    });
    return race;
  });
}

export function recreationalStatus(db: Db, id: string) {
  assertDemo(db);
  const race = schema.parse(getSetting<unknown>(db, key(id)));
  if (race.id !== id) throw new DomainError('INTEGRITY_ERROR', 'race identity mismatch');
  return {
    id,
    state: race.state,
    reward: race.reward,
    amount: race.amount,
    settlementError: race.settlementError === true,
  };
}

export function cancelRecreationalRace(db: Db, id: string, sessionId: string, at: number) {
  assertDemo(db);
  return db.transaction((tx) => {
    const t = tx as unknown as Db;
    const race = schema.parse(getSetting<unknown>(t, key(id)));
    if (
      race.id !== id ||
      race.sessionId !== sessionId ||
      race.state !== 'running' ||
      race.revealedAt !== undefined ||
      race.settlementError
    ) {
      throw new DomainError('CONFLICT', 'race cannot be cancelled');
    }
    race.state = 'cancelled';
    setSetting(t, key(id), race, at);
    writeAudit(t, {
      action: 'recreation.cancelled',
      actor: 'owner',
      targetType: 'recreation',
      targetId: id,
      payload: { sessionId },
      at,
    });
    return recreationalStatus(t, id);
  });
}

export function markRecreationalSettlementFailure(
  db: Db,
  id: string,
  sessionId: string,
  at: number,
) {
  assertDemo(db);
  return db.transaction((tx) => {
    const t = tx as unknown as Db;
    const race = schema.parse(getSetting<unknown>(t, key(id)));
    if (
      race.id !== id ||
      race.sessionId !== sessionId ||
      race.state !== 'running' ||
      race.settlementError
    )
      return;
    race.settlementError = true;
    setSetting(t, key(id), race, at);
    writeAudit(t, {
      action: 'recreation.payout_failed',
      actor: 'system',
      targetType: 'recreation',
      targetId: id,
      payload: { sessionId },
      at,
    });
  });
}

/** Persist trusted finish evidence before any payout attempt. */
export function recordRecreationalFinish(db: Db, id: string, sessionId: string, at: number) {
  assertDemo(db);
  return db.transaction((tx) => {
    const t = tx as unknown as Db;
    const race = schema.parse(getSetting<unknown>(t, key(id)));
    if (race.id !== id || race.sessionId !== sessionId || race.state === 'cancelled') {
      throw new DomainError('CONFLICT', 'race finish identity mismatch');
    }
    if (race.revealedAt !== undefined) return;
    if (race.state !== 'running') throw new DomainError('CONFLICT', 'race not running');
    race.revealedAt = Math.trunc(at);
    setSetting(t, key(id), race, race.revealedAt);
    writeAudit(t, {
      action: 'recreation.finished',
      actor: 'system',
      targetType: 'recreation',
      targetId: id,
      payload: { sessionId },
      at: race.revealedAt,
    });
  });
}

/** Trusted main-process completion only; never use a renderer-supplied winner. */
export function settleRecreationalRace(
  db: Db,
  id: string,
  sessionId: string,
  at: number,
): Recreation {
  assertDemo(db);
  return db.transaction((tx) => {
    const t = tx as unknown as Db;
    const race = schema.parse(getSetting<unknown>(t, key(id)));
    if (race.id !== id) throw new DomainError('INTEGRITY_ERROR', 'race identity mismatch');
    if (race.sessionId !== sessionId) throw new DomainError('CONFLICT', 'race session mismatch');
    if (race.state === 'settled' || race.state === 'cancelled') return race;
    if (race.state !== 'running' || race.revealedAt === undefined) {
      throw new DomainError('CONFLICT', 'trusted race finish required');
    }
    const creditAt = race.revealedAt;
    const winner = race.participants.find((p) => p.userId === race.winnerId);
    if (!winner) throw new DomainError('INTEGRITY_ERROR', 'race winner missing');
    const u = t.select().from(users).where(eq(users.id, winner.userId)).get();
    if (!u || u.anonymizedAt !== null || isEarningBlocked(t, winner.userId)) {
      throw new DomainError('INVALID_ARGUMENT', 'winner no longer eligible');
    }
    const config = getActiveConfig(t, creditAt);
    if (race.reward === 'qp') {
      assertEarningEnabled(t, 'qp', creditAt);
      const result = recordQp(t, {
        eventId: `recreation:${id}`,
        userId: winner.userId,
        kind: 'giveaway',
        amount: race.amount,
        source: 'community_event',
        actor: 'system',
        ruleVersion: config.version,
        at: creditAt,
      });
      if (result.status !== 'applied') throw new DomainError('INTEGRITY_ERROR', 'prior QP reward');
    } else if (race.reward === 'tickets') {
      const result = awardCommunityTickets(
        t,
        config,
        {
          eventId: `recreation:${id}`,
          userId: winner.userId,
          seasonId: null,
          amount: race.amount,
          reference: id,
          actor: 'system',
          at: creditAt,
        },
        { toWallet: true },
      );
      if (result.status !== 'applied')
        throw new DomainError('INTEGRITY_ERROR', 'prior ticket reward');
    }
    race.state = 'settled';
    race.settlementError = false;
    setSetting(t, key(id), race, at);
    writeAudit(t, {
      action: 'recreation.settled',
      actor: 'system',
      targetType: 'recreation',
      targetId: id,
      payload: { winnerId: winner.userId, reward: race.reward, amount: race.amount },
      at,
    });
    return race;
  });
}

export function recreationalHistory(db: Db, limit: number) {
  assertDemo(db);
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100)
    throw new DomainError('INVALID_ARGUMENT', 'invalid history limit');
  return db
    .select()
    .from(applicationSettings)
    .where(like(applicationSettings.key, 'race.recreation.%'))
    .orderBy(desc(applicationSettings.updatedAt), desc(applicationSettings.key))
    .limit(limit)
    .all()
    .map((row) => {
      const race = schema.parse(JSON.parse(row.valueJson));
      if (row.key !== key(race.id)) throw new DomainError('INTEGRITY_ERROR', 'race key mismatch');
      const revealed = race.revealedAt !== undefined || race.state === 'settled';
      return {
        id: race.id,
        state: race.state,
        reward: race.reward,
        amount: race.amount,
        participants: race.participants.length,
        updatedAt: row.updatedAt,
        winner: revealed
          ? (race.participants.find((p) => p.userId === race.winnerId)?.displayName ?? null)
          : null,
        settlementError: race.settlementError === true,
        canRetry:
          race.state === 'running' &&
          race.revealedAt !== undefined &&
          !!race.sessionId &&
          race.settlementError === true,
      };
    });
}

export function retryRecreationalReward(db: Db, id: string, at: number) {
  assertDemo(db);
  const race = schema.parse(getSetting<unknown>(db, key(id)));
  if (
    race.id !== id ||
    !race.sessionId ||
    race.revealedAt === undefined ||
    race.state !== 'running' ||
    !race.settlementError
  ) {
    throw new DomainError('CONFLICT', 'no recoverable reward');
  }
  writeAudit(db, {
    action: 'recreation.retry_requested',
    actor: 'owner',
    targetType: 'recreation',
    targetId: id,
    payload: {},
    at,
  });
  settleRecreationalRace(db, id, race.sessionId, at);
  return recreationalStatus(db, id);
}

/** Recover only durable finishes; never infer a winner from a lost playback clock. */
export function recoverRecreationalRaces(db: Db, at: number) {
  assertDemo(db);
  const rows = db
    .select({ key: applicationSettings.key, value: applicationSettings.valueJson })
    .from(applicationSettings)
    .where(like(applicationSettings.key, 'race.recreation.%'))
    .all();
  let settled = 0;
  let interrupted = 0;
  let failed = 0;
  for (const row of rows) {
    const race = schema.parse(JSON.parse(row.value));
    if (row.key !== key(race.id)) throw new DomainError('INTEGRITY_ERROR', 'race key mismatch');
    if (race.state !== 'ready' && race.state !== 'running') continue;
    if (race.revealedAt !== undefined && race.sessionId) {
      try {
        settleRecreationalRace(db, race.id, race.sessionId, at);
        settled++;
      } catch {
        markRecreationalSettlementFailure(db, race.id, race.sessionId, at);
        failed++;
      }
    } else if (race.settlementError) {
      failed++;
    } else {
      db.transaction((tx) => {
        const t = tx as unknown as Db;
        race.state = 'cancelled';
        setSetting(t, row.key, race, at);
        writeAudit(t, {
          action: 'recreation.interrupted',
          actor: 'system',
          targetType: 'recreation',
          targetId: race.id,
          payload: {},
          at,
        });
      });
      interrupted++;
    }
  }
  return { settled, interrupted, failed };
}

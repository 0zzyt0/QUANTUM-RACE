import { randomInt, randomUUID } from 'node:crypto';
import { z } from 'zod';
import { eq } from 'drizzle-orm';
import {
  type Db,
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
  participants: z.array(z.object({
    userId: z.number().int().positive(),
    name: z.string(),
    displayName: z.string(),
    weight: z.literal(1),
  })).min(2).max(1000),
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
  if (new Set(input.userIds).size !== input.userIds.length ||
      input.userIds.length < 2 || input.userIds.length > 1000 ||
      !Number.isSafeInteger(input.amount) || input.amount < 0 || input.amount > 1000 ||
      (input.reward === 'none' ? input.amount !== 0 : input.amount === 0)) {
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
      id: randomUUID(), state: 'ready', participants,
      winnerId: participants[randomInt(participants.length)]!.userId,
      seed: randomInt(0, 0x100000000), reward: input.reward, amount: input.amount,
    });
    setSetting(t, key(race.id), race, at);
    writeAudit(t, {
      action: 'recreation.prepared', actor: 'owner', targetType: 'recreation',
      targetId: race.id, payload: { participants: participants.length, reward: race.reward, amount: race.amount }, at,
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
      action: 'recreation.bound', actor: 'system', targetType: 'recreation',
      targetId: id, payload: { sessionId }, at,
    });
    return race;
  });
}

export function recreationalStatus(db: Db, id: string) {
  assertDemo(db);
  const race = schema.parse(getSetting<unknown>(db, key(id)));
  if (race.id !== id) throw new DomainError('INTEGRITY_ERROR', 'race identity mismatch');
  return { id, state: race.state, reward: race.reward, amount: race.amount, settlementError: race.settlementError === true };
}

export function cancelRecreationalRace(db: Db, id: string, sessionId: string, at: number) {
  assertDemo(db);
  return db.transaction((tx) => {
    const t = tx as unknown as Db;
    const race = schema.parse(getSetting<unknown>(t, key(id)));
    if (race.id !== id || race.sessionId !== sessionId || race.state !== 'running' || race.settlementError) {
      throw new DomainError('CONFLICT', 'race cannot be cancelled');
    }
    race.state = 'cancelled';
    setSetting(t, key(id), race, at);
    writeAudit(t, { action: 'recreation.cancelled', actor: 'owner', targetType: 'recreation', targetId: id, payload: { sessionId }, at });
    return recreationalStatus(t, id);
  });
}

export function markRecreationalSettlementFailure(db: Db, id: string, sessionId: string, at: number) {
  assertDemo(db);
  return db.transaction((tx) => {
    const t = tx as unknown as Db;
    const race = schema.parse(getSetting<unknown>(t, key(id)));
    if (race.id !== id || race.sessionId !== sessionId || race.state !== 'running' || race.settlementError) return;
    race.settlementError = true;
    setSetting(t, key(id), race, at);
    writeAudit(t, { action: 'recreation.payout_failed', actor: 'system', targetType: 'recreation', targetId: id, payload: { sessionId }, at });
  });
}

/** Trusted main-process completion only; never use a renderer-supplied winner. */
export function settleRecreationalRace(db: Db, id: string, sessionId: string, at: number): Recreation {
  assertDemo(db);
  return db.transaction((tx) => {
    const t = tx as unknown as Db;
    const race = schema.parse(getSetting<unknown>(t, key(id)));
    if (race.id !== id) throw new DomainError('INTEGRITY_ERROR', 'race identity mismatch');
    if (race.sessionId !== sessionId) throw new DomainError('CONFLICT', 'race session mismatch');
    if (race.state === 'settled' || race.state === 'cancelled') return race;
    if (race.state !== 'running') throw new DomainError('CONFLICT', 'race not running');
    const winner = race.participants.find((p) => p.userId === race.winnerId);
    if (!winner) throw new DomainError('INTEGRITY_ERROR', 'race winner missing');
    const u = t.select().from(users).where(eq(users.id, winner.userId)).get();
    if (!u || u.anonymizedAt !== null || isEarningBlocked(t, winner.userId)) {
      throw new DomainError('INVALID_ARGUMENT', 'winner no longer eligible');
    }
    const config = getActiveConfig(t, at);
    if (race.reward === 'qp') {
      assertEarningEnabled(t, 'qp', at);
      const result = recordQp(t, {
        eventId: `recreation:${id}`, userId: winner.userId, kind: 'giveaway',
        amount: race.amount, source: 'community_event', actor: 'system',
        ruleVersion: config.version, at,
      });
      if (result.status !== 'applied') throw new DomainError('INTEGRITY_ERROR', 'prior QP reward');
    } else if (race.reward === 'tickets') {
      const result = awardCommunityTickets(t, config, {
        eventId: `recreation:${id}`, userId: winner.userId, seasonId: null,
        amount: race.amount, reference: id, actor: 'system', at,
      }, { toWallet: true });
      if (result.status !== 'applied') throw new DomainError('INTEGRITY_ERROR', 'prior ticket reward');
    }
    race.state = 'settled';
    race.settlementError = false;
    setSetting(t, key(id), race, at);
    writeAudit(t, {
      action: 'recreation.settled', actor: 'system', targetType: 'recreation',
      targetId: id, payload: { winnerId: winner.userId, reward: race.reward, amount: race.amount }, at,
    });
    return race;
  });
}

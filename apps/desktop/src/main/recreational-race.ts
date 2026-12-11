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
  state: z.enum(['ready', 'settled', 'cancelled']),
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

/** Trusted main-process completion only; never use a renderer-supplied winner. */
export function settleRecreationalRace(db: Db, id: string, at: number): Recreation {
  assertDemo(db);
  return db.transaction((tx) => {
    const t = tx as unknown as Db;
    const race = schema.parse(getSetting<unknown>(t, key(id)));
    if (race.id !== id) throw new DomainError('INTEGRITY_ERROR', 'race identity mismatch');
    if (race.state !== 'ready') return race;
    const winner = race.participants.find((p) => p.userId === race.winnerId);
    if (!winner) throw new DomainError('INTEGRITY_ERROR', 'race winner missing');
    const u = t.select().from(users).where(eq(users.id, winner.userId)).get();
    if (!u || u.anonymizedAt !== null || isEarningBlocked(t, winner.userId)) {
      throw new DomainError('INVALID_ARGUMENT', 'winner no longer eligible');
    }
    const config = getActiveConfig(t, at);
    if (race.reward === 'qp') {
      assertEarningEnabled(t, 'qp', at);
      recordQp(t, {
        eventId: `recreation:${id}`, userId: winner.userId, kind: 'giveaway',
        amount: race.amount, source: 'community_event', actor: 'system',
        ruleVersion: config.version, at,
      });
    } else if (race.reward === 'tickets') {
      awardCommunityTickets(t, config, {
        eventId: `recreation:${id}`, userId: winner.userId, seasonId: null,
        amount: race.amount, reference: id, actor: 'system', at,
      }, { toWallet: true });
    }
    race.state = 'settled';
    setSetting(t, key(id), race, at);
    writeAudit(t, {
      action: 'recreation.settled', actor: 'system', targetType: 'recreation',
      targetId: id, payload: { winnerId: winner.userId, reward: race.reward, amount: race.amount }, at,
    });
    return race;
  });
}

import { randomUUID } from 'node:crypto';
import { eq } from 'drizzle-orm';
import { z } from 'zod';
import {
  type Db,
  assertDemo,
  getSetting,
  setSetting,
  users,
  isEarningBlocked,
  writeAudit,
} from '@quantum-race/database';
import { DomainError } from '@quantum-race/shared';

const KEY = 'recreation_lobby_v1';
const schema = z.object({
  id: z.string().uuid(),
  state: z.enum(['open', 'closed', 'consumed', 'cancelled']),
  opensAt: z.number().int(),
  closesAt: z.number().int(),
  capacity: z.number().int().min(2).max(1000),
  userIds: z.array(z.number().int().positive()).max(1000),
});
type Lobby = z.infer<typeof schema>;

function read(db: Db): Lobby | null {
  const value = getSetting<unknown>(db, KEY);
  return value === undefined ? null : schema.parse(value);
}

function view(lobby: Lobby) {
  return {
    id: lobby.id,
    state: lobby.state,
    opensAt: lobby.opensAt,
    closesAt: lobby.closesAt,
    capacity: lobby.capacity,
    count: lobby.userIds.length,
  };
}

export function lobbyInfo(db: Db) {
  assertDemo(db);
  const lobby = read(db);
  return lobby ? view(lobby) : null;
}

export function openLobby(db: Db, capacity: number, seconds: number, at: number) {
  assertDemo(db);
  at = Math.trunc(at);
  if (
    !Number.isSafeInteger(capacity) ||
    capacity < 2 ||
    capacity > 1000 ||
    !Number.isSafeInteger(seconds) ||
    seconds < 10 ||
    seconds > 600
  ) {
    throw new DomainError('INVALID_ARGUMENT', 'invalid lobby limits');
  }
  return db.transaction((tx) => {
    const t = tx as unknown as Db;
    const previous = read(t);
    if (previous?.state === 'open' || previous?.state === 'closed')
      throw new DomainError('CONFLICT', 'lobby pending');
    const lobby: Lobby = {
      id: randomUUID(),
      state: 'open',
      opensAt: at,
      closesAt: at + seconds * 1000,
      capacity,
      userIds: [],
    };
    setSetting(t, KEY, lobby, at);
    writeAudit(t, {
      action: 'recreation.lobby_opened',
      actor: 'owner',
      targetType: 'recreation_lobby',
      targetId: lobby.id,
      payload: { capacity, closesAt: lobby.closesAt },
      at,
    });
    return view(lobby);
  });
}

/** Only trusted caller identities; never take a user ID from a chat argument. */
export function joinLobby(db: Db, userId: number, sentAt: number, receivedAt: number) {
  assertDemo(db);
  return db.transaction((tx) => {
    const t = tx as unknown as Db;
    const lobby = read(t);
    if (
      !lobby ||
      lobby.state !== 'open' ||
      !Number.isSafeInteger(sentAt) ||
      !Number.isSafeInteger(receivedAt) ||
      sentAt < lobby.opensAt ||
      sentAt >= lobby.closesAt ||
      receivedAt < sentAt ||
      receivedAt >= lobby.closesAt
    )
      return 'closed' as const;
    const u = t.select().from(users).where(eq(users.id, userId)).get();
    if (!u || u.anonymizedAt !== null || !u.isFollower || isEarningBlocked(t, userId))
      return 'ineligible' as const;
    if (lobby.userIds.includes(userId)) return 'duplicate' as const;
    if (lobby.userIds.length >= lobby.capacity) return 'full' as const;
    lobby.userIds.push(userId);
    setSetting(t, KEY, lobby, receivedAt);
    return 'joined' as const;
  });
}

export function closeLobby(db: Db, id: string, cancel: boolean, at: number) {
  assertDemo(db);
  return db.transaction((tx) => {
    const t = tx as unknown as Db;
    const lobby = read(t);
    if (
      !lobby ||
      lobby.id !== id ||
      (lobby.state !== 'open' && !(cancel && lobby.state === 'closed'))
    )
      throw new DomainError('CONFLICT', 'lobby changed');
    lobby.state = cancel ? 'cancelled' : 'closed';
    setSetting(t, KEY, lobby, at);
    writeAudit(t, {
      action: cancel ? 'recreation.lobby_cancelled' : 'recreation.lobby_closed',
      actor: 'owner',
      targetType: 'recreation_lobby',
      targetId: id,
      payload: { count: lobby.userIds.length },
      at,
    });
    return view(lobby);
  });
}

/** Consume and prepare in the same outer transaction so a failure preserves the lobby. */
export function consumeLobby<T>(
  db: Db,
  id: string,
  at: number,
  prepare: (db: Db, ids: number[]) => T,
): T {
  assertDemo(db);
  return db.transaction((tx) => {
    const t = tx as unknown as Db;
    const lobby = read(t);
    if (
      !lobby ||
      lobby.id !== id ||
      (lobby.state !== 'closed' && !(lobby.state === 'open' && at >= lobby.closesAt))
    )
      throw new DomainError('CONFLICT', 'lobby not closed');
    const ids = lobby.userIds.filter((id) => {
      const u = t.select().from(users).where(eq(users.id, id)).get();
      return !!u && u.isFollower && u.anonymizedAt === null && !isEarningBlocked(t, id);
    });
    if (ids.length < 2)
      throw new DomainError('RACE_NOT_READY', 'at least two eligible entrants required');
    const result = prepare(t, ids);
    lobby.state = 'consumed';
    setSetting(t, KEY, lobby, at);
    writeAudit(t, {
      action: 'recreation.lobby_consumed',
      actor: 'system',
      targetType: 'recreation_lobby',
      targetId: id,
      payload: { count: ids.length },
      at,
    });
    return result;
  });
}

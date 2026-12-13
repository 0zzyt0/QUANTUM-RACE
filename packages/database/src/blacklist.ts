import { eq } from 'drizzle-orm';
import { users } from './schema.js';
import { DomainError } from '@quantum-race/shared';
import { type Db } from './connection.js';
import { getSetting, setSetting } from './settings.js';
import { writeAudit } from './audit.js';

export interface BlockedViewer {
  login: string;
  twitchUserId: string | null;
  at: number;
}

const KEY = 'earning_blacklist_v1';

export function listBlockedViewers(db: Db): BlockedViewer[] {
  return getSetting<BlockedViewer[]>(db, KEY) ?? [];
}

export function isEarningBlocked(db: Db, userId: number): boolean {
  const list = listBlockedViewers(db);
  // Nested Drizzle transactions expose the query builder, not the raw client.
  const u = db
    .select({
      login: users.login,
      twitchUserId: users.twitchUserId,
      anonymizedAt: users.anonymizedAt,
    })
    .from(users)
    .where(eq(users.id, userId))
    .get();
  // Recheck at payout: a pending vote or quiz may predate profile masking.
  if (u && u.anonymizedAt !== null) return true;
  return (
    !!u &&
    list.some((r) =>
      r.twitchUserId === null
        ? r.login === u.login.toLowerCase()
        : r.twitchUserId === u.twitchUserId,
    )
  );
}

export function setViewerBlocked(
  db: Db,
  login: string,
  blocked: boolean,
  at: number,
  twitchUserId?: string,
): BlockedViewer[] {
  const name = login.trim().replace(/^@/, '').toLowerCase();
  if (!/^[a-z0-9_]{1,25}$/.test(name)) {
    throw new DomainError('INVALID_ARGUMENT', 'invalid Twitch login');
  }
  return db.$client.transaction(() => {
    const rows = listBlockedViewers(db);
    const u = db.$client
      .prepare(
        'SELECT twitch_user_id AS id, login FROM users WHERE login = ? AND anonymized_at IS NULL ORDER BY updated_at DESC LIMIT 1',
      )
      .get(name) as { id: string; login: string } | undefined;
    if (twitchUserId && blocked && u?.id !== twitchUserId) {
      throw new DomainError('CONFLICT', 'viewer identity changed');
    }
    const id = twitchUserId ?? u?.id ?? null;
    const matches = (r: BlockedViewer) =>
      (id !== null && r.twitchUserId === id) ||
      (r.login === name && (!blocked || r.twitchUserId === null));
    const next = rows.filter((r) => !matches(r));
    if (blocked) next.push({ login: name, twitchUserId: id, at });
    if (next.length > 10000) throw new DomainError('OUT_OF_RANGE', 'blacklist full');
    setSetting(db, KEY, next, at);
    writeAudit(db, {
      action: blocked ? 'earning.viewer_blocked' : 'earning.viewer_unblocked',
      actor: 'owner',
      targetType: 'viewer_blacklist',
      targetId: id ?? name,
      payload: { login: name, twitchUserId: id },
      at,
    });
    return next;
  })();
}

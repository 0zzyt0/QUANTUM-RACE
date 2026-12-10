import { eq } from 'drizzle-orm';
import { randomBytes } from 'node:crypto';
import { DomainError } from '@quantum-race/shared';
import { assertDemo, type Db } from './connection.js';
import { users } from './schema.js';
import { writeAudit } from './audit.js';

/**
 * DEMO rehearsal only. Replace the visible profile while retaining its internal
 * key, Twitch identifier and immutable records. This is pseudonymisation,
 * NOT erasure or irreversible anonymisation. No ledger or draw is changed.
 */
export function pseudonymizeDemoViewer(db: Db, twitchUserId: string, at: number): string {
  assertDemo(db);
  if (!/^[0-9]{1,20}$/.test(twitchUserId)) {
    throw new DomainError('INVALID_ARGUMENT', 'Invalid Twitch user ID');
  }
  return db.transaction((tx) => {
    const viewer = tx.select().from(users).where(eq(users.twitchUserId, twitchUserId)).get();
    if (!viewer) throw new DomainError('INVALID_ARGUMENT', 'Viewer not found');
    if (viewer.anonymizedAt !== null) return viewer.login;
    // Do not change a name bound to an immutable draw, or a live quiz's identity.
    const client = db.$client;
    const frozen = client
      .prepare('SELECT 1 FROM giveaway_snapshot_entries WHERE user_id = ? LIMIT 1')
      .get(viewer.id);
    const activeQuiz = client
      .prepare("SELECT 1 FROM quiz_live_sessions WHERE status IN ('lobby', 'running') LIMIT 1")
      .get();
    if (frozen || activeQuiz) {
      throw new DomainError(
        'INVALID_ARGUMENT',
        'Historical draw or active quiz prevents rehearsal',
      );
    }
    const alias = 'private_' + randomBytes(8).toString('hex');
    tx.update(users)
      .set({ login: alias, displayName: alias, anonymizedAt: at, updatedAt: at })
      .where(eq(users.id, viewer.id))
      .run();
    writeAudit(tx as unknown as Db, {
      action: 'privacy.demo_profile_pseudonymized',
      actor: 'owner',
      payload: { scope: 'visible_profile_only' },
      at,
    });
    return alias;
  });
}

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
    // Masked profiles disappear from the wallet controls. Avoid stranding
    // spendable tickets or changing the identity of an active participant.
    const outstanding = client
      .prepare(
        `
      SELECT 1 WHERE
        (SELECT COALESCE(SUM(amount),0) FROM ticket_wallet_transactions WHERE user_id = ?) > 0
        OR EXISTS (
          SELECT 1 FROM ticket_balances b JOIN giveaway_seasons s ON s.id = b.season_id
          WHERE b.user_id = ? AND b.tickets > 0 AND
          (s.state IN ('OPEN','ENTRIES_LOCKED','DRAW_COMMITTED') OR
            (s.state = 'CANCELLED' AND b.tickets >
              (SELECT COALESCE(SUM(amount),0) FROM ticket_transactions
               WHERE user_id=b.user_id AND source='carry_over' AND reference='season:'||s.id) +
              (SELECT COALESCE(SUM(amount),0) FROM ticket_wallet_transactions
               WHERE user_id=b.user_id AND source='cancelled_recovery' AND reference='season:'||s.id)))
        )`,
      )
      .get(viewer.id, viewer.id);
    if (outstanding)
      throw new DomainError(
        'INVALID_STATE_TRANSITION',
        'resolve outstanding tickets before masking a viewer',
      );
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

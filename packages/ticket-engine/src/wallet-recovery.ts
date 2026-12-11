import { DomainError, exactSum } from '@quantum-race/shared';
import { assertDemo, type Db } from '@quantum-race/database';
import { recordWalletMovement } from './wallet.js';
import { getSeason, reconcileSeasonTickets } from './seasons.js';

export interface CancelledTicketEntitlement {
  seasonId: number;
  userId: number;
  held: number;
  transferred: number;
  remaining: number;
}

/**
 * Read-only migration preview. No wallet credits are issued here.
 * Historical carry-over is counted globally, including deferred transfers.
 */
export function previewCancelledTicketRecovery(
  db: Db,
  seasonId: number,
): CancelledTicketEntitlement[] {
  const season = getSeason(db, seasonId);
  if (season.state !== 'CANCELLED') {
    throw new DomainError('INVALID_STATE_TRANSITION', 'recovery requires a cancelled season');
  }
  if (reconcileSeasonTickets(db, seasonId).length > 0) {
    throw new DomainError('INTEGRITY_ERROR', 'cancelled season ledger mismatch');
  }

  const rows = db.$client
    .prepare(
      `WITH carried AS (
         SELECT user_id, SUM(amount) AS transferred
         FROM ticket_transactions
         WHERE source = 'carry_over' AND reference = ?
         GROUP BY user_id
       ), recovered AS (
         SELECT user_id, SUM(amount) AS credited
         FROM ticket_wallet_transactions
         WHERE source = 'cancelled_recovery' AND reference = ?
         GROUP BY user_id
       ), holders AS (
         SELECT user_id FROM ticket_balances WHERE season_id = ?
         UNION SELECT user_id FROM carried
         UNION SELECT user_id FROM recovered
       )
       SELECT h.user_id AS userId, COALESCE(b.tickets, 0) AS held,
              COALESCE(c.transferred, 0) AS transferred,
              COALESCE(w.credited, 0) AS credited
       FROM holders h
       LEFT JOIN ticket_balances b ON b.user_id = h.user_id AND b.season_id = ?
       LEFT JOIN carried c ON c.user_id = h.user_id
       LEFT JOIN recovered w ON w.user_id = h.user_id
       ORDER BY h.user_id`,
    )
    .safeIntegers(true)
    .all(`season:${seasonId}`, `season:${seasonId}`, seasonId, seasonId) as Array<{
    userId: bigint;
    held: bigint;
    transferred: bigint;
    credited: bigint;
  }>;

  return rows.map((row) => {
    if (row.held < 0n || row.transferred < 0n || row.credited < 0n || row.transferred + row.credited > row.held) {
      throw new DomainError('INTEGRITY_ERROR', 'invalid cancelled ticket entitlement');
    }
    return {
      seasonId,
      userId: exactSum([row.userId], 'viewer id'),
      held: exactSum([row.held], 'held tickets'),
      transferred: exactSum([row.transferred], 'transferred tickets'),
      remaining: exactSum([row.held - row.transferred - row.credited], 'remaining tickets'),
    };
  });
}

/**
 * Isolated DEMO-only migration pilot. Production activation must wait for
 * reservation and earning routes. The legacy carry-over path accounts for
 * these credits, even after they have been spent.
 */
export function recoverCancelledTicketsToWallet(db: Db, seasonId: number, at: number) {
  assertDemo(db);
  return db.transaction(() => {
    const rows = previewCancelledTicketRecovery(db, seasonId);
    let tickets = 0;
    let viewers = 0;
    for (const row of rows) {
      if (row.remaining === 0) continue;
      const result = recordWalletMovement(db, {
        eventId: `wallet:cancelled:${seasonId}:${row.userId}`,
        userId: row.userId,
        amount: row.remaining,
        source: 'cancelled_recovery',
        reference: `season:${seasonId}`,
        actor: 'system',
        at,
      });
      if (result.status !== 'applied') {
        throw new DomainError('INTEGRITY_ERROR', 'wallet recovery provenance mismatch');
      }
      tickets = exactSum([tickets, row.remaining], 'recovered tickets');
      viewers++;
    }
    return { viewers, tickets };
  });
}

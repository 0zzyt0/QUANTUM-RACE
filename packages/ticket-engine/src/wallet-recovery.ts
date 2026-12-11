import { DomainError, exactSum } from '@quantum-race/shared';
import { assertDemo, type Db } from '@quantum-race/database';
import { getWalletBalance, recordWalletMovement } from './wallet.js';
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
    if (
      row.held < 0n ||
      row.transferred < 0n ||
      row.credited < 0n ||
      row.transferred + row.credited > row.held
    ) {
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

/** Historical and recovered are audit counters, never additive to available. */
export interface UserTicketBreakdown {
  available: number;
  reserved: number;
  frozen: number;
  recovered: number;
  historical: number;
}

/** Read-only projection. Frozen commitments are not spendable or consumed yet. */
export function getUserTicketBreakdown(db: Db, userId: number): UserTicketBreakdown {
  return db.transaction(() => {
    const available = getWalletBalance(db, userId);
    const reservations = db.$client
      .prepare(
        `SELECT s.state, t.season_id AS seasonId, t.amount, b.tickets AS held
         FROM ticket_transactions t
         JOIN giveaway_seasons s ON s.id = t.season_id
         LEFT JOIN ticket_balances b ON b.user_id = t.user_id AND b.season_id = t.season_id
         WHERE t.user_id = ? AND t.source = 'wallet_participation'
           AND s.state IN ('OPEN', 'ENTRIES_LOCKED', 'DRAW_COMMITTED')`,
      )
      .safeIntegers(true)
      .all(userId) as Array<{
      state: string;
      seasonId: bigint;
      amount: bigint;
      held: bigint | null;
    }>;
    const groups = new Map<bigint, { state: string; net: bigint; held: bigint | null }>();
    for (const row of reservations) {
      const group = groups.get(row.seasonId);
      groups.set(row.seasonId, {
        state: row.state,
        held: row.held,
        net: (group?.net ?? 0n) + row.amount,
      });
    }
    let reserved = 0n;
    let frozen = 0n;
    for (const group of groups.values()) {
      if (group.held === null || group.net < 0n || group.net > group.held) {
        throw new DomainError('INTEGRITY_ERROR', 'wallet reservation exceeds season balance');
      }
      if (group.state === 'OPEN') reserved += group.net;
      else frozen += group.net;
    }
    const recovered = db.$client
      .prepare(
        "SELECT amount FROM ticket_wallet_transactions WHERE user_id = ? AND source = 'cancelled_recovery'",
      )
      .safeIntegers(true)
      .all(userId) as Array<{ amount: bigint }>;
    const historical = db.$client
      .prepare(
        `SELECT b.tickets FROM ticket_balances b JOIN giveaway_seasons s ON s.id = b.season_id
         WHERE b.user_id = ? AND s.state NOT IN ('DRAFT', 'OPEN')`,
      )
      .safeIntegers(true)
      .all(userId) as Array<{ tickets: bigint }>;
    if (recovered.some((row) => row.amount <= 0n) || historical.some((row) => row.tickets < 0n)) {
      throw new DomainError('INTEGRITY_ERROR', 'invalid historical ticket balance');
    }
    return {
      available,
      reserved: exactSum([reserved], 'reserved wallet tickets'),
      frozen: exactSum([frozen], 'frozen wallet tickets'),
      recovered: exactSum(
        recovered.map((row) => row.amount),
        'recovered wallet tickets',
      ),
      historical: exactSum(
        historical.map((row) => row.tickets),
        'historical tickets',
      ),
    };
  });
}

export interface FinalizedTicketSettlement {
  userId: number;
  held: number;
  consumed: number;
  surplus: number;
  transferred: number;
  credited: number;
  remaining: number;
}

/**
 * Read-only settlement from the official finalized result and immutable snapshot.
 * The winning user has no special treatment: every snapshot weight is consumed.
 * Legacy carry-over of surplus is deducted globally. No historical row is edited.
 */
export function previewFinalizedTicketSettlement(
  db: Db,
  seasonId: number,
): FinalizedTicketSettlement[] {
  return db.transaction(() => {
    const season = getSeason(db, seasonId);
    if (
      !['DRAW_FINALIZED', 'RACING', 'WINNER_REVEALED', 'PRIZE_PENDING', 'COMPLETED'].includes(
        season.state,
      )
    ) {
      throw new DomainError('INVALID_STATE_TRANSITION', 'settlement requires a finalized draw');
    }
    if (reconcileSeasonTickets(db, seasonId).length) {
      throw new DomainError('INTEGRITY_ERROR', 'finalized season ledger mismatch');
    }
    const result = db.$client
      .prepare(
        `SELECT d.draw_id AS drawId, s.total_tickets AS total
           FROM giveaway_draws d JOIN giveaway_snapshots s
             ON s.season_id = d.season_id AND s.draw_id = d.draw_id
          WHERE d.season_id = ?`,
      )
      .get(seasonId) as { drawId: string; total: string } | undefined;
    if (!result) throw new DomainError('INTEGRITY_ERROR', 'missing official result or snapshot');
    const rows = db.$client
      .prepare(
        `WITH carried AS (
           SELECT user_id, SUM(amount) AS transferred FROM ticket_transactions
            WHERE source = 'carry_over' AND reference = ? GROUP BY user_id
         ), recovered AS (
           SELECT user_id, SUM(amount) AS credited FROM ticket_wallet_transactions
            WHERE source = 'finalized_surplus' AND reference = ? GROUP BY user_id
         ), holders AS (
           SELECT user_id FROM ticket_balances WHERE season_id = ? AND tickets > 0
           UNION SELECT user_id FROM giveaway_snapshot_entries WHERE draw_id = ?
           UNION SELECT user_id FROM carried
           UNION SELECT user_id FROM recovered
         )
         SELECT h.user_id AS userId, COALESCE(b.tickets, 0) AS held,
                e.weight AS consumed, COALESCE(c.transferred, 0) AS transferred,
                COALESCE(w.credited, 0) AS credited
           FROM holders h
           LEFT JOIN ticket_balances b ON b.user_id = h.user_id AND b.season_id = ?
           LEFT JOIN giveaway_snapshot_entries e ON e.user_id = h.user_id AND e.draw_id = ?
           LEFT JOIN carried c ON c.user_id = h.user_id
           LEFT JOIN recovered w ON w.user_id = h.user_id
          ORDER BY h.user_id`,
      )
      .safeIntegers(true)
      .all(
        `season:${seasonId}`,
        `season:${seasonId}`,
        seasonId,
        result.drawId,
        seasonId,
        result.drawId,
      ) as Array<{
      userId: bigint;
      held: bigint;
      consumed: bigint | null;
      transferred: bigint;
      credited: bigint;
    }>;
    let total = 0n;
    const settlement = rows.map((row) => {
      if (
        row.consumed === null ||
        row.consumed <= 0n ||
        row.held < row.consumed ||
        row.transferred < 0n ||
        row.credited < 0n ||
        row.transferred + row.credited > row.held - row.consumed
      ) {
        throw new DomainError('INTEGRITY_ERROR', 'invalid finalized ticket settlement');
      }
      total += row.consumed;
      const surplus = row.held - row.consumed;
      return {
        userId: exactSum([row.userId], 'viewer id'),
        held: exactSum([row.held], 'held tickets'),
        consumed: exactSum([row.consumed], 'consumed tickets'),
        surplus: exactSum([surplus], 'surplus tickets'),
        transferred: exactSum([row.transferred], 'transferred tickets'),
        credited: exactSum([row.credited], 'credited surplus'),
        remaining: exactSum([surplus - row.transferred - row.credited], 'remaining surplus'),
      };
    });
    if (total <= 0n || total.toString() !== result.total) {
      throw new DomainError('INTEGRITY_ERROR', 'finalized snapshot total mismatch');
    }
    return settlement;
  });
}

/** DEMO-only settlement; also called atomically by wallet-pilot finalization. */
export function recoverFinalizedSurplusToWallet(db: Db, seasonId: number, at: number) {
  assertDemo(db);
  return db.transaction(() => {
    let viewers = 0;
    let tickets = 0;
    for (const row of previewFinalizedTicketSettlement(db, seasonId)) {
      if (row.remaining === 0) continue;
      const result = recordWalletMovement(db, {
        eventId: `wallet:surplus:${seasonId}:${row.userId}`,
        userId: row.userId,
        amount: row.remaining,
        source: 'finalized_surplus',
        reference: `season:${seasonId}`,
        actor: 'system',
        at,
      });
      if (result.status !== 'applied') {
        throw new DomainError('INTEGRITY_ERROR', 'surplus recovery provenance mismatch');
      }
      viewers++;
      tickets = exactSum([tickets, row.remaining], 'recovered surplus');
    }
    return { viewers, tickets };
  });
}

import { and, eq, gte, lt, sql } from 'drizzle-orm';
import { DomainError, assertExactInt, type QpKind, type QpSource } from '@quantum-race/shared';
import {
  type Db,
  quantumTransactions,
  quantumBalances,
  writeAudit,
  requireReason,
  assertEarningEnabled,
  isEarningBlocked,
  getLatestConfig,
} from '@quantum-race/database';

export interface QpTransactionInput {
  /** Globally unique idempotency key (Twitch message id, simulator id, …). */
  eventId: string;
  userId: number;
  kind: QpKind;
  amount: number;
  source: QpSource;
  ruleVersion: number;
  actor: string;
  reason?: string;
  at: number;
}

export type QpWriteResult =
  | { status: 'applied'; transactionId: number; balance: number }
  | { status: 'duplicate'; transactionId: number };

/**
 * Append one QP transaction and update the cached balance atomically.
 * Idempotent: a repeated eventId returns `duplicate` and changes nothing.
 * Must be called inside a DB transaction when combined with other writes;
 * it opens its own (nested = savepoint) transaction otherwise.
 */
export function recordQp(db: Db, input: QpTransactionInput): QpWriteResult {
  assertExactInt(input.amount, 'amount');
  if (input.amount === 0) throw new DomainError('INVALID_ARGUMENT', 'amount must be non-zero');
  if (!input.eventId) throw new DomainError('INVALID_ARGUMENT', 'eventId required');

  return db.transaction((tx) => {
    const dup = tx
      .select({ id: quantumTransactions.id })
      .from(quantumTransactions)
      .where(eq(quantumTransactions.eventId, input.eventId))
      .get();
    if (dup) return { status: 'duplicate', transactionId: dup.id } as const;
    // Audited manual corrections are not earnings: allowed while paused (owner decision 2026-12-07).
    if (input.amount > 0 && input.source !== 'admin_adjustment') {
      // Judged at the time of the earning (event time), not of processing (review E1).
      if (isEarningBlocked(tx as unknown as Db, input.userId))
        throw new DomainError('EARNING_PAUSED', 'viewer is blocked');
      assertEarningEnabled(tx as unknown as Db, 'qp', input.at);
    }

    const bal = tx
      .select()
      .from(quantumBalances)
      .where(eq(quantumBalances.userId, input.userId))
      .get();
    const current = input.kind === 'giveaway' ? (bal?.giveawayQp ?? 0) : (bal?.loyaltyQp ?? 0);
    // QR-024: every derived value must stay exact; refuse instead of rounding.
    const next = assertExactInt(current + input.amount, 'balance');
    // A delayed credit still affects today's available unified balance.
    const other = input.kind === 'giveaway' ? bal?.loyaltyQp : bal?.giveawayQp;
    if (
      input.amount > 0 &&
      !Number.isSafeInteger(next + (other ?? 0)) &&
      getLatestConfig(tx as unknown as Db, input.at).tickets.unifiedQp
    ) {
      throw new DomainError('OUT_OF_RANGE', 'combined QP exceeds exact integer range');
    }
    const credit = Math.max(input.amount, 0);
    const lifetime =
      input.kind === 'giveaway' ? (bal?.lifetimeGiveawayQp ?? 0) : (bal?.lifetimeLoyaltyQp ?? 0);
    const nextLifetime = assertExactInt(lifetime + credit, 'lifetime total');
    if (next < 0) {
      throw new DomainError('INSUFFICIENT_QP', 'balance would become negative', {
        kind: input.kind,
        balance: current,
        requested: -input.amount,
      });
    }

    const row = tx
      .insert(quantumTransactions)
      .values({
        eventId: input.eventId,
        userId: input.userId,
        kind: input.kind,
        amount: input.amount,
        source: input.source,
        ruleVersion: input.ruleVersion,
        reason: input.reason ?? null,
        actor: input.actor,
        createdAt: input.at,
      })
      .returning({ id: quantumTransactions.id })
      .get();

    const g = input.kind === 'giveaway';
    tx.insert(quantumBalances)
      .values({
        userId: input.userId,
        giveawayQp: g ? next : 0,
        loyaltyQp: g ? 0 : next,
        lifetimeGiveawayQp: g ? credit : 0,
        lifetimeLoyaltyQp: g ? 0 : credit,
        updatedAt: input.at,
      })
      .onConflictDoUpdate({
        target: quantumBalances.userId,
        set: g
          ? {
              giveawayQp: next,
              lifetimeGiveawayQp: nextLifetime,
              updatedAt: input.at,
            }
          : {
              loyaltyQp: next,
              lifetimeLoyaltyQp: nextLifetime,
              updatedAt: input.at,
            },
      })
      .run();

    return { status: 'applied', transactionId: row.id, balance: next } as const;
  });
}

export interface QpBalance {
  giveawayQp: number;
  loyaltyQp: number;
  lifetimeGiveawayQp: number;
  lifetimeLoyaltyQp: number;
}

export function getQpBalance(db: Db, userId: number): QpBalance {
  const b = db.select().from(quantumBalances).where(eq(quantumBalances.userId, userId)).get();
  return {
    giveawayQp: b?.giveawayQp ?? 0,
    loyaltyQp: b?.loyaltyQp ?? 0,
    lifetimeGiveawayQp: b?.lifetimeGiveawayQp ?? 0,
    lifetimeLoyaltyQp: b?.lifetimeLoyaltyQp ?? 0,
  };
}

/** Sum of credited QP of one kind and source inside [start, end). Used for daily caps. */
export function sumCredits(
  db: Db,
  userId: number,
  kind: QpKind,
  source: QpSource,
  start: number,
  end: number,
): number {
  const r = db
    .select({ s: sql<number>`COALESCE(SUM(${quantumTransactions.amount}), 0)` })
    .from(quantumTransactions)
    .where(
      and(
        eq(quantumTransactions.userId, userId),
        eq(quantumTransactions.kind, kind),
        eq(quantumTransactions.source, source),
        gte(quantumTransactions.createdAt, start),
        lt(quantumTransactions.createdAt, end),
        sql`${quantumTransactions.amount} > 0`,
      ),
    )
    .get();
  return assertExactInt(Number(r?.s ?? 0), 'daily credit sum');
}

/** Manual admin adjustment: mandatory reason + audit entry, same DB transaction. */
export function adjustQp(
  db: Db,
  input: Omit<QpTransactionInput, 'source'> & { reason: string },
): QpWriteResult {
  const reason = requireReason(input.reason);
  return db.transaction((tx) => {
    const res = recordQp(tx as unknown as Db, { ...input, reason, source: 'admin_adjustment' });
    if (res.status === 'applied') {
      writeAudit(tx as unknown as Db, {
        action: 'qp.manual_adjustment',
        actor: input.actor,
        targetType: 'user',
        targetId: String(input.userId),
        payload: { kind: input.kind, amount: input.amount, reason, eventId: input.eventId },
        at: input.at,
      });
    }
    return res;
  });
}

export interface ReconcileMismatch {
  userId: number;
  kind: QpKind;
  /** Exact decimal strings (values may exceed the JS exact range when corrupted). */
  cached: string;
  ledger: string;
}

/** Recompute every balance from the append-only ledger and report differences. */
export function reconcileBalances(db: Db): ReconcileMismatch[] {
  // safeIntegers: read every value as BigInt so the comparison is exact (QR-024).
  const rows = db.$client
    .prepare(
      `SELECT u.user_id AS userId,
              COALESCE(b.giveaway_qp, 0) AS cachedG,
              COALESCE(b.loyalty_qp, 0) AS cachedL,
              COALESCE((SELECT SUM(amount) FROM quantum_transactions t WHERE t.user_id = u.user_id AND t.kind = 'giveaway'), 0) AS ledgerG,
              COALESCE((SELECT SUM(amount) FROM quantum_transactions t WHERE t.user_id = u.user_id AND t.kind = 'loyalty'), 0) AS ledgerL
         FROM (SELECT DISTINCT user_id FROM quantum_transactions
               UNION SELECT user_id FROM quantum_balances) u
         LEFT JOIN quantum_balances b ON b.user_id = u.user_id`,
    )
    .safeIntegers(true)
    .all() as Array<{
    userId: bigint;
    cachedG: bigint;
    cachedL: bigint;
    ledgerG: bigint;
    ledgerL: bigint;
  }>;
  const out: ReconcileMismatch[] = [];
  for (const r of rows) {
    const userId = Number(r.userId);
    if (r.cachedG !== r.ledgerG)
      out.push({
        userId,
        kind: 'giveaway',
        cached: r.cachedG.toString(),
        ledger: r.ledgerG.toString(),
      });
    if (r.cachedL !== r.ledgerL)
      out.push({
        userId,
        kind: 'loyalty',
        cached: r.cachedL.toString(),
        ledger: r.ledgerL.toString(),
      });
  }
  return out;
}

import { eq } from 'drizzle-orm';
import { assertExactInt, DomainError, exactSum } from '@quantum-race/shared';
import { type Db, ticketWalletTransactions, writeAudit } from '@quantum-race/database';

/** Internal primitive only. Do not expose directly to IPC or earning routes. */
export interface WalletMovement {
  eventId: string;
  userId: number;
  amount: number;
  source: string;
  reference?: string;
  actor: string;
  at: number;
}

/** Read the ledger, not a second independently mutable balance. */
export function getWalletBalance(db: Db, userId: number): number {
  assertExactInt(userId, 'user id');
  const rows = db
    .select({ amount: ticketWalletTransactions.amount })
    .from(ticketWalletTransactions)
    .where(eq(ticketWalletTransactions.userId, userId))
    .all();
  const balance = exactSum(
    rows.map((row) => assertExactInt(row.amount, 'wallet movement')),
    'wallet balance',
  );
  if (balance < 0) throw new DomainError('INTEGRITY_ERROR', 'negative wallet balance');
  return balance;
}

/** Atomic ledger + audit write; callers own business authorization and provenance. */
export function recordWalletMovement(db: Db, input: WalletMovement) {
  assertExactInt(input.userId, 'user id');
  assertExactInt(input.amount, 'wallet amount');
  assertExactInt(input.at, 'wallet time');
  if (
    input.userId <= 0 ||
    input.amount === 0 ||
    input.at < 0 ||
    !input.eventId.trim() ||
    !input.source.trim() ||
    !input.actor.trim()
  ) {
    throw new DomainError('INVALID_ARGUMENT', 'invalid wallet movement');
  }
  const reference = input.reference?.trim() || null;
  return db.transaction((tx) => {
    const t = tx as unknown as Db;
    const existing = t
      .select()
      .from(ticketWalletTransactions)
      .where(eq(ticketWalletTransactions.eventId, input.eventId))
      .get();
    if (existing) {
      if (
        existing.userId !== input.userId ||
        existing.amount !== input.amount ||
        existing.source !== input.source ||
        (existing.reference?.trim() || null) !== reference ||
        existing.actor !== input.actor
      ) {
        throw new DomainError('CONFLICT', 'wallet event id reused for a different movement');
      }
      return { status: 'duplicate' as const, balance: getWalletBalance(t, input.userId) };
    }
    const balance = exactSum([getWalletBalance(t, input.userId), input.amount], 'wallet balance');
    if (balance < 0) {
      throw new DomainError('NEGATIVE_BALANCE', 'insufficient wallet tickets');
    }
    t.insert(ticketWalletTransactions)
      .values({
        eventId: input.eventId,
        userId: input.userId,
        amount: input.amount,
        source: input.source,
        reference,
        actor: input.actor,
        createdAt: input.at,
      })
      .run();
    writeAudit(t, {
      action: 'wallet.movement',
      actor: input.actor,
      targetType: 'user',
      targetId: String(input.userId),
      payload: {
        eventId: input.eventId,
        amount: input.amount,
        source: input.source,
        reference,
        balance,
      },
      at: input.at,
    });
    return { status: 'applied' as const, balance };
  });
}

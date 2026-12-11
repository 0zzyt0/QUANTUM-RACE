import { describe, expect, it } from 'vitest';
import { getWalletBalance, recordWalletMovement } from '@quantum-race/ticket-engine';
import { memoryDb, viewer } from '../helpers/db.js';

describe('QR-065 inactive wallet ledger', () => {
  it('credits and debits exactly once, refusing mismatched retries and overdrafts', async () => {
    const { db } = await memoryDb();
    const userId = viewer(db, 1).id;
    const credit = {
      eventId: 'wallet-credit',
      userId,
      amount: 100,
      source: 'test',
      actor: 'test',
      at: 1000,
    };
    expect(getWalletBalance(db, userId)).toBe(0);
    expect(recordWalletMovement(db, credit)).toEqual({ status: 'applied', balance: 100 });
    expect(recordWalletMovement(db, credit)).toEqual({ status: 'duplicate', balance: 100 });
    expect(() => recordWalletMovement(db, { ...credit, amount: 101 })).toThrow();
    const debit = { ...credit, eventId: 'wallet-debit', amount: -30 };
    expect(recordWalletMovement(db, debit)).toEqual({ status: 'applied', balance: 70 });
    expect(recordWalletMovement(db, debit)).toEqual({ status: 'duplicate', balance: 70 });
    expect(() =>
      recordWalletMovement(db, { ...debit, eventId: 'overdraft', amount: -71 }),
    ).toThrow();
    expect(getWalletBalance(db, userId)).toBe(70);
  });

  it('rejects overflow and rolls back a movement inside a failed outer transaction', async () => {
    const { db } = await memoryDb();
    const userId = viewer(db, 1).id;
    const credit = {
      eventId: 'max',
      userId,
      amount: Number.MAX_SAFE_INTEGER,
      source: 'test',
      actor: 'test',
      at: 1000,
    };
    recordWalletMovement(db, credit);
    expect(() => recordWalletMovement(db, { ...credit, eventId: 'overflow', amount: 1 })).toThrow();
    expect(() =>
      db.transaction(() => {
        recordWalletMovement(db, { ...credit, eventId: 'rollback', amount: -1 });
        throw new Error('rollback');
      }),
    ).toThrow('rollback');
    expect(getWalletBalance(db, userId)).toBe(Number.MAX_SAFE_INTEGER);
  });
});

import { describe, expect, it } from 'vitest';
import {
  adjustTickets,
  cancelDemoSeasonToWallet,
  setWalletParticipationPaused,
  cancelSeasonKeepingTickets,
  createSeason,
  getWalletBalance,
  moveWalletParticipation,
  getTicketBalance,
  openSeasonWithCarryOver,
  previewCancelledTicketRecovery,
  recordWalletMovement,
  recoverCancelledTicketsToWallet,
} from '@quantum-race/ticket-engine';
import { memoryDb, openDecemberSeason, viewer, T0, JAN_OPEN } from '../helpers/db.js';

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

describe('QR-065 cancelled ticket migration preview', () => {
  it('subtracts legacy carry-over without issuing any wallet credit', async () => {
    const { db } = await memoryDb();
    const userId = viewer(db, 2).id;
    const source = openDecemberSeason(db);
    adjustTickets(db, {
      eventId: 'legacy-credit',
      userId,
      seasonId: source.id,
      amount: 100,
      actor: 'test',
      reason: 'test fixture',
      at: T0,
    });
    expect(() => previewCancelledTicketRecovery(db, source.id)).toThrow();
    cancelSeasonKeepingTickets(db, source.id, 'test', 'test cancellation', T0 + 1);
    expect(previewCancelledTicketRecovery(db, source.id)).toEqual([
      { seasonId: source.id, userId, held: 100, transferred: 0, remaining: 100 },
    ]);
    const next = createSeason(db, {
      name: 'January',
      opensAt: JAN_OPEN,
      closesAt: JAN_OPEN + 86400000,
      drawAt: JAN_OPEN + 86400000,
      timezone: 'Europe/Madrid',
      actor: 'test',
      at: T0 + 2,
    });
    openSeasonWithCarryOver(db, next.id, 'test', JAN_OPEN);
    expect(previewCancelledTicketRecovery(db, source.id)).toEqual([
      { seasonId: source.id, userId, held: 100, transferred: 100, remaining: 0 },
    ]);
    expect(getWalletBalance(db, userId)).toBe(0);
  });
});

describe('QR-065 demo recovery activation', () => {
  it('credits once and prevents the legacy next-season carry from duplicating it', async () => {
    const { db } = await memoryDb('demo');
    const userId = viewer(db, 3).id;
    const source = openDecemberSeason(db);
    adjustTickets(db, {
      eventId: 'demo-recovery-credit',
      userId,
      seasonId: source.id,
      amount: 100,
      actor: 'test',
      reason: 'test fixture',
      at: T0,
    });
    cancelSeasonKeepingTickets(db, source.id, 'test', 'test cancellation', T0 + 1);
    expect(recoverCancelledTicketsToWallet(db, source.id, T0 + 2)).toEqual({
      viewers: 1,
      tickets: 100,
    });
    expect(recoverCancelledTicketsToWallet(db, source.id, T0 + 3)).toEqual({
      viewers: 0,
      tickets: 0,
    });
    const next = createSeason(db, {
      name: 'January',
      opensAt: JAN_OPEN,
      closesAt: JAN_OPEN + 86400000,
      drawAt: JAN_OPEN + 86400000,
      timezone: 'Europe/Madrid',
      actor: 'test',
      at: T0 + 4,
    });
    expect(openSeasonWithCarryOver(db, next.id, 'test', JAN_OPEN).carried.tickets).toBe(0);
    expect(getWalletBalance(db, userId)).toBe(100);
  });

  it('refuses production migration', async () => {
    const { db } = await memoryDb();
    expect(() => recoverCancelledTicketsToWallet(db, 1, T0)).toThrow();
  });
});

describe('QR-065 demo wallet participation', () => {
  it('reserves and releases atomically, without duplicate or excess refunds', async () => {
    const { db } = await memoryDb('demo');
    const userId = viewer(db, 4).id;
    const season = openDecemberSeason(db);
    recordWalletMovement(db, {
      eventId: 'participation-credit',
      userId,
      amount: 100,
      source: 'test',
      actor: 'test',
      at: T0,
    });
    const input = {
      eventId: 'reserve-1',
      userId,
      seasonId: season.id,
      count: 30,
      direction: 'reserve' as const,
      actor: 'test',
      at: T0,
    };
    expect(moveWalletParticipation(db, input)).toEqual({
      status: 'applied',
      wallet: 70,
      reserved: 30,
    });
    expect(moveWalletParticipation(db, input).status).toBe('duplicate');
    expect(() => moveWalletParticipation(db, { ...input, count: 31 })).toThrow();
    expect(() =>
      moveWalletParticipation(db, {
        ...input,
        eventId: 'over-release',
        direction: 'release',
        count: 31,
      }),
    ).toThrow();
    const release = { ...input, eventId: 'release-1', direction: 'release' as const };
    expect(moveWalletParticipation(db, release)).toEqual({
      status: 'applied',
      wallet: 100,
      reserved: 0,
    });
    expect(moveWalletParticipation(db, release).status).toBe('duplicate');
    expect(getTicketBalance(db, userId, season.id).tickets).toBe(0);
    expect(() =>
      moveWalletParticipation(db, { ...input, eventId: 'late', at: JAN_OPEN }),
    ).toThrow();
    expect(getWalletBalance(db, userId)).toBe(100);
  });
});

describe('QR-065 demo wallet controls', () => {
  it('pauses and refunds wallet reservations once, then allows fresh reservations', async () => {
    const { db } = await memoryDb('demo');
    const userId = viewer(db, 5).id;
    const season = openDecemberSeason(db);
    recordWalletMovement(db, {
      eventId: 'pause-credit',
      userId,
      amount: 100,
      source: 'test',
      actor: 'test',
      at: T0,
    });
    const reserve = {
      eventId: 'pause-reserve',
      userId,
      seasonId: season.id,
      count: 30,
      direction: 'reserve' as const,
      actor: 'test',
      at: T0,
    };
    moveWalletParticipation(db, reserve);
    const pause = {
      seasonId: season.id,
      paused: true,
      eventId: 'pause-1',
      actor: 'test',
      at: T0 + 1,
    };
    expect(setWalletParticipationPaused(db, pause)).toEqual({ status: 'applied', refunded: 30 });
    expect(setWalletParticipationPaused(db, pause).status).toBe('duplicate');
    expect(getWalletBalance(db, userId)).toBe(100);
    expect(() => moveWalletParticipation(db, { ...reserve, eventId: 'blocked' })).toThrow();
    setWalletParticipationPaused(db, { ...pause, paused: false, eventId: 'resume-1', at: T0 + 2 });
    moveWalletParticipation(db, { ...reserve, eventId: 'reserve-again', at: T0 + 3 });
    expect(getWalletBalance(db, userId)).toBe(70);
    expect(
      cancelDemoSeasonToWallet(db, season.id, 'test', 'test cancellation', T0 + 4).recovered
        .tickets,
    ).toBe(30);
    expect(
      cancelDemoSeasonToWallet(db, season.id, 'test', 'test cancellation', T0 + 5).recovered
        .tickets,
    ).toBe(0);
    expect(getWalletBalance(db, userId)).toBe(100);
  });
});

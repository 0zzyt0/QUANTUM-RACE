/**
 * QR-065: adapted from Gemini independent review (2026-12-11).
 * Initial regression subset. Not executed at integration time.
 */
import { describe, expect, it } from 'vitest';
import {
  adjustTickets,
  redeemTickets,
  redeemWalletTickets,
  awardCommunityTickets,
  awardQuizPodium,
  cancelDemoSeasonToWallet,
  cancelSeasonKeepingTickets,
  getTicketBalance,
  getWalletBalance,
  getUserTicketBreakdown,
  previewFinalizedTicketSettlement,
  lockEntries,
  moveWalletParticipation,
  recordWalletMovement,
  setWalletParticipationPaused,
} from '@quantum-race/ticket-engine';
import { getQpBalance, recordQp } from '@quantum-race/quantum-economy';
import { memoryDb, openDecemberSeason, viewer, T0 } from '../helpers/db.js';

describe('QR-065 independent security review regressions', () => {
  it('protects reserved wallet tickets from negative administrative adjustments', async () => {
    const { db } = await memoryDb('demo');
    const userId = viewer(db, 101).id;
    const season = openDecemberSeason(db);
    const base = { userId, actor: 'test', at: T0 };
    recordWalletMovement(db, { ...base, eventId: 'grant', amount: 50, source: 'test' });
    moveWalletParticipation(db, {
      ...base,
      eventId: 'reserve',
      seasonId: season.id,
      count: 50,
      direction: 'reserve',
    });
    const adjustment = { ...base, seasonId: season.id, reason: 'test adjustment' };
    adjustTickets(db, { ...adjustment, eventId: 'legacy', amount: 15 });
    expect(() => adjustTickets(db, { ...adjustment, eventId: 'bad', amount: -16 })).toThrow(
      'cannot debit below wallet reservations',
    );
    adjustTickets(db, { ...adjustment, eventId: 'valid', amount: -15 });
    expect(getTicketBalance(db, userId, season.id).tickets).toBe(50);
    expect(
      setWalletParticipationPaused(db, {
        seasonId: season.id,
        paused: true,
        eventId: 'pause',
        actor: 'test',
        at: T0 + 1,
      }).refunded,
    ).toBe(50);
    expect(getWalletBalance(db, userId)).toBe(50);
    expect(getTicketBalance(db, userId, season.id).tickets).toBe(0);
  });

  it('recovers a previously cancelled season once', async () => {
    const { db } = await memoryDb('demo');
    const userId = viewer(db, 102).id;
    const season = openDecemberSeason(db);
    adjustTickets(db, {
      userId,
      seasonId: season.id,
      eventId: 'legacy',
      amount: 75,
      reason: 'test grant',
      actor: 'test',
      at: T0,
    });
    cancelSeasonKeepingTickets(db, season.id, 'test', 'test cancellation', T0 + 1);
    expect(cancelDemoSeasonToWallet(db, season.id, 'test', 'recovery', T0 + 2).recovered).toEqual({
      viewers: 1,
      tickets: 75,
    });
    expect(cancelDemoSeasonToWallet(db, season.id, 'test', 'retry', T0 + 3).recovered).toEqual({
      viewers: 0,
      tickets: 0,
    });
    expect(getWalletBalance(db, userId)).toBe(75);
  });

  it('normalizes empty references without duplicating credits', async () => {
    const { db } = await memoryDb('demo');
    const userId = viewer(db, 103).id;
    const movement = {
      userId,
      eventId: 'reference',
      amount: 25,
      source: 'test',
      actor: 'test',
      at: T0,
    };
    expect(recordWalletMovement(db, { ...movement, reference: '  ' }).status).toBe('applied');
    expect(recordWalletMovement(db, movement).status).toBe('duplicate');
    expect(getWalletBalance(db, userId)).toBe(25);
  });
});

describe('QR-065 wallet accounting projection', () => {
  it('distinguishes frozen commitments from available and historical tickets', async () => {
    const { db } = await memoryDb('demo');
    const userId = viewer(db, 104).id;
    const season = openDecemberSeason(db);
    const base = { userId, actor: 'test', at: T0 };
    recordWalletMovement(db, { ...base, eventId: 'grant', amount: 100, source: 'test' });
    moveWalletParticipation(db, {
      ...base,
      eventId: 'reserve',
      seasonId: season.id,
      count: 30,
      direction: 'reserve',
    });
    expect(getUserTicketBreakdown(db, userId)).toEqual({
      available: 70,
      reserved: 30,
      frozen: 0,
      recovered: 0,
      historical: 0,
    });
    lockEntries(db, season.id, 'test', season.closesAt);
    expect(getUserTicketBreakdown(db, userId)).toEqual({
      available: 70,
      reserved: 0,
      frozen: 30,
      recovered: 0,
      historical: 30,
    });
  });
});

describe('QR-065 final settlement boundary', () => {
  it('does not classify a merely locked season as consumed', async () => {
    const { db } = await memoryDb('demo');
    const season = openDecemberSeason(db);
    lockEntries(db, season.id, 'test', season.closesAt);
    expect(() => previewFinalizedTicketSettlement(db, season.id)).toThrow(
      'settlement requires a finalized draw',
    );
  });

  it('recovers after cutoff by cancellation without editing the season ledger', async () => {
    const { db } = await memoryDb('demo');
    const userId = viewer(db, 105).id;
    const season = openDecemberSeason(db);
    const base = { userId, actor: 'test', at: T0 };
    recordWalletMovement(db, { ...base, eventId: 'grant', amount: 100, source: 'test' });
    moveWalletParticipation(db, {
      ...base,
      eventId: 'reserve',
      seasonId: season.id,
      count: 30,
      direction: 'reserve',
    });
    expect(() =>
      setWalletParticipationPaused(db, {
        seasonId: season.id,
        paused: true,
        eventId: 'late-pause',
        actor: 'test',
        at: season.closesAt,
      }),
    ).toThrow();
    expect(getWalletBalance(db, userId)).toBe(70);
    expect(
      cancelDemoSeasonToWallet(db, season.id, 'test', 'late cancellation', season.closesAt + 1)
        .recovered.tickets,
    ).toBe(30);
    expect(getTicketBalance(db, userId, season.id).tickets).toBe(30);
    expect(getWalletBalance(db, userId)).toBe(100);
  });
});

describe('QR-065 wallet reward routing', () => {
  it('credits quiz and community rewards without reserving them', async () => {
    const { db, config } = await memoryDb('demo');
    const userId = viewer(db, 106).id;
    const season = openDecemberSeason(db);
    const quiz = {
      eventId: 'quiz-wallet',
      quizId: 'quiz-wallet',
      seasonId: season.id,
      completedAt: T0,
      results: [{ userId, position: 1, score: 1 }],
      at: T0,
    };
    awardQuizPodium(db, config, quiz, { toWallet: true });
    awardQuizPodium(db, config, quiz);
    const community = {
      eventId: 'community-wallet',
      userId,
      seasonId: season.id,
      amount: 7,
      reference: 'test',
      actor: 'test',
      at: T0,
    };
    awardCommunityTickets(db, config, community, { toWallet: true });
    awardCommunityTickets(db, config, community);
    expect(getWalletBalance(db, userId)).toBe(config.quiz.podiumTickets.first + 7);
    expect(getTicketBalance(db, userId, season.id).tickets).toBe(0);
  });
});

describe('QR-065 unified QP wallet redemption', () => {
  it('converts QP without automatic participation and prevents legacy replay', async () => {
    const { db, config } = await memoryDb('demo');
    const userId = viewer(db, 107).id;
    const season = openDecemberSeason(db);
    const rules = { ...config, tickets: { ...config.tickets, unifiedQp: true } };
    const rate = rules.tickets.giveawayQpPerTicket;
    recordQp(db, {
      eventId: 'qp-grant',
      userId,
      kind: 'giveaway',
      amount: rate * 10,
      source: 'demo',
      ruleVersion: config.version,
      actor: 'test',
      at: T0,
    });
    const input = { eventId: 'wallet-redeem', userId, count: 4, actor: 'test', at: T0 };
    expect(redeemWalletTickets(db, rules, input).status).toBe('applied');
    expect(redeemWalletTickets(db, rules, input).status).toBe('duplicate');
    expect(redeemTickets(db, rules, { ...input, seasonId: season.id }).status).toBe('duplicate');
    expect(getQpBalance(db, userId).giveawayQp).toBe(rate * 6);
    expect(getWalletBalance(db, userId)).toBe(4);
    expect(getTicketBalance(db, userId, season.id).tickets).toBe(0);
  });
});

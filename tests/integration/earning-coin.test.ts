import { describe, expect, it } from 'vitest';
import { getEarningControls, setEarningControl } from '@quantum-race/database';
import { awardPresence, getQpBalance, recordQp } from '@quantum-race/quantum-economy';
import { getTicketBalance, redeemTickets } from '@quantum-race/ticket-engine';
import {
  coinInfo,
  demoCoinVotes,
  openCoin,
  settleCoin,
  tickCoin,
} from '../../apps/desktop/src/main/coin';
import { memoryDb, openDecemberSeason, T0, viewer } from '../helpers/db.js';

describe('independent earning switches', () => {
  it('keeps existing QP and allows spending while new QP is paused', async () => {
    const { db, config } = await memoryDb();
    const u = viewer(db, 1);
    const season = openDecemberSeason(db);
    const credit = {
      eventId: 'initial',
      userId: u.id,
      kind: 'giveaway' as const,
      amount: 2000,
      source: 'community_event' as const,
      ruleVersion: config.version,
      actor: 'test',
      at: T0,
    };
    expect(getEarningControls(db)).toEqual({ qp: true, tickets: true });
    recordQp(db, credit);
    setEarningControl(db, 'qp', false, 'owner', T0 + 1);
    expect(() => recordQp(db, { ...credit, eventId: 'blocked' })).toThrow('EARNING_PAUSED');
    expect(getQpBalance(db, u.id).giveawayQp).toBe(2000);
    redeemTickets(db, config, {
      eventId: 'redeem',
      userId: u.id,
      seasonId: season.id,
      count: 1,
      actor: 'test',
      at: T0 + 2,
    });
    expect(getQpBalance(db, u.id).giveawayQp).toBe(1000);
    expect(getTicketBalance(db, u.id, season.id).tickets).toBe(1);
  });

  it('does not debit QP while ticket redemption is paused', async () => {
    const { db, config } = await memoryDb();
    const u = viewer(db, 1);
    const season = openDecemberSeason(db);
    recordQp(db, {
      eventId: 'credit',
      userId: u.id,
      kind: 'giveaway',
      amount: 2000,
      source: 'community_event',
      actor: 'test',
      ruleVersion: config.version,
      at: T0,
    });
    setEarningControl(db, 'tickets', false, 'owner', T0 + 1);
    expect(getEarningControls(db)).toEqual({ qp: true, tickets: false });
    expect(() =>
      redeemTickets(db, config, {
        eventId: 'redeem',
        userId: u.id,
        seasonId: season.id,
        count: 1,
        actor: 'test',
        at: T0 + 2,
      }),
    ).toThrow('EARNING_PAUSED');
    expect(getQpBalance(db, u.id).giveawayQp).toBe(2000);
    expect(getTicketBalance(db, u.id, season.id).tickets).toBe(0);
  });

  it('records paused presence without crediting it after resumption', async () => {
    const { db, config } = await memoryDb();
    const u = viewer(db, 1);
    setEarningControl(db, 'qp', false, 'owner', T0);
    const event = {
      eventId: 'presence-pause',
      userId: u.id,
      startedAt: T0,
      endedAt: T0 + 60_000,
      method: 'chat_activity' as const,
    };
    expect(awardPresence(db, config, event)).toMatchObject({
      giveawayQp: 0,
      loyaltyQp: 0,
    });
    setEarningControl(db, 'qp', true, 'owner', T0 + 60_001);
    expect(awardPresence(db, config, event).status).toBe('duplicate');
    expect(getQpBalance(db, u.id).giveawayQp).toBe(0);
  });
});

describe('majority coin demo', () => {
  it('pays every majority voter once, including after a repeated settlement', async () => {
    const { db } = await memoryDb('demo');
    const voters = Array.from({ length: 5 }, (_, i) => viewer(db, i + 1));
    const round = openCoin(db, 'qp', 100, 10, T0);
    demoCoinVotes(db, round.id, 3, 2, T0 + 1);
    expect(() => demoCoinVotes(db, round.id, 1, 0, T0 + 2)).toThrow();
    expect(() => settleCoin(db, round.id, T0 + 9999)).toThrow('voting still open');
    tickCoin(db, T0 + 10000);
    expect(coinInfo(db)).toMatchObject({ state: 'settled', winner: 'heads', awarded: 3 });
    settleCoin(db, round.id, T0 + 10001);
    expect(voters.map((u) => getQpBalance(db, u.id).giveawayQp)).toEqual([100, 100, 100, 0, 0]);
  });

  it('pays tickets to the winning tails side', async () => {
    const { db } = await memoryDb('demo');
    const voters = Array.from({ length: 3 }, (_, i) => viewer(db, i + 1));
    const season = openDecemberSeason(db);
    const round = openCoin(db, 'tickets', 2, 10, T0);
    demoCoinVotes(db, round.id, 1, 2, T0 + 1);
    const result = settleCoin(db, round.id, T0 + 10000);
    expect(result).toMatchObject({ winner: 'tails', awarded: 2 });
    expect(voters.map((u) => getTicketBalance(db, u.id, season.id).tickets)).toEqual([0, 2, 2]);
  });

  it('does not reward ties or empty votes', async () => {
    const { db } = await memoryDb('demo');
    const u = viewer(db, 1);
    viewer(db, 2);
    const round = openCoin(db, 'qp', 100, 10, T0);
    demoCoinVotes(db, round.id, 1, 1, T0 + 1);
    expect(settleCoin(db, round.id, T0 + 10000)).toMatchObject({ winner: null, awarded: 0 });
    const empty = openCoin(db, 'qp', 100, 10, T0 + 10001);
    expect(settleCoin(db, empty.id, T0 + 20001)).toMatchObject({ winner: null, awarded: 0 });
    expect(getQpBalance(db, u.id).giveawayQp).toBe(0);
  });

  it('cancels a paused reward without paying and rejects production simulation', async () => {
    const { db } = await memoryDb('demo');
    const u = viewer(db, 1);
    const round = openCoin(db, 'qp', 100, 10, T0);
    demoCoinVotes(db, round.id, 1, 0, T0 + 1);
    setEarningControl(db, 'qp', false, 'owner', T0 + 2);
    expect(settleCoin(db, round.id, T0 + 10000)).toMatchObject({ state: 'cancelled', awarded: 0 });
    expect(getQpBalance(db, u.id).giveawayQp).toBe(0);
    const prod = await memoryDb();
    expect(() => openCoin(prod.db, 'qp', 100, 10, T0)).toThrow();
  });
});

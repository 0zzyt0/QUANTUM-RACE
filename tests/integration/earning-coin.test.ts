import { describe, expect, it } from 'vitest';
import { auditLogs, getEarningControls, setEarningControl } from '@quantum-race/database';
import { adjustQp, awardPresence, getQpBalance, recordQp } from '@quantum-race/quantum-economy';
import {
  adjustTickets,
  getTicketBalance,
  getWalletBalance,
  redeemTickets,
} from '@quantum-race/ticket-engine';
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
    // Judged at the earning's own time (review E1): this one happens after the switch-off.
    expect(() => recordQp(db, { ...credit, eventId: 'blocked', at: T0 + 2 })).toThrow(
      expect.objectContaining({ code: 'EARNING_PAUSED' }),
    );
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
    ).toThrow(expect.objectContaining({ code: 'EARNING_PAUSED' }));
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

  it('pays wallet tickets to the winning tails side without enrolling them', async () => {
    const { db } = await memoryDb('demo');
    const voters = Array.from({ length: 3 }, (_, i) => viewer(db, i + 1));
    const season = openDecemberSeason(db);
    const round = openCoin(db, 'tickets', 2, 10, T0);
    demoCoinVotes(db, round.id, 1, 2, T0 + 1);
    const result = settleCoin(db, round.id, T0 + 10000);
    expect(result).toMatchObject({ winner: 'tails', awarded: 2 });
    expect(voters.map((u) => getWalletBalance(db, u.id))).toEqual([0, 2, 2]);
    expect(voters.map((u) => getTicketBalance(db, u.id, season.id).tickets)).toEqual([0, 0, 0]);
  });

  it('QR-051 review C2: fractional monotonic times open, vote, settle and pay with integer times', async () => {
    const { verifyAuditChain } = await import('@quantum-race/database');
    const { db } = await memoryDb('demo');
    const voters = Array.from({ length: 2 }, (_, i) => viewer(db, i + 1));
    openDecemberSeason(db);
    const round = openCoin(db, 'tickets', 2, 10, T0 + 0.731);
    expect(Number.isInteger(round.closesAt)).toBe(true);
    demoCoinVotes(db, round.id, 2, 0, T0 + 1.5);
    expect(tickCoin(db, T0 + 9_999.9)).toBeNull(); // still voting
    const ended = tickCoin(db, T0 + 10_000.25)!;
    expect(ended).toMatchObject({ state: 'settled', winner: 'heads', awarded: 2 });
    const times = db.$client
      .prepare(
        'SELECT created_at AS t FROM ticket_wallet_transactions UNION ALL SELECT created_at FROM audit_logs',
      )
      .all() as Array<{ t: number }>;
    expect(times.every((r) => Number.isInteger(r.t))).toBe(true);
    expect(verifyAuditChain(db).ok).toBe(true);
    expect(voters.length).toBe(2);
  });

  it('QR-051: coin credits carry the time voting closed, even if settled much later', async () => {
    const { db } = await memoryDb('demo');
    viewer(db, 1);
    openDecemberSeason(db);
    const round = openCoin(db, 'tickets', 3, 10, T0);
    demoCoinVotes(db, round.id, 1, 0, T0 + 1);
    settleCoin(db, round.id, T0 + 3_600_000); // e.g. after a restart an hour later
    const at = db.$client
      .prepare(
        "SELECT DISTINCT created_at AS at FROM ticket_wallet_transactions WHERE source = 'community_event'",
      )
      .all() as Array<{ at: number }>;
    expect(at).toEqual([{ at: round.closesAt }]);
  });

  it('QR-065: ticket rewards work with no giveaway and repeated settlement is harmless', async () => {
    const { db } = await memoryDb('demo');
    const voters = Array.from({ length: 3 }, (_, i) => viewer(db, i + 1));
    const round = openCoin(db, 'tickets', 5, 10, T0);
    demoCoinVotes(db, round.id, 2, 1, T0 + 1);
    expect(settleCoin(db, round.id, T0 + 10_000)).toMatchObject({
      winner: 'heads',
      awarded: 2,
    });
    settleCoin(db, round.id, T0 + 10_001);
    expect(voters.map((u) => getWalletBalance(db, u.id))).toEqual([5, 5, 0]);
  });

  it('QR-065: production ticket rounds retain the legacy season requirement', async () => {
    const { db } = await memoryDb('production');
    expect(() => openCoin(db, 'tickets', 5, 10, T0)).toThrow(
      expect.objectContaining({ code: 'SEASON_NOT_OPEN' }),
    );
  });

  it('does not reward ties or empty votes', async () => {
    const { db } = await memoryDb('demo');
    const u = viewer(db, 1);
    viewer(db, 2);
    const round = openCoin(db, 'qp', 100, 10, T0);
    demoCoinVotes(db, round.id, 1, 1, T0 + 1);
    expect(settleCoin(db, round.id, T0 + 10000)).toMatchObject({ winner: null, awarded: 0 });
    // QR-042 O3: the next round opens once the tie card has left OBS (10 s).
    const empty = openCoin(db, 'qp', 100, 10, T0 + 20000);
    expect(settleCoin(db, empty.id, T0 + 30000)).toMatchObject({ winner: null, awarded: 0 });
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
    // QR-012: real rounds exist, but simulated votes never reach the real database.
    const prod = await memoryDb();
    const real = openCoin(prod.db, 'qp', 100, 10, T0);
    expect(() => demoCoinVotes(prod.db, real.id, 1, 0, T0 + 1)).toThrow();
  });
});

describe('owner decisions 2026-12-07', () => {
  it('earnings start OFF on the real database and ON in demo', async () => {
    const prod = await memoryDb('production', { earnings: 'default' });
    expect(getEarningControls(prod.db)).toEqual({ qp: false, tickets: false });
    const demo = await memoryDb('demo', { earnings: 'default' });
    expect(getEarningControls(demo.db)).toEqual({ qp: true, tickets: true });
  });

  it('audited manual corrections work while both switches are OFF', async () => {
    const { db, config } = await memoryDb('production', { earnings: 'default' });
    const u = viewer(db, 1);
    const season = openDecemberSeason(db);
    adjustQp(db, {
      eventId: 'fix-qp',
      userId: u.id,
      kind: 'giveaway',
      amount: 50,
      actor: 'owner',
      ruleVersion: config.version,
      at: T0 + 1,
      reason: 'redemption error',
    });
    adjustTickets(db, {
      eventId: 'fix-tickets',
      userId: u.id,
      seasonId: season.id,
      amount: 2,
      actor: 'owner',
      at: T0 + 1,
      reason: 'redemption error',
    });
    expect(getQpBalance(db, u.id).giveawayQp).toBe(50);
    expect(getTicketBalance(db, u.id, season.id).tickets).toBe(2);
    // Ordinary earnings stay blocked.
    expect(() =>
      recordQp(db, {
        eventId: 'earn',
        userId: u.id,
        kind: 'giveaway',
        amount: 10,
        source: 'community_event',
        actor: 'test',
        ruleVersion: config.version,
        at: T0 + 2,
      }),
    ).toThrow(expect.objectContaining({ code: 'EARNING_PAUSED' }));
  });

  it('switches can change at any time and every change is audited', async () => {
    const { db } = await memoryDb('production', { earnings: 'default' });
    setEarningControl(db, 'qp', true, 'owner', T0 + 1);
    setEarningControl(db, 'tickets', true, 'owner', T0 + 2);
    setEarningControl(db, 'qp', false, 'owner', T0 + 3);
    expect(getEarningControls(db)).toEqual({ qp: false, tickets: true });
    const changes = db
      .select()
      .from(auditLogs)
      .all()
      .filter((a) => a.action === 'earning.control_changed');
    expect(changes).toHaveLength(3);
    expect(JSON.parse(changes[0]!.payloadJson)).toMatchObject({ afterDrawCommitment: false });
  });
});

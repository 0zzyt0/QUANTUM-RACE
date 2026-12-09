import { describe, expect, it } from 'vitest';
import { getQpBalance, recordQp } from '@quantum-race/quantum-economy';
import {
  adjustTickets,
  awardQuizPodium,
  canTransition,
  cancelSeason,
  formatProbability,
  getTicketBalance,
  lockEntries,
  monthlySeasonWindow,
  redeemTickets,
  seasonStandings,
} from '@quantum-race/ticket-engine';
import type { Db } from '@quantum-race/database';
import { memoryDb, openDecemberSeason, T0, viewer, withConfig, JAN_OPEN } from '../helpers/db.js';

function fund(db: Db, userId: number, giveaway: number, loyalty = 0) {
  if (giveaway)
    recordQp(db, {
      eventId: `fund-g-${userId}-${giveaway}`,
      userId,
      kind: 'giveaway',
      amount: giveaway,
      source: 'demo',
      ruleVersion: 1,
      actor: 't',
      at: T0,
    });
  if (loyalty)
    recordQp(db, {
      eventId: `fund-l-${userId}-${loyalty}`,
      userId,
      kind: 'loyalty',
      amount: loyalty,
      source: 'demo',
      ruleVersion: 1,
      actor: 't',
      at: T0,
    });
}

describe('season lifecycle', () => {
  it('follows the documented state machine', () => {
    expect(canTransition('DRAFT', 'OPEN')).toBe(true);
    expect(canTransition('OPEN', 'ENTRIES_LOCKED')).toBe(true);
    expect(canTransition('ENTRIES_LOCKED', 'OPEN')).toBe(false);
    expect(canTransition('DRAW_FINALIZED', 'CANCELLED')).toBe(false);
    expect(canTransition('COMPLETED', 'OPEN')).toBe(false);
  });

  it('monthly window closes at local midnight of the next month', () => {
    const w = monthlySeasonWindow(T0, 'Europe/Madrid');
    expect(w.closesAt).toBe(JAN_OPEN);
    expect(w.drawAt).toBeGreaterThan(w.closesAt);
  });

  it('only one season can be OPEN at a time', async () => {
    const { db } = await memoryDb();
    openDecemberSeason(db);
    expect(() => openDecemberSeason(db)).toThrow();
  });

  it('cancellation requires a reason', async () => {
    const { db } = await memoryDb();
    const s = openDecemberSeason(db);
    expect(() => cancelSeason(db, s.id, 'admin', '', T0)).toThrow(/reason/);
    expect(cancelSeason(db, s.id, 'admin', 'prize unavailable', T0).state).toBe('CANCELLED');
  });
});

describe('ticket redemption (!reclamar)', () => {
  it('converts 1000 giveaway QP into 1 ticket atomically', async () => {
    const { db, config } = await memoryDb();
    const s = openDecemberSeason(db);
    const v = viewer(db, 1);
    fund(db, v.id, 5500);
    const r = redeemTickets(db, config, {
      eventId: 'm1',
      userId: v.id,
      seasonId: s.id,
      count: 5,
      actor: 'chat',
      at: T0,
    });
    expect(r).toMatchObject({
      status: 'applied',
      tickets: 5,
      fromGiveawayQp: 5,
      giveawayQpSpent: 5000,
      ticketBalance: 5,
    });
    expect(getQpBalance(db, v.id).giveawayQp).toBe(500);
  });

  it('is all-or-nothing when QP is insufficient', async () => {
    const { db, config } = await memoryDb();
    const s = openDecemberSeason(db);
    const v = viewer(db, 1);
    fund(db, v.id, 2999);
    expect(() =>
      redeemTickets(db, config, {
        eventId: 'm1',
        userId: v.id,
        seasonId: s.id,
        count: 3,
        actor: 'chat',
        at: T0,
      }),
    ).toThrow(/not enough/);
    expect(getQpBalance(db, v.id).giveawayQp).toBe(2999);
    expect(getTicketBalance(db, v.id, s.id).tickets).toBe(0);
  });

  it('the same chat message cannot be redeemed twice (no double spend)', async () => {
    const { db, config } = await memoryDb();
    const s = openDecemberSeason(db);
    const v = viewer(db, 1);
    fund(db, v.id, 10_000);
    const input = {
      eventId: 'same-msg',
      userId: v.id,
      seasonId: s.id,
      count: 2,
      actor: 'chat',
      at: T0,
    };
    redeemTickets(db, config, input);
    expect(redeemTickets(db, config, input).status).toBe('duplicate');
    expect(getQpBalance(db, v.id).giveawayQp).toBe(8000);
    expect(getTicketBalance(db, v.id, s.id).tickets).toBe(2);
  });

  it('loyalty QP is NOT usable for tickets while the bonus is disabled (default)', async () => {
    const { db, config } = await memoryDb();
    const s = openDecemberSeason(db);
    const v = viewer(db, 1);
    fund(db, v.id, 0, 100_000);
    expect(() =>
      redeemTickets(db, config, {
        eventId: 'm',
        userId: v.id,
        seasonId: s.id,
        count: 1,
        actor: 'chat',
        at: T0,
      }),
    ).toThrow(/not enough giveaway QP/);
  });

  it('when enabled, loyalty QP buys bonus tickets after giveaway QP, within its cap', async () => {
    const { db, config } = await memoryDb();
    const on = withConfig(config, (c) => {
      c.tickets.loyaltyBonus = {
        enabled: true,
        loyaltyQpPerTicket: 2000,
        maxBonusTicketsPerSeason: 3,
      };
    });
    const s = openDecemberSeason(db);
    const v = viewer(db, 1);
    fund(db, v.id, 2500, 20_000);
    const r = redeemTickets(db, on, {
      eventId: 'm1',
      userId: v.id,
      seasonId: s.id,
      count: 4,
      actor: 'chat',
      at: T0,
    });
    expect(r).toMatchObject({
      fromGiveawayQp: 2,
      fromLoyaltyQp: 2,
      giveawayQpSpent: 2000,
      loyaltyQpSpent: 4000,
    });
    expect(() =>
      redeemTickets(db, on, {
        eventId: 'm2',
        userId: v.id,
        seasonId: s.id,
        count: 2,
        actor: 'chat',
        at: T0,
      }),
    ).toThrow(/bonus ticket limit/);
    expect(getTicketBalance(db, v.id, s.id)).toEqual({ tickets: 4, loyaltyBonusTickets: 2 });
  });

  it('never refuses tickets above the season cap: it is a draw cap (QR-041)', async () => {
    const { db, config } = await memoryDb();
    const capped = withConfig(config, (c) => {
      c.tickets.maxTicketsPerSeason = 3;
    });
    const s = openDecemberSeason(db);
    const v = viewer(db, 1);
    fund(db, v.id, 10_000);
    redeemTickets(db, capped, {
      eventId: 'm1',
      userId: v.id,
      seasonId: s.id,
      count: 4,
      actor: 'chat',
      at: T0,
    });
    expect(getTicketBalance(db, v.id, s.id).tickets).toBe(4);
    const st = seasonStandings(db, s.id, capped);
    expect(st.standings[0]).toMatchObject({ tickets: 4, drawTickets: 3 });
    expect(st.totalTickets).toBe(3);
  });
});

describe('entry lock', () => {
  it('no ticket can be added, removed or modified after ENTRIES_LOCKED', async () => {
    const { db, config } = await memoryDb();
    const s = openDecemberSeason(db);
    const v = viewer(db, 1);
    fund(db, v.id, 5000);
    redeemTickets(db, config, {
      eventId: 'm1',
      userId: v.id,
      seasonId: s.id,
      count: 2,
      actor: 'chat',
      at: T0,
    });
    lockEntries(db, s.id, 'admin', T0);

    expect(() =>
      redeemTickets(db, config, {
        eventId: 'm2',
        userId: v.id,
        seasonId: s.id,
        count: 1,
        actor: 'chat',
        at: T0,
      }),
    ).toThrow(/ENTRIES_LOCKED/);
    expect(() =>
      adjustTickets(db, {
        eventId: 'adm',
        userId: v.id,
        seasonId: s.id,
        amount: 10,
        reason: 'favoritism',
        actor: 'admin',
        at: T0,
      }),
    ).toThrow();
    // Even raw SQL is refused by database triggers.
    expect(() =>
      db.$client.exec(`UPDATE ticket_balances SET tickets = 999 WHERE user_id = ${v.id}`),
    ).toThrow(/SEASON_LOCKED/);
    expect(() => db.$client.exec(`DELETE FROM ticket_balances`)).toThrow(/APPEND_ONLY/);
    expect(getTicketBalance(db, v.id, s.id).tickets).toBe(2);
  });
});

describe('quiz podium rewards', () => {
  it('awards 6/4/2 from server config, ignoring any client-supplied amounts', async () => {
    const { db, config } = await memoryDb();
    const s = openDecemberSeason(db);
    const [a, b, c, d] = [viewer(db, 1), viewer(db, 2), viewer(db, 3), viewer(db, 4)];
    const r = awardQuizPodium(db, config, {
      eventId: 'quiz-result-0001',
      quizId: 'quiz-2026-001',
      seasonId: s.id,
      completedAt: T0,
      at: T0,
      results: [
        { userId: a.id, position: 1, score: 950 },
        { userId: b.id, position: 2, score: 820 },
        { userId: c.id, position: 3, score: 740 },
        { userId: d.id, position: 4, score: 100 },
      ],
    });
    expect(r.awarded).toEqual([
      { userId: a.id, tickets: 6 },
      { userId: b.id, tickets: 4 },
      { userId: c.id, tickets: 2 },
    ]);
    expect(getTicketBalance(db, d.id, s.id).tickets).toBe(0);
  });

  it('duplicate quiz results never issue additional tickets', async () => {
    const { db, config } = await memoryDb();
    const s = openDecemberSeason(db);
    const a = viewer(db, 1);
    const input = {
      eventId: 'e1',
      quizId: 'q1',
      seasonId: s.id,
      completedAt: T0,
      at: T0,
      results: [{ userId: a.id, position: 1, score: 1 }],
    };
    awardQuizPodium(db, config, input);
    expect(awardQuizPodium(db, config, input).status).toBe('duplicate');
    expect(awardQuizPodium(db, config, { ...input, eventId: 'e2' }).status).toBe('duplicate');
    expect(getTicketBalance(db, a.id, s.id).tickets).toBe(6);
  });

  it('rejects duplicate positions or participants', async () => {
    const { db, config } = await memoryDb();
    const s = openDecemberSeason(db);
    const a = viewer(db, 1);
    const b = viewer(db, 2);
    expect(() =>
      awardQuizPodium(db, config, {
        eventId: 'e',
        quizId: 'q',
        seasonId: s.id,
        completedAt: T0,
        at: T0,
        results: [
          { userId: a.id, position: 1, score: 1 },
          { userId: b.id, position: 1, score: 1 },
        ],
      }),
    ).toThrow(/duplicate/);
    expect(() =>
      awardQuizPodium(db, config, {
        eventId: 'e',
        quizId: 'q',
        seasonId: s.id,
        completedAt: T0,
        at: T0,
        results: [
          { userId: a.id, position: 1, score: 1 },
          { userId: a.id, position: 2, score: 1 },
        ],
      }),
    ).toThrow(/duplicate/);
  });
});

describe('probabilities', () => {
  it('are exact ticket ratios, formatted from integers', async () => {
    const { db, config } = await memoryDb();
    const s = openDecemberSeason(db);
    const tickets = [50, 25, 15, 9, 1];
    tickets.forEach((t, i) => {
      const v = viewer(db, i);
      fund(db, v.id, t * 1000);
      redeemTickets(db, config, {
        eventId: `m${i}`,
        userId: v.id,
        seasonId: s.id,
        count: t,
        actor: 'chat',
        at: T0,
      });
    });
    const { standings, totalTickets } = seasonStandings(db, s.id);
    expect(totalTickets).toBe(100);
    expect(standings.map((x) => formatProbability(x.tickets, totalTickets))).toEqual([
      '50.00',
      '25.00',
      '15.00',
      '9.00',
      '1.00',
    ]);
    expect(formatProbability(1, 3, 4)).toBe('33.3333');
    expect(formatProbability(2, 3, 2)).toBe('66.67');
    expect(formatProbability(1, 10_000_000_000, 6)).toBe('0.000000');
  });
});

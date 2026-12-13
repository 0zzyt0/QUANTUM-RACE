import { randomUUID } from 'node:crypto';
import {
  prepareRecreationalRace,
  bindRecreationalRace,
  recordRecreationalFinish,
  settleRecreationalRace,
} from '../../apps/desktop/src/main/recreational-race';
import { describe, it, expect } from 'vitest';
import {
  getLatestConfig,
  pseudonymizeDemoViewer,
  setViewerBlocked,
  verifyAuditChain,
  type Db,
} from '@quantum-race/database';
import {
  getCommitment,
  precommitDraw,
  lockWithSnapshot,
  type SeedVault,
} from '@quantum-race/giveaway-engine';
import { getQpBalance, recordQp } from '@quantum-race/quantum-economy';
import {
  createSeason,
  getSeason,
  getWalletBalance,
  getTicketBalance,
  recordWalletMovement,
  awardCommunityTickets,
  awardStandaloneQuizPodium,
  redeemWalletTickets,
  redeemTickets,
  lockEntries,
} from '@quantum-race/ticket-engine';
import * as svc from '../../apps/desktop/src/main/services.js';
import { openSimpleGiveaway } from '../../apps/desktop/src/main/simple-giveaway.js';
import { openCoin, demoCoinVotes, settleCoin } from '../../apps/desktop/src/main/coin.js';
import { leaderboards } from '../../apps/desktop/src/main/leaderboards.js';
import { handleWalletDemoChat } from '../../apps/desktop/src/main/chat.js';
import { T0, JAN_OPEN, memoryDb, viewer, openDecemberSeason } from '../helpers/db.js';

const vault: SeedVault = { seal: (s) => s.toString('hex'), unseal: (x) => Buffer.from(x, 'hex') };
const cutoff = T0 + 3600000;
function start(db: Db, opensAt = T0 + 10) {
  return openSimpleGiveaway(
    db,
    vault,
    {
      name: 'Wallet',
      prize: { name: 'Demo', description: 'Rehearsal', value: '', instructions: '' },
      opensAt,
      cutoffAt: cutoff,
      drawAt: cutoff + 3600000,
      template: {},
      image: null,
    },
    T0 + 10,
  );
}
const credit = (db: Db, userId: number, kind: 'giveaway' | 'loyalty', amount: number, at = T0) =>
  recordQp(db, {
    eventId: kind + userId + '-' + at,
    userId,
    kind,
    amount,
    source: 'demo',
    actor: 'test',
    ruleVersion: getLatestConfig(db).version,
    at,
  });
async function active() {
  const { db } = await memoryDb('demo');
  const u = viewer(db, 1);
  const context = { userId: u.id, mode: 'demo' as const, twitchUserId: u.twitchUserId };
  const rules = svc.enablePermanentQp(db, T0 + 1);
  credit(db, u.id, 'giveaway', 600, T0 + 2);
  credit(db, u.id, 'loyalty', 9400, T0 + 2);
  svc.manualWalletRedeem(
    db,
    { ...context, count: 10, rate: 1000, ruleVersion: rules.version },
    T0 + 3,
  );
  const seasonId = start(db).id;
  const move = (direction: 'reserve' | 'release', count: number, at = T0 + 20) =>
    svc.manualWalletParticipation(db, { ...context, seasonId, count, direction }, at);
  return { db, u, seasonId, move, context };
}

describe('QR-065 wallet accounting review', () => {
  it('keeps a recreational race and its prize independent when the draw is cancelled', async () => {
    const { db, u, seasonId, move } = await active();
    const other = viewer(db, 2, true);
    const another = viewer(db, 3, true);
    move('reserve', 4);
    const race = prepareRecreationalRace(
      db,
      { userIds: [other.id, another.id], reward: 'tickets', amount: 5 },
      T0 + 30,
    );
    const session = randomUUID();
    bindRecreationalRace(db, race.id, session, T0 + 31);
    svc.seasonOps.cancel(db, vault, seasonId, 'cancel only draw', T0 + 32);
    recordRecreationalFinish(db, race.id, session, T0 + 33);
    settleRecreationalRace(db, race.id, session, T0 + 34);
    settleRecreationalRace(db, race.id, session, T0 + 35);
    expect(getWalletBalance(db, race.winnerId)).toBe(5);
    expect(getWalletBalance(db, u.id)).toBe(10);
    expect(getTicketBalance(db, race.winnerId, seasonId).tickets).toBe(0);
    expect(verifyAuditChain(db).ok).toBe(true);
  });
  it('preserves a mixed QP debit and conserves tickets through release, reset, pause and verified cancellation', async () => {
    const { db, u, seasonId, move, context } = await active();
    expect(getQpBalance(db, u.id)).toMatchObject({ giveawayQp: 0, loyaltyQp: 0 });
    move('reserve', 8);
    move('release', 2);
    svc.resetViewerBalances(
      db,
      { ...context, reason: 'free only', qp: false, wallet: true, tickets: false },
      T0 + 21,
    );
    expect(getWalletBalance(db, u.id)).toBe(0);
    expect(svc.controlWalletParticipation(db, seasonId, true, T0 + 22).refunded).toBe(6);
    expect(() => move('reserve', 1, T0 + 23)).toThrow();
    svc.controlWalletParticipation(db, seasonId, false, T0 + 24);
    move('reserve', 4, T0 + 25);
    expect(() => move('release', 1, cutoff)).toThrow();
    lockWithSnapshot(db, { seasonId, actor: 'test', at: cutoff });
    expect(() => move('release', 1, cutoff + 1)).toThrow();
    svc.seasonOps.cancel(db, vault, seasonId, 'cancel rehearsal', cutoff + 2);
    expect(getWalletBalance(db, u.id)).toBe(6);
    expect(svc.walletRecoveryPreview(db)[0]?.tickets).toBe(0);
    expect(verifyAuditChain(db).ok).toBe(true);
  });
  it('keeps scheduled giveaways on the atomic opening path', async () => {
    const { db } = await memoryDb('demo');
    const s = start(db, T0 + 120000);
    expect(s.state).toBe('DRAFT');
    expect(svc.getStandings(db, s.id).canOpen).toBe(false);
    expect(svc.getDashboard(db, T0 + 20).legacySimulationBlocked).toBe(true);
    expect(() => svc.seasonOps.open(db, s.id, T0 + 120000)).toThrow();
    expect(() => svc.demoTicks(db, 1, T0 + 20)).toThrow();
    expect(() => svc.demoSeed(db, 10, 'equal', T0 + 20)).toThrow();
    expect(getSeason(db, s.id).state).toBe('DRAFT');
    expect(getCommitment(db, s.id)).toBeNull();
  });
  it('prevents a quick rehearsal from silently cancelling a committed giveaway', async () => {
    const { db, u, seasonId, move } = await active();
    move('reserve', 8);
    expect(() => svc.demoQuickSeason(db, T0 + 30)).toThrow();
    expect(getSeason(db, seasonId).state).toBe('OPEN');
    expect(getWalletBalance(db, u.id)).toBe(2);
    expect(getTicketBalance(db, u.id, seasonId).tickets).toBe(8);
  });
  it('keeps legacy demo writes out of a paused wallet giveaway', async () => {
    const { db, u, seasonId } = await active();
    expect(svc.listViewers(db, '', 10, 0).seasonId).toBeNull();
    credit(db, u.id, 'giveaway', 30000, T0 + 21);
    svc.controlWalletParticipation(db, seasonId, true, T0 + 22);
    expect(() => svc.demoTicks(db, 1, T0 + 30)).toThrow();
    expect(() => svc.demoSeed(db, 10, 'equal', T0 + 30)).toThrow();
    expect(() =>
      svc.manualTicketAdjust(db, { userId: u.id, amount: 10, reason: 'test correction' }, T0 + 31),
    ).toThrow();
    expect(getTicketBalance(db, u.id, seasonId).tickets).toBe(0);
    expect(getQpBalance(db, u.id).giveawayQp).toBe(30000);
  });
  it('applies the blacklist inside nested transactions, keeping refunds available', async () => {
    const { db, u, move } = await active();
    const other = viewer(db, 2);
    setViewerBlocked(db, other.login, true, T0 + 20);
    move('reserve', 3, T0 + 21);
    setViewerBlocked(db, u.login, true, T0 + 22);
    expect(() => move('reserve', 1, T0 + 23)).toThrow('viewer is blocked');
    move('release', 3, T0 + 24);
    expect(getWalletBalance(db, u.id)).toBe(10);
  });
  it('counts new wallet credits once and excludes reservations and refunds from charts', async () => {
    const { db, u, seasonId, move } = await active();
    move('reserve', 4);
    move('release', 4);
    move('reserve', 4);
    svc.seasonOps.cancel(db, vault, seasonId, 'test refund', T0 + 21);
    awardCommunityTickets(
      db,
      getLatestConfig(db),
      {
        eventId: 'coin:round:1',
        userId: u.id,
        seasonId,
        amount: 3,
        reference: 'coin',
        actor: 'test',
        at: T0 + 22,
      },
      { toWallet: true },
    );
    expect(svc.getDashboard(db, T0 + 23).dailyTickets.at(-1)?.tickets).toBe(13);
    expect(leaderboards(db, T0 + 23).boards.find((b) => b.key === 'coin')?.rows[0]?.value).toBe(1);
  });
  it('enforces the same frozen-season check in Settings and permanent QP activation', async () => {
    const { db, config } = await memoryDb('demo');
    const s = openDecemberSeason(db);
    lockEntries(db, s.id, 'test', s.closesAt);
    expect(() => svc.enablePermanentQp(db, s.closesAt + 1)).toThrow();
    expect(() =>
      svc.applyRulesChange(
        db,
        { ...config, tickets: { ...config.tickets, unifiedQp: true } },
        config.version,
        s.closesAt + 1,
      ),
    ).toThrow();
  });
  it('rejects unsafe combined balances both during activation and on later credits', async () => {
    const { db, config } = await memoryDb('demo');
    const id = viewer(db, 10).id;
    credit(db, id, 'giveaway', Number.MAX_SAFE_INTEGER);
    credit(db, id, 'loyalty', 1);
    expect(() =>
      svc.applyRulesChange(
        db,
        { ...config, tickets: { ...config.tickets, unifiedQp: true } },
        config.version,
        T0 + 2,
      ),
    ).toThrow();
    const second = await memoryDb('demo');
    const id2 = viewer(second.db, 11).id;
    svc.enablePermanentQp(second.db, T0 + 1);
    credit(second.db, id2, 'giveaway', Number.MAX_SAFE_INTEGER, T0 + 2);
    expect(() => credit(second.db, id2, 'loyalty', 1, T0 + 3)).toThrow();
    expect(getQpBalance(second.db, id2).loyaltyQp).toBe(0);
  });
  it('charges simulated redemption at send time and never applies a receipt twice', async () => {
    const { db } = await memoryDb('demo');
    const u = viewer(db, 12);
    const config = svc.enablePermanentQp(db, T0 + 1);
    credit(db, u.id, 'loyalty', 3000, T0 + 2);
    svc.applyRulesChange(
      db,
      { ...config, tickets: { ...config.tickets, giveawayQpPerTicket: 2000 } },
      config.version,
      T0 + 4,
    );
    const input = {
      messageId: 'delayed',
      chatter: u,
      command: { command: 'redeem' as const, alias: 'reclamar', arg: 'none' as const, count: null },
      sentAt: T0 + 3,
      at: T0 + 5,
    };
    expect(handleWalletDemoChat(db, input, (k) => k)).toBe('walletChat.redeemed');
    expect(handleWalletDemoChat(db, input, (k) => k)).toBeNull();
    expect(getQpBalance(db, u.id).loyaltyQp).toBe(2000);
    expect(getWalletBalance(db, u.id)).toBe(1);
  });
  it('rolls back both QP debits if a wallet credit exceeds the exact range', async () => {
    const { db } = await memoryDb('demo');
    const userId = viewer(db, 13).id;
    const cfg = svc.enablePermanentQp(db, T0 + 1);
    const base = { actor: 'test', userId, at: T0 + 2 };
    credit(db, userId, 'giveaway', 300, T0 + 2);
    credit(db, userId, 'loyalty', 700, T0 + 2);
    recordWalletMovement(db, {
      ...base,
      eventId: 'full',
      amount: Number.MAX_SAFE_INTEGER,
      source: 'test',
    });
    expect(() =>
      redeemWalletTickets(db, cfg, { ...base, count: 1, eventId: 'overflow' }),
    ).toThrow();
    expect(getQpBalance(db, userId)).toMatchObject({ giveawayQp: 300, loyaltyQp: 700 });
    expect(getWalletBalance(db, userId)).toBe(Number.MAX_SAFE_INTEGER);
  });
  it('refuses a replay that changes a legacy redemption recipient or quantity', async () => {
    const { db } = await memoryDb('demo');
    const cfg = svc.enablePermanentQp(db, T0 + 1);
    const userId = viewer(db, 14).id;
    const other = viewer(db, 15).id;
    const seasonId = openDecemberSeason(db).id;
    credit(db, userId, 'loyalty', 2000, T0 + 2);
    const input = { userId, eventId: 'legacy', count: 2, actor: 'test', at: T0 + 3 };
    redeemTickets(db, cfg, { ...input, seasonId });
    expect(redeemWalletTickets(db, cfg, input).status).toBe('duplicate');
    expect(() => redeemWalletTickets(db, cfg, { ...input, userId: other })).toThrow();
    expect(() => redeemWalletTickets(db, cfg, { ...input, count: 1 })).toThrow();
  });
  it('reserves enough exact wallet capacity to refund every participant', async () => {
    const { db, u, seasonId, move, context } = await active();
    const max = Number.MAX_SAFE_INTEGER;
    svc.setFreeBalance(
      db,
      { ...context, kind: 'wallet', target: max, reason: 'boundary' },
      T0 + 20,
    );
    move('reserve', max, T0 + 21);
    expect(() =>
      svc.manualWalletAdjust(db, { ...context, amount: 1, reason: 'too much' }, T0 + 22),
    ).toThrow();
    const second = viewer(db, 22);
    const other = { mode: 'demo' as const, userId: second.id, twitchUserId: second.twitchUserId };
    svc.manualWalletAdjust(db, { ...other, amount: 1, reason: 'one ticket' }, T0 + 23);
    expect(() =>
      svc.manualWalletParticipation(
        db,
        { ...other, seasonId, direction: 'reserve', count: 1 },
        T0 + 24,
      ),
    ).toThrow();
    expect(getWalletBalance(db, second.id)).toBe(1);
    expect(svc.controlWalletParticipation(db, seasonId, true, T0 + 25).refunded).toBe(max);
    expect(getWalletBalance(db, u.id)).toBe(max);
  });
  it('keeps spendable and fully reserved wallets reachable during masking', async () => {
    const { db, u, move } = await active();
    expect(() => pseudonymizeDemoViewer(db, u.twitchUserId, T0 + 19)).toThrow();
    move('reserve', 10);
    expect(() => pseudonymizeDemoViewer(db, u.twitchUserId, T0 + 21)).toThrow();
    move('release', 10, T0 + 22);
    expect(getWalletBalance(db, u.id)).toBe(10);
  });
  it('keeps the production wallet disabled', async () => {
    const { db, config } = await memoryDb('production');
    const u = viewer(db, 25);
    expect(() => svc.enablePermanentQp(db, T0 + 1)).toThrow();
    expect(() =>
      redeemWalletTickets(db, config, {
        eventId: 'prod',
        count: 1,
        userId: u.id,
        actor: 'test',
        at: T0 + 2,
      }),
    ).toThrow();
    expect(() => svc.walletRecoveryPreview(db)).toThrow();
    expect(getWalletBalance(db, u.id)).toBe(0);
  });
  it('does not strand delayed coin or quiz credits after a profile is masked', async () => {
    const { db, config } = await memoryDb('demo');
    const u = viewer(db, 30);
    const round = openCoin(db, 'tickets', 3, 60, T0);
    demoCoinVotes(db, round.id, 1, 0, T0 + 1);
    pseudonymizeDemoViewer(db, u.twitchUserId, T0 + 2);
    expect(settleCoin(db, round.id, T0 + 60000).awarded).toBe(0);
    const result = awardStandaloneQuizPodium(db, config, {
      eventId: 'pending',
      quizId: 'pending',
      completedAt: T0 + 1,
      at: T0 + 60001,
      results: [{ userId: u.id, position: 1, score: 10 }],
    });
    expect(result.awarded).toEqual([{ userId: u.id, tickets: 0 }]);
    expect(getWalletBalance(db, u.id)).toBe(0);
  });
  it('keeps legacy demo tools available on ordinary monthly seasons', async () => {
    const { db } = await memoryDb('demo');
    const draft = svc.createMonthly(db, 'demo prize', T0);
    expect(svc.getStandings(db, draft.id).canOpen).toBe(true);
    svc.seasonOps.open(db, draft.id, T0);
    expect(svc.getDashboard(db, T0).legacySimulationBlocked).toBe(false);
    expect(svc.demoSeed(db, 10, 'equal', T0).viewers).toBe(10);
  });
  it('still opens a legacy production successor after a frozen snapshot', async () => {
    const { db } = await memoryDb('production');
    const seasonId = openDecemberSeason(db).id;
    const u = viewer(db, 32);
    svc.manualTicketAdjust(db, { userId: u.id, amount: 2, reason: 'test snapshot' }, T0);
    precommitDraw(db, vault, { seasonId, actor: 'owner', at: T0 + 1 });
    lockWithSnapshot(db, { seasonId, actor: 'owner', at: JAN_OPEN });
    const next = createSeason(db, {
      name: 'January',
      opensAt: JAN_OPEN,
      closesAt: JAN_OPEN + 3600000,
      drawAt: JAN_OPEN + 7200000,
      timezone: 'Europe/Madrid',
      actor: 'owner',
      at: JAN_OPEN,
    });
    expect(svc.seasonOps.open(db, next.id, JAN_OPEN)?.state).toBe('OPEN');
    expect(getTicketBalance(db, u.id, next.id).tickets).toBe(0);
  });
});

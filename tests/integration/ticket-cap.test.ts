/**
 * QR-041 (owner decision 2026-12-07): the season ticket cap is a DRAW cap.
 * Tickets are always delivered in full; at most `maxTicketsPerSeason` count in
 * the month's draw; the surplus is carried to the next season when it opens.
 */
import { describe, expect, it } from 'vitest';
import {
  getSnapshot,
  lockWithSnapshot,
  precommitDraw,
  roundReleaseUnixMs,
  type SeedVault,
} from '@quantum-race/giveaway-engine';
import {
  awardCommunityTickets,
  awardQuizPodium,
  cancelSeason,
  carryOverInto,
  createSeason,
  getTicketBalance,
  lockEntries,
  openSeasonWithCarryOver,
  redeemTickets,
  seasonStandings,
} from '@quantum-race/ticket-engine';
import { recordQp } from '@quantum-race/quantum-economy';
import { getActiveConfig, saveConfig, setEarningControl, type Db } from '@quantum-race/database';
import { memoryDb, viewer } from '../helpers/db.js';
import * as svc from '../../apps/desktop/src/main/services';

const RELEASE = Number(roundReleaseUnixMs(5_000_000n));
const SCHEDULED = RELEASE - 1;
const CUTOFF = SCHEDULED - 3_600_000;
const OPENS = CUTOFF - 10 * 86_400_000;
const DURING = CUTOFF - 86_400_000;
const NEXT_OPENS = CUTOFF + 2 * 3_600_000;
const vault: SeedVault = {
  seal: (s) => `test:${s.toString('hex')}`,
  unseal: (x) => Buffer.from(x.slice(5), 'hex'),
};

function season(db: Db, name: string, opensAt: number, closesAt: number, drawAt: number) {
  return createSeason(db, {
    name,
    opensAt,
    closesAt,
    drawAt,
    timezone: 'Europe/Madrid',
    actor: 't',
    at: opensAt,
  });
}

async function withCap(cap: number | null) {
  const { db } = await memoryDb();
  const c = getActiveConfig(db, OPENS);
  saveConfig(db, { ...c, tickets: { ...c.tickets, maxTicketsPerSeason: cap } }, 'owner', OPENS - 1);
  const config = getActiveConfig(db, OPENS);
  const feb = season(db, 'Feb', OPENS, CUTOFF, SCHEDULED);
  openSeasonWithCarryOver(db, feb.id, 'owner', OPENS);
  const give = (n: number, i: number) => {
    const v = viewer(db, i + 1);
    recordQp(db, {
      eventId: `f${i}`,
      userId: v.id,
      kind: 'giveaway',
      amount: n * 1000,
      source: 'demo',
      ruleVersion: config.version,
      actor: 't',
      at: DURING,
    });
    redeemTickets(db, config, {
      eventId: `r${i}`,
      userId: v.id,
      seasonId: feb.id,
      count: n,
      actor: 'chat',
      at: DURING,
    });
    return v.id;
  };
  return { db, config, feb, give };
}

describe('QR-041 draw cap with carry-over', () => {
  it('delivers every ticket in full above the cap (redeem, QUIZ!, community)', async () => {
    const { db, config, feb, give } = await withCap(10);
    const a = give(25, 0); // redeem 25 with a cap of 10: never refused
    awardQuizPodium(db, config, {
      eventId: 'quiz-1',
      quizId: 'q1',
      seasonId: feb.id,
      completedAt: DURING + 1,
      results: [{ userId: a, position: 1, score: 1 }],
      actor: 'quiz',
      at: DURING + 1,
    } as never);
    awardCommunityTickets(db, config, {
      eventId: 'coin:x:1',
      userId: a,
      seasonId: feb.id,
      amount: 7,
      reference: 'x',
      actor: 'system',
      at: DURING + 2,
    });
    expect(getTicketBalance(db, a, feb.id).tickets).toBe(25 + 6 + 7);
    const st = seasonStandings(db, feb.id, config);
    expect(st.standings[0]).toMatchObject({ tickets: 38, drawTickets: 10 });
    expect(st.totalTickets).toBe(10);
  });

  it('the draw snapshot counts at most the cap; the surplus carries to next month once', async () => {
    const { db, feb, give } = await withCap(10);
    const big = give(25, 0);
    const small = give(4, 1);
    precommitDraw(db, vault, { seasonId: feb.id, actor: 'owner', at: DURING });
    lockWithSnapshot(db, { seasonId: feb.id, actor: 'owner', at: CUTOFF });
    const snap = getSnapshot(db, feb.id)!;
    expect(snap.snapshotText).toContain('pilot1\t10\n');
    expect(snap.snapshotText).toContain('pilot2\t4\n');
    expect(snap.totalTickets).toBe('14');

    const mar = season(
      db,
      'Mar',
      NEXT_OPENS,
      NEXT_OPENS + 20 * 86_400_000,
      NEXT_OPENS + 21 * 86_400_000,
    );
    setEarningControl(db, 'tickets', false, 'owner', NEXT_OPENS - 1); // carry is not an earning
    const { carried } = openSeasonWithCarryOver(db, mar.id, 'owner', NEXT_OPENS);
    expect(carried).toEqual({ fromSeasonId: feb.id, viewers: 1, tickets: 15 });
    expect(getTicketBalance(db, big, mar.id).tickets).toBe(15);
    expect(getTicketBalance(db, small, mar.id).tickets).toBe(0);
    // Idempotent: running it again carries nothing more.
    expect(carryOverInto(db, mar.id, NEXT_OPENS + 1).tickets).toBe(0);
    expect(getTicketBalance(db, big, mar.id).tickets).toBe(15);
  });

  it('without a cap everything counts and nothing carries', async () => {
    const { db, feb, give } = await withCap(null);
    give(25, 0);
    precommitDraw(db, vault, { seasonId: feb.id, actor: 'owner', at: DURING });
    lockWithSnapshot(db, { seasonId: feb.id, actor: 'owner', at: CUTOFF });
    const mar = season(
      db,
      'Mar',
      NEXT_OPENS,
      NEXT_OPENS + 20 * 86_400_000,
      NEXT_OPENS + 21 * 86_400_000,
    );
    expect(openSeasonWithCarryOver(db, mar.id, 'owner', NEXT_OPENS).carried.tickets).toBe(0);
  });

  it('a cancelled season carries nothing', async () => {
    const { db, feb, give } = await withCap(10);
    give(25, 0);
    cancelSeason(db, feb.id, 'owner', 'test', DURING + 1);
    const mar = season(
      db,
      'Mar',
      NEXT_OPENS,
      NEXT_OPENS + 20 * 86_400_000,
      NEXT_OPENS + 21 * 86_400_000,
    );
    expect(openSeasonWithCarryOver(db, mar.id, 'owner', NEXT_OPENS).carried).toMatchObject({
      fromSeasonId: feb.id,
      tickets: 0,
    });
  });

  // --- ChatGPT cross-review C1–C4 ---------------------------------------

  it('C1/C2: the cap is frozen once the draw is committed', async () => {
    const { db, feb, give } = await withCap(10);
    give(25, 0);
    precommitDraw(db, vault, { seasonId: feb.id, actor: 'owner', at: DURING });
    const next = structuredClone(getActiveConfig(db, DURING));
    next.tickets.maxTicketsPerSeason = 50;
    const plan = svc.planRulesChange(db, next, DURING + 1);
    expect(plan).toMatchObject({ changesDrawCap: true, openSeason: { drawCommitted: true } });
    expect(() => svc.assertRulesChangeAllowed(plan)).toThrow(/DRAW_CAP_FROZEN/);
    // Before the commitment the same change is allowed.
    const { db: db2, feb: feb2, give: give2 } = await withCap(10);
    give2(25, 0);
    const next2 = structuredClone(getActiveConfig(db2, DURING));
    next2.tickets.maxTicketsPerSeason = 50;
    expect(() =>
      svc.assertRulesChangeAllowed(svc.planRulesChange(db2, next2, DURING)),
    ).not.toThrow();
    expect(feb2.id).toBeGreaterThan(0);
  });

  it('C2: a cap altered behind the services after precommit makes the lock fail closed', async () => {
    const { db, feb, give } = await withCap(10);
    give(25, 0);
    precommitDraw(db, vault, { seasonId: feb.id, actor: 'owner', at: DURING });
    const c = getActiveConfig(db, DURING);
    saveConfig(db, { ...c, tickets: { ...c.tickets, maxTicketsPerSeason: 20 } }, 'x', DURING + 1);
    expect(() => lockWithSnapshot(db, { seasonId: feb.id, actor: 'owner', at: CUTOFF })).toThrow(
      /draw cap changed after the commitment/,
    );
    expect(getSnapshot(db, feb.id)).toBeNull();
  });

  it('C3: standings of a snapshotted season use the snapshot, not the current rules', async () => {
    const { db, feb, give } = await withCap(10);
    give(25, 0);
    give(4, 1);
    precommitDraw(db, vault, { seasonId: feb.id, actor: 'owner', at: DURING });
    lockWithSnapshot(db, { seasonId: feb.id, actor: 'owner', at: CUTOFF });
    const c = getActiveConfig(db, CUTOFF);
    saveConfig(
      db,
      { ...c, tickets: { ...c.tickets, maxTicketsPerSeason: 2 } },
      'owner',
      CUTOFF + 1,
    );
    const st = seasonStandings(db, feb.id, getActiveConfig(db, CUTOFF + 2));
    expect(st.standings.map((r) => [r.tickets, r.drawTickets])).toEqual([
      [25, 10],
      [4, 4],
    ]);
    expect(st.totalTickets).toBe(14);
  });

  it('C4: carries only from the immediate predecessor (3 seasons)', async () => {
    const { db, feb, give } = await withCap(10);
    const big = give(25, 0);
    precommitDraw(db, vault, { seasonId: feb.id, actor: 'owner', at: DURING });
    lockWithSnapshot(db, { seasonId: feb.id, actor: 'owner', at: CUTOFF });
    const M = 30 * 86_400_000;
    // March is opened and cancelled: April must NOT reach back to February.
    const mar = season(db, 'Mar', NEXT_OPENS, NEXT_OPENS + 20 * 86_400_000, NEXT_OPENS + M);
    expect(openSeasonWithCarryOver(db, mar.id, 'owner', NEXT_OPENS).carried.tickets).toBe(15);
    cancelSeason(db, mar.id, 'owner', 'test', NEXT_OPENS + 1);
    const apr = season(
      db,
      'Apr',
      NEXT_OPENS + M,
      NEXT_OPENS + M + 20 * 86_400_000,
      NEXT_OPENS + 2 * M,
    );
    expect(openSeasonWithCarryOver(db, apr.id, 'owner', NEXT_OPENS + M).carried).toEqual({
      fromSeasonId: mar.id,
      viewers: 0,
      tickets: 0,
    });
    expect(getTicketBalance(db, big, apr.id).tickets).toBe(0);
    // A DRAFT season that was never opened is not a predecessor.
    const draft = season(db, 'Draft', NEXT_OPENS + M + 1, NEXT_OPENS + M + 2, NEXT_OPENS + M + 3);
    expect(draft.state).toBe('DRAFT');
  });

  it('C4: refuses a non-OPEN target and a predecessor locked without snapshot', async () => {
    const { db, feb, give } = await withCap(10);
    give(25, 0);
    const mar = season(
      db,
      'Mar',
      NEXT_OPENS,
      NEXT_OPENS + 20 * 86_400_000,
      NEXT_OPENS + 21 * 86_400_000,
    );
    // Target still DRAFT.
    expect(() => carryOverInto(db, mar.id, NEXT_OPENS)).toThrow(/OPEN season/);
    // Locked through the bare ticket lock (no draw snapshot): fail closed.
    lockEntries(db, feb.id, 'owner', CUTOFF);
    expect(() => openSeasonWithCarryOver(db, mar.id, 'owner', NEXT_OPENS)).toThrow(
      /without a draw snapshot/,
    );
    expect(getActiveSeasonState(db, mar.id)).toBe('DRAFT');
  });
});

function getActiveSeasonState(db: Db, id: number): string {
  return db.$client
    .prepare('SELECT state FROM giveaway_seasons WHERE id = ?')
    .pluck()
    .get(id) as string;
}

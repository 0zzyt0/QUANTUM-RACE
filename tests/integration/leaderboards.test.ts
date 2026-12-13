/**
 * QR-054 — leaderboards: the five boards, competition ranking, the OBS
 * projection (names and numbers only) and the leaderboard overlay scope.
 */
import { afterEach, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import WebSocket from 'ws';
import { getActiveConfig, saveConfig, type Db } from '@quantum-race/database';
import { reconcileBalances, recordQp } from '@quantum-race/quantum-economy';
import {
  awardCommunityTickets,
  awardQuizPodium,
  awardStandaloneQuizPodium,
} from '@quantum-race/ticket-engine';
import { LeaderboardHub, SessionHub, startOverlayServer } from '@quantum-race/overlay-server';
import { leaderboardPublic, leaderboards } from '../../apps/desktop/src/main/leaderboards';
import { memoryDb, openDecemberSeason, T0, viewer } from '../helpers/db.js';

async function setup() {
  const { db } = await memoryDb('demo');
  const season = openDecemberSeason(db);
  const ids = Array.from({ length: 5 }, (_, i) => viewer(db, i + 1).id);
  const cfg = getActiveConfig(db, T0);
  const tickets = (u: number, n: number, tag: string) =>
    awardCommunityTickets(db, cfg, {
      eventId: `t:${tag}`,
      userId: u,
      seasonId: season.id,
      amount: n,
      reference: tag,
      actor: 'owner',
      at: T0 + 10,
    });
  const qp = (u: number, kind: 'giveaway' | 'loyalty', n: number, eventId: string) =>
    recordQp(db, {
      eventId,
      userId: u,
      kind,
      amount: n,
      source: 'community_event',
      actor: 'system',
      ruleVersion: cfg.version,
      at: T0 + 10,
    });
  return { db, season, ids, cfg, tickets, qp };
}

const board = (db: Db, key: string) =>
  leaderboards(db, T0 + 100).boards.find((b) => b.key === key)!;

describe('QR-054 leaderboards', () => {
  it('QR-066: combines wallet and historical podiums once on desktop and OBS', async () => {
    const { db, season, ids, cfg } = await setup();
    const round = (id: string, order: number[]) => ({
      quizId: id,
      eventId: 'game-' + id,
      completedAt: T0,
      at: T0 + 20,
      results: order.map((userId, i) => ({ userId, position: i + 1, score: 100 - i })),
    });
    awardQuizPodium(db, cfg, { ...round('old', [ids[0]!, ids[1]!]), seasonId: season.id });
    const payout = round('new', [ids[1]!, ids[0]!, ids[2]!]);
    expect(awardStandaloneQuizPodium(db, cfg, payout).status).toBe('applied');
    expect(awardStandaloneQuizPodium(db, cfg, payout).status).toBe('duplicate');
    awardStandaloneQuizPodium(db, cfg, round('another', [ids[1]!]));
    const expected = [
      { rank: 1, name: 'Pilot2', value: 2, extra: 3 },
      { rank: 2, name: 'Pilot1', value: 1, extra: 2 },
      { rank: 3, name: 'Pilot3', value: 0, extra: 1 },
    ];
    expect(board(db, 'quiz').rows).toEqual(expected);
    expect(leaderboardPublic(db, T0 + 100).boards.find((b) => b.key === 'quiz')?.rows).toEqual(
      expected,
    );
  });

  it('QR-064: ranks combined balances before the cutoff and publishes one QP board', async () => {
    const { db, ids, cfg, qp } = await setup();
    qp(ids[0]!, 'giveaway', 60, 'unified:g');
    qp(ids[0]!, 'loyalty', 60, 'unified:l');
    qp(ids[1]!, 'giveaway', 100, 'unified:other-g');
    qp(ids[2]!, 'loyalty', 110, 'unified:other-l');
    const { version: _version, ...rules } = cfg;
    saveConfig(db, { ...rules, tickets: { ...rules.tickets, unifiedQp: true } }, 'owner', T0 + 20);
    const view = leaderboards(db, T0 + 100, 1);
    expect(view.boards.map((b) => b.key)).toEqual(['tickets', 'qp', 'quiz', 'coin']);
    expect(view.boards.find((b) => b.key === 'qp')?.rows[0]).toMatchObject({
      rank: 1,
      value: 120,
    });
    const hub = new LeaderboardHub(() => T0);
    hub.update(leaderboardPublic(db, T0 + 100));
    expect(hub.current().boards.find((b) => b.key === 'qp')?.rows[0]?.value).toBe(120);
  });

  it('ranks tickets (with chance), QP, QUIZ! wins and coin rounds', async () => {
    const { db, season, ids, cfg, tickets, qp } = await setup();
    tickets(ids[0]!, 6, 'a');
    tickets(ids[1]!, 3, 'b');
    tickets(ids[2]!, 3, 'c');
    const t = board(db, 'tickets');
    expect(t.rows.map((r) => [r.rank, r.value, r.extra])).toEqual([
      [1, 6, 5000],
      [2, 3, 2500],
      [2, 3, 2500], // tie shares the rank
    ]);
    expect(leaderboards(db, T0 + 100).season).toBe(season.name);

    qp(ids[3]!, 'giveaway', 900, 'q1');
    qp(ids[4]!, 'loyalty', 1500, 'q2');
    expect(board(db, 'giveawayQp').rows[0]).toMatchObject({ rank: 1, value: 900 });
    expect(board(db, 'loyaltyQp').rows[0]).toMatchObject({ rank: 1, value: 1500 });

    // QUIZ!: two games; P2 wins twice, P1 has one podium more.
    const podium = (q: string, order: number[]) =>
      awardQuizPodium(db, cfg, {
        quizId: q,
        eventId: `e-${q}`,
        seasonId: season.id,
        completedAt: T0,
        results: order.map((u, i) => ({ userId: u, position: i + 1, score: 100 - i })),
        at: T0 + 20,
      });
    podium('g1', [ids[1]!, ids[0]!, ids[2]!]);
    podium('g2', [ids[1]!, ids[0]!, ids[3]!]);
    const quiz = board(db, 'quiz');
    expect(quiz.rows[0]).toMatchObject({ rank: 1, value: 2, extra: 2 });
    expect(quiz.rows[1]).toMatchObject({ rank: 2, value: 0, extra: 2 });

    // Coin: one round won as QP, one as tickets.
    qp(ids[2]!, 'giveaway', 10, 'coin:r1:x');
    awardCommunityTickets(db, cfg, {
      eventId: `coin:r2:${ids[2]}`,
      userId: ids[2]!,
      seasonId: season.id,
      amount: 1,
      reference: 'r2',
      actor: 'system',
      at: T0 + 30,
    });
    qp(ids[4]!, 'giveaway', 10, 'coin:r1:y');
    expect(board(db, 'coin').rows.map((r) => [r.rank, r.value])).toEqual([
      [1, 2],
      [2, 1],
    ]);
  });

  it('the OBS projection holds only names and numbers, top 10', async () => {
    const { db, tickets } = await setup();
    for (let i = 0; i < 14; i++) tickets(viewer(db, 100 + i).id, 1 + i, `x${i}`);
    const pub = leaderboardPublic(db, T0 + 100);
    expect(pub.boards.find((b) => b.key === 'tickets')!.rows).toHaveLength(10);
    const text = JSON.stringify(pub);
    expect(text).not.toMatch(/userId|twitch|login"/);
    const hub = new LeaderboardHub(() => T0);
    hub.update(pub);
    expect(hub.current()).toMatchObject({ type: 'leaderboard', mode: 'demo' });
    expect(() =>
      hub.update({
        ...pub,
        boards: [
          { key: 'tickets', rows: [{ rank: 1, name: 'x', value: 1, extra: null, id: 5 } as never] },
        ],
      }),
    ).toThrow(/invalid/);
    expect(() => hub.update({ ...pub, boards: [{ key: 'nope' as never, rows: [] }] })).toThrow(
      /invalid/,
    );
  });
});

describe('QR-054 overlay leaderboard scope', () => {
  const cleanup: Array<() => unknown> = [];
  afterEach(async () => {
    for (const c of cleanup.reverse()) await c();
    cleanup.length = 0;
  });
  const TOKENS = {
    race: 'r'.repeat(20) + 'race-token-0123456789-abcdef',
    hud: 'h'.repeat(20) + 'hud-token-0123456789-abcdefg',
    leaderboard: 'l'.repeat(20) + 'board-token-0123456789-abcd',
  };

  it('the leaderboard key opens only its scope; a shared key is refused', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'qr054-'));
    mkdirSync(join(dir, 'assets'));
    writeFileSync(join(dir, 'index.html'), '<!doctype html><title>overlay</title>');
    const leaderboard = new LeaderboardHub(() => T0);
    const srv = await startOverlayServer({
      hub: new SessionHub(),
      leaderboard,
      tokens: TOKENS,
      staticDir: dir,
      port: 0,
    });
    cleanup.push(
      () => srv.close(),
      () => rmSync(dir, { recursive: true, force: true }),
    );
    const open = (token: string, scope: string) =>
      new Promise<Array<Record<string, unknown>>>((resolve, reject) => {
        const ws = new WebSocket(
          `ws://127.0.0.1:${srv.port}/ws?${new URLSearchParams({ token, scope })}`,
          { headers: { Origin: `http://127.0.0.1:${srv.port}` } },
        );
        const got: Array<Record<string, unknown>> = [];
        ws.on('message', (raw) => got.push(JSON.parse(raw.toString())));
        cleanup.push(() => ws.terminate());
        ws.on('open', () => resolve(got));
        ws.on('unexpected-response', (_q, res) => reject(new Error(`HTTP ${res.statusCode}`)));
        ws.on('error', reject);
      });
    await expect(open(TOKENS.hud, 'leaderboard')).rejects.toThrow(/403/);
    await expect(open(TOKENS.leaderboard, 'race')).rejects.toThrow(/403/);
    const got = await open(TOKENS.leaderboard, 'leaderboard');
    leaderboard.update({
      mode: 'demo',
      season: 'Diciembre',
      boards: [{ key: 'coin', rows: [{ rank: 1, name: 'Pilot', value: 3, extra: null }] }],
    });
    const end = Date.now() + 5_000;
    while (!got.some((m) => m.season === 'Diciembre') && Date.now() < end) {
      await new Promise((r) => setTimeout(r, 10));
    }
    expect(got.at(-1)).toMatchObject({
      type: 'leaderboard',
      scope: 'leaderboard',
      season: 'Diciembre',
    });
    await expect(
      startOverlayServer({
        hub: new SessionHub(),
        leaderboard: new LeaderboardHub(),
        tokens: { ...TOKENS, leaderboard: TOKENS.race },
        staticDir: dir,
        port: 0,
      }),
    ).rejects.toThrow(/leaderboard token must differ/);
  });
});

describe('QR-054 review L1–L2', () => {
  it('L1: a tie across the cut-off is resolved the same way whatever the insertion order', async () => {
    const top = async (reverse: boolean) => {
      const { db, qp } = await setup();
      const order = Array.from({ length: 620 }, (_, i) => i);
      if (reverse) order.reverse();
      for (const i of order) qp(viewer(db, 1000 + i).id, 'giveaway', 100, `tie${i}`);
      return leaderboards(db, T0 + 100, 10).boards.find((b) => b.key === 'giveawayQp')!.rows;
    };
    const a = await top(false);
    const b = await top(true);
    expect(a).toEqual(b);
    expect(a.every((r) => r.rank === 1)).toBe(true);
    expect(a.map((r) => r.name)).toEqual(
      [...a.map((r) => r.name)].sort((x, y) => x.localeCompare(y)),
    );
  });

  it('L2: boards stay fast over a long history (20 000 coin rewards, 900 rewarded quizzes)', async () => {
    const { db, season, cfg, qp } = await setup();
    const players = Array.from({ length: 200 }, (_, i) => viewer(db, 5000 + i).id);
    // Load 99 historical wins per player in bulk. Exercise the normal credit
    // path for the last win and reconcile the entire fixture before timing reads.
    const history = db.$client.prepare(`
      INSERT INTO quantum_transactions
        (event_id, user_id, kind, amount, source, rule_version, actor, created_at)
      VALUES (?, ?, 'giveaway', 1, 'community_event', ?, 'system', ?)`);
    db.$client.transaction(() => {
      for (let k = 0; k < 19_800; k++) {
        const i = k % players.length;
        history.run(`coin:r${k}:${i}`, players[i]!, cfg.version, T0 + 10);
      }
      db.$client
        .prepare(
          `
        INSERT INTO quantum_balances (user_id, giveaway_qp, lifetime_giveaway_qp, updated_at)
        SELECT user_id, sum(amount), sum(amount), max(created_at)
        FROM quantum_transactions GROUP BY user_id`,
        )
        .run();
      players.forEach((id, i) => qp(id, 'giveaway', 1, `coin:r${19_800 + i}:${i}`));
    })();
    expect(reconcileBalances(db)).toEqual([]);
    expect(db.$client.prepare('SELECT count(*) AS n FROM quantum_transactions').get()).toEqual({
      n: 20_000,
    });
    for (let g = 0; g < 900; g++)
      awardQuizPodium(db, cfg, {
        quizId: `b${g}`,
        eventId: `be${g}`,
        seasonId: season.id,
        completedAt: T0,
        results: [0, 1, 2].map((p) => ({
          userId: players[(g + p * 7) % 200]!,
          position: p + 1,
          score: 10,
        })),
        at: T0 + 20,
      });
    expect(db.$client.prepare('SELECT count(*) AS n FROM quiz_results').get()).toEqual({ n: 2700 });
    const t0 = performance.now();
    for (let i = 0; i < 5; i++) leaderboards(db, T0 + 100);
    const each = (performance.now() - t0) / 5;
    expect(board(db, 'coin').rows[0]!.value).toBe(100);
    // Generous bound for CI machines; measured locally it is far lower.
    expect(each).toBeLessThan(400);
  });
});

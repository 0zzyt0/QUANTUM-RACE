/**
 * QR-042: OBS coin source — read-only scope on the real overlay server, and the
 * stored round facts (end time and reason) the presentation is built from.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import WebSocket from 'ws';
import { afterEach, describe, expect, it } from 'vitest';
import {
  COIN_RESULT_MS,
  COIN_SPIN_MS,
  CoinHub,
  SessionHub,
  coinPresentation,
  startOverlayServer,
  type OverlayServer,
} from '@quantum-race/overlay-server';
import { setEarningControl } from '@quantum-race/database';
import { lockEntries } from '@quantum-race/ticket-engine';
import {
  cancelCoin,
  coinOverlayInput,
  demoCoinVotes,
  openCoin,
  tickCoin,
  voteCoin,
} from '../../apps/desktop/src/main/coin';
import { memoryDb, openDecemberSeason, T0, viewer } from '../helpers/db.js';

const TOKENS = {
  race: 'r'.repeat(20) + 'race-token-0123456789-abcdef',
  hud: 'h'.repeat(20) + 'hud-token-0123456789-abcdefg',
  coin: 'c'.repeat(20) + 'coin-token-0123456789-abcdef',
};

let cleanup: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const c of cleanup.reverse()) await c();
  cleanup = [];
});

async function server() {
  let now = T0;
  const coin = new CoinHub(
    () => now,
    () => now,
  );
  const dir = mkdtempSync(join(tmpdir(), 'qr042-'));
  mkdirSync(join(dir, 'assets'));
  writeFileSync(join(dir, 'index.html'), '<!doctype html><title>overlay</title>');
  const srv = await startOverlayServer({
    hub: new SessionHub(),
    coin,
    tokens: TOKENS,
    staticDir: dir,
    port: 0,
  });
  cleanup.push(
    () => srv.close(),
    () => rmSync(dir, { recursive: true, force: true }),
  );
  return { srv, coin, setNow: (t: number) => (now = t) };
}

function connect(srv: OverlayServer, token: string, scope?: string) {
  const q = new URLSearchParams({ token });
  if (scope) q.set('scope', scope);
  const ws = new WebSocket(`ws://127.0.0.1:${srv.port}/ws?${q}`, {
    headers: { Origin: `http://127.0.0.1:${srv.port}` },
  });
  const messages: Array<Record<string, unknown>> = [];
  ws.on('message', (raw) => messages.push(JSON.parse(raw.toString())));
  const closed = new Promise<number>((r) => ws.on('close', (code) => r(code)));
  cleanup.push(() => ws.terminate());
  return new Promise<{ ws: WebSocket; messages: typeof messages; closed: typeof closed }>(
    (resolve, reject) => {
      ws.on('open', () => resolve({ ws, messages, closed }));
      ws.on('unexpected-response', (_q, res) => reject(new Error(`HTTP ${res.statusCode}`)));
      ws.on('error', reject);
    },
  );
}

const until = async (cond: () => boolean) => {
  const end = Date.now() + 10_000;
  while (!cond()) {
    if (Date.now() > end) throw new Error('timeout');
    await new Promise((r) => setTimeout(r, 10));
  }
};

const status = (srv: OverlayServer, path: string) =>
  new Promise<number>((resolve, reject) => {
    const req = request(
      { host: '127.0.0.1', port: srv.port, path, headers: { Host: `127.0.0.1:${srv.port}` } },
      (res) => {
        res.resume();
        resolve(res.statusCode ?? 0);
      },
    );
    req.on('error', reject);
    req.end();
  });

describe('QR-042 coin scope on the overlay server', () => {
  it('serves the coin page and streams only coin aggregates to the coin key', async () => {
    const { srv, coin } = await server();
    expect(await status(srv, '/overlay/coin')).toBe(200);
    const c = await connect(srv, TOKENS.coin);
    await until(() => c.messages.length > 0);
    expect(c.messages[0]).toMatchObject({ type: 'coin', scope: 'coin', phase: 'idle' });
    coin.update({
      id: 'r1',
      mode: 'production',
      state: 'open',
      kind: 'qp',
      amount: 50,
      closesAt: T0 + 30_000,
      heads: 2,
      tails: 1,
      winner: null,
      awarded: 0,
    });
    await until(() => c.messages.some((m) => m.phase === 'voting'));
    expect(c.messages.at(-1)).toMatchObject({ heads: 2, tails: 1, headsPct: 67, tailsPct: 33 });
    // Never any race/session data on this scope.
    expect(c.messages.every((m) => m.type === 'coin')).toBe(true);
  });

  it('keys decide the scope: no cross-scope access, and the channel is read-only', async () => {
    const { srv } = await server();
    await expect(connect(srv, TOKENS.coin, 'race')).rejects.toThrow(/403/);
    await expect(connect(srv, TOKENS.coin, 'hud')).rejects.toThrow(/403/);
    await expect(connect(srv, TOKENS.hud, 'coin')).rejects.toThrow(/403/);
    await expect(connect(srv, TOKENS.race, 'coin')).rejects.toThrow(/403/);
    await expect(connect(srv, 'x'.repeat(40), 'coin')).rejects.toThrow(/401/);
    const c = await connect(srv, TOKENS.coin, 'coin');
    c.ws.send(JSON.stringify({ type: 'vote', side: 'heads' }));
    expect(await c.closed).toBe(1008);
  });

  it('the coin pong carries the hub monotonic clock, not the PC clock (review O2)', async () => {
    const { srv, coin, setNow } = await server();
    const c = await connect(srv, TOKENS.coin);
    await until(() => c.messages.length > 0);
    setNow(T0 + 5000);
    c.ws.send(JSON.stringify({ type: 'ping' }));
    await until(() => c.messages.some((m) => m.type === 'pong'));
    const pong = c.messages.find((m) => m.type === 'pong')!;
    expect(pong.serverNow).toBe(coin.clock());
    expect(c.messages[0]).toMatchObject({ epoch: expect.any(String), seq: expect.any(Number) });
  });

  it('refuses a coin key equal to another key', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'qr042b-'));
    mkdirSync(join(dir, 'assets'));
    writeFileSync(join(dir, 'index.html'), 'x');
    cleanup.push(() => rmSync(dir, { recursive: true, force: true }));
    await expect(
      startOverlayServer({
        hub: new SessionHub(),
        coin: new CoinHub(),
        tokens: { ...TOKENS, coin: TOKENS.hud },
        staticDir: dir,
        port: 0,
      }),
    ).rejects.toThrow(/must differ/);
  });
});

describe('QR-042 stored round facts', () => {
  it('a settled round records its end; the overlay spins from it and shows the real payout', async () => {
    const { db } = await memoryDb('demo');
    viewer(db, 1);
    viewer(db, 2);
    viewer(db, 3);
    const r = openCoin(db, 'qp', 50, 10, T0);
    demoCoinVotes(db, r.id, 2, 1, T0 + 1);
    tickCoin(db, T0 + 10_000);
    const input = coinOverlayInput(db)!;
    expect(input).toMatchObject({ state: 'settled', endedAt: T0 + 10_000, mode: 'demo' });
    expect(JSON.stringify(input)).not.toMatch(/votes|userId|login/); // aggregates only
    expect(coinPresentation(input, T0 + 10_000 + 4000)).toMatchObject({ phase: 'spinning' });
    expect(coinPresentation(input, T0 + 10_000 + COIN_SPIN_MS)).toMatchObject({
      phase: 'result',
      landOn: 'heads',
      credited: 2,
    });
  });

  it('payout failure is recorded as such, never as a win', async () => {
    const { db } = await memoryDb('production');
    const u = viewer(db, 1);
    const season = openDecemberSeason(db);
    const r = openCoin(db, 'tickets', 2, 10, T0);
    voteCoin(db, u.id, 'heads', T0 + 1);
    lockEntries(db, season.id, 'owner', T0 + 5); // tickets can no longer be credited
    tickCoin(db, T0 + 10_000);
    const input = coinOverlayInput(db)!;
    expect(input).toMatchObject({
      state: 'cancelled',
      endReason: 'payout_failed',
      awarded: 0,
      winner: null,
    });
    expect(coinPresentation(input, T0 + 10_001)).toMatchObject({ phase: 'failed', landOn: null });
  });

  it('owner cancellation and paused earnings keep their reasons', async () => {
    const { db } = await memoryDb('demo');
    viewer(db, 1);
    const a = openCoin(db, 'qp', 10, 10, T0);
    cancelCoin(db, a.id, T0 + 1);
    expect(coinOverlayInput(db)).toMatchObject({ endReason: 'owner', endedAt: T0 + 1 });
    // Review O3: no new round while the cancelled card is still on screen.
    expect(() => openCoin(db, 'qp', 10, 10, T0 + 2)).toThrow(/still on screen/);
    const b = openCoin(db, 'qp', 10, 10, T0 + 1 + COIN_RESULT_MS);
    demoCoinVotes(db, b.id, 1, 0, T0 + 1 + COIN_RESULT_MS + 1);
    setEarningControl(db, 'qp', false, 'owner', T0 + 1 + COIN_RESULT_MS + 2);
    tickCoin(db, T0 + 1 + COIN_RESULT_MS + 10_000);
    expect(coinOverlayInput(db)).toMatchObject({ endReason: 'paused', awarded: 0 });
  });

  it('a won round blocks the next one for the whole spin and result (review O3)', async () => {
    const { db } = await memoryDb('demo');
    viewer(db, 1);
    const r = openCoin(db, 'qp', 10, 10, T0);
    demoCoinVotes(db, r.id, 1, 0, T0 + 1);
    tickCoin(db, T0 + 10_000);
    const end = T0 + 10_000;
    expect(() => openCoin(db, 'qp', 10, 10, end + COIN_SPIN_MS)).toThrow(/still on screen/);
    expect(() => openCoin(db, 'qp', 10, 10, end + COIN_SPIN_MS + COIN_RESULT_MS - 1)).toThrow();
    expect(openCoin(db, 'qp', 10, 10, end + COIN_SPIN_MS + COIN_RESULT_MS).state).toBe('open');
  });

  it('percentages use accepted unique votes: repeats and changes do not count', async () => {
    const { db } = await memoryDb();
    const u1 = viewer(db, 1);
    const u2 = viewer(db, 2);
    const r = openCoin(db, 'qp', 10, 30, T0);
    expect(voteCoin(db, u1.id, 'heads', T0 + 1)).toBe('counted');
    expect(voteCoin(db, u1.id, 'tails', T0 + 2)).toBe('already_voted');
    expect(voteCoin(db, u1.id, 'heads', T0 + 3)).toBe('already_voted');
    expect(voteCoin(db, u2.id, 'tails', T0 + 4)).toBe('counted');
    const s = coinPresentation(coinOverlayInput(db), T0 + 5);
    expect(s).toMatchObject({ roundId: r.id, heads: 1, tails: 1, total: 2, headsPct: 50 });
  });
});

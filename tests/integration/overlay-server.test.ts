/**
 * QR-017 security and behaviour tests for the OBS overlay server (ADR-0009).
 * Real HTTP and WebSocket connections against a server on a random loopback port.
 */
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { request } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import WebSocket from 'ws';
import { afterEach, describe, expect, it } from 'vitest';
import {
  SessionHub,
  startOverlayServer,
  tokenMatches,
  type OverlayServer,
  type RaceSessionInput,
  type ReleasedEvent,
  type SessionMeta,
} from '@quantum-race/overlay-server';
import { planRace } from '@quantum-race/race-engine';

const TOKEN = 'x'.repeat(20) + 'secret-overlay-token-0123456789';
const META: SessionMeta = {
  kind: 'official',
  drawId: 'qr-test',
  seasonName: 'Test',
  prize: 'Prize',
  replay: false,
};

function input(winner = 'pilot3'): RaceSessionInput {
  return {
    participants: [40, 25, 1, 9, 12, 7].map((w, i) => ({
      name: `pilot${i + 1}`,
      displayName: `Pilot${i + 1}`,
      weight: w,
    })),
    winnerName: winner,
    seed: 77,
    durationMs: 60_000,
  };
}

let cleanup: Array<() => Promise<void> | void> = [];
afterEach(async () => {
  for (const c of cleanup.reverse()) await c();
  cleanup = [];
});

async function setup() {
  let now = 1_000_000;
  const released: ReleasedEvent[] = [];
  const hub = new SessionHub({
    now: () => now,
    onEvent: (e) => released.push(e),
    hudIntervalMs: 0,
  });
  const dir = mkdtempSync(join(tmpdir(), 'qr017-'));
  mkdirSync(join(dir, 'assets'));
  writeFileSync(join(dir, 'index.html'), '<!doctype html><title>overlay</title>');
  writeFileSync(join(dir, 'assets', 'app.js'), 'console.log(1)');
  writeFileSync(join(dir, 'secret.txt'), 'do not serve');
  const server = await startOverlayServer({ hub, token: TOKEN, staticDir: join(dir), port: 0 });
  cleanup.push(
    () => server.close(),
    () => rmSync(dir, { recursive: true, force: true }),
  );
  return {
    hub,
    server,
    released,
    advance: (ms: number) => {
      for (let i = 0; i < ms; i += 100) {
        now += 100;
        hub.tick();
      }
    },
  };
}

function http(server: OverlayServer, path: string, opts: { host?: string; method?: string } = {}) {
  return new Promise<{ status: number; headers: Record<string, unknown>; body: string }>(
    (resolve, reject) => {
      const req = request(
        {
          host: '127.0.0.1',
          port: server.port,
          path,
          method: opts.method ?? 'GET',
          headers: { Host: opts.host ?? `127.0.0.1:${server.port}` },
        },
        (res) => {
          let body = '';
          res.on('data', (c) => (body += c));
          res.on('end', () => resolve({ status: res.statusCode ?? 0, headers: res.headers, body }));
        },
      );
      req.on('error', reject);
      req.end();
    },
  );
}

interface Client {
  ws: WebSocket;
  messages: Array<Record<string, unknown>>;
  closed: Promise<{ code: number }>;
}

function connect(
  server: OverlayServer,
  q: { token?: string; scope?: string },
  origin: string | null = `http://127.0.0.1:${server.port}`,
): Promise<Client> {
  const params = new URLSearchParams();
  if (q.token !== undefined) params.set('token', q.token);
  if (q.scope !== undefined) params.set('scope', q.scope);
  const ws = new WebSocket(`ws://127.0.0.1:${server.port}/ws?${params}`, {
    headers: origin ? { Origin: origin } : {},
  });
  const messages: Array<Record<string, unknown>> = [];
  ws.on('message', (raw) => messages.push(JSON.parse(raw.toString())));
  const closed = new Promise<{ code: number }>((r) => ws.on('close', (code) => r({ code })));
  cleanup.push(() => ws.terminate());
  return new Promise((resolve, reject) => {
    ws.on('open', () => resolve({ ws, messages, closed }));
    ws.on('unexpected-response', (_req, res) => reject(new Error(`HTTP ${res.statusCode}`)));
    ws.on('error', (e) => reject(e));
  });
}

const until = async (cond: () => boolean, ms = 2000) => {
  const end = Date.now() + ms;
  while (!cond()) {
    if (Date.now() > end) throw new Error('timeout');
    await new Promise((r) => setTimeout(r, 10));
  }
};

describe('QR-017 overlay server: HTTP surface', () => {
  it('serves read-only overlay pages with a strict CSP and no CORS', async () => {
    const { server } = await setup();
    const page = await http(server, '/overlay/race?token=abc');
    expect(page.status).toBe(200);
    expect(String(page.headers['content-security-policy'])).toContain(
      `connect-src ws://127.0.0.1:${server.port}`,
    );
    expect(page.headers['cache-control']).toBe('no-store');
    expect(page.headers['access-control-allow-origin']).toBeUndefined();
    expect(page.headers['referrer-policy']).toBe('no-referrer');
    expect((await http(server, '/assets/app.js')).status).toBe(200);
    for (const path of [
      '/overlay/admin',
      '/',
      '/api/v1/db',
      '/assets/../secret.txt',
      '/assets/%2e%2e/secret.txt',
    ]) {
      const r = await http(server, path);
      expect(r.status, path).toBeGreaterThanOrEqual(400);
      expect(r.body).not.toContain('do not serve');
    }
    expect((await http(server, '/overlay/race', { method: 'POST' })).status).toBe(405);
    expect((await http(server, '/overlay/race', { method: 'DELETE' })).status).toBe(405);
  });

  it('refuses foreign Host headers (DNS rebinding)', async () => {
    const { server } = await setup();
    for (const host of [
      'evil.example',
      `evil.example:${server.port}`,
      `127.0.0.1:1`,
      `127.0.0.1.nip.io:${server.port}`,
    ]) {
      expect((await http(server, '/overlay/race', { host })).status, host).toBe(421);
    }
    expect((await http(server, '/overlay/race', { host: `localhost:${server.port}` })).status).toBe(
      200,
    );
  });

  it('only binds to loopback and needs a long token', async () => {
    const hub = new SessionHub();
    await expect(
      startOverlayServer({
        hub,
        token: TOKEN,
        staticDir: tmpdir(),
        host: '0.0.0.0' as '127.0.0.1',
      }),
    ).rejects.toThrow(/loopback/);
    await expect(startOverlayServer({ hub, token: 'short', staticDir: tmpdir() })).rejects.toThrow(
      /token/,
    );
    expect(tokenMatches(TOKEN, TOKEN)).toBe(true);
    expect(tokenMatches(TOKEN, TOKEN.slice(0, -1))).toBe(false);
    expect(tokenMatches(TOKEN, undefined)).toBe(false);
  });
});

describe('QR-017 overlay server: WebSocket access', () => {
  it('rejects missing or wrong tokens, foreign origins and unknown scopes before the upgrade', async () => {
    const { server } = await setup();
    await expect(connect(server, { scope: 'race' })).rejects.toThrow(/401/);
    await expect(connect(server, { token: 'wrong', scope: 'race' })).rejects.toThrow(/401/);
    await expect(
      connect(server, { token: TOKEN, scope: 'race' }, 'http://evil.example'),
    ).rejects.toThrow(/403/);
    await expect(connect(server, { token: TOKEN, scope: 'race' }, null)).rejects.toThrow(/403/);
    await expect(connect(server, { token: TOKEN, scope: 'admin' })).rejects.toThrow(/400/);
    expect(server.clientCount()).toBe(0);
  });

  it('is read-only: anything but a ping closes the socket', async () => {
    const { server } = await setup();
    const c = await connect(server, { token: TOKEN, scope: 'hud' });
    c.ws.send(JSON.stringify({ type: 'ping' }));
    await until(() => c.messages.some((m) => m.type === 'pong'));
    c.ws.send(JSON.stringify({ type: 'play' }));
    expect((await c.closed).code).toBe(1008);
    const d = await connect(server, { token: TOKEN, scope: 'hud' });
    d.ws.send('not json');
    expect((await d.closed).code).toBe(1008);
  });
});

describe('QR-017 session: no early winner, no redraw', () => {
  it('HUD clients and NOVA never learn the winner before the finish; trusted race clients get the input', async () => {
    const { server, hub, released, advance } = await setup();
    const race = await connect(server, { token: TOKEN, scope: 'race' });
    const hud = await connect(server, { token: TOKEN, scope: 'hud' });
    hub.load(input(), META);
    const plan = planRace(input());
    hub.play();
    advance(plan.finishMs - 200); // real time ≈ race time before the slow motion
    await until(() => hud.messages.length > 5);
    const hudBefore = JSON.stringify(hud.messages);
    expect(hudBefore).not.toMatch(
      /"input"|"winnerName"|"participants"|winner_revealed|impossible_jump/,
    );
    for (const m of hud.messages) {
      if (m.type === 'session' && m.live) expect((m.live as { winner: unknown }).winner).toBeNull();
    }
    expect(released.every((e) => e.event.t <= plan.finishMs - 200)).toBe(true);
    expect(released.some((e) => e.event.type === 'winner_revealed')).toBe(false);
    // The trusted race source has what it needs to render (and is local + authenticated).
    const trusted = race.messages.find((m) => m.input) as { input: RaceSessionInput };
    expect(trusted.input.winnerName).toBe('pilot3');

    advance(10_000); // through the slow-motion finish
    const reveal = released.find((e) => e.event.type === 'winner_revealed');
    expect(reveal?.event.displayName).toBe('Pilot3');
    expect(reveal!.event.t).toBe(plan.finishMs);
    await until(() =>
      hud.messages.some((m) => m.type === 'event' && JSON.stringify(m).includes('winner_revealed')),
    );
  });

  it('a refreshed or reconnected source resumes the same race without a new result', async () => {
    const { server, hub, advance } = await setup();
    hub.load(input(), META);
    hub.play();
    const first = await connect(server, { token: TOKEN, scope: 'race' });
    await until(() => first.messages.length > 0);
    const a = first.messages.at(-1) as {
      sessionId: string;
      input: RaceSessionInput;
      clock: { anchorRaceMs: number };
    };
    first.ws.close();
    await first.closed;
    advance(5000);
    const again = await connect(server, { token: TOKEN, scope: 'race' });
    await until(() => again.messages.length > 0);
    const b = again.messages.at(-1) as typeof a & {
      serverNow: number;
      clock: { anchorRealMs: number; status: string };
    };
    expect(b.sessionId).toBe(a.sessionId);
    expect(b.input).toEqual(a.input);
    expect(b.clock.status).toBe('playing');
    expect(hub.current?.t).toBeCloseTo(5000, -2);
  });

  it('a corrupted or inconsistent input never becomes a session', async () => {
    const { hub } = await setup();
    hub.load(input(), META);
    const id = hub.current?.id;
    const bad: RaceSessionInput[] = [
      { ...input(), winnerName: 'nobody' },
      { ...input(), participants: [...input().participants, input().participants[0]!] },
      { ...input(), participants: input().participants.map((p) => ({ ...p, weight: 0 })) },
      { ...input(), durationMs: 5 },
      { ...input(), seed: -3 },
    ];
    for (const b of bad) expect(() => hub.load(b, META)).toThrow();
    expect(hub.current?.id).toBe(id);
  });

  it('restart replays the same race as REPLAY; seeking past events does not release them', async () => {
    const { hub, released, advance } = await setup();
    hub.load(input(), META);
    hub.play();
    advance(3000);
    hub.seek(planRace(input()).finishMs + 5000);
    advance(500);
    expect(released.some((e) => e.event.type === 'winner_revealed')).toBe(false);
    hub.restart();
    expect(hub.current?.meta.replay).toBe(true);
    expect(hub.current?.t).toBe(0);
    hub.load(input(), { ...META, kind: 'demo' });
    hub.play();
    hub.restart();
    expect(hub.current?.meta.replay).toBe(false); // demo previews are never REPLAY
  });
});

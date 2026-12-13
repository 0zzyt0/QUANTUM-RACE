/**
 * QR-018: the NOVA connector over real HTTP against a stand-in that follows
 * NOVA AI's documented «QUIZ!» bridge protocol v1 (0zzyt0/NOVA-AI
 * core/quiz_bridge.py: Bearer key, Host check, no browsers, id dedupe,
 * 6-burst / 20-per-minute limit). A voice test with the real NOVA is still
 * required before calling the integration working.
 */
import { createServer, type IncomingMessage, type Server } from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import {
  DEFAULT_NOVA_SETTINGS,
  NovaBridgeClient,
  RaceCommentator,
} from '@quantum-race/nova-connector';
import { SessionHub, type RaceSessionInput } from '@quantum-race/overlay-server';
import { planRace } from '@quantum-race/race-engine';

const KEY = 'k'.repeat(43);

interface Heard {
  id: string;
  tipo: string;
  texto: string;
  at: number;
}

class FakeNovaBridge {
  heard: Heard[] = [];
  silenced = 0;
  browserHeaders = 0;
  private seen = new Set<string>();
  private tokens = 6;
  private last = -1;
  /** Time source for NOVA's rate limit (the tests' simulated clock). */
  rateNow: () => number = Date.now;
  server: Server | null = null;
  port = 0;
  clock: () => number = () => 0;

  async start(port = 0) {
    this.server = createServer(
      (req, res) =>
        void this.handle(req).then(([code, body]) => {
          res.writeHead(code, { 'Content-Type': 'application/json' }).end(JSON.stringify(body));
        }),
    );
    await new Promise<void>((r) => this.server!.listen(port, '127.0.0.1', () => r()));
    const a = this.server.address();
    this.port = typeof a === 'object' && a ? a.port : port;
  }

  async stop() {
    await new Promise<void>((r) => (this.server ? this.server.close(() => r()) : r()));
    this.server = null;
  }

  private async handle(req: IncomingMessage): Promise<[number, Record<string, unknown>]> {
    const chunks: Buffer[] = [];
    for await (const c of req) chunks.push(c as Buffer);
    if (
      req.headers.origin !== undefined ||
      Object.keys(req.headers).some((h) => h.startsWith('sec-fetch-'))
    ) {
      this.browserHeaders++;
      return [403, { ok: false }];
    }
    if (
      req.headers.host !== `127.0.0.1:${this.port}` &&
      req.headers.host !== `localhost:${this.port}`
    )
      return [403, { ok: false }];
    if (req.headers.authorization !== `Bearer ${KEY}`) return [401, { ok: false }];
    if (req.method === 'GET' && req.url === '/quiz/v1/estado')
      return [200, { ok: true, protocolo: 1, app: 'NOVA AI', version: '2.1.8', hablando: false }];
    if (req.method !== 'POST') return [404, { ok: false }];
    if (!String(req.headers['content-type']).startsWith('application/json'))
      return [415, { ok: false }];
    if (req.url === '/quiz/v1/callar') {
      this.silenced++;
      return [200, { ok: true }];
    }
    if (req.url !== '/quiz/v1/decir') return [404, { ok: false }];
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8')) as {
      v: number;
      id: string;
      tipo: string;
      texto: string;
    };
    if (
      body.v !== 1 ||
      !/^[A-Za-z0-9_.:-]{1,64}$/.test(body.id) ||
      !/^[a-z0-9_]{1,32}$/.test(body.tipo) ||
      !body.texto ||
      body.texto.length > 400
    )
      return [400, { ok: false }];
    if (this.seen.has(body.id)) return [200, { ok: true, repetida: true }];
    const now = this.rateNow();
    if (this.last < 0) this.last = now;
    this.tokens = Math.min(6, this.tokens + ((now - this.last) / 1000) * (20 / 60));
    this.last = now;
    if (this.tokens < 1) return [429, { ok: false }];
    this.tokens -= 1;
    this.seen.add(body.id);
    this.heard.push({ ...body, at: this.clock() });
    return [202, { ok: true }];
  }
}

const cleanups: Array<() => Promise<void>> = [];
afterEach(async () => {
  for (const c of cleanups.splice(0).reverse()) await c();
});

async function bridge(port = 0) {
  const b = new FakeNovaBridge();
  await b.start(port);
  cleanups.push(() => b.stop());
  return b;
}

describe('QR-018 NOVA bridge client (protocol v1)', () => {
  it('pairs with the key, never looks like a browser, and maps every answer', async () => {
    const b = await bridge();
    const c = new NovaBridgeClient(b.port, KEY);
    expect(await c.status()).toMatchObject({ ok: true, version: '2.1.8' });
    expect(await c.say({ id: 'qr:a:1:1', kind: 'overtake', text: 'Hola' })).toBe('queued');
    expect(await c.say({ id: 'qr:a:1:1', kind: 'overtake', text: 'Hola' })).toBe('duplicate');
    expect(await c.say({ id: 'bad id!', kind: 'x', text: 'y' })).toBe('rejected');
    expect(await c.silence()).toBe('queued');
    expect(b.browserHeaders).toBe(0);
    expect(
      await new NovaBridgeClient(b.port, 'wrong'.repeat(9)).say({
        id: 'qr:z',
        kind: 'x',
        text: 'y',
      }),
    ).toBe('unauthorized');
    for (let i = 0; i < 6; i++) await c.say({ id: `qr:burst:${i}`, kind: 'x', text: 'y' });
    expect(await c.say({ id: 'qr:burst:9', kind: 'x', text: 'y' })).toBe('rate_limited');
  });

  it('reports NOVA closed as offline and recovers when it comes back on the same port', async () => {
    const b = await bridge();
    const port = b.port;
    await b.stop();
    const c = new NovaBridgeClient(port, KEY);
    expect(await c.status()).toMatchObject({ ok: false, outcome: 'offline' });
    expect(await c.say({ id: 'qr:x', kind: 'x', text: 'y' })).toBe('offline');
    await b.start(port);
    expect(await c.status()).toMatchObject({ ok: true });
  });
});

describe('QR-018 end to end: shared session → commentator → NOVA', () => {
  const input = (): RaceSessionInput => ({
    participants: [40, 25, 1, 9, 12, 7].map((w, i) => ({
      name: `pilot${i + 1}`,
      displayName: `Pilot${i + 1}`,
      weight: w,
    })),
    winnerName: 'pilot3',
    seed: 77,
    durationMs: 60_000,
  });

  async function race(settings = {}) {
    const b = await bridge();
    let now = 5_000_000;
    const hub = new SessionHub({ now: () => now, hudIntervalMs: 0 });
    const commentator = new RaceCommentator(
      new NovaBridgeClient(b.port, KEY),
      { ...DEFAULT_NOVA_SETTINGS, enabled: true, frequency: 'high', ...settings },
      () => now,
    );
    hub.subscribe('hud', (m) => commentator.handle(m));
    b.clock = () => hub.current?.t ?? -1;
    b.rateNow = () => now;
    const step = async (ms: number) => {
      for (let i = 0; i < ms; i += 100) {
        now += 100;
        hub.tick();
        await commentator.tick();
        // Let socket I/O (e.g. a «callar» request) complete, as in the real app.
        await new Promise((r) => setImmediate(r));
      }
    };
    return { b, hub, commentator, step };
  }

  it('NOVA hears the race as it happens and the winner only after the reveal', async () => {
    const { b, hub, step } = await race();
    hub.load(input(), {
      kind: 'official',
      drawId: 'qr-x',
      seasonName: null,
      prize: null,
      replay: false,
    });
    const plan = planRace(input());
    hub.play();
    await step(plan.durationMs + 5_000);
    expect(b.heard.length).toBeGreaterThan(5);
    const kinds = b.heard.map((h) => h.tipo);
    expect(kinds).toContain('briefing');
    expect(kinds).toContain('winner_revealed');
    for (const h of b.heard) {
      if (h.tipo === 'winner_revealed' || h.tipo === 'impossible_jump')
        expect(h.at).toBeGreaterThanOrEqual(plan.finishMs);
      expect(h.texto.length).toBeLessThanOrEqual(400);
      expect(h.texto).not.toMatch(/pilot3\b|seed|winnerName/); // public display names only
    }
    expect(new Set(b.heard.map((h) => h.id)).size).toBe(b.heard.length);
  });

  it('pause silences NOVA (opt-in) and says nothing more until playback resumes; a seek to the end only announces the winner', async () => {
    const { b, hub, step } = await race({ interruptForWinner: true });
    hub.load(input(), {
      kind: 'official',
      drawId: 'qr-x',
      seasonName: null,
      prize: null,
      replay: false,
    });
    hub.play();
    await step(25_000);
    hub.pause();
    const heard = b.heard.length;
    await step(20_000);
    expect(b.heard.length).toBe(heard);
    expect(b.silenced).toBeGreaterThanOrEqual(1);
    hub.play();
    hub.seek(planRace(input()).finishMs + 1_000);
    await step(3_000);
    const after = b.heard.slice(heard).map((h) => h.tipo);
    expect(after).toContain('winner_revealed');
    expect(after.every((k) => ['winner_revealed', 'impossible_jump'].includes(k))).toBe(true);
  });

  it('a NOVA restart mid-race only loses the lines of that moment; the winner still arrives once', async () => {
    const { b, hub, step, commentator } = await race();
    hub.load(input(), {
      kind: 'official',
      drawId: 'qr-x',
      seasonName: null,
      prize: null,
      replay: false,
    });
    const plan = planRace(input());
    hub.play();
    await step(20_000);
    const port = b.port;
    await b.stop();
    await step(10_000);
    expect(commentator.status.connection).toBe('offline');
    await b.start(port);
    await commentator.poll();
    expect(commentator.status.connection).toBe('online');
    await step(plan.durationMs);
    expect(b.heard.filter((h) => h.tipo === 'winner_revealed')).toHaveLength(1);
  });

  it('replays are silent unless enabled', async () => {
    const { b, hub, step } = await race({ commentReplay: false });
    hub.load(input(), {
      kind: 'official',
      drawId: 'qr-x',
      seasonName: null,
      prize: null,
      replay: true,
    });
    hub.play();
    await step(30_000);
    expect(b.heard).toHaveLength(0);
  });
});

describe('QR-038 bridge client limits', () => {
  async function server(handler: Parameters<typeof createServer>[1]) {
    const srv = createServer(handler);
    await new Promise<void>((r) => srv.listen(0, '127.0.0.1', () => r()));
    const a = srv.address();
    return { srv, port: typeof a === 'object' && a ? a.port : 0 };
  }

  it('gives up at a hard deadline even if the server keeps trickling bytes', async () => {
    const timers: NodeJS.Timeout[] = [];
    const { srv, port } = await server((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      timers.push(setInterval(() => res.write(' '), 50)); // never idle, never ends
    });
    try {
      const started = Date.now();
      const s = await new NovaBridgeClient(port, KEY, 400).status();
      expect(s).toMatchObject({ ok: false, outcome: 'offline' });
      expect(Date.now() - started).toBeLessThan(2_000);
    } finally {
      timers.forEach(clearInterval);
      srv.closeAllConnections();
      await new Promise((r) => srv.close(r));
    }
  });

  it('refuses oversized answers and odd version strings', async () => {
    const big = await server((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ ok: true, protocolo: 1, pad: 'x'.repeat(100_000) }));
    });
    const odd = await server((_req, res) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(
        JSON.stringify({
          ok: true,
          protocolo: 1,
          app: 'NOVA AI',
          hablando: false,
          version: '1.0\n<b>evil</b>' + 'v'.repeat(50),
        }),
      );
    });
    try {
      expect((await new NovaBridgeClient(big.port, KEY).status()).ok).toBe(false);
      const s = await new NovaBridgeClient(odd.port, KEY).status();
      expect(s.ok).toBe(true);
      expect(s.version).toBeUndefined();
    } finally {
      for (const x of [big, odd]) {
        x.srv.closeAllConnections();
        await new Promise((r) => x.srv.close(r));
      }
    }
  });

  it('QR-038 N4: accepts only the exact reply shapes of the real bridge', async () => {
    let reply: [number, unknown] = [202, { ok: true }];
    const { srv, port } = await server((_req, res) => {
      res.writeHead(reply[0], { 'Content-Type': 'application/json' });
      res.end(typeof reply[1] === 'string' ? reply[1] : JSON.stringify(reply[1]));
    });
    const c = new NovaBridgeClient(port, KEY);
    const line = { id: 'qr:1', kind: 'launch', text: 'hola' };
    try {
      const cases: Array<[[number, unknown], string]> = [
        [[202, { ok: true }], 'queued'],
        [[200, { ok: true, repetida: true }], 'duplicate'],
        [[202, 'not json'], 'error'],
        [[202, { ok: false }], 'error'],
        [[202, {}], 'error'],
        [[200, { ok: true }], 'error'], // 200 without «repetida» is not an acceptance
        [[200, 'garbage'], 'error'],
        [[429, { ok: false }], 'rate_limited'],
        [[401, { ok: false }], 'unauthorized'],
        [[500, { ok: false }], 'error'],
      ];
      for (const [r, expected] of cases) {
        reply = r;
        expect(await c.say(line), JSON.stringify(r)).toBe(expected);
      }
      reply = [200, { ok: true }];
      expect(await c.silence()).toBe('queued');
      reply = [200, 'garbage'];
      expect(await c.silence()).toBe('error');
      // Status must look like NOVA: right app and a boolean «hablando».
      reply = [200, { ok: true, protocolo: 1, version: '1' }];
      expect((await c.status()).ok).toBe(false);
      reply = [200, { ok: true, protocolo: 1, app: 'Other', hablando: false }];
      expect((await c.status()).ok).toBe(false);
    } finally {
      srv.closeAllConnections();
      await new Promise((r) => srv.close(r));
    }
  });

  it('QR-038 N4: a reply cut before its end is never taken as an answer', async () => {
    const { srv, port } = await server((_req, res) => {
      res.writeHead(202, { 'Content-Type': 'application/json', 'Content-Length': '100' });
      res.write('{"ok":true');
      setTimeout(() => res.destroy(), 20);
    });
    try {
      expect(
        await new NovaBridgeClient(port, KEY).say({ id: 'qr:2', kind: 'launch', text: 'x' }),
      ).toBe('offline');
    } finally {
      srv.closeAllConnections();
      await new Promise((r) => srv.close(r));
    }
  });
});

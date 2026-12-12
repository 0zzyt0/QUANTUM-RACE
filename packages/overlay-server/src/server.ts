import { createHash, timingSafeEqual } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import fastifyStatic from '@fastify/static';
import fastifyWebsocket from '@fastify/websocket';
import type { Scope, SessionHub } from './session.js';
import type { CoinHub } from './coin.js';
import type { BannerHub } from './banner.js';
import type { QuizHub } from './quiz.js';
import type { LeaderboardHub } from './leaderboard.js';
import type { SubAlertHub } from './sub-alerts.js';

/** Overlay pages served at /overlay/<view>. All are read-only. */
export const OVERLAY_VIEWS = [
  'race',
  'standings',
  'countdown',
  'winner',
  'alerts',
  'prize',
  // QR-042: Heads or Tails — sanitized coin aggregates only (own key).
  'coin',
  // QR-043: giveaway announcement banner — sanitized public giveaway info (own key).
  'banner',
  // QR-027: STAR CITIZEN QUIZ! — sanitized public quiz state (own key).
  'quiz',
  // QR-054: leaderboards — names and numbers only (own key).
  'leaderboard',
  // QR-055: sub / gift alerts — committed, sanitized occurrences (own key).
  'subalerts',
] as const;
export type OverlayView = (typeof OVERLAY_VIEWS)[number];

export const DEFAULT_OVERLAY_PORT = 8787;
const MAX_CLIENTS = 32;
const MAX_CLIENT_MESSAGE = 512;
/** A client that cannot keep up is disconnected instead of growing memory. */
const SLOW_CLIENT_BYTES = 1_000_000;
/** Frequent HUD refreshes are skipped for a client that is behind. */
const HUD_SKIP_BYTES = 128_000;

export interface OverlayServerOptions {
  hub: SessionHub;
  /** QR-042: coin overlay feed. Without it the coin scope is unavailable. */
  coin?: CoinHub;
  /** QR-043: giveaway banner feed. Without it the banner scope is unavailable. */
  banner?: BannerHub;
  /** QR-027: quiz feed. Without it the quiz scope is unavailable. */
  quiz?: QuizHub;
  /** QR-054: leaderboard feed. Without it the leaderboard scope is unavailable. */
  leaderboard?: LeaderboardHub;
  /** QR-055: sub/gift alerts feed. Without it the subalerts scope is unavailable. */
  subalerts?: SubAlertHub;
  /**
   * One access key per scope (each ≥ 32 random chars). The key alone decides
   * the scope: a HUD key can never open the trusted race scope.
   */
  tokens: {
    race: string;
    hud: string;
    coin?: string;
    banner?: string;
    quiz?: string;
    leaderboard?: string;
    subalerts?: string;
  };
  /** Directory holding the built overlay app (index.html + assets/). */
  staticDir: string;
  port?: number;
  /** Loopback only. Anything else is refused. */
  host?: '127.0.0.1' | '::1' | 'localhost';
}

export interface OverlayServer {
  readonly app: FastifyInstance;
  readonly port: number;
  readonly url: string;
  close(): Promise<void>;
  clientCount(): number;
}

const digest = (s: string) => createHash('sha256').update(s, 'utf8').digest();

/** Constant-time token comparison (lengths hidden by hashing first). */
export function tokenMatches(expected: string, given: unknown): boolean {
  if (typeof given !== 'string' || given.length === 0 || given.length > 256) return false;
  return timingSafeEqual(digest(expected), digest(given));
}

function overlayCsp(port: number): string {
  return [
    "default-src 'none'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "font-src 'self'",
    "img-src 'self' data:",
    `connect-src ws://127.0.0.1:${port} ws://localhost:${port}`,
    "base-uri 'none'",
    "form-action 'none'",
    "frame-ancestors 'none'",
  ].join('; ');
}

/**
 * Localhost overlay server for OBS browser sources (QR-017, ADR-0009).
 *
 * - Binds to loopback only, and checks the Host header on every request, which
 *   blocks DNS-rebinding pages that resolve a public name to 127.0.0.1.
 * - Read-only: GET pages and static assets, plus one WebSocket. No admin, no
 *   database, no CORS, no credentials in responses or logs.
 * - WebSocket needs the access token AND a same-origin `Origin` header, so a web
 *   page open in the streamer's browser cannot connect even if it guesses the port.
 * - Scope `race` (trusted OBS race source) receives the race input including the
 *   winner; scope `hud` receives only the redacted live state and events whose
 *   time has come.
 */
export async function startOverlayServer(opts: OverlayServerOptions): Promise<OverlayServer> {
  const host = opts.host ?? '127.0.0.1';
  if (!['127.0.0.1', '::1', 'localhost'].includes(host))
    throw new Error('overlay server must bind to loopback');
  if (opts.tokens.race.length < 32 || opts.tokens.hud.length < 32)
    throw new Error('overlay token too short');
  if (tokenMatches(opts.tokens.race, opts.tokens.hud))
    throw new Error('race and HUD tokens must differ');
  const coinToken = opts.coin ? opts.tokens.coin : undefined;
  if (opts.coin && (!coinToken || coinToken.length < 32)) throw new Error('coin token too short');
  if (
    coinToken &&
    (tokenMatches(coinToken, opts.tokens.race) || tokenMatches(coinToken, opts.tokens.hud))
  )
    throw new Error('the coin token must differ from the race and HUD tokens');
  const bannerToken = opts.banner ? opts.tokens.banner : undefined;
  if (opts.banner && (!bannerToken || bannerToken.length < 32))
    throw new Error('banner token too short');
  if (
    bannerToken &&
    [opts.tokens.race, opts.tokens.hud, coinToken].some((k) => k && tokenMatches(k, bannerToken))
  )
    throw new Error('the banner token must differ from the other tokens');
  const quizToken = opts.quiz ? opts.tokens.quiz : undefined;
  if (opts.quiz && (!quizToken || quizToken.length < 32)) throw new Error('quiz token too short');
  if (
    quizToken &&
    [opts.tokens.race, opts.tokens.hud, coinToken, bannerToken].some(
      (k) => k && tokenMatches(k, quizToken),
    )
  )
    throw new Error('the quiz token must differ from the other tokens');
  const boardToken = opts.leaderboard ? opts.tokens.leaderboard : undefined;
  if (opts.leaderboard && (!boardToken || boardToken.length < 32))
    throw new Error('leaderboard token too short');
  if (
    boardToken &&
    [opts.tokens.race, opts.tokens.hud, coinToken, bannerToken, quizToken].some(
      (k) => k && tokenMatches(k, boardToken),
    )
  )
    throw new Error('the leaderboard token must differ from the other tokens');
  const alertToken = opts.subalerts ? opts.tokens.subalerts : undefined;
  if (opts.subalerts && (!alertToken || alertToken.length < 32))
    throw new Error('subalerts token too short');
  if (
    alertToken &&
    [opts.tokens.race, opts.tokens.hud, coinToken, bannerToken, quizToken, boardToken].some(
      (k) => k && tokenMatches(k, alertToken),
    )
  )
    throw new Error('the subalerts token must differ from the other tokens');
  const port = opts.port ?? DEFAULT_OVERLAY_PORT;
  const indexFile = join(opts.staticDir, 'index.html');
  if (!existsSync(indexFile)) throw new Error(`overlay build not found in ${opts.staticDir}`);

  // logger off: query strings carry the token and must never be written anywhere.
  const app = Fastify({ logger: false, bodyLimit: 1024, disableRequestLogging: true });
  await app.register(fastifyWebsocket, {
    options: { maxPayload: MAX_CLIENT_MESSAGE, perMessageDeflate: false },
  });

  let boundPort = port;
  const allowedHosts = () =>
    new Set([`127.0.0.1:${boundPort}`, `localhost:${boundPort}`, `[::1]:${boundPort}`]);
  const allowedOrigins = () =>
    new Set([`http://127.0.0.1:${boundPort}`, `http://localhost:${boundPort}`]);
  let clients = 0;

  app.addHook('onRequest', async (req, reply) => {
    if (!allowedHosts().has(String(req.headers.host ?? '').toLowerCase())) {
      return reply.code(421).header('Cache-Control', 'no-store').send('Misdirected Request');
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      return reply.code(405).send('Method Not Allowed');
    }
    reply
      .header('X-Content-Type-Options', 'nosniff')
      .header('Referrer-Policy', 'no-referrer')
      .header('Cross-Origin-Resource-Policy', 'same-origin')
      .header('X-Frame-Options', 'DENY');
  });

  await app.register(fastifyStatic, {
    root: join(opts.staticDir, 'assets'),
    prefix: '/assets/',
    dotfiles: 'deny',
    index: false,
    list: false,
    decorateReply: false,
  });

  const html = readFileSync(indexFile, 'utf8');
  app.get('/overlay/:view', async (req, reply) => {
    const { view } = req.params as { view: string };
    if (!(OVERLAY_VIEWS as readonly string[]).includes(view))
      return reply.code(404).send('Not Found');
    return reply
      .header('Content-Type', 'text/html; charset=utf-8')
      .header('Cache-Control', 'no-store')
      .header('Content-Security-Policy', overlayCsp(boundPort))
      .send(html);
  });

  app.get('/health', async () => ({ ok: true }));

  // QR-043: the banner image. Only the managed image of the CURRENT banner,
  // only with the banner key; never a path from the request.
  app.get('/overlay-asset/:name', async (req, reply) => {
    const { name } = req.params as { name: string };
    const q = req.query as Record<string, unknown>;
    if (!opts.banner || !bannerToken || !tokenMatches(bannerToken, q.token)) {
      return reply.code(401).header('Cache-Control', 'no-store').send();
    }
    const file = opts.banner.imageFile(name);
    if (!file) return reply.code(404).header('Cache-Control', 'no-store').send();
    let bytes: Buffer;
    try {
      bytes = readFileSync(file);
    } catch {
      return reply.code(404).header('Cache-Control', 'no-store').send();
    }
    const type = name.endsWith('.png')
      ? 'image/png'
      : name.endsWith('.webp')
        ? 'image/webp'
        : 'image/jpeg';
    return reply
      .header('Content-Type', type)
      .header('Cache-Control', 'no-store')
      .header('Content-Security-Policy', "default-src 'none'")
      .send(bytes);
  });

  const authorize = (
    req: FastifyRequest,
  ):
    | { scope: Scope | 'coin' | 'banner' | 'quiz' | 'leaderboard' | 'subalerts' }
    | { error: number } => {
    const q = req.query as Record<string, unknown>;
    if (!allowedOrigins().has(String(req.headers.origin ?? ''))) return { error: 403 };
    // The key decides the scope; a requested scope must match it.
    const scope: Scope | 'coin' | 'banner' | 'quiz' | 'leaderboard' | 'subalerts' | null =
      tokenMatches(opts.tokens.race, q.token)
        ? 'race'
        : tokenMatches(opts.tokens.hud, q.token)
          ? 'hud'
          : coinToken && tokenMatches(coinToken, q.token)
            ? 'coin'
            : bannerToken && tokenMatches(bannerToken, q.token)
              ? 'banner'
              : quizToken && tokenMatches(quizToken, q.token)
                ? 'quiz'
                : boardToken && tokenMatches(boardToken, q.token)
                  ? 'leaderboard'
                  : alertToken && tokenMatches(alertToken, q.token)
                    ? 'subalerts'
                    : null;
    if (!scope) return { error: 401 };
    if (q.scope !== undefined && q.scope !== scope) return { error: 403 };
    if (clients >= MAX_CLIENTS) return { error: 429 };
    return { scope };
  };

  app.get(
    '/ws',
    {
      websocket: true,
      // Reject before the upgrade so unauthorised clients never get a socket.
      preValidation: async (req, reply) => {
        const auth = authorize(req);
        if ('error' in auth) await reply.code(auth.error).send();
      },
    },
    (socket, req) => {
      const auth = authorize(req);
      if ('error' in auth) {
        socket.close(1008, 'unauthorized');
        return;
      }
      clients++;
      const send = (msg: object) => {
        if (socket.readyState !== socket.OPEN) return;
        if (socket.bufferedAmount > SLOW_CLIENT_BYTES) {
          socket.close(1013, 'too slow');
          return;
        }
        // Periodic HUD refreshes can be dropped for a lagging client; changes cannot.
        if ((msg as { scope?: string }).scope === 'hud' && socket.bufferedAmount > HUD_SKIP_BYTES)
          return;
        socket.send(JSON.stringify(msg));
      };
      // The coin scope only ever sees sanitized coin aggregates (QR-042).
      const unsubscribe =
        auth.scope === 'coin'
          ? opts.coin!.subscribe(send)
          : auth.scope === 'banner'
            ? opts.banner!.subscribe(send)
            : auth.scope === 'quiz'
              ? opts.quiz!.subscribe(send)
              : auth.scope === 'leaderboard'
                ? opts.leaderboard!.subscribe(send)
                : auth.scope === 'subalerts'
                  ? opts.subalerts!.subscribe(send)
                  : opts.hub.subscribe(auth.scope, send);
      socket.on('message', (raw: Buffer) => {
        // Read-only channel: the only accepted message is a ping.
        let msg: unknown;
        try {
          msg = JSON.parse(raw.toString('utf8'));
        } catch {
          socket.close(1008, 'invalid message');
          return;
        }
        if ((msg as { type?: unknown })?.type === 'ping')
          send({
            type: 'pong',
            serverNow:
              auth.scope === 'coin'
                ? opts.coin!.clock()
                : auth.scope === 'quiz'
                  ? opts.quiz!.clock()
                  : auth.scope === 'subalerts'
                    ? opts.subalerts!.clock()
                    : Date.now(),
          });
        else socket.close(1008, 'read-only');
      });
      socket.on('close', () => {
        clients--;
        unsubscribe();
      });
    },
  );

  app.setNotFoundHandler((_req, reply) => reply.code(404).send('Not Found'));

  await app.listen({ host, port });
  const address = app.server.address();
  boundPort = typeof address === 'object' && address ? address.port : port;
  return {
    app,
    port: boundPort,
    url: `http://127.0.0.1:${boundPort}`,
    close: () => app.close(),
    clientCount: () => clients,
  };
}

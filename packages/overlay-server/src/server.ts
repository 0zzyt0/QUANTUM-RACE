import { createHash, timingSafeEqual } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import fastifyStatic from '@fastify/static';
import fastifyWebsocket from '@fastify/websocket';
import type { Scope, SessionHub } from './session.js';

/** Overlay pages served at /overlay/<view>. All are read-only. */
export const OVERLAY_VIEWS = [
  'race',
  'standings',
  'countdown',
  'winner',
  'alerts',
  'prize',
] as const;
export type OverlayView = (typeof OVERLAY_VIEWS)[number];

export const DEFAULT_OVERLAY_PORT = 8787;
const MAX_CLIENTS = 32;
const MAX_CLIENT_MESSAGE = 512;

export interface OverlayServerOptions {
  hub: SessionHub;
  /** Access credential for WebSocket clients (≥ 32 chars, random). */
  token: string;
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
  if (opts.token.length < 32) throw new Error('overlay token too short');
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

  const authorize = (req: FastifyRequest): { scope: Scope } | { error: number } => {
    const q = req.query as Record<string, unknown>;
    if (!allowedOrigins().has(String(req.headers.origin ?? ''))) return { error: 403 };
    if (!tokenMatches(opts.token, q.token)) return { error: 401 };
    const scope = q.scope === 'race' || q.scope === 'hud' ? q.scope : null;
    if (!scope) return { error: 400 };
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
      const send = (msg: unknown) => {
        if (socket.readyState === socket.OPEN) socket.send(JSON.stringify(msg));
      };
      const unsubscribe = opts.hub.subscribe(auth.scope, send);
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
          send({ type: 'pong', serverNow: Date.now() });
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

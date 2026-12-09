/**
 * Read-only Helix calls for presence (QR-013). Main process only. Errors never
 * carry headers, tokens or raw provider bodies.
 */
const BASE = 'https://api.twitch.tv/helix';
const MAX_BYTES = 512 * 1024;
const ID = /^[1-9][0-9]{0,31}$/;
const LOGIN = /^[a-z0-9_]{1,25}$/;

export class HelixReadError extends Error {
  constructor(readonly status: number) {
    super('Helix read failed');
    this.name = 'HelixReadError';
  }
}

export interface Chatter {
  userId: string;
  login: string;
  displayName: string;
}

async function getJson(
  url: string,
  clientId: string,
  access: string,
  transport: typeof fetch,
  signal: AbortSignal,
): Promise<Record<string, unknown>> {
  if (!/^[a-zA-Z0-9]{10,100}$/.test(clientId) || !/^[!-~]{1,4096}$/.test(access)) {
    throw new HelixReadError(0);
  }
  let response: Response;
  try {
    response = await transport(url, {
      method: 'GET',
      redirect: 'error',
      signal: AbortSignal.any([signal, AbortSignal.timeout(8000)]),
      headers: { 'Client-Id': clientId, Authorization: `Bearer ${access}` },
    });
  } catch {
    throw new HelixReadError(0);
  }
  if (response.status !== 200) {
    await response.body?.cancel().catch(() => undefined);
    throw new HelixReadError(response.status);
  }
  const text = await response.text().catch(() => '');
  if (text.length === 0 || text.length > MAX_BYTES) throw new HelixReadError(0);
  try {
    const body: unknown = JSON.parse(text);
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new Error('shape');
    return body as Record<string, unknown>;
  } catch {
    throw new HelixReadError(0);
  }
}

/** True if the channel is live right now (GET /streams). */
export async function getStreamLive(
  clientId: string,
  access: string,
  userId: string,
  transport: typeof fetch = fetch,
  signal: AbortSignal = AbortSignal.timeout(8000),
): Promise<boolean> {
  if (!ID.test(userId)) throw new HelixReadError(0);
  const body = await getJson(
    `${BASE}/streams?user_id=${userId}&type=live&first=1`,
    clientId,
    access,
    transport,
    signal,
  );
  if (!Array.isArray(body.data)) throw new HelixReadError(0);
  return body.data.some(
    (s) => !!s && typeof s === 'object' && (s as Record<string, unknown>).type === 'live',
  );
}

/**
 * Everyone Twitch lists as connected to chat (GET /chat/chatters, paginated).
 * Needs moderator:read:chatters for `moderatorId` (the broadcaster here).
 * Bounded: at most `limit` chatters; invalid entries are skipped.
 */
export async function getChatters(
  clientId: string,
  access: string,
  broadcasterId: string,
  moderatorId: string,
  transport: typeof fetch = fetch,
  limit = 5000,
): Promise<Chatter[]> {
  if (!ID.test(broadcasterId) || !ID.test(moderatorId)) throw new HelixReadError(0);
  const out = new Map<string, Chatter>();
  let cursor: string | null = null;
  for (let page = 0; page < 20 && out.size < limit; page++) {
    const q = new URLSearchParams({
      broadcaster_id: broadcasterId,
      moderator_id: moderatorId,
      first: '1000',
    });
    if (cursor) q.set('after', cursor);
    const body = await getJson(
      `${BASE}/chat/chatters?${q.toString()}`,
      clientId,
      access,
      transport,
      AbortSignal.timeout(8000),
    );
    if (!Array.isArray(body.data)) throw new HelixReadError(0);
    for (const raw of body.data) {
      if (!raw || typeof raw !== 'object') continue;
      const r = raw as Record<string, unknown>;
      if (
        typeof r.user_id !== 'string' ||
        !ID.test(r.user_id) ||
        typeof r.user_login !== 'string' ||
        !LOGIN.test(r.user_login) ||
        typeof r.user_name !== 'string'
      ) {
        continue;
      }
      out.set(r.user_id, {
        userId: r.user_id,
        login: r.user_login,
        displayName: r.user_name.slice(0, 100),
      });
      if (out.size >= limit) break;
    }
    const pag = body.pagination as Record<string, unknown> | undefined;
    cursor =
      pag && typeof pag.cursor === 'string' && /^[A-Za-z0-9_=-]{1,512}$/.test(pag.cursor)
        ? pag.cursor
        : null;
    if (!cursor) break;
  }
  return [...out.values()];
}

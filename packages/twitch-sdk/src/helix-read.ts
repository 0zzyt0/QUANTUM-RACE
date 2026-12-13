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
  if (body.data.length === 0) return false;
  const stream: unknown = body.data[0];
  if (
    body.data.length !== 1 ||
    !stream ||
    typeof stream !== 'object' ||
    !('type' in stream) ||
    stream.type !== 'live' ||
    !('user_id' in stream) ||
    stream.user_id !== userId
  )
    throw new HelixReadError(0);
  return true;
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

/** Complete follower roster or an error; never interpret a partial list as unfollows. */
export async function getChannelFollowers(
  clientId: string,
  access: string,
  broadcasterId: string,
  transport: typeof fetch = fetch,
): Promise<Map<string, number>> {
  if (!ID.test(broadcasterId)) throw new HelixReadError(0);
  const out = new Map<string, number>();
  const seen = new Set<string>();
  const signal = AbortSignal.timeout(35_000);
  let cursor: string | null = null;
  for (let page = 0; page < 100; page++) {
    const q = new URLSearchParams({ broadcaster_id: broadcasterId, first: '100' });
    if (cursor) q.set('after', cursor);
    const body = await getJson(
      `${BASE}/channels/followers?${q}`,
      clientId,
      access,
      transport,
      signal,
    );
    if (!Array.isArray(body.data)) throw new HelixReadError(0);
    for (const raw of body.data) {
      if (!raw || typeof raw !== 'object') throw new HelixReadError(0);
      const r = raw as Record<string, unknown>;
      if (
        typeof r.user_id !== 'string' ||
        !ID.test(r.user_id) ||
        typeof r.followed_at !== 'string'
      ) {
        throw new HelixReadError(0);
      }
      const at = Date.parse(r.followed_at);
      if (!Number.isFinite(at)) throw new HelixReadError(0);
      out.set(r.user_id, at);
    }
    const p = body.pagination as Record<string, unknown> | undefined;
    if (!p || p.cursor === undefined) {
      if (typeof body.total !== 'number' || body.total !== out.size) throw new HelixReadError(0);
      return out;
    }
    if (typeof p.cursor !== 'string' || p.cursor.length > 2048 || !p.cursor || seen.has(p.cursor)) {
      throw new HelixReadError(0);
    }
    cursor = p.cursor;
    seen.add(cursor);
  }
  throw new HelixReadError(0);
}

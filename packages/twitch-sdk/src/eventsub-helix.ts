import type { SubscriptionPlan } from './eventsub.js';

const URL = 'https://api.twitch.tv/helix/eventsub/subscriptions';
const MAX_BYTES = 64 * 1024;

export class EventSubRequestError extends Error {
  constructor(readonly status: number) {
    super('EventSub subscription request failed');
    this.name = 'EventSubRequestError';
  }
}

function obj(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new EventSubRequestError(0);
  }
  return value as Record<string, unknown>;
}

/** Main-process transport; caller supplies only the token for the selected role. */
export async function createSubscription(
  clientId: string,
  access: string,
  sessionId: string,
  plan: SubscriptionPlan,
  transport: typeof fetch = fetch,
  signal: AbortSignal = AbortSignal.timeout(8000),
): Promise<string> {
  if (
    !/^[a-zA-Z0-9]{10,100}$/.test(clientId) ||
    /\s/.test(clientId) ||
    !/^[!-~]{1,4096}$/.test(access) ||
    /\s/.test(access) ||
    !/^[a-zA-Z0-9_-]{1,128}$/.test(sessionId) ||
    /\s/.test(sessionId)
  ) {
    throw new EventSubRequestError(0);
  }
  try {
    const response = await transport(URL, {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.any([signal, AbortSignal.timeout(8000)]),
      headers: {
        'Client-Id': clientId,
        Authorization: `Bearer ${access}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        ...plan,
        transport: { method: 'websocket', session_id: sessionId },
      }),
    });
    if (response.status !== 202) {
      await response.body?.cancel().catch(() => undefined);
      throw new EventSubRequestError(response.status);
    }
    const reader = response.body?.getReader();
    if (!reader) throw new EventSubRequestError(0);
    const decoder = new TextDecoder('utf-8', { fatal: true });
    let text = '';
    let bytes = 0;
    try {
      for (;;) {
        const chunk = await reader.read();
        if (chunk.done) break;
        bytes += chunk.value.byteLength;
        if (bytes > MAX_BYTES) throw new EventSubRequestError(0);
        text += decoder.decode(chunk.value, { stream: true });
      }
      text += decoder.decode();
    } finally {
      await reader.cancel().catch(() => undefined);
      reader.releaseLock();
    }
    const body = obj(JSON.parse(text));
    if (!Array.isArray(body.data) || body.data.length !== 1) {
      throw new EventSubRequestError(0);
    }
    const sub = obj(body.data[0]);
    const condition = obj(sub.condition);
    const connection = obj(sub.transport);
    if (
      sub.status !== 'enabled' ||
      sub.type !== plan.type ||
      sub.version !== plan.version ||
      condition.broadcaster_user_id !== plan.condition.broadcaster_user_id ||
      condition.user_id !== plan.condition.user_id ||
      connection.method !== 'websocket' ||
      connection.session_id !== sessionId ||
      typeof sub.id !== 'string' ||
      !/^[a-zA-Z0-9_-]{1,128}$/.test(sub.id) ||
      /\s/.test(sub.id)
    ) {
      throw new EventSubRequestError(0);
    }
    return sub.id;
  } catch (error) {
    // No headers, raw provider bodies or tokens in error objects.
    if (error instanceof EventSubRequestError) throw error;
    throw new EventSubRequestError(0);
  }
}

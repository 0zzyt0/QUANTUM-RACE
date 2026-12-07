/**
 * Helix «Send Chat Message» (QR-012). Main process only; the caller supplies
 * the BOT's user access token (scope user:write:chat). No raw provider bodies,
 * headers or tokens ever end up in errors.
 */
const URL = 'https://api.twitch.tv/helix/chat/messages';
const MAX_BYTES = 16 * 1024;
/** Twitch limit for one chat message. */
export const CHAT_MAX_CHARS = 500;

export type ChatSendOutcome =
  | 'sent'
  | 'dropped' // accepted by Helix but not delivered (AutoMod, duplicate, rate…)
  | 'rate_limited' // 429
  | 'unauthorized' // 401/403: token or scope problem
  | 'error';

export interface ChatSendInput {
  broadcasterId: string;
  senderId: string;
  message: string;
  /** Reply in-thread to this chat message id (optional). */
  replyTo?: string;
}

const ID = /^[1-9][0-9]{0,31}$/;
const OPAQUE = /^[a-zA-Z0-9_-]{1,128}$/;

/** Plain text only: no control characters, bounded, never empty. */
export function chatText(raw: string): string {
  return raw
    .replace(/[\p{Cc}\p{Cf}]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, CHAT_MAX_CHARS);
}

export async function sendChatMessage(
  clientId: string,
  access: string,
  input: ChatSendInput,
  transport: typeof fetch = fetch,
  signal: AbortSignal = AbortSignal.timeout(8000),
): Promise<ChatSendOutcome> {
  const message = chatText(input.message);
  if (
    !/^[a-zA-Z0-9]{10,100}$/.test(clientId) ||
    !/^[!-~]{1,4096}$/.test(access) ||
    !ID.test(input.broadcasterId) ||
    !ID.test(input.senderId) ||
    (input.replyTo !== undefined && !OPAQUE.test(input.replyTo)) ||
    message.length === 0
  ) {
    return 'error';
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
        broadcaster_id: input.broadcasterId,
        sender_id: input.senderId,
        message,
        ...(input.replyTo ? { reply_parent_message_id: input.replyTo } : {}),
      }),
    });
    if (response.status === 429) return drain(response, 'rate_limited');
    if (response.status === 401 || response.status === 403) {
      return drain(response, 'unauthorized');
    }
    if (response.status !== 200) return drain(response, 'error');
    const text = await response.text();
    if (text.length > MAX_BYTES) return 'error';
    const body = JSON.parse(text) as { data?: Array<{ is_sent?: unknown }> };
    const first = Array.isArray(body.data) ? body.data[0] : undefined;
    return first?.is_sent === true ? 'sent' : 'dropped';
  } catch {
    return 'error';
  }
}

async function drain(response: Response, outcome: ChatSendOutcome): Promise<ChatSendOutcome> {
  await response.body?.cancel().catch(() => undefined);
  return outcome;
}

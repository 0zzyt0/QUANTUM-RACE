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
  return (await sendChatMessageDetailed(clientId, access, input, transport, signal)).outcome;
}

/** Same as sendChatMessage, plus Twitch's message id when it was sent (QR-043). */
export interface ChatSendResult {
  outcome: ChatSendOutcome;
  messageId?: string;
}

export async function sendChatMessageDetailed(
  clientId: string,
  access: string,
  input: ChatSendInput,
  transport: typeof fetch = fetch,
  signal: AbortSignal = AbortSignal.timeout(8000),
): Promise<ChatSendResult> {
  const r = (outcome: ChatSendOutcome): ChatSendResult => ({ outcome });
  const message = chatText(input.message);
  if (
    !/^[a-zA-Z0-9]{10,100}$/.test(clientId) ||
    !/^[!-~]{1,4096}$/.test(access) ||
    !ID.test(input.broadcasterId) ||
    !ID.test(input.senderId) ||
    (input.replyTo !== undefined && !OPAQUE.test(input.replyTo)) ||
    message.length === 0
  ) {
    return r('error');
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
    if (response.status === 429) return r(await drain(response, 'rate_limited'));
    if (response.status === 401 || response.status === 403) {
      return r(await drain(response, 'unauthorized'));
    }
    if (response.status !== 200) return r(await drain(response, 'error'));
    const text = await response.text();
    if (text.length > MAX_BYTES) return r('error');
    const body = JSON.parse(text) as { data?: Array<{ is_sent?: unknown; message_id?: unknown }> };
    const first = Array.isArray(body.data) ? body.data[0] : undefined;
    if (first?.is_sent !== true) return r('dropped');
    const id = first.message_id;
    return typeof id === 'string' && OPAQUE.test(id)
      ? { outcome: 'sent', messageId: id }
      : { outcome: 'sent' };
  } catch {
    return r('error');
  }
}

async function drain(response: Response, outcome: ChatSendOutcome): Promise<ChatSendOutcome> {
  await response.body?.cancel().catch(() => undefined);
  return outcome;
}

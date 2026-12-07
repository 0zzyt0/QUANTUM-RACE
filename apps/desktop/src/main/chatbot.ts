import {
  Cooldowns,
  OutboundQueue,
  SILENT,
  parseCommand,
  type ParsedCommand,
} from '@quantum-race/chat-commands';
import { sendChatMessage, type ChatSendOutcome } from '@quantum-race/twitch-sdk';
import type { TwitchNotice } from './twitch-events.js';
import type { FeedContext } from './twitch-feed.js';
import type { ChatInput, ChatReply } from './chat.js';

export interface ChatBotDeps {
  /** Bot context (channel id, bot user id, token) or null when not connected. */
  context: () => FeedContext | null;
  /** True only while the REAL database is open. */
  production: () => boolean;
  /**
   * Run the command against the database (through the main serial queue);
   * `stillCurrent` must be re-checked inside the queue (review E3).
   */
  handle: (input: ChatInput, stillCurrent: () => boolean) => Promise<ChatReply>;
  send?: (
    ctx: FeedContext,
    message: string,
    replyTo: string | undefined,
  ) => Promise<ChatSendOutcome>;
  now?: () => number;
}

export interface ChatBotStats {
  commands: number;
  replies: number;
  dropped: number;
  lastSend: ChatSendOutcome | null;
}

/**
 * QR-012 chat bot. Chat text is untrusted: only `!command [n]` is parsed,
 * the bot ignores its own messages, cooldowns stop spam, and replies go out
 * through a bounded queue under Twitch's rate limit. Nothing happens unless the
 * real database is open.
 */
export class ChatBot {
  private readonly now: () => number;
  private readonly cooldowns: Cooldowns;
  private readonly outbox: OutboundQueue;
  private timer: ReturnType<typeof setInterval> | null = null;
  private sending = false;
  private stat: ChatBotStats = { commands: 0, replies: 0, dropped: 0, lastSend: null };

  constructor(private readonly deps: ChatBotDeps) {
    this.now = deps.now ?? (() => performance.now());
    this.cooldowns = new Cooldowns(this.now);
    this.outbox = new OutboundQueue(this.now);
  }

  start(): void {
    if (!this.timer) this.timer = setInterval(() => void this.flush(), 500);
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  get stats(): ChatBotStats {
    return { ...this.stat, dropped: this.outbox.dropped };
  }

  /** Feed every notice of the bot's EventSub connection here. */
  async onNotice(n: TwitchNotice, stillCurrent: () => boolean = () => true): Promise<void> {
    const e = n.event;
    if (e.type !== 'channel.chat.message' || !this.deps.production()) return;
    const ctx = this.deps.context();
    if (!ctx || e.userId === ctx.userId) return; // never react to itself
    const command: ParsedCommand | null = parseCommand(e.text);
    if (!command || !this.cooldowns.allow(e.userId, command.command)) return;
    this.stat.commands++;
    const reply = await this.deps.handle(
      {
        messageId: e.chatId,
        chatter: { twitchUserId: e.userId, login: e.login, displayName: e.displayName },
        command,
        at: Date.now(),
      },
      stillCurrent,
    );
    if (reply && !SILENT.has(command.command)) {
      this.outbox.push({ text: reply, replyTo: e.chatId, priority: 'reply' });
    }
  }

  /** Announcement for everyone (e.g. a Heads or Tails round). */
  announce(text: string): void {
    if (this.deps.production() && this.deps.context()) {
      this.outbox.push({ text, priority: 'announce' }, 60_000);
    }
  }

  async flush(): Promise<void> {
    if (this.sending) return;
    const ctx = this.deps.context();
    if (!ctx || !this.deps.production()) return;
    const msg = this.outbox.next();
    if (!msg) return;
    this.sending = true;
    try {
      const send =
        this.deps.send ??
        ((c: FeedContext, text: string, replyTo: string | undefined) =>
          sendChatMessage(c.clientId, c.token(), {
            broadcasterId: c.channelId,
            senderId: c.userId,
            message: text,
            replyTo,
          }));
      let outcome: ChatSendOutcome;
      try {
        outcome = await send(ctx, msg.text, msg.replyTo);
      } catch {
        outcome = 'error'; // token no longer usable, network…
      }
      this.stat.lastSend = outcome;
      if (outcome === 'sent') this.stat.replies++;
      if (outcome === 'rate_limited') {
        this.outbox.backOff();
        this.outbox.requeue(msg); // retried after the window, unless it expires first
      }
    } finally {
      this.sending = false;
    }
  }
}

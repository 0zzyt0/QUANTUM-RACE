import {
  Cooldowns,
  OutboundQueue,
  SILENT,
  parseCommand,
  parseQuizAnswer,
  type ParsedCommand,
  type Command,
} from '@quantum-race/chat-commands';
import {
  sendChatMessage,
  sendChatMessageDetailed,
  type ChatSendOutcome,
  type ChatSendResult,
} from '@quantum-race/twitch-sdk';
import type { TwitchNotice } from './twitch-events.js';
import type { FeedContext } from './twitch-feed.js';
import type { ChatInput, ChatReply } from './chat.js';

export interface ChatBotDeps {
  /** Bot context (channel id, bot user id, token) or null when not connected. */
  context: () => FeedContext | null;
  /** True only while the REAL database is open. */
  production: () => boolean;
  commandIndex?: () => ReadonlyMap<string, Command>;
  /**
   * Identity of the current bot account + open database (review B3), or null.
   * Replies and announcements are only sent within the scope they were made
   * for; anything queued for an older scope is dropped.
   */
  scope: () => string | null;
  /**
   * Run the command against the database (through the main serial queue);
   * `stillCurrent` must be re-checked inside the queue (review E3).
   */
  handle: (input: ChatInput, stillCurrent: () => boolean) => Promise<ChatReply>;
  /** QR-027: a quiz answer (`A`–`D`); silent, at most once per message. */
  quizAnswer?: (
    input: Omit<ChatInput, 'command'> & { label: 'A' | 'B' | 'C' | 'D' },
    stillCurrent: () => boolean,
  ) => Promise<unknown>;
  send?: (
    ctx: FeedContext,
    message: string,
    replyTo: string | undefined,
  ) => Promise<ChatSendOutcome>;
  /** Send returning Twitch's message id (QR-043 publications). */
  sendDetailed?: (ctx: FeedContext, message: string) => Promise<ChatSendResult>;
  now?: () => number;
  /** Wall clock for publication times. */
  wall?: () => number;
}

export type PublishResult =
  | { ok: true; ref: string; at: number }
  | { ok: false; reason: ChatSendOutcome | 'no_bot' | 'busy' | 'stale' };

export interface ChatBotStats {
  received: number;
  ownMessages: number;
  noContext: number;
  unknownCommands: number;
  ordinaryMessages: number;
  cooldowns: number;
  quizAnswers: number;
  commands: number;
  replies: number;
  dropped: number;
  lastSend: ChatSendOutcome | null;
  processingErrors: number;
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
  private stat: ChatBotStats = {
    received: 0,
    ownMessages: 0,
    noContext: 0,
    unknownCommands: 0,
    ordinaryMessages: 0,
    cooldowns: 0,
    quizAnswers: 0,
    commands: 0,
    replies: 0,
    dropped: 0,
    lastSend: null,
    processingErrors: 0,
  };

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
    this.stat.received++;
    const ctx = this.deps.context();
    const scope = this.deps.scope();
    if (!ctx || !scope || !stillCurrent()) {
      this.stat.noContext++;
      return;
    }
    if (e.userId === ctx.userId) {
      this.stat.ownMessages++;
      return; // never react to itself
    }
    const command: ParsedCommand | null = parseCommand(e.text, this.deps.commandIndex?.());
    if (!command) {
      // QR-027: `A`–`D` / `!a`–`!d` answer the open quiz question (silent).
      const label = parseQuizAnswer(e.text);
      if (label && this.deps.quizAnswer) {
        this.stat.quizAnswers++;
        await this.deps.quizAnswer(
          {
            messageId: e.chatId,
            chatter: { twitchUserId: e.userId, login: e.login, displayName: e.displayName },
            label,
            sentAt: n.sentAt,
            at: Date.now(),
          },
          () => stillCurrent() && this.deps.scope() === scope,
        );
      } else if (e.text.trimStart().startsWith('!')) {
        this.stat.unknownCommands++;
      } else {
        this.stat.ordinaryMessages++;
      }
      return;
    }
    if (!this.cooldowns.allow(e.userId, command.command)) {
      this.stat.cooldowns++;
      return;
    }
    this.stat.commands++;
    const reply = await this.deps
      .handle(
        {
          messageId: e.chatId,
          chatter: {
            twitchUserId: e.userId,
            login: e.login,
            displayName: e.displayName,
            subscriber: e.subscriber === true,
          },
          command,
          sentAt: n.sentAt,
          at: Date.now(),
        },
        () => stillCurrent() && this.deps.scope() === scope,
      )
      .catch((error: unknown) => {
        this.stat.processingErrors++;
        throw error;
      });
    // B3: a reply computed for an older account/database is never sent.
    if (reply && !SILENT.has(command.command) && this.deps.scope() === scope) {
      this.outbox.push({ text: reply, replyTo: e.chatId, priority: 'reply', scope });
    }
  }

  /** Current bot + database + authorization scope (null when not usable). */
  currentScope(): string | null {
    return this.deps.production() && this.deps.context() ? this.deps.scope() : null;
  }

  /**
   * Announcement for everyone (e.g. a Heads or Tails round). With `expected`,
   * it is only queued if the scope is still the one it was made for (review
   * QR-042 O3); the send itself is fenced again by scope in flush().
   */
  announce(text: string, expected?: string): void {
    const scope = this.deps.scope();
    if (expected !== undefined && scope !== expected) return;
    if (this.deps.production() && this.deps.context() && scope) {
      this.outbox.push({ text, priority: 'announce', scope }, 60_000);
    }
  }

  /**
   * QR-043: post a giveaway publication NOW and return its evidence reference
   * (`twitch-chat:<channel>:<message id>`) with the time Twitch acknowledged it.
   * Only in production with the bot connected, and only if the scope did not
   * change while sending.
   */
  /**
   * `expected`: the bot scope bound when the message was prepared (S3).
   * `precheck`: synchronous re-check of the prepared intent, run immediately
   * before dispatch (same season/draw, stage still current).
   */
  async publish(text: string, expected?: string, precheck?: () => boolean): Promise<PublishResult> {
    const ctx = this.deps.context();
    const scope = this.deps.scope();
    if (!ctx || !scope || !this.deps.production()) return { ok: false, reason: 'no_bot' };
    if (expected !== undefined && scope !== expected) return { ok: false, reason: 'no_bot' };
    if (this.sending) return { ok: false, reason: 'busy' };
    if (precheck && !precheck()) return { ok: false, reason: 'stale' };
    this.sending = true;
    try {
      const send =
        this.deps.sendDetailed ??
        ((c: FeedContext, message: string) =>
          sendChatMessageDetailed(c.clientId, c.token(), {
            broadcasterId: c.channelId,
            senderId: c.userId,
            message,
          }));
      let res: ChatSendResult;
      try {
        res = await send(ctx, text);
      } catch {
        res = { outcome: 'error' };
      }
      const at = (this.deps.wall ?? Date.now)();
      this.stat.lastSend = res.outcome;
      if (res.outcome !== 'sent') return { ok: false, reason: res.outcome };
      if (!res.messageId || this.deps.scope() !== scope) return { ok: false, reason: 'error' };
      this.stat.replies++;
      return { ok: true, ref: `twitch-chat:${ctx.channelId}:${res.messageId}`, at };
    } finally {
      this.sending = false;
    }
  }

  /** Drop everything queued (account change, mode switch, disconnect). */
  reset(): void {
    this.outbox.dropWhere(() => true);
  }

  async flush(): Promise<void> {
    if (this.sending) return;
    const ctx = this.deps.context();
    const scope = this.deps.scope();
    if (!ctx || !scope || !this.deps.production()) {
      this.reset(); // nothing queued may survive into another context
      return;
    }
    this.outbox.dropWhere((m) => m.scope !== scope);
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
      if (outcome === 'rate_limited' && this.deps.scope() === scope) {
        this.outbox.backOff();
        this.outbox.requeue(msg); // retried after the window, unless it expires first
      }
    } finally {
      this.sending = false;
    }
  }
}

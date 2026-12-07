/**
 * QR-012 chat command engine. Pure: no database, network or clock of its own.
 * Twitch chat text is untrusted input: only `!command [number]` is understood,
 * everything else is ignored.
 */

export const COMMANDS = [
  'qp',
  'tickets',
  'redeem',
  'chance',
  'ranking',
  'prize',
  'rules',
  'help',
  'heads',
  'tails',
] as const;
export type Command = (typeof COMMANDS)[number];

/** Default aliases (ES first). Lower case, ASCII, no «!». */
export const DEFAULT_ALIASES: Readonly<Record<Command, readonly string[]>> = {
  qp: ['qp', 'puntos'],
  tickets: ['tickets', 'boletos'],
  redeem: ['reclamar', 'canjear', 'redeem'],
  chance: ['chance', 'probabilidad'],
  ranking: ['ranking', 'top'],
  prize: ['sorteo', 'premio', 'prize'],
  rules: ['reglas', 'rules'],
  help: ['ayuda', 'comandos', 'help'],
  heads: ['cara', 'heads'],
  tails: ['cruz', 'tails'],
};

/** Commands that only answer the sender (privately relevant data, short reply). */
export const PERSONAL: ReadonlySet<Command> = new Set(['qp', 'tickets', 'redeem', 'chance']);
/** Votes are silent: no reply, no cooldown (one vote per viewer is enforced by the round). */
export const SILENT: ReadonlySet<Command> = new Set(['heads', 'tails']);

export interface ParsedCommand {
  command: Command;
  alias: string;
  /** Optional positive integer argument (e.g. «!reclamar 5»). */
  count: number | null;
}

const MAX_TEXT = 500;

export function buildAliasIndex(
  aliases: Readonly<Record<Command, readonly string[]>> = DEFAULT_ALIASES,
): ReadonlyMap<string, Command> {
  const index = new Map<string, Command>();
  for (const command of COMMANDS) {
    for (const raw of aliases[command]) {
      const alias = raw.toLowerCase();
      if (!/^[a-z0-9_]{1,25}$/.test(alias)) throw new Error(`invalid alias «${raw}»`);
      if (index.has(alias)) throw new Error(`alias «${alias}» used twice`);
      index.set(alias, command);
    }
  }
  return index;
}

const DEFAULT_INDEX = buildAliasIndex();

/**
 * `!alias` or `!alias <n>` (n = 1…1000). Anything else → null. Extra words
 * after the number are ignored (chat often adds emotes).
 */
export function parseCommand(
  text: string,
  index: ReadonlyMap<string, Command> = DEFAULT_INDEX,
): ParsedCommand | null {
  if (typeof text !== 'string' || text.length === 0 || text.length > MAX_TEXT) return null;
  const m = /^\s*!([A-Za-z0-9_]{1,25})(?:\s+(\S+))?/.exec(text);
  if (!m) return null;
  const alias = m[1]!.toLowerCase();
  const command = index.get(alias);
  if (!command) return null;
  let count: number | null = null;
  if (m[2] !== undefined && /^[0-9]{1,4}$/.test(m[2])) {
    const n = Number(m[2]);
    if (n >= 1 && n <= 1000) count = n;
  }
  return { command, alias, count };
}

/**
 * Cooldowns: per viewer per command, and per command for replies that every
 * viewer sees the same way (ranking, prize, rules, help).
 */
export class Cooldowns {
  private readonly lastUser = new Map<string, number>();
  private readonly lastShared = new Map<Command, number>();

  constructor(
    private readonly now: () => number,
    private readonly perUserMs = 10_000,
    private readonly sharedMs = 30_000,
  ) {}

  allow(userId: string, command: Command): boolean {
    if (SILENT.has(command)) return true;
    const now = this.now();
    if (!PERSONAL.has(command)) {
      const last = this.lastShared.get(command) ?? -Infinity;
      if (now - last < this.sharedMs) return false;
      this.lastShared.set(command, now);
      return true;
    }
    const key = `${userId}:${command}`;
    const last = this.lastUser.get(key) ?? -Infinity;
    if (now - last < this.perUserMs) return false;
    this.lastUser.set(key, now);
    if (this.lastUser.size > 20_000) {
      for (const [k, t] of this.lastUser) if (now - t >= this.perUserMs) this.lastUser.delete(k);
    }
    return true;
  }
}

export interface Outgoing {
  text: string;
  replyTo?: string;
  /** Announcements (round open/result) outrank ordinary replies. */
  priority: 'announce' | 'reply';
  /** Drop it if it could not be sent by then. */
  expiresAt: number;
}

/**
 * Outbound chat queue under Twitch's limit for a non-moderator bot
 * (20 messages / 30 s): we use 15 per 30 s and a bounded queue.
 */
export class OutboundQueue {
  private queue: Outgoing[] = [];
  private sentAt: number[] = [];
  dropped = 0;

  constructor(
    private readonly now: () => number,
    private readonly perWindow = 15,
    private readonly windowMs = 30_000,
    private readonly max = 20,
  ) {}

  push(msg: Omit<Outgoing, 'expiresAt'>, ttlMs = 20_000): void {
    this.queue.push({ ...msg, expiresAt: this.now() + ttlMs });
    this.queue.sort((a, b) => (a.priority === b.priority ? 0 : a.priority === 'announce' ? -1 : 1));
    while (this.queue.length > this.max) {
      const i = this.queue.map((q) => q.priority).lastIndexOf('reply');
      this.queue.splice(i >= 0 ? i : this.queue.length - 1, 1);
      this.dropped++;
    }
  }

  /** The next message that may be sent now, or null. Call it often. */
  next(): Outgoing | null {
    const now = this.now();
    const before = this.queue.length;
    this.queue = this.queue.filter((q) => q.expiresAt > now);
    this.dropped += before - this.queue.length;
    this.sentAt = this.sentAt.filter((t) => now - t < this.windowMs);
    if (this.sentAt.length >= this.perWindow) return null;
    const msg = this.queue.shift() ?? null;
    if (msg) this.sentAt.push(now);
    return msg;
  }

  /** Put a message back at the front (e.g. after a 429); it keeps its expiry. */
  requeue(msg: Outgoing): void {
    if (msg.expiresAt > this.now()) this.queue.unshift(msg);
  }

  /** After a 429: stop sending for one full window. */
  backOff(): void {
    const now = this.now();
    this.sentAt = Array.from({ length: this.perWindow }, () => now);
  }

  get length(): number {
    return this.queue.length;
  }
}

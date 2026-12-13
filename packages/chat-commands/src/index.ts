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
  'join',
  'raceJoin',
  'reserve',
  'release',
  // QR-056: ship hangar (cosmetic).
  'ship',
  'hangar',
] as const;
export type Command = (typeof COMMANDS)[number];

export const DEMO_CHAT_COMMANDS = [
  'qp',
  'tickets',
  'redeem',
  'reserve',
  'release',
  'chance',
  'ranking',
  'raceJoin',
  'help',
] as const satisfies readonly Command[];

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
  join: ['unirse', 'join'],
  raceJoin: ['carrera', 'race'],
  reserve: ['participar', 'reserve'],
  release: ['retirar', 'release'],
  ship: ['nave', 'ship'],
  hangar: ['hangar', 'naves'],
};

/** Commands that only answer the sender (privately relevant data, short reply). */
export const PERSONAL: ReadonlySet<Command> = new Set([
  'qp',
  'tickets',
  'redeem',
  'reserve',
  'release',
  'chance',
  'ship',
]);
/** Votes are silent: no reply, no cooldown (one vote per viewer is enforced by the round). */
export const SILENT: ReadonlySet<Command> = new Set(['heads', 'tails', 'join', 'raceJoin']);

export interface ParsedCommand {
  command: Command;
  alias: string;
  /**
   * What followed the alias (QR-012 review B2): `none` (nothing), `count` (a
   * plain non-negative integer, value in `count`, range NOT checked here) or
   * `invalid` (anything else: «-5», «1.5», «abc», two numbers…). Callers that
   * take a quantity must refuse `invalid` and out-of-range counts, never guess.
   */
  arg: 'none' | 'count' | 'invalid';
  count: number | null;
  /** QR-056, `ship` only: the first word after the alias (raw, untrusted), else null. */
  word?: string | null;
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

export type CommandAliases = Record<Command, readonly string[]>;

/** Full replacement, validated before storage; quiz answer aliases stay reserved. */
export function validateCommandAliases(raw: unknown): CommandAliases {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('invalid aliases');
  const obj = raw as Record<string, unknown>;
  if (Object.keys(obj).length !== COMMANDS.length) throw new Error('invalid command keys');
  const result = {} as Record<Command, string[]>;
  for (const command of COMMANDS) {
    const list = obj[command];
    if (!Array.isArray(list) || list.length < 1 || list.length > 8) {
      throw new Error('invalid alias count');
    }
    result[command] = list.map((value: unknown) => {
      if (typeof value !== 'string') throw new Error('invalid alias');
      const alias = value.trim().toLowerCase().replace(/^!/, '');
      if (!/^[a-z0-9_]{1,25}$/.test(alias) || /^[abcd]$/.test(alias)) {
        throw new Error('invalid or reserved alias');
      }
      return alias;
    });
  }
  buildAliasIndex(result);
  return result;
}

/** Upgrade persisted pre-race aliases without taking an existing custom alias. */
export function upgradeCommandAliases(raw: unknown): CommandAliases {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return validateCommandAliases(raw);
  const old = raw as Record<string, unknown>;
  const additions = ['raceJoin', 'reserve', 'release'] as const;
  const missing = additions.filter((key) => !Object.prototype.hasOwnProperty.call(old, key));
  if (missing.length === 0) return validateCommandAliases(raw);
  const upgraded = { ...old };
  const occupied = new Set<string>();
  for (const command of COMMANDS) {
    if (missing.some((key) => key === command)) continue;
    const values = old[command];
    if (!Array.isArray(values)) throw new Error('invalid legacy aliases');
    for (const value of values) {
      if (typeof value !== 'string') throw new Error('invalid legacy alias');
      occupied.add(value.trim().toLowerCase().replace(/^!/, ''));
    }
  }
  const fallback = { raceJoin: 'quantumrace', reserve: 'qrreserve', release: 'qrrelease' };
  for (const command of missing) {
    const free = DEFAULT_ALIASES[command].filter((alias) => !occupied.has(alias));
    if (free.length === 0) {
      let n = 0;
      while (occupied.has(fallback[command] + (n || ''))) n++;
      free.push(fallback[command] + (n || ''));
    }
    upgraded[command] = free;
    free.forEach((alias) => occupied.add(alias));
  }
  return validateCommandAliases(upgraded);
}

const DEFAULT_INDEX = buildAliasIndex();

/**
 * `!alias` or `!alias <n>`. Unknown commands → null. The first word after the
 * alias, if any, must be a plain integer to be a count; later words may be
 * emotes, but a second number makes the request ambiguous (→ `invalid`).
 */
export function parseCommand(
  text: string,
  index: ReadonlyMap<string, Command> = DEFAULT_INDEX,
): ParsedCommand | null {
  if (typeof text !== 'string' || text.length === 0 || text.length > MAX_TEXT) return null;
  const m = /^\s*!([A-Za-z0-9_]{1,25})(?:\s+(.*))?$/s.exec(text);
  if (!m) return null;
  const alias = m[1]!.toLowerCase();
  const command = index.get(alias);
  if (!command) return null;
  const words = (m[2] ?? '').trim().split(/\s+/).filter(Boolean);
  if (command === 'ship') {
    // A ship name, not a count: «!nave lanza». Only the first word, max 20 chars.
    const word = words[0] && words[0].length <= 20 ? words[0] : null;
    return {
      command,
      alias,
      arg: words.length === 0 ? 'none' : word ? 'count' : 'invalid',
      count: null,
      word: words.length === 0 ? null : word,
    };
  }
  if (words.length === 0) return { command, alias, arg: 'none', count: null };
  const [first, ...rest] = words;
  if (!/^[0-9]{1,7}$/.test(first!) || rest.some((w) => /[0-9]/.test(w))) {
    return { command, alias, arg: 'invalid', count: null };
  }
  return { command, alias, arg: 'count', count: Number(first) };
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
  /**
   * Account/database context it was produced for (review B3). The sender drops
   * it if the current context differs; opaque to the queue.
   */
  scope?: string;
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

  /** Remove every queued message matching `stale` (e.g. another context). */
  dropWhere(stale: (msg: Outgoing) => boolean): number {
    const before = this.queue.length;
    this.queue = this.queue.filter((q) => !stale(q));
    const n = before - this.queue.length;
    this.dropped += n;
    return n;
  }

  get length(): number {
    return this.queue.length;
  }
}

/**
 * QR-027: a STAR CITIZEN QUIZ! answer — exactly `A`–`D` or `!a`–`!d` (any case),
 * nothing else on the line. Anything longer is ordinary chat.
 */
export function parseQuizAnswer(text: string): 'A' | 'B' | 'C' | 'D' | null {
  if (typeof text !== 'string' || text.length > 8) return null;
  const m = /^\s*!?([abcdABCD])\s*$/.exec(text);
  return m ? (m[1]!.toUpperCase() as 'A' | 'B' | 'C' | 'D') : null;
}

import type { NovaClient, SayOutcome } from './bridge.js';
import {
  COMMENT_EVENTS,
  fill,
  phraseFor,
  type CommentEvent,
  type Lang,
  type Personality,
} from './phrases.js';

export type Frequency = 'low' | 'normal' | 'high';

export interface NovaSettings {
  enabled: boolean;
  port: number;
  lang: Lang;
  personality: Personality;
  customPhrases: Partial<Record<CommentEvent, string>>;
  frequency: Frequency;
  /** Hold every line this long so the voice matches a delayed broadcast (0–10 s). */
  delayMs: number;
  muted: boolean;
  volume: number;
  /** Comment demo previews and rehearsals. */
  commentDemo: boolean;
  /** Comment REPLAYS (a race already shown, or restarted). */
  commentReplay: boolean;
  /**
   * Opt-in (QR-038): allow QUANTUM RACE to cut NOVA with the bridge's global
   * «callar» — just before the winner line (at its delayed time) and when the
   * race is paused. Off by default because «callar» also stops NOVA's own
   * speech, which may have nothing to do with the race.
   */
  interruptForWinner: boolean;
}

export const DEFAULT_NOVA_SETTINGS: NovaSettings = {
  enabled: false,
  port: 2957,
  lang: 'es',
  personality: 'epic',
  customPhrases: {},
  frequency: 'normal',
  delayMs: 0,
  muted: false,
  volume: 100,
  commentDemo: true,
  commentReplay: false,
  interruptForWinner: false,
};

/** The part of a session message the commentator reads (HUD scope: already public). */
interface SessionMsg {
  type: 'session';
  sessionId: string | null;
  version: number;
  status: 'ready' | 'playing' | 'paused' | 'ended' | null;
  meta: { kind: 'official' | 'rehearsal' | 'demo'; replay: boolean; run?: number } | null;
}

interface EventMsg {
  type: 'event';
  v: number;
  sessionId: string;
  meta: { kind: 'official' | 'rehearsal' | 'demo'; replay: boolean; run?: number };
  event: {
    id: string;
    t: number;
    type: string;
    displayName?: string;
    n?: number;
    tickets?: number;
    total?: number;
    phase?: string;
  };
}

interface Item {
  id: string;
  /** Race time of the event: lines are spoken in race order. */
  t: number;
  event: CommentEvent;
  text: string;
  priority: number;
  dueAt: number;
  expiresAt: number;
  sessionId: string;
  /** Queue generation it was accepted in (QR-038 fencing). */
  generation: number;
  /** Send «callar» right before this line (winner, opt-in). */
  interrupt: boolean;
}

/** Priority (higher first) and how long a line stays worth saying after it is due. */
const RULES: Record<CommentEvent, { priority: number; ttlMs: number }> = {
  winner_revealed: { priority: 100, ttlMs: 30_000 },
  impossible_jump: { priority: 95, ttlMs: 30_000 },
  final_jump: { priority: 80, ttlMs: 4_000 },
  countdown: { priority: 75, ttlMs: 2_500 },
  finalists: { priority: 70, ttlMs: 6_000 },
  briefing: { priority: 65, ttlMs: 10_000 },
  launch: { priority: 60, ttlMs: 4_000 },
  storm_critical: { priority: 55, ttlMs: 6_000 },
  overtake: { priority: 45, ttlMs: 4_000 },
  ship_eliminated: { priority: 40, ttlMs: 4_000 },
  engine_failure: { priority: 30, ttlMs: 4_000 },
  asteroid_collision: { priority: 25, ttlMs: 3_000 },
  quantum_boost: { priority: 20, ttlMs: 3_000 },
  shield_damage: { priority: 15, ttlMs: 3_000 },
};
const REVEAL = 90;

/** What each frequency lets through, and the minimum gap between ordinary lines. */
export const FREQUENCY: Record<Frequency, { minPriority: number; gapMs: number }> = {
  low: { minPriority: 55, gapMs: 7_000 },
  normal: { minPriority: 25, gapMs: 4_000 },
  high: { minPriority: 0, gapMs: 3_000 },
};

/** Below NOVA's own limits (6 in a row, 20 per minute) so we never hit 429. */
const BUCKET = { burst: 5, perMinute: 18 };
const QUEUE_MAX = 6;
const SEEN_MAX = 4_000;
/** How long one of our lines may still be being spoken (400 chars ≈ 20 s). */
const SPEECH_WINDOW_MS = 20_000;

export interface CommentatorStatus {
  connection: 'disabled' | 'online' | 'offline' | 'unauthorized' | 'error';
  novaVersion: string | null;
  phraseVolume: boolean;
  sent: number;
  dropped: number;
  lastLine: string | null;
  lastSentAt: number | null;
}

/** Map a released race event to a commentary moment (null = not commented). */
export function commentEventOf(e: EventMsg['event']): CommentEvent | null {
  if (e.type === 'phase') return e.phase === 'briefing' ? 'briefing' : null;
  if (e.type === 'countdown') return e.n === 3 ? 'countdown' : null;
  return (COMMENT_EVENTS as readonly string[]).includes(e.type) &&
    e.type !== 'briefing' &&
    e.type !== 'countdown'
    ? (e.type as CommentEvent)
    : null;
}

/**
 * NOVA AI race commentator (QR-018).
 *
 * It consumes ONLY the HUD scope of the shared session: snapshots without the
 * race input, and events released once their time has come. It never sees the
 * plan, the seed, the verification file or Twitch ids, so it cannot reveal a
 * winner early. It turns events into short, owner-styled lines and hands them
 * to NOVA's speech bridge with a bounded, prioritised and expiring queue.
 */
export class RaceCommentator {
  private settings: NovaSettings;
  private queue: Item[] = [];
  private readonly seen = new Set<string>();
  private tokens = BUCKET.burst;
  private tokensAt: number;
  private lastOrdinaryAt = -Infinity;
  private lastSentAt = -Infinity;
  private lastSilenceAt = -Infinity;
  private sending = false;
  /**
   * Bumped on every event that makes queued speech obsolete (new session/run,
   * seek, pause, unload, settings, client change, mute, owner «Callar»). Replies
   * to requests sent in an older generation can no longer re-queue anything.
   */
  private generation = 0;
  /**
   * Bumped when the client or the settings change (QR-038 N1). A reply that
   * belongs to an older epoch may still spend rate-limit tokens (conservative),
   * but it can no longer change the connection status or the last line.
   */
  private epoch = 0;
  /** Every bridge call goes through this chain: say, test, «callar» never overlap (N4). */
  private chain: Promise<unknown> = Promise.resolve();
  private session: {
    id: string | null;
    version: number;
    run: number | undefined;
    status: SessionMsg['status'];
  } = {
    id: null,
    version: -1,
    run: undefined,
    status: null,
  };
  private stat: CommentatorStatus = {
    connection: 'disabled',
    novaVersion: null,
    phraseVolume: false,
    sent: 0,
    dropped: 0,
    lastLine: null,
    lastSentAt: null,
  };

  constructor(
    private client: NovaClient | null,
    settings: NovaSettings,
    private readonly now: () => number,
  ) {
    this.settings = { ...settings };
    this.tokensAt = now();
    if (settings.enabled) this.stat.connection = 'offline';
  }

  private reset(): void {
    this.generation++;
    this.queue = [];
  }

  /** Run one bridge call after the previous one has finished. */
  private serial<T>(fn: () => Promise<T>): Promise<T> {
    const run = this.chain.then(fn, fn);
    this.chain = run.catch(() => undefined);
    return run;
  }

  setClient(client: NovaClient | null): void {
    this.client = client;
    this.epoch++;
    this.reset();
    this.stat.connection = client && this.settings.enabled ? 'offline' : 'disabled';
    this.stat.phraseVolume = false;
  }

  updateSettings(s: NovaSettings): void {
    this.settings = { ...s };
    // Any settings change makes queued lines obsolete (language, personality, mute…).
    this.epoch++;
    this.reset();
    if (!s.enabled) {
      this.stat.connection = 'disabled';
    } else if (this.stat.connection === 'disabled') {
      this.stat.connection = 'offline';
    }
  }

  get status(): CommentatorStatus {
    return { ...this.stat };
  }

  /** Feed every HUD-scope message of the shared session here. */
  handle(msg: { type: string }): void {
    if (msg.type === 'session') this.onSession(msg as SessionMsg);
    else if (msg.type === 'event') this.onEvent(msg as EventMsg);
  }

  private onSession(m: SessionMsg): void {
    const prev = this.session;
    const changed = m.sessionId !== prev.id || m.meta?.run !== prev.run;
    const jumped =
      !changed && m.version !== prev.version && m.status === 'playing' && prev.status === 'playing';
    this.session = { id: m.sessionId, version: m.version, run: m.meta?.run, status: m.status };
    if (changed || jumped || (m.status !== 'playing' && m.status !== 'ended')) {
      // New race, restart, seek, pause or unload: queued lines are obsolete.
      const hadQueue = this.queue.some((i) => i.priority < REVEAL);
      const keep = this.queue.filter(
        (i) => i.priority >= REVEAL && i.sessionId === m.sessionId && !changed,
      );
      this.reset();
      this.queue = keep.map((i) => ({ ...i, generation: this.generation }));
      const paused = prev.status === 'playing' && (m.status === 'paused' || m.sessionId === null);
      // Opt-in, and only if one of our lines may still be playing (not her own chat).
      if (
        paused &&
        this.settings.interruptForWinner &&
        this.now() - this.lastSentAt < SPEECH_WINDOW_MS
      )
        void this.interrupt();
      if (hadQueue) this.stat.dropped++;
    }
  }

  private allowed(meta: EventMsg['meta']): boolean {
    if (meta.replay && !this.settings.commentReplay) return false;
    if (meta.kind !== 'official' && !this.settings.commentDemo) return false;
    return true;
  }

  private onEvent(m: EventMsg): void {
    if (!this.settings.enabled || this.settings.muted || this.settings.volume === 0 || !this.client)
      return;
    if (m.v !== 1 || typeof m.event?.id !== 'string') return;
    // QR-038 N2: only events of the CURRENT session and run, checked before the
    // id is marked as seen or the queue is touched (a late event from another
    // run must not purge current lines nor be remembered as said).
    if (
      this.session.id === null ||
      m.sessionId !== this.session.id ||
      m.meta?.run !== this.session.run
    )
      return;
    if (this.seen.has(m.event.id)) return; // duplicate delivery
    this.seen.add(m.event.id);
    if (this.seen.size > SEEN_MAX) this.seen.delete(this.seen.values().next().value as string);
    if (!this.allowed(m.meta)) return;
    const event = commentEventOf(m.event);
    if (!event) return;
    const rule = RULES[event];
    if (rule.priority < FREQUENCY[this.settings.frequency].minPriority) return;

    const template = phraseFor(
      event,
      this.settings.lang,
      this.settings.personality,
      m.event.id,
      this.settings.customPhrases,
    );
    const text = fill(
      template,
      { name: m.event.displayName, n: m.event.n, tickets: m.event.tickets, total: m.event.total },
      this.settings.lang,
    );
    if (!text) return;
    const now = this.now();
    const dueAt = now + Math.min(10_000, Math.max(0, this.settings.delayMs));
    const item: Item = {
      id: m.event.id,
      t: m.event.t,
      event,
      text,
      priority: rule.priority,
      dueAt,
      expiresAt: dueAt + rule.ttlMs,
      sessionId: m.sessionId,
      generation: this.generation,
      interrupt: false,
    };

    if (rule.priority >= REVEAL) {
      // The winner outranks everything still waiting: drop obsolete chatter.
      const before = this.queue.length;
      this.queue = this.queue.filter((i) => i.priority >= REVEAL);
      this.stat.dropped += before - this.queue.length;
      // The «callar» itself is sent in tick(), right before this line and at
      // its DELAYED time, so a delayed broadcast is not cut early.
      item.interrupt = this.settings.interruptForWinner && !this.queue.some((i) => i.interrupt);
    }
    this.queue.push(item);
    // Spoken in race order; priority decides what gets dropped when it is crowded.
    this.queue.sort((a, b) => a.t - b.t || b.priority - a.priority);
    while (this.queue.length > QUEUE_MAX) {
      const lowest = this.queue.reduce((lo, i) => (i.priority < lo.priority ? i : lo));
      this.queue = this.queue.filter((i) => i !== lowest);
      this.stat.dropped++;
    }
  }

  private refill(now: number): void {
    this.tokens = Math.min(
      BUCKET.burst,
      this.tokens + ((now - this.tokensAt) * BUCKET.perMinute) / 60_000,
    );
    this.tokensAt = now;
  }

  /** Send at most one line. Call it often (e.g. every 200 ms). */
  async tick(): Promise<void> {
    if (
      this.sending ||
      !this.client ||
      !this.settings.enabled ||
      this.settings.muted ||
      this.settings.volume === 0
    )
      return;
    const now = this.now();
    const before = this.queue.length;
    this.queue = this.queue.filter((i) => i.expiresAt > now && i.sessionId === this.session.id);
    this.stat.dropped += before - this.queue.length;
    this.refill(now);
    const next = this.queue.find((i) => i.dueAt <= now);
    if (!next) return;
    const reveal = next.priority >= REVEAL;
    // Ordinary lines keep a gap and leave one token for a sudden winner line.
    if (
      !reveal &&
      (now - this.lastOrdinaryAt < FREQUENCY[this.settings.frequency].gapMs || this.tokens < 2)
    )
      return;
    if (this.tokens < 1) return;
    this.sending = true;
    this.queue = this.queue.filter((i) => i !== next);
    const client = this.client;
    const epoch = this.epoch;
    try {
      await this.serial(async () => {
        // A line accepted by the queue may be obsolete by the time its turn comes.
        if (next.generation !== this.generation || epoch !== this.epoch) return;
        // Serialized: «callar» completes before the winner line is sent.
        if (
          next.interrupt &&
          this.now() - this.lastSentAt < SPEECH_WINDOW_MS &&
          this.now() - this.lastSilenceAt > 2_000
        ) {
          this.lastSilenceAt = this.now();
          await client.silence();
          if (next.generation !== this.generation || epoch !== this.epoch) return;
        }
        const outcome = await client.say({
          id: next.id,
          kind: next.event,
          text: next.text,
          ...(this.settings.volume !== 100 ? { volume: this.settings.volume } : {}),
        });
        this.after(outcome, next, epoch);
      });
    } finally {
      this.sending = false;
    }
  }

  /** Rate-limit accounting for any reply, current or stale (conservative). */
  private spend(outcome: SayOutcome): void {
    if (outcome === 'queued' || outcome === 'duplicate') this.tokens -= 1;
    else if (outcome === 'rate_limited') this.tokens = 0;
  }

  private connectionOf(outcome: SayOutcome): CommentatorStatus['connection'] {
    return outcome === 'queued' || outcome === 'duplicate' || outcome === 'rate_limited'
      ? 'online'
      : outcome === 'unauthorized'
        ? 'unauthorized'
        : outcome === 'offline'
          ? 'offline'
          : 'error';
  }

  private after(outcome: SayOutcome, item: Item, epoch: number): void {
    const now = this.now();
    this.spend(outcome);
    // QR-038 N1: a reply for an older client/settings epoch changes nothing else.
    if (epoch !== this.epoch) return;
    // A reply from an older generation must not resurrect an ended queue.
    const current = item.generation === this.generation;
    if (outcome === 'queued' || outcome === 'duplicate') {
      // «queued» = accepted by NOVA's speech queue, not proof it was heard.
      this.lastSentAt = now;
      if (item.priority < REVEAL) this.lastOrdinaryAt = now;
      this.stat = {
        ...this.stat,
        connection: 'online',
        sent: this.stat.sent + 1,
        lastLine: item.text,
        lastSentAt: now,
      };
    } else if (outcome === 'rate_limited') {
      // NOVA allows a retry with the same id, unless the queue was reset meanwhile.
      if (current && item.expiresAt > now) this.queue.unshift(item);
      this.stat.connection = 'online';
    } else {
      this.stat.dropped++;
      this.stat.connection = this.connectionOf(outcome);
      if (current && (outcome === 'offline' || outcome === 'unauthorized'))
        this.queue = this.queue.filter((i) => i.priority >= REVEAL);
    }
  }

  /** Check the bridge (call every few seconds): drives reconnection and status. */
  async poll(): Promise<void> {
    const client = this.client;
    if (!client || !this.settings.enabled) {
      this.stat.connection = 'disabled';
      return;
    }
    const epoch = this.epoch;
    const s = await client.status();
    // N1: the client or the settings changed while waiting (re-pair, disable…).
    if (epoch !== this.epoch || client !== this.client || !this.settings.enabled) return;
    this.stat.connection = s.ok ? 'online' : this.connectionOf(s.outcome);
    this.stat.novaVersion = s.version ?? this.stat.novaVersion;
    this.stat.phraseVolume = s.ok && s.phraseVolume === true;
  }

  /** «Probar voz»: one line through the same bridge. Owner-initiated only. */
  async testVoice(text: string): Promise<SayOutcome> {
    const client = this.client;
    if (!client) return 'offline';
    const epoch = this.epoch;
    return this.serial(async () => {
      if (epoch !== this.epoch) return 'offline';
      this.refill(this.now());
      const outcome = await client.say({
        id: `qr:test:${Math.floor(this.now())}`,
        kind: 'prueba',
        text: text.slice(0, 200),
        ...(this.settings.volume !== 100 ? { volume: this.settings.volume } : {}),
      });
      this.spend(outcome);
      if (epoch === this.epoch && this.settings.enabled) {
        if (outcome === 'queued' || outcome === 'duplicate') this.lastSentAt = this.now();
        if (outcome !== 'rejected' && outcome !== 'error' && outcome !== 'rate_limited')
          this.stat.connection = this.connectionOf(outcome);
      }
      return outcome;
    });
  }

  /** Internal, opt-in interruption: keeps a pending winner line. */
  private async interrupt(): Promise<SayOutcome> {
    this.lastSilenceAt = this.now();
    const client = this.client;
    return client ? this.serial(() => client.silence()) : 'offline';
  }

  /**
   * Owner «Callar»: stop NOVA and drop EVERYTHING pending, winner line included.
   * Lines NOVA has already accepted can only be cut by this global «callar»;
   * it runs after any request in flight, so a line being sent is cut too.
   */
  async callSilence(): Promise<SayOutcome> {
    this.lastSilenceAt = this.now();
    this.reset();
    const client = this.client;
    return client ? this.serial(() => client.silence()) : 'offline';
  }

  /** For tests and the UI: what is waiting. */
  pending(): ReadonlyArray<{ id: string; event: CommentEvent; text: string }> {
    return this.queue.map(({ id, event, text }) => ({ id, event, text }));
  }
}

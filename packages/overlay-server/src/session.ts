import { isShipId } from '@quantum-race/shared';
import { randomUUID } from 'node:crypto';
import {
  advanceRaceTime,
  assertPlanConsistent,
  liveStateAt,
  planRace,
  type LiveState,
  type RaceEvent,
  type RacePlan,
} from '@quantum-race/race-engine';

export type SessionKind = 'official' | 'rehearsal' | 'demo';
export type SessionStatus = 'ready' | 'playing' | 'paused' | 'ended';

export interface RaceSessionInput {
  participants: ReadonlyArray<{ name: string; displayName: string; weight: number }>;
  winnerName: string;
  seed: number;
  durationMs: number;
  /** QR-056: hangar ship per pilot name — cosmetic, never part of the plan. */
  ships?: Readonly<Record<string, string>>;
}

export interface SessionMeta {
  kind: SessionKind;
  drawId: string | null;
  seasonName: string | null;
  prize: string | null;
  /** True when this official/rehearsal race was already shown before. */
  replay: boolean;
  /** Independent recreation identifier; never an official draw ID. */
  recreationId?: string;
  /** Run of this session: 1 on load, +1 on every restart. */
  run?: number;
  /** The winner has been revealed in this run (see ADR-0009 «Reveal semantics»). */
  revealed?: boolean;
}

/** The playback clock: race time = advance(anchorRaceMs, now − anchorRealMs) while playing. */
export interface SessionClock {
  status: SessionStatus;
  anchorRealMs: number;
  anchorRaceMs: number;
}

/**
 * Message for TRUSTED local playback clients (the desktop and token-holding OBS
 * race sources). Contains the race input, i.e. the official winner, which is
 * why it is never sent to HUD-only clients, NOVA AI or anything unauthenticated.
 */
export interface TrustedSnapshot {
  type: 'session';
  scope: 'race';
  sessionId: string | null;
  version: number;
  serverNow: number;
  meta: SessionMeta | null;
  input: RaceSessionInput | null;
  clock: SessionClock | null;
}

/** Message for HUD-only clients: what is on screen now, nothing in the future. */
export interface HudSnapshot {
  type: 'session';
  scope: 'hud';
  sessionId: string | null;
  version: number;
  serverNow: number;
  meta: SessionMeta | null;
  status: SessionStatus | null;
  live: LiveState | null;
}

/** Released event schema version (consumers such as NOVA check it). */
export const RELEASED_EVENT_VERSION = 1;

/** A race event released at its own time (alerts overlay, NOVA AI). */
export interface ReleasedEvent {
  type: 'event';
  v: typeof RELEASED_EVENT_VERSION;
  sessionId: string;
  meta: SessionMeta;
  event: {
    /** Stable and unique per session run: `qr:<session>:<run>:<index>` (≤ 64 chars). */
    id: string;
    /** Race time of the event (ms). */
    t: number;
    /** Monotonic server time at which it was released. */
    releasedAt: number;
    type: RaceEvent['type'];
    displayName?: string;
    /** remaining ships / finalists / launched ships / countdown seconds */
    n?: number;
    /** Tickets of the ship (public: shown on screen). */
    tickets?: number;
    /** Total tickets, only on the winner reveal. */
    total?: number;
    phase?: string;
  };
}

export type Scope = 'race' | 'hud';
type Listener = (msg: TrustedSnapshot | HudSnapshot | ReleasedEvent) => void;

interface Session {
  id: string;
  meta: SessionMeta;
  input: RaceSessionInput;
  plan: RacePlan;
  clock: SessionClock;
  version: number;
  run: number;
  /** Ordinary events at or before this race time are not released any more (seek skips). */
  releasedUpTo: number;
  /** Indices of plan events already released in this run: each at most once. */
  released: Set<number>;
  revealed: boolean;
}

const REVEAL_TYPES: ReadonlySet<RaceEvent['type']> = new Set([
  'winner_revealed',
  'impossible_jump',
]);

/**
 * Monotonic milliseconds on the Unix-epoch scale: never jumps when the PC's
 * wall clock is changed (NTP, daylight saving, manual edits).
 */
export const monotonicNow = (): number => performance.timeOrigin + performance.now();

export interface SessionHubOptions {
  now?: () => number;
  /** Called for every race event once its time has come (e.g. NOVA AI). */
  onEvent?: (e: ReleasedEvent) => void;
  /** HUD broadcast interval while playing. */
  hudIntervalMs?: number;
}

/**
 * The single authoritative race playback session (spec §21, QR-017).
 *
 * It owns the clock; every player only follows it. It has no authority over the
 * result: `load()` refuses any input whose plan does not reproduce the given
 * winner and roster, and nothing here can pick or alter a winner.
 */
export class SessionHub {
  private session: Session | null = null;
  private readonly listeners = new Map<Listener, Scope>();
  private readonly now: () => number;
  private readonly onEvent?: (e: ReleasedEvent) => void;
  private readonly hudIntervalMs: number;
  private lastHudAt = 0;
  private timer: NodeJS.Timeout | null = null;
  private versionCounter = 0;

  constructor(opts: SessionHubOptions = {}) {
    this.now = opts.now ?? monotonicNow;
    this.onEvent = opts.onEvent;
    this.hudIntervalMs = opts.hudIntervalMs ?? 250;
  }

  /** Start the background tick that releases events and refreshes HUD clients. */
  start(intervalMs = 100): void {
    if (this.timer) return;
    this.timer = setInterval(() => this.tick(), intervalMs);
    this.timer.unref?.();
  }

  stop(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /**
   * Load a race. The plan is rebuilt here from the input and checked against
   * the input's own winner and roster; a corrupted input never becomes a session.
   */
  load(input: RaceSessionInput, meta: SessionMeta): string {
    const roster = new Set(input.participants.map((p) => p.name));
    const plan = planRace({
      participants: input.participants,
      winnerName: input.winnerName,
      seed: input.seed,
      durationMs: input.durationMs,
    });
    assertPlanConsistent(plan, {
      winnerName: input.winnerName,
      participants: input.participants.map((p) => ({ name: p.name, weight: p.weight })),
    });
    this.session = {
      id: randomUUID(),
      meta: { ...meta },
      input: structuredClone({
        ...input,
        participants: [...input.participants],
        // Only known ships of pilots in the roster (cosmetic; never affects the plan).
        ...(input.ships
          ? {
              ships: Object.fromEntries(
                Object.entries(input.ships).filter(
                  ([name, ship]) => isShipId(ship) && roster.has(name),
                ),
              ),
            }
          : {}),
      }),
      plan,
      clock: { status: 'ready', anchorRealMs: this.now(), anchorRaceMs: 0 },
      version: ++this.versionCounter,
      run: 1,
      releasedUpTo: -1,
      released: new Set(),
      revealed: false,
    };
    this.broadcast();
    return this.session.id;
  }

  unload(): void {
    this.session = null;
    this.versionCounter++;
    this.broadcast();
  }

  get current(): { id: string; meta: SessionMeta; status: SessionStatus; t: number } | null {
    const s = this.session;
    return s
      ? { id: s.id, meta: this.metaOf(s), status: this.status(s), t: this.raceTime(s) }
      : null;
  }

  play(): void {
    const s = this.require();
    const t = this.raceTime(s);
    if (t >= s.plan.durationMs) return this.restart();
    s.clock = { status: 'playing', anchorRealMs: this.now(), anchorRaceMs: t };
    this.changed(s);
  }

  pause(): void {
    const s = this.require();
    s.clock = { status: 'paused', anchorRealMs: this.now(), anchorRaceMs: this.raceTime(s) };
    this.changed(s);
  }

  /**
   * Move the presentation clock. Ordinary events jumped over are not released;
   * jumping to or past the finish counts as the reveal (see `release`).
   */
  seek(ms: number): void {
    const s = this.require();
    if (s.meta.recreationId && !s.revealed)
      throw new Error('cannot seek before recreational reveal');
    const t = Math.min(Math.max(0, Math.round(ms)), s.plan.durationMs);
    const playing = this.status(s) === 'playing';
    s.clock = { status: playing ? 'playing' : 'paused', anchorRealMs: this.now(), anchorRaceMs: t };
    s.releasedUpTo = Math.max(s.releasedUpTo, t);
    this.release(s, t, true);
    this.changed(s);
  }

  /**
   * Show the same race again from the start as a new run: event ids change and
   * events are released again. Official and rehearsal races become REPLAY.
   */
  restart(): void {
    const s = this.require();
    if (s.meta.recreationId && !s.revealed)
      throw new Error('cannot restart before recreational reveal');
    if (s.meta.kind !== 'demo' || s.meta.recreationId) s.meta.replay = true;
    s.clock = { status: 'playing', anchorRealMs: this.now(), anchorRaceMs: 0 };
    s.run += 1;
    s.releasedUpTo = -1;
    s.released = new Set();
    s.revealed = false;
    this.changed(s);
  }

  /**
   * True if seeking to `ms` would reveal the winner now: the finish has not been
   * revealed in this run and the target is at or past it (QR-039 guard).
   */
  seekWouldReveal(ms: number): boolean {
    const s = this.session;
    if (!s || s.revealed) return false;
    return Math.min(Math.max(0, Math.round(ms)), s.plan.durationMs) >= s.plan.finishMs;
  }

  markReplay(): void {
    const s = this.require();
    s.meta.replay = true;
    this.changed(s);
  }

  subscribe(scope: Scope, listener: Listener): () => void {
    this.listeners.set(listener, scope);
    try {
      listener(scope === 'race' ? this.trustedSnapshot() : this.hudSnapshot());
    } catch {
      /* isolated */
    }
    return () => this.listeners.delete(listener);
  }

  trustedSnapshot(): TrustedSnapshot {
    const s = this.session;
    return {
      type: 'session',
      scope: 'race',
      sessionId: s?.id ?? null,
      version: s?.version ?? this.versionCounter,
      serverNow: this.now(),
      meta: s ? this.metaOf(s) : null,
      input: s ? structuredClone(s.input) : null,
      clock: s ? { ...s.clock, status: this.status(s) } : null,
    };
  }

  hudSnapshot(): HudSnapshot {
    const s = this.session;
    return {
      type: 'session',
      scope: 'hud',
      sessionId: s?.id ?? null,
      version: s?.version ?? this.versionCounter,
      serverNow: this.now(),
      meta: s ? this.metaOf(s) : null,
      status: s ? this.status(s) : null,
      live: s ? liveStateAt(s.plan, this.raceTime(s)) : null,
    };
  }

  /** Release due events and refresh HUD clients. Called by the timer; public for tests. */
  tick(): void {
    const s = this.session;
    if (!s) return;
    const t = this.raceTime(s);
    if (s.clock.status === 'playing' && t >= s.plan.durationMs) {
      s.clock = { status: 'ended', anchorRealMs: this.now(), anchorRaceMs: s.plan.durationMs };
      this.changed(s);
    }
    this.release(s, t);
    const now = this.now();
    if (this.status(s) === 'playing' && now - this.lastHudAt >= this.hudIntervalMs) {
      this.lastHudAt = now;
      this.emit('hud', this.hudSnapshot());
    }
  }

  // ------------------------------------------------------------------------

  private require(): Session {
    if (!this.session) throw new Error('no race session');
    return this.session;
  }

  private status(s: Session): SessionStatus {
    if (s.clock.status === 'playing' && this.raceTime(s) >= s.plan.durationMs) return 'ended';
    return s.clock.status;
  }

  private raceTime(s: Session): number {
    if (s.clock.status !== 'playing') return s.clock.anchorRaceMs;
    return advanceRaceTime(s.plan, s.clock.anchorRaceMs, this.now() - s.clock.anchorRealMs);
  }

  private metaOf(s: Session): SessionMeta {
    return { ...s.meta, run: s.run, revealed: s.revealed };
  }

  /**
   * Release every event whose time has come — never one from the future.
   *
   * Reveal semantics (ADR-0009):
   * - The winner is revealed in a run when that run's race time first reaches
   *   the finish, by playing or by seeking. `winner_revealed` (and
   *   `impossible_jump`) are released exactly once per run, at that moment.
   * - Ordinary events jumped over by a seek are not released.
   * - Every event is released at most once per run (stable ids, deduplicated).
   * - Seeking back after the reveal never hides or repeats it in that run.
   * - `restart()` starts a new run (new ids); consumers decide whether to
   *   comment replays.
   */
  private release(s: Session, t: number, fromSeek = false): void {
    const running = this.status(s) === 'playing' || s.clock.status === 'ended';
    if (!running && !fromSeek) return;
    const byName = new Map(s.plan.ships.map((x) => [x.name, x]));
    const due: number[] = [];
    s.plan.events.forEach((e, i) => {
      if (s.released.has(i) || e.t > t) return;
      if (REVEAL_TYPES.has(e.type)) {
        if (t >= s.plan.finishMs) due.push(i);
      } else if (!fromSeek && e.t > s.releasedUpTo) {
        due.push(i);
      }
    });
    for (const i of due) {
      s.released.add(i);
      const e = s.plan.events[i] as RaceEvent;
      if (REVEAL_TYPES.has(e.type)) s.revealed = true;
      const ship = e.ship ? byName.get(e.ship) : undefined;
      const n = e.data?.remaining ?? e.data?.count ?? e.data?.ships;
      const msg: ReleasedEvent = {
        type: 'event',
        v: RELEASED_EVENT_VERSION,
        sessionId: s.id,
        meta: this.metaOf(s),
        event: {
          id: `qr:${s.id.slice(0, 18)}:${s.run}:${i}`,
          t: e.t,
          releasedAt: this.now(),
          type: e.type,
          ...(ship ? { displayName: ship.displayName, tickets: ship.weight } : {}),
          ...(typeof n === 'number' ? { n } : {}),
          ...(e.type === 'winner_revealed' ? { total: s.plan.totalWeight } : {}),
          ...(typeof e.data?.phase === 'string' ? { phase: e.data.phase } : {}),
        },
      };
      try {
        this.onEvent?.(msg);
      } catch {
        // A failing consumer (e.g. NOVA offline) must never stop the race.
      }
      this.emit('hud', msg);
    }
    if (!fromSeek) s.releasedUpTo = Math.max(s.releasedUpTo, t);
  }

  private changed(s: Session): void {
    s.version = ++this.versionCounter;
    this.broadcast();
  }

  private broadcast(): void {
    this.emit('race', this.trustedSnapshot());
    this.emit('hud', this.hudSnapshot());
  }

  private emit(scope: Scope, msg: TrustedSnapshot | HudSnapshot | ReleasedEvent): void {
    for (const [listener, s] of this.listeners) {
      if (s !== scope) continue;
      try {
        listener(msg);
      } catch {
        // Isolate subscribers: one broken client cannot affect the others.
      }
    }
  }
}

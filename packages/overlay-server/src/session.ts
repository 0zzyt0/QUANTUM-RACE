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
}

export interface SessionMeta {
  kind: SessionKind;
  drawId: string | null;
  seasonName: string | null;
  prize: string | null;
  /** True when this official/rehearsal race was already shown before. */
  replay: boolean;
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

/** A race event released at its own time (alerts overlay, NOVA AI). */
export interface ReleasedEvent {
  type: 'event';
  sessionId: string;
  meta: SessionMeta;
  event: { t: number; type: RaceEvent['type']; displayName?: string; n?: number };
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
  releasedUpTo: number;
}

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
    this.now = opts.now ?? Date.now;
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
      input: structuredClone({ ...input, participants: [...input.participants] }),
      plan,
      clock: { status: 'ready', anchorRealMs: this.now(), anchorRaceMs: 0 },
      version: ++this.versionCounter,
      releasedUpTo: -1,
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
      ? { id: s.id, meta: { ...s.meta }, status: this.status(s), t: this.raceTime(s) }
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

  /** Move the presentation clock. Events between are not re-released. */
  seek(ms: number): void {
    const s = this.require();
    const t = Math.min(Math.max(0, Math.round(ms)), s.plan.durationMs);
    const playing = this.status(s) === 'playing';
    s.clock = { status: playing ? 'playing' : 'paused', anchorRealMs: this.now(), anchorRaceMs: t };
    s.releasedUpTo = t;
    this.changed(s);
  }

  /** Show the same race again from the start. Official and rehearsal races become REPLAY. */
  restart(): void {
    const s = this.require();
    if (s.meta.kind !== 'demo') s.meta.replay = true;
    s.clock = { status: 'playing', anchorRealMs: this.now(), anchorRaceMs: 0 };
    s.releasedUpTo = -1;
    this.changed(s);
  }

  markReplay(): void {
    const s = this.require();
    s.meta.replay = true;
    this.changed(s);
  }

  subscribe(scope: Scope, listener: Listener): () => void {
    this.listeners.set(listener, scope);
    listener(scope === 'race' ? this.trustedSnapshot() : this.hudSnapshot());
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
      meta: s ? { ...s.meta } : null,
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
      meta: s ? { ...s.meta } : null,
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

  /** Release every event whose time has come — never one from the future. */
  private release(s: Session, t: number): void {
    if (this.status(s) !== 'playing' && s.clock.status !== 'ended') return;
    const byName = new Map(s.plan.ships.map((x) => [x.name, x.displayName]));
    for (const e of s.plan.events) {
      if (e.t <= s.releasedUpTo || e.t > t) continue;
      if (e.type === 'phase' || e.type === 'countdown') continue;
      const n = e.data?.remaining ?? e.data?.count ?? e.data?.ships;
      const msg: ReleasedEvent = {
        type: 'event',
        sessionId: s.id,
        meta: { ...s.meta },
        event: {
          t: e.t,
          type: e.type,
          ...(e.ship ? { displayName: byName.get(e.ship) ?? '' } : {}),
          ...(typeof n === 'number' ? { n } : {}),
        },
      };
      this.onEvent?.(msg);
      this.emit('hud', msg);
    }
    s.releasedUpTo = Math.max(s.releasedUpTo, t);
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
      if (s === scope) listener(msg);
    }
  }
}

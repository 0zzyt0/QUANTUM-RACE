/**
 * QR-042: Heads or Tails OBS overlay — presentation only.
 *
 * The coin round itself (votes, majority, atomic payout) lives in the desktop
 * app (QR-034). This module turns the STORED round into what an OBS source may
 * show at a given wall-clock time, and broadcasts it read-only. It never
 * decides, performs or repeats anything: the timeline is anchored on the
 * stored end of the round, so a refresh, a reconnect or an app restart shows
 * the same moment again, and a finished round fades to idle for good.
 */

import { randomUUID } from 'node:crypto';

/** The spin lasts exactly this long (owner request). */
export const COIN_SPIN_MS = 10_000;
/** The result (or the true final status) stays on screen this long. */
export const COIN_RESULT_MS = 10_000;

export type CoinEndReason = 'owner' | 'paused' | 'payout_failed';

/** What the desktop knows about the round (sanitized: no viewer identities). */
export interface CoinRoundInput {
  id: string;
  mode: 'production' | 'demo';
  state: 'open' | 'settled' | 'cancelled';
  kind: 'qp' | 'tickets';
  amount: number;
  closesAt: number;
  /** When it was settled or cancelled (absent in rounds stored by older builds). */
  endedAt?: number;
  endReason?: CoinEndReason;
  /** Accepted unique votes (first vote per verified viewer). */
  heads: number;
  tails: number;
  winner: 'heads' | 'tails' | null;
  /** Viewers actually credited by the atomic settlement. */
  awarded: number;
}

export type CoinPhase =
  | 'idle'
  | 'voting'
  | 'counting' // voting closed, settlement not stored yet
  | 'spinning'
  | 'result'
  | 'tie'
  | 'no_votes'
  | 'cancelled'
  | 'paused'
  | 'failed';

export interface CoinOverlayState {
  type: 'coin';
  scope: 'coin';
  v: 1;
  /**
   * Hub clock when this message was made. It is monotonic while the app runs
   * (wall clock at start + elapsed monotonic time), so changing the PC clock
   * never rewinds or skips a presentation (review O2).
   */
  serverNow: number;
  /** Changes on every app start: a client resets its clock only on a new epoch. */
  epoch: string;
  /** Increases with every message of this epoch: older messages are ignored. */
  seq: number;
  phase: CoinPhase;
  roundId: string | null;
  mode: 'production' | 'demo' | null;
  heads: number;
  tails: number;
  total: number;
  /** Whole percentages of accepted unique votes; 0/0 with no votes; sum 100 otherwise. */
  headsPct: number;
  tailsPct: number;
  kind: 'qp' | 'tickets' | null;
  amount: number;
  closesAt: number | null;
  /** Spin window [spinStartsAt, spinEndsAt) and when the final card disappears. */
  spinStartsAt: number | null;
  spinEndsAt: number | null;
  clearsAt: number | null;
  /** Side the coin lands on: only while spinning toward it and in the result. */
  landOn: 'heads' | 'tails' | null;
  /** Credited viewers: ONLY in the result phase, after the stored settlement. */
  credited: number | null;
}

/** Whole percentages by largest remainder (always 100 in total when votes exist). */
export function coinPercentages(heads: number, tails: number): [number, number] {
  const total = heads + tails;
  if (total <= 0) return [0, 0];
  const h = Math.floor((heads * 100) / total);
  const t = Math.floor((tails * 100) / total);
  if (h + t === 100) return [h, t];
  // One point left: give it to the larger remainder (heads on an exact tie).
  return (heads * 100) % total >= (tails * 100) % total ? [h + 1, t] : [h, t + 1];
}

const IDLE = (now: number): CoinOverlayState => ({
  type: 'coin',
  scope: 'coin',
  v: 1,
  serverNow: now,
  epoch: '',
  seq: 0,
  phase: 'idle',
  roundId: null,
  mode: null,
  heads: 0,
  tails: 0,
  total: 0,
  headsPct: 0,
  tailsPct: 0,
  kind: null,
  amount: 0,
  closesAt: null,
  spinStartsAt: null,
  spinEndsAt: null,
  clearsAt: null,
  landOn: null,
  credited: null,
});

/**
 * Pure: what the coin overlay shows at `now` for the stored round.
 *
 * - open, before close: live unique-vote counts and percentages.
 * - open, after close: «counting» with frozen counts (settlement pending).
 * - settled with a majority: spin [end, end+10 s) toward the majority, then the
 *   result with the ACTUAL credited viewers for 10 s, then idle.
 * - settled without majority (tie / no votes): that true status for 10 s.
 * - cancelled: owner cancellation, earnings paused, or payout failure, shown
 *   as such for 10 s. Nothing is ever shown as won when it was not paid.
 */
export function coinPresentation(round: CoinRoundInput | null, now: number): CoinOverlayState {
  if (!round) return IDLE(now);
  const [headsPct, tailsPct] = coinPercentages(round.heads, round.tails);
  const base: CoinOverlayState = {
    ...IDLE(now),
    roundId: round.id,
    mode: round.mode,
    heads: round.heads,
    tails: round.tails,
    total: round.heads + round.tails,
    headsPct,
    tailsPct,
    kind: round.kind,
    amount: round.amount,
    closesAt: round.closesAt,
  };
  if (round.state === 'open') {
    return { ...base, phase: now < round.closesAt ? 'voting' : 'counting' };
  }
  // A round ended by an older build has no end time: never animate it.
  if (round.endedAt === undefined) return IDLE(now);
  const end = round.endedAt;
  if (round.state === 'cancelled') {
    const clearsAt = end + COIN_RESULT_MS;
    if (now >= clearsAt) return IDLE(now);
    const phase: CoinPhase =
      round.endReason === 'payout_failed'
        ? 'failed'
        : round.endReason === 'paused'
          ? 'paused'
          : 'cancelled';
    return { ...base, phase, clearsAt };
  }
  // settled
  if (round.winner === null) {
    const clearsAt = end + COIN_RESULT_MS;
    if (now >= clearsAt) return IDLE(now);
    return { ...base, phase: base.total === 0 ? 'no_votes' : 'tie', clearsAt };
  }
  const spinEndsAt = end + COIN_SPIN_MS;
  const clearsAt = spinEndsAt + COIN_RESULT_MS;
  if (now >= clearsAt) return IDLE(now);
  const timeline = { spinStartsAt: end, spinEndsAt, clearsAt, landOn: round.winner };
  if (now < spinEndsAt) return { ...base, ...timeline, phase: 'spinning' };
  return { ...base, ...timeline, phase: 'result', credited: round.awarded };
}

type CoinListener = (state: CoinOverlayState) => void;

/** Identity of a state without its clock: only real changes go out at once. */
const keyOf = (state: CoinOverlayState) => JSON.stringify({ ...state, serverNow: 0, seq: 0 });

/** Tolerance before a stored end "in the future" of the PC clock counts as ambiguous. */
export const AMBIGUOUS_END_SKEW_MS = 2_000;

/** Anchors of the current round on the hub's monotonic clock. */
interface RoundAnchors {
  id: string;
  /** hubClock − wallClock when the round was first seen (applied to closesAt). */
  openDelta: number;
  /** The stored end, moved onto the hub clock once, when it is first seen. */
  endedAt?: number;
}

const newEpoch = () => randomUUID();

/**
 * Read-only broadcaster for `coin`-scope OBS clients. The desktop calls
 * `update()` with the stored round (every second, and on any change); clients
 * get the state on connect and whenever the phase or the numbers change, plus a
 * light refresh once per second while something is on screen.
 *
 * Clock (review O2): the hub runs on its own monotonic clock. The stored wall
 * times of a round are moved onto it ONCE, when first seen, so a later change of
 * the PC clock cannot rewind, skip or bring back a presentation. After an app
 * restart the stored end is re-anchored from the wall clock, clamped so the spin
 * never waits for a future end; a round finished long ago stays idle.
 */
export class CoinHub {
  private round: CoinRoundInput | null = null;
  private anchors: RoundAnchors | null = null;
  private last: string | null = null;
  private lastSentAt = 0;
  private seq = 0;
  private readonly epoch = newEpoch();
  private readonly baseWall: number;
  private readonly baseMono: number;
  private readonly listeners = new Set<CoinListener>();

  constructor(
    private readonly wall: () => number = Date.now,
    private readonly mono: () => number = () => performance.now(),
  ) {
    this.baseWall = wall();
    this.baseMono = mono();
    this.last = keyOf(this.current());
  }

  /** The hub's monotonic clock (ms, on the wall-clock scale at start). */
  clock(): number {
    return this.baseWall + (this.mono() - this.baseMono);
  }

  update(round: CoinRoundInput | null): void {
    this.round = round ? { ...round } : null;
    this.anchor();
    this.publish(false);
  }

  /** Called periodically: re-evaluates the phase from the clock. */
  tick(): void {
    this.publish(false);
  }

  current(): CoinOverlayState {
    const now = this.clock();
    const r = this.round;
    const a = this.anchors;
    const moved =
      r && a && a.id === r.id
        ? { ...r, closesAt: r.closesAt + a.openDelta, endedAt: a.endedAt }
        : r && r.endedAt === undefined
          ? r
          : null;
    return { ...coinPresentation(moved, now), epoch: this.epoch, seq: this.seq };
  }

  subscribe(listener: CoinListener): () => void {
    this.listeners.add(listener);
    try {
      listener(this.current());
    } catch {
      /* isolated */
    }
    return () => this.listeners.delete(listener);
  }

  clientCount(): number {
    return this.listeners.size;
  }

  private anchor(): void {
    const r = this.round;
    if (!r) {
      this.anchors = null;
      return;
    }
    const hubNow = this.clock();
    const delta = hubNow - this.wall();
    if (!this.anchors || this.anchors.id !== r.id) this.anchors = { id: r.id, openDelta: delta };
    if (r.endedAt !== undefined && this.anchors.endedAt === undefined) {
      // Coin clock review (QR-051): a stored end LATER than the PC clock now
      // (clock set back, e.g. after a reboot) is ambiguous: fail closed with a
      // blank source rather than replay an old spin. Never pays or retries.
      // Otherwise never in the future of the hub clock: a backward PC clock
      // cannot delay the spin.
      this.anchors.endedAt =
        r.endedAt > this.wall() + AMBIGUOUS_END_SKEW_MS
          ? Number.MIN_SAFE_INTEGER
          : Math.min(r.endedAt + delta, hubNow);
    }
  }

  private publish(force: boolean): void {
    let state = this.current();
    const key = keyOf(state);
    const now = state.serverNow;
    const refresh = state.phase !== 'idle' && now - this.lastSentAt >= 1000;
    if (!force && key === this.last && !refresh) return;
    this.last = key;
    this.lastSentAt = now;
    this.seq += 1;
    state = { ...state, seq: this.seq };
    for (const l of [...this.listeners]) {
      try {
        l(state);
      } catch {
        /* a failing client never blocks the others */
      }
    }
  }
}

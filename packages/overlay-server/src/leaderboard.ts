/**
 * QR-054: the leaderboard OBS source. Same pattern as the quiz hub: one
 * strict public projection (names and numbers), sequence + epoch, isolated
 * listeners. Read-only; nothing here can change a balance.
 */
import { randomUUID } from 'node:crypto';
import {
  LEADERBOARD_KEYS,
  LEADERBOARD_OVERLAY_ROWS,
  type LeaderboardPublicState,
} from '@quantum-race/shared';

export type LeaderboardInput = Omit<
  LeaderboardPublicState,
  'type' | 'scope' | 'v' | 'serverNow' | 'epoch' | 'seq'
>;
type Listener = (state: LeaderboardPublicState) => void;

const EMPTY: LeaderboardInput = { mode: null, season: null, boards: [] };
const int = (v: unknown) => Number.isSafeInteger(v) && (v as number) >= 0;
const keysAre = (o: unknown, keys: string[]) =>
  !!o &&
  typeof o === 'object' &&
  Object.keys(o).length === keys.length &&
  keys.every((k) => k in (o as object));

function validate(s: LeaderboardInput): void {
  const seen = new Set<string>();
  const ok =
    keysAre(s, ['mode', 'season', 'boards']) &&
    (s.mode === null || s.mode === 'production' || s.mode === 'demo') &&
    (s.season === null || (typeof s.season === 'string' && s.season.length <= 120)) &&
    Array.isArray(s.boards) &&
    s.boards.every((b) => {
      const fresh = !seen.has(b.key);
      seen.add(b.key);
      return (
        fresh &&
        keysAre(b, ['key', 'rows']) &&
        (LEADERBOARD_KEYS as readonly string[]).includes(b.key) &&
        Array.isArray(b.rows) &&
        b.rows.length <= LEADERBOARD_OVERLAY_ROWS &&
        b.rows.every(
          (r, i) =>
            keysAre(r, ['rank', 'name', 'value', 'extra']) &&
            int(r.rank) &&
            r.rank >= 1 &&
            r.rank <= i + 1 &&
            typeof r.name === 'string' &&
            r.name.length > 0 &&
            r.name.length <= 25 &&
            int(r.value) &&
            (r.extra === null || int(r.extra)),
        )
      );
    });
  if (!ok) throw new Error('invalid leaderboard public state');
}

export class LeaderboardHub {
  private input: LeaderboardInput = EMPTY;
  private seq = 0;
  private last = '';
  private readonly epoch = randomUUID();
  private readonly listeners = new Set<Listener>();

  constructor(private readonly now: () => number = Date.now) {}

  clock(): number {
    return this.now();
  }

  /** Publish (null clears the source). Unchanged input is not re-sent. */
  update(input: LeaderboardInput | null): void {
    const next = input ?? EMPTY;
    validate(next);
    const key = JSON.stringify(next);
    if (key === this.last) return;
    this.last = key;
    this.input = next;
    this.seq += 1;
    const state = this.current();
    for (const l of [...this.listeners]) {
      try {
        l(state);
      } catch {
        /* a failing client never blocks the others */
      }
    }
  }

  current(): LeaderboardPublicState {
    return {
      type: 'leaderboard',
      scope: 'leaderboard',
      v: 1,
      serverNow: this.now(),
      epoch: this.epoch,
      seq: this.seq,
      ...this.input,
    };
  }

  subscribe(listener: Listener): () => void {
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
}

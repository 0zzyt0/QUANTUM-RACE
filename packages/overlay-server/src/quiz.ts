/**
 * QR-027: STAR CITIZEN QUIZ! OBS source — read-only broadcaster. The desktop
 * publishes the sanitized public state (see `QuizPublicState`); clients get it
 * on connect and on every change. The correct letter is only ever present once
 * the desktop has closed the question.
 */
import { randomUUID } from 'node:crypto';
import { QUIZ_OVERLAY_MAX_PILOTS, type QuizPublicState } from '@quantum-race/shared';

export type QuizInput = Omit<
  QuizPublicState,
  'type' | 'scope' | 'v' | 'serverNow' | 'epoch' | 'seq'
>;
type Listener = (state: QuizPublicState) => void;

const EMPTY: QuizInput = {
  session: null,
  mode: null,
  phase: null,
  pilots: [],
  hiddenPilots: 0,
  alive: 0,
  question: null,
  crashed: [],
  podium: [],
};

const PHASES = [null, 'LOBBY', 'QUESTION', 'REVEAL', 'FINISHED', 'ABANDONED'];
const LABELS = ['A', 'B', 'C', 'D'];
const int = (v: unknown) => Number.isSafeInteger(v);
const text = (v: unknown, max: number) => typeof v === 'string' && v.length <= max;

/** Re-review L3: only a well-formed public state is ever broadcast. */
function validate(s: QuizInput): void {
  const ok =
    (s.session === null || text(s.session, 100)) &&
    (s.mode === null || s.mode === 'production' || s.mode === 'demo') &&
    PHASES.includes(s.phase) &&
    Array.isArray(s.pilots) &&
    s.pilots.length <= QUIZ_OVERLAY_MAX_PILOTS &&
    s.pilots.every(
      (p) =>
        int(p.n) &&
        text(p.name, 25) &&
        typeof p.alive === 'boolean' &&
        int(p.shields) &&
        (p.crashedAt === null || int(p.crashedAt)),
    ) &&
    int(s.hiddenPilots) &&
    int(s.alive) &&
    Array.isArray(s.crashed) &&
    s.crashed.every(int) &&
    Array.isArray(s.podium) &&
    s.podium.length <= 3 &&
    s.podium.every((p) => int(p.position) && text(p.name, 25) && int(p.score)) &&
    (s.question === null ||
      (int(s.question.number) &&
        text(s.question.text, 1000) &&
        Array.isArray(s.question.options) &&
        s.question.options.every((o) => LABELS.includes(o.label) && text(o.text, 500)) &&
        int(s.question.openedAt) &&
        int(s.question.closesAt) &&
        int(s.question.answered) &&
        (s.question.correctLabel === null || LABELS.includes(s.question.correctLabel)) &&
        (s.question.explanation === null || text(s.question.explanation, 2000))));
  if (!ok) throw new Error('invalid quiz public state');
}

export class QuizHub {
  private input: QuizInput = EMPTY;
  private seq = 0;
  private last = '';
  private readonly epoch = randomUUID();
  private readonly listeners = new Set<Listener>();

  /** `now`: the clock the quiz times are on (the app's monotonic clock in the desktop). */
  constructor(private readonly now: () => number = Date.now) {}

  /** The hub clock (sent as `serverNow`, also in pongs). */
  clock(): number {
    return this.now();
  }

  /** Publish (null clears the source). Unchanged input is not re-sent. */
  update(input: QuizInput | null): void {
    const next = input ?? EMPTY;
    validate(next);
    if (
      next.question &&
      next.phase === 'QUESTION' &&
      (next.question.correctLabel !== null || next.question.explanation !== null)
    ) {
      throw new Error('the correct answer cannot be published while the question is open');
    }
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

  current(): QuizPublicState {
    return {
      type: 'quiz',
      scope: 'quiz',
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

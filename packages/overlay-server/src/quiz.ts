/**
 * QR-027: STAR CITIZEN QUIZ! OBS source — read-only broadcaster. The desktop
 * publishes the sanitized public state (see `QuizPublicState`); clients get it
 * on connect and on every change. The correct letter is only ever present once
 * the desktop has closed the question.
 */
import { randomUUID } from 'node:crypto';
import { QUIZ_OVERLAY_MAX_PILOTS, isShipId, type QuizPublicState } from '@quantum-race/shared';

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

const keysAre = (o: unknown, keys: string[]) =>
  !!o &&
  typeof o === 'object' &&
  Object.keys(o).length === keys.length &&
  keys.every((k) => k in (o as object));

const STATE_KEYS = [
  'session',
  'mode',
  'phase',
  'pilots',
  'hiddenPilots',
  'alive',
  'question',
  'crashed',
  'podium',
];
const PILOT_KEYS = ['n', 'name', 'alive', 'shields', 'crashedAt', 'ship'];
const QUESTION_KEYS = [
  'number',
  'level',
  'category',
  'text',
  'options',
  'openedAt',
  'closesAt',
  'answered',
  'correctLabel',
  'explanation',
  'voided',
];

/**
 * Re-review L3: only a strict public projection is ever broadcast — exact
 * keys, four distinct options A–D, bounded lists and coherent phases.
 */
function validate(s: QuizInput): void {
  const q = s.question;
  const ok =
    keysAre(s, STATE_KEYS) &&
    (s.session === null || text(s.session, 100)) &&
    (s.mode === null || s.mode === 'production' || s.mode === 'demo') &&
    PHASES.includes(s.phase) &&
    Array.isArray(s.pilots) &&
    s.pilots.length <= QUIZ_OVERLAY_MAX_PILOTS &&
    s.pilots.every(
      (p) =>
        keysAre(p, PILOT_KEYS) &&
        int(p.n) &&
        text(p.name, 25) &&
        typeof p.alive === 'boolean' &&
        int(p.shields) &&
        (p.crashedAt === null || int(p.crashedAt)) &&
        isShipId(p.ship),
    ) &&
    int(s.hiddenPilots) &&
    int(s.alive) &&
    Array.isArray(s.crashed) &&
    s.crashed.length <= QUIZ_OVERLAY_MAX_PILOTS &&
    new Set(s.crashed).size === s.crashed.length &&
    s.crashed.every(int) &&
    Array.isArray(s.podium) &&
    s.podium.length <= 3 &&
    s.podium.every(
      (p) =>
        keysAre(p, ['position', 'name', 'score']) &&
        int(p.position) &&
        text(p.name, 25) &&
        int(p.score),
    ) &&
    (q === null ||
      (keysAre(q, QUESTION_KEYS) &&
        int(q.number) &&
        text(q.level, 40) &&
        text(q.category, 100) &&
        text(q.text, 1000) &&
        Array.isArray(q.options) &&
        q.options.length === 4 &&
        new Set(q.options.map((o) => o.label)).size === 4 &&
        q.options.every(
          (o) => keysAre(o, ['label', 'text']) && LABELS.includes(o.label) && text(o.text, 500),
        ) &&
        int(q.openedAt) &&
        int(q.closesAt) &&
        q.closesAt > q.openedAt &&
        int(q.answered) &&
        (q.correctLabel === null || LABELS.includes(q.correctLabel)) &&
        (q.explanation === null || text(q.explanation, 2000)) &&
        typeof q.voided === 'boolean')) &&
    // Coherent phases: no question in the lobby, a question while asking or
    // revealing, crashes only after a reveal, a podium only at the end.
    (s.phase !== 'LOBBY' || (q === null && s.crashed.length === 0)) &&
    (s.phase !== 'QUESTION' || (q !== null && s.crashed.length === 0)) &&
    (s.phase !== 'REVEAL' || q !== null) &&
    (s.phase === 'FINISHED' || s.podium.length === 0) &&
    (s.phase !== null || (s.session === null && s.pilots.length === 0));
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

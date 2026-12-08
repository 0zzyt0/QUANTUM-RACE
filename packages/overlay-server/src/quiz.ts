/**
 * QR-027: STAR CITIZEN QUIZ! OBS source — read-only broadcaster. The desktop
 * publishes the sanitized public state (see `QuizPublicState`); clients get it
 * on connect and on every change. The correct letter is only ever present once
 * the desktop has closed the question.
 */
import { randomUUID } from 'node:crypto';
import type { QuizPublicState } from '@quantum-race/shared';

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

export class QuizHub {
  private input: QuizInput = EMPTY;
  private seq = 0;
  private last = '';
  private readonly epoch = randomUUID();
  private readonly listeners = new Set<Listener>();

  constructor(private readonly now: () => number = Date.now) {}

  /** Publish (null clears the source). Unchanged input is not re-sent. */
  update(input: QuizInput | null): void {
    const next = input ?? EMPTY;
    if (next.question && next.phase === 'QUESTION' && next.question.correctLabel !== null) {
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

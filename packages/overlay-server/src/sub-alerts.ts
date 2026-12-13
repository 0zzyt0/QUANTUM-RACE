/**
 * QR-055: sub/gift alerts OBS source. Strict projection (exact keys), last
 * alerts only; the overlay plays each id once and skips what was already
 * there when it (re)connected. Read-only.
 */
import { randomUUID } from 'node:crypto';
import { SUB_ALERTS_KEPT, subAlertLevel, type SubAlertsPublicState } from '@quantum-race/shared';

export type SubAlertsInput = Omit<
  SubAlertsPublicState,
  'type' | 'scope' | 'v' | 'serverNow' | 'epoch' | 'seq'
>;
type Listener = (state: SubAlertsPublicState) => void;

const EMPTY: SubAlertsInput = { mode: null, alerts: [] };
const int = (v: unknown) => Number.isSafeInteger(v) && (v as number) >= 0;
const keysAre = (o: unknown, keys: string[]) =>
  !!o &&
  typeof o === 'object' &&
  Object.keys(o).length === keys.length &&
  keys.every((k) => k in (o as object));
const ALERT_KEYS = [
  'id',
  'level',
  'kind',
  'name',
  'tier',
  'quantity',
  'months',
  'loyaltyQp',
  'at',
  'showAt',
];

function validate(s: SubAlertsInput): void {
  const ids = new Set<string>();
  let lastShow = -Infinity;
  const ok =
    keysAre(s, ['mode', 'alerts']) &&
    (s.mode === 'production' || s.mode === 'demo' || (s.mode === null && s.alerts.length === 0)) &&
    Array.isArray(s.alerts) &&
    s.alerts.length <= SUB_ALERTS_KEPT &&
    s.alerts.every((a) => {
      const fresh = !ids.has(a.id);
      ids.add(a.id);
      const ordered = int(a.showAt) && a.showAt >= lastShow;
      lastShow = a.showAt;
      return (
        fresh &&
        ordered &&
        keysAre(a, ALERT_KEYS) &&
        typeof a.id === 'string' &&
        /^[A-Za-z0-9_-]{1,32}:[0-9]{1,15}$/.test(a.id) &&
        ['sub', 'resub', 'gift'].includes(a.kind) &&
        (a.name === null ||
          (typeof a.name === 'string' && a.name.length > 0 && a.name.length <= 25)) &&
        (a.tier === 1 || a.tier === 2 || a.tier === 3) &&
        // Review S3: kind, quantity, months, name and level must agree.
        // Match the EventSub parser's upper bound. The renderer separately
        // caps the number of ships at 20, regardless of purchase quantity.
        (a.kind === 'gift'
          ? int(a.quantity) && (a.quantity as number) >= 1 && (a.quantity as number) <= 10_000
          : a.quantity === null && a.name !== null) &&
        (a.kind === 'resub'
          ? a.months === null || (int(a.months) && a.months >= 1)
          : a.months === null) &&
        a.level === subAlertLevel(a.kind, a.quantity) &&
        int(a.loyaltyQp) &&
        int(a.at)
      );
    });
  if (!ok) throw new Error('invalid sub alerts public state');
}

export class SubAlertHub {
  private input: SubAlertsInput = EMPTY;
  private seq = 0;
  private last = '';
  private readonly epoch = randomUUID();
  private readonly listeners = new Set<Listener>();

  constructor(private readonly now: () => number = Date.now) {}

  clock(): number {
    return this.now();
  }

  update(input: SubAlertsInput | null): void {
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

  current(): SubAlertsPublicState {
    return {
      type: 'subalerts',
      scope: 'subalerts',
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

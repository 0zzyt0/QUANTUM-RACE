import { DomainError } from '@quantum-race/shared';
import type { SerialQueue } from './ipc-security.js';

/** A plain object instead of a promise so the queue releases its turn as
 * soon as a network request or confirmation starts. Only the trusted handler can create it. */
class PendingDraw {
  constructor(readonly result: Promise<unknown>) {}
}

export class DrawScheduler {
  private readonly pending = new WeakMap<object, Set<number>>();

  private confirmation: Promise<void> | null = null;

  constructor(private readonly queue: SerialQueue) {}

  busy(db: object, seasonId: number) {
    return this.pending.get(db)?.has(seasonId) ?? false;
  }

  async dispatch(job: () => Promise<unknown>) {
    let value = await this.queue.run(job);
    // Launch first awaits a native dialog, then the beacon.
    while (value instanceof PendingDraw) value = await value.result;
    return value;
  }

  /** Only waiting for the owner's decision happens outside the queue.
   * Each apply callback revalidates its own database and target. */
  confirm(show: () => Promise<void>, apply: () => unknown) {
    if (this.confirmation) throw new DomainError('CONFLICT', 'draw confirmation in progress');
    const result = show().then(() => this.queue.run(apply));
    const clear = () => {
      this.confirmation = null;
    };
    this.confirmation = result.then(clear, clear);
    return new PendingDraw(result);
  }

  /** Called inside dispatch. All reads and writes, including the final
   * connection and cancellation checks, stay inside the serial queue. */
  start<T>(
    db: object,
    seasonId: number,
    prepare: () => Promise<() => T>,
    finish: (commit: () => T) => unknown,
  ) {
    const active = this.pending.get(db) ?? new Set<number>();
    if (active.has(seasonId)) throw new DomainError('CONFLICT', 'launch already in progress');
    const prepared = prepare();
    active.add(seasonId);
    this.pending.set(db, active);
    return new PendingDraw(
      prepared.then(
        (commit) => {
          const complete = (): unknown => {
            // If cancellation was requested first, wait for that decision.
            // Neither the game queue nor the chat waits for the dialog.
            if (this.confirmation)
              return new PendingDraw(this.confirmation.then(() => this.queue.run(complete)));
            active.delete(seasonId);
            return finish(commit);
          };
          return this.queue.run(complete);
        },
        (error) => {
          active.delete(seasonId);
          throw error;
        },
      ),
    );
  }
}

export function raceInUse(
  race: { status: string; meta: { recreationId?: string; revealed?: boolean } } | null,
) {
  return (
    !!race &&
    (race.status === 'playing' ||
      race.status === 'paused' ||
      (!!race.meta.recreationId && !race.meta.revealed))
  );
}

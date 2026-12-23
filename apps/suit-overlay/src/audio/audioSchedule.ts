/**
 * Pure, DOM-free Web Audio async resume & scheduling helper (`SQP-067`).
 * Kept DOM-free so root Node unit tests typecheck without browser globals.
 */
export type AudioStateLike = 'suspended' | 'running' | 'closed' | string;

export interface ResumableAudioContext {
  readonly state: AudioStateLike;
  resume(): Promise<void>;
}

/**
 * Runs `onReady(ctx)` on a live `AudioContext`.
 * - If `ctx.state === 'running'`, invokes `onReady` immediately.
 * - If `ctx.state === 'suspended'`, calls `ctx.resume()` and runs `onReady`
 *   once `ctx.state === 'running'`, ensuring `ctx.currentTime` is valid.
 */
export function scheduleWithAudioContext<T extends ResumableAudioContext>(
  ctx: T | null,
  onReady: (liveCtx: T) => void,
  shouldCancel?: () => boolean,
): void {
  if (!ctx || ctx.state === 'closed') return;
  if (shouldCancel?.()) return;

  if (ctx.state === 'running') {
    try {
      onReady(ctx);
    } catch {
      /* Audio playback must never break overlay rendering. */
    }
    return;
  }

  if (ctx.state === 'suspended') {
    try {
      const pending = ctx.resume();
      if (pending && typeof pending.then === 'function') {
        void pending
          .then(() => {
            if (shouldCancel?.()) return;
            if (ctx.state !== 'running') return;
            try {
              onReady(ctx);
            } catch {
              /* Audio playback must never break overlay rendering. */
            }
          })
          .catch(() => {
            /* Autoplay policy blocked until user interaction. */
          });
      }
    } catch {
      /* Ignore resume exceptions on restricted hosts. */
    }
  }
}

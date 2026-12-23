/**
 * Browser Web Audio unlock & safe async scheduling helper (`SQP-067`).
 *
 * OBS Browser Sources (CEF) and desktop browsers frequently create new
 * `AudioContext` instances in `'suspended'` state. Scheduling oscillators
 * synchronously before `resume()` resolves — or bailing out when
 * `ctx.state !== 'running'` without calling `resume()` — silently drops SFX
 * and alert chimes.
 */
export {
  scheduleWithAudioContext,
  type AudioStateLike,
  type ResumableAudioContext,
} from './audioSchedule';

/** Creates a browser `AudioContext` safely (returns `null` in headless/SSR). */
export function createOverlayAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  const Ctor =
    window.AudioContext ??
    (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
  if (!Ctor) return null;
  try {
    return new Ctor();
  } catch {
    return null;
  }
}

/**
 * Registers passive browser gesture and visibility listeners that wake a
 * suspended `AudioContext` automatically. Returns a cleanup function.
 */
export function attachAudioAutoUnlock(unlock: () => void): () => void {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    return () => {};
  }
  const onEvent = () => {
    try {
      unlock();
    } catch {
      /* ignore */
    }
  };
  const onVisibility = () => {
    if (document.visibilityState === 'visible') onEvent();
  };
  window.addEventListener('pointerdown', onEvent, { passive: true });
  window.addEventListener('keydown', onEvent, { passive: true });
  window.addEventListener('touchstart', onEvent, { passive: true });
  document.addEventListener('visibilitychange', onVisibility, { passive: true });
  return () => {
    window.removeEventListener('pointerdown', onEvent);
    window.removeEventListener('keydown', onEvent);
    window.removeEventListener('touchstart', onEvent);
    document.removeEventListener('visibilitychange', onVisibility);
  };
}

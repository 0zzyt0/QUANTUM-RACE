/** QR-042 coin animation maths (pure; unit-tested). */

/** Turns before landing; the landing face adds half a turn for tails. */
export const COIN_TURNS = 14;

/**
 * Coin angle (degrees) `elapsed` ms into a spin of `duration` ms that lands
 * on `landOn`. Ends exactly on the landing face; never overshoots.
 */
export function spinAngle(elapsed: number, duration: number, landOn: 'heads' | 'tails'): number {
  const p = Math.min(1, Math.max(0, elapsed / duration));
  const eased = 1 - Math.pow(1 - p, 3); // fast start, gentle landing
  const final = COIN_TURNS * 360 + (landOn === 'tails' ? 180 : 0);
  return final * eased;
}

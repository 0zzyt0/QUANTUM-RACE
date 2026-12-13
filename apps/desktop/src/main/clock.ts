/**
 * The app's own clock (QR-051 coin review; QR-027 re-review L2 for the quiz):
 * wall clock at start + elapsed monotonic time, whole milliseconds. Changing
 * the PC clock while the app runs does not move it.
 */
const baseWall = Date.now();
const baseMono = performance.now();

export const appNow = (): number => Math.trunc(baseWall + (performance.now() - baseMono));

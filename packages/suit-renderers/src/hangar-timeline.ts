/**
 * SQP-011 — Deterministic 20-second `!hangar` showcase choreography.
 * Pure clock-driven math (zero Math.random()) so OBS browser sources and
 * desktop previews stay frame-accurate across reconnects and seeks.
 */
import { DEFAULT_SHIP_CATALOG, type ShipCatalogEntry } from './ship-catalog';

export const HANGAR_SHOWCASE_DURATION_MS = 40_000;

export type HangarSlotPhase = 'enter' | 'spotlight' | 'exit';

export interface HangarShowcaseFrame {
  activeIndex: number;
  activeShip: ShipCatalogEntry;
  totalShips: number;
  /** Overall normalized timeline progress in [0, 1]. */
  progress: number;
  /** Normalized progress within the current ship's 2 s spotlight slot in [0, 1]. */
  slotProgress: number;
  phase: HangarSlotPhase;
  /** Normalized horizontal offset in [-1, 1] (-1 off left, 0 centered, +1 off right). */
  offsetX: number;
  /** Subtle vertical hover offset in px. */
  offsetY: number;
  /** Opacity in [0, 1]. */
  opacity: number;
  /** True during entry thrust and exit afterburner boost. */
  turbo: boolean;
  remainingMs: number;
  finished: boolean;
}

function easeOutCubic(t: number): number {
  const u = 1 - Math.max(0, Math.min(1, t));
  return 1 - u * u * u;
}

function easeInCubic(t: number): number {
  const u = Math.max(0, Math.min(1, t));
  return u * u * u;
}

/**
 * Compute the deterministic choreography frame for the 20 s Hangar showcase.
 * Covers all 20 ships equally (2.0 s per ship at default duration).
 */
export function getHangarShowcaseFrame(
  elapsedMs: number,
  durationMs = HANGAR_SHOWCASE_DURATION_MS,
  ships: readonly ShipCatalogEntry[] = DEFAULT_SHIP_CATALOG,
): HangarShowcaseFrame {
  const catalog = ships.length > 0 ? ships : DEFAULT_SHIP_CATALOG;
  const safeDuration = Math.max(1000, durationMs);
  const clamped = Math.max(0, Math.min(elapsedMs, safeDuration));
  const finished = elapsedMs >= safeDuration;
  const progress = clamped / safeDuration;

  const count = catalog.length;
  const slotDuration = safeDuration / count;
  const rawIndex = Math.floor(clamped / slotDuration);
  const activeIndex = Math.min(count - 1, Math.max(0, rawIndex));
  const activeShip = catalog[activeIndex] ?? catalog[0]!;
  const slotElapsed = finished ? slotDuration : clamped - activeIndex * slotDuration;
  const slotProgress = Math.max(0, Math.min(1, slotElapsed / slotDuration));

  let phase: HangarSlotPhase;
  let offsetX: number;
  let opacity: number;
  let turbo: boolean;

  if (slotProgress < 0.22) {
    phase = 'enter';
    const k = easeOutCubic(slotProgress / 0.22);
    offsetX = -(1 - k);
    opacity = Math.min(1, k * 1.25);
    turbo = slotProgress < 0.14;
  } else if (slotProgress > 0.78) {
    phase = 'exit';
    const k = easeInCubic((slotProgress - 0.78) / 0.22);
    offsetX = k;
    opacity = Math.max(0, 1 - k * 1.15);
    turbo = true;
  } else {
    phase = 'spotlight';
    offsetX = 0;
    opacity = 1;
    // Brief center thruster pulse right at mid-spotlight
    turbo = slotProgress >= 0.45 && slotProgress <= 0.56;
  }

  const offsetY = Math.sin(slotProgress * Math.PI * 2) * 4;

  return {
    activeIndex,
    activeShip,
    totalShips: count,
    progress,
    slotProgress,
    phase,
    offsetX,
    offsetY,
    opacity,
    turbo,
    remainingMs: Math.max(0, safeDuration - clamped),
    finished,
  };
}

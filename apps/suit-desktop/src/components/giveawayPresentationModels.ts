import type { GiveawayState } from '../ipc';

export type GiveawayStepKey = 'open' | 'closed' | 'draw' | 'drawn';
export type GiveawayStepStatus = 'done' | 'active' | 'pending' | 'halted';

export interface GiveawayStepItem {
  key: GiveawayStepKey;
  status: GiveawayStepStatus;
}

export type GiveawayUrgency = 'normal' | 'soon' | 'final';

/**
 * Maps a live giveaway state onto a clear 4-stage operator stepper:
 * 1. Registro (`open`) -> 2. Cierre (`closed`) -> 3. Sorteo (`draw`) -> 4. Ganador (`drawn`).
 */
export function deriveGiveawayStepStates(state: GiveawayState | null): readonly GiveawayStepItem[] {
  switch (state) {
    case 'open':
      return [
        { key: 'open', status: 'active' },
        { key: 'closed', status: 'pending' },
        { key: 'draw', status: 'pending' },
        { key: 'drawn', status: 'pending' },
      ];
    case 'closed':
      return [
        { key: 'open', status: 'done' },
        { key: 'closed', status: 'done' },
        { key: 'draw', status: 'active' },
        { key: 'drawn', status: 'pending' },
      ];
    case 'drawn':
      return [
        { key: 'open', status: 'done' },
        { key: 'closed', status: 'done' },
        { key: 'draw', status: 'done' },
        { key: 'drawn', status: 'active' },
      ];
    case 'no_winner':
      return [
        { key: 'open', status: 'done' },
        { key: 'closed', status: 'done' },
        { key: 'draw', status: 'done' },
        { key: 'drawn', status: 'halted' },
      ];
    case 'cancelled':
      return [
        { key: 'open', status: 'done' },
        { key: 'closed', status: 'halted' },
        { key: 'draw', status: 'pending' },
        { key: 'drawn', status: 'pending' },
      ];
    default:
      return [
        { key: 'open', status: 'pending' },
        { key: 'closed', status: 'pending' },
        { key: 'draw', status: 'pending' },
        { key: 'drawn', status: 'pending' },
      ];
  }
}

/** Deterministic elapsed progress (`0..100`) between `opensAtMs` and `closesAtMs`. */
export function computeGiveawayWindowProgressPct(
  opensAtMs: number,
  closesAtMs: number,
  nowMs: number,
): number | null {
  if (!Number.isFinite(opensAtMs) || !Number.isFinite(closesAtMs) || closesAtMs <= opensAtMs) {
    return null;
  }
  const ratio = (nowMs - opensAtMs) / (closesAtMs - opensAtMs);
  return Math.max(0, Math.min(100, Math.round(ratio * 100)));
}

/** Formats an entrant or winner's Ticket weight share (e.g. `12.5%`). */
export function computeGiveawaySharePct(weight: number, totalWeight: number): string | null {
  if (
    !Number.isFinite(weight) ||
    !Number.isFinite(totalWeight) ||
    weight <= 0 ||
    totalWeight <= 0
  ) {
    return null;
  }
  const pct = (weight / totalWeight) * 100;
  return `${pct >= 10 ? pct.toFixed(1) : pct.toFixed(2)}%`;
}

/** Formats remaining giveaway open time (`Xd HH:MM:SS` or `HH:MM:SS`). */
export function formatGiveawayCountdown(remainingMs: number): string {
  const safeMs = Math.max(0, Number.isFinite(remainingMs) ? remainingMs : 0);
  const s = Math.floor(safeMs / 1000);
  const d = Math.floor(s / 86_400);
  const hms = [Math.floor(s / 3600) % 24, Math.floor(s / 60) % 60, s % 60]
    .map((v) => String(v).padStart(2, '0'))
    .join(':');
  return d > 0 ? `${d}d ${hms}` : hms;
}

/** Classifies remaining time before entry close into visual urgency tiers. */
export function classifyGiveawayUrgency(remainingMs: number | null): GiveawayUrgency {
  if (remainingMs === null) return 'normal';
  if (remainingMs <= 120_000) return 'final';
  if (remainingMs <= 900_000) return 'soon';
  return 'normal';
}

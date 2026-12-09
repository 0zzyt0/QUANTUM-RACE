import { activeCount, phaseAt, standingsAt } from './sample.js';
import type { PhaseId, RaceEventType, RacePlan, ShipPlan } from './types.js';

/** Slow motion around the finish, part of the shared timebase (desktop, OBS, replays). */
export const SLOW_MO = { beforeMs: 2500, afterMs: 900, rate: 0.45 } as const;
/** The victory card appears this long after the winner crosses the gate. */
export const VICTORY_DELAY_MS = 1200;

/** Playback rate (race ms per real ms) at race time `t`. */
export function raceRate(plan: RacePlan, t: number): number {
  return t >= plan.finishMs - SLOW_MO.beforeMs && t < plan.finishMs + SLOW_MO.afterMs
    ? SLOW_MO.rate
    : 1;
}

/**
 * Race time reached after `realMs` of playback that started at race time
 * `fromMs`. This is the single timebase every player uses, so the desktop and
 * any number of OBS sources show the same moment.
 */
export function advanceRaceTime(plan: RacePlan, fromMs: number, realMs: number): number {
  const a = plan.finishMs - SLOW_MO.beforeMs;
  const b = plan.finishMs + SLOW_MO.afterMs;
  let t = Math.max(0, fromMs);
  let left = Math.max(0, realMs);
  while (left > 0 && t < plan.durationMs) {
    if (t < a) {
      const d = Math.min(left, a - t);
      t += d;
      left -= d;
    } else if (t < b) {
      const need = (b - t) / SLOW_MO.rate;
      if (left >= need) {
        t = b;
        left -= need;
      } else {
        t += left * SLOW_MO.rate;
        left = 0;
      }
    } else {
      t += left;
      left = 0;
    }
  }
  return Math.min(t, plan.durationMs);
}

/** Real milliseconds a full playback takes. */
export function realDurationMs(plan: RacePlan): number {
  const slow = SLOW_MO.beforeMs + SLOW_MO.afterMs;
  return plan.durationMs - slow + slow / SLOW_MO.rate;
}

export interface LiveEvent {
  t: number;
  type: RaceEventType;
  displayName?: string;
  /** remaining ships / finalists count / launched ships, when relevant */
  n?: number;
}

/**
 * What a HUD needs at one instant. Derived from the plan but REDACTED: it holds
 * only what the audience can already see at time `t`. The winner appears only
 * from the finish on, and only past events are listed. Safe to send to
 * HUD-only overlays and commentators.
 */
export interface LiveState {
  t: number;
  durationMs: number;
  phase: PhaseId;
  phaseStartMs: number;
  phaseEndMs: number;
  motionStarted: boolean;
  pilots: number;
  totalTickets: number;
  alive: number;
  countdown: number | null;
  standings: Array<{ position: number; displayName: string; weight: number; hue: number }>;
  events: LiveEvent[];
  winner: null | {
    displayName: string;
    weight: number;
    total: number;
    impossibleJump: boolean;
  };
  victory: boolean;
}

const QUIET: ReadonlySet<RaceEventType> = new Set<RaceEventType>(['phase', 'countdown']);

export function liveStateAt(plan: RacePlan, t: number, standingsLimit = 8): LiveState {
  const time = Math.min(Math.max(0, t), plan.durationMs);
  const phase = phaseAt(plan, time);
  const fleet = plan.phases.find((p) => p.id === 'fleet');
  const countdown =
    fleet && time >= fleet.endMs - 5000 && time < fleet.endMs
      ? Math.ceil((fleet.endMs - time) / 1000)
      : null;
  const byName = new Map<string, ShipPlan>(plan.ships.map((s) => [s.name, s]));
  const events: LiveEvent[] = plan.events
    .filter((e) => !QUIET.has(e.type) && e.t <= time && e.t > time - 6000)
    .slice(-3)
    .reverse()
    .map((e) => {
      const ship = e.ship ? byName.get(e.ship) : undefined;
      const n = e.data?.remaining ?? e.data?.count ?? e.data?.ships;
      return {
        t: e.t,
        type: e.type,
        ...(ship ? { displayName: ship.displayName } : {}),
        ...(typeof n === 'number' ? { n } : {}),
      };
    });
  const revealed = time >= plan.finishMs;
  const w = byName.get(plan.winnerName) as ShipPlan;
  return {
    t: time,
    durationMs: plan.durationMs,
    phase: phase.id,
    phaseStartMs: phase.startMs,
    phaseEndMs: phase.endMs,
    motionStarted: time >= plan.motionStartMs,
    pilots: plan.ships.length,
    totalTickets: plan.totalWeight,
    alive: activeCount(plan, time),
    countdown,
    standings:
      time >= plan.motionStartMs
        ? standingsAt(plan, time, standingsLimit).map((s) => ({
            position: s.position,
            displayName: s.ship.displayName,
            weight: s.ship.weight,
            hue: s.ship.hue,
          }))
        : [],
    events,
    winner: revealed
      ? {
          displayName: w.displayName,
          weight: w.weight,
          total: plan.totalWeight,
          impossibleJump: plan.impossibleJump,
        }
      : null,
    victory: time >= plan.finishMs + VICTORY_DELAY_MS,
  };
}

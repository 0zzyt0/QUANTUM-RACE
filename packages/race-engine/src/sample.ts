import type { PhaseId, RacePhase, RacePlan, ShipPlan } from './types.js';

function sampleSeries(plan: RacePlan, series: readonly number[], t: number): number {
  if (t <= plan.motionStartMs) return series[0] as number;
  if (t >= plan.finishMs) return series[series.length - 1] as number;
  const x = (t - plan.motionStartMs) / plan.stepMs;
  const k = Math.floor(x);
  const a = series[k] as number;
  const b = series[Math.min(k + 1, series.length - 1)] as number;
  return a + (b - a) * (x - k);
}

/** Track progress of `ship` at time `t` (linear between keyframes, so still monotonic). */
export function progressAt(plan: RacePlan, ship: ShipPlan, t: number): number {
  return sampleSeries(plan, ship.progress, t);
}

export function stormAt(plan: RacePlan, t: number): number {
  return sampleSeries(plan, plan.storm, t);
}

export function isActive(ship: ShipPlan, t: number): boolean {
  return ship.eliminatedAtMs === null || t < ship.eliminatedAtMs;
}

export function phaseAt(plan: RacePlan, t: number): RacePhase {
  const clamped = Math.min(Math.max(t, 0), plan.durationMs - 1);
  return (plan.phases.find((p) => clamped >= p.startMs && clamped < p.endMs) ??
    plan.phases[plan.phases.length - 1]) as RacePhase;
}

export function phaseProgress(plan: RacePlan, id: PhaseId, t: number): number {
  const p = plan.phases.find((x) => x.id === id) as RacePhase;
  return Math.min(1, Math.max(0, (t - p.startMs) / Math.max(1, p.endMs - p.startMs)));
}

export interface Standing {
  ship: ShipPlan;
  progress: number;
  position: number;
}

/**
 * Active ships ordered by progress at time `t`. From the finish on, the official
 * finishing order is used, so the leaderboard can never contradict the result.
 */
export function standingsAt(plan: RacePlan, t: number, limit = Infinity): Standing[] {
  let ordered: ShipPlan[];
  if (t >= plan.finishMs) {
    const byName = new Map(plan.ships.map((s) => [s.name, s]));
    ordered = plan.finalists.map((n) => byName.get(n) as ShipPlan);
  } else {
    ordered = plan.ships
      .filter((s) => isActive(s, t))
      .map((s) => ({ s, p: progressAt(plan, s, t) }))
      .sort((a, b) => b.p - a.p || (a.s.name < b.s.name ? -1 : 1))
      .map((x) => x.s);
  }
  return ordered.slice(0, limit).map((ship, i) => ({
    ship,
    progress: progressAt(plan, ship, t),
    position: i + 1,
  }));
}

export function activeCount(plan: RacePlan, t: number): number {
  let n = 0;
  for (const s of plan.ships) if (isActive(s, t)) n++;
  return n;
}

/** Display a chance as a percentage with enough digits to never show a positive chance as 0. */
export function formatChance(weight: number, total: number, locale = 'es-ES'): string {
  const pct = (weight / total) * 100;
  const text =
    pct >= 1
      ? pct.toLocaleString(locale, {
          minimumFractionDigits: pct >= 10 ? 1 : 2,
          maximumFractionDigits: pct >= 10 ? 1 : 2,
        })
      : pct.toLocaleString(locale, { maximumSignificantDigits: 2 });
  return `${text} %`;
}

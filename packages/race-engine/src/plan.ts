import { createPrng, type Prng } from '@quantum-race/shared/prng';
import {
  PHASE_ORDER,
  RACE_PLAN_VERSION,
  type PhaseId,
  type RaceEvent,
  type RaceInput,
  type RacePhase,
  type RacePlan,
  type ShipPlan,
} from './types.js';

export const DEFAULT_DURATION_MS = 100_000;
export const MIN_DURATION_MS = 30_000;
export const MAX_DURATION_MS = 300_000;
export const STEP_MS = 500;
export const MAX_PARTICIPANTS = 10_000;
const MAX_FINALISTS = 5;
const MAX_FEATURED = 30;

/** Share of the total duration given to each phase (sums to 1). */
const PHASE_SHARE: Record<PhaseId, number> = {
  briefing: 0.1,
  fleet: 0.1,
  launch: 0.08,
  asteroids: 0.27,
  storm: 0.25,
  final: 0.12,
  victory: 0.08,
};

export class RaceInputError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'RaceInputError';
  }
}

const byName = (a: { name: string }, b: { name: string }) =>
  a.name < b.name ? -1 : a.name > b.name ? 1 : 0;

function validate(input: RaceInput): number {
  const { participants, winnerName, seed } = input;
  if (!Array.isArray(participants) || participants.length === 0) {
    throw new RaceInputError('a race needs at least one participant');
  }
  if (participants.length > MAX_PARTICIPANTS) {
    throw new RaceInputError(`at most ${MAX_PARTICIPANTS} participants`);
  }
  const seen = new Set<string>();
  for (const p of participants) {
    if (typeof p.name !== 'string' || p.name.length === 0 || p.name.length > 64) {
      throw new RaceInputError('invalid participant name');
    }
    if (seen.has(p.name)) throw new RaceInputError(`duplicate participant "${p.name}"`);
    seen.add(p.name);
    if (!Number.isSafeInteger(p.weight) || p.weight < 1) {
      throw new RaceInputError(`participant "${p.name}" needs a positive integer weight`);
    }
  }
  if (!seen.has(winnerName)) {
    throw new RaceInputError('the official winner is not in the participant list');
  }
  if (!Number.isInteger(seed) || seed < 0 || seed > 0xffffffff) {
    throw new RaceInputError('seed must be a 32-bit unsigned integer');
  }
  const duration = input.durationMs ?? DEFAULT_DURATION_MS;
  if (!Number.isInteger(duration) || duration < MIN_DURATION_MS || duration > MAX_DURATION_MS) {
    throw new RaceInputError(`duration must be ${MIN_DURATION_MS}–${MAX_DURATION_MS} ms`);
  }
  return duration;
}

function buildPhases(duration: number): RacePhase[] {
  const phases: RacePhase[] = [];
  let acc = 0;
  let start = 0;
  for (const id of PHASE_ORDER) {
    acc += PHASE_SHARE[id];
    const end = id === 'victory' ? duration : Math.round(acc * duration);
    phases.push({ id, startMs: start, endMs: end });
    start = end;
  }
  return phases;
}

/** Efraimidis–Spirakis weighted random order: heavier items tend to come first. */
function weightedOrder<T>(prng: Prng, items: readonly T[], weight: (item: T) => number): T[] {
  return items
    .map((item) => ({ item, key: Math.pow(Math.max(prng.next(), 1e-12), 1 / weight(item)) }))
    .sort((a, b) => b.key - a.key)
    .map((x) => x.item);
}

const round5 = (x: number) => Math.round(x * 1e5) / 1e5;

/**
 * Build the cinematic choreography for an ALREADY DECIDED result.
 *
 * Determinism: the same input (participants in any order, winner, seed,
 * duration) always yields the same plan, so replays and refreshed overlays
 * show the same race. The engine never chooses a winner: `input.winnerName`
 * crosses the Quantum Jump Gate first, every other ship stays behind it.
 */
export function planRace(input: RaceInput): RacePlan {
  const durationMs = validate(input);
  const prng = createPrng(input.seed);
  const pilots = [...input.participants].sort(byName);
  const n = pilots.length;
  const totalWeight = pilots.reduce((s, p) => s + p.weight, 0);
  if (!Number.isSafeInteger(totalWeight)) throw new RaceInputError('total weight too large');

  const phases = buildPhases(durationMs);
  const phase = (id: PhaseId) => phases.find((p) => p.id === id) as RacePhase;
  const motionStartMs = phase('launch').startMs;
  const finalPhase = phase('final');
  const steps = Math.floor(
    (finalPhase.startMs + 0.75 * (finalPhase.endMs - finalPhase.startMs) - motionStartMs) / STEP_MS,
  );
  const finishMs = motionStartMs + steps * STEP_MS;
  const timeAt = (k: number) => motionStartMs + k * STEP_MS;
  const stepAt = (t: number) =>
    Math.max(0, Math.min(steps, Math.round((t - motionStartMs) / STEP_MS)));

  // Storm front: starts well behind the fleet and closes the gap as the race
  // goes on, so in the storm phase it is right on the tail of the pack.
  const storm: number[] = [];
  for (let k = 0; k <= steps; k++) storm.push(round5(Math.min(0.9, 1.12 * (k / steps) - 0.18)));

  // ---- roles (cosmetic randomness only; the winner is given) ----------------
  const winnerIdx = pilots.findIndex((p) => p.name === input.winnerName);
  const others = pilots.map((_, i) => i).filter((i) => i !== winnerIdx);
  const soft = (i: number) => Math.sqrt((pilots[i] as (typeof pilots)[number]).weight);
  const finalistCount = Math.min(n, MAX_FINALISTS);
  const chasing = weightedOrder(prng, others, soft).slice(0, finalistCount - 1);
  const finishOrder = [winnerIdx, ...weightedOrder(prng, chasing, soft)];
  const rank = new Map<number, number>(finishOrder.map((i, r) => [i, r + 1]));
  const doomed = weightedOrder(
    prng,
    others.filter((i) => !rank.has(i)),
    soft,
  ).reverse(); // lightest-looking ships tend to fall first

  const elimStart =
    phase('asteroids').startMs + 0.15 * (phase('asteroids').endMs - phase('asteroids').startMs);
  const elimEnd = finalPhase.startMs - STEP_MS;
  const elimStep = new Map<number, number>();
  doomed.forEach((i, j) => {
    const r = (j + 0.5 + (prng.next() - 0.5) * 0.8) / doomed.length;
    const t = elimStart + (elimEnd - elimStart) * Math.pow(Math.min(Math.max(r, 0), 1), 0.8);
    elimStep.set(i, Math.max(2, stepAt(t)));
  });

  // ---- lanes and colours ----------------------------------------------------
  const lanes = weightedOrder(
    prng,
    pilots.map((_, i) => i),
    () => 1,
  );
  const laneOf = new Map<number, number>(lanes.map((ship, slot) => [ship, slot]));
  const spin = prng.next() * Math.PI * 2;
  const maxWeight = Math.max(...pilots.map((p) => p.weight));

  // ---- motion ----------------------------------------------------------------
  const ships: ShipPlan[] = pilots.map((pilot, i) => {
    const slot = laneOf.get(i) as number;
    const radius = Math.sqrt((slot + 0.5) / n);
    const angle = spin + slot * 2.399963229728653;
    const boostCharges = 1 + Math.min(7, Math.floor(Math.log2(pilot.weight)));
    const endStep = elimStep.get(i) ?? steps;

    // Smooth random cruise speed with knots every 6 steps.
    const knots: number[] = [];
    for (let k = 0; k <= steps + 6; k += 6) knots.push(0.75 + prng.next() * 0.5);
    const v: number[] = [];
    for (let k = 0; k < steps; k++) {
      const a = knots[Math.floor(k / 6)] as number;
      const b = knots[Math.floor(k / 6) + 1] as number;
      v.push(a + ((b - a) * (k % 6)) / 6);
    }
    const bump = (at: number, shape: readonly number[], sign: number) => {
      shape.forEach((amount, d) => {
        if (at + d < steps) v[at + d] = (v[at + d] as number) + sign * amount;
      });
    };

    const boosts: number[] = [];
    const boostSteps = new Set<number>();
    const window = Math.max(1, endStep - 4);
    for (let b = 0; b < boostCharges; b++) boostSteps.add(2 + prng.int(0, Math.max(0, window - 2)));
    const rankHere = rank.get(i);
    if (rankHere !== undefined && (rankHere === 1 || prng.next() < 0.5)) {
      boostSteps.add(Math.max(2, steps - 4 - prng.int(0, Math.floor(steps * 0.12)))); // final surge
    }
    for (const s of [...boostSteps].sort((a, b) => a - b)) {
      bump(s, [0.9, 0.7, 0.45, 0.2], 1);
      boosts.push(timeAt(s));
    }

    const hits: number[] = [];
    const astFrom = stepAt(phase('asteroids').startMs);
    const astTo = Math.min(endStep - 1, stepAt(phase('asteroids').endMs));
    const hitCount = astTo > astFrom ? prng.int(0, 2) : 0;
    for (let h = 0; h < hitCount; h++) {
      const s = prng.int(astFrom, astTo);
      bump(s, [0.5, 0.45, 0.3], -1);
      hits.push(timeAt(s));
    }
    hits.sort((a, b) => a - b);

    const d: number[] = [0];
    for (let k = 0; k < steps; k++) d.push((d[k] as number) + Math.max(0.15, v[k] as number));
    const full = d[steps] as number;

    let target: (k: number) => number;
    let cause: ShipPlan['eliminationCause'] = null;
    if (rankHere === 1) {
      target = (k) => (d[k] as number) / full;
    } else if (rankHere !== undefined) {
      const finalP = 0.992 - 0.014 * (rankHere - 2) - prng.next() * 0.006;
      target = (k) => (finalP * (d[k] as number)) / full;
    } else {
      const ke = endStep;
      cause = timeAt(ke) < phase('storm').startMs ? 'asteroid' : 'storm';
      const caught =
        cause === 'storm'
          ? (storm[ke] as number) + 0.004
          : Math.min(0.9, (ke / steps) * (0.85 + prng.next() * 0.25));
      const atKe = Math.max(caught, 0.004);
      target = (k) => (k >= ke ? atKe : (atKe * (d[k] as number)) / (d[ke] as number));
    }

    const progress: number[] = [];
    let last = 0;
    for (let k = 0; k <= steps; k++) {
      let p = target(k);
      // Stay ahead of the storm front; doomed ships let it close in gradually.
      if (rankHere !== undefined) p = Math.max(p, (storm[k] as number) + 0.02);
      else if (k < endStep) {
        p = Math.max(p, (storm[k] as number) + 0.004 + Math.min(0.016, (endStep - k) * 0.002));
      }
      if (rankHere !== 1) p = Math.min(p, 0.995);
      p = Math.max(round5(p), last);
      progress.push(p);
      last = p;
    }
    if (rankHere === 1) progress[steps] = 1;

    return {
      name: pilot.name,
      displayName: pilot.displayName || pilot.name,
      weight: pilot.weight,
      chance: { weight: pilot.weight, total: totalWeight },
      hue: Math.round((slot * 137.508) % 360) % 360,
      lane: { x: round5(radius * Math.cos(angle)), y: round5(radius * Math.sin(angle)) },
      boostCharges,
      energy: round5(0.15 + 0.85 * Math.sqrt(pilot.weight / maxWeight)),
      progress,
      boosts,
      hits,
      eliminatedAtMs: rankHere === undefined ? timeAt(endStep) : null,
      eliminationCause: cause,
      finishRank: rankHere ?? null,
    };
  });

  const winner = ships[winnerIdx] as ShipPlan;
  const impossibleJump = winner.weight === 1 && n > 1 && maxWeight > 1;
  const plan: RacePlan = {
    version: RACE_PLAN_VERSION,
    scenario: input.scenario ?? 'solar-storm',
    seed: input.seed,
    durationMs,
    phases,
    motionStartMs,
    finishMs,
    stepMs: STEP_MS,
    totalWeight,
    winnerName: winner.name,
    finalists: finishOrder.map((i) => (ships[i] as ShipPlan).name),
    impossibleJump,
    storm,
    ships,
    events: [],
  };
  plan.events = buildEvents(plan, prng);
  return plan;
}

function buildEvents(plan: RacePlan, prng: Prng): RaceEvent[] {
  const events: RaceEvent[] = [];
  const phaseOf = (id: PhaseId) => plan.phases.find((p) => p.id === id) as RacePhase;
  for (const p of plan.phases) events.push({ t: p.startMs, type: 'phase', data: { phase: p.id } });

  const fleet = phaseOf('fleet');
  for (let s = 5; s >= 1; s--) {
    const t = fleet.endMs - s * 1000;
    if (t >= fleet.startMs) events.push({ t, type: 'countdown', data: { remaining: s } });
  }
  events.push({ t: plan.motionStartMs, type: 'launch', data: { ships: plan.ships.length } });

  // Featured ships carry individual commentary; the rest of a big fleet is summarised.
  const featured = new Set<string>(plan.finalists);
  [...plan.ships]
    .sort((a, b) => b.weight - a.weight || (a.name < b.name ? -1 : 1))
    .slice(0, 8)
    .forEach((s) => featured.add(s.name));
  for (const s of weightedOrder(prng, plan.ships, () => 1)) {
    if (featured.size >= MAX_FEATURED) break;
    featured.add(s.name);
  }

  for (const ship of plan.ships) {
    if (!featured.has(ship.name)) continue;
    for (const t of ship.boosts) {
      events.push({ t, type: 'quantum_boost', ship: ship.name, data: { tickets: ship.weight } });
    }
    for (const t of ship.hits) {
      events.push({ t, type: 'asteroid_collision', ship: ship.name });
      events.push({
        t: t + 250,
        type: prng.next() < 0.3 ? 'engine_failure' : 'shield_damage',
        ship: ship.name,
      });
    }
    if (ship.eliminatedAtMs !== null) {
      events.push({
        t: ship.eliminatedAtMs,
        type: 'ship_eliminated',
        ship: ship.name,
        data: { cause: ship.eliminationCause ?? 'storm' },
      });
    }
  }

  const storm = phaseOf('storm');
  const alive = (t: number) =>
    plan.ships.filter((s) => s.eliminatedAtMs === null || s.eliminatedAtMs > t).length;
  for (const t of [storm.startMs, Math.round((storm.startMs + storm.endMs) / 2)]) {
    events.push({ t, type: 'storm_critical', data: { remaining: alive(t) } });
  }

  // Lead changes, read back from the motion itself.
  let leader = '';
  let lastOvertake = -Infinity;
  for (let k = 6; k < plan.storm.length; k++) {
    const t = plan.motionStartMs + k * plan.stepMs;
    let best: ShipPlan | undefined;
    for (const s of plan.ships) {
      if (s.eliminatedAtMs !== null && s.eliminatedAtMs <= t) continue;
      if (!best || (s.progress[k] as number) > (best.progress[k] as number)) best = s;
    }
    if (best && best.name !== leader) {
      if (leader !== '' && t - lastOvertake >= 2500) {
        events.push({ t, type: 'overtake', ship: best.name, data: { position: 1 } });
        lastOvertake = t;
      }
      leader = best.name;
    }
  }

  const final = phaseOf('final');
  events.push({ t: final.startMs, type: 'finalists', data: { count: plan.finalists.length } });
  events.push({ t: Math.max(final.startMs, plan.finishMs - 3000), type: 'final_jump' });
  if (plan.impossibleJump) {
    events.push({ t: plan.finishMs, type: 'impossible_jump', ship: plan.winnerName });
  }
  const w = plan.ships.find((s) => s.name === plan.winnerName) as ShipPlan;
  events.push({
    t: plan.finishMs,
    type: 'winner_revealed',
    ship: w.name,
    data: { tickets: w.weight, total: plan.totalWeight },
  });

  const order: Record<string, number> = { phase: 0 };
  return events
    .filter((e) => e.t >= 0 && e.t <= plan.durationMs)
    .sort((a, b) => a.t - b.t || (order[a.type] ?? 1) - (order[b.type] ?? 1));
}

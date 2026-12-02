import { MAX_DURATION_MS, MAX_PARTICIPANTS, MIN_DURATION_MS, STEP_MS } from './plan.js';
import {
  PHASE_ORDER,
  RACE_PLAN_VERSION,
  type RaceEventType,
  type RacePlan,
  type ShipPlan,
} from './types.js';

/** Upper bound on progress keyframes in one plan (ships × samples). */
export const MAX_PLAN_KEYFRAMES = 3_000_000;
export const MAX_PLAN_EVENTS = 20_000;
const MAX_SHIP_TIMES = 16;
const EVENT_TYPES: ReadonlySet<RaceEventType> = new Set<RaceEventType>([
  'phase',
  'countdown',
  'launch',
  'quantum_boost',
  'asteroid_collision',
  'shield_damage',
  'engine_failure',
  'overtake',
  'storm_critical',
  'ship_eliminated',
  'finalists',
  'final_jump',
  'impossible_jump',
  'winner_revealed',
]);

/** The trusted official result a plan must reproduce exactly. */
export interface ExpectedResult {
  winnerName: string;
  /** The locked roster with its weights (tickets). Required for official playback. */
  participants?: ReadonlyArray<{ name: string; weight: number }>;
}

export class RacePlanError extends Error {
  constructor(message: string) {
    super(`race plan rejected: ${message}`);
    this.name = 'RacePlanError';
  }
}

const isInt = (x: unknown): x is number => Number.isSafeInteger(x);
const isFiniteNum = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);

/**
 * Invariants a plan must satisfy before any renderer plays it.
 *
 * Every player (desktop, OBS overlay, replays) calls this with the trusted
 * official result, so a corrupted, truncated or hand-edited plan can never show
 * a different winner, roster, weights or finishing order. Throws
 * {@link RacePlanError} on the first violation.
 */
export function assertPlanConsistent(plan: RacePlan, expected: ExpectedResult | string): void {
  const fail = (msg: string): never => {
    throw new RacePlanError(msg);
  };
  const exp: ExpectedResult = typeof expected === 'string' ? { winnerName: expected } : expected;
  if (typeof exp?.winnerName !== 'string' || exp.winnerName === '')
    fail('an expected winner is required');
  if (plan === null || typeof plan !== 'object') fail('not an object');

  // ---- header ---------------------------------------------------------------
  if (plan.version !== RACE_PLAN_VERSION) fail(`unsupported version ${String(plan.version)}`);
  if (plan.scenario !== 'solar-storm') fail('unknown scenario');
  if (!isInt(plan.seed) || plan.seed < 0 || plan.seed > 0xffffffff) fail('invalid seed');
  if (
    !isInt(plan.durationMs) ||
    plan.durationMs < MIN_DURATION_MS ||
    plan.durationMs > MAX_DURATION_MS
  ) {
    fail('duration out of range');
  }
  if (plan.stepMs !== STEP_MS) fail('unexpected keyframe step');
  if (plan.winnerName !== exp.winnerName) fail('winner differs from the official result');

  // ---- phases ---------------------------------------------------------------
  if (!Array.isArray(plan.phases) || plan.phases.length !== PHASE_ORDER.length)
    fail('wrong phases');
  let cursor = 0;
  plan.phases.forEach((p, i) => {
    if (p.id !== PHASE_ORDER[i]) fail(`phase ${i} should be ${PHASE_ORDER[i]}`);
    if (!isInt(p.startMs) || !isInt(p.endMs) || p.startMs !== cursor || p.endMs <= p.startMs) {
      fail(`phase ${p.id} has invalid bounds`);
    }
    cursor = p.endMs;
  });
  if (cursor !== plan.durationMs) fail('phases do not cover the duration');
  const phase = (id: string) =>
    plan.phases.find((p) => p.id === id) as { startMs: number; endMs: number };
  if (plan.motionStartMs !== phase('launch').startMs) fail('motion must start at launch');
  const final = phase('final');
  if (!isInt(plan.finishMs) || plan.finishMs < final.startMs || plan.finishMs >= final.endMs) {
    fail('finish must fall inside the final phase');
  }

  // ---- storm and keyframe shape --------------------------------------------
  if (!Array.isArray(plan.storm) || plan.storm.length < 2) fail('storm curve missing');
  const steps = plan.storm.length - 1;
  if (plan.finishMs !== plan.motionStartMs + steps * plan.stepMs) fail('finish time mismatch');
  for (let k = 0; k <= steps; k++) {
    const s = plan.storm[k] as number;
    if (!isFiniteNum(s) || s < -1 || s > 1) fail('storm value out of range');
    if (k > 0 && s < (plan.storm[k - 1] as number)) fail('storm moves backwards');
  }

  // ---- ships ----------------------------------------------------------------
  if (!Array.isArray(plan.ships) || plan.ships.length < 1 || plan.ships.length > MAX_PARTICIPANTS) {
    fail('fleet size out of range');
  }
  if (plan.ships.length * (steps + 1) > MAX_PLAN_KEYFRAMES) fail('plan too large');
  const byName = new Map<string, ShipPlan>();
  let total = 0;
  let maxWeight = 0;
  for (const s of plan.ships) {
    if (typeof s.name !== 'string' || s.name.length < 1 || s.name.length > 64)
      fail('invalid ship name');
    if (byName.has(s.name)) fail(`duplicate ship ${s.name}`);
    byName.set(s.name, s);
    if (typeof s.displayName !== 'string' || s.displayName.length > 64)
      fail(`bad display name for ${s.name}`);
    if (!isInt(s.weight) || s.weight < 1) fail(`bad weight for ${s.name}`);
    total += s.weight;
    maxWeight = Math.max(maxWeight, s.weight);
    if (!isInt(s.hue) || s.hue < 0 || s.hue > 359) fail(`bad hue for ${s.name}`);
    for (const v of [s.lane?.x, s.lane?.y]) {
      if (!isFiniteNum(v) || v < -1 || v > 1) fail(`bad lane for ${s.name}`);
    }
    if (!isInt(s.boostCharges) || s.boostCharges < 1 || s.boostCharges > 8)
      fail(`bad charges for ${s.name}`);
    if (!isFiniteNum(s.energy) || s.energy < 0 || s.energy > 1) fail(`bad energy for ${s.name}`);
    if (!Array.isArray(s.progress) || s.progress.length !== steps + 1) {
      fail(`ship ${s.name} has a wrong keyframe count`);
    }
    for (let k = 0; k <= steps; k++) {
      const p = s.progress[k] as number;
      if (!isFiniteNum(p) || p < 0 || p > 1) fail(`ship ${s.name} has an invalid progress value`);
      if (k > 0 && p < (s.progress[k - 1] as number)) fail(`ship ${s.name} moves backwards`);
    }
    for (const list of [s.boosts, s.hits]) {
      if (!Array.isArray(list) || list.length > MAX_SHIP_TIMES)
        fail(`bad effect times for ${s.name}`);
      for (const t of list) {
        if (!isInt(t) || t < plan.motionStartMs || t > plan.finishMs)
          fail(`effect outside the race for ${s.name}`);
      }
    }
    const eliminated = s.eliminatedAtMs !== null;
    if (eliminated) {
      if (
        !isInt(s.eliminatedAtMs) ||
        s.eliminatedAtMs <= plan.motionStartMs ||
        s.eliminatedAtMs >= plan.finishMs
      ) {
        fail(`ship ${s.name} has an invalid elimination time`);
      }
      if (s.eliminationCause !== 'asteroid' && s.eliminationCause !== 'storm')
        fail(`bad cause for ${s.name}`);
      if (s.finishRank !== null) fail(`eliminated ship ${s.name} cannot finish`);
    } else {
      if (s.eliminationCause !== null) fail(`bad cause for ${s.name}`);
      if (!isInt(s.finishRank) || s.finishRank < 1)
        fail(`racing ship ${s.name} needs a finish rank`);
    }
  }
  if (!isInt(total) || total !== plan.totalWeight) fail('total weight mismatch');
  for (const s of plan.ships) {
    if (s.chance?.weight !== s.weight || s.chance?.total !== total)
      fail(`chance mismatch for ${s.name}`);
  }

  // ---- roster against the trusted official input ---------------------------
  if (exp.participants !== undefined) {
    if (exp.participants.length !== plan.ships.length)
      fail('roster size differs from the official list');
    for (const p of exp.participants) {
      const s = byName.get(p.name);
      if (!s) fail(`official participant ${p.name} is missing`);
      else if (s.weight !== p.weight) fail(`tickets of ${p.name} differ from the official list`);
    }
  }

  // ---- winner and finishing order -------------------------------------------
  const winner = byName.get(plan.winnerName);
  if (!winner) fail('winner not in the fleet');
  const w = winner as ShipPlan;
  if (w.eliminatedAtMs !== null) fail('the winner cannot be eliminated');
  if (w.progress[steps] !== 1) fail('the winner must reach the gate');
  if ((w.progress[steps - 1] as number) >= 1) fail('the winner reached the gate early');
  for (const s of plan.ships) {
    if (s !== w && !((s.progress[steps] as number) < 1)) fail(`ship ${s.name} reaches the gate`);
  }

  if (!Array.isArray(plan.finalists) || plan.finalists.length < 1) fail('finalists missing');
  if (new Set(plan.finalists).size !== plan.finalists.length) fail('duplicate finalists');
  if (plan.finalists[0] !== plan.winnerName) fail('the winner must lead the finalists');
  const racing = plan.ships.filter((s) => s.eliminatedAtMs === null);
  if (racing.length !== plan.finalists.length) fail('every surviving ship must be a finalist');
  let lastFinal = Infinity;
  plan.finalists.forEach((name, i) => {
    const s = byName.get(name);
    if (!s || s.eliminatedAtMs !== null) fail(`finalist ${name} is not racing`);
    if ((s as ShipPlan).finishRank !== i + 1)
      fail(`finalist ${name} has rank ${String(s?.finishRank)}`);
    const p = (s as ShipPlan).progress[steps] as number;
    if (!(p < lastFinal)) fail('finishing order contradicts the final positions');
    lastFinal = p;
  });

  const impossible = w.weight === 1 && plan.ships.length > 1 && maxWeight > 1;
  if (plan.impossibleJump !== impossible) fail('impossibleJump flag mismatch');

  // ---- events ---------------------------------------------------------------
  if (!Array.isArray(plan.events) || plan.events.length > MAX_PLAN_EVENTS)
    fail('event list out of range');
  let prevT = -Infinity;
  let reveals = 0;
  let impossibleEvents = 0;
  for (const e of plan.events) {
    if (!EVENT_TYPES.has(e.type)) fail(`unknown event type ${String(e.type)}`);
    if (!isInt(e.t) || e.t < 0 || e.t > plan.durationMs) fail(`event ${e.type} outside the race`);
    if (e.t < prevT) fail('events are not in time order');
    prevT = e.t;
    if (e.ship !== undefined && !byName.has(e.ship)) fail(`event ${e.type} names an unknown ship`);
    if (e.data !== undefined) {
      if (e.data === null || typeof e.data !== 'object') fail('bad event data');
      for (const v of Object.values(e.data)) {
        if (typeof v !== 'string' && !isFiniteNum(v)) fail('bad event data');
      }
    }
    if (e.type === 'winner_revealed') {
      reveals++;
      if (e.t !== plan.finishMs) fail('winner revealed at the wrong time');
      if (e.ship !== plan.winnerName) fail('winner event names the wrong ship');
      if (e.data?.tickets !== w.weight || e.data?.total !== total)
        fail('winner event data mismatch');
    } else if (e.type === 'impossible_jump') {
      impossibleEvents++;
      if (e.t !== plan.finishMs || e.ship !== plan.winnerName)
        fail('impossible jump event mismatch');
    } else if (e.t >= plan.finishMs && e.type !== 'phase') {
      fail(`event ${e.type} after the finish`);
    }
    if (e.type === 'ship_eliminated') {
      const s = byName.get(e.ship ?? '');
      if (!s || s.eliminatedAtMs !== e.t) fail('elimination event does not match the ship');
    }
  }
  if (reveals !== 1) fail(`expected exactly one winner_revealed event, found ${reveals}`);
  if (impossibleEvents !== (impossible ? 1 : 0)) fail('impossible jump event count mismatch');
}

import { RACE_PLAN_VERSION, type RacePlan } from './types.js';

/**
 * Invariants a plan must satisfy before any renderer plays it. A renderer calls
 * this on every plan it receives, so a corrupted or hand-edited plan can never
 * show a different winner from the official one.
 */
export function assertPlanConsistent(plan: RacePlan, officialWinner?: string): void {
  const fail = (msg: string): never => {
    throw new Error(`race plan rejected: ${msg}`);
  };
  if (plan.version !== RACE_PLAN_VERSION) fail(`unsupported version ${String(plan.version)}`);
  if (officialWinner !== undefined && plan.winnerName !== officialWinner) {
    fail('winner differs from the official result');
  }
  const steps = plan.storm.length - 1;
  if (plan.finishMs !== plan.motionStartMs + steps * plan.stepMs) fail('finish time mismatch');
  if (plan.finalists[0] !== plan.winnerName) fail('the winner must lead the finalists');
  const names = new Set<string>();
  for (const s of plan.ships) {
    if (names.has(s.name)) fail(`duplicate ship ${s.name}`);
    names.add(s.name);
    if (s.progress.length !== steps + 1) fail(`ship ${s.name} has a wrong keyframe count`);
    for (let k = 1; k <= steps; k++) {
      if (!((s.progress[k] as number) >= (s.progress[k - 1] as number))) {
        fail(`ship ${s.name} moves backwards`);
      }
    }
    const last = s.progress[steps] as number;
    if (s.name === plan.winnerName) {
      if (last !== 1) fail('the winner must reach the gate');
      if (s.eliminatedAtMs !== null) fail('the winner cannot be eliminated');
      if ((s.progress[steps - 1] as number) >= 1) fail('the winner reached the gate early');
    } else if (!(last < 1)) {
      fail(`ship ${s.name} reaches the gate`);
    }
    if (s.eliminatedAtMs !== null && s.eliminatedAtMs > plan.finishMs) fail('late elimination');
  }
  if (!names.has(plan.winnerName)) fail('winner not in the fleet');
  for (const f of plan.finalists) {
    const s = plan.ships.find((x) => x.name === f);
    if (!s || s.eliminatedAtMs !== null) fail(`finalist ${f} is not racing`);
  }
}

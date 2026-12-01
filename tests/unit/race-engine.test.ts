import { describe, expect, it } from 'vitest';
import {
  assertPlanConsistent,
  formatChance,
  planRace,
  progressAt,
  RaceInputError,
  standingsAt,
  type RacePilot,
  type RacePlan,
} from '@quantum-race/race-engine';

function fleet(weights: readonly number[]): RacePilot[] {
  return weights.map((w, i) => ({
    name: `pilot${i + 1}`,
    displayName: `Pilot${i + 1}`,
    weight: w,
  }));
}

/** Deterministic, varied weights with at least one exactly-one-ticket pilot. */
function mixedWeights(n: number): number[] {
  return Array.from({ length: n }, (_, i) => (i === n - 1 ? 1 : 1 + ((i * 37) % 60)));
}

const plan = (weights: readonly number[], winner: number, seed = 7, durationMs?: number) =>
  planRace({ participants: fleet(weights), winnerName: `pilot${winner}`, seed, durationMs });

describe('race engine: the official winner always crosses the gate first', () => {
  it('holds for every possible winner of small fleets and many seeds', () => {
    for (const n of [1, 2, 3, 5, 6, 10]) {
      const weights = mixedWeights(n);
      for (let w = 1; w <= n; w++) {
        for (const seed of [0, 1, 42, 0xffffffff]) {
          const p = plan(weights, w, seed);
          expect(() => assertPlanConsistent(p, `pilot${w}`)).not.toThrow();
          expect(standingsAt(p, p.finishMs)[0]?.ship.name).toBe(`pilot${w}`);
        }
      }
    }
  });

  it('holds for large fleets, including a one-ticket winner among 1000 pilots', () => {
    for (const n of [50, 100, 250, 1000]) {
      const weights = mixedWeights(n);
      for (const w of [1, Math.ceil(n / 2), n]) {
        const p = plan(weights, w, n + w);
        assertPlanConsistent(p, `pilot${w}`);
        const winner = p.ships.find((s) => s.name === `pilot${w}`)!;
        for (const s of p.ships) {
          if (s !== winner) expect(s.progress.at(-1)!).toBeLessThan(1);
        }
      }
    }
  });

  it('a one-ticket winner against heavy rivals triggers the Impossible Quantum Jump', () => {
    const p = plan([1, 500, 300, 200], 1);
    expect(p.impossibleJump).toBe(true);
    expect(p.events.some((e) => e.type === 'impossible_jump' && e.ship === 'pilot1')).toBe(true);
    expect(plan([3, 500], 1).impossibleJump).toBe(false);
    expect(plan([1, 1, 1], 2).impossibleJump).toBe(false); // everyone had one ticket
  });

  it('the winner is never eliminated and the finalists survive to the end', () => {
    const p = plan(mixedWeights(200), 200, 3);
    const winner = p.ships.find((s) => s.name === p.winnerName)!;
    expect(winner.eliminatedAtMs).toBeNull();
    expect(p.finalists).toHaveLength(5);
    expect(p.ships.filter((s) => s.eliminatedAtMs === null)).toHaveLength(5);
    expect(
      p.ships.filter((s) => s.eliminatedAtMs !== null).every((s) => s.eliminatedAtMs! < p.finishMs),
    ).toBe(true);
  });

  it('no ship ever reaches the gate before the finish', () => {
    const p = plan(mixedWeights(60), 17, 99);
    for (let t = 0; t < p.finishMs; t += 100) {
      for (const s of p.ships) expect(progressAt(p, s, t)).toBeLessThan(1);
    }
    expect(
      progressAt(
        p,
        p.ships.find((s) => s.name === 'pilot17')!,
        p.finishMs,
      ),
    ).toBe(1);
  });
});

describe('race engine: determinism and independence from the draw', () => {
  it('the same input gives the same plan, whatever the participant order', () => {
    const weights = mixedWeights(40);
    const a = plan(weights, 12, 1234);
    const shuffled = fleet(weights).reverse();
    const b = planRace({ participants: shuffled, winnerName: 'pilot12', seed: 1234 });
    expect(JSON.stringify(b)).toBe(JSON.stringify(a));
  });

  it('different cinematic seeds change the show but never the winner', () => {
    const a = plan(mixedWeights(20), 4, 1);
    const b = plan(mixedWeights(20), 4, 2);
    expect(JSON.stringify(a.ships)).not.toBe(JSON.stringify(b.ships));
    expect(a.winnerName).toBe(b.winnerName);
  });

  it('the mid-race leader does not give the result away', () => {
    // Equal tickets, deterministic seeds: count how often the winner already leads halfway.
    let leadsHalfway = 0;
    const runs = 200;
    for (let seed = 0; seed < runs; seed++) {
      const p = plan(Array(10).fill(10), (seed % 10) + 1, seed);
      const mid = (p.motionStartMs + p.finishMs) / 2;
      if (standingsAt(p, mid)[0]?.ship.name === p.winnerName) leadsHalfway++;
    }
    expect(leadsHalfway / runs).toBeLessThan(0.6);
    expect(leadsHalfway).toBeGreaterThan(0);
  });

  it('tickets only change cosmetics: more tickets → more boost charges and energy', () => {
    const p = plan([1, 2, 8, 1000], 1);
    const by = (n: string) => p.ships.find((s) => s.name === n)!;
    expect(by('pilot1').boostCharges).toBe(1);
    expect(by('pilot4').boostCharges).toBe(8);
    expect(by('pilot4').energy).toBeGreaterThan(by('pilot1').energy);
    expect(by('pilot1').chance).toEqual({ weight: 1, total: 1011 });
  });
});

describe('race engine: events and timing', () => {
  it('phases cover the whole duration and the winner is revealed only at the finish', () => {
    const p = plan(mixedWeights(30), 9, 5, 120_000);
    expect(p.phases[0]!.startMs).toBe(0);
    expect(p.phases.at(-1)!.endMs).toBe(120_000);
    for (let i = 1; i < p.phases.length; i++)
      expect(p.phases[i]!.startMs).toBe(p.phases[i - 1]!.endMs);
    const reveal = p.events.filter((e) => e.type === 'winner_revealed');
    expect(reveal).toEqual([
      {
        t: p.finishMs,
        type: 'winner_revealed',
        ship: 'pilot9',
        data: { tickets: p.ships.find((s) => s.name === 'pilot9')!.weight, total: p.totalWeight },
      },
    ]);
    expect(p.events.filter((e) => e.t < p.finishMs).some((e) => e.type === 'winner_revealed')).toBe(
      false,
    );
    expect(p.events.map((e) => e.t)).toEqual([...p.events.map((e) => e.t)].sort((a, b) => a - b));
  });

  it('commentary stays curated for large fleets', () => {
    const p = plan(mixedWeights(1000), 500, 8);
    const shipsWithEvents = new Set(
      p.events.filter((e) => e.ship && e.type !== 'overtake').map((e) => e.ship),
    );
    expect(shipsWithEvents.size).toBeLessThanOrEqual(30);
    expect(p.events.filter((e) => e.type === 'overtake').length).toBeLessThanOrEqual(30);
    expect(shipsWithEvents.has('pilot500')).toBe(true);
  });

  it('plans 5000 pilots quickly', () => {
    const t0 = performance.now();
    const p = plan(mixedWeights(5000), 4321, 11);
    expect(performance.now() - t0).toBeLessThan(5000);
    assertPlanConsistent(p, 'pilot4321');
  });
});

describe('race engine: refuses invalid input and tampered plans', () => {
  it('rejects invalid input', () => {
    const ok = fleet([1, 2]);
    const bad: Array<Parameters<typeof planRace>[0]> = [
      { participants: [], winnerName: 'pilot1', seed: 1 },
      { participants: ok, winnerName: 'nobody', seed: 1 },
      { participants: [...ok, ok[0]!], winnerName: 'pilot1', seed: 1 },
      { participants: fleet([0, 2]), winnerName: 'pilot1', seed: 1 },
      { participants: fleet([1.5, 2]), winnerName: 'pilot1', seed: 1 },
      { participants: ok, winnerName: 'pilot1', seed: -1 },
      { participants: ok, winnerName: 'pilot1', seed: 2 ** 32 },
      { participants: ok, winnerName: 'pilot1', seed: 1, durationMs: 10_000 },
    ];
    for (const input of bad) expect(() => planRace(input)).toThrow(RaceInputError);
  });

  it('a renderer rejects plans whose winner differs from the official result or was edited', () => {
    const fresh = () => plan([5, 5, 5], 2) as RacePlan;
    expect(() => assertPlanConsistent(fresh(), 'pilot3')).toThrow(/official/);
    const swapped = fresh();
    swapped.ships.find((s) => s.name === 'pilot1')!.progress.splice(-1, 1, 1);
    expect(() => assertPlanConsistent(swapped)).toThrow(/reaches the gate/);
    const killed = fresh();
    killed.ships.find((s) => s.name === 'pilot2')!.eliminatedAtMs = 1000;
    expect(() => assertPlanConsistent(killed)).toThrow(/eliminated/);
  });
});

describe('formatChance', () => {
  it('never rounds a positive chance down to zero', () => {
    expect(formatChance(1, 1_000_000, 'en-US')).toBe('0.0001 %');
    expect(formatChance(1, 4, 'en-US')).toBe('25.0 %');
    expect(formatChance(1, 426, 'en-US')).toBe('0.23 %');
    expect(formatChance(22, 426, 'es-ES')).toBe('5,16 %');
  });
});

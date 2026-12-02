import { describe, expect, it } from 'vitest';
import {
  advanceRaceTime,
  liveStateAt,
  raceRate,
  realDurationMs,
  SLOW_MO,
  VICTORY_DELAY_MS,
  assertPlanConsistent,
  formatChance,
  planRace,
  progressAt,
  MAX_DURATION_MS,
  MAX_PARTICIPANTS,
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

  it('requires the expected official winner', () => {
    const p = plan([5, 5, 5], 2);
    expect(() => assertPlanConsistent(p, '')).toThrow(/expected winner/);
    expect(() => assertPlanConsistent(p, undefined as unknown as string)).toThrow(
      /expected winner/,
    );
    expect(() => assertPlanConsistent(p, 'pilot3')).toThrow(/official result/);
  });
});

describe('race engine: corrupted plans are refused (QR-016 review)', () => {
  const official = fleet([40, 25, 15, 9, 1, 30, 12, 7, 3, 2]);
  const expected = {
    winnerName: 'pilot5',
    participants: official.map(({ name, weight }) => ({ name, weight })),
  };
  const genuine = () => planRace({ participants: official, winnerName: 'pilot5', seed: 123 });
  const ship = (p: RacePlan, name: string) => p.ships.find((s) => s.name === name)!;
  const reveal = (p: RacePlan) => p.events.find((e) => e.type === 'winner_revealed')!;
  const steps = (p: RacePlan) => p.storm.length - 1;

  it('accepts the genuine plan with the full official roster', () => {
    expect(() => assertPlanConsistent(genuine(), expected)).not.toThrow();
  });

  const cases: Array<[string, (p: RacePlan) => void, RegExp]> = [
    ['winner swapped in the header', (p) => void (p.winnerName = 'pilot1'), /official result/],
    ['unknown version', (p) => void ((p as { version: string }).version = 'QR-RACE-V0'), /version/],
    ['seed out of range', (p) => void (p.seed = -1), /seed/],
    ['duration beyond the maximum', (p) => void (p.durationMs = MAX_DURATION_MS + 1), /duration/],
    ['phase boundary gap', (p) => void (p.phases[3]!.startMs += 1), /bounds/],
    ['phases reordered', (p) => void p.phases.reverse(), /phase 0/],
    [
      'finish outside the final phase',
      (p) => void (p.finishMs = p.phases[6]!.startMs),
      /final phase|mismatch/,
    ],
    ['NaN progress', (p) => void (ship(p, 'pilot1').progress[5] = Number.NaN), /invalid progress/],
    [
      'progress above 1',
      (p) => void (ship(p, 'pilot1').progress[3] = 1.5),
      /invalid progress|backwards/,
    ],
    ['infinite storm', (p) => void (p.storm[4] = Number.POSITIVE_INFINITY), /storm/],
    ['truncated keyframes', (p) => void ship(p, 'pilot2').progress.pop(), /keyframe count/],
    ['ship removed', (p) => void p.ships.splice(1, 1), /total weight|roster/],
    [
      'tickets altered with consistent totals',
      (p) => {
        const s = ship(p, 'pilot1');
        s.weight += 1;
        p.totalWeight += 1;
        for (const x of p.ships) x.chance = { weight: x.weight, total: p.totalWeight };
      },
      /differ from the official list/,
    ],
    ['chance tampered', (p) => void (ship(p, 'pilot3').chance.weight = 99), /chance mismatch/],
    ['duplicate finalists', (p) => void (p.finalists[2] = p.finalists[1]!), /duplicate finalists/],
    [
      'finish ranks swapped',
      (p) => {
        const a = ship(p, p.finalists[1]!);
        const b = ship(p, p.finalists[2]!);
        [a.finishRank, b.finishRank] = [b.finishRank, a.finishRank];
      },
      /rank/,
    ],
    [
      'finishing order contradicts positions',
      (p) => {
        const a = ship(p, p.finalists[1]!);
        const b = ship(p, p.finalists[2]!);
        [p.finalists[1], p.finalists[2]] = [p.finalists[2]!, p.finalists[1]!];
        [a.finishRank, b.finishRank] = [b.finishRank, a.finishRank];
      },
      /finishing order/,
    ],
    [
      'winner eliminated',
      (p) => {
        const w = ship(p, 'pilot5');
        w.eliminatedAtMs = p.finishMs - 2000;
        w.eliminationCause = 'storm';
        w.finishRank = null;
      },
      /winner cannot be eliminated/,
    ],
    [
      'another ship reaches the gate',
      (p) => void (ship(p, p.finalists[1]!).progress[steps(p)] = 1),
      /reaches the gate/,
    ],
    [
      'impossible-jump flag flipped',
      (p) => void (p.impossibleJump = !p.impossibleJump),
      /impossibleJump/,
    ],
    [
      'winner event removed',
      (p) => void (p.events = p.events.filter((e) => e.type !== 'winner_revealed')),
      /exactly one/,
    ],
    [
      'second winner event',
      (p) => void p.events.splice(p.events.indexOf(reveal(p)) + 1, 0, { ...reveal(p) }),
      /exactly one/,
    ],
    ['winner event names another ship', (p) => void (reveal(p).ship = 'pilot1'), /wrong ship/],
    ['winner event early', (p) => void (reveal(p).t = p.finishMs - 500), /wrong time|time order/],
    [
      'winner event data altered',
      (p) => void (reveal(p).data = { tickets: 40, total: p.totalWeight }),
      /data mismatch/,
    ],
    [
      'event names an unknown ship',
      (p) => void (p.events.find((e) => e.ship)!.ship = 'ghost'),
      /unknown ship/,
    ],
    [
      'unknown event type',
      (p) => void ((p.events[2] as { type: string }).type = 'teleport'),
      /unknown event type/,
    ],
    [
      'event after the race',
      (p) => void (p.events[p.events.length - 1]!.t = p.durationMs + 1),
      /outside the race/,
    ],
    [
      'events out of order',
      (p) => {
        const i = p.events.findIndex((e, k) => k > 0 && e.t > p.events[k - 1]!.t);
        [p.events[i - 1], p.events[i]] = [p.events[i]!, p.events[i - 1]!];
      },
      /time order/,
    ],
    [
      'fleet larger than allowed',
      (p) => void (p.ships = Array(MAX_PARTICIPANTS + 1).fill(p.ships[0])),
      /fleet size/,
    ],
  ];

  for (const [name, corrupt, error] of cases) {
    it(`refuses: ${name}`, () => {
      const p = structuredClone(genuine());
      corrupt(p);
      expect(() => assertPlanConsistent(p, expected)).toThrow(error);
    });
  }

  it('refuses a self-consistent plan built for a different roster', () => {
    const smaller = official.filter((p) => p.name !== 'pilot2');
    const p = planRace({ participants: smaller, winnerName: 'pilot5', seed: 123 });
    expect(() => assertPlanConsistent(p, 'pilot5')).not.toThrow();
    expect(() => assertPlanConsistent(p, expected)).toThrow(/roster size/);
    const reweighted = official.map((x) => (x.name === 'pilot1' ? { ...x, weight: 41 } : x));
    const q = planRace({ participants: reweighted, winnerName: 'pilot5', seed: 123 });
    expect(() => assertPlanConsistent(q, expected)).toThrow(/differ from the official list/);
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

describe('race timeline and redacted live state (QR-017)', () => {
  const p = () => plan(mixedWeights(30), 30, 4);

  it('one shared timebase: slow motion around the finish, consistent in steps or at once', () => {
    const race = p();
    expect(raceRate(race, race.finishMs - 3000)).toBe(1);
    expect(raceRate(race, race.finishMs)).toBe(SLOW_MO.rate);
    const once = advanceRaceTime(race, 0, 60_000);
    let stepped = 0;
    for (let i = 0; i < 600; i++) stepped = advanceRaceTime(race, stepped, 100);
    expect(stepped).toBeCloseTo(once, 6);
    expect(advanceRaceTime(race, 0, realDurationMs(race))).toBeCloseTo(race.durationMs, 6);
    expect(advanceRaceTime(race, 0, 10 ** 9)).toBe(race.durationMs);
    expect(realDurationMs(race)).toBeGreaterThan(race.durationMs);
  });

  it('never names the winner before the finish', () => {
    const race = p();
    const winnerShown = race.ships.find((s) => s.name === race.winnerName)!.displayName;
    for (let t = 0; t < race.finishMs; t += 250) {
      const live = liveStateAt(race, t);
      expect(live.winner).toBeNull();
      expect(live.victory).toBe(false);
      expect(
        live.events.some((e) => e.type === 'winner_revealed' || e.type === 'impossible_jump'),
      ).toBe(false);
      expect(live.events.every((e) => e.t <= t)).toBe(true);
      // No private identifiers: only display names, tickets and colours.
      expect(JSON.stringify(live)).not.toMatch(
        /"name":|"winnerName":|"finalists":|"progress":|"finishRank":/,
      );
    }
    const after = liveStateAt(race, race.finishMs);
    expect(after.winner?.displayName).toBe(winnerShown);
    expect(liveStateAt(race, race.finishMs + VICTORY_DELAY_MS).victory).toBe(true);
  });

  it('shows the countdown and standings only when they are on screen', () => {
    const race = p();
    const fleet = race.phases[1]!;
    expect(liveStateAt(race, fleet.endMs - 4500).countdown).toBe(5);
    expect(liveStateAt(race, fleet.endMs - 100).countdown).toBe(1);
    expect(liveStateAt(race, 1000).standings).toEqual([]);
    expect(liveStateAt(race, race.motionStartMs + 5000).standings).toHaveLength(8);
  });
});

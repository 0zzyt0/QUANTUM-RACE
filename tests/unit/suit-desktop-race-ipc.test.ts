import { describe, expect, it } from 'vitest';
import type {
  RaceConfig,
  RacePlaced,
  RaceStanding,
  RaceState,
  RaceView,
} from '../../apps/suit-desktop/src/ipc/race';
import fixture from '../fixtures/suit-race-ipc.json';

// SQP-032: the Rust test `the_ipc_json_matches_the_shared_fixture` pins the
// same file, so `race.ts` and serde cannot drift apart unnoticed.
const stateKeys: Record<keyof RaceState, true> = {
  race: true,
  live: true,
  serverNow: true,
  standings: true,
};
const standingKeys: Record<keyof RaceStanding, true> = {
  place: true,
  displayName: true,
  shipId: true,
  progressPermille: true,
  turbosLeft: true,
  turbo: true,
  shield: true,
  respawning: true,
  finishedRank: true,
};
const viewKeys: Record<keyof RaceView, true> = {
  id: true,
  phase: true,
  config: true,
  opensAt: true,
  lobbyClosesAt: true,
  countdownAt: true,
  startedAt: true,
  endedAt: true,
  endReason: true,
  pilots: true,
  podium: true,
  refunded: true,
};
const configKeys: Record<keyof RaceConfig, true> = {
  system: true,
  variant: true,
  size: true,
  prizeKind: true,
  prizeAmount: true,
  cajaLabel: true,
  entryFeeQc: true,
  lobbySeconds: true,
  laps: true,
  musicTrack: true,
};
const placedKeys: Record<keyof RacePlaced, true> = {
  rank: true,
  pilotId: true,
  displayName: true,
  amount: true,
  paid: true,
};

const sorted = (o: object) => Object.keys(o).sort();

describe('race IPC contract', () => {
  it('has exactly the fields race.ts declares', () => {
    const state = fixture as RaceState;
    const race = state.race as RaceView;
    expect(sorted(state)).toEqual(sorted(stateKeys));
    expect(sorted(race)).toEqual(sorted(viewKeys));
    expect(sorted(race.config)).toEqual(sorted(configKeys));
    expect(sorted(race.podium[0] as RacePlaced)).toEqual(sorted(placedKeys));
    expect(sorted(state.standings[0] as RaceStanding)).toEqual(sorted(standingKeys));
  });

  it('uses the declared enum spellings', () => {
    const race = (fixture as RaceState).race as RaceView;
    expect(['lobby', 'countdown', 'running', 'finished', 'cancelled']).toContain(race.phase);
    expect(['stanton', 'pyro', 'nyx', 'terra', 'crusader']).toContain(race.config.system);
    expect(['small', 'medium', 'large', 'xl']).toContain(race.config.size);
    expect(['qc', 'tickets', 'caja']).toContain(race.config.prizeKind);
  });
});

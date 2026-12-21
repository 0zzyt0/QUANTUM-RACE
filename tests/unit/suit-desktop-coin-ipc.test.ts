import { describe, expect, it } from 'vitest';
import type { CoinState, CoinView } from '../../apps/suit-desktop/src/ipc/coin';
import fixture from '../fixtures/suit-coin-ipc.json';

// SQP-028b: the Rust test `the_ipc_json_matches_the_shared_fixture` pins the
// same file, so `coin.ts` and serde cannot drift apart unnoticed.
const viewKeys: Record<keyof CoinView, true> = {
  id: true,
  state: true,
  kind: true,
  amount: true,
  opensAt: true,
  closesAt: true,
  heads: true,
  tails: true,
  winner: true,
  awarded: true,
  endedAt: true,
  endReason: true,
};
const stateKeys: Record<keyof CoinState, true> = { round: true, live: true, serverNow: true };

describe('coin IPC contract', () => {
  it('has exactly the fields coin.ts declares', () => {
    const state: CoinState = fixture as CoinState;
    expect(Object.keys(state).sort()).toEqual(Object.keys(stateKeys).sort());
    expect(Object.keys(state.round ?? {}).sort()).toEqual(Object.keys(viewKeys).sort());
  });

  it('uses the declared enum spellings', () => {
    const round = (fixture as CoinState).round as CoinView;
    expect(['open', 'settled', 'cancelled']).toContain(round.state);
    expect(['qc', 'tickets']).toContain(round.kind);
    expect(['heads', 'tails', null]).toContain(round.winner);
    expect(['owner', 'paused', 'payoutFailed', 'offline', null]).toContain(round.endReason);
  });
});

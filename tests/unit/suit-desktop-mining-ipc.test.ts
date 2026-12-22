import { describe, it, expect } from 'vitest';
import {
  sanitizeMiningPayload,
  type MiningOverlayPayload,
} from '../../packages/suit-renderers/src/minigame-models';
import type {
  MiningOpenConfig,
  MiningStatus,
  MiningView,
} from '../../apps/suit-desktop/src/ipc/mining';
import fixture from '../fixtures/suit-mining-ipc.json';

// SQP-047b: the Rust test `the_running_view_matches_the_shared_fixture`
// pins this JSON; the console and the OBS page read it.
describe('SQP-047b live Minería Loca', () => {
  const status = fixture as unknown as MiningStatus;
  const view = status.mining as MiningView;

  it('has the fields the console sends and reads', () => {
    const config: Record<keyof MiningOpenConfig, true> = {
      entryFeeQc: true,
      prize: true,
      consolation: true,
      penaltyQc: true,
      lobbySeconds: true,
      roundSeconds: true,
    };
    expect(Object.keys(status).sort()).toEqual(['live', 'mining']);
    expect(Object.keys(view.config).sort()).toEqual(Object.keys(config).sort());
    expect(view.phase).toBe('running');
    expect(view.round).toBe(1);
    expect(view.totalRounds).toBe(3);
    expect(view.participantCount).toBe(2);
  });

  it('shows picks but never a rock before the reveal', () => {
    expect(view.asteroids).toHaveLength(6);
    expect(view.asteroids.every((a) => a.content === 'hidden')).toBe(true);
    expect(view.asteroids[1]?.minersCount).toBe(1);
    expect(view).not.toHaveProperty('survivorCount');
    expect(view.roundWinners).toEqual([]);
    // No user ids or board leave Rust.
    const text = JSON.stringify(fixture);
    for (const secret of ['board', 'nugget', 'userId', '"user"', 'quantanium']) {
      expect(text).not.toContain(secret);
    }
    const overlay = sanitizeMiningPayload(view as unknown as MiningOverlayPayload);
    expect(overlay.asteroids.map((a) => a.content)).toEqual(Array(6).fill('hidden'));
    expect(overlay.round).toBe(1);
  });
});

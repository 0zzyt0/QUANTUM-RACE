import { describe, expect, it, vi } from 'vitest';
import {
  sanitizeDataHackPayload,
  type DataHackOverlayPayload,
} from '../../packages/suit-renderers/src/minigame-models';
import fixture from '../fixtures/suit-datahack-ipc.json';
import { datahackIpc, type DataHackStatus } from '../../apps/suit-desktop/src/ipc/datahack';
import { invoke } from '../../apps/suit-desktop/src/ipc/core';
vi.mock('../../apps/suit-desktop/src/ipc/core', () => ({ invoke: vi.fn() }));

describe('SQP-048 live DataHack', () => {
  const status = fixture as DataHackStatus;
  const running = fixture.datahack as DataHackOverlayPayload;
  it('supplies a private source only when opening', async () => {
    const source = { kind: 'bank', text: 'orbita\ncometa' } as const;
    await datahackIpc.open(status.datahack!.config, source);
    await datahackIpc.getState();
    await datahackIpc.cancel(fixture.datahack.id);
    expect(vi.mocked(invoke).mock.calls).toEqual([
      ['datahack_open', { config: fixture.datahack.config, source }],
      ['datahack_get_state'],
      ['datahack_cancel', { id: 'fixture' }],
    ]);
  });
  it('keeps OBS blind to the word and winner during play', () => {
    expect(status.datahack?.activeCount).toBe(1);
    const overlay = sanitizeDataHackPayload({
      ...running,
      revealedWord: 'ORBITA',
      winnerDisplayName: 'Ada',
    });
    expect(overlay.revealedWord).toBeNull();
    expect(overlay.winnerDisplayName).toBeNull();
    expect(overlay.recentAttempts[0]?.guess).toEqual('♥ 1/2');
    expect(overlay.revealedLetters).toEqual(['X']);
  });
});

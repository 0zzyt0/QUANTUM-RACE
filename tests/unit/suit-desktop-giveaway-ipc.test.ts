import { describe, it, expect } from 'vitest';
import {
  sanitizeGiveawayPayload,
  type GiveawayPayload,
} from '../../apps/suit-overlay/src/protocol';
import type { GiveawayStatus, GiveawayView } from '../../apps/suit-desktop/src/ipc/giveaway';
import es from '../../apps/suit-desktop/src/locales/es.json';
import en from '../../apps/suit-desktop/src/locales/en.json';
import fixture from '../fixtures/suit-giveaway-ipc.json';

// SQP-049: the Rust test `the_views_match_the_shared_fixture` pins this
// JSON; the console and the OBS page read it.
describe('SQP-049 live giveaways', () => {
  const open = (fixture.open as unknown as GiveawayStatus).giveaway as GiveawayView;
  const drawn = (fixture.drawn as unknown as GiveawayStatus).giveaway as GiveawayView;

  it('has every field the console reads', () => {
    const keys: Record<keyof GiveawayView, true> = {
      id: true,
      name: true,
      state: true,
      isPublic: true,
      prizeLabel: true,
      opensAtMs: true,
      closesAtMs: true,
      participantCount: true,
      totalWeight: true,
      entryCommand: true,
      winnerDisplayName: true,
      winnerWeight: true,
      excludedCount: true,
      cancelReason: true,
      entrants: true,
    };
    for (const v of [open, drawn]) {
      expect(Object.keys(v).sort()).toEqual(Object.keys(keys).sort());
      expect(v.entryCommand).toBe('!registrar');
    }
    expect(open.state).toBe('open');
    expect([open.participantCount, open.totalWeight]).toEqual([2, 30]);
    expect(open.entrants.map((e) => e.weight)).toEqual([25, 5]);
  });

  it('never shows a winner or a user id before the draw', () => {
    expect(open.winnerDisplayName).toBeNull();
    expect(JSON.stringify(fixture)).not.toMatch(/userId|"user"|roll|sha256/);
    const overlay = sanitizeGiveawayPayload(open as unknown as GiveawayPayload);
    expect(overlay.winnerDisplayName).toBeNull();
    const shown = sanitizeGiveawayPayload(drawn as unknown as GiveawayPayload);
    expect(shown.winnerDisplayName).toBe('Viewer1');
  });

  it('has the console texts in both languages', () => {
    const keys = (o: object): string[] =>
      Object.entries(o).flatMap(([k, v]) =>
        typeof v === 'object' && v ? keys(v).map((s) => `${k}.${s}`) : [k],
      );
    expect(keys(es.giveaway.live).sort()).toEqual(keys(en.giveaway.live).sort());
    for (const state of ['open', 'closed', 'drawn', 'cancelled', 'no_winner'] as const) {
      expect(es.giveaway.live.state[state]).toBeTruthy();
    }
  });
});

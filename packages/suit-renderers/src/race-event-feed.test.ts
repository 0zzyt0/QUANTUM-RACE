import { describe, expect, it } from 'vitest';
import {
  sanitizeRaceLiveSnapshot,
  type RaceGridEntry,
  type RaceLiveEvent,
} from './race-3d-contract';
import {
  RACE_EVENT_FEED_FADE_MS,
  RACE_EVENT_FEED_MAX_ITEMS,
  RACE_EVENT_FEED_MIN_VISIBLE_MS,
  describeRaceEvent,
  pushRaceEventFeedItem,
  takeNewRaceEvents,
  tickRaceEventFeed,
  type RaceEventFeedItem,
} from './race-event-feed';

const grid: RaceGridEntry[] = [
  { pilotId: 'p0', displayName: 'Valkiria', shipId: 'falcon', slot: 0, shielded: false },
  { pilotId: 'p1', displayName: 'Orion', shipId: 'manta', slot: 1, shielded: true },
];

const item = (id: string) => ({ id, text: id, tone: 'info' as const });

describe('SQP-031 Race event texts (owner rule: ≥ 4 s, at most 4 stacked)', () => {
  it('keeps each text at least 4 s, then fades it out and drops it', () => {
    let feed: readonly RaceEventFeedItem[] = pushRaceEventFeedItem([], item('a'), 1_000);
    expect(tickRaceEventFeed(feed, 1_000 + RACE_EVENT_FEED_MIN_VISIBLE_MS - 1)).toBe(feed);

    feed = tickRaceEventFeed(feed, 1_000 + RACE_EVENT_FEED_MIN_VISIBLE_MS);
    expect(feed).toHaveLength(1);
    expect(feed[0]?.leavingAtMs).toBe(1_000 + RACE_EVENT_FEED_MIN_VISIBLE_MS);

    feed = tickRaceEventFeed(
      feed,
      1_000 + RACE_EVENT_FEED_MIN_VISIBLE_MS + RACE_EVENT_FEED_FADE_MS,
    );
    expect(feed).toEqual([]);
  });

  it('stacks texts in arrival order and fades the oldest when a fifth arrives', () => {
    let feed: readonly RaceEventFeedItem[] = [];
    for (const [i, id] of ['a', 'b', 'c', 'd'].entries()) {
      feed = pushRaceEventFeedItem(feed, item(id), 100 * i);
    }
    expect(RACE_EVENT_FEED_MAX_ITEMS).toBe(4);
    expect(feed.map((f) => f.id)).toEqual(['a', 'b', 'c', 'd']);
    expect(feed.every((f) => f.leavingAtMs === null)).toBe(true);

    feed = pushRaceEventFeedItem(feed, item('e'), 500);
    // Nothing is replaced in place: 'a' fades out, the rest keep their order.
    expect(feed.map((f) => f.id)).toEqual(['a', 'b', 'c', 'd', 'e']);
    expect(feed.map((f) => f.leavingAtMs !== null)).toEqual([true, false, false, false, false]);

    feed = tickRaceEventFeed(feed, 500 + RACE_EVENT_FEED_FADE_MS);
    expect(feed.map((f) => f.id)).toEqual(['b', 'c', 'd', 'e']);
  });

  it('ignores a text already on screen (same cue)', () => {
    const feed = pushRaceEventFeedItem([], item('cue-1'), 0);
    expect(pushRaceEventFeedItem(feed, item('cue-1'), 10)).toHaveLength(1);
  });

  it('describes readable events in ES/EN and skips VFX-only ones', () => {
    const explosion: RaceLiveEvent = {
      kind: 'explosion',
      tick: 5,
      slot: 0,
      cause: 'asteroid',
      respawnTick: 20,
    };
    expect(describeRaceEvent(explosion, grid, 'es')?.text).toBe(
      'Valkiria explota por un asteroide',
    );
    expect(describeRaceEvent(explosion, grid, 'en')?.text).toBe(
      'Valkiria was blown up by an asteroid',
    );
    expect(
      describeRaceEvent({ kind: 'shield', tick: 6, slot: 1, blocked: 'worm' }, grid, 'es')?.text,
    ).toBe('El escudo de Orion bloquea un gusano espacial');
    expect(
      describeRaceEvent({ kind: 'phase', tick: 7, from: 'running', to: 'cancelled' }, grid, 'es')
        ?.text,
    ).toBe('Carrera cancelada · entradas devueltas');
    expect(describeRaceEvent({ kind: 'turbo', tick: 8, slot: 0, usesLeft: 2 }, grid, 'es')).toBe(
      null,
    );
    expect(
      describeRaceEvent({ kind: 'phase', tick: 9, from: 'countdown', to: 'running' }, grid, 'es'),
    ).toBeNull();
  });
});

describe('SQP-031 Race events by absolute serial (capped buffer)', () => {
  it('keeps delivering new events after the buffer is full', () => {
    const cap = 121;
    const all = Array.from({ length: 300 }, (_, i) => i);
    let processed = 0;
    const seen: number[] = [];
    for (let total = 1; total <= all.length; total += 1) {
      const buffer = all.slice(Math.max(0, total - cap), total);
      const step = takeNewRaceEvents(buffer, total, processed);
      seen.push(...step.fresh);
      processed = step.processed;
    }
    expect(seen).toEqual(all);
  });

  it('skips events dropped before they were read and restarts on a new race', () => {
    const step = takeNewRaceEvents([7, 8, 9], 10, 2);
    expect(step.fresh).toEqual([7, 8, 9]);
    expect(step.reset).toBe(false);

    const restart = takeNewRaceEvents([0, 1], 2, 10);
    expect(restart.reset).toBe(true);
    expect(restart.fresh).toEqual([0, 1]);
    expect(restart.processed).toBe(2);
  });
});

describe('SQP-031 cancelled phase', () => {
  it('keeps `cancelled` instead of turning it into `idle`, and shows no podium', () => {
    const s = sanitizeRaceLiveSnapshot({
      proto: 1,
      raceId: 'r-1',
      phase: 'cancelled',
      track: { system: 'stanton', variant: 0, size: 'small', lengthMm: 1_000_000, geometryRev: '' },
      grid,
      tick: 0,
      simMs: 0,
      lastFrame: null,
      cosmeticSeed: 1,
      podium: [{ rank: 1, pilotId: 'p0', displayName: 'Valkiria', shipId: 'falcon' }],
    });
    expect(s?.phase).toBe('cancelled');
    expect(s?.podium).toEqual([]);
  });
});

describe('SQP-031 podium prize from the Rust golden fixture', () => {
  it('drops a null prizeAmount instead of showing +0', () => {
    const s = sanitizeRaceLiveSnapshot({
      proto: 1,
      raceId: 'r-2',
      phase: 'finished',
      track: { system: 'stanton', variant: 0, size: 'small', lengthMm: 1_000_000, geometryRev: '' },
      grid,
      tick: 0,
      simMs: 0,
      lastFrame: null,
      cosmeticSeed: 1,
      podium: [
        {
          rank: 1,
          slot: 0,
          pilotId: 'p0',
          displayName: 'Valkiria',
          shipId: 'falcon',
          simMs: 119_500,
          prizeAmount: 550,
        },
        {
          rank: 2,
          slot: 1,
          pilotId: 'p1',
          displayName: 'Orion',
          shipId: 'manta',
          simMs: 120_000,
          prizeAmount: null,
        },
      ],
    });
    expect(s?.podium[0]?.prizeAmount).toBe(550);
    expect(s?.podium[0]?.slot).toBe(0);
    expect(s?.podium[0]?.simMs).toBe(119_500);
    expect(s?.podium[1]?.prizeAmount).toBeUndefined();
  });

  it('suppresses crate text when Rust serializes bySlot as null (ADR-0024 §4)', () => {
    expect(
      describeRaceEvent(
        { kind: 'crate', tick: 50, id: 'crate-1', kindType: 'shield', active: false, bySlot: null },
        grid,
        'es',
      ),
    ).toBeNull();
    expect(
      describeRaceEvent(
        { kind: 'crate', tick: 51, id: 'crate-1', kindType: 'shield', active: false, bySlot: 0 },
        grid,
        'es',
      )?.text,
    ).toBe('Valkiria recoge un escudo');
  });
});

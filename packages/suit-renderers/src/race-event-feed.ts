import type { RaceGridEntry, RaceLiveEvent } from './race-3d-contract';

/**
 * On-screen Quantum Race event texts (owner rule, #81, 2026-12-18):
 * - each text stays on screen for at least 4 s;
 * - at most 4 texts are stacked at once, one under another, in arrival order,
 *   never overlapping and never replacing one another;
 * - when a fifth arrives, the oldest one leaves with a soft fade.
 *
 * Presentation only: the events themselves come from Rust (`proto: 1`).
 */
export const RACE_EVENT_FEED_MIN_VISIBLE_MS = 4_000;
export const RACE_EVENT_FEED_MAX_ITEMS = 4;
export const RACE_EVENT_FEED_FADE_MS = 400;

export type RaceEventFeedTone = 'danger' | 'shield' | 'worm' | 'boost' | 'finish' | 'info';

export interface RaceEventFeedItem {
  /** Stable key (the event's cue, or a tick-based fallback). */
  id: string;
  text: string;
  tone: RaceEventFeedTone;
  shownAtMs: number;
  /** Set once the item starts fading out; it is removed `RACE_EVENT_FEED_FADE_MS` later. */
  leavingAtMs: number | null;
}

type Lang = 'es' | 'en';

function pilotName(grid: readonly RaceGridEntry[], slot: number | null | undefined, lang: Lang) {
  if (slot === null || slot === undefined) return lang === 'en' ? 'A pilot' : 'Un piloto';
  const entry = grid.find((g) => g.slot === slot);
  return entry?.displayName || (lang === 'en' ? `Pilot ${slot + 1}` : `Piloto ${slot + 1}`);
}

/**
 * Localized text for an event, or `null` for events that are shown only as
 * VFX/audio (turbo, collisions, missile launch, black hole moves, crate spawns).
 * Turbo and collisions are frequent enough to push readable texts out of the stack.
 */
export function describeRaceEvent(
  ev: RaceLiveEvent,
  grid: readonly RaceGridEntry[],
  lang: Lang,
): { text: string; tone: RaceEventFeedTone } | null {
  const en = lang === 'en';
  switch (ev.kind) {
    case 'explosion': {
      const who = pilotName(grid, ev.slot, lang);
      const cause =
        ev.cause === 'missile'
          ? en
            ? 'a missile'
            : 'un misil'
          : en
            ? 'an asteroid'
            : 'un asteroide';
      return {
        text: en ? `${who} was blown up by ${cause}` : `${who} explota por ${cause}`,
        tone: 'danger',
      };
    }
    case 'shield': {
      const who = pilotName(grid, ev.slot, lang);
      const what =
        ev.blocked === 'missile'
          ? en
            ? 'a missile'
            : 'un misil'
          : ev.blocked === 'worm'
            ? en
              ? 'a Space Worm'
              : 'un gusano espacial'
            : en
              ? 'an asteroid'
              : 'un asteroide';
      return {
        text: en ? `${who}'s shield blocks ${what}` : `El escudo de ${who} bloquea ${what}`,
        tone: 'shield',
      };
    }
    case 'worm': {
      const names = ev.slots.map((s) => pilotName(grid, s, lang));
      const who = names.join(en ? ' and ' : ' y ');
      return {
        text: en ? `A Space Worm catches ${who}` : `Un gusano espacial atrapa a ${who}`,
        tone: 'worm',
      };
    }
    case 'phaseJump': {
      const who = pilotName(grid, ev.slot, lang);
      return {
        text: en ? `${who} phase-jumps to P${ev.toRank}` : `${who} salta de fase a P${ev.toRank}`,
        tone: 'boost',
      };
    }
    case 'crate': {
      if (ev.active || ev.bySlot === undefined || ev.bySlot === null) return null;
      const who = pilotName(grid, ev.bySlot, lang);
      const item =
        ev.kindType === 'shield'
          ? en
            ? 'a shield'
            : 'un escudo'
          : ev.kindType === 'missile'
            ? en
              ? 'a missile'
              : 'un misil'
            : en
              ? 'a phase jump'
              : 'un salto de fase';
      return { text: en ? `${who} picks up ${item}` : `${who} recoge ${item}`, tone: 'info' };
    }
    case 'finish': {
      const who = pilotName(grid, ev.slot, lang);
      return {
        text: en ? `${who} finishes P${ev.rank}` : `${who} cruza la meta en P${ev.rank}`,
        tone: 'finish',
      };
    }
    case 'phase': {
      if (ev.to !== 'cancelled') return null;
      return {
        text: en ? 'Race cancelled · entries refunded' : 'Carrera cancelada · entradas devueltas',
        tone: 'danger',
      };
    }
    default:
      return null;
  }
}

/**
 * Appends a text. If 4 texts are already shown, the oldest one starts fading
 * out; it is never replaced in place, so the stack keeps its arrival order.
 */
export function pushRaceEventFeedItem(
  feed: readonly RaceEventFeedItem[],
  item: { id: string; text: string; tone: RaceEventFeedTone },
  nowMs: number,
): RaceEventFeedItem[] {
  if (feed.some((f) => f.id === item.id)) return [...feed];
  const next: RaceEventFeedItem[] = feed.map((f) => ({ ...f }));
  const staying = next.filter((f) => f.leavingAtMs === null);
  let overflow = staying.length + 1 - RACE_EVENT_FEED_MAX_ITEMS;
  for (const f of staying) {
    if (overflow <= 0) break;
    f.leavingAtMs = nowMs;
    overflow -= 1;
  }
  next.push({ ...item, shownAtMs: nowMs, leavingAtMs: null });
  return next;
}

/**
 * Starts the fade of texts shown for at least `RACE_EVENT_FEED_MIN_VISIBLE_MS`
 * and drops texts whose fade has finished. Returns the same array when nothing changed.
 */
export function tickRaceEventFeed(
  feed: readonly RaceEventFeedItem[],
  nowMs: number,
): readonly RaceEventFeedItem[] {
  let changed = false;
  const next: RaceEventFeedItem[] = [];
  for (const f of feed) {
    if (f.leavingAtMs !== null && nowMs - f.leavingAtMs >= RACE_EVENT_FEED_FADE_MS) {
      changed = true;
      continue;
    }
    if (f.leavingAtMs === null && nowMs - f.shownAtMs >= RACE_EVENT_FEED_MIN_VISIBLE_MS) {
      changed = true;
      next.push({ ...f, leavingAtMs: nowMs });
      continue;
    }
    next.push(f);
  }
  return changed ? next : feed;
}

/**
 * Reads the events appended since `processed`, by absolute serial.
 *
 * `events` holds the last `events.length` of `total` events accepted for the race
 * (older ones may have been dropped by a capped buffer). A `total` lower than
 * `processed` means a new race or a demo loop: processing starts over (`reset`).
 */
export function takeNewRaceEvents<T>(
  events: readonly T[],
  total: number,
  processed: number,
): { fresh: T[]; processed: number; reset: boolean } {
  const reset = total < processed;
  const from = reset ? 0 : processed;
  const firstSerial = total - events.length;
  const start = Math.max(0, from - firstSerial);
  return { fresh: events.slice(start), processed: total, reset };
}

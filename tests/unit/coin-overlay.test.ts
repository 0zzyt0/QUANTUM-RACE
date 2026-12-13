/**
 * QR-042: OBS coin overlay presentation (pure timeline) and its broadcaster.
 */
import { describe, expect, it } from 'vitest';
import {
  COIN_RESULT_MS,
  COIN_SPIN_MS,
  CoinHub,
  coinPercentages,
  coinPresentation,
  type CoinOverlayState,
  type CoinRoundInput,
} from '@quantum-race/overlay-server';
import { COIN_TURNS, spinAngle } from '../../apps/overlay/src/coinMath';

const CLOSE = 1_000_000;
const END = CLOSE + 400; // settlement stored a moment after the close

const round = (over: Partial<CoinRoundInput> = {}): CoinRoundInput => ({
  id: 'r1',
  mode: 'production',
  state: 'settled',
  kind: 'qp',
  amount: 50,
  closesAt: CLOSE,
  endedAt: END,
  heads: 7,
  tails: 3,
  winner: 'heads',
  awarded: 7,
  ...over,
});

describe('QR-042 coin presentation timeline', () => {
  it('voting shows live unique counts; zero votes is 0 % / 0 %', () => {
    const open = round({ state: 'open', endedAt: undefined, winner: null, awarded: 0 });
    expect(coinPresentation(open, CLOSE - 5000)).toMatchObject({
      phase: 'voting',
      heads: 7,
      tails: 3,
      total: 10,
      headsPct: 70,
      tailsPct: 30,
      landOn: null,
      credited: null,
    });
    const none = { ...open, heads: 0, tails: 0 };
    expect(coinPresentation(none, CLOSE - 1)).toMatchObject({ headsPct: 0, tailsPct: 0 });
    // After the close but before the settlement is stored: frozen, no outcome.
    expect(coinPresentation(open, CLOSE + 10)).toMatchObject({ phase: 'counting', landOn: null });
  });

  it('heads: exactly 10 s of spin, then the actual credited count for 10 s, then idle', () => {
    const r = round();
    const at = (ms: number) => coinPresentation(r, END + ms);
    // Refreshing the source at 4 s, 9 s and 11 s shows the same moment of the timeline.
    for (const ms of [0, 4000, 9000, COIN_SPIN_MS - 1]) {
      expect(at(ms)).toMatchObject({
        phase: 'spinning',
        spinStartsAt: END,
        spinEndsAt: END + COIN_SPIN_MS,
        landOn: 'heads',
        credited: null, // never before the presentation ends
      });
    }
    expect(at(COIN_SPIN_MS)).toMatchObject({ phase: 'result', credited: 7, landOn: 'heads' });
    expect(at(11_000)).toMatchObject({ phase: 'result', credited: 7 });
    expect(at(COIN_SPIN_MS + COIN_RESULT_MS - 1).phase).toBe('result');
    expect(at(COIN_SPIN_MS + COIN_RESULT_MS)).toMatchObject({ phase: 'idle', roundId: null });
    // A finished round never comes back (stale round = idle, no replay as a reward).
    expect(at(3_600_000).phase).toBe('idle');
  });

  it('tails lands on tails', () => {
    const r = round({ heads: 2, tails: 5, winner: 'tails', awarded: 5 });
    expect(coinPresentation(r, END + 1)).toMatchObject({ phase: 'spinning', landOn: 'tails' });
    expect(coinPresentation(r, END + COIN_SPIN_MS)).toMatchObject({
      phase: 'result',
      credited: 5,
      headsPct: 29,
      tailsPct: 71,
    });
  });

  it('tie, no votes, cancellation, paused and payout failure show their true status', () => {
    const cases: Array<[Partial<CoinRoundInput>, CoinOverlayState['phase']]> = [
      [{ heads: 4, tails: 4, winner: null, awarded: 0 }, 'tie'],
      [{ heads: 0, tails: 0, winner: null, awarded: 0 }, 'no_votes'],
      [{ state: 'cancelled', winner: null, awarded: 0, endReason: 'owner' }, 'cancelled'],
      [{ state: 'cancelled', winner: null, awarded: 0, endReason: 'paused' }, 'paused'],
      [{ state: 'cancelled', winner: null, awarded: 0, endReason: 'payout_failed' }, 'failed'],
    ];
    for (const [over, phase] of cases) {
      const r = round(over);
      const s = coinPresentation(r, END + 100);
      expect(s, phase).toMatchObject({ phase, landOn: null, credited: null, spinStartsAt: null });
      expect(coinPresentation(r, END + COIN_RESULT_MS).phase).toBe('idle');
    }
  });

  it('rounds ended by older builds (no end time) are never animated', () => {
    expect(coinPresentation(round({ endedAt: undefined }), END + 1).phase).toBe('idle');
    expect(coinPresentation(null, END).phase).toBe('idle');
  });

  it('percentages are whole numbers that add up to 100', () => {
    expect(coinPercentages(0, 0)).toEqual([0, 0]);
    expect(coinPercentages(1, 2)).toEqual([33, 67]);
    expect(coinPercentages(1, 1)).toEqual([50, 50]);
    expect(coinPercentages(2, 1)).toEqual([67, 33]);
    for (let h = 0; h < 40; h++)
      for (let t = 0; t < 40; t++) {
        if (h + t === 0) continue;
        const [a, b] = coinPercentages(h, t);
        expect(a + b).toBe(100);
        expect(Math.abs(a - (h * 100) / (h + t))).toBeLessThan(1);
      }
  });

  it('carries no viewer identities, only aggregates', () => {
    const s = coinPresentation(round(), END + 1);
    expect(Object.keys(s).sort()).toEqual(
      [
        'type',
        'scope',
        'v',
        'serverNow',
        'epoch',
        'seq',
        'phase',
        'roundId',
        'mode',
        'heads',
        'tails',
        'total',
        'headsPct',
        'tailsPct',
        'kind',
        'amount',
        'closesAt',
        'spinStartsAt',
        'spinEndsAt',
        'clearsAt',
        'landOn',
        'credited',
      ].sort(),
    );
  });
});

describe('QR-042 CoinHub', () => {
  it('sends the current state on connect and on phase changes; demo is labelled', () => {
    let now = END - 10;
    const hub = new CoinHub(
      () => now,
      () => now,
    );
    const got: CoinOverlayState[] = [];
    hub.subscribe((s) => got.push(s));
    expect(got.at(-1)!.phase).toBe('idle');
    hub.update(round({ mode: 'demo', state: 'open', endedAt: undefined, winner: null }));
    expect(got.at(-1)).toMatchObject({ phase: 'counting', mode: 'demo' });
    hub.update(round({ mode: 'demo' }));
    now = END + 1;
    hub.tick();
    expect(got.at(-1)).toMatchObject({ phase: 'spinning', mode: 'demo' });
    now = END + COIN_SPIN_MS;
    hub.tick();
    expect(got.at(-1)).toMatchObject({ phase: 'result', credited: 7 });
    // Mode switch: the desktop publishes the other database's round (here none).
    hub.update(null);
    expect(got.at(-1)!.phase).toBe('idle');
    expect(hub.clientCount()).toBe(1);
  });

  it('does not flood clients: unchanged idle state is not resent', () => {
    let now = 0;
    const hub = new CoinHub(
      () => now,
      () => now,
    );
    const got: CoinOverlayState[] = [];
    hub.subscribe((s) => got.push(s));
    for (let i = 0; i < 20; i++) {
      now += 250;
      hub.tick();
    }
    expect(got).toHaveLength(1);
  });
});

describe('QR-042 review O2: the hub clock never rewinds', () => {
  it('a PC clock jump after the round is seen does not move the spin', () => {
    let wall = END;
    let mono = 0;
    const hub = new CoinHub(
      () => wall,
      () => mono,
    );
    hub.update(round({}));
    mono = 4000;
    wall = END + 4000;
    expect(hub.current().phase).toBe('spinning');
    // The PC clock goes back one hour, then forward one day: nothing changes.
    wall = END - 3_600_000;
    hub.update(round({}));
    expect(hub.current()).toMatchObject({ phase: 'spinning', spinStartsAt: END });
    wall = END + 86_400_000;
    hub.update(round({}));
    expect(hub.current().phase).toBe('spinning');
    mono = COIN_SPIN_MS;
    expect(hub.current()).toMatchObject({ phase: 'result', credited: 7 });
    mono = COIN_SPIN_MS + COIN_RESULT_MS;
    expect(hub.current().phase).toBe('idle');
    // A later wall clock going back can never bring the finished round back.
    wall = END;
    hub.update(round({}));
    expect(hub.current().phase).toBe('idle');
  });

  it('QR-051: after a restart with the clock behind the stored end, the source stays blank', () => {
    // Ambiguous recovery (review of QR-042): never replay an old spin; no payout retry.
    const hub = new CoinHub(
      () => END - 60_000,
      () => 0,
    );
    hub.update(round({}));
    expect(hub.current().phase).toBe('idle');
  });

  it('QR-051: a small clock difference (within 2 s) still shows the spin', () => {
    const hub = new CoinHub(
      () => END - 1_000,
      () => 0,
    );
    hub.update(round({}));
    const s = hub.current();
    expect(s.phase).toBe('spinning');
    expect(s.spinEndsAt! - s.spinStartsAt!).toBe(COIN_SPIN_MS);
  });

  it('a round that ended long ago stays idle after a restart', () => {
    const hub = new CoinHub(
      () => END + 60_000,
      () => 0,
    );
    hub.update(round({}));
    expect(hub.current().phase).toBe('idle');
  });

  it('every message carries a fixed epoch and an increasing sequence', () => {
    let t = END;
    const hub = new CoinHub(
      () => t,
      () => t,
    );
    const got: CoinOverlayState[] = [];
    hub.subscribe((s) => got.push(s));
    hub.update(round({}));
    t += 1500;
    hub.tick();
    t += 1500;
    hub.tick();
    const seqs = got.slice(1).map((s) => s.seq);
    expect(seqs.length).toBeGreaterThanOrEqual(2);
    for (let i = 1; i < seqs.length; i++) expect(seqs[i]).toBeGreaterThan(seqs[i - 1]!);
    expect(new Set(got.map((s) => s.epoch)).size).toBe(1);
    expect(got[0]!.epoch).not.toBe('');
  });
});

describe('QR-042 coin animation maths', () => {
  it('starts at 0, ends exactly on the landing face and never goes backwards', () => {
    for (const side of ['heads', 'tails'] as const) {
      expect(spinAngle(0, COIN_SPIN_MS, side)).toBe(0);
      const end = spinAngle(COIN_SPIN_MS, COIN_SPIN_MS, side);
      expect(end).toBe(COIN_TURNS * 360 + (side === 'tails' ? 180 : 0));
      expect(spinAngle(COIN_SPIN_MS + 5000, COIN_SPIN_MS, side)).toBe(end);
      let prev = -1;
      for (let t = 0; t <= COIN_SPIN_MS; t += 100) {
        const a = spinAngle(t, COIN_SPIN_MS, side);
        expect(a).toBeGreaterThanOrEqual(prev);
        prev = a;
      }
    }
  });
});

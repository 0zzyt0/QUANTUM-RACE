/**
 * QR-ALT-V1 (ADR-0016): reserves 2 and 3 from the same draw inputs.
 * Owner decision 2026-12-07: the prize passes winner → reserve 2 → reserve 3.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import vectors from '../fixtures/draw-v1-vectors.json';
import {
  alternatesFromEnvelope,
  buildSnapshot,
  deriveBlock,
  draw,
  drawAlternates,
  sha256,
  type EnvelopeV1,
} from '@quantum-race/giveaway-engine';

const seedBytes = (n: string) => Buffer.from(BigInt(n).toString(16).padStart(64, '0'), 'hex');
const M = 1n << 256n;

function inputsFor(drawId: string, seed: Buffer, weights: ReadonlyArray<number | string>) {
  const snap = buildSnapshot(
    drawId,
    weights.map((w, i) => ({ name: `pilot${i + 1}`, weight: BigInt(w) })),
  );
  return {
    snap,
    inputs: {
      seed,
      chainHash: Buffer.from(vectors.chainHash, 'hex'),
      round: BigInt(vectors.round),
      snapshotHash: snap.hash,
      randomness: Buffer.from(vectors.randomness, 'hex'),
    },
  };
}

describe('QR-ALT-V1 reserves', () => {
  it('continues the counter after the winner, removes picked rows and never repeats anyone', () => {
    for (const v of vectors.vectors) {
      const { snap, inputs } = inputsFor(v.drawId, seedBytes(v.seedInteger), v.weights);
      const w = draw(inputs, snap.rows, snap.total);
      const alts = drawAlternates(
        inputs,
        snap.rows,
        { name: w.winner.name, counter: w.counter },
        2,
      );
      expect(alts.length).toBe(Math.min(2, snap.rows.length - 1));
      const names = [w.winner.name, ...alts.map((a) => a.name)];
      expect(new Set(names).size).toBe(names.length);
      let prev = w.counter;
      let removed = w.winner.weight;
      alts.forEach((a, k) => {
        expect(a.rank).toBe(k + 2);
        expect(a.counter > prev).toBe(true);
        expect(a.remainingTotal).toBe(snap.total - removed);
        // Recompute this pick by hand from the published rule.
        const x = BigInt(`0x${deriveBlock(inputs, a.counter).toString('hex')}`);
        expect(x < M - (M % a.remainingTotal)).toBe(true);
        expect(a.index).toBe(x % a.remainingTotal);
        prev = a.counter;
        removed += a.weight;
      });
    }
  });

  it('returns fewer reserves when fewer participants remain', () => {
    const seed = sha256(Buffer.from('few'));
    for (const [weights, expected] of [
      [[5], 0],
      [[5, 1], 1],
      [[5, 1, 1], 2],
    ] as const) {
      const { snap, inputs } = inputsFor('qr-2026-12-s1', seed, [...weights]);
      const w = draw(inputs, snap.rows, snap.total);
      expect(
        drawAlternates(inputs, snap.rows, { name: w.winner.name, counter: w.counter }, 2),
      ).toHaveLength(expected);
    }
  });

  it('a reserve is chosen with the right conditional probability (weights 3:1:1)', () => {
    // P(pilot1 is reserve 1) = P(w=2)·3/4 + P(w=3)·3/4 = 0.2·0.75·2 = 0.30.
    const N = 20_000;
    let hits = 0;
    for (let i = 0; i < N; i++) {
      const { snap, inputs } = inputsFor('qr-2026-12-s1', sha256(Buffer.from(`s${i}`)), [3, 1, 1]);
      const w = draw(inputs, snap.rows, snap.total);
      const [r1] = drawAlternates(
        inputs,
        snap.rows,
        { name: w.winner.name, counter: w.counter },
        1,
      );
      if (r1!.name === 'pilot1') hits++;
    }
    // Deterministic seeds; 5 standard deviations ≈ 0.016.
    expect(Math.abs(hits / N - 0.3)).toBeLessThan(0.016);
  });

  it('can be recomputed from the published verification file alone', () => {
    const env = JSON.parse(
      readFileSync(new URL('../fixtures/draw-v1-real-demo-envelope.json', import.meta.url), 'utf8'),
    ) as EnvelopeV1;
    const alts = alternatesFromEnvelope(env, 2);
    expect(alts.map((a) => a.rank)).toEqual([2, 3]);
    expect(alts.every((a) => a.name !== env.winnerName)).toBe(true);
    // Stable published vector for the independent verifier (ADR-0016).
    expect(alts.map((a) => [a.name, a.counter.toString(), a.index.toString()])).toMatchSnapshot();
    // A tampered file is rejected before any reserve is computed.
    expect(() => alternatesFromEnvelope({ ...env, winnerName: alts[0]!.name }, 2)).toThrow();
  });
});

import { describe, expect, it } from 'vitest';
import {
  buildSnapshot,
  draw,
  rowForIndex,
  sha256,
  uniformIndex,
  type DrawInputs,
} from '@quantum-race/giveaway-engine';

const chainHash = Buffer.from(
  '52db9ba70e0cc0f6eaf7803dd07447a1f5477735fd3f661792ba94600c84e971',
  'hex',
);

function simulate(label: string, weights: bigint[], trials: number): number[] {
  const snapshot = buildSnapshot(
    `qr-stat-${label}`,
    weights.map((weight, i) => ({
      name: `pilot_${String(i).padStart(4, '0')}`,
      weight,
    })),
  );
  const counts = Array<number>(weights.length).fill(0);
  const input: DrawInputs = {
    seed: Buffer.alloc(32),
    chainHash,
    round: 123456n,
    snapshotHash: snapshot.hash,
    randomness: sha256(`QR-008/randomness/${label}`),
  };
  for (let i = 0; i < trials; i++) {
    // Public, deterministic TEST seeds only. Never use these for a real draw.
    input.seed = sha256(`QR-008/seed/${label}/${i}`);
    const result = draw(input, snapshot.rows, snapshot.total);
    expect(result.index >= 0n && result.index < snapshot.total).toBe(true);
    const winner = Number(result.winner.name.slice(6));
    counts[winner] = counts[winner]! + 1;
  }
  expect(counts.reduce((sum, n) => sum + n, 0)).toBe(trials);
  return counts;
}

function chiSquare(counts: number[], weights: number[]): number {
  const trials = counts.reduce((sum, n) => sum + n, 0);
  const total = weights.reduce((sum, n) => sum + n, 0);
  return counts.reduce((stat, observed, i) => {
    const expected = (trials * weights[i]!) / total;
    // Do not use this approximation for very small expected counts.
    expect(expected).toBeGreaterThanOrEqual(5);
    return stat + (observed - expected) ** 2 / expected;
  }, 0);
}

describe('QR-008 reproducible weighted draw statistics', () => {
  // Golden counts generated independently with Python hashlib, hmac and bisect.
  // Fixed inputs prevent flaky CI. Thresholds are generous diagnostics, not
  // a proof that the cryptographic primitive is secure or the operator is honest.
  it('preserves one-ticket probability at 99:1', () => {
    const counts = simulate('rare-99', [99n, 1n], 100_000);
    expect(counts).toEqual([98_990, 1_010]);
    expect(chiSquare(counts, [99, 1])).toBeLessThan(25);
  }, 60_000);

  it('preserves one-ticket probability at 999:1', () => {
    const counts = simulate('rare-999', [999n, 1n], 200_000);
    expect(counts).toEqual([199_821, 179]);
    expect(chiSquare(counts, [999, 1])).toBeLessThan(25);
  }, 60_000);

  it('matches proportional weights 1:3:6', () => {
    const counts = simulate('weighted', [1n, 3n, 6n], 30_000);
    expect(counts).toEqual([3_017, 9_083, 17_900]);
    expect(chiSquare(counts, [1, 3, 6])).toBeLessThan(30);
  }, 60_000);

  it('treats four equal weights equally', () => {
    const counts = simulate('equal', [1n, 1n, 1n, 1n], 30_000);
    expect(counts).toEqual([7_552, 7_415, 7_509, 7_524]);
    expect(chiSquare(counts, [1, 1, 1, 1])).toBeLessThan(35);
  }, 60_000);

  it('supports a thousand participants with grouped statistical coverage', () => {
    const counts = simulate('fleet', Array<bigint>(1_000).fill(1n), 20_000);
    const groups = Array.from({ length: 10 }, (_, i) =>
      counts.slice(i * 100, i * 100 + 100).reduce((sum, n) => sum + n, 0),
    );
    expect(groups).toEqual([1947, 2043, 1974, 2039, 2008, 2007, 1969, 2001, 2018, 1994]);
    expect(chiSquare(groups, Array<number>(10).fill(100))).toBeLessThan(50);
  }, 60_000);

  it('keeps the largest allowed total exact and the last ticket reachable', () => {
    const half = 4_611_686_018_427_387_903n;
    const counts = simulate('large', [half, half, 1n], 30_000);
    expect(counts).toEqual([15_023, 14_977, 0]);
    const snapshot = buildSnapshot('large-boundary', [
      { name: 'pilot_a', weight: half },
      { name: 'pilot_b', weight: half },
      { name: 'pilot_c', weight: 1n },
    ]);
    expect(snapshot.total).toBe((1n << 63n) - 1n);
    expect(rowForIndex(snapshot.rows, half - 1n).name).toBe('pilot_a');
    expect(rowForIndex(snapshot.rows, half).name).toBe('pilot_b');
    expect(rowForIndex(snapshot.rows, snapshot.total - 1n).name).toBe('pilot_c');
    expect(() => rowForIndex(snapshot.rows, snapshot.total)).toThrow();
    // The tiny last interval cannot be meaningfully sampled in 30,000 draws.
    // Prove it is reachable with an exact boundary block instead.
    const block = Buffer.from((snapshot.total - 1n).toString(16).padStart(64, '0'), 'hex');
    expect(uniformIndex(snapshot.total, () => block).index).toBe(snapshot.total - 1n);
  }, 60_000);

  it('rejects the modulo tail before selecting the next block', () => {
    const seen: bigint[] = [];
    const result = uniformIndex(3n, (counter) => {
      seen.push(counter);
      const block = Buffer.alloc(32, counter === 0n ? 255 : 0);
      if (counter === 1n) block[31] = 2;
      return block;
    });
    expect(seen).toEqual([0n, 1n]);
    expect(result).toEqual({ index: 2n, counter: 1n });
  });
});

/**
 * Weighted selection (ADR-0005 §Draw algorithm): HMAC-SHA256 blocks, rejection
 * sampling over 2^256, cumulative half-open intervals. BigInt only — no floats.
 */
import { createHmac } from 'node:crypto';
import { DomainError } from '@quantum-race/shared';
import { ALGORITHM, U64_MAX } from './constants.js';
import type { SnapshotRow } from './canonical.js';

const M = 1n << 256n;

function u64be(n: bigint): Buffer {
  if (n < 0n || n > U64_MAX) throw new DomainError('OUT_OF_RANGE', 'u64 out of range');
  const b = Buffer.alloc(8);
  b.writeBigUInt64BE(n);
  return b;
}

export interface DrawInputs {
  seed: Buffer; // 32 bytes
  chainHash: Buffer; // 32 bytes
  round: bigint;
  snapshotHash: Buffer; // 32 bytes
  randomness: Buffer; // 32 bytes
}

/** block_c = HMAC-SHA256(key = S, "QR-DRAW-V1" || 0x00 || CHash || U64BE(r) || H || R || U64BE(c)) */
export function deriveBlock(i: DrawInputs, counter: bigint): Buffer {
  for (const [name, buf] of [
    ['seed', i.seed],
    ['chainHash', i.chainHash],
    ['snapshotHash', i.snapshotHash],
    ['randomness', i.randomness],
  ] as const) {
    if (buf.length !== 32) throw new DomainError('INVALID_ARGUMENT', `${name} must be 32 bytes`);
  }
  const msg = Buffer.concat([
    Buffer.from(ALGORITHM, 'ascii'),
    Buffer.from([0]),
    i.chainHash,
    u64be(i.round),
    i.snapshotHash,
    i.randomness,
    u64be(counter),
  ]);
  return createHmac('sha256', i.seed).update(msg).digest();
}

/**
 * Uniform integer in [0, N) by rejection sampling. `blockAt(c)` supplies the 32-byte
 * block for counter c (injectable for boundary tests only).
 */
export function uniformIndex(
  total: bigint,
  blockAt: (counter: bigint) => Buffer,
): { index: bigint; counter: bigint } {
  if (total <= 0n) throw new DomainError('INVALID_ARGUMENT', 'total must be positive');
  const L = M - (M % total);
  for (let c = 0n; c <= U64_MAX; c++) {
    const block = blockAt(c);
    if (block.length !== 32) throw new DomainError('INVALID_ARGUMENT', 'block must be 32 bytes');
    const x = BigInt(`0x${block.toString('hex')}`);
    if (x < L) return { index: x % total, counter: c };
  }
  throw new DomainError('OUT_OF_RANGE', 'counter overflow');
}

/** Winner = first row whose exclusive upper bound is greater than index (intervals [lower, upper)). */
export function rowForIndex(rows: readonly SnapshotRow[], index: bigint): SnapshotRow {
  let upper = 0n;
  for (const r of rows) {
    upper += r.weight;
    if (index < upper) return r;
  }
  throw new DomainError('INVALID_ARGUMENT', 'index outside the ticket range');
}

export interface DrawResult {
  index: bigint;
  counter: bigint;
  winner: SnapshotRow;
  block: Buffer;
}

export function draw(inputs: DrawInputs, rows: readonly SnapshotRow[], total: bigint): DrawResult {
  const { index, counter } = uniformIndex(total, (c) => deriveBlock(inputs, c));
  return { index, counter, winner: rowForIndex(rows, index), block: deriveBlock(inputs, counter) };
}

/** Reserve selection (QR-ALT-V1, ADR-0016) — published label, part of the rules. */
export const ALTERNATES_ALGORITHM = 'QR-ALT-V1';

export interface AlternatePick {
  /** 2 = first reserve, 3 = second reserve. */
  rank: number;
  name: string;
  weight: bigint;
  /** Counter of the accepted block and index inside the REMAINING total. */
  counter: bigint;
  index: bigint;
  remainingTotal: bigint;
}

/**
 * QR-ALT-V1 (ADR-0016): reserves in order, from the SAME draw inputs.
 * The winner is untouched. Then, for each reserve, the already-selected
 * participants are removed (canonical order kept), T = remaining total, and
 * blocks are taken with the counter continuing after the last accepted one
 * (winner's counter + 1, …), with the same rejection rule as the winner
 * (x < 2^256 − (2^256 mod T)) and the same half-open cumulative intervals.
 * Fewer reserves are returned if not enough participants remain.
 */
export function drawAlternates(
  inputs: DrawInputs,
  rows: readonly SnapshotRow[],
  winner: { name: string; counter: bigint },
  count: number,
): AlternatePick[] {
  if (!Number.isSafeInteger(count) || count < 0 || count > 10) {
    throw new DomainError('INVALID_ARGUMENT', 'invalid number of reserves');
  }
  if (!rows.some((r) => r.name === winner.name)) {
    throw new DomainError('INVALID_ARGUMENT', 'winner not in the snapshot');
  }
  const taken = new Set<string>([winner.name]);
  const picks: AlternatePick[] = [];
  let c = winner.counter + 1n;
  for (let k = 0; k < count; k++) {
    const remaining = rows.filter((r) => !taken.has(r.name));
    if (remaining.length === 0) break;
    const total = remaining.reduce((a, r) => a + r.weight, 0n);
    const L = M - (M % total);
    for (;;) {
      if (c > U64_MAX) throw new DomainError('OUT_OF_RANGE', 'counter overflow');
      const x = BigInt(`0x${deriveBlock(inputs, c).toString('hex')}`);
      if (x < L) {
        const index = x % total;
        const row = rowForIndex(remaining, index);
        picks.push({
          rank: k + 2,
          name: row.name,
          weight: row.weight,
          counter: c,
          index,
          remainingTotal: total,
        });
        taken.add(row.name);
        c++;
        break;
      }
      c++;
    }
  }
  return picks;
}

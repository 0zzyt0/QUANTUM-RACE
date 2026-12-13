import { DomainError } from './errors.js';

/**
 * Every QP / ticket amount, balance and total must stay inside the range where
 * JavaScript numbers are exact (|n| ≤ 2^53 − 1). Values outside it are REFUSED,
 * never rounded (QR-024). The database enforces the same bound with triggers.
 */
export const MAX_EXACT_INT = Number.MAX_SAFE_INTEGER;

export function assertExactInt(n: number, name: string): number {
  if (!Number.isSafeInteger(n)) {
    throw new DomainError('OUT_OF_RANGE', `${name} is not an exact integer in ±(2^53−1)`, { name });
  }
  return n;
}

/** Exact sum of integers using BigInt; refuses results outside the exact range. */
export function exactSum(values: Iterable<number | bigint>, name: string): number {
  let acc = 0n;
  for (const v of values) acc += BigInt(v);
  if (acc > BigInt(MAX_EXACT_INT) || acc < -BigInt(MAX_EXACT_INT)) {
    throw new DomainError('OUT_OF_RANGE', `${name} exceeds the exact integer range`, {
      name,
      total: acc.toString(),
    });
  }
  return Number(acc);
}

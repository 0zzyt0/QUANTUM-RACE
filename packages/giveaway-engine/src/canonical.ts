/**
 * Canonical encodings and the eligibility snapshot (ADR-0005 §Types and canonical snapshot).
 */
import { createHash } from 'node:crypto';
import { DomainError } from '@quantum-race/shared';
import { MAX_TOTAL, SNAPSHOT_HEADER } from './constants.js';

export const DRAW_ID_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;
/**
 * Public participant name in snapshots/envelopes (schema v2): printable ASCII
 * identifier without TAB/LF. In production it is always a Twitch login (QR-032).
 */
export const NAME_RE = /^[A-Za-z0-9_][A-Za-z0-9_-]{0,63}$/;
/** Twitch login format (lowercase letters, digits, underscore). */
export const TWITCH_LOGIN_RE = /^[a-z0-9_]{1,25}$/;
const DECIMAL_RE = /^(0|[1-9][0-9]*)$/;
const HEX_RE = /^[0-9a-f]*$/;

export function sha256(data: Uint8Array | string): Buffer {
  return createHash('sha256').update(data).digest();
}

export function assertDrawId(drawId: string): string {
  if (!DRAW_ID_RE.test(drawId))
    throw new DomainError('INVALID_ARGUMENT', `invalid drawId "${drawId}"`);
  return drawId;
}

/** Canonical decimal: ASCII digits, no sign/leading zeros/exponent/whitespace. */
export function parseDecimal(s: string, name: string, allowZero = false): bigint {
  if (typeof s !== 'string' || !DECIMAL_RE.test(s))
    throw new DomainError('INVALID_ARGUMENT', `${name} is not a canonical decimal`);
  const v = BigInt(s);
  if (!allowZero && v === 0n) throw new DomainError('INVALID_ARGUMENT', `${name} must be positive`);
  return v;
}

export function parseHex(s: string, bytes: number, name: string): Buffer {
  if (typeof s !== 'string' || s.length !== bytes * 2 || !HEX_RE.test(s)) {
    throw new DomainError('INVALID_ARGUMENT', `${name} must be ${bytes} bytes of lowercase hex`);
  }
  return Buffer.from(s, 'hex');
}

export interface SnapshotRow {
  name: string;
  weight: bigint;
}

export interface Snapshot {
  drawId: string;
  /** Sorted by ascending ASCII bytes of the name. */
  rows: SnapshotRow[];
  total: bigint;
  bytes: Buffer;
  hash: Buffer;
}

function asciiCompare(a: string, b: string): number {
  return Buffer.compare(Buffer.from(a, 'ascii'), Buffer.from(b, 'ascii'));
}

/**
 * Build the canonical snapshot from UNORDERED source rows. Rejects duplicates,
 * zero/negative weights, malformed names, empty input and totals above 2^63−1.
 */
export function buildSnapshot(
  drawId: string,
  source: ReadonlyArray<{ name: string; weight: bigint | number }>,
): Snapshot {
  assertDrawId(drawId);
  if (source.length === 0) throw new DomainError('INVALID_ARGUMENT', 'empty snapshot');
  const seen = new Set<string>();
  const rows: SnapshotRow[] = [];
  let total = 0n;
  for (const r of source) {
    if (!NAME_RE.test(r.name))
      throw new DomainError('INVALID_ARGUMENT', `invalid name "${r.name}"`);
    if (seen.has(r.name)) throw new DomainError('INVALID_ARGUMENT', `duplicate name ${r.name}`);
    seen.add(r.name);
    if (typeof r.weight === 'number' && !Number.isSafeInteger(r.weight)) {
      throw new DomainError('OUT_OF_RANGE', 'weight is not an exact integer');
    }
    const w = BigInt(r.weight);
    if (w <= 0n) throw new DomainError('INVALID_ARGUMENT', `weight of ${r.name} must be positive`);
    total += w;
    if (total > MAX_TOTAL) throw new DomainError('OUT_OF_RANGE', 'ticket total exceeds 2^63-1');
    rows.push({ name: r.name, weight: w });
  }
  rows.sort((a, b) => asciiCompare(a.name, b.name));
  const text =
    `${SNAPSHOT_HEADER}\n${drawId}\n` +
    rows.map((r) => `${r.name}\t${r.weight.toString()}\n`).join('');
  const bytes = Buffer.from(text, 'utf8');
  return { drawId, rows, total, bytes, hash: sha256(bytes) };
}

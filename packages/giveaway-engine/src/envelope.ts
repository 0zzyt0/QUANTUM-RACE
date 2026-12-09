/**
 * Verification envelope JSON (ADR-0005 §Verification envelope; schema v2 per ADR-0007:
 * participant names are Twitch logins).
 * This module BUILDS the envelope and self-checks it before publication. The
 * independent public verifier (QR-006) is a separate implementation by another agent.
 */
import { DomainError } from '@quantum-race/shared';
import { ALGORITHM, QUICKNET, SCHEMA_VERSION } from './constants.js';
import { buildSnapshot, parseDecimal, parseHex, sha256 } from './canonical.js';
import { draw, drawAlternates, type AlternatePick } from './select.js';

export interface EnvelopeV1 {
  schemaVersion: '2';
  algorithm: 'QR-DRAW-V1';
  drawId: string;
  commitment: string;
  seed: string;
  cutoffUnixMs: string;
  scheduledDrawUnixMs: string;
  snapshotHash: string;
  participants: Array<{ name: string; weight: string }>;
  totalTickets: string;
  beacon: { chainHash: string; round: string; randomness: string; signature: string };
  counter: string;
  index: string;
  winnerName: string;
}

/** Field order is fixed so the published JSON is byte-stable. */
export function serializeEnvelope(e: EnvelopeV1): string {
  const ordered: EnvelopeV1 = {
    schemaVersion: e.schemaVersion,
    algorithm: e.algorithm,
    drawId: e.drawId,
    commitment: e.commitment,
    seed: e.seed,
    cutoffUnixMs: e.cutoffUnixMs,
    scheduledDrawUnixMs: e.scheduledDrawUnixMs,
    snapshotHash: e.snapshotHash,
    participants: e.participants.map((p) => ({ name: p.name, weight: p.weight })),
    totalTickets: e.totalTickets,
    beacon: {
      chainHash: e.beacon.chainHash,
      round: e.beacon.round,
      randomness: e.beacon.randomness,
      signature: e.beacon.signature,
    },
    counter: e.counter,
    index: e.index,
    winnerName: e.winnerName,
  };
  return `${JSON.stringify(ordered, null, 2)}\n`;
}

/**
 * Recompute everything from counter zero and compare (arithmetic only — BLS is
 * checked separately by `verifyBeacon`). Throws on the first inconsistency.
 */
export function selfCheckEnvelope(e: EnvelopeV1): void {
  if (e.schemaVersion !== SCHEMA_VERSION || e.algorithm !== ALGORITHM)
    throw new DomainError('INVALID_ARGUMENT', 'unknown schema/algorithm');
  const seed = parseHex(e.seed, 32, 'seed');
  if (sha256(seed).toString('hex') !== e.commitment)
    throw new DomainError('INTEGRITY_ERROR', 'seed does not match commitment');
  const sorted = [...e.participants].sort((a, b) =>
    Buffer.compare(Buffer.from(a.name, 'ascii'), Buffer.from(b.name, 'ascii')),
  );
  if (sorted.some((p, i) => p.name !== e.participants[i]!.name))
    throw new DomainError('INVALID_ARGUMENT', 'participants not sorted');
  const snap = buildSnapshot(
    e.drawId,
    e.participants.map((p) => ({ name: p.name, weight: parseDecimal(p.weight, 'weight') })),
  );
  if (snap.hash.toString('hex') !== e.snapshotHash)
    throw new DomainError('INTEGRITY_ERROR', 'snapshot hash mismatch');
  if (snap.total.toString() !== e.totalTickets)
    throw new DomainError('INTEGRITY_ERROR', 'total mismatch');
  if (e.beacon.chainHash !== QUICKNET.chainHash)
    throw new DomainError('INTEGRITY_ERROR', 'unexpected chain');
  const randomness = parseHex(e.beacon.randomness, 32, 'randomness');
  if (
    !sha256(parseHex(e.beacon.signature, QUICKNET.signatureBytes, 'signature')).equals(randomness)
  ) {
    throw new DomainError('INTEGRITY_ERROR', 'randomness is not SHA-256(signature)');
  }
  const r = draw(
    {
      seed,
      chainHash: Buffer.from(QUICKNET.chainHash, 'hex'),
      round: parseDecimal(e.beacon.round, 'round'),
      snapshotHash: snap.hash,
      randomness,
    },
    snap.rows,
    snap.total,
  );
  if (
    r.counter.toString() !== e.counter ||
    r.index.toString() !== e.index ||
    r.winner.name !== e.winnerName
  ) {
    throw new DomainError('INTEGRITY_ERROR', 'counter/index/winner mismatch');
  }
}

/**
 * Reserves of a finalized draw (QR-ALT-V1, ADR-0016), recomputed from the
 * published verification file alone — anyone can do the same. The envelope is
 * fully self-checked first (the winner must reproduce).
 */
export function alternatesFromEnvelope(e: EnvelopeV1, count: number): AlternatePick[] {
  selfCheckEnvelope(e);
  const snap = buildSnapshot(
    e.drawId,
    e.participants.map((p) => ({ name: p.name, weight: parseDecimal(p.weight, 'weight') })),
  );
  return drawAlternates(
    {
      seed: parseHex(e.seed, 32, 'seed'),
      chainHash: Buffer.from(QUICKNET.chainHash, 'hex'),
      round: parseDecimal(e.beacon.round, 'round'),
      snapshotHash: snap.hash,
      randomness: parseHex(e.beacon.randomness, 32, 'randomness'),
    },
    snap.rows,
    { name: e.winnerName, counter: parseDecimal(e.counter, 'counter', true) },
    count,
  );
}

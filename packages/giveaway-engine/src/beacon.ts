/**
 * drand quicknet beacon: round rule and BLS signature verification (ADR-0005 §Beacon).
 */
import { bls12_381 } from '@noble/curves/bls12-381.js';
import { DomainError } from '@quantum-race/shared';
import { MIN_CUTOFF_TO_BEACON_MS, QUICKNET, QUICKNET_RELAYS, U64_MAX } from './constants.js';
import { parseHex, sha256 } from './canonical.js';

const G = BigInt(QUICKNET.genesisUnixMs);
const P = BigInt(QUICKNET.periodMs);

/** Release time (Unix ms) of round r; round 1 is at genesis. */
export function roundReleaseUnixMs(round: bigint): bigint {
  if (round < 1n || round > U64_MAX) throw new DomainError('OUT_OF_RANGE', 'round out of range');
  return G + (round - 1n) * P;
}

/** First round released STRICTLY after t: floor((t − G)/3000) + 2. */
export function firstRoundAfter(tUnixMs: bigint): bigint {
  if (tUnixMs < G) throw new DomainError('OUT_OF_RANGE', 'time before quicknet genesis');
  const r = (tUnixMs - G) / P + 2n;
  if (r > U64_MAX) throw new DomainError('OUT_OF_RANGE', 'round out of range');
  return r;
}

/** Target round fixed at precommit: t = max(cutoff + 120 s, scheduled draw). */
export function targetRound(cutoffUnixMs: number, scheduledDrawUnixMs: number): bigint {
  const t = BigInt(Math.max(cutoffUnixMs + MIN_CUTOFF_TO_BEACON_MS, scheduledDrawUnixMs));
  return firstRoundAfter(t);
}

export interface BeaconProof {
  chainHash: string;
  round: string;
  randomness: string;
  signature: string;
}

const verifiedTag: unique symbol = Symbol('verified-beacon');

/** A beacon whose BLS signature, round, chain and randomness have ALL been checked. */
export interface VerifiedBeacon {
  readonly [verifiedTag]: true;
  readonly chainHash: Buffer;
  readonly round: bigint;
  readonly randomness: Buffer;
  readonly signature: Buffer;
  readonly proof: BeaconProof;
}

function roundMessage(round: bigint): Buffer {
  const b = Buffer.alloc(8);
  b.writeBigUInt64BE(round);
  return sha256(b);
}

/**
 * Verify a quicknet beacon against the PINNED chain. Throws on any failure.
 * Never trusts the relay's `randomness`: it must equal SHA-256(signature).
 */
export function verifyBeacon(proof: BeaconProof, expectedRound: bigint): VerifiedBeacon {
  if (proof.chainHash !== QUICKNET.chainHash)
    throw new DomainError('INTEGRITY_ERROR', 'beacon from an unexpected chain');
  if (proof.round !== expectedRound.toString())
    throw new DomainError('INTEGRITY_ERROR', 'beacon round differs from the committed round');
  const signature = parseHex(proof.signature, QUICKNET.signatureBytes, 'signature');
  const randomness = parseHex(proof.randomness, 32, 'randomness');
  if (!sha256(signature).equals(randomness))
    throw new DomainError('INTEGRITY_ERROR', 'randomness is not SHA-256(signature)');
  let ok: boolean;
  try {
    const sigs = bls12_381.shortSignatures;
    ok = sigs.verify(
      signature,
      sigs.hash(roundMessage(expectedRound), QUICKNET.dst),
      Buffer.from(QUICKNET.publicKey, 'hex'),
    );
  } catch {
    ok = false;
  }
  if (!ok) throw new DomainError('INTEGRITY_ERROR', 'invalid BLS signature for this round');
  return {
    [verifiedTag]: true,
    chainHash: Buffer.from(QUICKNET.chainHash, 'hex'),
    round: expectedRound,
    randomness,
    signature,
    proof: { ...proof },
  };
}

export type FetchLike = (
  url: string,
  init?: { signal?: AbortSignal },
) => Promise<{ ok: boolean; json(): Promise<unknown> }>;

/**
 * Fetch the SAME round from independent relays and return the first one that verifies.
 * Never falls back to another round (ADR failure policy). Throws if none verifies.
 */
export async function fetchVerifiedBeacon(
  round: bigint,
  fetchImpl: FetchLike = fetch as unknown as FetchLike,
): Promise<VerifiedBeacon> {
  const errors: string[] = [];
  for (const relay of QUICKNET_RELAYS) {
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 10_000);
      const res = await fetchImpl(`${relay}/${QUICKNET.chainHash}/public/${round.toString()}`, {
        signal: ctrl.signal,
      });
      clearTimeout(timer);
      if (!res.ok) throw new Error('HTTP error');
      const j = (await res.json()) as {
        round?: unknown;
        randomness?: unknown;
        signature?: unknown;
      };
      return verifyBeacon(
        {
          chainHash: QUICKNET.chainHash,
          round: String(j.round),
          randomness: String(j.randomness),
          signature: String(j.signature),
        },
        round,
      );
    } catch (e) {
      errors.push(`${relay}: ${e instanceof Error ? e.message : 'failed'}`);
    }
  }
  throw new DomainError('NOT_FOUND', 'no relay returned a valid beacon for the committed round', {
    errors,
  });
}

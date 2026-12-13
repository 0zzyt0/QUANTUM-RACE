import { createHash } from 'node:crypto';
import type { EnvelopeV1 } from './envelope.js';

export const CINEMATIC_SEED_DOMAIN = 'QR-CINEMA-V1';

/**
 * Seed for the race ANIMATION of an official draw (ADR-0008).
 *
 *   seed = first 4 bytes, big-endian, of
 *          SHA-256( "QR-CINEMA-V1" ‖ 0x00 ‖ drawId ‖ 0x00 ‖ beacon.randomness )
 *
 * It is derived only after the draw is finalized, only from published data, so
 * anyone can rebuild the same race and nobody can pick a "nicer" animation.
 * The animation never influences the result: the winner is already fixed.
 */
export function cinematicSeed(drawId: string, beaconRandomnessHex: string): number {
  if (!/^[0-9a-f]{64}$/.test(beaconRandomnessHex)) {
    throw new Error('beacon randomness must be 64 lowercase hex characters');
  }
  const digest = createHash('sha256')
    .update(CINEMATIC_SEED_DOMAIN, 'utf8')
    .update(Buffer.from([0]))
    .update(drawId, 'utf8')
    .update(Buffer.from([0]))
    .update(beaconRandomnessHex, 'utf8')
    .digest();
  return digest.readUInt32BE(0);
}

export function cinematicSeedForEnvelope(envelope: EnvelopeV1): number {
  return cinematicSeed(envelope.drawId, envelope.beacon.randomness);
}

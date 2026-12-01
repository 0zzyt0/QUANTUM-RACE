import { createHash } from 'node:crypto';

const PREFIXES = [
  'NOVA',
  'ORION',
  'VEGA',
  'LYRA',
  'RIGEL',
  'ALTAIR',
  'SIRIUS',
  'POLARIS',
  'ANTARES',
  'DENEB',
  'CASTOR',
  'PERSEUS',
  'HYDRA',
  'PHOENIX',
  'CYGNUS',
  'DRACO',
] as const;

/**
 * Stable public pilot alias derived from the Twitch user id and a per-install salt.
 * Used in public verification files instead of usernames (owner decision: aliases).
 * The salt prevents anyone from recomputing aliases from public Twitch ids.
 */
export function pilotAlias(twitchUserId: string, salt: string): string {
  const h = createHash('sha256').update(`${salt}:${twitchUserId}`).digest();
  const prefix = PREFIXES[h[0]! % PREFIXES.length]!;
  const num = h.readUInt16BE(1) % 10000;
  return `${prefix}-${String(num).padStart(4, '0')}`;
}

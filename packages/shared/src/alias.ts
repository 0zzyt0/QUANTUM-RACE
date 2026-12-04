import { createHmac } from 'node:crypto';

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

/** Crockford base32 (no I, L, O, U): easy to read aloud on stream. */
const B32 = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';

/**
 * Candidate public pilot alias, e.g. `ORION-7K3F9Q`. Derived with HMAC-SHA256 from a
 * per-install secret salt, so nobody can recompute aliases from public Twitch ids.
 *
 * Space: 16 prefixes × 32^6 ≈ 1.7·10^10. Uniqueness is NOT assumed: the caller must
 * check the database and retry with `attempt + 1` on collision (QR-023); the DB has
 * a UNIQUE index and an immutability trigger as the final guard.
 * Format matches ADR-0005 aliases: [A-Z0-9][A-Z0-9-]{0,63}.
 */
export function pilotAlias(twitchUserId: string, salt: string, attempt = 0): string {
  if (!Number.isSafeInteger(attempt) || attempt < 0) throw new RangeError('invalid attempt');
  const h = createHmac('sha256', salt).update(`alias:v2:${twitchUserId}:${attempt}`).digest();
  const prefix = PREFIXES[h[0]! % PREFIXES.length]!;
  let body = '';
  for (let i = 1; i <= 6; i++) body += B32[h[i]! % 32];
  return `${prefix}-${body}`;
}

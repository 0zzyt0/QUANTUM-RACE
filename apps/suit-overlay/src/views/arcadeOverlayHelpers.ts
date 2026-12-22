import type { MaskedSlotCell } from '@quantum-race/suit-renderers/minigame-models';

export interface AsteroidSilhouetteSpec {
  slot: number;
  polygon: string;
  cracks: string;
  veins: readonly string[];
}

/**
 * Six distinct deterministic faceted asteroid silhouettes for Minería Loca (`#1..#6`).
 * Pure presentation geometry — never encodes hidden asteroid content before reveal.
 */
export const ASTEROID_SILHOUETTES: readonly AsteroidSilhouetteSpec[] = [
  {
    slot: 1,
    polygon: '18,46 10,28 26,10 58,8 84,22 86,44 64,58 32,56',
    cracks: 'M30 30 L44 22 M54 28 L68 38 M38 42 L52 44',
    veins: ['36,24 48,18 54,30 42,36', '56,34 68,28 70,40 58,44'],
  },
  {
    slot: 2,
    polygon: '14,40 18,18 40,8 70,12 88,30 78,52 50,58 22,52',
    cracks: 'M28 24 L48 28 M50 38 L66 30 M32 44 L44 46',
    veins: ['30,22 44,16 50,28 36,34', '54,30 68,26 72,38 58,44'],
  },
  {
    slot: 3,
    polygon: '12,34 24,12 52,6 78,16 88,38 72,56 40,56 16,48',
    cracks: 'M34 22 L54 26 M42 38 L62 44 M26 36 L36 32',
    veins: ['34,20 48,16 52,28 38,32', '52,32 66,28 68,42 54,44'],
  },
  {
    slot: 4,
    polygon: '20,50 10,32 20,14 48,8 76,14 86,34 74,54 44,58',
    cracks: 'M26 30 L42 20 M48 32 L68 34 M36 44 L54 48',
    veins: ['32,26 46,18 52,30 38,36', '54,30 66,24 70,38 56,42'],
  },
  {
    slot: 5,
    polygon: '16,44 12,24 34,10 64,10 86,26 82,48 56,58 28,54',
    cracks: 'M32 26 L50 22 M46 36 L64 42 M28 40 L40 44',
    veins: ['36,22 50,18 54,30 40,34', '54,32 68,30 68,42 54,44'],
  },
  {
    slot: 6,
    polygon: '14,38 22,14 46,8 74,14 88,34 76,54 48,58 20,50',
    cracks: 'M30 28 L46 24 M52 34 L70 36 M34 44 L50 46',
    veins: ['34,24 48,18 52,30 38,34', '52,34 66,28 70,40 56,44'],
  },
] as const;

export function getAsteroidSilhouette(slot: number): AsteroidSilhouetteSpec {
  const idx = Math.max(0, Math.min(ASTEROID_SILHOUETTES.length - 1, Math.floor(slot) - 1));
  return ASTEROID_SILHOUETTES[idx] ?? ASTEROID_SILHOUETTES[0]!;
}

export type InstabilityTone = 'safe' | 'warn' | 'critical';

/** Maps instability percentage (`0..100`) to a clear visual threshold tone. */
export function getInstabilityTone(instabilityPct: number): InstabilityTone {
  const clamped = Math.max(0, Math.min(100, Number(instabilityPct) || 0));
  if (clamped >= 75) return 'critical';
  if (clamped >= 40) return 'warn';
  return 'safe';
}

export interface DataHackProgressSummary {
  revealed: number;
  totalLetters: number;
  pct: number;
}

/** Computes visible decryption progress strictly from already-sanitized public cells. */
export function computeDataHackProgress(cells: readonly MaskedSlotCell[]): DataHackProgressSummary {
  let revealed = 0;
  let totalLetters = 0;
  for (const cell of cells) {
    if (cell.kind === 'letter') {
      revealed += 1;
      totalLetters += 1;
    } else if (cell.kind === 'blank') {
      totalLetters += 1;
    }
  }
  const pct = totalLetters > 0 ? Math.round((revealed / totalLetters) * 100) : 0;
  return { revealed, totalLetters, pct };
}

export type BannerUrgency = 'normal' | 'soon' | 'final';

/** Classifies remaining giveaway banner countdown into visual urgency tiers. */
export function computeBannerUrgency(remainingMs: number | null): BannerUrgency {
  if (remainingMs === null || remainingMs <= 0) return 'normal';
  if (remainingMs <= 120_000) return 'final';
  if (remainingMs <= 900_000) return 'soon';
  return 'normal';
}

/** Computes displayable average tickets/entries per participant (`null` when 0 or public 1:1). */
export function computeGiveawayAvgWeight(
  participantCount: number,
  totalWeight: number,
  isPublic: boolean,
): string | null {
  if (isPublic || participantCount <= 0 || totalWeight <= 0) return null;
  const avg = totalWeight / participantCount;
  return avg.toFixed(1);
}

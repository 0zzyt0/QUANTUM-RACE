/**
 * QR-056 — Ship Hangar catalog (owner 2026-12-09: own ship catalog, viewers
 * choose with !nave). Original designs made for this project — not copies of
 * any game ship. Purely cosmetic: a ship never changes a balance, a ticket or
 * a chance. Shown in the QUIZ! source and in the 3D race.
 */
export const SHIP_IDS = [
  'falcon',
  'lance',
  'manta',
  'hammer',
  'wasp',
  'raven',
  'trident',
  'mule',
] as const;
export type ShipId = (typeof SHIP_IDS)[number];

/** The ship of a pilot who never chose one. */
export const DEFAULT_SHIP: ShipId = 'falcon';

export interface ShipInfo {
  id: ShipId;
  /** Chat names a viewer can type (lower case ASCII, ES first). */
  aliases: readonly string[];
}

export const SHIPS: readonly ShipInfo[] = [
  { id: 'falcon', aliases: ['halcon', 'falcon'] },
  { id: 'lance', aliases: ['lanza', 'lance'] },
  { id: 'manta', aliases: ['manta'] },
  { id: 'hammer', aliases: ['martillo', 'hammer'] },
  { id: 'wasp', aliases: ['avispa', 'wasp'] },
  { id: 'raven', aliases: ['cuervo', 'raven'] },
  { id: 'trident', aliases: ['tridente', 'trident'] },
  { id: 'mule', aliases: ['mulo', 'mule'] },
];

export const isShipId = (v: unknown): v is ShipId =>
  typeof v === 'string' && (SHIP_IDS as readonly string[]).includes(v);

/** Strip accents and case: «Halcón» → «halcon». */
export function normalizeShipName(text: string): string {
  return text.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
}

/** The ship a chat word names (alias or id), or null. */
export function shipFromName(text: string): ShipId | null {
  const n = normalizeShipName(text);
  if (!/^[a-z0-9_-]{1,20}$/.test(n)) return null;
  return SHIPS.find((s) => s.id === n || s.aliases.includes(n))?.id ?? null;
}

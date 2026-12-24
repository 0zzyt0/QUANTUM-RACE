/**
 * SQP-011 — SUIT original 10-ship catalog (ADR-0023 §12, owner decision 2026-12-14).
 * Retains the 8 original v1 models and adds Cometa and Espectro.
 * 100% original cosmetic artwork — ships never affect balances, tickets or outcomes.
 */

export const SUIT_SHIP_IDS = [
  'falcon',
  'lance',
  'manta',
  'hammer',
  'wasp',
  'raven',
  'trident',
  'mule',
  'comet',
  'specter',
  'kestrel',
  'bison',
  'scarab',
  'albatross',
  'dragon',
  'seraph',
  'cipher',
  'umbra',
  'bastion',
  'pulsar',
] as const;

export type SuitShipId = (typeof SUIT_SHIP_IDS)[number];

export const DEFAULT_SUIT_SHIP: SuitShipId = 'falcon';

export interface SuitShipPalette {
  /** Primary accent stripe / wing trim. */
  accent: string;
  /** Shaded accent tone for 2.5D underside depth. */
  accentDark: string;
  /** Specular highlight accent. */
  accentLight: string;
  /** Engine plasma glow color. */
  engine: string;
}

export interface SuitShipSpec {
  id: SuitShipId;
  /** Localized display names (ES default, EN available). */
  name: { es: string; en: string };
  /** Short cosmetic class tag shown in Hangar & telemetry cards. */
  role: { es: string; en: string };
  /** Primary chat command name (ES, lowercase ASCII) for `!nave <cmd>`. */
  chatCommand: string;
  /** Accepted lowercase ASCII aliases (accent-stripped). */
  aliases: readonly string[];
  palette: SuitShipPalette;
}

export const SUIT_SHIPS: readonly SuitShipSpec[] = [
  {
    id: 'falcon',
    name: { es: 'Halcón', en: 'Falcon' },
    role: { es: 'Interceptor ligero', en: 'Light Interceptor' },
    chatCommand: 'halcon',
    aliases: ['halcon', 'falcon'],
    palette: {
      accent: '#00d9ff',
      accentDark: '#006f99',
      accentLight: '#8cf4ff',
      engine: '#38f2ff',
    },
  },
  {
    id: 'lance',
    name: { es: 'Lanza', en: 'Lance' },
    role: { es: 'Corredor de aguja', en: 'Needle Racer' },
    chatCommand: 'lanza',
    aliases: ['lanza', 'lance'],
    palette: {
      accent: '#38bdf8',
      accentDark: '#0369a1',
      accentLight: '#bae6fd',
      engine: '#7dd3fc',
    },
  },
  {
    id: 'manta',
    name: { es: 'Manta', en: 'Manta' },
    role: { es: 'Crucero ala delta', en: 'Crescent Cruiser' },
    chatCommand: 'manta',
    aliases: ['manta'],
    palette: {
      accent: '#9568ff',
      accentDark: '#5b21b6',
      accentLight: '#d8b4fe',
      engine: '#c084fc',
    },
  },
  {
    id: 'hammer',
    name: { es: 'Martillo', en: 'Hammer' },
    role: { es: 'Vanguardia blindada', en: 'Armored Vanguard' },
    chatCommand: 'martillo',
    aliases: ['martillo', 'hammer'],
    palette: {
      accent: '#ffb020',
      accentDark: '#b45309',
      accentLight: '#fde68a',
      engine: '#fbbf24',
    },
  },
  {
    id: 'wasp',
    name: { es: 'Avispa', en: 'Wasp' },
    role: { es: 'Caza dardo', en: 'Agile Dart' },
    chatCommand: 'avispa',
    aliases: ['avispa', 'wasp'],
    palette: {
      accent: '#a3e635',
      accentDark: '#4d7c0f',
      accentLight: '#ecfccb',
      engine: '#bef264',
    },
  },
  {
    id: 'raven',
    name: { es: 'Cuervo', en: 'Raven' },
    role: { es: 'Interceptor furtivo', en: 'Stealth Interceptor' },
    chatCommand: 'cuervo',
    aliases: ['cuervo', 'raven'],
    palette: {
      accent: '#ff3b5c',
      accentDark: '#9f1239',
      accentLight: '#fda4af',
      engine: '#fb7185',
    },
  },
  {
    id: 'trident',
    name: { es: 'Tridente', en: 'Trident' },
    role: { es: 'Asalto de plasma', en: 'Plasma Striker' },
    chatCommand: 'tridente',
    aliases: ['tridente', 'trident'],
    palette: {
      accent: '#00e5a0',
      accentDark: '#047857',
      accentLight: '#a7f3d0',
      engine: '#34d399',
    },
  },
  {
    id: 'mule',
    name: { es: 'Mulo', en: 'Mule' },
    role: { es: 'Carguero industrial', en: 'Industrial Hauler' },
    chatCommand: 'mulo',
    aliases: ['mulo', 'mule'],
    palette: {
      accent: '#fb923c',
      accentDark: '#c2410c',
      accentLight: '#fed7aa',
      engine: '#fdba74',
    },
  },
  {
    id: 'comet',
    name: { es: 'Cometa', en: 'Comet' },
    role: { es: 'Mensajero solar', en: 'Solar Courier' },
    chatCommand: 'cometa',
    aliases: ['cometa', 'comet'],
    palette: {
      accent: '#22d3ee',
      accentDark: '#0e7490',
      accentLight: '#fde047',
      engine: '#67e8f9',
    },
  },
  {
    id: 'specter',
    name: { es: 'Espectro', en: 'Specter' },
    role: { es: 'Fantasma de fase', en: 'Phase Phantom' },
    chatCommand: 'espectro',
    aliases: ['espectro', 'specter', 'spectre'],
    palette: {
      accent: '#c084fc',
      accentDark: '#6b21a8',
      accentLight: '#67e8f9',
      engine: '#22d3ee',
    },
  },
  {
    id: 'kestrel',
    name: { es: 'Cernícalo', en: 'Kestrel' },
    role: { es: 'Caza de escolta', en: 'Escort Fighter' },
    chatCommand: 'cernicalo',
    aliases: ['cernicalo', 'kestrel'],
    palette: {
      accent: '#38bdf8',
      accentDark: '#0369a1',
      accentLight: '#e0f2fe',
      engine: '#38f2ff',
    },
  },
  {
    id: 'bison',
    name: { es: 'Bisonte', en: 'Bison' },
    role: { es: 'Minero de Quantanium', en: 'Quantanium Miner' },
    chatCommand: 'bisonte',
    aliases: ['bisonte', 'bison'],
    palette: {
      accent: '#facc15',
      accentDark: '#a16207',
      accentLight: '#fef08a',
      engine: '#fb923c',
    },
  },
  {
    id: 'scarab',
    name: { es: 'Escarabajo', en: 'Scarab' },
    role: { es: 'Salvamento orbital', en: 'Orbital Salvager' },
    chatCommand: 'escarabajo',
    aliases: ['escarabajo', 'scarab'],
    palette: {
      accent: '#f97316',
      accentDark: '#9a3412',
      accentLight: '#fed7aa',
      engine: '#fbbf24',
    },
  },
  {
    id: 'albatross',
    name: { es: 'Albatros', en: 'Albatross' },
    role: { es: 'Explorador cuántico', en: 'Quantum Explorer' },
    chatCommand: 'albatros',
    aliases: ['albatros', 'albatross'],
    palette: {
      accent: '#60a5fa',
      accentDark: '#1d4ed8',
      accentLight: '#dbeafe',
      engine: '#93c5fd',
    },
  },
  {
    id: 'dragon',
    name: { es: 'Dragón', en: 'Dragon' },
    role: { es: 'Asaltante asimétrico', en: 'Asymmetric Raider' },
    chatCommand: 'dragon',
    aliases: ['dragon'],
    palette: {
      accent: '#ef4444',
      accentDark: '#991b1b',
      accentLight: '#fecaca',
      engine: '#f87171',
    },
  },
  {
    id: 'seraph',
    name: { es: 'Serafín', en: 'Seraph' },
    role: { es: 'Rescate médico', en: 'Medical Rescue' },
    chatCommand: 'serafin',
    aliases: ['serafin', 'seraph'],
    palette: {
      accent: '#f43f5e',
      accentDark: '#be123c',
      accentLight: '#ffffff',
      engine: '#fda4af',
    },
  },
  {
    id: 'cipher',
    name: { es: 'Cifra', en: 'Cipher' },
    role: { es: 'Corredor de datos', en: 'Data Runner' },
    chatCommand: 'cifra',
    aliases: ['cifra', 'cipher'],
    palette: {
      accent: '#06b6d4',
      accentDark: '#155e75',
      accentLight: '#cffafe',
      engine: '#22d3ee',
    },
  },
  {
    id: 'umbra',
    name: { es: 'Umbra', en: 'Umbra' },
    role: { es: 'Bombardero furtivo', en: 'Stealth Bomber' },
    chatCommand: 'umbra',
    aliases: ['umbra'],
    palette: {
      accent: '#8b5cf6',
      accentDark: '#4c1d95',
      accentLight: '#ddd6fe',
      engine: '#a78bfa',
    },
  },
  {
    id: 'bastion',
    name: { es: 'Bastión', en: 'Bastion' },
    role: { es: 'Corbeta de flota', en: 'Fleet Corvette' },
    chatCommand: 'bastion',
    aliases: ['bastion'],
    palette: {
      accent: '#64748b',
      accentDark: '#334155',
      accentLight: '#e2e8f0',
      engine: '#38bdf8',
    },
  },
  {
    id: 'pulsar',
    name: { es: 'Púlsar', en: 'Pulsar' },
    role: { es: 'Prototipo de carreras', en: 'Quantum Racer' },
    chatCommand: 'pulsar',
    aliases: ['pulsar'],
    palette: {
      accent: '#ec4899',
      accentDark: '#9d174d',
      accentLight: '#fbcfe8',
      engine: '#f472b6',
    },
  },
];

const SHIP_BY_ID: Record<SuitShipId, SuitShipSpec> = Object.fromEntries(
  SUIT_SHIPS.map((s) => [s.id, s]),
) as Record<SuitShipId, SuitShipSpec>;

export function isSuitShipId(value: unknown): value is SuitShipId {
  return typeof value === 'string' && value in SHIP_BY_ID;
}

export function getSuitShip(id: SuitShipId): SuitShipSpec {
  return SHIP_BY_ID[id];
}

/** Strip accents and lowercase: "Halcón" -> "halcon". */
export function normalizeSuitShipName(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

/** Resolve any localized ship name or alias to its canonical SuitShipId, or null. */
export function suitShipFromName(text: string): SuitShipId | null {
  const n = normalizeSuitShipName(text);
  if (!/^[a-z0-9_-]{1,20}$/.test(n)) return null;
  return SUIT_SHIPS.find((s) => s.id === n || s.aliases.includes(n))?.id ?? null;
}

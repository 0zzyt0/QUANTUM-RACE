import type { AlertEventItem, AlertKind } from '../protocol';

export interface StarCitizenAlertTheme {
  kind: AlertKind;
  telemetryCode: string;
  sectorTag: string;
  primaryHex: string;
  secondaryHex: string;
  glowRgb: string;
  defaultDurationMs: number;
}

export interface AlertQuantumParticle {
  id: number;
  angleDeg: number;
  distancePx: number;
  lengthPx: number;
  thicknessPx: number;
  delayMs: number;
  useSecondary: boolean;
}

export const ALERT_EXIT_ANIM_MS = 520;

export const STAR_CITIZEN_ALERT_THEMES: Readonly<Record<AlertKind, StarCitizenAlertTheme>> = {
  follow: {
    kind: 'follow',
    telemetryCode: 'COMMS://UEE-ENLIST',
    sectorTag: 'STANTON-01',
    primaryHex: '#00e0ff',
    secondaryHex: '#38bdf8',
    glowRgb: '0 224 255',
    defaultDurationMs: 6000,
  },
  sub: {
    kind: 'sub',
    telemetryCode: 'FLEET://COMMISSION',
    sectorTag: 'AEGIS-WING',
    primaryHex: '#fbbf24',
    secondaryHex: '#38bdf8',
    glowRgb: '251 191 36',
    defaultDurationMs: 6500,
  },
  resub: {
    kind: 'resub',
    telemetryCode: 'FLEET://VETERAN-LOG',
    sectorTag: 'UEE-HONOR',
    primaryHex: '#34d399',
    secondaryHex: '#fde047',
    glowRgb: '52 211 153',
    defaultDurationMs: 6500,
  },
  gift_sub: {
    kind: 'gift_sub',
    telemetryCode: 'FLEET://SQUADRON-DROP',
    sectorTag: 'ORISON-DROP',
    primaryHex: '#c084fc',
    secondaryHex: '#fbbf24',
    glowRgb: '192 132 252',
    defaultDurationMs: 7000,
  },
  bits: {
    kind: 'bits',
    telemetryCode: 'POWER://QUANTUM-SURGE',
    sectorTag: 'PYRO-CORE',
    primaryHex: '#fb7185',
    secondaryHex: '#22d3ee',
    glowRgb: '251 113 133',
    defaultDurationMs: 6500,
  },
  raid: {
    kind: 'raid',
    telemetryCode: 'ALERT://JUMP-POINT-RAID',
    sectorTag: 'JUMP-GATE',
    primaryHex: '#ff7849',
    secondaryHex: '#fde047',
    glowRgb: '255 120 73',
    defaultDurationMs: 7500,
  },
};

export function getStarCitizenAlertTheme(kind: AlertKind): StarCitizenAlertTheme {
  return STAR_CITIZEN_ALERT_THEMES[kind];
}

export function resolveAlertDurationMs(kind: AlertKind, requestedMs?: number): number {
  const base = requestedMs ?? STAR_CITIZEN_ALERT_THEMES[kind].defaultDurationMs;
  return Math.max(2500, Math.min(12_000, Math.floor(base)));
}

function hashSeed(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0 || 0x9e3779b9;
}

function mulberry32(seed: number): () => number {
  let state = Math.floor(seed) >>> 0 || 0x9e3779b9;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Deterministic burst of Star Citizen Quantum Travel star-streaks & sparks. */
export function buildAlertQuantumParticles(
  seedText: string,
  count = 20,
): readonly AlertQuantumParticle[] {
  const rng = mulberry32(hashSeed(`alert-fx:${seedText}`));
  const out: AlertQuantumParticle[] = [];
  for (let i = 0; i < count; i++) {
    out.push({
      id: i,
      angleDeg: (i / count) * 360 + (rng() - 0.5) * 16,
      distancePx: 120 + Math.round(rng() * 140),
      lengthPx: 14 + Math.round(rng() * 24),
      thicknessPx: 2 + Math.round(rng() * 2),
      delayMs: Math.round(rng() * 180),
      useSecondary: i % 3 === 0,
    });
  }
  return out;
}

/** Full 6-event Star Citizen demo showcase for `/overlay/alerts?demo=1`. */
export const DEMO_ALERT_SHOWCASE: readonly AlertEventItem[] = [
  {
    id: 'demo-sc-follow',
    kind: 'follow',
    displayName: 'Pilot_Nova',
    durationMs: 4800,
  },
  {
    id: 'demo-sc-sub',
    kind: 'sub',
    displayName: 'Cmdr_Valkyrie',
    tier: 1,
    qcAwarded: 500,
    durationMs: 5000,
  },
  {
    id: 'demo-sc-resub',
    kind: 'resub',
    displayName: 'StantonWolf',
    tier: 2,
    months: 12,
    qcAwarded: 900,
    message: 'Nos vemos en Pyro, comandante!',
    durationMs: 5200,
  },
  {
    id: 'demo-sc-gift',
    kind: 'gift_sub',
    displayName: 'CmdrVega',
    amount: 5,
    qcAwarded: 1200,
    durationMs: 5400,
  },
  {
    id: 'demo-sc-bits',
    kind: 'bits',
    displayName: 'QuantumFox',
    amount: 1000,
    qcAwarded: 400,
    message: 'Energía cuántica al máximo!',
    durationMs: 5000,
  },
  {
    id: 'demo-sc-raid',
    kind: 'raid',
    displayName: 'EscuadronUEE',
    amount: 85,
    durationMs: 5600,
  },
] as const;

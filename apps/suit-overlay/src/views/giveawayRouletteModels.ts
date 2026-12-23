export interface GiveawayRouletteEntrant {
  displayName: string;
  weight: number;
}

export interface GiveawayRouletteSlice {
  id: string;
  label: string;
  weight: number;
  startAngleDeg: number;
  endAngleDeg: number;
  midAngleDeg: number;
  color: string;
  accent: string;
  isWinner: boolean;
}

export interface RouletteSpinSample {
  rotationDeg: number;
  pointerAngleDeg: number;
  activeSliceIndex: number;
  speedNorm: number;
  isLocked: boolean;
  celebrationT: number;
}

export interface RouletteConfettiParticle {
  id: number;
  angleDeg: number;
  distancePx: number;
  sizePx: number;
  color: string;
  delayMs: number;
}

export const ROULETTE_SPIN_DURATION_MS = 6200;

const SLICE_PALETTE: ReadonlyArray<{ color: string; accent: string }> = [
  { color: '#0d2645', accent: '#38bdf8' },
  { color: '#1b1a44', accent: '#a78bfa' },
  { color: '#0c3335', accent: '#34d399' },
  { color: '#331d14', accent: '#fbbf24' },
  { color: '#381327', accent: '#fb7185' },
  { color: '#102d4c', accent: '#22d3ee' },
  { color: '#261a42', accent: '#c084fc' },
  { color: '#14322d', accent: '#2dd4bf' },
];

/** Deterministic FNV-1a 32-bit hash for repeatable visual layout seeding. */
export function hashRouletteSeed(text: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0 || 0x9e3779b9;
}

/** Deterministic Mulberry32 PRNG (seeded, fully repeatable). */
export function createRouletteRng(seed: number): () => number {
  let state = Math.floor(seed) >>> 0 || 0x9e3779b9;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function truncateLabel(name: string, maxLen = 16): string {
  const clean = name.trim();
  if (clean.length <= maxLen) return clean;
  return `${clean.slice(0, maxLen - 1)}…`;
}

export interface BuildRouletteSlicesInput {
  winnerDisplayName: string;
  winnerWeight?: number | null;
  entrants?: ReadonlyArray<GiveawayRouletteEntrant> | null;
  participantCount: number;
  isPublic: boolean;
  seedText: string;
  lang: 'es' | 'en';
}

/**
 * Builds deterministic, readable roulette wheel slices guaranteed to include the
 * authoritative Rust `winnerDisplayName`. Never chooses a winner: purely lays out
 * public display names (or anonymized pilot slots when entrants are omitted).
 */
export function buildGiveawayRouletteSlices(
  input: BuildRouletteSlicesInput,
): readonly GiveawayRouletteSlice[] {
  const winnerClean = input.winnerDisplayName.trim();
  const winnerKey = winnerClean.toLowerCase();
  const rng = createRouletteRng(hashRouletteSeed(`${input.seedText}:${winnerKey}`));

  const hasRealEntrants =
    Array.isArray(input.entrants) &&
    input.entrants.some((entry) => String(entry.displayName ?? '').trim().length > 0);

  const unique: Array<{ displayName: string; weight: number; isWinner: boolean }> = [];
  const seen = new Set<string>();

  if (Array.isArray(input.entrants)) {
    for (const entry of input.entrants) {
      const name = String(entry.displayName ?? '').trim();
      if (!name) continue;
      const key = name.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      const w = input.isPublic ? 1 : Math.max(1, Math.floor(Number(entry.weight) || 1));
      unique.push({ displayName: name, weight: w, isWinner: key === winnerKey });
    }
  }

  // Always guarantee the authoritative winner is present on the wheel
  if (!seen.has(winnerKey)) {
    seen.add(winnerKey);
    const w = input.isPublic ? 1 : Math.max(1, Math.floor(Number(input.winnerWeight) || 1));
    unique.unshift({ displayName: winnerClean, weight: w, isWinner: true });
  }

  // Cap at 18 readable slices while preserving the winner
  const MAX_SLICES = 18;
  const MIN_WHEEL_SLICES = 8;
  let pool = unique;
  if (pool.length > MAX_SLICES) {
    const winnerItem = pool.find((item) => item.isWinner)!;
    const others = pool.filter((item) => !item.isWinner).slice(0, MAX_SLICES - 1);
    pool = [winnerItem, ...others];
  }

  let ordered: Array<{ displayName: string; weight: number; isWinner: boolean }>;

  if (hasRealEntrants) {
    // Real entrants supplied: NEVER invent fake "Piloto #N" fillers.
    // Shuffle the real roster once, then interleave whole rounds when < 8 entrants
    // so the wheel keeps juicy 8..14 tick slices while preserving exact relative weights.
    const baseShuffled = [...pool];
    for (let i = baseShuffled.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      const tmp = baseShuffled[i]!;
      baseShuffled[i] = baseShuffled[j]!;
      baseShuffled[j] = tmp;
    }

    if (baseShuffled.length < MIN_WHEEL_SLICES) {
      const repeats = Math.ceil(MIN_WHEEL_SLICES / baseShuffled.length);
      ordered = [];
      for (let r = 0; r < repeats; r++) {
        for (const item of baseShuffled) {
          ordered.push(item);
        }
      }
    } else {
      ordered = baseShuffled;
    }
  } else {
    // Legacy fallback when snapshot omits entrants: populate clean anonymous rival slots
    const targetMinSlices = Math.min(
      12,
      Math.max(MIN_WHEEL_SLICES, Math.min(12, input.participantCount || MIN_WHEEL_SLICES)),
    );
    let fillerIdx = 1;
    while (pool.length < targetMinSlices) {
      const label = input.lang === 'en' ? `Pilot #${fillerIdx}` : `Piloto #${fillerIdx}`;
      fillerIdx++;
      if (seen.has(label.toLowerCase())) continue;
      seen.add(label.toLowerCase());
      pool.push({
        displayName: label,
        weight: input.isPublic ? 1 : Math.max(1, Math.floor(1 + rng() * 6)),
        isWinner: false,
      });
    }

    // Deterministic Fisher-Yates shuffle so the winner sits at a natural position on the wheel
    ordered = [...pool];
    for (let i = ordered.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      const tmp = ordered[i]!;
      ordered[i] = ordered[j]!;
      ordered[j] = tmp;
    }
  }

  // Compute readable angular spans proportional to weight with a minimum floor
  const count = ordered.length;
  const minSliceDeg = Math.min(14, 240 / count);
  const freePoolDeg = Math.max(0, 360 - minSliceDeg * count);
  const totalWeight = ordered.reduce((sum, item) => sum + item.weight, 0) || count;

  let cursor = 0;
  return ordered.map((item, idx) => {
    const span =
      idx === count - 1 ? 360 - cursor : minSliceDeg + (item.weight / totalWeight) * freePoolDeg;
    const startAngleDeg = cursor;
    const endAngleDeg = cursor + span;
    cursor = endAngleDeg;
    const pal = SLICE_PALETTE[idx % SLICE_PALETTE.length]!;
    return {
      id: `slice-${idx}`,
      label: truncateLabel(item.displayName),
      weight: item.weight,
      startAngleDeg,
      endAngleDeg,
      midAngleDeg: startAngleDeg + span * 0.5,
      color: pal.color,
      accent: pal.accent,
      isWinner: item.isWinner,
    };
  });
}

/**
 * Computes the exact clockwise final wheel rotation (including 6 full suspense spins)
 * so the top 0° pointer lands squarely inside the authoritative winner slice.
 */
export function computeRouletteTargetRotationDeg(
  slices: readonly GiveawayRouletteSlice[],
  seedText: string,
): number {
  const winnerSlices = slices.filter((s) => s.isWinner);
  const rng = createRouletteRng(hashRouletteSeed(`land:${seedText}`));
  const winner =
    winnerSlices.length > 0 ? winnerSlices[Math.floor(rng() * winnerSlices.length)] : slices[0];
  if (!winner) return 0;
  const span = winner.endAngleDeg - winner.startAngleDeg;
  // Land organically inside the center 50% of the winner slice (never on a border seam)
  const jitter = (rng() - 0.5) * span * 0.5;
  const landingWheelAngle = (winner.midAngleDeg + jitter + 360) % 360;
  const alignToTopPointer = (360 - landingWheelAngle) % 360;
  const fullTurns = 6 * 360;
  return fullTurns + alignToTopPointer;
}

/** Finds which slice sits under the top 0° pointer for a given clockwise wheel rotation. */
export function findActiveSliceIndex(
  slices: readonly GiveawayRouletteSlice[],
  rotationDeg: number,
): number {
  if (slices.length === 0) return 0;
  const pointerAngle = (((360 - (rotationDeg % 360)) % 360) + 360) % 360;
  for (let i = 0; i < slices.length; i++) {
    const s = slices[i]!;
    if (pointerAngle >= s.startAngleDeg && pointerAngle < s.endAngleDeg) {
      return i;
    }
  }
  return slices.length - 1;
}

/**
 * Samples the physics-eased roulette spin at `elapsedMs`.
 * Uses quintic ease-out (`1 - (1 - t)^5`) for realistic heavy-wheel deceleration.
 */
export function sampleRouletteSpin(
  elapsedMs: number,
  targetRotationDeg: number,
  slices: readonly GiveawayRouletteSlice[],
  durationMs: number = ROULETTE_SPIN_DURATION_MS,
  reducedMotion: boolean = false,
): RouletteSpinSample {
  if (reducedMotion || durationMs <= 0) {
    const activeSliceIndex = findActiveSliceIndex(slices, targetRotationDeg);
    return {
      rotationDeg: targetRotationDeg,
      pointerAngleDeg: (((360 - (targetRotationDeg % 360)) % 360) + 360) % 360,
      activeSliceIndex,
      speedNorm: 0,
      isLocked: true,
      celebrationT: 1,
    };
  }

  const safeMs = Math.max(0, Number.isFinite(elapsedMs) ? elapsedMs : 0);
  const t = Math.min(1, safeMs / durationMs);
  const inv = 1 - t;
  const eased = 1 - inv * inv * inv * inv * inv;
  // Derivative of quintic ease-out normalized to 0..1
  const speedNorm = inv * inv * inv * inv;
  const rotationDeg = targetRotationDeg * eased;
  const isLocked = safeMs >= durationMs;
  const celebrationT = isLocked ? Math.min(1, (safeMs - durationMs) / 1200) : 0;

  return {
    rotationDeg,
    pointerAngleDeg: (((360 - (rotationDeg % 360)) % 360) + 360) % 360,
    activeSliceIndex: findActiveSliceIndex(slices, rotationDeg),
    speedNorm,
    isLocked,
    celebrationT,
  };
}

/** Builds deterministic celebration confetti particles radiating from the wheel center. */
export function buildRouletteConfetti(
  seedText: string,
  count = 28,
): readonly RouletteConfettiParticle[] {
  const rng = createRouletteRng(hashRouletteSeed(`confetti:${seedText}`));
  const colors = ['#ffd700', '#38bdf8', '#fde68a', '#34d399', '#a78bfa', '#f472b6'];
  const out: RouletteConfettiParticle[] = [];
  for (let i = 0; i < count; i++) {
    out.push({
      id: i,
      angleDeg: (i / count) * 360 + (rng() - 0.5) * 14,
      distancePx: 95 + rng() * 95,
      sizePx: 5 + Math.round(rng() * 6),
      color: colors[i % colors.length]!,
      delayMs: Math.round(rng() * 240),
    });
  }
  return out;
}

export const DEMO_GIVEAWAY_ENTRANTS: readonly GiveawayRouletteEntrant[] = [
  { displayName: 'Cmdr_Valkyrie', weight: 24 },
  { displayName: 'NovaPilot', weight: 18 },
  { displayName: 'StantonWolf', weight: 15 },
  { displayName: 'AegisAce', weight: 14 },
  { displayName: 'PyroDrifter', weight: 12 },
  { displayName: 'OrisonHawk', weight: 11 },
  { displayName: 'GrimRunner', weight: 10 },
  { displayName: 'QuantumFox', weight: 9 },
  { displayName: 'ArcCorpZero', weight: 8 },
  { displayName: 'HurstonRex', weight: 7 },
] as const;

export const DEMO_GIVEAWAY_CYCLE_MS = 16_500;

/**
 * Deterministic `?demo=1` showcase loop cycling `open` -> `closed` -> `drawn`
 * so operators can preview the full OBS giveaway roulette animation live.
 */
export function sampleDemoGiveawayPhase(elapsedMs: number): 'open' | 'closed' | 'drawn' {
  const mod =
    ((Math.floor(elapsedMs) % DEMO_GIVEAWAY_CYCLE_MS) + DEMO_GIVEAWAY_CYCLE_MS) %
    DEMO_GIVEAWAY_CYCLE_MS;
  if (mod < 3_800) return 'open';
  if (mod < 5_200) return 'closed';
  return 'drawn';
}

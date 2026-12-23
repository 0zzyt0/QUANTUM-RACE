import type {
  QuizOptionKey,
  QuizVisualCategory,
  QuizVisualEffect,
  SanitizedQuizPayload,
} from '@quantum-race/suit-renderers/minigame-models';

export interface QuizOptionTheme {
  key: QuizOptionKey;
  accentHex: string;
  secondaryHex: string;
  rgb: string;
}

/** High-contrast TV game-show palette per answer letter (A / B / C / D). */
export const QUIZ_OPTION_THEMES: Record<QuizOptionKey, QuizOptionTheme> = {
  A: { key: 'A', accentHex: '#38bdf8', secondaryHex: '#0284c7', rgb: '56 189 248' },
  B: { key: 'B', accentHex: '#fbbf24', secondaryHex: '#d97706', rgb: '251 191 36' },
  C: { key: 'C', accentHex: '#34d399', secondaryHex: '#059669', rgb: '52 211 153' },
  D: { key: 'D', accentHex: '#fb7185', secondaryHex: '#e11d48', rgb: '251 113 133' },
};

export interface QuizVisualItem {
  id: string;
  category: QuizVisualCategory;
  name: { es: string; en: string };
  categoryLabel: { es: string; en: string };
  accentHex: string;
  keywords: readonly string[];
}

/**
 * 12 offline Star Citizen visual silhouettes (ships, weapons, armor, gadgets)
 * rendered procedurally as high-detail SVG/Canvas — zero external URLs.
 */
export const QUIZ_VISUAL_CATALOG: readonly QuizVisualItem[] = [
  {
    id: 'carrack',
    category: 'ship',
    name: { es: 'Anvil Carrack', en: 'Anvil Carrack' },
    categoryLabel: { es: 'NAVE ESPACIAL', en: 'STARSHIP' },
    accentHex: '#38bdf8',
    keywords: ['carrack', 'anvil', 'explor', 'nave', 'ship', 'vessel'],
  },
  {
    id: 'gladius',
    category: 'ship',
    name: { es: 'Aegis Gladius', en: 'Aegis Gladius' },
    categoryLabel: { es: 'NAVE ESPACIAL', en: 'STARSHIP' },
    accentHex: '#0ea5e9',
    keywords: ['gladius', 'aegis', 'caza', 'fighter', 'squadron'],
  },
  {
    id: 'cutlass',
    category: 'ship',
    name: { es: 'Drake Cutlass Black', en: 'Drake Cutlass Black' },
    categoryLabel: { es: 'NAVE ESPACIAL', en: 'STARSHIP' },
    accentHex: '#f59e0b',
    keywords: ['cutlass', 'drake', 'pirat', 'cargo'],
  },
  {
    id: 'constellation',
    category: 'ship',
    name: { es: 'RSI Constellation', en: 'RSI Constellation' },
    categoryLabel: { es: 'NAVE ESPACIAL', en: 'STARSHIP' },
    accentHex: '#60a5fa',
    keywords: ['constellation', 'rsi', 'andromeda', 'phoenix'],
  },
  {
    id: 'p4ar',
    category: 'weapon',
    name: { es: 'Behring P4-AR', en: 'Behring P4-AR' },
    categoryLabel: { es: 'ARMA FPS', en: 'FPS WEAPON' },
    accentHex: '#fb7185',
    keywords: ['p4-ar', 'p4ar', 'behring', 'rifle', 'arma', 'weapon', 'fps'],
  },
  {
    id: 'railgun',
    category: 'weapon',
    name: { es: 'Scourge Railgun', en: 'Scourge Railgun' },
    categoryLabel: { es: 'ARMA PESADA', en: 'HEAVY WEAPON' },
    accentHex: '#f43f5e',
    keywords: ['railgun', 'scourge', 'cañon', 'pesada', 'heavy'],
  },
  {
    id: 'karna',
    category: 'weapon',
    name: { es: 'Kastak Arms Karna', en: 'Kastak Arms Karna' },
    categoryLabel: { es: 'ARMA DE PLASMA', en: 'PLASMA WEAPON' },
    accentHex: '#ec4899',
    keywords: ['karna', 'plasma', 'kastak', 'laser', 'energ'],
  },
  {
    id: 'adp_armor',
    category: 'armor',
    name: { es: 'Armadura ADP Pesada', en: 'ADP Heavy Armor' },
    categoryLabel: { es: 'ARMADURA', en: 'ARMOR' },
    accentHex: '#a78bfa',
    keywords: ['adp', 'armadura', 'armor', 'traje', 'suit', 'coraza'],
  },
  {
    id: 'novikov',
    category: 'armor',
    name: { es: 'Traje Novikov Ártico', en: 'Novikov Exploration Suit' },
    categoryLabel: { es: 'ARMADURA', en: 'ARMOR' },
    accentHex: '#c084fc',
    keywords: ['novikov', 'pembroke', 'microtech', 'frio', 'cold', 'thermal'],
  },
  {
    id: 'morozov',
    category: 'armor',
    name: { es: 'Casco Morozov-SH', en: 'Morozov-SH Helmet' },
    categoryLabel: { es: 'ARMADURA', en: 'ARMOR' },
    accentHex: '#818cf8',
    keywords: ['morozov', 'casco', 'helmet', 'combate', 'combat'],
  },
  {
    id: 'multitool',
    category: 'gadget',
    name: { es: 'Pyro RYT Multi-Tool', en: 'Pyro RYT Multi-Tool' },
    categoryLabel: { es: 'GADGET', en: 'GADGET' },
    accentHex: '#34d399',
    keywords: ['multitool', 'multi-tool', 'tractor', 'mineria', 'gadget', 'herramienta', 'pyro'],
  },
  {
    id: 'medgun',
    category: 'gadget',
    name: { es: 'ParaMed MedGun', en: 'ParaMed MedGun' },
    categoryLabel: { es: 'GADGET MÉDICO', en: 'MEDICAL GADGET' },
    accentHex: '#10b981',
    keywords: ['medgun', 'paramed', 'medic', 'hemozal', 'curar', 'heal'],
  },
];

export interface ResolvedQuizVisualRound {
  active: boolean;
  effect: QuizVisualEffect;
  item: QuizVisualItem;
  everyN: number;
}

function hashText(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/**
 * Determines whether the current round should show the visual mystery scanner
 * (`every 5 questions` by default when enabled, or whenever an explicit visual
 * cue is present).
 *
 * Strict secrecy rule: NEVER inspects `payload.correctOptionKey`, so it cannot
 * leak the right answer prior to `reveal`!
 */
export function resolveQuizVisualRound(
  payload: SanitizedQuizPayload,
  fallbackEffect: QuizVisualEffect = 'pixelated',
): ResolvedQuizVisualRound | null {
  if (payload.phase === 'idle' || payload.phase === 'lobby') return null;

  const explicit = payload.visual ?? null;
  const tvCfg = payload.tvVisual;
  const enabled = tvCfg ? tvCfg.enabled : true;
  const everyN = Math.max(1, Math.min(10, Math.floor(tvCfg?.everyN ?? 5)));
  const isFifthRound = payload.round > 0 && payload.round % everyN === 0;

  if (!explicit && (!enabled || !isFifthRound)) {
    return null;
  }

  const effect: QuizVisualEffect =
    explicit?.effect ?? (tvCfg?.effect === 'distorted' ? 'distorted' : fallbackEffect);

  // 1. Explicit preset match from bank metadata
  if (explicit?.preset) {
    const presetLower = explicit.preset.trim().toLowerCase();
    const byId = QUIZ_VISUAL_CATALOG.find((item) => item.id === presetLower);
    if (byId) {
      return { active: true, effect, item: byId, everyN };
    }
  }

  // 2. Explicit category match (deterministic pick by round + seed)
  const seed = hashText(`${payload.round}:${payload.category ?? ''}:${payload.question}`);
  if (explicit?.category) {
    const matching = QUIZ_VISUAL_CATALOG.filter((item) => item.category === explicit.category);
    if (matching.length > 0) {
      return { active: true, effect, item: matching[seed % matching.length]!, everyN };
    }
  }

  // 3. Public-only keyword match against question + category (never options/correct key)
  const haystack = `${payload.category ?? ''} ${payload.question}`.toLowerCase();
  for (const item of QUIZ_VISUAL_CATALOG) {
    if (item.keywords.some((kw) => haystack.includes(kw))) {
      return { active: true, effect, item, everyN };
    }
  }

  // 4. Deterministic Star Citizen showcase fallback
  const chosen = QUIZ_VISUAL_CATALOG[seed % QUIZ_VISUAL_CATALOG.length]!;
  return { active: true, effect, item: chosen, everyN };
}

/** Computes safe 0–100 vote percentage for an option on reveal. */
export function computeQuizVotePct(votes: number | undefined, totalVotes: number): number {
  if (typeof votes !== 'number' || votes <= 0 || totalVotes <= 0) return 0;
  return Math.max(0, Math.min(100, Math.round((votes / totalVotes) * 100)));
}

/**
 * Rich 2-part TV demo cycle (`30 s` total):
 * - First 15 s: Round 4 colorful TV trivia round (`running` → `safety_delay` → `reveal`).
 * - Next 15 s: Round 5 Visual Mystery Round (`pixelated` / `distorted` Star Citizen scanner → sharp HD `reveal`).
 */
export const QUIZ_TV_DEMO_CYCLE_MS = 30_000;

export function buildQuizTvDemoSnapshot(
  elapsedMs: number,
  lang: 'es' | 'en',
  effect: QuizVisualEffect = 'pixelated',
): SanitizedQuizPayload {
  const t = ((elapsedMs % QUIZ_TV_DEMO_CYCLE_MS) + QUIZ_TV_DEMO_CYCLE_MS) % QUIZ_TV_DEMO_CYCLE_MS;
  const isVisualDemo = t >= 15_000;
  const localT = isVisualDemo ? t - 15_000 : t;
  const phase = localT < 7_500 ? 'running' : localT < 9_800 ? 'safety_delay' : 'reveal';
  const revealed = phase === 'reveal';
  const remainingMs = localT < 7_500 ? 7_500 - localT : localT < 9_800 ? 9_800 - localT : 0;

  if (isVisualDemo) {
    return {
      phase,
      round: 5,
      totalRounds: 10,
      participantCount: 28,
      remainingMs,
      prizeLabel: '2.500 QC',
      category: lang === 'en' ? 'VISUAL SCANNER · ROUND 5' : 'ESCÁNER VISUAL · RONDA 5',
      question:
        lang === 'en'
          ? 'IDENTIFY THE SCANNER TARGET! What type of Star Citizen gear is this?'
          : '¡ADIVINA LA IMAGEN DEL ESCÁNER! ¿Qué objeto de Star Citizen estás viendo?',
      options: [
        {
          key: 'A',
          label: lang === 'en' ? 'Starship · Anvil Carrack' : 'Nave · Anvil Carrack',
          votes: revealed ? 19 : undefined,
        },
        {
          key: 'B',
          label: lang === 'en' ? 'FPS Weapon · Behring P4-AR' : 'Arma · Behring P4-AR',
          votes: revealed ? 3 : undefined,
        },
        {
          key: 'C',
          label: lang === 'en' ? 'Heavy Armor · ADP' : 'Armadura · ADP Pesada',
          votes: revealed ? 4 : undefined,
        },
        {
          key: 'D',
          label: lang === 'en' ? 'Gadget · Pyro Multi-Tool' : 'Gadget · Pyro Multi-Tool',
          votes: revealed ? 2 : undefined,
        },
      ],
      shields: { tier1: 6, tier2: 3, tier3: 2 },
      tvVisual: { enabled: true, effect, everyN: 5 },
      visual: { category: 'ship', preset: 'carrack', effect },
      correctOptionKey: revealed ? 'A' : null,
      explanation: revealed
        ? lang === 'en'
          ? 'Anvil Carrack — flagship deep-space exploration vessel with medbay and modular pods.'
          : 'Anvil Carrack — nave insignia de exploración profunda con bahía médica y módulos.'
        : undefined,
      survivorCount: revealed ? 19 : undefined,
      leaderboard: [
        { rank: 1, displayName: 'Valkiria_01', score: 500, shieldTier: 3 },
        { rank: 2, displayName: 'Orion_K', score: 400, shieldTier: 1 },
        { rank: 3, displayName: 'Espectro_7', score: 300, shieldTier: 2 },
      ],
    };
  }

  return {
    phase,
    round: 4,
    totalRounds: 10,
    participantCount: 28,
    remainingMs,
    prizeLabel: '2.500 QC',
    category: lang === 'en' ? 'STAR CITIZEN LORE' : 'UNIVERSO STAR CITIZEN',
    question:
      lang === 'en'
        ? 'Which landing zone floats in the upper atmosphere of the gas giant Crusader?'
        : '¿Qué zona de aterrizaje flota en la atmósfera superior del gigante gaseoso Crusader?',
    options: [
      { key: 'A', label: 'Lorville', votes: revealed ? 2 : undefined },
      { key: 'B', label: 'Orison', votes: revealed ? 21 : undefined },
      { key: 'C', label: 'Area18', votes: revealed ? 3 : undefined },
      { key: 'D', label: 'New Babbage', votes: revealed ? 2 : undefined },
    ],
    shields: { tier1: 6, tier2: 3, tier3: 2 },
    tvVisual: { enabled: true, effect, everyN: 5 },
    correctOptionKey: revealed ? 'B' : null,
    explanation: revealed
      ? lang === 'en'
        ? 'Orison is built on suspended industrial platforms in Crusader’s clouds.'
        : 'Orison se alza sobre plataformas suspendidas en las nubes de Crusader.'
      : undefined,
    survivorCount: revealed ? 21 : undefined,
    leaderboard: [
      { rank: 1, displayName: 'Valkiria_01', score: 400, shieldTier: 3 },
      { rank: 2, displayName: 'Orion_K', score: 300, shieldTier: 1 },
      { rank: 3, displayName: 'Espectro_7', score: 300, shieldTier: 2 },
    ],
  };
}

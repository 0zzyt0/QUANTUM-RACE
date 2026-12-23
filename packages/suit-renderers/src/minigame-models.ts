/**
 * SQP-017 — Read-only view-models, defense-in-depth secrecy sanitizers and
 * deterministic `?demo=1` showcases for Heads or Tails, SC Quiz!, Minería Loca
 * and DataHack.
 *
 * Security invariant (ADR-0023 §8 & AGENTS.md §3):
 * The rendering layer NEVER computes outcomes and NEVER displays winning sides,
 * correct quiz answers, asteroid contents, or hidden DataHack words before the
 * authoritative Rust backend commits `phase === 'reveal' || phase === 'finished'`.
 */

export type MinigamePhase = 'idle' | 'lobby' | 'running' | 'safety_delay' | 'reveal' | 'finished';
export type RewardKind = 'qc' | 'tickets';

export function isRevealPhase(phase: MinigamePhase): boolean {
  return phase === 'reveal' || phase === 'finished';
}

export function formatRewardValue(
  amount: number,
  kind: RewardKind,
  lang: 'es' | 'en' = 'es',
): string {
  const safe = nonNegInt(amount);
  if (kind === 'tickets') {
    const unit = safe === 1 ? 'Ticket' : 'Tickets';
    return `${safe.toLocaleString(lang)} ${unit}`;
  }
  return `${safe.toLocaleString(lang)} QC`;
}

function clamp(v: number, min: number, max: number): number {
  if (!Number.isFinite(v)) return min;
  return Math.max(min, Math.min(max, v));
}

function nonNegInt(v: number | undefined): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) return 0;
  return Math.max(0, Math.floor(v));
}

export function formatTimerSeconds(remainingMs: number | null | undefined): string {
  if (typeof remainingMs !== 'number' || !Number.isFinite(remainingMs) || remainingMs <= 0) {
    return '00:00';
  }
  const totalSec = Math.ceil(remainingMs / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

/* ========================================================================== */
/* 1. HEADS OR TAILS (Cara o Cruz · UEE vs Vanduul)                           */
/* ========================================================================== */

export type CoinSide = 'uee' | 'vanduul';
export type CoinOutcome = CoinSide | 'tie';
export type CoinEndReason = 'owner' | 'paused' | 'payoutFailed' | 'offline';

/**
 * Authoritative live Rust `CoinView` DTO published on `/ws?view=coin` (SQP-028).
 * Counts only — never voter identities.
 */
export interface CoinLiveWirePayload {
  id: string;
  state: 'open' | 'settled' | 'cancelled';
  kind: RewardKind;
  amount: number;
  opensAt: number;
  closesAt: number;
  heads: number;
  tails: number;
  winner: 'heads' | 'tails' | null;
  awarded: number;
  endedAt: number | null;
  endReason: CoinEndReason | null;
}

export interface CoinWinnerEntry {
  displayName: string;
  payoutQc: number;
  /** Confirmed ADR-0023 §9 full reward amount per winner (QC or Tickets). */
  payoutAmount?: number;
  payoutKind?: RewardKind;
  rewardLabel?: string;
}

export interface CoinOverlayPayload {
  phase: MinigamePhase;
  round?: number;
  totalRounds?: number;
  /** Legacy/optional — ADR-0023 §9 Coin has no entry fee or pot split. */
  entryFeeQc?: number;
  potQc?: number;
  ueeCount: number;
  vanduulCount: number;
  ueePoolQc?: number;
  vanduulPoolQc?: number;
  /** Confirmed ADR-0023 §9 full reward per winner (`qc` or `tickets`). */
  rewardKind?: RewardKind;
  rewardAmount?: number;
  rewardLabel?: string;
  remainingMs?: number | null;
  cosmeticSeed?: number;
  headline?: string;
  /** Revealed ONLY on `phase === 'reveal' || phase === 'finished'`. */
  outcome?: CoinOutcome | null;
  /** Revealed ONLY on `phase === 'reveal' || phase === 'finished'` (null on tie). */
  winningSide?: CoinSide | null;
  /** Revealed ONLY on `phase === 'reveal' || phase === 'finished'` (empty on tie). */
  winners?: readonly CoinWinnerEntry[];
}

export interface SanitizedCoinPayload extends Omit<
  CoinOverlayPayload,
  | 'potQc'
  | 'ueePoolQc'
  | 'vanduulPoolQc'
  | 'rewardKind'
  | 'rewardAmount'
  | 'outcome'
  | 'winningSide'
  | 'winners'
> {
  potQc: number;
  ueePoolQc: number;
  vanduulPoolQc: number;
  rewardKind: RewardKind;
  rewardAmount: number;
  outcome: CoinOutcome | null;
  winningSide: CoinSide | null;
  winners: readonly CoinWinnerEntry[];
  /** Live Rust round id (SQP-028/029). */
  roundId?: string;
  /** Live Rust counts-only winner count (never voter identities). */
  awardedCount?: number;
  /** True when the live round ended in `state === 'cancelled'`. */
  cancelled?: boolean;
  /** Authoritative cancellation reason (`owner` | `paused` | `payoutFailed` | `offline`). */
  endReason?: CoinEndReason | null;
}

const VALID_COIN_END_REASONS = new Set<CoinEndReason>([
  'owner',
  'paused',
  'payoutFailed',
  'offline',
]);

function normalizeCoinEndReason(raw: unknown): CoinEndReason | null {
  return typeof raw === 'string' && VALID_COIN_END_REASONS.has(raw as CoinEndReason)
    ? (raw as CoinEndReason)
    : null;
}

function isLiveCoinWire(raw: unknown): raw is CoinLiveWirePayload {
  if (typeof raw !== 'object' || raw === null) return false;
  const r = raw as Record<string, unknown>;
  return (
    (r.state === 'open' || r.state === 'settled' || r.state === 'cancelled') &&
    typeof r.heads === 'number' &&
    typeof r.tails === 'number'
  );
}

/**
 * Adapts either the live Rust `CoinView | null` DTO from `suit-overlay` (SQP-028)
 * or a rehearsal `CoinOverlayPayload` into a secrecy-safe `SanitizedCoinPayload`.
 * Never reveals `winner` or `awarded` while `state === 'open'`.
 */
export function adaptCoinWirePayload(
  raw: CoinLiveWirePayload | CoinOverlayPayload | null | undefined,
  nowMs: number,
): SanitizedCoinPayload {
  if (!raw) {
    return {
      phase: 'idle',
      potQc: 0,
      ueeCount: 0,
      vanduulCount: 0,
      ueePoolQc: 0,
      vanduulPoolQc: 0,
      rewardKind: 'qc',
      rewardAmount: 0,
      outcome: null,
      winningSide: null,
      winners: [],
      awardedCount: 0,
      cancelled: false,
      endReason: null,
    };
  }

  if (!isLiveCoinWire(raw)) {
    return sanitizeCoinPayload(raw);
  }

  const rewardKind: RewardKind = raw.kind === 'tickets' ? 'tickets' : 'qc';
  const rewardAmount = nonNegInt(raw.amount);
  const ueeCount = nonNegInt(raw.heads);
  const vanduulCount = nonNegInt(raw.tails);
  const roundId = typeof raw.id === 'string' ? raw.id : undefined;

  if (raw.state === 'open') {
    const safeNow = Number.isFinite(nowMs) ? nowMs : 0;
    const remainingMs =
      typeof raw.closesAt === 'number' && Number.isFinite(raw.closesAt)
        ? Math.max(0, raw.closesAt - safeNow)
        : 0;
    const phase: MinigamePhase = remainingMs > 0 && remainingMs <= 3_000 ? 'running' : 'lobby';
    // Strict secrecy guard: strip any smuggled winner/awarded while round is still open.
    return {
      phase,
      roundId,
      entryFeeQc: 0,
      potQc: 0,
      ueeCount,
      vanduulCount,
      ueePoolQc: 0,
      vanduulPoolQc: 0,
      rewardKind,
      rewardAmount,
      remainingMs,
      outcome: null,
      winningSide: null,
      winners: [],
      awardedCount: 0,
      cancelled: false,
      endReason: null,
    };
  }

  if (raw.state === 'cancelled') {
    return {
      phase: 'idle',
      roundId,
      entryFeeQc: 0,
      potQc: 0,
      ueeCount,
      vanduulCount,
      ueePoolQc: 0,
      vanduulPoolQc: 0,
      rewardKind,
      rewardAmount,
      remainingMs: 0,
      outcome: null,
      winningSide: null,
      winners: [],
      awardedCount: 0,
      cancelled: true,
      endReason: normalizeCoinEndReason(raw.endReason) ?? 'owner',
    };
  }

  // state === 'settled'
  const winningSide: CoinSide | null =
    raw.winner === 'heads' ? 'uee' : raw.winner === 'tails' ? 'vanduul' : null;
  const outcome: CoinOutcome = winningSide ?? 'tie';
  const awardedCount = winningSide ? nonNegInt(raw.awarded) : 0;

  return {
    phase: 'reveal',
    roundId,
    entryFeeQc: 0,
    potQc: 0,
    ueeCount,
    vanduulCount,
    ueePoolQc: 0,
    vanduulPoolQc: 0,
    rewardKind,
    rewardAmount,
    remainingMs: 0,
    outcome,
    winningSide,
    winners: [],
    awardedCount,
    cancelled: false,
    endReason: null,
  };
}

export function sanitizeCoinPayload(payload: CoinOverlayPayload): SanitizedCoinPayload {
  const revealed = isRevealPhase(payload.phase);
  const rewardKind: RewardKind = payload.rewardKind === 'tickets' ? 'tickets' : 'qc';
  const rewardAmount = nonNegInt(payload.rewardAmount);

  const rawOutcome: CoinOutcome | null =
    payload.outcome === 'uee' || payload.outcome === 'vanduul' || payload.outcome === 'tie'
      ? payload.outcome
      : payload.winningSide === 'uee' || payload.winningSide === 'vanduul'
        ? payload.winningSide
        : null;

  const outcome: CoinOutcome | null = revealed ? rawOutcome : null;
  const winningSide: CoinSide | null = outcome === 'uee' || outcome === 'vanduul' ? outcome : null;

  // ADR-0023 §9: tie pays nobody, and winners are never exposed before reveal/finished.
  const winners: CoinWinnerEntry[] =
    revealed && outcome !== 'tie' && Array.isArray(payload.winners)
      ? payload.winners.slice(0, 6).map((w) => {
          const entryKind: RewardKind = w.payoutKind === 'tickets' ? 'tickets' : rewardKind;
          const entryAmount =
            typeof w.payoutAmount === 'number'
              ? nonNegInt(w.payoutAmount)
              : entryKind === 'qc'
                ? nonNegInt(w.payoutQc) || rewardAmount
                : rewardAmount;
          return {
            displayName: w.displayName,
            payoutQc: nonNegInt(w.payoutQc),
            payoutAmount: entryAmount,
            payoutKind: entryKind,
            rewardLabel: w.rewardLabel,
          };
        })
      : [];

  return {
    ...payload,
    potQc: nonNegInt(payload.potQc),
    ueeCount: nonNegInt(payload.ueeCount),
    vanduulCount: nonNegInt(payload.vanduulCount),
    ueePoolQc: nonNegInt(payload.ueePoolQc),
    vanduulPoolQc: nonNegInt(payload.vanduulPoolQc),
    rewardKind,
    rewardAmount,
    outcome,
    winningSide,
    winners,
  };
}

export function computeCoinPotSplit(
  ueePoolQc: number,
  vanduulPoolQc: number,
): { ueePct: number; vanduulPct: number } {
  const u = Math.max(0, Number.isFinite(ueePoolQc) ? ueePoolQc : 0);
  const v = Math.max(0, Number.isFinite(vanduulPoolQc) ? vanduulPoolQc : 0);
  const total = u + v;
  if (total <= 0) return { ueePct: 50, vanduulPct: 50 };
  const ueePct = Math.round((u / total) * 100);
  return { ueePct, vanduulPct: 100 - ueePct };
}

/** Percentage split of viewers picking UEE (!cara) vs Vanduul (!cruz). */
export function computeCoinCountSplit(
  ueeCount: number,
  vanduulCount: number,
): { ueePct: number; vanduulPct: number } {
  return computeCoinPotSplit(ueeCount, vanduulCount);
}

export const COIN_DEMO_CYCLE_MS = 16_000;

export function createCoinDemoSnapshot(elapsedMs: number, seed = 20261214): SanitizedCoinPayload {
  const t = ((elapsedMs % COIN_DEMO_CYCLE_MS) + COIN_DEMO_CYCLE_MS) % COIN_DEMO_CYCLE_MS;
  const side: CoinSide = (seed & 1) === 0 ? 'uee' : 'vanduul';
  // ADR-0023 §9 majority-vote consistency: the winning side holds the vote majority for both parities.
  const finalUee = side === 'uee' ? 9 : 7;
  const finalVanduul = side === 'vanduul' ? 9 : 7;
  const rewardAmount = 300;
  const base = {
    round: 1,
    totalRounds: 1,
    entryFeeQc: 0,
    potQc: 0,
    ueePoolQc: 0,
    vanduulPoolQc: 0,
    rewardKind: 'qc' as const,
    rewardAmount,
    rewardLabel: '300 QC',
    cosmeticSeed: seed,
  };

  if (t < 6_000) {
    const progress = t / 6_000;
    const ueeCount = Math.max(1, Math.round(finalUee * progress));
    const vanduulCount = Math.max(1, Math.round(finalVanduul * progress));
    return {
      ...base,
      phase: 'lobby',
      ueeCount,
      vanduulCount,
      remainingMs: 6_000 - t,
      outcome: null,
      winningSide: null,
      winners: [],
    };
  }

  if (t < 9_000) {
    return {
      ...base,
      phase: 'running',
      ueeCount: finalUee,
      vanduulCount: finalVanduul,
      remainingMs: 9_000 - t,
      outcome: null,
      winningSide: null,
      winners: [],
    };
  }

  if (t < 10_500) {
    return {
      ...base,
      phase: 'safety_delay',
      ueeCount: finalUee,
      vanduulCount: finalVanduul,
      remainingMs: 10_500 - t,
      outcome: null,
      winningSide: null,
      winners: [],
    };
  }

  return {
    ...base,
    phase: 'reveal',
    ueeCount: finalUee,
    vanduulCount: finalVanduul,
    remainingMs: 0,
    outcome: side,
    winningSide: side,
    winners: [
      {
        displayName: 'Valkiria_01',
        payoutQc: rewardAmount,
        payoutAmount: rewardAmount,
        payoutKind: 'qc',
      },
      {
        displayName: 'Orion_K',
        payoutQc: rewardAmount,
        payoutAmount: rewardAmount,
        payoutKind: 'qc',
      },
      {
        displayName: 'Cometa_Ace',
        payoutQc: rewardAmount,
        payoutAmount: rewardAmount,
        payoutKind: 'qc',
      },
    ],
  };
}

/* ========================================================================== */
/* 2. SC QUIZ! (Star Citizen Trivia + Subscription Shields)                   */
/* ========================================================================== */

export type QuizOptionKey = 'A' | 'B' | 'C' | 'D';

export interface QuizOption {
  key: QuizOptionKey;
  label: string;
  votes?: number;
}

export interface QuizShieldSummary {
  tier1: number;
  tier2: number;
  tier3: number;
}

export interface QuizLeaderEntry {
  paid?: number;
  rank: number;
  displayName: string;
  score: number;
  shieldTier?: 1 | 2 | 3 | null;
}

export type QuizVisualEffect = 'pixelated' | 'distorted';
export type QuizVisualCategory = 'ship' | 'weapon' | 'armor' | 'gadget';

export interface QuizTvVisualConfig {
  enabled: boolean;
  effect: QuizVisualEffect;
  everyN: number;
}

export interface QuizVisualCue {
  category: QuizVisualCategory;
  preset: string;
  effect?: QuizVisualEffect;
}

export interface QuizOverlayPayload {
  /** Authoritative paid survivor. May be outside the visible top five. */
  winner?: QuizLeaderEntry & { paid: number };
  config?: {
    fee: number;
    feeKind: RewardKind;
    prizes: readonly number[];
    prizeKind: RewardKind;
    shields: boolean;
  };
  /** Optional TV visual-round settings pushed live by the desktop host (`SQP-069`). */
  tvVisual?: QuizTvVisualConfig;
  /** Optional explicit visual cue attached to a question (never leaks the answer). */
  visual?: QuizVisualCue | null;
  explanation?: string;
  end?: string | null;
  phase: MinigamePhase;
  round: number;
  totalRounds: number;
  participantCount: number;
  remainingMs?: number | null;
  prizeLabel?: string;
  category?: string;
  question: string;
  options: readonly QuizOption[];
  shields?: QuizShieldSummary;
  cosmeticSeed?: number;
  /** Revealed ONLY on `phase === 'reveal' || phase === 'finished'`. */
  correctOptionKey?: QuizOptionKey | null;
  survivorCount?: number;
  eliminatedCount?: number;
  leaderboard?: readonly QuizLeaderEntry[];
}

export interface SanitizedQuizPayload extends Omit<
  QuizOverlayPayload,
  'correctOptionKey' | 'options' | 'leaderboard'
> {
  options: readonly QuizOption[];
  correctOptionKey: QuizOptionKey | null;
  leaderboard: readonly QuizLeaderEntry[];
}

const VALID_OPTION_KEYS = new Set<QuizOptionKey>(['A', 'B', 'C', 'D']);

export function sanitizeQuizPayload(payload: QuizOverlayPayload): SanitizedQuizPayload {
  const revealed = isRevealPhase(payload.phase);
  const correctOptionKey: QuizOptionKey | null =
    revealed && payload.correctOptionKey && VALID_OPTION_KEYS.has(payload.correctOptionKey)
      ? payload.correctOptionKey
      : null;

  const options: QuizOption[] = payload.options.slice(0, 4).map((opt) => ({
    key: opt.key,
    label: opt.label,
    votes: revealed && typeof opt.votes === 'number' ? nonNegInt(opt.votes) : undefined,
  }));

  return {
    ...payload,
    round: Math.max(1, nonNegInt(payload.round)),
    totalRounds: Math.max(1, nonNegInt(payload.totalRounds)),
    participantCount: nonNegInt(payload.participantCount),
    options,
    winner:
      payload.phase === 'finished' && !payload.end && payload.winner && payload.winner.paid > 0
        ? payload.winner
        : undefined,
    correctOptionKey,
    explanation: revealed ? payload.explanation : undefined,
    survivorCount: revealed ? nonNegInt(payload.survivorCount) : undefined,
    eliminatedCount: revealed ? nonNegInt(payload.eliminatedCount) : undefined,
    leaderboard: Array.isArray(payload.leaderboard) ? payload.leaderboard.slice(0, 5) : [],
  };
}

export const QUIZ_DEMO_CYCLE_MS = 18_000;

export function createQuizDemoSnapshot(
  elapsedMs: number,
  lang: 'es' | 'en' = 'es',
  seed = 20261214,
): SanitizedQuizPayload {
  const t = ((elapsedMs % QUIZ_DEMO_CYCLE_MS) + QUIZ_DEMO_CYCLE_MS) % QUIZ_DEMO_CYCLE_MS;
  const question =
    lang === 'en'
      ? 'Which manufacturer builds the Carrack deep-space exploration vessel?'
      : '¿Qué fabricante construye la nave de exploración espacial Carrack?';
  const options: QuizOption[] = [
    { key: 'A', label: 'Aegis Dynamics', votes: 3 },
    { key: 'B', label: 'Anvil Aerospace', votes: 14 },
    { key: 'C', label: 'Drake Interplanetary', votes: 4 },
    { key: 'D', label: 'Origin Jumpworks', votes: 2 },
  ];
  const base: QuizOverlayPayload = {
    phase: t < 8_000 ? 'running' : t < 10_500 ? 'safety_delay' : 'reveal',
    round: 3,
    totalRounds: 5,
    participantCount: 23,
    remainingMs: t < 8_000 ? 8_000 - t : t < 10_500 ? 10_500 - t : 0,
    prizeLabel: '1.500 QC',
    category: lang === 'en' ? 'SHIP TELEMETRY' : 'TELEMETRÍA DE NAVES',
    question,
    options,
    shields: { tier1: 5, tier2: 2, tier3: 1 },
    cosmeticSeed: seed,
    correctOptionKey: 'B',
    survivorCount: 16,
    eliminatedCount: 7,
    leaderboard: [
      { rank: 1, displayName: 'Valkiria_01', score: 300, shieldTier: 3 },
      { rank: 2, displayName: 'Orion_K', score: 300, shieldTier: 1 },
      { rank: 3, displayName: 'Espectro_7', score: 200, shieldTier: 2 },
    ],
  };

  return sanitizeQuizPayload(base);
}

/* ========================================================================== */
/* 3. MINERÍA LOCA (6 Asteroids · 3 Rounds · Gold / Quantanium / Empty)       */
/* ========================================================================== */

export type AsteroidSlot = 1 | 2 | 3 | 4 | 5 | 6;
export type AsteroidContent = 'hidden' | 'gold' | 'quantanium' | 'empty';

export interface MiningAsteroid {
  slot: AsteroidSlot;
  label?: string;
  minersCount: number;
  instabilityPct: number;
  /** Revealed ONLY on `phase === 'reveal' || phase === 'finished'`. */
  content: AsteroidContent;
}

export interface MiningWinnerEntry {
  displayName: string;
  rewardQc: number;
  /** Confirmed ADR-0023 §9 reward amount & unit (`qc` or `tickets`). */
  rewardAmount?: number;
  rewardKind?: RewardKind;
  rewardLabel?: string;
  /** True when awarded to a 3-round survivor with no nugget. */
  isConsolation?: boolean;
}

export interface MiningOverlayPayload {
  phase: MinigamePhase;
  round: number;
  totalRounds: number;
  participantCount: number;
  remainingMs?: number | null;
  potQc?: number;
  prizeKind?: RewardKind;
  prizeAmount?: number;
  prizeLabel?: string;
  consolationLabel?: string;
  penaltyQc?: number;
  survivorCount?: number;
  eliminatedCount?: number;
  cosmeticSeed?: number;
  headline?: string;
  asteroids: readonly MiningAsteroid[];
  /** Revealed ONLY on `phase === 'reveal' || phase === 'finished'`. */
  roundWinners?: readonly MiningWinnerEntry[];
}

export interface SanitizedMiningPayload extends Omit<
  MiningOverlayPayload,
  'asteroids' | 'roundWinners'
> {
  asteroids: readonly MiningAsteroid[];
  roundWinners: readonly MiningWinnerEntry[];
}

const ALL_SLOTS: readonly AsteroidSlot[] = [1, 2, 3, 4, 5, 6];

export function sanitizeMiningPayload(payload: MiningOverlayPayload): SanitizedMiningPayload {
  const revealed = isRevealPhase(payload.phase);
  const bySlot = new Map<number, MiningAsteroid>();
  for (const a of payload.asteroids) {
    bySlot.set(a.slot, a);
  }

  const asteroids: MiningAsteroid[] = ALL_SLOTS.map((slot) => {
    const src = bySlot.get(slot);
    const rawContent = src?.content ?? 'hidden';
    const content: AsteroidContent =
      revealed && (rawContent === 'gold' || rawContent === 'quantanium' || rawContent === 'empty')
        ? rawContent
        : 'hidden';
    return {
      slot,
      label: src?.label ?? `AST-0${slot}`,
      minersCount: nonNegInt(src?.minersCount),
      instabilityPct: Math.round(clamp(src?.instabilityPct ?? 0, 0, 100)),
      content,
    };
  });

  const defaultPrizeKind: RewardKind = payload.prizeKind === 'tickets' ? 'tickets' : 'qc';
  const roundWinners: MiningWinnerEntry[] =
    revealed && Array.isArray(payload.roundWinners)
      ? payload.roundWinners.slice(0, 6).map((w) => {
          const rewardKind: RewardKind =
            w.rewardKind === 'tickets' || w.rewardKind === 'qc' ? w.rewardKind : defaultPrizeKind;
          const rewardAmount =
            typeof w.rewardAmount === 'number'
              ? nonNegInt(w.rewardAmount)
              : rewardKind === 'qc'
                ? nonNegInt(w.rewardQc)
                : nonNegInt(payload.prizeAmount);
          return {
            displayName: w.displayName,
            rewardQc: nonNegInt(w.rewardQc),
            rewardAmount,
            rewardKind,
            rewardLabel: w.rewardLabel,
            isConsolation: Boolean(w.isConsolation),
          };
        })
      : [];

  return {
    ...payload,
    round: Math.max(1, Math.min(3, nonNegInt(payload.round) || 1)),
    totalRounds: Math.max(1, nonNegInt(payload.totalRounds) || 3),
    participantCount: nonNegInt(payload.participantCount),
    potQc: payload.potQc !== undefined ? nonNegInt(payload.potQc) : undefined,
    prizeAmount: payload.prizeAmount !== undefined ? nonNegInt(payload.prizeAmount) : undefined,
    penaltyQc: payload.penaltyQc !== undefined ? nonNegInt(payload.penaltyQc) : undefined,
    survivorCount:
      revealed && payload.survivorCount !== undefined
        ? nonNegInt(payload.survivorCount)
        : undefined,
    eliminatedCount:
      revealed && payload.eliminatedCount !== undefined
        ? nonNegInt(payload.eliminatedCount)
        : undefined,
    asteroids,
    roundWinners,
  };
}

export const MINING_DEMO_CYCLE_MS = 18_000;

export function createMiningDemoSnapshot(
  elapsedMs: number,
  seed = 20261214,
): SanitizedMiningPayload {
  const t = ((elapsedMs % MINING_DEMO_CYCLE_MS) + MINING_DEMO_CYCLE_MS) % MINING_DEMO_CYCLE_MS;
  const phase: MinigamePhase = t < 8_000 ? 'running' : t < 10_500 ? 'safety_delay' : 'reveal';
  const pulse = Math.round(25 + Math.sin(t / 700) * 18);

  const rawAsteroids: MiningAsteroid[] = [
    { slot: 1, label: 'AST-01', minersCount: 5, instabilityPct: pulse, content: 'gold' },
    { slot: 2, label: 'AST-02', minersCount: 3, instabilityPct: 86, content: 'quantanium' },
    { slot: 3, label: 'AST-03', minersCount: 2, instabilityPct: 18, content: 'empty' },
    { slot: 4, label: 'AST-04', minersCount: 4, instabilityPct: 24, content: 'empty' },
    { slot: 5, label: 'AST-05', minersCount: 6, instabilityPct: 92, content: 'quantanium' },
    { slot: 6, label: 'AST-06', minersCount: 1, instabilityPct: 14, content: 'empty' },
  ];

  return sanitizeMiningPayload({
    phase,
    round: 2,
    totalRounds: 3,
    participantCount: 21,
    remainingMs: t < 8_000 ? 8_000 - t : t < 10_500 ? 10_500 - t : 0,
    prizeKind: 'tickets',
    prizeAmount: 2,
    prizeLabel: '2 Tickets',
    consolationLabel: '250 QC',
    penaltyQc: 150,
    survivorCount: 12,
    eliminatedCount: 9,
    cosmeticSeed: seed,
    asteroids: rawAsteroids,
    roundWinners: [
      { displayName: 'Valkiria_01', rewardQc: 0, rewardAmount: 2, rewardKind: 'tickets' },
      { displayName: 'Draco_Zero', rewardQc: 0, rewardAmount: 2, rewardKind: 'tickets' },
      { displayName: 'Lyra_Star', rewardQc: 0, rewardAmount: 2, rewardKind: 'tickets' },
    ],
  });
}

/* ========================================================================== */
/* 4. DATAHACK (Hidden Word · 3 Global !letra Wildcards · !hack)              */
/* ========================================================================== */

export interface DataHackAttempt {
  displayName: string;
  guess: string;
  matched?: boolean;
}

export interface DataHackOverlayPayload {
  phase: MinigamePhase;
  round?: number;
  totalRounds?: number;
  participantCount: number;
  remainingMs?: number | null;
  /** Paid entry fee in QC (< prize, confirmed ADR-0023 §9 rule). */
  entryCostQc?: number;
  /** Strictly follower-only minigame (confirmed ADR-0023 §9 rule). */
  followerOnly?: boolean;
  prizeLabel?: string;
  category?: string;
  /** Masked pattern safe for OBS (e.g. `_ U _ _ T U M`). */
  maskedPattern: string;
  wildcardsUsed: number;
  wildcardsTotal?: number;
  /** Remaining initial 90 s lock before `!letra` can be triggered. */
  wildcardLockRemainingMs?: number | null;
  /** Remaining 90 s cooldown between `!letra` wildcards. */
  wildcardCooldownRemainingMs?: number | null;
  revealedLetters?: readonly string[];
  recentAttempts?: readonly DataHackAttempt[];
  cosmeticSeed?: number;
  headline?: string;
  /** Revealed ONLY on `phase === 'reveal' || phase === 'finished'`. */
  revealedWord?: string | null;
  /** Revealed ONLY on `phase === 'reveal' || phase === 'finished'`. */
  winnerDisplayName?: string | null;
}

export interface SanitizedDataHackPayload extends Omit<
  DataHackOverlayPayload,
  | 'wildcardsTotal'
  | 'revealedLetters'
  | 'recentAttempts'
  | 'revealedWord'
  | 'winnerDisplayName'
  | 'followerOnly'
> {
  followerOnly: boolean;
  wildcardsTotal: number;
  revealedLetters: readonly string[];
  recentAttempts: readonly DataHackAttempt[];
  revealedWord: string | null;
  winnerDisplayName: string | null;
}

export function sanitizeDataHackPayload(payload: DataHackOverlayPayload): SanitizedDataHackPayload {
  const revealed = isRevealPhase(payload.phase);
  const wildcardsTotal = Math.max(1, nonNegInt(payload.wildcardsTotal ?? 3));
  const wildcardsUsed = Math.min(wildcardsTotal, nonNegInt(payload.wildcardsUsed));

  const revealedLetters = Array.isArray(payload.revealedLetters)
    ? payload.revealedLetters
        .map((c) => c.trim().toUpperCase())
        .filter((c) => c.length === 1)
        .slice(0, wildcardsTotal)
    : [];

  const recentAttempts: DataHackAttempt[] = Array.isArray(payload.recentAttempts)
    ? payload.recentAttempts.slice(0, 6).map((a) => ({
        displayName: a.displayName,
        guess: a.guess.toUpperCase(),
        matched: revealed ? Boolean(a.matched) : undefined,
      }))
    : [];

  return {
    ...payload,
    participantCount: nonNegInt(payload.participantCount),
    entryCostQc: payload.entryCostQc !== undefined ? nonNegInt(payload.entryCostQc) : undefined,
    followerOnly: payload.followerOnly !== false,
    maskedPattern: payload.maskedPattern.trim(),
    wildcardsUsed,
    wildcardsTotal,
    wildcardLockRemainingMs:
      typeof payload.wildcardLockRemainingMs === 'number' && payload.wildcardLockRemainingMs > 0
        ? nonNegInt(payload.wildcardLockRemainingMs)
        : null,
    wildcardCooldownRemainingMs:
      typeof payload.wildcardCooldownRemainingMs === 'number' &&
      payload.wildcardCooldownRemainingMs > 0
        ? nonNegInt(payload.wildcardCooldownRemainingMs)
        : null,
    revealedLetters,
    recentAttempts,
    revealedWord:
      revealed && payload.revealedWord ? payload.revealedWord.trim().toUpperCase() : null,
    winnerDisplayName: revealed && payload.winnerDisplayName ? payload.winnerDisplayName : null,
  };
}

export interface MaskedSlotCell {
  kind: 'letter' | 'blank' | 'space' | 'separator';
  char: string;
}

/** Parses a backend masked pattern like `_ U _ N T U M` into crisp terminal cells. */
export function parseMaskedSlots(pattern: string): MaskedSlotCell[] {
  const tokens = pattern.trim().split(/\s+/).filter(Boolean);
  // If pattern uses spaced characters (e.g. `_ U _ N`), split by tokens; otherwise split chars.
  const units =
    tokens.length > 1 && tokens.every((tk) => tk.length === 1)
      ? tokens
      : Array.from(pattern.trim());

  return units.map((ch) => {
    if (ch === '_') return { kind: 'blank', char: '_' };
    if (ch === ' ') return { kind: 'space', char: ' ' };
    if (ch === '-' || ch === '/') return { kind: 'separator', char: ch };
    return { kind: 'letter', char: ch.toUpperCase() };
  });
}

export const DATAHACK_DEMO_CYCLE_MS = 18_000;

export function createDataHackDemoSnapshot(
  elapsedMs: number,
  seed = 20261214,
): SanitizedDataHackPayload {
  const t =
    ((elapsedMs % DATAHACK_DEMO_CYCLE_MS) + DATAHACK_DEMO_CYCLE_MS) % DATAHACK_DEMO_CYCLE_MS;
  const phase: MinigamePhase = t < 9_000 ? 'running' : t < 11_000 ? 'safety_delay' : 'reveal';
  const wildcardsUsed = t < 3_500 ? 1 : t < 7_000 ? 2 : 3;
  const maskedPattern =
    wildcardsUsed === 1 ? '_ U _ _ _ U _' : wildcardsUsed === 2 ? '_ U _ _ T U _' : 'Q U _ _ T U _';
  const revealedLetters =
    wildcardsUsed === 1 ? ['U'] : wildcardsUsed === 2 ? ['U', 'T'] : ['U', 'T', 'Q'];

  return sanitizeDataHackPayload({
    phase,
    round: 1,
    totalRounds: 1,
    participantCount: 18,
    remainingMs: t < 9_000 ? 9_000 - t : t < 11_000 ? 11_000 - t : 0,
    entryCostQc: 50,
    followerOnly: true,
    prizeLabel: '1.200 QC',
    category: 'PROPULSIÓN / DRIVE',
    maskedPattern,
    wildcardsUsed,
    wildcardsTotal: 3,
    wildcardLockRemainingMs: t < 2_000 ? (2_000 - t) * 15 : null,
    wildcardCooldownRemainingMs: t >= 3_500 && t < 5_500 ? (5_500 - t) * 15 : null,
    revealedLetters,
    recentAttempts: [
      { displayName: 'Kestrel_9', guess: 'QUASAR', matched: false },
      { displayName: 'Orion_K', guess: 'QUANTUM', matched: true },
      { displayName: 'Vega_Prime', guess: 'QUARTZ', matched: false },
    ],
    cosmeticSeed: seed,
    revealedWord: 'QUANTUM',
    winnerDisplayName: 'Orion_K',
  });
}

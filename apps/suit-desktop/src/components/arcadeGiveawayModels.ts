import {
  computeCoinPotSplit,
  sanitizeCoinPayload,
  sanitizeQuizPayload,
  type CoinOverlayPayload,
  type MinigamePhase,
  type QuizOverlayPayload,
  type SanitizedCoinPayload,
  type SanitizedQuizPayload,
} from '@quantum-race/suit-renderers/minigame-models';
import {
  rankRacePilots,
  sanitizeRacePayload,
  type RaceOverlayPayload,
  type RacePhase,
  type SanitizedRacePayload,
  type SanitizedRacePilot,
} from '@quantum-race/suit-renderers/race-model';

export type ConsoleLedKind = 'online' | 'offline' | 'standby' | 'error';
export type ArcadeStatus = MinigamePhase | 'cancelled' | 'error';
export type RaceConsoleStatus = RacePhase | 'cancelled' | 'error';
export type GiveawayKind = 'monthly' | 'public';
export type GiveawayStatus = 'idle' | 'open' | 'locked' | 'revealed' | 'cancelled' | 'error';

export type CoinRewardKind = 'qc' | 'tickets';
export interface CoinRewardSpec {
  kind: CoinRewardKind;
  amount: number;
}

export type RacePrizeKind = 'qc' | 'tickets' | 'caja';

const INTEGER_RE = /^-?\d+$/;

function parseIntField(raw: string): number | null {
  const trimmed = raw.trim();
  if (!INTEGER_RE.test(trimmed)) return null;
  const num = Number(trimmed);
  return Number.isSafeInteger(num) ? num : null;
}

export function formatCoinReward(reward: CoinRewardSpec, locale: 'es' | 'en' = 'es'): string {
  const amount = Math.max(0, Math.floor(reward.amount));
  const formatted = new Intl.NumberFormat(locale === 'en' ? 'en-US' : 'es-ES').format(amount);
  if (reward.kind === 'tickets') {
    return `${formatted} ${amount === 1 ? 'Ticket' : 'Tickets'}`;
  }
  return `${formatted} QC`;
}

export function arcadeBadgeKind(status: ArcadeStatus | RaceConsoleStatus): ConsoleLedKind {
  switch (status) {
    case 'running':
    case 'reveal':
      return 'online';
    case 'lobby':
    case 'countdown':
    case 'safety_delay':
      return 'standby';
    case 'error':
      return 'error';
    case 'idle':
    case 'finished':
    case 'cancelled':
    default:
      return 'offline';
  }
}

export function giveawayBadgeKind(status: GiveawayStatus): ConsoleLedKind {
  switch (status) {
    case 'open':
    case 'revealed':
      return 'online';
    case 'locked':
      return 'standby';
    case 'error':
      return 'error';
    case 'idle':
    case 'cancelled':
    default:
      return 'offline';
  }
}

/* ========================================================================== */
/* 1. CARA O CRUZ (Heads or Tails · UEE vs Vanduul — ADR-0023 §9)             */
/*    Owner rule: no entry fee, no pot split. Every winner receives the full  */
/*    configured reward (QC or Tickets); a tie or empty round pays nobody.    */
/* ========================================================================== */

export type CoinScenarioId =
  'idle' | 'lobby' | 'running' | 'safety_delay' | 'reveal' | 'tie' | 'cancelled' | 'error';

export const COIN_CONFIG_BOUNDS = {
  rewardQc: { min: 1, max: 10_000_000 },
  rewardTickets: { min: 1, max: 1_000 },
  roundDurationSec: { min: 15, max: 120 },
} as const;

export interface CoinConfig {
  reward: CoinRewardSpec;
  roundDurationSec: number;
}

export const DEFAULT_COIN_CONFIG: CoinConfig = {
  reward: { kind: 'qc', amount: 250 },
  roundDurationSec: 30,
};

export interface CoinConfigDraft {
  rewardKind: CoinRewardKind;
  rewardAmount: string;
  roundDurationSec: string;
}

export type CoinConfigValidation =
  | { ok: true; config: CoinConfig }
  | {
      ok: false;
      field: 'rewardAmount' | 'roundDurationSec';
      reason: 'notInteger' | 'outOfRange';
      min: number;
      max: number;
    };

export function validateCoinConfig(draft: CoinConfigDraft): CoinConfigValidation {
  const rewardBounds =
    draft.rewardKind === 'tickets' ? COIN_CONFIG_BOUNDS.rewardTickets : COIN_CONFIG_BOUNDS.rewardQc;

  const rewardNum = parseIntField(draft.rewardAmount);
  if (rewardNum === null) {
    return { ok: false, field: 'rewardAmount', reason: 'notInteger', ...rewardBounds };
  }
  if (rewardNum < rewardBounds.min || rewardNum > rewardBounds.max) {
    return { ok: false, field: 'rewardAmount', reason: 'outOfRange', ...rewardBounds };
  }

  const durNum = parseIntField(draft.roundDurationSec);
  if (durNum === null) {
    return {
      ok: false,
      field: 'roundDurationSec',
      reason: 'notInteger',
      ...COIN_CONFIG_BOUNDS.roundDurationSec,
    };
  }
  if (
    durNum < COIN_CONFIG_BOUNDS.roundDurationSec.min ||
    durNum > COIN_CONFIG_BOUNDS.roundDurationSec.max
  ) {
    return {
      ok: false,
      field: 'roundDurationSec',
      reason: 'outOfRange',
      ...COIN_CONFIG_BOUNDS.roundDurationSec,
    };
  }

  return {
    ok: true,
    config: {
      reward: { kind: draft.rewardKind, amount: rewardNum },
      roundDurationSec: durNum,
    },
  };
}

export interface CoinWinnerPayout {
  displayName: string;
  payout: CoinRewardSpec;
}

export interface CoinConsoleState {
  status: ArcadeStatus;
  previewMode: true;
  reward: CoinRewardSpec;
  /** Cosmetic vote distribution bar (votes, never QC pools). */
  voteSplit: { ueePct: number; vanduulPct: number };
  /** True only when revealed as a tie; ties pay nobody. */
  isTie: boolean;
  /** Exposed only on revealed non-tie rounds; every winner gets the full `reward`. */
  winnerPayouts: readonly CoinWinnerPayout[];
  errorKey: string | null;
  overlay: SanitizedCoinPayload;
}

export function buildCoinConsoleState(
  status: ArcadeStatus,
  rawOverlay: CoinOverlayPayload,
  meta: {
    reward: CoinRewardSpec;
    isTie?: boolean;
    errorKey?: string | null;
  } = { reward: DEFAULT_COIN_CONFIG.reward },
): CoinConsoleState {
  const effectivePhase: MinigamePhase =
    status === 'cancelled' || status === 'error' ? 'idle' : status;
  const revealed = effectivePhase === 'reveal' || effectivePhase === 'finished';
  const isTie = revealed && Boolean(meta.isTie);
  const safeReward: CoinRewardSpec = {
    kind: meta.reward.kind,
    amount: Math.max(1, Math.floor(meta.reward.amount)),
  };

  // Ties pay nobody and have no winning side.
  const sanitized = sanitizeCoinPayload({
    ...rawOverlay,
    phase: effectivePhase,
    entryFeeQc: 0,
    potQc: 0,
    ueePoolQc: 0,
    vanduulPoolQc: 0,
    winningSide: isTie ? null : rawOverlay.winningSide,
    winners: isTie ? [] : rawOverlay.winners,
  });

  const winnerPayouts: CoinWinnerPayout[] =
    revealed && !isTie && sanitized.winningSide
      ? sanitized.winners.map((w) => ({
          displayName: w.displayName,
          payout: safeReward,
        }))
      : [];

  return {
    status,
    previewMode: true,
    reward: safeReward,
    voteSplit: computeCoinPotSplit(sanitized.ueeCount, sanitized.vanduulCount),
    isTie,
    winnerPayouts,
    errorKey: meta.errorKey ?? null,
    overlay: sanitized,
  };
}

export function createCoinPreviewScenario(
  scenario: CoinScenarioId,
  config: CoinConfig = DEFAULT_COIN_CONFIG,
): CoinConsoleState {
  const ueeCount = 9;
  const vanduulCount = 7;
  const payoutQc = config.reward.kind === 'qc' ? config.reward.amount : 0;

  const zeroPools = { entryFeeQc: 0, potQc: 0, ueePoolQc: 0, vanduulPoolQc: 0 };

  switch (scenario) {
    case 'idle':
      return buildCoinConsoleState(
        'idle',
        {
          phase: 'idle',
          ...zeroPools,
          ueeCount: 0,
          vanduulCount: 0,
          remainingMs: 0,
        },
        { reward: config.reward },
      );
    case 'lobby':
      return buildCoinConsoleState(
        'lobby',
        {
          phase: 'lobby',
          ...zeroPools,
          ueeCount,
          vanduulCount,
          remainingMs: config.roundDurationSec * 1000,
        },
        { reward: config.reward },
      );
    case 'running':
      return buildCoinConsoleState(
        'running',
        {
          phase: 'running',
          ...zeroPools,
          ueeCount,
          vanduulCount,
          remainingMs: 6000,
        },
        { reward: config.reward },
      );
    case 'safety_delay':
      return buildCoinConsoleState(
        'safety_delay',
        {
          phase: 'safety_delay',
          ...zeroPools,
          ueeCount,
          vanduulCount,
          remainingMs: 2500,
        },
        { reward: config.reward },
      );
    case 'reveal':
      return buildCoinConsoleState(
        'reveal',
        {
          phase: 'reveal',
          ...zeroPools,
          ueeCount,
          vanduulCount,
          remainingMs: 0,
          winningSide: 'uee',
          // Every winner receives the full configured reward, never a pot share.
          winners: [
            { displayName: 'Valkiria_01', payoutQc },
            { displayName: 'Orion_K', payoutQc },
            { displayName: 'Cometa_Ace', payoutQc },
          ],
        },
        { reward: config.reward, isTie: false },
      );
    case 'tie':
      return buildCoinConsoleState(
        'reveal',
        {
          phase: 'reveal',
          ...zeroPools,
          ueeCount: 8,
          vanduulCount: 8,
          remainingMs: 0,
          winningSide: null,
          winners: [],
        },
        { reward: config.reward, isTie: true },
      );
    case 'cancelled':
      return buildCoinConsoleState(
        'cancelled',
        {
          phase: 'idle',
          ...zeroPools,
          ueeCount: 0,
          vanduulCount: 0,
          remainingMs: 0,
        },
        { reward: config.reward },
      );
    case 'error':
      return buildCoinConsoleState(
        'error',
        {
          phase: 'idle',
          ...zeroPools,
          ueeCount: 0,
          vanduulCount: 0,
          remainingMs: 0,
        },
        { reward: config.reward, errorKey: 'arcade.errors.engineNotConnected' },
      );
  }
}

/* ========================================================================== */
/* 2. SC QUIZ! (Star Citizen Trivia + Subscription Shields)                   */
/* ========================================================================== */

export type QuizScenarioId =
  'idle' | 'lobby' | 'running' | 'safety_delay' | 'reveal' | 'finished' | 'cancelled' | 'error';

export const QUIZ_CONFIG_BOUNDS = {
  prizeQc: { min: 0, max: 10_000_000 },
  totalRounds: { min: 1, max: 20 },
  questionDurationSec: { min: 10, max: 90 },
} as const;

export interface QuizConfig {
  prizeQc: number;
  totalRounds: number;
  questionDurationSec: number;
}

export interface QuizConfigDraft {
  prizeQc: string;
  totalRounds: string;
  questionDurationSec: string;
}

export type QuizConfigValidation =
  | { ok: true; config: QuizConfig }
  | {
      ok: false;
      field: keyof QuizConfig;
      reason: 'notInteger' | 'outOfRange';
      min: number;
      max: number;
    };

export function validateQuizConfig(draft: QuizConfigDraft): QuizConfigValidation {
  for (const field of ['prizeQc', 'totalRounds', 'questionDurationSec'] as const) {
    const { min, max } = QUIZ_CONFIG_BOUNDS[field];
    const num = parseIntField(draft[field]);
    if (num === null) return { ok: false, field, reason: 'notInteger', min, max };
    if (num < min || num > max) return { ok: false, field, reason: 'outOfRange', min, max };
  }
  return {
    ok: true,
    config: {
      prizeQc: Number(draft.prizeQc.trim()),
      totalRounds: Number(draft.totalRounds.trim()),
      questionDurationSec: Number(draft.questionDurationSec.trim()),
    },
  };
}

export interface QuizConsoleState {
  status: ArcadeStatus;
  previewMode: true;
  prizeQc: number;
  errorKey: string | null;
  overlay: SanitizedQuizPayload;
}

export function buildQuizConsoleState(
  status: ArcadeStatus,
  rawOverlay: QuizOverlayPayload,
  prizeQc: number,
  errorKey: string | null = null,
): QuizConsoleState {
  const effectivePhase: MinigamePhase =
    status === 'cancelled' || status === 'error' ? 'idle' : status;
  return {
    status,
    previewMode: true,
    prizeQc: Math.max(0, Math.floor(prizeQc)),
    errorKey,
    overlay: sanitizeQuizPayload({ ...rawOverlay, phase: effectivePhase }),
  };
}

export function createQuizPreviewScenario(
  scenario: QuizScenarioId,
  lang: 'es' | 'en' = 'es',
  config: QuizConfig = { prizeQc: 1500, totalRounds: 5, questionDurationSec: 25 },
): QuizConsoleState {
  const prizeLabel = `${config.prizeQc.toLocaleString(lang === 'en' ? 'en-US' : 'es-ES')} QC`;
  const question =
    lang === 'en'
      ? 'Which manufacturer builds the Carrack deep-space exploration vessel?'
      : '¿Qué fabricante construye la nave de exploración espacial Carrack?';
  const baseOptions = [
    { key: 'A' as const, label: 'Aegis Dynamics', votes: 3 },
    { key: 'B' as const, label: 'Anvil Aerospace', votes: 14 },
    { key: 'C' as const, label: 'Drake Interplanetary', votes: 4 },
    { key: 'D' as const, label: 'Origin Jumpworks', votes: 2 },
  ];
  const leaderboard = [
    { rank: 1, displayName: 'Valkiria_01', score: 300, shieldTier: 3 as const },
    { rank: 2, displayName: 'Orion_K', score: 300, shieldTier: 1 as const },
    { rank: 3, displayName: 'Espectro_7', score: 200, shieldTier: 2 as const },
  ];

  const basePayload: QuizOverlayPayload = {
    phase: 'idle',
    round: 3,
    totalRounds: config.totalRounds,
    participantCount: 23,
    remainingMs: config.questionDurationSec * 1000,
    prizeLabel,
    category: lang === 'en' ? 'SHIP TELEMETRY' : 'TELEMETRÍA DE NAVES',
    question,
    options: baseOptions,
    shields: { tier1: 5, tier2: 2, tier3: 1 },
    correctOptionKey: 'B',
    survivorCount: 16,
    eliminatedCount: 7,
    leaderboard,
  };

  switch (scenario) {
    case 'idle':
      return buildQuizConsoleState(
        'idle',
        { ...basePayload, round: 1, participantCount: 0, remainingMs: 0, leaderboard: [] },
        config.prizeQc,
      );
    case 'lobby':
      return buildQuizConsoleState(
        'lobby',
        { ...basePayload, phase: 'lobby', round: 1, participantCount: 18, remainingMs: 20_000 },
        config.prizeQc,
      );
    case 'running':
      return buildQuizConsoleState(
        'running',
        { ...basePayload, phase: 'running', remainingMs: config.questionDurationSec * 1000 - 8000 },
        config.prizeQc,
      );
    case 'safety_delay':
      return buildQuizConsoleState(
        'safety_delay',
        { ...basePayload, phase: 'safety_delay', remainingMs: 2500 },
        config.prizeQc,
      );
    case 'reveal':
      return buildQuizConsoleState(
        'reveal',
        { ...basePayload, phase: 'reveal', remainingMs: 0 },
        config.prizeQc,
      );
    case 'finished':
      return buildQuizConsoleState(
        'finished',
        { ...basePayload, phase: 'finished', round: config.totalRounds, remainingMs: 0 },
        config.prizeQc,
      );
    case 'cancelled':
      return buildQuizConsoleState(
        'cancelled',
        { ...basePayload, participantCount: 0, remainingMs: 0, leaderboard: [] },
        config.prizeQc,
      );
    case 'error':
      return buildQuizConsoleState(
        'error',
        { ...basePayload, participantCount: 0, remainingMs: 0, leaderboard: [] },
        config.prizeQc,
        'arcade.errors.engineNotConnected',
      );
  }
}

/* ========================================================================== */
/* 3. QUANTUM RACE (2.5D Pixel-Art Fleet · 3 !turbo · QC / Tickets / La Caja) */
/* ========================================================================== */

export type RaceScenarioId =
  'idle' | 'lobby' | 'countdown' | 'running' | 'safety_delay' | 'finished' | 'cancelled' | 'error';

export const RACE_CONFIG_BOUNDS = {
  entryFeeQc: { min: 0, max: 100_000 },
  prizeQc: { min: 1, max: 10_000_000 },
  prizeTickets: { min: 1, max: 1_000 },
  cajaLabelMaxLen: 60,
} as const;

export interface RaceConfig {
  entryFeeQc: number;
  prizeKind: RacePrizeKind;
  prizeAmount: number;
  cajaLabel: string;
}

export const DEFAULT_RACE_CONFIG: RaceConfig = {
  entryFeeQc: 100,
  prizeKind: 'qc',
  prizeAmount: 3000,
  cajaLabel: 'La Caja · Regalo del Streamer',
};

export interface RaceConfigDraft {
  entryFeeQc: string;
  prizeKind: RacePrizeKind;
  prizeAmount: string;
  cajaLabel: string;
}

export type RaceConfigValidation =
  | { ok: true; config: RaceConfig }
  | {
      ok: false;
      field: 'entryFeeQc' | 'prizeAmount' | 'cajaLabel';
      reason: 'notInteger' | 'outOfRange' | 'required' | 'tooLong';
      min?: number;
      max?: number;
    };

export function validateRaceConfig(draft: RaceConfigDraft): RaceConfigValidation {
  const entryNum = parseIntField(draft.entryFeeQc);
  if (entryNum === null) {
    return {
      ok: false,
      field: 'entryFeeQc',
      reason: 'notInteger',
      ...RACE_CONFIG_BOUNDS.entryFeeQc,
    };
  }
  if (
    entryNum < RACE_CONFIG_BOUNDS.entryFeeQc.min ||
    entryNum > RACE_CONFIG_BOUNDS.entryFeeQc.max
  ) {
    return {
      ok: false,
      field: 'entryFeeQc',
      reason: 'outOfRange',
      ...RACE_CONFIG_BOUNDS.entryFeeQc,
    };
  }

  if (draft.prizeKind === 'caja') {
    const label = draft.cajaLabel.trim();
    if (!label) {
      return { ok: false, field: 'cajaLabel', reason: 'required' };
    }
    if (label.length > RACE_CONFIG_BOUNDS.cajaLabelMaxLen) {
      return {
        ok: false,
        field: 'cajaLabel',
        reason: 'tooLong',
        max: RACE_CONFIG_BOUNDS.cajaLabelMaxLen,
      };
    }
    return {
      ok: true,
      config: {
        entryFeeQc: entryNum,
        prizeKind: 'caja',
        prizeAmount: 0,
        cajaLabel: label,
      },
    };
  }

  const prizeBounds =
    draft.prizeKind === 'tickets' ? RACE_CONFIG_BOUNDS.prizeTickets : RACE_CONFIG_BOUNDS.prizeQc;
  const prizeNum = parseIntField(draft.prizeAmount);
  if (prizeNum === null) {
    return { ok: false, field: 'prizeAmount', reason: 'notInteger', ...prizeBounds };
  }
  if (prizeNum < prizeBounds.min || prizeNum > prizeBounds.max) {
    return { ok: false, field: 'prizeAmount', reason: 'outOfRange', ...prizeBounds };
  }

  return {
    ok: true,
    config: {
      entryFeeQc: entryNum,
      prizeKind: draft.prizeKind,
      prizeAmount: prizeNum,
      cajaLabel: draft.cajaLabel.trim() || DEFAULT_RACE_CONFIG.cajaLabel,
    },
  };
}

/** Computes the 55% / 30% / 15% integer split preserving total sum cleanly for QC & Tickets. */
export function computeRacePodiumSplit(total: number): readonly [number, number, number] {
  const safe = Math.max(0, Math.floor(total));
  if (safe === 0) return [0, 0, 0];
  if (safe === 1) return [1, 0, 0];
  if (safe === 2) return [1, 1, 0];
  const first = Math.round(safe * 0.55);
  const second = Math.round(safe * 0.3);
  const third = Math.max(0, safe - first - second);
  return [first, second, third];
}

export interface RacePodiumRewardRow {
  rank: 1 | 2 | 3;
  pilotId: string;
  displayName: string;
  rewardLabel: string;
}

export interface RaceConsoleState {
  status: RaceConsoleStatus;
  previewMode: true;
  prizeKind: RacePrizeKind;
  prizeAmount: number;
  cajaLabel: string;
  /** Exposed only when `overlay.phase === 'finished'`. */
  podiumRewards: readonly RacePodiumRewardRow[];
  errorKey: string | null;
  overlay: SanitizedRacePayload;
  standings: readonly SanitizedRacePilot[];
}

export function buildRaceConsoleState(
  status: RaceConsoleStatus,
  rawOverlay: RaceOverlayPayload,
  prizeMeta: {
    prizeKind: RacePrizeKind;
    prizeAmount: number;
    cajaLabel?: string;
    locale?: 'es' | 'en';
  },
  errorKey: string | null = null,
): RaceConsoleState {
  const effectivePhase: RacePhase = status === 'cancelled' || status === 'error' ? 'idle' : status;
  const overlay = sanitizeRacePayload({ ...rawOverlay, phase: effectivePhase });
  const safeAmount = Math.max(0, Math.floor(prizeMeta.prizeAmount));
  const cajaLabel = (prizeMeta.cajaLabel ?? DEFAULT_RACE_CONFIG.cajaLabel).trim();
  const locale = prizeMeta.locale ?? 'es';
  const split = computeRacePodiumSplit(safeAmount);
  const numFmt = new Intl.NumberFormat(locale === 'en' ? 'en-US' : 'es-ES');

  const podiumRewards: RacePodiumRewardRow[] =
    overlay.phase === 'finished'
      ? overlay.podium.map((entry) => {
          const share = split[entry.rank - 1] ?? 0;
          let rewardLabel: string;
          if (prizeMeta.prizeKind === 'caja') {
            rewardLabel = entry.rank === 1 ? cajaLabel : '';
          } else if (prizeMeta.prizeKind === 'tickets') {
            rewardLabel =
              share > 0 ? `+${numFmt.format(share)} ${share === 1 ? 'Ticket' : 'Tickets'}` : '';
          } else {
            rewardLabel = share > 0 ? `+${numFmt.format(share)} QC` : '';
          }
          return {
            rank: entry.rank,
            pilotId: entry.pilotId,
            displayName: entry.displayName,
            rewardLabel,
          };
        })
      : [];

  return {
    status,
    previewMode: true,
    prizeKind: prizeMeta.prizeKind,
    prizeAmount: safeAmount,
    cajaLabel,
    podiumRewards,
    errorKey,
    overlay,
    standings: rankRacePilots(overlay.pilots),
  };
}

export function createRacePreviewScenario(
  scenario: RaceScenarioId,
  config: RaceConfig = DEFAULT_RACE_CONFIG,
  locale: 'es' | 'en' = 'es',
): RaceConsoleState {
  const numFmt = new Intl.NumberFormat(locale === 'en' ? 'en-US' : 'es-ES');
  const prizeLabel =
    config.prizeKind === 'caja'
      ? config.cajaLabel
      : config.prizeKind === 'tickets'
        ? `${numFmt.format(config.prizeAmount)} ${config.prizeAmount === 1 ? 'Ticket' : 'Tickets'}`
        : `${numFmt.format(config.prizeAmount)} QC`;

  const lobbyPilots = [
    {
      id: 'p1',
      displayName: 'Cometa_Ace',
      shipId: 'comet',
      lane: 0,
      progress: 0,
      speed: 0,
      turboActive: false,
      turbosLeft: 3,
    },
    {
      id: 'p2',
      displayName: 'Espectro_7',
      shipId: 'specter',
      lane: 1,
      progress: 0,
      speed: 0,
      turboActive: false,
      turbosLeft: 3,
    },
    {
      id: 'p3',
      displayName: 'Valkiria_01',
      shipId: 'falcon',
      lane: 2,
      progress: 0,
      speed: 0,
      turboActive: false,
      turbosLeft: 3,
    },
    {
      id: 'p4',
      displayName: 'Orion_K',
      shipId: 'lance',
      lane: 3,
      progress: 0,
      speed: 0,
      turboActive: false,
      turbosLeft: 3,
    },
  ];
  const runningPilots = [
    {
      id: 'p1',
      displayName: 'Cometa_Ace',
      shipId: 'comet',
      lane: 0,
      progress: 0.78,
      speed: 145,
      turboActive: true,
      turbosLeft: 1,
    },
    {
      id: 'p2',
      displayName: 'Espectro_7',
      shipId: 'specter',
      lane: 1,
      progress: 0.72,
      speed: 122,
      turboActive: false,
      turbosLeft: 2,
    },
    {
      id: 'p3',
      displayName: 'Valkiria_01',
      shipId: 'falcon',
      lane: 2,
      progress: 0.65,
      speed: 118,
      turboActive: false,
      turbosLeft: 2,
    },
    {
      id: 'p4',
      displayName: 'Orion_K',
      shipId: 'lance',
      lane: 3,
      progress: 0.59,
      speed: 130,
      turboActive: true,
      turbosLeft: 0,
    },
  ];
  const finishedPilots = [
    { ...runningPilots[0]!, progress: 1, turboActive: false, finishedRank: 1 },
    { ...runningPilots[1]!, progress: 1, turboActive: false, finishedRank: 2 },
    { ...runningPilots[2]!, progress: 1, turboActive: false, finishedRank: 3 },
    { ...runningPilots[3]!, progress: 0.94, turboActive: false, finishedRank: 4 },
  ];
  const qcSplit =
    config.prizeKind === 'qc' ? computeRacePodiumSplit(config.prizeAmount) : ([0, 0, 0] as const);
  const podium = [
    {
      rank: 1 as const,
      pilotId: 'p1',
      displayName: 'Cometa_Ace',
      shipId: 'comet',
      prizeQc: qcSplit[0],
    },
    {
      rank: 2 as const,
      pilotId: 'p2',
      displayName: 'Espectro_7',
      shipId: 'specter',
      prizeQc: qcSplit[1],
    },
    {
      rank: 3 as const,
      pilotId: 'p3',
      displayName: 'Valkiria_01',
      shipId: 'falcon',
      prizeQc: qcSplit[2],
    },
  ];

  const meta = {
    prizeKind: config.prizeKind,
    prizeAmount: config.prizeAmount,
    cajaLabel: config.cajaLabel,
    locale,
  };

  switch (scenario) {
    case 'idle':
      return buildRaceConsoleState(
        'idle',
        {
          phase: 'idle',
          trackLength: 1000,
          elapsedMs: 0,
          entryFeeQc: config.entryFeeQc,
          prizeLabel,
          pilots: [],
        },
        meta,
      );
    case 'lobby':
      return buildRaceConsoleState(
        'lobby',
        {
          phase: 'lobby',
          trackLength: 1000,
          elapsedMs: 0,
          entryFeeQc: config.entryFeeQc,
          prizeLabel,
          pilots: lobbyPilots,
        },
        meta,
      );
    case 'countdown':
      return buildRaceConsoleState(
        'countdown',
        {
          phase: 'countdown',
          trackLength: 1000,
          elapsedMs: 0,
          countdownSec: 3,
          entryFeeQc: config.entryFeeQc,
          prizeLabel,
          pilots: lobbyPilots,
        },
        meta,
      );
    case 'running':
      return buildRaceConsoleState(
        'running',
        {
          phase: 'running',
          trackLength: 1000,
          elapsedMs: 24_500,
          entryFeeQc: config.entryFeeQc,
          prizeLabel,
          pilots: runningPilots,
        },
        meta,
      );
    case 'safety_delay':
      return buildRaceConsoleState(
        'safety_delay',
        {
          phase: 'safety_delay',
          trackLength: 1000,
          elapsedMs: 36_000,
          entryFeeQc: config.entryFeeQc,
          prizeLabel,
          pilots: finishedPilots,
          podium,
        },
        meta,
      );
    case 'finished':
      return buildRaceConsoleState(
        'finished',
        {
          phase: 'finished',
          trackLength: 1000,
          elapsedMs: 38_400,
          entryFeeQc: config.entryFeeQc,
          prizeLabel,
          pilots: finishedPilots,
          podium,
        },
        meta,
      );
    case 'cancelled':
      return buildRaceConsoleState(
        'cancelled',
        {
          phase: 'idle',
          trackLength: 1000,
          elapsedMs: 0,
          entryFeeQc: config.entryFeeQc,
          prizeLabel,
          pilots: [],
        },
        meta,
      );
    case 'error':
      return buildRaceConsoleState(
        'error',
        {
          phase: 'idle',
          trackLength: 1000,
          elapsedMs: 0,
          entryFeeQc: config.entryFeeQc,
          prizeLabel,
          pilots: [],
        },
        meta,
        'arcade.errors.engineNotConnected',
      );
  }
}

/* ========================================================================== */
/* 4. ACTIVE GIVEAWAY (Monthly Weighted Tickets vs Public Free Giveaway)      */
/* ========================================================================== */

export type GiveawayScenarioId =
  'idle' | 'open_monthly' | 'open_public' | 'locked' | 'revealed' | 'cancelled' | 'error';

export interface GiveawayEntrySummary {
  displayName: string;
  weight: number;
  isFollower: boolean;
}

export interface RawGiveawayState {
  status: GiveawayStatus;
  kind: GiveawayKind;
  prizeTitle: string;
  participantCount: number;
  totalWeight: number;
  ticketsSpent: number;
  entries: readonly GiveawayEntrySummary[];
  winnerDisplayName?: string | null;
  winnerWeight?: number | null;
  errorKey?: string | null;
}

export interface GiveawayConsoleState {
  status: GiveawayStatus;
  previewMode: true;
  kind: GiveawayKind;
  prizeTitle: string;
  participantCount: number;
  totalWeight: number;
  /** Always 0 for `public` giveaways (ADR-0023 §10: free for anyone, weight 1). */
  ticketsSpent: number;
  entries: readonly GiveawayEntrySummary[];
  /** Exposed ONLY when `status === 'revealed'`. */
  winnerDisplayName: string | null;
  /** Exposed ONLY when `status === 'revealed'`. */
  winnerWeight: number | null;
  errorKey: string | null;
}

export function buildGiveawayConsoleState(raw: RawGiveawayState): GiveawayConsoleState {
  const revealed = raw.status === 'revealed';
  const normalizedEntries = raw.entries.slice(0, 8).map((e) => ({
    displayName: e.displayName,
    weight: raw.kind === 'public' ? 1 : Math.max(1, Math.floor(e.weight)),
    isFollower: Boolean(e.isFollower),
  }));

  return {
    status: raw.status,
    previewMode: true,
    kind: raw.kind,
    prizeTitle: raw.prizeTitle.trim(),
    participantCount: Math.max(0, Math.floor(raw.participantCount)),
    totalWeight:
      raw.kind === 'public'
        ? Math.max(0, Math.floor(raw.participantCount))
        : Math.max(0, Math.floor(raw.totalWeight)),
    ticketsSpent: raw.kind === 'public' ? 0 : Math.max(0, Math.floor(raw.ticketsSpent)),
    entries: normalizedEntries,
    winnerDisplayName: revealed && raw.winnerDisplayName ? raw.winnerDisplayName : null,
    winnerWeight:
      revealed && typeof raw.winnerWeight === 'number' && raw.winnerWeight > 0
        ? Math.floor(raw.winnerWeight)
        : null,
    errorKey: raw.errorKey ?? null,
  };
}

export function createGiveawayPreviewScenario(scenario: GiveawayScenarioId): GiveawayConsoleState {
  const monthlyEntries: readonly GiveawayEntrySummary[] = [
    { displayName: 'Valkiria_01', weight: 12, isFollower: true },
    { displayName: 'Orion_K', weight: 7, isFollower: true },
    { displayName: 'Cometa_Ace', weight: 5, isFollower: true },
    { displayName: 'Espectro_7', weight: 4, isFollower: true },
  ];
  const publicEntries: readonly GiveawayEntrySummary[] = [
    { displayName: 'Guest_Pilot', weight: 1, isFollower: false },
    { displayName: 'Vega_Prime', weight: 1, isFollower: true },
    { displayName: 'Kestrel_9', weight: 1, isFollower: true },
    { displayName: 'Newcomer_42', weight: 1, isFollower: false },
  ];

  switch (scenario) {
    case 'idle':
      return buildGiveawayConsoleState({
        status: 'idle',
        kind: 'monthly',
        prizeTitle: '',
        participantCount: 0,
        totalWeight: 0,
        ticketsSpent: 0,
        entries: [],
      });
    case 'open_monthly':
      return buildGiveawayConsoleState({
        status: 'open',
        kind: 'monthly',
        prizeTitle: 'RSI Zeus Mk II CL · Sorteo Mensual',
        participantCount: 18,
        totalWeight: 64,
        ticketsSpent: 64,
        entries: monthlyEntries,
      });
    case 'open_public':
      return buildGiveawayConsoleState({
        status: 'open',
        kind: 'public',
        prizeTitle: 'La Caja · Sorteo Público Libre',
        participantCount: 31,
        totalWeight: 31,
        ticketsSpent: 0,
        entries: publicEntries,
      });
    case 'locked':
      return buildGiveawayConsoleState({
        status: 'locked',
        kind: 'monthly',
        prizeTitle: 'RSI Zeus Mk II CL · Sorteo Mensual',
        participantCount: 18,
        totalWeight: 64,
        ticketsSpent: 64,
        entries: monthlyEntries,
      });
    case 'revealed':
      return buildGiveawayConsoleState({
        status: 'revealed',
        kind: 'monthly',
        prizeTitle: 'RSI Zeus Mk II CL · Sorteo Mensual',
        participantCount: 18,
        totalWeight: 64,
        ticketsSpent: 64,
        entries: monthlyEntries,
        winnerDisplayName: 'Valkiria_01',
        winnerWeight: 12,
      });
    case 'cancelled':
      return buildGiveawayConsoleState({
        status: 'cancelled',
        kind: 'monthly',
        prizeTitle: 'RSI Zeus Mk II CL · Sorteo Mensual',
        participantCount: 0,
        totalWeight: 0,
        ticketsSpent: 0,
        entries: [],
      });
    case 'error':
      return buildGiveawayConsoleState({
        status: 'error',
        kind: 'monthly',
        prizeTitle: '',
        participantCount: 0,
        totalWeight: 0,
        ticketsSpent: 0,
        entries: [],
        errorKey: 'arcade.errors.giveawayEngineNotConnected',
      });
  }
}

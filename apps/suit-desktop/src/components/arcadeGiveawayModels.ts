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

const INTEGER_RE = /^-?\d+$/;

function parseIntField(raw: string): number | null {
  const trimmed = raw.trim();
  if (!INTEGER_RE.test(trimmed)) return null;
  const num = Number(trimmed);
  return Number.isSafeInteger(num) ? num : null;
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
/* 1. CARA O CRUZ (Heads or Tails · UEE vs Vanduul)                           */
/* ========================================================================== */

export type CoinScenarioId =
  'idle' | 'lobby' | 'running' | 'safety_delay' | 'reveal' | 'cancelled' | 'error';

export const COIN_CONFIG_BOUNDS = {
  entryFeeQc: { min: 0, max: 100_000 },
  roundDurationSec: { min: 15, max: 120 },
} as const;

export interface CoinConfig {
  entryFeeQc: number;
  roundDurationSec: number;
}

export interface CoinConfigDraft {
  entryFeeQc: string;
  roundDurationSec: string;
}

export type CoinConfigValidation =
  | { ok: true; config: CoinConfig }
  | {
      ok: false;
      field: keyof CoinConfig;
      reason: 'notInteger' | 'outOfRange';
      min: number;
      max: number;
    };

export function validateCoinConfig(draft: CoinConfigDraft): CoinConfigValidation {
  for (const field of ['entryFeeQc', 'roundDurationSec'] as const) {
    const { min, max } = COIN_CONFIG_BOUNDS[field];
    const num = parseIntField(draft[field]);
    if (num === null) return { ok: false, field, reason: 'notInteger', min, max };
    if (num < min || num > max) return { ok: false, field, reason: 'outOfRange', min, max };
  }
  return {
    ok: true,
    config: {
      entryFeeQc: Number(draft.entryFeeQc.trim()),
      roundDurationSec: Number(draft.roundDurationSec.trim()),
    },
  };
}

export interface CoinConsoleState {
  status: ArcadeStatus;
  previewMode: true;
  split: { ueePct: number; vanduulPct: number };
  errorKey: string | null;
  overlay: SanitizedCoinPayload;
}

export function buildCoinConsoleState(
  status: ArcadeStatus,
  rawOverlay: CoinOverlayPayload,
  errorKey: string | null = null,
): CoinConsoleState {
  const effectivePhase: MinigamePhase =
    status === 'cancelled' || status === 'error' ? 'idle' : status;
  const overlay = sanitizeCoinPayload({ ...rawOverlay, phase: effectivePhase });
  return {
    status,
    previewMode: true,
    split: computeCoinPotSplit(overlay.ueePoolQc, overlay.vanduulPoolQc),
    errorKey,
    overlay,
  };
}

export function createCoinPreviewScenario(
  scenario: CoinScenarioId,
  config: CoinConfig = { entryFeeQc: 150, roundDurationSec: 30 },
): CoinConsoleState {
  const ueeCount = 9;
  const vanduulCount = 7;
  const ueePoolQc = ueeCount * config.entryFeeQc;
  const vanduulPoolQc = vanduulCount * config.entryFeeQc;
  const potQc = ueePoolQc + vanduulPoolQc;

  switch (scenario) {
    case 'idle':
      return buildCoinConsoleState('idle', {
        phase: 'idle',
        entryFeeQc: config.entryFeeQc,
        potQc: 0,
        ueeCount: 0,
        vanduulCount: 0,
        ueePoolQc: 0,
        vanduulPoolQc: 0,
        remainingMs: 0,
      });
    case 'lobby':
      return buildCoinConsoleState('lobby', {
        phase: 'lobby',
        entryFeeQc: config.entryFeeQc,
        potQc,
        ueeCount,
        vanduulCount,
        ueePoolQc,
        vanduulPoolQc,
        remainingMs: config.roundDurationSec * 1000,
      });
    case 'running':
      return buildCoinConsoleState('running', {
        phase: 'running',
        entryFeeQc: config.entryFeeQc,
        potQc,
        ueeCount,
        vanduulCount,
        ueePoolQc,
        vanduulPoolQc,
        remainingMs: 6000,
      });
    case 'safety_delay':
      return buildCoinConsoleState('safety_delay', {
        phase: 'safety_delay',
        entryFeeQc: config.entryFeeQc,
        potQc,
        ueeCount,
        vanduulCount,
        ueePoolQc,
        vanduulPoolQc,
        remainingMs: 2500,
      });
    case 'reveal': {
      const share = ueeCount > 0 ? Math.floor(potQc / ueeCount) : 0;
      return buildCoinConsoleState('reveal', {
        phase: 'reveal',
        entryFeeQc: config.entryFeeQc,
        potQc,
        ueeCount,
        vanduulCount,
        ueePoolQc,
        vanduulPoolQc,
        remainingMs: 0,
        winningSide: 'uee',
        winners: [
          { displayName: 'Valkiria_01', payoutQc: share },
          { displayName: 'Orion_K', payoutQc: share },
          { displayName: 'Cometa_Ace', payoutQc: share },
        ],
      });
    }
    case 'cancelled':
      return buildCoinConsoleState('cancelled', {
        phase: 'idle',
        entryFeeQc: config.entryFeeQc,
        potQc: 0,
        ueeCount: 0,
        vanduulCount: 0,
        ueePoolQc: 0,
        vanduulPoolQc: 0,
        remainingMs: 0,
      });
    case 'error':
      return buildCoinConsoleState(
        'error',
        {
          phase: 'idle',
          entryFeeQc: config.entryFeeQc,
          potQc: 0,
          ueeCount: 0,
          vanduulCount: 0,
          ueePoolQc: 0,
          vanduulPoolQc: 0,
          remainingMs: 0,
        },
        'arcade.errors.engineNotConnected',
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
/* 3. QUANTUM RACE (2.5D Pixel-Art Fleet · 3 !turbo per pilot)                */
/* ========================================================================== */

export type RaceScenarioId =
  'idle' | 'lobby' | 'countdown' | 'running' | 'safety_delay' | 'finished' | 'cancelled' | 'error';

export const RACE_CONFIG_BOUNDS = {
  entryFeeQc: { min: 0, max: 100_000 },
  prizeQc: { min: 0, max: 10_000_000 },
} as const;

export interface RaceConfig {
  entryFeeQc: number;
  prizeQc: number;
}

export interface RaceConfigDraft {
  entryFeeQc: string;
  prizeQc: string;
}

export type RaceConfigValidation =
  | { ok: true; config: RaceConfig }
  | {
      ok: false;
      field: keyof RaceConfig;
      reason: 'notInteger' | 'outOfRange';
      min: number;
      max: number;
    };

export function validateRaceConfig(draft: RaceConfigDraft): RaceConfigValidation {
  for (const field of ['entryFeeQc', 'prizeQc'] as const) {
    const { min, max } = RACE_CONFIG_BOUNDS[field];
    const num = parseIntField(draft[field]);
    if (num === null) return { ok: false, field, reason: 'notInteger', min, max };
    if (num < min || num > max) return { ok: false, field, reason: 'outOfRange', min, max };
  }
  return {
    ok: true,
    config: {
      entryFeeQc: Number(draft.entryFeeQc.trim()),
      prizeQc: Number(draft.prizeQc.trim()),
    },
  };
}

export interface RaceConsoleState {
  status: RaceConsoleStatus;
  previewMode: true;
  prizeQc: number;
  errorKey: string | null;
  overlay: SanitizedRacePayload;
  standings: readonly SanitizedRacePilot[];
}

export function buildRaceConsoleState(
  status: RaceConsoleStatus,
  rawOverlay: RaceOverlayPayload,
  prizeQc: number,
  errorKey: string | null = null,
): RaceConsoleState {
  const effectivePhase: RacePhase = status === 'cancelled' || status === 'error' ? 'idle' : status;
  const overlay = sanitizeRacePayload({ ...rawOverlay, phase: effectivePhase });
  return {
    status,
    previewMode: true,
    prizeQc: Math.max(0, Math.floor(prizeQc)),
    errorKey,
    overlay,
    standings: rankRacePilots(overlay.pilots),
  };
}

export function createRacePreviewScenario(
  scenario: RaceScenarioId,
  config: RaceConfig = { entryFeeQc: 100, prizeQc: 3000 },
): RaceConsoleState {
  const prizeLabel = `${config.prizeQc.toLocaleString('es-ES')} QC`;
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
  const podium = [
    {
      rank: 1 as const,
      pilotId: 'p1',
      displayName: 'Cometa_Ace',
      shipId: 'comet',
      prizeQc: Math.round(config.prizeQc * 0.55),
    },
    {
      rank: 2 as const,
      pilotId: 'p2',
      displayName: 'Espectro_7',
      shipId: 'specter',
      prizeQc: Math.round(config.prizeQc * 0.3),
    },
    {
      rank: 3 as const,
      pilotId: 'p3',
      displayName: 'Valkiria_01',
      shipId: 'falcon',
      prizeQc: Math.round(config.prizeQc * 0.15),
    },
  ];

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
        config.prizeQc,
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
        config.prizeQc,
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
        config.prizeQc,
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
        config.prizeQc,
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
        config.prizeQc,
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
        config.prizeQc,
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
        config.prizeQc,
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
        config.prizeQc,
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
    { displayName: 'Valkiria_01', weight: 1, isFollower: true },
    { displayName: 'Visitante_42', weight: 1, isFollower: false },
    { displayName: 'Orion_K', weight: 1, isFollower: true },
    { displayName: 'Piloto_Nuevo', weight: 1, isFollower: false },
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
        prizeTitle: 'Anvil Carrack LTI · Sorteo Mensual',
        participantCount: 19,
        totalWeight: 64,
        ticketsSpent: 64,
        entries: monthlyEntries,
      });
    case 'open_public':
      return buildGiveawayConsoleState({
        status: 'open',
        kind: 'public',
        prizeTitle: 'Starter Pack Mustang Alpha · Sorteo Público',
        participantCount: 34,
        totalWeight: 34,
        ticketsSpent: 0,
        entries: publicEntries,
      });
    case 'locked':
      return buildGiveawayConsoleState({
        status: 'locked',
        kind: 'monthly',
        prizeTitle: 'Anvil Carrack LTI · Sorteo Mensual',
        participantCount: 19,
        totalWeight: 64,
        ticketsSpent: 64,
        entries: monthlyEntries,
      });
    case 'revealed':
      return buildGiveawayConsoleState({
        status: 'revealed',
        kind: 'monthly',
        prizeTitle: 'Anvil Carrack LTI · Sorteo Mensual',
        participantCount: 19,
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
        prizeTitle: 'Anvil Carrack LTI · Sorteo Mensual',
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

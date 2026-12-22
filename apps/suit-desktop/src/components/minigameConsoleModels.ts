import {
  sanitizeDataHackPayload,
  sanitizeMiningPayload,
  type AsteroidContent,
  type AsteroidSlot,
  type DataHackAttempt,
  type DataHackOverlayPayload,
  type MinigamePhase,
  type MiningAsteroid,
  type MiningOverlayPayload,
  type SanitizedDataHackPayload,
  type SanitizedMiningPayload,
} from '@quantum-race/suit-renderers/minigame-models';

export type MinigameStatusKind = 'online' | 'offline' | 'standby' | 'error';

export type ConsoleLifecycleStatus = MinigamePhase | 'cancelled' | 'error';

export type RewardKind = 'qc' | 'tickets';

export interface RewardSpec {
  kind: RewardKind;
  amount: number;
}

export const MINING_SLOTS: readonly AsteroidSlot[] = [1, 2, 3, 4, 5, 6];
export const MINING_TOTAL_ROUNDS = 3;
export const MINING_DISTRIBUTION = {
  gold: 1,
  quantanium: 2,
  empty: 3,
} as const;

export const MINING_CONFIG_BOUNDS = {
  entryCostQc: { min: 0, max: 100_000 },
  prizeQc: { min: 1, max: 10_000_000 },
  prizeTickets: { min: 1, max: 1_000 },
  consolationQc: { min: 0, max: 10_000_000 },
  consolationTickets: { min: 0, max: 1_000 },
  penaltyQc: { min: 0, max: 100_000 },
  roundDurationSec: { min: 15, max: 180 },
} as const;

export const DATAHACK_DEFAULT_DURATION_SEC = 300;
export const DATAHACK_WILDCARDS_TOTAL = 3;
export const DATAHACK_INITIAL_LOCK_MS = 90_000;
export const DATAHACK_COOLDOWN_MS = 90_000;

export const DATAHACK_CONFIG_BOUNDS = {
  entryCostQc: { min: 1, max: 100_000 },
  prizeQc: { min: 1, max: 10_000_000 },
  prizeTickets: { min: 1, max: 1_000 },
  durationSec: { min: 60, max: 600 },
  categoryMaxLen: 40,
} as const;

export interface MiningConfigDraft {
  entryCostQc: string;
  prizeKind: RewardKind;
  prizeAmount: string;
  consolationKind: RewardKind;
  consolationAmount: string;
  penaltyQc: string;
  roundDurationSec: string;
}

export interface MiningConfig {
  entryCostQc: number;
  prize: RewardSpec;
  consolation: RewardSpec;
  penaltyQc: number;
  roundDurationSec: number;
}

export type MiningConfigField =
  'entryCostQc' | 'prizeAmount' | 'consolationAmount' | 'penaltyQc' | 'roundDurationSec';

export type MiningConfigValidation =
  | { ok: true; config: MiningConfig }
  | {
      ok: false;
      field: MiningConfigField;
      reason: 'notInteger' | 'outOfRange' | 'entryNotBelowPrize';
      min?: number;
      max?: number;
    };

export interface DataHackConfigDraft {
  entryCostQc: string;
  prizeKind: RewardKind;
  prizeAmount: string;
  durationSec: string;
  category: string;
}

export interface DataHackConfig {
  entryCostQc: number;
  prize: RewardSpec;
  durationSec: number;
  category: string;
  /** Owner rule: DataHack is strictly follower-only ("Sin Follow no hay Vicio"). */
  followerOnly: true;
}

export type DataHackConfigValidation =
  | { ok: true; config: DataHackConfig }
  | {
      ok: false;
      field: 'entryCostQc' | 'prizeAmount' | 'durationSec' | 'category';
      reason: 'notInteger' | 'outOfRange' | 'tooLong' | 'entryNotBelowPrize';
      min?: number;
      max?: number;
    };

const INTEGER_RE = /^-?\d+$/;

function parseIntField(raw: string): number | null {
  const trimmed = raw.trim();
  if (!INTEGER_RE.test(trimmed)) return null;
  const num = Number(trimmed);
  return Number.isSafeInteger(num) ? num : null;
}

export function formatRewardSpec(reward: RewardSpec, locale: 'es' | 'en' = 'es'): string {
  const formatted = new Intl.NumberFormat(locale === 'en' ? 'en-US' : 'es-ES').format(
    Math.max(0, Math.floor(reward.amount)),
  );
  if (reward.kind === 'tickets') {
    const unit = reward.amount === 1 ? 'Ticket' : 'Tickets';
    return `${formatted} ${unit}`;
  }
  return `${formatted} QC`;
}

/**
 * Owner rule (confirmed 2026-12-15): a Quantanium pick eliminates the player and
 * deducts `min(penaltyQc, availableQc)` so balances never go negative.
 */
export function computeQuantaniumPenalty(availableQc: number, penaltyQc: number): number {
  const safeAvailable = Number.isFinite(availableQc) ? Math.max(0, Math.floor(availableQc)) : 0;
  const safePenalty = Number.isFinite(penaltyQc) ? Math.max(0, Math.floor(penaltyQc)) : 0;
  return Math.min(safeAvailable, safePenalty);
}

export function validateMiningConfig(draft: MiningConfigDraft): MiningConfigValidation {
  const prizeBounds =
    draft.prizeKind === 'tickets'
      ? MINING_CONFIG_BOUNDS.prizeTickets
      : MINING_CONFIG_BOUNDS.prizeQc;
  const consolationBounds =
    draft.consolationKind === 'tickets'
      ? MINING_CONFIG_BOUNDS.consolationTickets
      : MINING_CONFIG_BOUNDS.consolationQc;

  const numericChecks: readonly {
    field: MiningConfigField;
    raw: string;
    min: number;
    max: number;
  }[] = [
    { field: 'entryCostQc', raw: draft.entryCostQc, ...MINING_CONFIG_BOUNDS.entryCostQc },
    { field: 'prizeAmount', raw: draft.prizeAmount, ...prizeBounds },
    { field: 'consolationAmount', raw: draft.consolationAmount, ...consolationBounds },
    { field: 'penaltyQc', raw: draft.penaltyQc, ...MINING_CONFIG_BOUNDS.penaltyQc },
    {
      field: 'roundDurationSec',
      raw: draft.roundDurationSec,
      ...MINING_CONFIG_BOUNDS.roundDurationSec,
    },
  ];

  const values: Partial<Record<MiningConfigField, number>> = {};
  for (const item of numericChecks) {
    const num = parseIntField(item.raw);
    if (num === null) {
      return { ok: false, field: item.field, reason: 'notInteger', min: item.min, max: item.max };
    }
    if (num < item.min || num > item.max) {
      return { ok: false, field: item.field, reason: 'outOfRange', min: item.min, max: item.max };
    }
    values[item.field] = num;
  }

  const entryCostQc = values.entryCostQc ?? 0;
  const prizeAmount = values.prizeAmount ?? 1;
  const consolationAmount = values.consolationAmount ?? 0;
  const penaltyQc = values.penaltyQc ?? 0;
  const roundDurationSec = values.roundDurationSec ?? 45;

  if (draft.prizeKind === 'qc' && entryCostQc >= prizeAmount) {
    return { ok: false, field: 'entryCostQc', reason: 'entryNotBelowPrize' };
  }

  return {
    ok: true,
    config: {
      entryCostQc,
      prize: { kind: draft.prizeKind, amount: prizeAmount },
      consolation: { kind: draft.consolationKind, amount: consolationAmount },
      penaltyQc,
      roundDurationSec,
    },
  };
}

export function validateDataHackConfig(draft: DataHackConfigDraft): DataHackConfigValidation {
  const entryNum = parseIntField(draft.entryCostQc);
  if (entryNum === null) {
    return {
      ok: false,
      field: 'entryCostQc',
      reason: 'notInteger',
      ...DATAHACK_CONFIG_BOUNDS.entryCostQc,
    };
  }
  if (
    entryNum < DATAHACK_CONFIG_BOUNDS.entryCostQc.min ||
    entryNum > DATAHACK_CONFIG_BOUNDS.entryCostQc.max
  ) {
    return {
      ok: false,
      field: 'entryCostQc',
      reason: 'outOfRange',
      ...DATAHACK_CONFIG_BOUNDS.entryCostQc,
    };
  }

  const prizeBounds =
    draft.prizeKind === 'tickets'
      ? DATAHACK_CONFIG_BOUNDS.prizeTickets
      : DATAHACK_CONFIG_BOUNDS.prizeQc;
  const prizeNum = parseIntField(draft.prizeAmount);
  if (prizeNum === null) {
    return {
      ok: false,
      field: 'prizeAmount',
      reason: 'notInteger',
      ...prizeBounds,
    };
  }
  if (prizeNum < prizeBounds.min || prizeNum > prizeBounds.max) {
    return {
      ok: false,
      field: 'prizeAmount',
      reason: 'outOfRange',
      ...prizeBounds,
    };
  }

  if (draft.prizeKind === 'qc' && entryNum >= prizeNum) {
    return { ok: false, field: 'entryCostQc', reason: 'entryNotBelowPrize' };
  }

  const durNum = parseIntField(draft.durationSec);
  if (durNum === null) {
    return {
      ok: false,
      field: 'durationSec',
      reason: 'notInteger',
      ...DATAHACK_CONFIG_BOUNDS.durationSec,
    };
  }
  if (
    durNum < DATAHACK_CONFIG_BOUNDS.durationSec.min ||
    durNum > DATAHACK_CONFIG_BOUNDS.durationSec.max
  ) {
    return {
      ok: false,
      field: 'durationSec',
      reason: 'outOfRange',
      ...DATAHACK_CONFIG_BOUNDS.durationSec,
    };
  }

  const category = draft.category.trim();
  if (category.length > DATAHACK_CONFIG_BOUNDS.categoryMaxLen) {
    return {
      ok: false,
      field: 'category',
      reason: 'tooLong',
      max: DATAHACK_CONFIG_BOUNDS.categoryMaxLen,
    };
  }

  return {
    ok: true,
    config: {
      entryCostQc: entryNum,
      prize: { kind: draft.prizeKind, amount: prizeNum },
      durationSec: durNum,
      category,
      followerOnly: true,
    },
  };
}

/** Verifies the owner-approved Minería Loca distribution (1 gold, 2 quantanium, 3 empty). */
export function hasValidMiningDistribution(asteroids: readonly MiningAsteroid[]): boolean {
  if (asteroids.length !== 6) return false;
  let gold = 0;
  let quantanium = 0;
  let empty = 0;
  for (const a of asteroids) {
    if (a.content === 'gold') gold += 1;
    else if (a.content === 'quantanium') quantanium += 1;
    else if (a.content === 'empty') empty += 1;
  }
  return (
    gold === MINING_DISTRIBUTION.gold &&
    quantanium === MINING_DISTRIBUTION.quantanium &&
    empty === MINING_DISTRIBUTION.empty
  );
}

export function lifecycleBadgeKind(status: ConsoleLifecycleStatus): MinigameStatusKind {
  switch (status) {
    case 'running':
    case 'reveal':
      return 'online';
    case 'lobby':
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

/* ========================================================================== */
/* MINERÍA LOCA — Desktop Console State & Deterministic Preview Scenarios     */
/* ========================================================================== */

export type MiningScenarioId =
  | 'idle'
  | 'lobby'
  | 'round1_picks'
  | 'safety_delay'
  | 'round1_reveal'
  | 'round3_finished'
  | 'round3_consolation'
  | 'cancelled'
  | 'error';

export type MiningSettlementKind = 'none' | 'nugget_winners' | 'consolation_survivors';

export interface MiningConsoleState {
  status: ConsoleLifecycleStatus;
  previewMode: true;
  sessionId: string | null;
  entryCostQc: number;
  prize: RewardSpec;
  consolation: RewardSpec;
  penaltyQc: number;
  settlementKind: MiningSettlementKind;
  survivorCount: number;
  eliminatedCount: number;
  errorKey: string | null;
  cancelReason: string | null;
  overlay: SanitizedMiningPayload;
}

export const DEFAULT_MINING_CONFIG: MiningConfig = {
  entryCostQc: 100,
  prize: { kind: 'qc', amount: 2500 },
  consolation: { kind: 'tickets', amount: 1 },
  penaltyQc: 150,
  roundDurationSec: 45,
};

/**
 * Defense-in-depth wrapper ensuring public console state NEVER exposes
 * asteroid contents or round winners prior to `reveal` / `finished`.
 */
export function buildMiningConsoleState(
  status: ConsoleLifecycleStatus,
  rawOverlay: MiningOverlayPayload,
  meta: {
    sessionId: string | null;
    entryCostQc: number;
    prize: RewardSpec;
    consolation: RewardSpec;
    penaltyQc: number;
    settlementKind?: MiningSettlementKind;
    survivorCount: number;
    eliminatedCount: number;
    errorKey?: string | null;
    cancelReason?: string | null;
  },
): MiningConsoleState {
  const effectivePhase: MinigamePhase =
    status === 'cancelled' || status === 'error' ? 'idle' : status;
  const sanitized = sanitizeMiningPayload({
    ...rawOverlay,
    phase: effectivePhase,
  });

  return {
    status,
    previewMode: true,
    sessionId: meta.sessionId,
    entryCostQc: Math.max(0, Math.floor(meta.entryCostQc)),
    prize: { kind: meta.prize.kind, amount: Math.max(0, Math.floor(meta.prize.amount)) },
    consolation: {
      kind: meta.consolation.kind,
      amount: Math.max(0, Math.floor(meta.consolation.amount)),
    },
    penaltyQc: Math.max(0, Math.floor(meta.penaltyQc)),
    settlementKind:
      effectivePhase === 'reveal' || effectivePhase === 'finished'
        ? (meta.settlementKind ?? 'none')
        : 'none',
    survivorCount: Math.max(0, Math.floor(meta.survivorCount)),
    eliminatedCount: Math.max(0, Math.floor(meta.eliminatedCount)),
    errorKey: meta.errorKey ?? null,
    cancelReason: meta.cancelReason ?? null,
    overlay: sanitized,
  };
}

function hiddenAsteroids(minersBySlot: readonly number[]): MiningAsteroid[] {
  return MINING_SLOTS.map((slot, idx) => ({
    slot,
    label: `AST-0${slot}`,
    minersCount: minersBySlot[idx] ?? 0,
    instabilityPct: 18 + ((slot * 13) % 64),
    content: 'hidden' as AsteroidContent,
  }));
}

function revealedRoundAsteroids(
  minersBySlot: readonly number[],
  goldSlot: AsteroidSlot,
  quantaniumSlots: readonly [AsteroidSlot, AsteroidSlot],
): MiningAsteroid[] {
  return MINING_SLOTS.map((slot, idx) => {
    const content: AsteroidContent =
      slot === goldSlot
        ? 'gold'
        : slot === quantaniumSlots[0] || slot === quantaniumSlots[1]
          ? 'quantanium'
          : 'empty';
    return {
      slot,
      label: `AST-0${slot}`,
      minersCount: minersBySlot[idx] ?? 0,
      instabilityPct: content === 'quantanium' ? 92 : content === 'gold' ? 38 : 16,
      content,
    };
  });
}

export function createMiningPreviewScenario(
  scenario: MiningScenarioId,
  config: MiningConfig = DEFAULT_MINING_CONFIG,
): MiningConsoleState {
  const prizeLabel = formatRewardSpec(config.prize, 'es');
  const potQc = config.prize.kind === 'qc' ? config.prize.amount : 0;

  switch (scenario) {
    case 'idle':
      return buildMiningConsoleState(
        'idle',
        {
          phase: 'idle',
          round: 1,
          totalRounds: MINING_TOTAL_ROUNDS,
          participantCount: 0,
          remainingMs: 0,
          potQc,
          prizeLabel,
          asteroids: hiddenAsteroids([0, 0, 0, 0, 0, 0]),
          roundWinners: [],
        },
        {
          sessionId: null,
          entryCostQc: config.entryCostQc,
          prize: config.prize,
          consolation: config.consolation,
          penaltyQc: config.penaltyQc,
          survivorCount: 0,
          eliminatedCount: 0,
        },
      );

    case 'lobby':
      return buildMiningConsoleState(
        'lobby',
        {
          phase: 'lobby',
          round: 1,
          totalRounds: MINING_TOTAL_ROUNDS,
          participantCount: 14,
          remainingMs: 30_000,
          potQc,
          prizeLabel,
          asteroids: hiddenAsteroids([0, 0, 0, 0, 0, 0]),
          roundWinners: [],
        },
        {
          sessionId: 'preview-mining-01',
          entryCostQc: config.entryCostQc,
          prize: config.prize,
          consolation: config.consolation,
          penaltyQc: config.penaltyQc,
          survivorCount: 14,
          eliminatedCount: 0,
        },
      );

    case 'round1_picks':
      return buildMiningConsoleState(
        'running',
        {
          phase: 'running',
          round: 1,
          totalRounds: MINING_TOTAL_ROUNDS,
          participantCount: 18,
          remainingMs: config.roundDurationSec * 1000 - 12_000,
          potQc,
          prizeLabel,
          asteroids: hiddenAsteroids([4, 3, 2, 5, 3, 1]),
          roundWinners: [],
        },
        {
          sessionId: 'preview-mining-01',
          entryCostQc: config.entryCostQc,
          prize: config.prize,
          consolation: config.consolation,
          penaltyQc: config.penaltyQc,
          survivorCount: 18,
          eliminatedCount: 0,
        },
      );

    case 'safety_delay':
      return buildMiningConsoleState(
        'safety_delay',
        {
          phase: 'safety_delay',
          round: 1,
          totalRounds: MINING_TOTAL_ROUNDS,
          participantCount: 18,
          remainingMs: 3000,
          potQc,
          prizeLabel,
          asteroids: hiddenAsteroids([4, 3, 2, 5, 3, 1]),
          roundWinners: [],
        },
        {
          sessionId: 'preview-mining-01',
          entryCostQc: config.entryCostQc,
          prize: config.prize,
          consolation: config.consolation,
          penaltyQc: config.penaltyQc,
          survivorCount: 18,
          eliminatedCount: 0,
        },
      );

    case 'round1_reveal':
      return buildMiningConsoleState(
        'reveal',
        {
          phase: 'reveal',
          round: 1,
          totalRounds: MINING_TOTAL_ROUNDS,
          participantCount: 18,
          remainingMs: 0,
          potQc,
          prizeLabel,
          // Nobody chose gold slot 6 on round 1 -> empty miners advance to round 2; Quantanium miners eliminated.
          asteroids: revealedRoundAsteroids([4, 3, 4, 4, 3, 0], 6, [2, 5]),
          roundWinners: [],
        },
        {
          sessionId: 'preview-mining-01',
          entryCostQc: config.entryCostQc,
          prize: config.prize,
          consolation: config.consolation,
          penaltyQc: config.penaltyQc,
          settlementKind: 'none',
          survivorCount: 12,
          eliminatedCount: 6,
        },
      );

    case 'round3_finished':
      return buildMiningConsoleState(
        'finished',
        {
          phase: 'finished',
          round: 2,
          totalRounds: MINING_TOTAL_ROUNDS,
          participantCount: 18,
          remainingMs: 0,
          potQc,
          prizeLabel,
          // Nugget found -> game ends immediately; ONLY nugget finders receive the full prize (no consolation).
          asteroids: revealedRoundAsteroids([2, 1, 2, 2, 1, 0], 1, [3, 5]),
          roundWinners: [
            {
              displayName: 'Valkiria_01',
              rewardQc: config.prize.kind === 'qc' ? config.prize.amount : 0,
            },
            {
              displayName: 'Cometa_Ace',
              rewardQc: config.prize.kind === 'qc' ? config.prize.amount : 0,
            },
          ],
        },
        {
          sessionId: 'preview-mining-01',
          entryCostQc: config.entryCostQc,
          prize: config.prize,
          consolation: config.consolation,
          penaltyQc: config.penaltyQc,
          settlementKind: 'nugget_winners',
          survivorCount: 2,
          eliminatedCount: 16,
        },
      );

    case 'round3_consolation':
      return buildMiningConsoleState(
        'finished',
        {
          phase: 'finished',
          round: 3,
          totalRounds: MINING_TOTAL_ROUNDS,
          participantCount: 18,
          remainingMs: 0,
          potQc: config.consolation.kind === 'qc' ? config.consolation.amount : 0,
          prizeLabel: formatRewardSpec(config.consolation, 'es'),
          // After round 3 with 0 miners on gold slot 6 -> remaining survivors receive the consolation reward.
          asteroids: revealedRoundAsteroids([2, 1, 1, 1, 1, 0], 6, [3, 5]),
          roundWinners: [
            {
              displayName: 'Valkiria_01',
              rewardQc: config.consolation.kind === 'qc' ? config.consolation.amount : 0,
            },
            {
              displayName: 'Orion_K',
              rewardQc: config.consolation.kind === 'qc' ? config.consolation.amount : 0,
            },
          ],
        },
        {
          sessionId: 'preview-mining-01',
          entryCostQc: config.entryCostQc,
          prize: config.prize,
          consolation: config.consolation,
          penaltyQc: config.penaltyQc,
          settlementKind: 'consolation_survivors',
          survivorCount: 4,
          eliminatedCount: 14,
        },
      );

    case 'cancelled':
      return buildMiningConsoleState(
        'cancelled',
        {
          phase: 'idle',
          round: 1,
          totalRounds: MINING_TOTAL_ROUNDS,
          participantCount: 0,
          remainingMs: 0,
          potQc,
          prizeLabel,
          asteroids: hiddenAsteroids([0, 0, 0, 0, 0, 0]),
          roundWinners: [],
        },
        {
          sessionId: null,
          entryCostQc: config.entryCostQc,
          prize: config.prize,
          consolation: config.consolation,
          penaltyQc: config.penaltyQc,
          survivorCount: 0,
          eliminatedCount: 0,
          cancelReason: 'operatorCancelledPreview',
        },
      );

    case 'error':
      return buildMiningConsoleState(
        'error',
        {
          phase: 'idle',
          round: 1,
          totalRounds: MINING_TOTAL_ROUNDS,
          participantCount: 0,
          remainingMs: 0,
          potQc,
          prizeLabel,
          asteroids: hiddenAsteroids([0, 0, 0, 0, 0, 0]),
          roundWinners: [],
        },
        {
          sessionId: null,
          entryCostQc: config.entryCostQc,
          prize: config.prize,
          consolation: config.consolation,
          penaltyQc: config.penaltyQc,
          survivorCount: 0,
          eliminatedCount: 0,
          errorKey: 'minigames.errors.engineNotConnected',
        },
      );
  }
}

/* ========================================================================== */
/* DATAHACK — Desktop Console State & Deterministic Preview Scenarios         */
/* ========================================================================== */

export type DataHackScenarioId =
  | 'idle'
  | 'lobby'
  | 'running_locked'
  | 'running_wildcard_ready'
  | 'running_cooldown'
  | 'safety_delay'
  | 'reveal'
  | 'finished'
  | 'no_winner'
  | 'cancelled'
  | 'error';

export interface DataHackConsoleState {
  status: ConsoleLifecycleStatus;
  previewMode: true;
  sessionId: string | null;
  entryCostQc: number;
  followerOnly: true;
  prize: RewardSpec;
  durationSec: number;
  wildcardLockRemainingMs: number;
  wildcardCooldownRemainingMs: number;
  errorKey: string | null;
  cancelReason: string | null;
  overlay: SanitizedDataHackPayload;
}

export const DEFAULT_DATAHACK_CONFIG: DataHackConfig = {
  entryCostQc: 50,
  prize: { kind: 'qc', amount: 1500 },
  durationSec: DATAHACK_DEFAULT_DURATION_SEC,
  category: 'PROPULSIÓN / DRIVE',
  followerOnly: true,
};

export function canTriggerDataHackWildcard(state: DataHackConsoleState): boolean {
  return (
    state.status === 'running' &&
    state.overlay.wildcardsUsed < state.overlay.wildcardsTotal &&
    state.wildcardLockRemainingMs <= 0 &&
    state.wildcardCooldownRemainingMs <= 0
  );
}

/**
 * Defense-in-depth wrapper ensuring public DataHack console state NEVER exposes
 * `revealedWord`, `winnerDisplayName`, or attempt `matched` flags before `reveal` / `finished`.
 */
export function buildDataHackConsoleState(
  status: ConsoleLifecycleStatus,
  rawOverlay: DataHackOverlayPayload,
  meta: {
    sessionId: string | null;
    entryCostQc: number;
    prize: RewardSpec;
    durationSec: number;
    wildcardLockRemainingMs?: number;
    wildcardCooldownRemainingMs?: number;
    errorKey?: string | null;
    cancelReason?: string | null;
  },
): DataHackConsoleState {
  const effectivePhase: MinigamePhase =
    status === 'cancelled' || status === 'error' ? 'idle' : status;
  const lockMs = Math.max(0, Math.floor(meta.wildcardLockRemainingMs ?? 0));
  const cooldownMs = Math.max(0, Math.floor(meta.wildcardCooldownRemainingMs ?? 0));
  const sanitized = sanitizeDataHackPayload({
    ...rawOverlay,
    phase: effectivePhase,
    wildcardLockRemainingMs: lockMs,
    wildcardCooldownRemainingMs: cooldownMs,
  });

  return {
    status,
    previewMode: true,
    sessionId: meta.sessionId,
    entryCostQc: Math.max(1, Math.floor(meta.entryCostQc)),
    followerOnly: true,
    prize: { ...meta.prize, amount: Math.max(1, Math.floor(meta.prize.amount)) },
    durationSec: Math.max(60, Math.floor(meta.durationSec)),
    wildcardLockRemainingMs: lockMs,
    wildcardCooldownRemainingMs: cooldownMs,
    errorKey: meta.errorKey ?? null,
    cancelReason: meta.cancelReason ?? null,
    overlay: sanitized,
  };
}

const PREVIEW_ATTEMPTS_PENDING: readonly DataHackAttempt[] = [
  { displayName: 'Kestrel_9', guess: 'QUASAR' },
  { displayName: 'Vega_Prime', guess: 'QUARTZ' },
  { displayName: 'Draco_Zero', guess: 'CARRACK' },
];

const PREVIEW_ATTEMPTS_REVEALED: readonly DataHackAttempt[] = [
  { displayName: 'Kestrel_9', guess: 'QUASAR', matched: false },
  { displayName: 'Orion_K', guess: 'QUANTUM', matched: true },
  { displayName: 'Vega_Prime', guess: 'QUARTZ', matched: false },
];

export function createDataHackPreviewScenario(
  scenario: DataHackScenarioId,
  config: DataHackConfig = DEFAULT_DATAHACK_CONFIG,
): DataHackConsoleState {
  const prizeLabel = formatRewardSpec(config.prize);
  const category = config.category || 'PROPULSIÓN / DRIVE';

  switch (scenario) {
    case 'idle':
      return buildDataHackConsoleState(
        'idle',
        {
          phase: 'idle',
          round: 1,
          totalRounds: 1,
          participantCount: 0,
          remainingMs: 0,
          prizeLabel,
          category,
          maskedPattern: '_ _ _ _ _ _ _',
          wildcardsUsed: 0,
          wildcardsTotal: DATAHACK_WILDCARDS_TOTAL,
          revealedLetters: [],
          recentAttempts: [],
          revealedWord: null,
          winnerDisplayName: null,
        },
        {
          sessionId: null,
          entryCostQc: config.entryCostQc,
          prize: config.prize,
          durationSec: config.durationSec,
        },
      );

    case 'lobby':
      return buildDataHackConsoleState(
        'lobby',
        {
          phase: 'lobby',
          round: 1,
          totalRounds: 1,
          participantCount: 11,
          remainingMs: 25_000,
          prizeLabel,
          category,
          maskedPattern: '_ _ _ _ _ _ _',
          wildcardsUsed: 0,
          wildcardsTotal: DATAHACK_WILDCARDS_TOTAL,
          revealedLetters: [],
          recentAttempts: [],
          revealedWord: null,
          winnerDisplayName: null,
        },
        {
          sessionId: 'preview-hack-01',
          entryCostQc: config.entryCostQc,
          prize: config.prize,
          durationSec: config.durationSec,
          wildcardLockRemainingMs: DATAHACK_INITIAL_LOCK_MS,
        },
      );

    case 'running_locked':
      return buildDataHackConsoleState(
        'running',
        {
          phase: 'running',
          round: 1,
          totalRounds: 1,
          participantCount: 16,
          remainingMs: config.durationSec * 1000 - 35_000,
          prizeLabel,
          category,
          maskedPattern: '_ _ _ _ _ _ _',
          wildcardsUsed: 0,
          wildcardsTotal: DATAHACK_WILDCARDS_TOTAL,
          revealedLetters: [],
          recentAttempts: PREVIEW_ATTEMPTS_PENDING,
          revealedWord: null,
          winnerDisplayName: null,
        },
        {
          sessionId: 'preview-hack-01',
          entryCostQc: config.entryCostQc,
          prize: config.prize,
          durationSec: config.durationSec,
          wildcardLockRemainingMs: 55_000,
        },
      );

    case 'running_wildcard_ready':
      return buildDataHackConsoleState(
        'running',
        {
          phase: 'running',
          round: 1,
          totalRounds: 1,
          participantCount: 21,
          remainingMs: config.durationSec * 1000 - 95_000,
          prizeLabel,
          category,
          maskedPattern: '_ U _ _ _ U _',
          wildcardsUsed: 1,
          wildcardsTotal: DATAHACK_WILDCARDS_TOTAL,
          revealedLetters: ['U'],
          recentAttempts: PREVIEW_ATTEMPTS_PENDING,
          revealedWord: null,
          winnerDisplayName: null,
        },
        {
          sessionId: 'preview-hack-01',
          entryCostQc: config.entryCostQc,
          prize: config.prize,
          durationSec: config.durationSec,
          wildcardLockRemainingMs: 0,
          wildcardCooldownRemainingMs: 0,
        },
      );

    case 'running_cooldown':
      return buildDataHackConsoleState(
        'running',
        {
          phase: 'running',
          round: 1,
          totalRounds: 1,
          participantCount: 24,
          remainingMs: config.durationSec * 1000 - 150_000,
          prizeLabel,
          category,
          maskedPattern: '_ U _ _ T U _',
          wildcardsUsed: 2,
          wildcardsTotal: DATAHACK_WILDCARDS_TOTAL,
          revealedLetters: ['U', 'T'],
          recentAttempts: PREVIEW_ATTEMPTS_PENDING,
          revealedWord: null,
          winnerDisplayName: null,
        },
        {
          sessionId: 'preview-hack-01',
          entryCostQc: config.entryCostQc,
          prize: config.prize,
          durationSec: config.durationSec,
          wildcardLockRemainingMs: 0,
          wildcardCooldownRemainingMs: 62_000,
        },
      );

    case 'safety_delay':
      return buildDataHackConsoleState(
        'safety_delay',
        {
          phase: 'safety_delay',
          round: 1,
          totalRounds: 1,
          participantCount: 24,
          remainingMs: 2500,
          prizeLabel,
          category,
          maskedPattern: 'Q U _ _ T U _',
          wildcardsUsed: 3,
          wildcardsTotal: DATAHACK_WILDCARDS_TOTAL,
          revealedLetters: ['U', 'T', 'Q'],
          recentAttempts: PREVIEW_ATTEMPTS_PENDING,
          revealedWord: null,
          winnerDisplayName: null,
        },
        {
          sessionId: 'preview-hack-01',
          entryCostQc: config.entryCostQc,
          prize: config.prize,
          durationSec: config.durationSec,
        },
      );

    case 'reveal':
      return buildDataHackConsoleState(
        'reveal',
        {
          phase: 'reveal',
          round: 1,
          totalRounds: 1,
          participantCount: 24,
          remainingMs: 0,
          prizeLabel,
          category,
          maskedPattern: 'Q U A N T U M',
          wildcardsUsed: 3,
          wildcardsTotal: DATAHACK_WILDCARDS_TOTAL,
          revealedLetters: ['U', 'T', 'Q'],
          recentAttempts: PREVIEW_ATTEMPTS_REVEALED,
          revealedWord: 'QUANTUM',
          winnerDisplayName: 'Orion_K',
        },
        {
          sessionId: 'preview-hack-01',
          entryCostQc: config.entryCostQc,
          prize: config.prize,
          durationSec: config.durationSec,
        },
      );

    case 'no_winner':
    case 'finished':
      return buildDataHackConsoleState(
        'finished',
        {
          phase: 'finished',
          round: 1,
          totalRounds: 1,
          participantCount: 24,
          remainingMs: 0,
          prizeLabel,
          category,
          maskedPattern: 'Q U A N T U M',
          wildcardsUsed: 3,
          wildcardsTotal: DATAHACK_WILDCARDS_TOTAL,
          revealedLetters: ['U', 'T', 'Q'],
          recentAttempts:
            scenario === 'no_winner' ? PREVIEW_ATTEMPTS_PENDING : PREVIEW_ATTEMPTS_REVEALED,
          revealedWord: 'QUANTUM',
          winnerDisplayName: scenario === 'no_winner' ? null : 'Orion_K',
        },
        {
          sessionId: 'preview-hack-01',
          entryCostQc: config.entryCostQc,
          prize: config.prize,
          durationSec: config.durationSec,
        },
      );

    case 'cancelled':
      return buildDataHackConsoleState(
        'cancelled',
        {
          phase: 'idle',
          round: 1,
          totalRounds: 1,
          participantCount: 0,
          remainingMs: 0,
          prizeLabel,
          category,
          maskedPattern: '_ _ _ _ _ _ _',
          wildcardsUsed: 0,
          wildcardsTotal: DATAHACK_WILDCARDS_TOTAL,
          revealedLetters: [],
          recentAttempts: [],
          revealedWord: null,
          winnerDisplayName: null,
        },
        {
          sessionId: null,
          entryCostQc: config.entryCostQc,
          prize: config.prize,
          durationSec: config.durationSec,
          cancelReason: 'operatorCancelledPreview',
        },
      );

    case 'error':
      return buildDataHackConsoleState(
        'error',
        {
          phase: 'idle',
          round: 1,
          totalRounds: 1,
          participantCount: 0,
          remainingMs: 0,
          prizeLabel,
          category,
          maskedPattern: '_ _ _ _ _ _ _',
          wildcardsUsed: 0,
          wildcardsTotal: DATAHACK_WILDCARDS_TOTAL,
          revealedLetters: [],
          recentAttempts: [],
          revealedWord: null,
          winnerDisplayName: null,
        },
        {
          sessionId: null,
          entryCostQc: config.entryCostQc,
          prize: config.prize,
          durationSec: config.durationSec,
          errorKey: 'minigames.errors.engineNotConnected',
        },
      );
  }
}

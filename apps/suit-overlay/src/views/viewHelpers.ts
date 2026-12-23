import {
  computeCoinCountSplit,
  formatRewardValue,
  formatTimerSeconds,
  type CoinEndReason,
  type SanitizedCoinPayload,
  type SanitizedDataHackPayload,
  type SanitizedMiningPayload,
} from '@quantum-race/suit-renderers/minigame-models';
import {
  resolveRaceTrackTheme,
  type RaceTrackSize,
  type SanitizedRacePayload,
  type SanitizedRacePodiumEntry,
} from '@quantum-race/suit-renderers/race-model';
import { isSafeMediaUrl, sanitizeGiveawayPayload, type GiveawayPayload } from '../protocol';
import { computeBannerUrgency, type BannerUrgency } from './arcadeOverlayHelpers';

export type OverlayLang = 'es' | 'en';

export const TRACK_SIZE_BADGES: Record<RaceTrackSize, string> = {
  small: 'S',
  medium: 'M',
  large: 'L',
  xl: 'XL',
};

const COIN_CANCEL_COPY: Record<OverlayLang, Record<CoinEndReason, string>> = {
  es: {
    owner: 'Cancelada por el streamer · 0 pagos',
    paused: 'Cancelada: recompensas en pausa · 0 pagos',
    payoutFailed: 'Cancelada: pago revertido · 0 pagos',
    offline: 'Cancelada: la emisión se cortó · 0 pagos',
  },
  en: {
    owner: 'Cancelled by streamer · 0 payouts',
    paused: 'Cancelled: rewards were paused · 0 payouts',
    payoutFailed: 'Cancelled: payout rolled back · 0 payouts',
    offline: 'Cancelled: stream went offline · 0 payouts',
  },
};

export interface CoinPresentation {
  rewardBadge: string;
  split: { ueePct: number; vanduulPct: number };
  isTie: boolean;
  isCancelled: boolean;
  cancelledBanner: string | null;
  awardedSummary: string | null;
  medallionLabel: string;
  winners: ReadonlyArray<{ displayName: string; payoutText: string }>;
}

/** Pure ADR-0023 §9 presentation model for Heads or Tails (no entry fee, tie pays nobody). */
export function buildCoinPresentation(
  active: SanitizedCoinPayload,
  lang: OverlayLang,
): CoinPresentation {
  const split = computeCoinCountSplit(active.ueeCount, active.vanduulCount);
  const side = active.winningSide;
  const isCancelled = Boolean(active.cancelled);
  const isTie = !isCancelled && active.outcome === 'tie';
  const isNoVotes = isTie && active.ueeCount === 0 && active.vanduulCount === 0;
  const rewardCore =
    active.rewardLabel ??
    (active.rewardAmount > 0
      ? formatRewardValue(active.rewardAmount, active.rewardKind, lang)
      : active.potQc > 0
        ? formatRewardValue(active.potQc, 'qc', lang)
        : formatRewardValue(0, active.rewardKind, lang));
  const rewardBadge = `${rewardCore} ${lang === 'en' ? '/ winner' : '/ ganador'}`;

  const cancelledBanner = isCancelled ? COIN_CANCEL_COPY[lang][active.endReason ?? 'owner'] : null;

  const medallionLabel = isCancelled
    ? lang === 'en'
      ? 'ROUND CANCELLED'
      : 'RONDA CANCELADA'
    : isNoVotes
      ? lang === 'en'
        ? 'NO VOTES · NO PAYOUT'
        : 'SIN VOTOS · NADIE COBRA'
      : isTie
        ? lang === 'en'
          ? 'TIE · NO PAYOUT'
          : 'EMPATE · NADIE COBRA'
        : side === 'uee'
          ? lang === 'en'
            ? 'UEE · HEADS'
            : 'UEE · CARA'
          : side === 'vanduul'
            ? lang === 'en'
              ? 'VANDUUL · TAILS'
              : 'VANDUUL · CRUZ'
            : active.phase === 'safety_delay'
              ? lang === 'en'
                ? 'VERIFYING'
                : 'VERIFICANDO'
              : 'UEE / VANDUUL';

  const winners =
    isTie || isCancelled
      ? []
      : active.winners.map((w) => ({
          displayName: w.displayName,
          payoutText:
            w.rewardLabel ??
            formatRewardValue(
              w.payoutAmount ?? w.payoutQc,
              w.payoutKind ?? active.rewardKind,
              lang,
            ),
        }));

  const awardedCount = !isTie && !isCancelled && side ? (active.awardedCount ?? 0) : 0;
  const awardedSummary =
    awardedCount > 0 && winners.length === 0
      ? lang === 'en'
        ? `${awardedCount.toLocaleString('en')} ${awardedCount === 1 ? 'winner' : 'winners'} · +${rewardCore} each`
        : `${awardedCount.toLocaleString('es')} ${awardedCount === 1 ? 'ganador' : 'ganadores'} · +${rewardCore} c/u`
      : null;

  return {
    rewardBadge,
    split,
    isTie,
    isCancelled,
    cancelledBanner,
    awardedSummary,
    medallionLabel,
    winners,
  };
}

export interface MiningPresentation {
  commandHint: string;
  penaltyBadge: string | null;
  consolationText: string | null;
  winners: ReadonlyArray<{
    key: string;
    displayName: string;
    rewardText: string;
    isConsolation: boolean;
    suffix: string;
  }>;
}

/** Pure ADR-0023 §9 presentation model for Minería Loca (`!1 … !6`, QC/Tickets + consolation). */
export function buildMiningPresentation(
  active: SanitizedMiningPayload,
  lang: OverlayLang,
): MiningPresentation {
  const commandHint =
    lang === 'en'
      ? 'Type !1 … !6 in Twitch chat to lock your extraction beam.'
      : 'Escribe !1 … !6 en el chat de Twitch para fijar tu láser de extracción.';
  const penaltyBadge =
    active.penaltyQc !== undefined && active.penaltyQc > 0 ? `-${active.penaltyQc} QC` : null;
  const consolationText = active.consolationLabel
    ? `${lang === 'en' ? 'Survivor' : 'Consolación'}: ${active.consolationLabel}`
    : null;

  const winners = active.roundWinners.map((w) => {
    const isConsolation = Boolean(w.isConsolation);
    const rewardText =
      w.rewardLabel ??
      formatRewardValue(
        w.rewardAmount ?? w.rewardQc,
        w.rewardKind ?? active.prizeKind ?? 'qc',
        lang,
      );
    return {
      key: `${w.displayName}-${isConsolation ? 'c' : 'g'}`,
      displayName: w.displayName,
      rewardText,
      isConsolation,
      suffix: isConsolation ? (lang === 'en' ? ' · SURVIVOR' : ' · CONSOLACIÓN') : '',
    };
  });

  return { commandHint, penaltyBadge, consolationText, winners };
}

export interface DataHackPresentation {
  entryCostBadge: string | null;
  followerBadge: string | null;
  wildcardStatus: { tone: 'warn' | 'ready'; label: string } | null;
}

/** Pure ADR-0023 §9 presentation model for DataHack (entry fee, followers-only, 90 s `!letra` timers). */
export function buildDataHackPresentation(
  active: SanitizedDataHackPayload,
  lang: OverlayLang,
): DataHackPresentation {
  const entryCostBadge =
    active.entryCostQc !== undefined && active.entryCostQc > 0
      ? `${lang === 'en' ? 'Entry' : 'Entrada'}: ${active.entryCostQc} QC`
      : null;
  const followerBadge = active.followerOnly
    ? lang === 'en'
      ? 'FOLLOWERS ONLY'
      : 'SOLO SEGUIDORES'
    : null;

  let wildcardStatus: DataHackPresentation['wildcardStatus'] = null;
  if (active.phase === 'running' && active.wildcardsUsed < active.wildcardsTotal) {
    if (active.wildcardLockRemainingMs) {
      wildcardStatus = {
        tone: 'warn',
        label: `${lang === 'en' ? 'LOCK' : 'BLOQUEO'} ${formatTimerSeconds(active.wildcardLockRemainingMs)}`,
      };
    } else if (active.wildcardCooldownRemainingMs) {
      wildcardStatus = {
        tone: 'warn',
        label: `${lang === 'en' ? 'COOLDOWN' : 'ESPERA'} ${formatTimerSeconds(active.wildcardCooldownRemainingMs)}`,
      };
    } else {
      wildcardStatus = {
        tone: 'ready',
        label: lang === 'en' ? 'READY' : 'LISTO',
      };
    }
  }

  return { entryCostBadge, followerBadge, wildcardStatus };
}

/** Pure ADR-0023 §9 podium prize formatter (QC, Tickets, or 1st-place-only La Caja). */
export function formatRacePodiumPrize(
  entry: SanitizedRacePodiumEntry,
  fallbackKind: SanitizedRacePayload['prizeKind'],
  lang: OverlayLang,
): string | null {
  if (entry.prizeLabel) return entry.prizeLabel;
  // ADR-0023 §9: La Caja applies exclusively to 1st place.
  const safeFallback = fallbackKind === 'caja' && entry.rank !== 1 ? undefined : fallbackKind;
  const kind = entry.prizeKind ?? safeFallback;
  if (kind === 'caja') {
    return entry.rank === 1 ? (lang === 'en' ? 'THE BOX' : 'LA CAJA') : null;
  }
  if (kind === 'tickets') {
    if (entry.prizeAmount !== undefined) {
      return `+${formatRewardValue(entry.prizeAmount, 'tickets', lang)}`;
    }
    return null;
  }
  const qc = entry.prizeAmount ?? entry.prizeQc;
  if (qc !== undefined) {
    return `+${formatRewardValue(qc, 'qc', lang)}`;
  }
  return null;
}

/** Formats the Quantum Race track theme badge (`PYR-02 · Nebulosa de Pyro · XL`). */
export function formatRaceTrackBadge(
  active: Pick<SanitizedRacePayload, 'trackId' | 'trackSize'>,
  lang: OverlayLang,
): string {
  const theme = resolveRaceTrackTheme(active.trackId);
  return `${theme.sectorCode} · ${theme.name[lang]} · ${TRACK_SIZE_BADGES[active.trackSize]}`;
}

const GIVEAWAY_COPY = {
  es: {
    monthlyEyebrow: 'SORTEO MENSUAL · SUIT',
    publicEyebrow: 'SORTEO PÚBLICO · GRATIS (PESO 1)',
    participants: 'Participantes',
    entries: 'Participaciones',
    freeWeight: 'Peso 1 · 0 Tickets',
    winner: 'GANADOR CONFIRMADO',
    commandLabelMonthly: 'Comando de registro (excepción sorteos)',
    commandLabelPublic: 'Entrada gratuita en chat',
    commandHintMonthly: 'N Tickets · solo en directo',
    commandHintPublic: '1 entrada gratis · solo en directo',
    closesIn: 'Cierra en',
    closedCallout: 'Inscripciones cerradas · Sorteo listo en directo',
    noWinnerCallout: 'Sin participantes elegibles · Sin ganador',
    cancelledMonthlyCallout: 'Sorteo cancelado · Tickets devueltos una sola vez',
    cancelledPublicCallout: 'Sorteo público cancelado',
    excludedOne: '1 excluido no elegible',
    excludedOther: (n: number) => `${n} excluidos no elegibles`,
    steps: {
      open: 'Registro',
      closed: 'Cierre',
      draw: 'Sorteo',
      drawn: 'Ganador',
    },
    states: {
      scheduled: 'PROGRAMADO',
      open: 'INSCRIPCIONES ABIERTAS',
      closed: 'INSCRIPCIONES CERRADAS',
      drawn: 'RESULTADO REGISTRADO',
      cancelled: 'CANCELADO · REEMBOLSADO',
      cancelledPublic: 'CANCELADO',
      no_winner: 'SIN GANADOR',
    },
  },
  en: {
    monthlyEyebrow: 'MONTHLY GIVEAWAY · SUIT',
    publicEyebrow: 'PUBLIC GIVEAWAY · FREE (WEIGHT 1)',
    participants: 'Participants',
    entries: 'Total weight',
    freeWeight: 'Weight 1 · 0 Tickets',
    winner: 'CONFIRMED WINNER',
    commandLabelMonthly: 'Entry command (giveaway exception)',
    commandLabelPublic: 'Free chat entry',
    commandHintMonthly: 'N Tickets · live only',
    commandHintPublic: '1 free entry · live only',
    closesIn: 'Closes in',
    closedCallout: 'Entries closed · Live draw ready',
    noWinnerCallout: 'No eligible entrants · No winner',
    cancelledMonthlyCallout: 'Giveaway cancelled · Tickets refunded once',
    cancelledPublicCallout: 'Public giveaway cancelled',
    excludedOne: '1 ineligible excluded',
    excludedOther: (n: number) => `${n} ineligible excluded`,
    steps: {
      open: 'Open',
      closed: 'Closed',
      draw: 'Draw',
      drawn: 'Winner',
    },
    states: {
      scheduled: 'SCHEDULED',
      open: 'ENTRIES OPEN',
      closed: 'ENTRIES CLOSED',
      drawn: 'RESULT LOGGED',
      cancelled: 'CANCELLED · REFUNDED',
      cancelledPublic: 'CANCELLED',
      no_winner: 'NO WINNER',
    },
  },
} as const;

export type GiveawayStepTone = 'done' | 'active' | 'pending' | 'halted';

export interface GiveawayOverlayStep {
  key: 'open' | 'closed' | 'draw' | 'drawn';
  label: string;
  tone: GiveawayStepTone;
}

export interface GiveawayPresentation {
  safe: GiveawayPayload;
  eyebrow: string;
  stateLabel: string;
  participantsLabel: string;
  entriesLabel: string;
  freeWeightBadge: string | null;
  winnerHeading: string;
  safePrizeImageUrl: string | null;
  safeSponsorLogoUrl: string | null;
  entryCommand: string;
  commandLabel: string;
  commandHint: string;
  closesInLabel: string;
  remainingMs: number | null;
  countdownText: string | null;
  urgency: BannerUrgency;
  winnerWeightSummary: string | null;
  excludedNote: string | null;
  statusBanner: string | null;
  steps: readonly GiveawayOverlayStep[];
}

function formatOverlayCountdown(remainingMs: number): string {
  const s = Math.max(0, Math.floor(remainingMs / 1000));
  const d = Math.floor(s / 86_400);
  const hms = [Math.floor(s / 3600) % 24, Math.floor(s / 60) % 60, s % 60]
    .map((v) => String(v).padStart(2, '0'))
    .join(':');
  return d > 0 ? `${d}d ${hms}` : hms;
}

function buildGiveawayOverlaySteps(
  state: GiveawayPayload['state'],
  labels: (typeof GIVEAWAY_COPY)[OverlayLang]['steps'],
): readonly GiveawayOverlayStep[] {
  const tones: Record<GiveawayOverlayStep['key'], GiveawayStepTone> =
    state === 'open'
      ? { open: 'active', closed: 'pending', draw: 'pending', drawn: 'pending' }
      : state === 'closed'
        ? { open: 'done', closed: 'done', draw: 'active', drawn: 'pending' }
        : state === 'drawn'
          ? { open: 'done', closed: 'done', draw: 'done', drawn: 'active' }
          : state === 'no_winner'
            ? { open: 'done', closed: 'done', draw: 'done', drawn: 'halted' }
            : state === 'cancelled'
              ? { open: 'done', closed: 'halted', draw: 'pending', drawn: 'pending' }
              : { open: 'pending', closed: 'pending', draw: 'pending', drawn: 'pending' };

  return (['open', 'closed', 'draw', 'drawn'] as const).map((key) => ({
    key,
    label: labels[key],
    tone: tones[key],
  }));
}

/** Pure ADR-0023 §10 presentation model for Public (free, weight 1) vs Monthly giveaways. */
export function buildGiveawayPresentation(
  raw: GiveawayPayload,
  lang: OverlayLang,
  nowMs: number = Date.now(),
): GiveawayPresentation {
  const copy = GIVEAWAY_COPY[lang];
  const safe = sanitizeGiveawayPayload(raw);
  const stateLabel =
    safe.state === 'cancelled' && safe.isPublic
      ? copy.states.cancelledPublic
      : copy.states[safe.state];

  const baseCmd = safe.entryCommand?.trim() || '!registrar';
  const entryCommand = safe.isPublic ? baseCmd : `${baseCmd} N`;

  const remainingMs =
    safe.state === 'open' && typeof safe.closesAtMs === 'number' && Number.isFinite(safe.closesAtMs)
      ? Math.max(0, safe.closesAtMs - nowMs)
      : null;
  const countdownText = remainingMs !== null ? formatOverlayCountdown(remainingMs) : null;
  const urgency = computeBannerUrgency(remainingMs);

  let winnerWeightSummary: string | null = null;
  if (
    safe.state === 'drawn' &&
    !safe.isPublic &&
    typeof safe.winnerWeight === 'number' &&
    safe.winnerWeight > 0 &&
    safe.totalWeight > 0
  ) {
    const pct = ((safe.winnerWeight / safe.totalWeight) * 100).toFixed(1);
    winnerWeightSummary = `${safe.winnerWeight} / ${safe.totalWeight} Tickets (${pct}%)`;
  }

  const excludedCount =
    typeof safe.excludedCount === 'number' && safe.excludedCount > 0 ? safe.excludedCount : 0;
  const excludedNote =
    excludedCount === 1
      ? copy.excludedOne
      : excludedCount > 1
        ? copy.excludedOther(excludedCount)
        : null;

  const statusBanner =
    safe.state === 'closed'
      ? copy.closedCallout
      : safe.state === 'no_winner'
        ? copy.noWinnerCallout
        : safe.state === 'cancelled'
          ? safe.isPublic
            ? copy.cancelledPublicCallout
            : copy.cancelledMonthlyCallout
          : null;

  return {
    safe,
    eyebrow: safe.isPublic ? copy.publicEyebrow : copy.monthlyEyebrow,
    stateLabel,
    participantsLabel: copy.participants,
    entriesLabel: copy.entries,
    freeWeightBadge: safe.isPublic ? copy.freeWeight : null,
    winnerHeading: copy.winner,
    safePrizeImageUrl: isSafeMediaUrl(safe.prizeImageUrl) ? safe.prizeImageUrl : null,
    safeSponsorLogoUrl: isSafeMediaUrl(safe.sponsorLogoUrl) ? safe.sponsorLogoUrl : null,
    entryCommand,
    commandLabel: safe.isPublic ? copy.commandLabelPublic : copy.commandLabelMonthly,
    commandHint: safe.isPublic ? copy.commandHintPublic : copy.commandHintMonthly,
    closesInLabel: copy.closesIn,
    remainingMs,
    countdownText,
    urgency,
    winnerWeightSummary,
    excludedNote,
    statusBanner,
    steps: buildGiveawayOverlaySteps(safe.state, copy.steps),
  };
}

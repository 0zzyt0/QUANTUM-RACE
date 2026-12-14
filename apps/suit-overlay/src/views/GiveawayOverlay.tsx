import { useSuitOverlay } from '../connection';
import type { SuitOverlayParams } from '../params';
import { isSafeMediaUrl, sanitizeGiveawayPayload, type GiveawayPayload } from '../protocol';

const DEMO_GIVEAWAY: GiveawayPayload = {
  name: 'Sorteo Mensual SUIT',
  state: 'open',
  isPublic: false,
  prizeLabel: 'Premio Estelar del Mes',
  participantCount: 42,
  totalWeight: 128,
  winnerDisplayName: null,
};

const COPY = {
  es: {
    eyebrow: 'SORTEO MENSUAL · SUIT',
    participants: 'Participantes',
    entries: 'Participaciones',
    winner: 'GANADOR CONFIRMADO',
    states: {
      scheduled: 'PROGRAMADO',
      open: 'INSCRIPCIONES ABIERTAS',
      closed: 'INSCRIPCIONES CERRADAS',
      drawn: 'RESULTADO REGISTRADO',
      cancelled: 'CANCELADO · REEMBOLSADO',
      no_winner: 'SIN GANADOR',
    },
  },
  en: {
    eyebrow: 'MONTHLY GIVEAWAY · SUIT',
    participants: 'Participants',
    entries: 'Total weight',
    winner: 'CONFIRMED WINNER',
    states: {
      scheduled: 'SCHEDULED',
      open: 'ENTRIES OPEN',
      closed: 'ENTRIES CLOSED',
      drawn: 'RESULT LOGGED',
      cancelled: 'CANCELLED · REFUNDED',
      no_winner: 'NO WINNER',
    },
  },
} as const;

/** Secrecy-safe giveaway overlay: never renders a winner unless `state === 'drawn'`. */
export function GiveawayOverlay({ params }: { params: SuitOverlayParams }) {
  const copy = COPY[params.lang];
  const { snapshot } = useSuitOverlay<GiveawayPayload>('giveaway', params.token, {
    demoFallback: params.demo ? DEMO_GIVEAWAY : undefined,
    enabled: !params.demo,
  });

  if (!snapshot) return null;

  const safe = sanitizeGiveawayPayload(snapshot);

  return (
    <section className="ov-card ov-giveaway" aria-label={safe.name}>
      <header className="ov-card-head">
        <span className="ov-title">{copy.eyebrow}</span>
        <span className={`ov-state-pill is-${safe.state}`}>{copy.states[safe.state]}</span>
      </header>
      <div className="ov-giveaway-body">
        {isSafeMediaUrl(safe.prizeImageUrl) && (
          <img src={safe.prizeImageUrl} alt="" className="ov-giveaway-img" />
        )}
        <div>
          <h2 className="ov-giveaway-name">{safe.name}</h2>
          <p className="ov-giveaway-prize">{safe.prizeLabel}</p>
          <div className="ov-giveaway-stats ov-num">
            <span>
              {copy.participants}: <strong>{safe.participantCount}</strong>
            </span>
            <span>
              {copy.entries}: <strong>{safe.totalWeight}</strong>
            </span>
          </div>
        </div>
      </div>
      {safe.state === 'drawn' && safe.winnerDisplayName && (
        <div className="ov-winner-banner">
          <span className="ov-title">{copy.winner}</span>
          <strong>{safe.winnerDisplayName}</strong>
        </div>
      )}
    </section>
  );
}

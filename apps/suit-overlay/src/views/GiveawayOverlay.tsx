import { useSuitOverlay } from '../connection';
import type { SuitOverlayParams } from '../params';
import type { GiveawayPayload } from '../protocol';
import '../styles-arcade-polish.css';
import { computeGiveawayAvgWeight } from './arcadeOverlayHelpers';
import { buildGiveawayPresentation } from './viewHelpers';

const DEMO_GIVEAWAY: GiveawayPayload = {
  name: 'Sorteo Mensual SUIT',
  state: 'open',
  isPublic: false,
  prizeLabel: 'Premio Estelar del Mes',
  participantCount: 42,
  totalWeight: 128,
  winnerDisplayName: null,
};

export interface GiveawayOverlayProps {
  params: SuitOverlayParams;
  /** Optional static snapshot injection for deterministic tests. */
  testSnapshot?: GiveawayPayload;
}

/** Secrecy-safe giveaway overlay: never renders a winner unless `state === 'drawn'`. */
export function GiveawayOverlay({ params, testSnapshot }: GiveawayOverlayProps) {
  const { snapshot } = useSuitOverlay<GiveawayPayload>('giveaway', params.token, {
    demoFallback: params.demo ? DEMO_GIVEAWAY : undefined,
    enabled: !params.demo && !testSnapshot,
  });

  const raw = testSnapshot ?? snapshot;
  if (!raw) return null;

  const view = buildGiveawayPresentation(raw, params.lang);
  const { safe } = view;
  const avgWeight = computeGiveawayAvgWeight(
    safe.participantCount,
    safe.totalWeight,
    safe.isPublic,
  );

  return (
    <section
      className={`ov-card ov-giveaway${safe.isPublic ? ' is-public' : ''}`}
      aria-label={safe.name}
    >
      <header className="ov-card-head">
        <span className="ov-title">{view.eyebrow}</span>
        <div className="ov-race-meta">
          {view.safeSponsorLogoUrl && (
            <img src={view.safeSponsorLogoUrl} alt="" className="ov-giveaway-sponsor" />
          )}
          <span className={`ov-state-pill is-${safe.state}`}>{view.stateLabel}</span>
        </div>
      </header>
      <div className="ov-giveaway-body">
        {view.safePrizeImageUrl && (
          <img src={view.safePrizeImageUrl} alt="" className="ov-giveaway-img" />
        )}
        <div>
          <h2 className="ov-giveaway-name">{safe.name}</h2>
          <p className="ov-giveaway-prize">{safe.prizeLabel}</p>
          <div className="ov-giveaway-stat-grid ov-num">
            <span className="ov-giveaway-stat-tile">
              {view.participantsLabel}: <strong>{safe.participantCount}</strong>
            </span>
            <span className="ov-giveaway-stat-tile">
              {view.entriesLabel}: <strong>{safe.totalWeight}</strong>
            </span>
            {avgWeight && (
              <span className="ov-giveaway-stat-tile">
                {params.lang === 'en' ? 'Avg' : 'Media'}: <strong>{avgWeight}×</strong>
              </span>
            )}
            {view.freeWeightBadge && <span className="ov-meta-chip">{view.freeWeightBadge}</span>}
          </div>
        </div>
      </div>
      {safe.state === 'drawn' && safe.winnerDisplayName && (
        <div className="ov-winner-banner">
          <span className="ov-title">{view.winnerHeading}</span>
          <strong>{safe.winnerDisplayName}</strong>
        </div>
      )}
    </section>
  );
}

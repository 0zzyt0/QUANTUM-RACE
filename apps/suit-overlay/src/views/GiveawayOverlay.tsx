import { useEffect, useState } from 'react';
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
  entryCommand: '!registrar',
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
  const { snapshot, clockOffsetMs } = useSuitOverlay<GiveawayPayload>('giveaway', params.token, {
    demoFallback: params.demo ? DEMO_GIVEAWAY : undefined,
    enabled: !params.demo && !testSnapshot,
  });

  const [nowMs, setNowMs] = useState(() => Date.now());
  const raw = testSnapshot ?? snapshot;
  const needsCountdown = raw?.state === 'open' && typeof raw.closesAtMs === 'number';

  useEffect(() => {
    if (!needsCountdown) return;
    setNowMs(Date.now());
    const id = window.setInterval(() => setNowMs(Date.now()), 1_000);
    return () => window.clearInterval(id);
  }, [needsCountdown]);

  if (!raw) return null;

  const view = buildGiveawayPresentation(raw, params.lang, nowMs + clockOffsetMs);
  const { safe } = view;
  const avgWeight = computeGiveawayAvgWeight(
    safe.participantCount,
    safe.totalWeight,
    safe.isPublic,
  );

  return (
    <section
      className={`ov-card ov-giveaway is-state-${safe.state}${safe.isPublic ? ' is-public' : ''}`}
      data-giveaway-state={safe.state}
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

      <ol className="ov-giveaway-stepper ov-num" aria-hidden>
        {view.steps.map((step, idx) => (
          <li key={step.key} className={`ov-giveaway-step is-${step.tone}`}>
            <span className="ov-giveaway-step-idx">{idx + 1}</span>
            <span>{step.label}</span>
          </li>
        ))}
      </ol>

      <div className="ov-giveaway-body">
        {view.safePrizeImageUrl && (
          <img src={view.safePrizeImageUrl} alt="" className="ov-giveaway-img" />
        )}
        <div className="ov-giveaway-main">
          <h2 className="ov-giveaway-name">{safe.name}</h2>
          <p className="ov-giveaway-prize">{safe.prizeLabel}</p>

          <div className="ov-giveaway-cmd-row ov-num">
            <div className="ov-giveaway-cmd-pill">
              <span className="ov-banner-cmd-key">{view.entryCommand}</span>
              <span className="ov-giveaway-cmd-hint">{view.commandHint}</span>
            </div>
            {view.countdownText && (
              <span className={`ov-meta-chip ov-banner-timer is-${view.urgency}`}>
                {view.closesInLabel} {view.countdownText}
              </span>
            )}
          </div>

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

      {view.statusBanner && (
        <div className={`ov-giveaway-callout is-${safe.state}`} role="status">
          <span>{view.statusBanner}</span>
          {view.excludedNote && <span className="ov-meta-chip ov-num">{view.excludedNote}</span>}
        </div>
      )}

      {safe.state === 'drawn' && safe.winnerDisplayName && (
        <div className="ov-winner-banner" role="status">
          <div className="ov-giveaway-winner-copy">
            <span className="ov-title">{view.winnerHeading}</span>
            <strong>{safe.winnerDisplayName}</strong>
          </div>
          {(view.winnerWeightSummary || view.excludedNote) && (
            <div className="ov-giveaway-winner-meta ov-num">
              {view.winnerWeightSummary && (
                <span className="ov-meta-chip">{view.winnerWeightSummary}</span>
              )}
              {view.excludedNote && <span className="ov-meta-chip">{view.excludedNote}</span>}
            </div>
          )}
        </div>
      )}
    </section>
  );
}

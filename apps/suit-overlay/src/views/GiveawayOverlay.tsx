import { useCallback, useEffect, useMemo, useState } from 'react';
import { useSuitOverlay } from '../connection';
import type { SuitOverlayParams } from '../params';
import type { GiveawayPayload } from '../protocol';
import '../styles-arcade-polish.css';
import '../styles-giveaway-roulette.css';
import { computeGiveawayAvgWeight } from './arcadeOverlayHelpers';
import { GiveawayRouletteWheel } from './GiveawayRouletteWheel';
import {
  DEMO_GIVEAWAY_CYCLE_MS,
  DEMO_GIVEAWAY_ENTRANTS,
  sampleDemoGiveawayPhase,
} from './giveawayRouletteModels';
import { buildGiveawayPresentation } from './viewHelpers';

function buildDemoGiveawaySnapshot(elapsedMs: number): GiveawayPayload {
  const phase = sampleDemoGiveawayPhase(elapsedMs);
  const cycleIndex = Math.floor(elapsedMs / DEMO_GIVEAWAY_CYCLE_MS);
  const totalWeight = DEMO_GIVEAWAY_ENTRANTS.reduce((sum, e) => sum + e.weight, 0);
  const winner = DEMO_GIVEAWAY_ENTRANTS[0]!;
  return {
    id: `demo-giveaway-${cycleIndex}`,
    name: 'Sorteo Mensual SUIT',
    state: phase,
    isPublic: false,
    prizeLabel: 'Aegis Gladius · Premio Estelar',
    entryCommand: '!registrar',
    participantCount: DEMO_GIVEAWAY_ENTRANTS.length,
    totalWeight,
    entrants: DEMO_GIVEAWAY_ENTRANTS,
    winnerDisplayName: phase === 'drawn' ? winner.displayName : null,
    winnerWeight: phase === 'drawn' ? winner.weight : null,
  };
}

export interface GiveawayOverlayProps {
  params: SuitOverlayParams;
  reducedMotion?: boolean;
  /** Optional static snapshot injection for deterministic tests. */
  testSnapshot?: GiveawayPayload;
}

/** Secrecy-safe giveaway overlay: never renders a winner unless `state === 'drawn'`. */
export function GiveawayOverlay({
  params,
  reducedMotion = false,
  testSnapshot,
}: GiveawayOverlayProps) {
  const [demoElapsedMs, setDemoElapsedMs] = useState(0);
  const [audioMuted, setAudioMuted] = useState(() => params.demo && !params.sound);
  const [audioUnlockNonce, setAudioUnlockNonce] = useState(0);
  const [revealedKey, setRevealedKey] = useState<string | null>(null);

  useEffect(() => {
    if (!params.demo || testSnapshot) return;
    const startedAt = Date.now();
    const id = window.setInterval(() => setDemoElapsedMs(Date.now() - startedAt), 250);
    return () => window.clearInterval(id);
  }, [params.demo, testSnapshot]);

  const demoSnapshot = useMemo(
    () => (params.demo && !testSnapshot ? buildDemoGiveawaySnapshot(demoElapsedMs) : undefined),
    [params.demo, testSnapshot, demoElapsedMs],
  );

  const { snapshot, clockOffsetMs } = useSuitOverlay<GiveawayPayload>('giveaway', params.token, {
    demoFallback: demoSnapshot,
    enabled: !params.demo && !testSnapshot,
  });

  const [nowMs, setNowMs] = useState(() => Date.now());
  const raw = testSnapshot ?? (params.demo ? demoSnapshot : snapshot);
  const needsCountdown = raw?.state === 'open' && typeof raw.closesAtMs === 'number';

  useEffect(() => {
    if (!needsCountdown) return;
    setNowMs(Date.now());
    const id = window.setInterval(() => setNowMs(Date.now()), 1_000);
    return () => window.clearInterval(id);
  }, [needsCountdown]);

  const drawKey =
    raw?.state === 'drawn' && raw.winnerDisplayName
      ? `${raw.id ?? raw.name}:${raw.winnerDisplayName}`
      : null;

  const launchSeq = typeof raw?.rouletteLaunchSeq === 'number' ? raw.rouletteLaunchSeq : 1;
  const awaitingLaunch =
    !params.demo &&
    testSnapshot === undefined &&
    typeof raw?.rouletteLaunchSeq === 'number' &&
    raw.rouletteLaunchSeq === 0;
  const rouletteKey = drawKey ? `${drawKey}:L${launchSeq}` : null;

  const handleRouletteLocked = useCallback(() => {
    if (rouletteKey) setRevealedKey(rouletteKey);
  }, [rouletteKey]);

  if (!raw) return null;

  const view = buildGiveawayPresentation(raw, params.lang, nowMs + clockOffsetMs);
  const { safe } = view;
  const avgWeight = computeGiveawayAvgWeight(
    safe.participantCount,
    safe.totalWeight,
    safe.isPublic,
  );
  const showRoulette = safe.state === 'drawn' && Boolean(safe.winnerDisplayName);
  const winnerBannerReady =
    showRoulette &&
    !awaitingLaunch &&
    (reducedMotion || (rouletteKey !== null && revealedKey === rouletteKey));

  // SQP-084: When drawn, the Roulette is the main hero animation (no bulky registration card above it).
  if (showRoulette && safe.winnerDisplayName && rouletteKey) {
    return (
      <section
        className={`ov-card ov-giveaway is-state-${safe.state} is-roulette-hero${safe.isPublic ? ' is-public' : ''}`}
        data-giveaway-state={safe.state}
        data-roulette-launched={awaitingLaunch ? '0' : '1'}
        aria-label={safe.name}
      >
        <header className="ov-card-head ov-giveaway-hero-head">
          <div className="ov-giveaway-hero-titles">
            <span className="ov-title">{view.eyebrow}</span>
            <h2 className="ov-giveaway-hero-name">{safe.name}</h2>
            <p className="ov-giveaway-hero-prize">{safe.prizeLabel}</p>
          </div>
          <div className="ov-race-meta">
            {view.safeSponsorLogoUrl && (
              <img src={view.safeSponsorLogoUrl} alt="" className="ov-giveaway-sponsor" />
            )}
            <span className={`ov-state-pill is-${awaitingLaunch ? 'closed' : safe.state}`}>
              {awaitingLaunch
                ? params.lang === 'en'
                  ? 'READY TO LAUNCH'
                  : 'LISTO PARA LANZAR'
                : view.stateLabel}
            </span>
            <button
              type="button"
              className={`ov-giveaway-sfx-btn ov-num${audioMuted ? ' is-muted' : ''}`}
              onClick={() => {
                setAudioUnlockNonce((n) => n + 1);
                setAudioMuted((m) => !m);
              }}
            >
              {audioMuted ? 'SFX OFF' : 'SFX ON'}
            </button>
          </div>
        </header>

        <GiveawayRouletteWheel
          key={rouletteKey}
          seedKey={rouletteKey}
          winnerDisplayName={safe.winnerDisplayName}
          winnerWeight={safe.winnerWeight}
          entrants={safe.entrants}
          participantCount={safe.participantCount}
          isPublic={safe.isPublic}
          lang={params.lang}
          reducedMotion={reducedMotion}
          audioMuted={audioMuted}
          audioUnlockNonce={audioUnlockNonce}
          standby={awaitingLaunch}
          hero
          onLocked={handleRouletteLocked}
        />

        {winnerBannerReady && (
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
          <button
            type="button"
            className={`ov-giveaway-sfx-btn ov-num${audioMuted ? ' is-muted' : ''}`}
            onClick={() => {
              setAudioUnlockNonce((n) => n + 1);
              setAudioMuted((m) => !m);
            }}
          >
            {audioMuted ? 'SFX OFF' : 'SFX ON'}
          </button>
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
    </section>
  );
}

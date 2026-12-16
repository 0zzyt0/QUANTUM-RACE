import { useEffect, useMemo, useState } from 'react';
import {
  adaptCoinWirePayload,
  createCoinDemoSnapshot,
  formatTimerSeconds,
  type CoinLiveWirePayload,
  type CoinOverlayPayload,
  type MinigamePhase,
} from '@quantum-race/suit-renderers';
import { useSuitOverlay } from '../connection';
import type { SuitOverlayParams } from '../params';
import { PixelSceneView } from '../pixi/PixelSceneView';
import { buildCoinPresentation } from './viewHelpers';

const PHASE_LABELS: Record<'es' | 'en', Record<MinigamePhase, string>> = {
  es: {
    idle: 'EN ESPERA',
    lobby: 'ELIGE BANDO · !cara / !cruz',
    running: 'LANZANDO MONEDA…',
    safety_delay: 'VENTANA DE SEGURIDAD',
    reveal: 'RESULTADO OFICIAL',
    finished: 'RONDA FINALIZADA',
  },
  en: {
    idle: 'STANDBY',
    lobby: 'PICK SIDE · !cara / !cruz',
    running: 'FLIPPING COIN…',
    safety_delay: 'SAFETY DELAY',
    reveal: 'OFFICIAL RESULT',
    finished: 'ROUND COMPLETE',
  },
};

export interface CoinOverlayProps {
  params: SuitOverlayParams;
  reducedMotion: boolean;
  testSnapshot?: CoinLiveWirePayload | CoinOverlayPayload | null;
}

/**
 * OBS overlay for Heads or Tails (Cara o Cruz · UEE vs Vanduul).
 * Strictly read-only: accepts live Rust `CoinView | null` snapshots (SQP-028/029)
 * or `?demo=1` preview payloads, and never renders `winningSide` prior to settlement.
 */
export function CoinOverlay({ params, reducedMotion, testSnapshot }: CoinOverlayProps) {
  const [demoElapsedMs, setDemoElapsedMs] = useState(0);
  const [tickNowMs, setTickNowMs] = useState(() => Date.now());

  useEffect(() => {
    if (!params.demo || testSnapshot !== undefined) return;
    const started = Date.now();
    const id = window.setInterval(() => setDemoElapsedMs(Date.now() - started), 150);
    return () => window.clearInterval(id);
  }, [params.demo, testSnapshot]);

  const demoPayload = useMemo(
    () => (params.demo ? createCoinDemoSnapshot(demoElapsedMs) : undefined),
    [params.demo, demoElapsedMs],
  );

  const { snapshot, clockOffsetMs } = useSuitOverlay<
    CoinLiveWirePayload | CoinOverlayPayload | null
  >('coin', params.token, {
    demoFallback: demoPayload,
    enabled: !params.demo && testSnapshot === undefined,
  });

  const liveOpen =
    !params.demo &&
    testSnapshot === undefined &&
    snapshot !== null &&
    'state' in snapshot &&
    snapshot.state === 'open';

  useEffect(() => {
    if (!liveOpen) return;
    setTickNowMs(Date.now());
    const id = window.setInterval(() => setTickNowMs(Date.now()), 250);
    return () => window.clearInterval(id);
  }, [liveOpen]);

  const active = useMemo(() => {
    if (testSnapshot !== undefined) {
      return adaptCoinWirePayload(testSnapshot, Date.now());
    }
    if (params.demo && demoPayload) return demoPayload;
    return adaptCoinWirePayload(snapshot, tickNowMs + clockOffsetMs);
  }, [testSnapshot, params.demo, demoPayload, snapshot, tickNowMs, clockOffsetMs]);

  const lang = params.lang;
  const view = buildCoinPresentation(active, lang);
  const {
    split,
    isTie,
    isCancelled,
    cancelledBanner,
    awardedSummary,
    rewardBadge,
    medallionLabel,
    winners,
  } = view;
  const spinning = active.phase === 'running' && !reducedMotion;
  const side = active.winningSide;
  const phaseLabel = isCancelled
    ? lang === 'en'
      ? 'CANCELLED'
      : 'CANCELADA'
    : PHASE_LABELS[lang][active.phase];

  return (
    <section
      className="ov-stage ov-coin"
      aria-label={lang === 'en' ? 'Heads or Tails' : 'Cara o Cruz'}
    >
      <PixelSceneView
        seed={active.cosmeticSeed ?? 20261214}
        transparent={params.transparent}
        quality={params.quality}
        targetFps={params.fps}
        scale={params.scale}
        reducedMotion={reducedMotion}
        accentHex={0xffb020}
      />

      <div className="ov-stage-hud">
        <header className="ov-stage-bar">
          <div className="ov-race-brand">
            <span className="ov-title">{lang === 'en' ? 'HEADS OR TAILS' : 'CARA O CRUZ'}</span>
            {params.demo && <span className="ov-chip-demo">DEMO</span>}
          </div>
          <span className="ov-stage-phase ov-num">{phaseLabel}</span>
          <div className="ov-race-meta ov-num">
            {active.remainingMs ? (
              <span className="ov-stage-count">{formatTimerSeconds(active.remainingMs)}</span>
            ) : null}
            <strong className="ov-race-prize">{rewardBadge}</strong>
          </div>
        </header>

        <div className="ov-coin-arena">
          <div
            className={`ov-coin-medallion${spinning ? ' is-spinning' : ''}${side ? ` is-side-${side}` : ''}${isTie || isCancelled ? ' is-tie' : ''}`}
            role="status"
            aria-live="polite"
          >
            <svg viewBox="0 0 120 120" className="ov-coin-svg" aria-hidden>
              <circle
                cx="60"
                cy="60"
                r="54"
                fill="#0a1628"
                stroke={
                  isCancelled
                    ? '#ff3b5c'
                    : isTie
                      ? '#ffb020'
                      : side === 'vanduul'
                        ? '#ff3b5c'
                        : '#00e0ff'
                }
                strokeWidth="4"
              />
              <circle
                cx="60"
                cy="60"
                r="44"
                fill="none"
                stroke={side === 'vanduul' ? '#ff7c5c' : '#ffb020'}
                strokeWidth="1.5"
                strokeDasharray="6 4"
              />
              {side === 'vanduul' ? (
                <path
                  d="M60 22 L76 48 L92 44 L70 72 L80 96 L60 80 L40 96 L50 72 L28 44 L44 48 Z"
                  fill="#ff3b5c"
                />
              ) : (
                <path
                  d="M60 22 L70 46 L96 48 L76 64 L82 90 L60 76 L38 90 L44 64 L24 48 L50 46 Z"
                  fill={side === 'uee' ? '#00e0ff' : '#ffb020'}
                />
              )}
            </svg>
            <span className="ov-title ov-coin-label">{medallionLabel}</span>
          </div>

          {cancelledBanner && (
            <div className="ov-coin-winners" role="status">
              <span className="ov-winner-chip ov-num">{cancelledBanner}</span>
            </div>
          )}

          {awardedSummary && (
            <div className="ov-coin-winners" role="status">
              <span className="ov-winner-chip ov-num">{awardedSummary}</span>
            </div>
          )}

          {winners.length > 0 && (
            <div className="ov-coin-winners">
              {winners.map((w) => (
                <span key={w.displayName} className="ov-winner-chip ov-num">
                  {w.displayName} <strong>+{w.payoutText}</strong>
                </span>
              ))}
            </div>
          )}
        </div>

        <footer className="ov-stage-foot ov-coin-foot">
          <div className={`ov-coin-side is-uee${side === 'uee' ? ' is-winner' : ''}`}>
            <span className="ov-title">UEE (!cara)</span>
            <span className="ov-num">
              {active.ueeCount} {lang === 'en' ? 'players' : 'jugadores'} ({split.ueePct}%)
            </span>
          </div>
          <div className="ov-coin-split-bar" aria-hidden>
            <span className="ov-coin-split-uee" style={{ width: `${split.ueePct}%` }} />
            <span className="ov-coin-split-vanduul" style={{ width: `${split.vanduulPct}%` }} />
          </div>
          <div className={`ov-coin-side is-vanduul${side === 'vanduul' ? ' is-winner' : ''}`}>
            <span className="ov-title">VANDUUL (!cruz)</span>
            <span className="ov-num">
              {active.vanduulCount} {lang === 'en' ? 'players' : 'jugadores'} ({split.vanduulPct}%)
            </span>
          </div>
        </footer>
      </div>
    </section>
  );
}

import { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react';
import {
  adaptCoinWirePayload,
  createCoinDemoSnapshot,
  formatTimerSeconds,
  type CoinLiveWirePayload,
  type CoinOverlayPayload,
  type MinigamePhase,
} from '@quantum-race/suit-renderers';
import ueeEmblemUrl from '../assets/uee-emblem.png';
import vanduulEmblemUrl from '../assets/vanduul-emblem.png';
import { useSuitOverlay } from '../connection';
import type { SuitOverlayParams } from '../params';
import { PixelSceneView } from '../pixi/PixelSceneView';
import type { Coin3DRoundMode } from '../three/Coin3DScene';
import { buildCoinPresentation } from './viewHelpers';

// Lazy-load Three.js PBR 3D coin chunk so non-Coin OBS views stay ultra-lightweight.
const Coin3DScene = lazy(() =>
  import('../three/Coin3DScene').then((m) => ({ default: m.Coin3DScene })),
);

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
 *
 * - Default (`mode !== '2d'`): Pure alpha-transparent 3D PBR minted gold coin (SQP-030)
 *   centered between the red Vanduul (!cruz, left) and blue UEE (!cara, right) emblem panels,
 *   with procedural metallic coin-toss audio on authoritative settlement.
 * - Fallback (`?mode=2d`): Ultra-lightweight 2D SVG/PixiJS medallion view.
 * - Strictly read-only: accepts live Rust `CoinView | null` snapshots (SQP-028/029)
 *   or `?demo=1` preview payloads, and never renders `winningSide` prior to settlement.
 */
export function CoinOverlay({ params, reducedMotion, testSnapshot }: CoinOverlayProps) {
  const [demoElapsedMs, setDemoElapsedMs] = useState(0);
  const [tickNowMs, setTickNowMs] = useState(() => Date.now());
  const [tossNonce, setTossNonce] = useState(0);
  const [tossTarget, setTossTarget] = useState<'uee' | 'vanduul' | null>(null);
  const prevPhaseRef = useRef<MinigamePhase>('idle');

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

  const side = active.winningSide;
  const isSettled = (active.phase === 'reveal' || active.phase === 'finished') && !isCancelled;

  // Trigger physical 3D coin toss + realistic metallic toss SFX on transition into authoritative reveal/settlement
  useEffect(() => {
    const prev = prevPhaseRef.current;
    const cur = active.phase;
    const becameSettled =
      (cur === 'reveal' || cur === 'finished') &&
      prev !== 'reveal' &&
      prev !== 'finished' &&
      !isCancelled;
    if (becameSettled) {
      setTossTarget(side);
      setTossNonce((n) => n + 1);
    }
    prevPhaseRef.current = cur;
  }, [active.phase, isCancelled, side]);

  const phaseLabel = isCancelled
    ? lang === 'en'
      ? 'CANCELLED'
      : 'CANCELADA'
    : PHASE_LABELS[lang][active.phase];

  // Lightweight 2D fallback (`?mode=2d`)
  if (params.mode === '2d') {
    const spinning = active.phase === 'running' && !reducedMotion;
    return (
      <section
        className="ov-stage ov-coin"
        data-coin-mode="2d"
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
                {active.vanduulCount} {lang === 'en' ? 'players' : 'jugadores'} ({split.vanduulPct}
                %)
              </span>
            </div>
          </footer>
        </div>
      </section>
    );
  }

  // Default 3D PBR Minted Gold Coin OBS Overlay (100% transparent, zero background!)
  const roundMode: Coin3DRoundMode = isCancelled
    ? 'cancelled'
    : isSettled
      ? 'settled'
      : active.phase === 'lobby' || active.phase === 'running'
        ? 'open'
        : 'idle';

  const ueeWon = isSettled && side === 'uee';
  const vanduulWon = isSettled && side === 'vanduul';

  return (
    <section
      className="ov-stage ov-coin ov-coin-3d"
      data-coin-mode="3d"
      aria-label={lang === 'en' ? 'Heads or Tails' : 'Cara o Cruz'}
    >
      {/* Floating transparent top status pill */}
      <div
        className={`ov-coin3d-pill${ueeWon ? ' is-uee' : vanduulWon ? ' is-vanduul' : isCancelled ? ' is-cancelled' : roundMode === 'open' ? ' is-open' : ''}`}
        role="status"
        aria-live="polite"
      >
        <span className="ov-coin3d-dot" aria-hidden />
        <span>{phaseLabel}</span>
        {active.remainingMs ? (
          <span className="ov-num">· {formatTimerSeconds(active.remainingMs)}</span>
        ) : null}
        <span className="ov-num">· {rewardBadge}</span>
        {params.demo && <span className="ov-chip-demo">DEMO</span>}
      </div>

      {/* Main 3-Column Pure-Transparent OBS Stage: VANDUUL RED (Left) · 3D GOLD COIN (Center) · UEE BLUE (Right) */}
      <div className="ov-coin3d-stage">
        {/* LEFT: VANDUUL (!cruz) RED EMBLEM CARD */}
        <aside
          className={`ov-coin3d-card is-vanduul${vanduulWon ? ' is-winner' : ''}${ueeWon ? ' is-dimmed' : ''}`}
          style={{ ['--ov-coin-emblem' as string]: `url("${vanduulEmblemUrl}")` }}
        >
          <div className="ov-coin3d-card-bg" aria-hidden />
          <div className="ov-coin3d-card-body">
            <div className="ov-coin3d-faction-row">
              <span className="ov-title ov-coin3d-faction">VANDUUL</span>
              <span className="ov-num ov-coin3d-cmd is-vanduul">!cruz</span>
            </div>
            <div className="ov-title ov-coin3d-pct">{split.vanduulPct}%</div>
            <div className="ov-coin3d-bar" aria-hidden>
              <span
                className="ov-coin3d-bar-fill is-vanduul"
                style={{ width: `${split.vanduulPct}%` }}
              />
            </div>
            <div className="ov-num ov-coin3d-votes">
              {active.vanduulCount}{' '}
              {lang === 'en'
                ? active.vanduulCount === 1
                  ? 'vote'
                  : 'votes'
                : active.vanduulCount === 1
                  ? 'voto'
                  : 'votos'}
            </div>
          </div>
        </aside>

        {/* CENTER: ULTRA-REALISTIC 3D PBR 24K MINTED GOLD COIN (PURE ALPHA TRANSPARENT) */}
        <div className="ov-coin3d-slot">
          <Suspense fallback={null}>
            <Coin3DScene
              roundMode={roundMode}
              winner={isSettled ? side : null}
              tossNonce={tossNonce}
              tossTarget={tossTarget}
              reducedMotion={reducedMotion}
            />
          </Suspense>
        </div>

        {/* RIGHT: UEE (!cara) BLUE EMBLEM CARD */}
        <aside
          className={`ov-coin3d-card is-uee${ueeWon ? ' is-winner' : ''}${vanduulWon ? ' is-dimmed' : ''}`}
          style={{ ['--ov-coin-emblem' as string]: `url("${ueeEmblemUrl}")` }}
        >
          <div className="ov-coin3d-card-bg" aria-hidden />
          <div className="ov-coin3d-card-body">
            <div className="ov-coin3d-faction-row">
              <span className="ov-num ov-coin3d-cmd is-uee">!cara</span>
              <span className="ov-title ov-coin3d-faction">UEE</span>
            </div>
            <div className="ov-title ov-coin3d-pct">{split.ueePct}%</div>
            <div className="ov-coin3d-bar" aria-hidden>
              <span className="ov-coin3d-bar-fill is-uee" style={{ width: `${split.ueePct}%` }} />
            </div>
            <div className="ov-num ov-coin3d-votes">
              {active.ueeCount}{' '}
              {lang === 'en'
                ? active.ueeCount === 1
                  ? 'vote'
                  : 'votes'
                : active.ueeCount === 1
                  ? 'voto'
                  : 'votos'}
            </div>
          </div>
        </aside>
      </div>

      {/* Floating transparent bottom callouts (settlement / tie / cancelled / demo winners) */}
      {(cancelledBanner || awardedSummary || isTie || winners.length > 0) && (
        <div className="ov-coin3d-foot" role="status">
          {cancelledBanner && <span className="ov-winner-chip ov-num">{cancelledBanner}</span>}
          {!cancelledBanner && isTie && (
            <span className="ov-winner-chip ov-num">{medallionLabel}</span>
          )}
          {awardedSummary && <span className="ov-winner-chip ov-num">{awardedSummary}</span>}
          {winners.map((w) => (
            <span key={w.displayName} className="ov-winner-chip ov-num">
              {w.displayName} <strong>+{w.payoutText}</strong>
            </span>
          ))}
        </div>
      )}
    </section>
  );
}

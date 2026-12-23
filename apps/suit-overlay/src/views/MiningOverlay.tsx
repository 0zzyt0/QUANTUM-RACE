import { Suspense, lazy, useCallback, useEffect, useMemo, useState } from 'react';
import {
  createMiningDemoSnapshot,
  formatTimerSeconds,
  sanitizeMiningPayload,
  type AsteroidContent,
  type MinigamePhase,
  type MiningOverlayPayload,
  type SanitizedMiningPayload,
} from '@quantum-race/suit-renderers';
import { useSuitOverlay } from '../connection';
import type { SuitOverlayParams } from '../params';
import { PixelSceneView } from '../pixi/PixelSceneView';
import '../styles-arcade-polish.css';
import '../styles-mining-3d.css';
import { getAsteroidSilhouette, getInstabilityTone } from './arcadeOverlayHelpers';
import { buildMiningPresentation } from './viewHelpers';

// Lazy-load Three.js PBR 3D Mining stage so non-Mining OBS views stay ultra-lightweight.
const Mining3DScene = lazy(() =>
  import('../three/mining/Mining3DScene').then((m) => ({ default: m.Mining3DScene })),
);

const PHASE_LABELS: Record<'es' | 'en', Record<MinigamePhase, string>> = {
  es: {
    idle: 'EN ESPERA',
    lobby: 'LOBBY ABIERTO · !unirse',
    running: 'ELIGE ASTEROIDE · !1 … !6',
    safety_delay: 'DISPARANDO LÁSERES DE EXTRACCIÓN…',
    reveal: 'RESULTADO DE EXTRACCIÓN',
    finished: 'EXPEDICIÓN FINALIZADA',
  },
  en: {
    idle: 'STANDBY',
    lobby: 'LOBBY OPEN · !unirse',
    running: 'PICK ASTEROID · !1 … !6',
    safety_delay: 'FIRING EXTRACTION LASERS…',
    reveal: 'EXTRACTION RESULT',
    finished: 'EXPEDITION COMPLETE',
  },
};

const CONTENT_LABELS: Record<'es' | 'en', Record<AsteroidContent, string>> = {
  es: {
    hidden: 'SIN ESCANEAR',
    gold: 'PEPITA DE ORO',
    quantanium: 'QUANTANIUM INESTABLE',
    empty: 'ROCA VACÍA',
  },
  en: {
    hidden: 'UNSCANNED',
    gold: 'GOLD NUGGET',
    quantanium: 'UNSTABLE QUANTANIUM',
    empty: 'EMPTY ROCK',
  },
};

const EMPTY_MINING: SanitizedMiningPayload = sanitizeMiningPayload({
  phase: 'idle',
  round: 1,
  totalRounds: 3,
  participantCount: 0,
  asteroids: [],
});

export interface MiningOverlayProps {
  params: SuitOverlayParams;
  reducedMotion: boolean;
  testSnapshot?: MiningOverlayPayload;
}

/**
 * OBS overlay for Minería Loca (6 asteroids × 3 rounds).
 * Never exposes asteroid contents (`gold` / `quantanium` / `empty`) before reveal.
 */
export function MiningOverlay({ params, reducedMotion, testSnapshot }: MiningOverlayProps) {
  const [demoElapsedMs, setDemoElapsedMs] = useState(0);
  const [fallback2d, setFallback2d] = useState(false);
  const [audioMuted, setAudioMuted] = useState(() => params.demo && !params.sound);
  const [audioUnlockNonce, setAudioUnlockNonce] = useState(0);

  const handleFallback2D = useCallback(() => setFallback2d(true), []);

  useEffect(() => {
    if (!params.demo || testSnapshot) return;
    const started = Date.now();
    const id = window.setInterval(() => setDemoElapsedMs(Date.now() - started), 150);
    return () => window.clearInterval(id);
  }, [params.demo, testSnapshot]);

  const demoPayload = useMemo(
    () => (params.demo ? createMiningDemoSnapshot(demoElapsedMs) : undefined),
    [params.demo, demoElapsedMs],
  );

  const { snapshot } = useSuitOverlay<MiningOverlayPayload>('mining', params.token, {
    demoFallback: demoPayload,
    enabled: !params.demo && !testSnapshot,
  });

  const active = useMemo(() => {
    if (testSnapshot) return sanitizeMiningPayload(testSnapshot);
    if (params.demo && demoPayload) return demoPayload;
    if (snapshot) return sanitizeMiningPayload(snapshot);
    return EMPTY_MINING;
  }, [testSnapshot, params.demo, demoPayload, snapshot]);

  const lang = params.lang;
  const view = buildMiningPresentation(active, lang);
  const firing = active.phase === 'safety_delay';
  const use3D = params.mode !== '2d' && !fallback2d;
  const totalMiners = active.asteroids.reduce((sum, item) => sum + item.minersCount, 0);

  if (use3D) {
    return (
      <section
        className={`ov-stage ov-mining ov-mining-3d${reducedMotion ? ' is-reduced-motion' : ''}`}
        data-mining-mode="3d"
        aria-label="Minería Loca 3D"
      >
        <Suspense fallback={null}>
          <Mining3DScene
            payload={active}
            transparent={params.transparent}
            targetFps={params.fps}
            reducedMotion={reducedMotion}
            audioMuted={audioMuted}
            audioUnlockNonce={audioUnlockNonce}
            onFallback2D={handleFallback2D}
          />
        </Suspense>

        <div className="ov-stage-hud">
          <header className="ov-stage-bar">
            <div className="ov-race-brand">
              <span className="ov-title">MINERÍA LOCA 3D</span>
              <span className="ov-num ov-subtle">
                R{active.round}/{active.totalRounds}
              </span>
              {params.demo && <span className="ov-chip-demo">DEMO</span>}
            </div>
            <span className="ov-stage-phase ov-num">{PHASE_LABELS[lang][active.phase]}</span>
            <div className="ov-race-meta ov-num">
              {active.remainingMs ? (
                <span className="ov-stage-count">{formatTimerSeconds(active.remainingMs)}</span>
              ) : null}
              <span>
                {active.participantCount} {lang === 'en' ? 'MINERS' : 'MINEROS'}
              </span>
              {active.prizeLabel && <strong className="ov-race-prize">{active.prizeLabel}</strong>}
              {view.penaltyBadge && (
                <span className="ov-meta-chip is-danger">{view.penaltyBadge}</span>
              )}
              <button
                type="button"
                className={`ov-mining3d-sfx-btn ov-num${audioMuted ? ' is-muted' : ''}`}
                onClick={() => {
                  setAudioUnlockNonce((n) => n + 1);
                  setAudioMuted((m) => !m);
                }}
              >
                {audioMuted ? 'SFX OFF' : 'SFX ON'}
              </button>
            </div>
          </header>

          <div className="ov-mining3d-grid">
            {active.asteroids.map((ast) => {
              const content = ast.content;
              const tone = getInstabilityTone(ast.instabilityPct);
              const sharePct =
                totalMiners > 0 ? Math.round((ast.minersCount / totalMiners) * 100) : 0;
              return (
                <article
                  key={ast.slot}
                  className={`ov-mining3d-cell is-${content}${firing && ast.minersCount > 0 ? ' is-firing' : ''}`}
                >
                  <div className="ov-asteroid-head">
                    <span className="ov-title ov-asteroid-slot">#{ast.slot}</span>
                    <div className="ov-race-meta ov-num">
                      <span className="ov-subtle">
                        {ast.minersCount} {lang === 'en' ? 'miners' : 'mineros'}
                      </span>
                      {ast.minersCount > 0 && (
                        <span className="ov-asteroid-share">{sharePct}%</span>
                      )}
                    </div>
                  </div>

                  <div className="ov-mining3d-cell-foot">
                    <div className="ov-mining3d-cell-status-row">
                      <p className="ov-title ov-mining3d-status-tag">
                        {CONTENT_LABELS[lang][content]}
                      </p>
                      <span className="ov-num ov-subtle">{Math.round(ast.instabilityPct)}%</span>
                    </div>
                    <div className="ov-asteroid-meter" aria-hidden>
                      <span
                        className={`ov-asteroid-meter-fill is-${tone}`}
                        style={{ width: `${ast.instabilityPct}%` }}
                      />
                    </div>
                  </div>
                </article>
              );
            })}
          </div>

          <footer className="ov-stage-foot">
            {view.winners.length > 0 ? (
              <div className="ov-coin-winners">
                {view.winners.map((w) => (
                  <span
                    key={w.key}
                    className={`ov-winner-chip ov-num${w.isConsolation ? ' is-consolation' : ''}`}
                  >
                    {w.displayName} <strong>+{w.rewardText}</strong>
                    {w.suffix}
                  </span>
                ))}
              </div>
            ) : (
              <span className="ov-subtle">{view.commandHint}</span>
            )}
            <div className="ov-race-meta ov-num">
              {view.consolationText && <span className="ov-subtle">{view.consolationText}</span>}
              {active.survivorCount !== undefined && (
                <span className="ov-meta-chip">
                  {lang === 'en' ? 'Alive' : 'Vivos'}: {active.survivorCount}
                </span>
              )}
            </div>
          </footer>
        </div>
      </section>
    );
  }

  return (
    <section
      className={`ov-stage ov-mining${reducedMotion ? ' is-reduced-motion' : ''}`}
      data-mining-mode="2d"
      aria-label="Minería Loca"
    >
      <PixelSceneView
        seed={active.cosmeticSeed ?? 20261214}
        transparent={params.transparent}
        quality={params.quality}
        targetFps={params.fps}
        scale={params.scale}
        reducedMotion={reducedMotion}
        accentHex={0x00e5a0}
      />

      <div className="ov-stage-hud">
        <header className="ov-stage-bar">
          <div className="ov-race-brand">
            <span className="ov-title">MINERÍA LOCA</span>
            <span className="ov-num ov-subtle">
              R{active.round}/{active.totalRounds}
            </span>
            {params.demo && <span className="ov-chip-demo">DEMO</span>}
          </div>
          <span className="ov-stage-phase ov-num">{PHASE_LABELS[lang][active.phase]}</span>
          <div className="ov-race-meta ov-num">
            {active.remainingMs ? (
              <span className="ov-stage-count">{formatTimerSeconds(active.remainingMs)}</span>
            ) : null}
            <span>
              {active.participantCount} {lang === 'en' ? 'MINERS' : 'MINEROS'}
            </span>
            {active.prizeLabel && <strong className="ov-race-prize">{active.prizeLabel}</strong>}
            {view.penaltyBadge && (
              <span className="ov-meta-chip is-danger">{view.penaltyBadge}</span>
            )}
          </div>
        </header>

        <div className="ov-mining-grid">
          {active.asteroids.map((ast) => {
            const content = ast.content;
            const shape = getAsteroidSilhouette(ast.slot);
            const tone = getInstabilityTone(ast.instabilityPct);
            const totalMiners = active.asteroids.reduce((sum, item) => sum + item.minersCount, 0);
            const sharePct =
              totalMiners > 0 ? Math.round((ast.minersCount / totalMiners) * 100) : 0;
            return (
              <article
                key={ast.slot}
                className={`ov-asteroid-card is-${content}${firing && ast.minersCount > 0 ? ' is-firing' : ''}`}
              >
                <div className="ov-asteroid-head">
                  <span className="ov-title ov-asteroid-slot">#{ast.slot}</span>
                  <div className="ov-race-meta ov-num">
                    <span className="ov-subtle">
                      {ast.minersCount} {lang === 'en' ? 'miners' : 'mineros'}
                    </span>
                    {ast.minersCount > 0 && <span className="ov-asteroid-share">{sharePct}%</span>}
                  </div>
                </div>

                <div className="ov-asteroid-visual" aria-hidden>
                  <svg viewBox="0 0 96 64" className="ov-asteroid-svg">
                    <polygon
                      points={shape.polygon}
                      fill={
                        content === 'gold'
                          ? '#3a2b0d'
                          : content === 'quantanium'
                            ? '#35101d'
                            : '#152236'
                      }
                      stroke={
                        content === 'gold'
                          ? '#ffb020'
                          : content === 'quantanium'
                            ? '#ff3b5c'
                            : content === 'empty'
                              ? '#6b829e'
                              : '#00e5a0'
                      }
                      strokeWidth="2.5"
                    />
                    {content === 'gold' &&
                      shape.veins.map((pts, idx) => (
                        <polygon
                          key={`g-${idx}`}
                          points={pts}
                          fill={idx === 0 ? '#ffb020' : '#ffd86b'}
                        />
                      ))}
                    {content === 'quantanium' &&
                      shape.veins.map((pts, idx) => (
                        <polygon
                          key={`q-${idx}`}
                          points={pts}
                          fill={idx === 0 ? '#ff3b5c' : '#ff7aa2'}
                        />
                      ))}
                    {content === 'hidden' && (
                      <path d={shape.cracks} stroke="#2d4c6e" strokeWidth="2" />
                    )}
                    {firing && ast.minersCount > 0 && (
                      <>
                        <line
                          x1="48"
                          y1="0"
                          x2="48"
                          y2="32"
                          stroke="#22d3ee"
                          strokeWidth="3"
                          className="ov-asteroid-laser"
                        />
                        <circle cx="48" cy="32" r="5" fill="#67e8f9" opacity="0.85" />
                      </>
                    )}
                  </svg>
                </div>

                <p className="ov-title ov-asteroid-status">{CONTENT_LABELS[lang][content]}</p>

                <div className="ov-asteroid-meter" aria-hidden>
                  <span
                    className={`ov-asteroid-meter-fill is-${tone}`}
                    style={{ width: `${ast.instabilityPct}%` }}
                  />
                </div>
              </article>
            );
          })}
        </div>

        <footer className="ov-stage-foot">
          {view.winners.length > 0 ? (
            <div className="ov-coin-winners">
              {view.winners.map((w) => (
                <span
                  key={w.key}
                  className={`ov-winner-chip ov-num${w.isConsolation ? ' is-consolation' : ''}`}
                >
                  {w.displayName} <strong>+{w.rewardText}</strong>
                  {w.suffix}
                </span>
              ))}
            </div>
          ) : (
            <span className="ov-subtle">{view.commandHint}</span>
          )}
          <div className="ov-race-meta ov-num">
            {view.consolationText && <span className="ov-subtle">{view.consolationText}</span>}
            {active.survivorCount !== undefined && (
              <span className="ov-meta-chip">
                {lang === 'en' ? 'Alive' : 'Vivos'}: {active.survivorCount}
              </span>
            )}
          </div>
        </footer>
      </div>
    </section>
  );
}

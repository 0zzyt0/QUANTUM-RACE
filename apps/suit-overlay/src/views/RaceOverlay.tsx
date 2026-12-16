import { useEffect, useMemo, useState } from 'react';
import {
  SuitShipPixelArt,
  createRaceDemoSnapshot,
  getSuitShip,
  rankRacePilots,
  resolveRaceTrackTheme,
  sanitizeRacePayload,
  type RaceOverlayPayload,
  type RacePhase,
  type SanitizedRacePayload,
} from '@quantum-race/suit-renderers';
import { useSuitOverlay } from '../connection';
import type { SuitOverlayParams } from '../params';
import { QuantumRaceStage } from '../pixi/QuantumRaceStage';
import { formatRacePodiumPrize, formatRaceTrackBadge } from './viewHelpers';

const PHASE_LABELS: Record<'es' | 'en', Record<RacePhase, string>> = {
  es: {
    idle: 'EN ESPERA',
    lobby: 'LOBBY ABIERTO · !unirse',
    countdown: 'DESPEGUE INMINENTE',
    running: 'CARRERA EN VIVO · !turbo',
    safety_delay: 'VENTANA DE SEGURIDAD',
    finished: 'PODIO OFICIAL',
  },
  en: {
    idle: 'STANDBY',
    lobby: 'LOBBY OPEN · !unirse',
    countdown: 'LAUNCH COUNTDOWN',
    running: 'LIVE RACE · !turbo',
    safety_delay: 'SAFETY DELAY',
    finished: 'OFFICIAL PODIUM',
  },
};

export interface RaceOverlayProps {
  params: SuitOverlayParams;
  reducedMotion: boolean;
  /** Optional static snapshot injection for deterministic SSR & unit tests. */
  testSnapshot?: RaceOverlayPayload;
}

const EMPTY_RACE: SanitizedRacePayload = {
  phase: 'idle',
  trackId: 'stanton',
  trackSize: 'medium',
  trackLength: 1000,
  elapsedMs: 0,
  pilots: [],
  podium: [],
};

/**
 * OBS browser-source overlay for Quantum Race 2.5D.
 * Renders the PixiJS v8 WebGL track stage + F1 live leaderboard + authoritative podium.
 * Never computes race outcomes or reveals podium entries before `phase === 'finished'`.
 */
export function RaceOverlay({ params, reducedMotion, testSnapshot }: RaceOverlayProps) {
  const [demoElapsedMs, setDemoElapsedMs] = useState(0);

  useEffect(() => {
    if (!params.demo || testSnapshot) return;
    const startedAt = Date.now();
    const id = window.setInterval(() => {
      setDemoElapsedMs(Date.now() - startedAt);
    }, 100);
    return () => window.clearInterval(id);
  }, [params.demo, testSnapshot]);

  const demoPayload = useMemo(
    () => (params.demo ? createRaceDemoSnapshot(demoElapsedMs) : undefined),
    [params.demo, demoElapsedMs],
  );

  const { snapshot } = useSuitOverlay<RaceOverlayPayload>('race', params.token, {
    demoFallback: demoPayload,
    enabled: !params.demo && !testSnapshot,
  });

  const active = useMemo(() => {
    if (testSnapshot) return sanitizeRacePayload(testSnapshot);
    if (params.demo && demoPayload) return demoPayload;
    if (snapshot) return sanitizeRacePayload(snapshot);
    return EMPTY_RACE;
  }, [testSnapshot, params.demo, demoPayload, snapshot]);

  const ranked = useMemo(() => rankRacePilots(active.pilots), [active.pilots]);
  const leaderProgressPct = Math.round((ranked[0]?.progress ?? 0) * 100);
  const topFive = ranked.slice(0, 5);
  const lang = params.lang;
  const trackTheme = resolveRaceTrackTheme(active.trackId);

  return (
    <section
      className={`ov-stage ov-race${params.layout === 'portrait' ? ' is-portrait' : ''}`}
      data-track={trackTheme.id}
      aria-label="Quantum Race 2.5D"
    >
      <QuantumRaceStage
        payload={active}
        transparent={params.transparent}
        quality={params.quality}
        targetFps={params.fps}
        scale={params.scale}
        reducedMotion={reducedMotion}
      />

      <div className="ov-stage-hud ov-race-hud">
        <header className="ov-stage-bar">
          <div className="ov-race-brand">
            <span className="ov-title">QUANTUM RACE 2.5D</span>
            <span
              className="ov-meta-chip ov-num"
              style={{ borderColor: trackTheme.accentCss, color: trackTheme.accentCss }}
            >
              {formatRaceTrackBadge(active, lang)}
            </span>
            {params.demo && <span className="ov-chip-demo">DEMO</span>}
          </div>
          <span className="ov-stage-phase ov-num">{PHASE_LABELS[lang][active.phase]}</span>
          <div className="ov-race-meta ov-num">
            <span className="ov-stage-count">
              {active.pilots.length} {lang === 'en' ? 'PILOTS' : 'PILOTOS'}
            </span>
            {active.prizeLabel && <strong className="ov-race-prize">{active.prizeLabel}</strong>}
          </div>
        </header>

        <div className="ov-race-middle">
          {topFive.length > 0 && active.phase !== 'finished' && (
            <aside
              className="ov-race-board"
              aria-label={lang === 'en' ? 'Live standings' : 'Clasificación en vivo'}
            >
              <p className="ov-title ov-race-board-title">
                {lang === 'en' ? 'LIVE ORDER' : 'ORDEN EN VIVO'}
              </p>
              <ol className="ov-race-board-list">
                {topFive.map((pilot, idx) => {
                  const ship = getSuitShip(pilot.shipId);
                  return (
                    <li
                      key={pilot.id}
                      className={`ov-race-row${pilot.turboActive ? ' is-turbo' : ''}`}
                    >
                      <span className="ov-num ov-race-pos">P{pilot.finishedRank ?? idx + 1}</span>
                      <span
                        className="ov-race-swatch"
                        style={{ backgroundColor: ship.palette.accent }}
                        aria-hidden
                      />
                      <span className="ov-race-name">{pilot.displayName}</span>
                      <span className="ov-race-turbos" aria-label={`Turbo ${pilot.turbosLeft}/3`}>
                        {[0, 1, 2].map((pip) => (
                          <span
                            key={pip}
                            className={`ov-turbo-pip${pip < pilot.turbosLeft ? ' is-full' : ''}`}
                          />
                        ))}
                      </span>
                      <span className="ov-num ov-race-pct">
                        {Math.round(pilot.progress * 100)}%
                      </span>
                    </li>
                  );
                })}
              </ol>
            </aside>
          )}

          {active.phase === 'countdown' && active.countdownSec ? (
            <div className="ov-race-countdown" role="status" aria-live="assertive">
              <span className="ov-title ov-race-countdown-label">
                {lang === 'en' ? 'IGNITION' : 'IGNICIÓN'}
              </span>
              <span className="ov-num ov-race-countdown-num">{active.countdownSec}</span>
            </div>
          ) : null}

          {active.phase === 'finished' && active.podium.length > 0 && (
            <div className="ov-race-podium" role="status" aria-live="polite">
              <p className="ov-title ov-race-podium-title">
                {lang === 'en' ? 'QUANTUM RACE PODIUM' : 'PODIO QUANTUM RACE'}
              </p>
              <div className="ov-race-podium-grid">
                {active.podium.map((entry) => {
                  const ship = getSuitShip(entry.shipId);
                  const prizeText = formatRacePodiumPrize(entry, active.prizeKind, lang);
                  return (
                    <div key={entry.pilotId} className={`ov-podium-slot is-rank-${entry.rank}`}>
                      <span className="ov-num ov-podium-rank">#{entry.rank}</span>
                      <div className="ov-podium-ship">
                        <SuitShipPixelArt
                          shipId={entry.shipId}
                          pixelScale={4}
                          turbo={entry.rank === 1}
                        />
                      </div>
                      <p className="ov-podium-pilot">{entry.displayName}</p>
                      <p className="ov-subtle">{ship.name[lang]}</p>
                      {prizeText && <strong className="ov-num ov-podium-prize">{prizeText}</strong>}
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>

        <footer className="ov-stage-foot ov-race-foot">
          <div className="ov-race-progress-wrap">
            <span className="ov-num ov-subtle">
              {lang === 'en' ? 'TRACK PROGRESS' : 'PROGRESO DE PISTA'}
            </span>
            <div className="ov-race-progress-bar" aria-hidden>
              <span className="ov-race-progress-fill" style={{ width: `${leaderProgressPct}%` }} />
            </div>
            <span className="ov-num">{leaderProgressPct}%</span>
          </div>
          {active.headline && <span className="ov-subtle">{active.headline}</span>}
        </footer>
      </div>
    </section>
  );
}

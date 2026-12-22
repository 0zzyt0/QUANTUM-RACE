import { useEffect, useMemo, useState } from 'react';
import {
  createDataHackDemoSnapshot,
  formatTimerSeconds,
  parseMaskedSlots,
  sanitizeDataHackPayload,
  type DataHackOverlayPayload,
  type MinigamePhase,
  type SanitizedDataHackPayload,
} from '@quantum-race/suit-renderers';
import { useSuitOverlay } from '../connection';
import type { SuitOverlayParams } from '../params';
import { PixelSceneView } from '../pixi/PixelSceneView';
import '../styles-arcade-polish.css';
import { computeDataHackProgress } from './arcadeOverlayHelpers';
import { buildDataHackPresentation } from './viewHelpers';

const PHASE_LABELS: Record<'es' | 'en', Record<MinigamePhase, string>> = {
  es: {
    idle: 'EN ESPERA',
    lobby: 'LOBBY ABIERTO · !unirse',
    running: 'INTRUSIÓN ACTIVA · !hack / !letra',
    safety_delay: 'DESCIFRANDO HASH…',
    reveal: 'CLAVE DESCIFRADA',
    finished: 'SESIÓN FINALIZADA',
  },
  en: {
    idle: 'STANDBY',
    lobby: 'LOBBY OPEN · !unirse',
    running: 'INTRUSION LIVE · !hack / !letra',
    safety_delay: 'DECRYPTING HASH…',
    reveal: 'KEY DECRYPTED',
    finished: 'SESSION COMPLETE',
  },
};

const EMPTY_DATAHACK: SanitizedDataHackPayload = {
  phase: 'idle',
  participantCount: 0,
  followerOnly: true,
  maskedPattern: '',
  wildcardsUsed: 0,
  wildcardsTotal: 3,
  wildcardLockRemainingMs: null,
  wildcardCooldownRemainingMs: null,
  revealedLetters: [],
  recentAttempts: [],
  revealedWord: null,
  winnerDisplayName: null,
};

export interface DataHackOverlayProps {
  params: SuitOverlayParams;
  reducedMotion: boolean;
  testSnapshot?: DataHackOverlayPayload;
}

/**
 * OBS overlay for DataHack (hidden-word decryption terminal with 3 global `!letra` wildcards).
 * Never displays `revealedWord` or `winnerDisplayName` before `phase === 'reveal' || 'finished'`.
 */
export function DataHackOverlay({ params, reducedMotion, testSnapshot }: DataHackOverlayProps) {
  const [demoElapsedMs, setDemoElapsedMs] = useState(0);

  useEffect(() => {
    if (!params.demo || testSnapshot) return;
    const started = Date.now();
    const id = window.setInterval(() => setDemoElapsedMs(Date.now() - started), 150);
    return () => window.clearInterval(id);
  }, [params.demo, testSnapshot]);

  const demoPayload = useMemo(
    () => (params.demo ? createDataHackDemoSnapshot(demoElapsedMs) : undefined),
    [params.demo, demoElapsedMs],
  );

  const { snapshot } = useSuitOverlay<DataHackOverlayPayload>('datahack', params.token, {
    demoFallback: demoPayload,
    enabled: !params.demo && !testSnapshot,
  });

  const active = useMemo(() => {
    if (testSnapshot) return sanitizeDataHackPayload(testSnapshot);
    if (params.demo && demoPayload) return demoPayload;
    if (snapshot) return sanitizeDataHackPayload(snapshot);
    return EMPTY_DATAHACK;
  }, [testSnapshot, params.demo, demoPayload, snapshot]);

  const noWinner = active.phase === 'finished' && !active.winnerDisplayName;
  const displayPattern = active.revealedWord ?? active.maskedPattern;
  const cells = useMemo(() => parseMaskedSlots(displayPattern), [displayPattern]);
  const progress = useMemo(() => computeDataHackProgress(cells), [cells]);
  const lang = params.lang;
  const view = buildDataHackPresentation(active, lang);
  const wildcardSlots = Array.from({ length: active.wildcardsTotal }, (_, i) => i);

  return (
    <section className="ov-stage ov-datahack" aria-label="DataHack">
      <PixelSceneView
        seed={active.cosmeticSeed ?? 20261214}
        transparent={params.transparent}
        quality={params.quality}
        targetFps={params.fps}
        scale={params.scale}
        reducedMotion={reducedMotion}
        accentHex={0xff3b5c}
      />

      <div className="ov-stage-hud">
        <header className="ov-stage-bar">
          <div className="ov-race-brand">
            <span className="ov-title">DATAHACK</span>
            {params.demo && <span className="ov-chip-demo">DEMO</span>}
          </div>
          <span className="ov-stage-phase ov-num">{PHASE_LABELS[lang][active.phase]}</span>
          <div className="ov-race-meta ov-num">
            {active.remainingMs ? (
              <span className="ov-stage-count">{formatTimerSeconds(active.remainingMs)}</span>
            ) : null}
            <span>
              {active.participantCount} {lang === 'en' ? 'HACKERS' : 'HACKERS'}
            </span>
            {view.entryCostBadge && <span className="ov-meta-chip">{view.entryCostBadge}</span>}
            {view.followerBadge && <span className="ov-meta-chip">{view.followerBadge}</span>}
            {!noWinner && active.phase !== 'idle' && active.prizeLabel && (
              <strong className="ov-race-prize">{active.prizeLabel}</strong>
            )}
          </div>
        </header>

        <div className="ov-hack-terminal">
          <div className="ov-hack-sysline ov-num">
            <span>SYS://QUANTUM_CIPHER // NODE-04</span>
            <span>
              {lang === 'en' ? 'DECRYPTION' : 'DESCIFRADO'} {progress.pct}% ({progress.revealed}/
              {progress.totalLetters})
            </span>
          </div>
          {progress.totalLetters > 0 && (
            <div className="ov-hack-progress-wrap" aria-hidden>
              <div className="ov-hack-progress-track">
                <div className="ov-hack-progress-fill" style={{ width: `${progress.pct}%` }} />
              </div>
            </div>
          )}
          <div className="ov-hack-top">
            <span className="ov-title ov-hack-cat">
              {active.category || (lang === 'en' ? 'ENCRYPTED PAYLOAD' : 'CARGA CIFRADA')}
            </span>
            <div className="ov-hack-wildcards ov-num">
              <span className="ov-subtle">!letra</span>
              {view.wildcardStatus && (
                <span className={`ov-meta-chip is-${view.wildcardStatus.tone}`}>
                  {view.wildcardStatus.label}
                </span>
              )}
              {wildcardSlots.map((idx) => {
                const letter = active.revealedLetters[idx];
                const used = idx < active.wildcardsUsed;
                return (
                  <span key={idx} className={`ov-wildcard-cell${used ? ' is-used' : ''}`}>
                    {letter ?? (used ? '×' : '?')}
                  </span>
                );
              })}
            </div>
          </div>

          <div
            className={`ov-hack-slots ov-num${active.revealedWord ? ' is-decrypted' : ''}`}
            role="status"
            aria-live="polite"
          >
            {cells.length > 0 ? (
              cells.map((cell, i) => (
                <span key={i} className={`ov-hack-cell is-${cell.kind}`}>
                  {cell.kind === 'blank' ? '·' : cell.char}
                </span>
              ))
            ) : (
              <span className="ov-subtle">
                {lang === 'en' ? 'Awaiting cipher stream…' : 'Esperando flujo cifrado…'}
              </span>
            )}
          </div>

          {noWinner && (
            <div role="status" className="ov-subtle">
              {lang === 'en'
                ? 'NO WINNER · NO PRIZE OR REFUNDS'
                : 'SIN GANADOR · SIN PREMIO NI DEVOLUCIÓN'}
            </div>
          )}
          {active.winnerDisplayName && (
            <div className="ov-hack-winner ov-num">
              {lang === 'en' ? 'DECRYPTED BY' : 'DESCIFRADO POR'}:{' '}
              <strong>@{active.winnerDisplayName}</strong>
            </div>
          )}

          {active.recentAttempts.length > 0 && (
            <ul className="ov-hack-log ov-num">
              {active.recentAttempts.map((a, idx) => (
                <li
                  key={`${idx}-${a.displayName}-${a.guess}`}
                  className={a.matched ? 'is-match' : ''}
                >
                  <span className="ov-subtle">&gt; {a.displayName}</span>
                  <span>{a.guess}</span>
                </li>
              ))}
            </ul>
          )}
        </div>

        <footer className="ov-stage-foot">
          <span className="ov-subtle">
            {lang === 'en'
              ? '2 lives · !hack <word> · 3 shared !letra X hints · Hints cost no lives.'
              : '2 vidas · !hack <palabra> · 3 comodines globales !letra X · Las letras no gastan vidas.'}
          </span>
        </footer>
      </div>
    </section>
  );
}

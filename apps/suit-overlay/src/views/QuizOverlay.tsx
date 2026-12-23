import { useEffect, useMemo, useState } from 'react';
import {
  createQuizDemoSnapshot,
  formatTimerSeconds,
  formatRewardValue,
  sanitizeQuizPayload,
  type MinigamePhase,
  type QuizOverlayPayload,
  type SanitizedQuizPayload,
} from '@quantum-race/suit-renderers';
import { useSuitOverlay } from '../connection';
import type { SuitOverlayParams } from '../params';
import en from '../locales/quiz.en.json';
import es from '../locales/quiz.es.json';
import { PixelSceneView } from '../pixi/PixelSceneView';

const PHASE_LABELS: Record<'es' | 'en', Record<MinigamePhase, string>> = {
  es: {
    idle: 'EN ESPERA',
    lobby: 'LOBBY ABIERTO · !unirse',
    running: 'RESPONDE EN CHAT · !A !B !C !D',
    safety_delay: 'RESPUESTAS BLOQUEADAS',
    reveal: 'RESPUESTA CORRECTA',
    finished: 'CLASIFICACIÓN FINAL',
  },
  en: {
    idle: 'STANDBY',
    lobby: 'LOBBY OPEN · !unirse',
    running: 'ANSWER IN CHAT · !A !B !C !D',
    safety_delay: 'ANSWERS LOCKED',
    reveal: 'CORRECT ANSWER',
    finished: 'FINAL STANDINGS',
  },
};

const EMPTY_QUIZ: SanitizedQuizPayload = {
  phase: 'idle',
  round: 1,
  totalRounds: 1,
  participantCount: 0,
  question: '',
  options: [],
  correctOptionKey: null,
  leaderboard: [],
};

export interface QuizOverlayProps {
  params: SuitOverlayParams;
  reducedMotion: boolean;
  testSnapshot?: QuizOverlayPayload;
}

/**
 * OBS overlay for SC Quiz! (Star Citizen trivia with subscription shields).
 * Never exposes `correctOptionKey` or vote breakdown prior to reveal.
 */
export function QuizOverlay({ params, reducedMotion, testSnapshot }: QuizOverlayProps) {
  const [demoElapsedMs, setDemoElapsedMs] = useState(0);

  useEffect(() => {
    if (!params.demo || testSnapshot) return;
    const started = Date.now();
    const id = window.setInterval(() => setDemoElapsedMs(Date.now() - started), 150);
    return () => window.clearInterval(id);
  }, [params.demo, testSnapshot]);

  const demoPayload = useMemo(
    () => (params.demo ? createQuizDemoSnapshot(demoElapsedMs, params.lang) : undefined),
    [params.demo, demoElapsedMs, params.lang],
  );

  const { snapshot } = useSuitOverlay<QuizOverlayPayload>('quiz', params.token, {
    demoFallback: demoPayload,
    enabled: !params.demo && !testSnapshot,
  });

  const active = useMemo(() => {
    if (testSnapshot) return sanitizeQuizPayload(testSnapshot);
    if (params.demo && demoPayload) return demoPayload;
    if (snapshot) return sanitizeQuizPayload(snapshot);
    return EMPTY_QUIZ;
  }, [testSnapshot, params.demo, demoPayload, snapshot]);

  const lang = params.lang;
  const rules = active.config;
  const cancelled = Boolean(active.end);
  const copy = lang === 'en' ? en : es;
  const deferred =
    active.end === 'noCorrectAnswers' || active.end === 'noEligibleSurvivor'
      ? copy[active.end]
      : undefined;
  const title = deferred
    ? copy.deferred
    : cancelled
      ? copy.cancelled
      : PHASE_LABELS[lang][active.phase];

  return (
    <section className="ov-stage ov-quiz" aria-label="SC Quiz!">
      <PixelSceneView
        seed={active.cosmeticSeed ?? 20261214}
        transparent={params.transparent}
        quality={params.quality}
        targetFps={params.fps}
        scale={params.scale}
        reducedMotion={reducedMotion}
        accentHex={0x00e0ff}
      />

      <div className="ov-stage-hud">
        <header className="ov-stage-bar">
          <div className="ov-race-brand">
            <span className="ov-title">SC QUIZ!</span>
            <span className="ov-num ov-subtle">
              R{active.round}/{active.totalRounds}
            </span>
            {params.demo && <span className="ov-chip-demo">DEMO</span>}
          </div>
          <span className="ov-stage-phase ov-num">{title}</span>
          <div className="ov-race-meta ov-num">
            {active.remainingMs ? (
              <span className="ov-stage-count">{formatTimerSeconds(active.remainingMs)}</span>
            ) : null}
            <span>
              {active.participantCount} {lang === 'en' ? 'PILOTS' : 'PILOTOS'}
            </span>
            {active.prizeLabel && <strong className="ov-race-prize">{active.prizeLabel}</strong>}
          </div>
        </header>

        <div className="ov-quiz-body">
          <div className="ov-quiz-card">
            <div className="ov-quiz-meta">
              {rules && !cancelled && (
                <span className="ov-num">
                  {copy.entry} · {formatRewardValue(rules.fee, rules.feeKind, lang)} · {copy.prize}{' '}
                  · {formatRewardValue(rules.prizes[0] ?? 0, rules.prizeKind, lang)}
                </span>
              )}
              {active.category && <span className="ov-title ov-quiz-cat">{active.category}</span>}
              {active.shields && (
                <div
                  className="ov-quiz-shields ov-num"
                  aria-label={lang === 'en' ? 'Active sub shields' : 'Escudos de suscripción'}
                >
                  <span className="ov-shield-chip is-t1">T1 ×{active.shields.tier1}</span>
                  <span className="ov-shield-chip is-t2">T2 ×{active.shields.tier2}</span>
                  <span className="ov-shield-chip is-t3">T3 ×{active.shields.tier3}</span>
                </div>
              )}
            </div>

            {active.winner && rules && (
              <strong className="ov-race-prize">
                {copy.winner} · #{active.winner.rank} {active.winner.displayName} ·{' '}
                {formatRewardValue(active.winner.paid, rules.prizeKind, lang)}
              </strong>
            )}
            <p className="ov-quiz-question">
              {deferred ?? (cancelled ? title : active.question || copy.waiting)}
            </p>

            <div className="ov-quiz-options">
              {active.options.map((opt) => {
                const isCorrect = active.correctOptionKey === opt.key;
                const isDimmed = active.correctOptionKey !== null && !isCorrect;
                return (
                  <div
                    key={opt.key}
                    className={`ov-quiz-opt${isCorrect ? ' is-correct' : ''}${isDimmed ? ' is-dim' : ''}`}
                  >
                    <span className="ov-title ov-quiz-key">{opt.key}</span>
                    <span className="ov-quiz-label">{opt.label}</span>
                    {opt.votes !== undefined && (
                      <span className="ov-num ov-quiz-votes">{opt.votes}</span>
                    )}
                  </div>
                );
              })}
            </div>
            {active.explanation && <p className="ov-subtle">{active.explanation}</p>}
          </div>
        </div>

        <footer className="ov-stage-foot ov-quiz-foot">
          <div className="ov-quiz-leaders ov-num">
            {active.leaderboard.map((entry) => (
              <span key={`${entry.rank}-${entry.displayName}`} className="ov-leader-pill">
                <strong>#{entry.rank}</strong> {entry.displayName} · {entry.score}
                {active.phase === 'finished' &&
                  rules &&
                  !active.winner &&
                  (entry.paid ?? 0) > 0 && (
                    <strong> · {formatRewardValue(entry.paid ?? 0, rules.prizeKind, lang)}</strong>
                  )}
                {entry.shieldTier ? ` [T${entry.shieldTier}]` : ''}
              </span>
            ))}
          </div>
          {active.survivorCount !== undefined && (
            <span className="ov-num ov-race-prize">
              {lang === 'en'
                ? `SURVIVORS: ${active.survivorCount}`
                : `SUPERVIVIENTES: ${active.survivorCount}`}
            </span>
          )}
        </footer>
      </div>
    </section>
  );
}

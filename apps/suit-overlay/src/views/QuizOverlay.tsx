import { useEffect, useMemo, useRef, useState } from 'react';
import {
  formatRewardValue,
  formatTimerSeconds,
  sanitizeQuizPayload,
  type MinigamePhase,
  type QuizOverlayPayload,
  type SanitizedQuizPayload,
} from '@quantum-race/suit-renderers';
import { QuizTvAudio } from '../audio/quizAudio';
import { useSuitOverlay } from '../connection';
import en from '../locales/quiz.en.json';
import es from '../locales/quiz.es.json';
import type { SuitOverlayParams } from '../params';
import { PixelSceneView } from '../pixi/PixelSceneView';
import '../styles-quiz-tv.css';
import { QuizVisualScanner } from './QuizVisualScanner';
import {
  QUIZ_OPTION_THEMES,
  buildQuizTvDemoSnapshot,
  computeQuizVotePct,
  resolveQuizVisualRound,
} from './quizTvModels';

const PHASE_LABELS: Record<'es' | 'en', Record<MinigamePhase, string>> = {
  es: {
    idle: 'PLATÓ EN ESPERA',
    lobby: 'CONCURSANTES · !unirse',
    running: '¡RESPONDE EN CHAT! · !A !B !C !D',
    safety_delay: '¡TIEMPO! BLOQUEANDO RESPUESTAS…',
    reveal: '¡RESPUESTA CORRECTA!',
    finished: 'GRAN FINAL · PODIO',
  },
  en: {
    idle: 'STUDIO STANDBY',
    lobby: 'CONTESTANTS · !unirse',
    running: 'ANSWER IN CHAT! · !A !B !C !D',
    safety_delay: 'TIME UP! LOCKING ANSWERS…',
    reveal: 'CORRECT ANSWER!',
    finished: 'GRAND FINALE · PODIUM',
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
 * OBS TV Game-Show overlay for SC Quiz! (`SQP-069`):
 * - Color-coded A/B/C/D plaques with dramatic reveals & live vote bars,
 * - Animated TV studio spotlights, countdown bar & procedural Web Audio SFX,
 * - Every-5th-question Visual Mystery Round (ship, weapon, armor, gadget) with
 *   selectable pixelated or quantum-distorted reveal,
 * - Strict pre-reveal secrecy: never exposes `correctOptionKey` or votes early.
 */
export function QuizOverlay({ params, reducedMotion, testSnapshot }: QuizOverlayProps) {
  const [demoElapsedMs, setDemoElapsedMs] = useState(0);
  const [sfxEnabled, setSfxEnabled] = useState(() => !params.demo || params.sound);
  const audioRef = useRef<QuizTvAudio | null>(null);
  const lastPhaseSigRef = useRef('');
  const lastTickSecRef = useRef(-1);
  const roundMaxMsRef = useRef(20_000);

  useEffect(() => {
    const audio = new QuizTvAudio();
    audio.setMuted(!sfxEnabled);
    if (sfxEnabled) audio.unlock();
    audioRef.current = audio;
    return () => {
      audio.dispose();
      audioRef.current = null;
    };
  }, []);

  useEffect(() => {
    audioRef.current?.setMuted(!sfxEnabled);
    if (sfxEnabled) audioRef.current?.unlock();
  }, [sfxEnabled]);

  useEffect(() => {
    if (!params.demo || testSnapshot) return;
    const started = Date.now();
    const id = window.setInterval(() => setDemoElapsedMs(Date.now() - started), 150);
    return () => window.clearInterval(id);
  }, [params.demo, testSnapshot]);

  const demoPayload = useMemo(
    () =>
      params.demo ? buildQuizTvDemoSnapshot(demoElapsedMs, params.lang, 'pixelated') : undefined,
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

  const visualRound = useMemo(() => resolveQuizVisualRound(active, 'pixelated'), [active]);

  // Track max remainingMs per round for smooth countdown progress strip
  const remainingMs = active.remainingMs ?? 0;
  if (active.phase === 'running' && remainingMs > roundMaxMsRef.current) {
    roundMaxMsRef.current = remainingMs;
  }

  // Trigger procedural TV game-show SFX on phase transitions and final 5s countdown
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    const sig = `${active.round}:${active.phase}:${active.question}`;
    if (sig !== lastPhaseSigRef.current) {
      lastPhaseSigRef.current = sig;
      lastTickSecRef.current = -1;
      if (active.phase === 'running') {
        roundMaxMsRef.current = Math.max(5_000, active.remainingMs ?? 20_000);
        audio.playQuestionIntro(Boolean(visualRound));
      } else if (active.phase === 'safety_delay') {
        audio.playAnswersLocked();
      } else if (active.phase === 'reveal') {
        audio.playRevealFanfare(false);
      } else if (active.phase === 'finished') {
        audio.playRevealFanfare(true);
      }
    }
  }, [active.round, active.phase, active.question, active.remainingMs, visualRound]);

  useEffect(() => {
    if (active.phase !== 'running' || remainingMs <= 0) return;
    const sec = Math.ceil(remainingMs / 1000);
    if (sec <= 5 && sec >= 1 && sec !== lastTickSecRef.current) {
      lastTickSecRef.current = sec;
      audioRef.current?.playCountdownTick(sec <= 2);
    }
  }, [active.phase, remainingMs]);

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

  const revealed = active.phase === 'reveal' || active.phase === 'finished';
  const totalVotes = active.options.reduce((sum, opt) => sum + (opt.votes ?? 0), 0);
  const timerPct =
    active.phase === 'running' && roundMaxMsRef.current > 0
      ? Math.max(0, Math.min(100, (remainingMs / roundMaxMsRef.current) * 100))
      : active.phase === 'safety_delay'
        ? 0
        : 100;
  const timerState =
    active.phase === 'running' && remainingMs > 0 && remainingMs <= 5_000
      ? 'is-critical'
      : active.phase === 'running' && remainingMs > 0 && remainingMs <= 9_000
        ? 'is-urgent'
        : '';

  const milestoneCount = Math.min(active.totalRounds, 10);
  const everyN = visualRound?.everyN ?? active.tvVisual?.everyN ?? 5;

  return (
    <section
      className={`ov-stage ov-quiz ov-quiz-tv${reducedMotion ? ' is-reduced-motion' : ''}`}
      data-quiz-phase={active.phase}
      data-quiz-visual={visualRound ? visualRound.effect : 'none'}
      aria-label="SC Quiz!"
    >
      <PixelSceneView
        seed={active.cosmeticSeed ?? 20261214}
        transparent={params.transparent}
        quality={params.quality}
        targetFps={params.fps}
        scale={params.scale}
        reducedMotion={reducedMotion}
        accentHex={visualRound ? 0xfbbf24 : 0x00e0ff}
      />

      <div className="ov-quiz-tv-spotlights" aria-hidden>
        <div className="ov-quiz-tv-beam is-left" />
        <div className="ov-quiz-tv-beam is-right" />
      </div>

      <div className="ov-stage-hud">
        <header className="ov-stage-bar ov-quiz-tv-bar">
          <div className="ov-race-brand">
            <span className="ov-title ov-quiz-tv-logo">SC QUIZ!</span>
            <span className="ov-num ov-subtle">
              R{active.round}/{active.totalRounds}
            </span>
            {params.demo && <span className="ov-chip-demo">DEMO</span>}
          </div>
          <span className="ov-stage-phase ov-num">{title}</span>
          <div className="ov-race-meta ov-num">
            {remainingMs > 0 && (
              <span className="ov-stage-count">{formatTimerSeconds(remainingMs)}</span>
            )}
            <span>
              {active.participantCount} {lang === 'en' ? 'PILOTS' : 'PILOTOS'}
            </span>
            {active.prizeLabel && <strong className="ov-race-prize">{active.prizeLabel}</strong>}
            <button
              type="button"
              className={`ov-quiz-sfx-btn ov-num${sfxEnabled ? '' : ' is-muted'}`}
              onClick={() => {
                setSfxEnabled((v) => !v);
                audioRef.current?.unlock();
              }}
            >
              {sfxEnabled ? 'SFX ON' : 'SFX OFF'}
            </button>
          </div>
        </header>

        <div className="ov-quiz-body">
          <div
            key={`${active.round}-${active.question}`}
            className={`ov-quiz-tv-card${visualRound ? ' is-visual-round' : ''}`}
          >
            {(active.phase === 'running' || active.phase === 'safety_delay') && (
              <div className="ov-quiz-tv-timer-track" aria-hidden>
                <div
                  className={`ov-quiz-tv-timer-fill ${timerState}`}
                  style={{ width: `${timerPct}%` }}
                />
              </div>
            )}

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

            {milestoneCount > 1 && (
              <div className="ov-quiz-milestones ov-num" aria-hidden>
                {Array.from({ length: milestoneCount }, (_, idx) => {
                  const r = idx + 1;
                  const isVis = r % everyN === 0;
                  const isCurrent = r === active.round;
                  const isDone = r < active.round;
                  return (
                    <span
                      key={r}
                      className={`ov-quiz-milestone-dot${isVis ? ' is-visual-slot' : ''}${isCurrent ? ' is-current' : ''}${isDone ? ' is-done' : ''}`}
                    >
                      {isVis ? `★${r}` : r}
                    </span>
                  );
                })}
              </div>
            )}

            {active.winner && rules && (
              <strong className="ov-race-prize">
                {copy.winner} · #{active.winner.rank} {active.winner.displayName} ·{' '}
                {formatRewardValue(active.winner.paid, rules.prizeKind, lang)}
              </strong>
            )}

            {visualRound && (
              <QuizVisualScanner
                item={visualRound.item}
                effect={visualRound.effect}
                revealed={revealed}
                lang={lang}
                reducedMotion={reducedMotion}
              />
            )}

            <p className="ov-quiz-tv-question">
              {deferred ?? (cancelled ? title : active.question || copy.waiting)}
            </p>

            <div className="ov-quiz-tv-options">
              {active.options.map((opt) => {
                const theme = QUIZ_OPTION_THEMES[opt.key];
                const isCorrect = active.correctOptionKey === opt.key;
                const isDimmed = active.correctOptionKey !== null && !isCorrect;
                const isLocked = active.phase === 'safety_delay';
                const votePct = revealed ? computeQuizVotePct(opt.votes, totalVotes) : 0;

                return (
                  <div
                    key={opt.key}
                    className={`ov-quiz-tv-opt${isCorrect ? ' is-correct' : ''}${isDimmed ? ' is-dim' : ''}${isLocked ? ' is-locked' : ''}`}
                    data-option-key={opt.key}
                    style={{
                      ['--opt-accent' as string]: theme.accentHex,
                      ['--opt-sec' as string]: theme.secondaryHex,
                      ['--opt-rgb' as string]: theme.rgb,
                    }}
                  >
                    {revealed && (
                      <span
                        className="ov-quiz-tv-vote-bar"
                        style={{ width: `${votePct}%` }}
                        aria-hidden
                      />
                    )}
                    <span className="ov-title ov-quiz-tv-letter">{opt.key}</span>
                    <span className="ov-quiz-tv-opt-label">{opt.label}</span>
                    {revealed && opt.votes !== undefined && (
                      <span className="ov-num ov-quiz-tv-votes">
                        {opt.votes} ({votePct}%)
                      </span>
                    )}
                  </div>
                );
              })}
            </div>

            {active.explanation && <p className="ov-quiz-tv-explanation">{active.explanation}</p>}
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

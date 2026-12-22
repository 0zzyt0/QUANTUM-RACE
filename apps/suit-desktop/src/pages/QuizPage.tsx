import { useMemo, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import {
  AlertTriangle,
  Ban,
  BrainCircuit,
  Check,
  Coins,
  Info,
  Lock,
  MonitorPlay,
  Shield,
  ShieldCheck,
  Timer,
  Trophy,
  Users,
} from 'lucide-react';
import {
  EmptyState,
  StatusBadge,
  SuitButton,
  SuitModal,
  SuitPanel,
  TelemetryStat,
  type SuitLocale,
} from '@quantum-race/suit-ui';
import { formatTimerSeconds, isRevealPhase } from '@quantum-race/suit-renderers/minigame-models';
import {
  QUIZ_CONFIG_BOUNDS,
  arcadeBadgeKind,
  createQuizPreviewScenario,
  validateQuizConfig,
  type QuizConfig,
  type QuizConfigDraft,
  type QuizScenarioId,
} from '../components/arcadeGiveawayModels';

import { LiveQuiz } from './LiveQuiz';
import type { SanitizedQuizPayload } from '@quantum-race/suit-renderers/minigame-models';

interface QuizPageProps {
  onOpenObs?: () => void;
}

const SCENARIOS: readonly QuizScenarioId[] = [
  'idle',
  'lobby',
  'running',
  'safety_delay',
  'reveal',
  'finished',
  'cancelled',
  'error',
];

const DEFAULT_CONFIG: QuizConfig = { prizeQc: 1500, totalRounds: 5, questionDurationSec: 25 };

export function QuizPage(props: QuizPageProps) {
  const [demo, setDemo] = useState(false);
  const { t } = useTranslation();
  if (!demo)
    return (
      <LiveQuiz
        {...props}
        onDemo={() => setDemo(true)}
        stage={(overlay) => <QuizStage overlay={overlay} />}
      />
    );
  return (
    <>
      <SuitButton onClick={() => setDemo(false)}>{t('quiz.live.back')}</SuitButton>
      <Preview {...props} />
    </>
  );
}

function QuizStage({ overlay }: { overlay: SanitizedQuizPayload }) {
  const { t } = useTranslation();
  const revealed = isRevealPhase(overlay.phase);
  return (
    <div className="suit-quiz-stage">
      <div className="suit-quiz-q-head">
        {overlay.category && <span className="suit-cmd-chip">{overlay.category}</span>}
        {overlay.shields && (
          <div className="suit-arcade-chips suit-num">
            <span className="suit-cmd-chip">T1: {overlay.shields.tier1}</span>
            <span className="suit-cmd-chip">T2: {overlay.shields.tier2}</span>
            <span className="suit-cmd-chip">T3: {overlay.shields.tier3}</span>
          </div>
        )}
      </div>

      <p className="suit-quiz-question">{overlay.question}</p>

      <div className="suit-quiz-options">
        {overlay.options.map((opt) => {
          const isCorrect = revealed && overlay.correctOptionKey === opt.key;
          return (
            <div key={opt.key} className={`suit-quiz-option${isCorrect ? ' is-correct' : ''}`}>
              <span className="suit-cmd-chip suit-num">{opt.key}</span>
              <span className="suit-quiz-option-label">{opt.label}</span>
              {revealed && opt.votes !== undefined && (
                <span className="suit-num suit-hint">
                  {t('quiz.votesCount', { count: opt.votes })}
                </span>
              )}
              {isCorrect && <Check size={15} aria-hidden />}
            </div>
          );
        })}
      </div>

      {revealed && overlay.explanation && <p className="suit-panel-desc">{overlay.explanation}</p>}
      {!revealed ? (
        <div className="suit-arcade-secret-row">
          <Lock size={14} aria-hidden />
          <span>{t('quiz.hiddenAnswerNotice')}</span>
        </div>
      ) : (
        overlay.leaderboard.length > 0 && (
          <div className="suit-arcade-winners" role="status">
            <div className="suit-arcade-winners-head">
              <Trophy size={16} aria-hidden />
              <span className="suit-title">{t('quiz.leaderboardTitle')}</span>
            </div>
            <div className="suit-arcade-chips">
              {overlay.leaderboard.map((entry) => (
                <span key={entry.rank} className="suit-cmd-chip suit-num">
                  #{entry.rank} {entry.displayName} ({entry.score})
                  {overlay.phase === 'finished' &&
                    overlay.config &&
                    !overlay.winner &&
                    (entry.paid ?? 0) > 0 && (
                      <>
                        {' '}
                        · {entry.paid ?? 0} {overlay.config.prizeKind === 'qc' ? 'QC' : 'Tickets'}
                      </>
                    )}
                </span>
              ))}
            </div>
          </div>
        )
      )}
    </div>
  );
}

/** SC Quiz! desktop operator console (SQP-021, preview mode with strict secrecy). */
function Preview({ onOpenObs }: QuizPageProps) {
  const { t, i18n } = useTranslation();
  const locale: SuitLocale = i18n.language === 'en' ? 'en' : 'es';

  const [scenario, setScenario] = useState<QuizScenarioId>('running');
  const [config, setConfig] = useState<QuizConfig>(DEFAULT_CONFIG);
  const [draft, setDraft] = useState<QuizConfigDraft>({
    prizeQc: String(DEFAULT_CONFIG.prizeQc),
    totalRounds: String(DEFAULT_CONFIG.totalRounds),
    questionDurationSec: String(DEFAULT_CONFIG.questionDurationSec),
  });
  const [configError, setConfigError] = useState<string | null>(null);
  const [configSaved, setConfigSaved] = useState(false);
  const [cancelOpen, setCancelOpen] = useState(false);

  const state = useMemo(
    () => createQuizPreviewScenario(scenario, locale, config),
    [scenario, locale, config],
  );

  const canCancel =
    state.status === 'lobby' || state.status === 'running' || state.status === 'safety_delay';

  const handleApply = (e: FormEvent) => {
    e.preventDefault();
    setConfigSaved(false);
    const check = validateQuizConfig(draft);
    if (!check.ok) {
      const key =
        check.reason === 'notInteger' ? 'arcade.errors.notInteger' : 'arcade.errors.outOfRange';
      setConfigError(
        t(key, { field: t(`quiz.fields.${check.field}`), min: check.min, max: check.max }),
      );
      return;
    }
    setConfigError(null);
    setConfig(check.config);
    setConfigSaved(true);
  };

  return (
    <div className="suit-grid">
      <SuitPanel
        title={t('quiz.consoleTitle')}
        code="QUIZ-01"
        tone={state.status === 'error' ? 'crimson' : 'cyan'}
        className="suit-span-2"
        actions={
          <div className="suit-comms-badges">
            <StatusBadge status="info">{t('arcade.previewBadge')}</StatusBadge>
            <StatusBadge
              status={arcadeBadgeKind(state.status)}
              showLed
              pulse={state.status === 'running' || state.status === 'lobby'}
            >
              {t(`arcade.phase.${state.status}`)}
            </StatusBadge>
          </div>
        }
      >
        <div className="suit-arcade-console">
          <div className="suit-earning-banner">
            <div className="suit-earning-banner-copy">
              <Info size={16} aria-hidden />
              <span>{t('arcade.previewNotice')}</span>
            </div>
            <div className="suit-earning-banner-meta">
              <span className="suit-cmd-chip suit-num">
                {t('quiz.roundChip', {
                  round: state.overlay.round,
                  total: state.overlay.totalRounds,
                })}
              </span>
              <span className="suit-cmd-chip suit-num">
                <Timer size={12} aria-hidden /> {formatTimerSeconds(state.overlay.remainingMs ?? 0)}
              </span>
              {canCancel && (
                <SuitButton variant="danger" onClick={() => setCancelOpen(true)}>
                  <Ban size={14} aria-hidden />
                  {t('arcade.cancelSession')}
                </SuitButton>
              )}
            </div>
          </div>

          <div className="suit-arcade-scenarios" role="group" aria-label={t('arcade.scenarios')}>
            {SCENARIOS.map((id) => (
              <SuitButton key={id} active={scenario === id} onClick={() => setScenario(id)}>
                {t(`quiz.scenarios.${id}`)}
              </SuitButton>
            ))}
          </div>

          {state.errorKey && (
            <div className="suit-inline-alert is-error" role="alert">
              <AlertTriangle size={15} aria-hidden />
              <span>{t(state.errorKey)}</span>
            </div>
          )}

          {state.status === 'cancelled' && (
            <div className="suit-inline-alert is-warn" role="status">
              <Ban size={15} aria-hidden />
              <span>{t('arcade.cancelledNotice')}</span>
            </div>
          )}

          <div className="suit-stats">
            <TelemetryStat
              label={t('quiz.stats.prize')}
              value={state.prizeQc}
              locale={locale}
              unit="QC"
              icon={Coins}
              tone="amber"
            />
            <TelemetryStat
              label={t('quiz.stats.players')}
              value={state.overlay.participantCount}
              locale={locale}
              icon={Users}
              tone="cyan"
            />
            <TelemetryStat
              label={t('quiz.stats.shields')}
              value={
                state.overlay.shields
                  ? state.overlay.shields.tier1 +
                    state.overlay.shields.tier2 +
                    state.overlay.shields.tier3
                  : 0
              }
              locale={locale}
              icon={Shield}
              tone="violet"
            />
          </div>

          {state.status === 'idle' ? (
            <EmptyState
              icon={BrainCircuit}
              title={t('quiz.emptyTitle')}
              description={t('quiz.emptyDesc')}
            />
          ) : (
            <QuizStage overlay={state.overlay} />
          )}
        </div>
      </SuitPanel>

      <SuitPanel title={t('quiz.configTitle')} code="QUIZ-02" tone="amber">
        <form className="suit-earning-form" onSubmit={handleApply} noValidate>
          <p className="suit-hint">{t('quiz.configHint')}</p>
          <div className="suit-earning-grid">
            <label className="suit-field">
              <span className="suit-field-label">
                {t('quiz.fields.prizeQc')} ({QUIZ_CONFIG_BOUNDS.prizeQc.min}–
                {QUIZ_CONFIG_BOUNDS.prizeQc.max})
              </span>
              <input
                type="text"
                inputMode="numeric"
                className="suit-input suit-num suit-input-plain"
                value={draft.prizeQc}
                onChange={(e) => {
                  setDraft((p) => ({ ...p, prizeQc: e.target.value }));
                  setConfigError(null);
                  setConfigSaved(false);
                }}
              />
            </label>
            <label className="suit-field">
              <span className="suit-field-label">
                {t('quiz.fields.totalRounds')} ({QUIZ_CONFIG_BOUNDS.totalRounds.min}–
                {QUIZ_CONFIG_BOUNDS.totalRounds.max})
              </span>
              <input
                type="text"
                inputMode="numeric"
                className="suit-input suit-num suit-input-plain"
                value={draft.totalRounds}
                onChange={(e) => {
                  setDraft((p) => ({ ...p, totalRounds: e.target.value }));
                  setConfigError(null);
                  setConfigSaved(false);
                }}
              />
            </label>
            <label className="suit-field">
              <span className="suit-field-label">
                {t('quiz.fields.questionDurationSec')} ({QUIZ_CONFIG_BOUNDS.questionDurationSec.min}
                –{QUIZ_CONFIG_BOUNDS.questionDurationSec.max} s)
              </span>
              <input
                type="text"
                inputMode="numeric"
                className="suit-input suit-num suit-input-plain"
                value={draft.questionDurationSec}
                onChange={(e) => {
                  setDraft((p) => ({ ...p, questionDurationSec: e.target.value }));
                  setConfigError(null);
                  setConfigSaved(false);
                }}
              />
            </label>
          </div>
          {configError && (
            <div className="suit-inline-alert is-error" role="alert">
              <AlertTriangle size={14} aria-hidden />
              <span>{configError}</span>
            </div>
          )}
          {configSaved && (
            <div className="suit-inline-alert is-ok" role="status">
              <ShieldCheck size={14} aria-hidden />
              <span>{t('arcade.previewConfigApplied')}</span>
            </div>
          )}
          <div className="suit-earning-actions">
            <SuitButton type="submit" variant="primary">
              {t('arcade.applyPreviewConfig')}
            </SuitButton>
          </div>
        </form>
      </SuitPanel>

      <SuitPanel title={t('quiz.rulesTitle')} code="QUIZ-03" tone="violet">
        <div className="suit-arcade-rules">
          <p className="suit-panel-desc">{t('quiz.rulesDesc')}</p>
          <div className="suit-placeholder-cmds">
            <span className="suit-cmd-chip suit-num">!unirse</span>
            <span className="suit-cmd-chip suit-num">!A / !B / !C / !D</span>
            <span className="suit-cmd-chip suit-num">/overlay/quiz</span>
            {onOpenObs && (
              <SuitButton onClick={onOpenObs}>
                <MonitorPlay size={14} aria-hidden />
                {t('home.manageObs')}
              </SuitButton>
            )}
          </div>
        </div>
      </SuitPanel>

      <SuitModal
        open={cancelOpen}
        title={t('arcade.cancelModalTitle')}
        code="QUIZ-ABORT"
        tone="crimson"
        onClose={() => setCancelOpen(false)}
        footer={
          <>
            <SuitButton onClick={() => setCancelOpen(false)}>{t('viewers.cancel')}</SuitButton>
            <SuitButton
              variant="danger"
              onClick={() => {
                setCancelOpen(false);
                setScenario('cancelled');
              }}
            >
              <Ban size={14} aria-hidden />
              {t('arcade.confirmCancelSession')}
            </SuitButton>
          </>
        }
      >
        <p className="suit-modal-lead">{t('quiz.cancelModalDesc')}</p>
      </SuitModal>
    </div>
  );
}

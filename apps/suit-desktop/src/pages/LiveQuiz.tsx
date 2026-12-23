import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Ban, MonitorPlay, Play, Sparkles, Timer } from 'lucide-react';
import {
  SegmentedControl,
  StatusBadge,
  SuitButton,
  SuitModal,
  SuitPanel,
  type SegmentedOption,
} from '@quantum-race/suit-ui';
import {
  sanitizeQuizPayload,
  formatRewardValue,
  formatTimerSeconds,
  type QuizTvVisualConfig,
  type QuizVisualEffect,
  type SanitizedQuizPayload,
} from '@quantum-race/suit-renderers/minigame-models';
import { isIpcError, quizIpc, type QuizOpenConfig, type QuizStatus } from '../ipc';
import { arcadeBadgeKind } from '../components/arcadeGiveawayModels';

const times = [
  ['lobbySeconds', 15, 600, 60],
  ['rounds', 1, 25, 25],
  ['questionSeconds', 5, 180, 20],
  ['safetySeconds', 0, 15, 2],
  ['revealSeconds', 1, 60, 5],
] as const;

interface Props {
  onDemo: () => void;
  onOpenObs?: () => void;
  stage: (overlay: SanitizedQuizPayload) => ReactNode;
}

export function LiveQuiz({ onDemo, onOpenObs, stage }: Props) {
  const { t, i18n } = useTranslation();
  const lang = i18n.language === 'en' ? 'en' : 'es';
  const [status, setStatus] = useState<QuizStatus | null>(null);
  const [lost, setLost] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [cancel, setCancel] = useState<string | null>(null);
  const [shields, setShields] = useState(false);
  const [prizeKind, setPrizeKind] = useState<QuizOpenConfig['prizeKind']>('tickets');
  const [visualSettings, setVisualSettings] = useState<QuizTvVisualConfig>({
    enabled: true,
    effect: 'pixelated',
    everyN: 5,
  });
  const prizeInput = useRef<HTMLInputElement>(null);
  const request = useRef(0);

  useEffect(() => {
    let alive = true;
    quizIpc
      .getVisualSettings()
      .then((cfg) => {
        if (alive) setVisualSettings(cfg);
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, []);

  const updateVisualSettings = (patch: Partial<QuizTvVisualConfig>) => {
    const next: QuizTvVisualConfig = { ...visualSettings, ...patch };
    setVisualSettings(next);
    void quizIpc
      .setVisualSettings(next)
      .then((persisted) => setVisualSettings(persisted))
      .catch(() => {});
  };

  const visualEffectOptions: SegmentedOption<QuizVisualEffect>[] = [
    { value: 'pixelated', label: t('quiz.tvVisual.pixelated') },
    { value: 'distorted', label: t('quiz.tvVisual.distorted') },
  ];

  useEffect(() => {
    let stopped = false;
    let timer: number;
    async function poll() {
      const seq = ++request.current;
      try {
        const data = await quizIpc.getState();
        if (!stopped && seq === request.current) {
          setStatus(data);
          setLost(false);
        }
      } catch {
        if (!stopped && seq === request.current) setLost(true);
      }
      if (!stopped) timer = window.setTimeout(() => void poll(), 750);
    }
    void poll();
    return () => {
      stopped = true;
      window.clearTimeout(timer);
    };
  }, []);

  const quiz = status?.quiz;
  const phase = quiz?.phase ?? 'idle';
  const active = phase !== 'idle' && phase !== 'finished' && phase !== 'cancelled';
  const canOpen = !lost && status?.live && !active && !busy;
  const rules = quiz?.config;
  const deferred = quiz?.end === 'noCorrectAnswers' || quiz?.end === 'noEligibleSurvivor';

  async function act(action: () => ReturnType<typeof quizIpc.open>) {
    setError('');
    setBusy(true);
    try {
      const view = await action();
      request.current++;
      setStatus((prev) => ({ live: prev?.live ?? false, quiz: view }));
      setShields(false);
    } catch (err) {
      const code = isIpcError(err) ? err.code : '';
      setError(
        code === 'INVALID_ARGUMENT'
          ? 'invalid'
          : code === 'GAME_ACTIVE'
            ? 'occupied'
            : code === 'EARNING_PAUSED'
              ? 'paused'
              : code === 'INVALID_STATE_TRANSITION'
                ? 'unavailable'
                : 'failed',
      );
    } finally {
      setBusy(false);
      setCancel(null);
    }
  }

  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!canOpen) return;
    const data = new FormData(e.currentTarget);
    const file = data.get('bank');
    if (!(file instanceof File) || !file.size || file.size > 4194304) {
      setError('invalid');
      return;
    }
    const n = (name: string) => Number(data.get(name));
    const config: QuizOpenConfig = {
      feeKind: 'qc',
      fee: n('fee'),
      prizeKind,
      prizes: [n('prize'), 0, 0],
      lobbySeconds: n('lobbySeconds'),
      rounds: n('rounds'),
      questionSeconds: n('questionSeconds'),
      safetySeconds: n('safetySeconds'),
      revealSeconds: n('revealSeconds'),
      shields,
      acknowledgeAdvantage: shields && data.has('ack'),
    };
    if (prizeKind === 'qc' && config.fee >= config.prizes[0]) {
      setError('invalid');
      return;
    }
    void act(async () => quizIpc.open(config, await file.text()));
  }

  return (
    <div className="suit-grid">
      <SuitPanel
        title={t('quiz.consoleTitle')}
        code="QUIZ-01"
        className="suit-span-2"
        tone="cyan"
        actions={
          <div className="suit-comms-badges">
            <StatusBadge status={arcadeBadgeKind(phase)} showLed>
              {t(`arcade.phase.${phase}`)}
            </StatusBadge>
            <SuitButton disabled={busy || active} onClick={onDemo}>
              {t('arcade.previewBadge')}
            </SuitButton>
            {onOpenObs && (
              <SuitButton onClick={onOpenObs}>
                <MonitorPlay size={14} />
                {t('home.manageObs')}
              </SuitButton>
            )}
          </div>
        }
      >
        <div className="suit-arcade-console">
          <div className="suit-earning-banner">
            <div className="suit-earning-banner-copy">
              {t(lost ? 'quiz.live.lost' : status?.live ? 'quiz.live.online' : 'quiz.live.offline')}
            </div>
            {active && quiz && (
              <SuitButton variant="danger" disabled={busy} onClick={() => setCancel(quiz.id)}>
                <Ban size={14} />
                {t('arcade.cancelSession')}
              </SuitButton>
            )}
          </div>
          {error && (
            <div role="alert" className="suit-inline-alert is-error">
              {t(`quiz.live.${error}`)}
            </div>
          )}
          {quiz && rules && (
            <div className="suit-arcade-chips suit-num">
              <span className="suit-cmd-chip">
                {t('quiz.stats.players')} · {quiz.participantCount}
              </span>
              <span className="suit-cmd-chip">
                {t('quiz.live.fee')} · {formatRewardValue(rules.fee, rules.feeKind, lang)}
              </span>
              <span className="suit-cmd-chip">
                {t('quiz.live.prize')} · {formatRewardValue(rules.prizes[0], rules.prizeKind, lang)}
              </span>
              {active && (
                <span className="suit-cmd-chip">
                  <Timer size={14} /> {formatTimerSeconds(quiz.remainingMs ?? 0)}
                </span>
              )}
              {phase !== 'lobby' && phase !== 'cancelled' && (
                <span className="suit-cmd-chip">
                  {t('quiz.roundChip', { round: quiz.round, total: quiz.totalRounds })}
                </span>
              )}
            </div>
          )}
          {phase === 'finished' && quiz?.winner && (
            <div className="suit-earning-banner" role="status">
              {t('quiz.live.winner', {
                name: quiz.winner.displayName,
                rank: quiz.winner.rank,
                amount: formatRewardValue(quiz.winner.paid, quiz.config.prizeKind, lang),
              })}
            </div>
          )}
          {quiz?.end && (
            <div role="status" className="suit-inline-alert is-warn">
              {t(`quiz.live.end.${quiz.end}`)}
            </div>
          )}
          {quiz &&
            phase !== 'cancelled' &&
            phase !== 'lobby' &&
            stage(
              sanitizeQuizPayload({
                ...quiz,
                phase: quiz.phase === 'cancelled' ? 'idle' : quiz.phase,
              }),
            )}
        </div>
      </SuitPanel>

      <SuitPanel title={t('quiz.live.setup')} code="QUIZ-02" tone="amber">
        <form className="suit-earning-form" onSubmit={submit}>
          <label className="suit-field">
            <span className="suit-field-label">{t('quiz.live.bank')}</span>
            <input
              type="file"
              name="bank"
              accept=".json,application/json"
              required
              disabled={active || busy}
            />
          </label>
          {deferred && rules && (
            <SuitButton
              type="button"
              disabled={busy || active || lost}
              onClick={() => {
                setPrizeKind(rules.prizeKind);
                if (prizeInput.current) {
                  prizeInput.current.value = String(rules.prizes[0]);
                  prizeInput.current.focus();
                }
              }}
            >
              {t('quiz.live.reusePrize', {
                amount: formatRewardValue(rules.prizes[0], rules.prizeKind, lang),
              })}
            </SuitButton>
          )}
          <div className="suit-earning-grid">
            <label className="suit-field">
              <span className="suit-field-label">{t('quiz.live.prizeKind')}</span>
              <select
                className="suit-input"
                disabled={active || busy}
                value={prizeKind}
                onChange={(e) => setPrizeKind(e.target.value === 'qc' ? 'qc' : 'tickets')}
              >
                <option value="qc">QC</option>
                <option value="tickets">Tickets</option>
              </select>
            </label>
            {(
              [
                ['fee', 0, 10000, 0],
                ['prize', 1, prizeKind === 'qc' ? 100000 : 1000, 6],
                ...times,
              ] as const
            ).map(([field, min, max, initial]) => (
              <label key={field} className="suit-field">
                <span className="suit-field-label">
                  {t(`quiz.live.${field}`)}
                  {field === 'fee' ? ' QC' : ''} ({min}–{max})
                </span>
                <input
                  ref={field === 'prize' ? prizeInput : undefined}
                  name={field}
                  type="number"
                  className="suit-input suit-num suit-input-plain"
                  required
                  disabled={active || busy}
                  min={min}
                  max={max}
                  step={1}
                  defaultValue={initial}
                />
              </label>
            ))}
          </div>
          <div className="suit-earning-banner">
            <div className="suit-earning-banner-copy">
              <Sparkles size={15} aria-hidden />
              <span>{t('quiz.tvVisual.hint')}</span>
            </div>
            <div className="suit-comms-badges">
              <label className="suit-obs-check">
                <input
                  type="checkbox"
                  checked={visualSettings.enabled}
                  onChange={(e) => updateVisualSettings({ enabled: e.target.checked })}
                />
                <span>{t('quiz.tvVisual.enableEvery5')}</span>
              </label>
              {visualSettings.enabled && (
                <SegmentedControl
                  value={visualSettings.effect}
                  options={visualEffectOptions}
                  onChange={(effect) => updateVisualSettings({ effect })}
                  ariaLabel={t('quiz.tvVisual.effectLabel')}
                />
              )}
            </div>
          </div>

          <label>
            <input
              type="checkbox"
              checked={shields}
              disabled={active || busy}
              onChange={(e) => setShields(e.target.checked)}
            />{' '}
            {t('quiz.live.shields')}
          </label>
          {shields && (
            <label>
              <input type="checkbox" name="ack" required disabled={active || busy} />{' '}
              {t('quiz.live.ack')}
            </label>
          )}
          <div className="suit-earning-actions">
            <SuitButton type="submit" variant="primary" disabled={!canOpen}>
              <Play size={14} />
              {t('quiz.live.open')}
            </SuitButton>
          </div>
        </form>
      </SuitPanel>
      <SuitPanel title={t('quiz.rulesTitle')} code="QUIZ-03" tone="violet">
        <div className="suit-arcade-rules">
          <p className="suit-panel-desc">{t('quiz.live.rules')}</p>
          <p className="suit-panel-desc">{t('quiz.live.money')}</p>
          <div className="suit-placeholder-cmds">
            {['!unirse', '!A / !B / !C / !D', '/overlay/quiz'].map((cmd) => (
              <span key={cmd} className="suit-cmd-chip suit-num">
                {cmd}
              </span>
            ))}
          </div>
        </div>
      </SuitPanel>
      <SuitModal
        open={cancel !== null}
        title={t('arcade.cancelModalTitle')}
        code="QUIZ-ABORT"
        tone="crimson"
        onClose={() => setCancel(null)}
        footer={
          <>
            <SuitButton onClick={() => setCancel(null)}>{t('viewers.cancel')}</SuitButton>
            <SuitButton
              variant="danger"
              disabled={busy || !active || cancel !== quiz?.id}
              onClick={() => {
                if (cancel) void act(() => quizIpc.cancel(cancel));
              }}
            >
              {t('arcade.confirmCancelSession')}
            </SuitButton>
          </>
        }
      >
        <p className="suit-modal-lead">{t('quiz.live.cancel')}</p>
      </SuitModal>
    </div>
  );
}

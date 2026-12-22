import { useMemo, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import {
  AlertTriangle,
  Ban,
  Check,
  Coins,
  Info,
  KeyRound,
  Lock,
  MonitorPlay,
  ShieldCheck,
  Terminal,
  Ticket,
  Timer,
  Trophy,
  Users,
  X,
} from 'lucide-react';
import {
  EmptyState,
  SegmentedControl,
  type SegmentedOption,
  StatusBadge,
  SuitButton,
  SuitModal,
  SuitPanel,
  TelemetryStat,
  type SuitLocale,
} from '@quantum-race/suit-ui';
import { formatTimerSeconds, isRevealPhase, parseMaskedSlots } from '@quantum-race/suit-renderers';
import {
  DATAHACK_CONFIG_BOUNDS,
  DEFAULT_DATAHACK_CONFIG,
  canTriggerDataHackWildcard,
  createDataHackPreviewScenario,
  lifecycleBadgeKind,
  formatRewardSpec,
  validateDataHackConfig,
  type DataHackConfig,
  type RewardKind,
  type DataHackConfigDraft,
  type DataHackScenarioId,
} from '../components/minigameConsoleModels';

import { LiveDataHack } from './LiveDataHack';

interface DataHackPageProps {
  onOpenObs?: () => void;
}

const SCENARIO_ORDER: readonly DataHackScenarioId[] = [
  'idle',
  'lobby',
  'running_locked',
  'running_wildcard_ready',
  'running_cooldown',
  'safety_delay',
  'reveal',
  'finished',
  'no_winner',
  'cancelled',
  'error',
];

export function DataHackPage(props: DataHackPageProps) {
  const [demo, setDemo] = useState(false);
  const { t } = useTranslation();
  if (!demo) return <LiveDataHack {...props} onDemo={() => setDemo(true)} />;
  return (
    <>
      <SuitButton onClick={() => setDemo(false)}>{t('datahack.live.back')}</SuitButton>
      <DataHackRehearsal {...props} />
    </>
  );
}

function DataHackRehearsal({ onOpenObs }: DataHackPageProps) {
  const { t, i18n } = useTranslation();
  const locale: SuitLocale = i18n.language === 'en' ? 'en' : 'es';

  const [scenario, setScenario] = useState<DataHackScenarioId>('running_wildcard_ready');
  const [config, setConfig] = useState<DataHackConfig>(DEFAULT_DATAHACK_CONFIG);
  const [draft, setDraft] = useState<DataHackConfigDraft>({
    entryCostQc: String(DEFAULT_DATAHACK_CONFIG.entryCostQc),
    prizeKind: DEFAULT_DATAHACK_CONFIG.prize.kind,
    prizeAmount: String(DEFAULT_DATAHACK_CONFIG.prize.amount),
    durationSec: String(DEFAULT_DATAHACK_CONFIG.durationSec),
    category: DEFAULT_DATAHACK_CONFIG.category,
  });
  const [configError, setConfigError] = useState<string | null>(null);
  const [configSavedNotice, setConfigSavedNotice] = useState(false);
  const [cancelModalOpen, setCancelModalOpen] = useState(false);

  const state = useMemo(() => createDataHackPreviewScenario(scenario, config), [scenario, config]);
  const currencies: SegmentedOption<RewardKind>[] = [
    { value: 'qc', label: t('minigames.rewardKind.qc'), icon: Coins },
    { value: 'tickets', label: t('minigames.rewardKind.tickets'), icon: Ticket },
  ];
  const bounds =
    draft.prizeKind === 'tickets'
      ? DATAHACK_CONFIG_BOUNDS.prizeTickets
      : DATAHACK_CONFIG_BOUNDS.prizeQc;
  const unit = t(`minigames.rewardKind.${state.prize.kind}`);
  const revealed = isRevealPhase(state.overlay.phase);
  const wildcardReady = canTriggerDataHackWildcard(state);
  const canCancel =
    state.status === 'lobby' || state.status === 'running' || state.status === 'safety_delay';
  const slots = useMemo(
    () => parseMaskedSlots(state.overlay.maskedPattern),
    [state.overlay.maskedPattern],
  );

  const handleApplyConfig = (e: FormEvent) => {
    e.preventDefault();
    setConfigSavedNotice(false);
    const check = validateDataHackConfig(draft);
    if (!check.ok) {
      if (check.reason === 'entryNotBelowPrize') {
        setConfigError(t('minigames.errors.entryNotBelowPrize'));
        return;
      }
      const key =
        check.reason === 'notInteger'
          ? 'minigames.errors.notInteger'
          : check.reason === 'tooLong'
            ? 'minigames.errors.tooLong'
            : 'minigames.errors.outOfRange';
      setConfigError(
        t(key, {
          field: t(`datahack.fields.${check.field}`),
          min: check.min ?? 0,
          max: check.max ?? DATAHACK_CONFIG_BOUNDS.categoryMaxLen,
        }),
      );
      return;
    }
    setConfigError(null);
    setConfig(check.config);
    setConfigSavedNotice(true);
  };

  const handleConfirmCancel = () => {
    setCancelModalOpen(false);
    setScenario('cancelled');
  };

  return (
    <div className="suit-grid">
      <SuitPanel
        title={t('datahack.consoleTitle')}
        code="HACK-01"
        tone={state.status === 'error' ? 'crimson' : 'violet'}
        className="suit-span-2"
        actions={
          <div className="suit-comms-badges">
            <StatusBadge status="standby">{t('minigames.followerOnlyBadge')}</StatusBadge>
            <StatusBadge status="info">{t('minigames.previewBadge')}</StatusBadge>
            <StatusBadge
              status={lifecycleBadgeKind(state.status)}
              showLed
              pulse={state.status === 'running' || state.status === 'lobby'}
            >
              {t(`minigames.phase.${state.status}`)}
            </StatusBadge>
          </div>
        }
      >
        <div className="suit-game-console">
          <div className="suit-earning-banner">
            <div className="suit-earning-banner-copy">
              <Info size={16} aria-hidden />
              <span>{t('minigames.previewNotice')}</span>
            </div>
            <div className="suit-earning-banner-meta">
              {state.overlay.category && (
                <span className="suit-cmd-chip">{state.overlay.category}</span>
              )}
              <span className="suit-cmd-chip suit-num">
                <Timer size={12} aria-hidden /> {formatTimerSeconds(state.overlay.remainingMs ?? 0)}
              </span>
              {canCancel && (
                <SuitButton variant="danger" onClick={() => setCancelModalOpen(true)}>
                  <Ban size={14} aria-hidden />
                  {t('minigames.cancelSession')}
                </SuitButton>
              )}
            </div>
          </div>

          <div
            className="suit-scenario-strip"
            role="group"
            aria-label={t('minigames.scenarioSelector')}
          >
            {SCENARIO_ORDER.map((id) => (
              <SuitButton key={id} active={scenario === id} onClick={() => setScenario(id)}>
                {t(`datahack.scenarios.${id}`)}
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
              <span>{t('minigames.cancelledNotice')}</span>
            </div>
          )}

          <div className="suit-stats">
            <TelemetryStat
              label={t('datahack.stats.entryCost')}
              value={state.entryCostQc}
              locale={locale}
              unit="QC"
              icon={Coins}
              tone="cyan"
            />
            <TelemetryStat
              label={t('datahack.stats.prize')}
              value={state.prize.amount}
              locale={locale}
              unit={unit}
              icon={state.prize.kind === 'tickets' ? Ticket : Coins}
              tone="amber"
            />
            <TelemetryStat
              label={t('datahack.stats.participants')}
              value={state.overlay.participantCount}
              locale={locale}
              icon={Users}
              tone="cyan"
            />
            <TelemetryStat
              label={t('datahack.stats.wildcardsLeft')}
              value={Math.max(0, state.overlay.wildcardsTotal - state.overlay.wildcardsUsed)}
              locale={locale}
              icon={KeyRound}
              tone="violet"
            />
          </div>

          {state.status === 'idle' ? (
            <EmptyState
              icon={Terminal}
              title={t('datahack.emptyTitle')}
              description={t('datahack.emptyDesc')}
            />
          ) : (
            <>
              <div className="suit-hack-terminal">
                <div className="suit-hack-terminal-head">
                  <span className="suit-field-label">
                    {revealed ? t('datahack.decryptedLabel') : t('datahack.encryptedLabel')}
                  </span>
                  <span className="suit-hint suit-num">
                    {t('datahack.wildcardsRatio', {
                      used: state.overlay.wildcardsUsed,
                      total: state.overlay.wildcardsTotal,
                    })}
                  </span>
                </div>

                <div
                  className={`suit-hack-slots${revealed ? ' is-revealed' : ''}`}
                  aria-label={state.overlay.maskedPattern}
                >
                  {slots.map((cell, idx) => (
                    <span key={idx} className={`suit-hack-slot suit-num is-${cell.kind}`}>
                      {cell.kind === 'blank' ? '·' : cell.char}
                    </span>
                  ))}
                </div>

                <div className="suit-hack-wildcard-bar">
                  <div className="suit-hack-wildcard-status">
                    {state.wildcardLockRemainingMs > 0 ? (
                      <StatusBadge status="standby" showLed>
                        <Lock size={12} aria-hidden />{' '}
                        {t('datahack.wildcardLocked', {
                          time: formatTimerSeconds(state.wildcardLockRemainingMs),
                        })}
                      </StatusBadge>
                    ) : state.wildcardCooldownRemainingMs > 0 ? (
                      <StatusBadge status="standby" showLed>
                        <Timer size={12} aria-hidden />{' '}
                        {t('datahack.wildcardCooldown', {
                          time: formatTimerSeconds(state.wildcardCooldownRemainingMs),
                        })}
                      </StatusBadge>
                    ) : wildcardReady ? (
                      <StatusBadge status="online" showLed pulse>
                        {t('datahack.wildcardReady')}
                      </StatusBadge>
                    ) : (
                      <StatusBadge status="offline">{t('datahack.wildcardExhausted')}</StatusBadge>
                    )}

                    {state.overlay.revealedLetters.length > 0 && (
                      <span className="suit-hint suit-num">
                        {t('datahack.revealedLetters')}: {state.overlay.revealedLetters.join(', ')}
                      </span>
                    )}
                  </div>

                  {wildcardReady && (
                    <SuitButton variant="primary" onClick={() => setScenario('running_cooldown')}>
                      <KeyRound size={14} aria-hidden />
                      {t('datahack.previewWildcard')}
                    </SuitButton>
                  )}
                </div>
              </div>

              {state.overlay.recentAttempts.length > 0 && (
                <div className="suit-hack-attempts">
                  <span className="suit-field-label">{t('datahack.recentAttempts')}</span>
                  <div className="suit-hack-attempts-list">
                    {state.overlay.recentAttempts.map((att, idx) => (
                      <div key={`${att.displayName}-${idx}`} className="suit-hack-attempt-row">
                        <span className="suit-num">@{att.displayName}</span>
                        <span className="suit-cmd-chip suit-num">{att.guess}</span>
                        {revealed && att.matched !== undefined && (
                          <span className={`suit-hack-match ${att.matched ? 'is-hit' : 'is-miss'}`}>
                            {att.matched ? (
                              <Check size={14} aria-hidden />
                            ) : (
                              <X size={14} aria-hidden />
                            )}
                          </span>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {revealed && state.overlay.revealedWord && (
                <div className="suit-winners-box" role="status">
                  <div className="suit-winners-head">
                    <Trophy size={16} aria-hidden />
                    <span className="suit-title">
                      {t('datahack.revealedBanner', { word: state.overlay.revealedWord })}
                    </span>
                  </div>
                  {state.status === 'finished' && !state.overlay.winnerDisplayName && (
                    <span role="status">{t('datahack.noWinner')}</span>
                  )}
                  {state.overlay.winnerDisplayName && (
                    <span className="suit-cmd-chip suit-num">
                      {state.overlay.winnerDisplayName} · +{formatRewardSpec(state.prize, locale)}
                    </span>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      </SuitPanel>

      <SuitPanel title={t('datahack.configTitle')} code="HACK-02" tone="cyan">
        <form className="suit-earning-form" onSubmit={handleApplyConfig} noValidate>
          <p className="suit-hint">{t('datahack.configHint')}</p>
          <div className="suit-earning-grid">
            <label className="suit-field">
              <span className="suit-field-label">
                {t('datahack.fields.entryCostQc')} ({DATAHACK_CONFIG_BOUNDS.entryCostQc.min}–
                {DATAHACK_CONFIG_BOUNDS.entryCostQc.max} QC)
              </span>
              <input
                type="text"
                inputMode="numeric"
                className="suit-input suit-num suit-input-plain"
                value={draft.entryCostQc}
                onChange={(e) => {
                  setDraft((p) => ({ ...p, entryCostQc: e.target.value }));
                  setConfigError(null);
                  setConfigSavedNotice(false);
                }}
              />
            </label>

            <div className="suit-field">
              <span className="suit-field-label">{t('datahack.fields.prizeKind')}</span>
              <SegmentedControl
                value={draft.prizeKind}
                options={currencies}
                ariaLabel={t('datahack.fields.prizeKind')}
                onChange={(prizeKind) => {
                  if (prizeKind === draft.prizeKind) return;
                  setDraft((p) => ({ ...p, prizeKind, prizeAmount: '' }));
                  setConfigError(null);
                  setConfigSavedNotice(false);
                }}
              />
            </div>

            <label className="suit-field">
              <span className="suit-field-label">
                {t('datahack.fields.prizeAmount')} ({bounds.min}–{bounds.max}{' '}
                {t(`minigames.rewardKind.${draft.prizeKind}`)})
              </span>
              <input
                type="text"
                inputMode="numeric"
                className="suit-input suit-num suit-input-plain"
                value={draft.prizeAmount}
                onChange={(e) => {
                  setDraft((p) => ({ ...p, prizeAmount: e.target.value }));
                  setConfigError(null);
                  setConfigSavedNotice(false);
                }}
              />
            </label>

            <label className="suit-field">
              <span className="suit-field-label">
                {t('datahack.fields.durationSec')} ({DATAHACK_CONFIG_BOUNDS.durationSec.min}–
                {DATAHACK_CONFIG_BOUNDS.durationSec.max} s)
              </span>
              <input
                type="text"
                inputMode="numeric"
                className="suit-input suit-num suit-input-plain"
                value={draft.durationSec}
                onChange={(e) => {
                  setDraft((p) => ({ ...p, durationSec: e.target.value }));
                  setConfigError(null);
                  setConfigSavedNotice(false);
                }}
              />
            </label>

            <label className="suit-field">
              <span className="suit-field-label">{t('datahack.fields.category')}</span>
              <input
                type="text"
                className="suit-input suit-input-plain"
                value={draft.category}
                onChange={(e) => {
                  setDraft((p) => ({ ...p, category: e.target.value }));
                  setConfigError(null);
                  setConfigSavedNotice(false);
                }}
                maxLength={DATAHACK_CONFIG_BOUNDS.categoryMaxLen + 10}
              />
            </label>
          </div>

          {configError && (
            <div className="suit-inline-alert is-error" role="alert">
              <AlertTriangle size={14} aria-hidden />
              <span>{configError}</span>
            </div>
          )}

          {configSavedNotice && (
            <div className="suit-inline-alert is-ok" role="status">
              <ShieldCheck size={14} aria-hidden />
              <span>{t('minigames.previewConfigApplied')}</span>
            </div>
          )}

          <div className="suit-earning-actions">
            <SuitButton type="submit" variant="primary">
              {t('minigames.applyPreviewConfig')}
            </SuitButton>
          </div>
        </form>
      </SuitPanel>

      <SuitPanel title={t('datahack.rulesTitle')} code="HACK-03" tone="violet">
        <div className="suit-game-rules">
          <p className="suit-panel-desc">{t('datahack.rulesDesc')}</p>
          <ul className="suit-rules-list">
            <li>{t('datahack.rules.eligibility')}</li>
            <li>{t('datahack.rules.roundDuration')}</li>
            <li>{t('datahack.rules.wildcards')}</li>
            <li>{t('datahack.rules.secrecy')}</li>
          </ul>
          <div className="suit-placeholder-cmds">
            <span className="suit-cmd-chip suit-num">!unirse</span>
            <span className="suit-cmd-chip suit-num">{t('datahack.guessCommand')}</span>
            <span className="suit-cmd-chip suit-num">!letra X</span>
            <span className="suit-cmd-chip suit-num">/overlay/datahack</span>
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
        open={cancelModalOpen}
        title={t('minigames.cancelModalTitle')}
        code="HACK-ABORT"
        tone="crimson"
        onClose={() => setCancelModalOpen(false)}
        footer={
          <>
            <SuitButton onClick={() => setCancelModalOpen(false)}>{t('viewers.cancel')}</SuitButton>
            <SuitButton variant="danger" onClick={handleConfirmCancel}>
              <Ban size={14} aria-hidden />
              {t('minigames.confirmCancelSession')}
            </SuitButton>
          </>
        }
      >
        <p className="suit-modal-lead">{t('datahack.cancelModalDesc')}</p>
      </SuitModal>
    </div>
  );
}

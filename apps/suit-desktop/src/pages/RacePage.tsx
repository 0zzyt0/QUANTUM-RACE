import { useMemo, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import {
  AlertTriangle,
  Ban,
  Coins,
  Flag,
  Flame,
  Gift,
  Info,
  Lock,
  MonitorPlay,
  Rocket,
  ShieldCheck,
  Ticket,
  Trophy,
  Users,
} from 'lucide-react';
import {
  EmptyState,
  SegmentedControl,
  StatusBadge,
  SuitButton,
  SuitModal,
  SuitPanel,
  TelemetryStat,
  type SegmentedOption,
  type SuitLocale,
} from '@quantum-race/suit-ui';
import { SUIT_SHIPS } from '@quantum-race/suit-renderers';
import { HangarPreviewPanel } from '../components/HangarPreviewPanel';
import {
  DEFAULT_RACE_CONFIG,
  RACE_CONFIG_BOUNDS,
  arcadeBadgeKind,
  createRacePreviewScenario,
  validateRaceConfig,
  type RaceConfig,
  type RaceConfigDraft,
  type RacePrizeKind,
  type RaceScenarioId,
} from '../components/arcadeGiveawayModels';

interface RacePageProps {
  onOpenObs?: () => void;
}

const SCENARIOS: readonly RaceScenarioId[] = [
  'idle',
  'lobby',
  'countdown',
  'running',
  'safety_delay',
  'finished',
  'cancelled',
  'error',
];

/** Quantum Race desktop operator console + interactive 10-ship Hangar preview (SQP-021). */
export function RacePage({ onOpenObs }: RacePageProps) {
  const { t, i18n } = useTranslation();
  const locale: SuitLocale = i18n.language === 'en' ? 'en' : 'es';

  const [scenario, setScenario] = useState<RaceScenarioId>('running');
  const [config, setConfig] = useState<RaceConfig>(DEFAULT_RACE_CONFIG);
  const [draft, setDraft] = useState<RaceConfigDraft>({
    entryFeeQc: String(DEFAULT_RACE_CONFIG.entryFeeQc),
    prizeKind: DEFAULT_RACE_CONFIG.prizeKind,
    prizeAmount: String(DEFAULT_RACE_CONFIG.prizeAmount),
    cajaLabel: DEFAULT_RACE_CONFIG.cajaLabel,
  });
  const [configError, setConfigError] = useState<string | null>(null);
  const [configSaved, setConfigSaved] = useState(false);
  const [cancelOpen, setCancelOpen] = useState(false);

  const prizeKindOptions: SegmentedOption<RacePrizeKind>[] = [
    { value: 'qc', label: t('arcade.rewardKind.qc'), icon: Coins },
    { value: 'tickets', label: t('arcade.rewardKind.tickets'), icon: Ticket },
    { value: 'caja', label: t('race.prizeKind.caja'), icon: Gift },
  ];

  const prizeBounds =
    draft.prizeKind === 'tickets' ? RACE_CONFIG_BOUNDS.prizeTickets : RACE_CONFIG_BOUNDS.prizeQc;

  const state = useMemo(
    () => createRacePreviewScenario(scenario, config, locale),
    [scenario, config, locale],
  );
  const finished = state.overlay.phase === 'finished';
  const canCancel =
    state.status === 'lobby' ||
    state.status === 'countdown' ||
    state.status === 'running' ||
    state.status === 'safety_delay';

  const shipNameById = useMemo(() => {
    const map = new Map<string, string>();
    for (const s of SUIT_SHIPS) {
      map.set(s.id, s.name[locale]);
    }
    return map;
  }, [locale]);

  const handleApply = (e: FormEvent) => {
    e.preventDefault();
    setConfigSaved(false);
    const check = validateRaceConfig(draft);
    if (!check.ok) {
      const key =
        check.reason === 'notInteger'
          ? 'arcade.errors.notInteger'
          : check.reason === 'required'
            ? 'arcade.errors.required'
            : check.reason === 'tooLong'
              ? 'arcade.errors.tooLong'
              : 'arcade.errors.outOfRange';
      setConfigError(
        t(key, {
          field: t(`race.fields.${check.field}`),
          min: check.min ?? 0,
          max: check.max ?? RACE_CONFIG_BOUNDS.cajaLabelMaxLen,
        }),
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
        title={t('race.consoleTitle')}
        code="RACE-01"
        tone={state.status === 'error' ? 'crimson' : 'violet'}
        className="suit-span-2"
        actions={
          <div className="suit-comms-badges">
            <StatusBadge status="info">{t('arcade.previewBadge')}</StatusBadge>
            <StatusBadge
              status={arcadeBadgeKind(state.status)}
              showLed
              pulse={state.status === 'running' || state.status === 'countdown'}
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
              {state.overlay.countdownSec ? (
                <span className="suit-cmd-chip suit-num">T-{state.overlay.countdownSec}s</span>
              ) : (
                <span className="suit-cmd-chip suit-num">
                  <Flag size={12} aria-hidden /> {state.overlay.trackLength} m
                </span>
              )}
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
                {t(`race.scenarios.${id}`)}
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
              label={t('race.stats.prize')}
              value={state.prizeKind === 'caja' ? 1 : state.prizeAmount}
              locale={locale}
              unit={
                state.prizeKind === 'caja'
                  ? t('race.prizeKind.caja')
                  : t(`arcade.rewardKind.${state.prizeKind}`)
              }
              sublabel={state.prizeKind === 'caja' ? state.cajaLabel : undefined}
              icon={
                state.prizeKind === 'caja' ? Gift : state.prizeKind === 'tickets' ? Ticket : Coins
              }
              tone="amber"
            />
            <TelemetryStat
              label={t('race.stats.pilots')}
              value={state.standings.length}
              locale={locale}
              icon={Users}
              tone="cyan"
            />
            <TelemetryStat
              label={t('race.stats.turbosMax')}
              value={3}
              locale={locale}
              icon={Flame}
              tone="violet"
            />
          </div>

          {state.status === 'idle' ? (
            <EmptyState
              icon={Rocket}
              title={t('race.emptyTitle')}
              description={t('race.emptyDesc')}
            />
          ) : (
            <div className="suit-race-standings">
              {state.standings.map((pilot, idx) => (
                <div key={pilot.id} className="suit-race-row">
                  <div className="suit-race-row-head">
                    <div className="suit-arcade-chips">
                      <span className="suit-cmd-chip suit-num">#{idx + 1}</span>
                      <span className="suit-title">{pilot.displayName}</span>
                      <span className="suit-hint">
                        {shipNameById.get(pilot.shipId) ?? pilot.shipId}
                      </span>
                    </div>
                    <div className="suit-arcade-chips suit-num">
                      {pilot.turboActive && (
                        <StatusBadge status="online" showLed pulse>
                          !turbo
                        </StatusBadge>
                      )}
                      <span className="suit-hint">
                        {t('race.turbosLeft', { count: pilot.turbosLeft })}
                      </span>
                      <span className="suit-cmd-chip">{Math.round(pilot.progress * 100)}%</span>
                    </div>
                  </div>
                  <div className="suit-race-track" aria-hidden>
                    <div
                      className={`suit-race-fill${pilot.turboActive ? ' is-turbo' : ''}`}
                      style={{ width: `${Math.round(pilot.progress * 100)}%` }}
                    />
                  </div>
                </div>
              ))}

              {!finished ? (
                <div className="suit-arcade-secret-row">
                  <Lock size={14} aria-hidden />
                  <span>{t('race.hiddenPodiumNotice')}</span>
                </div>
              ) : (
                state.podiumRewards.length > 0 && (
                  <div className="suit-arcade-winners" role="status">
                    <div className="suit-arcade-winners-head">
                      <Trophy size={16} aria-hidden />
                      <span className="suit-title">{t('race.podiumTitle')}</span>
                    </div>
                    <div className="suit-arcade-chips">
                      {state.podiumRewards.map((p) => (
                        <span key={p.pilotId} className="suit-cmd-chip suit-num">
                          #{p.rank} {p.displayName}
                          {p.rewardLabel ? ` · ${p.rewardLabel}` : ''}
                        </span>
                      ))}
                    </div>
                  </div>
                )
              )}
            </div>
          )}
        </div>
      </SuitPanel>

      <SuitPanel title={t('race.configTitle')} code="RACE-02" tone="cyan">
        <form className="suit-earning-form" onSubmit={handleApply} noValidate>
          <p className="suit-hint">{t('race.configHint')}</p>
          <div className="suit-earning-grid">
            <label className="suit-field">
              <span className="suit-field-label">
                {t('race.fields.entryFeeQc')} ({RACE_CONFIG_BOUNDS.entryFeeQc.min}–
                {RACE_CONFIG_BOUNDS.entryFeeQc.max})
              </span>
              <input
                type="text"
                inputMode="numeric"
                className="suit-input suit-num suit-input-plain"
                value={draft.entryFeeQc}
                onChange={(e) => {
                  setDraft((p) => ({ ...p, entryFeeQc: e.target.value }));
                  setConfigError(null);
                  setConfigSaved(false);
                }}
              />
            </label>

            <div className="suit-field">
              <span className="suit-field-label">{t('race.fields.prizeKind')}</span>
              <SegmentedControl
                value={draft.prizeKind}
                options={prizeKindOptions}
                onChange={(prizeKind) => {
                  setDraft((p) => ({
                    ...p,
                    prizeKind,
                    prizeAmount:
                      prizeKind === 'tickets' ? '5' : prizeKind === 'qc' ? '3000' : p.prizeAmount,
                  }));
                  setConfigError(null);
                  setConfigSaved(false);
                }}
                ariaLabel={t('race.fields.prizeKind')}
              />
            </div>

            {draft.prizeKind === 'caja' ? (
              <label className="suit-field">
                <span className="suit-field-label">{t('race.fields.cajaLabel')}</span>
                <input
                  type="text"
                  className="suit-input suit-input-plain"
                  value={draft.cajaLabel}
                  onChange={(e) => {
                    setDraft((p) => ({ ...p, cajaLabel: e.target.value }));
                    setConfigError(null);
                    setConfigSaved(false);
                  }}
                  maxLength={RACE_CONFIG_BOUNDS.cajaLabelMaxLen + 10}
                />
              </label>
            ) : (
              <label className="suit-field">
                <span className="suit-field-label">
                  {t('race.fields.prizeAmount')} ({prizeBounds.min}–{prizeBounds.max}{' '}
                  {t(`arcade.rewardKind.${draft.prizeKind}`)})
                </span>
                <input
                  type="text"
                  inputMode="numeric"
                  className="suit-input suit-num suit-input-plain"
                  value={draft.prizeAmount}
                  onChange={(e) => {
                    setDraft((p) => ({ ...p, prizeAmount: e.target.value }));
                    setConfigError(null);
                    setConfigSaved(false);
                  }}
                />
              </label>
            )}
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

      <SuitPanel title={t('race.rulesTitle')} code="RACE-03" tone="amber">
        <div className="suit-arcade-rules">
          <p className="suit-panel-desc">{t('race.rulesDesc')}</p>
          <div className="suit-placeholder-cmds">
            <span className="suit-cmd-chip suit-num">!unirse</span>
            <span className="suit-cmd-chip suit-num">!turbo</span>
            <span className="suit-cmd-chip suit-num">!hangar</span>
            <span className="suit-cmd-chip suit-num">/overlay/race</span>
            {onOpenObs && (
              <SuitButton onClick={onOpenObs}>
                <MonitorPlay size={14} aria-hidden />
                {t('home.manageObs')}
              </SuitButton>
            )}
          </div>
        </div>
      </SuitPanel>

      <HangarPreviewPanel />

      <SuitModal
        open={cancelOpen}
        title={t('arcade.cancelModalTitle')}
        code="RACE-ABORT"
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
        <p className="suit-modal-lead">{t('race.cancelModalDesc')}</p>
      </SuitModal>
    </div>
  );
}

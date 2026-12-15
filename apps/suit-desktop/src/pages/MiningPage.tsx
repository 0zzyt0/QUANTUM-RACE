import { useMemo, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import {
  AlertTriangle,
  Ban,
  Coins,
  Flame,
  Gem,
  Info,
  Lock,
  MonitorPlay,
  Pickaxe,
  ShieldCheck,
  Sparkles,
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
import { formatTimerSeconds, isRevealPhase } from '@quantum-race/suit-renderers';
import {
  MINING_CONFIG_BOUNDS,
  createMiningPreviewScenario,
  lifecycleBadgeKind,
  validateMiningConfig,
  type MiningConfig,
  type MiningConfigDraft,
  type MiningScenarioId,
} from '../components/minigameConsoleModels';

interface MiningPageProps {
  onOpenObs?: () => void;
}

const SCENARIO_ORDER: readonly MiningScenarioId[] = [
  'idle',
  'lobby',
  'round1_picks',
  'safety_delay',
  'round1_reveal',
  'round3_finished',
  'cancelled',
  'error',
];

const DEFAULT_CONFIG: MiningConfig = {
  entryCostQc: 100,
  prizeQc: 2500,
  roundDurationSec: 45,
};

/**
 * Minería Loca desktop operator console (SQP-020).
 *
 * Runs strictly in deterministic rehearsal/preview mode until Claude's
 * authoritative `suit-games` Rust engine & IPC land. Never computes outcomes,
 * never modifies wallets, and enforces strict secrecy before reveal.
 */
export function MiningPage({ onOpenObs }: MiningPageProps) {
  const { t, i18n } = useTranslation();
  const locale: SuitLocale = i18n.language === 'en' ? 'en' : 'es';

  const [scenario, setScenario] = useState<MiningScenarioId>('round1_picks');
  const [config, setConfig] = useState<MiningConfig>(DEFAULT_CONFIG);
  const [draft, setDraft] = useState<MiningConfigDraft>({
    entryCostQc: String(DEFAULT_CONFIG.entryCostQc),
    prizeQc: String(DEFAULT_CONFIG.prizeQc),
    roundDurationSec: String(DEFAULT_CONFIG.roundDurationSec),
  });
  const [configError, setConfigError] = useState<string | null>(null);
  const [configSavedNotice, setConfigSavedNotice] = useState(false);
  const [cancelModalOpen, setCancelModalOpen] = useState(false);

  const state = useMemo(() => createMiningPreviewScenario(scenario, config), [scenario, config]);
  const revealed = isRevealPhase(state.overlay.phase);
  const canCancel =
    state.status === 'lobby' || state.status === 'running' || state.status === 'safety_delay';

  const handleApplyConfig = (e: FormEvent) => {
    e.preventDefault();
    setConfigSavedNotice(false);
    const check = validateMiningConfig(draft);
    if (!check.ok) {
      const key =
        check.reason === 'notInteger'
          ? 'minigames.errors.notInteger'
          : 'minigames.errors.outOfRange';
      setConfigError(
        t(key, {
          field: t(`mining.fields.${check.field}`),
          min: check.min,
          max: check.max,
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
        title={t('mining.consoleTitle')}
        code="MINE-01"
        tone={state.status === 'error' ? 'crimson' : 'amber'}
        className="suit-span-2"
        actions={
          <div className="suit-comms-badges">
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
              <span className="suit-cmd-chip suit-num">
                {t('mining.roundChip', {
                  round: state.overlay.round,
                  total: state.overlay.totalRounds,
                })}
              </span>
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
                {t(`mining.scenarios.${id}`)}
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
              label={t('mining.stats.prize')}
              value={state.prizeQc}
              locale={locale}
              unit="QC"
              icon={Coins}
              tone="amber"
            />
            <TelemetryStat
              label={t('mining.stats.survivors')}
              value={state.survivorCount}
              locale={locale}
              icon={Users}
              tone="cyan"
            />
            <TelemetryStat
              label={t('mining.stats.eliminated')}
              value={state.eliminatedCount}
              locale={locale}
              icon={Flame}
              tone="violet"
            />
          </div>

          {state.status === 'idle' ? (
            <EmptyState
              icon={Pickaxe}
              title={t('mining.emptyTitle')}
              description={t('mining.emptyDesc')}
            />
          ) : (
            <div className="suit-mining-grid">
              {state.overlay.asteroids.map((ast) => {
                const isGold = revealed && ast.content === 'gold';
                const isQuantanium = revealed && ast.content === 'quantanium';
                const isEmpty = revealed && ast.content === 'empty';
                const cardClass = isGold
                  ? 'is-gold'
                  : isQuantanium
                    ? 'is-quantanium'
                    : isEmpty
                      ? 'is-empty'
                      : 'is-hidden';

                return (
                  <div key={ast.slot} className={`suit-asteroid-card ${cardClass}`}>
                    <div className="suit-asteroid-head">
                      <span className="suit-title suit-num">{ast.label ?? `AST-0${ast.slot}`}</span>
                      <span className="suit-cmd-chip suit-num">!minar {ast.slot}</span>
                    </div>

                    <div className="suit-asteroid-outcome">
                      {isGold ? (
                        <>
                          <Gem size={16} aria-hidden />
                          <span>{t('mining.outcome.gold')}</span>
                        </>
                      ) : isQuantanium ? (
                        <>
                          <Flame size={16} aria-hidden />
                          <span>{t('mining.outcome.quantanium')}</span>
                        </>
                      ) : isEmpty ? (
                        <>
                          <Sparkles size={16} aria-hidden />
                          <span>{t('mining.outcome.empty')}</span>
                        </>
                      ) : (
                        <>
                          <Lock size={15} aria-hidden />
                          <span>{t('mining.outcome.hidden')}</span>
                        </>
                      )}
                    </div>

                    <div className="suit-asteroid-meta suit-num">
                      <span>{t('mining.minersCount', { count: ast.minersCount })}</span>
                      <span>{ast.instabilityPct}%</span>
                    </div>

                    <div className="suit-instability-track" aria-hidden>
                      <div
                        className="suit-instability-fill"
                        style={{ width: `${ast.instabilityPct}%` }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {revealed && state.overlay.roundWinners.length > 0 && (
            <div className="suit-winners-box" role="status">
              <div className="suit-winners-head">
                <Trophy size={16} aria-hidden />
                <span className="suit-title">{t('mining.winnersTitle')}</span>
              </div>
              <div className="suit-winners-list">
                {state.overlay.roundWinners.map((w) => (
                  <span key={w.displayName} className="suit-cmd-chip suit-num">
                    {w.displayName}
                    {w.rewardQc > 0
                      ? ` · +${new Intl.NumberFormat(locale === 'en' ? 'en-US' : 'es-ES').format(w.rewardQc)} QC`
                      : ''}
                  </span>
                ))}
              </div>
            </div>
          )}
        </div>
      </SuitPanel>

      <SuitPanel title={t('mining.configTitle')} code="MINE-02" tone="cyan">
        <form className="suit-earning-form" onSubmit={handleApplyConfig} noValidate>
          <p className="suit-hint">{t('mining.configHint')}</p>
          <div className="suit-earning-grid">
            <label className="suit-field">
              <span className="suit-field-label">
                {t('mining.fields.entryCostQc')} ({MINING_CONFIG_BOUNDS.entryCostQc.min}–
                {MINING_CONFIG_BOUNDS.entryCostQc.max})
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

            <label className="suit-field">
              <span className="suit-field-label">
                {t('mining.fields.prizeQc')} ({MINING_CONFIG_BOUNDS.prizeQc.min}–
                {MINING_CONFIG_BOUNDS.prizeQc.max})
              </span>
              <input
                type="text"
                inputMode="numeric"
                className="suit-input suit-num suit-input-plain"
                value={draft.prizeQc}
                onChange={(e) => {
                  setDraft((p) => ({ ...p, prizeQc: e.target.value }));
                  setConfigError(null);
                  setConfigSavedNotice(false);
                }}
              />
            </label>

            <label className="suit-field">
              <span className="suit-field-label">
                {t('mining.fields.roundDurationSec')} ({MINING_CONFIG_BOUNDS.roundDurationSec.min}–
                {MINING_CONFIG_BOUNDS.roundDurationSec.max} s)
              </span>
              <input
                type="text"
                inputMode="numeric"
                className="suit-input suit-num suit-input-plain"
                value={draft.roundDurationSec}
                onChange={(e) => {
                  setDraft((p) => ({ ...p, roundDurationSec: e.target.value }));
                  setConfigError(null);
                  setConfigSavedNotice(false);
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

      <SuitPanel title={t('mining.rulesTitle')} code="MINE-03" tone="violet">
        <div className="suit-game-rules">
          <p className="suit-panel-desc">{t('mining.rulesDesc')}</p>
          <ul className="suit-rules-list">
            <li>{t('mining.rules.distribution')}</li>
            <li>{t('mining.rules.rounds')}</li>
            <li>{t('mining.rules.secrecy')}</li>
          </ul>
          <div className="suit-placeholder-cmds">
            <span className="suit-cmd-chip suit-num">!minar 1..6</span>
            <span className="suit-cmd-chip suit-num">/overlay/mining</span>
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
        code="MINE-ABORT"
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
        <p className="suit-modal-lead">{t('mining.cancelModalDesc')}</p>
      </SuitModal>
    </div>
  );
}

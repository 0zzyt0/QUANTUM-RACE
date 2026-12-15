import { useMemo, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import {
  AlertTriangle,
  Ban,
  Coins,
  Info,
  Lock,
  MonitorPlay,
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
  COIN_CONFIG_BOUNDS,
  arcadeBadgeKind,
  createCoinPreviewScenario,
  validateCoinConfig,
  type CoinConfig,
  type CoinConfigDraft,
  type CoinScenarioId,
} from '../components/arcadeGiveawayModels';

interface CoinPageProps {
  onOpenObs?: () => void;
}

const SCENARIOS: readonly CoinScenarioId[] = [
  'idle',
  'lobby',
  'running',
  'safety_delay',
  'reveal',
  'cancelled',
  'error',
];

const DEFAULT_CONFIG: CoinConfig = { entryFeeQc: 150, roundDurationSec: 30 };

/** Cara o Cruz (UEE vs Vanduul) desktop operator console (SQP-021, preview mode). */
export function CoinPage({ onOpenObs }: CoinPageProps) {
  const { t, i18n } = useTranslation();
  const locale: SuitLocale = i18n.language === 'en' ? 'en' : 'es';
  const numFmt = useMemo(
    () => new Intl.NumberFormat(locale === 'en' ? 'en-US' : 'es-ES'),
    [locale],
  );

  const [scenario, setScenario] = useState<CoinScenarioId>('lobby');
  const [config, setConfig] = useState<CoinConfig>(DEFAULT_CONFIG);
  const [draft, setDraft] = useState<CoinConfigDraft>({
    entryFeeQc: String(DEFAULT_CONFIG.entryFeeQc),
    roundDurationSec: String(DEFAULT_CONFIG.roundDurationSec),
  });
  const [configError, setConfigError] = useState<string | null>(null);
  const [configSaved, setConfigSaved] = useState(false);
  const [cancelOpen, setCancelOpen] = useState(false);

  const state = useMemo(() => createCoinPreviewScenario(scenario, config), [scenario, config]);
  const revealed = isRevealPhase(state.overlay.phase);
  const canCancel =
    state.status === 'lobby' || state.status === 'running' || state.status === 'safety_delay';

  const handleApply = (e: FormEvent) => {
    e.preventDefault();
    setConfigSaved(false);
    const check = validateCoinConfig(draft);
    if (!check.ok) {
      const key =
        check.reason === 'notInteger' ? 'arcade.errors.notInteger' : 'arcade.errors.outOfRange';
      setConfigError(
        t(key, { field: t(`coin.fields.${check.field}`), min: check.min, max: check.max }),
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
        title={t('coin.consoleTitle')}
        code="COIN-01"
        tone={state.status === 'error' ? 'crimson' : 'amber'}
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
                {t(`coin.scenarios.${id}`)}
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
              label={t('coin.stats.pot')}
              value={state.overlay.potQc}
              locale={locale}
              unit="QC"
              icon={Coins}
              tone="amber"
            />
            <TelemetryStat
              label={t('coin.stats.uee')}
              value={state.overlay.ueeCount}
              locale={locale}
              icon={Users}
              tone="cyan"
            />
            <TelemetryStat
              label={t('coin.stats.vanduul')}
              value={state.overlay.vanduulCount}
              locale={locale}
              icon={Users}
              tone="violet"
            />
          </div>

          {state.status === 'idle' ? (
            <EmptyState
              icon={Coins}
              title={t('coin.emptyTitle')}
              description={t('coin.emptyDesc')}
            />
          ) : (
            <div className="suit-coin-split-card">
              <div className="suit-coin-sides">
                <div
                  className={`suit-coin-side is-uee${revealed && state.overlay.winningSide === 'uee' ? ' is-winner' : ''}`}
                >
                  <span className="suit-title">UEE (!cara)</span>
                  <span className="suit-num suit-coin-pct">{state.split.ueePct}%</span>
                  <span className="suit-hint suit-num">
                    {numFmt.format(state.overlay.ueePoolQc)} QC · {state.overlay.ueeCount}
                  </span>
                </div>
                <div
                  className={`suit-coin-side is-vanduul${revealed && state.overlay.winningSide === 'vanduul' ? ' is-winner' : ''}`}
                >
                  <span className="suit-title">VANDUUL (!cruz)</span>
                  <span className="suit-num suit-coin-pct">{state.split.vanduulPct}%</span>
                  <span className="suit-hint suit-num">
                    {numFmt.format(state.overlay.vanduulPoolQc)} QC · {state.overlay.vanduulCount}
                  </span>
                </div>
              </div>

              <div className="suit-coin-bar" aria-hidden>
                <div className="suit-coin-bar-uee" style={{ width: `${state.split.ueePct}%` }} />
              </div>

              {!revealed ? (
                <div className="suit-arcade-secret-row">
                  <Lock size={14} aria-hidden />
                  <span>{t('coin.hiddenSideNotice')}</span>
                </div>
              ) : (
                state.overlay.winningSide && (
                  <div className="suit-arcade-winners" role="status">
                    <div className="suit-arcade-winners-head">
                      <Trophy size={16} aria-hidden />
                      <span className="suit-title">
                        {t('coin.winningSide', {
                          side:
                            state.overlay.winningSide === 'uee' ? 'UEE (!cara)' : 'VANDUUL (!cruz)',
                        })}
                      </span>
                    </div>
                    <div className="suit-arcade-chips">
                      {state.overlay.winners.map((w) => (
                        <span key={w.displayName} className="suit-cmd-chip suit-num">
                          {w.displayName} · +{numFmt.format(w.payoutQc)} QC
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

      <SuitPanel title={t('coin.configTitle')} code="COIN-02" tone="cyan">
        <form className="suit-earning-form" onSubmit={handleApply} noValidate>
          <p className="suit-hint">{t('coin.configHint')}</p>
          <div className="suit-earning-grid">
            <label className="suit-field">
              <span className="suit-field-label">
                {t('coin.fields.entryFeeQc')} ({COIN_CONFIG_BOUNDS.entryFeeQc.min}–
                {COIN_CONFIG_BOUNDS.entryFeeQc.max})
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
            <label className="suit-field">
              <span className="suit-field-label">
                {t('coin.fields.roundDurationSec')} ({COIN_CONFIG_BOUNDS.roundDurationSec.min}–
                {COIN_CONFIG_BOUNDS.roundDurationSec.max} s)
              </span>
              <input
                type="text"
                inputMode="numeric"
                className="suit-input suit-num suit-input-plain"
                value={draft.roundDurationSec}
                onChange={(e) => {
                  setDraft((p) => ({ ...p, roundDurationSec: e.target.value }));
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

      <SuitPanel title={t('coin.rulesTitle')} code="COIN-03" tone="violet">
        <div className="suit-arcade-rules">
          <p className="suit-panel-desc">{t('coin.rulesDesc')}</p>
          <div className="suit-placeholder-cmds">
            <span className="suit-cmd-chip suit-num">!cara</span>
            <span className="suit-cmd-chip suit-num">!cruz</span>
            <span className="suit-cmd-chip suit-num">/overlay/coin</span>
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
        code="COIN-ABORT"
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
        <p className="suit-modal-lead">{t('coin.cancelModalDesc')}</p>
      </SuitModal>
    </div>
  );
}

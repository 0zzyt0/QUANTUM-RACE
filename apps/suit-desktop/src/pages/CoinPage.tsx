import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import {
  AlertTriangle,
  Ban,
  Coins,
  Lock,
  MonitorPlay,
  Play,
  Radio,
  RefreshCw,
  Scale,
  Ticket,
  Timer,
  Trophy,
  Users,
  WifiOff,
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
import {
  computeCoinCountSplit,
  formatTimerSeconds,
} from '@quantum-race/suit-renderers/minigame-models';
import { coinIpc, type CoinState } from '../ipc/coin';
import {
  COIN_CONFIG_BOUNDS,
  DEFAULT_COIN_CONFIG,
  arcadeBadgeKind,
  formatCoinReward,
  validateCoinConfig,
  type CoinConfigDraft,
  type CoinRewardKind,
} from '../components/arcadeGiveawayModels';
import {
  coinEndReasonKey,
  computeCoinRemainingMs,
  deriveCoinViewBadge,
  isCoinNoVotes,
  isCoinRoundOpen,
  mapCoinIpcError,
} from '../components/coinLiveModels';

interface CoinPageProps {
  onOpenObs?: () => void;
}

const POLL_INTERVAL_MS = 1_000;
const COUNTDOWN_TICK_MS = 250;

/**
 * Cara o Cruz (UEE vs Vanduul) live desktop operator console (SQP-029).
 * Wired directly to Rust `coinIpc` (SQP-028) following ADR-0023 §9:
 * - No entry fee and no pot split; majority vote wins, tie/empty pays nobody.
 * - Opens only while the stream is live; a stream drop cancels as `offline`.
 * - Counts only, never voter identities.
 */
export function CoinPage({ onOpenObs }: CoinPageProps) {
  const { t, i18n } = useTranslation();
  const locale: SuitLocale = i18n.language === 'en' ? 'en' : 'es';

  const [coinState, setCoinState] = useState<CoinState | null>(null);
  const [syncedAtMs, setSyncedAtMs] = useState<number>(() => Date.now());
  const [tickNowMs, setTickNowMs] = useState<number>(() => Date.now());
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [busy, setBusy] = useState<'open' | 'cancel' | null>(null);
  const [cancelOpen, setCancelOpen] = useState(false);

  const [draft, setDraft] = useState<CoinConfigDraft>({
    rewardKind: DEFAULT_COIN_CONFIG.reward.kind,
    rewardAmount: String(DEFAULT_COIN_CONFIG.reward.amount),
    roundDurationSec: String(DEFAULT_COIN_CONFIG.roundDurationSec),
  });
  const [formError, setFormError] = useState<string | null>(null);

  const mountedRef = useRef(true);

  const refreshState = useCallback(async () => {
    try {
      const next = await coinIpc.getState();
      if (!mountedRef.current) return;
      const now = Date.now();
      setCoinState(next);
      setSyncedAtMs(now);
      setTickNowMs(now);
      setLoadError(null);
    } catch (err) {
      if (!mountedRef.current) return;
      setLoadError(t(mapCoinIpcError(err, 'load')));
    } finally {
      if (mountedRef.current) setLoading(false);
    }
  }, [t]);

  // 1 s visibility-aware polling per SQP-028 contract.
  useEffect(() => {
    mountedRef.current = true;
    void refreshState();

    const intervalId = window.setInterval(() => {
      if (document.visibilityState === 'visible') {
        void refreshState();
      }
    }, POLL_INTERVAL_MS);

    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        void refreshState();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);

    return () => {
      mountedRef.current = false;
      window.clearInterval(intervalId);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [refreshState]);

  const round = coinState?.round ?? null;
  const roundOpen = isCoinRoundOpen(round);
  const isLive = coinState?.live ?? false;

  // Smooth local countdown between 1 s Rust polls while a round is open.
  useEffect(() => {
    if (!roundOpen) return;
    const id = window.setInterval(() => setTickNowMs(Date.now()), COUNTDOWN_TICK_MS);
    return () => window.clearInterval(id);
  }, [roundOpen]);

  const remainingMs = useMemo(
    () =>
      coinState
        ? computeCoinRemainingMs(coinState.round, coinState.serverNow, tickNowMs - syncedAtMs)
        : 0,
    [coinState, tickNowMs, syncedAtMs],
  );

  const statusBadge = loadError ? 'error' : deriveCoinViewBadge(round);
  const split = useMemo(
    () => computeCoinCountSplit(round?.heads ?? 0, round?.tails ?? 0),
    [round?.heads, round?.tails],
  );

  const rewardKindOptions: SegmentedOption<CoinRewardKind>[] = [
    { value: 'qc', label: t('arcade.rewardKind.qc'), icon: Coins },
    { value: 'tickets', label: t('arcade.rewardKind.tickets'), icon: Ticket },
  ];

  const rewardBounds =
    draft.rewardKind === 'tickets' ? COIN_CONFIG_BOUNDS.rewardTickets : COIN_CONFIG_BOUNDS.rewardQc;

  const canOpen = !loading && isLive && !roundOpen && busy === null;

  const handleOpenRound = async (e: FormEvent) => {
    e.preventDefault();
    setActionError(null);
    const check = validateCoinConfig(draft);
    if (!check.ok) {
      const key =
        check.reason === 'notInteger' ? 'arcade.errors.notInteger' : 'arcade.errors.outOfRange';
      setFormError(
        t(key, { field: t(`coin.fields.${check.field}`), min: check.min, max: check.max }),
      );
      return;
    }
    setFormError(null);
    setBusy('open');
    try {
      await coinIpc.open({
        kind: check.config.reward.kind,
        amount: check.config.reward.amount,
        seconds: check.config.roundDurationSec,
      });
      await refreshState();
    } catch (err) {
      if (mountedRef.current) {
        setActionError(t(mapCoinIpcError(err, 'open')));
      }
    } finally {
      if (mountedRef.current) setBusy(null);
    }
  };

  const handleConfirmCancel = async () => {
    if (!round || round.state !== 'open') {
      setCancelOpen(false);
      return;
    }
    const targetId = round.id;
    setCancelOpen(false);
    setActionError(null);
    setBusy('cancel');
    try {
      await coinIpc.cancel(targetId);
      await refreshState();
    } catch (err) {
      if (mountedRef.current) {
        setActionError(t(mapCoinIpcError(err, 'cancel')));
      }
    } finally {
      if (mountedRef.current) setBusy(null);
    }
  };

  const revealed = round !== null && round.state === 'settled';
  const settledTie = revealed && round.winner === null;
  const noVotes = isCoinNoVotes(round);
  const settledSide = revealed ? round.winner : null;

  return (
    <div className="suit-grid">
      <SuitPanel
        title={t('coin.consoleTitle')}
        code="COIN-01"
        tone={loadError || actionError ? 'crimson' : 'amber'}
        className="suit-span-2"
        actions={
          <div className="suit-comms-badges">
            <StatusBadge status={isLive ? 'online' : 'offline'} showLed pulse={isLive}>
              {isLive ? t('coin.liveStreamOn') : t('coin.liveStreamOff')}
            </StatusBadge>
            <StatusBadge status={arcadeBadgeKind(statusBadge)} showLed pulse={roundOpen}>
              {t(`arcade.phase.${statusBadge}`)}
            </StatusBadge>
          </div>
        }
      >
        <div className="suit-arcade-console">
          <div className="suit-earning-banner">
            <div className="suit-earning-banner-copy">
              {isLive ? <Radio size={16} aria-hidden /> : <WifiOff size={16} aria-hidden />}
              <span>{isLive ? t('coin.liveNoticeOnline') : t('coin.liveNoticeOffline')}</span>
            </div>
            <div className="suit-earning-banner-meta">
              <span className="suit-cmd-chip suit-num">
                <Timer size={12} aria-hidden /> {formatTimerSeconds(remainingMs)}
              </span>
              <SuitButton onClick={() => void refreshState()} disabled={busy !== null}>
                <RefreshCw size={14} aria-hidden />
                {t('coin.refresh')}
              </SuitButton>
              {roundOpen && (
                <SuitButton
                  variant="danger"
                  onClick={() => setCancelOpen(true)}
                  disabled={busy !== null}
                >
                  <Ban size={14} aria-hidden />
                  {t('arcade.cancelSession')}
                </SuitButton>
              )}
            </div>
          </div>

          {(loadError || actionError) && (
            <div className="suit-inline-alert is-error" role="alert">
              <AlertTriangle size={15} aria-hidden />
              <span>{actionError ?? loadError}</span>
            </div>
          )}

          {round?.state === 'cancelled' && (
            <div className="suit-inline-alert is-warn" role="status">
              <Ban size={15} aria-hidden />
              <span>{t(coinEndReasonKey(round.endReason))}</span>
            </div>
          )}

          <div className="suit-stats">
            <TelemetryStat
              label={t('coin.stats.rewardPerWinner')}
              value={round?.amount ?? DEFAULT_COIN_CONFIG.reward.amount}
              locale={locale}
              unit={t(`arcade.rewardKind.${round?.kind ?? DEFAULT_COIN_CONFIG.reward.kind}`)}
              icon={(round?.kind ?? 'qc') === 'tickets' ? Ticket : Coins}
              tone="amber"
            />
            <TelemetryStat
              label={t('coin.stats.ueeVotes')}
              value={round?.heads ?? 0}
              locale={locale}
              icon={Users}
              tone="cyan"
            />
            <TelemetryStat
              label={t('coin.stats.vanduulVotes')}
              value={round?.tails ?? 0}
              locale={locale}
              icon={Users}
              tone="violet"
            />
          </div>

          {!round ? (
            <EmptyState
              icon={Coins}
              title={t('coin.emptyTitle')}
              description={t('coin.emptyLiveDesc')}
            />
          ) : (
            <div className="suit-coin-split-card">
              <div className="suit-coin-sides">
                <div
                  className={`suit-coin-side is-uee${settledSide === 'heads' ? ' is-winner' : ''}`}
                >
                  <span className="suit-title">UEE (!cara)</span>
                  <span className="suit-num suit-coin-pct">{split.ueePct}%</span>
                  <span className="suit-hint suit-num">
                    {t('coin.votesCount', { count: round.heads })}
                  </span>
                </div>
                <div
                  className={`suit-coin-side is-vanduul${settledSide === 'tails' ? ' is-winner' : ''}`}
                >
                  <span className="suit-title">VANDUUL (!cruz)</span>
                  <span className="suit-num suit-coin-pct">{split.vanduulPct}%</span>
                  <span className="suit-hint suit-num">
                    {t('coin.votesCount', { count: round.tails })}
                  </span>
                </div>
              </div>

              <div className="suit-coin-bar" aria-hidden>
                <div className="suit-coin-bar-uee" style={{ width: `${split.ueePct}%` }} />
              </div>

              {round.state === 'open' ? (
                <div className="suit-arcade-secret-row">
                  <Lock size={14} aria-hidden />
                  <span>{t('coin.hiddenSideNotice')}</span>
                </div>
              ) : round.state === 'cancelled' ? null : settledTie ? (
                <div className="suit-inline-alert is-warn" role="status">
                  <Scale size={15} aria-hidden />
                  <span>{noVotes ? t('coin.noVotesNotice') : t('coin.tieNotice')}</span>
                </div>
              ) : (
                settledSide && (
                  <div className="suit-arcade-winners" role="status">
                    <div className="suit-arcade-winners-head">
                      <Trophy size={16} aria-hidden />
                      <span className="suit-title">
                        {t('coin.winningSide', {
                          side: settledSide === 'heads' ? 'UEE (!cara)' : 'VANDUUL (!cruz)',
                        })}
                      </span>
                    </div>
                    <div className="suit-arcade-chips">
                      <span className="suit-cmd-chip suit-num">
                        {t('coin.awardedSummary', {
                          count: round.awarded,
                          reward: formatCoinReward(
                            { kind: round.kind, amount: round.amount },
                            locale,
                          ),
                        })}
                      </span>
                    </div>
                  </div>
                )
              )}
            </div>
          )}
        </div>
      </SuitPanel>

      <SuitPanel title={t('coin.liveConfigTitle')} code="COIN-02" tone="cyan">
        <form className="suit-earning-form" onSubmit={(e) => void handleOpenRound(e)} noValidate>
          <p className="suit-hint">{t('coin.configHint')}</p>
          <div className="suit-earning-grid">
            <div className="suit-field">
              <span className="suit-field-label">{t('coin.fields.rewardKind')}</span>
              <SegmentedControl
                value={draft.rewardKind}
                options={rewardKindOptions}
                onChange={(rewardKind) => {
                  setDraft((p) => ({
                    ...p,
                    rewardKind,
                    rewardAmount: rewardKind === 'tickets' ? '1' : '250',
                  }));
                  setFormError(null);
                  setActionError(null);
                }}
                ariaLabel={t('coin.fields.rewardKind')}
              />
            </div>

            <label className="suit-field">
              <span className="suit-field-label">
                {t('coin.fields.rewardAmount')} ({rewardBounds.min}–{rewardBounds.max}{' '}
                {t(`arcade.rewardKind.${draft.rewardKind}`)})
              </span>
              <input
                type="text"
                inputMode="numeric"
                className="suit-input suit-num suit-input-plain"
                value={draft.rewardAmount}
                disabled={roundOpen || busy !== null}
                onChange={(e) => {
                  setDraft((p) => ({ ...p, rewardAmount: e.target.value }));
                  setFormError(null);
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
                disabled={roundOpen || busy !== null}
                onChange={(e) => {
                  setDraft((p) => ({ ...p, roundDurationSec: e.target.value }));
                  setFormError(null);
                }}
              />
            </label>
          </div>
          {formError && (
            <div className="suit-inline-alert is-error" role="alert">
              <AlertTriangle size={14} aria-hidden />
              <span>{formError}</span>
            </div>
          )}
          <div className="suit-earning-actions">
            <SuitButton type="submit" variant="primary" disabled={!canOpen}>
              <Play size={14} aria-hidden />
              {busy === 'open' ? t('coin.openingRound') : t('coin.openRound')}
            </SuitButton>
          </div>
        </form>
      </SuitPanel>

      <SuitPanel title={t('coin.rulesTitle')} code="COIN-03" tone="violet">
        <div className="suit-arcade-rules">
          <p className="suit-panel-desc">{t('coin.liveRulesDesc')}</p>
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
              disabled={busy !== null}
              onClick={() => void handleConfirmCancel()}
            >
              <Ban size={14} aria-hidden />
              {t('arcade.confirmCancelSession')}
            </SuitButton>
          </>
        }
      >
        <p className="suit-modal-lead">{t('coin.liveCancelModalDesc')}</p>
      </SuitModal>
    </div>
  );
}

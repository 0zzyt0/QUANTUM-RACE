import { useCallback, useEffect, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import {
  AlertTriangle,
  Coins,
  Gift,
  MonitorPlay,
  RadioTower,
  RotateCcw,
  Settings2,
  Ticket,
  Users,
} from 'lucide-react';
import {
  EmptyState,
  StatusBadge,
  StatusLed,
  SuitButton,
  SuitPanel,
  TelemetryStat,
  type SuitLocale,
  type SuitStatusKind,
} from '@quantum-race/suit-ui';
import { ViewerControlPanel } from '../components/ViewerControlPanel';
import { streamLiveBadgeKind, summarizeTwitchLink } from '../components/twitchHelpers';
import {
  economyIpc,
  isIpcError,
  twitchIpc,
  type GlobalBalances,
  type IpcError,
  type TwitchStatus,
} from '../ipc';

function LinkCard({
  name,
  stateLabel,
  hint,
  led,
  pulse = false,
  icon: Icon,
  action,
}: {
  name: string;
  stateLabel: string;
  hint: string;
  led: Exclude<SuitStatusKind, 'info'>;
  pulse?: boolean;
  icon: typeof RadioTower;
  action?: ReactNode;
}) {
  return (
    <div className="suit-link">
      <div className="suit-link-icon" aria-hidden>
        <Icon size={18} aria-hidden />
      </div>
      <div className="suit-link-body">
        <div className="suit-link-top">
          <p className="suit-title suit-link-name">{name}</p>
          <StatusLed status={led} pulse={pulse} />
        </div>
        <p className="suit-link-state">{stateLabel}</p>
        <p className="suit-hint">{hint}</p>
        {action && <div className="suit-link-action">{action}</div>}
      </div>
    </div>
  );
}

interface HomeProps {
  onOpenSettings?: () => void;
}

export function Home({ onOpenSettings }: HomeProps) {
  const { t, i18n } = useTranslation();
  const [totals, setTotals] = useState<GlobalBalances | null>(null);
  const [balanceError, setBalanceError] = useState<IpcError | null>(null);
  const [twitchStatus, setTwitchStatus] = useState<TwitchStatus | null>(null);
  const [twitchError, setTwitchError] = useState<IpcError | null>(null);
  const locale: SuitLocale = i18n.language === 'en' ? 'en' : 'es';

  const loadBalances = useCallback(() => {
    return economyIpc
      .getGlobalBalances()
      .then((b) => {
        setTotals(b);
        setBalanceError(null);
      })
      .catch((err: unknown) => {
        setBalanceError(
          isIpcError(err) ? err : { code: 'IPC_ERROR', message: t('home.dataUnavailable') },
        );
      });
  }, [t]);

  const loadTwitch = useCallback(() => {
    return twitchIpc
      .getStatus()
      .then((s) => {
        setTwitchStatus(s);
        setTwitchError(null);
      })
      .catch((err: unknown) => {
        setTwitchError(
          isIpcError(err) ? err : { code: 'IPC_ERROR', message: t('home.dataUnavailable') },
        );
      });
  }, [t]);

  useEffect(() => {
    void loadBalances();
    void loadTwitch();
    const id = setInterval(() => {
      void loadBalances();
      void loadTwitch();
    }, 5000);
    return () => {
      clearInterval(id);
    };
  }, [loadBalances, loadTwitch]);

  const twitchLink = summarizeTwitchLink(twitchStatus, twitchError);
  const commsBadgeText =
    twitchLink.badge === 'online'
      ? t('home.liveSync')
      : twitchLink.badge === 'error'
        ? t('home.dataUnavailable')
        : t('home.standby');

  return (
    <div className="suit-grid">
      <SuitPanel
        title={t('home.links')}
        code="COMMS-01"
        tone={twitchLink.badge === 'error' ? 'crimson' : 'cyan'}
        actions={
          <div className="suit-comms-badges">
            {twitchStatus && (
              <StatusBadge
                status={streamLiveBadgeKind(twitchStatus.live)}
                showLed
                pulse={twitchStatus.live}
              >
                {t(twitchStatus.live ? 'twitch.streamLive' : 'twitch.streamOffline')}
              </StatusBadge>
            )}
            <StatusBadge
              status={twitchLink.badge}
              showLed
              pulse={twitchLink.led === 'online' || twitchLink.led === 'standby'}
            >
              {commsBadgeText}
            </StatusBadge>
          </div>
        }
      >
        <div className="suit-links">
          <LinkCard
            name={t('home.twitch')}
            stateLabel={t(twitchLink.stateKey)}
            hint={
              twitchLink.hintParams
                ? t(twitchLink.hintKey, twitchLink.hintParams)
                : t(twitchLink.hintKey)
            }
            led={twitchLink.led}
            pulse={twitchLink.led === 'online' || twitchLink.led === 'standby'}
            icon={RadioTower}
            action={
              onOpenSettings ? (
                <SuitButton onClick={onOpenSettings}>
                  <Settings2 size={13} aria-hidden />
                  {t('home.manageTwitch')}
                </SuitButton>
              ) : undefined
            }
          />
          <LinkCard
            name={t('home.obs')}
            stateLabel={t('home.notConnected')}
            hint={t('home.pendingObs')}
            led="offline"
            icon={MonitorPlay}
          />
        </div>
      </SuitPanel>

      <SuitPanel
        title={t('home.economy')}
        code="ECON-02"
        tone={balanceError ? 'crimson' : 'cyan'}
        actions={
          balanceError ? (
            <StatusBadge status="error" showLed>
              {t('home.dataUnavailable')}
            </StatusBadge>
          ) : (
            <StatusBadge status="online" showLed pulse>
              {t('home.liveSync')}
            </StatusBadge>
          )
        }
      >
        {balanceError && (
          <div className="suit-inline-alert is-error suit-mb-12" role="alert">
            <AlertTriangle size={15} aria-hidden />
            <span>
              {t('home.dataUnavailableHint')} ({balanceError.code})
            </span>
            <SuitButton onClick={() => void loadBalances()}>
              <RotateCcw size={13} aria-hidden />
              {t('error.retry')}
            </SuitButton>
          </div>
        )}
        <div className="suit-stats">
          <TelemetryStat
            label={t('home.qc')}
            value={totals?.qc ?? null}
            locale={locale}
            unit="QC"
            icon={Coins}
            tone="cyan"
          />
          <TelemetryStat
            label={t('home.tickets')}
            value={totals?.tickets ?? null}
            locale={locale}
            icon={Ticket}
            tone="amber"
          />
          <TelemetryStat
            label={t('home.wallets')}
            value={totals?.wallets ?? null}
            locale={locale}
            icon={Users}
            tone="violet"
          />
        </div>
      </SuitPanel>

      <SuitPanel title={t('home.giveaway')} code="GWAY-03" tone="amber">
        <EmptyState
          icon={Gift}
          title={t('home.noGiveaway')}
          description={t('home.giveawayStandby')}
        />
      </SuitPanel>

      <SuitPanel title={t('home.viewers')} code="FLEET-04" tone="violet" className="suit-span-2">
        <ViewerControlPanel />
      </SuitPanel>
    </div>
  );
}

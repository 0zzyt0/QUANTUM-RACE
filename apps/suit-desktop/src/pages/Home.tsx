import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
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
  StatusBadge,
  StatusLed,
  SuitButton,
  SuitPanel,
  TelemetryStat,
  type SuitLocale,
  type SuitStatusKind,
} from '@quantum-race/suit-ui';
import { ArcadeDeckPanel } from '../components/ArcadeDeckPanel';
import type { ArcadeDeckRoute } from '../components/arcadeDeckModels';
import { GiveawayConsole } from '../components/LiveGiveaway';
import { ViewerControlPanel } from '../components/ViewerControlPanel';
import { ViewerDirectoryPanel } from '../components/ViewerDirectoryPanel';
import { summarizeObsLink } from '../components/overlayHelpers';
import { streamLiveBadgeKind, summarizeTwitchLink } from '../components/twitchHelpers';
import {
  economyIpc,
  isIpcError,
  overlayIpc,
  twitchIpc,
  type GlobalBalances,
  type IpcError,
  type OverlayStatus,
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
  onOpenObs?: () => void;
  onOpenGiveaway?: () => void;
  onOpenArcade?: (route: ArcadeDeckRoute) => void;
}

export function Home({ onOpenSettings, onOpenObs, onOpenGiveaway, onOpenArcade }: HomeProps) {
  const { t, i18n } = useTranslation();
  const [totals, setTotals] = useState<GlobalBalances | null>(null);
  const [balanceError, setBalanceError] = useState<IpcError | null>(null);
  const [twitchStatus, setTwitchStatus] = useState<TwitchStatus | null>(null);
  const [twitchError, setTwitchError] = useState<IpcError | null>(null);
  const [obsStatus, setObsStatus] = useState<OverlayStatus | null>(null);
  const [obsError, setObsError] = useState<IpcError | null>(null);
  const locale: SuitLocale = i18n.language === 'en' ? 'en' : 'es';
  const mountedRef = useRef(true);

  const loadBalances = useCallback(() => {
    return economyIpc
      .getGlobalBalances()
      .then((b) => {
        if (!mountedRef.current) return;
        setTotals(b);
        setBalanceError(null);
      })
      .catch((err: unknown) => {
        if (!mountedRef.current) return;
        setBalanceError(isIpcError(err) ? err : { code: 'IPC_ERROR', message: '' });
      });
  }, []);

  const loadTwitch = useCallback(() => {
    return twitchIpc
      .getStatus()
      .then((s) => {
        if (!mountedRef.current) return;
        setTwitchStatus(s);
        setTwitchError(null);
      })
      .catch((err: unknown) => {
        if (!mountedRef.current) return;
        setTwitchError(isIpcError(err) ? err : { code: 'IPC_ERROR', message: '' });
      });
  }, []);

  const loadObs = useCallback(() => {
    return overlayIpc
      .getStatus()
      .then((s) => {
        if (!mountedRef.current) return;
        setObsStatus(s);
        setObsError(null);
      })
      .catch((err: unknown) => {
        if (!mountedRef.current) return;
        setObsError(isIpcError(err) ? err : { code: 'IPC_ERROR', message: '' });
      });
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    void loadBalances();
    void loadTwitch();
    void loadObs();
    const id = setInterval(() => {
      void loadBalances();
      void loadTwitch();
      void loadObs();
    }, 5000);
    return () => {
      mountedRef.current = false;
      clearInterval(id);
    };
  }, [loadBalances, loadTwitch, loadObs]);

  const twitchLink = summarizeTwitchLink(twitchStatus, twitchError);
  const obsLink = summarizeObsLink(obsStatus, obsError);
  const commsBadgeStatus: SuitStatusKind =
    twitchLink.badge === 'error' || obsLink.badge === 'error'
      ? 'error'
      : twitchLink.badge === 'online' || obsLink.badge === 'online'
        ? 'online'
        : 'standby';
  const commsBadgeText =
    commsBadgeStatus === 'online'
      ? t('home.liveSync')
      : commsBadgeStatus === 'error'
        ? t('home.dataUnavailable')
        : t('home.standby');

  return (
    <div className="suit-grid">
      <SuitPanel
        title={t('home.links')}
        code="COMMS-01"
        tone={commsBadgeStatus === 'error' ? 'crimson' : 'cyan'}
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
              status={commsBadgeStatus}
              showLed
              pulse={commsBadgeStatus === 'online' || commsBadgeStatus === 'standby'}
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
            stateLabel={t(obsLink.stateKey)}
            hint={obsLink.hintParams ? t(obsLink.hintKey, obsLink.hintParams) : t(obsLink.hintKey)}
            led={obsLink.led}
            pulse={obsLink.led === 'online' || obsLink.led === 'standby'}
            icon={MonitorPlay}
            action={
              onOpenObs ? (
                <SuitButton onClick={onOpenObs}>
                  <MonitorPlay size={13} aria-hidden />
                  {t('home.manageObs')}
                </SuitButton>
              ) : undefined
            }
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

      <SuitPanel
        title={t('home.deck.title')}
        code="ARCADE-02"
        tone={twitchStatus?.live ? 'emerald' : 'cyan'}
        className="suit-span-2"
      >
        <ArcadeDeckPanel streamLive={Boolean(twitchStatus?.live)} onLaunch={onOpenArcade} />
      </SuitPanel>

      <SuitPanel
        title={t('home.giveaway')}
        code="GWAY-03"
        tone="amber"
        className="suit-span-2"
        actions={
          onOpenGiveaway ? (
            <SuitButton onClick={onOpenGiveaway}>
              <Gift size={13} aria-hidden />
              {t('giveawayHub.openHub')}
            </SuitButton>
          ) : undefined
        }
      >
        <GiveawayConsole />
      </SuitPanel>

      <SuitPanel title={t('home.viewers')} code="FLEET-04" tone="violet" className="suit-span-2">
        <ViewerControlPanel onBalancesChanged={() => void loadBalances()} />
      </SuitPanel>

      <SuitPanel title={t('home.directory')} code="FLEET-05" tone="violet" className="suit-span-2">
        <ViewerDirectoryPanel />
      </SuitPanel>
    </div>
  );
}

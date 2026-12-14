import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  AlertTriangle,
  Coins,
  Gift,
  MonitorPlay,
  RadioTower,
  RotateCcw,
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
} from '@quantum-race/suit-ui';
import { ViewerControlPanel } from '../components/ViewerControlPanel';
import { economyIpc, isIpcError, type GlobalBalances, type IpcError } from '../ipc';

function LinkCard({
  name,
  hint,
  icon: Icon,
}: {
  name: string;
  hint: string;
  icon: typeof RadioTower;
}) {
  const { t } = useTranslation();
  return (
    <div className="suit-link">
      <div className="suit-link-icon" aria-hidden>
        <Icon size={18} aria-hidden />
      </div>
      <div className="suit-link-body">
        <div className="suit-link-top">
          <p className="suit-title suit-link-name">{name}</p>
          <StatusLed status="offline" />
        </div>
        <p className="suit-link-state">{t('home.notConnected')}</p>
        <p className="suit-hint">{hint}</p>
      </div>
    </div>
  );
}

export function Home() {
  const { t, i18n } = useTranslation();
  const [totals, setTotals] = useState<GlobalBalances | null>(null);
  const [balanceError, setBalanceError] = useState<IpcError | null>(null);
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

  useEffect(() => {
    void loadBalances();
    const id = setInterval(() => void loadBalances(), 5000);
    return () => {
      clearInterval(id);
    };
  }, [loadBalances]);

  return (
    <div className="suit-grid">
      <SuitPanel
        title={t('home.links')}
        code="COMMS-01"
        actions={<StatusBadge status="standby">{t('home.standby')}</StatusBadge>}
      >
        <div className="suit-links">
          <LinkCard name={t('home.twitch')} hint={t('home.pendingTwitch')} icon={RadioTower} />
          <LinkCard name={t('home.obs')} hint={t('home.pendingObs')} icon={MonitorPlay} />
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

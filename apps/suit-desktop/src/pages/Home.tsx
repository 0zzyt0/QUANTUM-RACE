import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Coins, Gift, MonitorPlay, RadioTower, Ticket, Users } from 'lucide-react';
import {
  EmptyState,
  StatusBadge,
  StatusLed,
  SuitPanel,
  TelemetryStat,
  type SuitLocale,
} from '@quantum-race/suit-ui';
import { economyIpc, type GlobalBalances } from '../ipc';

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
  const locale: SuitLocale = i18n.language === 'en' ? 'en' : 'es';

  useEffect(() => {
    let alive = true;
    const load = () =>
      economyIpc
        .getGlobalBalances()
        .then((b) => alive && setTotals(b))
        .catch(() => undefined);
    void load();
    const id = setInterval(load, 5000);
    return () => {
      alive = false;
      clearInterval(id);
    };
  }, []);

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
        tone="cyan"
        actions={
          <StatusBadge status="online" showLed pulse>
            {t('home.liveSync')}
          </StatusBadge>
        }
      >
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
        <EmptyState
          icon={Users}
          title={t('home.viewersTitle')}
          description={t('home.viewersPending')}
        />
      </SuitPanel>
    </div>
  );
}

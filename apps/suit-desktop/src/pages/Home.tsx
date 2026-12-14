import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { MonitorPlay, RadioTower, Ticket, Coins, Users } from 'lucide-react';
import { Panel } from '../components/Panel';
import { economyIpc, type GlobalBalances } from '../ipc';

const fmt = new Intl.NumberFormat('es-ES');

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
      <Icon size={20} aria-hidden />
      <div>
        <p className="qr-title suit-link-name">{name}</p>
        <p className="suit-link-state">
          <span className="suit-dot is-off" aria-hidden /> {t('home.notConnected')}
        </p>
        <p className="suit-hint">{hint}</p>
      </div>
    </div>
  );
}

function Stat({
  label,
  value,
  icon: Icon,
  accent,
}: {
  label: string;
  value: number | null;
  icon: typeof Coins;
  accent: string;
}) {
  return (
    <div className="suit-stat" style={{ ['--accent' as string]: accent }}>
      <Icon size={18} aria-hidden />
      <p className="suit-stat-label">{label}</p>
      <p className="qr-num suit-stat-value">{value === null ? '—' : fmt.format(value)}</p>
    </div>
  );
}

export function Home() {
  const { t } = useTranslation();
  const [totals, setTotals] = useState<GlobalBalances | null>(null);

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
      <Panel title={t('home.links')}>
        <div className="suit-links">
          <LinkCard name={t('home.twitch')} hint={t('home.pendingTwitch')} icon={RadioTower} />
          <LinkCard name={t('home.obs')} hint={t('home.pendingObs')} icon={MonitorPlay} />
        </div>
      </Panel>
      <Panel title={t('home.economy')}>
        <div className="suit-stats">
          <Stat
            label={t('home.qc')}
            value={totals?.qc ?? null}
            icon={Coins}
            accent="var(--color-cyan)"
          />
          <Stat
            label={t('home.tickets')}
            value={totals?.tickets ?? null}
            icon={Ticket}
            accent="var(--color-warn)"
          />
          <Stat
            label={t('home.wallets')}
            value={totals?.wallets ?? null}
            icon={Users}
            accent="var(--color-violet)"
          />
        </div>
      </Panel>
      <Panel title={t('home.giveaway')}>
        <p className="suit-empty">{t('home.noGiveaway')}</p>
      </Panel>
      <Panel title={t('home.viewers')} className="suit-span-2">
        <p className="suit-empty">{t('home.viewersPending')}</p>
      </Panel>
    </div>
  );
}

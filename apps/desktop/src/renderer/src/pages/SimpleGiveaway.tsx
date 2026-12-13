/**
 * QR-043: «Sorteo mensual» — the streamer's giveaway page.
 *
 * Three actions: Abrir sorteo (wizard) → Cerrar participaciones → LANZAR SORTEO.
 * The technical steps (commitment, list freezing, chat publication) run inside
 * the app. Owner decision 2026-12-08: no «Transparencia y verificación»
 * section; prize delivery sits under the podium and a cancel button appears
 * only when something failed.
 *
 * QR-049 (owner 2026-12-08): Quantum Points and the ticket manager are tabs of
 * this section, next to the giveaway, calendar and history.
 */
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Atom, CalendarDays, History as HistoryIcon, Sparkles, Ticket, Trophy } from 'lucide-react';
import type { BannerTemplate } from '@quantum-race/shared';
import { Panel } from '../components/Panel';
import { TabBar, useSectionTab, type TabDef } from '../components/TabBar';
import { useUi } from '../lib/store';
import { QuantumPoints } from './QuantumPoints';
import { Tickets } from './Tickets';
import { useApi } from '../lib/useApi';
import type { SimpleGiveawayDto } from '../../../shared/ipc';
import { Wizard } from './giveaway/Wizard';
import { Dashboard } from './giveaway/Dashboard';
import { Roster } from './giveaway/Roster';
import { WalletParticipation } from './giveaway/WalletParticipation';
import { WalletRecovery } from './giveaway/WalletRecovery';
import { WalletRedemption } from './giveaway/WalletRedemption';
import { CalendarView } from './giveaway/CalendarView';
import { History } from './giveaway/History';
import { FailurePanel } from './giveaway/FailurePanel';

const KEYS = ['giveaway', 'quantumPoints', 'tickets', 'calendar', 'history'] as const;
type Tab = (typeof KEYS)[number];

export function SimpleGiveaway() {
  const { t } = useTranslation();
  const { data: dto, reload } = useApi<SimpleGiveawayDto>('giveaway.simple', {}, { pollMs: 2_000 });
  const tab = useSectionTab<Tab>('giveaway', KEYS);
  const setSectionTab = useUi((s) => s.setTab);
  const setTab = (k: Tab) => setSectionTab('giveaway', k);
  const [creating, setCreating] = useState(false);
  const [seed, setSeed] = useState<{ n: number; tpl: BannerTemplate } | null>(null);
  const phase = dto?.phase ?? null;

  if (!dto) return <p className="text-ink-faint">{t('app.loading')}</p>;
  const running = phase !== null && phase !== 'cancelled' && phase !== 'drawn';
  const needsWallet = dto.mode === 'production' && !dto.walletEnabled;
  const canCreate = !needsWallet && !running && !dto.otherActive;
  const showWizard = canCreate && (creating || phase === null);

  const tabs: Array<TabDef<Tab>> = [
    { key: 'giveaway', label: t('gw.tabs.giveaway'), icon: Trophy },
    { key: 'quantumPoints', label: t('gw.tabs.quantumPoints'), icon: Atom },
    { key: 'tickets', label: t('gw.tabs.tickets'), icon: Ticket },
    { key: 'calendar', label: t('gw.tabs.calendar'), icon: CalendarDays },
    { key: 'history', label: t('gw.tabs.history'), icon: HistoryIcon },
  ];

  return (
    <div className="mx-auto grid max-w-6xl gap-5">
      <TabBar route="giveaway" tabs={tabs} active={tab}>
        {canCreate && !showWizard && (
          <button
            type="button"
            className="qr-btn qr-btn-violet ml-auto"
            onClick={() => {
              setTab('giveaway');
              setCreating(true);
            }}
          >
            <Sparkles size={15} /> {t('gw.openGiveaway')}
          </button>
        )}
      </TabBar>

      {dto.mode === 'demo' && (
        <p className="rounded border border-violet/40 bg-violet/10 px-3 py-2 text-[12.5px] text-ink-dim">
          {t('gw.demoBanner')}
        </p>
      )}

      {tab === 'giveaway' && dto.mode === 'production' && (
        <aside
          role="status"
          className="rounded border border-warn/40 bg-warn/10 px-4 py-3 text-[13px]"
        >
          <strong className="text-warn">
            {t(
              needsWallet
                ? 'gw.launchCheck.walletTitle'
                : dto.readiness.approvalRequired
                  ? 'gw.launchCheck.title'
                  : 'gw.launchCheck.enabled',
            )}
          </strong>
          <p className="mt-1 text-ink">
            {t(
              needsWallet
                ? 'gw.launchCheck.wallet'
                : dto.readiness.approvalRequired
                  ? 'gw.launchCheck.approval'
                  : 'gw.launchCheck.production',
            )}
          </p>
        </aside>
      )}

      {tab === 'quantumPoints' && <QuantumPoints />}
      {tab === 'tickets' && (
        <>
          <Tickets key={dto.mode + ':' + dto.seasonId} giveaway={dto} />
          {dto.walletEnabled && <WalletRedemption key={dto.mode} mode={dto.mode} />}
          {dto.mode === 'demo' && <WalletRecovery />}
        </>
      )}
      {tab === 'calendar' && <CalendarView timezone={dto.timezone} />}
      {tab === 'history' && (
        <History
          onReuse={(tpl) => {
            setSeed((s) => ({ n: (s?.n ?? 0) + 1, tpl }));
            setCreating(true);
            setTab('giveaway');
          }}
        />
      )}

      {tab === 'giveaway' && (
        <>
          {dto.otherActive && (
            <Panel title={t('gw.otherTitle')}>
              <p className="text-[13px] text-ink-dim">
                {t('gw.otherHelp', { name: dto.otherActive.name })}
              </p>
            </Panel>
          )}
          {showWizard && (
            <Wizard
              key={dto.mode + ':' + (seed?.n ?? 0)}
              dto={dto}
              seedTemplate={seed?.tpl ?? null}
              onDone={() => {
                setCreating(false);
                setSeed(null);
                void reload();
              }}
              onCancel={phase !== null ? () => setCreating(false) : undefined}
            />
          )}
          {!showWizard && dto.seasonId !== null && (
            <FailurePanel
              key={'failure:' + dto.mode + ':' + dto.seasonId + ':' + dto.opensAt}
              seasonId={dto.seasonId}
            />
          )}
          {!showWizard && dto.seasonId !== null && (
            <Dashboard key={dto.mode + ':' + dto.seasonId + ':' + dto.opensAt} dto={dto} />
          )}
          {!showWizard && dto.walletEnabled && dto.seasonId !== null && phase !== 'scheduled' && (
            <WalletParticipation
              mode={dto.mode}
              key={dto.mode + ':' + dto.seasonId}
              seasonId={dto.seasonId}
            />
          )}
          {!showWizard && dto.seasonId !== null && phase !== 'scheduled' && (
            <Roster seasonId={dto.seasonId} />
          )}
        </>
      )}
    </div>
  );
}

/**
 * QR-043: «Sorteo mensual» — the streamer's giveaway page.
 *
 * Three actions: Abrir sorteo (wizard) → Cerrar participaciones → LANZAR SORTEO.
 * The technical steps (commitment, list freezing, chat publication) run inside
 * the app. Owner decision 2026-12-08: no «Transparencia y verificación»
 * section; prize delivery sits under the podium and a cancel button appears
 * only when something failed.
 */
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { CalendarDays, History as HistoryIcon, Sparkles, Trophy } from 'lucide-react';
import type { BannerTemplate } from '@quantum-race/shared';
import { Panel } from '../components/Panel';
import { useApi } from '../lib/useApi';
import type { SimpleGiveawayDto } from '../../../shared/ipc';
import { Wizard } from './giveaway/Wizard';
import { Dashboard } from './giveaway/Dashboard';
import { Roster } from './giveaway/Roster';
import { CalendarView } from './giveaway/CalendarView';
import { History } from './giveaway/History';
import { FailurePanel } from './giveaway/FailurePanel';

type Tab = 'giveaway' | 'calendar' | 'history';

export function SimpleGiveaway() {
  const { t } = useTranslation();
  const { data: dto, reload } = useApi<SimpleGiveawayDto>('giveaway.simple', {}, { pollMs: 2_000 });
  const [tab, setTab] = useState<Tab>('giveaway');
  const [creating, setCreating] = useState(false);
  const [seed, setSeed] = useState<{ n: number; tpl: BannerTemplate } | null>(null);
  const phase = dto?.phase ?? null;

  if (!dto) return <p className="text-ink-faint">{t('app.loading')}</p>;
  const running = phase !== null && phase !== 'cancelled' && phase !== 'drawn';
  const canCreate = !running && !dto.otherActive;
  const showWizard = canCreate && (creating || phase === null);

  const tabs: Array<[Tab, typeof Trophy, string]> = [
    ['giveaway', Trophy, t('gw.tabs.giveaway')],
    ['calendar', CalendarDays, t('gw.tabs.calendar')],
    ['history', HistoryIcon, t('gw.tabs.history')],
  ];

  return (
    <div className="mx-auto grid max-w-6xl gap-5">
      <div className="flex flex-wrap items-center gap-2">
        {tabs.map(([k, Icon, label]) => (
          <button
            key={k}
            type="button"
            onClick={() => setTab(k)}
            className={`flex items-center gap-2 rounded border px-3 py-1.5 text-[13px] ${tab === k ? 'border-cyan/60 bg-cyan/10 text-cyan' : 'border-cyan/15 text-ink-dim hover:text-ink'}`}
          >
            <Icon size={15} /> {label}
          </button>
        ))}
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
      </div>

      {dto.mode === 'demo' && (
        <p className="rounded border border-violet/40 bg-violet/10 px-3 py-2 text-[12.5px] text-ink-dim">
          {t('gw.demoBanner')}
        </p>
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
              key={seed?.n ?? 0}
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
          {!showWizard && dto.seasonId !== null && <FailurePanel seasonId={dto.seasonId} />}
          {!showWizard && dto.seasonId !== null && <Dashboard dto={dto} />}
          {!showWizard && dto.seasonId !== null && phase !== 'scheduled' && (
            <Roster seasonId={dto.seasonId} />
          )}
        </>
      )}
    </div>
  );
}

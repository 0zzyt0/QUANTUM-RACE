import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  CheckCircle2,
  AlertTriangle,
  CircleDashed,
  Trophy,
  ArrowUp,
  ArrowDown,
} from 'lucide-react';
import type { ReactNode } from 'react';
import {
  DASHBOARD_WIDGETS,
  normalizeDashboardLayout,
  moveDashboardWidget,
  type DashboardWidget,
} from '../lib/dashboardLayout';
import { Panel, Stat, Empty } from '../components/Panel';
import { DailyBarChart } from '../components/DailyBarChart';
import { DemoPanel } from '../components/DemoPanel';
import { EarningControls } from '../components/EarningControls';
import { ActiveBanner } from './giveaway/ActiveBanner';
import { useApi } from '../lib/useApi';
import { countdown, dateTime, num, pct, TIMEZONE } from '../lib/format';
import type { EconomyConfig } from '@quantum-race/shared/config';
import type { DashboardDto, OverlayInfoDto, TwitchInfoDto } from '../../../shared/ipc';

function useNow(intervalMs = 30_000) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(id);
  }, [intervalMs]);
  return now;
}

type HealthState = 'ok' | 'bad' | 'idle';

function HealthRow({ label, state, text }: { label: string; state: HealthState; text: string }) {
  const Icon = state === 'ok' ? CheckCircle2 : state === 'bad' ? AlertTriangle : CircleDashed;
  const color = state === 'ok' ? 'text-ok' : state === 'bad' ? 'text-crit' : 'text-ink-faint';
  return (
    <li className="flex items-center gap-3 py-1.5 text-[13px]">
      <Icon size={16} className={color} />
      <span className="text-ink-dim">{label}</span>
      <span className={`ml-auto ${color}`}>{text}</span>
    </li>
  );
}

export function CommandCenter() {
  const { t } = useTranslation();
  // Live dashboard: refresh every 10 s.
  const { data: twitchInfo } = useApi<TwitchInfoDto>('twitch.info', {}, { pollMs: 5000 });
  const { data: overlayInfo } = useApi<OverlayInfoDto>('overlay.info', {}, { pollMs: 10_000 });
  const { data } = useApi<DashboardDto>('dashboard.get', {}, { pollMs: 10_000 });
  const { data: cfg } = useApi<EconomyConfig>('config.get');
  const unified = cfg?.tickets.unifiedQp === true;
  const now = useNow();
  const [layout, setLayout] = useState<DashboardWidget[]>(() => {
    try {
      return normalizeDashboardLayout(
        JSON.parse(localStorage.getItem('qr.dashboard.order') ?? 'null'),
      );
    } catch {
      return [...DASHBOARD_WIDGETS];
    }
  });
  const [editing, setEditing] = useState(false);
  const saveLayout = (next: DashboardWidget[]) => {
    setLayout(next);
    try {
      localStorage.setItem('qr.dashboard.order', JSON.stringify(next));
    } catch {
      /* presentation remains usable if local storage is unavailable */
    }
  };

  if (!data) return <p className="text-ink-faint">{t('app.loading')}</p>;
  const cd = data.season ? countdown(data.season.drawAt - now) : null;

  const widgets: Record<DashboardWidget, ReactNode> = {
    statsSummary: (
      <div className={`col-span-12 grid gap-5 ${unified ? 'grid-cols-3' : 'grid-cols-4'}`}>
        <Stat
          label={t('dashboard.participants')}
          value={num(data.viewers)}
          hint={
            t('dashboard.subscribers') +
            `: ${num(data.subscribers.tier1 + data.subscribers.tier2 + data.subscribers.tier3)}`
          }
        />
        <Stat
          label={t('dashboard.seasonTickets')}
          value={num(data.seasonTickets)}
          hint={t('dashboard.seasonParticipants', { count: data.seasonParticipants })}
          accent="violet"
        />
        <Stat
          label={unified ? 'QP' : t('dashboard.giveawayQp')}
          value={num(data.qp.giveawayDistributed + (unified ? data.qp.loyaltyDistributed : 0))}
          accent="ok"
        />
        {!unified && (
          <Stat
            label={t('dashboard.loyaltyQp')}
            value={num(data.qp.loyaltyDistributed)}
            accent="warn"
          />
        )}
      </div>
    ),
    banner: <ActiveBanner className="col-span-8" />,
    prize: (
      <Panel className="col-span-4" title={t('dashboard.prize')}>
        <div className="flex items-start gap-3">
          <Trophy className="mt-0.5 shrink-0 text-warn" size={22} />
          <p className="text-[15px] font-semibold">
            {data.season?.prizeSummary ?? t('dashboard.noPrize')}
          </p>
        </div>
        {data.season && cd && (
          <div className="mt-5">
            <div className="text-[11px] uppercase tracking-[0.14em] text-ink-dim">
              {t('dashboard.drawIn')}
            </div>
            <div className="qr-num qr-glow mt-1 text-[30px] font-semibold text-cyan">
              {String(cd.d).padStart(2, '0')}d {String(cd.h).padStart(2, '0')}h{' '}
              {String(cd.m).padStart(2, '0')}m
            </div>
            <div className="mt-2 text-[12px] text-ink-faint">
              {t('dashboard.entriesClose')}: {dateTime(data.season.closesAt)}
            </div>
          </div>
        )}
        <div className="mt-5 grid grid-cols-3 gap-2">
          {(['tier1', 'tier2', 'tier3'] as const).map((tier, i) => (
            <div
              key={tier}
              className="rounded-lg border border-violet/25 bg-violet/8 px-3 py-2 text-center"
            >
              <div className="text-[10.5px] text-ink-dim">
                {t('dashboard.tierShort', { n: i + 1 })}
              </div>
              <div className="qr-num text-[18px] font-semibold">{num(data.subscribers[tier])}</div>
            </div>
          ))}
        </div>
      </Panel>
    ),
    charts: (
      <Panel
        className="col-span-12"
        title={t('dashboard.stats')}
        subtitle={t('dashboard.chartSubtitle', { tz: TIMEZONE })}
      >
        <div className="grid gap-5 lg:grid-cols-2">
          <div>
            <div className="mb-2 text-[12px] text-ink-dim">
              {unified ? 'QP' : t('dashboard.chartTitle')}
            </div>
            <DailyBarChart data={data.dailyGiveawayQp} />
          </div>
          <div>
            <div className="mb-2 text-[12px] text-ink-dim">{t('dashboard.ticketsChart')}</div>
            <DailyBarChart
              data={data.dailyTickets.map((d) => ({ day: d.day, qp: d.tickets }))}
              unit={t('dashboard.ticketsUnit')}
              label={t('dashboard.ticketsChart')}
            />
            <p className="mt-1 text-[11px] text-ink-faint">
              {t('dashboard.ticketsChartNote', { tz: TIMEZONE })}
            </p>
          </div>
        </div>
      </Panel>
    ),
    topPilots: (
      <Panel className="col-span-5" title={t('dashboard.topPilots')}>
        {data.topPilots.length === 0 ? (
          <Empty>{t('dashboard.empty')}</Empty>
        ) : (
          <ol className="space-y-1.5">
            {data.topPilots.map((p, i) => (
              <li key={p.login} className="flex items-center gap-3 text-[13.5px]">
                <span className="qr-num w-5 text-ink-faint">{i + 1}</span>
                <span className="truncate font-medium">{p.displayName}</span>
                <span className="qr-num ml-auto text-ink-dim">{num(p.tickets)}</span>
                <span className="qr-num w-20 text-right text-cyan">
                  {t('dashboard.probability', { p: pct(p.probability) })}
                </span>
              </li>
            ))}
          </ol>
        )}
      </Panel>
    ),
    health: (
      <Panel className="col-span-4" title={t('dashboard.health')}>
        <ul>
          <HealthRow
            label={t('dashboard.healthDb')}
            state={data.health.database === 'ok' ? 'ok' : 'bad'}
            text={t(`dashboard.${data.health.database}`)}
          />
          <HealthRow
            label={t('dashboard.healthAudit')}
            state={data.health.auditChain === 'ok' ? 'ok' : 'bad'}
            text={data.health.auditChain === 'ok' ? t('dashboard.ok') : t('dashboard.broken')}
          />
          <HealthRow
            label={t('dashboard.healthLedger')}
            state={data.health.ledgerMismatches === 0 ? 'ok' : 'bad'}
            text={
              data.health.ledgerMismatches === 0
                ? t('dashboard.ok')
                : t('dashboard.mismatches', { count: data.health.ledgerMismatches })
            }
          />
          <HealthRow
            label={t('dashboard.healthTwitch')}
            state={
              twitchInfo?.events.state === 'connected'
                ? 'ok'
                : twitchInfo?.events.state === 'error'
                  ? 'bad'
                  : 'idle'
            }
            text={t(`status.twitch.events.${twitchInfo?.events.state ?? 'off'}`)}
          />
          <HealthRow
            label={t('dashboard.healthPresence')}
            state={
              twitchInfo?.events.presence.state === 'counting'
                ? 'ok'
                : twitchInfo?.events.presence.state === 'error'
                  ? 'bad'
                  : 'idle'
            }
            text={t(`dashboard.presence.${twitchInfo?.events.presence.state ?? 'off'}`, {
              n: twitchInfo?.events.presence.viewers ?? 0,
            })}
          />
          <HealthRow
            label={t('dashboard.healthOverlay')}
            state={overlayInfo?.running ? 'ok' : overlayInfo?.error ? 'bad' : 'idle'}
            text={
              overlayInfo?.running
                ? t('overlays.running', { url: overlayInfo.baseUrl })
                : t('overlays.stopped')
            }
          />
        </ul>
      </Panel>
    ),
    demo: (
      <div className="col-span-3">
        <DemoPanel blocked={data.legacySimulationBlocked} />
      </div>
    ),
    latestSubs: (
      <Panel className="col-span-4" title={t('dashboard.latestSubs')}>
        {data.latestSubs.length === 0 ? (
          <Empty>{t('dashboard.empty')}</Empty>
        ) : (
          <ul className="space-y-1.5 text-[13px]">
            {data.latestSubs.map((s, i) => (
              <li key={i} className="flex gap-3">
                <span className="truncate">{s.displayName}</span>
                <span className="ml-auto text-violet">{t(`viewers.category.${s.tier}`)}</span>
                <span className="w-24 text-right text-ink-faint">{dateTime(s.at)}</span>
              </li>
            ))}
          </ul>
        )}
      </Panel>
    ),
    latestGifts: (
      <Panel className="col-span-4" title={t('dashboard.latestGifts')}>
        {data.latestGifts.length === 0 ? (
          <Empty>{t('dashboard.empty')}</Empty>
        ) : (
          <ul className="space-y-1.5 text-[13px]">
            {data.latestGifts.map((g, i) => (
              <li key={i} className="flex gap-3">
                <span className="truncate">{g.displayName ?? t('dashboard.anonymous')}</span>
                <span className="qr-num ml-auto text-warn">
                  {t('dashboard.giftedSubs', { count: g.quantity })}
                </span>
                <span className="w-24 text-right text-ink-faint">{dateTime(g.at)}</span>
              </li>
            ))}
          </ul>
        )}
      </Panel>
    ),
    latestQuiz: (
      <Panel className="col-span-4" title={t('dashboard.latestQuiz')}>
        {data.latestQuiz.length === 0 ? (
          <Empty>{t('dashboard.empty')}</Empty>
        ) : (
          <ul className="space-y-1.5 text-[13px]">
            {data.latestQuiz.map((q, i) => (
              <li key={i} className="flex gap-3">
                <span className="truncate">{q.displayName}</span>
                <span className="ml-auto text-ok">
                  {t('dashboard.quizPlace', { position: q.position, tickets: q.tickets })}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Panel>
    ),
  };
  return (
    <div className="grid grid-cols-12 gap-5">
      <EarningControls />
      <div className="col-span-12 flex flex-wrap items-center justify-end gap-2">
        <button type="button" className="qr-btn" onClick={() => setEditing(!editing)}>
          {t(editing ? 'dashboard.finishLayout' : 'dashboard.editLayout')}
        </button>
        {editing && (
          <button
            type="button"
            className="qr-btn"
            onClick={() => saveLayout([...DASHBOARD_WIDGETS])}
          >
            {t('dashboard.resetLayout')}
          </button>
        )}
      </div>
      {layout.map((id, index) => (
        <div key={id} className="contents">
          {editing && (
            <div className="col-span-12 flex items-center gap-2 rounded border border-cyan/20 p-2">
              <span className="mr-auto text-[12px] text-ink-dim">
                {t(`dashboard.widgets.${id}`)}
              </span>
              <button
                type="button"
                className="qr-btn"
                aria-label={t('dashboard.moveUp', { widget: t(`dashboard.widgets.${id}`) })}
                disabled={index === 0}
                onClick={() => saveLayout(moveDashboardWidget(layout, id, -1))}
              >
                <ArrowUp size={14} />
              </button>
              <button
                type="button"
                className="qr-btn"
                aria-label={t('dashboard.moveDown', { widget: t(`dashboard.widgets.${id}`) })}
                disabled={index === layout.length - 1}
                onClick={() => saveLayout(moveDashboardWidget(layout, id, 1))}
              >
                <ArrowDown size={14} />
              </button>
            </div>
          )}
          {widgets[id]}
        </div>
      ))}
    </div>
  );
}

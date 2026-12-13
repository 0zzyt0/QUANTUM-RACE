import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { CalendarPlus, Lock, PlayCircle, XCircle } from 'lucide-react';
import { Panel, Empty } from '../components/Panel';
import { useAction, useApi } from '../lib/useApi';
import { dateTime, num, pct } from '../lib/format';
import type { SimpleGiveawayDto, StandingsDto } from '../../../shared/ipc';
import type { EconomyConfig } from '@quantum-race/shared/config';

export function Tickets({ giveaway }: { giveaway: SimpleGiveawayDto }) {
  const { t } = useTranslation();
  const act = useAction();
  const { data } = useApi<StandingsDto>('tickets.standings', {}, { pollMs: 3000 });
  const { data: cfg } = useApi<EconomyConfig>('config.get');
  const { data: wallet } = useApi<{ active: boolean }>('wallet.status');
  const [prize, setPrize] = useState('');
  const [cancelReason, setCancelReason] = useState('');
  if (!data || data.mode !== giveaway.mode) return null;
  const s = data.season;
  const walletDraw = giveaway.walletEnabled && giveaway.seasonId === s?.id;
  const showLock = !walletDraw || (giveaway.cutoffAt !== null && giveaway.now >= giveaway.cutoffAt);

  return (
    <div className="grid grid-cols-12 gap-5">
      <Panel className="col-span-4" title={t('tickets.season')}>
        {cfg && (
          <div className="mb-4 rounded-lg border border-cyan/20 bg-cyan/5 px-4 py-3">
            <div className="qr-num text-[15px] text-cyan">
              {t(cfg.tickets.unifiedQp ? 'tickets.unifiedRate' : 'tickets.rate', {
                qp: num(cfg.tickets.giveawayQpPerTicket),
              })}
            </div>
            <div className="mt-1 text-[12px] text-ink-dim">
              {giveaway.walletEnabled
                ? t('banner.walletHowTo', giveaway.entryCommands)
                : t('tickets.command')}
            </div>
          </div>
        )}
        {!s || s.state === 'CANCELLED' ? (
          <div className="space-y-3">
            <p className="text-[13px] text-ink-dim">
              {t(data.mode === 'production' ? 'tickets.noGiveaway' : 'tickets.noSeason')}
            </p>
            {data.mode === 'production' && wallet && !wallet.active && (
              <p>{t('gw.launchCheck.wallet')}</p>
            )}
            {data.mode === 'demo' && wallet && !wallet.active && (
              <>
                {' '}
                <input
                  className="qr-input"
                  placeholder={t('tickets.prizePlaceholder')}
                  value={prize}
                  maxLength={500}
                  onChange={(e) => setPrize(e.target.value)}
                />
                <button
                  type="button"
                  className="qr-btn"
                  onClick={() =>
                    act('season.createMonthly', {
                      mode: data.mode,
                      ...(prize ? { prizeSummary: prize } : {}),
                    })
                  }
                >
                  <CalendarPlus size={16} /> {t('tickets.createMonthly')}
                </button>
              </>
            )}
          </div>
        ) : (
          <div className="space-y-2 text-[13px]">
            <div className="qr-title text-[16px] font-bold">{s.name}</div>
            <div>
              <span className="text-ink-dim">{t('tickets.state')}: </span>
              <span className={s.state === 'OPEN' ? 'text-ok' : 'text-warn'}>
                {t(`tickets.states.${s.state}`)}
              </span>
            </div>
            <div className="text-ink-dim">
              {t('tickets.window', { from: dateTime(s.opensAt), to: dateTime(s.closesAt) })}
            </div>
            <div className="text-ink-dim">{t('tickets.draw', { at: dateTime(s.drawAt) })}</div>
            {s.prizeSummary && <div className="text-warn">{s.prizeSummary}</div>}
            <div className="flex flex-wrap gap-2 pt-3">
              {data.mode === 'demo' && data.canOpen && (
                <button
                  type="button"
                  className="qr-btn"
                  onClick={() =>
                    act('season.open', { mode: data.mode, opensAt: s.opensAt, seasonId: s.id })
                  }
                >
                  <PlayCircle size={16} /> {t('tickets.open')}
                </button>
              )}
              {s.state === 'OPEN' && showLock && (
                <button
                  type="button"
                  className="qr-btn qr-btn-violet"
                  // The main process shows a native confirmation dialog (QR-025).
                  onClick={() =>
                    act('season.lock', { mode: data.mode, opensAt: s.opensAt, seasonId: s.id })
                  }
                >
                  <Lock size={16} /> {t('tickets.lock')}
                </button>
              )}
            </div>
            {['DRAFT', 'OPEN', 'ENTRIES_LOCKED', 'DRAW_COMMITTED'].includes(s.state) && (
              <div className="flex gap-2 pt-2">
                <input
                  className="qr-input"
                  placeholder={t('tickets.cancelReasonPlaceholder')}
                  value={cancelReason}
                  maxLength={500}
                  onChange={(e) => setCancelReason(e.target.value)}
                />
                <button
                  type="button"
                  className="qr-btn qr-btn-danger shrink-0"
                  disabled={cancelReason.trim().length < 3}
                  onClick={async () => {
                    const r = await act('season.cancel', {
                      mode: data.mode,
                      opensAt: s.opensAt,
                      seasonId: s.id,
                      reason: cancelReason.trim(),
                    });
                    if (r) setCancelReason('');
                  }}
                >
                  <XCircle size={16} /> {t('tickets.cancel')}
                </button>
              </div>
            )}
          </div>
        )}
      </Panel>

      <Panel
        className="col-span-8"
        title={t('tickets.standings')}
        subtitle={
          s ? (s.state === 'OPEN' ? t('tickets.provisional') : t('tickets.final')) : undefined
        }
        action={
          data && (
            <span className="qr-num text-[13px] text-ink-dim">
              {t('tickets.total')}: <span className="text-cyan">{num(data.totalTickets)}</span>
            </span>
          )
        }
      >
        {!data || data.rows.length === 0 ? (
          <Empty>{t('dashboard.empty')}</Empty>
        ) : (
          <div className="max-h-[680px] overflow-y-auto">
            <table className="qr-table">
              <thead>
                <tr>
                  <th>{t('tickets.col.rank')}</th>
                  <th>{t('tickets.col.pilot')}</th>
                  <th className="text-right">{t('tickets.col.tickets')}</th>
                  <th className="w-[38%]">{t('tickets.col.probability')}</th>
                </tr>
              </thead>
              <tbody>
                {data.rows.map((r, i) => {
                  const share = data.totalTickets ? r.tickets / data.totalTickets : 0;
                  const top = data.rows[0]!.tickets / data.totalTickets;
                  return (
                    <tr key={r.userId}>
                      <td className="qr-num text-ink-faint">{i + 1}</td>
                      <td>
                        <span className="font-medium">{r.displayName}</span>
                        <span className="qr-num ml-2 text-[11px] text-ink-faint">@{r.login}</span>
                      </td>
                      <td className="qr-num text-right">{num(r.tickets)}</td>
                      <td>
                        <div className="flex items-center gap-3">
                          <div className="h-1.5 flex-1 rounded-full bg-ink/5">
                            <div
                              className="h-full rounded-full bg-cyan/80"
                              style={{ width: `${(share / top) * 100}%` }}
                            />
                          </div>
                          <span className="qr-num w-20 text-right text-cyan">
                            {pct(r.probability)} %
                          </span>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
    </div>
  );
}

/** QR-043: participant list — search, sort, pages, CSV/JSON export. */
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronLeft, ChevronRight, Download, Search, Users } from 'lucide-react';
import { Panel } from '../../components/Panel';
import { useAction, useApi } from '../../lib/useApi';
import { num, pct } from '../../lib/format';
import type { RosterDto } from '../../../../shared/ipc';

const PAGE = 50;

/** Integer-exact percentage with two decimals ("12.34"). */
function chance(n: number, total: string): string {
  const t = BigInt(total);
  if (t === 0n) return '0.00';
  const bp = (BigInt(n) * 10_000n) / t;
  return `${bp / 100n}.${String(bp % 100n).padStart(2, '0')}`;
}

export function Roster({ seasonId }: { seasonId: number }) {
  const { t } = useTranslation();
  const act = useAction();
  const { data } = useApi<RosterDto>('giveaway.roster', { seasonId }, { pollMs: 4_000 });
  const [q, setQ] = useState('');
  const [sort, setSort] = useState<'chance' | 'tickets' | 'name'>('chance');
  const [page, setPage] = useState(0);
  const rows = useMemo(() => {
    const all = data?.rows ?? [];
    const f = q.trim().toLowerCase();
    const list = f
      ? all.filter((r) => r.login.includes(f) || r.displayName.toLowerCase().includes(f))
      : [...all];
    if (sort === 'name') list.sort((a, b) => a.displayName.localeCompare(b.displayName));
    else if (sort === 'tickets')
      list.sort((a, b) => b.tickets - a.tickets || a.login.localeCompare(b.login));
    else list.sort((a, b) => b.drawTickets - a.drawTickets || a.login.localeCompare(b.login));
    return list;
  }, [data, q, sort]);
  const pages = Math.max(1, Math.ceil(rows.length / PAGE));
  const p = Math.min(page, pages - 1);
  const visible = rows.slice(p * PAGE, p * PAGE + PAGE);
  const capped = data?.cap !== null && data?.cap !== undefined;
  const total = data?.totalDrawTickets ?? '0';

  return (
    <Panel
      title={
        <span className="flex items-center gap-2">
          <Users size={14} /> {t('gw.roster.title')}
        </span>
      }
      subtitle={t(data?.frozen ? 'gw.roster.frozen' : 'gw.roster.live')}
      action={
        <div className="flex gap-1.5">
          {(['csv', 'json'] as const).map((format) => (
            <button
              key={format}
              type="button"
              className="qr-btn"
              title={t('gw.roster.exportHelp')}
              onClick={() => void act('giveaway.exportRoster', { seasonId, format })}
            >
              <Download size={14} /> {format.toUpperCase()}
            </button>
          ))}
        </div>
      }
    >
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <div className="relative min-w-[220px] flex-1">
          <Search size={14} className="absolute left-2.5 top-2.5 text-ink-faint" />
          <input
            className="qr-input pl-8"
            value={q}
            placeholder={t('gw.roster.search')}
            onChange={(e) => {
              setQ(e.target.value);
              setPage(0);
            }}
          />
        </div>
        <select
          className="qr-input w-auto"
          value={sort}
          onChange={(e) => setSort(e.target.value as typeof sort)}
        >
          <option value="chance">{t('gw.roster.sortChance')}</option>
          <option value="tickets">{t('gw.roster.sortTickets')}</option>
          <option value="name">{t('gw.roster.sortName')}</option>
        </select>
        <span className="text-[12.5px] text-ink-dim">
          {t('gw.roster.totals', { count: data?.participants ?? 0, tickets: num(Number(total)) })}
        </span>
      </div>
      <div className="overflow-auto">
        <table className="w-full text-[12.5px]">
          <thead className="text-left text-ink-faint">
            <tr>
              <th className="py-1.5">{t('gw.roster.colName')}</th>
              <th className="py-1.5 text-right">{t('gw.roster.colTickets')}</th>
              {capped && <th className="py-1.5 text-right">{t('gw.roster.colDraw')}</th>}
              <th className="py-1.5 pl-4">{t('gw.roster.colChance')}</th>
            </tr>
          </thead>
          <tbody>
            {visible.map((r) => {
              const c = chance(r.drawTickets, total);
              return (
                <tr key={r.login} className="border-t border-cyan/10">
                  <td className="py-1.5">
                    <span className="mr-2 inline-flex h-6 w-6 items-center justify-center rounded-full bg-cyan/15 text-[11px] font-semibold text-cyan">
                      {r.displayName.slice(0, 1).toUpperCase()}
                    </span>
                    <span className="text-ink">{r.displayName}</span>{' '}
                    <span className="text-ink-faint">@{r.login}</span>
                  </td>
                  <td className="qr-num py-1.5 text-right">{num(r.tickets)}</td>
                  {capped && <td className="qr-num py-1.5 text-right">{num(r.drawTickets)}</td>}
                  <td className="py-1.5 pl-4">
                    <div className="flex items-center gap-2">
                      <div className="h-1.5 w-28 overflow-hidden rounded bg-cyan/10">
                        <div
                          className="h-full bg-cyan"
                          style={{ width: `${Math.min(100, Number(c))}%` }}
                        />
                      </div>
                      <span className="qr-num text-ink-dim">{pct(c)} %</span>
                    </div>
                  </td>
                </tr>
              );
            })}
            {visible.length === 0 && (
              <tr>
                <td colSpan={4} className="py-4 text-center text-ink-faint">
                  {t('gw.roster.empty')}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      <div className="mt-2 flex items-center justify-between text-[11.5px] text-ink-faint">
        <span>{!data?.frozen && t('gw.roster.provisional')}</span>
        {pages > 1 && (
          <span className="flex items-center gap-2">
            <button
              type="button"
              className="qr-btn"
              disabled={p === 0}
              onClick={() => setPage(p - 1)}
            >
              <ChevronLeft size={14} />
            </button>
            {t('gw.roster.page', { page: p + 1, pages })}
            <button
              type="button"
              className="qr-btn"
              disabled={p >= pages - 1}
              onClick={() => setPage(p + 1)}
            >
              <ChevronRight size={14} />
            </button>
          </span>
        )}
      </div>
    </Panel>
  );
}

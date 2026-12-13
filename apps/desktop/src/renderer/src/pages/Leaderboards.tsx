/**
 * QR-054 — «Clasificaciones» (owner 2026-12-09): most tickets in the open
 * giveaway, most giveaway QP and loyalty QP, most QUIZ! wins and most Heads
 * or Tails rounds won. Read-only.
 */
import { useTranslation } from 'react-i18next';
import { Coins, HelpCircle, Medal, Ticket, Zap } from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import { Empty, Panel } from '../components/Panel';
import { useApi } from '../lib/useApi';
import { num } from '../lib/format';
import type { LeaderboardsDto } from '../../../shared/ipc';

const ICONS: Record<LeaderboardsDto['boards'][number]['key'], LucideIcon> = {
  tickets: Ticket,
  qp: Zap,
  giveawayQp: Zap,
  loyaltyQp: Medal,
  quiz: HelpCircle,
  coin: Coins,
};

const MEDAL = ['text-[#ffd166]', 'text-[#c9d6e3]', 'text-[#e0915a]'];

export function Leaderboards() {
  const { t } = useTranslation();
  const { data } = useApi<LeaderboardsDto>('leaderboards.get', { limit: 25 }, { pollMs: 5_000 });
  if (!data) return null;
  return (
    <div className="grid grid-cols-12 gap-5">
      <p className="col-span-12 text-[12.5px] text-ink-dim">{t('boards.note')}</p>
      {data.boards.map((b) => {
        const Icon = ICONS[b.key];
        return (
          <Panel
            key={b.key}
            className={
              b.key === 'tickets' ? 'col-span-12 xl:col-span-6' : 'col-span-6 xl:col-span-3'
            }
            title={
              <span className="inline-flex items-center gap-2">
                <Icon size={15} /> {t(`boards.title.${b.key}`)}
              </span>
            }
            subtitle={
              b.key === 'tickets'
                ? data.season
                  ? t('boards.season', { name: data.season })
                  : t('boards.noSeason')
                : t(`boards.hint.${b.key}`)
            }
          >
            {b.rows.length === 0 ? (
              <Empty>{t('boards.empty')}</Empty>
            ) : (
              <table className="qr-table">
                <tbody>
                  {b.rows.map((r, i) => (
                    <tr key={`${r.rank}-${r.name}-${i}`}>
                      <td
                        className={`qr-num w-10 font-semibold ${MEDAL[r.rank - 1] ?? 'text-ink-faint'}`}
                      >
                        {r.rank}
                      </td>
                      <td className="truncate">{r.name}</td>
                      <td className="qr-num text-right text-cyan">{num(r.value)}</td>
                      {b.key === 'tickets' && (
                        <td className="qr-num w-24 text-right text-ink-dim">
                          {((r.extra ?? 0) / 100).toFixed(2)} %
                        </td>
                      )}
                      {b.key === 'quiz' && (
                        <td className="w-28 text-right text-[12px] text-ink-dim">
                          {t('boards.podiums', { count: r.extra ?? 0 })}
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </Panel>
        );
      })}
    </div>
  );
}

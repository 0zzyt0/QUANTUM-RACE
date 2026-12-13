/** QR-043: giveaway history — results, reserves, prize status; reuse a design. */
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { FileDown, Palette, Trophy } from 'lucide-react';
import type { BannerTemplate } from '@quantum-race/shared';
import { Panel } from '../../components/Panel';
import { useAction, useApi } from '../../lib/useApi';
import { dateTime, num } from '../../lib/format';
import type { GiveawayHistoryDto, GiveawayStatusDto } from '../../../../shared/ipc';
import { PhaseBadge, useImage } from './common';

function Thumb({ id }: { id: string | null }) {
  const url = useImage(id);
  return url ? (
    <img
      src={url}
      alt=""
      className="h-16 w-28 shrink-0 rounded border border-cyan/20 object-cover"
    />
  ) : (
    <div className="flex h-16 w-28 shrink-0 items-center justify-center rounded border border-cyan/15 text-ink-faint">
      <Trophy size={20} />
    </div>
  );
}

/** Private details (contacts) of one giveaway, loaded when expanded. */
function Contacts({ seasonId }: { seasonId: number }) {
  const { t } = useTranslation();
  const { data } = useApi<GiveawayStatusDto>('giveaway.status', { seasonId });
  const contacts = data?.prize?.contacts ?? [];
  if (!data?.prize) return <p className="text-[12px] text-ink-faint">{t('gw.history.noClaim')}</p>;
  return (
    <ul className="grid gap-0.5 text-[12px] text-ink-dim">
      {contacts.length === 0 && <li>{t('gw.history.noContacts')}</li>}
      {contacts.map((c, i) => (
        <li key={i}>
          {dateTime(c.at)} · {t('gw.history.rank', { rank: c.rank })} ·{' '}
          {t(`giveaway.media.${c.medium}`, { defaultValue: c.medium })}
        </li>
      ))}
      <li>{t('gw.history.deadline', { at: dateTime(data.prize.deadlineAt) })}</li>
    </ul>
  );
}

export function History({ onReuse }: { onReuse: (t: BannerTemplate) => void }) {
  const { t } = useTranslation();
  const act = useAction();
  const { data } = useApi<GiveawayHistoryDto>('giveaway.history', {}, { pollMs: 15_000 });
  const [open, setOpen] = useState<number | null>(null);
  const rows = data?.rows ?? [];
  return (
    <Panel title={t('gw.history.title')} subtitle={t('gw.history.intro')}>
      {rows.length === 0 && <p className="text-[13px] text-ink-faint">{t('gw.history.empty')}</p>}
      <ul className="grid gap-2">
        {rows.map((r) => (
          <li key={r.seasonId} className="rounded border border-cyan/15 p-3">
            <div className="flex flex-wrap items-start gap-3">
              <Thumb id={r.imageId} />
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[14px] font-semibold text-ink">{r.name}</span>
                  <PhaseBadge phase={r.phase} label={t(`gw.phase.${r.phase}`)} />
                </div>
                <div className="text-[12.5px] text-warn">{r.prize}</div>
                <div className="mt-1 text-[12px] text-ink-dim">
                  {t('gw.history.dates', { open: dateTime(r.opensAt), draw: dateTime(r.drawAt) })} ·{' '}
                  {t('gw.roster.totals', {
                    count: r.participants,
                    tickets: num(Number(r.totalTickets)),
                  })}
                </div>
                {r.winner && (
                  <div className="mt-1 text-[12.5px]">
                    🥇 <span className="text-ink">{r.winner}</span>
                    {r.reserves.map((n, i) => (
                      <span key={n} className="ml-3 text-ink-dim">
                        {i === 0 ? '🥈' : '🥉'} {n}
                      </span>
                    ))}
                  </div>
                )}
                {r.prizeStatus && (
                  <div className="mt-1 text-[12px] text-ink-dim">
                    {t(`gw.history.prize.${r.prizeStatus}`, { name: r.recipient ?? '' })}
                  </div>
                )}
              </div>
              <div className="flex flex-col gap-1.5">
                {r.template && (
                  <button type="button" className="qr-btn" onClick={() => onReuse(r.template!)}>
                    <Palette size={14} /> {t('gw.history.reuse')}
                  </button>
                )}
                {r.cancellationRecord && (
                  <button
                    type="button"
                    className="qr-btn"
                    onClick={() =>
                      void act('giveaway.exportCancellation', { seasonId: r.seasonId })
                    }
                  >
                    <FileDown size={14} /> {t('gw.history.exportCancel')}
                  </button>
                )}
                <button
                  type="button"
                  className="qr-btn"
                  onClick={() => setOpen(open === r.seasonId ? null : r.seasonId)}
                >
                  {t(open === r.seasonId ? 'gw.history.hide' : 'gw.history.details')}
                </button>
              </div>
            </div>
            {open === r.seasonId && (
              <div className="mt-3 border-t border-cyan/10 pt-2">
                <div className="mb-1 text-[11.5px] uppercase tracking-[0.12em] text-ink-faint">
                  {t('gw.history.private')}
                </div>
                <Contacts seasonId={r.seasonId} />
              </div>
            )}
          </li>
        ))}
      </ul>
    </Panel>
  );
}

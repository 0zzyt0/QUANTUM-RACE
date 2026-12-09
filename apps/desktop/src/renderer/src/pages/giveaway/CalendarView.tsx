/** QR-043: giveaway calendar — openings, entry closings, draws and prize claim deadlines. */
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { Panel } from '../../components/Panel';
import { useApi } from '../../lib/useApi';
import type { GiveawayCalendarDto } from '../../../../shared/ipc';
import { PHASE_STYLE } from './common';

function ymd(ms: number, tz: string) {
  const p = new Intl.DateTimeFormat('en-CA', {
    timeZone: tz,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(ms);
  return p; // YYYY-MM-DD
}

export function CalendarView({ timezone }: { timezone: string }) {
  const { t, i18n } = useTranslation();
  const today = ymd(Date.now(), timezone);
  const [ym, setYm] = useState(() => ({
    year: Number(today.slice(0, 4)),
    month: Number(today.slice(5, 7)),
  }));
  const { data } = useApi<GiveawayCalendarDto>('giveaway.calendar', ym, { pollMs: 30_000 });
  const locale = i18n.language === 'en' ? 'en-GB' : 'es-ES';
  const byDay = useMemo(() => {
    const m = new Map<string, GiveawayCalendarDto['events']>();
    for (const e of data?.events ?? []) {
      const k = ymd(e.at, timezone);
      m.set(k, [...(m.get(k) ?? []), e]);
    }
    return m;
  }, [data, timezone]);
  const first = new Date(Date.UTC(ym.year, ym.month - 1, 1));
  const days = new Date(Date.UTC(ym.year, ym.month, 0)).getUTCDate();
  const lead = (first.getUTCDay() + 6) % 7; // Monday first
  const cells = [...Array(lead).fill(null), ...Array.from({ length: days }, (_, i) => i + 1)];
  const weekdays = Array.from({ length: 7 }, (_, i) =>
    new Intl.DateTimeFormat(locale, { weekday: 'short', timeZone: 'UTC' }).format(
      Date.UTC(2024, 0, 1 + i),
    ),
  );
  const move = (d: number) =>
    setYm(({ year, month }) => {
      const m = month + d;
      return m < 1
        ? { year: year - 1, month: 12 }
        : m > 12
          ? { year: year + 1, month: 1 }
          : { year, month: m };
    });
  const time = (ms: number) =>
    new Intl.DateTimeFormat(locale, {
      timeZone: timezone,
      hour: '2-digit',
      minute: '2-digit',
    }).format(ms);

  return (
    <Panel
      title={t('gw.calendar.title')}
      subtitle={t('gw.calendar.intro', { tz: timezone })}
      action={
        <div className="flex items-center gap-2">
          <button type="button" className="qr-btn" onClick={() => move(-1)}>
            <ChevronLeft size={14} />
          </button>
          <span className="qr-title min-w-[150px] text-center text-[12px] text-cyan">
            {new Intl.DateTimeFormat(locale, {
              month: 'long',
              year: 'numeric',
              timeZone: 'UTC',
            }).format(first)}
          </span>
          <button type="button" className="qr-btn" onClick={() => move(1)}>
            <ChevronRight size={14} />
          </button>
        </div>
      }
    >
      <div className="grid grid-cols-7 gap-1 text-[11.5px]">
        {weekdays.map((w) => (
          <div key={w} className="pb-1 text-center uppercase tracking-[0.1em] text-ink-faint">
            {w}
          </div>
        ))}
        {cells.map((d, i) => {
          if (d === null) return <div key={`x${i}`} />;
          const key = `${ym.year}-${String(ym.month).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
          const ev = byDay.get(key) ?? [];
          return (
            <div
              key={key}
              className={`min-h-[86px] rounded border p-1.5 ${key === today ? 'border-cyan/60' : 'border-cyan/10'}`}
            >
              <div className={`mb-1 text-[12px] ${key === today ? 'text-cyan' : 'text-ink-dim'}`}>
                {d}
              </div>
              <div className="grid gap-1">
                {ev.map((e) => (
                  <div
                    key={`${e.seasonId}-${e.kind}`}
                    title={`${e.name} · ${t(`gw.calendar.kind.${e.kind}`)} ${time(e.at)}`}
                    className={`truncate rounded border px-1 py-0.5 text-[10.5px] ${e.kind === 'claimDeadline' ? 'border-warn/50 bg-warn/10 text-warn' : PHASE_STYLE[e.phase]}`}
                  >
                    {time(e.at)} {t(`gw.calendar.kind.${e.kind}`)}
                  </div>
                ))}
              </div>
            </div>
          );
        })}
      </div>
      <div className="mt-3 flex flex-wrap gap-3 text-[11.5px] text-ink-dim">
        {(['scheduled', 'open', 'closed', 'ready', 'drawn', 'cancelled'] as const).map((p) => (
          <span key={p} className={`rounded border px-2 py-0.5 ${PHASE_STYLE[p]}`}>
            {t(`gw.phase.${p}`)}
          </span>
        ))}
        <span className="rounded border border-warn/50 bg-warn/10 px-2 py-0.5 text-warn">
          {t('gw.calendar.kind.claimDeadline')}
        </span>
      </div>
    </Panel>
  );
}

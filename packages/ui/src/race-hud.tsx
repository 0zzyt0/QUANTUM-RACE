import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, Gift, Radio, Repeat, ShieldCheck, Sparkles, Trophy } from 'lucide-react';
import { formatChance, type LiveEvent, type LiveState } from '@quantum-race/race-engine';

/** Who is watching what. Comes from the playback session; never contains the result. */
export interface HudMeta {
  kind: 'official' | 'rehearsal' | 'demo';
  replay: boolean;
  prize: string | null;
  drawId: string | null;
}

export type HudPart = 'status' | 'standings' | 'briefing' | 'countdown' | 'ticker' | 'victory';
export const ALL_HUD_PARTS: readonly HudPart[] = [
  'status',
  'standings',
  'briefing',
  'countdown',
  'ticker',
  'victory',
];
export type HudLayout = 'landscape' | 'portrait';

function useLocale(): string {
  const { i18n } = useTranslation();
  return i18n.language === 'en' ? 'en-GB' : 'es-ES';
}

function clock(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

export function useEventText(): (e: LiveEvent) => string {
  const { t } = useTranslation();
  return (e) => t(`race.events.${e.type}`, { name: e.displayName ?? '', n: e.n ?? '' });
}

export function HudStatus({ live, meta }: { live: LiveState; meta: HudMeta }) {
  const { t } = useTranslation();
  const label = meta.replay ? t('race.kind.replay') : t(`race.kind.${meta.kind}`);
  const color = meta.replay
    ? 'border-violet/60 text-violet'
    : meta.kind === 'official'
      ? 'border-ok/60 text-ok'
      : 'border-warn/60 text-warn';
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span
        className={`flex items-center gap-1.5 rounded border bg-void/70 px-2 py-1 font-display text-[11px] tracking-[0.14em] ${color}`}
      >
        {meta.replay ? <Repeat size={12} /> : <Radio size={12} />} {label}
      </span>
      <span className="rounded bg-void/70 px-2 py-1 font-display text-[11px] tracking-[0.12em] text-cyan">
        {t(`race.phase.${live.phase}`)}
      </span>
      <span className="qr-num rounded bg-void/70 px-2 py-1 text-[12px] text-ink-dim">
        {clock(live.t)}
      </span>
    </div>
  );
}

export function HudStandings({ live, className = '' }: { live: LiveState; className?: string }) {
  const { t } = useTranslation();
  if (!live.motionStarted) return null;
  return (
    <div
      className={`rounded border border-cyan/25 bg-void/75 p-2.5 text-[12px] backdrop-blur-sm ${className}`}
    >
      <div className="mb-1.5 flex items-center justify-between gap-3 font-display text-[10.5px] tracking-[0.14em] text-cyan">
        {t('race.leaderboard')}
        <span className="font-sans text-[11px] tracking-normal text-ink-dim">
          {t('race.alive', { n: live.alive, total: live.pilots })}
        </span>
      </div>
      {live.standings.map((s) => (
        <div key={`${s.position}-${s.displayName}`} className="flex items-center gap-2 py-[3px]">
          <span className="qr-num w-5 text-right text-ink-faint">{s.position}</span>
          <span
            className="h-2.5 w-2.5 shrink-0 rounded-full"
            style={{ background: `hsl(${s.hue} 80% 60%)` }}
          />
          <span className="min-w-0 flex-1 truncate">{s.displayName}</span>
          <span className="qr-num text-ink-dim">{s.weight}</span>
        </div>
      ))}
    </div>
  );
}

export function HudBriefing({ live, meta }: { live: LiveState; meta: HudMeta }) {
  const { t } = useTranslation();
  const locale = useLocale();
  if (live.phase !== 'briefing') return null;
  return (
    <div className="w-full rounded border border-crit/60 bg-void/80 p-6 text-center">
      <AlertTriangle className="qr-pulse mx-auto mb-2 text-crit" size={34} />
      <div className="font-display text-[19px] tracking-[0.12em] text-crit">
        {t('race.briefing.warning')}
      </div>
      <div className="mt-2 text-[14px] tracking-[0.08em] text-ink">{t('race.briefing.order')}</div>
      <div className="mt-5 flex flex-wrap justify-center gap-x-10 gap-y-3 text-[13px]">
        <div>
          <div className="text-ink-faint">{t('race.briefing.pilots')}</div>
          <div className="qr-num text-[22px] text-cyan">{live.pilots.toLocaleString(locale)}</div>
        </div>
        <div>
          <div className="text-ink-faint">{t('race.briefing.tickets')}</div>
          <div className="qr-num text-[22px] text-violet">
            {live.totalTickets.toLocaleString(locale)}
          </div>
        </div>
        {meta.prize && (
          <div className="max-w-[260px]">
            <div className="text-ink-faint">{t('race.briefing.prize')}</div>
            <div className="text-[16px] text-warn">{meta.prize}</div>
          </div>
        )}
      </div>
    </div>
  );
}

export function HudCountdown({ live }: { live: LiveState }) {
  const { t } = useTranslation();
  if (live.countdown === null) return null;
  return (
    <div className="flex flex-col items-center">
      <div className="font-display text-[13px] tracking-[0.3em] text-cyan">
        {t('race.countdown')}
      </div>
      <div className="font-display text-[96px] leading-none text-ink drop-shadow-[0_0_24px_#00d9ff]">
        {live.countdown}
      </div>
    </div>
  );
}

export function HudTicker({ events }: { events: readonly LiveEvent[] }) {
  const text = useEventText();
  if (events.length === 0) return null;
  return (
    <div className="flex flex-col gap-1">
      {events.map((e, i) => (
        <div
          key={`${e.t}-${e.type}-${e.displayName ?? ''}`}
          className={`w-fit max-w-full rounded bg-void/75 px-2.5 py-1 text-[12.5px] ${i === 0 ? 'text-ink' : 'text-ink-dim'} ${
            e.type === 'ship_eliminated' || e.type === 'storm_critical'
              ? 'border-l-2 border-crit'
              : 'border-l-2 border-cyan'
          }`}
        >
          {text(e)}
        </div>
      ))}
    </div>
  );
}

export function HudVictory({ live, meta }: { live: LiveState; meta: HudMeta }) {
  const { t } = useTranslation();
  const locale = useLocale();
  const w = live.winner;
  if (!live.victory || !w) return null;
  return (
    <div className="w-full rounded border border-warn/60 bg-void/85 px-6 py-4 text-center shadow-[0_0_40px_rgba(255,170,0,0.25)]">
      {w.impossibleJump && (
        <div className="mb-2 flex items-center justify-center gap-2 font-display text-[13px] tracking-[0.2em] text-violet">
          <Sparkles size={15} /> {t('race.victory.impossible')} <Sparkles size={15} />
        </div>
      )}
      <div className="font-display text-[15px] tracking-[0.18em] text-cyan">
        {t('race.victory.title')}
      </div>
      <div className="mt-3 flex items-center justify-center gap-3">
        <Trophy className="text-warn" size={30} />
        <span className="font-display text-[34px] leading-tight text-ink">{w.displayName}</span>
      </div>
      <div className="mt-4 grid grid-cols-3 gap-3 text-[12px]">
        <div>
          <div className="text-ink-faint">{t('race.victory.tickets')}</div>
          <div className="qr-num text-[18px] text-violet">
            {w.weight.toLocaleString(locale)} / {w.total.toLocaleString(locale)}
          </div>
        </div>
        <div>
          <div className="text-ink-faint">{t('race.victory.chance')}</div>
          <div className="qr-num text-[18px] text-cyan">
            {formatChance(w.weight, w.total, locale)}
          </div>
        </div>
        <div>
          <div className="text-ink-faint">{t('race.victory.prize')}</div>
          <div className="text-[14px] text-warn">{meta.prize ?? '—'}</div>
        </div>
      </div>
      <div className="mt-4 flex items-center justify-center gap-1.5 text-[11.5px] text-ink-dim">
        {meta.drawId ? (
          <>
            <ShieldCheck size={13} className="text-ok" /> {t('race.victory.verify')}:{' '}
            <span className="qr-num">{meta.drawId}</span>
          </>
        ) : (
          <span className="text-warn">{t('race.victory.demoNote')}</span>
        )}
      </div>
    </div>
  );
}

export function HudPrize({ meta, seasonName }: { meta: HudMeta; seasonName?: string | null }) {
  const { t } = useTranslation();
  if (!meta.prize) return null;
  return (
    <div className="flex items-center gap-3 rounded border border-warn/40 bg-void/80 px-4 py-3">
      <Gift className="text-warn" size={26} />
      <div>
        <div className="font-display text-[11px] tracking-[0.16em] text-ink-dim">
          {seasonName ?? t('race.briefing.prize')}
        </div>
        <div className="text-[18px] text-warn">{meta.prize}</div>
      </div>
    </div>
  );
}

const Slot = ({ className, children }: { className: string; children: ReactNode }) => (
  <div className={`absolute ${className}`}>{children}</div>
);

/**
 * The race heads-up display. Driven by a redacted {@link LiveState}, so the same
 * component works for trusted race views and for HUD-only overlays.
 */
export function RaceHud({
  live,
  meta,
  parts = ALL_HUD_PARTS,
  layout = 'landscape',
}: {
  live: LiveState;
  meta: HudMeta;
  parts?: readonly HudPart[];
  layout?: HudLayout;
}) {
  const has = (p: HudPart) => parts.includes(p);
  const portrait = layout === 'portrait';
  return (
    <div className="pointer-events-none absolute inset-0 select-none font-sans text-ink">
      {has('status') && (
        <Slot className="left-4 top-4">
          <HudStatus live={live} meta={meta} />
        </Slot>
      )}
      {has('standings') && (
        <Slot className={portrait ? 'left-4 right-4 top-14' : 'right-4 top-4 w-[250px]'}>
          <HudStandings live={live} />
        </Slot>
      )}
      {has('briefing') && live.phase === 'briefing' && (
        <Slot
          className={`inset-x-0 mx-auto ${portrait ? 'top-[30%] w-[92%]' : 'top-[22%] w-[min(720px,86%)]'}`}
        >
          <HudBriefing live={live} meta={meta} />
        </Slot>
      )}
      {has('countdown') && live.countdown !== null && (
        <Slot className="inset-0 flex items-center justify-center">
          <HudCountdown live={live} />
        </Slot>
      )}
      {has('ticker') && !live.victory && (
        <Slot className={portrait ? 'bottom-4 left-4 right-4' : 'bottom-4 left-4 max-w-[60%]'}>
          <HudTicker events={live.events} />
        </Slot>
      )}
      {has('victory') && live.victory && (
        <Slot
          className={`inset-x-0 mx-auto ${portrait ? 'bottom-[6%] w-[92%]' : 'bottom-[4%] w-[min(600px,84%)]'}`}
        >
          <HudVictory live={live} meta={meta} />
        </Slot>
      )}
    </div>
  );
}

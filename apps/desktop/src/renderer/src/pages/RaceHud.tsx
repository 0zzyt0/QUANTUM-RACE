import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, Radio, Repeat, ShieldCheck, Sparkles, Trophy } from 'lucide-react';
import {
  activeCount,
  formatChance,
  phaseAt,
  standingsAt,
  type RaceEvent,
  type RacePlan,
  type ShipPlan,
} from '@quantum-race/race-engine';
import type { RaceStartDto } from '../../../shared/ipc';

const QUIET: ReadonlySet<RaceEvent['type']> = new Set(['phase', 'countdown']);

function clock(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${String(Math.floor(s / 60)).padStart(2, '0')}:${String(s % 60).padStart(2, '0')}`;
}

/** DOM heads-up display over the 3D view. Reads the plan only. */
export function RaceHud({
  plan,
  dto,
  t,
  replay,
}: {
  plan: RacePlan;
  dto: RaceStartDto;
  t: number;
  replay: boolean;
}) {
  const { t: tr, i18n } = useTranslation();
  const locale = i18n.language === 'en' ? 'en-GB' : 'es-ES';
  const byName = useMemo(() => new Map(plan.ships.map((s) => [s.name, s])), [plan]);
  const phase = phaseAt(plan, t);
  const standings = standingsAt(plan, t, 8);
  const alive = activeCount(plan, t);
  const winner = byName.get(plan.winnerName) as ShipPlan;
  const recent = plan.events
    .filter((e) => !QUIET.has(e.type) && e.t <= t && e.t > t - 6000)
    .slice(-3)
    .reverse();
  const fleet = plan.phases.find((p) => p.id === 'fleet');
  const countdown =
    fleet && t >= fleet.endMs - 5000 && t < fleet.endMs
      ? Math.ceil((fleet.endMs - t) / 1000)
      : null;
  const showVictory = t >= plan.finishMs + 1200;
  const kindLabel = replay ? tr('race.kind.replay') : tr(`race.kind.${dto.kind}`);
  const kindColor = replay
    ? 'border-violet/60 text-violet'
    : dto.kind === 'official'
      ? 'border-ok/60 text-ok'
      : 'border-warn/60 text-warn';
  const eventText = (e: RaceEvent) => {
    const ship = e.ship ? byName.get(e.ship) : undefined;
    const n = e.data?.remaining ?? e.data?.count ?? e.data?.ships ?? '';
    return tr(`race.events.${e.type}`, { name: ship?.displayName ?? '', n });
  };

  return (
    <div className="pointer-events-none absolute inset-0 select-none font-sans text-ink">
      {/* status */}
      <div className="absolute left-4 top-4 flex items-center gap-2">
        <span
          className={`flex items-center gap-1.5 rounded border bg-void/70 px-2 py-1 font-display text-[11px] tracking-[0.14em] ${kindColor}`}
        >
          {replay ? <Repeat size={12} /> : <Radio size={12} />} {kindLabel}
        </span>
        <span className="rounded bg-void/70 px-2 py-1 font-display text-[11px] tracking-[0.12em] text-cyan">
          {tr(`race.phase.${phase.id}`)}
        </span>
        <span className="qr-num rounded bg-void/70 px-2 py-1 text-[12px] text-ink-dim">
          {clock(t)}
        </span>
      </div>

      {/* leaderboard */}
      {t >= plan.motionStartMs && (
        <div className="absolute right-4 top-4 w-[250px] rounded border border-cyan/25 bg-void/75 p-2.5 text-[12px] backdrop-blur-sm">
          <div className="mb-1.5 flex items-center justify-between font-display text-[10.5px] tracking-[0.14em] text-cyan">
            {tr('race.leaderboard')}
            <span className="font-sans text-[11px] tracking-normal text-ink-dim">
              {tr('race.alive', { n: alive, total: plan.ships.length })}
            </span>
          </div>
          {standings.map((s) => (
            <div key={s.ship.name} className="flex items-center gap-2 py-[3px]">
              <span className="qr-num w-5 text-right text-ink-faint">{s.position}</span>
              <span
                className="h-2.5 w-2.5 shrink-0 rounded-full"
                style={{ background: `hsl(${s.ship.hue} 80% 60%)` }}
              />
              <span className="min-w-0 flex-1 truncate">{s.ship.displayName}</span>
              <span className="qr-num text-ink-dim">{s.ship.weight}</span>
            </div>
          ))}
        </div>
      )}

      {/* briefing */}
      {phase.id === 'briefing' && (
        <div className="absolute inset-x-0 top-[22%] mx-auto w-[min(720px,86%)] rounded border border-crit/60 bg-void/80 p-6 text-center">
          <AlertTriangle className="mx-auto mb-2 text-crit qr-pulse" size={34} />
          <div className="font-display text-[19px] tracking-[0.12em] text-crit">
            {tr('race.briefing.warning')}
          </div>
          <div className="mt-2 text-[14px] tracking-[0.08em] text-ink">
            {tr('race.briefing.order')}
          </div>
          <div className="mt-5 flex justify-center gap-10 text-[13px]">
            <div>
              <div className="text-ink-faint">{tr('race.briefing.pilots')}</div>
              <div className="qr-num text-[22px] text-cyan">
                {plan.ships.length.toLocaleString(locale)}
              </div>
            </div>
            <div>
              <div className="text-ink-faint">{tr('race.briefing.tickets')}</div>
              <div className="qr-num text-[22px] text-violet">
                {plan.totalWeight.toLocaleString(locale)}
              </div>
            </div>
            {dto.prize && (
              <div className="max-w-[260px]">
                <div className="text-ink-faint">{tr('race.briefing.prize')}</div>
                <div className="text-[16px] text-warn">{dto.prize}</div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* countdown */}
      {countdown !== null && (
        <div className="absolute inset-0 flex flex-col items-center justify-center">
          <div className="font-display text-[13px] tracking-[0.3em] text-cyan">
            {tr('race.countdown')}
          </div>
          <div className="font-display text-[96px] leading-none text-ink drop-shadow-[0_0_24px_#00d9ff]">
            {countdown}
          </div>
        </div>
      )}

      {/* event ticker */}
      {!showVictory && recent.length > 0 && (
        <div className="absolute bottom-4 left-4 flex max-w-[60%] flex-col gap-1">
          {recent.map((e, i) => (
            <div
              key={`${e.t}-${e.type}-${e.ship ?? ''}`}
              className={`w-fit rounded bg-void/75 px-2.5 py-1 text-[12.5px] ${i === 0 ? 'text-ink' : 'text-ink-dim'} ${
                e.type === 'ship_eliminated' || e.type === 'storm_critical'
                  ? 'border-l-2 border-crit'
                  : 'border-l-2 border-cyan'
              }`}
            >
              {eventText(e)}
            </div>
          ))}
        </div>
      )}

      {/* victory */}
      {showVictory && (
        <div className="absolute inset-x-0 bottom-[4%] mx-auto w-[min(600px,84%)] rounded border border-warn/60 bg-void/85 px-6 py-4 text-center shadow-[0_0_40px_rgba(255,170,0,0.25)]">
          {plan.impossibleJump && (
            <div className="mb-2 flex items-center justify-center gap-2 font-display text-[13px] tracking-[0.2em] text-violet">
              <Sparkles size={15} /> {tr('race.victory.impossible')} <Sparkles size={15} />
            </div>
          )}
          <div className="font-display text-[15px] tracking-[0.18em] text-cyan">
            {tr('race.victory.title')}
          </div>
          <div className="mt-3 flex items-center justify-center gap-3">
            <Trophy className="text-warn" size={30} />
            <span className="font-display text-[34px] leading-tight text-ink">
              {winner.displayName}
            </span>
          </div>
          <div className="mt-4 grid grid-cols-3 gap-3 text-[12px]">
            <div>
              <div className="text-ink-faint">{tr('race.victory.tickets')}</div>
              <div className="qr-num text-[18px] text-violet">
                {winner.weight.toLocaleString(locale)} / {plan.totalWeight.toLocaleString(locale)}
              </div>
            </div>
            <div>
              <div className="text-ink-faint">{tr('race.victory.chance')}</div>
              <div className="qr-num text-[18px] text-cyan">
                {formatChance(winner.weight, plan.totalWeight, locale)}
              </div>
            </div>
            <div>
              <div className="text-ink-faint">{tr('race.victory.prize')}</div>
              <div className="text-[14px] text-warn">{dto.prize ?? '—'}</div>
            </div>
          </div>
          <div className="mt-4 flex items-center justify-center gap-1.5 text-[11.5px] text-ink-dim">
            {dto.drawId ? (
              <>
                <ShieldCheck size={13} className="text-ok" /> {tr('race.victory.verify')}:{' '}
                <span className="qr-num">{dto.drawId}</span>
              </>
            ) : (
              <span className="text-warn">{tr('race.victory.demoNote')}</span>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

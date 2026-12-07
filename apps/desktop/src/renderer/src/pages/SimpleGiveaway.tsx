/**
 * QR-043: «Sorteo mensual» — the simple workflow the owner asked for:
 * open (name, prize, image, two dates) → open period (participants, banner)
 * → entries close by themselves → «Lanzar sorteo» → result and prize.
 * The technical steps happen inside the app; they stay visible, collapsed,
 * under «Detalles técnicos».
 */
import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import {
  Download,
  Eye,
  EyeOff,
  ImagePlus,
  MonitorPlay,
  Rocket,
  Search,
  Sparkles,
  Users,
} from 'lucide-react';
import {
  DEFAULT_BANNER_TEMPLATE,
  BANNER_FONTS,
  BANNER_LAYOUTS,
  parseZonedLocal,
  type BannerPhase,
  type BannerTemplate,
} from '@quantum-race/shared';
import { GiveawayBanner, formatCountdown } from '@quantum-race/ui';
import { Panel } from '../components/Panel';
import { api, ApiError } from '../lib/api';
import { useAction, useApi } from '../lib/useApi';
import { useUi } from '../lib/store';
import { dateTime, num } from '../lib/format';
import type { GiveawayStatusDto, RosterDto, SimpleGiveawayDto } from '../../../shared/ipc';
import { Giveaway as GiveawayAdvanced } from './Giveaway';

const MIN_LEAD_MS = 15 * 60_000;
const MIN_GAP_MS = 120_000;

type Img = { id: string; width: number; height: number; dataUrl: string | null } | null;

function phaseOf(state: string | null): BannerPhase | null {
  if (state === 'OPEN') return 'open';
  if (state === 'ENTRIES_LOCKED') return 'closed';
  if (state === 'DRAW_COMMITTED') return 'ready';
  if (state === 'CANCELLED') return 'cancelled';
  if (state === null || state === 'DRAFT') return null;
  return 'drawn';
}

/** 1920×1080 banner shown at the width of its box, over a checkerboard (transparency). */
function BannerPreview(props: Parameters<typeof GiveawayBanner>[0]) {
  const [box, setBox] = useState<HTMLDivElement | null>(null);
  const [w, setW] = useState(640);
  useEffect(() => {
    if (!box) return;
    const ro = new ResizeObserver(() => setW(box.clientWidth));
    ro.observe(box);
    setW(box.clientWidth);
    return () => ro.disconnect();
  }, [box]);
  const scale = w / 1920;
  return (
    <div
      ref={setBox}
      className="relative w-full min-w-0 overflow-hidden rounded border border-cyan/20"
      style={{
        height: 1080 * scale,
        backgroundColor: '#1b2230',
        backgroundImage:
          'linear-gradient(45deg,#232b3a 25%,transparent 25%),linear-gradient(-45deg,#232b3a 25%,transparent 25%),linear-gradient(45deg,transparent 75%,#232b3a 75%),linear-gradient(-45deg,transparent 75%,#232b3a 75%)',
        backgroundSize: '24px 24px',
        backgroundPosition: '0 0,0 12px,12px -12px,-12px 0',
      }}
    >
      <div
        style={{
          position: 'absolute',
          left: 0,
          top: 0,
          width: 1920,
          height: 1080,
          transform: `scale(${scale})`,
          transformOrigin: 'top left',
        }}
      >
        <GiveawayBanner {...props} />
      </div>
    </div>
  );
}

function TemplateEditor({
  value,
  onChange,
}: {
  value: BannerTemplate;
  onChange: (t: BannerTemplate) => void;
}) {
  const { t } = useTranslation();
  const set = <K extends keyof BannerTemplate>(k: K, v: BannerTemplate[K]) =>
    onChange({ ...value, [k]: v });
  const label = 'flex flex-col gap-1 text-[12px] text-ink-dim';
  return (
    <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
      <label className={label}>
        {t('giveawaySimple.tpl.layout')}
        <select
          className="qr-input"
          value={value.layout}
          onChange={(e) => set('layout', e.target.value as BannerTemplate['layout'])}
        >
          {BANNER_LAYOUTS.map((l) => (
            <option key={l} value={l}>
              {t(`giveawaySimple.tpl.layouts.${l}`)}
            </option>
          ))}
        </select>
      </label>
      <label className={label}>
        {t('giveawaySimple.tpl.font')}
        <select
          className="qr-input"
          value={value.font}
          onChange={(e) => set('font', e.target.value as BannerTemplate['font'])}
        >
          {BANNER_FONTS.map((f) => (
            <option key={f} value={f}>
              {t(`giveawaySimple.tpl.fonts.${f}`)}
            </option>
          ))}
        </select>
      </label>
      <label className={label}>
        {t('giveawaySimple.tpl.customFont')}
        <input
          className="qr-input"
          value={value.customFont}
          maxLength={40}
          placeholder="Arial Black"
          onChange={(e) => set('customFont', e.target.value.replace(/[^A-Za-z0-9 _-]/g, ''))}
        />
      </label>
      <label className={`${label} col-span-2 md:col-span-3`}>
        {t('giveawaySimple.tpl.headline')}
        <input
          className="qr-input"
          value={value.headline}
          maxLength={80}
          placeholder={t('giveawaySimple.tpl.headlineHint')}
          onChange={(e) => set('headline', e.target.value)}
        />
      </label>
      <label className={label}>
        {t('giveawaySimple.tpl.size', { n: value.titleSize })}
        <input
          type="range"
          min={28}
          max={140}
          value={value.titleSize}
          onChange={(e) => set('titleSize', Number(e.target.value))}
        />
      </label>
      <label className={label}>
        {t('giveawaySimple.tpl.weight')}
        <select
          className="qr-input"
          value={value.weight}
          onChange={(e) => set('weight', Number(e.target.value) as BannerTemplate['weight'])}
        >
          {[400, 500, 600, 700].map((w) => (
            <option key={w} value={w}>
              {w}
            </option>
          ))}
        </select>
      </label>
      <label className={label}>
        {t('giveawaySimple.tpl.align')}
        <select
          className="qr-input"
          value={value.align}
          onChange={(e) => set('align', e.target.value as BannerTemplate['align'])}
        >
          <option value="center">{t('giveawaySimple.tpl.center')}</option>
          <option value="left">{t('giveawaySimple.tpl.left')}</option>
        </select>
      </label>
      {(['textColor', 'accent', 'background'] as const).map((k) => (
        <label key={k} className={label}>
          {t(`giveawaySimple.tpl.${k}`)}
          <input
            type="color"
            className="h-8 w-full cursor-pointer rounded border border-cyan/20 bg-transparent"
            value={value[k]}
            onChange={(e) => set(k, e.target.value.toUpperCase())}
          />
        </label>
      ))}
      <label className={label}>
        {t('giveawaySimple.tpl.opacity', { n: value.backgroundOpacity })}
        <input
          type="range"
          min={0}
          max={100}
          value={value.backgroundOpacity}
          onChange={(e) => set('backgroundOpacity', Number(e.target.value))}
        />
      </label>
      <label className={label}>
        {t('giveawaySimple.tpl.imageFit')}
        <select
          className="qr-input"
          value={value.imageFit}
          onChange={(e) => set('imageFit', e.target.value as BannerTemplate['imageFit'])}
        >
          <option value="cover">{t('giveawaySimple.tpl.cover')}</option>
          <option value="contain">{t('giveawaySimple.tpl.contain')}</option>
        </select>
      </label>
      <div className="col-span-2 flex flex-wrap gap-4 text-[12.5px] text-ink-dim md:col-span-3">
        {(['showCountdown', 'showTotals', 'showInstructions'] as const).map((k) => (
          <label key={k} className="flex items-center gap-2">
            <input type="checkbox" checked={value[k]} onChange={(e) => set(k, e.target.checked)} />
            {t(`giveawaySimple.tpl.${k}`)}
          </label>
        ))}
      </div>
    </div>
  );
}

function useNow(stepMs = 1000) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), stepMs);
    return () => clearInterval(id);
  }, [stepMs]);
  return now;
}

function errorText(t: TFunction, e: unknown): string {
  if (!(e instanceof ApiError)) return t('errors.INTERNAL');
  if (['INVALID_DATE', 'IMAGE_REJECTED'].includes(e.code)) {
    return t(`giveawaySimple.err.${e.message.replace(/[^a-z_: ]/g, '').replace(': ', '.')}`, {
      defaultValue: t(`errors.${e.code}`),
    });
  }
  return t(`errors.${e.code}`, { defaultValue: e.code });
}

// ---------------------------------------------------------------------------
// 1. Open
// ---------------------------------------------------------------------------

function OpenForm({ dto, onOpened }: { dto: SimpleGiveawayDto; onOpened: () => void }) {
  const { t } = useTranslation();
  const toast = useUi((s) => s.toast);
  const refresh = useUi((s) => s.refresh);
  const now = useNow(5000);
  const [name, setName] = useState('');
  const [prize, setPrize] = useState('');
  const [cutoff, setCutoff] = useState(dto.suggest.cutoffLocal);
  const [draw, setDraw] = useState(dto.suggest.drawLocal);
  const [tpl, setTpl] = useState<BannerTemplate>(DEFAULT_BANNER_TEMPLATE);
  const [img, setImg] = useState<Img>(null);
  const [busy, setBusy] = useState(false);

  const c = parseZonedLocal(cutoff, dto.timezone);
  const d = parseZonedLocal(draw, dto.timezone);
  const problem = !c.ok
    ? t(`giveawaySimple.err.cutoff.${c.reason}`)
    : !d.ok
      ? t(`giveawaySimple.err.draw.${d.reason}`)
      : c.utc < now + MIN_LEAD_MS
        ? t('giveawaySimple.err.cutoff.too_soon')
        : d.utc < c.utc + MIN_GAP_MS
          ? t('giveawaySimple.err.draw.before_cutoff')
          : null;
  const ready = !problem && name.trim().length > 0 && prize.trim().length > 0;

  const pick = async () => {
    try {
      const r = await api<{ image: Img; dataUrl: string | null } | null>('giveaway.pickImage', {});
      if (r?.image) setImg({ ...r.image, dataUrl: r.dataUrl });
    } catch (e) {
      toast('error', errorText(t, e));
    }
  };

  const open = async () => {
    setBusy(true);
    try {
      await api('giveaway.openSimple', {
        name: name.trim(),
        prize: prize.trim(),
        cutoffLocal: cutoff,
        drawLocal: draw,
        template: tpl,
        imageId: img?.id ?? null,
      });
      toast('ok', t('giveawaySimple.opened'));
      refresh();
      onOpened();
    } catch (e) {
      if (!(e instanceof ApiError && e.code === 'CANCELLED')) toast('error', errorText(t, e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="grid gap-5">
      <Panel title={t('giveawaySimple.openTitle')} subtitle={t('giveawaySimple.openIntro')}>
        <div className="grid gap-3 md:grid-cols-2">
          <label className="flex flex-col gap-1 text-[12px] text-ink-dim">
            {t('giveawaySimple.name')}
            <input
              className="qr-input"
              value={name}
              maxLength={80}
              placeholder={t('giveawaySimple.namePh')}
              onChange={(e) => setName(e.target.value)}
            />
          </label>
          <label className="flex flex-col gap-1 text-[12px] text-ink-dim">
            {t('giveawaySimple.prize')}
            <input
              className="qr-input"
              value={prize}
              maxLength={500}
              placeholder={t('giveawaySimple.prizePh')}
              onChange={(e) => setPrize(e.target.value)}
            />
          </label>
          <label className="flex flex-col gap-1 text-[12px] text-ink-dim">
            {t('giveawaySimple.cutoff', { tz: dto.timezone })}
            <input
              type="datetime-local"
              className="qr-input"
              value={cutoff}
              onChange={(e) => setCutoff(e.target.value)}
            />
          </label>
          <label className="flex flex-col gap-1 text-[12px] text-ink-dim">
            {t('giveawaySimple.draw', { tz: dto.timezone })}
            <input
              type="datetime-local"
              className="qr-input"
              value={draw}
              onChange={(e) => setDraw(e.target.value)}
            />
          </label>
        </div>
        <p className="mt-2 text-[12px] text-ink-faint">{t('giveawaySimple.datesHelp')}</p>
        {problem && <p className="mt-2 text-[12.5px] text-crit">{problem}</p>}
        <div className="mt-3 flex flex-wrap items-center gap-3">
          <button type="button" className="qr-btn" onClick={() => void pick()}>
            <ImagePlus size={15} />{' '}
            {img ? t('giveawaySimple.changeImage') : t('giveawaySimple.pickImage')}
          </button>
          <span className="text-[12px] text-ink-faint">
            {img ? `${img.width} × ${img.height}` : t('giveawaySimple.imageHelp')}
          </span>
        </div>
      </Panel>

      <Panel title={t('giveawaySimple.bannerTitle')} subtitle={t('giveawaySimple.bannerIntro')}>
        <BannerPreview
          name={tpl.headline || name || t('giveawaySimple.namePh')}
          prize={prize || t('giveawaySimple.prizePh')}
          phase="open"
          mode={dto.mode}
          timezone={dto.timezone}
          cutoffAt={c.ok ? c.utc : null}
          drawAt={d.ok ? d.utc : null}
          participants={0}
          totalTickets="0"
          template={tpl}
          imageSrc={img?.dataUrl ?? null}
          now={now}
        />
        <div className="mt-4">
          <TemplateEditor value={tpl} onChange={setTpl} />
        </div>
      </Panel>

      <Panel>
        <p className="text-[12.5px] text-ink-dim">
          {t(dto.mode === 'demo' ? 'giveawaySimple.openNoteDemo' : 'giveawaySimple.openNote')}
        </p>
        <button
          type="button"
          className="qr-btn qr-btn-violet mt-3"
          disabled={!ready || busy}
          onClick={() => void open()}
        >
          <Sparkles size={16} /> {t('giveawaySimple.open')}
        </button>
      </Panel>
    </div>
  );
}

// ---------------------------------------------------------------------------
// 2. Participants
// ---------------------------------------------------------------------------

function RosterPanel({ seasonId }: { seasonId: number }) {
  const { t } = useTranslation();
  const act = useAction();
  const { data } = useApi<RosterDto>('giveaway.roster', { seasonId }, { pollMs: 5_000 });
  const [q, setQ] = useState('');
  const [sort, setSort] = useState<'tickets' | 'login'>('tickets');
  const rows = useMemo(() => {
    const all = data?.rows ?? [];
    const f = q.trim().toLowerCase();
    const list = f
      ? all.filter((r) => r.login.includes(f) || r.displayName.toLowerCase().includes(f))
      : [...all];
    if (sort === 'login') list.sort((a, b) => a.login.localeCompare(b.login));
    return list;
  }, [data, q, sort]);
  const total = data ? BigInt(data.totalDrawTickets) : 0n;
  const pctOf = (n: number) =>
    total > 0n ? `${(Number((BigInt(n) * 10_000n) / total) / 100).toFixed(2)} %` : '—';
  return (
    <Panel
      title={
        <span className="flex items-center gap-2">
          <Users size={14} /> {t('giveawaySimple.rosterTitle')}
        </span>
      }
      subtitle={t(data?.frozen ? 'giveawaySimple.rosterFrozen' : 'giveawaySimple.rosterLive')}
      action={
        <button
          type="button"
          className="qr-btn"
          onClick={() => void act('giveaway.exportRoster', { seasonId })}
        >
          <Download size={14} /> {t('giveawaySimple.exportRoster')}
        </button>
      }
    >
      <div className="mb-3 flex flex-wrap items-center gap-3">
        <div className="relative min-w-[220px] flex-1">
          <Search size={14} className="absolute left-2.5 top-2.5 text-ink-faint" />
          <input
            className="qr-input pl-8"
            value={q}
            placeholder={t('giveawaySimple.search')}
            onChange={(e) => setQ(e.target.value)}
          />
        </div>
        <select
          className="qr-input w-auto"
          value={sort}
          onChange={(e) => setSort(e.target.value as 'tickets' | 'login')}
        >
          <option value="tickets">{t('giveawaySimple.sortTickets')}</option>
          <option value="login">{t('giveawaySimple.sortName')}</option>
        </select>
        <span className="text-[12.5px] text-ink-dim">
          {t('giveawaySimple.totals', {
            count: data?.participants ?? 0,
            tickets: num(Number(data?.totalDrawTickets ?? 0)),
          })}
        </span>
      </div>
      <div className="max-h-[360px] overflow-auto">
        <table className="w-full text-[12.5px]">
          <thead className="sticky top-0 bg-deck text-left text-ink-faint">
            <tr>
              <th className="py-1.5">{t('giveawaySimple.colName')}</th>
              <th className="py-1.5 text-right">{t('giveawaySimple.colTickets')}</th>
              {data?.cap !== null && data?.cap !== undefined && (
                <th className="py-1.5 text-right">{t('giveawaySimple.colDrawTickets')}</th>
              )}
              <th className="py-1.5 text-right">{t('giveawaySimple.colChance')}</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.login} className="border-t border-cyan/10">
                <td className="py-1">
                  <span className="text-ink">{r.displayName}</span>{' '}
                  <span className="text-ink-faint">@{r.login}</span>
                </td>
                <td className="qr-num py-1 text-right">{num(r.tickets)}</td>
                {data?.cap !== null && data?.cap !== undefined && (
                  <td className="qr-num py-1 text-right">{num(r.drawTickets)}</td>
                )}
                <td className="qr-num py-1 text-right text-ink-dim">{pctOf(r.drawTickets)}</td>
              </tr>
            ))}
            {rows.length === 0 && (
              <tr>
                <td colSpan={4} className="py-4 text-center text-ink-faint">
                  {t('giveawaySimple.rosterEmpty')}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
      {!data?.frozen && (
        <p className="mt-2 text-[11.5px] text-ink-faint">{t('giveawaySimple.chanceProvisional')}</p>
      )}
    </Panel>
  );
}

// ---------------------------------------------------------------------------
// 3. Running giveaway (open → closed → ready → drawn)
// ---------------------------------------------------------------------------

function Running({ dto }: { dto: SimpleGiveawayDto }) {
  const { t, i18n } = useTranslation();
  const toast = useUi((s) => s.toast);
  const refresh = useUi((s) => s.refresh);
  const act = useAction();
  const now = useNow(1000);
  const seasonId = dto.seasonId!;
  const phase = phaseOf(dto.state);
  const [dataUrl, setDataUrl] = useState<string | null>(null);
  const [edit, setEdit] = useState<BannerTemplate | null>(null);
  const [hideBanner, setHideBanner] = useState(true);
  const [busy, setBusy] = useState(false);
  const { data: status } = useApi<GiveawayStatusDto>(
    'giveaway.status',
    { seasonId },
    { pollMs: 5_000 },
  );

  useEffect(() => {
    if (!dto.image) return setDataUrl(null);
    void api<{ dataUrl: string | null }>('giveaway.image', { id: dto.image.id })
      .then((r) => setDataUrl(r.dataUrl))
      .catch(() => setDataUrl(null));
  }, [dto.image]);

  const tpl = edit ?? dto.template ?? DEFAULT_BANNER_TEMPLATE;
  const left = (at: number | null) => (at === null ? null : Math.max(0, at - now));
  const chatDone = (k: 'chat_commitment' | 'chat_snapshot') => dto.chat.some((c) => c.kind === k);
  const canLaunch =
    dto.state === 'DRAW_COMMITTED' &&
    dto.launchAt !== null &&
    now >= dto.launchAt &&
    !dto.launching;
  const drawn = phase === 'drawn';

  const launch = async () => {
    setBusy(true);
    try {
      await api('giveaway.launch', { seasonId, hideBanner });
      toast('ok', t('giveawaySimple.launched'));
      refresh();
    } catch (e) {
      if (!(e instanceof ApiError && e.code === 'CANCELLED')) toast('error', errorText(t, e));
    } finally {
      setBusy(false);
    }
  };

  const steps: Array<{ key: string; done: boolean; text: string }> = [
    { key: 'opened', done: true, text: t('giveawaySimple.step.opened') },
    {
      key: 'commit',
      done: chatDone('chat_commitment'),
      text: t(
        dto.mode === 'demo' ? 'giveawaySimple.step.commitDemo' : 'giveawaySimple.step.commit',
      ),
    },
    {
      key: 'closed',
      done: phase !== 'open',
      text: t('giveawaySimple.step.closed', { at: dto.cutoffAt ? dateTime(dto.cutoffAt) : '' }),
    },
    {
      key: 'snapshot',
      done: chatDone('chat_snapshot'),
      text: t(
        dto.mode === 'demo' ? 'giveawaySimple.step.snapshotDemo' : 'giveawaySimple.step.snapshot',
      ),
    },
    {
      key: 'ready',
      done: dto.state === 'DRAW_COMMITTED' || drawn,
      text: t('giveawaySimple.step.ready'),
    },
    { key: 'drawn', done: drawn, text: t('giveawaySimple.step.drawn') },
  ];

  const note = dto.autopilot?.note;
  const result = status?.result;

  return (
    <div className="grid gap-5">
      <Panel
        title={`${t('giveawaySimple.title')} · ${dto.name ?? ''}`}
        subtitle={dto.prize ?? ''}
        action={
          <span className="qr-title text-[12px] text-cyan">
            {t(`giveawaySimple.phase.${phase ?? 'open'}`)}
          </span>
        }
      >
        <div className="grid gap-4 md:grid-cols-3">
          <div>
            <div className="text-[11.5px] uppercase tracking-[0.12em] text-ink-faint">
              {phase === 'open' ? t('giveawaySimple.closesIn') : t('giveawaySimple.launchIn')}
            </div>
            <div className="qr-num mt-1 text-[22px] text-cyan">
              {phase === 'open'
                ? formatCountdown(left(dto.cutoffAt) ?? 0)
                : drawn
                  ? '—'
                  : formatCountdown(left(dto.launchAt) ?? 0)}
            </div>
            <div className="mt-1 text-[12px] text-ink-dim">
              {t('giveawaySimple.cutoffAt', { at: dto.cutoffAt ? dateTime(dto.cutoffAt) : '' })}
              <br />
              {t('giveawaySimple.drawAt', { at: dto.drawAt ? dateTime(dto.drawAt) : '' })}
            </div>
          </div>
          <div>
            <div className="text-[11.5px] uppercase tracking-[0.12em] text-ink-faint">
              {t('giveawaySimple.participants')}
            </div>
            <div className="qr-num mt-1 text-[22px] text-ink">{num(dto.participants)}</div>
            <div className="text-[12px] text-ink-dim">
              {t('giveawaySimple.ticketsTotal', { n: num(Number(dto.totalDrawTickets)) })}
            </div>
          </div>
          <ul className="grid gap-1 text-[12.5px]">
            {steps.map((s) => (
              <li key={s.key} className={s.done ? 'text-ok' : 'text-ink-faint'}>
                {s.done ? '✓' : '○'} {s.text}
              </li>
            ))}
          </ul>
        </div>
        {note && note !== 'ok' && (
          <p
            className={`mt-3 rounded border px-3 py-2 text-[12.5px] ${note === 'waiting_bot' || note === 'publish_failed' ? 'border-warn/50 bg-warn/10 text-warn' : 'border-crit/50 bg-crit/10 text-crit'}`}
          >
            {t(`giveawaySimple.note.${note}`, { detail: dto.autopilot?.detail ?? '' })}
          </p>
        )}
        {(phase === 'closed' || phase === 'ready') && (
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <button
              type="button"
              className="qr-btn qr-btn-violet"
              disabled={!canLaunch || busy}
              onClick={() => void launch()}
            >
              <Rocket size={16} /> {t('giveawaySimple.launch')}
            </button>
            <label className="flex items-center gap-2 text-[12.5px] text-ink-dim">
              <input
                type="checkbox"
                checked={hideBanner}
                onChange={(e) => setHideBanner(e.target.checked)}
              />
              {t('giveawaySimple.hideOnLaunch')}
            </label>
            {!canLaunch && dto.launchAt !== null && (
              <span className="text-[12px] text-ink-faint">
                {dto.state === 'DRAW_COMMITTED'
                  ? t('giveawaySimple.launchWhen', { at: dateTime(dto.launchAt) })
                  : t('giveawaySimple.preparing')}
              </span>
            )}
          </div>
        )}
        {drawn && result && (
          <div className="mt-4 rounded border border-ok/40 bg-ok/5 p-3">
            <div className="qr-title text-[13px] text-ok">
              {t('giveawaySimple.winner', {
                name: result.winnerDisplayName || result.winnerLogin,
              })}
            </div>
            <div className="mt-1 text-[12.5px] text-ink-dim">
              {t('giveawaySimple.winnerOdds', {
                tickets: result.winnerTickets,
                total: result.totalTickets,
              })}
            </div>
            {status?.prize && status.prize.candidates.length > 1 && (
              <div className="mt-1 text-[12.5px] text-ink-dim">
                {t('giveawaySimple.reserves', {
                  names: status.prize.candidates
                    .slice(1)
                    .map((c) => c.name)
                    .join(', '),
                })}
              </div>
            )}
            <p className="mt-2 text-[12px] text-ink-faint">{t('giveawaySimple.prizeBelow')}</p>
          </div>
        )}
      </Panel>

      <Panel
        title={t('giveawaySimple.bannerTitle')}
        subtitle={t('giveawaySimple.bannerLiveIntro')}
        action={
          <div className="flex flex-wrap gap-1.5">
            <button
              type="button"
              className="qr-btn"
              onClick={() => void act('giveaway.banner', { seasonId, visible: !dto.bannerVisible })}
            >
              {dto.bannerVisible ? <EyeOff size={14} /> : <Eye size={14} />}{' '}
              {t(dto.bannerVisible ? 'overlays.bannerHide' : 'overlays.bannerShow')}
            </button>
            <button
              type="button"
              className="qr-btn"
              onClick={() =>
                void act('overlay.preview', {
                  view: 'banner',
                  lang: i18n.language === 'en' ? 'en' : 'es',
                })
              }
            >
              <MonitorPlay size={14} /> {t('overlays.preview')}
            </button>
            <button
              type="button"
              className="qr-btn"
              onClick={() => void act('giveaway.exportBanner', {})}
            >
              <Download size={14} /> {t('giveawaySimple.exportBanner')}
            </button>
          </div>
        }
      >
        <BannerPreview
          name={tpl.headline || dto.name || ''}
          prize={dto.prize ?? ''}
          phase={phase ?? 'open'}
          mode={dto.mode}
          timezone={dto.timezone}
          cutoffAt={dto.cutoffAt}
          drawAt={dto.drawAt}
          participants={dto.participants}
          totalTickets={dto.totalDrawTickets}
          template={tpl}
          imageSrc={dataUrl}
          now={now}
        />
        <p className="mt-2 text-[12px] text-ink-faint">
          {t(dto.bannerVisible ? 'overlays.bannerShown' : 'overlays.bannerHidden')} ·{' '}
          {t('giveawaySimple.bannerWhere')}
        </p>
        {edit === null ? (
          <button
            type="button"
            className="qr-btn mt-3"
            onClick={() => setEdit(dto.template ?? DEFAULT_BANNER_TEMPLATE)}
          >
            {t('giveawaySimple.editBanner')}
          </button>
        ) : (
          <div className="mt-4">
            <TemplateEditor value={edit} onChange={setEdit} />
            <div className="mt-3 flex gap-2">
              <button
                type="button"
                className="qr-btn qr-btn-violet"
                onClick={() =>
                  void act('giveaway.banner', { seasonId, template: edit }, () =>
                    t('giveawaySimple.bannerSaved'),
                  ).then((r) => r && setEdit(null))
                }
              >
                {t('giveawaySimple.saveBanner')}
              </button>
              <button type="button" className="qr-btn" onClick={() => setEdit(null)}>
                {t('giveawaySimple.cancelEdit')}
              </button>
            </div>
            <p className="mt-2 text-[11.5px] text-ink-faint">
              {t('giveawaySimple.bannerCosmetic')}
            </p>
          </div>
        )}
      </Panel>

      <RosterPanel seasonId={seasonId} />
    </div>
  );
}

// ---------------------------------------------------------------------------
// Page
// ---------------------------------------------------------------------------

export function SimpleGiveaway() {
  const { t } = useTranslation();
  const { data: dto, reload } = useApi<SimpleGiveawayDto>('giveaway.simple', {}, { pollMs: 2_000 });
  const [advanced, setAdvanced] = useState(false);
  const [newOne, setNewOne] = useState(false);
  // Prize delivery lives in the detailed view: open it once a winner exists.
  const forceOpen = phaseOf(dto?.state ?? null) === 'drawn' || !!dto?.otherActive;
  useEffect(() => {
    if (forceOpen) setAdvanced(true);
  }, [forceOpen]);
  if (!dto) return <p className="text-ink-faint">{t('app.loading')}</p>;
  const phase = phaseOf(dto.state);
  const running = phase !== null && phase !== 'cancelled';
  const showForm = !dto.otherActive && (!running || (phase === 'drawn' && newOne));
  const drawn = phase === 'drawn';

  return (
    <div className="mx-auto grid max-w-5xl gap-5">
      {dto.mode === 'demo' && (
        <p className="rounded border border-violet/40 bg-violet/10 px-3 py-2 text-[12.5px] text-ink-dim">
          {t('giveawaySimple.demoBanner')}
        </p>
      )}
      {dto.otherActive && (
        <Panel title={t('giveawaySimple.otherTitle')}>
          <p className="text-[13px] text-ink-dim">
            {t('giveawaySimple.otherHelp', { name: dto.otherActive.name })}
          </p>
        </Panel>
      )}
      {running && <Running dto={dto} />}
      {drawn && !newOne && !dto.otherActive && (
        <button type="button" className="qr-btn w-fit" onClick={() => setNewOne(true)}>
          <Sparkles size={15} /> {t('giveawaySimple.newGiveaway')}
        </button>
      )}
      {showForm && (
        <OpenForm
          dto={dto}
          onOpened={() => {
            setNewOne(false);
            void reload();
          }}
        />
      )}
      <details
        className="qr-panel p-4"
        open={advanced}
        onToggle={(e) => setAdvanced((e.target as HTMLDetailsElement).open)}
      >
        <summary className="cursor-pointer text-[12.5px] text-ink-dim">
          {t(drawn ? 'giveawaySimple.prizeAndDetails' : 'giveawaySimple.advanced')}
        </summary>
        <div className="mt-4">{advanced && <GiveawayAdvanced />}</div>
      </details>
    </div>
  );
}

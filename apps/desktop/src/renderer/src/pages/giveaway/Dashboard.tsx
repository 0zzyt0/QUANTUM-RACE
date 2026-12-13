/**
 * QR-043: the running giveaway — status cards, the two main actions
 * («Cerrar participaciones», «LANZAR SORTEO»), the OBS announcement and the podium.
 * Launch eligibility comes from the main process.
 */
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  CalendarClock,
  CheckCircle2,
  Circle,
  Download,
  Eye,
  EyeOff,
  ImagePlus,
  Lock,
  MonitorPlay,
  Radio,
  Rocket,
  Ticket,
  Users,
} from 'lucide-react';
import {
  bannerTemplateSchema,
  DEFAULT_BANNER_TEMPLATE,
  type BannerTemplate,
} from '@quantum-race/shared';
import { formatCountdown } from '@quantum-race/ui';
import { Panel } from '../../components/Panel';
import { api, ApiError } from '../../lib/api';
import { useAction } from '../../lib/useApi';
import { useUi } from '../../lib/store';
import { dateTime, num } from '../../lib/format';
import type { SimpleGiveawayDto } from '../../../../shared/ipc';
import { BannerEditor, BannerPreview, PreviewModeSwitch, type PreviewMode } from './BannerEditor';
import { DisplayControls } from './DisplayControls';
import { PhaseBadge, errorText, rememberImage, useImage, useNow } from './common';
import { ScheduleControls } from './ScheduleControls';
import { PrizeDelivery } from './PrizeDelivery';

export function Dashboard({ dto }: { dto: SimpleGiveawayDto }) {
  const { t, i18n } = useTranslation();
  const toast = useUi((s) => s.toast);
  const refresh = useUi((s) => s.refresh);
  const act = useAction();
  const now = useNow(1000);
  const seasonId = dto.seasonId!;
  const phase = dto.phase!;
  const imageUrl = useImage(dto.image?.id);
  const logoUrl = useImage(dto.logo?.id);
  const draftKey = 'qr.banner.draft.v1.' + dto.mode + '.' + seasonId + '.' + dto.opensAt;
  const [edit, setEditState] = useState<BannerTemplate | null>(() => {
    try {
      const raw = localStorage.getItem(draftKey);
      return raw ? bannerTemplateSchema.parse(JSON.parse(raw)) : null;
    } catch {
      return null;
    }
  });
  const [savingBanner, setSavingBanner] = useState(false);
  const setEdit = (next: BannerTemplate | null) => {
    setEditState(next);
    try {
      if (next) localStorage.setItem(draftKey, JSON.stringify(next));
      else localStorage.removeItem(draftKey);
    } catch {
      // The in-memory editor remains usable if local storage is unavailable.
    }
  };
  const [mode, setMode] = useState<PreviewMode>('overlay');
  const [hideBanner, setHideBanner] = useState(true);
  const [busy, setBusy] = useState(false);
  const [controlReason, setControlReason] = useState('');
  const [controlBusy, setControlBusy] = useState(false);
  const control = async (action: 'pause' | 'resume' | 'archive' | 'cancel') => {
    setControlBusy(true);
    try {
      const base = {
        seasonId,
        mode: dto.mode,
        opensAt: dto.opensAt!,
        reason: controlReason.trim(),
      };
      const result =
        action === 'cancel'
          ? await act('giveaway.cancelScheduled', base)
          : await act('giveaway.control', { ...base, action });
      if (result) setControlReason('');
    } finally {
      setControlBusy(false);
    }
  };
  const tpl = edit ?? dto.template ?? DEFAULT_BANNER_TEMPLATE;

  const left = (at: number | null) => (at === null ? 0 : Math.max(0, at - now));
  const canClose =
    phase === 'open' && dto.steps.published && dto.cutoffAt !== null && now >= dto.cutoffAt;
  const { approvalRequired, status, deadlineAt } = dto.readiness;
  const expired = deadlineAt !== null && now > deadlineAt;
  const canLaunch =
    !approvalRequired &&
    status === 'ready' &&
    !expired &&
    phase === 'ready' &&
    dto.launchAt !== null &&
    now >= dto.launchAt &&
    !dto.raceBusy &&
    !dto.launching &&
    !dto.launchPaused;

  function actionHelp() {
    if (status === 'wallet') return t('gw.launchCheck.wallet');
    if (phase === 'scheduled')
      return t('gw.dash.helpScheduled', { at: dto.opensAt ? dateTime(dto.opensAt) : '' });
    if (phase === 'open' && dto.walletEnabled && !canClose && dto.cutoffAt && now < dto.cutoffAt)
      return t('gw.dash.walletOpen', { at: dateTime(dto.cutoffAt), ...dto.entryCommands });
    if (phase === 'open')
      return t('gw.dash.helpOpen', { at: dto.cutoffAt ? dateTime(dto.cutoffAt) : '' });
    if (phase === 'closed') return t('gw.dash.helpClosed');
    if (expired || status === 'expired') return t('gw.launchCheck.expired');
    if (status === 'channel' || status === 'records' || status === 'paused')
      return t('gw.launchCheck.' + status);
    if (approvalRequired) return t('gw.launchCheck.blocked');
    if (dto.raceBusy) return t('gw.control.raceBusy');
    if (canLaunch) return t('gw.dash.helpReady');
    if (dto.launching) return t('app.loading');
    return t('gw.dash.helpWaitLaunch', { at: dto.launchAt ? dateTime(dto.launchAt) : '' });
  }

  const run = async (method: 'giveaway.closeEntries' | 'giveaway.launch', okKey: string) => {
    setBusy(true);
    try {
      const target = { mode: dto.mode, seasonId, opensAt: dto.opensAt! };
      await api(method, method === 'giveaway.launch' ? { ...target, hideBanner } : target);
      toast('ok', t(okKey));
      refresh();
    } catch (e) {
      if (!(e instanceof ApiError && e.code === 'CANCELLED')) toast('error', errorText(t, e));
    } finally {
      setBusy(false);
    }
  };

  const countdown =
    phase === 'scheduled'
      ? { label: t('gw.dash.opensIn'), ms: left(dto.opensAt) }
      : phase === 'open'
        ? { label: t('gw.dash.closesIn'), ms: left(dto.cutoffAt) }
        : phase === 'closed' || phase === 'ready'
          ? { label: t('gw.dash.launchIn'), ms: left(dto.launchAt ?? dto.drawAt) }
          : null;

  const steps: Array<[boolean, string]> = [
    [phase !== 'scheduled', t('gw.steps.open')],
    [dto.steps.published, t(dto.mode === 'demo' ? 'gw.steps.publishedDemo' : 'gw.steps.published')],
    [dto.steps.closed, t('gw.steps.closed')],
    [dto.steps.listPublished, t(dto.mode === 'demo' ? 'gw.steps.listDemo' : 'gw.steps.list')],
    [dto.steps.ready, t('gw.steps.ready')],
    [dto.steps.drawn, t('gw.steps.drawn')],
  ];
  const note = dto.autopilot?.note;

  const changeLogo = async () => {
    try {
      const r = await api<{ image: { id: string }; dataUrl: string | null } | null>(
        'giveaway.pickImage',
        { purpose: 'logo' },
      );
      if (!r?.image) return;
      rememberImage(r.image.id, r.dataUrl);
      await act('giveaway.banner', { seasonId, logoId: r.image.id }, () => t('gw.banner.saved'));
    } catch (e) {
      toast('error', errorText(t, e));
    }
  };

  return (
    <div className="grid gap-5">
      {/* ---------------------------------------------------------------- hero */}
      <section className="qr-panel overflow-hidden">
        <div className="grid md:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
          <div className="relative min-h-[220px] bg-deck">
            {imageUrl ? (
              <img src={imageUrl} alt="" className="absolute inset-0 h-full w-full object-cover" />
            ) : (
              <div className="absolute inset-0 flex items-center justify-center text-ink-faint">
                <ImagePlus size={36} />
              </div>
            )}
            <div className="absolute inset-0 bg-gradient-to-t from-void/90 via-void/20 to-transparent" />
            <div className="absolute bottom-3 left-4 right-4">
              <PhaseBadge phase={phase} label={t(`gw.phase.${phase}`)} />
            </div>
          </div>
          <div className="p-5">
            <h2 className="qr-title text-[16px] text-cyan">{dto.name}</h2>
            <div className="mt-1 text-[15px] font-semibold text-warn">{dto.prize?.name}</div>
            {dto.prize?.description && (
              <p className="mt-1 text-[12.5px] text-ink-dim">{dto.prize.description}</p>
            )}
            {dto.prize?.value && (
              <p className="mt-1 text-[12px] text-ink-faint">
                {t('banner.value', { value: dto.prize.value })}
              </p>
            )}
            <div className="mt-4 grid grid-cols-2 gap-3 md:grid-cols-4">
              <Stat
                icon={CalendarClock}
                label={t('gw.dash.opening')}
                value={dto.opensAt ? dateTime(dto.opensAt) : '—'}
              />
              <Stat
                icon={Lock}
                label={t('gw.dash.cutoff')}
                value={dto.cutoffAt ? dateTime(dto.cutoffAt) : '—'}
              />
              <Stat
                icon={Rocket}
                label={t('gw.dash.draw')}
                value={dto.drawAt ? dateTime(dto.drawAt) : '—'}
              />
              <Stat
                icon={Radio}
                label={t('gw.dash.obs')}
                value={
                  dto.obs.running
                    ? t('gw.dash.obsSources', { count: dto.obs.bannerClients })
                    : t('gw.dash.obsOff')
                }
                tone={dto.obs.running && dto.obs.bannerClients > 0 ? 'ok' : undefined}
              />
            </div>
            <div className="mt-4 grid grid-cols-3 gap-3">
              <div className="rounded border border-cyan/20 bg-cyan/5 p-3">
                <div className="text-[11px] uppercase tracking-[0.12em] text-ink-faint">
                  {countdown?.label ?? t('gw.dash.status')}
                </div>
                <div className="qr-num mt-1 text-[22px] text-cyan">
                  {countdown ? formatCountdown(countdown.ms) : t(`gw.phase.${phase}`)}
                </div>
              </div>
              <div className="rounded border border-cyan/20 p-3">
                <div className="flex items-center gap-1.5 text-[11px] uppercase tracking-[0.12em] text-ink-faint">
                  <Users size={12} /> {t('gw.dash.participants')}
                </div>
                <div className="qr-num mt-1 text-[22px] text-ink">{num(dto.participants)}</div>
              </div>
              <div className="rounded border border-cyan/20 p-3">
                <div className="flex items-center gap-1.5 text-[11px] uppercase tracking-[0.12em] text-ink-faint">
                  <Ticket size={12} /> {t('gw.dash.tickets')}
                </div>
                <div className="qr-num mt-1 text-[22px] text-ink">
                  {num(Number(dto.totalDrawTickets))}
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* ------------------------------------------------------- main actions */}
      {phase !== 'drawn' && phase !== 'cancelled' && (
        <Panel>
          <div className="grid gap-4 md:grid-cols-[1fr_auto] md:items-center">
            <ul className="grid gap-1 text-[12.5px] md:grid-cols-2">
              {steps.map(([done, text]) => (
                <li
                  key={text}
                  className={`flex items-center gap-1.5 ${done ? 'text-ok' : 'text-ink-faint'}`}
                >
                  {done ? <CheckCircle2 size={14} /> : <Circle size={14} />} {text}
                </li>
              ))}
            </ul>
            <div className="flex flex-col items-stretch gap-2">
              <button
                type="button"
                className="qr-btn justify-center"
                disabled={!canClose || busy}
                title={
                  phase === 'open' && !canClose
                    ? t('gw.dash.closeWhen', { at: dto.cutoffAt ? dateTime(dto.cutoffAt) : '' })
                    : undefined
                }
                onClick={() => void run('giveaway.closeEntries', 'gw.dash.closed')}
              >
                <Lock size={15} /> {t('gw.dash.close')}
              </button>
              <button
                type="button"
                className="qr-btn qr-btn-violet justify-center px-8 py-3 text-[16px] tracking-[0.12em]"
                disabled={!canLaunch || busy}
                onClick={() => void run('giveaway.launch', 'gw.dash.launched')}
              >
                <Rocket size={20} /> {t('gw.dash.launch')}
              </button>
              <label className="flex items-center justify-center gap-2 text-[12px] text-ink-dim">
                <input
                  type="checkbox"
                  checked={hideBanner}
                  onChange={(e) => setHideBanner(e.target.checked)}
                />
                {t('gw.dash.hideOnLaunch')}
              </label>
            </div>
          </div>
          <p role="status" className="mt-3 text-[12.5px] text-ink-dim">
            {actionHelp()}
          </p>
          {note && note !== 'ok' && (
            <p
              className={`mt-3 rounded border px-3 py-2 text-[12.5px] ${note === 'waiting_bot' || note === 'publish_failed' ? 'border-warn/50 bg-warn/10 text-warn' : 'border-crit/50 bg-crit/10 text-crit'}`}
            >
              {t(`gw.note.${note}`, { detail: dto.autopilot?.detail ?? '' })}
            </p>
          )}
        </Panel>
      )}

      {phase !== 'drawn' && (
        <Panel title={t('gw.control.title')}>
          <p className="text-[12.5px] text-ink-dim">
            {t(
              phase === 'cancelled'
                ? 'gw.control.cancelled'
                : dto.launching
                  ? 'gw.control.fetching'
                  : dto.launchPaused
                    ? 'gw.control.paused'
                    : 'gw.control.help',
            )}
            {dto.walletEnabled && phase !== 'cancelled' && ' ' + t('gw.control.wallet')}
          </p>
          <fieldset disabled={controlBusy} className="mt-3 grid gap-3">
            <input
              className="qr-input"
              placeholder={t('gw.schedule.reason')}
              value={controlReason}
              maxLength={500}
              onChange={(e) => setControlReason(e.target.value)}
            />
            <div className="flex flex-wrap gap-2">
              {!dto.launching && phase !== 'scheduled' && phase !== 'cancelled' && (
                <button
                  type="button"
                  className="qr-btn"
                  disabled={controlReason.trim().length < 3}
                  onClick={() => void control(dto.launchPaused ? 'resume' : 'pause')}
                >
                  {t(dto.launchPaused ? 'gw.control.resume' : 'gw.control.pause')}
                </button>
              )}
              {phase !== 'cancelled' ? (
                <button
                  type="button"
                  className="qr-btn qr-btn-danger"
                  disabled={controlReason.trim().length < 3}
                  onClick={() => void control('cancel')}
                >
                  {t('gw.control.cancel')}
                </button>
              ) : (
                <button
                  type="button"
                  className="qr-btn qr-btn-danger"
                  disabled={controlReason.trim().length < 3}
                  onClick={() => void control('archive')}
                >
                  {t('gw.control.archive')}
                </button>
              )}
            </div>
          </fieldset>
        </Panel>
      )}

      {['scheduled', 'open', 'closed', 'ready'].includes(phase) && !dto.launching && (
        <ScheduleControls key={seasonId} dto={dto} />
      )}

      {/* ---------------------------------------------------------- podium */}
      {phase === 'drawn' && (
        <Panel title={t('gw.podium.title')}>
          {dto.podium ? (
            <div className="grid items-end gap-3 md:grid-cols-3">
              {[2, 1, 3].map((rank) => {
                const c = dto.podium!.find((x) => x.rank === rank);
                if (!c) return <div key={rank} />;
                const h = rank === 1 ? 'h-36' : rank === 2 ? 'h-28' : 'h-24';
                return (
                  <div key={rank} className="flex flex-col items-center gap-2">
                    <div className="text-[26px]">
                      {rank === 1 ? '🥇' : rank === 2 ? '🥈' : '🥉'}
                    </div>
                    <div className="text-[15px] font-semibold text-ink">{c.name}</div>
                    <div
                      className={`flex w-full items-start justify-center rounded-t border border-b-0 pt-2 text-[12px] ${h} ${rank === 1 ? 'border-warn/60 bg-warn/10 text-warn' : 'border-cyan/30 bg-cyan/5 text-ink-dim'}`}
                    >
                      {t(rank === 1 ? 'gw.podium.winner' : 'gw.podium.reserve', { n: rank - 1 })}
                    </div>
                  </div>
                );
              })}
            </div>
          ) : (
            <p className="text-[13px] text-ink-dim">{t('gw.podium.racing')}</p>
          )}
          {dto.podium && (
            <p className="mt-3 text-[12px] text-ink-faint">
              {t('gw.podium.prizeHelp')}
              {dto.prizeStatus && ` · ${t(`gw.history.prize.${dto.prizeStatus}`, { name: '' })}`}
            </p>
          )}
        </Panel>
      )}

      {/* ------------------------------------- prize delivery (under the podium) */}
      {dto.seasonId !== null && <PrizeDelivery seasonId={dto.seasonId} />}

      {/* ---------------------------------------------------- announcement */}
      <Panel
        title={t('gw.banner.title')}
        subtitle={t('gw.banner.intro')}
        action={<PreviewModeSwitch value={mode} onChange={setMode} />}
      >
        <BannerPreview
          previewMode={mode}
          name={tpl.headline || dto.name || ''}
          prize={dto.prize?.name ?? ''}
          description={dto.prize?.description}
          value={dto.prize?.value}
          entryCommands={dto.walletEnabled ? dto.entryCommands : undefined}
          instructions={dto.prize?.instructions}
          phase={phase}
          mode={dto.mode}
          timezone={dto.timezone}
          cutoffAt={dto.cutoffAt}
          drawAt={dto.drawAt}
          participants={dto.participants}
          totalTickets={dto.totalDrawTickets}
          template={tpl}
          imageSrc={imageUrl}
          logoSrc={logoUrl}
          now={now}
        />
        <div className="mt-3 flex flex-wrap items-center gap-2">
          <span
            className={`rounded-full border px-2.5 py-0.5 text-[11.5px] ${dto.bannerShowing ? 'border-ok/50 text-ok' : 'border-ink-faint/40 text-ink-faint'}`}
          >
            {t(dto.bannerShowing ? 'gw.banner.onAir' : 'gw.banner.offAir')}
            {dto.bannerNextChangeAt &&
              ` · ${t(dto.bannerShowing ? 'gw.banner.until' : 'gw.banner.next', { at: dateTime(dto.bannerNextChangeAt) })}`}
          </span>
          <button
            type="button"
            className="qr-btn"
            onClick={() => void act('giveaway.banner', { seasonId, visible: !dto.bannerVisible })}
          >
            {dto.bannerVisible ? <EyeOff size={14} /> : <Eye size={14} />}{' '}
            {t(dto.bannerVisible ? 'gw.banner.hide' : 'gw.banner.show')}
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
            <MonitorPlay size={14} /> {t('gw.banner.preview')}
          </button>
          <button
            type="button"
            className="qr-btn"
            onClick={() => void act('giveaway.exportBanner', { variant: 'overlay' })}
          >
            <Download size={14} /> {t('gw.banner.pngOverlay')}
          </button>
          <button
            type="button"
            className="qr-btn"
            onClick={() => void act('giveaway.exportBanner', { variant: 'poster' })}
          >
            <Download size={14} /> {t('gw.banner.pngPoster')}
          </button>
          <button type="button" className="qr-btn" onClick={() => void changeLogo()}>
            <ImagePlus size={14} /> {t(dto.logo ? 'gw.banner.changeLogo' : 'gw.banner.addLogo')}
          </button>
          {dto.logo && (
            <button
              type="button"
              className="qr-btn"
              onClick={() => void act('giveaway.banner', { seasonId, logoId: null })}
            >
              {t('gw.banner.removeLogo')}
            </button>
          )}
        </div>
        <p className="mt-2 text-[12px] text-ink-faint">{t('gw.banner.where')}</p>
        {dto.display && (
          <div className="mt-3">
            <DisplayControls
              value={dto.display}
              onChange={(display) => void act('giveaway.banner', { seasonId, display })}
            />
          </div>
        )}
        {edit === null ? (
          <button
            type="button"
            className="qr-btn mt-3"
            onClick={() => setEdit(dto.template ?? DEFAULT_BANNER_TEMPLATE)}
          >
            {t('gw.banner.edit')}
          </button>
        ) : (
          <div className="mt-4">
            <fieldset disabled={savingBanner}>
              <BannerEditor value={edit} onChange={setEdit} />
            </fieldset>
            <div className="mt-3 flex gap-2">
              <button
                type="button"
                className="qr-btn qr-btn-violet"
                disabled={savingBanner}
                onClick={async () => {
                  setSavingBanner(true);
                  try {
                    const r = await act<SimpleGiveawayDto>(
                      'giveaway.banner',
                      { seasonId, template: edit },
                      () => t('gw.banner.saved'),
                    );
                    if (r?.seasonId === seasonId && r.mode === dto.mode) setEdit(null);
                  } finally {
                    setSavingBanner(false);
                  }
                }}
              >
                {t('gw.banner.save')}
              </button>
              <button
                type="button"
                className="qr-btn"
                disabled={savingBanner}
                onClick={() => setEdit(null)}
              >
                {t('gw.banner.cancel')}
              </button>
            </div>
            <p className="mt-2 text-[11.5px] text-ink-faint">{t('gw.banner.cosmetic')}</p>
          </div>
        )}
      </Panel>
    </div>
  );
}

function Stat({
  icon: Icon,
  label,
  value,
  tone,
}: {
  icon: typeof Lock;
  label: string;
  value: string;
  tone?: 'ok';
}) {
  return (
    <div className="min-w-0">
      <div className="flex items-center gap-1.5 text-[11px] uppercase tracking-[0.12em] text-ink-faint">
        <Icon size={12} /> {label}
      </div>
      <div className={`mt-0.5 break-words text-[13px] ${tone === 'ok' ? 'text-ok' : 'text-ink'}`}>
        {value}
      </div>
    </div>
  );
}

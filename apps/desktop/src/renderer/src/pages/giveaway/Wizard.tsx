/**
 * QR-043: «Abrir sorteo» wizard — 1 prize, 2 dates, 3 announcement, 4 review.
 * Nothing is created until the final, natively confirmed «Abrir sorteo».
 */
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  ArrowLeft,
  ArrowRight,
  CalendarClock,
  Gift,
  ImagePlus,
  Megaphone,
  Sparkles,
  X,
} from 'lucide-react';
import {
  DEFAULT_BANNER_TEMPLATE,
  parseZonedLocal,
  type BannerDisplay,
  type BannerTemplate,
} from '@quantum-race/shared';
import { Panel } from '../../components/Panel';
import { api, ApiError } from '../../lib/api';
import { useUi } from '../../lib/store';
import type { SimpleGiveawayDto } from '../../../../shared/ipc';
import { BannerEditor, BannerPreview, PreviewModeSwitch, type PreviewMode } from './BannerEditor';
import { DisplayControls } from './DisplayControls';
import { errorText, rememberImage, useImage, useNow } from './common';

const MIN_LEAD_MS = 15 * 60_000;
const MIN_GAP_MS = 120_000;
type Img = { id: string; width: number; height: number } | null;

export function Wizard({
  dto,
  seedTemplate,
  onDone,
  onCancel,
}: {
  dto: SimpleGiveawayDto;
  seedTemplate: BannerTemplate | null;
  onDone: () => void;
  onCancel?: () => void;
}) {
  const { t } = useTranslation();
  const toast = useUi((s) => s.toast);
  const refresh = useUi((s) => s.refresh);
  const now = useNow(5000);
  const [step, setStep] = useState(0);
  const [name, setName] = useState('');
  const [prize, setPrize] = useState({ name: '', description: '', value: '', instructions: '' });
  const [opening, setOpening] = useState(dto.suggest.openingLocal);
  const [cutoff, setCutoff] = useState(dto.suggest.cutoffLocal);
  const [draw, setDraw] = useState(dto.suggest.drawLocal);
  const [tpl, setTpl] = useState<BannerTemplate>(seedTemplate ?? DEFAULT_BANNER_TEMPLATE);
  const [display, setDisplay] = useState<BannerDisplay>({
    mode: 'permanent',
    seconds: 20,
    everyMinutes: 15,
  });
  const [img, setImg] = useState<Img>(null);
  const [logo, setLogo] = useState<Img>(dto.lastLogo);
  const [mode, setMode] = useState<PreviewMode>('overlay');
  const [busy, setBusy] = useState(false);
  const imgUrl = useImage(img?.id);
  const logoUrl = useImage(logo?.id);

  const tz = dto.timezone;
  const o = opening ? parseZonedLocal(opening, tz) : ({ ok: true, utc: now } as const);
  const c = parseZonedLocal(cutoff, tz);
  const d = parseZonedLocal(draw, tz);
  const openAt = o.ok ? Math.max(o.utc, now) : now;
  const dateProblem = !o.ok
    ? t(`gw.err.opening.${o.reason}`)
    : !c.ok
      ? t(`gw.err.cutoff.${c.reason}`)
      : !d.ok
        ? t(`gw.err.draw.${d.reason}`)
        : c.utc < openAt + MIN_LEAD_MS
          ? t('gw.err.cutoff.too_soon')
          : d.utc < c.utc + MIN_GAP_MS
            ? t('gw.err.draw.before_cutoff')
            : null;
  const infoProblem = !name.trim()
    ? t('gw.wizard.needName')
    : !prize.name.trim()
      ? t('gw.wizard.needPrize')
      : null;
  const problems = [infoProblem, dateProblem, null, null];

  const pick = async (purpose: 'image' | 'logo') => {
    try {
      const r = await api<{ image: Img; dataUrl: string | null } | null>('giveaway.pickImage', {
        purpose,
      });
      if (r?.image) {
        rememberImage(r.image.id, r.dataUrl);
        if (purpose === 'image') setImg(r.image);
        else setLogo(r.image);
      }
    } catch (e) {
      toast('error', errorText(t, e));
    }
  };

  const open = async () => {
    setBusy(true);
    try {
      await api('giveaway.openSimple', {
        mode: dto.mode,
        name: name.trim(),
        prize: {
          name: prize.name.trim(),
          description: prize.description.trim(),
          value: prize.value.trim(),
          instructions: prize.instructions.trim(),
        },
        openingLocal: opening,
        cutoffLocal: cutoff,
        drawLocal: draw,
        template: tpl,
        display,
        imageId: img?.id ?? null,
        logoId: logo?.id ?? null,
      });
      toast('ok', t(opening ? 'gw.wizard.scheduled' : 'gw.wizard.opened'));
      refresh();
      onDone();
    } catch (e) {
      if (!(e instanceof ApiError && e.code === 'CANCELLED')) toast('error', errorText(t, e));
    } finally {
      setBusy(false);
    }
  };

  const fmt = (r: { ok: boolean; utc?: number }) =>
    r.ok && 'utc' in r && r.utc !== undefined
      ? new Intl.DateTimeFormat(undefined, {
          timeZone: tz,
          dateStyle: 'full',
          timeStyle: 'short',
        }).format(r.utc)
      : '—';

  const preview = (
    <BannerPreview
      previewMode={mode}
      name={tpl.headline || name || t('gw.wizard.namePh')}
      prize={prize.name || t('gw.wizard.prizePh')}
      description={prize.description}
      value={prize.value}
      entryCommands={dto.walletEnabled ? dto.entryCommands : undefined}
      instructions={prize.instructions}
      phase={opening ? 'scheduled' : 'open'}
      mode={dto.mode}
      timezone={tz}
      cutoffAt={c.ok ? c.utc : null}
      drawAt={d.ok ? d.utc : null}
      participants={0}
      totalTickets="0"
      template={tpl}
      imageSrc={imgUrl}
      logoSrc={logoUrl}
      now={now}
    />
  );

  const STEPS = [
    { icon: Gift, key: 'prize' },
    { icon: CalendarClock, key: 'dates' },
    { icon: Megaphone, key: 'banner' },
    { icon: Sparkles, key: 'review' },
  ] as const;
  const label = 'flex flex-col gap-1 text-[12px] text-ink-dim';

  return (
    <Panel
      title={t('gw.wizard.title')}
      subtitle={t('gw.wizard.intro')}
      action={
        onCancel && (
          <button type="button" className="qr-btn" onClick={onCancel}>
            <X size={14} /> {t('gw.wizard.close')}
          </button>
        )
      }
    >
      <ol className="mb-5 grid grid-cols-4 gap-2">
        {STEPS.map((s, i) => (
          <li key={s.key}>
            <button
              type="button"
              disabled={i > step && problems.slice(0, i).some(Boolean)}
              onClick={() => setStep(i)}
              className={`flex w-full items-center gap-2 rounded border px-3 py-2 text-left text-[12.5px] ${i === step ? 'border-cyan/60 bg-cyan/10 text-cyan' : i < step ? 'border-ok/40 text-ok' : 'border-cyan/15 text-ink-faint'}`}
            >
              <s.icon size={16} />
              <span>
                {i + 1}. {t(`gw.wizard.step.${s.key}`)}
              </span>
            </button>
          </li>
        ))}
      </ol>

      {step === 0 && (
        <div className="grid gap-3 md:grid-cols-2">
          <label className={label}>
            {t('gw.wizard.name')}
            <input
              className="qr-input"
              value={name}
              maxLength={80}
              placeholder={t('gw.wizard.namePh')}
              onChange={(e) => setName(e.target.value)}
            />
          </label>
          <label className={label}>
            {t('gw.wizard.prizeName')}
            <input
              className="qr-input"
              value={prize.name}
              maxLength={120}
              placeholder={t('gw.wizard.prizePh')}
              onChange={(e) => setPrize({ ...prize, name: e.target.value })}
            />
          </label>
          <label className={`${label} md:col-span-2`}>
            {t('gw.wizard.description')}
            <textarea
              className="qr-input min-h-[72px]"
              value={prize.description}
              maxLength={400}
              placeholder={t('gw.wizard.descriptionPh')}
              onChange={(e) => setPrize({ ...prize, description: e.target.value })}
            />
          </label>
          <label className={label}>
            {t('gw.wizard.value')}
            <input
              className="qr-input"
              value={prize.value}
              maxLength={40}
              placeholder={t('gw.wizard.valuePh')}
              onChange={(e) => setPrize({ ...prize, value: e.target.value })}
            />
          </label>
          <label className={label}>
            {t('gw.wizard.instructions')}
            <input
              className="qr-input"
              value={prize.instructions}
              maxLength={160}
              placeholder={
                dto.walletEnabled ? t('banner.walletHowTo', dto.entryCommands) : t('banner.howTo')
              }
              onChange={(e) => setPrize({ ...prize, instructions: e.target.value })}
            />
          </label>
          <div className="flex flex-wrap items-center gap-3 md:col-span-2">
            <button type="button" className="qr-btn" onClick={() => void pick('image')}>
              <ImagePlus size={15} /> {img ? t('gw.wizard.changeImage') : t('gw.wizard.pickImage')}
            </button>
            {img && (
              <button type="button" className="qr-btn" onClick={() => setImg(null)}>
                <X size={14} /> {t('gw.wizard.removeImage')}
              </button>
            )}
            <button type="button" className="qr-btn" onClick={() => void pick('logo')}>
              <ImagePlus size={15} /> {logo ? t('gw.wizard.changeLogo') : t('gw.wizard.pickLogo')}
            </button>
            {logo && (
              <button type="button" className="qr-btn" onClick={() => setLogo(null)}>
                <X size={14} /> {t('gw.wizard.removeLogo')}
              </button>
            )}
            <span className="text-[12px] text-ink-faint">{t('gw.wizard.imageHelp')}</span>
          </div>
          {imgUrl && (
            <img
              src={imgUrl}
              alt=""
              className="max-h-40 rounded border border-cyan/20 object-contain md:col-span-2"
            />
          )}
        </div>
      )}

      {step === 1 && (
        <div className="grid gap-4">
          <div className="grid gap-3 md:grid-cols-3">
            <div className={label}>
              {t('gw.wizard.opening')}
              <div className="flex gap-2">
                <select
                  className="qr-input w-auto"
                  value={opening ? 'later' : 'now'}
                  onChange={(e) =>
                    setOpening(
                      e.target.value === 'now'
                        ? ''
                        : dto.suggest.cutoffLocal.slice(0, 11) + '12:00',
                    )
                  }
                >
                  <option value="now">{t('gw.wizard.openNow')}</option>
                  <option value="later">{t('gw.wizard.openLater')}</option>
                </select>
                {opening && (
                  <input
                    type="datetime-local"
                    className="qr-input"
                    value={opening}
                    onChange={(e) => setOpening(e.target.value)}
                  />
                )}
              </div>
            </div>
            <label className={label}>
              {t('gw.wizard.cutoff')}
              <input
                type="datetime-local"
                className="qr-input"
                value={cutoff}
                onChange={(e) => setCutoff(e.target.value)}
              />
            </label>
            <label className={label}>
              {t('gw.wizard.draw')}
              <input
                type="datetime-local"
                className="qr-input"
                value={draw}
                onChange={(e) => setDraw(e.target.value)}
              />
            </label>
          </div>
          <p className="text-[12px] text-ink-faint">{t('gw.wizard.datesHelp', { tz })}</p>
          {dateProblem && <p className="text-[12.5px] text-crit">{dateProblem}</p>}
          <ul className="grid gap-1 rounded border border-cyan/15 p-3 text-[13px]">
            <li>
              <span className="text-ink-faint">{t('gw.wizard.opening')}:</span>{' '}
              {opening ? fmt(o) : t('gw.now')}
            </li>
            <li>
              <span className="text-ink-faint">{t('gw.wizard.cutoff')}:</span> {fmt(c)}
            </li>
            <li>
              <span className="text-ink-faint">{t('gw.wizard.draw')}:</span> {fmt(d)}
            </li>
          </ul>
        </div>
      )}

      {step === 2 && (
        <div className="grid gap-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[12.5px] text-ink-dim">{t('gw.wizard.bannerHelp')}</span>
            <PreviewModeSwitch value={mode} onChange={setMode} />
          </div>
          {preview}
          <BannerEditor value={tpl} onChange={setTpl} />
          <DisplayControls value={display} onChange={setDisplay} />
        </div>
      )}

      {step === 3 && (
        <div className="grid gap-4">
          {preview}
          <div className="grid gap-1 rounded border border-cyan/15 p-3 text-[13px]">
            <div>
              <span className="text-ink-faint">{t('gw.wizard.name')}:</span> {name}
            </div>
            <div>
              <span className="text-ink-faint">{t('gw.wizard.prizeName')}:</span> {prize.name}
            </div>
            <div>
              <span className="text-ink-faint">{t('gw.wizard.opening')}:</span>{' '}
              {opening ? fmt(o) : t('gw.now')}
            </div>
            <div>
              <span className="text-ink-faint">{t('gw.wizard.cutoff')}:</span> {fmt(c)}
            </div>
            <div>
              <span className="text-ink-faint">{t('gw.wizard.draw')}:</span> {fmt(d)}
            </div>
          </div>
          <p className="text-[12.5px] text-ink-dim">
            {t(dto.mode === 'demo' ? 'gw.wizard.noteDemo' : 'gw.wizard.note')}
          </p>
        </div>
      )}

      <div className="mt-5 flex flex-wrap items-center gap-2">
        {step > 0 && (
          <button type="button" className="qr-btn" onClick={() => setStep(step - 1)}>
            <ArrowLeft size={14} /> {t('gw.wizard.back')}
          </button>
        )}
        {problems[step] && <span className="text-[12.5px] text-warn">{problems[step]}</span>}
        <div className="ml-auto">
          {step < 3 ? (
            <button
              type="button"
              className="qr-btn qr-btn-violet"
              disabled={!!problems[step]}
              onClick={() => setStep(step + 1)}
            >
              {t('gw.wizard.next')} <ArrowRight size={14} />
            </button>
          ) : (
            <button
              type="button"
              className="qr-btn qr-btn-violet px-6 py-2.5 text-[14px]"
              disabled={busy || !!infoProblem || !!dateProblem}
              onClick={() => void open()}
            >
              <Sparkles size={18} /> {t(opening ? 'gw.wizard.schedule' : 'gw.wizard.open')}
            </button>
          )}
        </div>
      </div>
    </Panel>
  );
}

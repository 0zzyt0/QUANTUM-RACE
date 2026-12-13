/**
 * QR-043: banner designer — presets, text, image, style, visible elements and
 * saved designs, with a live 1920×1080 preview in three modes.
 */
import { useEffect, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Copy, Save, Trash2 } from 'lucide-react';
import {
  BANNER_ANIMATIONS,
  BANNER_FONTS,
  BANNER_FRAMES,
  BANNER_IMAGE_SIDES,
  BANNER_LAYOUTS,
  BANNER_PRESETS,
  BANNER_TEXT_POSITIONS,
  applyBannerPreset,
  type BannerTemplate,
} from '@quantum-race/shared';
import { GiveawayBanner, type GiveawayBannerProps } from '@quantum-race/ui';
import { api } from '../../lib/api';
import { useAction } from '../../lib/useApi';
import type { SavedTemplateDto } from '../../../../shared/ipc';

export type PreviewMode = 'overlay' | 'poster' | 'compact';

/** 1920×1080 banner shown at the width of its box, over a checkerboard (transparency). */
export function BannerPreview(props: GiveawayBannerProps & { previewMode?: PreviewMode }) {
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
  const mode = props.previewMode ?? 'overlay';
  const template: BannerTemplate =
    mode === 'compact' ? { ...props.template, layout: 'compact' } : props.template;
  return (
    <div
      ref={setBox}
      className="relative w-full min-w-0 overflow-hidden rounded border border-cyan/20"
      style={{
        height: 1080 * scale,
        backgroundColor: '#1b2230',
        backgroundImage:
          mode === 'poster'
            ? undefined
            : 'linear-gradient(45deg,#232b3a 25%,transparent 25%),linear-gradient(-45deg,#232b3a 25%,transparent 25%),linear-gradient(45deg,transparent 75%,#232b3a 75%),linear-gradient(-45deg,transparent 75%,#232b3a 75%)',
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
        <GiveawayBanner
          {...props}
          template={template}
          variant={mode === 'poster' ? 'poster' : 'overlay'}
        />
      </div>
    </div>
  );
}

export function PreviewModeSwitch({
  value,
  onChange,
}: {
  value: PreviewMode;
  onChange: (m: PreviewMode) => void;
}) {
  const { t } = useTranslation();
  return (
    <div className="flex gap-1 rounded border border-cyan/20 p-0.5 text-[12px]">
      {(['overlay', 'poster', 'compact'] as const).map((m) => (
        <button
          key={m}
          type="button"
          className={`rounded px-2 py-1 ${value === m ? 'bg-cyan/15 text-cyan' : 'text-ink-dim'}`}
          onClick={() => onChange(m)}
          title={t(`gw.preview.${m}Help`)}
        >
          {t(`gw.preview.${m}`)}
        </button>
      ))}
    </div>
  );
}

const TABS = ['presets', 'text', 'image', 'style', 'elements', 'saved'] as const;
type Tab = (typeof TABS)[number];

function Field({ label, children }: { label: ReactNode; children: ReactNode }) {
  return (
    <label className="flex min-w-0 flex-col gap-1 text-[12px] text-ink-dim">
      {label}
      {children}
    </label>
  );
}

export function BannerEditor({
  value,
  onChange,
}: {
  value: BannerTemplate;
  onChange: (t: BannerTemplate) => void;
}) {
  const { t } = useTranslation();
  const act = useAction();
  const [tab, setTab] = useState<Tab>('presets');
  const [saved, setSaved] = useState<SavedTemplateDto[]>([]);
  const [saveName, setSaveName] = useState('');
  useEffect(() => {
    void api<SavedTemplateDto[]>('giveaway.templates', {})
      .then(setSaved)
      .catch(() => setSaved([]));
  }, []);
  const set = <K extends keyof BannerTemplate>(k: K, v: BannerTemplate[K]) =>
    onChange({ ...value, [k]: v });
  const range = (
    k:
      | 'titleSize'
      | 'letterSpacing'
      | 'outline'
      | 'shadow'
      | 'glow'
      | 'backgroundOpacity'
      | 'gradient'
      | 'borderWidth'
      | 'radius'
      | 'imageZoom'
      | 'imageX'
      | 'imageY'
      | 'brightness'
      | 'contrast',
    min: number,
    max: number,
    step = 1,
  ) => (
    <Field label={`${t(`gw.tpl.${k}`)}: ${value[k]}`}>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value[k]}
        onChange={(e) => set(k, Number(e.target.value))}
      />
    </Field>
  );
  const select = <K extends keyof BannerTemplate>(
    k: K,
    options: readonly string[],
    labelKey: string,
  ) => (
    <Field label={t(`gw.tpl.${String(k)}`)}>
      <select
        className="qr-input"
        value={String(value[k])}
        onChange={(e) => set(k, e.target.value as BannerTemplate[K])}
      >
        {options.map((o) => (
          <option key={o} value={o}>
            {t(`${labelKey}.${o}`)}
          </option>
        ))}
      </select>
    </Field>
  );
  const color = (k: 'textColor' | 'accent' | 'secondary' | 'background' | 'outlineColor') => (
    <Field label={t(`gw.tpl.${k}`)}>
      <input
        type="color"
        className="h-8 w-full cursor-pointer rounded border border-cyan/20 bg-transparent"
        value={value[k]}
        onChange={(e) => set(k, e.target.value.toUpperCase())}
      />
    </Field>
  );
  const check = (k: keyof BannerTemplate) => (
    <label key={String(k)} className="flex items-center gap-2 text-[12.5px] text-ink-dim">
      <input
        type="checkbox"
        checked={Boolean(value[k])}
        onChange={(e) => set(k, e.target.checked as BannerTemplate[typeof k])}
      />
      {t(`gw.tpl.${String(k)}`)}
    </label>
  );

  return (
    <div>
      <div className="mb-3 flex flex-wrap gap-1 border-b border-cyan/15 pb-2">
        {TABS.map((x) => (
          <button
            key={x}
            type="button"
            className={`rounded px-2.5 py-1 text-[12.5px] ${tab === x ? 'bg-cyan/15 text-cyan' : 'text-ink-dim hover:text-ink'}`}
            onClick={() => setTab(x)}
          >
            {t(`gw.tab.${x}`)}
          </button>
        ))}
      </div>

      {tab === 'presets' && (
        <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
          {BANNER_PRESETS.map((p) => (
            <button
              key={p}
              type="button"
              className="qr-btn h-auto flex-col items-start py-2 text-left"
              onClick={() => onChange(applyBannerPreset(value, p))}
            >
              <span className="text-[13px] text-ink">{t(`gw.presets.${p}`)}</span>
              <span className="text-[11px] font-normal text-ink-faint">
                {t(`gw.presets.${p}Help`)}
              </span>
            </button>
          ))}
          <div className="rounded border border-dashed border-cyan/20 p-2 text-[12px] text-ink-faint">
            <span className="text-ink-dim">{t('gw.presets.custom')}</span>
            <br />
            {t('gw.presets.customHelp')}
          </div>
        </div>
      )}

      {tab === 'text' && (
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
          <div className="col-span-2 md:col-span-3">
            <Field label={t('gw.tpl.headline')}>
              <input
                className="qr-input"
                value={value.headline}
                maxLength={80}
                placeholder={t('gw.tpl.headlineHint')}
                onChange={(e) => set('headline', e.target.value)}
              />
            </Field>
          </div>
          {select('font', BANNER_FONTS, 'gw.fonts')}
          <Field label={t('gw.tpl.customFont')}>
            <input
              className="qr-input"
              value={value.customFont}
              maxLength={40}
              placeholder="Arial Black"
              onChange={(e) => set('customFont', e.target.value.replace(/[^A-Za-z0-9 _-]/g, ''))}
            />
          </Field>
          <Field label={t('gw.tpl.weight')}>
            <select
              className="qr-input"
              value={value.weight}
              onChange={(e) => set('weight', Number(e.target.value) as BannerTemplate['weight'])}
            >
              {[400, 500, 600, 700].map((w) => (
                <option key={w} value={w}>
                  {t(`gw.weights.${w}`)}
                </option>
              ))}
            </select>
          </Field>
          {range('titleSize', 28, 140)}
          {range('letterSpacing', -2, 20, 0.5)}
          {select('align', ['left', 'center', 'right'], 'gw.aligns')}
          {select('textPosition', BANNER_TEXT_POSITIONS, 'gw.positions')}
          {color('textColor')}
          {range('outline', 0, 6)}
          {color('outlineColor')}
          {range('shadow', 0, 40)}
          {range('glow', 0, 60)}
          <p className="col-span-2 text-[11.5px] text-ink-faint md:col-span-3">
            {t('gw.tpl.fontsNote')}
          </p>
        </div>
      )}

      {tab === 'image' && (
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
          {select('imageSide', BANNER_IMAGE_SIDES, 'gw.sides')}
          {select('imageFit', ['cover', 'contain'], 'gw.fits')}
          {range('imageZoom', 1, 3, 0.05)}
          {range('imageX', 0, 100)}
          {range('imageY', 0, 100)}
          {range('brightness', 50, 150)}
          {range('contrast', 50, 150)}
          {range('gradient', 0, 100)}
          <p className="col-span-2 text-[11.5px] text-ink-faint md:col-span-3">
            {t('gw.tpl.cropNote')}
          </p>
        </div>
      )}

      {tab === 'style' && (
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3">
          {select('layout', BANNER_LAYOUTS, 'gw.layouts')}
          {select('frame', BANNER_FRAMES, 'gw.frames')}
          {select('animation', BANNER_ANIMATIONS, 'gw.animations')}
          {color('accent')}
          {color('secondary')}
          {color('background')}
          {range('backgroundOpacity', 0, 100)}
          {range('borderWidth', 0, 8)}
          {range('radius', 0, 40)}
          <div className="col-span-2 flex flex-wrap gap-4 md:col-span-3">
            {check('hologram')}
            {check('lightEffects')}
          </div>
        </div>
      )}

      {tab === 'elements' && (
        <div className="grid grid-cols-2 gap-2 md:grid-cols-3">
          {(
            [
              'showTitle',
              'showImage',
              'showPrize',
              'showDescription',
              'showValue',
              'showDate',
              'showTime',
              'showCountdown',
              'showParticipants',
              'showTickets',
              'showInstructions',
              'showLogo',
              'showBranding',
            ] as const
          ).map(check)}
        </div>
      )}

      {tab === 'saved' && (
        <div className="grid gap-3">
          <div className="flex flex-wrap gap-2">
            <input
              className="qr-input min-w-[200px] flex-1"
              value={saveName}
              maxLength={40}
              placeholder={t('gw.saved.namePh')}
              onChange={(e) => setSaveName(e.target.value)}
            />
            <button
              type="button"
              className="qr-btn"
              disabled={!saveName.trim()}
              onClick={() =>
                void act<SavedTemplateDto[]>(
                  'giveaway.saveTemplate',
                  { name: saveName.trim(), template: value },
                  () => t('gw.saved.saved'),
                ).then((r) => {
                  if (r) {
                    setSaved(r);
                    setSaveName('');
                  }
                })
              }
            >
              <Save size={14} /> {t('gw.saved.save')}
            </button>
          </div>
          {saved.length === 0 && (
            <p className="text-[12.5px] text-ink-faint">{t('gw.saved.empty')}</p>
          )}
          <ul className="grid gap-1.5">
            {saved.map((s) => (
              <li
                key={s.id}
                className="flex items-center gap-2 rounded border border-cyan/15 px-2.5 py-1.5"
              >
                <span
                  className="h-4 w-4 shrink-0 rounded-sm"
                  style={{
                    background: `linear-gradient(135deg, ${s.template.accent}, ${s.template.secondary})`,
                  }}
                />
                <span className="flex-1 truncate text-[13px] text-ink">{s.name}</span>
                <button
                  type="button"
                  className="qr-btn"
                  onClick={() => onChange({ ...s.template, headline: value.headline })}
                >
                  {t('gw.saved.use')}
                </button>
                <button
                  type="button"
                  className="qr-btn"
                  title={t('gw.saved.duplicate')}
                  onClick={() =>
                    void act<SavedTemplateDto[]>('giveaway.saveTemplate', {
                      name: `${s.name} (2)`.slice(0, 40),
                      template: s.template,
                    }).then((r) => r && setSaved(r))
                  }
                >
                  <Copy size={14} />
                </button>
                <button
                  type="button"
                  className="qr-btn"
                  title={t('gw.saved.overwrite')}
                  onClick={() =>
                    void act<SavedTemplateDto[]>(
                      'giveaway.saveTemplate',
                      { id: s.id, name: s.name, template: value },
                      () => t('gw.saved.saved'),
                    ).then((r) => r && setSaved(r))
                  }
                >
                  <Save size={14} />
                </button>
                <button
                  type="button"
                  className="qr-btn qr-btn-danger"
                  title={t('gw.saved.delete')}
                  onClick={() =>
                    void act<SavedTemplateDto[]>('giveaway.deleteTemplate', { id: s.id }).then(
                      (r) => r && setSaved(r),
                    )
                  }
                >
                  <Trash2 size={14} />
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

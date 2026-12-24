import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import {
  AlertTriangle,
  Check,
  Copy,
  Eye,
  EyeOff,
  ImagePlus,
  Megaphone,
  RefreshCw,
  Save,
  Send,
  Trash2,
  X,
} from 'lucide-react';
import {
  BANNER_ALIGNS,
  BANNER_ANIMATIONS,
  BANNER_ELEMENT_KEYS,
  BANNER_FONTS,
  BANNER_FRAMES,
  BANNER_IMAGE_FITS,
  BANNER_IMAGE_SIDES,
  BANNER_LAYOUTS,
  BANNER_PRESETS,
  BANNER_TEXT_POSITIONS,
  BANNER_WEIGHTS,
  GiveawayBannerCanvas,
  applyBannerPreset,
  normalizeBannerTemplate,
  type BannerPreviewVariant,
  type BannerTemplate,
  type BannerWeight,
} from '@quantum-race/suit-renderers';
import {
  SegmentedControl,
  StatusBadge,
  SuitButton,
  type SegmentedOption,
} from '@quantum-race/suit-ui';
import {
  bannerIpc,
  diagIpc,
  isIpcError,
  type BannerImageSlot,
  type GiveawayView,
  type LiveBannerConfig,
  type SavedBannerTemplate,
} from '../ipc';
import {
  LIVE_BANNER_BOUNDS,
  createDefaultLiveBannerConfig,
  mapBannerImageErrorKey,
  resolveBannerTemplate,
  syncBannerFromGiveaway,
  validateLiveBannerConfig,
} from './giveawayBannerModels';
import { isLoopbackOverlayUrl, maskOverlayUrl } from './overlayHelpers';

interface GiveawayBannerEditorProps {
  activeGiveaway: GiveawayView | null;
  bannerUrl: string;
}

type EditorTab = 'presets' | 'text' | 'image' | 'style' | 'elements' | 'saved';

interface ImagePreviewMeta {
  dataUrl: string;
  width?: number;
  height?: number;
  bytes?: number;
}

const EDITOR_TABS: readonly EditorTab[] = [
  'presets',
  'text',
  'image',
  'style',
  'elements',
  'saved',
];

function formatKb(bytes?: number): string {
  if (!bytes || bytes <= 0) return '';
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

/**
 * Full v1-parity OBS Giveaway Banner Designer (`SQP-068` + `SQP-081`):
 * - Live 1920×1080 preview in 3 modes (`overlay`, `poster`, `compact`) with transparency checkerboard.
 * - 6 tabs: Presets (7), Text, Image (native prize + logo picker & framing), Style, Elements (13), Saved designs CRUD.
 * - Persisted per profile in Rust; errors are always visible and reported to diagnostic logs.
 */
export function GiveawayBannerEditor({ activeGiveaway, bannerUrl }: GiveawayBannerEditorProps) {
  const { t, i18n } = useTranslation();
  const locale: 'es' | 'en' = i18n.language === 'en' ? 'en' : 'es';

  const [draft, setDraft] = useState<LiveBannerConfig>(() =>
    createDefaultLiveBannerConfig({
      tag: t('giveawayHub.banner.defaults.tag'),
      title: t('giveawayHub.banner.defaults.title'),
      prizeLabel: t('giveawayHub.banner.defaults.prizeLabel'),
      subtitle: t('giveawayHub.banner.defaults.subtitle'),
      entryCommand: '!registrar',
    }),
  );
  const [tab, setTab] = useState<EditorTab>('presets');
  const [previewMode, setPreviewMode] = useState<BannerPreviewVariant>('overlay');
  const [loaded, setLoaded] = useState(false);
  const [saving, setSaving] = useState(false);
  const [pickingSlot, setPickingSlot] = useState<BannerImageSlot | null>(null);
  const [prizePreview, setPrizePreview] = useState<ImagePreviewMeta | null>(null);
  const [logoPreview, setLogoPreview] = useState<ImagePreviewMeta | null>(null);

  const [savedTemplates, setSavedTemplates] = useState<SavedBannerTemplate[]>([]);
  const [saveName, setSaveName] = useState('');
  const [templateBusy, setTemplateBusy] = useState(false);

  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [revealed, setRevealed] = useState(false);

  const previewBoxRef = useRef<HTMLDivElement | null>(null);
  const [previewWidth, setPreviewWidth] = useState(640);
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    const box = previewBoxRef.current;
    if (!box) return;
    const measure = () => setPreviewWidth(Math.max(280, box.clientWidth));
    measure();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
    ro?.observe(box);
    return () => ro?.disconnect();
  }, []);

  useEffect(() => {
    let alive = true;
    void Promise.all([bannerIpc.getConfig(), bannerIpc.listTemplates()])
      .then(([cfg, list]) => {
        if (!alive) return;
        setDraft({
          ...cfg,
          template: normalizeBannerTemplate(cfg.template),
        });
        setSavedTemplates(list);
        setLoaded(true);
      })
      .catch((err: unknown) => {
        if (!alive) return;
        setLoaded(true);
        const msg = isIpcError(err) ? err.message : t('giveawayHub.banner.errors.loadFailed');
        setError(t('giveawayHub.banner.errors.loadFailed'));
        void diagIpc.report('error', msg, 'banner_load').catch(() => {});
      });
    return () => {
      alive = false;
    };
  }, [t]);

  // Load managed prize image preview when `draft.prizeImage` changes.
  useEffect(() => {
    const id = draft.prizeImage;
    if (!id) {
      setPrizePreview(null);
      return;
    }
    let alive = true;
    void bannerIpc
      .getImagePreview(id)
      .then((dataUrl) => {
        if (!alive) return;
        setPrizePreview((prev) => (dataUrl ? { ...(prev ?? {}), dataUrl } : null));
      })
      .catch(() => {
        if (alive) setPrizePreview(null);
      });
    return () => {
      alive = false;
    };
  }, [draft.prizeImage]);

  // Load managed logo preview when `draft.logoImage` changes.
  useEffect(() => {
    const id = draft.logoImage;
    if (!id) {
      setLogoPreview(null);
      return;
    }
    let alive = true;
    void bannerIpc
      .getImagePreview(id)
      .then((dataUrl) => {
        if (!alive) return;
        setLogoPreview((prev) => (dataUrl ? { ...(prev ?? {}), dataUrl } : null));
      })
      .catch(() => {
        if (alive) setLogoPreview(null);
      });
    return () => {
      alive = false;
    };
  }, [draft.logoImage]);

  const tpl = resolveBannerTemplate(draft);

  const patch = (next: Partial<LiveBannerConfig>) => {
    setDraft((prev) => ({ ...prev, ...next }));
    setError(null);
    setNotice(null);
  };

  const patchTemplate = (next: Partial<BannerTemplate>) => {
    setDraft((prev) => {
      const merged = normalizeBannerTemplate({ ...resolveBannerTemplate(prev), ...next });
      return {
        ...prev,
        hologram: merged.hologram,
        transparentBg: merged.backgroundOpacity === 0,
        template: merged,
      };
    });
    setError(null);
    setNotice(null);
  };

  const handleSyncFromGiveaway = () => {
    if (!activeGiveaway) return;
    setDraft((prev) =>
      syncBannerFromGiveaway(prev, activeGiveaway, {
        publicTag: t('giveawayHub.banner.syncPublicTag'),
        monthlyTag: t('giveawayHub.banner.syncMonthlyTag'),
      }),
    );
    setError(null);
    setNotice(null);
  };

  const handlePickImage = (slot: BannerImageSlot) => {
    if (pickingSlot) return;
    setPickingSlot(slot);
    setError(null);
    setNotice(null);
    void bannerIpc
      .pickImage(slot)
      .then((picked) => {
        if (!picked) return;
        if (slot === 'prize') {
          setPrizePreview({
            dataUrl: picked.dataUrl,
            width: picked.width,
            height: picked.height,
            bytes: picked.bytes,
          });
          patch({ prizeImage: picked.id });
        } else {
          setLogoPreview({
            dataUrl: picked.dataUrl,
            width: picked.width,
            height: picked.height,
            bytes: picked.bytes,
          });
          patch({ logoImage: picked.id });
        }
        setNotice(t('giveawayHub.banner.imageSelectedNotice'));
      })
      .catch((err: unknown) => {
        const key = isIpcError(err)
          ? mapBannerImageErrorKey(err)
          : 'giveawayHub.banner.errors.imagePickFailed';
        setError(t(key));
        void diagIpc
          .report(
            'error',
            isIpcError(err) ? `${err.code}: ${err.message}` : 'failed',
            'banner_pick_image',
          )
          .catch(() => {});
      })
      .finally(() => setPickingSlot(null));
  };

  const handleRemoveImage = (slot: BannerImageSlot) => {
    if (slot === 'prize') {
      setPrizePreview(null);
      patch({ prizeImage: null });
    } else {
      setLogoPreview(null);
      patch({ logoImage: null });
    }
  };

  const handleSave = (e: FormEvent) => {
    e.preventDefault();
    if (saving) return;
    const check = validateLiveBannerConfig(draft);
    if (!check.ok) {
      const key = check.reason === 'required' ? 'arcade.errors.required' : 'arcade.errors.tooLong';
      setError(
        t(key, {
          field: t(`giveawayHub.banner.fields.${check.field}`),
          max: check.max ?? LIVE_BANNER_BOUNDS.titleMaxLen,
        }),
      );
      return;
    }
    setSaving(true);
    setError(null);
    setNotice(null);
    void bannerIpc
      .saveConfig(check.config)
      .then((persisted) => {
        setDraft({
          ...persisted,
          template: normalizeBannerTemplate(persisted.template),
        });
        setNotice(t('giveawayHub.banner.savedLive'));
      })
      .catch((err: unknown) => {
        setError(t('giveawayHub.banner.saveFailed'));
        void diagIpc
          .report(
            'error',
            isIpcError(err) ? `${err.code}: ${err.message}` : 'failed',
            'banner_save',
          )
          .catch(() => {});
      })
      .finally(() => setSaving(false));
  };

  const handleSaveNamedTemplate = (id: string | null, name: string, template: BannerTemplate) => {
    const trimmed = name.trim();
    if (!trimmed || templateBusy) return;
    setTemplateBusy(true);
    setError(null);
    setNotice(null);
    void bannerIpc
      .saveTemplate({ id, name: trimmed, template })
      .then((list) => {
        setSavedTemplates(list);
        if (!id) setSaveName('');
        setNotice(t('giveawayHub.banner.saved.savedNotice'));
      })
      .catch((err: unknown) => {
        setError(t('giveawayHub.banner.errors.templateSaveFailed'));
        void diagIpc
          .report(
            'error',
            isIpcError(err) ? `${err.code}: ${err.message}` : 'failed',
            'banner_save_template',
          )
          .catch(() => {});
      })
      .finally(() => setTemplateBusy(false));
  };

  const handleDeleteTemplate = (id: string) => {
    if (templateBusy) return;
    setTemplateBusy(true);
    setError(null);
    setNotice(null);
    void bannerIpc
      .deleteTemplate(id)
      .then((list) => {
        setSavedTemplates(list);
        setNotice(t('giveawayHub.banner.saved.deletedNotice'));
      })
      .catch((err: unknown) => {
        setError(t('giveawayHub.banner.errors.templateDeleteFailed'));
        void diagIpc
          .report(
            'error',
            isIpcError(err) ? `${err.code}: ${err.message}` : 'failed',
            'banner_delete_template',
          )
          .catch(() => {});
      })
      .finally(() => setTemplateBusy(false));
  };

  const handleCopyUrl = () => {
    if (!bannerUrl || !isLoopbackOverlayUrl(bannerUrl)) return;
    void navigator.clipboard?.writeText(bannerUrl).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    });
  };

  const previewModeOptions: SegmentedOption<BannerPreviewVariant>[] = [
    { value: 'overlay', label: t('giveawayHub.banner.previewModes.overlay') },
    { value: 'poster', label: t('giveawayHub.banner.previewModes.poster') },
    { value: 'compact', label: t('giveawayHub.banner.previewModes.compact') },
  ];

  const tabOptions: SegmentedOption<EditorTab>[] = EDITOR_TABS.map((k) => ({
    value: k,
    label: t(`giveawayHub.banner.tabs.${k}`),
  }));

  const shownUrl = bannerUrl ? (revealed ? bannerUrl : maskOverlayUrl(bannerUrl)) : '—';
  const scale = previewWidth / 1920;

  const renderRange = (
    key:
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
    <label className="suit-field">
      <span className="suit-field-label">
        {t(`giveawayHub.banner.tpl.${key}`)}: <strong className="suit-num">{tpl[key]}</strong>
      </span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={tpl[key]}
        onChange={(e) => patchTemplate({ [key]: Number(e.target.value) })}
      />
    </label>
  );

  const renderColor = (
    key: 'textColor' | 'accent' | 'secondary' | 'background' | 'outlineColor',
  ) => (
    <label className="suit-field">
      <span className="suit-field-label">
        {t(`giveawayHub.banner.tpl.${key}`)} <span className="suit-num">{tpl[key]}</span>
      </span>
      <input
        type="color"
        className="suit-banner-color-input"
        value={tpl[key]}
        onChange={(e) => patchTemplate({ [key]: e.target.value.toUpperCase() })}
      />
    </label>
  );

  return (
    <div className="suit-arcade-console">
      <div className="suit-obs-row-head">
        <span className="suit-title suit-earning-audit-note">
          <Megaphone size={15} aria-hidden />
          {t('giveawayHub.banner.liveHeading')}
        </span>
        <div className="suit-comms-badges">
          <SegmentedControl
            value={previewMode}
            options={previewModeOptions}
            onChange={setPreviewMode}
            ariaLabel={t('giveawayHub.banner.previewLabel')}
          />
          {activeGiveaway && (
            <SuitButton type="button" onClick={handleSyncFromGiveaway}>
              <RefreshCw size={13} aria-hidden />
              {t('giveawayHub.banner.syncActive')}
            </SuitButton>
          )}
          <StatusBadge status={draft.visible ? 'online' : 'offline'} showLed>
            {draft.visible ? t('obsStudio.banner.visible') : t('obsStudio.banner.hidden')}
          </StatusBadge>
        </div>
      </div>

      {/* Live 1920×1080 WYSIWYG Preview Stage (3 modes + transparency checkerboard) */}
      <div
        ref={previewBoxRef}
        className={`suit-banner-preview-frame${previewMode !== 'poster' ? ' is-checker' : ''}${draft.visible ? '' : ' is-hidden'}`}
        style={{ height: Math.round(1080 * scale) }}
        aria-label={t('giveawayHub.banner.previewLabel')}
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
            pointerEvents: 'none',
          }}
        >
          <GiveawayBannerCanvas
            locale={locale}
            tag={draft.tag}
            title={draft.title || t('giveawayHub.banner.defaults.title')}
            prizeLabel={draft.prizeLabel}
            subtitle={draft.subtitle}
            prizeValue={draft.prizeValue}
            entryCommand={draft.entryCommand}
            isPublic={draft.isPublic}
            closesAtMs={draft.closesAtMs}
            drawAtMs={draft.drawAtMs ?? null}
            participantCount={draft.participantCount ?? activeGiveaway?.participantCount ?? 24}
            totalTickets={draft.totalTickets ?? activeGiveaway?.totalWeight ?? 68}
            template={tpl}
            prizeImageSrc={prizePreview?.dataUrl ?? null}
            logoImageSrc={logoPreview?.dataUrl ?? null}
            nowMs={nowMs}
            variant={previewMode}
          />
        </div>
      </div>

      {/* 6-Tab Editor Bar matching v1.0.1 */}
      <div className="suit-banner-tabs-bar">
        <SegmentedControl
          value={tab}
          options={tabOptions}
          onChange={setTab}
          ariaLabel={t('giveawayHub.banner.tabsLabel')}
        />
      </div>

      <form className="suit-earning-form" onSubmit={handleSave} noValidate>
        {tab === 'presets' && (
          <div className="suit-banner-presets-grid">
            {BANNER_PRESETS.map((preset) => (
              <button
                key={preset}
                type="button"
                className="suit-banner-preset-card"
                onClick={() => patchTemplate(applyBannerPreset(tpl, preset))}
              >
                <span className="suit-title">{t(`giveawayHub.banner.presets.${preset}`)}</span>
                <span className="suit-panel-desc">
                  {t(`giveawayHub.banner.presets.${preset}Help`)}
                </span>
              </button>
            ))}
            <div className="suit-banner-preset-card is-custom">
              <span className="suit-title">{t('giveawayHub.banner.presets.custom')}</span>
              <span className="suit-panel-desc">{t('giveawayHub.banner.presets.customHelp')}</span>
            </div>
          </div>
        )}

        {tab === 'text' && (
          <div className="suit-banner-grid-3">
            <label className="suit-field">
              <span className="suit-field-label">
                {t('giveawayHub.banner.fields.tag')} (≤{LIVE_BANNER_BOUNDS.tagMaxLen})
              </span>
              <input
                type="text"
                className="suit-input suit-input-plain"
                value={draft.tag}
                onChange={(e) => patch({ tag: e.target.value })}
                maxLength={LIVE_BANNER_BOUNDS.tagMaxLen + 8}
              />
            </label>

            <label className="suit-field">
              <span className="suit-field-label">
                {t('giveawayHub.banner.fields.title')} (≤{LIVE_BANNER_BOUNDS.titleMaxLen})
              </span>
              <input
                type="text"
                className="suit-input suit-input-plain"
                value={draft.title}
                onChange={(e) => patch({ title: e.target.value })}
                maxLength={LIVE_BANNER_BOUNDS.titleMaxLen + 10}
              />
            </label>

            <label className="suit-field">
              <span className="suit-field-label">
                {t('giveawayHub.banner.tpl.headline')} (≤{LIVE_BANNER_BOUNDS.titleMaxLen})
              </span>
              <input
                type="text"
                className="suit-input suit-input-plain"
                value={tpl.headline}
                placeholder={t('giveawayHub.banner.tpl.headlineHint')}
                onChange={(e) => patchTemplate({ headline: e.target.value })}
                maxLength={LIVE_BANNER_BOUNDS.titleMaxLen}
              />
            </label>

            <label className="suit-field">
              <span className="suit-field-label">
                {t('giveawayHub.banner.fields.prizeLabel')} (≤{LIVE_BANNER_BOUNDS.prizeLabelMaxLen})
              </span>
              <input
                type="text"
                className="suit-input suit-input-plain"
                value={draft.prizeLabel}
                onChange={(e) => patch({ prizeLabel: e.target.value })}
                maxLength={LIVE_BANNER_BOUNDS.prizeLabelMaxLen + 10}
              />
            </label>

            <label className="suit-field">
              <span className="suit-field-label">
                {t('giveawayHub.banner.fields.prizeValue')} (≤{LIVE_BANNER_BOUNDS.prizeValueMaxLen})
              </span>
              <input
                type="text"
                className="suit-input suit-input-plain"
                value={draft.prizeValue ?? ''}
                onChange={(e) => patch({ prizeValue: e.target.value })}
                maxLength={LIVE_BANNER_BOUNDS.prizeValueMaxLen + 8}
              />
            </label>

            <label className="suit-field">
              <span className="suit-field-label">
                {t('giveawayHub.banner.fields.entryCommand')} (≤
                {LIVE_BANNER_BOUNDS.entryCommandMaxLen})
              </span>
              <input
                type="text"
                className="suit-input suit-num suit-input-plain"
                value={draft.entryCommand}
                onChange={(e) => patch({ entryCommand: e.target.value })}
                maxLength={LIVE_BANNER_BOUNDS.entryCommandMaxLen + 6}
              />
            </label>

            <label className="suit-field suit-banner-span-full">
              <span className="suit-field-label">
                {t('giveawayHub.banner.fields.subtitle')} (≤{LIVE_BANNER_BOUNDS.subtitleMaxLen})
              </span>
              <input
                type="text"
                className="suit-input suit-input-plain"
                value={draft.subtitle}
                onChange={(e) => patch({ subtitle: e.target.value })}
                maxLength={LIVE_BANNER_BOUNDS.subtitleMaxLen + 10}
              />
            </label>

            <label className="suit-field">
              <span className="suit-field-label">{t('giveawayHub.banner.tpl.font')}</span>
              <select
                className="suit-input suit-input-plain"
                value={tpl.font}
                onChange={(e) => patchTemplate({ font: e.target.value as BannerTemplate['font'] })}
              >
                {BANNER_FONTS.map((f) => (
                  <option key={f} value={f}>
                    {t(`giveawayHub.banner.fonts.${f}`)}
                  </option>
                ))}
              </select>
            </label>

            <label className="suit-field">
              <span className="suit-field-label">{t('giveawayHub.banner.tpl.customFont')}</span>
              <input
                type="text"
                className="suit-input suit-input-plain"
                value={tpl.customFont}
                maxLength={40}
                placeholder="Arial Black"
                onChange={(e) =>
                  patchTemplate({ customFont: e.target.value.replace(/[^A-Za-z0-9 _-]/g, '') })
                }
              />
            </label>

            <label className="suit-field">
              <span className="suit-field-label">{t('giveawayHub.banner.tpl.weight')}</span>
              <select
                className="suit-input suit-input-plain"
                value={tpl.weight}
                onChange={(e) => patchTemplate({ weight: Number(e.target.value) as BannerWeight })}
              >
                {BANNER_WEIGHTS.map((w) => (
                  <option key={w} value={w}>
                    {t(`giveawayHub.banner.weights.${w}`)}
                  </option>
                ))}
              </select>
            </label>

            {renderRange('titleSize', 28, 140)}
            {renderRange('letterSpacing', -2, 20, 0.5)}

            <label className="suit-field">
              <span className="suit-field-label">{t('giveawayHub.banner.tpl.align')}</span>
              <select
                className="suit-input suit-input-plain"
                value={tpl.align}
                onChange={(e) =>
                  patchTemplate({ align: e.target.value as BannerTemplate['align'] })
                }
              >
                {BANNER_ALIGNS.map((a) => (
                  <option key={a} value={a}>
                    {t(`giveawayHub.banner.aligns.${a}`)}
                  </option>
                ))}
              </select>
            </label>

            <label className="suit-field">
              <span className="suit-field-label">{t('giveawayHub.banner.tpl.textPosition')}</span>
              <select
                className="suit-input suit-input-plain"
                value={tpl.textPosition}
                onChange={(e) =>
                  patchTemplate({ textPosition: e.target.value as BannerTemplate['textPosition'] })
                }
              >
                {BANNER_TEXT_POSITIONS.map((pos) => (
                  <option key={pos} value={pos}>
                    {t(`giveawayHub.banner.positions.${pos}`)}
                  </option>
                ))}
              </select>
            </label>

            {renderColor('textColor')}
            {renderRange('outline', 0, 6)}
            {renderColor('outlineColor')}
            {renderRange('shadow', 0, 40)}
            {renderRange('glow', 0, 60)}
          </div>
        )}

        {tab === 'image' && (
          <div className="suit-banner-image-tab">
            <div className="suit-banner-upload-grid">
              {/* Prize Image Card */}
              <div className="suit-banner-upload-card">
                <div className="suit-obs-row-head">
                  <span className="suit-field-label">
                    {t('giveawayHub.banner.image.prizeTitle')}
                  </span>
                  <div className="suit-obs-row-actions">
                    <SuitButton
                      type="button"
                      onClick={() => handlePickImage('prize')}
                      disabled={pickingSlot !== null}
                    >
                      <ImagePlus size={14} aria-hidden />
                      {pickingSlot === 'prize'
                        ? t('giveawayHub.banner.image.picking')
                        : t('giveawayHub.banner.image.choose')}
                    </SuitButton>
                    {draft.prizeImage && (
                      <SuitButton
                        type="button"
                        variant="danger"
                        onClick={() => handleRemoveImage('prize')}
                      >
                        <X size={14} aria-hidden />
                        {t('giveawayHub.banner.image.remove')}
                      </SuitButton>
                    )}
                  </div>
                </div>
                {prizePreview ? (
                  <div className="suit-banner-thumb-row">
                    <img src={prizePreview.dataUrl} alt="" className="suit-banner-thumb" />
                    <span className="suit-panel-desc suit-num">
                      {prizePreview.width && prizePreview.height
                        ? `${prizePreview.width}×${prizePreview.height} px · ${formatKb(prizePreview.bytes)}`
                        : t('giveawayHub.banner.image.attached')}
                    </span>
                  </div>
                ) : (
                  <p className="suit-panel-desc">{t('giveawayHub.banner.image.nonePrize')}</p>
                )}
              </div>

              {/* Logo Image Card */}
              <div className="suit-banner-upload-card">
                <div className="suit-obs-row-head">
                  <span className="suit-field-label">
                    {t('giveawayHub.banner.image.logoTitle')}
                  </span>
                  <div className="suit-obs-row-actions">
                    <SuitButton
                      type="button"
                      onClick={() => handlePickImage('logo')}
                      disabled={pickingSlot !== null}
                    >
                      <ImagePlus size={14} aria-hidden />
                      {pickingSlot === 'logo'
                        ? t('giveawayHub.banner.image.picking')
                        : t('giveawayHub.banner.image.choose')}
                    </SuitButton>
                    {draft.logoImage && (
                      <SuitButton
                        type="button"
                        variant="danger"
                        onClick={() => handleRemoveImage('logo')}
                      >
                        <X size={14} aria-hidden />
                        {t('giveawayHub.banner.image.remove')}
                      </SuitButton>
                    )}
                  </div>
                </div>
                {logoPreview ? (
                  <div className="suit-banner-thumb-row">
                    <img src={logoPreview.dataUrl} alt="" className="suit-banner-thumb is-logo" />
                    <span className="suit-panel-desc suit-num">
                      {logoPreview.width && logoPreview.height
                        ? `${logoPreview.width}×${logoPreview.height} px · ${formatKb(logoPreview.bytes)}`
                        : t('giveawayHub.banner.image.attached')}
                    </span>
                  </div>
                ) : (
                  <p className="suit-panel-desc">{t('giveawayHub.banner.image.noneLogo')}</p>
                )}
              </div>
            </div>

            <div className="suit-banner-grid-3">
              <label className="suit-field">
                <span className="suit-field-label">{t('giveawayHub.banner.tpl.imageSide')}</span>
                <select
                  className="suit-input suit-input-plain"
                  value={tpl.imageSide}
                  onChange={(e) =>
                    patchTemplate({ imageSide: e.target.value as BannerTemplate['imageSide'] })
                  }
                >
                  {BANNER_IMAGE_SIDES.map((s) => (
                    <option key={s} value={s}>
                      {t(`giveawayHub.banner.sides.${s}`)}
                    </option>
                  ))}
                </select>
              </label>

              <label className="suit-field">
                <span className="suit-field-label">{t('giveawayHub.banner.tpl.imageFit')}</span>
                <select
                  className="suit-input suit-input-plain"
                  value={tpl.imageFit}
                  onChange={(e) =>
                    patchTemplate({ imageFit: e.target.value as BannerTemplate['imageFit'] })
                  }
                >
                  {BANNER_IMAGE_FITS.map((f) => (
                    <option key={f} value={f}>
                      {t(`giveawayHub.banner.fits.${f}`)}
                    </option>
                  ))}
                </select>
              </label>

              {renderRange('imageZoom', 1, 3, 0.05)}
              {renderRange('imageX', 0, 100)}
              {renderRange('imageY', 0, 100)}
              {renderRange('brightness', 50, 150)}
              {renderRange('contrast', 50, 150)}
              {renderRange('gradient', 0, 100)}
            </div>
            <p className="suit-panel-desc">{t('giveawayHub.banner.image.hint')}</p>
          </div>
        )}

        {tab === 'style' && (
          <div className="suit-banner-grid-3">
            <label className="suit-field">
              <span className="suit-field-label">{t('giveawayHub.banner.tpl.layout')}</span>
              <select
                className="suit-input suit-input-plain"
                value={tpl.layout}
                onChange={(e) =>
                  patchTemplate({ layout: e.target.value as BannerTemplate['layout'] })
                }
              >
                {BANNER_LAYOUTS.map((l) => (
                  <option key={l} value={l}>
                    {t(`giveawayHub.banner.layouts.${l}`)}
                  </option>
                ))}
              </select>
            </label>

            <label className="suit-field">
              <span className="suit-field-label">{t('giveawayHub.banner.tpl.frame')}</span>
              <select
                className="suit-input suit-input-plain"
                value={tpl.frame}
                onChange={(e) =>
                  patchTemplate({ frame: e.target.value as BannerTemplate['frame'] })
                }
              >
                {BANNER_FRAMES.map((f) => (
                  <option key={f} value={f}>
                    {t(`giveawayHub.banner.frames.${f}`)}
                  </option>
                ))}
              </select>
            </label>

            <label className="suit-field">
              <span className="suit-field-label">{t('giveawayHub.banner.tpl.animation')}</span>
              <select
                className="suit-input suit-input-plain"
                value={tpl.animation}
                onChange={(e) =>
                  patchTemplate({ animation: e.target.value as BannerTemplate['animation'] })
                }
              >
                {BANNER_ANIMATIONS.map((a) => (
                  <option key={a} value={a}>
                    {t(`giveawayHub.banner.animations.${a}`)}
                  </option>
                ))}
              </select>
            </label>

            {renderColor('accent')}
            {renderColor('secondary')}
            {renderColor('background')}
            {renderRange('backgroundOpacity', 0, 100)}
            {renderRange('borderWidth', 0, 8)}
            {renderRange('radius', 0, 40)}

            <div className="suit-obs-presets suit-banner-span-full">
              <label className="suit-obs-check">
                <input
                  type="checkbox"
                  checked={draft.visible}
                  onChange={(e) => patch({ visible: e.target.checked })}
                />
                <span>{t('obsStudio.banner.showToggle')}</span>
              </label>

              <label className="suit-obs-check">
                <input
                  type="checkbox"
                  checked={tpl.hologram}
                  onChange={(e) => patchTemplate({ hologram: e.target.checked })}
                />
                <span>{t('giveawayHub.banner.tpl.hologram')}</span>
              </label>

              <label className="suit-obs-check">
                <input
                  type="checkbox"
                  checked={tpl.lightEffects}
                  onChange={(e) => patchTemplate({ lightEffects: e.target.checked })}
                />
                <span>{t('giveawayHub.banner.tpl.lightEffects')}</span>
              </label>
            </div>
          </div>
        )}

        {tab === 'elements' && (
          <div className="suit-banner-elements-grid">
            {BANNER_ELEMENT_KEYS.map((key) => (
              <label key={key} className="suit-obs-check">
                <input
                  type="checkbox"
                  checked={Boolean(tpl[key])}
                  onChange={(e) => patchTemplate({ [key]: e.target.checked })}
                />
                <span>{t(`giveawayHub.banner.tpl.${key}`)}</span>
              </label>
            ))}
          </div>
        )}

        {tab === 'saved' && (
          <div className="suit-banner-saved-tab">
            <div className="suit-banner-save-row">
              <input
                type="text"
                className="suit-input suit-input-plain"
                value={saveName}
                maxLength={LIVE_BANNER_BOUNDS.templateNameMaxLen}
                placeholder={t('giveawayHub.banner.saved.namePlaceholder')}
                onChange={(e) => setSaveName(e.target.value)}
              />
              <SuitButton
                type="button"
                disabled={!saveName.trim() || templateBusy}
                onClick={() => handleSaveNamedTemplate(null, saveName, tpl)}
              >
                <Save size={14} aria-hidden />
                {t('giveawayHub.banner.saved.save')}
              </SuitButton>
            </div>

            {savedTemplates.length === 0 ? (
              <p className="suit-panel-desc">{t('giveawayHub.banner.saved.empty')}</p>
            ) : (
              <ul className="suit-banner-saved-list">
                {savedTemplates.map((item) => (
                  <li key={item.id} className="suit-banner-saved-item">
                    <span
                      className="suit-banner-swatch"
                      style={{
                        background: `linear-gradient(135deg, ${item.template.accent}, ${item.template.secondary})`,
                      }}
                      aria-hidden
                    />
                    <span className="suit-banner-saved-name">{item.name}</span>
                    <div className="suit-obs-row-actions">
                      <SuitButton
                        type="button"
                        onClick={() =>
                          patchTemplate({
                            ...normalizeBannerTemplate(item.template),
                            headline: tpl.headline,
                          })
                        }
                      >
                        {t('giveawayHub.banner.saved.use')}
                      </SuitButton>
                      <SuitButton
                        type="button"
                        disabled={templateBusy}
                        title={t('giveawayHub.banner.saved.duplicate')}
                        onClick={() =>
                          handleSaveNamedTemplate(
                            null,
                            `${item.name} (2)`.slice(0, LIVE_BANNER_BOUNDS.templateNameMaxLen),
                            normalizeBannerTemplate(item.template),
                          )
                        }
                      >
                        <Copy size={13} aria-hidden />
                      </SuitButton>
                      <SuitButton
                        type="button"
                        disabled={templateBusy}
                        title={t('giveawayHub.banner.saved.overwrite')}
                        onClick={() => handleSaveNamedTemplate(item.id, item.name, tpl)}
                      >
                        <Save size={13} aria-hidden />
                      </SuitButton>
                      <SuitButton
                        type="button"
                        variant="danger"
                        disabled={templateBusy}
                        title={t('giveawayHub.banner.saved.delete')}
                        onClick={() => handleDeleteTemplate(item.id)}
                      >
                        <Trash2 size={13} aria-hidden />
                      </SuitButton>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}

        {error && (
          <div className="suit-inline-alert is-error" role="alert">
            <AlertTriangle size={14} aria-hidden />
            <span>{error}</span>
          </div>
        )}

        {notice && (
          <div className="suit-inline-alert is-ok" role="status">
            <Check size={14} aria-hidden />
            <span>{notice}</span>
          </div>
        )}

        <div className="suit-earning-actions">
          <SuitButton type="submit" variant="primary" disabled={saving || !loaded}>
            <Send size={14} aria-hidden />
            {saving ? t('giveawayHub.banner.saving') : t('giveawayHub.banner.publishLive')}
          </SuitButton>
        </div>
      </form>

      {/* Direct copyable OBS /overlay/banner source URL */}
      <div className="suit-obs-row">
        <div className="suit-obs-row-head">
          <div className="suit-obs-row-title">
            <p className="suit-title">{t('giveawayHub.banner.obsUrlTitle')}</p>
            <span className="suit-cmd-chip suit-num">/overlay/banner</span>
          </div>
          <div className="suit-obs-row-actions">
            <SuitButton type="button" onClick={() => setRevealed((v) => !v)} disabled={!bannerUrl}>
              {revealed ? <EyeOff size={14} aria-hidden /> : <Eye size={14} aria-hidden />}
              {revealed ? t('obs.hideUrl') : t('obs.revealUrl')}
            </SuitButton>
            <SuitButton
              type="button"
              variant="primary"
              onClick={handleCopyUrl}
              disabled={!bannerUrl}
            >
              {copied ? <Check size={14} aria-hidden /> : <Copy size={14} aria-hidden />}
              {copied ? t('obs.copied') : t('obs.copyUrl')}
            </SuitButton>
          </div>
        </div>
        <p className="suit-obs-url suit-num" data-masked={!revealed}>
          {shownUrl}
        </p>
      </div>
    </div>
  );
}

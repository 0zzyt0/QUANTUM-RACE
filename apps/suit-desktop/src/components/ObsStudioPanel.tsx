import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, Bell, Check, Info, Megaphone, Sparkles, Trash2, X } from 'lucide-react';
import {
  SegmentedControl,
  StatusBadge,
  SuitButton,
  type SegmentedOption,
} from '@quantum-race/suit-ui';
import {
  ALERT_PREVIEW_KINDS,
  BANNER_BOUNDS,
  DEFAULT_BANNER_CONFIG,
  createAlertPreviewItem,
  dismissAlertPreview,
  enqueueAlertPreview,
  validateBannerDraft,
  type AlertPreviewItem,
  type AlertPreviewKind,
  type BannerConfig,
  type BannerDraft,
  type BannerTone,
} from './obsStudioModels';

/**
 * OBS Banner Designer & Twitch Alerts Preview Studio (`OBS-05`, SQP-023).
 *
 * Strictly rehearsal/preview mode: lets the streamer design banners and test
 * alert visual cadence locally without emitting fake Twitch events or writing
 * to SQLite until backend banner/alert IPC lands.
 */
export function ObsStudioPanel() {
  const { t } = useTranslation();
  const [banner, setBanner] = useState<BannerConfig>(DEFAULT_BANNER_CONFIG);
  const [draft, setDraft] = useState<BannerDraft>(DEFAULT_BANNER_CONFIG);
  const [bannerError, setBannerError] = useState<string | null>(null);
  const [bannerSaved, setBannerSaved] = useState(false);

  const [alertSeq, setAlertSeq] = useState(1);
  const [alertQueue, setAlertQueue] = useState<readonly AlertPreviewItem[]>(() => [
    createAlertPreviewItem('sub', 1),
  ]);

  const toneOptions: SegmentedOption<BannerTone>[] = [
    { value: 'cyan', label: t('obsStudio.tones.cyan') },
    { value: 'amber', label: t('obsStudio.tones.amber') },
    { value: 'violet', label: t('obsStudio.tones.violet') },
    { value: 'emerald', label: t('obsStudio.tones.emerald') },
  ];

  const handleApplyBanner = (e: FormEvent) => {
    e.preventDefault();
    setBannerSaved(false);
    const check = validateBannerDraft(draft);
    if (!check.ok) {
      const key = check.reason === 'required' ? 'arcade.errors.required' : 'arcade.errors.tooLong';
      setBannerError(
        t(key, {
          field: t(`obsStudio.banner.fields.${check.field}`),
          max: check.max ?? BANNER_BOUNDS.titleMaxLen,
        }),
      );
      return;
    }
    setBannerError(null);
    setBanner(check.config);
    setBannerSaved(true);
  };

  const handleTriggerAlert = (kind: AlertPreviewKind) => {
    const nextSeq = alertSeq + 1;
    setAlertSeq(nextSeq);
    const item = createAlertPreviewItem(kind, nextSeq);
    setAlertQueue((prev) => enqueueAlertPreview(prev, item));
  };

  return (
    <div className="suit-settings-mod">
      <div className="suit-earning-banner">
        <div className="suit-earning-banner-copy">
          <Info size={16} aria-hidden />
          <span>{t('obsStudio.previewNotice')}</span>
        </div>
        <StatusBadge status="info">{t('obsStudio.previewBadge')}</StatusBadge>
      </div>

      <div className="suit-obs-studio-grid">
        {/* ---- Banner Designer & Live Preview ---- */}
        <div className="suit-obs-studio-card">
          <div className="suit-obs-row-head">
            <span className="suit-title suit-earning-audit-note">
              <Megaphone size={15} aria-hidden />
              {t('obsStudio.banner.heading')}
            </span>
            <StatusBadge status={banner.visible ? 'online' : 'offline'} showLed>
              {banner.visible ? t('obsStudio.banner.visible') : t('obsStudio.banner.hidden')}
            </StatusBadge>
          </div>

          <div
            className={`suit-banner-preview is-tone-${banner.tone}${banner.visible ? '' : ' is-hidden'}`}
            aria-live="polite"
          >
            <div className="suit-banner-preview-main">
              {banner.tag && <span className="suit-banner-tag">{banner.tag}</span>}
              <p className="suit-title suit-banner-title">{banner.title}</p>
              {banner.subtitle && <p className="suit-banner-sub">{banner.subtitle}</p>}
            </div>
            {banner.cta && <span className="suit-cmd-chip suit-num">{banner.cta}</span>}
          </div>

          <form className="suit-earning-form" onSubmit={handleApplyBanner} noValidate>
            <div className="suit-earning-grid">
              <label className="suit-field">
                <span className="suit-field-label">{t('obsStudio.banner.fields.tag')}</span>
                <input
                  type="text"
                  className="suit-input suit-input-plain"
                  value={draft.tag}
                  onChange={(e) => {
                    setDraft((p) => ({ ...p, tag: e.target.value }));
                    setBannerError(null);
                    setBannerSaved(false);
                  }}
                  maxLength={BANNER_BOUNDS.tagMaxLen + 6}
                />
              </label>

              <label className="suit-field">
                <span className="suit-field-label">{t('obsStudio.banner.fields.title')}</span>
                <input
                  type="text"
                  className="suit-input suit-input-plain"
                  value={draft.title}
                  onChange={(e) => {
                    setDraft((p) => ({ ...p, title: e.target.value }));
                    setBannerError(null);
                    setBannerSaved(false);
                  }}
                  maxLength={BANNER_BOUNDS.titleMaxLen + 8}
                />
              </label>

              <label className="suit-field">
                <span className="suit-field-label">{t('obsStudio.banner.fields.subtitle')}</span>
                <input
                  type="text"
                  className="suit-input suit-input-plain"
                  value={draft.subtitle}
                  onChange={(e) => {
                    setDraft((p) => ({ ...p, subtitle: e.target.value }));
                    setBannerError(null);
                    setBannerSaved(false);
                  }}
                  maxLength={BANNER_BOUNDS.subtitleMaxLen + 10}
                />
              </label>

              <label className="suit-field">
                <span className="suit-field-label">{t('obsStudio.banner.fields.cta')}</span>
                <input
                  type="text"
                  className="suit-input suit-num suit-input-plain"
                  value={draft.cta}
                  onChange={(e) => {
                    setDraft((p) => ({ ...p, cta: e.target.value }));
                    setBannerError(null);
                    setBannerSaved(false);
                  }}
                  maxLength={BANNER_BOUNDS.ctaMaxLen + 6}
                />
              </label>
            </div>

            <div className="suit-obs-presets">
              <SegmentedControl
                value={draft.tone}
                options={toneOptions}
                onChange={(tone) => {
                  setDraft((p) => ({ ...p, tone }));
                  setBannerSaved(false);
                }}
                ariaLabel={t('obsStudio.banner.toneLabel')}
              />
              <label className="suit-obs-check">
                <input
                  type="checkbox"
                  checked={draft.visible}
                  onChange={(e) => {
                    setDraft((p) => ({ ...p, visible: e.target.checked }));
                    setBannerSaved(false);
                  }}
                />
                <span>{t('obsStudio.banner.showOnOverlay')}</span>
              </label>
            </div>

            {bannerError && (
              <div className="suit-inline-alert is-error" role="alert">
                <AlertTriangle size={14} aria-hidden />
                <span>{bannerError}</span>
              </div>
            )}

            {bannerSaved && (
              <div className="suit-inline-alert is-ok" role="status">
                <Check size={14} aria-hidden />
                <span>{t('obsStudio.banner.appliedNotice')}</span>
              </div>
            )}

            <div className="suit-earning-actions">
              <SuitButton type="submit" variant="primary">
                <Sparkles size={14} aria-hidden />
                {t('obsStudio.banner.applyPreview')}
              </SuitButton>
            </div>
          </form>
        </div>

        {/* ---- Twitch Alerts Preview Deck ---- */}
        <div className="suit-obs-studio-card">
          <div className="suit-obs-row-head">
            <span className="suit-title suit-earning-audit-note">
              <Bell size={15} aria-hidden />
              {t('obsStudio.alerts.heading')}
            </span>
            {alertQueue.length > 0 && (
              <SuitButton onClick={() => setAlertQueue([])}>
                <Trash2 size={13} aria-hidden />
                {t('obsStudio.alerts.clearQueue')}
              </SuitButton>
            )}
          </div>

          <p className="suit-hint">{t('obsStudio.alerts.hint')}</p>

          <div
            className="suit-settings-mod-scenarios"
            role="group"
            aria-label={t('obsStudio.alerts.heading')}
          >
            {ALERT_PREVIEW_KINDS.map((kind) => (
              <SuitButton key={kind} onClick={() => handleTriggerAlert(kind)}>
                <Bell size={13} aria-hidden />
                {t(`obsStudio.alerts.kinds.${kind}`)}
              </SuitButton>
            ))}
          </div>

          {alertQueue.length === 0 ? (
            <p className="suit-hint">{t('obsStudio.alerts.emptyQueue')}</p>
          ) : (
            <div className="suit-alert-queue" aria-live="polite">
              {alertQueue.map((item) => (
                <div key={item.id} className={`suit-alert-pill is-tone-${item.tone}`}>
                  <div className="suit-alert-pill-copy">
                    <span className="suit-title">{t(`obsStudio.alerts.kinds.${item.kind}`)}</span>
                    <span className="suit-hint suit-num">
                      {t(`obsStudio.alerts.messages.${item.kind}`, {
                        actor: item.actor,
                        amount: item.amount,
                      })}
                    </span>
                  </div>
                  <SuitButton
                    onClick={() => setAlertQueue((prev) => dismissAlertPreview(prev, item.id))}
                    aria-label={t('obsStudio.alerts.dismiss')}
                  >
                    <X size={13} aria-hidden />
                  </SuitButton>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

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
  clearVisibleAlertPreviewQueue,
  createAlertPreviewItem,
  createAlertPreviewQueue,
  createDefaultBannerConfig,
  dismissAlertPreviewState,
  enqueueAlertPreviewState,
  validateBannerDraft,
  type AlertPreviewKind,
  type AlertPreviewQueueState,
  type BannerConfig,
  type BannerDraft,
  type BannerTone,
} from './obsStudioModels';
import { alertsIpc } from '../ipc';
import { AlertSoundsPanel } from './AlertSoundsPanel';

/** What the last rehearsal send to the OBS overlay did. */
type AlertSendState = 'sent' | 'overlayDown' | 'sendFailed' | null;

/**
 * OBS Banner Designer & Twitch Alerts Preview Studio (`OBS-05`, SQP-024).
 *
 * Rehearsal mode: the banner is a local preview only. Rehearsal alerts also
 * go to the OBS alerts page through `alerts_rehearse` (SQP-036), tagged TEST
 * there; nothing is written to SQLite and no Twitch event is faked.
 */
export function ObsStudioPanel() {
  const { t } = useTranslation();

  // Read localized banner defaults from locale catalogs so switching es/en
  // updates untouched defaults automatically without overwriting operator edits.
  const localizedDefaults = createDefaultBannerConfig({
    tag: t('obsStudio.banner.defaults.tag'),
    title: t('obsStudio.banner.defaults.title'),
    subtitle: t('obsStudio.banner.defaults.subtitle'),
    cta: t('obsStudio.banner.defaults.cta'),
  });

  const [bannerEdited, setBannerEdited] = useState(false);
  const [customBanner, setCustomBanner] = useState<BannerConfig>(localizedDefaults);
  const [customDraft, setCustomDraft] = useState<BannerDraft>(localizedDefaults);
  const [bannerError, setBannerError] = useState<string | null>(null);
  const [bannerSaved, setBannerSaved] = useState(false);

  const banner = bannerEdited ? customBanner : localizedDefaults;
  const draft = bannerEdited ? customDraft : localizedDefaults;

  const [alertSeq, setAlertSeq] = useState(1);
  const [alertState, setAlertState] = useState<AlertPreviewQueueState>(() =>
    createAlertPreviewQueue([createAlertPreviewItem('sub', 1)]),
  );
  const [alertSend, setAlertSend] = useState<AlertSendState>(null);

  const toneOptions: SegmentedOption<BannerTone>[] = [
    { value: 'cyan', label: t('obsStudio.tones.cyan') },
    { value: 'amber', label: t('obsStudio.tones.amber') },
    { value: 'violet', label: t('obsStudio.tones.violet') },
    { value: 'emerald', label: t('obsStudio.tones.emerald') },
  ];

  const updateDraft = (patch: Partial<BannerDraft>) => {
    const base = bannerEdited ? customDraft : localizedDefaults;
    if (!bannerEdited) {
      setCustomBanner(localizedDefaults);
      setBannerEdited(true);
    }
    setCustomDraft({ ...base, ...patch });
    setBannerError(null);
    setBannerSaved(false);
  };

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
    setBannerEdited(true);
    setCustomDraft(check.config);
    setCustomBanner(check.config);
    setBannerSaved(true);
  };

  const handleTriggerAlert = (kind: AlertPreviewKind) => {
    const nextSeq = alertSeq + 1;
    setAlertSeq(nextSeq);
    const item = createAlertPreviewItem(kind, nextSeq);
    setAlertState((prev) => enqueueAlertPreviewState(prev, item));
    alertsIpc
      .rehearse(kind)
      .then((r) => setAlertSend(r.overlayRunning ? 'sent' : 'overlayDown'))
      .catch(() => setAlertSend('sendFailed'));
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
                  onChange={(e) => updateDraft({ tag: e.target.value })}
                  maxLength={BANNER_BOUNDS.tagMaxLen + 6}
                />
              </label>

              <label className="suit-field">
                <span className="suit-field-label">{t('obsStudio.banner.fields.title')}</span>
                <input
                  type="text"
                  className="suit-input suit-input-plain"
                  value={draft.title}
                  onChange={(e) => updateDraft({ title: e.target.value })}
                  maxLength={BANNER_BOUNDS.titleMaxLen + 8}
                />
              </label>

              <label className="suit-field">
                <span className="suit-field-label">{t('obsStudio.banner.fields.subtitle')}</span>
                <input
                  type="text"
                  className="suit-input suit-input-plain"
                  value={draft.subtitle}
                  onChange={(e) => updateDraft({ subtitle: e.target.value })}
                  maxLength={BANNER_BOUNDS.subtitleMaxLen + 10}
                />
              </label>

              <label className="suit-field">
                <span className="suit-field-label">{t('obsStudio.banner.fields.cta')}</span>
                <input
                  type="text"
                  className="suit-input suit-num suit-input-plain"
                  value={draft.cta}
                  onChange={(e) => updateDraft({ cta: e.target.value })}
                  maxLength={BANNER_BOUNDS.ctaMaxLen + 6}
                />
              </label>
            </div>

            <div className="suit-obs-presets">
              <SegmentedControl
                value={draft.tone}
                options={toneOptions}
                onChange={(tone) => updateDraft({ tone })}
                ariaLabel={t('obsStudio.banner.toneLabel')}
              />
              <label className="suit-obs-check">
                <input
                  type="checkbox"
                  checked={draft.visible}
                  onChange={(e) => updateDraft({ visible: e.target.checked })}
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
            {alertState.items.length > 0 && (
              <SuitButton
                onClick={() => setAlertState((prev) => clearVisibleAlertPreviewQueue(prev))}
              >
                <Trash2 size={13} aria-hidden />
                {t('obsStudio.alerts.clearQueue')}
              </SuitButton>
            )}
          </div>

          <p className="suit-hint">{t('obsStudio.alerts.hint')}</p>

          {alertSend && (
            <div
              className={`suit-inline-alert ${alertSend === 'sent' ? 'is-ok' : 'is-error'}`}
              role="status"
            >
              {alertSend === 'sent' ? (
                <Check size={14} aria-hidden />
              ) : (
                <AlertTriangle size={14} aria-hidden />
              )}
              <span>
                {t(
                  alertSend === 'sent'
                    ? 'obsStudio.alerts.sentNotice'
                    : `obsStudio.alerts.${alertSend}`,
                )}
              </span>
            </div>
          )}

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

          {alertState.items.length === 0 ? (
            <p className="suit-hint">{t('obsStudio.alerts.emptyQueue')}</p>
          ) : (
            <div className="suit-alert-queue" aria-live="polite">
              {alertState.items.map((item) => (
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
                    onClick={() => setAlertState((prev) => dismissAlertPreviewState(prev, item.id))}
                    aria-label={t('obsStudio.alerts.dismiss')}
                  >
                    <X size={13} aria-hidden />
                  </SuitButton>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* ---- Custom alert sounds (SQP-036) ---- */}
        <AlertSoundsPanel />
      </div>
    </div>
  );
}

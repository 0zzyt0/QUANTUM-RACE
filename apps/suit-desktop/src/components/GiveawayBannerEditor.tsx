import { useEffect, useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import {
  AlertTriangle,
  Check,
  Copy,
  Eye,
  EyeOff,
  Megaphone,
  RefreshCw,
  Send,
  Sparkles,
} from 'lucide-react';
import {
  SegmentedControl,
  StatusBadge,
  SuitButton,
  type SegmentedOption,
} from '@quantum-race/suit-ui';
import {
  bannerIpc,
  type GiveawayView,
  type LiveBannerConfig,
  type LiveBannerFormat,
  type LiveBannerTone,
} from '../ipc';
import {
  LIVE_BANNER_BOUNDS,
  createDefaultLiveBannerConfig,
  syncBannerFromGiveaway,
  validateLiveBannerConfig,
} from './giveawayBannerModels';
import { isLoopbackOverlayUrl, maskOverlayUrl } from './overlayHelpers';

interface GiveawayBannerEditorProps {
  activeGiveaway: GiveawayView | null;
  bannerUrl: string;
}

/**
 * Real live OBS Banner Editor (`SQP-068`): persists per profile in Rust and
 * pushes updates immediately to `/overlay/banner` with 4 formats,
 * transparent-background toggle, and Star Citizen hologram mode.
 */
export function GiveawayBannerEditor({ activeGiveaway, bannerUrl }: GiveawayBannerEditorProps) {
  const { t } = useTranslation();

  const [draft, setDraft] = useState<LiveBannerConfig>(() =>
    createDefaultLiveBannerConfig({
      tag: t('giveawayHub.banner.defaults.tag'),
      title: t('giveawayHub.banner.defaults.title'),
      prizeLabel: t('giveawayHub.banner.defaults.prizeLabel'),
      subtitle: t('giveawayHub.banner.defaults.subtitle'),
      entryCommand: '!registrar',
    }),
  );
  const [loaded, setLoaded] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [copied, setCopied] = useState(false);
  const [revealed, setRevealed] = useState(false);

  useEffect(() => {
    let alive = true;
    bannerIpc
      .getConfig()
      .then((cfg) => {
        if (!alive) return;
        setDraft(cfg);
        setLoaded(true);
      })
      .catch(() => {
        if (alive) setLoaded(true);
      });
    return () => {
      alive = false;
    };
  }, []);

  const formatOptions: SegmentedOption<LiveBannerFormat>[] = [
    { value: 'bar', label: t('giveawayHub.banner.formats.bar') },
    { value: 'card', label: t('giveawayHub.banner.formats.card') },
    { value: 'hero', label: t('giveawayHub.banner.formats.hero') },
    { value: 'ticker', label: t('giveawayHub.banner.formats.ticker') },
  ];

  const toneOptions: SegmentedOption<LiveBannerTone>[] = [
    { value: 'cyan', label: t('obsStudio.tones.cyan') },
    { value: 'amber', label: t('obsStudio.tones.amber') },
    { value: 'violet', label: t('obsStudio.tones.violet') },
    { value: 'emerald', label: t('obsStudio.tones.emerald') },
  ];

  const patch = (next: Partial<LiveBannerConfig>) => {
    setDraft((prev) => ({ ...prev, ...next }));
    setError(null);
    setSaved(false);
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
    setSaved(false);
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
    setSaved(false);
    bannerIpc
      .saveConfig(check.config)
      .then((persisted) => {
        setDraft(persisted);
        setSaved(true);
      })
      .catch(() => {
        setError(t('giveawayHub.banner.saveFailed'));
      })
      .finally(() => setSaving(false));
  };

  const handleCopyUrl = () => {
    if (!bannerUrl || !isLoopbackOverlayUrl(bannerUrl)) return;
    void navigator.clipboard?.writeText(bannerUrl).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    });
  };

  const shownUrl = bannerUrl ? (revealed ? bannerUrl : maskOverlayUrl(bannerUrl)) : '—';

  const previewClass = [
    'suit-holo-preview-box',
    `is-format-${draft.format}`,
    `is-tone-${draft.tone}`,
    draft.transparentBg ? 'is-transparent-bg' : '',
    draft.hologram ? 'is-hologram' : '',
    draft.visible ? '' : 'is-hidden',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <div className="suit-arcade-console">
      <div className="suit-obs-row-head">
        <span className="suit-title suit-earning-audit-note">
          <Megaphone size={15} aria-hidden />
          {t('giveawayHub.banner.liveHeading')}
        </span>
        <div className="suit-comms-badges">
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

      {/* Live WYSIWYG Preview Stage */}
      <div
        className={`suit-holo-preview-stage${draft.transparentBg ? ' is-checker' : ''}`}
        aria-label={t('giveawayHub.banner.previewLabel')}
      >
        <div className={previewClass}>
          {draft.hologram && <span className="suit-holo-preview-scanlines" aria-hidden />}
          <div className="suit-holo-preview-content">
            <div className="suit-holo-preview-main">
              {draft.tag && <span className="suit-holo-preview-pill">{draft.tag}</span>}
              <p className="suit-title suit-holo-preview-title">
                {draft.title || t('giveawayHub.banner.defaults.title')}
              </p>
              {draft.prizeLabel && <p className="suit-holo-preview-prize">{draft.prizeLabel}</p>}
              {draft.subtitle && <p className="suit-holo-preview-sub">{draft.subtitle}</p>}
            </div>
            {draft.entryCommand && (
              <span className="suit-cmd-chip suit-num suit-holo-preview-cmd">
                <Sparkles size={12} aria-hidden />
                {draft.entryCommand}
              </span>
            )}
          </div>
        </div>
        {draft.hologram && draft.visible && (
          <div className={`suit-holo-preview-emitter is-tone-${draft.tone}`} aria-hidden />
        )}
      </div>

      <form className="suit-earning-form" onSubmit={handleSave} noValidate>
        <div className="suit-earning-grid">
          <div className="suit-field">
            <span className="suit-field-label">{t('giveawayHub.banner.formatLabel')}</span>
            <SegmentedControl
              value={draft.format}
              options={formatOptions}
              onChange={(format) => patch({ format })}
              ariaLabel={t('giveawayHub.banner.formatLabel')}
            />
          </div>

          <div className="suit-field">
            <span className="suit-field-label">{t('obsStudio.banner.toneLabel')}</span>
            <SegmentedControl
              value={draft.tone}
              options={toneOptions}
              onChange={(tone) => patch({ tone })}
              ariaLabel={t('obsStudio.banner.toneLabel')}
            />
          </div>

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
        </div>

        <div className="suit-obs-presets">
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
              checked={draft.transparentBg}
              onChange={(e) => patch({ transparentBg: e.target.checked })}
            />
            <span>{t('giveawayHub.banner.transparentToggle')}</span>
          </label>

          <label className="suit-obs-check">
            <input
              type="checkbox"
              checked={draft.hologram}
              onChange={(e) => patch({ hologram: e.target.checked })}
            />
            <span>{t('giveawayHub.banner.hologramToggle')}</span>
          </label>
        </div>

        {error && (
          <div className="suit-inline-alert is-error" role="alert">
            <AlertTriangle size={14} aria-hidden />
            <span>{error}</span>
          </div>
        )}

        {saved && (
          <div className="suit-inline-alert is-ok" role="status">
            <Check size={14} aria-hidden />
            <span>{t('giveawayHub.banner.savedLive')}</span>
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

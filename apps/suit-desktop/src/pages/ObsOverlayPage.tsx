import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  AlertTriangle,
  Check,
  Copy,
  Eye,
  EyeOff,
  KeyRound,
  MonitorPlay,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Volume2,
} from 'lucide-react';
import {
  RACE_CLOSED_TRACK_IDS,
  RACE_MAX_LAPS,
  RACE_MIN_LAPS,
  RACE_MUSIC_CATALOG,
  RACE_OPEN_TRACK_IDS,
  isClosedRaceTrack,
  resolveRaceTrackTheme,
  type RaceMusicTrackId,
  type RaceTrackId,
} from '@quantum-race/suit-renderers';
import {
  SegmentedControl,
  StatusBadge,
  SuitButton,
  SuitModal,
  SuitPanel,
  type SegmentedOption,
  type SuitLocale,
} from '@quantum-race/suit-ui';
import {
  isIpcError,
  overlayIpc,
  type IpcError,
  type OverlayStatus,
  type OverlayView,
} from '../ipc';
import { ObsStudioPanel } from '../components/ObsStudioPanel';
import {
  DEFAULT_OBS_ALERT_VOLUME,
  DEFAULT_OBS_URL_OPTIONS,
  OVERLAY_VIEW_META,
  buildObsSourceUrl,
  isLoopbackOverlayUrl,
  mapOverlayErrorKey,
  maskOverlayUrl,
  summarizeObsRejections,
  type ObsHangarArtPreset,
  type ObsLangPreset,
  type ObsLayoutPreset,
  type ObsMotionPreset,
  type ObsRenderModePreset,
  type ObsUrlOptions,
} from '../components/overlayHelpers';

/**
 * OBS Overlay loopback server console wired to Claude's `overlayIpc` (`SQP-016`).
 *
 * Security invariant: URLs carry per-scope keys and are masked by default.
 * Unmasked URLs are only copied on explicit click or revealed temporarily for a
 * single row, and are never logged.
 */
export function ObsOverlayPage() {
  const { t, i18n } = useTranslation();
  const [status, setStatus] = useState<OverlayStatus | null>(null);
  const [loadError, setLoadError] = useState<IpcError | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [restarting, setRestarting] = useState(false);
  const [rotating, setRotating] = useState(false);
  const [rotateModalOpen, setRotateModalOpen] = useState(false);
  const [rotatedNotice, setRotatedNotice] = useState(false);

  const [options, setOptions] = useState<ObsUrlOptions>(() => ({
    ...DEFAULT_OBS_URL_OPTIONS,
    lang: i18n.language === 'en' ? 'en' : 'es',
    renderMode: '3d',
    hangarArt: 'svg',
    alertVolume: DEFAULT_OBS_ALERT_VOLUME,
    demoPreview: false,
    demoAlertSound: true,
    demoRaceTrack: 'arccorp',
    demoRaceLaps: 3,
    demoRaceMusic: 'auto',
  }));
  const locale: SuitLocale = i18n.language === 'en' ? 'en' : 'es';
  const [copiedView, setCopiedView] = useState<OverlayView | null>(null);
  const [copyFailedView, setCopyFailedView] = useState<OverlayView | null>(null);
  const [revealedView, setRevealedView] = useState<OverlayView | null>(null);

  const mountedRef = useRef(true);
  const revealTimerRef = useRef<number | null>(null);

  const clearRevealTimer = useCallback(() => {
    if (revealTimerRef.current !== null) {
      window.clearTimeout(revealTimerRef.current);
      revealTimerRef.current = null;
    }
  }, []);

  const refreshStatus = useCallback(() => {
    return overlayIpc
      .getStatus()
      .then((next) => {
        if (!mountedRef.current) return;
        setStatus(next);
        setLoadError(null);
      })
      .catch((err: unknown) => {
        if (!mountedRef.current) return;
        setLoadError(isIpcError(err) ? err : { code: 'IPC_ERROR', message: '' });
      });
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    void refreshStatus();
    const id = window.setInterval(() => void refreshStatus(), 8000);
    return () => {
      mountedRef.current = false;
      window.clearInterval(id);
      clearRevealTimer();
    };
  }, [refreshStatus, clearRevealTimer]);

  const urlMap = useMemo(() => {
    const map = new Map<OverlayView, string>();
    if (status) {
      for (const item of status.urls) {
        map.set(item.view, item.url);
      }
    }
    return map;
  }, [status]);

  const handleRestart = () => {
    if (restarting) return;
    setRestarting(true);
    setActionError(null);
    overlayIpc
      .restart()
      .then((next) => {
        if (!mountedRef.current) return;
        setStatus(next);
        setLoadError(null);
      })
      .catch((err: unknown) => {
        if (!mountedRef.current) return;
        setActionError(isIpcError(err) ? t(mapOverlayErrorKey(err)) : t('obs.errors.generic'));
      })
      .finally(() => {
        if (mountedRef.current) setRestarting(false);
      });
  };

  const handleConfirmRotate = () => {
    if (rotating) return;
    setRotating(true);
    setActionError(null);
    setRotatedNotice(false);
    overlayIpc
      .rotateKeys(true)
      .then((next) => {
        if (!mountedRef.current) return;
        setStatus(next);
        setLoadError(null);
        setRevealedView(null);
        clearRevealTimer();
        setRotateModalOpen(false);
        setRotatedNotice(true);
      })
      .catch((err: unknown) => {
        if (!mountedRef.current) return;
        setActionError(isIpcError(err) ? t(mapOverlayErrorKey(err)) : t('obs.errors.generic'));
        setRotateModalOpen(false);
      })
      .finally(() => {
        if (mountedRef.current) setRotating(false);
      });
  };

  const handleCopyUrl = (view: OverlayView, fullUrl: string) => {
    if (!isLoopbackOverlayUrl(fullUrl)) return;
    setCopyFailedView(null);
    const clipboard = typeof navigator !== 'undefined' ? navigator.clipboard : undefined;
    if (!clipboard?.writeText) {
      setCopyFailedView(view);
      return;
    }
    void clipboard
      .writeText(fullUrl)
      .then(() => {
        if (!mountedRef.current) return;
        setCopiedView(view);
        setCopyFailedView((cur) => (cur === view ? null : cur));
        window.setTimeout(() => {
          if (mountedRef.current) setCopiedView((cur) => (cur === view ? null : cur));
        }, 2000);
      })
      .catch(() => {
        if (mountedRef.current) setCopyFailedView(view);
      });
  };

  const handleToggleReveal = (view: OverlayView) => {
    clearRevealTimer();
    setCopyFailedView((cur) => (cur === view ? null : cur));
    if (revealedView === view) {
      setRevealedView(null);
      return;
    }
    setRevealedView(view);
    // Automatically re-mask after 10 seconds to prevent accidental stream leaks.
    revealTimerRef.current = window.setTimeout(() => {
      if (mountedRef.current) setRevealedView(null);
    }, 10_000);
  };

  const layoutOptions: SegmentedOption<ObsLayoutPreset>[] = [
    { value: 'auto', label: t('obs.presets.auto') },
    { value: 'landscape', label: '16:9' },
    { value: 'portrait', label: '9:16' },
  ];

  const motionOptions: SegmentedOption<ObsMotionPreset>[] = [
    { value: 'auto', label: t('obs.presets.motionFull') },
    { value: 'reduced', label: t('obs.presets.motionReduced') },
  ];

  const langOptions: SegmentedOption<ObsLangPreset>[] = [
    { value: 'es', label: 'ES' },
    { value: 'en', label: 'EN' },
  ];

  const renderModeOptions: SegmentedOption<ObsRenderModePreset>[] = [
    { value: '3d', label: t('obs.presets.mode3d') },
    { value: '2d', label: t('obs.presets.mode2d') },
  ];

  const hangarArtOptions: SegmentedOption<ObsHangarArtPreset>[] = [
    { value: 'svg', label: t('obs.presets.artSvg') },
    { value: 'pixel', label: t('obs.presets.artPixel') },
  ];

  const coreViews = OVERLAY_VIEW_META.filter((m) => m.group === 'core');
  const gameViews = OVERLAY_VIEW_META.filter((m) => m.group === 'games');
  const endpoint = status ? `http://127.0.0.1:${status.port}` : 'http://127.0.0.1:8787';
  const rejectionSummary = useMemo(
    () => summarizeObsRejections(status?.rejectedSources),
    [status?.rejectedSources],
  );
  const rejectionByView = useMemo(
    () => new Map((status?.rejectedSources ?? []).map((r) => [r.view, r])),
    [status?.rejectedSources],
  );

  const renderGroup = (items: readonly (typeof OVERLAY_VIEW_META)[number][]) => (
    <div className="suit-obs-list">
      {items.map((meta) => {
        const baseUrl = urlMap.get(meta.view) ?? '';
        const fullUrl = baseUrl ? buildObsSourceUrl(baseUrl, options, meta.view) : '';
        const isRevealed = revealedView === meta.view;
        const shownUrl = fullUrl ? (isRevealed ? fullUrl : maskOverlayUrl(fullUrl)) : '—';
        const isCopied = copiedView === meta.view;
        const copyFailed = copyFailedView === meta.view;
        const rejection = rejectionByView.get(meta.view);

        return (
          <div key={meta.view} className="suit-obs-row">
            <div className="suit-obs-row-head">
              <div className="suit-obs-row-title">
                <p className="suit-title">{t(`obs.views.${meta.view}`)}</p>
                <span className="suit-cmd-chip suit-num">{meta.scope}</span>
                <span className="suit-hint suit-num">{meta.recommendedSize}</span>
                {rejection && (
                  <StatusBadge status="error" showLed>
                    {t('obs.rejectedBadge', {
                      status: rejection.status,
                      count: rejection.count,
                    })}
                  </StatusBadge>
                )}
              </div>
              <div className="suit-obs-row-actions">
                <span className="suit-obs-reveal-warn">{t('obs.revealStreamWarn')}</span>
                <SuitButton
                  onClick={() => handleToggleReveal(meta.view)}
                  disabled={!fullUrl}
                  aria-label={isRevealed ? t('obs.hideUrl') : t('obs.revealUrl')}
                >
                  {isRevealed ? <EyeOff size={14} aria-hidden /> : <Eye size={14} aria-hidden />}
                  {isRevealed ? t('obs.hideUrl') : t('obs.revealUrl')}
                </SuitButton>
                <SuitButton
                  variant="primary"
                  onClick={() => handleCopyUrl(meta.view, fullUrl)}
                  disabled={!fullUrl}
                >
                  {isCopied ? <Check size={14} aria-hidden /> : <Copy size={14} aria-hidden />}
                  {isCopied ? t('obs.copied') : t('obs.copyUrl')}
                </SuitButton>
              </div>
            </div>
            <p className="suit-obs-url suit-num" data-masked={!isRevealed}>
              {shownUrl}
            </p>
            {copyFailed && (
              <div className="suit-inline-alert is-warn" role="alert">
                <AlertTriangle size={14} aria-hidden />
                <span>{t('obs.copyFailed')}</span>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );

  return (
    <div className="suit-grid">
      <SuitPanel
        title={t('obs.serverTitle')}
        code="OBS-01"
        tone={status?.running ? 'emerald' : status ? 'crimson' : 'cyan'}
        className="suit-span-2"
        actions={
          <StatusBadge
            status={status === null ? 'standby' : status.running ? 'online' : 'error'}
            showLed
            pulse={Boolean(status?.running)}
          >
            {status === null
              ? t('obs.summary.checking')
              : status.running
                ? t('obs.summary.running')
                : t('obs.summary.stopped')}
          </StatusBadge>
        }
      >
        <div className="suit-obs-server">
          <div className="suit-twitch-banner">
            <div className="suit-twitch-banner-copy">
              <ShieldCheck size={16} aria-hidden />
              <span>{t('obs.securityHint')}</span>
            </div>
            <span className="suit-cmd-chip suit-num">{endpoint}</span>
          </div>

          {loadError && (
            <div className="suit-inline-alert is-error" role="alert">
              <AlertTriangle size={15} aria-hidden />
              <span>
                {t(mapOverlayErrorKey(loadError))} ({loadError.code})
              </span>
            </div>
          )}

          {status && !status.running && status.error && (
            <div className="suit-inline-alert is-error" role="alert">
              <AlertTriangle size={15} aria-hidden />
              <span>{status.error}</span>
            </div>
          )}

          {actionError && (
            <div className="suit-inline-alert is-error" role="alert">
              <AlertTriangle size={15} aria-hidden />
              <span>{actionError}</span>
            </div>
          )}

          {rotatedNotice && (
            <div className="suit-inline-alert is-ok" role="status">
              <Check size={15} aria-hidden />
              <span>{t('obs.rotatedSuccess')}</span>
            </div>
          )}

          {rejectionSummary.views.length > 0 && (
            <div className="suit-inline-alert is-warn" role="alert">
              <AlertTriangle size={16} aria-hidden />
              <div className="suit-obs-server">
                <strong>
                  {t('obs.rejectedBannerTitle', { count: rejectionSummary.totalCount })}
                </strong>
                <span>
                  {t('obs.rejectedBannerDesc', { views: rejectionSummary.views.join(', ') })}
                </span>
                <div className="suit-obs-actions">
                  {rejectionSummary.views.map((viewName) => {
                    const matched = OVERLAY_VIEW_META.find((m) => m.view === viewName);
                    const base = matched ? urlMap.get(matched.view) : undefined;
                    if (!matched || !base) return null;
                    const full = buildObsSourceUrl(base, options, matched.view);
                    const isCopied = copiedView === matched.view;
                    return (
                      <SuitButton
                        key={matched.view}
                        variant="primary"
                        onClick={() => handleCopyUrl(matched.view, full)}
                      >
                        {isCopied ? (
                          <Check size={14} aria-hidden />
                        ) : (
                          <Copy size={14} aria-hidden />
                        )}
                        {isCopied
                          ? t('obs.copied')
                          : t('obs.copyRejectedUrl', { view: matched.view })}
                      </SuitButton>
                    );
                  })}
                </div>
              </div>
            </div>
          )}

          <div className="suit-obs-controls">
            <div className="suit-obs-meta suit-num">
              <MonitorPlay size={15} aria-hidden />
              <span>{t('obs.sourcesCount', { count: status?.urls.length ?? 0 })}</span>
            </div>
            <div className="suit-obs-actions">
              <SuitButton onClick={() => void refreshStatus()}>
                <RefreshCw size={14} aria-hidden />
                {t('obs.refresh')}
              </SuitButton>
              <SuitButton onClick={handleRestart} disabled={restarting}>
                <RotateCcw size={14} aria-hidden />
                {restarting ? t('obs.restarting') : t('obs.restartServer')}
              </SuitButton>
              <SuitButton
                variant="danger"
                onClick={() => setRotateModalOpen(true)}
                disabled={rotating}
              >
                <KeyRound size={14} aria-hidden />
                {t('obs.rotateKeys')}
              </SuitButton>
            </div>
          </div>
        </div>
      </SuitPanel>

      <SuitPanel title={t('obs.presetsTitle')} code="OBS-02" tone="cyan" className="suit-span-2">
        <p className="suit-panel-desc">{t('obs.presetsHint')}</p>
        <div className="suit-obs-presets">
          <label className="suit-obs-check">
            <input
              type="checkbox"
              checked={options.transparent}
              onChange={(e) => setOptions((prev) => ({ ...prev, transparent: e.target.checked }))}
            />
            <span>{t('obs.presets.transparent')}</span>
          </label>

          <SegmentedControl
            value={options.layout}
            options={layoutOptions}
            onChange={(layout) => setOptions((prev) => ({ ...prev, layout }))}
            ariaLabel={t('obs.presets.layoutLabel')}
          />

          <SegmentedControl
            value={options.motion}
            options={motionOptions}
            onChange={(motion) => setOptions((prev) => ({ ...prev, motion }))}
            ariaLabel={t('obs.presets.motionLabel')}
          />

          <SegmentedControl
            value={options.lang}
            options={langOptions}
            onChange={(lang) => setOptions((prev) => ({ ...prev, lang }))}
            ariaLabel={t('obs.presets.langLabel')}
          />

          <SegmentedControl
            value={options.renderMode ?? '3d'}
            options={renderModeOptions}
            onChange={(renderMode) => setOptions((prev) => ({ ...prev, renderMode }))}
            ariaLabel={t('obs.presets.renderModeLabel')}
          />

          <SegmentedControl
            value={options.hangarArt ?? 'svg'}
            options={hangarArtOptions}
            onChange={(hangarArt) => setOptions((prev) => ({ ...prev, hangarArt }))}
            ariaLabel={t('obs.presets.hangarArtLabel')}
          />

          <label className="suit-obs-volume-control">
            <Volume2 size={14} aria-hidden />
            <span>
              {t('obs.presets.alertVolume')} ({options.alertVolume ?? DEFAULT_OBS_ALERT_VOLUME}%)
            </span>
            <input
              type="range"
              min={0}
              max={100}
              step={5}
              value={options.alertVolume ?? DEFAULT_OBS_ALERT_VOLUME}
              aria-label={t('obs.presets.alertVolume')}
              onChange={(e) =>
                setOptions((prev) => ({ ...prev, alertVolume: Number(e.target.value) }))
              }
            />
          </label>

          <label className="suit-obs-check">
            <input
              type="checkbox"
              checked={Boolean(options.demoPreview)}
              onChange={(e) => setOptions((prev) => ({ ...prev, demoPreview: e.target.checked }))}
            />
            <span>{t('obs.presets.demoPreview')}</span>
          </label>
        </div>

        {options.demoPreview && (
          <div className="suit-obs-demo-bar">
            <span className="suit-hint">{t('obs.presets.demoHint')}</span>
            <div className="suit-obs-demo-controls">
              <label className="suit-obs-check">
                <input
                  type="checkbox"
                  checked={Boolean(options.demoAlertSound)}
                  onChange={(e) =>
                    setOptions((prev) => ({ ...prev, demoAlertSound: e.target.checked }))
                  }
                />
                <span>{t('obs.presets.demoAlertSound')}</span>
              </label>

              <label className="suit-obs-select-field">
                <span className="suit-field-label">{t('obs.presets.demoRaceTrack')}</span>
                <select
                  className="suit-input suit-input-plain"
                  value={options.demoRaceTrack ?? 'arccorp'}
                  onChange={(e) =>
                    setOptions((prev) => ({
                      ...prev,
                      demoRaceTrack: e.target.value as RaceTrackId,
                    }))
                  }
                >
                  <optgroup label={t('race.catalog.groupClosed')}>
                    {RACE_CLOSED_TRACK_IDS.map((id) => (
                      <option key={id} value={id}>
                        {resolveRaceTrackTheme(id).name[locale]}
                      </option>
                    ))}
                  </optgroup>
                  <optgroup label={t('race.catalog.groupOpen')}>
                    {RACE_OPEN_TRACK_IDS.map((id) => (
                      <option key={id} value={id}>
                        {resolveRaceTrackTheme(id).name[locale]}
                      </option>
                    ))}
                  </optgroup>
                </select>
              </label>

              {options.demoRaceTrack && isClosedRaceTrack(options.demoRaceTrack) && (
                <label className="suit-obs-select-field">
                  <span className="suit-field-label">{t('race.catalog.laps')}</span>
                  <input
                    type="number"
                    min={RACE_MIN_LAPS}
                    max={RACE_MAX_LAPS}
                    className="suit-input suit-num suit-input-plain suit-obs-laps-input"
                    value={options.demoRaceLaps ?? 3}
                    onChange={(e) =>
                      setOptions((prev) => ({
                        ...prev,
                        demoRaceLaps: Math.max(
                          RACE_MIN_LAPS,
                          Math.min(RACE_MAX_LAPS, Number(e.target.value) || 3),
                        ),
                      }))
                    }
                  />
                </label>
              )}

              <label className="suit-obs-select-field">
                <span className="suit-field-label">{t('obs.presets.demoRaceMusic')}</span>
                <select
                  className="suit-input suit-input-plain"
                  value={options.demoRaceMusic ?? 'auto'}
                  onChange={(e) =>
                    setOptions((prev) => ({
                      ...prev,
                      demoRaceMusic: e.target.value as RaceMusicTrackId,
                    }))
                  }
                >
                  <option value="auto">{t('obs.presets.musicAuto')}</option>
                  {RACE_MUSIC_CATALOG.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.title} ({m.bpm} BPM)
                    </option>
                  ))}
                  <option value="off">{t('obs.presets.musicOff')}</option>
                </select>
              </label>
            </div>
          </div>
        )}
      </SuitPanel>

      <SuitPanel title={t('obs.groupCore')} code="OBS-03" tone="violet" className="suit-span-2">
        {renderGroup(coreViews)}
      </SuitPanel>

      <SuitPanel title={t('obs.groupGames')} code="OBS-04" tone="amber" className="suit-span-2">
        {renderGroup(gameViews)}
      </SuitPanel>

      <SuitPanel
        title={t('obsStudio.panelTitle')}
        code="OBS-05"
        tone="emerald"
        className="suit-span-2"
      >
        <ObsStudioPanel />
      </SuitPanel>

      <SuitModal
        open={rotateModalOpen}
        title={t('obs.rotateModalTitle')}
        code="OBS-KEY"
        tone="crimson"
        onClose={() => setRotateModalOpen(false)}
        footer={
          <>
            <SuitButton onClick={() => setRotateModalOpen(false)}>{t('viewers.cancel')}</SuitButton>
            <SuitButton variant="danger" onClick={handleConfirmRotate} disabled={rotating}>
              <KeyRound size={14} aria-hidden />
              {rotating ? t('obs.rotating') : t('obs.confirmRotate')}
            </SuitButton>
          </>
        }
      >
        <p className="suit-modal-lead">{t('obs.rotateModalDesc')}</p>
      </SuitModal>
    </div>
  );
}

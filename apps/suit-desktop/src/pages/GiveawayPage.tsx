import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Check,
  Copy,
  Dices,
  Eye,
  EyeOff,
  MonitorPlay,
  Play,
  RotateCw,
  Sparkles,
} from 'lucide-react';
import { StatusBadge, SuitButton, SuitPanel } from '@quantum-race/suit-ui';
import {
  giveawayIpc,
  overlayIpc,
  type GiveawayStatus,
  type GiveawayView,
  type OverlayStatus,
} from '../ipc';
import { GiveawayBannerEditor } from '../components/GiveawayBannerEditor';
import { GiveawayConsole } from '../components/LiveGiveaway';
import {
  DEFAULT_OBS_URL_OPTIONS,
  buildObsSourceUrl,
  isLoopbackOverlayUrl,
  maskOverlayUrl,
} from '../components/overlayHelpers';

interface GiveawayPageProps {
  onOpenObs?: () => void;
}

/**
 * Dedicated `SORTEO` hub in the bottom Dock (`SQP-068`):
 * - `GWAY-01`: Live Rust Giveaway Console (`!registrar`, close, draw, cancel).
 * - `GWAY-02`: Winner Name Roulette OBS source (`/overlay/giveaway` + demo URL).
 * - `GWAY-03`: Real live OBS Banner Editor (4 formats, transparent BG & Hologram).
 */
export function GiveawayPage({ onOpenObs }: GiveawayPageProps) {
  const { t, i18n } = useTranslation();
  const lang: 'es' | 'en' = i18n.language === 'en' ? 'en' : 'es';
  const [overlayStatus, setOverlayStatus] = useState<OverlayStatus | null>(null);
  const [giveawayStatus, setGiveawayStatus] = useState<GiveawayStatus | null>(null);
  const [launchingRoulette, setLaunchingRoulette] = useState(false);
  const [revealRoulette, setRevealRoulette] = useState(false);
  const [copiedLive, setCopiedLive] = useState(false);
  const [copiedDemo, setCopiedDemo] = useState(false);
  const activeGiveaway: GiveawayView | null = giveawayStatus?.giveaway ?? null;
  const obsGiveawayVisible = Boolean(giveawayStatus?.obsVisible);
  const obsGiveawayConnected = Boolean(giveawayStatus?.obsConnected);
  const rouletteLaunchSeq = giveawayStatus?.rouletteLaunchSeq ?? 0;

  useEffect(() => {
    let alive = true;
    const refresh = () => {
      void overlayIpc
        .getStatus()
        .then((st) => {
          if (alive) setOverlayStatus(st);
        })
        .catch(() => {});
      void giveawayIpc
        .getState()
        .then((st) => {
          if (alive) setGiveawayStatus(st);
        })
        .catch(() => {});
    };
    refresh();
    const id = window.setInterval(refresh, 1500);
    return () => {
      alive = false;
      window.clearInterval(id);
    };
  }, []);

  const handleLaunchRoulette = () => {
    if (!activeGiveaway || !obsGiveawayVisible || launchingRoulette) return;
    setLaunchingRoulette(true);
    void giveawayIpc
      .launchRoulette(activeGiveaway.id)
      .then((next) => setGiveawayStatus(next))
      .catch(() => {})
      .finally(() => setLaunchingRoulette(false));
  };

  const { giveawayUrl, giveawayDemoUrl, bannerUrl } = useMemo(() => {
    const rawGiveaway = overlayStatus?.urls.find((u) => u.view === 'giveaway')?.url ?? '';
    const rawBanner = overlayStatus?.urls.find((u) => u.view === 'banner')?.url ?? '';
    const baseOpts = { ...DEFAULT_OBS_URL_OPTIONS, lang };
    return {
      giveawayUrl: rawGiveaway ? buildObsSourceUrl(rawGiveaway, baseOpts, 'giveaway') : '',
      giveawayDemoUrl: rawGiveaway
        ? buildObsSourceUrl(
            rawGiveaway,
            { ...baseOpts, demoPreview: true, demoAlertSound: true },
            'giveaway',
          )
        : '',
      bannerUrl: rawBanner ? buildObsSourceUrl(rawBanner, baseOpts, 'banner') : '',
    };
  }, [overlayStatus, lang]);

  const copyUrl = (url: string, setFlag: (v: boolean) => void) => {
    if (!url || !isLoopbackOverlayUrl(url)) return;
    void navigator.clipboard?.writeText(url).then(() => {
      setFlag(true);
      window.setTimeout(() => setFlag(false), 2000);
    });
  };

  const shownRouletteUrl = giveawayUrl
    ? revealRoulette
      ? giveawayUrl
      : maskOverlayUrl(giveawayUrl)
    : '—';

  return (
    <div className="suit-grid">
      <SuitPanel
        title={t('giveawayHub.consoleTitle')}
        code="GWAY-01"
        tone="amber"
        className="suit-span-2"
        actions={
          onOpenObs ? (
            <SuitButton onClick={onOpenObs}>
              <MonitorPlay size={14} aria-hidden />
              {t('home.manageObs')}
            </SuitButton>
          ) : undefined
        }
      >
        <GiveawayConsole />
      </SuitPanel>

      <SuitPanel
        title={t('giveawayHub.roulette.title')}
        code="GWAY-02"
        tone="violet"
        className="suit-span-2"
        actions={
          <StatusBadge
            status={obsGiveawayVisible ? 'online' : obsGiveawayConnected ? 'standby' : 'offline'}
            showLed
            pulse={obsGiveawayVisible}
          >
            {obsGiveawayVisible
              ? t('giveaway.live.rouletteLaunch.badgeVisible')
              : obsGiveawayConnected
                ? t('giveaway.live.rouletteLaunch.badgeHidden')
                : t('giveaway.live.rouletteLaunch.badgeOffline')}
          </StatusBadge>
        }
      >
        <div className="suit-arcade-console">
          <div className="suit-earning-banner">
            <div className="suit-earning-banner-copy">
              <Dices size={16} aria-hidden />
              <span>{t('giveawayHub.roulette.desc')}</span>
            </div>
            <div className="suit-comms-badges">
              <span className="suit-cmd-chip suit-num">820 × 520</span>
              <span className="suit-cmd-chip suit-num">CSPRNG</span>
            </div>
          </div>

          {activeGiveaway?.state === 'drawn' && activeGiveaway.winnerDisplayName && (
            <div
              className={`suit-gway-launch-card${obsGiveawayVisible ? ' is-obs-ready' : ' is-obs-offline'}`}
              data-obs-ready={obsGiveawayVisible ? 'true' : 'false'}
            >
              <div className="suit-gway-launch-copy">
                <div className="suit-gway-launch-head">
                  <span
                    className={`suit-gway-launch-led${obsGiveawayVisible ? ' is-on' : ' is-off'}`}
                    aria-hidden
                  />
                  <span className="suit-title">{t('giveaway.live.rouletteLaunch.title')}</span>
                </div>
                <p className="suit-hint">
                  {obsGiveawayVisible
                    ? t('giveaway.live.rouletteLaunch.obsVisible')
                    : obsGiveawayConnected
                      ? t('giveaway.live.rouletteLaunch.obsHidden')
                      : t('giveaway.live.rouletteLaunch.obsDisconnected')}
                </p>
              </div>
              <button
                type="button"
                className={`suit-roulette-launch-btn${obsGiveawayVisible ? ' is-ready' : ' is-offline'}`}
                disabled={!obsGiveawayVisible || launchingRoulette}
                onClick={handleLaunchRoulette}
              >
                {rouletteLaunchSeq > 0 ? (
                  <RotateCw size={16} aria-hidden />
                ) : (
                  <Play size={16} aria-hidden />
                )}
                <span>
                  {rouletteLaunchSeq > 0
                    ? t('giveaway.live.rouletteLaunch.relaunchBtn')
                    : t('giveaway.live.rouletteLaunch.launchBtn')}
                </span>
              </button>
            </div>
          )}

          <div className="suit-obs-row">
            <div className="suit-obs-row-head">
              <div className="suit-obs-row-title">
                <p className="suit-title">{t('giveawayHub.roulette.liveSource')}</p>
                <span className="suit-cmd-chip suit-num">/overlay/giveaway</span>
              </div>
              <div className="suit-obs-row-actions">
                <SuitButton
                  type="button"
                  onClick={() => setRevealRoulette((v) => !v)}
                  disabled={!giveawayUrl}
                >
                  {revealRoulette ? (
                    <EyeOff size={14} aria-hidden />
                  ) : (
                    <Eye size={14} aria-hidden />
                  )}
                  {revealRoulette ? t('obs.hideUrl') : t('obs.revealUrl')}
                </SuitButton>
                <SuitButton
                  type="button"
                  variant="primary"
                  onClick={() => copyUrl(giveawayUrl, setCopiedLive)}
                  disabled={!giveawayUrl}
                >
                  {copiedLive ? <Check size={14} aria-hidden /> : <Copy size={14} aria-hidden />}
                  {copiedLive ? t('obs.copied') : t('obs.copyUrl')}
                </SuitButton>
                <SuitButton
                  type="button"
                  onClick={() => copyUrl(giveawayDemoUrl, setCopiedDemo)}
                  disabled={!giveawayDemoUrl}
                >
                  {copiedDemo ? (
                    <Check size={14} aria-hidden />
                  ) : (
                    <Sparkles size={14} aria-hidden />
                  )}
                  {copiedDemo ? t('obs.copied') : t('giveawayHub.roulette.copyDemo')}
                </SuitButton>
              </div>
            </div>
            <p className="suit-obs-url suit-num" data-masked={!revealRoulette}>
              {shownRouletteUrl}
            </p>
          </div>
        </div>
      </SuitPanel>

      <SuitPanel
        title={t('giveawayHub.banner.panelTitle')}
        code="GWAY-03"
        tone="cyan"
        className="suit-span-2"
      >
        <GiveawayBannerEditor activeGiveaway={activeGiveaway} bannerUrl={bannerUrl} />
      </SuitPanel>
    </div>
  );
}

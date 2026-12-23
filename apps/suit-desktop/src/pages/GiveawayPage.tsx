import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, Copy, Dices, Eye, EyeOff, MonitorPlay, Sparkles } from 'lucide-react';
import { StatusBadge, SuitButton, SuitPanel } from '@quantum-race/suit-ui';
import { giveawayIpc, overlayIpc, type GiveawayView, type OverlayStatus } from '../ipc';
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
  const [activeGiveaway, setActiveGiveaway] = useState<GiveawayView | null>(null);
  const [revealRoulette, setRevealRoulette] = useState(false);
  const [copiedLive, setCopiedLive] = useState(false);
  const [copiedDemo, setCopiedDemo] = useState(false);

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
          if (alive) setActiveGiveaway(st.giveaway);
        })
        .catch(() => {});
    };
    refresh();
    const id = window.setInterval(refresh, 4000);
    return () => {
      alive = false;
      window.clearInterval(id);
    };
  }, []);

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
            status={overlayStatus?.running ? 'online' : 'standby'}
            showLed
            pulse={Boolean(overlayStatus?.running)}
          >
            {overlayStatus?.running ? t('obs.summary.running') : t('obs.summary.stopped')}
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

import { useEffect, useState } from 'react';
import { GiveawayBannerCanvas } from '@quantum-race/suit-renderers';
import {
  DEFAULT_BANNER_TEMPLATE,
  normalizeBannerTemplate,
} from '@quantum-race/suit-renderers/banner-template';
import { useSuitOverlay } from '../connection';
import type { SuitOverlayParams } from '../params';
import { resolveBannerMediaSrc, type BannerPayload } from '../protocol';
import '../styles-arcade-polish.css';
import '../styles-banner-holo.css';

const DEMO_BANNER: BannerPayload = {
  visible: true,
  format: 'card',
  tone: 'cyan',
  transparentBg: false,
  hologram: true,
  mode: 'demo',
  tag: 'SORTEO MENSUAL · HOLO',
  title: 'SORTEO FLOTA QUANTUM',
  prizeLabel: 'Aegis Gladius + Pack Comunitario',
  prizeValue: '90 USD · 15.000 QC',
  subtitle: 'Participa desde el chat de Twitch antes del cierre',
  isPublic: false,
  closesAtMs: Date.now() + 3600_000 * 5,
  drawAtMs: Date.now() + 3600_000 * 6,
  participantCount: 42,
  totalTickets: 128,
  entryCommand: '!registrar',
  template: { ...DEFAULT_BANNER_TEMPLATE, showValue: true },
};

/**
 * Live OBS Giveaway Banner (`SQP-068` + `SQP-081`):
 * Renders the shared 1920×1080 `<GiveawayBannerCanvas>` with full v1 template
 * parity, scaled cleanly to any OBS Browser Source viewport, and loads prize &
 * logo images strictly through `/banner-media/<sha256>.<ext>?token=<key>`.
 */
export function BannerOverlay({ params }: { params: SuitOverlayParams }) {
  const { snapshot, clockOffsetMs } = useSuitOverlay<BannerPayload>('banner', params.token, {
    demoFallback: params.demo ? DEMO_BANNER : undefined,
    enabled: !params.demo,
  });
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [viewport, setViewport] = useState(() => ({
    w: typeof window !== 'undefined' ? window.innerWidth : 1920,
    h: typeof window !== 'undefined' ? window.innerHeight : 1080,
  }));

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    const onResize = () => setViewport({ w: window.innerWidth, h: window.innerHeight });
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  if (!snapshot || !snapshot.visible) return null;

  const tpl = normalizeBannerTemplate({
    ...snapshot.template,
    ...(snapshot.template ? {} : { hologram: Boolean(snapshot.hologram) }),
  });
  const reducedMotion = params.motion === 'reduced';
  const prizeImageSrc = resolveBannerMediaSrc(snapshot.prizeImageUrl, params.token);
  const logoImageSrc = resolveBannerMediaSrc(
    snapshot.logoImageUrl ?? snapshot.sponsorLogoUrl,
    params.token,
  );

  const scale = Math.min(viewport.w / 1920, viewport.h / 1080);
  const offsetX = Math.max(0, (viewport.w - 1920 * scale) / 2);
  const offsetY = Math.max(0, (viewport.h - 1080 * scale) / 2);

  return (
    <div
      style={{
        position: 'fixed',
        inset: 0,
        overflow: 'hidden',
        pointerEvents: 'none',
      }}
      data-banner-format={snapshot.format ?? 'card'}
      data-banner-hologram={tpl.hologram ? '1' : '0'}
      data-banner-transparent={tpl.backgroundOpacity === 0 || snapshot.transparentBg ? '1' : '0'}
    >
      <div
        style={{
          position: 'absolute',
          left: offsetX,
          top: offsetY,
          width: 1920,
          height: 1080,
          transform: `scale(${scale})`,
          transformOrigin: 'top left',
        }}
      >
        <GiveawayBannerCanvas
          locale={params.lang}
          tag={snapshot.tag}
          title={snapshot.title}
          prizeLabel={snapshot.prizeLabel}
          subtitle={snapshot.subtitle}
          prizeValue={snapshot.prizeValue}
          entryCommand={snapshot.entryCommand}
          isPublic={snapshot.isPublic}
          mode={params.demo ? 'demo' : (snapshot.mode ?? null)}
          closesAtMs={snapshot.closesAtMs ?? null}
          drawAtMs={snapshot.drawAtMs ?? null}
          participantCount={snapshot.participantCount ?? null}
          totalTickets={snapshot.totalTickets ?? null}
          template={tpl}
          prizeImageSrc={prizeImageSrc}
          logoImageSrc={logoImageSrc}
          nowMs={nowMs + clockOffsetMs}
          variant="overlay"
          reducedMotion={reducedMotion}
          anim="in"
        />
      </div>
    </div>
  );
}

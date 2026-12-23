import { useEffect, useState } from 'react';
import { useSuitOverlay } from '../connection';
import type { SuitOverlayParams } from '../params';
import { isSafeMediaUrl, type BannerPayload } from '../protocol';
import '../styles-arcade-polish.css';
import { computeBannerUrgency } from './arcadeOverlayHelpers';

const DEMO_BANNER: BannerPayload = {
  visible: true,
  title: 'SORTEO MENSUAL · FLOTA QUANTUM',
  prizeLabel: 'Nave Especial + Pack Comunitario',
  isPublic: false,
  closesAtMs: Date.now() + 3600_000 * 5,
  entryCommand: '!registrar',
};

const COPY = {
  es: {
    publicTag: 'SORTEO PÚBLICO · GRATIS',
    followersTag: 'SOLO SEGUIDORES · TICKETS',
    join: 'Participa:',
  },
  en: {
    publicTag: 'PUBLIC GIVEAWAY · FREE',
    followersTag: 'FOLLOWERS ONLY · TICKETS',
    join: 'Enter:',
  },
} as const;

function formatCountdown(remainingMs: number): string {
  const totalSec = Math.max(0, Math.floor(remainingMs / 1000));
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

/** Timed editable OBS giveaway banner with safe `/media/<sha256>.<ext>` prize + sponsor artwork. */
export function BannerOverlay({ params }: { params: SuitOverlayParams }) {
  const copy = COPY[params.lang];
  const { snapshot, clockOffsetMs } = useSuitOverlay<BannerPayload>('banner', params.token, {
    demoFallback: params.demo ? DEMO_BANNER : undefined,
    enabled: !params.demo,
  });
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 1000);
    return () => window.clearInterval(id);
  }, []);

  if (!snapshot || !snapshot.visible) return null;

  const remainingMs =
    typeof snapshot.closesAtMs === 'number'
      ? Math.max(0, snapshot.closesAtMs - (nowMs + clockOffsetMs))
      : null;
  const urgency = computeBannerUrgency(remainingMs);

  return (
    <aside className="ov-card ov-banner" aria-label={snapshot.title}>
      {isSafeMediaUrl(snapshot.prizeImageUrl) && (
        <img src={snapshot.prizeImageUrl} alt="" className="ov-banner-prize-img" />
      )}
      <div className="ov-banner-body">
        <span className={`ov-banner-pill ${snapshot.isPublic ? 'is-public' : 'is-private'}`}>
          {snapshot.isPublic ? copy.publicTag : copy.followersTag}
        </span>
        <h2 className="ov-title ov-banner-title">{snapshot.title}</h2>
        <p className="ov-banner-prize">{snapshot.prizeLabel}</p>
        <div className="ov-banner-foot ov-num">
          {snapshot.entryCommand && (
            <span>
              {copy.join} <code className="ov-banner-cmd-key">{snapshot.entryCommand}</code>
            </span>
          )}
          {remainingMs !== null && (
            <span className={`ov-banner-timer is-${urgency}`}>{formatCountdown(remainingMs)}</span>
          )}
        </div>
      </div>
      {isSafeMediaUrl(snapshot.sponsorLogoUrl) && (
        <img src={snapshot.sponsorLogoUrl} alt="" className="ov-banner-sponsor" />
      )}
    </aside>
  );
}

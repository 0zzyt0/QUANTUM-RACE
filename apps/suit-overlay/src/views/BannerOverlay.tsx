import { useEffect, useState } from 'react';
import { useSuitOverlay } from '../connection';
import type { SuitOverlayParams } from '../params';
import {
  isSafeMediaUrl,
  type BannerFormat,
  type BannerPayload,
  type BannerTone,
} from '../protocol';
import '../styles-arcade-polish.css';
import '../styles-banner-holo.css';
import { computeBannerUrgency } from './arcadeOverlayHelpers';

const DEMO_BANNER: BannerPayload = {
  visible: true,
  format: 'bar',
  tone: 'cyan',
  transparentBg: false,
  hologram: true,
  tag: 'SORTEO MENSUAL · HOLO',
  title: 'SORTEO FLOTA QUANTUM',
  prizeLabel: 'Aegis Gladius + Pack Comunitario',
  subtitle: 'Participa desde el chat de Twitch antes del cierre',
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

function normalizeFormat(raw: BannerFormat | undefined): BannerFormat {
  if (raw === 'bar' || raw === 'card' || raw === 'hero' || raw === 'ticker') return raw;
  return 'card';
}

function normalizeTone(raw: BannerTone | undefined): BannerTone {
  if (raw === 'cyan' || raw === 'amber' || raw === 'violet' || raw === 'emerald') return raw;
  return 'cyan';
}

/**
 * Live editable OBS giveaway banner (`SQP-068`):
 * - 4 broadcast formats (`bar`, `card`, `hero`, `ticker`),
 * - selectable opaque vs transparent background (`transparentBg`),
 * - Star Citizen MobiGlas Hologram mode (`hologram`),
 * - safe `/media/<sha256>.<ext>` prize + sponsor artwork.
 */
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

  const format = normalizeFormat(snapshot.format);
  const tone = normalizeTone(snapshot.tone);
  const transparentBg = Boolean(snapshot.transparentBg);
  const hologram = Boolean(snapshot.hologram);
  const reducedMotion = params.motion === 'reduced';

  const remainingMs =
    typeof snapshot.closesAtMs === 'number'
      ? Math.max(0, snapshot.closesAtMs - (nowMs + clockOffsetMs))
      : null;
  const urgency = computeBannerUrgency(remainingMs);
  const pillText =
    snapshot.tag && snapshot.tag.trim().length > 0
      ? snapshot.tag
      : snapshot.isPublic
        ? copy.publicTag
        : copy.followersTag;

  const stageClass = [
    'ov-holo-banner-stage',
    `is-tone-${tone}`,
    transparentBg ? 'is-transparent-bg' : '',
    hologram ? 'is-hologram' : '',
    reducedMotion ? 'is-reduced-motion' : '',
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <div
      className={stageClass}
      data-banner-format={format}
      data-banner-hologram={hologram ? '1' : '0'}
      data-banner-transparent={transparentBg ? '1' : '0'}
    >
      <aside className={`ov-holo-banner is-format-${format}`} aria-label={snapshot.title}>
        <span className="ov-holo-scanlines" aria-hidden />
        <span className="ov-holo-sweep" aria-hidden />
        <span className="ov-holo-corner is-tl" aria-hidden />
        <span className="ov-holo-corner is-tr" aria-hidden />
        <span className="ov-holo-corner is-bl" aria-hidden />
        <span className="ov-holo-corner is-br" aria-hidden />

        {format === 'ticker' ? (
          <div className="ov-holo-content">
            <div className="ov-holo-ticker-track">
              {[0, 1].map((dup) => (
                <div key={dup} className="ov-holo-ticker-item" aria-hidden={dup === 1}>
                  <span className="ov-holo-pill">
                    <span className="ov-holo-pill-dot" aria-hidden />
                    {pillText}
                  </span>
                  <span className="ov-title ov-holo-title">{snapshot.title}</span>
                  {snapshot.prizeLabel && (
                    <span className="ov-holo-prize">★ {snapshot.prizeLabel}</span>
                  )}
                  {snapshot.subtitle && (
                    <span className="ov-holo-subtitle">{snapshot.subtitle}</span>
                  )}
                  {snapshot.entryCommand && (
                    <code className="ov-holo-cmd ov-num">{snapshot.entryCommand}</code>
                  )}
                  {remainingMs !== null && (
                    <span className={`ov-holo-timer ov-num is-${urgency}`}>
                      {formatCountdown(remainingMs)}
                    </span>
                  )}
                </div>
              ))}
            </div>
          </div>
        ) : (
          <div className="ov-holo-content">
            {isSafeMediaUrl(snapshot.prizeImageUrl) && (
              <img src={snapshot.prizeImageUrl} alt="" className="ov-banner-prize-img" />
            )}

            <div className="ov-holo-main">
              <div>
                <span className="ov-holo-pill">
                  <span className="ov-holo-pill-dot" aria-hidden />
                  {pillText}
                </span>
              </div>
              <h2 className="ov-title ov-holo-title">{snapshot.title}</h2>
              {snapshot.prizeLabel && <p className="ov-holo-prize">{snapshot.prizeLabel}</p>}
              {snapshot.subtitle && <p className="ov-holo-subtitle">{snapshot.subtitle}</p>}
            </div>

            <div className="ov-holo-aside ov-num">
              {snapshot.entryCommand && (
                <span className="ov-holo-cmd">
                  {copy.join} <code>{snapshot.entryCommand}</code>
                </span>
              )}
              {remainingMs !== null && (
                <span className={`ov-holo-timer is-${urgency}`}>
                  {formatCountdown(remainingMs)}
                </span>
              )}
              {isSafeMediaUrl(snapshot.sponsorLogoUrl) && (
                <img src={snapshot.sponsorLogoUrl} alt="" className="ov-banner-sponsor" />
              )}
            </div>
          </div>
        )}
      </aside>
      <div className="ov-holo-emitter" aria-hidden />
    </div>
  );
}

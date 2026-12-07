/**
 * QR-043: giveaway announcement banner, drawn on a fixed 1920×1080 canvas.
 * Shared by the OBS source and the desktop live preview, so both look the same.
 * Presentation only: every value comes from the sanitized public state.
 */
import type { CSSProperties, ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { BannerPhase, BannerTemplate } from '@quantum-race/shared';

export interface GiveawayBannerProps {
  name: string;
  prize: string;
  phase: BannerPhase;
  mode: 'production' | 'demo' | null;
  timezone: string;
  cutoffAt: number | null;
  drawAt: number | null;
  participants: number | null;
  totalTickets: string | null;
  template: BannerTemplate;
  imageSrc: string | null;
  /** Current time for the countdown; null hides it (e.g. exported PNG). */
  now: number | null;
}

const FONT_STACKS: Record<BannerTemplate['font'], string> = {
  orbitron: "'Orbitron', 'Exo 2', sans-serif",
  exo2: "'Exo 2', system-ui, sans-serif",
  mono: "'JetBrains Mono', ui-monospace, monospace",
  system: "system-ui, 'Segoe UI', Roboto, sans-serif",
};

/** Font stack: an installed font (validated name) first, then the preset. */
export function bannerFontStack(t: Pick<BannerTemplate, 'font' | 'customFont'>): string {
  const custom = /^[A-Za-z0-9 _-]{1,40}$/.test(t.customFont.trim()) ? t.customFont.trim() : '';
  return custom ? `"${custom}", ${FONT_STACKS[t.font]}` : FONT_STACKS[t.font];
}

function rgba(hex: string, alpha: number): string {
  const n = Number.parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255}, ${(n >> 8) & 255}, ${n & 255}, ${alpha})`;
}

/** "3 d 04:12:05" / "04:12:05". */
export function formatCountdown(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const d = Math.floor(s / 86_400);
  const hh = String(Math.floor((s % 86_400) / 3600)).padStart(2, '0');
  const mm = String(Math.floor((s % 3600) / 60)).padStart(2, '0');
  const ss = String(s % 60).padStart(2, '0');
  return d > 0 ? `${d} d ${hh}:${mm}:${ss}` : `${hh}:${mm}:${ss}`;
}

export function GiveawayBanner(p: GiveawayBannerProps) {
  const { t, i18n } = useTranslation();
  const tpl = p.template;
  const compact = tpl.layout === 'compact';
  const futuristic = tpl.layout === 'futuristic';
  const font = bannerFontStack(tpl);
  const when = (ms: number | null) =>
    ms === null
      ? ''
      : new Intl.DateTimeFormat(i18n.language === 'en' ? 'en-GB' : 'es-ES', {
          timeZone: p.timezone,
          weekday: 'long',
          day: 'numeric',
          month: 'long',
          hour: '2-digit',
          minute: '2-digit',
        }).format(new Date(ms));

  const status: ReactNode = (() => {
    if (p.phase === 'open') {
      const left = p.now !== null && p.cutoffAt !== null ? p.cutoffAt - p.now : null;
      return tpl.showCountdown && left !== null && left > 0
        ? t('banner.closesIn', { time: formatCountdown(left) })
        : t('banner.open');
    }
    if (p.phase === 'closed' || p.phase === 'ready') {
      const left = p.now !== null && p.drawAt !== null ? p.drawAt - p.now : null;
      return tpl.showCountdown && left !== null && left > 0
        ? t('banner.drawIn', { time: formatCountdown(left) })
        : t(`banner.${p.phase}`);
    }
    return t(`banner.${p.phase}`);
  })();

  const card: CSSProperties = {
    position: 'absolute',
    left: compact ? 160 : 210,
    right: compact ? 160 : 210,
    bottom: compact ? 60 : 110,
    height: compact ? 210 : 560,
    display: 'flex',
    gap: compact ? 28 : 48,
    alignItems: 'center',
    padding: compact ? '22px 32px' : 40,
    boxSizing: 'border-box',
    background: rgba(tpl.background, tpl.backgroundOpacity / 100),
    color: tpl.textColor,
    fontFamily: font,
    borderRadius: futuristic ? 6 : 24,
    border: `2px solid ${rgba(tpl.accent, futuristic ? 0.9 : 0.5)}`,
    boxShadow: futuristic
      ? `0 0 42px ${rgba(tpl.accent, 0.45)}, inset 0 0 60px ${rgba(tpl.accent, 0.12)}`
      : `0 18px 60px rgba(0,0,0,0.45)`,
    overflow: 'hidden',
  };
  const imgBox: CSSProperties = {
    flex: 'none',
    width: compact ? 280 : 640,
    height: compact ? 166 : 480,
    borderRadius: futuristic ? 4 : 16,
    overflow: 'hidden',
    background: rgba(tpl.accent, 0.08),
    border: `1px solid ${rgba(tpl.accent, 0.4)}`,
  };
  const textAlign = tpl.align;
  const small = Math.round(tpl.titleSize * (compact ? 0.42 : 0.4));

  return (
    <div
      style={{ position: 'relative', width: 1920, height: 1080, overflow: 'hidden' }}
      data-testid="giveaway-banner"
    >
      <div style={card} className={futuristic ? 'qr-banner-futuristic' : undefined}>
        {futuristic && (
          <>
            {(['tl', 'tr', 'bl', 'br'] as const).map((c) => (
              <span
                key={c}
                style={{
                  position: 'absolute',
                  width: 34,
                  height: 34,
                  borderColor: tpl.accent,
                  borderStyle: 'solid',
                  borderWidth: `${c[0] === 't' ? 4 : 0}px ${c[1] === 'r' ? 4 : 0}px ${c[0] === 'b' ? 4 : 0}px ${c[1] === 'l' ? 4 : 0}px`,
                  top: c[0] === 't' ? 8 : undefined,
                  bottom: c[0] === 'b' ? 8 : undefined,
                  left: c[1] === 'l' ? 8 : undefined,
                  right: c[1] === 'r' ? 8 : undefined,
                }}
              />
            ))}
          </>
        )}
        {p.imageSrc && (
          <div style={imgBox}>
            <img
              src={p.imageSrc}
              alt=""
              style={{ width: '100%', height: '100%', objectFit: tpl.imageFit, display: 'block' }}
            />
          </div>
        )}
        <div
          style={{
            flex: 1,
            minWidth: 0,
            display: 'flex',
            flexDirection: 'column',
            gap: compact ? 6 : 18,
            textAlign,
            alignItems: textAlign === 'center' ? 'center' : 'flex-start',
          }}
        >
          <div
            style={{
              fontSize: Math.round(small * 0.7),
              letterSpacing: '0.3em',
              textTransform: 'uppercase',
              color: tpl.accent,
              fontWeight: 600,
            }}
          >
            {t('banner.kicker')}
            {p.mode === 'demo' && (
              <span
                style={{
                  marginLeft: 16,
                  padding: '2px 10px',
                  border: `2px solid ${tpl.accent}`,
                  borderRadius: 4,
                  letterSpacing: '0.15em',
                }}
              >
                DEMO
              </span>
            )}
          </div>
          <div
            style={{
              fontSize: compact ? Math.round(tpl.titleSize * 0.6) : tpl.titleSize,
              fontWeight: tpl.weight,
              lineHeight: 1.05,
              overflowWrap: 'anywhere',
              textShadow: futuristic ? `0 0 24px ${rgba(tpl.accent, 0.6)}` : undefined,
            }}
          >
            {p.name}
          </div>
          <div style={{ fontSize: small, opacity: 0.95, overflowWrap: 'anywhere' }}>
            {t('banner.prize')}: <b>{p.prize}</b>
          </div>
          {!compact && p.drawAt !== null && (
            <div style={{ fontSize: Math.round(small * 0.8), opacity: 0.85 }}>
              {t('banner.drawDate', { when: when(p.drawAt) })}
            </div>
          )}
          <div
            style={{
              fontSize: Math.round(small * 0.85),
              color: tpl.accent,
              fontWeight: 600,
              fontVariantNumeric: 'tabular-nums',
            }}
          >
            {status}
          </div>
          {tpl.showTotals && p.participants !== null && (
            <div style={{ fontSize: Math.round(small * 0.7), opacity: 0.8 }}>
              {t('banner.totals', { count: p.participants, tickets: p.totalTickets ?? '0' })}
            </div>
          )}
          {!compact && tpl.showInstructions && p.phase === 'open' && (
            <div style={{ fontSize: Math.round(small * 0.62), opacity: 0.75 }}>
              {t('banner.howTo')}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

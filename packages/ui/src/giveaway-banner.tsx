/**
 * QR-043: giveaway announcement banner, drawn on a fixed 1920×1080 canvas.
 * Shared by the OBS source, the PNG export and the desktop live preview, so all
 * three look the same. Presentation only: every value comes from the sanitized
 * public state; the template only changes the look.
 */
import { useLayoutEffect, useRef, type CSSProperties, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { BannerPhase, BannerTemplate } from '@quantum-race/shared';

export interface GiveawayBannerProps {
  name: string;
  prize: string;
  description?: string;
  value?: string;
  instructions?: string;
  entryCommands?: { reserve: string; release: string };
  phase: BannerPhase;
  mode: 'production' | 'demo' | null;
  timezone: string;
  cutoffAt: number | null;
  drawAt: number | null;
  participants: number | null;
  totalTickets: string | null;
  template: BannerTemplate;
  imageSrc: string | null;
  logoSrc?: string | null;
  /** Current time for the countdown; null hides it (e.g. exported PNG). */
  now: number | null;
  /** overlay = card over a transparent 1920×1080 canvas; poster = card fills the canvas. */
  variant?: 'overlay' | 'poster';
  /** Entrance / exit animation running now (OBS source). */
  anim?: 'in' | 'out' | null;
}

const FONT_STACKS: Record<BannerTemplate['font'], string> = {
  orbitron: "'Orbitron', 'Exo 2', sans-serif",
  exo2: "'Exo 2', system-ui, sans-serif",
  mono: "'JetBrains Mono', ui-monospace, monospace",
  system: "system-ui, 'Segoe UI', Roboto, sans-serif",
  serif: "Georgia, 'Times New Roman', serif",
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

const KEYFRAMES = `
@keyframes qrbIn-fade{from{opacity:0}to{opacity:1}}
@keyframes qrbOut-fade{from{opacity:1}to{opacity:0}}
@keyframes qrbIn-slide{from{opacity:0;transform:translateY(80px)}to{opacity:1;transform:none}}
@keyframes qrbOut-slide{from{opacity:1;transform:none}to{opacity:0;transform:translateY(80px)}}
@keyframes qrbIn-hologram{0%{opacity:0;transform:scaleY(.02);filter:brightness(3)}45%{opacity:.8;transform:scaleY(1.04)}70%{opacity:.6}100%{opacity:1;transform:none;filter:none}}
@keyframes qrbOut-hologram{0%{opacity:1;transform:none}60%{opacity:.7;filter:brightness(2.5)}100%{opacity:0;transform:scaleY(.02)}}
@keyframes qrbScan{from{background-position:0 0}to{background-position:0 64px}}
`;

export function GiveawayBanner(p: GiveawayBannerProps) {
  const { t, i18n } = useTranslation();
  const tpl = p.template;
  const textBox = useRef<HTMLDivElement>(null);
  const contentBox = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const outer = textBox.current;
    const inner = contentBox.current;
    if (!outer || !inner) return;
    let active = true;
    const fit = () => {
      if (!active) return;
      inner.style.zoom = '1';
      const available = outer.clientHeight;
      if (available <= 0) return;
      // Chromium (OBS and Electron): zoom changes layout as well as paint.
      // Re-measure after each step because line wrapping also changes.
      for (let scale = 1; scale >= 0.1; scale -= 0.05) {
        inner.style.zoom = String(scale);
        if (
          inner.offsetHeight * scale <= available + 1 &&
          inner.scrollWidth <= inner.clientWidth + 1
        )
          break;
      }
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(outer);
    void document.fonts.ready.then(fit);
    return () => {
      active = false;
      observer.disconnect();
    };
  }, [p, tpl]);
  const poster = p.variant === 'poster';
  const compact = tpl.layout === 'compact' && !poster;
  const font = bannerFontStack(tpl);
  const locale = i18n.language === 'en' ? 'en-GB' : 'es-ES';
  const fmt = (ms: number, o: Intl.DateTimeFormatOptions) =>
    new Intl.DateTimeFormat(locale, { timeZone: p.timezone, ...o }).format(new Date(ms));
  const when = (() => {
    if (p.drawAt === null || (!tpl.showDate && !tpl.showTime)) return '';
    const parts: string[] = [];
    if (tpl.showDate) parts.push(fmt(p.drawAt, { weekday: 'long', day: 'numeric', month: 'long' }));
    if (tpl.showTime) parts.push(fmt(p.drawAt, { hour: '2-digit', minute: '2-digit' }));
    return parts.join(' · ');
  })();

  const status: ReactNode = (() => {
    const left = (at: number | null) => (p.now !== null && at !== null ? at - p.now : null);
    if (p.phase === 'open') {
      const l = left(p.cutoffAt);
      return tpl.showCountdown && l !== null && l > 0
        ? t('banner.closesIn', { time: formatCountdown(l) })
        : t('banner.open');
    }
    if (p.phase === 'closed' || p.phase === 'ready') {
      const l = left(p.drawAt);
      return tpl.showCountdown && l !== null && l > 0
        ? t('banner.drawIn', { time: formatCountdown(l) })
        : t(`banner.${p.phase}`);
    }
    return t(`banner.${p.phase}`);
  })();

  const o = tpl.backgroundOpacity / 100;
  const g = tpl.gradient / 100;
  const frameBorder = tpl.frame === 'none' ? 0 : tpl.borderWidth;
  const card: CSSProperties = poster
    ? { position: 'absolute', inset: 0 }
    : {
        position: 'absolute',
        left: compact ? 160 : 210,
        right: compact ? 160 : 210,
        bottom: compact ? 60 : 110,
        height: compact ? 210 : 560,
      };
  Object.assign(card, {
    display: 'flex',
    flexDirection: tpl.imageSide === 'top' && !compact ? 'column' : 'row',
    gap: compact ? 28 : 44,
    alignItems: 'stretch',
    padding: compact ? '22px 32px' : poster ? 80 : 40,
    boxSizing: 'border-box',
    background: `linear-gradient(135deg, ${rgba(tpl.background, o)} 0%, ${rgba(tpl.background, o)} ${Math.round((1 - g) * 100)}%, ${rgba(tpl.secondary, o * 0.65)} 100%)`,
    color: tpl.textColor,
    fontFamily: font,
    borderRadius: poster ? 0 : tpl.radius,
    border: frameBorder ? `${frameBorder}px solid ${rgba(tpl.accent, 0.85)}` : 'none',
    boxShadow: tpl.lightEffects
      ? `0 0 ${24 + tpl.glow}px ${rgba(tpl.accent, 0.4)}, inset 0 0 70px ${rgba(tpl.accent, 0.12)}`
      : '0 18px 60px rgba(0,0,0,0.45)',
    overflow: 'hidden',
  } satisfies CSSProperties);
  if (p.anim && tpl.animation !== 'none') {
    card.animation = `qrbIn-${tpl.animation} 700ms ease-out both`;
    if (p.anim === 'out') card.animation = `qrbOut-${tpl.animation} 600ms ease-in both`;
  }

  const imgFilter = `brightness(${tpl.brightness}%) contrast(${tpl.contrast}%)`;
  const img = (box: CSSProperties) =>
    p.imageSrc && tpl.showImage ? (
      <div style={{ overflow: 'hidden', ...box }}>
        <img
          src={p.imageSrc}
          alt=""
          style={{
            width: '100%',
            height: '100%',
            display: 'block',
            objectFit: tpl.imageFit,
            objectPosition: `${tpl.imageX}% ${tpl.imageY}%`,
            transform: `scale(${tpl.imageZoom})`,
            transformOrigin: `${tpl.imageX}% ${tpl.imageY}%`,
            filter: imgFilter,
          }}
        />
      </div>
    ) : null;

  const sideBox: CSSProperties =
    tpl.imageSide === 'top' && !compact
      ? { flex: '0 0 44%', borderRadius: Math.max(0, tpl.radius - 2) }
      : {
          flex: 'none',
          width: compact ? 280 : poster ? 820 : 640,
          borderRadius: Math.max(0, tpl.radius - 2),
          border: `1px solid ${rgba(tpl.accent, 0.4)}`,
        };
  const bgImage = tpl.imageSide === 'background';

  const shadows: string[] = [];
  if (tpl.shadow > 0)
    shadows.push(`0 ${Math.round(tpl.shadow / 3)}px ${tpl.shadow}px rgba(0,0,0,0.85)`);
  if (tpl.lightEffects && tpl.glow > 0) shadows.push(`0 0 ${tpl.glow}px ${rgba(tpl.accent, 0.7)}`);
  const titleSize = compact
    ? Math.round(tpl.titleSize * 0.6)
    : poster
      ? Math.round(tpl.titleSize * 1.25)
      : tpl.titleSize;
  const small = Math.round(titleSize * (compact ? 0.7 : 0.42));
  const ls = (k: number) => `${(tpl.letterSpacing * k).toFixed(2)}px`;
  const textAlign = tpl.align;
  const crossAlign =
    textAlign === 'center' ? 'center' : textAlign === 'right' ? 'flex-end' : 'flex-start';
  const justify =
    tpl.textPosition === 'top'
      ? 'flex-start'
      : tpl.textPosition === 'bottom'
        ? 'flex-end'
        : 'center';
  const instructions =
    p.instructions?.trim() ||
    (p.entryCommands ? t('banner.walletHowTo', p.entryCommands) : t('banner.howTo'));
  const totals =
    p.participants !== null && (tpl.showParticipants || tpl.showTickets)
      ? [
          tpl.showParticipants ? t('banner.participants', { count: p.participants }) : null,
          tpl.showTickets ? t('banner.tickets', { tickets: p.totalTickets ?? '0' }) : null,
        ]
          .filter(Boolean)
          .join(' · ')
      : '';

  const corner = (c: 'tl' | 'tr' | 'bl' | 'br') => (
    <span
      key={c}
      style={{
        position: 'absolute',
        width: 38,
        height: 38,
        zIndex: 3,
        borderColor: tpl.accent,
        borderStyle: 'solid',
        borderWidth: `${c[0] === 't' ? 4 : 0}px ${c[1] === 'r' ? 4 : 0}px ${c[0] === 'b' ? 4 : 0}px ${c[1] === 'l' ? 4 : 0}px`,
        top: c[0] === 't' ? 10 : undefined,
        bottom: c[0] === 'b' ? 10 : undefined,
        left: c[1] === 'l' ? 10 : undefined,
        right: c[1] === 'r' ? 10 : undefined,
      }}
    />
  );

  return (
    <div
      style={{ position: 'relative', width: 1920, height: 1080, overflow: 'hidden' }}
      data-testid="giveaway-banner"
    >
      <style>{KEYFRAMES}</style>
      <div style={card}>
        {bgImage && img({ position: 'absolute', inset: 0, zIndex: 0 })}
        {bgImage && (
          <div
            style={{
              position: 'absolute',
              inset: 0,
              zIndex: 1,
              background: `linear-gradient(${textAlign === 'right' ? 270 : 90}deg, ${rgba(tpl.background, Math.max(o, 0.6))} 0%, ${rgba(tpl.background, o * (1 - g))} 70%, transparent 100%)`,
            }}
          />
        )}
        {tpl.hologram && (
          <div
            style={{
              position: 'absolute',
              inset: 0,
              zIndex: 2,
              pointerEvents: 'none',
              backgroundImage: `repeating-linear-gradient(0deg, ${rgba(tpl.accent, 0.07)} 0 2px, transparent 2px 6px)`,
              animation: 'qrbScan 4s linear infinite',
            }}
          />
        )}
        {tpl.frame === 'brackets' && (['tl', 'tr', 'bl', 'br'] as const).map(corner)}
        {tpl.frame === 'hud' && (
          <>
            <span
              style={{
                position: 'absolute',
                top: 0,
                left: '8%',
                right: '8%',
                height: 6,
                zIndex: 3,
                background: `linear-gradient(90deg, transparent, ${tpl.accent}, ${tpl.secondary}, transparent)`,
              }}
            />
            {corner('bl')}
            {corner('tr')}
          </>
        )}
        {!bgImage && (tpl.imageSide === 'left' || tpl.imageSide === 'top') && img(sideBox)}
        <div
          ref={textBox}
          style={{
            position: 'relative',
            zIndex: 4,
            flex: 1,
            minWidth: 0,
            minHeight: 0,
            overflow: 'hidden',
            display: 'flex',
            flexDirection: 'column',
            justifyContent: justify,
            textAlign,
            alignItems: 'stretch',
            // Leave room for the QUANTUM PLAY mark in the corner.
            paddingBottom: tpl.showBranding && !compact ? 26 : 0,
          }}
        >
          <div
            ref={contentBox}
            style={{
              display: 'flex',
              flexDirection: 'column',
              flexShrink: 0,
              gap: compact ? 4 : 16,
              alignItems: crossAlign,
              overflowWrap: 'anywhere',
              minWidth: 0,
            }}
          >
            <div
              style={{
                fontSize: Math.round(small * 0.62),
                letterSpacing: `calc(0.3em + ${ls(0.5)})`,
                textTransform: 'uppercase',
                color: tpl.accent,
                fontWeight: 600,
                display: 'flex',
                gap: 14,
                alignItems: 'center',
              }}
            >
              <span>{t('banner.kicker')}</span>
              {p.mode === 'demo' && (
                <span
                  style={{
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
            {tpl.showTitle && (
              <div
                style={{
                  fontSize: titleSize,
                  fontWeight: tpl.weight,
                  lineHeight: 1.05,
                  letterSpacing: ls(1),
                  overflowWrap: 'anywhere',
                  WebkitTextStroke: tpl.outline
                    ? `${tpl.outline}px ${tpl.outlineColor}`
                    : undefined,
                  textShadow: shadows.join(', ') || undefined,
                }}
              >
                {p.name}
              </div>
            )}
            {tpl.showPrize && p.prize && (
              <div style={{ fontSize: small, letterSpacing: ls(0.4), overflowWrap: 'anywhere' }}>
                {t('banner.prize')}: <b>{p.prize}</b>
              </div>
            )}
            {!compact && tpl.showDescription && p.description && (
              <div
                style={{
                  fontSize: Math.round(small * 0.72),
                  opacity: 0.88,
                  overflowWrap: 'anywhere',
                  maxWidth: '100%',
                  whiteSpace: 'pre-wrap',
                }}
              >
                {p.description}
              </div>
            )}
            {!compact && tpl.showValue && p.value && (
              <div style={{ fontSize: Math.round(small * 0.7), color: tpl.accent }}>
                {t('banner.value', { value: p.value })}
              </div>
            )}
            {!compact && when && (
              <div style={{ fontSize: Math.round(small * 0.78), opacity: 0.9 }}>
                {t('banner.drawDate', { when })}
              </div>
            )}
            <div
              style={{
                fontSize: Math.round(small * 0.85),
                color: tpl.accent,
                fontWeight: 600,
                fontVariantNumeric: 'tabular-nums',
                textShadow: tpl.lightEffects ? `0 0 12px ${rgba(tpl.accent, 0.6)}` : undefined,
              }}
            >
              {status}
            </div>
            {totals && (
              <div style={{ fontSize: Math.round(small * 0.68), opacity: 0.82 }}>{totals}</div>
            )}
            {!compact && tpl.showInstructions && p.phase === 'open' && (
              <div style={{ fontSize: Math.round(small * 0.6), opacity: 0.75 }}>{instructions}</div>
            )}
          </div>
        </div>
        {!bgImage && tpl.imageSide === 'right' && img(sideBox)}
        {tpl.showLogo && p.logoSrc && (
          <img
            src={p.logoSrc}
            alt=""
            style={{
              position: 'absolute',
              zIndex: 5,
              top: compact ? 14 : 26,
              right: compact ? 18 : 30,
              maxWidth: compact ? 90 : 150,
              maxHeight: compact ? 60 : 110,
              objectFit: 'contain',
            }}
          />
        )}
        {tpl.showBranding && !compact && (
          <span
            style={{
              position: 'absolute',
              zIndex: 5,
              right: 24,
              bottom: 16,
              fontFamily: FONT_STACKS.orbitron,
              fontSize: 15,
              letterSpacing: '0.35em',
              color: rgba(tpl.accent, 0.7),
            }}
          >
            QUANTUM PLAY
          </span>
        )}
      </div>
    </div>
  );
}

/**
 * SQP-081 — Shared 1920×1080 Giveaway Banner renderer (v1 parity).
 *
 * Used identically by BOTH the desktop live WYSIWYG preview (in `overlay`,
 * `poster`, and `compact` modes) and the OBS `/overlay/banner` source so the
 * streamer always sees exact 1:1 output. Zero external URLs, zero `Math.random`,
 * SSR-safe.
 */
import { useLayoutEffect, useRef, type CSSProperties } from 'react';
import {
  BANNER_FONT_STACKS,
  bannerFontStack,
  formatBannerCountdown,
  normalizeBannerTemplate,
  type BannerTemplate,
} from './banner-template';

export type BannerPreviewVariant = 'overlay' | 'poster' | 'compact';

export interface GiveawayBannerCanvasProps {
  locale: 'es' | 'en';
  tag?: string;
  title: string;
  prizeLabel?: string;
  subtitle?: string;
  prizeValue?: string;
  entryCommand?: string;
  isPublic?: boolean;
  mode?: 'production' | 'demo' | null;
  closesAtMs?: number | null;
  drawAtMs?: number | null;
  participantCount?: number | null;
  totalTickets?: number | null;
  template?: Partial<BannerTemplate> | null;
  prizeImageSrc?: string | null;
  logoImageSrc?: string | null;
  /** Current timestamp in ms for countdown; null hides live ticking. */
  nowMs?: number | null;
  /** `overlay` = floating card on transparent 1920×1080; `poster` = full canvas; `compact` = lower bar. */
  variant?: BannerPreviewVariant;
  reducedMotion?: boolean;
  anim?: 'in' | 'out' | null;
}

const COPY = {
  es: {
    kickerPublic: 'SORTEO PÚBLICO · GRATIS',
    kickerMonthly: 'SORTEO ACTIVO · SUIT',
    prize: 'Premio',
    value: 'Valor estimado',
    drawDate: 'Sorteo',
    closesIn: 'Cierre en',
    open: 'INSCRIPCIÓN ABIERTA',
    participants: 'participantes',
    tickets: 'tickets',
    joinWith: 'Participa en el chat con',
    demo: 'DEMO',
  },
  en: {
    kickerPublic: 'PUBLIC GIVEAWAY · FREE',
    kickerMonthly: 'ACTIVE GIVEAWAY · SUIT',
    prize: 'Prize',
    value: 'Estimated value',
    drawDate: 'Draw',
    closesIn: 'Closes in',
    open: 'REGISTRATION OPEN',
    participants: 'participants',
    tickets: 'tickets',
    joinWith: 'Join in chat with',
    demo: 'DEMO',
  },
} as const;

const KEYFRAMES = `
@keyframes suitBnIn-fade{from{opacity:0}to{opacity:1}}
@keyframes suitBnOut-fade{from{opacity:1}to{opacity:0}}
@keyframes suitBnIn-slide{from{opacity:0;transform:translateY(80px)}to{opacity:1;transform:none}}
@keyframes suitBnOut-slide{from{opacity:1;transform:none}to{opacity:0;transform:translateY(80px)}}
@keyframes suitBnIn-hologram{0%{opacity:0;transform:scaleY(.02);filter:brightness(2.6)}45%{opacity:.85;transform:scaleY(1.03)}70%{opacity:.65}100%{opacity:1;transform:none;filter:none}}
@keyframes suitBnOut-hologram{0%{opacity:1;transform:none}60%{opacity:.7;filter:brightness(2.2)}100%{opacity:0;transform:scaleY(.02)}}
@keyframes suitBnScan{from{background-position:0 0}to{background-position:0 64px}}
`;

function rgba(hex: string, alpha: number): string {
  const n = Number.parseInt(hex.slice(1), 16);
  const r = (n >> 16) & 255;
  const g = (n >> 8) & 255;
  const b = n & 255;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

export function GiveawayBannerCanvas(p: GiveawayBannerCanvasProps) {
  const tpl = normalizeBannerTemplate(p.template);
  const copy = COPY[p.locale];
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
      for (let scale = 1; scale >= 0.15; scale -= 0.05) {
        inner.style.zoom = String(scale);
        if (
          inner.offsetHeight * scale <= available + 1 &&
          inner.scrollWidth <= inner.clientWidth + 1
        ) {
          break;
        }
      }
    };
    fit();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(fit) : null;
    ro?.observe(outer);
    if (typeof document !== 'undefined' && document.fonts?.ready) {
      void document.fonts.ready.then(fit);
    }
    return () => {
      active = false;
      ro?.disconnect();
    };
  }, [p, tpl]);

  const poster = p.variant === 'poster';
  const compact = (p.variant === 'compact' || tpl.layout === 'compact') && !poster;
  const font = bannerFontStack(tpl);
  const dateLocale = p.locale === 'en' ? 'en-GB' : 'es-ES';
  const targetDateMs = p.drawAtMs ?? p.closesAtMs ?? null;

  const when = (() => {
    if (targetDateMs === null || (!tpl.showDate && !tpl.showTime)) return '';
    try {
      const parts: string[] = [];
      if (tpl.showDate) {
        parts.push(
          new Intl.DateTimeFormat(dateLocale, {
            weekday: 'long',
            day: 'numeric',
            month: 'long',
          }).format(new Date(targetDateMs)),
        );
      }
      if (tpl.showTime) {
        parts.push(
          new Intl.DateTimeFormat(dateLocale, {
            hour: '2-digit',
            minute: '2-digit',
          }).format(new Date(targetDateMs)),
        );
      }
      return parts.join(' · ');
    } catch {
      return '';
    }
  })();

  const remainingMs =
    p.nowMs !== null && p.nowMs !== undefined && p.closesAtMs
      ? Math.max(0, p.closesAtMs - p.nowMs)
      : null;

  const statusText =
    tpl.showCountdown && remainingMs !== null && remainingMs > 0
      ? `${copy.closesIn} ${formatBannerCountdown(remainingMs)}`
      : tpl.showCountdown
        ? copy.open
        : '';

  const o = tpl.backgroundOpacity / 100;
  const g = tpl.gradient / 100;
  const frameBorder = tpl.frame === 'none' ? 0 : tpl.borderWidth;

  const card: CSSProperties = poster
    ? { position: 'absolute', inset: 0 }
    : {
        position: 'absolute',
        left: compact ? 140 : 190,
        right: compact ? 140 : 190,
        bottom: compact ? 54 : 100,
        height: compact ? 220 : 580,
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
      : o > 0
        ? '0 18px 60px rgba(0,0,0,0.45)'
        : 'none',
    overflow: 'hidden',
  } satisfies CSSProperties);

  if (p.anim && tpl.animation !== 'none' && !p.reducedMotion) {
    card.animation =
      p.anim === 'out'
        ? `suitBnOut-${tpl.animation} 600ms ease-in both`
        : `suitBnIn-${tpl.animation} 700ms ease-out both`;
  }

  const imgFilter = `brightness(${tpl.brightness}%) contrast(${tpl.contrast}%)`;
  const renderPrizeImage = (box: CSSProperties) =>
    p.prizeImageSrc && tpl.showImage ? (
      <div style={{ overflow: 'hidden', ...box }} data-banner-prize-image="1">
        <img
          src={p.prizeImageSrc}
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
          width: compact ? 280 : poster ? 820 : 620,
          borderRadius: Math.max(0, tpl.radius - 2),
          border: `1px solid ${rgba(tpl.accent, 0.4)}`,
        };
  const bgImage = tpl.imageSide === 'background';

  const shadows: string[] = [];
  if (tpl.shadow > 0) {
    shadows.push(`0 ${Math.round(tpl.shadow / 3)}px ${tpl.shadow}px rgba(0,0,0,0.85)`);
  }
  if (tpl.lightEffects && tpl.glow > 0) {
    shadows.push(`0 0 ${tpl.glow}px ${rgba(tpl.accent, 0.7)}`);
  }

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

  const kicker =
    p.tag && p.tag.trim().length > 0
      ? p.tag.trim()
      : p.isPublic
        ? copy.kickerPublic
        : copy.kickerMonthly;
  const displayHeadline = tpl.headline.trim() || p.title;

  const totals =
    tpl.showParticipants || tpl.showTickets
      ? [
          tpl.showParticipants && typeof p.participantCount === 'number'
            ? `${p.participantCount} ${copy.participants}`
            : null,
          tpl.showTickets && typeof p.totalTickets === 'number'
            ? `${p.totalTickets} ${copy.tickets}`
            : null,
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
      data-testid="suit-giveaway-banner"
      data-banner-layout={compact ? 'compact' : tpl.layout}
      data-banner-frame={tpl.frame}
      data-banner-hologram={tpl.hologram ? '1' : '0'}
      data-banner-has-image={p.prizeImageSrc && tpl.showImage ? '1' : '0'}
      data-banner-has-logo={p.logoImageSrc && tpl.showLogo ? '1' : '0'}
    >
      <style>{KEYFRAMES}</style>
      <div style={card}>
        {bgImage && renderPrizeImage({ position: 'absolute', inset: 0, zIndex: 0 })}
        {bgImage && p.prizeImageSrc && tpl.showImage && (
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
              backgroundImage: `repeating-linear-gradient(0deg, ${rgba(tpl.accent, 0.08)} 0 2px, transparent 2px 6px)`,
              animation: p.reducedMotion ? undefined : 'suitBnScan 4s linear infinite',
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
        {!bgImage &&
          (tpl.imageSide === 'left' || tpl.imageSide === 'top') &&
          renderPrizeImage(sideBox)}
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
                letterSpacing: `calc(0.28em + ${ls(0.5)})`,
                textTransform: 'uppercase',
                color: tpl.accent,
                fontWeight: 600,
                display: 'flex',
                gap: 14,
                alignItems: 'center',
              }}
            >
              <span>{kicker}</span>
              {p.mode === 'demo' && (
                <span
                  style={{
                    padding: '2px 10px',
                    border: `2px solid ${tpl.accent}`,
                    borderRadius: 4,
                    letterSpacing: '0.15em',
                  }}
                >
                  {copy.demo}
                </span>
              )}
            </div>
            {tpl.showTitle && (
              <div
                style={{
                  fontSize: titleSize,
                  fontWeight: tpl.weight,
                  lineHeight: 1.06,
                  letterSpacing: ls(1),
                  overflowWrap: 'anywhere',
                  WebkitTextStroke: tpl.outline
                    ? `${tpl.outline}px ${tpl.outlineColor}`
                    : undefined,
                  textShadow: shadows.join(', ') || undefined,
                }}
              >
                {displayHeadline}
              </div>
            )}
            {tpl.showPrize && p.prizeLabel && (
              <div style={{ fontSize: small, letterSpacing: ls(0.4), overflowWrap: 'anywhere' }}>
                {copy.prize}: <b>{p.prizeLabel}</b>
              </div>
            )}
            {!compact && tpl.showDescription && p.subtitle && (
              <div
                style={{
                  fontSize: Math.round(small * 0.72),
                  opacity: 0.88,
                  overflowWrap: 'anywhere',
                  maxWidth: '100%',
                  whiteSpace: 'pre-wrap',
                }}
              >
                {p.subtitle}
              </div>
            )}
            {!compact && tpl.showValue && p.prizeValue && (
              <div style={{ fontSize: Math.round(small * 0.7), color: tpl.accent }}>
                {copy.value}: <b>{p.prizeValue}</b>
              </div>
            )}
            {!compact && when && (
              <div style={{ fontSize: Math.round(small * 0.78), opacity: 0.9 }}>
                {copy.drawDate}: {when}
              </div>
            )}
            {statusText && (
              <div
                style={{
                  fontSize: Math.round(small * 0.84),
                  color: tpl.accent,
                  fontWeight: 600,
                  fontVariantNumeric: 'tabular-nums',
                  textShadow: tpl.lightEffects ? `0 0 12px ${rgba(tpl.accent, 0.6)}` : undefined,
                }}
              >
                {statusText}
              </div>
            )}
            {totals && (
              <div style={{ fontSize: Math.round(small * 0.68), opacity: 0.82 }}>{totals}</div>
            )}
            {!compact && tpl.showInstructions && p.entryCommand && (
              <div style={{ fontSize: Math.round(small * 0.64), opacity: 0.85 }}>
                {copy.joinWith}{' '}
                <code
                  style={{
                    fontFamily: BANNER_FONT_STACKS.mono,
                    padding: '2px 10px',
                    borderRadius: 6,
                    border: `1px solid ${rgba(tpl.accent, 0.55)}`,
                    background: rgba(tpl.accent, 0.14),
                    color: tpl.textColor,
                  }}
                >
                  {p.entryCommand}
                </code>
              </div>
            )}
          </div>
        </div>
        {!bgImage && tpl.imageSide === 'right' && renderPrizeImage(sideBox)}
        {tpl.showLogo && p.logoImageSrc && (
          <img
            src={p.logoImageSrc}
            alt=""
            data-banner-logo-image="1"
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
              fontFamily: BANNER_FONT_STACKS.orbitron,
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

/**
 * SQP-079 — Resilient ship art renderer supporting SVG (built-in vector,
 * declarative data paths, or safe `.svg` asset URL) with automatic Pixel Art
 * fallback and explicit fallback reporting (never blank, never silent).
 */
import { useEffect, useRef, useState } from 'react';
import {
  normalizeHangarArtMode,
  resolveShipSvgAsset,
  type HangarArtMode,
  type ShipCatalogEntry,
  type ShipSvgFallbackReason,
} from './ship-catalog';
import { SuitShipPixelArt } from './ship-sprites';
import { SuitShipDefs, SuitShipGraphic } from './ship-svg';
import { DEFAULT_SUIT_SHIP, isSuitShipId } from './ships';

export interface ShipArtFallbackEvent {
  shipId: string;
  reason: ShipSvgFallbackReason;
}

export interface SuitShipArtProps {
  ship: ShipCatalogEntry;
  artMode?: HangarArtMode;
  turbo?: boolean;
  width?: number;
  height?: number;
  pixelScale?: number;
  className?: string;
  label?: string;
  onFallback?: (event: ShipArtFallbackEvent) => void;
}

export function SuitShipArt({
  ship,
  artMode = 'svg',
  turbo = false,
  width = 160,
  height = 92,
  pixelScale = 5,
  className = '',
  label,
  onFallback,
}: SuitShipArtProps) {
  const requested = normalizeHangarArtMode(artMode);
  const resolved = requested === 'svg' ? resolveShipSvgAsset(ship) : null;
  const [urlLoadFailed, setUrlLoadFailed] = useState(false);
  const lastReportedRef = useRef<string | null>(null);

  const assetUrl = resolved?.kind === 'url' ? resolved.url : null;
  useEffect(() => {
    setUrlLoadFailed(false);
  }, [ship.id, assetUrl]);

  const fallbackReason: ShipSvgFallbackReason | null =
    requested === 'pixel'
      ? null
      : resolved?.kind === 'fallback'
        ? resolved.reason
        : resolved?.kind === 'url' && urlLoadFailed
          ? 'svg_load_error'
          : null;

  const reportFallback = (reason: ShipSvgFallbackReason) => {
    const key = `${ship.id}:${reason}`;
    if (lastReportedRef.current === key) return;
    lastReportedRef.current = key;
    console.warn(`[SUIT Hangar] SVG fallback to pixel art for "${ship.id}": ${reason}`);
    onFallback?.({ shipId: ship.id, reason });
  };

  // Report deterministic validation fallbacks immediately (works in SSR & browser).
  if (resolved?.kind === 'fallback') {
    reportFallback(resolved.reason);
  }

  if (
    requested === 'pixel' ||
    fallbackReason !== null ||
    resolved === null ||
    resolved.kind === 'fallback'
  ) {
    const coreId = isSuitShipId(ship.id) ? ship.id : DEFAULT_SUIT_SHIP;
    return (
      <span
        className={`suit-ship-art ${className}`.trim()}
        data-ship-id={ship.id}
        data-art-mode="pixel"
        data-art-fallback-reason={fallbackReason ?? undefined}
      >
        <SuitShipPixelArt
          shipId={coreId}
          matrix={ship.pixelMatrix}
          palette={ship.palette}
          turbo={turbo}
          pixelScale={pixelScale}
          label={label}
        />
      </span>
    );
  }

  if (resolved.kind === 'builtin') {
    return (
      <span
        className={`suit-ship-art ${className}`.trim()}
        data-ship-id={ship.id}
        data-art-mode="svg"
      >
        <SuitShipGraphic
          shipId={resolved.shipId}
          turbo={turbo}
          width={width}
          height={height}
          label={label}
        />
      </span>
    );
  }

  if (resolved.kind === 'paths') {
    const flameLen = turbo ? 24 : 13;
    return (
      <span
        className={`suit-ship-art ${className}`.trim()}
        data-ship-id={ship.id}
        data-art-mode="svg"
      >
        <svg
          viewBox="-54 -28 106 56"
          width={width}
          height={height}
          role={label ? 'img' : undefined}
          aria-label={label}
          aria-hidden={label ? undefined : true}
        >
          <SuitShipDefs />
          <g data-ship={ship.id}>
            {resolved.engines.map(([ex, ey], idx) => (
              <g key={idx}>
                <polygon
                  points={`${ex},${ey - 2.6} ${ex - flameLen},${ey} ${ex},${ey + 2.6}`}
                  fill={ship.palette.engine}
                  opacity={turbo ? 0.92 : 0.68}
                />
                <circle cx={ex} cy={ey} r={turbo ? 5.2 : 3.4} fill="url(#suitEngineGlow)" />
              </g>
            ))}
            {resolved.paths.map((p, idx) => (
              <path
                key={idx}
                d={p.d}
                fill={p.fill ?? ship.palette.accent}
                stroke={p.stroke}
                strokeWidth={p.strokeWidth}
                opacity={p.opacity}
              />
            ))}
          </g>
        </svg>
      </span>
    );
  }

  // Safe external/relative `.svg` asset URL with instant Pixel Art fallback on load failure.
  return (
    <span
      className={`suit-ship-art ${className}`.trim()}
      data-ship-id={ship.id}
      data-art-mode="svg"
    >
      <img
        src={resolved.url}
        width={width}
        height={height}
        alt={label ?? ship.name.es}
        decoding="async"
        style={{ objectFit: 'contain', display: 'block' }}
        onError={() => {
          setUrlLoadFailed(true);
          reportFallback('svg_load_error');
        }}
      />
    </span>
  );
}

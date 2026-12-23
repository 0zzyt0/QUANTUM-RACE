/**
 * SQP-011 — Original 2D SVG vector artwork for all 10 SUIT ships.
 * Facing right (+X), origin at (0, 0), viewBox "-50 -30 104 60".
 * Include <SuitShipDefs /> once inside any <svg> rendering multiple ships,
 * or use <SuitShipGraphic /> as a self-contained SVG element.
 */
import type { ReactNode } from 'react';
import { getSuitShip, type SuitShipId, type SuitShipPalette } from './ships';

export function SuitShipDefs() {
  return (
    <defs>
      <linearGradient id="suitHull" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor="#f0f7ff" />
        <stop offset="0.46" stopColor="#a3b7cc" />
        <stop offset="1" stopColor="#354659" />
      </linearGradient>
      <linearGradient id="suitHullDark" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor="#72869d" />
        <stop offset="1" stopColor="#1e2a38" />
      </linearGradient>
      <linearGradient id="suitGlass" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stopColor="#ccf8ff" />
        <stop offset="0.52" stopColor="#00b4e6" />
        <stop offset="1" stopColor="#05263d" />
      </linearGradient>
      <radialGradient id="suitEngineGlow">
        <stop offset="0" stopColor="#ffffff" />
        <stop offset="0.38" stopColor="#8ef4ff" />
        <stop offset="1" stopColor="#00e0ff" stopOpacity="0" />
      </radialGradient>
    </defs>
  );
}

interface VectorDesign {
  engines: ReadonlyArray<readonly [number, number]>;
  flameScale?: number;
  body: (p: SuitShipPalette) => ReactNode;
}

const SEAM = 'rgba(4,9,18,0.5)';

const VECTOR_DESIGNS: Record<SuitShipId, VectorDesign> = {
  falcon: {
    engines: [
      [-24, -4],
      [-24, 4],
    ],
    body: (p) => (
      <>
        <path d="M4 -5 L-11 -22 L-21 -23 L-17 -5 Z" fill={p.accent} />
        <path d="M1 -5 L-11 -20 L-14 -20 L-4 -5 Z" fill={p.accentLight} opacity="0.55" />
        <path d="M4 5 L-11 22 L-21 23 L-17 5 Z" fill={p.accentDark} />
        <rect x="-24" y="-7.5" width="13" height="6.2" rx="2" fill="url(#suitHullDark)" />
        <rect x="-24" y="1.3" width="13" height="6.2" rx="2" fill="url(#suitHullDark)" />
        <path
          d="M38 0 C29 -3 17 -7 2 -8 L-15 -6.8 L-21 -3.2 L-21 3.2 L-15 6.8 L2 8 C17 7 29 3 38 0 Z"
          fill="url(#suitHull)"
          stroke="#07101d"
          strokeWidth="0.7"
        />
        <path d="M32 -0.6 L6 -4 L-15 -4 L-15 -2.2 L6 -2.2 Z" fill={p.accentLight} />
        <path d="M10 -7.4 L10 7.4 M-5 -7.5 L-5 7.5" stroke={SEAM} strokeWidth="0.6" />
        <path d="M26 -1 C22 -4.8 14 -5.6 8 -4.4 L10 -0.8 Z" fill="url(#suitGlass)" />
      </>
    ),
  },
  lance: {
    engines: [[-30, 0]],
    flameScale: 1.3,
    body: (p) => (
      <>
        <path d="M4 -4 L15 -16 L9 -17 L-7 -4 Z" fill={p.accent} />
        <path d="M4 4 L15 16 L9 17 L-7 4 Z" fill={p.accentDark} />
        <path d="M-18 -4 L-26 -12 L-30 -12 L-25 -4 Z" fill={p.accent} />
        <path d="M-18 4 L-26 12 L-30 12 L-25 4 Z" fill={p.accentDark} />
        <path
          d="M46 0 L21 -3.4 L-22 -4.8 L-30 -2.2 L-30 2.2 L-22 4.8 L21 3.4 Z"
          fill="url(#suitHull)"
          stroke="#07101d"
          strokeWidth="0.7"
        />
        <path d="M38 -0.5 L10 -2.4 L-21 -2.4 L-21 -1 L10 -1 Z" fill={p.accentLight} />
        <path d="M0 -4.5 L0 4.5 M-14 -4.6 L-14 4.6" stroke={SEAM} strokeWidth="0.6" />
        <path d="M30 -0.8 C26 -3.3 20 -3.8 14 -3 L15 -0.6 Z" fill="url(#suitGlass)" />
      </>
    ),
  },
  manta: {
    engines: [
      [-22, -6],
      [-22, 6],
    ],
    body: (p) => (
      <>
        <path
          d="M26 0 C16 -12 -2 -24 -22 -24 C-15 -14 -14 -6 -20 0 C-14 6 -15 14 -22 24 C-2 24 16 12 26 0 Z"
          fill="url(#suitHull)"
          stroke="#07101d"
          strokeWidth="0.8"
        />
        <path d="M18 -3 C9 -12 -5 -20 -18 -21 C-13 -13 -12 -6 -16 -2 Z" fill={p.accent} />
        <path d="M18 3 C9 12 -5 20 -18 21 C-13 13 -12 6 -16 2 Z" fill={p.accentDark} />
        <ellipse cx="4" cy="0" rx="14" ry="5.5" fill="url(#suitHullDark)" />
        <path d="M15 -0.8 C12 -4 4 -4.5 -2 -3.4 L0 -0.8 Z" fill="url(#suitGlass)" />
      </>
    ),
  },
  hammer: {
    engines: [
      [-26, -7],
      [-26, 0],
      [-26, 7],
    ],
    flameScale: 1.15,
    body: (p) => (
      <>
        <path d="M34 -12 L10 -14 L-18 -11 L-24 -6 L-24 -3 L34 -5 Z" fill="url(#suitHull)" />
        <path d="M34 12 L10 14 L-18 11 L-24 6 L-24 3 L34 5 Z" fill="url(#suitHullDark)" />
        <rect
          x="-26"
          y="-11"
          width="38"
          height="22"
          rx="3"
          fill="url(#suitHull)"
          stroke="#07101d"
          strokeWidth="0.8"
        />
        <rect x="6" y="-13" width="26" height="4.2" rx="1" fill={p.accent} />
        <rect x="6" y="8.8" width="26" height="4.2" rx="1" fill={p.accentDark} />
        <path d="M-8 -11 L-8 11 M4 -11 L4 11" stroke={SEAM} strokeWidth="0.7" />
        <rect x="-4" y="-4.2" width="13" height="8.4" rx="2.5" fill="url(#suitGlass)" />
      </>
    ),
  },
  wasp: {
    engines: [
      [-21, -5],
      [-21, 5],
    ],
    body: (p) => (
      <>
        <path d="M8 -4 L-6 -20 L-14 -18 L-8 -4 Z" fill={p.accent} />
        <path d="M8 4 L-6 20 L-14 18 L-8 4 Z" fill={p.accentDark} />
        <path d="M-10 -5 L-22 -14 L-25 -12 L-18 -4 Z" fill={p.accentLight} />
        <path d="M-10 5 L-22 14 L-25 12 L-18 4 Z" fill={p.accentDark} />
        <path
          d="M34 0 L14 -5.5 L-18 -6 L-22 -2.5 L-22 2.5 L-18 6 L14 5.5 Z"
          fill="url(#suitHull)"
          stroke="#07101d"
          strokeWidth="0.7"
        />
        <path d="M22 -1 C17 -4.2 10 -4.6 5 -3.6 L7 -0.8 Z" fill="url(#suitGlass)" />
      </>
    ),
  },
  raven: {
    engines: [
      [-25, -6],
      [-25, 6],
    ],
    body: (p) => (
      <>
        <path
          d="M36 -9 L-14 -13 L-25 -7 L-25 -4 L26 -4 Z"
          fill="url(#suitHullDark)"
          stroke="#07101d"
          strokeWidth="0.7"
        />
        <path
          d="M36 9 L-14 13 L-25 7 L-25 4 L26 4 Z"
          fill="url(#suitHullDark)"
          stroke="#07101d"
          strokeWidth="0.7"
        />
        <path d="M28 -9.2 L-8 -11.6 L-12 -8.8 L22 -7.4 Z" fill={p.accent} />
        <path d="M28 9.2 L-8 11.6 L-12 8.8 L22 7.4 Z" fill={p.accentDark} />
        <path
          d="M16 0 L2 -7 L-22 -6 L-22 6 L2 7 Z"
          fill="url(#suitHull)"
          stroke="#07101d"
          strokeWidth="0.7"
        />
        <path d="M12 -0.6 C8 -4 2 -4.4 -4 -3.2 L-2 -0.6 Z" fill="url(#suitGlass)" />
      </>
    ),
  },
  trident: {
    engines: [
      [-25, -7],
      [-26, 0],
      [-25, 7],
    ],
    body: (p) => (
      <>
        <path d="M36 -11 L6 -13 L-18 -9 L-24 -5 L30 -6 Z" fill={p.accent} />
        <path d="M36 11 L6 13 L-18 9 L-24 5 L30 6 Z" fill={p.accentDark} />
        <path
          d="M42 0 L20 -4.5 L-22 -7 L-26 -3 L-26 3 L-22 7 L20 4.5 Z"
          fill="url(#suitHull)"
          stroke="#07101d"
          strokeWidth="0.7"
        />
        <path d="M34 -0.6 L10 -2.6 L-18 -2.6 L-18 -1.1 L10 -1.1 Z" fill={p.accentLight} />
        <path d="M24 -0.9 C19 -3.8 12 -4.2 6 -3.1 L8 -0.8 Z" fill="url(#suitGlass)" />
      </>
    ),
  },
  mule: {
    engines: [
      [-27, -8],
      [-27, -3],
      [-27, 3],
      [-27, 8],
    ],
    flameScale: 0.9,
    body: (p) => (
      <>
        <rect
          x="-24"
          y="-14"
          width="46"
          height="28"
          rx="4"
          fill="url(#suitHullDark)"
          stroke="#07101d"
          strokeWidth="0.8"
        />
        <rect x="-18" y="-12" width="18" height="9" rx="2" fill={p.accent} />
        <rect x="-18" y="3" width="18" height="9" rx="2" fill={p.accentDark} />
        <rect
          x="4"
          y="-11"
          width="22"
          height="22"
          rx="3"
          fill="url(#suitHull)"
          stroke="#07101d"
          strokeWidth="0.7"
        />
        <path d="M26 -7 L34 -5 L34 5 L26 7 Z" fill="url(#suitHullDark)" />
        <rect x="13" y="-5" width="9" height="10" rx="2" fill="url(#suitGlass)" />
      </>
    ),
  },
  comet: {
    engines: [
      [-26, -4.5],
      [-26, 4.5],
    ],
    flameScale: 1.45,
    body: (p) => (
      <>
        {/* Swept solar-sail fins */}
        <path d="M12 -4 L-16 -24 L-26 -21 L-10 -4 Z" fill={p.accent} />
        <path d="M8 -4 L-15 -21 L-19 -20 L-5 -4 Z" fill={p.accentLight} opacity="0.75" />
        <path d="M12 4 L-16 24 L-26 21 L-10 4 Z" fill={p.accentDark} />
        <path d="M8 4 L-15 21 L-19 20 L-5 4 Z" fill={p.accent} opacity="0.55" />
        {/* Split ion-ribbon tail stabilizers */}
        <path d="M-16 -3 L-32 -8 L-28 -2 Z" fill={p.accentLight} />
        <path d="M-16 3 L-32 8 L-28 2 Z" fill={p.accent} />
        {/* Tapered high-velocity courier hull */}
        <path
          d="M44 0 C33 -3.2 19 -6.5 2 -6.8 L-18 -5.4 L-25 -2.6 L-25 2.6 L-18 5.4 L2 6.8 C19 6.5 33 3.2 44 0 Z"
          fill="url(#suitHull)"
          stroke="#07101d"
          strokeWidth="0.7"
        />
        <path d="M37 -0.5 L10 -3.2 L-16 -3.2 L-16 -1.6 L10 -1.6 Z" fill={p.accentLight} />
        <path d="M29 -0.8 C24 -4.1 16 -4.8 9 -3.8 L11 -0.7 Z" fill="url(#suitGlass)" />
      </>
    ),
  },
  specter: {
    engines: [
      [-22, -5.5],
      [-22, 5.5],
    ],
    flameScale: 1.2,
    body: (p) => (
      <>
        {/* Angular stealth diamond outer delta */}
        <path
          d="M40 0 L10 -10 L-10 -23 L-26 -14 L-18 -4 L-23 0 L-18 4 L-26 14 L-10 23 L10 10 Z"
          fill="url(#suitHullDark)"
          stroke="#07101d"
          strokeWidth="0.8"
        />
        {/* Phase-panel faceted inner hull */}
        <path
          d="M36 0 L12 -7 L-10 -18 L-17 -11 L-10 0 L-17 11 L-10 18 L12 7 Z"
          fill="url(#suitHull)"
          opacity="0.85"
        />
        <path d="M22 -3 L-8 -17 L-14 -12 L8 -2 Z" fill={p.accent} />
        <path d="M22 3 L-8 17 L-14 12 L8 2 Z" fill={p.accentDark} />
        {/* Recessed cyan phase cores */}
        <polygon points="-14,-8 -5,-5 -14,-2" fill={p.accentLight} />
        <polygon points="-14,8 -5,5 -14,2" fill={p.accentLight} opacity="0.75" />
        {/* Razor cockpit slit */}
        <path d="M26 0 L14 -3.6 L7 -2.4 L10 0 L7 2.4 L14 3.6 Z" fill="url(#suitGlass)" />
      </>
    ),
  },
};

export interface SuitShipSvgProps {
  shipId: SuitShipId;
  turbo?: boolean;
  showEngines?: boolean;
}

/** Group-level SVG ship element (requires <SuitShipDefs /> inside the parent <svg>). */
export function SuitShipSvg({ shipId, turbo = false, showEngines = true }: SuitShipSvgProps) {
  const spec = getSuitShip(shipId);
  const design = VECTOR_DESIGNS[shipId];
  const flameLen = (design.flameScale ?? 1) * (turbo ? 24 : 13);

  return (
    <g data-ship={shipId}>
      {showEngines &&
        design.engines.map(([ex, ey], idx) => (
          <g key={idx}>
            <polygon
              points={`${ex},${ey - 2.6} ${ex - flameLen},${ey} ${ex},${ey + 2.6}`}
              fill={spec.palette.engine}
              opacity={turbo ? 0.92 : 0.68}
            />
            <circle cx={ex} cy={ey} r={turbo ? 5.2 : 3.4} fill="url(#suitEngineGlow)" />
          </g>
        ))}
      {design.body(spec.palette)}
    </g>
  );
}

export interface SuitShipGraphicProps extends SuitShipSvgProps {
  width?: number;
  height?: number;
  className?: string;
  label?: string;
}

/** Standalone responsive <svg> rendering one original SUIT ship. */
export function SuitShipGraphic({
  shipId,
  turbo = false,
  showEngines = true,
  width = 160,
  height = 92,
  className = '',
  label,
}: SuitShipGraphicProps) {
  return (
    <svg
      viewBox="-54 -28 106 56"
      width={width}
      height={height}
      className={className}
      role={label ? 'img' : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
    >
      <SuitShipDefs />
      <SuitShipSvg shipId={shipId} turbo={turbo} showEngines={showEngines} />
    </svg>
  );
}

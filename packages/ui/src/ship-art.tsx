/**
 * QR-056 — 2D art of the hangar ships (original designs for this project; not
 * copies of any game ship). Facing right, about 80 × 52 units, origin at the
 * centre. Used by the QUIZ! OBS source and the desktop Hangar page. Include
 * <ShipDefs /> once inside every <svg> that draws ships.
 */
import type { ReactNode } from 'react';
import type { ShipId } from '@quantum-race/shared';

export function ShipDefs() {
  return (
    <defs>
      <linearGradient id="shHull" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor="#f2f7fc" />
        <stop offset="0.45" stopColor="#a9b9ca" />
        <stop offset="1" stopColor="#3c4958" />
      </linearGradient>
      <linearGradient id="shHullDark" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stopColor="#7d8da0" />
        <stop offset="1" stopColor="#25303d" />
      </linearGradient>
      <linearGradient id="shGlass" x1="0" y1="0" x2="1" y2="1">
        <stop offset="0" stopColor="#b8f4ff" />
        <stop offset="0.5" stopColor="#00a6d6" />
        <stop offset="1" stopColor="#042a40" />
      </linearGradient>
      <radialGradient id="shGlow">
        <stop offset="0" stopColor="#ffffff" />
        <stop offset="0.35" stopColor="#7ef0ff" />
        <stop offset="1" stopColor="#00d9ff" stopOpacity="0" />
      </radialGradient>
      <linearGradient id="shTrail" x1="1" y1="0" x2="0" y2="0">
        <stop offset="0" stopColor="#00d9ff" stopOpacity="0.55" />
        <stop offset="1" stopColor="#00d9ff" stopOpacity="0" />
      </linearGradient>
    </defs>
  );
}

interface Design {
  /** Engine exhaust points (x, y) and flame size. */
  engines: Array<[number, number]>;
  flame?: number;
  body: (c: { hue: string; dark: string; light: string }) => ReactNode;
}

const LINES = 'rgba(5,11,20,0.45)';

const DESIGNS: Record<ShipId, Design> = {
  falcon: {
    engines: [
      [-25, -3.6],
      [-25, 3.6],
    ],
    body: ({ hue, dark, light }) => (
      <>
        <path d="M3 -5 L-11 -21 L-20 -22 L-17 -5 Z" fill={hue} />
        <path d="M1 -5 L-11 -19.5 L-13.5 -19.5 L-4 -5 Z" fill="rgba(255,255,255,0.35)" />
        <path d="M3 5 L-11 21 L-20 22 L-17 5 Z" fill={dark} />
        <rect x="-24" y="-7" width="13" height="6.4" rx="2.2" fill="url(#shHullDark)" />
        <rect x="-24" y="0.6" width="13" height="6.4" rx="2.2" fill="url(#shHullDark)" />
        <path
          d="M36 0 C28 -2.6 16 -6.6 2 -7.6 L-15 -6.6 L-20 -3 L-20 3 L-15 6.6 L2 7.6 C16 6.6 28 2.6 36 0 Z"
          fill="url(#shHull)"
          stroke="#0b1626"
          strokeWidth="0.6"
        />
        <path d="M31 -0.6 L5 -3.9 L-15 -3.9 L-15 -2.4 L5 -2.4 Z" fill={light} />
        <path d="M9 -7 L9 7 M-5 -7.4 L-5 7.4 M20 -4 L20 4" stroke={LINES} strokeWidth="0.5" />
        <path d="M25 -1 C21 -4.6 13 -5.4 8 -4.4 L9.5 -0.8 Z" fill="url(#shGlass)" />
      </>
    ),
  },
  lance: {
    engines: [[-30, 0]],
    flame: 1.2,
    body: ({ hue, dark, light }) => (
      <>
        <path d="M2 -4 L13 -16 L7 -17 L-8 -4 Z" fill={hue} />
        <path d="M2 4 L13 16 L7 17 L-8 4 Z" fill={dark} />
        <path d="M-18 -4 L-26 -11 L-29 -11 L-25 -4 Z M-18 4 L-26 11 L-29 11 L-25 4 Z" fill={dark} />
        <path
          d="M44 0 L20 -3.2 L-22 -4.6 L-29 -2 L-29 2 L-22 4.6 L20 3.2 Z"
          fill="url(#shHull)"
          stroke="#0b1626"
          strokeWidth="0.6"
        />
        <path d="M37 -0.4 L10 -2.3 L-21 -2.3 L-21 -1 L10 -1 Z" fill={light} />
        <path d="M0 -4.4 L0 4.4 M-12 -4.6 L-12 4.6" stroke={LINES} strokeWidth="0.5" />
        <path d="M29 -0.8 C25 -3.2 19 -3.6 14 -3 L15 -0.6 Z" fill="url(#shGlass)" />
      </>
    ),
  },
  manta: {
    engines: [
      [-22, -5],
      [-22, 5],
    ],
    body: ({ hue, dark }) => (
      <>
        <path
          d="M30 0 C20 -6 6 -22 -18 -28 L-24 -26 L-16 -8 L-22 0 L-16 8 L-24 26 L-18 28 C6 22 20 6 30 0 Z"
          fill="url(#shHull)"
          stroke="#0b1626"
          strokeWidth="0.6"
        />
        <path d="M24 -2 C14 -8 2 -20 -16 -25 L-18 -23 C0 -18 12 -7 22 -1 Z" fill={hue} />
        <path d="M24 2 C14 8 2 20 -16 25 L-18 23 C0 18 12 7 22 1 Z" fill={dark} />
        <path d="M28 0 L-16 -4.5 L-21 0 L-16 4.5 Z" fill="url(#shHullDark)" />
        <path d="M4 -10 L-6 -14 M4 10 L-6 14" stroke={LINES} strokeWidth="0.6" />
        <ellipse cx="14" cy="0" rx="6.5" ry="2.4" fill="url(#shGlass)" />
      </>
    ),
  },
  hammer: {
    engines: [
      [-29, -11],
      [-29, 11],
    ],
    flame: 1.5,
    body: ({ hue, dark, light }) => (
      <>
        <rect x="24" y="-11" width="16" height="2.4" rx="1" fill="#6b7a8c" />
        <rect x="24" y="8.6" width="16" height="2.4" rx="1" fill="#6b7a8c" />
        <rect x="-28" y="-17" width="17" height="11" rx="3" fill="url(#shHullDark)" />
        <rect x="-28" y="6" width="17" height="11" rx="3" fill="url(#shHullDark)" />
        <rect x="-21" y="-17" width="3" height="11" fill={hue} />
        <rect x="-21" y="6" width="3" height="11" fill={dark} />
        <path
          d="M26 -6 L33 -3 L33 3 L26 6 L-14 8.5 L-18 5 L-18 -5 L-14 -8.5 Z"
          fill="url(#shHull)"
          stroke="#0b1626"
          strokeWidth="0.6"
        />
        <path d="M20 -6.4 L-10 -7.8 L-10 -5.6 L20 -4.6 Z" fill={light} />
        <path d="M4 -8 L4 8 M-8 -8.4 L-8 8.4" stroke={LINES} strokeWidth="0.6" />
        <path d="M25 -2 C21 -5.2 15 -5.4 10 -4.4 L11 -1 Z" fill="url(#shGlass)" />
      </>
    ),
  },
  wasp: {
    engines: [[-18, 0]],
    flame: 1.8,
    body: ({ hue, dark, light }) => (
      <>
        <path d="M-6 -4 L-14 -12 M-6 4 L-14 12" stroke="url(#shHullDark)" strokeWidth="2" />
        <ellipse cx="-16" cy="0" rx="5" ry="14" fill="none" stroke={hue} strokeWidth="4" />
        <ellipse
          cx="-16"
          cy="0"
          rx="5"
          ry="14"
          fill="none"
          stroke="rgba(255,255,255,0.35)"
          strokeWidth="1"
        />
        <path d="M5 -4 L-1 -12 L-5 -12 L-3 -4 Z" fill={light} />
        <path d="M5 4 L-1 12 L-5 12 L-3 4 Z" fill={dark} />
        <path
          d="M30 0 C24 -3 14 -5 0 -5 L-10 -3 L-10 3 L0 5 C14 5 24 3 30 0 Z"
          fill="url(#shHull)"
          stroke="#0b1626"
          strokeWidth="0.6"
        />
        <path d="M22 -0.8 C19 -3.6 13 -4.2 9 -3.4 L10 -0.6 Z" fill="url(#shGlass)" />
      </>
    ),
  },
  raven: {
    engines: [
      [-24, -3],
      [-24, 3],
    ],
    flame: 0.8,
    body: ({ hue }) => (
      <>
        <path
          d="M38 0 L14 -6 L-4 -20 L-22 -18 L-14 -6 L-24 0 L-14 6 L-22 18 L-4 20 L14 6 Z"
          fill="#2a3442"
          stroke="#0b1626"
          strokeWidth="0.6"
        />
        <path d="M38 0 L14 -6 L-14 -6 L-24 0 Z" fill="#3c4858" />
        <path d="M14 -6 L-4 -20 L-10 -19 L-14 -6 Z" fill="#323d4c" />
        <path
          d="M10 -7.5 L-5 -17.5 M10 7.5 L-5 17.5 M30 0 L-12 0"
          stroke={hue}
          strokeWidth="1.4"
          opacity="0.95"
        />
        <path d="M14 -6 L14 6 M-14 -6 L-14 6" stroke="rgba(255,255,255,0.12)" strokeWidth="0.6" />
        <path d="M27 -0.6 L16 -3.2 L10 -2.6 L12 -0.4 Z" fill="url(#shGlass)" />
      </>
    ),
  },
  trident: {
    engines: [
      [-23, 0],
      [-18, -11.5],
      [-18, 11.5],
    ],
    flame: 0.9,
    body: ({ hue, dark, light }) => (
      <>
        <path d="M6 -4 L0 -11 L-10 -11 L-6 -4 Z" fill={hue} />
        <path d="M6 4 L0 11 L-10 11 L-6 4 Z" fill={dark} />
        <path
          d="M30 -11.5 L16 -14 L-16 -13.5 L-16 -9.5 L16 -9.5 Z M30 11.5 L16 14 L-16 13.5 L-16 9.5 L16 9.5 Z"
          fill="url(#shHull)"
          stroke="#0b1626"
          strokeWidth="0.5"
        />
        <path
          d="M40 0 L22 -3.2 L-18 -4.2 L-22 0 L-18 4.2 L22 3.2 Z"
          fill="url(#shHull)"
          stroke="#0b1626"
          strokeWidth="0.6"
        />
        <path d="M34 -0.4 L10 -2 L-17 -2 L-17 -0.8 L10 -0.8 Z" fill={light} />
        <path d="M30 -0.8 C26 -3.2 20 -3.6 16 -3 L17 -0.6 Z" fill="url(#shGlass)" />
      </>
    ),
  },
  mule: {
    engines: [
      [-30, -6],
      [-30, 6],
    ],
    body: ({ hue, dark, light }) => (
      <>
        <rect x="-29" y="-9" width="9" height="6" rx="2" fill="url(#shHullDark)" />
        <rect x="-29" y="3" width="9" height="6" rx="2" fill="url(#shHullDark)" />
        <rect
          x="-21"
          y="-10.5"
          width="35"
          height="21"
          rx="2.5"
          fill={dark}
          stroke="#0b1626"
          strokeWidth="0.6"
        />
        <rect x="-19" y="-9" width="9.5" height="18" rx="1" fill={hue} />
        <rect x="-8" y="-9" width="9.5" height="18" rx="1" fill={light} opacity="0.9" />
        <rect x="3" y="-9" width="9.5" height="18" rx="1" fill={hue} />
        <path
          d="M31 0 C29 -5.4 23 -7.6 14 -7.6 L14 7.6 C23 7.6 29 5.4 31 0 Z"
          fill="url(#shHull)"
          stroke="#0b1626"
          strokeWidth="0.6"
        />
        <path d="M27 -1 C25 -4.6 20.5 -5.8 16 -5.2 L16 -1 Z" fill="url(#shGlass)" />
      </>
    ),
  },
};

/** One ship: engines with trails and flames, then the hull, in the pilot's hue. */
export function ShipSvg({
  ship,
  hue,
  scale = 1.35,
  trails = true,
  flameClass,
  trailClass,
}: {
  ship: ShipId;
  hue: number;
  scale?: number;
  trails?: boolean;
  /** Optional CSS class for the flame animation (the overlay supplies its own). */
  flameClass?: string;
  trailClass?: string;
}) {
  const d = DESIGNS[ship] ?? DESIGNS.falcon;
  const f = d.flame ?? 1;
  const c = {
    hue: `hsl(${hue} 80% 55%)`,
    dark: `hsl(${hue} 70% 38%)`,
    light: `hsl(${hue} 85% 62%)`,
  };
  return (
    <g transform={`scale(${scale})`}>
      {trails &&
        d.engines.map(([x, y], i) => (
          <path
            key={`t${i}`}
            d={`M${x + 2} ${y - 2.6 * f} L${x - 68} ${y - 0.8} L${x - 68} ${y + 0.8} L${x + 2} ${y + 2.6 * f} Z`}
            fill="url(#shTrail)"
            className={trailClass}
          />
        ))}
      {d.engines.map(([x, y], i) => (
        <ellipse
          key={`f${i}`}
          cx={x}
          cy={y}
          rx={7 * f}
          ry={3.2 * f}
          fill="url(#shGlow)"
          className={flameClass}
        />
      ))}
      {d.body(c)}
    </g>
  );
}

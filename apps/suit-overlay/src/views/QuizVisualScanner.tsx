import { useEffect, useId, useRef } from 'react';
import type { QuizVisualEffect } from '@quantum-race/suit-renderers/minigame-models';
import type { QuizVisualItem } from './quizTvModels';

interface QuizVisualScannerProps {
  item: QuizVisualItem;
  effect: QuizVisualEffect;
  revealed: boolean;
  lang: 'es' | 'en';
  reducedMotion: boolean;
}

/** High-detail offline Star Citizen vector illustrations (ships, weapons, armor, gadgets). */
function renderSilhouettePaths(item: QuizVisualItem) {
  switch (item.id) {
    case 'carrack':
      return (
        <g>
          <polygon
            points="160,26 196,68 232,124 224,158 190,152 160,168 130,152 96,158 88,124 124,68"
            fill="#1e3a5f"
            stroke="#38bdf8"
            strokeWidth="3"
          />
          <polygon
            points="160,34 176,72 172,138 160,152 148,138 144,72"
            fill="#38bdf8"
            opacity="0.32"
          />
          <polygon
            points="96,122 52,138 60,152 102,144"
            fill="#0f172a"
            stroke="#7dd3fc"
            strokeWidth="2.5"
          />
          <polygon
            points="224,122 268,138 260,152 218,144"
            fill="#0f172a"
            stroke="#7dd3fc"
            strokeWidth="2.5"
          />
          <rect x="148" y="58" width="24" height="16" rx="4" fill="#facc15" opacity="0.9" />
          <circle cx="134" cy="162" r="8" fill="#38bdf8" />
          <circle cx="186" cy="162" r="8" fill="#38bdf8" />
        </g>
      );
    case 'gladius':
      return (
        <g>
          <polygon
            points="160,22 182,82 266,144 252,158 186,136 160,168 134,136 68,158 54,144 138,82"
            fill="#0c4a6e"
            stroke="#38bdf8"
            strokeWidth="3"
          />
          <polygon points="160,48 172,90 160,118 148,90" fill="#f59e0b" opacity="0.9" />
          <line x1="112" y1="108" x2="112" y2="152" stroke="#7dd3fc" strokeWidth="3" />
          <line x1="208" y1="108" x2="208" y2="152" stroke="#7dd3fc" strokeWidth="3" />
          <circle cx="160" cy="164" r="10" fill="#fbbf24" />
        </g>
      );
    case 'cutlass':
      return (
        <g>
          <polygon
            points="108,36 132,36 146,84 174,84 188,36 212,36 226,120 258,132 252,156 212,152 198,168 122,168 108,152 68,156 62,132 94,120"
            fill="#451a03"
            stroke="#f59e0b"
            strokeWidth="3"
          />
          <rect x="136" y="88" width="48" height="24" rx="5" fill="#fbbf24" opacity="0.88" />
          <circle cx="96" cy="158" r="11" fill="#f97316" />
          <circle cx="224" cy="158" r="11" fill="#f97316" />
        </g>
      );
    case 'constellation':
      return (
        <g>
          <polygon
            points="160,24 184,78 190,152 160,168 130,152 136,78"
            fill="#1e293b"
            stroke="#60a5fa"
            strokeWidth="3"
          />
          <rect
            x="76"
            y="96"
            width="54"
            height="16"
            rx="4"
            fill="#0f172a"
            stroke="#93c5fd"
            strokeWidth="2.5"
          />
          <rect
            x="190"
            y="96"
            width="54"
            height="16"
            rx="4"
            fill="#0f172a"
            stroke="#93c5fd"
            strokeWidth="2.5"
          />
          <rect x="64" y="82" width="16" height="66" rx="6" fill="#38bdf8" opacity="0.85" />
          <rect x="240" y="82" width="16" height="66" rx="6" fill="#38bdf8" opacity="0.85" />
          <polygon points="150,48 170,48 166,74 154,74" fill="#38bdf8" />
        </g>
      );
    case 'p4ar':
      return (
        <g>
          <path
            d="M46,96 L218,96 L232,106 L278,106 L278,118 L230,118 L216,130 L176,130 L166,162 L144,162 L148,130 L114,130 L96,158 L74,158 L88,128 L46,128 Z"
            fill="#3f1d2e"
            stroke="#fb7185"
            strokeWidth="3"
          />
          <rect
            x="122"
            y="76"
            width="54"
            height="18"
            rx="4"
            fill="#0f172a"
            stroke="#fda4af"
            strokeWidth="2.5"
          />
          <circle cx="149" cy="85" r="5" fill="#f43f5e" />
          <line x1="234" y1="112" x2="274" y2="112" stroke="#facc15" strokeWidth="3" />
        </g>
      );
    case 'railgun':
      return (
        <g>
          <rect
            x="44"
            y="80"
            width="234"
            height="22"
            rx="4"
            fill="#4c0519"
            stroke="#f43f5e"
            strokeWidth="3"
          />
          <rect
            x="62"
            y="114"
            width="216"
            height="20"
            rx="4"
            fill="#4c0519"
            stroke="#f43f5e"
            strokeWidth="3"
          />
          <line
            x1="88"
            y1="108"
            x2="274"
            y2="108"
            stroke="#38bdf8"
            strokeWidth="6"
            strokeDasharray="16 8"
          />
          <polygon
            points="84,134 114,134 102,164 72,164"
            fill="#1e293b"
            stroke="#fb7185"
            strokeWidth="2.5"
          />
          <circle cx="72" cy="108" r="14" fill="#fbbf24" />
        </g>
      );
    case 'karna':
      return (
        <g>
          <path
            d="M52,92 L242,84 L268,100 L268,122 L212,134 L168,134 L158,162 L134,162 L142,134 L82,138 L52,126 Z"
            fill="#500724"
            stroke="#ec4899"
            strokeWidth="3"
          />
          <rect x="116" y="98" width="84" height="14" rx="7" fill="#38bdf8" />
          <circle cx="248" cy="110" r="8" fill="#f472b6" />
        </g>
      );
    case 'adp_armor':
      return (
        <g>
          <path
            d="M126,34 L194,34 L212,62 L248,86 L236,144 L204,138 L194,168 L126,168 L116,138 L84,144 L72,86 L108,62 Z"
            fill="#2e1065"
            stroke="#a78bfa"
            strokeWidth="3"
          />
          <polygon points="134,54 186,54 176,78 144,78" fill="#38bdf8" />
          <rect
            x="134"
            y="96"
            width="52"
            height="44"
            rx="6"
            fill="#4c1d95"
            stroke="#ddd6fe"
            strokeWidth="2.5"
          />
          <circle cx="160" cy="116" r="9" fill="#facc15" />
        </g>
      );
    case 'novikov':
      return (
        <g>
          <circle cx="160" cy="64" r="32" fill="#3b0764" stroke="#c084fc" strokeWidth="3" />
          <ellipse cx="160" cy="64" rx="22" ry="14" fill="#fbbf24" />
          <path
            d="M104,96 L216,96 L232,164 L88,164 Z"
            fill="#4c1d95"
            stroke="#e9d5ff"
            strokeWidth="3"
          />
          <rect
            x="132"
            y="112"
            width="56"
            height="36"
            rx="8"
            fill="#0f172a"
            stroke="#38bdf8"
            strokeWidth="2.5"
          />
          <line x1="142" y1="130" x2="178" y2="130" stroke="#34d399" strokeWidth="4" />
        </g>
      );
    case 'morozov':
      return (
        <g>
          <path
            d="M106,68 C106,32 214,32 214,68 L222,126 L194,162 L126,162 L98,126 Z"
            fill="#1e1b4b"
            stroke="#818cf8"
            strokeWidth="3.5"
          />
          <polygon points="118,86 154,96 154,114 114,106" fill="#f43f5e" />
          <polygon points="202,86 166,96 166,114 206,106" fill="#f43f5e" />
          <rect x="136" y="132" width="48" height="14" rx="4" fill="#38bdf8" opacity="0.85" />
        </g>
      );
    case 'multitool':
      return (
        <g>
          <path
            d="M74,80 L214,68 L244,86 L244,116 L202,124 L150,124 L134,166 L96,166 L112,120 L74,116 Z"
            fill="#064e3b"
            stroke="#34d399"
            strokeWidth="3"
          />
          <rect x="218" y="88" width="44" height="22" rx="5" fill="#fbbf24" />
          <circle cx="152" cy="96" r="14" fill="#38bdf8" />
          <line
            x1="258"
            y1="99"
            x2="294"
            y2="99"
            stroke="#34d399"
            strokeWidth="5"
            strokeDasharray="8 6"
          />
        </g>
      );
    default:
      return (
        <g>
          <path
            d="M78,76 L216,76 L242,96 L242,118 L188,124 L154,124 L142,166 L106,166 L116,122 L78,118 Z"
            fill="#065f46"
            stroke="#10b981"
            strokeWidth="3"
          />
          <rect
            x="128"
            y="88"
            width="44"
            height="24"
            rx="6"
            fill="#0f172a"
            stroke="#6ee7b7"
            strokeWidth="2.5"
          />
          <path
            d="M148,93 L152,93 L152,107 L148,107 Z M143,98 L157,98 L157,102 L143,102 Z"
            fill="#34d399"
          />
          <circle cx="242" cy="106" r="9" fill="#38bdf8" />
        </g>
      );
  }
}

/**
 * Renders the visual mystery round image with either:
 * - `pixelated`: chunky canvas pixel-mosaic blocks that snap to HD on reveal, OR
 * - `distorted`: SVG turbulence quantum warp + chromatic split that de-scrambles on reveal.
 */
export function QuizVisualScanner({
  item,
  effect,
  revealed,
  lang,
  reducedMotion,
}: QuizVisualScannerProps) {
  const uid = useId().replace(/:/g, '');
  const filterId = `quiz-warp-${uid}`;
  const svgRef = useRef<SVGSVGElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  // For `pixelated` mode before reveal, render the crisp SVG onto a low-res offscreen
  // canvas and upscale with nearest-neighbor (`imageSmoothingEnabled = false`) for authentic pixel art blocks.
  useEffect(() => {
    if (effect !== 'pixelated' || revealed) return;
    const svg = svgRef.current;
    const canvas = canvasRef.current;
    if (!svg || !canvas || typeof window === 'undefined') return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const xml = new XMLSerializer().serializeToString(svg);
    const blob = new Blob([xml], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const img = new Image();
    img.onload = () => {
      const tinyW = 20;
      const tinyH = 12;
      const off = document.createElement('canvas');
      off.width = tinyW;
      off.height = tinyH;
      const octx = off.getContext('2d');
      if (octx) {
        octx.clearRect(0, 0, tinyW, tinyH);
        octx.drawImage(img, 0, 0, tinyW, tinyH);
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        ctx.imageSmoothingEnabled = false;
        ctx.drawImage(off, 0, 0, tinyW, tinyH, 0, 0, canvas.width, canvas.height);
      }
      URL.revokeObjectURL(url);
    };
    img.onerror = () => URL.revokeObjectURL(url);
    img.src = url;
  }, [effect, revealed, item.id]);

  const badgeText = revealed
    ? `${item.categoryLabel[lang]} · ${item.name[lang]}`
    : lang === 'en'
      ? effect === 'pixelated'
        ? 'VISUAL MYSTERY · PIXELATED SCAN'
        : 'VISUAL MYSTERY · QUANTUM DISTORTION'
      : effect === 'pixelated'
        ? 'RONDA VISUAL · IMAGEN PIXELADA'
        : 'RONDA VISUAL · DISTORSIÓN CUÁNTICA';

  const usePixelCanvas = effect === 'pixelated' && !revealed;
  const useDistortion = effect === 'distorted' && !revealed;

  return (
    <div
      className={`ov-quiz-visual-scanner is-effect-${effect}${revealed ? ' is-revealed' : ' is-scrambled'}${reducedMotion ? ' is-reduced-motion' : ''}`}
      data-visual-effect={effect}
      data-visual-revealed={revealed ? '1' : '0'}
      style={{ ['--qvis-accent' as string]: item.accentHex }}
    >
      <div className="ov-quiz-visual-head ov-num">
        <span className="ov-quiz-visual-badge">{badgeText}</span>
        <span className="ov-quiz-visual-status">
          {revealed
            ? lang === 'en'
              ? 'SIGNAL CLEAR · 100%'
              : 'SEÑAL NÍTIDA · 100%'
            : lang === 'en'
              ? 'ENCRYPTED TARGET'
              : 'OBJETIVO ENCRIPTADO'}
        </span>
      </div>

      <div className="ov-quiz-visual-viewport">
        <svg
          ref={svgRef}
          viewBox="0 0 320 190"
          className={`ov-quiz-visual-svg${usePixelCanvas ? ' is-hidden-under-canvas' : ''}`}
          role="img"
          aria-label={revealed ? item.name[lang] : badgeText}
        >
          <defs>
            <radialGradient id={`bg-${uid}`} cx="50%" cy="50%" r="65%">
              <stop offset="0%" stopColor={item.accentHex} stopOpacity="0.32" />
              <stop offset="100%" stopColor="#050b18" stopOpacity="0.96" />
            </radialGradient>
            <filter id={filterId} x="-15%" y="-15%" width="130%" height="130%">
              <feTurbulence
                type="turbulence"
                baseFrequency="0.045 0.085"
                numOctaves="2"
                seed="7"
                result="noise"
              />
              <feDisplacementMap
                in="SourceGraphic"
                in2="noise"
                scale="26"
                xChannelSelector="R"
                yChannelSelector="G"
              />
            </filter>
          </defs>

          <rect x="0" y="0" width="320" height="190" rx="10" fill={`url(#bg-${uid})`} />
          <g stroke="#38bdf8" strokeOpacity="0.14" strokeWidth="1">
            <line x1="0" y1="48" x2="320" y2="48" />
            <line x1="0" y1="95" x2="320" y2="95" />
            <line x1="0" y1="142" x2="320" y2="142" />
            <line x1="80" y1="0" x2="80" y2="190" />
            <line x1="160" y1="0" x2="160" y2="190" />
            <line x1="240" y1="0" x2="240" y2="190" />
          </g>

          <g filter={useDistortion ? `url(#${filterId})` : undefined}>
            {renderSilhouettePaths(item)}
          </g>
        </svg>

        {usePixelCanvas && (
          <canvas
            ref={canvasRef}
            width={320}
            height={190}
            className="ov-quiz-visual-canvas"
            aria-hidden
          />
        )}

        {!revealed && <div className="ov-quiz-visual-interference" aria-hidden />}
      </div>
    </div>
  );
}

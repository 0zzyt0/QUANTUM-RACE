import type { AlertKind } from '../protocol';

export interface AlertStarCitizenEmblemProps {
  kind: AlertKind;
  primaryHex: string;
  secondaryHex: string;
}

/**
 * Six bespoke animated Star Citizen holographic emblems (`SQP-056`),
 * one per Twitch EventSub alert kind (`follow`, `sub`, `resub`, `gift_sub`, `bits`, `raid`).
 */
export function AlertStarCitizenEmblem({
  kind,
  primaryHex,
  secondaryHex,
}: AlertStarCitizenEmblemProps) {
  return (
    <div className={`ov-sc-emblem is-kind-${kind}`} aria-hidden>
      <svg viewBox="0 0 88 88" className="ov-sc-emblem-svg">
        {/* Shared outer MobiGlas telemetry ring */}
        <circle
          cx="44"
          cy="44"
          r="39"
          fill="rgba(4, 10, 22, 0.72)"
          stroke={primaryHex}
          strokeOpacity="0.45"
          strokeWidth="1.5"
          strokeDasharray="10 5"
          className="ov-sc-ring-spin"
        />
        <circle
          cx="44"
          cy="44"
          r="32"
          fill="none"
          stroke={secondaryHex}
          strokeOpacity="0.32"
          strokeWidth="1"
          className="ov-sc-ring-counter"
        />

        {kind === 'follow' && (
          <g className="ov-sc-ship-glide">
            {/* Radar lock crosshair */}
            <path
              d="M44 10 V18 M44 70 V78 M10 44 H18 M70 44 H78"
              stroke={primaryHex}
              strokeWidth="1.8"
              strokeLinecap="round"
              opacity="0.7"
            />
            {/* Sleek UEE interceptor silhouette */}
            <polygon
              points="44,19 52,44 66,57 50,55 44,64 38,55 22,57 36,44"
              fill={primaryHex}
              fillOpacity="0.24"
              stroke={primaryHex}
              strokeWidth="2"
              strokeLinejoin="round"
            />
            <polygon points="44,27 48,46 44,54 40,46" fill={secondaryHex} />
            <circle cx="44" cy="65" r="3" fill="#e0f2fe" className="ov-sc-core-pulse" />
          </g>
        )}

        {kind === 'sub' && (
          <g className="ov-sc-emblem-float">
            {/* Ceremonial UEE Fleet Commission Wings */}
            <path
              d="M17 48 L35 34 L44 42 L53 34 L71 48 L56 54 L44 46 L32 54 Z"
              fill={primaryHex}
              fillOpacity="0.28"
              stroke={primaryHex}
              strokeWidth="2"
              strokeLinejoin="round"
            />
            <path
              d="M23 56 L38 48 L44 53 L50 48 L65 56 L44 66 Z"
              fill={secondaryHex}
              fillOpacity="0.34"
              stroke={secondaryHex}
              strokeWidth="1.6"
              strokeLinejoin="round"
            />
            {/* Star chevron crest */}
            <polygon
              points="44,20 47.5,28 56,28.5 49.5,34 51.5,42 44,37.5 36.5,42 38.5,34 32,28.5 40.5,28"
              fill={primaryHex}
              className="ov-sc-core-pulse"
            />
          </g>
        )}

        {kind === 'resub' && (
          <g className="ov-sc-emblem-float">
            {/* Veteran hexagonal shield & twin chevrons */}
            <polygon
              points="44,17 65,29 65,55 44,68 23,55 23,29"
              fill={primaryHex}
              fillOpacity="0.2"
              stroke={primaryHex}
              strokeWidth="2.2"
              strokeLinejoin="round"
            />
            <polyline
              points="31,42 44,31 57,42"
              fill="none"
              stroke={secondaryHex}
              strokeWidth="3"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <polyline
              points="31,52 44,41 57,52"
              fill="none"
              stroke={primaryHex}
              strokeWidth="3"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <circle cx="44" cy="24" r="2.8" fill={secondaryHex} className="ov-sc-core-pulse" />
          </g>
        )}

        {kind === 'gift_sub' && (
          <g className="ov-sc-ship-glide">
            {/* 3-ship warp squadron dropping in V-formation */}
            <line
              x1="44"
              y1="54"
              x2="44"
              y2="73"
              stroke={secondaryHex}
              strokeWidth="2.4"
              opacity="0.8"
            />
            <line
              x1="25"
              y1="60"
              x2="25"
              y2="74"
              stroke={primaryHex}
              strokeWidth="1.8"
              opacity="0.65"
            />
            <line
              x1="63"
              y1="60"
              x2="63"
              y2="74"
              stroke={primaryHex}
              strokeWidth="1.8"
              opacity="0.65"
            />
            {/* Lead ship */}
            <polygon
              points="44,18 52,44 44,40 36,44"
              fill={secondaryHex}
              stroke="#fffbeb"
              strokeWidth="1.2"
              strokeLinejoin="round"
            />
            {/* Left wingman */}
            <polygon
              points="25,36 32,57 25,53 18,57"
              fill={primaryHex}
              stroke="#f5f3ff"
              strokeWidth="1"
              strokeLinejoin="round"
            />
            {/* Right wingman */}
            <polygon
              points="63,36 70,57 63,53 56,57"
              fill={primaryHex}
              stroke="#f5f3ff"
              strokeWidth="1"
              strokeLinejoin="round"
            />
          </g>
        )}

        {kind === 'bits' && (
          <g className="ov-sc-emblem-float">
            {/* Faceted Quantanium / Quantum Energy Crystal */}
            <polygon
              points="44,15 62,38 44,72 26,38"
              fill={primaryHex}
              fillOpacity="0.3"
              stroke={primaryHex}
              strokeWidth="2.2"
              strokeLinejoin="round"
            />
            <polygon
              points="44,15 53,38 44,62 35,38"
              fill={secondaryHex}
              fillOpacity="0.48"
              className="ov-sc-core-pulse"
            />
            <line
              x1="26"
              y1="38"
              x2="62"
              y2="38"
              stroke="#fff"
              strokeOpacity="0.7"
              strokeWidth="1.4"
            />
            {/* Plasma arc sparks */}
            <polyline
              points="18,28 24,33 20,40"
              fill="none"
              stroke={secondaryHex}
              strokeWidth="1.8"
              strokeLinecap="round"
            />
            <polyline
              points="70,28 64,33 68,40"
              fill="none"
              stroke={secondaryHex}
              strokeWidth="1.8"
              strokeLinecap="round"
            />
          </g>
        )}

        {kind === 'raid' && (
          <g>
            {/* Swirling Jump-Point wormhole portal */}
            <circle
              cx="44"
              cy="44"
              r="22"
              fill={primaryHex}
              fillOpacity="0.18"
              stroke={secondaryHex}
              strokeWidth="2.4"
              strokeDasharray="16 6"
              className="ov-sc-ring-counter"
            />
            <circle
              cx="44"
              cy="44"
              r="11"
              fill={secondaryHex}
              fillOpacity="0.35"
              className="ov-sc-core-pulse"
            />
            {/* Incoming raid fleet arrows */}
            <g className="ov-sc-ship-glide">
              <polygon points="44,24 51,42 44,38 37,42" fill="#fffbeb" />
              <polygon points="27,44 33,57 27,54 21,57" fill={primaryHex} />
              <polygon points="61,44 67,57 61,54 55,57" fill={primaryHex} />
              <polygon points="44,45 50,59 44,56 38,59" fill={secondaryHex} />
            </g>
          </g>
        )}
      </svg>
    </div>
  );
}

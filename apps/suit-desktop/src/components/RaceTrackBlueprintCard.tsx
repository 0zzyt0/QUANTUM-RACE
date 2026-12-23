import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { Flag, Repeat, Route } from 'lucide-react';
import {
  buildRaceTrackBlueprint,
  resolveRaceTrackTheme,
  type RaceTrackId,
} from '@quantum-race/suit-renderers';
import { StatusBadge, type SuitLocale } from '@quantum-race/suit-ui';

export interface RaceTrackBlueprintCardProps {
  system: RaceTrackId;
  variant: number;
  laps?: number;
  locale: SuitLocale;
  compact?: boolean;
}

/**
 * Pure visual SVG blueprint card projecting any of the 50 canonical Quantum Race
 * circuits (25 open + 25 closed) from `packages/suit-renderers`.
 */
export function RaceTrackBlueprintCard({
  system,
  variant,
  laps = 3,
  locale,
  compact = false,
}: RaceTrackBlueprintCardProps) {
  const { t } = useTranslation();
  const width = compact ? 320 : 420;
  const height = compact ? 136 : 196;

  const theme = useMemo(() => resolveRaceTrackTheme(system), [system]);
  const bp = useMemo(
    () =>
      buildRaceTrackBlueprint(system, variant, {
        width,
        height,
        padding: compact ? 16 : 22,
      }),
    [system, variant, width, height, compact],
  );

  const effectiveLaps = bp.closed ? Math.max(1, Math.min(10, Math.floor(laps))) : 1;
  const totalKm = Math.round(bp.lengthKm * effectiveLaps * 100) / 100;

  return (
    <div
      className={`suit-race-blueprint${compact ? ' is-compact' : ''}`}
      style={{ ['--track-accent' as string]: theme.accentCss }}
    >
      <div className="suit-race-blueprint-head">
        <div className="suit-arcade-chips">
          <span className="suit-cmd-chip suit-num">{theme.sectorCode}</span>
          <span className="suit-title">{theme.name[locale]}</span>
          <span className="suit-hint">#{bp.variant + 1}</span>
        </div>
        <div className="suit-arcade-chips">
          <StatusBadge status={bp.closed ? 'online' : 'info'}>
            {bp.closed ? <Repeat size={11} aria-hidden /> : <Route size={11} aria-hidden />}{' '}
            {bp.closed
              ? t('race.catalog.closedLaps', { count: effectiveLaps })
              : t('race.catalog.openRoute')}
          </StatusBadge>
        </div>
      </div>

      <div className="suit-race-blueprint-canvas">
        <svg
          viewBox={`0 0 ${bp.width} ${bp.height}`}
          className="suit-race-blueprint-svg"
          role="img"
          aria-label={`${theme.name[locale]} · ${bp.variantName}`}
        >
          <defs>
            <pattern
              id={`bp-grid-${system}-${variant}-${compact ? 'c' : 'f'}`}
              width="20"
              height="20"
              patternUnits="userSpaceOnUse"
            >
              <path
                d="M 20 0 L 0 0 0 20"
                fill="none"
                stroke="rgba(148, 163, 184, 0.08)"
                strokeWidth="1"
              />
            </pattern>
          </defs>

          <rect
            x="0"
            y="0"
            width={bp.width}
            height={bp.height}
            fill={`url(#bp-grid-${system}-${variant}-${compact ? 'c' : 'f'})`}
          />

          {/* Nebulae soft halos */}
          {bp.nebulaPoints.map((pt, idx) => (
            <circle
              key={`neb-${idx}`}
              cx={pt.x}
              cy={pt.y}
              r={compact ? 11 : 14}
              fill="rgba(168, 85, 247, 0.16)"
              stroke="rgba(192, 132, 252, 0.35)"
              strokeWidth="1"
              strokeDasharray="2 2"
            />
          ))}

          {/* Outer track glow */}
          <path
            d={bp.pathD}
            fill="none"
            stroke={theme.accentCss}
            strokeOpacity="0.26"
            strokeWidth={compact ? 8 : 10}
            strokeLinecap="round"
            strokeLinejoin="round"
          />

          {/* Primary track deck */}
          <path
            d={bp.pathD}
            fill="none"
            stroke={theme.accentCss}
            strokeWidth={compact ? 2.6 : 3.2}
            strokeLinecap="round"
            strokeLinejoin="round"
          />

          {/* Narrow choke segments */}
          {bp.narrowSegments.map((seg, idx) => (
            <path
              key={`narrow-${idx}`}
              d={seg.pathD}
              fill="none"
              stroke="#f59e0b"
              strokeWidth={compact ? 3.2 : 4}
              strokeLinecap="round"
              strokeDasharray="4 3"
            />
          ))}

          {/* Boost pads */}
          {bp.boostPoints.map((pt, idx) => (
            <circle
              key={`boost-${idx}`}
              cx={pt.x}
              cy={pt.y}
              r={compact ? 2.4 : 3}
              fill="#22d3ee"
              stroke="#082f49"
              strokeWidth="1"
            />
          ))}

          {/* Space Worm craters */}
          {bp.wormPoints.map((pt, idx) => (
            <circle
              key={`worm-${idx}`}
              cx={pt.x}
              cy={pt.y}
              r={compact ? 3 : 3.8}
              fill="#f43f5e"
              stroke="#0f172a"
              strokeWidth="1"
            />
          ))}

          {/* Start marker (or Start/Finish gate for closed circuits) */}
          <circle
            cx={bp.startPoint.x}
            cy={bp.startPoint.y}
            r={compact ? 5 : 6}
            fill="#10b981"
            stroke="#022c22"
            strokeWidth="1.6"
          />

          {/* Separate Finish marker for open routes */}
          {!bp.closed && (
            <circle
              cx={bp.finishPoint.x}
              cy={bp.finishPoint.y}
              r={compact ? 5 : 6}
              fill="#f59e0b"
              stroke="#451a03"
              strokeWidth="1.6"
            />
          )}
        </svg>
      </div>

      <div className="suit-race-blueprint-meta">
        <span className="suit-hint">{bp.variantName}</span>
        <div className="suit-arcade-chips suit-num">
          <span className="suit-cmd-chip">
            <Flag size={11} aria-hidden /> {totalKm.toFixed(2)} km
          </span>
          <span className="suit-hint">
            {t('race.catalog.hazardSummary', {
              worms: bp.counts.worms,
              nebulae: bp.counts.nebulae,
              chokes: bp.counts.narrowZones,
              crates: bp.counts.crates,
            })}
          </span>
        </div>
      </div>
    </div>
  );
}

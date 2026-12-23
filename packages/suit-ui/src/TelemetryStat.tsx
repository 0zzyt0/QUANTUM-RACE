import type { ComponentType } from 'react';
import { formatTelemetryNumber, type SuitLocale, type SuitTone } from './telemetry';

export interface TelemetryStatProps {
  label: string;
  value: number | null;
  locale?: SuitLocale;
  unit?: string;
  sublabel?: string;
  tone?: SuitTone;
  icon?: ComponentType<{ size?: number; 'aria-hidden'?: boolean }>;
}

/** High-contrast numeric telemetry readout card with tabular numbers. */
export function TelemetryStat({
  label,
  value,
  locale = 'es',
  unit,
  sublabel,
  tone = 'cyan',
  icon: Icon,
}: TelemetryStatProps) {
  const formatted = formatTelemetryNumber(value, locale);
  return (
    <div className={`suit-stat-card suit-tone-${tone}`}>
      <div className="suit-stat-head">
        <p className="suit-stat-label">{label}</p>
        {Icon && <Icon size={16} aria-hidden />}
      </div>
      <p className="suit-num suit-stat-value">
        {formatted}
        {unit && value !== null ? ` ${unit}` : ''}
      </p>
      {sublabel && <p className="suit-stat-sub">{sublabel}</p>}
    </div>
  );
}

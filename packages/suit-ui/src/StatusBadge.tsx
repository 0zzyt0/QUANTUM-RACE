import type { ReactNode } from 'react';
import type { SuitStatusKind } from './telemetry';

export interface StatusLedProps {
  status: Exclude<SuitStatusKind, 'info'>;
  pulse?: boolean;
}

export function StatusLed({ status, pulse = false }: StatusLedProps) {
  return (
    <span className={`suit-led suit-led-${status}${pulse ? ' suit-led-pulse' : ''}`} aria-hidden />
  );
}

export interface StatusBadgeProps {
  status: SuitStatusKind;
  children: ReactNode;
  showLed?: boolean;
  pulse?: boolean;
  className?: string;
}

export function StatusBadge({
  status,
  children,
  showLed = false,
  pulse = false,
  className = '',
}: StatusBadgeProps) {
  return (
    <span className={`suit-badge suit-badge-${status} ${className}`.trim()}>
      {showLed && status !== 'info' && <StatusLed status={status} pulse={pulse} />}
      {children}
    </span>
  );
}

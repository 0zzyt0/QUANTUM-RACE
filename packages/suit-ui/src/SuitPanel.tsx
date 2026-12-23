import type { ReactNode } from 'react';
import type { SuitTone } from './telemetry';

export interface SuitPanelProps {
  title: string;
  /** Optional short MFD subsystem tag, e.g. "SYS-01" or "ECON". */
  code?: string;
  tone?: SuitTone;
  compact?: boolean;
  actions?: ReactNode;
  className?: string;
  children: ReactNode;
}

/** Chamfered onboard-computer MFD panel frame. */
export function SuitPanel({
  title,
  code,
  tone = 'cyan',
  compact = false,
  actions,
  className = '',
  children,
}: SuitPanelProps) {
  const classes = [
    'suit-panel',
    `suit-tone-${tone}`,
    compact ? 'suit-panel-compact' : '',
    className,
  ]
    .filter(Boolean)
    .join(' ');

  return (
    <section className={classes}>
      <header className="suit-panel-head">
        <div className="suit-panel-head-left">
          {code && (
            <span className="suit-panel-code" aria-hidden>
              {code}
            </span>
          )}
          <h2 className="suit-title suit-panel-title">{title}</h2>
        </div>
        {actions && <div className="suit-panel-actions">{actions}</div>}
      </header>
      {children}
    </section>
  );
}

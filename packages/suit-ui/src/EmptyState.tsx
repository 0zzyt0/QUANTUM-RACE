import type { ComponentType, ReactNode } from 'react';

export interface EmptyStateProps {
  title: string;
  description?: string;
  meta?: ReactNode;
  icon?: ComponentType<{ size?: number; 'aria-hidden'?: boolean }>;
}

/** Standby / empty state readout for inactive modules and empty datasets. */
export function EmptyState({ title, description, meta, icon: Icon }: EmptyStateProps) {
  return (
    <div className="suit-standby">
      {Icon && (
        <span className="suit-standby-icon" aria-hidden>
          <Icon size={18} aria-hidden />
        </span>
      )}
      <div>
        <p className="suit-standby-title">{title}</p>
        {description && <p className="suit-standby-desc">{description}</p>}
        {meta && <p className="suit-num suit-standby-meta">{meta}</p>}
      </div>
    </div>
  );
}

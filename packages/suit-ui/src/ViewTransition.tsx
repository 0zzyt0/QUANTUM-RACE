import type { ReactNode } from 'react';

export interface ViewTransitionProps {
  viewKey: string;
  children: ReactNode;
  className?: string;
}

/** Lightweight keyed route transition wrapper (respects prefers-reduced-motion). */
export function ViewTransition({ viewKey, children, className = '' }: ViewTransitionProps) {
  return (
    <div key={viewKey} className={`suit-view-transition ${className}`.trim()}>
      {children}
    </div>
  );
}

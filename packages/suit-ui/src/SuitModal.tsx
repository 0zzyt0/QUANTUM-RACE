import { useEffect, type ReactNode } from 'react';
import { SuitPanel } from './SuitPanel';
import type { SuitTone } from './telemetry';

export interface SuitModalProps {
  open: boolean;
  title: string;
  code?: string;
  tone?: SuitTone;
  onClose: () => void;
  footer?: ReactNode;
  children: ReactNode;
}

/** Accessible onboard-computer dialog shell with Escape-key dismissal. */
export function SuitModal({
  open,
  title,
  code,
  tone = 'cyan',
  onClose,
  footer,
  children,
}: SuitModalProps) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="suit-modal-backdrop"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="suit-modal" role="dialog" aria-modal="true" aria-label={title}>
        <SuitPanel title={title} code={code} tone={tone}>
          {children}
          {footer && <div className="suit-modal-footer">{footer}</div>}
        </SuitPanel>
      </div>
    </div>
  );
}

import { CheckCircle2, AlertTriangle, X } from 'lucide-react';
import { useUi } from '../lib/store';

export function Toasts() {
  const { toasts, dismiss } = useUi();
  return (
    <div
      className="fixed bottom-6 right-6 z-50 flex w-[360px] flex-col gap-2"
      role="status"
      aria-live="polite"
    >
      {toasts.map((t) => (
        <div
          key={t.id}
          className={`qr-panel flex items-start gap-3 px-4 py-3 text-[13px] ${t.kind === 'error' ? 'border-crit/50' : 'border-ok/40'}`}
        >
          {t.kind === 'ok' ? (
            <CheckCircle2 size={18} className="shrink-0 text-ok" />
          ) : (
            <AlertTriangle size={18} className="shrink-0 text-crit" />
          )}
          <span className="flex-1">{t.text}</span>
          <button
            type="button"
            onClick={() => dismiss(t.id)}
            className="text-ink-faint hover:text-ink"
            aria-label="close"
          >
            <X size={16} />
          </button>
        </div>
      ))}
    </div>
  );
}

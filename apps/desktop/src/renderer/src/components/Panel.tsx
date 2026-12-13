import type { ReactNode } from 'react';

export function Panel({
  title,
  subtitle,
  action,
  children,
  className = '',
}: {
  title?: ReactNode;
  subtitle?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={`qr-panel p-5 ${className}`}>
      {(title || action) && (
        <header className="mb-4 flex items-start gap-3">
          <div className="min-w-0">
            {title && <h2 className="qr-title text-[12px] font-medium text-cyan">{title}</h2>}
            {subtitle && <p className="mt-1 text-[12px] text-ink-faint">{subtitle}</p>}
          </div>
          {action && <div className="ml-auto shrink-0">{action}</div>}
        </header>
      )}
      {children}
    </section>
  );
}

export function Stat({
  label,
  value,
  hint,
  accent = 'cyan',
}: {
  label: string;
  value: ReactNode;
  hint?: ReactNode;
  accent?: 'cyan' | 'violet' | 'ok' | 'warn';
}) {
  const color = { cyan: 'text-cyan', violet: 'text-violet', ok: 'text-ok', warn: 'text-warn' }[
    accent
  ];
  return (
    <div className="qr-panel px-5 py-4">
      <div className="text-[11px] font-medium uppercase tracking-[0.14em] text-ink-dim">
        {label}
      </div>
      <div className={`qr-num mt-2 text-[28px] font-semibold leading-none ${color}`}>{value}</div>
      {hint && <div className="mt-2 text-[12px] text-ink-faint">{hint}</div>}
    </div>
  );
}

export function Empty({ children }: { children: ReactNode }) {
  return <p className="py-6 text-center text-[13px] text-ink-faint">{children}</p>;
}

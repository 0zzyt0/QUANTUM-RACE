import type { ReactNode } from 'react';

export function Panel({
  title,
  children,
  className = '',
}: {
  title: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <section className={`suit-panel ${className}`}>
      <h2 className="qr-title suit-panel-title">{title}</h2>
      {children}
    </section>
  );
}

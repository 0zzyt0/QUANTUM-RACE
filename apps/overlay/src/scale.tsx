import { useEffect, useState, type ReactNode } from 'react';
import type { HudLayout } from '@quantum-race/ui';

/** Reference size the HUD is designed for; it is scaled up to the OBS source size. */
const REF = 620;

export function useViewport() {
  const [size, setSize] = useState({ w: window.innerWidth, h: window.innerHeight });
  useEffect(() => {
    const on = () => setSize({ w: window.innerWidth, h: window.innerHeight });
    window.addEventListener('resize', on);
    return () => window.removeEventListener('resize', on);
  }, []);
  return size;
}

export function resolveLayout(layout: HudLayout | 'auto', w: number, h: number): HudLayout {
  return layout === 'auto' ? (h > w ? 'portrait' : 'landscape') : layout;
}

/** Scales its children so a HUD reads the same at 1080p, 1440p, 4K or 1080×1920. */
export function Scaled({
  layout,
  extra,
  children,
}: {
  layout: HudLayout;
  extra: number;
  children: ReactNode;
}) {
  const { w, h } = useViewport();
  const scale = ((layout === 'portrait' ? w : h) / REF) * extra;
  return (
    <div
      className="absolute left-0 top-0 origin-top-left"
      style={{ width: w / scale, height: h / scale, transform: `scale(${scale})` }}
    >
      {children}
    </div>
  );
}

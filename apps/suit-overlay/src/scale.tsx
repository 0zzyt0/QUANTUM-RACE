import { useEffect, useState, type ReactNode } from 'react';
import type { OverlayLayout } from './params';

export interface OverlayFrameProps {
  layout: OverlayLayout;
  transparent: boolean;
  reducedMotion: boolean;
  children: ReactNode;
}

/** Responsive 16:9 / 9:16 OBS viewport container scaling consistently from 1080p to 4K & vertical. */
export function OverlayFrame({ layout, transparent, reducedMotion, children }: OverlayFrameProps) {
  const [dims, setDims] = useState(() =>
    typeof window === 'undefined'
      ? { w: 1920, h: 1080 }
      : { w: window.innerWidth, h: window.innerHeight },
  );

  useEffect(() => {
    const onResize = () => setDims({ w: window.innerWidth, h: window.innerHeight });
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const resolvedLayout = layout === 'auto' ? (dims.h > dims.w ? 'portrait' : 'landscape') : layout;
  const baseWidth = resolvedLayout === 'portrait' ? 1080 : 1920;
  const scaleFactor = Math.max(0.55, Math.min(2.2, dims.w / baseWidth));

  return (
    <div
      className={`ov-root${transparent ? ' is-transparent' : ''}${reducedMotion ? ' is-reduced' : ''}`}
      data-layout={resolvedLayout}
      style={{ ['--ov-scale' as string]: scaleFactor.toFixed(3) }}
    >
      {children}
    </div>
  );
}

import { useEffect, useRef, useState } from 'react';
import { Application, Container, Graphics } from 'pixi.js';
import { FpsWatchdog } from '../fps-watchdog';
import type { OverlayQuality } from '../params';
import { configureSuitPixiDefaults, createCosmeticRng } from './csp-safe';

export interface PixelSceneViewProps {
  seed?: number;
  transparent?: boolean;
  quality?: OverlayQuality | 'auto';
  targetFps?: number;
  scale?: number;
  reducedMotion?: boolean;
  accentHex?: number;
  className?: string;
}

interface StarParticle {
  gfx: Graphics;
  speed: number;
  baseAlpha: number;
  twinklePhase: number;
}

const STAR_BUDGET: Record<OverlayQuality, number> = {
  high: 160,
  medium: 96,
  low: 48,
};

/**
 * Reusable PixiJS v8 WebGL/Canvas 2.5D pixel-art backdrop stage.
 * Follows v8 async init, Container layering (`isRenderGroup: true`),
 * nearest-neighbor pixel rounding, FPS watchdog step-down, and full GPU destroy().
 */
export function PixelSceneView({
  seed = 20261214,
  transparent = false,
  quality = 'auto',
  targetFps = 60,
  scale = 1,
  reducedMotion = false,
  accentHex = 0x00e0ff,
  className = '',
}: PixelSceneViewProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const [activeQuality, setActiveQuality] = useState<OverlayQuality>(
    quality === 'auto' ? 'high' : quality,
  );
  const [fallback, setFallback] = useState(false);

  useEffect(() => {
    setActiveQuality(quality === 'auto' ? 'high' : quality);
  }, [quality]);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    configureSuitPixiDefaults();

    let cancelled = false;
    let initialized = false;
    const app = new Application();
    const watchdog =
      quality === 'auto' ? new FpsWatchdog({ targetFps, initialQuality: activeQuality }) : null;

    const boot = async () => {
      try {
        const dpr = Math.min(2, (window.devicePixelRatio || 1) * scale);
        await app.init({
          resizeTo: host,
          backgroundColor: 0x040912,
          backgroundAlpha: transparent ? 0 : 1,
          antialias: false,
          roundPixels: true,
          resolution: dpr,
          autoDensity: true,
          preference: 'webgl',
        });
        initialized = true;

        if (cancelled) {
          app.destroy({ removeView: true }, { children: true, texture: true, textureSource: true });
          return;
        }

        host.innerHTML = '';
        host.appendChild(app.canvas);

        // Layered scene graph per PixiJS v8 best practices
        const backdropLayer = new Container({ isRenderGroup: true });
        const worldLayer = new Container();
        const fxLayer = new Container();
        const hudLayer = new Container();
        app.stage.addChild(backdropLayer, worldLayer, fxLayer, hudLayer);

        // Static subtle horizon grid inside render-grouped backdrop
        const grid = new Graphics();
        const w = Math.max(320, app.screen.width);
        const h = Math.max(180, app.screen.height);
        if (!transparent) {
          for (let x = 0; x < w; x += 64) {
            grid.moveTo(x, 0).lineTo(x, h);
          }
          for (let y = 0; y < h; y += 64) {
            grid.moveTo(0, y).lineTo(w, y);
          }
          grid.stroke({ width: 1, color: accentHex, alpha: 0.05 });
          backdropLayer.addChild(grid);
        }

        // Deterministic pixel-art multi-depth starfield (zero Math.random)
        const rng = createCosmeticRng(seed);
        const count = STAR_BUDGET[activeQuality];
        const stars: StarParticle[] = [];

        for (let i = 0; i < count; i++) {
          const depth = rng();
          const size = depth > 0.85 ? 3 : depth > 0.45 ? 2 : 1;
          const color = depth > 0.88 ? accentHex : depth > 0.65 ? 0xdbeeff : 0x7ea4c8;
          const baseAlpha = 0.28 + depth * 0.62;
          const gfx = new Graphics().rect(0, 0, size, size).fill({ color, alpha: 1 });
          gfx.position.set(Math.floor(rng() * w), Math.floor(rng() * h));
          gfx.alpha = baseAlpha;
          worldLayer.addChild(gfx);
          stars.push({
            gfx,
            speed: 14 + depth * 96,
            baseAlpha,
            twinklePhase: rng() * Math.PI * 2,
          });
        }

        let elapsed = 0;
        app.ticker.add((ticker) => {
          const dtSec = ticker.deltaMS / 1000;
          elapsed += dtSec;

          if (watchdog) {
            const nextQ = watchdog.sample(ticker.deltaMS);
            if (nextQ) setActiveQuality(nextQ);
          }

          if (reducedMotion) return;

          const sw = app.screen.width || w;
          const sh = app.screen.height || h;
          for (const star of stars) {
            let nx = star.gfx.x - star.speed * dtSec;
            if (nx < -4) {
              nx = sw + 2;
              star.gfx.y = Math.floor((star.gfx.y + 73) % sh);
            }
            star.gfx.x = nx;
            star.gfx.alpha =
              star.baseAlpha * (0.78 + 0.22 * Math.sin(elapsed * 2.6 + star.twinklePhase));
          }
        });
      } catch {
        if (!cancelled) setFallback(true);
      }
    };

    void boot();

    return () => {
      cancelled = true;
      if (initialized) {
        app.destroy({ removeView: true }, { children: true, texture: true, textureSource: true });
      }
    };
  }, [accentHex, activeQuality, quality, reducedMotion, scale, seed, targetFps, transparent]);

  if (fallback) {
    return <div className={`suit-pixi-fallback ${className}`.trim()} aria-hidden />;
  }

  return (
    <div
      ref={hostRef}
      className={`suit-pixi-host ${className}`.trim()}
      data-quality={activeQuality}
      aria-hidden
    />
  );
}

import { useEffect, useRef, useState } from 'react';
import { Application, Container, Graphics, Sprite, Text, Texture } from 'pixi.js';
import {
  SUIT_SHIPS,
  computeRaceCamera,
  getSuitShip,
  getTrackMetrics,
  interpolatePilotProgress,
  projectPilotToTrack,
  resolveRaceTrackTheme,
  shipSpriteToRgba,
  type SanitizedRacePayload,
  type SuitShipId,
} from '@quantum-race/suit-renderers';
import { FpsWatchdog } from '../fps-watchdog';
import type { OverlayQuality } from '../params';
import { configureSuitPixiDefaults, createCosmeticRng, rgbaToPixiTexture } from './csp-safe';

export interface QuantumRaceStageProps {
  payload: SanitizedRacePayload;
  transparent?: boolean;
  quality?: OverlayQuality | 'auto';
  targetFps?: number;
  scale?: number;
  reducedMotion?: boolean;
  className?: string;
}

interface StarParticle {
  gfx: Graphics;
  depth: number;
  baseAlpha: number;
  twinklePhase: number;
}

interface TrailParticle {
  gfx: Graphics;
  vx: number;
  vy: number;
  life: number;
  maxLife: number;
}

interface PilotNode {
  container: Container;
  halo: Graphics;
  sprite: Sprite;
  label: Text;
  shipId: SuitShipId;
  turbo: boolean;
}

const STAR_BUDGET: Record<OverlayQuality, number> = {
  high: 160,
  medium: 96,
  low: 48,
};

const TRAIL_POOL_SIZE: Record<OverlayQuality, number> = {
  high: 90,
  medium: 48,
  low: 0,
};

function hexToInt(hex: string, fallback: number): number {
  const cleaned = hex.replace(/^#/, '');
  const parsed = Number.parseInt(cleaned, 16);
  return Number.isFinite(parsed) ? parsed : fallback;
}

/**
 * PixiJS v8 WebGL 2.5D pixel-art renderer for Quantum Race.
 *
 * Strictly read-only: interpolates visually toward authoritative Rust progress
 * snapshots, bakes all 10 SUIT ship sprites (idle + `!turbo`) via nearest-neighbor
 * BufferImageSource textures, enforces FpsWatchdog step-down, and releases all
 * GPU textures on unmount.
 */
export function QuantumRaceStage({
  payload,
  transparent = false,
  quality = 'auto',
  targetFps = 60,
  scale = 1,
  reducedMotion = false,
  className = '',
}: QuantumRaceStageProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const payloadRef = useRef<SanitizedRacePayload>(payload);
  payloadRef.current = payload;

  const [activeQuality, setActiveQuality] = useState<OverlayQuality>(
    quality === 'auto' ? 'high' : quality,
  );
  const [fallback, setFallback] = useState(false);

  useEffect(() => {
    setActiveQuality(quality === 'auto' ? 'high' : quality);
  }, [quality]);

  const seed = payload.cosmeticSeed ?? 20261214;
  const trackId = payload.trackId;

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    configureSuitPixiDefaults();
    const theme = resolveRaceTrackTheme(trackId);

    let cancelled = false;
    let initialized = false;
    const app = new Application();
    const shipTextures = new Map<string, Texture>();
    const watchdog =
      quality === 'auto' ? new FpsWatchdog({ targetFps, initialQuality: activeQuality }) : null;

    const boot = async () => {
      try {
        const dpr = Math.min(2, (window.devicePixelRatio || 1) * scale);
        await app.init({
          resizeTo: host,
          backgroundColor: theme.bgHex,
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

        // Bake all 10 SUIT ship sprites (idle & !turbo) into crisp nearest-neighbor GPU textures.
        for (const ship of SUIT_SHIPS) {
          shipTextures.set(
            `${ship.id}:0`,
            rgbaToPixiTexture(shipSpriteToRgba(ship.id, { turbo: false })),
          );
          shipTextures.set(
            `${ship.id}:1`,
            rgbaToPixiTexture(shipSpriteToRgba(ship.id, { turbo: true })),
          );
        }

        const backdropLayer = new Container({ isRenderGroup: true });
        const starLayer = new Container();
        const trackLayer = new Container();
        const trailLayer = new Container();
        const fleetLayer = new Container();
        fleetLayer.sortableChildren = true;
        app.stage.addChild(backdropLayer, starLayer, trackLayer, trailLayer, fleetLayer);

        const initW = Math.max(320, app.screen.width);
        const initH = Math.max(180, app.screen.height);

        if (!transparent) {
          const backdrop = new Graphics();
          backdrop
            .rect(0, Math.round(initH * 0.14), initW, Math.round(initH * 0.72))
            .fill({ color: theme.corridorHex, alpha: 0.48 });
          backdrop
            .moveTo(0, Math.round(initH * 0.14))
            .lineTo(initW, Math.round(initH * 0.14))
            .stroke({ width: 1, color: theme.borderTopHex, alpha: 0.28 });
          backdrop
            .moveTo(0, Math.round(initH * 0.86))
            .lineTo(initW, Math.round(initH * 0.86))
            .stroke({ width: 1, color: theme.borderBottomHex, alpha: 0.28 });
          backdropLayer.addChild(backdrop);
        }

        // Deterministic multi-depth parallax starfield (zero Math.random).
        const rng = createCosmeticRng(seed);
        const stars: StarParticle[] = [];
        for (let i = 0; i < STAR_BUDGET[activeQuality]; i++) {
          const depth = rng();
          const size = depth > 0.86 ? 3 : depth > 0.48 ? 2 : 1;
          const color = depth > 0.9 ? theme.starAccentHex : depth > 0.7 ? 0xdbeeff : 0x7ea4c8;
          const baseAlpha = 0.24 + depth * 0.64;
          const gfx = new Graphics().rect(0, 0, size, size).fill({ color, alpha: 1 });
          gfx.position.set(Math.floor(rng() * initW), Math.floor(rng() * initH));
          gfx.alpha = baseAlpha;
          starLayer.addChild(gfx);
          stars.push({ gfx, depth, baseAlpha, twinklePhase: rng() * Math.PI * 2 });
        }

        // Pre-allocated trail particle pool (zero per-frame GC churn).
        const trailPool: TrailParticle[] = [];
        let trailCursor = 0;
        const poolCount = reducedMotion ? 0 : TRAIL_POOL_SIZE[activeQuality];
        for (let i = 0; i < poolCount; i++) {
          const gfx = new Graphics().rect(0, 0, 5, 2).fill({ color: 0x00e0ff, alpha: 1 });
          gfx.visible = false;
          trailLayer.addChild(gfx);
          trailPool.push({ gfx, vx: 0, vy: 0, life: 0, maxLife: 0.25 });
        }

        const trackGfx = new Graphics();
        trackLayer.addChild(trackGfx);

        const pilotNodes = new Map<string, PilotNode>();
        const visualProgress = new Map<string, number>();

        let cameraX = 0;
        let elapsedSec = 0;
        let emitClock = 0;

        const spawnTrail = (x: number, y: number, color: number, turbo: boolean) => {
          if (trailPool.length === 0) return;
          const p = trailPool[trailCursor];
          trailCursor = (trailCursor + 1) % trailPool.length;
          if (!p) return;
          p.gfx.tint = color;
          p.gfx.position.set(Math.round(x), Math.round(y));
          p.gfx.scale.set(turbo ? 2.4 : 1.1, turbo ? 1.5 : 1);
          p.gfx.alpha = turbo ? 0.92 : 0.55;
          p.gfx.visible = true;
          p.vx = -(turbo ? 260 : 120);
          p.vy = (rng() - 0.5) * (turbo ? 26 : 12);
          p.maxLife = turbo ? 0.34 : 0.22;
          p.life = p.maxLife;
        };

        const ensurePilotNode = (
          id: string,
          displayName: string,
          shipId: SuitShipId,
          turbo: boolean,
        ): PilotNode => {
          const existing = pilotNodes.get(id);
          if (existing) {
            if (existing.shipId !== shipId || existing.turbo !== turbo) {
              const tex = shipTextures.get(`${shipId}:${turbo ? 1 : 0}`);
              if (tex) existing.sprite.texture = tex;
              existing.shipId = shipId;
              existing.turbo = turbo;
            }
            if (existing.label.text !== displayName) {
              existing.label.text = displayName;
            }
            return existing;
          }

          const container = new Container();
          const ship = getSuitShip(shipId);
          const halo = new Graphics()
            .circle(0, 0, 18)
            .fill({ color: hexToInt(ship.palette.engine, 0x00e0ff), alpha: 0.22 });
          halo.position.set(-14, 0);

          const tex = shipTextures.get(`${shipId}:${turbo ? 1 : 0}`) ?? Texture.EMPTY;
          const sprite = new Sprite(tex);
          sprite.anchor.set(0.5);
          sprite.roundPixels = true;

          const label = new Text({
            text: displayName,
            style: {
              fontFamily: 'JetBrains Mono, Consolas, monospace',
              fontSize: 11,
              fontWeight: '600',
              fill: 0xeaf5ff,
              stroke: { color: 0x040912, width: 3 },
            },
          });
          label.anchor.set(0.5, 1);
          label.position.set(0, -18);

          container.addChild(halo, sprite, label);
          fleetLayer.addChild(container);

          const node: PilotNode = { container, halo, sprite, label, shipId, turbo };
          pilotNodes.set(id, node);
          return node;
        };

        app.ticker.add((ticker) => {
          const dtSec = Math.min(0.1, ticker.deltaMS / 1000);
          elapsedSec += dtSec;

          if (watchdog) {
            const nextQ = watchdog.sample(ticker.deltaMS);
            if (nextQ) setActiveQuality(nextQ);
          }

          const current = payloadRef.current;
          const sw = Math.max(320, app.screen.width || initW);
          const sh = Math.max(180, app.screen.height || initH);
          const metrics = getTrackMetrics(current.trackLength, sw);

          // Interpolate each pilot smoothly toward authoritative Rust progress.
          const activeIds = new Set<string>();
          const smoothedPilots = current.pilots.map((pilot) => {
            activeIds.add(pilot.id);
            const prev = visualProgress.get(pilot.id) ?? pilot.progress;
            const next = interpolatePilotProgress(prev, pilot.progress, dtSec, reducedMotion);
            visualProgress.set(pilot.id, next);
            return { ...pilot, progress: next };
          });

          // Remove stale pilot nodes cleanly if roster changed.
          for (const [id, node] of pilotNodes.entries()) {
            if (!activeIds.has(id)) {
              fleetLayer.removeChild(node.container);
              node.container.destroy({ children: true });
              pilotNodes.delete(id);
              visualProgress.delete(id);
            }
          }

          const prevCam = cameraX;
          cameraX = computeRaceCamera({
            pilots: smoothedPilots,
            trackLength: current.trackLength,
            viewportWidth: sw,
            prevCameraX: prevCam,
            dtSec,
            reducedMotion,
          });
          const camDelta = cameraX - prevCam;

          // Update parallax starfield
          if (!reducedMotion) {
            const idleDrift = current.phase === 'running' ? 45 : 14;
            for (const star of stars) {
              const speedFactor = 0.25 + star.depth * 0.75;
              let nx = star.gfx.x - (camDelta * speedFactor + idleDrift * speedFactor * dtSec);
              if (nx < -4) {
                nx = sw + 2;
                star.gfx.y = Math.floor((star.gfx.y + 67) % sh);
              } else if (nx > sw + 4) {
                nx = -2;
              }
              star.gfx.x = nx;
              star.gfx.alpha =
                star.baseAlpha * (0.76 + 0.24 * Math.sin(elapsedSec * 2.8 + star.twinklePhase));
            }
          }

          // Redraw 2.5D track corridor, sector markers, start grid and finish gate.
          trackGfx.clear();
          const laneCount = Math.max(4, smoothedPilots.length);
          const corridorTop = Math.round(sh * 0.2);
          const corridorBottom = Math.round(sh * 0.8);
          const corridorSpan = Math.max(40, corridorBottom - corridorTop);

          for (let i = 0; i < laneCount; i++) {
            const t = laneCount > 1 ? i / (laneCount - 1) : 0.5;
            const ly = Math.round(corridorTop + t * corridorSpan);
            trackGfx
              .moveTo(0, ly)
              .lineTo(sw, ly)
              .stroke({ width: 1, color: theme.laneHex, alpha: 0.07 + t * 0.06 });
          }

          // Sector distance lines (25%, 50%, 75%)
          for (const pct of [0.25, 0.5, 0.75]) {
            const sx = Math.round(metrics.startX + pct * metrics.trackPx - cameraX);
            if (sx >= -10 && sx <= sw + 10) {
              trackGfx
                .moveTo(sx, corridorTop - 14)
                .lineTo(sx, corridorBottom + 14)
                .stroke({ width: 1, color: theme.sectorHex, alpha: 0.35 });
            }
          }

          // Start gate
          const startScreenX = Math.round(metrics.startX - cameraX);
          if (startScreenX >= -20 && startScreenX <= sw + 20) {
            trackGfx
              .rect(startScreenX - 3, corridorTop - 16, 6, corridorSpan + 32)
              .fill({ color: theme.borderTopHex, alpha: 0.25 });
            trackGfx
              .moveTo(startScreenX, corridorTop - 18)
              .lineTo(startScreenX, corridorBottom + 18)
              .stroke({ width: 2, color: theme.borderTopHex, alpha: 0.85 });
          }

          // Quantum finish gate (checkered laser bar)
          const finishScreenX = Math.round(metrics.finishX - cameraX);
          if (finishScreenX >= -30 && finishScreenX <= sw + 30) {
            const pulse = reducedMotion ? 0.8 : 0.65 + 0.35 * Math.sin(elapsedSec * 7);
            trackGfx
              .rect(finishScreenX - 8, corridorTop - 22, 16, corridorSpan + 44)
              .fill({ color: theme.finishGlowHex, alpha: 0.16 * pulse });
            const checkerStep = 12;
            for (
              let y = corridorTop - 18, idx = 0;
              y < corridorBottom + 18;
              y += checkerStep, idx++
            ) {
              const color = idx % 2 === 0 ? 0xeaf5ff : 0xffb020;
              trackGfx
                .rect(finishScreenX - 3, y, 6, Math.min(checkerStep, corridorBottom + 18 - y))
                .fill({ color, alpha: 0.9 });
            }
          }

          // Position ships and spawn thruster / !turbo trails
          emitClock += dtSec;
          const shouldEmit = !reducedMotion && emitClock >= 0.045;
          if (shouldEmit) emitClock = 0;

          for (const pilot of smoothedPilots) {
            const node = ensurePilotNode(
              pilot.id,
              pilot.displayName,
              pilot.shipId,
              pilot.turboActive,
            );
            const projected = projectPilotToTrack({
              progress: pilot.progress,
              lane: pilot.lane,
              laneCount: Math.max(1, smoothedPilots.length),
              trackLength: current.trackLength,
              viewportWidth: sw,
              viewportHeight: sh,
              cameraX,
              elapsedSec,
              turboActive: pilot.turboActive,
              reducedMotion,
            });

            node.container.position.set(projected.screenX, projected.screenY);
            node.container.zIndex = projected.zIndex;
            node.sprite.scale.set(projected.scale);

            const ship = getSuitShip(pilot.shipId);
            const engineColor = hexToInt(
              pilot.turboActive ? ship.palette.accent : ship.palette.engine,
              0x00e0ff,
            );
            node.halo.tint = engineColor;
            node.halo.scale.set(
              pilot.turboActive ? 1.55 + Math.sin(elapsedSec * 24) * 0.2 : 0.95,
              pilot.turboActive ? 1.05 : 0.75,
            );
            node.halo.position.set(-10 * projected.scale, 0);
            node.halo.alpha =
              current.phase === 'running' || pilot.turboActive
                ? pilot.turboActive
                  ? 0.85
                  : 0.45
                : 0.2;
            node.label.position.set(0, -Math.round(8 * projected.scale) - 4);

            if (shouldEmit && current.phase === 'running' && pilot.progress < 1) {
              spawnTrail(
                projected.screenX - 11 * projected.scale,
                projected.screenY,
                engineColor,
                pilot.turboActive,
              );
            }
          }

          // Step pooled thruster particles
          for (const p of trailPool) {
            if (p.life <= 0) continue;
            p.life -= dtSec;
            if (p.life <= 0) {
              p.gfx.visible = false;
            } else {
              p.gfx.x += (p.vx - camDelta * 12) * dtSec;
              p.gfx.y += p.vy * dtSec;
              p.gfx.alpha = Math.max(0, p.life / p.maxLife);
            }
          }
        });
      } catch {
        if (!cancelled) setFallback(true);
      }
    };

    void boot();

    return () => {
      cancelled = true;
      for (const tex of shipTextures.values()) {
        tex.destroy(true);
      }
      shipTextures.clear();
      if (initialized) {
        app.destroy({ removeView: true }, { children: true, texture: true, textureSource: true });
      }
    };
  }, [activeQuality, quality, reducedMotion, scale, seed, targetFps, trackId, transparent]);

  if (fallback) {
    return (
      <div className={`suit-pixi-fallback ${className}`.trim()} data-track={trackId} aria-hidden />
    );
  }

  return (
    <div
      ref={hostRef}
      className={`suit-pixi-host ${className}`.trim()}
      data-quality={activeQuality}
      data-track={trackId}
      aria-hidden
    />
  );
}

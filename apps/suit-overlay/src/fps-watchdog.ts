import type { OverlayQuality } from './params';

const QUALITY_ORDER: readonly OverlayQuality[] = ['high', 'medium', 'low'];

export interface FpsWatchdogOptions {
  targetFps: number;
  initialQuality?: OverlayQuality;
  windowMs?: number;
  /** Fraction of targetFps below which a window counts as degraded (default 0.80). */
  thresholdRatio?: number;
  /** Consecutive degraded windows required before stepping down (default 2). */
  consecutiveWindows?: number;
}

/**
 * Automatic GPU/OBS quality fallback (ADR-0009): measures 2 s FPS windows and
 * steps down high -> medium -> low after two consecutive windows below 80 %
 * of target FPS. Never steps back up to prevent oscillation.
 */
export class FpsWatchdog {
  private readonly targetFps: number;
  private readonly windowMs: number;
  private readonly thresholdFps: number;
  private readonly consecutiveRequired: number;

  private qualityIndex: number;
  private elapsedMs = 0;
  private frames = 0;
  private lowStreak = 0;
  private lastMeasuredFps = 0;

  constructor(opts: FpsWatchdogOptions) {
    this.targetFps = Math.max(15, opts.targetFps);
    this.windowMs = opts.windowMs ?? 2000;
    this.thresholdFps = this.targetFps * (opts.thresholdRatio ?? 0.8);
    this.consecutiveRequired = opts.consecutiveWindows ?? 2;
    this.qualityIndex = Math.max(0, QUALITY_ORDER.indexOf(opts.initialQuality ?? 'high'));
  }

  get quality(): OverlayQuality {
    return QUALITY_ORDER[this.qualityIndex] ?? 'low';
  }

  get measuredFps(): number {
    return this.lastMeasuredFps;
  }

  /** Record one frame with its delta time in milliseconds. Returns new quality if stepped down. */
  sample(deltaMs: number): OverlayQuality | null {
    if (!Number.isFinite(deltaMs) || deltaMs <= 0) return null;
    this.elapsedMs += deltaMs;
    this.frames += 1;

    if (this.elapsedMs < this.windowMs) return null;

    const fps = (this.frames * 1000) / this.elapsedMs;
    this.lastMeasuredFps = fps;
    this.elapsedMs = 0;
    this.frames = 0;

    if (fps < this.thresholdFps) {
      this.lowStreak += 1;
      if (
        this.lowStreak >= this.consecutiveRequired &&
        this.qualityIndex < QUALITY_ORDER.length - 1
      ) {
        this.qualityIndex += 1;
        this.lowStreak = 0;
        return this.quality;
      }
    } else {
      this.lowStreak = 0;
    }

    return null;
  }
}

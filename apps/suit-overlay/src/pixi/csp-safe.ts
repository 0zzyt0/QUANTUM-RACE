/**
 * SQP-012 — CSP-safe PixiJS v8 bootstrap & pixel-art texture utilities.
 *
 * Importing `pixi.js/unsafe-eval` patches WebGL shader uniform syncing so
 * PixiJS v8 NEVER calls `new Function()` or `eval()`. This allows strict
 * Tauri 2 & OBS CSP (`script-src 'self'`, no `unsafe-eval`).
 */
import 'pixi.js/unsafe-eval';
import { BufferImageSource, Texture, TextureStyle } from 'pixi.js';

let configured = false;

/** Configure PixiJS v8 global defaults for crisp 2.5D pixel-art rendering. */
export function configureSuitPixiDefaults(): void {
  if (configured) return;
  TextureStyle.defaultOptions.scaleMode = 'nearest';
  configured = true;
}

export interface RgbaBufferInput {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

/**
 * Create a crisp nearest-neighbor PixiJS v8 Texture directly from an RGBA
 * byte buffer (such as `shipSpriteToRgba` from `@quantum-race/suit-renderers`).
 */
export function rgbaToPixiTexture(input: RgbaBufferInput): Texture {
  configureSuitPixiDefaults();
  const source = new BufferImageSource({
    resource: new Uint8Array(input.data.buffer, input.data.byteOffset, input.data.byteLength),
    width: input.width,
    height: input.height,
    format: 'rgba8unorm',
    scaleMode: 'nearest',
  });
  return new Texture({ source });
}

/**
 * Deterministic cosmetic PRNG (Mulberry32) for starfields, nebula drift and
 * particle trails. Never uses Math.random() (AGENTS.md §3) and never influences
 * any game or giveaway outcome.
 */
export function createCosmeticRng(seed: number): () => number {
  let state = seed >>> 0 || 0x9e3779b9;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

import * as THREE from 'three';
import { createMiningRng } from './mining3dModels';

export interface MiningPbrTexturePack {
  rockAlbedo: THREE.CanvasTexture;
  rockBump: THREE.CanvasTexture;
  rockRoughness: THREE.CanvasTexture;
  goldEmissive: THREE.CanvasTexture;
  quantaniumEmissive: THREE.CanvasTexture;
  glowSprite: THREE.CanvasTexture;
  shockwaveRing: THREE.CanvasTexture;
  dispose: () => void;
}

function makeCanvas(size: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('2D canvas unavailable for procedural PBR maps');
  }
  return [canvas, ctx];
}

function configureTexture(
  canvas: HTMLCanvasElement,
  srgb: boolean,
  repeat = 1,
): THREE.CanvasTexture {
  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeat, repeat);
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.needsUpdate = true;
  return tex;
}

/**
 * Generates deterministic, high-contrast procedural PBR textures for basalt/silicate
 * space asteroids, cratered normal/bump depth, molten gold & Quantanium fracture veins,
 * soft radial plasma sparks, and volumetric shockwave rings.
 */
export function buildMiningPbrTexturePack(seed: number): MiningPbrTexturePack {
  const rng = createMiningRng(seed ^ 0x51a7e3d);
  const size = 512;

  // 1. Rocky Albedo + Bump + Roughness (shared craters so lighting & color match 1:1)
  const [albedoC, aCtx] = makeCanvas(size);
  const [bumpC, bCtx] = makeCanvas(size);
  const [roughC, rCtx] = makeCanvas(size);

  aCtx.fillStyle = '#363b47';
  aCtx.fillRect(0, 0, size, size);
  bCtx.fillStyle = '#808080';
  bCtx.fillRect(0, 0, size, size);
  rCtx.fillStyle = '#cfcfcf';
  rCtx.fillRect(0, 0, size, size);

  // Broad silicate / basalt strata patches
  for (let i = 0; i < 180; i++) {
    const x = rng() * size;
    const y = rng() * size;
    const rad = 18 + rng() * 68;
    const shade = Math.floor(38 + rng() * 44);
    const cool = Math.floor(shade + 8 + rng() * 14);
    const grad = aCtx.createRadialGradient(x, y, rad * 0.1, x, y, rad);
    grad.addColorStop(0, `rgba(${shade}, ${shade + 4}, ${cool}, 0.34)`);
    grad.addColorStop(1, 'rgba(30, 35, 45, 0)');
    aCtx.fillStyle = grad;
    aCtx.beginPath();
    aCtx.arc(x, y, rad, 0, Math.PI * 2);
    aCtx.fill();

    const bumpVal = Math.floor(96 + rng() * 88);
    const bGrad = bCtx.createRadialGradient(x, y, rad * 0.1, x, y, rad);
    bGrad.addColorStop(0, `rgba(${bumpVal}, ${bumpVal}, ${bumpVal}, 0.25)`);
    bGrad.addColorStop(1, 'rgba(128, 128, 128, 0)');
    bCtx.fillStyle = bGrad;
    bCtx.beginPath();
    bCtx.arc(x, y, rad, 0, Math.PI * 2);
    bCtx.fill();
  }

  // Impact craters: dark recessed bowl + bright raised ejecta rim
  for (let i = 0; i < 64; i++) {
    const x = rng() * size;
    const y = rng() * size;
    const rad = 8 + rng() * 34;

    const aGrad = aCtx.createRadialGradient(x, y, rad * 0.15, x, y, rad);
    aGrad.addColorStop(0, 'rgba(16, 20, 28, 0.72)');
    aGrad.addColorStop(0.68, 'rgba(26, 31, 42, 0.45)');
    aGrad.addColorStop(0.86, 'rgba(116, 126, 146, 0.38)');
    aGrad.addColorStop(1, 'rgba(40, 46, 58, 0)');
    aCtx.fillStyle = aGrad;
    aCtx.beginPath();
    aCtx.arc(x, y, rad, 0, Math.PI * 2);
    aCtx.fill();

    const bGrad = bCtx.createRadialGradient(x, y, rad * 0.1, x, y, rad);
    bGrad.addColorStop(0, 'rgba(22, 22, 22, 0.85)');
    bGrad.addColorStop(0.66, 'rgba(54, 54, 54, 0.55)');
    bGrad.addColorStop(0.86, 'rgba(230, 230, 230, 0.7)');
    bGrad.addColorStop(1, 'rgba(128, 128, 128, 0)');
    bCtx.fillStyle = bGrad;
    bCtx.beginPath();
    bCtx.arc(x, y, rad, 0, Math.PI * 2);
    bCtx.fill();

    // Crater bowls slightly rougher; metallic rim glints slightly smoother
    const rGrad = rCtx.createRadialGradient(x, y, rad * 0.15, x, y, rad);
    rGrad.addColorStop(0, 'rgba(240, 240, 240, 0.5)');
    rGrad.addColorStop(0.85, 'rgba(145, 145, 145, 0.45)');
    rGrad.addColorStop(1, 'rgba(200, 200, 200, 0)');
    rCtx.fillStyle = rGrad;
    rCtx.beginPath();
    rCtx.arc(x, y, rad, 0, Math.PI * 2);
    rCtx.fill();
  }

  // Fine mineral grit & micro-fissures
  for (let i = 0; i < 650; i++) {
    const x = rng() * size;
    const y = rng() * size;
    const s = 1 + rng() * 2.4;
    const bright = rng() > 0.65;
    aCtx.fillStyle = bright ? 'rgba(165, 180, 205, 0.28)' : 'rgba(10, 14, 22, 0.32)';
    aCtx.fillRect(x, y, s, s);
    bCtx.fillStyle = bright ? 'rgba(210, 210, 210, 0.35)' : 'rgba(40, 40, 40, 0.35)';
    bCtx.fillRect(x, y, s, s);
  }

  // 2. Glowing Fracture Vein Emissive Maps (Gold & Quantanium)
  const buildVeinMap = (outerColor: string, innerColor: string, branchSeed: number) => {
    const vRng = createMiningRng(branchSeed);
    const [vCanvas, vCtx] = makeCanvas(size);
    vCtx.fillStyle = '#000000';
    vCtx.fillRect(0, 0, size, size);
    vCtx.lineCap = 'round';
    vCtx.lineJoin = 'round';

    for (let v = 0; v < 18; v++) {
      let x = vRng() * size;
      let y = vRng() * size;
      let angle = vRng() * Math.PI * 2;
      const pts: Array<[number, number]> = [[x, y]];
      const segs = 7 + Math.floor(vRng() * 8);
      for (let s = 0; s < segs; s++) {
        angle += (vRng() - 0.5) * 1.15;
        const step = 16 + vRng() * 28;
        x += Math.cos(angle) * step;
        y += Math.sin(angle) * step;
        pts.push([x, y]);
      }

      // Outer molten glow
      vCtx.strokeStyle = outerColor;
      vCtx.lineWidth = 7 + vRng() * 5;
      vCtx.beginPath();
      pts.forEach(([px, py], idx) => (idx === 0 ? vCtx.moveTo(px, py) : vCtx.lineTo(px, py)));
      vCtx.stroke();

      // White-hot core crack
      vCtx.strokeStyle = innerColor;
      vCtx.lineWidth = 2.2 + vRng() * 1.6;
      vCtx.beginPath();
      pts.forEach(([px, py], idx) => (idx === 0 ? vCtx.moveTo(px, py) : vCtx.lineTo(px, py)));
      vCtx.stroke();
    }
    return configureTexture(vCanvas, true, 1);
  };

  const goldEmissive = buildVeinMap(
    'rgba(255, 168, 20, 0.72)',
    'rgba(255, 244, 178, 0.96)',
    seed ^ 0x901d,
  );
  const quantaniumEmissive = buildVeinMap(
    'rgba(255, 28, 86, 0.84)',
    'rgba(255, 198, 224, 0.98)',
    seed ^ 0xdeadf00d,
  );

  // 3. Soft Volumetric Glow Sprite (for sparks, laser impact flare, fireball particles)
  const [glowC, gCtx] = makeCanvas(128);
  const gGrad = gCtx.createRadialGradient(64, 64, 2, 64, 64, 62);
  gGrad.addColorStop(0, 'rgba(255, 255, 255, 1)');
  gGrad.addColorStop(0.22, 'rgba(255, 240, 210, 0.88)');
  gGrad.addColorStop(0.55, 'rgba(255, 150, 70, 0.32)');
  gGrad.addColorStop(1, 'rgba(255, 80, 20, 0)');
  gCtx.fillStyle = gGrad;
  gCtx.fillRect(0, 0, 128, 128);

  // 4. Plasma Shockwave Ring Texture
  const [ringC, ringCtx] = makeCanvas(256);
  const rRing = ringCtx.createRadialGradient(128, 128, 52, 128, 128, 124);
  rRing.addColorStop(0, 'rgba(255, 40, 90, 0)');
  rRing.addColorStop(0.58, 'rgba(255, 50, 100, 0.14)');
  rRing.addColorStop(0.8, 'rgba(255, 130, 80, 0.85)');
  rRing.addColorStop(0.89, 'rgba(255, 240, 220, 0.98)');
  rRing.addColorStop(0.96, 'rgba(255, 60, 100, 0.35)');
  rRing.addColorStop(1, 'rgba(255, 20, 60, 0)');
  ringCtx.fillStyle = rRing;
  ringCtx.fillRect(0, 0, 256, 256);

  const rockAlbedo = configureTexture(albedoC, true, 1);
  const rockBump = configureTexture(bumpC, false, 1);
  const rockRoughness = configureTexture(roughC, false, 1);
  const glowSprite = configureTexture(glowC, true, 1);
  const shockwaveRing = configureTexture(ringC, true, 1);

  return {
    rockAlbedo,
    rockBump,
    rockRoughness,
    goldEmissive,
    quantaniumEmissive,
    glowSprite,
    shockwaveRing,
    dispose: () => {
      rockAlbedo.dispose();
      rockBump.dispose();
      rockRoughness.dispose();
      goldEmissive.dispose();
      quantaniumEmissive.dispose();
      glowSprite.dispose();
      shockwaveRing.dispose();
    },
  };
}

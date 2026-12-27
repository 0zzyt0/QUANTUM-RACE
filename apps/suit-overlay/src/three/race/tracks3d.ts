import * as THREE from 'three';
import {
  createDeterministicRng,
  type RaceTrackId,
  type RaceTrackJson,
} from '@quantum-race/suit-renderers';

export interface RaceSystemPalette {
  id: RaceTrackId;
  name: string;
  skyTop: string;
  skyMid: string;
  skyHorizon: string;
  nebulaA: string;
  nebulaB: string;
  mistColor: string;
  fogColor: number;
  sunColor: number;
  hemiSky: number;
  hemiGround: number;
  railLeft: number;
  railRight: number;
  kerbA: string;
  kerbB: string;
  deckA: string;
  deckB: string;
  planetStops: readonly [string, string, string, string];
  planetRing: number;
  gateColor: number;
  wormColor: number;
  wormGlow: number;
}

export const RACE_SYSTEM_PALETTES: Record<RaceTrackId, RaceSystemPalette> = {
  stanton: {
    id: 'stanton',
    name: 'Stanton Orbital Run',
    skyTop: '#020614',
    skyMid: '#0a1c3d',
    skyHorizon: '#163566',
    nebulaA: 'rgba(14, 165, 233, 0.34)',
    nebulaB: 'rgba(168, 85, 247, 0.24)',
    mistColor: '#38bdf8',
    fogColor: 0x061024,
    sunColor: 0xe0f2fe,
    hemiSky: 0x7dd3fc,
    hemiGround: 0x1e1b4b,
    railLeft: 0x22d3ee,
    railRight: 0xf43f5e,
    kerbA: '#22d3ee',
    kerbB: '#f43f5e',
    deckA: '#0e182b',
    deckB: '#162440',
    planetStops: ['#fbcfe8', '#a855f7', '#4c1d95', '#1e1b4b'],
    planetRing: 0x38bdf8,
    gateColor: 0x22d3ee,
    wormColor: 0x22c55e,
    wormGlow: 0x4ade80,
  },
  pyro: {
    id: 'pyro',
    name: 'Pyro Flare Gauntlet',
    skyTop: '#120406',
    skyMid: '#3b0d0a',
    skyHorizon: '#7c2010',
    nebulaA: 'rgba(249, 115, 22, 0.38)',
    nebulaB: 'rgba(220, 38, 38, 0.28)',
    mistColor: '#fb923c',
    fogColor: 0x240907,
    sunColor: 0xfdba74,
    hemiSky: 0xfb923c,
    hemiGround: 0x3b0a0a,
    railLeft: 0xf97316,
    railRight: 0xfacc15,
    kerbA: '#f97316',
    kerbB: '#fef08a',
    deckA: '#1c1110',
    deckB: '#2b1916',
    planetStops: ['#fef08a', '#f97316', '#b91c1c', '#2b0909'],
    planetRing: 0xfb923c,
    gateColor: 0xf97316,
    wormColor: 0xf97316,
    wormGlow: 0xfef08a,
  },
  nyx: {
    id: 'nyx',
    name: 'Nyx Asteroid Slalom',
    skyTop: '#030c0e',
    skyMid: '#072227',
    skyHorizon: '#103c42',
    nebulaA: 'rgba(16, 185, 129, 0.30)',
    nebulaB: 'rgba(139, 92, 246, 0.26)',
    mistColor: '#34d399',
    fogColor: 0x05161a,
    sunColor: 0xa7f3d0,
    hemiSky: 0x34d399,
    hemiGround: 0x1e1b4b,
    railLeft: 0x10b981,
    railRight: 0xa855f7,
    kerbA: '#10b981',
    kerbB: '#a855f7',
    deckA: '#0d1b1d',
    deckB: '#14292c',
    planetStops: ['#a7f3d0', '#14b8a6', '#115e59', '#091f21'],
    planetRing: 0x34d399,
    gateColor: 0x34d399,
    wormColor: 0xa855f7,
    wormGlow: 0x34d399,
  },
  terra: {
    id: 'terra',
    name: 'Terra Prime Descent',
    skyTop: '#071836',
    skyMid: '#153e75',
    skyHorizon: '#38bdf8',
    nebulaA: 'rgba(251, 191, 36, 0.28)',
    nebulaB: 'rgba(56, 189, 248, 0.34)',
    mistColor: '#7dd3fc',
    fogColor: 0x103160,
    sunColor: 0xfef3c7,
    hemiSky: 0xbae6fd,
    hemiGround: 0x1e3a5f,
    railLeft: 0x38bdf8,
    railRight: 0xfbbf24,
    kerbA: '#38bdf8',
    kerbB: '#fbbf24',
    deckA: '#152033',
    deckB: '#1f2f4a',
    planetStops: ['#e0f2fe', '#38bdf8', '#0369a1', '#0c2747'],
    planetRing: 0xfde68a,
    gateColor: 0xfbbf24,
    wormColor: 0x10b981,
    wormGlow: 0x38bdf8,
  },
  crusader: {
    id: 'crusader',
    name: 'Crusader Skybridge',
    skyTop: '#140624',
    skyMid: '#3b1560',
    skyHorizon: '#86198f',
    nebulaA: 'rgba(232, 121, 249, 0.34)',
    nebulaB: 'rgba(34, 211, 238, 0.26)',
    mistColor: '#e879f9',
    fogColor: 0x220c3a,
    sunColor: 0xfbcfe8,
    hemiSky: 0xf0abfc,
    hemiGround: 0x1e1b4b,
    railLeft: 0xe879f9,
    railRight: 0x22d3ee,
    kerbA: '#e879f9',
    kerbB: '#22d3ee',
    deckA: '#1a1230',
    deckB: '#261a45',
    planetStops: ['#fdf4ff', '#f472b6', '#9d174d', '#2e1065'],
    planetRing: 0x67e8f9,
    gateColor: 0xe879f9,
    wormColor: 0xe879f9,
    wormGlow: 0x22d3ee,
  },
  arccorp: {
    id: 'arccorp',
    name: 'ArcCorp Neon Ring',
    skyTop: '#050314',
    skyMid: '#140836',
    skyHorizon: '#3b0764',
    nebulaA: 'rgba(0, 245, 255, 0.34)',
    nebulaB: 'rgba(255, 42, 133, 0.34)',
    mistColor: '#f472b6',
    fogColor: 0x0d0624,
    sunColor: 0xf5d0fe,
    hemiSky: 0x00f5ff,
    hemiGround: 0x3b0764,
    railLeft: 0x00f5ff,
    railRight: 0xff2a85,
    kerbA: '#00f5ff',
    kerbB: '#ff2a85',
    deckA: '#0d0c24',
    deckB: '#18143b',
    planetStops: ['#f0abfc', '#ec4899', '#6b21a8', '#1e1b4b'],
    planetRing: 0x00f5ff,
    gateColor: 0x00f5ff,
    wormColor: 0xff2a85,
    wormGlow: 0x00f5ff,
  },
  microtech: {
    id: 'microtech',
    name: 'MicroTech Frost Circuit',
    skyTop: '#020d1a',
    skyMid: '#082c4a',
    skyHorizon: '#164e63',
    nebulaA: 'rgba(52, 211, 153, 0.32)',
    nebulaB: 'rgba(125, 211, 252, 0.34)',
    mistColor: '#bae6fd',
    fogColor: 0x062033,
    sunColor: 0xe0f2fe,
    hemiSky: 0xbae6fd,
    hemiGround: 0x0f2942,
    railLeft: 0x7dd3fc,
    railRight: 0x34d399,
    kerbA: '#7dd3fc',
    kerbB: '#34d399',
    deckA: '#0c1e2e',
    deckB: '#133047',
    planetStops: ['#f0f9ff', '#7dd3fc', '#0369a1', '#082f49'],
    planetRing: 0x34d399,
    gateColor: 0x7dd3fc,
    wormColor: 0x34d399,
    wormGlow: 0x7dd3fc,
  },
  hurston: {
    id: 'hurston',
    name: 'Hurston Foundry Oval',
    skyTop: '#140803',
    skyMid: '#3b1708',
    skyHorizon: '#78350f',
    nebulaA: 'rgba(245, 158, 11, 0.36)',
    nebulaB: 'rgba(239, 68, 68, 0.28)',
    mistColor: '#fbbf24',
    fogColor: 0x241005,
    sunColor: 0xfde68a,
    hemiSky: 0xf59e0b,
    hemiGround: 0x291105,
    railLeft: 0xf59e0b,
    railRight: 0xef4444,
    kerbA: '#f59e0b',
    kerbB: '#ef4444',
    deckA: '#1f140d',
    deckB: '#301d12',
    planetStops: ['#fef3c7', '#f59e0b', '#92400e', '#291105'],
    planetRing: 0xf59e0b,
    gateColor: 0xf59e0b,
    wormColor: 0xef4444,
    wormGlow: 0xfde047,
  },
  grimhex: {
    id: 'grimhex',
    name: 'Grim HEX Canyon Loop',
    skyTop: '#0d0209',
    skyMid: '#2b081a',
    skyHorizon: '#581c3a',
    nebulaA: 'rgba(255, 59, 92, 0.34)',
    nebulaB: 'rgba(168, 85, 247, 0.30)',
    mistColor: '#fb7185',
    fogColor: 0x1a0612,
    sunColor: 0xfecdd3,
    hemiSky: 0xfb7185,
    hemiGround: 0x1e071a,
    railLeft: 0xff3b5c,
    railRight: 0xa855f7,
    kerbA: '#ff3b5c',
    kerbB: '#a855f7',
    deckA: '#1a0c14',
    deckB: '#291220',
    planetStops: ['#ffe4e6', '#f43f5e', '#881337', '#1f0614'],
    planetRing: 0xa855f7,
    gateColor: 0xff3b5c,
    wormColor: 0xff3b5c,
    wormGlow: 0xc084fc,
  },
  orison: {
    id: 'orison',
    name: 'Orison Cloud Speedway',
    skyTop: '#160b24',
    skyMid: '#4c1d4b',
    skyHorizon: '#be4b78',
    nebulaA: 'rgba(251, 113, 133, 0.34)',
    nebulaB: 'rgba(56, 189, 248, 0.32)',
    mistColor: '#fda4af',
    fogColor: 0x2a1230,
    sunColor: 0xfef08a,
    hemiSky: 0xfda4af,
    hemiGround: 0x1e1b4b,
    railLeft: 0xfb7185,
    railRight: 0x38bdf8,
    kerbA: '#fb7185',
    kerbB: '#38bdf8',
    deckA: '#1d132b',
    deckB: '#2b1c40',
    planetStops: ['#fef9c3', '#fb7185', '#9d174d', '#311042'],
    planetRing: 0x38bdf8,
    gateColor: 0xfb7185,
    wormColor: 0x38bdf8,
    wormGlow: 0xfef08a,
  },
};

export interface TrackFrameSample {
  t: number;
  pos: THREE.Vector3;
  tangent: THREE.Vector3;
  right: THREE.Vector3;
  up: THREE.Vector3;
  bank: number;
  hw: number;
  isLoop: boolean;
  inNarrow: boolean;
  jumpH: number;
  jumpPitch: number;
}

export interface SpaceWorm3DVisual {
  index: number;
  t: number;
  burrowPos: THREE.Vector3;
  up: THREE.Vector3;
  right: THREE.Vector3;
  head: THREE.Group;
  segments: THREE.Group[];
  tail: THREE.Group;
  outerPulse: THREE.Mesh;
}

export interface OrbitingAsteroidVisual {
  t: number;
  anchorPos: THREE.Vector3;
  right: THREE.Vector3;
  tangent: THREE.Vector3;
  radius: number;
  speed: number;
  phase: number;
  mesh: THREE.Mesh;
  beacon: THREE.Mesh;
}

export interface CrateVisual {
  id: string;
  mesh: THREE.Mesh;
  baseY: number;
}

export interface OpenRaceWorld3D {
  group: THREE.Group;
  palette: RaceSystemPalette;
  trackJson: RaceTrackJson;
  sampler: BishopTrackSampler;
  trackMat: THREE.MeshStandardMaterial;
  markEmissive: THREE.CanvasTexture;
  planet: THREE.Mesh;
  animatedRings: THREE.Mesh[];
  asteroids: OrbitingAsteroidVisual[];
  nebulae: Array<{ t: number; center: THREE.Vector3; radius: number }>;
  crates: Map<string, CrateVisual>;
  worms: SpaceWorm3DVisual[];
  startLightMats: THREE.MeshStandardMaterial[];
  blackHole: {
    group: THREE.Group;
    disk: THREE.Mesh;
    rim: THREE.Mesh;
    halo: THREE.Mesh;
    worldPos: THREE.Vector3;
    placeAtT: (t: number) => void;
  };
  dispose: () => void;
}

function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = THREE.MathUtils.clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

export function createGlowSpriteTexture(innerHex: string, outerHex: string): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const g = c.getContext('2d');
  if (g) {
    const grad = g.createRadialGradient(64, 64, 2, 64, 64, 64);
    grad.addColorStop(0, '#ffffff');
    grad.addColorStop(0.24, innerHex);
    grad.addColorStop(0.62, outerHex);
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, 128, 128);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Parallel-Transport (Bishop Frame) Track Sampler consuming canonical `RaceTrackJson`.
 * Guarantees right-handed basis (`det = +1`) and zero gimbal flip around 360° vertical loops!
 */
export class BishopTrackSampler {
  readonly trackJson: RaceTrackJson;
  readonly curve: THREE.CatmullRomCurve3;
  readonly samples = 840;
  readonly frames: TrackFrameSample[] = [];
  readonly bounds: { minX: number; maxX: number; minZ: number; maxZ: number };

  constructor(trackJson: RaceTrackJson) {
    this.trackJson = trackJson;
    const pts = trackJson.controlPointsMm.map(
      ([x, y, z]) => new THREE.Vector3(x / 1000, y / 1000, z / 1000),
    );
    this.curve = new THREE.CatmullRomCurve3(pts, trackJson.closed, 'catmullrom', 0.48);

    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    const worldUp = new THREE.Vector3(0, 1, 0);

    let prevTangent = this.curve.getTangentAt(0).normalize();
    const currUp = worldUp
      .clone()
      .addScaledVector(prevTangent, -worldUp.dot(prevTangent))
      .normalize();
    const rotQ = new THREE.Quaternion();

    for (let i = 0; i <= this.samples; i++) {
      const t = i / this.samples;
      const step = 1 / this.samples;
      const tPrev = trackJson.closed ? (t - step + 1) % 1 : Math.max(0, t - step);
      const tNext = trackJson.closed ? (t + step) % 1 : Math.min(1, t + step);

      const pos = this.curve.getPointAt(trackJson.closed && i === this.samples ? 0 : t);
      minX = Math.min(minX, pos.x);
      maxX = Math.max(maxX, pos.x);
      minZ = Math.min(minZ, pos.z);
      maxZ = Math.max(maxZ, pos.z);

      const tangent = this.curve
        .getTangentAt(trackJson.closed && i === this.samples ? 0 : t)
        .normalize();
      if (i > 0) {
        rotQ.setFromUnitVectors(prevTangent, tangent);
        currUp.applyQuaternion(rotQ).normalize();
        currUp.addScaledVector(tangent, -currUp.dot(tangent)).normalize();

        const levelWeight =
          smoothstep(0.55, 0.9, currUp.y) * (1 - smoothstep(0.32, 0.62, Math.abs(tangent.y)));
        if (levelWeight > 0.01) {
          const targetUp = worldUp
            .clone()
            .addScaledVector(tangent, -worldUp.dot(tangent))
            .normalize();
          currUp.lerp(targetUp, 0.04 * levelWeight).normalize();
          currUp.addScaledVector(tangent, -currUp.dot(tangent)).normalize();
        }
      }
      prevTangent = tangent;

      const loopFade =
        smoothstep(0.55, 0.88, currUp.y) * (1 - smoothstep(0.32, 0.62, Math.abs(tangent.y)));
      const isLoop = currUp.y < 0.65 || Math.abs(tangent.y) > 0.52;
      const tangPrev = this.curve.getTangentAt(tPrev).normalize();
      const tangNext = this.curve.getTangentAt(tNext).normalize();
      const turnCross = new THREE.Vector3().crossVectors(tangPrev, tangNext);
      const bank = THREE.MathUtils.clamp(turnCross.y * 4.5, -0.3, 0.3) * loopFade;

      const flatRight = new THREE.Vector3().crossVectors(currUp, tangent).normalize();
      const right = flatRight.clone().applyAxisAngle(tangent, bank).normalize();
      const up = currUp.clone().applyAxisAngle(tangent, bank).normalize();
      const hw = this.halfWidthAt(t);

      this.frames.push({
        t,
        pos,
        tangent,
        right,
        up,
        bank,
        hw,
        isLoop,
        inNarrow: hw < 5.0,
        jumpH: 0,
        jumpPitch: 0,
      });
    }

    // Close holonomy twist on closed circuits so Start/Finish seam welds with zero twist jump!
    if (trackJson.closed && this.frames.length > 2) {
      const f0 = this.frames[0]!;
      const fEnd = this.frames[this.samples]!;
      const sinTwist = new THREE.Vector3().crossVectors(fEnd.up, f0.up).dot(f0.tangent);
      const cosTwist = fEnd.up.dot(f0.up);
      const totalTwist = Math.atan2(sinTwist, cosTwist);
      if (Math.abs(totalTwist) > 1e-5) {
        for (let i = 1; i <= this.samples; i++) {
          const fr = this.frames[i]!;
          const corr = (totalTwist * i) / this.samples;
          fr.right.applyAxisAngle(fr.tangent, corr).normalize();
          fr.up.applyAxisAngle(fr.tangent, corr).normalize();
        }
      }
      fEnd.pos.copy(f0.pos);
      fEnd.tangent.copy(f0.tangent);
      fEnd.right.copy(f0.right);
      fEnd.up.copy(f0.up);
      fEnd.hw = f0.hw;
    }

    this.bounds = { minX: minX - 35, maxX: maxX + 35, minZ: minZ - 35, maxZ: maxZ + 35 };
  }

  halfWidthAt(t: number): number {
    let hw = this.trackJson.baseHalfWidthMm / 1000;
    if (t < 0.072) {
      const startBlend = 1 - smoothstep(0.03, 0.07, t);
      hw = THREE.MathUtils.lerp(hw, this.trackJson.startHalfWidthMm / 1000, startBlend);
    } else if (this.trackJson.closed && t > 0.928) {
      const endBlend = smoothstep(0.93, 0.97, t);
      hw = THREE.MathUtils.lerp(hw, this.trackJson.startHalfWidthMm / 1000, endBlend);
    }
    for (const nz of this.trackJson.narrowZones) {
      const fadeIn = smoothstep(nz.startT - 0.022, nz.startT + 0.008, t);
      const fadeOut = 1 - smoothstep(nz.endT - 0.008, nz.endT + 0.022, t);
      const weight = fadeIn * fadeOut;
      if (weight > 0.001) {
        hw = THREE.MathUtils.lerp(hw, nz.halfWidthMm / 1000, weight);
      }
    }
    return hw;
  }

  sample(tRaw: number): TrackFrameSample {
    return this.sampleInto(tRaw, {
      t: 0,
      pos: new THREE.Vector3(),
      tangent: new THREE.Vector3(),
      right: new THREE.Vector3(),
      up: new THREE.Vector3(),
      bank: 0,
      hw: 0,
      isLoop: false,
      inNarrow: false,
      jumpH: 0,
      jumpPitch: 0,
    });
  }

  /** Zero-allocation track frame sampling into a caller-reused struct (for 60+ FPS hot loop). */
  sampleInto(tRaw: number, out: TrackFrameSample): TrackFrameSample {
    const t = this.trackJson.closed ? ((tRaw % 1) + 1) % 1 : THREE.MathUtils.clamp(tRaw, 0, 1);
    const f = t * this.samples;
    const i0 = Math.min(this.samples - 1, Math.floor(f));
    const i1 = Math.min(this.samples, i0 + 1);
    const a = f - i0;
    const A = this.frames[i0]!;
    const B = this.frames[i1]!;

    out.t = t;
    out.pos.lerpVectors(A.pos, B.pos, a);
    out.tangent.lerpVectors(A.tangent, B.tangent, a).normalize();
    out.right.lerpVectors(A.right, B.right, a).normalize();
    out.up.lerpVectors(A.up, B.up, a).normalize();
    out.bank = THREE.MathUtils.lerp(A.bank, B.bank, a);
    out.hw = THREE.MathUtils.lerp(A.hw, B.hw, a);
    out.isLoop = A.isLoop || B.isLoop;

    let jumpH = 0;
    let jumpPitch = 0;
    if (!out.isLoop) {
      const ramps = this.trackJson.rampsT;
      for (let i = 0; i < ramps.length; i++) {
        const dRamp = t - ramps[i]!;
        if (dRamp >= 0 && dRamp <= 0.021) {
          const u = dRamp / 0.021;
          jumpH = Math.sin(u * Math.PI) * 5.2;
          jumpPitch = Math.cos(u * Math.PI) * 0.3;
        }
      }
    }

    out.inNarrow = out.hw < 5.0;
    out.jumpH = jumpH;
    out.jumpPitch = jumpPitch;
    return out;
  }
}

function createSkyDomeTexture(cfg: RaceSystemPalette): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 1024;
  c.height = 512;
  const g = c.getContext('2d');
  const rng = createDeterministicRng(cfg.id.charCodeAt(0) * 9973 + 17);
  if (g) {
    const grad = g.createLinearGradient(0, 0, 0, 512);
    grad.addColorStop(0, cfg.skyTop);
    grad.addColorStop(0.45, cfg.skyMid);
    grad.addColorStop(0.68, cfg.skyHorizon);
    grad.addColorStop(1, cfg.skyTop);
    g.fillStyle = grad;
    g.fillRect(0, 0, 1024, 512);

    for (let i = 0; i < 16; i++) {
      const cx = rng() * 1024;
      const cy = 90 + rng() * 250;
      const rx = 90 + rng() * 200;
      const rg = g.createRadialGradient(cx, cy, 4, cx, cy, rx);
      rg.addColorStop(0, i % 2 === 0 ? cfg.nebulaA : cfg.nebulaB);
      rg.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = rg;
      g.fillRect(cx - rx, cy - rx, rx * 2, rx * 2);
    }

    for (let i = 0; i < 700; i++) {
      const sx = rng() * 1024;
      const sy = rng() * 390;
      const br = rng();
      g.fillStyle = br > 0.85 ? 'rgba(186,230,253,0.9)' : 'rgba(248,250,252,0.65)';
      g.fillRect(sx, sy, br > 0.92 ? 2 : 1, br > 0.92 ? 2 : 1);
    }
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createTrackTextures(cfg: RaceSystemPalette) {
  const albedoC = document.createElement('canvas');
  albedoC.width = 512;
  albedoC.height = 512;
  const g = albedoC.getContext('2d');
  if (g) {
    g.fillStyle = cfg.deckA;
    g.fillRect(0, 0, 512, 512);
    g.fillStyle = cfg.deckB;
    for (let y = 0; y < 512; y += 64) g.fillRect(44, y, 424, 30);
    g.fillStyle = 'rgba(203, 213, 225, 0.22)';
    [178, 334].forEach((lx) => {
      for (let y = 8; y < 512; y += 64) g.fillRect(lx - 2, y, 4, 24);
    });
    for (let y = 0; y < 512; y += 32) {
      const even = ((y / 32) & 1) === 0;
      g.fillStyle = even ? cfg.kerbA : '#cbd5e1';
      g.fillRect(0, y, 36, 32);
      g.fillStyle = even ? cfg.kerbB : '#cbd5e1';
      g.fillRect(476, y, 36, 32);
    }
  }
  const albedo = new THREE.CanvasTexture(albedoC);
  albedo.colorSpace = THREE.SRGBColorSpace;
  albedo.wrapS = THREE.RepeatWrapping;
  albedo.wrapT = THREE.RepeatWrapping;
  albedo.repeat.set(1, 280);
  albedo.anisotropy = 4;

  const markC = document.createElement('canvas');
  markC.width = 512;
  markC.height = 512;
  const mg = markC.getContext('2d');
  if (mg) {
    mg.fillStyle = '#000000';
    mg.fillRect(0, 0, 512, 512);
    mg.strokeStyle = cfg.kerbA;
    mg.lineWidth = 6;
    for (let y = 32; y < 512; y += 96) {
      mg.beginPath();
      mg.moveTo(212, y + 18);
      mg.lineTo(256, y - 12);
      mg.lineTo(300, y + 18);
      mg.stroke();
    }
    // Crisp glowing edge dashes for high-speed peripheral flow
    mg.fillStyle = cfg.kerbA;
    for (let y = 8; y < 512; y += 64) {
      mg.fillRect(42, y, 8, 28);
      mg.fillRect(462, y, 8, 28);
    }
  }
  const markEmissive = new THREE.CanvasTexture(markC);
  markEmissive.colorSpace = THREE.SRGBColorSpace;
  markEmissive.wrapS = THREE.RepeatWrapping;
  markEmissive.wrapT = THREE.RepeatWrapping;
  markEmissive.repeat.set(1, 280);
  return { albedo, markEmissive };
}

function createBannerTexture(title: string, sub: string, accentHex: string, checkered = false) {
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 160;
  const g = c.getContext('2d');
  if (g) {
    g.fillStyle = '#060c1d';
    g.fillRect(0, 0, 512, 160);
    if (checkered) {
      for (let row = 0; row < 2; row++) {
        for (let col = 0; col < 16; col++) {
          g.fillStyle = (row + col) % 2 === 0 ? '#f8fafc' : '#0f172a';
          g.fillRect(col * 32, row === 0 ? 0 : 140, 32, 20);
        }
      }
    }
    g.strokeStyle = accentHex;
    g.lineWidth = 7;
    g.strokeRect(5, 5, 502, 150);
    g.font = '900 38px ui-sans-serif, system-ui, sans-serif';
    g.fillStyle = '#f8fafc';
    g.textAlign = 'center';
    g.fillText(title, 256, 78);
    g.font = '800 21px ui-monospace, monospace';
    g.fillStyle = accentHex;
    g.fillText(sub, 256, 122);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createNebulaCloudTexture(hexColor: string): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const g = c.getContext('2d');
  if (g) {
    const col = new THREE.Color(hexColor);
    const r = Math.round(col.r * 255);
    const gr = Math.round(col.g * 255);
    const b = Math.round(col.b * 255);
    const puffs: Array<[number, number, number, number]> = [
      [128, 128, 118, 0.5],
      [94, 110, 74, 0.36],
      [164, 138, 80, 0.34],
      [126, 166, 68, 0.32],
    ];
    puffs.forEach(([x, y, rad, a]) => {
      const grad = g.createRadialGradient(x, y, 6, x, y, rad);
      grad.addColorStop(0, `rgba(${r},${gr},${b},${a})`);
      grad.addColorStop(0.55, `rgba(${r},${gr},${b},${a * 0.45})`);
      grad.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = grad;
      g.fillRect(x - rad, y - rad, rad * 2, rad * 2);
    });
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createBlackHoleDiskTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const g = c.getContext('2d');
  if (g) {
    const grad = g.createRadialGradient(128, 128, 24, 128, 128, 126);
    grad.addColorStop(0, 'rgba(0,0,0,1)');
    grad.addColorStop(0.24, 'rgba(139,92,246,0.95)');
    grad.addColorStop(0.45, 'rgba(192,132,252,0.72)');
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, 256, 256);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createSpaceWorm3D(
  cfg: RaceSystemPalette,
  index: number,
  t: number,
  burrowPos: THREE.Vector3,
  right: THREE.Vector3,
  up: THREE.Vector3,
  tangent: THREE.Vector3,
): { root: THREE.Group; visual: SpaceWorm3DVisual } {
  const root = new THREE.Group();
  const burrowGroup = new THREE.Group();
  burrowGroup.position.copy(burrowPos).addScaledVector(up, 0.14);
  burrowGroup.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(right, up, tangent));

  const hole = new THREE.Mesh(
    new THREE.CircleGeometry(2.6, 20),
    new THREE.MeshBasicMaterial({ color: 0x05030a, side: THREE.DoubleSide }),
  );
  hole.rotation.x = -Math.PI * 0.5;
  const rim = new THREE.Mesh(
    new THREE.RingGeometry(2.3, 3.3, 24),
    new THREE.MeshBasicMaterial({
      color: cfg.wormGlow,
      transparent: true,
      opacity: 0.78,
      side: THREE.DoubleSide,
    }),
  );
  rim.rotation.x = -Math.PI * 0.5;
  rim.position.y = 0.04;
  const outerPulse = new THREE.Mesh(
    new THREE.RingGeometry(3.4, 4.1, 24),
    new THREE.MeshBasicMaterial({
      color: cfg.wormColor,
      transparent: true,
      opacity: 0.42,
      side: THREE.DoubleSide,
    }),
  );
  outerPulse.rotation.x = -Math.PI * 0.5;
  outerPulse.position.y = 0.02;
  burrowGroup.add(hole, rim, outerPulse);
  root.add(burrowGroup);

  const bodyMat = new THREE.MeshStandardMaterial({
    color: 0x1e1b2e,
    emissive: cfg.wormColor,
    emissiveIntensity: 0.52,
    roughness: 0.42,
    metalness: 0.35,
  });
  const ringMat = new THREE.MeshStandardMaterial({
    color: cfg.wormGlow,
    emissive: cfg.wormGlow,
    emissiveIntensity: 1.25,
    roughness: 0.25,
  });
  const jawMat = new THREE.MeshStandardMaterial({
    color: 0xfef08a,
    emissive: 0xf97316,
    emissiveIntensity: 0.9,
    roughness: 0.3,
  });

  const head = new THREE.Group();
  const skull = new THREE.Mesh(new THREE.SphereGeometry(1.15, 12, 10), bodyMat);
  skull.scale.set(1.05, 0.95, 1.35);
  head.add(skull);
  for (let m = 0; m < 4; m++) {
    const angle = (m * Math.PI) / 2 + Math.PI / 4;
    const jaw = new THREE.Mesh(new THREE.ConeGeometry(0.28, 1.35, 6), jawMat);
    jaw.position.set(Math.cos(angle) * 0.8, Math.sin(angle) * 0.8, 1.2);
    jaw.rotation.x = Math.PI * 0.42;
    jaw.rotation.z = angle;
    head.add(jaw);
  }
  root.add(head);

  const segments: THREE.Group[] = [];
  for (let s = 0; s < 10; s++) {
    const radius = THREE.MathUtils.lerp(1.02, 0.42, s / 9);
    const segGroup = new THREE.Group();
    segGroup.add(new THREE.Mesh(new THREE.SphereGeometry(radius, 10, 8), bodyMat));
    if (s % 2 === 0) {
      segGroup.add(new THREE.Mesh(new THREE.TorusGeometry(radius * 0.95, 0.13, 6, 12), ringMat));
    }
    root.add(segGroup);
    segments.push(segGroup);
  }

  const tail = new THREE.Group();
  const stinger = new THREE.Mesh(new THREE.ConeGeometry(0.45, 2.1, 7), ringMat);
  stinger.rotation.x = Math.PI * 0.5;
  tail.add(stinger);
  root.add(tail);

  return {
    root,
    visual: { index, t, burrowPos, up, right, head, segments, tail, outerPulse },
  };
}

/**
 * Builds the pure-presentation 3D PBR space highway from canonical `RaceTrackJson`!
 * Zero physics or simulation — strictly visualizes the shared Rust/Three.js track geometry.
 */
export function buildOpenRaceWorld3D(
  scene: THREE.Scene,
  trackJson: RaceTrackJson,
  cosmeticSeed: number,
  transparent: boolean,
): OpenRaceWorld3D {
  const palette = RACE_SYSTEM_PALETTES[trackJson.system] ?? RACE_SYSTEM_PALETTES.stanton;
  const group = new THREE.Group();
  const sampler = new BishopTrackSampler(trackJson);
  const { albedo, markEmissive } = createTrackTextures(palette);
  const animatedRings: THREE.Mesh[] = [];
  const asteroids: OrbitingAsteroidVisual[] = [];
  const nebulae: Array<{ t: number; center: THREE.Vector3; radius: number }> = [];
  const crates = new Map<string, CrateVisual>();
  const worms: SpaceWorm3DVisual[] = [];
  const startLightMats: THREE.MeshStandardMaterial[] = [];

  if (!transparent) {
    const skyDome = new THREE.Mesh(
      new THREE.SphereGeometry(1750, 28, 18),
      new THREE.MeshBasicMaterial({
        map: createSkyDomeTexture(palette),
        side: THREE.BackSide,
        depthWrite: false,
        fog: false,
      }),
    );
    skyDome.position.set(0, 40, -760);
    group.add(skyDome);
  }

  // Dynamic-width floating space highway (zero vertical pylons!)
  const segs = sampler.samples;
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  for (let i = 0; i <= segs; i++) {
    const f = sampler.frames[i]!;
    const pL = f.pos.clone().addScaledVector(f.right, -f.hw);
    const pR = f.pos.clone().addScaledVector(f.right, f.hw);
    const pLBot = pL.clone().addScaledVector(f.up, -1.35);
    const pRBot = pR.clone().addScaledVector(f.up, -1.35);
    positions.push(
      pL.x,
      pL.y,
      pL.z,
      pR.x,
      pR.y,
      pR.z,
      pLBot.x,
      pLBot.y,
      pLBot.z,
      pRBot.x,
      pRBot.y,
      pRBot.z,
    );
    const v = i / segs;
    uvs.push(0, v, 1, v, 0, v, 1, v);

    if (i < segs) {
      const b = i * 4;
      const n = (i + 1) * 4;
      indices.push(b, n, b + 1, b + 1, n, n + 1);
      indices.push(b, b + 2, n, b + 2, n + 2, n);
      indices.push(b + 1, n + 1, b + 3, b + 3, n + 1, n + 3);
      indices.push(b + 2, b + 3, n + 2, b + 3, n + 3, n + 2);
    }
  }

  const trackGeo = new THREE.BufferGeometry();
  trackGeo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  trackGeo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  trackGeo.setIndex(indices);
  trackGeo.computeVertexNormals();

  const trackMat = new THREE.MeshStandardMaterial({
    map: albedo,
    emissive: 0xffffff,
    emissiveMap: markEmissive,
    emissiveIntensity: 0.22,
    metalness: 0.45,
    roughness: 0.65,
  });
  const trackMesh = new THREE.Mesh(trackGeo, trackMat);
  trackMesh.receiveShadow = true;
  group.add(trackMesh);

  // Painted F1 grid slots on the widened 37 m launch deck (batched into 1 InstancedMesh)
  const gridSlotMat = new THREE.MeshBasicMaterial({
    color: 0x38bdf8,
    transparent: true,
    opacity: 0.62,
  });
  const gridTransforms: THREE.Matrix4[] = [];
  const tmpBasis = new THREE.Matrix4();
  const tmpPos = new THREE.Vector3();
  const tmpQuat = new THREE.Quaternion();
  const tmpScale = new THREE.Vector3();
  const tmpOffset = new THREE.Vector3();
  for (let row = 0; row < 4; row++) {
    for (let col = 0; col < 4; col++) {
      const tSlot = 0.021 - row * 0.0052 - (col % 2) * 0.0014;
      if (tSlot <= 0.001) continue;
      const sf = sampler.sample(tSlot);
      const laneX = (col / 3 - 0.5) * 26.0;
      tmpBasis.makeBasis(sf.right, sf.up, sf.tangent);
      tmpQuat.setFromRotationMatrix(tmpBasis);
      const basePos = sf.pos.clone().addScaledVector(sf.right, laneX).addScaledVector(sf.up, 0.12);
      const bars: ReadonlyArray<[number, number, number, number, number, number]> = [
        [0, 0, 2.2, 3.8, 0.05, 0.26],
        [-1.85, 0, 1.0, 0.22, 0.05, 2.4],
        [1.85, 0, 1.0, 0.22, 0.05, 2.4],
      ];
      for (const [ox, oy, oz, sx, sy, sz] of bars) {
        tmpOffset.set(ox, oy, oz).applyQuaternion(tmpQuat);
        tmpPos.copy(basePos).add(tmpOffset);
        tmpScale.set(sx, sy, sz);
        gridTransforms.push(new THREE.Matrix4().compose(tmpPos, tmpQuat, tmpScale));
      }
    }
  }
  if (gridTransforms.length > 0) {
    const gridInst = new THREE.InstancedMesh(
      new THREE.BoxGeometry(1, 1, 1),
      gridSlotMat,
      gridTransforms.length,
    );
    gridTransforms.forEach((m, idx) => gridInst.setMatrixAt(idx, m));
    gridInst.instanceMatrix.needsUpdate = true;
    group.add(gridInst);
  }

  // High-cadence trackside holographic speed pylons (~22 m spacing -> strong Wipeout optic flow in 2 draw calls!)
  const beaconCount = 92;
  const beaconStanchionGeo = new THREE.BoxGeometry(0.32, 3.4, 0.48);
  const beaconStanchionMat = new THREE.MeshStandardMaterial({
    color: 0x0f172a,
    metalness: 0.78,
    roughness: 0.34,
  });
  const beaconBladeGeo = new THREE.BoxGeometry(0.18, 2.75, 0.72);
  const beaconBladeMat = new THREE.MeshBasicMaterial({
    color: 0xffffff,
  });
  const beaconStanchions = new THREE.InstancedMesh(
    beaconStanchionGeo,
    beaconStanchionMat,
    beaconCount * 2,
  );
  const beaconBlades = new THREE.InstancedMesh(beaconBladeGeo, beaconBladeMat, beaconCount * 2);
  const colLeft = new THREE.Color(palette.railLeft);
  const colRight = new THREE.Color(palette.railRight);
  const beaconRoll = new THREE.Quaternion();
  const beaconQuat = new THREE.Quaternion();
  const beaconMat4 = new THREE.Matrix4();
  const beaconBladeOffset = new THREE.Vector3();
  let beaconIdx = 0;
  for (let i = 0; i < beaconCount; i++) {
    const bt = THREE.MathUtils.lerp(0.036, 0.968, i / (beaconCount - 1));
    const bf = sampler.sample(bt);
    tmpBasis.makeBasis(bf.right, bf.up, bf.tangent);
    tmpQuat.setFromRotationMatrix(tmpBasis);
    const span = bf.hw + 0.95;
    for (let sideIdx = 0; sideIdx < 2; sideIdx++) {
      const side = sideIdx === 0 ? -1 : 1;
      // Sleek inward canted pylon
      beaconRoll.setFromAxisAngle(new THREE.Vector3(0, 0, 1), side * 0.24);
      beaconQuat.copy(tmpQuat).multiply(beaconRoll);
      tmpPos
        .copy(bf.pos)
        .addScaledVector(bf.right, side * span)
        .addScaledVector(bf.up, 1.9);
      tmpScale.set(1, 1, 1);
      beaconMat4.compose(tmpPos, beaconQuat, tmpScale);
      beaconStanchions.setMatrixAt(beaconIdx, beaconMat4);

      beaconBladeOffset.set(-side * 0.22, 0.28, 0.14).applyQuaternion(beaconQuat);
      tmpPos.add(beaconBladeOffset);
      beaconMat4.compose(tmpPos, beaconQuat, tmpScale);
      beaconBlades.setMatrixAt(beaconIdx, beaconMat4);
      beaconBlades.setColorAt(beaconIdx, side < 0 ? colLeft : colRight);
      beaconIdx += 1;
    }
  }
  beaconStanchions.instanceMatrix.needsUpdate = true;
  beaconBlades.instanceMatrix.needsUpdate = true;
  if (beaconBlades.instanceColor) beaconBlades.instanceColor.needsUpdate = true;
  group.add(beaconStanchions, beaconBlades);

  // Dynamic-width floating guardrails
  const leftPts: THREE.Vector3[] = [];
  const rightPts: THREE.Vector3[] = [];
  const railLimit = trackJson.closed ? segs - 1 : segs;
  for (let i = 0; i <= railLimit; i += 3) {
    const f = sampler.frames[i]!;
    leftPts.push(
      f.pos
        .clone()
        .addScaledVector(f.right, -(f.hw + 0.34))
        .addScaledVector(f.up, 0.88),
    );
    rightPts.push(
      f.pos
        .clone()
        .addScaledVector(f.right, f.hw + 0.34)
        .addScaledVector(f.up, 0.88),
    );
  }
  group.add(
    new THREE.Mesh(
      new THREE.TubeGeometry(
        new THREE.CatmullRomCurve3(leftPts, trackJson.closed),
        520,
        0.22,
        6,
        trackJson.closed,
      ),
      new THREE.MeshStandardMaterial({
        color: palette.railLeft,
        emissive: palette.railLeft,
        emissiveIntensity: 0.92,
      }),
    ),
    new THREE.Mesh(
      new THREE.TubeGeometry(
        new THREE.CatmullRomCurve3(rightPts, trackJson.closed),
        520,
        0.22,
        6,
        trackJson.closed,
      ),
      new THREE.MeshStandardMaterial({
        color: palette.railRight,
        emissive: palette.railRight,
        emissiveIntensity: 0.92,
      }),
    ),
  );

  // Narrow single-file choke warning pylons (batched into 1 InstancedMesh)
  const narrowWarnMat = new THREE.MeshStandardMaterial({
    color: 0xfacc15,
    emissive: 0xf97316,
    emissiveIntensity: 1.25,
  });
  const narrowTransforms: THREE.Matrix4[] = [];
  trackJson.narrowZones.forEach((nz) => {
    for (let k = 0; k <= 6; k++) {
      const nt = THREE.MathUtils.lerp(nz.startT - 0.014, nz.endT + 0.014, k / 6);
      const nf = sampler.sample(nt);
      tmpBasis.makeBasis(nf.right, nf.up, nf.tangent);
      tmpQuat.setFromRotationMatrix(tmpBasis);
      const span = nf.hw + 0.65;
      for (const side of [-1, 1]) {
        tmpPos
          .copy(nf.pos)
          .addScaledVector(nf.right, side * span)
          .addScaledVector(nf.up, 2.2);
        tmpScale.set(1, 1, 1);
        narrowTransforms.push(new THREE.Matrix4().compose(tmpPos, tmpQuat, tmpScale));
      }
    }
  });
  if (narrowTransforms.length > 0) {
    const narrowInst = new THREE.InstancedMesh(
      new THREE.BoxGeometry(0.45, 4.4, 0.65),
      narrowWarnMat,
      narrowTransforms.length,
    );
    narrowTransforms.forEach((m, idx) => narrowInst.setMatrixAt(idx, m));
    narrowInst.instanceMatrix.needsUpdate = true;
    group.add(narrowInst);
  }

  // Jump ramps & boost pads (boost strips batched into 1 InstancedMesh)
  const rampMat = new THREE.MeshStandardMaterial({
    color: 0x1e293b,
    emissive: palette.gateColor,
    emissiveIntensity: 0.32,
    metalness: 0.75,
    roughness: 0.3,
  });
  const boostPadMat = new THREE.MeshStandardMaterial({
    color: 0x22d3ee,
    emissive: 0x22d3ee,
    emissiveIntensity: 1.15,
    roughness: 0.25,
  });
  trackJson.rampsT.forEach((rt) => {
    const rf = sampler.sample(rt);
    const rg = new THREE.Group();
    rg.position.copy(rf.pos);
    rg.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(rf.right, rf.up, rf.tangent));
    const deck = new THREE.Mesh(new THREE.BoxGeometry(rf.hw * 1.6, 0.42, 10.2), rampMat);
    deck.position.set(0, 1.45, 0);
    deck.rotation.x = -0.28;
    rg.add(deck);
    group.add(rg);
  });
  const boostTransforms: THREE.Matrix4[] = [];
  trackJson.boostsT.forEach((bt) => {
    const bf = sampler.sample(bt);
    tmpBasis.makeBasis(bf.right, bf.up, bf.tangent);
    tmpQuat.setFromRotationMatrix(tmpBasis);
    for (let k = -3.5; k <= 3.5; k += 2.3) {
      tmpPos.copy(bf.pos).addScaledVector(bf.up, 0.12).addScaledVector(bf.tangent, k);
      tmpScale.set(bf.hw * 1.2, 0.1, 0.85);
      boostTransforms.push(new THREE.Matrix4().compose(tmpPos, tmpQuat, tmpScale));
    }
  });
  if (boostTransforms.length > 0) {
    const boostInst = new THREE.InstancedMesh(
      new THREE.BoxGeometry(1, 1, 1),
      boostPadMat,
      boostTransforms.length,
    );
    boostTransforms.forEach((m, idx) => boostInst.setMatrixAt(idx, m));
    boostInst.instanceMatrix.needsUpdate = true;
    group.add(boostInst);
  }

  // Start Gantry (5-light 3D Semáforo), Loop / Choke / Crossing Gates & Finish Arch
  const gateMat = new THREE.MeshStandardMaterial({
    color: 0x0f172a,
    metalness: 0.86,
    roughness: 0.28,
  });
  const gateGlowMat = new THREE.MeshStandardMaterial({
    color: palette.gateColor,
    emissive: palette.gateColor,
    emissiveIntensity: 1.0,
  });
  const finishGlowMat = new THREE.MeshStandardMaterial({
    color: 0xfacc15,
    emissive: 0xfacc15,
    emissiveIntensity: 1.3,
  });
  const ringMat = new THREE.MeshStandardMaterial({
    color: palette.railLeft,
    emissive: palette.railLeft,
    emissiveIntensity: 0.95,
    wireframe: true,
  });

  const portals = trackJson.closed
    ? [
        {
          t: 0.02,
          title: '🏁 SALIDA / META // VUELTAS 🏁',
          sub: `${palette.name.toUpperCase()} · ${trackJson.variantName.toUpperCase()}`,
          col: '#facc15',
          check: true,
          tall: true,
          isStart: true,
        },
        {
          t: 0.385,
          title: '⚠ EMBUDO 1 · 1 NAVE',
          sub: 'ZONA ESTRECHA · COLISIÓN ACTIVA',
          col: '#f97316',
          check: false,
          tall: false,
          isStart: false,
        },
        {
          t: 0.56,
          title: '⚡ SECTOR 2 // VELOCIDAD',
          sub: 'CIRCUITO CERRADO · ¡A FONDO!',
          col: '#22d3ee',
          check: false,
          tall: false,
          isStart: false,
        },
        {
          t: 0.755,
          title: '⚠ EMBUDO 2 · PASO ESTRECHO',
          sub: '¡SOLO CABE UNA NAVE A LA VEZ!',
          col: '#ff3b5c',
          check: false,
          tall: false,
          isStart: false,
        },
      ]
    : [
        {
          t: 0.029,
          title: 'SALIDA // PARRILLA ANCHA',
          sub: trackJson.variantName.toUpperCase(),
          col: '#34d399',
          check: false,
          tall: true,
          isStart: true,
        },
        {
          t: 0.2,
          title: '⚡ LOOP 360° VERTICAL',
          sub: 'HORIZONTE FIJO · ¡ACELERA!',
          col: '#22d3ee',
          check: false,
          tall: false,
          isStart: false,
        },
        {
          t: 0.385,
          title: '⚠ EMBUDO · 1 NAVE',
          sub: 'ZONA ESTRECHA · COLISIÓN ACTIVA',
          col: '#f97316',
          check: false,
          tall: false,
          isStart: false,
        },
        {
          t: 0.56,
          title: '✖ CRUCE ESPACIAL',
          sub: 'PASO INFERIOR + PUENTE ELEVADO',
          col: '#a855f7',
          check: false,
          tall: false,
          isStart: false,
        },
        {
          t: 0.755,
          title: '⚠ PASO ESTRECHO 2',
          sub: '¡SOLO CABE UNA NAVE A LA VEZ!',
          col: '#ff3b5c',
          check: false,
          tall: false,
          isStart: false,
        },
        {
          t: 0.982,
          title: '🏁 META // FINISH 🏁',
          sub: 'PODIO OFICIAL 55 / 30 / 15 QC',
          col: '#facc15',
          check: true,
          tall: true,
          isStart: false,
        },
      ];

  portals.forEach((p) => {
    const f = sampler.sample(p.t);
    const gate = new THREE.Group();
    gate.position.copy(f.pos);
    gate.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(f.right, f.up, f.tangent));
    const archSpan = f.hw + 2.2;
    const archH = p.tall ? 14.0 : 10.6;
    const gMat = p.check ? finishGlowMat : gateGlowMat;

    [-1, 1].forEach((side) => {
      const pillar = new THREE.Mesh(new THREE.BoxGeometry(1.35, archH, 1.8), gateMat);
      pillar.position.set(side * archSpan, archH * 0.5, 0);
      gate.add(pillar);
      const strip = new THREE.Mesh(new THREE.BoxGeometry(0.32, archH - 1.0, 0.4), gMat);
      strip.position.set(side * (archSpan - 0.65), archH * 0.5, 0);
      gate.add(strip);
    });
    const beam = new THREE.Mesh(new THREE.BoxGeometry(archSpan * 2 + 1.6, 1.5, 1.9), gateMat);
    beam.position.set(0, archH, 0);
    gate.add(beam);

    if (p.isStart) {
      const housing = new THREE.Mesh(new THREE.BoxGeometry(14.5, 2.4, 1.3), gateMat);
      housing.position.set(0, archH - 2.0, -0.45);
      gate.add(housing);
      for (let i = 0; i < 5; i++) {
        const lampMat = new THREE.MeshStandardMaterial({
          color: 0x1e293b,
          emissive: 0x000000,
          emissiveIntensity: 0,
          roughness: 0.2,
        });
        const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.75, 12, 10), lampMat);
        lamp.position.set((i - 2) * 2.7, archH - 2.0, -1.05);
        gate.add(lamp);
        startLightMats.push(lampMat);
      }
    }

    const holoRing = new THREE.Mesh(
      new THREE.TorusGeometry(Math.min(archSpan * 0.85, 13), 0.19, 6, 28, Math.PI),
      ringMat,
    );
    holoRing.position.set(0, archH * 0.42, 0);
    gate.add(holoRing);
    animatedRings.push(holoRing);

    const sign = new THREE.Mesh(
      new THREE.PlaneGeometry(Math.min(archSpan * 1.45, 22), 5.2),
      new THREE.MeshBasicMaterial({
        map: createBannerTexture(p.title, p.sub, p.col, p.check),
        side: THREE.DoubleSide,
      }),
    );
    sign.position.set(0, archH + 3.0, 0);
    gate.add(sign);
    group.add(gate);
  });

  // 4 Burrowing 3D Space Worms placed at canonical JSON crater coordinates
  trackJson.wormCraters.forEach((wc) => {
    const wf = sampler.sample(wc.t);
    const burrowPos = wf.pos.clone().addScaledVector(wf.right, wc.latMm / 1000);
    const built = createSpaceWorm3D(
      palette,
      wc.index,
      wc.t,
      burrowPos,
      wf.right.clone(),
      wf.up.clone(),
      wf.tangent.clone(),
    );
    group.add(built.root);
    worms.push(built.visual);
  });

  // 7 Single-Asteroid Orbiting Explosive Zones (cosmetic orbit driven by elapsed time + cosmeticSeed)
  const cRng = createDeterministicRng(cosmeticSeed);
  const explosiveMat = new THREE.MeshStandardMaterial({
    color: 0x450a0a,
    emissive: 0xff2a3c,
    emissiveIntensity: 1.3,
    roughness: 0.62,
    metalness: 0.25,
    flatShading: true,
  });
  const orbitRingMat = new THREE.MeshBasicMaterial({
    color: 0xff3b5c,
    transparent: true,
    opacity: 0.32,
    side: THREE.DoubleSide,
  });
  const beaconMat = new THREE.MeshBasicMaterial({
    color: 0xff3b5c,
    wireframe: true,
    transparent: true,
    opacity: 0.55,
  });

  trackJson.asteroidAnchorsT.forEach((ht, hIdx) => {
    const f = sampler.sample(ht);
    const anchorPos = f.pos.clone().addScaledVector(f.up, 2.2);
    const radius = 6.2 + cRng() * 2.8;
    const speed = (hIdx % 2 === 0 ? 1 : -1) * (1.2 + cRng() * 0.55);
    const phase = cRng() * Math.PI * 2;

    const zoneGroup = new THREE.Group();
    zoneGroup.position.copy(anchorPos);
    zoneGroup.quaternion.setFromRotationMatrix(
      new THREE.Matrix4().makeBasis(f.right, f.up, f.tangent),
    );
    const beacon = new THREE.Mesh(new THREE.OctahedronGeometry(0.85, 0), beaconMat);
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(radius - 0.12, radius + 0.12, 40),
      orbitRingMat,
    );
    ring.rotation.x = Math.PI * 0.5;
    zoneGroup.add(beacon, ring);
    group.add(zoneGroup);

    const mesh = new THREE.Mesh(new THREE.DodecahedronGeometry(1.7, 0), explosiveMat);
    group.add(mesh);
    asteroids.push({
      t: ht,
      anchorPos,
      right: f.right.clone(),
      tangent: f.tangent.clone(),
      radius,
      speed,
      phase,
      mesh,
      beacon,
    });
  });

  // 3 Blinding Volumetric Space Nebulae (6 crisp sprites per nebula -> 50% less GPU overdraw in OBS)
  const nebTex = createNebulaCloudTexture(palette.mistColor);
  trackJson.nebulaeT.forEach((nt) => {
    const nf = sampler.sample(nt);
    const nebGroup = new THREE.Group();
    nebGroup.position.copy(nf.pos).addScaledVector(nf.up, 3.8);
    for (let p = 0; p < 6; p++) {
      const sp = new THREE.Sprite(
        new THREE.SpriteMaterial({
          map: nebTex,
          transparent: true,
          opacity: 0.52 + cRng() * 0.2,
          depthWrite: false,
        }),
      );
      sp.position
        .copy(nf.tangent)
        .multiplyScalar((p / 5 - 0.5) * 42)
        .addScaledVector(nf.right, (cRng() - 0.5) * 14)
        .addScaledVector(nf.up, (cRng() - 0.35) * 7);
      const sz = 20 + cRng() * 10;
      sp.scale.set(sz, sz, 1);
      nebGroup.add(sp);
    }
    group.add(nebGroup);
    nebulae.push({ t: nt, center: nebGroup.position.clone(), radius: 25 });
  });

  // 12 Power-Up Crates
  trackJson.crates.forEach((cd) => {
    const cf = sampler.sample(cd.t);
    const pos = cf.pos
      .clone()
      .addScaledVector(cf.right, cd.latMm / 1000)
      .addScaledVector(cf.up, 1.9);
    const col = cd.kind === 'shield' ? 0x22d3ee : cd.kind === 'missile' ? 0xf97316 : 0xe879f9;
    const mesh = new THREE.Mesh(
      cd.kind === 'phase'
        ? new THREE.OctahedronGeometry(1.4, 0)
        : new THREE.BoxGeometry(1.9, 1.9, 1.9),
      new THREE.MeshStandardMaterial({
        color: col,
        emissive: col,
        emissiveIntensity: 0.85,
        roughness: 0.3,
      }),
    );
    mesh.position.copy(pos);
    group.add(mesh);
    crates.set(cd.id, { id: cd.id, mesh, baseY: pos.y });
  });

  // Teleporting Black Hole Anomaly
  const bhGroup = new THREE.Group();
  const bhCore = new THREE.Mesh(
    new THREE.SphereGeometry(2.8, 18, 14),
    new THREE.MeshBasicMaterial({ color: 0x000000 }),
  );
  const bhDisk = new THREE.Mesh(
    new THREE.PlaneGeometry(21, 21),
    new THREE.MeshBasicMaterial({
      map: createBlackHoleDiskTexture(),
      transparent: true,
      opacity: 0.9,
      side: THREE.DoubleSide,
      depthWrite: false,
    }),
  );
  bhDisk.rotation.x = -Math.PI * 0.42;
  const bhHalo = new THREE.Mesh(
    new THREE.TorusGeometry(11.0, 0.14, 8, 36),
    new THREE.MeshBasicMaterial({ color: 0xa855f7, transparent: true, opacity: 0.55 }),
  );
  bhHalo.rotation.x = Math.PI * 0.42;
  const bhRim = new THREE.Mesh(
    new THREE.SphereGeometry(3.2, 16, 12),
    new THREE.MeshBasicMaterial({
      color: 0x7c3aed,
      wireframe: true,
      transparent: true,
      opacity: 0.45,
    }),
  );
  bhGroup.add(bhCore, bhRim, bhDisk, bhHalo);
  group.add(bhGroup);

  const blackHoleWorldPos = new THREE.Vector3();
  const blackHole = {
    group: bhGroup,
    disk: bhDisk,
    rim: bhRim,
    halo: bhHalo,
    worldPos: blackHoleWorldPos,
    placeAtT(tPos: number) {
      const bf = sampler.sample(THREE.MathUtils.clamp(tPos, 0.08, 0.94));
      blackHoleWorldPos.copy(bf.pos).addScaledVector(bf.up, 3.8);
      bhGroup.position.copy(blackHoleWorldPos);
    },
  };
  blackHole.placeAtT(0.36);

  // Scenic background planet + starfield (when not transparent)
  const planet = new THREE.Mesh(
    new THREE.SphereGeometry(165, 32, 22),
    new THREE.MeshStandardMaterial({ color: palette.planetRing, roughness: 0.65, metalness: 0.15 }),
  );
  planet.position.set(220, 180, -1820);
  if (!transparent) {
    group.add(planet);
    const starPos = new Float32Array(1800 * 3);
    for (let i = 0; i < 1800; i++) {
      const theta = cRng() * Math.PI * 2;
      const phi = Math.acos(2 * cRng() - 1);
      const r = 780 + cRng() * 560;
      starPos[i * 3] = r * Math.sin(phi) * Math.cos(theta);
      starPos[i * 3 + 1] = r * Math.cos(phi);
      starPos[i * 3 + 2] = -760 + r * Math.sin(phi) * Math.sin(theta);
    }
    const starGeo = new THREE.BufferGeometry();
    starGeo.setAttribute('position', new THREE.BufferAttribute(starPos, 3));
    group.add(
      new THREE.Points(
        starGeo,
        new THREE.PointsMaterial({ color: 0xe0f2fe, size: 2.2, transparent: true, opacity: 0.85 }),
      ),
    );
  }

  scene.add(group);
  return {
    group,
    palette,
    trackJson,
    sampler,
    trackMat,
    markEmissive,
    planet,
    animatedRings,
    asteroids,
    nebulae,
    crates,
    worms,
    startLightMats,
    blackHole,
    dispose() {
      albedo.dispose();
      markEmissive.dispose();
      nebTex.dispose();
      group.traverse((obj) => {
        if (obj instanceof THREE.Mesh || obj instanceof THREE.Points) {
          obj.geometry.dispose();
          const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
          mats.forEach((m) => m.dispose());
        } else if (obj instanceof THREE.Sprite) {
          obj.material.dispose();
        }
      });
    },
  };
}

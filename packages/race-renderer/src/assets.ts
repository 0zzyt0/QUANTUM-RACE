import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { Prng } from '@quantum-race/shared/prng';
import type { ShipId } from '@quantum-race/shared';
import { POINTS_FRAGMENT, POINTS_VERTEX } from './shaders.js';

type Add = (g: THREE.BufferGeometry, fn: (g: THREE.BufferGeometry) => void) => void;

/** QR-056 hangar designs (original, built from primitives), nose pointing to -Z. */
const DESIGNS: Record<ShipId, (add: Add) => void> = {
  falcon: (add) => {
    add(new THREE.CylinderGeometry(0.32, 0.55, 3.0, 10), (g) => g.rotateX(Math.PI / 2));
    add(new THREE.ConeGeometry(0.32, 1.5, 10), (g) => {
      g.rotateX(-Math.PI / 2);
      g.translate(0, 0, -2.25);
    });
    add(new THREE.BoxGeometry(3.8, 0.07, 1.1), (g) => g.translate(0, -0.05, 0.55));
    add(new THREE.BoxGeometry(1.6, 0.06, 0.5), (g) => g.translate(0, 0.02, -0.7));
    for (const side of [-1, 1]) {
      add(new THREE.BoxGeometry(0.07, 0.7, 0.9), (g) => g.translate(side * 1.9, 0.25, 0.75));
      add(new THREE.CylinderGeometry(0.26, 0.3, 1.2, 10), (g) => {
        g.rotateX(Math.PI / 2);
        g.translate(side * 0.75, -0.08, 1.25);
      });
    }
    add(new THREE.SphereGeometry(0.3, 10, 8), (g) => {
      g.scale(1, 0.65, 1.8);
      g.translate(0, 0.28, -0.75);
    });
  },
  lance: (add) => {
    add(new THREE.CylinderGeometry(0.22, 0.4, 4.2, 10), (g) => g.rotateX(Math.PI / 2));
    add(new THREE.ConeGeometry(0.22, 2.0, 10), (g) => {
      g.rotateX(-Math.PI / 2);
      g.translate(0, 0, -3.1);
    });
    for (const side of [-1, 1]) {
      add(new THREE.BoxGeometry(1.4, 0.05, 0.5), (g) => {
        g.rotateY(side * 0.5);
        g.translate(side * 0.8, 0, -0.6);
      });
      add(new THREE.BoxGeometry(0.05, 0.55, 0.6), (g) => g.translate(side * 0.35, 0.25, 1.8));
    }
    add(new THREE.SphereGeometry(0.22, 10, 8), (g) => {
      g.scale(1, 0.7, 2.2);
      g.translate(0, 0.18, -1.3);
    });
  },
  manta: (add) => {
    add(new THREE.CylinderGeometry(0, 3.0, 4.2, 3), (g) => {
      g.rotateX(-Math.PI / 2);
      g.rotateZ(Math.PI / 2);
      g.scale(1, 0.12, 1);
      g.translate(0, 0, 0.3);
    });
    add(new THREE.SphereGeometry(0.35, 10, 8), (g) => {
      g.scale(1, 0.55, 2.4);
      g.translate(0, 0.15, -0.2);
    });
    for (const side of [-1, 1]) {
      add(new THREE.CylinderGeometry(0.2, 0.24, 0.8, 8), (g) => {
        g.rotateX(Math.PI / 2);
        g.translate(side * 0.5, 0, 1.9);
      });
    }
  },
  hammer: (add) => {
    add(new THREE.BoxGeometry(1.3, 0.8, 3.4), (g) => g.translate(0, 0, 0));
    add(new THREE.BoxGeometry(0.9, 0.55, 0.8), (g) => g.translate(0, 0.1, -2.05));
    for (const side of [-1, 1]) {
      add(new THREE.CylinderGeometry(0.5, 0.55, 2.0, 12), (g) => {
        g.rotateX(Math.PI / 2);
        g.translate(side * 1.25, -0.05, 1.0);
      });
      add(new THREE.BoxGeometry(0.1, 0.1, 1.6), (g) => g.translate(side * 0.75, -0.3, -2.4));
    }
    add(new THREE.SphereGeometry(0.3, 10, 8), (g) => {
      g.scale(1.1, 0.6, 1.4);
      g.translate(0, 0.45, -1.1);
    });
  },
  wasp: (add) => {
    add(new THREE.CylinderGeometry(0.2, 0.36, 2.2, 10), (g) => g.rotateX(Math.PI / 2));
    add(new THREE.ConeGeometry(0.2, 0.9, 10), (g) => {
      g.rotateX(-Math.PI / 2);
      g.translate(0, 0, -1.55);
    });
    add(new THREE.TorusGeometry(1.0, 0.14, 8, 24), (g) => g.translate(0, 0, 1.4));
    for (const side of [-1, 1]) {
      add(new THREE.BoxGeometry(0.06, 0.06, 1.1), (g) => {
        g.rotateZ(side * 0.8);
        g.translate(side * 0.5, 0, 1.0);
      });
      add(new THREE.BoxGeometry(0.9, 0.05, 0.4), (g) => g.translate(side * 0.5, 0, 0.1));
    }
  },
  raven: (add) => {
    add(new THREE.CylinderGeometry(0, 2.4, 4.4, 4), (g) => {
      g.rotateX(-Math.PI / 2);
      g.rotateZ(Math.PI / 4);
      g.scale(1, 0.18, 1);
      g.translate(0, 0, 0.2);
    });
    add(new THREE.CylinderGeometry(0, 0.6, 1.6, 4), (g) => {
      g.rotateX(-Math.PI / 2);
      g.rotateZ(Math.PI / 4);
      g.scale(1, 0.5, 1);
      g.translate(0, 0.18, -0.6);
    });
  },
  trident: (add) => {
    add(new THREE.CylinderGeometry(0.28, 0.45, 3.6, 10), (g) => g.rotateX(Math.PI / 2));
    add(new THREE.ConeGeometry(0.28, 1.3, 10), (g) => {
      g.rotateX(-Math.PI / 2);
      g.translate(0, 0, -2.45);
    });
    for (const side of [-1, 1]) {
      add(new THREE.CylinderGeometry(0.16, 0.24, 3.0, 8), (g) => {
        g.rotateX(Math.PI / 2);
        g.translate(side * 1.3, 0, 0.1);
      });
      add(new THREE.BoxGeometry(1.2, 0.06, 0.7), (g) => g.translate(side * 0.65, 0, 0.5));
    }
    add(new THREE.SphereGeometry(0.26, 10, 8), (g) => {
      g.scale(1, 0.65, 1.8);
      g.translate(0, 0.24, -0.9);
    });
  },
  mule: (add) => {
    add(new THREE.BoxGeometry(1.5, 1.3, 2.4), (g) => g.translate(0, 0, 0.4));
    add(new THREE.SphereGeometry(0.65, 12, 10), (g) => {
      g.scale(1, 0.85, 1.3);
      g.translate(0, 0.05, -1.2);
    });
    for (const side of [-1, 1]) {
      add(new THREE.CylinderGeometry(0.28, 0.32, 0.9, 10), (g) => {
        g.rotateX(Math.PI / 2);
        g.translate(side * 0.5, -0.2, 1.95);
      });
    }
  },
};

/**
 * Original ship meshes (no third-party or game assets), nose pointing to -Z,
 * about the same size so every design fits the same corridor.
 */
export function createShipGeometry(design: ShipId = 'falcon'): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  // Box/Cylinder/Cone/Sphere/Torus all carry position, normal and uv.
  const add: Add = (g, fn) => {
    fn(g);
    parts.push(g);
  };
  (DESIGNS[design] ?? DESIGNS.falcon)(add);
  const merged = mergeGeometries(
    parts.map((g) => g.toNonIndexed()),
    false,
  );
  if (!merged) throw new Error('ship geometry merge failed');
  merged.computeVertexNormals();
  return merged;
}

export function createAsteroidGeometry(prng: Prng): THREE.BufferGeometry {
  const g = new THREE.IcosahedronGeometry(1, 2);
  const pos = g.getAttribute('position') as THREE.BufferAttribute;
  const bumps = Array.from({ length: 6 }, () => ({
    dir: new THREE.Vector3(prng.next() - 0.5, prng.next() - 0.5, prng.next() - 0.5).normalize(),
    amp: 0.12 + prng.next() * 0.25,
  }));
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i).normalize();
    let r = 1;
    for (const b of bumps)
      r += b.amp * Math.pow(Math.max(0, v.dot(b.dir)), 3) * (prng.next() < 0.5 ? -1 : 1);
    r += (prng.next() - 0.5) * 0.08;
    v.multiplyScalar(r);
    pos.setXYZ(i, v.x, v.y, v.z);
  }
  g.computeVertexNormals();
  return g;
}

/** Soft radial sprite generated at runtime (no image files). */
export function createGlowTexture(): THREE.Texture {
  const size = 64;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d') as CanvasRenderingContext2D;
  const g = ctx.createRadialGradient(size / 2, size / 2, 0, size / 2, size / 2, size / 2);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.25, 'rgba(255,255,255,0.75)');
  g.addColorStop(0.6, 'rgba(255,255,255,0.18)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * A pool of additive sprites with per-particle colour, size, alpha and life.
 * Used for engine trails, sparks, explosions and boost streaks.
 */
export class ParticlePool {
  readonly points: THREE.Points;
  private readonly pos: Float32Array;
  private readonly vel: Float32Array;
  private readonly col: Float32Array;
  private readonly size: Float32Array;
  private readonly alpha: Float32Array;
  private readonly life: Float32Array;
  private readonly maxLife: Float32Array;
  private readonly startSize: Float32Array;
  private readonly drag: Float32Array;
  private next = 0;
  readonly material: THREE.ShaderMaterial;

  constructor(
    readonly capacity: number,
    map: THREE.Texture,
  ) {
    this.pos = new Float32Array(capacity * 3);
    this.vel = new Float32Array(capacity * 3);
    this.col = new Float32Array(capacity * 3);
    this.size = new Float32Array(capacity);
    this.alpha = new Float32Array(capacity);
    this.life = new Float32Array(capacity);
    this.maxLife = new Float32Array(capacity);
    this.startSize = new Float32Array(capacity);
    this.drag = new Float32Array(capacity);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute(
      'position',
      new THREE.BufferAttribute(this.pos, 3).setUsage(THREE.DynamicDrawUsage),
    );
    geo.setAttribute(
      'aColor',
      new THREE.BufferAttribute(this.col, 3).setUsage(THREE.DynamicDrawUsage),
    );
    geo.setAttribute(
      'aSize',
      new THREE.BufferAttribute(this.size, 1).setUsage(THREE.DynamicDrawUsage),
    );
    geo.setAttribute(
      'aAlpha',
      new THREE.BufferAttribute(this.alpha, 1).setUsage(THREE.DynamicDrawUsage),
    );
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e7);
    this.material = new THREE.ShaderMaterial({
      uniforms: { uMap: { value: map }, uScale: { value: 400 } },
      vertexShader: POINTS_VERTEX,
      fragmentShader: POINTS_FRAGMENT,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    this.points = new THREE.Points(geo, this.material);
    this.points.frustumCulled = false;
  }

  emit(
    x: number,
    y: number,
    z: number,
    vx: number,
    vy: number,
    vz: number,
    color: THREE.Color,
    size: number,
    lifeS: number,
    drag = 0,
  ): void {
    const i = this.next;
    this.next = (this.next + 1) % this.capacity;
    this.pos.set([x, y, z], i * 3);
    this.vel.set([vx, vy, vz], i * 3);
    this.col.set([color.r, color.g, color.b], i * 3);
    this.startSize[i] = size;
    this.size[i] = size;
    this.life[i] = lifeS;
    this.maxLife[i] = lifeS;
    this.alpha[i] = 1;
    this.drag[i] = drag;
  }

  update(dt: number): void {
    for (let i = 0; i < this.capacity; i++) {
      const life = this.life[i] as number;
      if (life <= 0) {
        if ((this.alpha[i] as number) !== 0) this.alpha[i] = 0;
        continue;
      }
      const l = life - dt;
      this.life[i] = l;
      const k = Math.max(0, l / (this.maxLife[i] as number));
      const damp = Math.max(0, 1 - (this.drag[i] as number) * dt);
      for (let a = 0; a < 3; a++) {
        const j = i * 3 + a;
        this.vel[j] = (this.vel[j] as number) * damp;
        this.pos[j] = (this.pos[j] as number) + (this.vel[j] as number) * dt;
      }
      this.alpha[i] = k * k;
      this.size[i] = (this.startSize[i] as number) * (0.4 + 0.6 * k);
    }
    const geo = this.points.geometry;
    for (const name of ['position', 'aColor', 'aSize', 'aAlpha']) {
      (geo.getAttribute(name) as THREE.BufferAttribute).needsUpdate = true;
    }
  }

  clear(): void {
    this.life.fill(0);
    this.alpha.fill(0);
  }

  dispose(): void {
    this.points.geometry.dispose();
    this.material.dispose();
  }
}

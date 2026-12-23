import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import type { SanitizedMiningPayload } from '@quantum-race/suit-renderers';
import { Mining3DAudioEngine } from './mining3dAudio';
import {
  MINING_3D_SLOT_LAYOUTS,
  createMiningRng,
  resolveMiningAsteroidVisualState,
  sampleQuantaniumExplosion,
  type Mining3DSlotLayout,
  type MiningAsteroidVisualState,
} from './mining3dModels';
import { buildMiningPbrTexturePack, type MiningPbrTexturePack } from './mining3dTextures';

export interface Mining3DSceneProps {
  payload: SanitizedMiningPayload;
  transparent: boolean;
  targetFps: number;
  reducedMotion: boolean;
  audioMuted: boolean;
  audioUnlockNonce: number;
  onFallback2D?: () => void;
}

interface DebrisChunk {
  mesh: THREE.Mesh;
  dir: THREE.Vector3;
  rotSpeed: THREE.Vector3;
  baseScale: number;
}

interface SparkSpec {
  dir: THREE.Vector3;
  speed: number;
  phase: number;
}

interface AsteroidStationRig {
  layout: Mining3DSlotLayout;
  root: THREE.Group;
  shellMesh: THREE.Mesh;
  shellMat: THREE.MeshStandardMaterial;
  goldCoreGroup: THREE.Group;
  goldMat: THREE.MeshStandardMaterial;
  targetRing: THREE.Mesh;
  targetRingMat: THREE.MeshBasicMaterial;
  laserGroup: THREE.Group;
  laserImpactSprite: THREE.Sprite;
  laserSparkPoints: THREE.Points;
  laserSparkSpecs: SparkSpec[];
  explosionGroup: THREE.Group;
  shockwaveMesh: THREE.Mesh;
  shockwaveMat: THREE.MeshBasicMaterial;
  fireballCore: THREE.Sprite;
  fireballOuter: THREE.Sprite;
  debrisChunks: DebrisChunk[];
  debrisMat: THREE.MeshStandardMaterial;
  emberPoints: THREE.Points;
  emberMat: THREE.PointsMaterial;
  emberSpecs: SparkSpec[];
  accentLight: THREE.PointLight;
  visualState: MiningAsteroidVisualState;
  stateEnteredAtSec: number;
}

/**
 * Sculpts a craggy, realistic 3D space asteroid with deterministic 3D ridge noise
 * and recessed impact craters with raised rims (seeded, fully repeatable).
 */
function createSculptedAsteroidGeometry(radius: number, seed: number): THREE.BufferGeometry {
  const rng = createMiningRng(seed);
  const geo = new THREE.IcosahedronGeometry(radius, 3);
  const pos = geo.getAttribute('position');

  // Generate 7 deterministic crater centers on unit sphere
  const craters: Array<{ dir: THREE.Vector3; angularR: number; depth: number }> = [];
  for (let i = 0; i < 7; i++) {
    const theta = rng() * Math.PI * 2;
    const u = rng() * 2 - 1;
    const s = Math.sqrt(Math.max(0, 1 - u * u));
    craters.push({
      dir: new THREE.Vector3(Math.cos(theta) * s, u, Math.sin(theta) * s).normalize(),
      angularR: 0.24 + rng() * 0.26,
      depth: 0.1 + rng() * 0.11,
    });
  }

  // Slight organic triaxial elongation so every asteroid has a unique silhouette
  const sx = 0.88 + rng() * 0.28;
  const sy = 0.8 + rng() * 0.24;
  const sz = 0.86 + rng() * 0.26;
  const phaseA = rng() * 12;
  const phaseB = rng() * 12;
  const phaseC = rng() * 12;

  const v = new THREE.Vector3();
  const dir = new THREE.Vector3();

  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    dir.copy(v).normalize();

    // Multi-octave rocky ridge displacement
    const n1 =
      Math.sin(dir.x * 2.7 + phaseA) *
      Math.cos(dir.y * 2.5 + phaseB) *
      Math.sin(dir.z * 2.9 + phaseC);
    const n2 =
      Math.sin(dir.x * 5.8 - dir.z * 4.4 + phaseB) * Math.cos(dir.y * 6.1 + dir.x * 3.2 + phaseA);
    const n3 = Math.sin(dir.x * 11.4 + dir.y * 10.2 - dir.z * 9.8 + phaseC);

    let disp = 1.0 + n1 * 0.17 + n2 * 0.08 + n3 * 0.032;

    // Carve smooth concave craters with raised ejecta rims
    for (const c of craters) {
      const dist = dir.distanceTo(c.dir);
      if (dist < c.angularR) {
        const u = dist / c.angularR;
        if (u < 0.72) {
          const bowl = Math.cos((u / 0.72) * (Math.PI * 0.5));
          disp -= c.depth * bowl * bowl;
        } else {
          const rimT = (u - 0.72) / 0.28;
          const rim = Math.sin(rimT * Math.PI);
          disp += c.depth * 0.26 * rim;
        }
      }
    }

    pos.setXYZ(
      i,
      dir.x * radius * disp * sx,
      dir.y * radius * disp * sy,
      dir.z * radius * disp * sz,
    );
  }

  pos.needsUpdate = true;
  geo.computeVertexNormals();
  return geo;
}

/** Builds a faceted 24K Gold Nugget crystal cluster revealed inside the winning asteroid. */
function buildGoldCoreCluster(goldMat: THREE.MeshStandardMaterial, seed: number): THREE.Group {
  const rng = createMiningRng(seed ^ 0x777123);
  const group = new THREE.Group();

  const coreGeo = createSculptedAsteroidGeometry(0.68, seed ^ 0x601d);
  const coreMesh = new THREE.Mesh(coreGeo, goldMat);
  group.add(coreMesh);

  // Add crystalline gold spikes jutting from the nugget core
  const crystalGeo = new THREE.OctahedronGeometry(0.32, 0);
  for (let i = 0; i < 9; i++) {
    const mesh = new THREE.Mesh(crystalGeo, goldMat);
    const theta = rng() * Math.PI * 2;
    const phi = (rng() - 0.5) * Math.PI * 0.85;
    const r = 0.42 + rng() * 0.22;
    mesh.position.set(
      Math.cos(theta) * Math.cos(phi) * r,
      Math.sin(phi) * r,
      Math.sin(theta) * Math.cos(phi) * r,
    );
    mesh.scale.set(0.65 + rng() * 0.5, 1.0 + rng() * 0.85, 0.65 + rng() * 0.5);
    mesh.lookAt(mesh.position.clone().multiplyScalar(2));
    group.add(mesh);
  }

  group.visible = false;
  return group;
}

/** Builds twin converging volumetric mining lasers + impact flare + spark fountain. */
function buildExtractionLaserGroup(
  glowSprite: THREE.CanvasTexture,
  seed: number,
): {
  group: THREE.Group;
  impactSprite: THREE.Sprite;
  sparkPoints: THREE.Points;
  sparkSpecs: SparkSpec[];
} {
  const group = new THREE.Group();
  const rng = createMiningRng(seed ^ 0x1a5e4);

  const beamOrigins = [new THREE.Vector3(-2.4, 3.8, 2.2), new THREE.Vector3(2.4, 3.8, 2.2)];
  const target = new THREE.Vector3(0, 0.25, 0.65);

  const outerMat = new THREE.MeshBasicMaterial({
    color: 0x00e5ff,
    transparent: true,
    opacity: 0.42,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const coreMat = new THREE.MeshBasicMaterial({
    color: 0xe0fbff,
    transparent: true,
    opacity: 0.92,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });

  const up = new THREE.Vector3(0, 1, 0);
  for (const origin of beamOrigins) {
    const delta = new THREE.Vector3().subVectors(target, origin);
    const len = delta.length();
    const mid = new THREE.Vector3().addVectors(origin, target).multiplyScalar(0.5);
    const quat = new THREE.Quaternion().setFromUnitVectors(up, delta.clone().normalize());

    const outerBeam = new THREE.Mesh(
      new THREE.CylinderGeometry(0.085, 0.055, len, 10, 1, true),
      outerMat,
    );
    outerBeam.position.copy(mid);
    outerBeam.quaternion.copy(quat);
    group.add(outerBeam);

    const coreBeam = new THREE.Mesh(
      new THREE.CylinderGeometry(0.028, 0.02, len, 8, 1, true),
      coreMat,
    );
    coreBeam.position.copy(mid);
    coreBeam.quaternion.copy(quat);
    group.add(coreBeam);
  }

  const impactSprite = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: glowSprite,
      color: 0x67e8f9,
      transparent: true,
      opacity: 0.95,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  );
  impactSprite.position.copy(target);
  impactSprite.scale.set(1.15, 1.15, 1);
  group.add(impactSprite);

  // Continuous shower of hot extraction sparks
  const sparkCount = 32;
  const positions = new Float32Array(sparkCount * 3);
  const sparkSpecs: SparkSpec[] = [];
  for (let i = 0; i < sparkCount; i++) {
    const dir = new THREE.Vector3(
      (rng() - 0.5) * 1.9,
      0.35 + rng() * 1.4,
      0.4 + rng() * 1.2,
    ).normalize();
    sparkSpecs.push({ dir, speed: 1.4 + rng() * 2.2, phase: rng() });
  }
  const sparkGeo = new THREE.BufferGeometry();
  sparkGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
  const sparkMat = new THREE.PointsMaterial({
    map: glowSprite,
    color: 0xfde047,
    size: 0.24,
    transparent: true,
    opacity: 0.92,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const sparkPoints = new THREE.Points(sparkGeo, sparkMat);
  sparkPoints.position.copy(target);
  group.add(sparkPoints);

  group.visible = false;
  return { group, impactSprite, sparkPoints, sparkSpecs };
}

/** Builds Quantanium detonation VFX: shockwave ring, fireball, 24 rock debris chunks & 64 embers. */
function buildExplosionGroup(
  textures: MiningPbrTexturePack,
  seed: number,
): {
  group: THREE.Group;
  shockwaveMesh: THREE.Mesh;
  shockwaveMat: THREE.MeshBasicMaterial;
  fireballCore: THREE.Sprite;
  fireballOuter: THREE.Sprite;
  debrisChunks: DebrisChunk[];
  debrisMat: THREE.MeshStandardMaterial;
  emberPoints: THREE.Points;
  emberMat: THREE.PointsMaterial;
  emberSpecs: SparkSpec[];
} {
  const rng = createMiningRng(seed ^ 0xba5701);
  const group = new THREE.Group();

  const shockwaveMat = new THREE.MeshBasicMaterial({
    map: textures.shockwaveRing,
    color: 0xff4d79,
    transparent: true,
    opacity: 0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const shockwaveMesh = new THREE.Mesh(new THREE.PlaneGeometry(1.5, 1.5), shockwaveMat);
  group.add(shockwaveMesh);

  const fireballCore = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: textures.glowSprite,
      color: 0xfff3c4,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  );
  group.add(fireballCore);

  const fireballOuter = new THREE.Sprite(
    new THREE.SpriteMaterial({
      map: textures.glowSprite,
      color: 0xff2a5f,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  );
  group.add(fireballOuter);

  const debrisMat = new THREE.MeshStandardMaterial({
    map: textures.rockAlbedo,
    bumpMap: textures.rockBump,
    bumpScale: 0.1,
    roughness: 0.78,
    metalness: 0.2,
    emissive: new THREE.Color(0xff2055),
    emissiveMap: textures.quantaniumEmissive,
    emissiveIntensity: 1.5,
  });

  const chunkGeo = new THREE.DodecahedronGeometry(0.24, 0);
  const debrisChunks: DebrisChunk[] = [];
  for (let i = 0; i < 24; i++) {
    const mesh = new THREE.Mesh(chunkGeo, debrisMat);
    const theta = rng() * Math.PI * 2;
    const u = rng() * 2 - 1;
    const s = Math.sqrt(Math.max(0, 1 - u * u));
    const dir = new THREE.Vector3(Math.cos(theta) * s, u * 0.85, Math.sin(theta) * s).normalize();
    const baseScale = 0.55 + rng() * 1.1;
    mesh.scale.set(
      baseScale * (0.8 + rng() * 0.5),
      baseScale * (0.7 + rng() * 0.5),
      baseScale * (0.8 + rng() * 0.5),
    );
    group.add(mesh);
    debrisChunks.push({
      mesh,
      dir,
      rotSpeed: new THREE.Vector3((rng() - 0.5) * 6.5, (rng() - 0.5) * 6.5, (rng() - 0.5) * 6.5),
      baseScale,
    });
  }

  const emberCount = 64;
  const emberPos = new Float32Array(emberCount * 3);
  const emberSpecs: SparkSpec[] = [];
  for (let i = 0; i < emberCount; i++) {
    const theta = rng() * Math.PI * 2;
    const u = rng() * 2 - 1;
    const s = Math.sqrt(Math.max(0, 1 - u * u));
    const dir = new THREE.Vector3(Math.cos(theta) * s, u, Math.sin(theta) * s).normalize();
    emberSpecs.push({ dir, speed: 1.6 + rng() * 3.4, phase: rng() });
  }
  const emberGeo = new THREE.BufferGeometry();
  emberGeo.setAttribute('position', new THREE.BufferAttribute(emberPos, 3));
  const emberMat = new THREE.PointsMaterial({
    map: textures.glowSprite,
    color: 0xff8a3d,
    size: 0.3,
    transparent: true,
    opacity: 0,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const emberPoints = new THREE.Points(emberGeo, emberMat);
  group.add(emberPoints);

  group.visible = false;
  return {
    group,
    shockwaveMesh,
    shockwaveMat,
    fireballCore,
    fireballOuter,
    debrisChunks,
    debrisMat,
    emberPoints,
    emberMat,
    emberSpecs,
  };
}

function setShellEmissiveMap(mat: THREE.MeshStandardMaterial, map: THREE.Texture | null) {
  if (mat.emissiveMap !== map) {
    mat.emissiveMap = map;
    mat.needsUpdate = true;
  }
}

/**
 * Lazy-loaded Three.js PBR 3D stage for Minería Loca (`SQP-053`).
 * Renders 6 sculpted cratered asteroids with volumetric extraction lasers,
 * physical Quantanium explosions + debris + shockwaves, and 24K Gold Nugget reveals.
 * Strictly read-only & secrecy-safe: receives only `SanitizedMiningPayload`.
 */
export function Mining3DScene({
  payload,
  transparent,
  targetFps,
  reducedMotion,
  audioMuted,
  audioUnlockNonce,
  onFallback2D,
}: Mining3DSceneProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const payloadRef = useRef(payload);
  payloadRef.current = payload;
  const reducedMotionRef = useRef(reducedMotion);
  reducedMotionRef.current = reducedMotion;
  const audioRef = useRef<Mining3DAudioEngine | null>(null);

  useEffect(() => {
    audioRef.current?.setMuted(audioMuted);
  }, [audioMuted]);

  useEffect(() => {
    if (audioUnlockNonce > 0) {
      audioRef.current?.unlock();
    }
  }, [audioUnlockNonce]);

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    const audio = new Mining3DAudioEngine();
    audio.setMuted(audioMuted);
    if (!audioMuted) audio.unlock();
    audioRef.current = audio;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: true,
        alpha: true,
        powerPreference: 'high-performance',
      });
    } catch {
      onFallback2D?.();
      return () => {
        audio.dispose();
        audioRef.current = null;
      };
    }

    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setClearColor(0x040914, transparent ? 0 : 1);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.18;
    renderer.domElement.className = 'ov-mining3d-canvas';
    host.appendChild(renderer.domElement);

    const onContextLost = (ev: Event) => {
      ev.preventDefault();
      onFallback2D?.();
    };
    renderer.domElement.addEventListener('webglcontextlost', onContextLost, false);

    const scene = new THREE.Scene();
    const pmrem = new THREE.PMREMGenerator(renderer);
    const envTarget = pmrem.fromScene(new RoomEnvironment(), 0.04);
    scene.environment = envTarget.texture;

    const camera = new THREE.PerspectiveCamera(40, 16 / 9, 0.1, 100);
    const baseCamPos = new THREE.Vector3(0, 0, 11.4);
    camera.position.copy(baseCamPos);
    camera.lookAt(0, 0, 0);

    // Space lighting rig: crisp starlight key + warm rim + cool nebula fill
    const hemi = new THREE.HemisphereLight(0xbce7ff, 0x101828, 0.72);
    scene.add(hemi);

    const keyLight = new THREE.DirectionalLight(0xeef8ff, 2.35);
    keyLight.position.set(6, 8, 9);
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0xffb454, 1.15);
    rimLight.position.set(-8, -4, -6);
    scene.add(rimLight);

    const fillLight = new THREE.DirectionalLight(0x38bdf8, 0.85);
    fillLight.position.set(-7, 5, 5);
    scene.add(fillLight);

    const seed = payloadRef.current.cosmeticSeed ?? 20261222;
    const textures = buildMiningPbrTexturePack(seed);

    // Optional deep-space starfield when non-transparent
    let starPoints: THREE.Points | null = null;
    if (!transparent) {
      const sRng = createMiningRng(seed ^ 0x57a4);
      const starCount = 320;
      const starPos = new Float32Array(starCount * 3);
      for (let i = 0; i < starCount; i++) {
        starPos[i * 3] = (sRng() - 0.5) * 34;
        starPos[i * 3 + 1] = (sRng() - 0.5) * 20;
        starPos[i * 3 + 2] = -6 - sRng() * 14;
      }
      const sGeo = new THREE.BufferGeometry();
      sGeo.setAttribute('position', new THREE.BufferAttribute(starPos, 3));
      const sMat = new THREE.PointsMaterial({
        map: textures.glowSprite,
        color: 0xcbe8ff,
        size: 0.14,
        transparent: true,
        opacity: 0.75,
        depthWrite: false,
      });
      starPoints = new THREE.Points(sGeo, sMat);
      scene.add(starPoints);
    }

    // Build all 6 asteroid station rigs deterministically (100% blind to hidden content!)
    const stations: AsteroidStationRig[] = MINING_3D_SLOT_LAYOUTS.map((layout) => {
      const slotSeed = seed + layout.slot * 9973;
      const root = new THREE.Group();
      root.position.set(layout.x, layout.y, layout.z);
      scene.add(root);

      const shellGeo = createSculptedAsteroidGeometry(layout.baseRadius, slotSeed);
      const shellMat = new THREE.MeshStandardMaterial({
        map: textures.rockAlbedo,
        bumpMap: textures.rockBump,
        bumpScale: 0.14,
        roughnessMap: textures.rockRoughness,
        roughness: 0.88,
        metalness: 0.16,
        color: new THREE.Color(0xcbd5e1),
        emissive: new THREE.Color(0x000000),
        emissiveIntensity: 0,
        transparent: true,
        opacity: 1,
      });
      const shellMesh = new THREE.Mesh(shellGeo, shellMat);
      root.add(shellMesh);

      const goldMat = new THREE.MeshStandardMaterial({
        color: new THREE.Color(0xffc93c),
        metalness: 0.96,
        roughness: 0.14,
        emissive: new THREE.Color(0xff9f1a),
        emissiveIntensity: 0.55,
        envMapIntensity: 2.2,
      });
      const goldCoreGroup = buildGoldCoreCluster(goldMat, slotSeed);
      root.add(goldCoreGroup);

      const targetRingMat = new THREE.MeshBasicMaterial({
        color: 0x00e5a0,
        transparent: true,
        opacity: 0.0,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const targetRing = new THREE.Mesh(
        new THREE.RingGeometry(layout.baseRadius * 1.24, layout.baseRadius * 1.33, 48),
        targetRingMat,
      );
      root.add(targetRing);

      const laser = buildExtractionLaserGroup(textures.glowSprite, slotSeed);
      root.add(laser.group);

      const explosion = buildExplosionGroup(textures, slotSeed);
      root.add(explosion.group);

      const accentLight = new THREE.PointLight(0x00e5ff, 0, 7.5, 2);
      accentLight.position.set(0, 0.2, 1.35);
      root.add(accentLight);

      return {
        layout,
        root,
        shellMesh,
        shellMat,
        goldCoreGroup,
        goldMat,
        targetRing,
        targetRingMat,
        laserGroup: laser.group,
        laserImpactSprite: laser.impactSprite,
        laserSparkPoints: laser.sparkPoints,
        laserSparkSpecs: laser.sparkSpecs,
        explosionGroup: explosion.group,
        shockwaveMesh: explosion.shockwaveMesh,
        shockwaveMat: explosion.shockwaveMat,
        fireballCore: explosion.fireballCore,
        fireballOuter: explosion.fireballOuter,
        debrisChunks: explosion.debrisChunks,
        debrisMat: explosion.debrisMat,
        emberPoints: explosion.emberPoints,
        emberMat: explosion.emberMat,
        emberSpecs: explosion.emberSpecs,
        accentLight,
        visualState: 'idle',
        stateEnteredAtSec: 0,
      };
    });

    const handleResize = () => {
      const w = Math.max(320, host.clientWidth || window.innerWidth || 1280);
      const h = Math.max(240, host.clientHeight || window.innerHeight || 720);
      renderer.setSize(w, h, false);
      const aspect = w / h;
      camera.aspect = aspect;
      // Pull camera back gracefully on narrower viewports so all 6 asteroids stay framed
      const targetZ = aspect < 1.35 ? 11.4 * (1.35 / Math.max(0.7, aspect)) : 11.4;
      baseCamPos.set(0, 0, Math.min(18.5, targetZ));
      camera.updateProjectionMatrix();
    };
    handleResize();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(handleResize) : null;
    ro?.observe(host);
    window.addEventListener('resize', handleResize);

    const frameIntervalMs = 1000 / Math.max(15, Math.min(60, targetFps || 60));
    let lastRenderMs = 0;
    let rafId = 0;
    const startSec = performance.now() / 1000;
    let prevLaserActive = false;

    const animate = (nowMs: number) => {
      rafId = window.requestAnimationFrame(animate);
      if (nowMs - lastRenderMs < frameIntervalMs - 1) return;
      const dt = Math.min(0.05, Math.max(0.004, (nowMs - lastRenderMs) / 1000 || 0.016));
      lastRenderMs = nowMs;

      const t = nowMs / 1000 - startSec;
      const snap = payloadRef.current;
      const reduced = reducedMotionRef.current;

      let anyDrilling = false;
      let triggeredQuantanium = false;
      let triggeredGold = false;
      let triggeredEmpty = false;
      let maxTrauma = 0;

      for (const st of stations) {
        const ast = snap.asteroids.find((a) => a.slot === st.layout.slot);
        const nextState: MiningAsteroidVisualState = ast
          ? resolveMiningAsteroidVisualState(ast, snap.phase)
          : 'idle';

        if (nextState !== st.visualState) {
          st.visualState = nextState;
          st.stateEnteredAtSec = t;
          if (nextState === 'quantanium_detonate') triggeredQuantanium = true;
          else if (nextState === 'gold_burst') triggeredGold = true;
          else if (nextState === 'empty_crumble') triggeredEmpty = true;
        }

        const elapsed = Math.max(0, t - st.stateEnteredAtSec);
        const motionScale = reduced ? 0.25 : 1.0;

        // Organic zero-G hover drift
        const bobY = Math.sin(t * 1.15 + st.layout.bobPhase) * 0.08 * motionScale;
        st.root.position.set(st.layout.x, st.layout.y + bobY, st.layout.z);

        // Reset visibility defaults per mode
        st.laserGroup.visible = nextState === 'drilling';
        st.goldCoreGroup.visible = nextState === 'gold_burst';
        st.explosionGroup.visible = nextState === 'quantanium_detonate';

        if (nextState === 'drilling') {
          anyDrilling = true;
          // High-energy vibration under dual mining lasers
          if (!reduced) {
            st.shellMesh.position.set(
              Math.sin(t * 58 + st.layout.slot) * 0.045,
              Math.cos(t * 64 + st.layout.slot * 2) * 0.045,
              0,
            );
          } else {
            st.shellMesh.position.set(0, 0, 0);
          }
          st.shellMesh.visible = true;
          st.shellMesh.scale.setScalar(1);
          st.shellMat.opacity = 1;
          st.shellMat.color.setHex(0xdbeafe);
          setShellEmissiveMap(st.shellMat, null);
          st.shellMat.emissive.setHex(0x0ea5e9);
          st.shellMat.emissiveIntensity = 0.28 + Math.sin(t * 18) * 0.14;

          st.targetRingMat.color.setHex(0x22d3ee);
          st.targetRingMat.opacity = 0.65 + Math.sin(t * 12) * 0.22;
          st.targetRing.rotation.z = t * 1.9 * motionScale;

          st.accentLight.color.setHex(0x22d3ee);
          st.accentLight.intensity = 3.2 + Math.sin(t * 24) * 0.8;

          // Animate laser impact flare & hot sparks fountain
          const flare = 1.05 + Math.sin(t * 36 + st.layout.slot) * 0.28;
          st.laserImpactSprite.scale.set(flare, flare, 1);
          const posAttr = st.laserSparkPoints.geometry.getAttribute(
            'position',
          ) as THREE.BufferAttribute;
          for (let i = 0; i < st.laserSparkSpecs.length; i++) {
            const sp = st.laserSparkSpecs[i]!;
            const life = (t * sp.speed + sp.phase) % 1;
            posAttr.setXYZ(
              i,
              sp.dir.x * life * 1.25,
              sp.dir.y * life * 1.25 - life * life * 0.35,
              sp.dir.z * life * 1.05,
            );
          }
          posAttr.needsUpdate = true;
        } else if (nextState === 'quantanium_detonate') {
          const ex = sampleQuantaniumExplosion(elapsed);
          maxTrauma = Math.max(maxTrauma, ex.cameraTrauma);

          // Shell flashes volatile crimson then shatters cleanly at ~0.12s
          if (elapsed < 0.14) {
            st.shellMesh.visible = true;
            st.shellMesh.scale.setScalar(1 + elapsed * 1.5);
            st.shellMat.opacity = Math.max(0, 1 - elapsed / 0.14);
            setShellEmissiveMap(st.shellMat, textures.quantaniumEmissive);
            st.shellMat.emissive.setHex(0xff2a5f);
            st.shellMat.emissiveIntensity = 4.5;
          } else {
            st.shellMesh.visible = false;
          }

          st.targetRingMat.color.setHex(0xff3b5c);
          st.targetRingMat.opacity = Math.max(0, 0.45 * (1 - ex.burstT));

          // Expanding 3D plasma shockwave ring
          st.shockwaveMesh.scale.setScalar(ex.shockwaveScale);
          st.shockwaveMat.opacity = ex.shockwaveOpacity;

          // Layered volumetric fireball
          st.fireballCore.scale.setScalar(ex.fireballScale * 0.95);
          (st.fireballCore.material as THREE.SpriteMaterial).opacity = ex.fireballOpacity;
          st.fireballOuter.scale.setScalar(ex.fireballScale * 1.55);
          (st.fireballOuter.material as THREE.SpriteMaterial).opacity = ex.fireballOpacity * 0.85;

          // Spinning hot rocky debris chunks blasting radially outward
          st.debrisMat.emissiveIntensity = 0.7 + ex.flashIntensity * 3.0 + Math.sin(t * 7) * 0.25;
          for (const chunk of st.debrisChunks) {
            const dist = ex.debrisDistance * (0.45 + chunk.baseScale * 0.42);
            chunk.mesh.position.copy(chunk.dir).multiplyScalar(dist);
            chunk.mesh.rotation.x += chunk.rotSpeed.x * dt * motionScale;
            chunk.mesh.rotation.y += chunk.rotSpeed.y * dt * motionScale;
            chunk.mesh.rotation.z += chunk.rotSpeed.z * dt * motionScale;
          }

          // Glowing embers cloud
          st.emberMat.opacity = Math.max(0, 1 - elapsed / 2.6);
          const ePos = st.emberPoints.geometry.getAttribute('position') as THREE.BufferAttribute;
          for (let i = 0; i < st.emberSpecs.length; i++) {
            const sp = st.emberSpecs[i]!;
            const dist = (1 - Math.exp(-elapsed * 1.9)) * sp.speed * 1.05;
            ePos.setXYZ(i, sp.dir.x * dist, sp.dir.y * dist, sp.dir.z * dist);
          }
          ePos.needsUpdate = true;

          // Blinding crimson-orange detonation point light
          st.accentLight.color.setHex(0xff3b5c);
          st.accentLight.intensity = 1.6 + ex.flashIntensity * 14.0;
        } else if (nextState === 'gold_burst') {
          const revealT = Math.min(1, elapsed / 0.85);
          const ease = 1 - Math.pow(1 - revealT, 3);

          // Rocky outer shell cracks wide with glowing golden veins & fades to reveal the 24K core
          st.shellMesh.visible = true;
          st.shellMesh.position.set(0, 0, 0);
          st.shellMesh.scale.setScalar(1 + ease * 0.24);
          st.shellMat.opacity = Math.max(0.28, 1 - ease * 0.72);
          st.shellMat.color.setHex(0x8a6d3b);
          setShellEmissiveMap(st.shellMat, textures.goldEmissive);
          st.shellMat.emissive.setHex(0xffb020);
          st.shellMat.emissiveIntensity = 1.8 + Math.sin(t * 5) * 0.45;

          // Gleaming 24K Gold Nugget crystal core grows & spins proudly
          st.goldCoreGroup.scale.setScalar(0.35 + ease * 0.82);
          st.goldCoreGroup.rotation.y = t * 0.85 * motionScale;
          st.goldCoreGroup.rotation.x = Math.sin(t * 0.6) * 0.22 * motionScale;
          st.goldMat.emissiveIntensity = 0.5 + Math.sin(t * 4.5) * 0.18;

          st.targetRingMat.color.setHex(0xffc93c);
          st.targetRingMat.opacity = 0.62 + Math.sin(t * 5) * 0.18;
          st.targetRing.rotation.z = -t * 0.9 * motionScale;

          st.accentLight.color.setHex(0xffb830);
          st.accentLight.intensity = 5.2 + Math.sin(t * 6) * 1.1;
        } else if (nextState === 'empty_crumble') {
          const crumbleT = Math.min(1, elapsed / 0.7);
          st.shellMesh.visible = true;
          st.shellMesh.position.set(0, 0, 0);
          st.shellMesh.scale.setScalar(1 - crumbleT * 0.16);
          st.shellMat.opacity = Math.max(0.46, 1 - crumbleT * 0.54);
          st.shellMat.color.setHex(0x526072);
          setShellEmissiveMap(st.shellMat, null);
          st.shellMat.emissive.setHex(0x000000);
          st.shellMat.emissiveIntensity = 0;

          st.targetRingMat.opacity = 0.08;
          st.accentLight.intensity = 0.15;
        } else {
          // `idle` or `targeting` (100% blind to hidden content!)
          st.shellMesh.visible = true;
          st.shellMesh.position.set(0, 0, 0);
          st.shellMesh.scale.setScalar(1);
          st.shellMat.opacity = 1;
          st.shellMat.color.setHex(0xcbd5e1);
          setShellEmissiveMap(st.shellMat, null);
          st.shellMat.emissive.setHex(0x000000);
          st.shellMat.emissiveIntensity = 0;

          if (nextState === 'targeting') {
            st.targetRingMat.color.setHex(0x00e5a0);
            st.targetRingMat.opacity = 0.34 + Math.sin(t * 3.5 + st.layout.slot) * 0.14;
            st.targetRing.rotation.z = t * 0.55 * motionScale;
            st.accentLight.color.setHex(0x00e5a0);
            st.accentLight.intensity = 1.1;
          } else {
            st.targetRingMat.opacity = 0.06;
            st.accentLight.intensity = 0;
          }
        }

        // Smooth zero-G asteroid rotation
        st.shellMesh.rotation.x += st.layout.spinX * dt * motionScale;
        st.shellMesh.rotation.y += st.layout.spinY * dt * motionScale;
        st.shellMesh.rotation.z += st.layout.spinZ * dt * motionScale;
      }

      // Procedural SFX transitions
      if (anyDrilling && !prevLaserActive) {
        audio.startLaserHum();
      } else if (!anyDrilling && prevLaserActive) {
        audio.stopLaserHum();
      }
      prevLaserActive = anyDrilling;

      if (triggeredQuantanium) audio.playQuantaniumDetonation();
      if (triggeredGold) audio.playGoldDiscovery();
      else if (triggeredEmpty && !triggeredQuantanium) audio.playEmptyFracture();

      // Subtle camera shake on Quantanium explosion (respects reducedMotion)
      if (maxTrauma > 0.01 && !reduced) {
        const amp = maxTrauma * 0.26;
        camera.position.set(
          baseCamPos.x + Math.sin(t * 47) * amp,
          baseCamPos.y + Math.cos(t * 53) * amp,
          baseCamPos.z,
        );
      } else {
        camera.position.copy(baseCamPos);
      }
      camera.lookAt(0, 0, 0);

      if (starPoints && !reduced) {
        starPoints.rotation.z = t * 0.012;
      }

      renderer.render(scene, camera);
    };

    rafId = window.requestAnimationFrame(animate);

    return () => {
      window.cancelAnimationFrame(rafId);
      ro?.disconnect();
      window.removeEventListener('resize', handleResize);
      renderer.domElement.removeEventListener('webglcontextlost', onContextLost);
      audio.dispose();
      audioRef.current = null;
      textures.dispose();
      envTarget.dispose();
      pmrem.dispose();

      scene.traverse((obj) => {
        if (obj instanceof THREE.Mesh || obj instanceof THREE.Points) {
          obj.geometry.dispose();
          const mat = obj.material;
          if (Array.isArray(mat)) mat.forEach((m) => m.dispose());
          else mat.dispose();
        } else if (obj instanceof THREE.Sprite) {
          obj.material.dispose();
        }
      });

      renderer.dispose();
      if (renderer.domElement.parentNode === host) {
        host.removeChild(renderer.domElement);
      }
    };
  }, [transparent, targetFps, onFallback2D]);

  return <div ref={hostRef} className="ov-mining3d-canvas-host" aria-hidden />;
}

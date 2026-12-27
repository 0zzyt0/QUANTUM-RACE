import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import {
  buildCanonicalTrackJson,
  createDeterministicRng,
  interpolateRaceFrames,
  RACE_INTERPOLATION_DELAY_MS,
  resolveEffectiveMusicTrack,
  sortInterpolatedStandings,
  type InterpolatedPilotState,
  type RaceCameraMode,
  type RaceDegradationProfile,
  type RaceFrameBuffer,
  type RaceLiveEvent,
  type RaceLiveFrame,
  type RaceMusicTrackId,
  type SanitizedRaceLiveSnapshot,
  takeNewRaceEvents,
} from '@quantum-race/suit-renderers';
import { QuantumRaceAudioEngine } from './audio3d';
import { buildShip3D, type Ship3DInstance } from './ships3d';
import { buildOpenRaceWorld3D, type OpenRaceWorld3D, type TrackFrameSample } from './tracks3d';

export interface QuantumRace3DStageProps {
  snapshot: SanitizedRaceLiveSnapshot;
  /** Optional multi-frame ring buffer fed directly from WS/demo without 10 Hz React re-renders (`SQP-083`). */
  frameBuffer?: RaceFrameBuffer | null;
  prevFrame: RaceLiveFrame | null;
  nextFrame: RaceLiveFrame | null;
  /** Timestamp (performance.now()) when `nextFrame` arrived, for smooth 100-150 ms buffered interpolation. */
  frameReceivedAtMs: number;
  /** Authoritative discrete events accumulated for the current race (deduplicated by caller). */
  events: readonly RaceLiveEvent[];
  /**
   * Events accepted for this race so far, including those the caller already dropped
   * from the front of `events`. `events` holds the last `events.length` of them.
   * Defaults to `events.length` (nothing dropped).
   */
  eventsTotal?: number;
  /** Authoritative finish ranks keyed by pilot slot (derived strictly from `finish` events). */
  finishRankBySlot: ReadonlyMap<number, number>;
  cameraMode: RaceCameraMode;
  /** Selected race music (`'auto'`, `'off'`, or any of the 10 built-in Hyper-Chiptune anthems). */
  musicTrack: RaceMusicTrackId;
  transparent: boolean;
  targetFps: number;
  reducedMotion: boolean;
  degradation: RaceDegradationProfile;
  audioMuted: boolean;
  musicMuted: boolean;
  /** Incrementing nonce from user gesture to unlock Web Audio safely. */
  audioUnlockNonce: number;
  /** Optional callback invoked when the camera-focused pilot's nebula mist veil status changes. */
  onNebulaVeilChange?: (inNebula: boolean, mistColor: string) => void;
  /** Invoked when sustained FPS < 30 across 2 consecutive 2 s windows (steps degradation ladder up). */
  onDegrade?: () => void;
  /** Invoked if WebGL context cannot be created or is unrecoverably lost (triggers 2D fallback). */
  onFallback2D?: () => void;
}

interface ActiveBurst {
  mesh: THREE.Points;
  velocities: Float32Array;
  age: number;
  life: number;
}

interface ActiveWormLatch {
  crater: number;
  slots: readonly number[];
  untilTick: number;
}

interface ActiveMissileVisual {
  mesh: THREE.Mesh;
  fromSlot: number;
  targetSlot: number;
  startTick: number;
  hitTick: number;
}

const WORLD_UP = new THREE.Vector3(0, 1, 0);
const Z_AXIS = new THREE.Vector3(0, 0, 1);
const TURBO_TRAIL_COLOR = new THREE.Color(0x38bdf8);
const STREAK_CRUISE_COLOR = new THREE.Color(0xbae6fd);
const STREAK_TURBO_COLOR = new THREE.Color(0x38bdf8);
const SPEED_STREAK_COUNT = 72;

function createTrackSampleScratch(): TrackFrameSample {
  return {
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
  };
}

function updateShipTrail(
  ship: Ship3DInstance,
  rearPos: THREE.Vector3,
  rightVec: THREE.Vector3,
  turboActive: boolean,
  particleScale: number,
): void {
  if (particleScale <= 0.05) {
    ship.trailMesh.visible = false;
    return;
  }
  ship.trailMesh.visible = true;
  const count = ship.trailCount;
  const maxPts = Math.max(8, Math.round(count * Math.min(1, particleScale)));
  ship.trailHead = (ship.trailHead - 1 + count) % count;
  const h3 = ship.trailHead * 3;
  ship.trailPosRing[h3] = rearPos.x;
  ship.trailPosRing[h3 + 1] = rearPos.y;
  ship.trailPosRing[h3 + 2] = rearPos.z;
  ship.trailRightRing[h3] = rightVec.x;
  ship.trailRightRing[h3 + 1] = rightVec.y;
  ship.trailRightRing[h3 + 2] = rightVec.z;
  ship.trailFilled = Math.min(maxPts, ship.trailFilled + 1);

  const posAttr = ship.trailGeo.getAttribute('position') as THREE.BufferAttribute;
  const colAttr = ship.trailGeo.getAttribute('color') as THREE.BufferAttribute;
  const posArr = posAttr.array as Float32Array;
  const colArr = colAttr.array as Float32Array;
  const widthBase = turboActive ? 1.28 : 0.68;
  const col = turboActive ? TURBO_TRAIL_COLOR : ship.accentColor;
  const cr = col.r;
  const cg = col.g;
  const cb = col.b;
  const invSpan = 1 / Math.max(1, count - 1);
  const lastFilled = Math.max(0, ship.trailFilled - 1);

  for (let i = 0; i < count; i++) {
    const slot = (ship.trailHead + Math.min(i, lastFilled)) % count;
    const s3 = slot * 3;
    const px = ship.trailPosRing[s3]!;
    const py = ship.trailPosRing[s3 + 1]!;
    const pz = ship.trailPosRing[s3 + 2]!;
    const rxVec = ship.trailRightRing[s3]!;
    const ryVec = ship.trailRightRing[s3 + 1]!;
    const rzVec = ship.trailRightRing[s3 + 2]!;

    const fade = Math.max(0, 1 - i * invSpan);
    const halfW = widthBase * fade;
    const v6 = i * 6;

    posArr[v6] = px - rxVec * halfW;
    posArr[v6 + 1] = py - ryVec * halfW;
    posArr[v6 + 2] = pz - rzVec * halfW;
    posArr[v6 + 3] = px + rxVec * halfW;
    posArr[v6 + 4] = py + ryVec * halfW;
    posArr[v6 + 5] = pz + rzVec * halfW;

    const rFade = cr * fade;
    const gFade = cg * fade;
    const bFade = cb * fade;
    colArr[v6] = rFade;
    colArr[v6 + 1] = gFade;
    colArr[v6 + 2] = bFade;
    colArr[v6 + 3] = rFade;
    colArr[v6 + 4] = gFade;
    colArr[v6 + 5] = bFade;
  }
  posAttr.needsUpdate = true;
  colAttr.needsUpdate = true;
}

/**
 * Pure-presentation Three.js PBR 3D stage for Quantum Race (`ADR-0024` / `proto: 1`).
 *
 * Architectural guarantees:
 * - Zero parallel JS simulation/physics: every ship position `(s, lat)` is strictly
 *   interpolated from authoritative 10 Hz frames (120 ms buffer, clamped [0, 1]).
 * - Podium & finish ordering come strictly from `finish` events (`finishRankBySlot`).
 * - Fixed horizon (`WORLD_UP = (0, 1, 0)`) through the 360° vertical helical loop.
 * - Honors `reducedMotion` (static global camera, instant cuts, zero camera shake).
 * - Implements the 5-step non-oscillating GPU degradation watchdog (<30 fps -> step).
 * - Strictly stops engine audio (`0.0`) on `finished`, `idle`, and `lobby` phases.
 */
export function QuantumRace3DStage(props: QuantumRace3DStageProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const propsRef = useRef(props);
  propsRef.current = props;

  const audioRef = useRef<QuantumRaceAudioEngine | null>(null);

  // Sync audio mute/unlock without tearing down WebGL context
  useEffect(() => {
    const audio = audioRef.current;
    if (!audio) return;
    audio.setMuted(props.audioMuted);
    audio.setMusicMuted(props.musicMuted);
  }, [props.audioMuted, props.musicMuted]);

  useEffect(() => {
    if (props.audioUnlockNonce <= 0) return;
    audioRef.current?.unlock();
  }, [props.audioUnlockNonce]);

  const trackKey = `${props.snapshot.track.system}:${props.snapshot.track.variant}:${props.snapshot.cosmeticSeed}:${props.transparent ? 1 : 0}`;

  useEffect(() => {
    const host = hostRef.current;
    if (!host) return;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: true,
        alpha: propsRef.current.transparent,
        powerPreference: 'high-performance',
      });
    } catch {
      propsRef.current.onFallback2D?.();
      return;
    }

    const initW = Math.max(320, host.clientWidth || 1280);
    const initH = Math.max(180, host.clientHeight || 720);
    renderer.setSize(initW, initH, false);
    renderer.setPixelRatio(
      Math.min(window.devicePixelRatio || 1, propsRef.current.degradation.dprCap),
    );
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.02;
    renderer.shadowMap.enabled = propsRef.current.degradation.shadows;
    renderer.shadowMap.type = THREE.PCFShadowMap;
    renderer.domElement.className = 'ov-race3d-canvas';
    renderer.domElement.tabIndex = 0;

    host.innerHTML = '';
    host.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const pmrem = new THREE.PMREMGenerator(renderer);
    const envTarget = pmrem.fromScene(new RoomEnvironment(), 0.04);
    scene.environment = envTarget.texture;
    scene.environmentIntensity = 0.72;

    const snap0 = propsRef.current.snapshot;
    const trackJson = buildCanonicalTrackJson(snap0.track.system, snap0.track.variant);
    const world: OpenRaceWorld3D = buildOpenRaceWorld3D(
      scene,
      trackJson,
      snap0.cosmeticSeed,
      propsRef.current.transparent,
    );

    if (!propsRef.current.transparent) {
      scene.background = new THREE.Color(world.palette.fogColor);
      scene.fog = new THREE.FogExp2(world.palette.fogColor, 0.00055);
    } else {
      scene.background = null;
      scene.fog = null;
      renderer.setClearColor(0x000000, 0);
    }

    const hemiLight = new THREE.HemisphereLight(
      world.palette.hemiSky,
      world.palette.hemiGround,
      0.88,
    );
    scene.add(hemiLight);

    const sunLight = new THREE.DirectionalLight(world.palette.sunColor, 1.85);
    sunLight.position.set(160, 290, 120);
    sunLight.castShadow = propsRef.current.degradation.shadows;
    sunLight.shadow.mapSize.set(512, 512);
    sunLight.shadow.camera.near = 20;
    sunLight.shadow.camera.far = 420;
    sunLight.shadow.camera.left = -95;
    sunLight.shadow.camera.right = 95;
    sunLight.shadow.camera.top = 95;
    sunLight.shadow.camera.bottom = -95;
    scene.add(sunLight);
    scene.add(sunLight.target);

    const camera = new THREE.PerspectiveCamera(60, initW / initH, 0.8, 3600);
    camera.up.copy(WORLD_UP);
    scene.add(camera);

    // 3D Quantum Warp Speed Streaks (camera-local cylindrical tunnel, 1 draw call, zero allocations)
    const streakRng = createDeterministicRng((snap0.cosmeticSeed ^ 0x9e3779b9) >>> 0);
    const streakRadialX = new Float32Array(SPEED_STREAK_COUNT);
    const streakRadialY = new Float32Array(SPEED_STREAK_COUNT);
    const streakZ = new Float32Array(SPEED_STREAK_COUNT);
    const streakPositions = new Float32Array(SPEED_STREAK_COUNT * 6);
    for (let i = 0; i < SPEED_STREAK_COUNT; i++) {
      const ang = streakRng() * Math.PI * 2;
      const rad = 5.4 + streakRng() * 11.5;
      streakRadialX[i] = Math.cos(ang) * rad;
      streakRadialY[i] = Math.sin(ang) * rad * 0.64;
      streakZ[i] = -6 - streakRng() * 68;
    }
    const streakGeo = new THREE.BufferGeometry();
    streakGeo.setAttribute('position', new THREE.BufferAttribute(streakPositions, 3));
    const streakMat = new THREE.LineBasicMaterial({
      color: STREAK_CRUISE_COLOR,
      transparent: true,
      opacity: 0,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    });
    const speedStreaks = new THREE.LineSegments(streakGeo, streakMat);
    speedStreaks.frustumCulled = false;
    speedStreaks.visible = false;
    camera.add(speedStreaks);
    const startSample = world.sampler.sample(0.02);
    const boundsCenterX = (world.sampler.bounds.minX + world.sampler.bounds.maxX) * 0.5;
    const boundsCenterZ = (world.sampler.bounds.minZ + world.sampler.bounds.maxZ) * 0.5;
    const globalCamLook = trackJson.closed
      ? new THREE.Vector3(boundsCenterX, 24, boundsCenterZ)
      : world.sampler.sample(0.45).pos.clone();
    const globalCamPos = trackJson.closed
      ? new THREE.Vector3(boundsCenterX, 340, boundsCenterZ + 380)
      : new THREE.Vector3(0, 230, -340);
    camera.position.copy(startSample.pos.clone().add(new THREE.Vector3(0, 34, 62)));
    camera.lookAt(startSample.pos);

    const audio = new QuantumRaceAudioEngine(snap0.cosmeticSeed);
    audio.setMuted(propsRef.current.audioMuted);
    audio.setMusicMuted(propsRef.current.musicMuted);
    if (!propsRef.current.audioMuted) {
      audio.unlock();
    }
    audioRef.current = audio;

    // Shared PBR cockpit canopy material & thruster glow sprite texture (1 draw-state across all ships)
    const sharedCanopyMat = new THREE.MeshPhysicalMaterial({
      color: 0x0b1224,
      emissive: 0x0ea5e9,
      emissiveIntensity: 0.24,
      metalness: 0.25,
      roughness: 0.08,
      clearcoat: 1.0,
      clearcoatRoughness: 0.06,
    });
    const glowCanvas = document.createElement('canvas');
    glowCanvas.width = 64;
    glowCanvas.height = 64;
    const glowCtx = glowCanvas.getContext('2d');
    if (glowCtx) {
      const grad = glowCtx.createRadialGradient(32, 32, 2, 32, 32, 30);
      grad.addColorStop(0, 'rgba(255,255,255,1)');
      grad.addColorStop(0.35, 'rgba(186,230,253,0.75)');
      grad.addColorStop(1, 'rgba(0,0,0,0)');
      glowCtx.fillStyle = grad;
      glowCtx.fillRect(0, 0, 64, 64);
    }
    const shipGlowTex = new THREE.CanvasTexture(glowCanvas);
    shipGlowTex.colorSpace = THREE.SRGBColorSpace;

    // Ships map keyed by slot -> rebuilt automatically if raceId or grid changes
    const shipsBySlot = new Map<number, Ship3DInstance>();
    const shipWorldPosBySlot = new Map<number, THREE.Vector3>();
    const prevLaneBySlot = new Map<number, number>();
    let builtGridSig = '';

    const rebuildShipsIfNeeded = (snap: SanitizedRaceLiveSnapshot) => {
      const sig = `${snap.raceId}:${snap.grid.map((g) => `${g.slot}:${g.shipId}`).join(',')}`;
      if (sig === builtGridSig) return;
      builtGridSig = sig;
      shipsBySlot.forEach((inst) => {
        scene.remove(inst.root);
        scene.remove(inst.trailMesh);
        inst.dispose();
      });
      shipsBySlot.clear();
      shipWorldPosBySlot.clear();
      prevLaneBySlot.clear();
      for (const entry of snap.grid) {
        const inst = buildShip3D(entry.shipId, sharedCanopyMat, shipGlowTex);
        inst.root.castShadow = propsRef.current.degradation.shadows;
        scene.add(inst.root);
        scene.add(inst.trailMesh);
        shipsBySlot.set(entry.slot, inst);
        shipWorldPosBySlot.set(entry.slot, new THREE.Vector3());
        prevLaneBySlot.set(entry.slot, 0);
      }
    };

    rebuildShipsIfNeeded(snap0);

    // Cosmetic VFX state
    const vfxRng = createDeterministicRng((snap0.cosmeticSeed ^ 0x51a7f9) >>> 0);
    const bursts: ActiveBurst[] = [];
    const activeWorms = new Map<number, ActiveWormLatch>();
    const activeMissiles: ActiveMissileVisual[] = [];
    const processedEventCountRef = {
      count: propsRef.current.eventsTotal ?? propsRef.current.events.length,
    };
    let cameraShake = 0;
    let lastCountdownSec = -1;
    let lastPhase = snap0.phase;
    let lastAutoTvSwitchMs = 0;
    let autoTvSubMode: 'leader' | 'pack' | 'tail' | 'global' = 'leader';
    let lastNebulaReported = false;

    const spawnBurst = (pos: THREE.Vector3, colorHex: number, count: number, speed: number) => {
      const scale = propsRef.current.degradation.particleScale;
      if (scale <= 0.05 || propsRef.current.reducedMotion) return;
      const n = Math.max(6, Math.round(count * scale));
      const positions = new Float32Array(n * 3);
      const velocities = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) {
        positions[i * 3] = pos.x;
        positions[i * 3 + 1] = pos.y;
        positions[i * 3 + 2] = pos.z;
        const theta = vfxRng() * Math.PI * 2;
        const elev = (vfxRng() - 0.35) * Math.PI;
        const spd = speed * (0.45 + vfxRng() * 0.75);
        velocities[i * 3] = Math.cos(theta) * Math.cos(elev) * spd;
        velocities[i * 3 + 1] = Math.sin(elev) * spd;
        velocities[i * 3 + 2] = Math.sin(theta) * Math.cos(elev) * spd;
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
      const mat = new THREE.PointsMaterial({
        color: colorHex,
        size: 1.8,
        transparent: true,
        opacity: 0.92,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      });
      const mesh = new THREE.Points(geo, mat);
      scene.add(mesh);
      bursts.push({ mesh, velocities, age: 0, life: 0.9 });
    };

    // Free-cam controls (W/A/S/D, Space up, Ctrl down, Left-click drag look, Wheel zoom)
    const keysDown = new Set<string>();
    let freeDragging = false;
    let freeYaw = Math.PI;
    let freePitch = -0.22;
    const freePos = startSample.pos.clone().add(new THREE.Vector3(0, 32, 56));
    let lastMouseX = 0;
    let lastMouseY = 0;

    const onKeyDown = (e: KeyboardEvent) => {
      keysDown.add(e.code);
      audio.unlock();
    };
    const onKeyUp = (e: KeyboardEvent) => {
      keysDown.delete(e.code);
    };
    const onMouseDown = (e: MouseEvent) => {
      audio.unlock();
      if (e.button === 0 && propsRef.current.cameraMode === 'free') {
        freeDragging = true;
        lastMouseX = e.clientX;
        lastMouseY = e.clientY;
      }
    };
    const onMouseMove = (e: MouseEvent) => {
      if (!freeDragging || propsRef.current.cameraMode !== 'free') return;
      const dx = e.clientX - lastMouseX;
      const dy = e.clientY - lastMouseY;
      lastMouseX = e.clientX;
      lastMouseY = e.clientY;
      freeYaw -= dx * 0.0045;
      freePitch = THREE.MathUtils.clamp(freePitch - dy * 0.004, -1.35, 1.35);
    };
    const onMouseUp = () => {
      freeDragging = false;
    };
    const onWheel = (e: WheelEvent) => {
      if (propsRef.current.cameraMode !== 'free') return;
      e.preventDefault();
      const forward = new THREE.Vector3(
        Math.sin(freeYaw) * Math.cos(freePitch),
        Math.sin(freePitch),
        Math.cos(freeYaw) * Math.cos(freePitch),
      );
      freePos.addScaledVector(forward, -e.deltaY * 0.14);
    };

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('keyup', onKeyUp);
    renderer.domElement.addEventListener('mousedown', onMouseDown);
    window.addEventListener('mousemove', onMouseMove);
    window.addEventListener('mouseup', onMouseUp);
    renderer.domElement.addEventListener('wheel', onWheel, { passive: false });

    // WebGL context loss recovery
    let contextLost = false;
    let contextLossTimer: number | undefined;
    const onContextLost = (ev: Event) => {
      ev.preventDefault();
      contextLost = true;
      contextLossTimer = window.setTimeout(() => {
        if (contextLost) propsRef.current.onFallback2D?.();
      }, 2500);
    };
    const onContextRestored = () => {
      contextLost = false;
      if (contextLossTimer !== undefined) window.clearTimeout(contextLossTimer);
    };
    renderer.domElement.addEventListener('webglcontextlost', onContextLost);
    renderer.domElement.addEventListener('webglcontextrestored', onContextRestored);

    // Resize observer
    const onResize = () => {
      if (!host) return;
      const w = Math.max(320, host.clientWidth || 1280);
      const h = Math.max(180, host.clientHeight || 720);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h, false);
    };
    const resizeObs = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(onResize) : null;
    resizeObs?.observe(host);

    // 5-step non-oscillating GPU degradation watchdog (<30 fps across 2 consecutive 2 s windows)
    let fpsWindowStart = performance.now();
    let fpsWindowFrames = 0;
    let consecutiveLowWindows = 0;
    let lastDprCap = propsRef.current.degradation.dprCap;
    let lastShadows = propsRef.current.degradation.shadows;

    const camTargetPos = new THREE.Vector3();
    const camLookTarget = new THREE.Vector3();
    const smoothLook = startSample.pos.clone();
    const basisMat = new THREE.Matrix4();
    const bankQuat = new THREE.Quaternion();
    const tempUp = new THREE.Vector3();
    const tempRight = new THREE.Vector3();
    const tempRear = new THREE.Vector3();
    const tempVec = new THREE.Vector3();
    const tempFwd = new THREE.Vector3();
    const tempCamRight = new THREE.Vector3();
    const tempMid = new THREE.Vector3();
    const tempTail = new THREE.Vector3();
    const tempLookAt = new THREE.Vector3();
    const shipSample = createTrackSampleScratch();
    const focusSample = createTrackSampleScratch();
    const activeCrateIds = new Map<string, boolean>();
    let currentFov = 60;
    let smoothBankRad = 0;
    let smoothTurboKick = 0;

    let rafId = 0;
    let lastRafMs = performance.now();
    let lastRenderMs = 0;
    const startWallMs = performance.now();

    const animate = (nowMs: number) => {
      rafId = window.requestAnimationFrame(animate);
      if (contextLost) return;

      const cur = propsRef.current;
      // Only throttle when explicitly capped below 60 Hz (avoids cutting 60 Hz vsync jitter down to 30 FPS!)
      if (cur.targetFps < 58) {
        const minFrameMs = 1000 / Math.max(15, cur.targetFps);
        if (nowMs - lastRenderMs < minFrameMs * 0.92) return;
      }
      const dt = Math.min(0.05, Math.max(0.001, (nowMs - lastRafMs) / 1000));
      lastRafMs = nowMs;
      lastRenderMs = nowMs;

      // Sync degradation changes live without rebuilding WebGL
      if (cur.degradation.dprCap !== lastDprCap) {
        lastDprCap = cur.degradation.dprCap;
        renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, lastDprCap));
      }
      if (cur.degradation.shadows !== lastShadows) {
        lastShadows = cur.degradation.shadows;
        renderer.shadowMap.enabled = lastShadows;
        sunLight.castShadow = lastShadows;
      }

      // FPS Watchdog (steps down cleanly in ~3 s if OBS GPU is constrained, never oscillates)
      if (!document.hidden && cur.degradation.level < 5) {
        fpsWindowFrames += 1;
        const winElapsed = nowMs - fpsWindowStart;
        if (winElapsed >= 1500) {
          const avgFps = (fpsWindowFrames * 1000) / winElapsed;
          fpsWindowStart = nowMs;
          fpsWindowFrames = 0;
          const minAcceptableFps = cur.targetFps >= 45 ? 38 : Math.min(26, cur.targetFps * 0.8);
          if (avgFps < minAcceptableFps && cur.targetFps >= 30) {
            consecutiveLowWindows += 1;
            if (consecutiveLowWindows >= 2) {
              consecutiveLowWindows = 0;
              cur.onDegrade?.();
            }
          } else {
            consecutiveLowWindows = 0;
          }
        }
      }

      const snap = cur.snapshot;
      rebuildShipsIfNeeded(snap);

      // Multi-frame buffered interpolation (`SQP-083`): zero 10 Hz freezes/jumps, strictly clamped <= latest frame!
      let samplePrev = cur.prevFrame;
      let sampleNext = cur.nextFrame;
      let renderSimMs: number;
      if (cur.frameBuffer && cur.frameBuffer.size > 0) {
        const pair = cur.frameBuffer.sample(nowMs);
        samplePrev = pair.prevFrame;
        sampleNext = pair.nextFrame;
        renderSimMs = pair.renderSimMs;
      } else {
        const latestSimMs = cur.nextFrame?.simMs ?? cur.prevFrame?.simMs ?? snap.simMs;
        const sinceFrameMs = Math.max(0, Math.min(200, nowMs - cur.frameReceivedAtMs));
        renderSimMs = Math.max(0, latestSimMs + sinceFrameMs - RACE_INTERPOLATION_DELAY_MS);
      }

      const pilots: InterpolatedPilotState[] = interpolateRaceFrames(
        snap.grid,
        snap.track.lengthMm,
        samplePrev,
        sampleNext,
        renderSimMs,
        cur.finishRankBySlot,
        snap.track,
      );
      const standings = sortInterpolatedStandings(pilots);
      const elapsedSec = (nowMs - startWallMs) / 1000;

      // Process newly appended authoritative discrete events (never replayed from initial snapshot!)
      // Events are read by absolute serial, so a capped buffer never stalls VFX/audio.
      const newEvents = takeNewRaceEvents(
        cur.events,
        cur.eventsTotal ?? cur.events.length,
        processedEventCountRef.count,
      );
      if (newEvents.reset) activeWorms.clear();
      processedEventCountRef.count = newEvents.processed;
      for (const ev of newEvents.fresh) {
        switch (ev.kind) {
          case 'turbo': {
            const p = shipWorldPosBySlot.get(ev.slot);
            if (p) spawnBurst(p, 0x38bdf8, 16, 18);
            audio.playTurbo();
            break;
          }
          case 'collision': {
            const pa = shipWorldPosBySlot.get(ev.a);
            const pb = shipWorldPosBySlot.get(ev.b);
            if (pa && pb) {
              spawnBurst(pa.clone().lerp(pb, 0.5), 0xfbbf24, 14 * ev.intensity, 16);
            }
            if (!cur.reducedMotion) cameraShake = Math.min(0.6, cameraShake + 0.14 * ev.intensity);
            audio.playShipBump();
            break;
          }
          case 'worm': {
            activeWorms.set(ev.crater, {
              crater: ev.crater,
              slots: ev.slots,
              untilTick: ev.untilTick,
            });
            const p0 = shipWorldPosBySlot.get(ev.slots[0]);
            if (p0) spawnBurst(p0, world.palette.wormGlow, 24, 22);
            if (!cur.reducedMotion) cameraShake = Math.min(0.85, cameraShake + 0.3);
            audio.playWormLatch(ev.slots.length > 1);
            break;
          }
          case 'shield': {
            const p = shipWorldPosBySlot.get(ev.slot);
            if (p) spawnBurst(p, 0x38bdf8, 28, 24);
            audio.playShield(true);
            break;
          }
          case 'explosion': {
            const p = shipWorldPosBySlot.get(ev.slot);
            if (p) spawnBurst(p, 0xff3b5c, 42, 34);
            if (!cur.reducedMotion) cameraShake = Math.min(1.1, cameraShake + 0.55);
            audio.playExplosion();
            break;
          }
          case 'missile': {
            const missileMesh = new THREE.Mesh(
              new THREE.ConeGeometry(0.55, 2.2, 6),
              new THREE.MeshBasicMaterial({ color: 0xf97316 }),
            );
            scene.add(missileMesh);
            activeMissiles.push({
              mesh: missileMesh,
              fromSlot: ev.fromSlot,
              targetSlot: ev.targetSlot,
              startTick: ev.tick,
              hitTick: Math.max(ev.tick + 1, ev.hitTick),
            });
            audio.playTurbo();
            break;
          }
          case 'phaseJump': {
            const p = shipWorldPosBySlot.get(ev.slot);
            if (p) spawnBurst(p, 0xe879f9, 32, 26);
            audio.playPhaseJump();
            break;
          }
          case 'blackHole': {
            const bhSpan = Math.max(
              1,
              snap.track.closed ? snap.track.lapLengthMm : snap.track.lengthMm,
            );
            world.blackHole.placeAtT((ev.sMm % bhSpan) / bhSpan);
            audio.playBlackHoleWarp();
            break;
          }
          case 'finish': {
            if (ev.rank === 1) {
              const finSample = world.sampler.sample(trackJson.closed ? 0.02 : 0.985);
              spawnBurst(finSample.pos.clone().addScaledVector(finSample.up, 6), 0xfacc15, 48, 30);
            }
            break;
          }
          default:
            break;
        }
      }

      // Sync audio phase, selectable Hyper-Chiptune anthem (or loopback local audio) & strict engine stop
      const musicMode =
        snap.phase === 'countdown' ? 'countdown' : snap.phase === 'running' ? 'race' : 'off';
      const chosenTrack = resolveEffectiveMusicTrack(cur.musicTrack, snap.track.system);
      audio.setCustomAudioUrl(cur.musicTrack === 'off' ? null : snap.customAudioUrl);
      audio.setMusicState(chosenTrack, chosenTrack ? musicMode : 'off');
      if (snap.phase === 'finished' && lastPhase !== 'finished') {
        audio.playVictoryFanfare();
      }
      if (snap.phase === 'running' && lastPhase === 'countdown') {
        audio.playCountdownBeep(true);
      }
      lastPhase = snap.phase;

      // 5-light 3D Semáforo on Start Gantry
      const cdRemainingMs =
        snap.phase === 'countdown' && snap.countdownEndsAt !== null
          ? Math.max(0, snap.countdownEndsAt - Date.now())
          : 0;
      const cdSec = Math.ceil(cdRemainingMs / 1000);
      if (snap.phase === 'countdown' && cdSec >= 1 && cdSec <= 5 && cdSec !== lastCountdownSec) {
        lastCountdownSec = cdSec;
        audio.playCountdownBeep(false);
      } else if (snap.phase !== 'countdown') {
        lastCountdownSec = -1;
      }

      world.startLightMats.forEach((lampMat, idx) => {
        if (snap.phase === 'running') {
          lampMat.color.setHex(0x22c55e);
          lampMat.emissive.setHex(0x22c55e);
          lampMat.emissiveIntensity = 1.65;
        } else if (snap.phase === 'countdown' && cdSec <= 5 && cdSec >= 1 && idx < 6 - cdSec) {
          lampMat.color.setHex(0xff3b5c);
          lampMat.emissive.setHex(0xff3b5c);
          lampMat.emissiveIntensity = 1.6;
        } else {
          lampMat.color.setHex(0x1e293b);
          lampMat.emissive.setHex(0x000000);
          lampMat.emissiveIntensity = 0;
        }
      });

      // Animate world props (purely cosmetic)
      world.trackMat.emissiveIntensity = cur.reducedMotion
        ? 0.42
        : 0.36 + Math.sin(elapsedSec * 3.1) * 0.14;
      world.animatedRings.forEach((ring, i) => {
        ring.rotation.z = Math.sin(elapsedSec * 1.4 + i) * 0.08;
      });
      world.asteroids.forEach((a) => {
        const ang = a.phase + elapsedSec * a.speed;
        a.mesh.position
          .copy(a.anchorPos)
          .addScaledVector(a.right, Math.cos(ang) * a.radius)
          .addScaledVector(a.tangent, Math.sin(ang) * a.radius);
        a.mesh.rotation.x += dt * 1.4;
        a.mesh.rotation.y += dt * 1.1;
        a.beacon.rotation.y += dt * 1.8;
      });

      // Black hole position from authoritative frame
      const bhSMm = sampleNext?.blackHoleSMm ?? samplePrev?.blackHoleSMm ?? null;
      if (typeof bhSMm === 'number') {
        const bhSpan = Math.max(
          1,
          snap.track.closed ? snap.track.lapLengthMm : snap.track.lengthMm,
        );
        world.blackHole.placeAtT((bhSMm % bhSpan) / bhSpan);
      }
      world.blackHole.disk.rotation.z += dt * 2.1;
      world.blackHole.rim.rotation.y -= dt * 1.5;
      world.blackHole.halo.rotation.z -= dt * 1.2;

      // Crates visibility from authoritative snapshot (reuse Map -> zero allocations)
      activeCrateIds.clear();
      for (let i = 0; i < snap.crates.length; i++) {
        const c = snap.crates[i]!;
        activeCrateIds.set(c.id, c.active);
      }
      world.crates.forEach((cVis, id) => {
        const isVis = activeCrateIds.get(id) ?? true;
        cVis.mesh.visible = isVis;
        if (isVis) {
          cVis.mesh.rotation.y += dt * 1.9;
          cVis.mesh.position.y = cVis.baseY + Math.sin(elapsedSec * 3 + cVis.baseY) * 0.42;
        }
      });

      // Position all ships strictly from interpolated (lapT, laneMeters) with zero per-frame allocations
      for (let pi = 0; pi < pilots.length; pi++) {
        const pilot = pilots[pi]!;
        const inst = shipsBySlot.get(pilot.slot);
        if (!inst) continue;

        const f = world.sampler.sampleInto(pilot.lapT, shipSample);
        const hover =
          2.05 + (cur.reducedMotion ? 0 : Math.sin(elapsedSec * 5.2 + pilot.slot) * 0.22);
        let worldPos = shipWorldPosBySlot.get(pilot.slot);
        if (!worldPos) {
          worldPos = new THREE.Vector3();
          shipWorldPosBySlot.set(pilot.slot, worldPos);
        }
        worldPos
          .copy(f.pos)
          .addScaledVector(f.right, pilot.laneMeters)
          .addScaledVector(f.up, hover);

        const prevLane = prevLaneBySlot.get(pilot.slot) ?? pilot.laneMeters;
        const laneDelta = (pilot.laneMeters - prevLane) / Math.max(0.016, dt);
        prevLaneBySlot.set(pilot.slot, pilot.laneMeters);
        const bankRad = THREE.MathUtils.clamp(-laneDelta * 0.045, -0.45, 0.45);

        basisMat.makeBasis(f.right, f.up, f.tangent);
        inst.root.position.copy(worldPos);
        inst.root.quaternion.setFromRotationMatrix(basisMat);
        if (!cur.reducedMotion && Math.abs(bankRad) > 0.002) {
          bankQuat.setFromAxisAngle(Z_AXIS, bankRad);
          inst.root.quaternion.multiply(bankQuat);
        }

        // Respawn ghost blink vs solid ship
        inst.root.visible = !pilot.respawning || Math.floor(elapsedSec * 14) % 2 === 0;

        // Shield dome (strictly authoritative flag)
        inst.shieldDome.visible = pilot.shielded;
        if (pilot.shielded) {
          inst.shieldDome.rotation.y += dt * 1.4;
          inst.shieldMat.opacity = 0.2 + Math.sin(elapsedSec * 6 + pilot.slot) * 0.06;
        }

        // Engine plumes & plasma trail
        const plumeLen =
          snap.phase === 'running'
            ? (pilot.turboActive ? 2.65 : 1.18) * (pilot.wormLatched ? 0.45 : 1)
            : 0.4;
        for (let pli = 0; pli < inst.plumes.length; pli++) {
          inst.plumes[pli]!.scale.set(1, plumeLen, 1);
        }

        tempRear.copy(worldPos).addScaledVector(f.tangent, -2.4);
        tempRight.copy(f.right);
        if (snap.phase === 'running') {
          updateShipTrail(
            inst,
            tempRear,
            tempRight,
            pilot.turboActive,
            cur.degradation.particleScale,
          );
        } else {
          inst.trailMesh.visible = false;
        }
      }

      // Animate 4 Space Worms (burrow lurk vs authoritative worm latch spline, zero allocations!)
      const currentTick = sampleNext?.tick ?? snap.tick;
      world.worms.forEach((worm) => {
        const latch = activeWorms.get(worm.index);
        const isActive = latch !== undefined && currentTick <= latch.untilTick;
        worm.outerPulse.scale.setScalar(1 + Math.sin(elapsedSec * 4 + worm.index) * 0.14);

        const primaryPos = isActive ? shipWorldPosBySlot.get(latch.slots[0] ?? -1) : undefined;
        const secondaryPos =
          isActive && latch.slots.length > 1
            ? shipWorldPosBySlot.get(latch.slots[1] ?? -1)
            : undefined;

        if (isActive && primaryPos) {
          worm.head.position.copy(primaryPos);
          tempLookAt.copy(primaryPos).add(worm.up);
          worm.head.lookAt(tempLookAt);
          if (secondaryPos) {
            tempTail.copy(secondaryPos);
          } else {
            tempTail.copy(worm.burrowPos).addScaledVector(worm.up, 0.5);
          }
          worm.tail.position.copy(tempTail);
          tempMid.copy(worm.burrowPos).lerp(primaryPos, 0.5).addScaledVector(worm.up, 7.5);
          for (let idx = 0; idx < worm.segments.length; idx++) {
            const u = (idx + 1) / (worm.segments.length + 1);
            const inv = 1 - u;
            tempVec
              .set(0, 0, 0)
              .addScaledVector(primaryPos, inv * inv)
              .addScaledVector(tempMid, 2 * inv * u)
              .addScaledVector(tempTail, u * u);
            worm.segments[idx]!.position.copy(tempVec);
          }
        } else {
          const lurkY = 0.9 + Math.sin(elapsedSec * 2.5 + worm.index) * 0.45;
          worm.head.position.copy(worm.burrowPos).addScaledVector(worm.up, lurkY);
          worm.tail.position.copy(worm.burrowPos).addScaledVector(worm.up, -1.2);
          for (let idx = 0; idx < worm.segments.length; idx++) {
            worm.segments[idx]!.position.copy(worm.burrowPos).addScaledVector(
              worm.up,
              lurkY - (idx + 1) * 0.35,
            );
          }
        }
      });

      // Animate cosmetic guided missiles
      for (let i = activeMissiles.length - 1; i >= 0; i--) {
        const m = activeMissiles[i]!;
        const span = Math.max(1, m.hitTick - m.startTick);
        const u = (currentTick - m.startTick) / span;
        if (u >= 1.05) {
          scene.remove(m.mesh);
          m.mesh.geometry.dispose();
          (m.mesh.material as THREE.Material).dispose();
          activeMissiles.splice(i, 1);
          continue;
        }
        const pFrom = shipWorldPosBySlot.get(m.fromSlot);
        const pTo = shipWorldPosBySlot.get(m.targetSlot);
        if (pFrom && pTo) {
          m.mesh.position.copy(pFrom).lerp(pTo, Math.max(0, Math.min(1, u)));
          m.mesh.position.y += Math.sin(Math.min(1, u) * Math.PI) * 3.5;
          m.mesh.lookAt(pTo);
        }
      }

      // Animate cosmetic burst particles
      for (let i = bursts.length - 1; i >= 0; i--) {
        const b = bursts[i]!;
        b.age += dt;
        if (b.age >= b.life) {
          scene.remove(b.mesh);
          b.mesh.geometry.dispose();
          (b.mesh.material as THREE.Material).dispose();
          bursts.splice(i, 1);
          continue;
        }
        const posAttr = b.mesh.geometry.getAttribute('position') as THREE.BufferAttribute;
        for (let p = 0; p < posAttr.count; p++) {
          posAttr.setXYZ(
            p,
            posAttr.getX(p) + (b.velocities[p * 3] ?? 0) * dt,
            posAttr.getY(p) + (b.velocities[p * 3 + 1] ?? 0) * dt,
            posAttr.getZ(p) + (b.velocities[p * 3 + 2] ?? 0) * dt,
          );
        }
        posAttr.needsUpdate = true;
        (b.mesh.material as THREE.PointsMaterial).opacity = Math.max(0, 1 - b.age / b.life);
      }

      // Pick focused pilot & update Camera (ALWAYS fixed horizon WORLD_UP in 360° vertical loops!)
      const effectiveMode: RaceCameraMode = cur.reducedMotion ? 'global' : cur.cameraMode;
      let focusPilot: InterpolatedPilotState | undefined = standings[0];

      if (effectiveMode === 'auto_tv') {
        if (nowMs - lastAutoTvSwitchMs > 7500) {
          lastAutoTvSwitchMs = nowMs;
          const seq: Array<'leader' | 'pack' | 'tail' | 'global'> = [
            'leader',
            'pack',
            'leader',
            'tail',
            'global',
          ];
          const nextIdx = (seq.indexOf(autoTvSubMode) + 1) % seq.length;
          autoTvSubMode = seq[nextIdx] ?? 'leader';
        }
      }

      const activeView = effectiveMode === 'auto_tv' ? autoTvSubMode : effectiveMode;
      if (activeView === 'pack' && standings.length > 0) {
        focusPilot = standings[Math.floor(standings.length * 0.45)];
      } else if (activeView === 'tail' && standings.length > 0) {
        focusPilot = standings[standings.length - 1];
      }

      // Normalized cruise reference so Small/Medium/Large/XL open & closed tracks all deliver vibrant speed feel!
      const cruiseRefMS = Math.max(
        14,
        Math.min(55, (snap.track.closed ? snap.track.lapLengthMm : snap.track.lengthMm) / 85_000),
      );
      const focusSpeedNorm = focusPilot
        ? THREE.MathUtils.clamp(focusPilot.speedMS / cruiseRefMS, 0, 2.2)
        : 0;
      const focusTurbo = Boolean(focusPilot?.turboActive);
      const focusSlowed = Boolean(
        focusPilot?.inNebula || focusPilot?.inBlackHole || focusPilot?.wormLatched,
      );

      // Animate luminous highway chevron flow in proportion to race speed (disabled in reducedMotion)
      if (snap.phase === 'running' && !cur.reducedMotion) {
        const flowRate = 0.95 + focusSpeedNorm * 1.85 + (focusTurbo ? 2.4 : 0);
        world.markEmissive.offset.y = (world.markEmissive.offset.y - dt * flowRate) % 1;
      }

      // Update Web Audio engine hum strictly from focused pilot & race phase
      audio.updateEngine(
        focusSpeedNorm,
        focusTurbo,
        Boolean(focusPilot?.inNebula || focusPilot?.inBlackHole),
        snap.phase === 'running',
        snap.phase === 'countdown',
      );

      // Nebula mist veil notification for HUD
      const focusInNebula = Boolean(
        focusPilot?.inNebula && activeView !== 'global' && activeView !== 'free',
      );
      if (focusInNebula !== lastNebulaReported) {
        lastNebulaReported = focusInNebula;
        cur.onNebulaVeilChange?.(focusInNebula, world.palette.mistColor);
      }

      const isChaseView = activeView !== 'global' && activeView !== 'free' && Boolean(focusPilot);
      const targetTurboKick = isChaseView && snap.phase === 'running' && focusTurbo ? 1 : 0;
      smoothTurboKick += (targetTurboKick - smoothTurboKick) * (1 - Math.exp(-7.5 * dt));

      // Dynamic speed-reactive FOV (Wipeout / Star Citizen kinetic sense of velocity)
      let targetFov = 58;
      if (isChaseView && !cur.reducedMotion && snap.phase === 'running') {
        targetFov = focusSlowed
          ? 58
          : THREE.MathUtils.clamp(62 + focusSpeedNorm * 8.5 + smoothTurboKick * 13.5, 58, 85);
      }
      currentFov += (targetFov - currentFov) * (1 - Math.exp(-5.5 * dt));
      if (Math.abs(camera.fov - currentFov) > 0.05) {
        camera.fov = currentFov;
        camera.updateProjectionMatrix();
      }

      if (activeView === 'free') {
        tempFwd
          .set(
            Math.sin(freeYaw) * Math.cos(freePitch),
            Math.sin(freePitch),
            Math.cos(freeYaw) * Math.cos(freePitch),
          )
          .normalize();
        tempCamRight.crossVectors(tempFwd, WORLD_UP).normalize();
        const moveSpd = (keysDown.has('ShiftLeft') || keysDown.has('ShiftRight') ? 165 : 90) * dt;
        if (keysDown.has('KeyW')) freePos.addScaledVector(tempFwd, moveSpd);
        if (keysDown.has('KeyS')) freePos.addScaledVector(tempFwd, -moveSpd);
        if (keysDown.has('KeyD')) freePos.addScaledVector(tempCamRight, moveSpd);
        if (keysDown.has('KeyA')) freePos.addScaledVector(tempCamRight, -moveSpd);
        if (keysDown.has('Space')) freePos.y += moveSpd;
        if (keysDown.has('ControlLeft') || keysDown.has('ControlRight')) freePos.y -= moveSpd;
        camera.up.copy(WORLD_UP);
        camera.position.copy(freePos);
        tempLookAt.copy(freePos).add(tempFwd);
        camera.lookAt(tempLookAt);
      } else if (activeView === 'global' || !focusPilot) {
        const camAlpha = 1 - Math.exp(-2.8 * dt);
        const lookAlpha = 1 - Math.exp(-3.4 * dt);
        camera.up.copy(WORLD_UP);
        if (cur.reducedMotion) {
          camera.position.copy(globalCamPos);
          camera.lookAt(globalCamLook);
        } else if (trackJson.closed) {
          camTargetPos.set(
            boundsCenterX + Math.sin(elapsedSec * 0.14) * 340,
            320,
            boundsCenterZ + Math.cos(elapsedSec * 0.14) * 340,
          );
          camera.position.lerp(camTargetPos, camAlpha);
          smoothLook.lerp(globalCamLook, lookAlpha);
          camera.lookAt(smoothLook);
        } else {
          camTargetPos.set(
            Math.sin(elapsedSec * 0.12) * 145,
            235,
            -320 + Math.cos(elapsedSec * 0.1) * 90,
          );
          camera.position.lerp(camTargetPos, camAlpha);
          smoothLook.lerp(globalCamLook, lookAlpha);
          camera.lookAt(smoothLook);
        }
      } else {
        const pf = world.sampler.sampleInto(focusPilot.lapT, focusSample);
        const pPos = shipWorldPosBySlot.get(focusPilot.slot) ?? pf.pos;
        const distBack = activeView === 'pack' ? 19.5 : 13.5 + smoothTurboKick * 2.4;
        const heightOffset = activeView === 'pack' ? 7.6 : 4.65;
        const lookAhead = activeView === 'pack' ? 32 : 30;

        // Fixed horizon in 360° vertical loop: always elevate with WORLD_UP, never inverted local up!
        tempUp.copy(WORLD_UP);
        camTargetPos
          .copy(pPos)
          .addScaledVector(pf.tangent, -distBack)
          .addScaledVector(tempUp, heightOffset);
        camLookTarget.copy(pPos).addScaledVector(pf.tangent, lookAhead);

        // Subtle kinetic engine rumble during `!turbo` + impact shake (disabled in reducedMotion)
        const turboRumble =
          !cur.reducedMotion && snap.phase === 'running' ? smoothTurboKick * 0.16 : 0;
        const totalShake = cameraShake + turboRumble;
        if (totalShake > 0.005 && !cur.reducedMotion) {
          camTargetPos.x += Math.sin(elapsedSec * 68) * totalShake;
          camTargetPos.y += Math.cos(elapsedSec * 59) * totalShake;
          cameraShake = Math.max(0, cameraShake - dt * 2.4);
        }

        // Gentle corner roll on flat curves while strictly preserving WORLD_UP through 360° loops
        const targetBank =
          !cur.reducedMotion && !pf.isLoop && snap.phase === 'running'
            ? THREE.MathUtils.clamp(pf.bank * 0.45, -0.14, 0.14)
            : 0;
        smoothBankRad += (targetBank - smoothBankRad) * (1 - Math.exp(-5.0 * dt));
        camera.up.copy(WORLD_UP);
        if (Math.abs(smoothBankRad) > 0.002) {
          camera.up.addScaledVector(pf.right, Math.sin(smoothBankRad)).normalize();
        }

        const posAlpha = 1 - Math.exp(-7.5 * dt);
        const lookAlpha = 1 - Math.exp(-9.5 * dt);
        camera.position.lerp(camTargetPos, posAlpha);
        smoothLook.lerp(camLookTarget, lookAlpha);
        camera.lookAt(smoothLook);

        // Keep tight 512x512 shadow frustum centered on focused ship when shadows are enabled
        if (lastShadows) {
          sunLight.target.position.copy(pPos);
          sunLight.position.set(pPos.x + 85, pPos.y + 165, pPos.z + 65);
        }
      }

      // Update 3D Quantum Warp Speed Streaks around chase camera (zero allocations!)
      const showStreaks =
        isChaseView &&
        snap.phase === 'running' &&
        !cur.reducedMotion &&
        !focusSlowed &&
        cur.degradation.particleScale > 0.05 &&
        focusSpeedNorm > 0.35;
      speedStreaks.visible = showStreaks;
      if (showStreaks) {
        const streakPosAttr = streakGeo.getAttribute('position') as THREE.BufferAttribute;
        const arr = streakPosAttr.array as Float32Array;
        const streakSpeed = (72 + focusSpeedNorm * 125 + smoothTurboKick * 175) * dt;
        const streakLen = 4.2 + focusSpeedNorm * 4.5 + smoothTurboKick * 8.5;
        const activeStreaks = Math.max(
          16,
          Math.round(SPEED_STREAK_COUNT * Math.min(1, cur.degradation.particleScale)),
        );
        for (let i = 0; i < SPEED_STREAK_COUNT; i++) {
          const i6 = i * 6;
          if (i >= activeStreaks) {
            arr[i6 + 2] = 10;
            arr[i6 + 5] = 10;
            continue;
          }
          let z = streakZ[i]! + streakSpeed;
          if (z > 4) z -= 76;
          streakZ[i] = z;
          const sx = streakRadialX[i]!;
          const sy = streakRadialY[i]!;
          arr[i6] = sx;
          arr[i6 + 1] = sy;
          arr[i6 + 2] = z;
          arr[i6 + 3] = sx;
          arr[i6 + 4] = sy;
          arr[i6 + 5] = z - streakLen;
        }
        streakPosAttr.needsUpdate = true;
        streakMat.color.copy(smoothTurboKick > 0.25 ? STREAK_TURBO_COLOR : STREAK_CRUISE_COLOR);
        streakMat.opacity = THREE.MathUtils.clamp(
          0.14 + focusSpeedNorm * 0.24 + smoothTurboKick * 0.42,
          0,
          0.82,
        );
      }

      renderer.render(scene, camera);
    };

    rafId = window.requestAnimationFrame(animate);

    return () => {
      window.cancelAnimationFrame(rafId);
      if (contextLossTimer !== undefined) window.clearTimeout(contextLossTimer);
      resizeObs?.disconnect();
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('keyup', onKeyUp);
      renderer.domElement.removeEventListener('mousedown', onMouseDown);
      window.removeEventListener('mousemove', onMouseMove);
      window.removeEventListener('mouseup', onMouseUp);
      renderer.domElement.removeEventListener('wheel', onWheel);
      renderer.domElement.removeEventListener('webglcontextlost', onContextLost);
      renderer.domElement.removeEventListener('webglcontextrestored', onContextRestored);

      audio.dispose();
      audioRef.current = null;
      shipsBySlot.forEach((inst) => inst.dispose());
      sharedCanopyMat.dispose();
      shipGlowTex.dispose();
      bursts.forEach((b) => {
        b.mesh.geometry.dispose();
        (b.mesh.material as THREE.Material).dispose();
      });
      activeMissiles.forEach((m) => {
        m.mesh.geometry.dispose();
        (m.mesh.material as THREE.Material).dispose();
      });
      world.dispose();
      streakGeo.dispose();
      streakMat.dispose();
      envTarget.dispose();
      pmrem.dispose();
      renderer.dispose();
    };
  }, [trackKey]);

  return (
    <div
      ref={hostRef}
      className="ov-race3d-host"
      data-testid="quantum-race-3d-stage"
      aria-hidden="true"
    />
  );
}

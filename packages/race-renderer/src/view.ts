import * as THREE from 'three';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { createPrng, type Prng } from '@quantum-race/shared/prng';
import { isShipId, type ShipId } from '@quantum-race/shared';
import {
  advanceRaceTime,
  assertPlanConsistent,
  isActive,
  phaseAt,
  phaseProgress,
  progressAt,
  stormAt,
  type ExpectedResult,
  type PhaseId,
  type RacePlan,
  type ShipPlan,
} from '@quantum-race/race-engine';
import {
  createAsteroidGeometry,
  createGlowTexture,
  createShipGeometry,
  ParticlePool,
} from './assets.js';
import {
  NEBULA_FRAGMENT,
  NEBULA_VERTEX,
  POINTS_FRAGMENT,
  POINTS_VERTEX,
  PORTAL_FRAGMENT,
  STORM_FRAGMENT,
  STORM_VERTEX,
  SUN_FRAGMENT,
  SUN_VERTEX,
} from './shaders.js';

export type CameraMode =
  | 'auto'
  | 'overview'
  | 'chase'
  | 'front'
  | 'cockpit'
  | 'storm'
  | 'asteroid'
  | 'finalists'
  | 'random'
  | 'gate'
  | 'winner';

type ShotKind = Exclude<CameraMode, 'auto'> | 'sunrise' | 'fleetPan';

export type Quality = 'low' | 'medium' | 'high';

/** Thrown when the machine cannot create a WebGL context (no GPU, disabled drivers). */
export class WebGLUnavailableError extends Error {
  constructor(cause: unknown) {
    super(`WebGL is not available: ${cause instanceof Error ? cause.message : String(cause)}`);
    this.name = 'WebGLUnavailableError';
  }
}

export interface RaceViewOptions {
  /** 'auto' starts at high and steps down when frames take too long (never up). */
  quality?: Quality | 'auto';
  reducedMotion?: boolean;
  /** Floating name tags for the leading ships (0 disables them). */
  labels?: number;
  /** Frame cap (OBS sources usually run at 30 or 60). */
  maxFps?: number;
  /** Internal resolution multiplier (0.5–1), e.g. 0.75 for 4K sources. */
  renderScale?: number;
  /** Transparent background for compositing (no sky; bloom off). */
  transparent?: boolean;
  /** Size multiplier for name tags (e.g. 1.75 for a 1080p OBS source). */
  labelScale?: number;
  /** Called every animation frame with the race time in ms. */
  onFrame?: (t: number) => void;
  onEnd?: () => void;
  /** Reports automatic quality changes and the measured FPS. */
  onQuality?: (quality: Quality, fps: number) => void;
}

/** External timebase: when set, the view shows exactly this race time. */
export interface RaceClock {
  now(): number;
  playing(): boolean;
}

interface Shot {
  startMs: number;
  kind: ShotKind;
}

const TRACK = 3000;
const FX_QUALITY: Record<
  Quality,
  { asteroids: number; trails: number; emitters: number; bloom: boolean; dpr: number }
> = {
  low: { asteroids: 220, trails: 5000, emitters: 30, bloom: false, dpr: 1 },
  medium: { asteroids: 480, trails: 10000, emitters: 60, bloom: true, dpr: 1 },
  high: { asteroids: 850, trails: 16000, emitters: 100, bloom: true, dpr: 2 },
};

interface Trigger {
  t: number;
  kind: 'hit' | 'boost' | 'elim';
  ship: number;
}

/**
 * Plays a {@link RacePlan}. Strictly a presentation layer: it validates the plan
 * against the official winner and only ever reads it — it holds no randomness
 * that could influence any result, and restarting, seeking or replaying shows
 * the same race.
 */
export class RaceView {
  private readonly renderer: THREE.WebGLRenderer;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.PerspectiveCamera(55, 16 / 9, 0.5, 20000);
  private composer: EffectComposer | null = null;
  private readonly labelLayer: HTMLDivElement;
  private readonly labelEls: HTMLDivElement[] = [];
  private readonly resizeObserver: ResizeObserver;
  private readonly glowTex = createGlowTexture();
  private lastFrame = 0;
  private raf = 0;

  private opts: {
    quality: Quality;
    reducedMotion: boolean;
    labels: number;
    maxFps: number;
    renderScale: number;
    transparent: boolean;
    labelScale: number;
    onFrame?: (t: number) => void;
    onEnd?: () => void;
    onQuality?: (quality: Quality, fps: number) => void;
  };
  private autoQuality = false;
  private clockSource: RaceClock | null = null;
  private lastRender = 0;
  private fpsWindowStart = 0;
  private fpsFrames = 0;
  private slowWindows = 0;
  private measuredFps = 0;
  private plan: RacePlan | null = null;
  private world: THREE.Group | null = null;
  private disposables: Array<{ dispose(): void }> = [];

  private t = 0;
  private playing = false;
  private cameraMode: CameraMode = 'auto';
  private shots: Shot[] = [];
  private shotIndex = -1;
  private shotSubject = -1;
  private shotAnchor = new THREE.Vector3();
  private manualSince = 0;
  private corridor = 40;
  private frame = 0;

  // per-ship state, rebuilt on load()
  private posX = new Float32Array(0);
  private posY = new Float32Array(0);
  private posZ = new Float32Array(0);
  private alive: boolean[] = [];
  private phaseOffset = new Float32Array(0);
  private shipColors: THREE.Color[] = [];
  /** QR-056: one instanced mesh per hangar design in use. */
  private shipMeshes: THREE.InstancedMesh[] = [];
  /** Per ship: which mesh and which instance in it. */
  private shipSlot: Array<{ mesh: THREE.InstancedMesh; index: number }> = [];
  /** Cosmetic ship per pilot name (QR-056); absent → the default design. */
  private shipChoice: ReadonlyMap<string, ShipId> = new Map();
  private engines: THREE.Points | null = null;
  private asteroids: THREE.InstancedMesh | null = null;
  private asteroidData: Array<{
    pos: THREE.Vector3;
    axis: THREE.Vector3;
    speed: number;
    scale: number;
  }> = [];
  private stormLayers: THREE.Mesh[] = [];
  private sun: THREE.Mesh | null = null;
  private portal: THREE.Mesh | null = null;
  private gateLight: THREE.PointLight | null = null;
  private trails: ParticlePool | null = null;
  private fx: ParticlePool | null = null;
  private triggers: Trigger[] = [];
  private triggerCursor = 0;
  private emitters: number[] = [];
  private finishFlash = 0;
  private finishFired = false;
  private fxPrng: Prng = createPrng(1);

  private readonly tmpM = new THREE.Matrix4();
  private readonly tmpQ = new THREE.Quaternion();
  private readonly tmpE = new THREE.Euler();
  private readonly tmpV = new THREE.Vector3();
  private readonly tmpS = new THREE.Vector3();
  private readonly camPos = new THREE.Vector3(0, 20, 60);
  private readonly camLook = new THREE.Vector3(0, 0, 0);
  private readonly wantPos = new THREE.Vector3();
  private readonly wantLook = new THREE.Vector3();

  constructor(
    private readonly container: HTMLElement,
    options: RaceViewOptions = {},
  ) {
    this.autoQuality = options.quality === 'auto';
    const initial: Quality = options.quality === 'auto' ? 'high' : (options.quality ?? 'medium');
    this.opts = {
      quality: initial,
      reducedMotion: options.reducedMotion ?? false,
      labels: options.labels ?? 8,
      maxFps: Math.min(240, Math.max(15, options.maxFps ?? 60)),
      renderScale: Math.min(1, Math.max(0.5, options.renderScale ?? 1)),
      transparent: options.transparent ?? false,
      labelScale: Math.min(4, Math.max(0.5, options.labelScale ?? 1)),
      onFrame: options.onFrame,
      onEnd: options.onEnd,
      onQuality: options.onQuality,
    };
    try {
      this.renderer = new THREE.WebGLRenderer({
        antialias: true,
        alpha: this.opts.transparent,
        powerPreference: 'high-performance',
      });
    } catch (e) {
      throw new WebGLUnavailableError(e);
    }
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    this.renderer.setClearColor(0x02050b, this.opts.transparent ? 0 : 1);
    this.renderer.domElement.style.display = 'block';
    this.renderer.domElement.style.width = '100%';
    this.renderer.domElement.style.height = '100%';
    if (getComputedStyle(container).position === 'static') container.style.position = 'relative';
    container.appendChild(this.renderer.domElement);

    this.labelLayer = document.createElement('div');
    Object.assign(this.labelLayer.style, {
      position: 'absolute',
      inset: '0',
      pointerEvents: 'none',
      overflow: 'hidden',
    });
    container.appendChild(this.labelLayer);

    this.setupComposer();
    this.resizeObserver = new ResizeObserver(() => this.resize());
    this.resizeObserver.observe(container);
    this.resize();
    this.loop();
  }

  // ---------------------------------------------------------------- public API

  /**
   * Load a plan. `expected` is the trusted result (winner and, for official
   * playback, the locked roster with weights); the plan is refused if it does
   * not reproduce it exactly.
   */
  load(
    plan: RacePlan,
    expected: ExpectedResult,
    /** QR-056: hangar ship per pilot name — cosmetic, never part of the plan. */
    ships?: Readonly<Record<string, string>>,
  ): void {
    assertPlanConsistent(plan, expected);
    this.shipChoice = new Map(
      Object.entries(ships ?? {}).filter((e): e is [string, ShipId] => isShipId(e[1])),
    );
    this.clearWorld();
    this.plan = plan;
    this.t = 0;
    this.playing = false;
    this.finishFired = false;
    this.finishFlash = 0;
    this.fxPrng = createPrng((plan.seed ^ 0x5eed1234) >>> 0);
    this.buildWorld(plan);
    this.buildShots(plan);
    this.shotIndex = -1;
  }

  play(): void {
    if (!this.plan) return;
    if (this.t >= this.plan.durationMs) this.seek(0);
    this.playing = true;
  }

  pause(): void {
    this.playing = false;
  }

  /** Jump to `ms` without triggering the one-shot effects in between. */
  seek(ms: number): void {
    if (!this.plan) return;
    this.t = Math.max(0, Math.min(ms, this.plan.durationMs));
    this.triggerCursor = this.triggers.findIndex((x) => x.t > this.t);
    if (this.triggerCursor < 0) this.triggerCursor = this.triggers.length;
    this.finishFired = this.t >= this.plan.finishMs;
    this.trails?.clear();
    this.fx?.clear();
    this.shotIndex = -1;
  }

  get time(): number {
    return this.t;
  }

  /**
   * Follow an external, authoritative timebase (the shared playback session).
   * While set, play/pause/seek are driven only by the clock.
   */
  setClock(clock: RaceClock | null): void {
    this.clockSource = clock;
  }

  get isPlaying(): boolean {
    return this.playing;
  }

  /** Change the view only; never affects the race or the result. */
  setCameraMode(mode: CameraMode): void {
    this.cameraMode = mode;
    this.manualSince = this.t;
    this.shotIndex = -1;
    this.shotSubject = -1;
  }

  setReducedMotion(reduced: boolean): void {
    this.opts.reducedMotion = reduced;
    if (this.plan) this.buildShots(this.plan);
  }

  dispose(): void {
    cancelAnimationFrame(this.raf);
    this.resizeObserver.disconnect();
    this.clearWorld();
    this.glowTex.dispose();
    this.composer?.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
    this.labelLayer.remove();
  }

  // -------------------------------------------------------------------- setup

  private setupComposer(): void {
    const q = FX_QUALITY[this.opts.quality];
    this.renderer.setPixelRatio(
      Math.min(window.devicePixelRatio || 1, q.dpr) * this.opts.renderScale,
    );
    this.composer?.dispose();
    this.composer = null;
    // Bloom would erase the alpha channel of a transparent source.
    if (!q.bloom || this.opts.transparent) return;
    const composer = new EffectComposer(this.renderer);
    composer.addPass(new RenderPass(this.scene, this.camera));
    composer.addPass(new UnrealBloomPass(new THREE.Vector2(1280, 720), 0.85, 0.55, 0.72));
    composer.addPass(new OutputPass());
    this.composer = composer;
  }

  private resize(): void {
    const w = Math.max(1, this.container.clientWidth);
    const h = Math.max(1, this.container.clientHeight);
    this.renderer.setSize(w, h, false);
    this.composer?.setSize(w, h);
    this.camera.aspect = w / h;
    // Vertical (9:16) sources keep a usable horizontal field of view.
    this.camera.fov =
      this.camera.aspect >= 1
        ? 55
        : (2 * Math.atan(Math.tan((31 * Math.PI) / 180) / this.camera.aspect) * 180) / Math.PI;
    this.camera.updateProjectionMatrix();
  }

  /** Step quality down once, keeping the loaded race. Returns false at the lowest level. */
  private stepDownQuality(): boolean {
    const next: Record<Quality, Quality | null> = { high: 'medium', medium: 'low', low: null };
    const q = next[this.opts.quality];
    if (!q) return false;
    this.opts.quality = q;
    this.setupComposer();
    this.resize();
    this.emitters = [];
    this.opts.onQuality?.(q, this.measuredFps);
    return true;
  }

  private measureFps(nowMs: number): void {
    if (this.fpsWindowStart === 0) this.fpsWindowStart = nowMs;
    this.fpsFrames++;
    const elapsed = nowMs - this.fpsWindowStart;
    if (elapsed < 2000) return;
    this.measuredFps = (this.fpsFrames * 1000) / elapsed;
    this.fpsWindowStart = nowMs;
    this.fpsFrames = 0;
    if (!this.autoQuality || document.hidden) return;
    if (this.measuredFps < this.opts.maxFps * 0.8) this.slowWindows++;
    else this.slowWindows = 0;
    if (this.slowWindows >= 2) {
      this.slowWindows = 0;
      if (!this.stepDownQuality()) this.autoQuality = false;
    }
  }

  /** Last measured frames per second (2 s window). */
  get fps(): number {
    return this.measuredFps;
  }

  get quality(): Quality {
    return this.opts.quality;
  }

  private track<T extends { dispose(): void }>(x: T): T {
    this.disposables.push(x);
    return x;
  }

  private clearWorld(): void {
    if (this.world) this.scene.remove(this.world);
    for (const d of this.disposables) d.dispose();
    this.disposables = [];
    this.world = null;
    this.stormLayers = [];
    this.labelEls.forEach((el) => el.remove());
    this.labelEls.length = 0;
  }

  private buildWorld(plan: RacePlan): void {
    const q = FX_QUALITY[this.opts.quality];
    const prng = createPrng((plan.seed ^ 0xa57e801d) >>> 0);
    const world = new THREE.Group();
    this.world = world;
    this.scene.add(world);
    const n = plan.ships.length;
    this.corridor = 18 + 3.2 * Math.sqrt(n);
    const R = this.corridor;

    // Sky
    const nebula = new THREE.Mesh(
      this.track(new THREE.SphereGeometry(9000, 48, 24)),
      this.track(
        new THREE.ShaderMaterial({
          vertexShader: NEBULA_VERTEX,
          fragmentShader: NEBULA_FRAGMENT,
          side: THREE.BackSide,
          depthWrite: false,
        }),
      ),
    );
    // A transparent source shows only the race over whatever is below it in OBS.
    nebula.visible = !this.opts.transparent;
    world.add(nebula);
    const starGeo = this.track(new THREE.BufferGeometry());
    const stars = new Float32Array(5000 * 3);
    for (let i = 0; i < 5000; i++) {
      const v = new THREE.Vector3(prng.next() - 0.5, prng.next() - 0.5, prng.next() - 0.5)
        .normalize()
        .multiplyScalar(6000 + prng.next() * 2000);
      stars.set([v.x, v.y, v.z], i * 3);
    }
    starGeo.setAttribute('position', new THREE.BufferAttribute(stars, 3));
    const starField = new THREE.Points(
      starGeo,
      this.track(
        new THREE.PointsMaterial({
          color: 0xcfe8ff,
          size: 1.6,
          sizeAttenuation: false,
          depthWrite: false,
        }),
      ),
    );
    starField.visible = !this.opts.transparent;
    world.add(starField);

    // Lights
    world.add(new THREE.AmbientLight(0x6688aa, 0.25));
    world.add(new THREE.HemisphereLight(0x4477cc, 0x120610, 0.55));
    const sunLight = new THREE.DirectionalLight(0xffb36b, 2.6);
    sunLight.position.set(0, 300, 1200);
    world.add(sunLight);
    const rim = new THREE.DirectionalLight(0x00d9ff, 0.9);
    rim.position.set(-400, 150, -1500);
    world.add(rim);

    // Sun and storm
    this.sun = new THREE.Mesh(
      this.track(new THREE.SphereGeometry(420, 64, 32)),
      this.track(
        new THREE.ShaderMaterial({
          uniforms: { uTime: { value: 0 }, uIntensity: { value: 0 } },
          vertexShader: SUN_VERTEX,
          fragmentShader: SUN_FRAGMENT,
        }),
      ),
    );
    this.sun.position.set(0, -60, 1500);
    world.add(this.sun);
    const corona = new THREE.Sprite(
      this.track(
        new THREE.SpriteMaterial({
          map: this.glowTex,
          color: 0xff7a1a,
          blending: THREE.AdditiveBlending,
          depthWrite: false,
          transparent: true,
          opacity: 0.5,
        }),
      ),
    );
    corona.scale.setScalar(1900);
    corona.position.copy(this.sun.position);
    world.add(corona);

    const stormGeo = this.track(new THREE.PlaneGeometry(R * 14, R * 14, 1, 1));
    for (let layer = 0; layer < 3; layer++) {
      const mat = this.track(
        new THREE.ShaderMaterial({
          uniforms: { uTime: { value: 0 }, uIntensity: { value: 0 }, uLayer: { value: layer } },
          vertexShader: STORM_VERTEX,
          fragmentShader: STORM_FRAGMENT,
          transparent: true,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
          side: THREE.DoubleSide,
        }),
      );
      const mesh = new THREE.Mesh(stormGeo, mat);
      this.stormLayers.push(mesh);
      world.add(mesh);
    }

    // Asteroid field
    const rockGeo = this.track(createAsteroidGeometry(prng));
    const rockMat = this.track(
      new THREE.MeshStandardMaterial({
        color: 0x6b5d52,
        roughness: 0.95,
        metalness: 0.05,
        flatShading: true,
      }),
    );
    this.asteroids = new THREE.InstancedMesh(rockGeo, rockMat, q.asteroids);
    this.asteroidData = [];
    for (let i = 0; i < q.asteroids; i++) {
      const inside = prng.next() < 0.18;
      const r = inside
        ? R * (0.2 + prng.next() * 0.9)
        : R * (1.15 + Math.pow(prng.next(), 0.7) * 4);
      const a = prng.next() * Math.PI * 2;
      const z = -TRACK * (0.05 + prng.next() * 0.45);
      this.asteroidData.push({
        pos: new THREE.Vector3(Math.cos(a) * r, Math.sin(a) * r * 0.65, z),
        axis: new THREE.Vector3(
          prng.next() - 0.5,
          prng.next() - 0.5,
          prng.next() - 0.5,
        ).normalize(),
        speed: 0.1 + prng.next() * 0.6,
        scale: inside ? 1 + prng.next() * 2.5 : 2 + Math.pow(prng.next(), 2) * 16,
      });
    }
    this.asteroids.frustumCulled = false;
    world.add(this.asteroids);

    // Quantum Jump Gate
    const ringMat = this.track(
      new THREE.MeshStandardMaterial({
        color: 0x0b2a3a,
        emissive: 0x00d9ff,
        emissiveIntensity: 2.2,
        metalness: 0.8,
        roughness: 0.25,
      }),
    );
    const ring = new THREE.Mesh(
      this.track(new THREE.TorusGeometry(R * 1.3, 3.2, 20, 128)),
      ringMat,
    );
    ring.position.set(0, 0, -TRACK);
    world.add(ring);
    const outer = new THREE.Mesh(
      this.track(new THREE.TorusGeometry(R * 1.45, 1.1, 12, 128)),
      ringMat,
    );
    outer.position.copy(ring.position);
    world.add(outer);
    this.portal = new THREE.Mesh(
      this.track(new THREE.PlaneGeometry(R * 2.6, R * 2.6)),
      this.track(
        new THREE.ShaderMaterial({
          uniforms: { uTime: { value: 0 }, uFlash: { value: 0 } },
          vertexShader: STORM_VERTEX,
          fragmentShader: PORTAL_FRAGMENT,
          transparent: true,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
          side: THREE.DoubleSide,
        }),
      ),
    );
    this.portal.position.copy(ring.position);
    world.add(this.portal);
    this.gateLight = new THREE.PointLight(0x00d9ff, 4, R * 8, 1.2);
    this.gateLight.position.set(0, 0, -TRACK + 30);
    world.add(this.gateLight);

    // Fleet
    const shipMat = this.track(
      new THREE.MeshStandardMaterial({
        color: 0xffffff,
        metalness: 0.55,
        roughness: 0.35,
        emissive: 0x0a1622,
      }),
    );
    this.shipColors = plan.ships.map((s) => new THREE.Color().setHSL(s.hue / 360, 0.8, 0.55));
    // QR-056: group ships by hangar design, one instanced mesh per design.
    const byDesign = new Map<ShipId, number[]>();
    plan.ships.forEach((s, i) => {
      const d = this.shipChoice.get(s.name) ?? 'falcon';
      byDesign.set(d, [...(byDesign.get(d) ?? []), i]);
    });
    this.shipMeshes = [];
    this.shipSlot = new Array(n);
    for (const [design, members] of byDesign) {
      const mesh = new THREE.InstancedMesh(
        this.track(createShipGeometry(design)),
        shipMat,
        members.length,
      );
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.frustumCulled = false;
      members.forEach((ship, index) => {
        this.shipSlot[ship] = { mesh, index };
        mesh.setColorAt(index, this.shipColors[ship] as THREE.Color);
      });
      this.shipMeshes.push(mesh);
      world.add(mesh);
    }

    const engGeo = this.track(new THREE.BufferGeometry());
    engGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    engGeo.setAttribute('aColor', new THREE.BufferAttribute(new Float32Array(n * 3), 3));
    engGeo.setAttribute('aSize', new THREE.BufferAttribute(new Float32Array(n), 1));
    engGeo.setAttribute('aAlpha', new THREE.BufferAttribute(new Float32Array(n), 1));
    plan.ships.forEach((s, i) => {
      const c = new THREE.Color().setHSL(s.hue / 360, 0.9, 0.62);
      (engGeo.getAttribute('aColor') as THREE.BufferAttribute).setXYZ(i, c.r, c.g, c.b);
    });
    this.engines = new THREE.Points(
      engGeo,
      this.track(
        new THREE.ShaderMaterial({
          uniforms: { uMap: { value: this.glowTex }, uScale: { value: 400 } },
          vertexShader: POINTS_VERTEX,
          fragmentShader: POINTS_FRAGMENT,
          transparent: true,
          depthWrite: false,
          blending: THREE.AdditiveBlending,
        }),
      ),
    );
    this.engines.frustumCulled = false;
    world.add(this.engines);

    this.trails = this.track(new ParticlePool(q.trails, this.glowTex));
    this.fx = this.track(new ParticlePool(6000, this.glowTex));
    world.add(this.trails.points, this.fx.points);

    this.posX = new Float32Array(n);
    this.posY = new Float32Array(n);
    this.posZ = new Float32Array(n);
    this.alive = plan.ships.map(() => true);
    this.phaseOffset = Float32Array.from(plan.ships, () => prng.next() * Math.PI * 2);

    this.triggers = [];
    plan.ships.forEach((s, i) => {
      for (const t of s.hits) this.triggers.push({ t, kind: 'hit', ship: i });
      for (const t of s.boosts) this.triggers.push({ t, kind: 'boost', ship: i });
      if (s.eliminatedAtMs !== null)
        this.triggers.push({ t: s.eliminatedAtMs, kind: 'elim', ship: i });
    });
    this.triggers.sort((a, b) => a.t - b.t);
    this.triggerCursor = 0;
    this.emitters = [];

    for (let i = 0; i < this.opts.labels; i++) {
      const el = document.createElement('div');
      Object.assign(el.style, {
        position: 'absolute',
        left: '0',
        top: '0',
        transform: 'translate(-50%, -100%)',
        whiteSpace: 'nowrap',
        font: `600 ${Math.round(12 * this.opts.labelScale)}px "Exo 2", system-ui, sans-serif`,
        color: '#E8F4FF',
        textShadow: '0 0 6px rgba(0,0,0,0.9)',
        padding: `${Math.round(this.opts.labelScale)}px ${Math.round(6 * this.opts.labelScale)}px`,
        borderRadius: '3px',
        background: 'rgba(5,11,20,0.55)',
        borderLeft: `${Math.round(3 * this.opts.labelScale)}px solid #00D9FF`,
        display: 'none',
      });
      this.labelLayer.appendChild(el);
      this.labelEls.push(el);
    }
  }

  // ------------------------------------------------------------------ cameras

  private buildShots(plan: RacePlan): void {
    const prng = createPrng((plan.seed ^ 0xc0ffee) >>> 0);
    const slow = this.opts.reducedMotion ? 1.6 : 1;
    const ph = (id: PhaseId) =>
      plan.phases.find((p) => p.id === id) as { startMs: number; endMs: number };
    const shots: Shot[] = [
      { startMs: 0, kind: 'sunrise' },
      { startMs: ph('fleet').startMs, kind: 'fleetPan' },
      { startMs: ph('launch').startMs, kind: 'chase' },
      { startMs: Math.round((ph('launch').startMs + ph('launch').endMs) / 2), kind: 'overview' },
    ];
    const cycle = (from: number, to: number, pool: ShotKind[]) => {
      let t = from;
      let last: ShotKind | null = null;
      while (t < to - 1500) {
        let kind = prng.pick(pool);
        if (kind === last) kind = prng.pick(pool);
        shots.push({ startMs: Math.round(t), kind });
        last = kind;
        t += (4500 + prng.next() * 2000) * slow;
      }
    };
    cycle(ph('asteroids').startMs, ph('asteroids').endMs, [
      'asteroid',
      'chase',
      'front',
      'overview',
      'random',
      'cockpit',
    ]);
    cycle(ph('storm').startMs, ph('storm').endMs, [
      'storm',
      'overview',
      'chase',
      'front',
      'random',
    ]);
    shots.push({ startMs: ph('final').startMs, kind: 'finalists' });
    shots.push({ startMs: plan.finishMs - 4500, kind: 'gate' });
    shots.push({ startMs: plan.finishMs + 1500, kind: 'winner' });
    this.shots = shots.sort((a, b) => a.startMs - b.startMs);
  }

  private currentShot(): ShotKind {
    if (this.cameraMode !== 'auto') return this.cameraMode;
    let idx = 0;
    for (let i = 0; i < this.shots.length; i++)
      if ((this.shots[i] as Shot).startMs <= this.t) idx = i;
    if (idx !== this.shotIndex) {
      this.shotIndex = idx;
      this.shotSubject = -1;
      this.snapCamera = true;
    }
    return (this.shots[idx] as Shot).kind;
  }

  private snapCamera = true;

  private leaderIndex(): number {
    let best = -1;
    let bestZ = Infinity;
    for (let i = 0; i < this.posZ.length; i++) {
      if (!this.alive[i]) continue;
      const z = this.posZ[i] as number;
      if (z < bestZ) {
        bestZ = z;
        best = i;
      }
    }
    return best;
  }

  private shipVec(i: number, out: THREE.Vector3): THREE.Vector3 {
    return out.set(this.posX[i] as number, this.posY[i] as number, this.posZ[i] as number);
  }

  private packCentre(out: THREE.Vector3, count = 10): THREE.Vector3 {
    const order: number[] = [];
    for (let i = 0; i < this.posZ.length; i++) if (this.alive[i]) order.push(i);
    order.sort((a, b) => (this.posZ[a] as number) - (this.posZ[b] as number));
    const top = order.slice(0, Math.max(1, count));
    out.set(0, 0, 0);
    for (const i of top) out.add(this.shipVec(i, this.tmpS));
    return out.divideScalar(top.length || 1);
  }

  private updateCamera(dt: number): void {
    const plan = this.plan as RacePlan;
    const R = this.corridor;
    const shot = this.currentShot();
    const pos = this.wantPos;
    const look = this.wantLook;
    const centre = this.packCentre(new THREE.Vector3());
    const pickSubject = (kind: ShotKind) => {
      const stale = this.shotSubject < 0 || !this.alive[this.shotSubject];
      if (!stale) return;
      if (kind === 'random') {
        const active = this.alive.flatMap((a, i) => (a ? [i] : []));
        this.shotSubject = active.length
          ? (active[this.fxPrng.int(0, active.length - 1)] as number)
          : -1;
      } else {
        this.shotSubject = this.leaderIndex();
      }
    };
    const winnerIdx = plan.ships.findIndex((s) => s.name === plan.winnerName);

    switch (shot) {
      case 'sunrise': {
        const k = phaseProgress(plan, 'briefing', this.t);
        pos.set(R * 1.4 - k * R * 0.6, R * 0.35 + k * 6, -R * 1.6);
        look.set(0, 0, 600);
        break;
      }
      case 'fleetPan': {
        // Low pass in front of the parked fleet, close enough to read the names.
        const k = phaseProgress(plan, 'fleet', this.t);
        pos.set(-R * 0.8 + k * R * 1.6, R * 0.08 + 2, -R * 0.35 - 10);
        look.set(pos.x * 0.6, 0, 6);
        break;
      }
      case 'overview':
        pos.copy(centre).add(this.tmpV.set(R * 1.1, R * 0.8, R * 0.9 + 30));
        look.copy(centre).add(this.tmpV.set(0, 0, -50));
        break;
      case 'chase':
      case 'front':
      case 'cockpit':
      case 'random': {
        pickSubject(shot);
        if (this.shotSubject < 0) break;
        const s = this.shipVec(this.shotSubject, new THREE.Vector3());
        if (shot === 'front') {
          pos.copy(s).add(this.tmpV.set(3, 2.5, -24));
          look.copy(s).add(this.tmpV.set(0, 0, 12));
        } else if (shot === 'cockpit') {
          pos.copy(s).add(this.tmpV.set(0, 1.25, -1.6));
          look.copy(s).add(this.tmpV.set(0, 1, -80));
        } else {
          pos.copy(s).add(this.tmpV.set(0, 3.6, 15));
          look.copy(s).add(this.tmpV.set(0, 0.6, -30));
        }
        break;
      }
      case 'asteroid': {
        if (this.snapCamera || this.shotAnchor.lengthSq() === 0) {
          this.shotAnchor.copy(centre).add(this.tmpV.set(R * 0.85, R * 0.25, -160));
        }
        pos.copy(this.shotAnchor);
        look.copy(centre);
        break;
      }
      case 'storm': {
        // Ahead of the fleet, looking back: ships flee towards the camera with
        // the plasma wall rolling in behind them.
        const sz = -stormAt(plan, this.t) * TRACK;
        pos.set(R * 1.1, R * 0.45, centre.z - 70);
        look.set(0, -R * 0.1, sz);
        break;
      }
      case 'finalists': {
        const c = new THREE.Vector3();
        let count = 0;
        for (const name of plan.finalists) {
          const i = plan.ships.findIndex((s) => s.name === name);
          if (i >= 0 && this.alive[i]) {
            c.add(this.shipVec(i, this.tmpS));
            count++;
          }
        }
        c.divideScalar(Math.max(1, count));
        pos.copy(c).add(this.tmpV.set(R * 0.8, R * 0.3, -8));
        look.copy(c).add(this.tmpV.set(0, 0, -30));
        break;
      }
      case 'gate':
        // Beside the gate, watching the finalists dive through the ring.
        pos.set(R * 1.9, R * 0.35, -TRACK + 70);
        look.set(0, 0, -TRACK + 10).lerp(centre, 0.25);
        break;
      case 'winner': {
        const w = this.shipVec(winnerIdx, new THREE.Vector3());
        const a = this.t * (this.opts.reducedMotion ? 0.00012 : 0.00028);
        pos.copy(w).add(this.tmpV.set(Math.cos(a) * 15, 4, Math.sin(a) * 15));
        // Look slightly below the ship so it sits in the upper half, above the victory card.
        look.copy(w).add(this.tmpV.set(0, -3, 0));
        break;
      }
    }

    if (this.snapCamera) {
      this.camPos.copy(pos);
      this.camLook.copy(look);
      this.snapCamera = false;
    } else {
      const k = 1 - Math.exp(-dt * (this.opts.reducedMotion ? 2.2 : 4.0));
      this.camPos.lerp(pos, k);
      this.camLook.lerp(look, k);
    }
    this.camera.position.copy(this.camPos);
    if (!this.opts.reducedMotion) {
      const phase = phaseAt(plan, this.t).id;
      const shake = phase === 'storm' ? 0.25 : phase === 'final' ? 0.12 : 0;
      if (shake > 0) {
        this.camera.position.x += Math.sin(this.t * 0.031) * shake;
        this.camera.position.y += Math.cos(this.t * 0.027) * shake;
      }
    }
    this.camera.lookAt(this.camLook);
  }

  // -------------------------------------------------------------------- frame

  private loop = (): void => {
    this.raf = requestAnimationFrame(this.loop);
    const nowMs = performance.now();
    // Frame cap: skip callbacks that come too early (small tolerance for vsync jitter).
    if (this.lastRender !== 0 && nowMs - this.lastRender < 1000 / this.opts.maxFps - 2) return;
    this.lastRender = nowMs;
    this.measureFps(nowMs);
    const dt = this.lastFrame === 0 ? 0 : Math.min(0.1, (nowMs - this.lastFrame) / 1000);
    this.lastFrame = nowMs;
    if (!this.plan) {
      this.renderer.render(this.scene, this.camera);
      return;
    }
    const plan = this.plan;
    const prevT = this.t;
    if (this.clockSource) {
      const target = Math.min(Math.max(0, this.clockSource.now()), plan.durationMs);
      const wasPlaying = this.playing;
      this.playing = this.clockSource.playing() && target < plan.durationMs;
      // A jump (seek, restart, reconnect) must not replay every effect in between.
      if (target < this.t - 1 || target - this.t > 1500) this.seek(target);
      this.t = target;
      if (wasPlaying && !this.playing && target >= plan.durationMs) this.opts.onEnd?.();
    } else if (this.playing) {
      this.t = advanceRaceTime(plan, this.t, dt * 1000);
      if (this.t >= plan.durationMs) {
        this.playing = false;
        this.opts.onEnd?.();
      }
    }
    this.frame++;
    this.updateShips(plan);
    this.updateEnvironment(plan, dt);
    if (this.playing) this.fireTriggers(plan, prevT);
    this.emitTrails(plan, dt);
    this.trails?.update(this.playing ? dt : 0);
    this.fx?.update(this.playing ? dt : dt * 0.25);
    this.updateCamera(dt);
    this.updateLabels(plan);
    if (this.composer) this.composer.render();
    else this.renderer.render(this.scene, this.camera);
    this.opts.onFrame?.(this.t);
  };

  private visualProgress(s: ShipPlan): number {
    const plan = this.plan as RacePlan;
    if (this.t <= plan.finishMs) return progressAt(plan, s, this.t);
    const k = s.progress.length - 1;
    const v = (s.progress[k] as number) - (s.progress[k - 1] as number);
    return (
      (s.progress[k] as number) + (Math.max(v, 0.001) * (this.t - plan.finishMs)) / plan.stepMs
    );
  }

  private boostLevel(s: ShipPlan): number {
    let level = 0;
    for (const b of s.boosts) {
      const d = this.t - b;
      if (d >= 0 && d < 2200) level = Math.max(level, d < 300 ? d / 300 : 1 - (d - 300) / 1900);
    }
    return level;
  }

  private updateShips(plan: RacePlan): void {
    const eng = (this.engines as THREE.Points).geometry;
    const ePos = eng.getAttribute('position') as THREE.BufferAttribute;
    const eSize = eng.getAttribute('aSize') as THREE.BufferAttribute;
    const eAlpha = eng.getAttribute('aAlpha') as THREE.BufferAttribute;
    const R = this.corridor;
    const scale = plan.ships.length > 300 ? 0.8 : 1;
    const moving = this.t >= plan.motionStartMs;
    const launchK = phaseProgress(plan, 'launch', this.t);
    plan.ships.forEach((s, i) => {
      const off = this.phaseOffset[i] as number;
      const alive = isActive(s, this.t + 150);
      this.alive[i] = alive;
      const p = this.visualProgress(s);
      const wx = Math.sin(this.t * 0.00055 + off) * (moving ? 1.8 : 0.3);
      const wy = Math.cos(this.t * 0.0004 + off * 1.3) * (moving ? 1.0 : 0.25);
      const x = s.lane.x * R + wx;
      const y = s.lane.y * R * 0.55 + wy;
      const z = -p * TRACK;
      this.posX[i] = x;
      this.posY[i] = y;
      this.posZ[i] = z;
      const bank = -Math.cos(this.t * 0.00055 + off) * (moving ? 0.35 : 0.05);
      this.tmpE.set(0, 0, bank);
      this.tmpQ.setFromEuler(this.tmpE);
      this.tmpS.setScalar(alive ? scale : 0);
      this.tmpM.compose(this.tmpV.set(x, y, z), this.tmpQ, this.tmpS);
      const slot = this.shipSlot[i] as { mesh: THREE.InstancedMesh; index: number };
      slot.mesh.setMatrixAt(slot.index, this.tmpM);
      const boost = alive ? this.boostLevel(s) : 0;
      ePos.setXYZ(i, x, y - 0.05, z + 2.0 * scale);
      const ignite = moving ? 1 : Math.max(0.15, launchK);
      eSize.setX(i, alive ? (2.5 + s.energy * 3 + boost * 7) * ignite * scale : 0);
      eAlpha.setX(i, alive ? 0.75 + boost * 0.25 : 0);
    });
    for (const m of this.shipMeshes) m.instanceMatrix.needsUpdate = true;
    ePos.needsUpdate = true;
    eSize.needsUpdate = true;
    eAlpha.needsUpdate = true;
  }

  private updateEnvironment(plan: RacePlan, dt: number): void {
    const time = this.t / 1000;
    const phase = phaseAt(plan, this.t).id;
    const intensity =
      phase === 'briefing' || phase === 'fleet'
        ? 0.25
        : phase === 'launch' || phase === 'asteroids'
          ? 0.35 + phaseProgress(plan, 'asteroids', this.t) * 0.2
          : phase === 'storm'
            ? 0.55 + phaseProgress(plan, 'storm', this.t) * 0.45
            : 1;
    const sunMat = (this.sun as THREE.Mesh).material as THREE.ShaderMaterial;
    (sunMat.uniforms.uTime as THREE.IUniform).value = time;
    (sunMat.uniforms.uIntensity as THREE.IUniform).value = intensity;
    const sz = -stormAt(plan, this.t) * TRACK;
    this.stormLayers.forEach((m, layer) => {
      m.position.set(0, 0, sz + 15 + layer * 35);
      const mat = m.material as THREE.ShaderMaterial;
      (mat.uniforms.uTime as THREE.IUniform).value = time;
      (mat.uniforms.uIntensity as THREE.IUniform).value = intensity;
    });
    // embers blown ahead of the storm front
    if (this.playing && this.fx) {
      const R = this.corridor;
      const count = Math.round((this.opts.quality === 'low' ? 4 : 10) * intensity);
      const c = new THREE.Color();
      for (let i = 0; i < count; i++) {
        const a = this.fxPrng.next() * Math.PI * 2;
        const r = R * 2.6 * Math.sqrt(this.fxPrng.next());
        c.setHSL(0.03 + this.fxPrng.next() * 0.07, 1, 0.55);
        this.fx.emit(
          Math.cos(a) * r,
          Math.sin(a) * r * 0.7,
          sz + 10,
          0,
          0,
          -(140 + this.fxPrng.next() * 260) * intensity,
          c,
          3 + this.fxPrng.next() * 5,
          0.9 + this.fxPrng.next() * 0.6,
        );
      }
    }
    const rocks = this.asteroids as THREE.InstancedMesh;
    this.asteroidData.forEach((a, i) => {
      this.tmpQ.setFromAxisAngle(a.axis, time * a.speed + i);
      this.tmpS.setScalar(a.scale);
      this.tmpM.compose(a.pos, this.tmpQ, this.tmpS);
      rocks.setMatrixAt(i, this.tmpM);
    });
    rocks.instanceMatrix.needsUpdate = true;

    this.finishFlash = Math.max(0, this.finishFlash - dt * 0.8);
    const portalMat = (this.portal as THREE.Mesh).material as THREE.ShaderMaterial;
    (portalMat.uniforms.uTime as THREE.IUniform).value = time;
    (portalMat.uniforms.uFlash as THREE.IUniform).value = this.finishFlash;
    (this.gateLight as THREE.PointLight).intensity = 4 + this.finishFlash * 30;
  }

  private fireTriggers(plan: RacePlan, prevT: number): void {
    const fx = this.fx as ParticlePool;
    const c = new THREE.Color();
    while (this.triggerCursor < this.triggers.length) {
      const tr = this.triggers[this.triggerCursor] as Trigger;
      if (tr.t > this.t) break;
      this.triggerCursor++;
      if (tr.t <= prevT - 1000) continue; // skipped by a seek
      const x = this.posX[tr.ship] as number;
      const y = this.posY[tr.ship] as number;
      const z = this.posZ[tr.ship] as number;
      const burst = (
        count: number,
        speed: number,
        hue: [number, number],
        size: number,
        life: number,
      ) => {
        for (let k = 0; k < count; k++) {
          const v = this.tmpV
            .set(this.fxPrng.next() - 0.5, this.fxPrng.next() - 0.5, this.fxPrng.next() - 0.5)
            .normalize()
            .multiplyScalar(speed * (0.3 + this.fxPrng.next()));
          c.setHSL(
            hue[0] + this.fxPrng.next() * (hue[1] - hue[0]),
            1,
            0.55 + this.fxPrng.next() * 0.2,
          );
          fx.emit(
            x,
            y,
            z,
            v.x,
            v.y,
            v.z - 40,
            c,
            size * (0.5 + this.fxPrng.next()),
            life * (0.6 + this.fxPrng.next() * 0.6),
            1.4,
          );
        }
      };
      if (tr.kind === 'hit') {
        burst(40, 60, [0.05, 0.14], 2.2, 0.5);
        fx.emit(x, y, z, 0, 0, -45, c.set(0x00d9ff), 22, 0.35);
      } else if (tr.kind === 'boost') {
        const hue = (plan.ships[tr.ship] as ShipPlan).hue / 360;
        for (let k = 0; k < 26; k++) {
          c.setHSL(hue, 0.9, 0.6 + this.fxPrng.next() * 0.2);
          fx.emit(
            x + (this.fxPrng.next() - 0.5),
            y + (this.fxPrng.next() - 0.5),
            z + 2,
            0,
            0,
            60 + this.fxPrng.next() * 90,
            c,
            4,
            0.6,
          );
        }
      } else {
        burst(130, 110, [0.0, 0.12], 4.5, 1.4);
        burst(30, 40, [0.55, 0.6], 2, 1.8);
        fx.emit(x, y, z, 0, 0, -20, c.set(0xffffff), 70, 0.35);
      }
    }
    if (!this.finishFired && this.t >= plan.finishMs) {
      this.finishFired = true;
      this.finishFlash = 1;
      const R = this.corridor;
      for (let k = 0; k < 260; k++) {
        const a = this.fxPrng.next() * Math.PI * 2;
        c.setHSL(0.5 + this.fxPrng.next() * 0.25, 1, 0.65);
        fx.emit(
          Math.cos(a) * R * 1.3,
          Math.sin(a) * R * 1.3,
          -TRACK,
          Math.cos(a) * 40,
          Math.sin(a) * 40,
          -30 * this.fxPrng.next(),
          c,
          5,
          1.6,
          0.6,
        );
      }
    }
  }

  private emitTrails(plan: RacePlan, dt: number): void {
    const trails = this.trails as ParticlePool;
    if (!this.playing || this.t < plan.motionStartMs) return;
    const q = FX_QUALITY[this.opts.quality];
    if (this.frame % 15 === 1 || this.emitters.length === 0) {
      const order: number[] = [];
      for (let i = 0; i < this.posZ.length; i++) if (this.alive[i]) order.push(i);
      order.sort((a, b) => (this.posZ[a] as number) - (this.posZ[b] as number));
      this.emitters = order.slice(0, q.emitters);
    }
    const c = new THREE.Color();
    const life = this.opts.reducedMotion ? 0.35 : 0.65;
    for (const i of this.emitters) {
      if (!this.alive[i]) continue;
      const s = plan.ships[i] as ShipPlan;
      const boost = this.boostLevel(s);
      const per = 1 + Math.round(boost * 2);
      for (let k = 0; k < per; k++) {
        c.setHSL(s.hue / 360, 0.85, 0.55 + boost * 0.25);
        trails.emit(
          (this.posX[i] as number) + (this.fxPrng.next() - 0.5) * 0.4,
          (this.posY[i] as number) + (this.fxPrng.next() - 0.5) * 0.4,
          (this.posZ[i] as number) + 2.2,
          0,
          0,
          8,
          c,
          1.6 + s.energy * 1.4 + boost * 2.5,
          life * (1 + boost * 0.6) * Math.min(1, 0.016 / Math.max(dt, 0.001) + 0.5),
        );
      }
    }
  }

  private updateLabels(plan: RacePlan): void {
    if (this.labelEls.length === 0 || this.frame % 2 !== 0) return;
    const fleet = plan.phases.find((p) => p.id === 'fleet');
    if (fleet && this.t < fleet.startMs) {
      // The emergency briefing owns the screen; tags appear with the fleet.
      for (const el of this.labelEls) el.style.display = 'none';
      return;
    }
    const w = this.container.clientWidth;
    const h = this.container.clientHeight;
    let ids: number[];
    if (this.t >= plan.finishMs) {
      ids = plan.finalists.map((n) => plan.ships.findIndex((s) => s.name === n));
    } else {
      ids = [];
      for (let i = 0; i < this.posZ.length; i++) if (this.alive[i]) ids.push(i);
      ids.sort((a, b) => (this.posZ[a] as number) - (this.posZ[b] as number));
    }
    ids = ids.slice(0, this.labelEls.length);
    this.labelEls.forEach((el, k) => {
      const i = ids[k];
      if (i === undefined || i < 0) {
        el.style.display = 'none';
        return;
      }
      const v = this.shipVec(i, this.tmpV)
        .add(this.tmpS.set(0, 2.2, 0))
        .project(this.camera);
      const dist = this.camera.position.distanceTo(this.shipVec(i, this.tmpS));
      if (v.z > 1 || v.x < -1.1 || v.x > 1.1 || v.y < -1.1 || v.y > 1.1 || dist > 900) {
        el.style.display = 'none';
        return;
      }
      const s = plan.ships[i] as ShipPlan;
      const text = `${s.displayName} · ${s.weight}`;
      if (el.textContent !== text) el.textContent = text;
      el.style.borderLeftColor = `hsl(${s.hue} 80% 60%)`;
      el.style.display = 'block';
      el.style.transform = `translate(${((v.x + 1) / 2) * w}px, ${((1 - v.y) / 2) * h}px) translate(-50%, -100%)`;
    });
  }
}

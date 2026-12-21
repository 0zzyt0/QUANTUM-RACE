import { useEffect, useRef } from 'react';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import ueeEmblemUrl from '../assets/uee-emblem.png';
import vanduulEmblemUrl from '../assets/vanduul-emblem.png';
import { coinAudio } from '../audio/coinAudio';

export type Coin3DRoundMode = 'idle' | 'open' | 'settled' | 'cancelled';

export interface Coin3DSceneProps {
  roundMode: Coin3DRoundMode;
  /** Authoritative winning side ('uee' | 'vanduul' | null). Strictly null prior to reveal/settlement. */
  winner: 'uee' | 'vanduul' | null;
  /** Incrementing nonce to trigger a physical 3D coin toss + metallic sound. */
  tossNonce: number;
  tossTarget: 'uee' | 'vanduul' | null;
  reducedMotion: boolean;
}

function createCoinDiscGeometry(radius: number, radialRings = 72, angularSegs = 160) {
  const positions: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];

  positions.push(0, 0, 0);
  uvs.push(0.5, 0.5);

  for (let r = 1; r <= radialRings; r++) {
    const frac = r / radialRings;
    const rad = frac * radius;
    for (let s = 0; s <= angularSegs; s++) {
      const theta = (s / angularSegs) * Math.PI * 2;
      const cos = Math.cos(theta);
      const sin = Math.sin(theta);
      positions.push(cos * rad, sin * rad, 0);
      uvs.push(0.5 + cos * frac * 0.5, 0.5 + sin * frac * 0.5);
    }
  }

  const stride = angularSegs + 1;
  for (let s = 0; s < angularSegs; s++) {
    indices.push(0, 1 + s, 1 + s + 1);
  }
  for (let r = 1; r < radialRings; r++) {
    const rowA = 1 + (r - 1) * stride;
    const rowB = 1 + r * stride;
    for (let s = 0; s < angularSegs; s++) {
      const a = rowA + s;
      const b = rowA + s + 1;
      const c = rowB + s;
      const d = rowB + s + 1;
      indices.push(a, c, b);
      indices.push(b, c, d);
    }
  }

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

function createReededEdgeGeometry(radius: number, thickness: number, teeth = 144) {
  const geo = new THREE.CylinderGeometry(radius, radius, thickness, teeth * 2, 1, true);
  const pos = geo.getAttribute('position');
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const z = pos.getZ(i);
    const angle = Math.atan2(z, x);
    const tooth = Math.cos(angle * teeth) * 0.014;
    const curR = Math.hypot(x, z);
    if (curR > 0.0001) {
      const scale = (curR + tooth) / curR;
      pos.setX(i, x * scale);
      pos.setZ(i, z * scale);
    }
  }
  pos.needsUpdate = true;
  geo.computeVertexNormals();
  geo.rotateX(Math.PI / 2);
  return geo;
}

function buildMintedGoldCoinMaps(emblemImg: HTMLImageElement, side: 'uee' | 'vanduul') {
  const size = 1024;
  const cx = size * 0.5;
  const cy = size * 0.5;
  const R = size * 0.5;

  const maskCanvas = document.createElement('canvas');
  maskCanvas.width = size;
  maskCanvas.height = size;
  const mg = maskCanvas.getContext('2d');
  if (!mg) return null;
  mg.fillStyle = '#000000';
  mg.fillRect(0, 0, size, size);

  const tmpCanvas = document.createElement('canvas');
  tmpCanvas.width = 512;
  tmpCanvas.height = 512;
  const tg = tmpCanvas.getContext('2d');
  if (!tg) return null;
  tg.drawImage(emblemImg, 0, 0, 512, 512);
  const tImg = tg.getImageData(0, 0, 512, 512);
  for (let i = 0; i < tImg.data.length; i += 4) {
    const whiteScore = Math.min(tImg.data[i] ?? 0, tImg.data[i + 1] ?? 0, tImg.data[i + 2] ?? 0);
    const alpha = Math.max(0, Math.min(255, Math.round(((whiteScore - 95) / 115) * 255)));
    tImg.data[i] = 255;
    tImg.data[i + 1] = 255;
    tImg.data[i + 2] = 255;
    tImg.data[i + 3] = alpha;
  }
  tg.putImageData(tImg, 0, 0);

  const emblemScale = side === 'uee' ? 0.72 : 0.66;
  const drawSz = size * emblemScale;
  const offsetY = side === 'uee' ? 0 : size * 0.015;
  mg.drawImage(tmpCanvas, cx - drawSz * 0.5, cy - drawSz * 0.5 + offsetY, drawSz, drawSz);

  mg.strokeStyle = '#ffffff';
  mg.fillStyle = '#ffffff';

  mg.lineWidth = size * 0.026;
  mg.beginPath();
  mg.arc(cx, cy, R * 0.945, 0, Math.PI * 2);
  mg.stroke();

  mg.lineWidth = size * 0.013;
  mg.beginPath();
  mg.arc(cx, cy, R * 0.825, 0, Math.PI * 2);
  mg.stroke();

  mg.lineWidth = size * 0.006;
  mg.beginPath();
  mg.arc(cx, cy, R * 0.785, 0, Math.PI * 2);
  mg.stroke();

  const drawMintBars = (angleRad: number, count: number) => {
    mg.save();
    mg.translate(cx, cy);
    mg.rotate(angleRad);
    const spread = 14;
    for (let k = 0; k < count; k++) {
      const bx = (k - (count - 1) / 2) * spread;
      mg.fillRect(bx - 4, -R * 0.915, 8, R * 0.065);
    }
    mg.restore();
  };
  drawMintBars(0, 3);
  drawMintBars(Math.PI, 3);
  drawMintBars(Math.PI * 0.5, 2);
  drawMintBars(-Math.PI * 0.5, 2);

  for (let d = 0; d < 120; d++) {
    const a = (d / 120) * Math.PI * 2;
    mg.save();
    mg.translate(cx, cy);
    mg.rotate(a);
    mg.fillRect(-2.5, -R * 0.99, 5, R * 0.036);
    mg.restore();
  }

  const mData = mg.getImageData(0, 0, size, size).data;
  const binH = new Float32Array(size * size);
  for (let i = 0; i < size * size; i++) {
    binH[i] = (mData[i * 4] ?? 0) / 255;
  }

  const blurPass = (src: Float32Array, dst: Float32Array, radius: number) => {
    const tmp = new Float32Array(size * size);
    const inv = 1 / (radius * 2 + 1);
    for (let y = 0; y < size; y++) {
      const row = y * size;
      let sum = 0;
      for (let k = -radius; k <= radius; k++) {
        sum += src[row + Math.max(0, Math.min(size - 1, k))] ?? 0;
      }
      for (let x = 0; x < size; x++) {
        tmp[row + x] = sum * inv;
        const xSub = Math.max(0, x - radius);
        const xAdd = Math.min(size - 1, x + radius + 1);
        sum += (src[row + xAdd] ?? 0) - (src[row + xSub] ?? 0);
      }
    }
    for (let x = 0; x < size; x++) {
      let sum = 0;
      for (let k = -radius; k <= radius; k++) {
        sum += tmp[Math.max(0, Math.min(size - 1, k)) * size + x] ?? 0;
      }
      for (let y = 0; y < size; y++) {
        dst[y * size + x] = sum * inv;
        const ySub = Math.max(0, y - radius);
        const yAdd = Math.min(size - 1, y + radius + 1);
        sum += (tmp[yAdd * size + x] ?? 0) - (tmp[ySub * size + x] ?? 0);
      }
    }
  };

  const bevelH = new Float32Array(size * size);
  const softAoH = new Float32Array(size * size);
  blurPass(binH, bevelH, 2);
  blurPass(binH, softAoH, 6);

  const finalH = new Float32Array(size * size);
  for (let i = 0; i < size * size; i++) {
    finalH[i] = Math.min(1, (bevelH[i] ?? 0) * 0.82 + (softAoH[i] ?? 0) * 0.18);
  }

  const albedoCanvas = document.createElement('canvas');
  albedoCanvas.width = size;
  albedoCanvas.height = size;
  const ag = albedoCanvas.getContext('2d');
  const normalCanvas = document.createElement('canvas');
  normalCanvas.width = size;
  normalCanvas.height = size;
  const ng = normalCanvas.getContext('2d');
  const roughCanvas = document.createElement('canvas');
  roughCanvas.width = size;
  roughCanvas.height = size;
  const rg = roughCanvas.getContext('2d');
  if (!ag || !ng || !rg) return null;

  const albedoImg = ag.createImageData(size, size);
  const normalImg = ng.createImageData(size, size);
  const roughImg = rg.createImageData(size, size);

  const normalStrength = 4.6;
  for (let y = 0; y < size; y++) {
    const ym = Math.max(0, y - 1);
    const yp = Math.min(size - 1, y + 1);
    const dyC = y - cy;
    for (let x = 0; x < size; x++) {
      const xm = Math.max(0, x - 1);
      const xp = Math.min(size - 1, x + 1);
      const dxC = x - cx;
      const idxPix = y * size + x;
      const idx = idxPix * 4;

      const rad = Math.hypot(dxC, dyC);
      const ang = Math.atan2(dyC, dxC);
      const brushedGrain =
        (Math.sin(rad * 1.45) * 0.5 + Math.sin(rad * 3.1 + ang * 2.0) * 0.5) * 0.018;

      const tl = finalH[ym * size + xm] ?? 0;
      const tc = finalH[ym * size + x] ?? 0;
      const tr = finalH[ym * size + xp] ?? 0;
      const ml = finalH[y * size + xm] ?? 0;
      const mr = finalH[y * size + xp] ?? 0;
      const bl = finalH[yp * size + xm] ?? 0;
      const bc = finalH[yp * size + x] ?? 0;
      const br = finalH[yp * size + xp] ?? 0;

      const gx = (tr + 2 * mr + br - (tl + 2 * ml + bl)) * normalStrength;
      const gy = (tl + 2 * tc + tr - (bl + 2 * bc + br)) * normalStrength;
      const raised = bevelH[idxPix] ?? 0;
      const isFlat = 1 - raised;
      const radialN = Math.cos(rad * 1.9) * 0.07 * isFlat;
      const nx = gx + (rad > 1 ? (dxC / rad) * radialN : 0);
      const ny = gy + (rad > 1 ? (dyC / rad) * radialN : 0);
      const nz = 1.0;
      const invLen = 1 / Math.hypot(nx, ny, nz);

      normalImg.data[idx] = Math.round((-nx * invLen * 0.5 + 0.5) * 255);
      normalImg.data[idx + 1] = Math.round((-ny * invLen * 0.5 + 0.5) * 255);
      normalImg.data[idx + 2] = Math.round((nz * invLen * 0.5 + 0.5) * 255);
      normalImg.data[idx + 3] = 255;

      const creaseAo = Math.max(0, (softAoH[idxPix] ?? 0) - raised);
      const shade = 1.0 - creaseAo * 0.62 + raised * 0.09 + brushedGrain;

      albedoImg.data[idx] = Math.max(0, Math.min(255, Math.round(246 * shade)));
      albedoImg.data[idx + 1] = Math.max(0, Math.min(255, Math.round(192 * shade)));
      albedoImg.data[idx + 2] = Math.max(0, Math.min(255, Math.round(62 * shade)));
      albedoImg.data[idx + 3] = 255;

      const slope = Math.min(1, Math.hypot(gx, gy) * 0.35);
      const roughVal = 42 + raised * 46 - slope * 24 + brushedGrain * 90;
      const roughByte = Math.max(26, Math.min(125, Math.round(roughVal)));
      roughImg.data[idx] = roughByte;
      roughImg.data[idx + 1] = roughByte;
      roughImg.data[idx + 2] = roughByte;
      roughImg.data[idx + 3] = 255;
    }
  }
  ag.putImageData(albedoImg, 0, 0);
  ng.putImageData(normalImg, 0, 0);
  rg.putImageData(roughImg, 0, 0);

  const map = new THREE.CanvasTexture(albedoCanvas);
  map.colorSpace = THREE.SRGBColorSpace;
  map.anisotropy = 8;

  const normalMap = new THREE.CanvasTexture(normalCanvas);
  normalMap.anisotropy = 8;

  const roughnessMap = new THREE.CanvasTexture(roughCanvas);
  roughnessMap.anisotropy = 8;

  return { map, normalMap, roughnessMap, heightField: finalH, size };
}

function applyMintedReliefToDisc(
  geo: THREE.BufferGeometry,
  heightField: Float32Array,
  size: number,
  reliefDepth = 0.062,
) {
  const pos = geo.getAttribute('position');
  const uv = geo.getAttribute('uv');
  for (let i = 0; i < pos.count; i++) {
    const u = uv.getX(i);
    const v = uv.getY(i);
    const dist = Math.hypot((u - 0.5) * 2, (v - 0.5) * 2);
    const edgeWeld = dist > 0.965 ? Math.max(0, (1.0 - dist) / 0.035) : 1.0;
    const px = Math.max(0, Math.min(size - 1, Math.round(u * (size - 1))));
    const py = Math.max(0, Math.min(size - 1, Math.round((1 - v) * (size - 1))));
    pos.setZ(i, (heightField[py * size + px] ?? 0) * reliefDepth * edgeWeld);
  }
  pos.needsUpdate = true;
  geo.computeVertexNormals();
}

/**
 * Pure alpha-transparent Three.js PBR 24K Proof Gold Coin (SQP-030).
 * Die-struck relief from local UEE & Vanduul emblems; zero external CDNs.
 */
export function Coin3DScene({
  roundMode,
  winner,
  tossNonce,
  tossTarget,
  reducedMotion,
}: Coin3DSceneProps) {
  const hostRef = useRef<HTMLDivElement | null>(null);
  const stateRef = useRef({ roundMode, winner, tossTarget, reducedMotion });
  stateRef.current = { roundMode, winner, tossTarget, reducedMotion };

  const animRef = useRef({
    flipping: false,
    flipElapsed: 0,
    flipDuration: 1.65,
    landSoundPlayed: false,
    targetRotY: 0,
    bounceTimer: 0,
  });

  useEffect(() => {
    if (tossNonce <= 0) return;
    const anim = animRef.current;
    anim.targetRotY = tossTarget === 'uee' ? 0 : tossTarget === 'vanduul' ? Math.PI : Math.PI * 0.5;
    if (stateRef.current.reducedMotion) {
      anim.flipping = false;
      anim.landSoundPlayed = true;
      coinAudio.playCoinLand(tossTarget);
      return;
    }
    anim.flipping = true;
    anim.flipElapsed = 0;
    anim.landSoundPlayed = false;
    anim.bounceTimer = 0;
    coinAudio.playCoinToss();
  }, [tossNonce, tossTarget]);

  useEffect(() => {
    const container = hostRef.current;
    if (!container) return;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: true,
        alpha: true,
        premultipliedAlpha: false,
        powerPreference: 'high-performance',
      });
    } catch {
      return;
    }

    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.setClearColor(0x000000, 0);
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.12;
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    renderer.domElement.style.display = 'block';
    renderer.domElement.style.background = 'transparent';
    container.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    scene.background = null;

    const camera = new THREE.PerspectiveCamera(34, 1, 0.1, 100);
    camera.position.set(0, 0.2, 8.6);
    camera.lookAt(0, 0.15, 0);

    const pmrem = new THREE.PMREMGenerator(renderer);
    const envRT = pmrem.fromScene(new RoomEnvironment(), 0.035);
    scene.environment = envRT.texture;
    pmrem.dispose();

    const keyLight = new THREE.DirectionalLight(0xfff8e7, 3.4);
    keyLight.position.set(5.2, 6.2, 5.4);
    scene.add(keyLight);

    const counterLight = new THREE.DirectionalLight(0xffe0a3, 1.8);
    counterLight.position.set(-5.5, -4.0, 4.2);
    scene.add(counterLight);

    const ueeRimLight = new THREE.PointLight(0x38bdf8, 7.0, 18);
    ueeRimLight.position.set(4.5, 1.4, 2.2);
    scene.add(ueeRimLight);

    const vanduulRimLight = new THREE.PointLight(0xff3b5c, 7.0, 18);
    vanduulRimLight.position.set(-4.5, 1.4, 2.2);
    scene.add(vanduulRimLight);

    const glintLight = new THREE.PointLight(0xffffff, 12.5, 16);
    glintLight.position.set(0, 3.0, 4.6);
    scene.add(glintLight);

    const fillLight = new THREE.AmbientLight(0xffedd5, 0.32);
    scene.add(fillLight);

    const coinPivot = new THREE.Group();
    scene.add(coinPivot);

    const coinRadius = 1.48;
    const coinThickness = 0.21;

    const edgeGeo = createReededEdgeGeometry(coinRadius, coinThickness, 144);
    const edgeMat = new THREE.MeshPhysicalMaterial({
      color: 0xf4bd46,
      metalness: 0.98,
      roughness: 0.2,
      clearcoat: 0.35,
      clearcoatRoughness: 0.12,
      envMapIntensity: 1.65,
    });
    coinPivot.add(new THREE.Mesh(edgeGeo, edgeMat));

    const lipGeo = new THREE.TorusGeometry(coinRadius - 0.025, 0.056, 20, 144);
    const lipMat = new THREE.MeshPhysicalMaterial({
      color: 0xffca52,
      metalness: 0.98,
      roughness: 0.14,
      clearcoat: 0.55,
      clearcoatRoughness: 0.08,
      envMapIntensity: 1.8,
    });
    const frontLip = new THREE.Mesh(lipGeo, lipMat);
    frontLip.position.z = coinThickness / 2 - 0.004;
    const backLip = new THREE.Mesh(lipGeo, lipMat);
    backLip.position.z = -coinThickness / 2 + 0.004;
    coinPivot.add(frontLip, backLip);

    const frontDiscGeo = createCoinDiscGeometry(coinRadius - 0.02, 72, 160);
    const backDiscGeo = createCoinDiscGeometry(coinRadius - 0.02, 72, 160);

    const frontMat = new THREE.MeshPhysicalMaterial({
      color: 0xffffff,
      metalness: 0.96,
      roughness: 1.0,
      normalScale: new THREE.Vector2(1.85, 1.85),
      clearcoat: 0.28,
      clearcoatRoughness: 0.15,
      envMapIntensity: 1.75,
    });
    const backMat = new THREE.MeshPhysicalMaterial({
      color: 0xffffff,
      metalness: 0.96,
      roughness: 1.0,
      normalScale: new THREE.Vector2(1.85, 1.85),
      clearcoat: 0.28,
      clearcoatRoughness: 0.15,
      envMapIntensity: 1.75,
    });

    const frontDisc = new THREE.Mesh(frontDiscGeo, frontMat);
    frontDisc.position.z = coinThickness / 2 - 0.01;
    const backDisc = new THREE.Mesh(backDiscGeo, backMat);
    backDisc.position.z = -coinThickness / 2 + 0.01;
    backDisc.rotation.y = Math.PI;
    coinPivot.add(frontDisc, backDisc);

    let disposed = false;
    const extraTextures: THREE.Texture[] = [];

    const stampFace = (
      url: string,
      side: 'uee' | 'vanduul',
      mat: THREE.MeshPhysicalMaterial,
      geo: THREE.BufferGeometry,
    ) => {
      const img = new Image();
      img.onload = () => {
        if (disposed) return;
        const maps = buildMintedGoldCoinMaps(img, side);
        if (!maps) return;
        extraTextures.push(maps.map, maps.normalMap, maps.roughnessMap);
        applyMintedReliefToDisc(geo, maps.heightField, maps.size, 0.062);
        mat.map = maps.map;
        mat.normalMap = maps.normalMap;
        mat.clearcoatNormalMap = maps.normalMap;
        mat.clearcoatNormalScale = new THREE.Vector2(0.85, 0.85);
        mat.roughnessMap = maps.roughnessMap;
        mat.needsUpdate = true;
      };
      img.src = url;
    };
    stampFace(ueeEmblemUrl, 'uee', frontMat, frontDiscGeo);
    stampFace(vanduulEmblemUrl, 'vanduul', backMat, backDiscGeo);

    const syncSize = () => {
      const w = Math.max(1, container.clientWidth);
      const h = Math.max(1, container.clientHeight);
      const aspect = w / h;
      camera.aspect = aspect;
      camera.updateProjectionMatrix();
      const tanHalfV = Math.tan(THREE.MathUtils.degToRad(camera.fov) * 0.5);
      const tanHalfH = tanHalfV * aspect;
      const distV = 2.68 / tanHalfV;
      const distH = 2.18 / tanHalfH;
      camera.position.set(0, 0.22, Math.max(distV, distH));
      camera.lookAt(0, 0.12, 0);
      renderer.setSize(w, h, false);
    };
    syncSize();
    const ro = new ResizeObserver(syncSize);
    ro.observe(container);

    let rafId = 0;
    let lastTime = performance.now();
    let elapsed = 0;

    const tick = (now: number) => {
      rafId = window.requestAnimationFrame(tick);
      const dt = Math.min(0.05, (now - lastTime) / 1000);
      lastTime = now;
      elapsed += dt;

      const anim = animRef.current;
      const cur = stateRef.current;

      glintLight.position.set(
        Math.cos(elapsed * 1.4) * 4.2,
        2.1 + Math.sin(elapsed * 1.9) * 1.6,
        4.4,
      );

      if (cur.reducedMotion) {
        const baseY = cur.winner === 'uee' ? 0 : cur.winner === 'vanduul' ? Math.PI : 0.25;
        coinPivot.position.set(0, 0, 0);
        coinPivot.rotation.set(0, baseY, 0);
      } else if (anim.flipping) {
        anim.flipElapsed += dt;
        const u = Math.min(1, anim.flipElapsed / anim.flipDuration);
        const easeOut = 1 - Math.pow(1 - u, 3);

        const arcY = 4 * 0.82 * u * (1 - u);
        const popZ = Math.sin(u * Math.PI) * 0.55;
        coinPivot.position.set(0, arcY, popZ);

        coinPivot.rotation.x = easeOut * Math.PI * 2 * 6;
        coinPivot.rotation.y = easeOut * (Math.PI * 2 * 2 + anim.targetRotY);
        coinPivot.rotation.z = Math.sin(u * Math.PI * 4) * 0.22 * (1 - u);
        glintLight.intensity = 12.5 + Math.sin(u * Math.PI) * 10.0;

        if (u >= 1) {
          anim.flipping = false;
          anim.bounceTimer = 0.45;
          coinPivot.rotation.set(0, anim.targetRotY, 0);
          if (!anim.landSoundPlayed) {
            anim.landSoundPlayed = true;
            coinAudio.playCoinLand(cur.tossTarget);
          }
        }
      } else if (cur.roundMode === 'settled') {
        if (anim.bounceTimer > 0) {
          anim.bounceTimer = Math.max(0, anim.bounceTimer - dt);
        }
        const bounce =
          anim.bounceTimer > 0 ? Math.sin((anim.bounceTimer / 0.45) * Math.PI) * 0.15 : 0;
        const baseY = cur.winner === 'uee' ? 0 : cur.winner === 'vanduul' ? Math.PI : Math.PI * 0.5;
        const showcaseSpin =
          cur.winner === null ? elapsed * 1.4 : baseY + Math.sin(elapsed * 1.35) * 0.34;

        coinPivot.position.set(0, Math.sin(elapsed * 2.1) * 0.08 + bounce, 0.2);
        coinPivot.rotation.x = Math.cos(elapsed * 1.15) * 0.18;
        coinPivot.rotation.y += (showcaseSpin - coinPivot.rotation.y) * Math.min(1, dt * 7);
        coinPivot.rotation.z = Math.sin(elapsed * 0.9) * 0.04;
        glintLight.intensity = 13.5;
      } else {
        const spinSpeed = cur.roundMode === 'open' ? 1.35 : 0.72;
        coinPivot.position.set(0, Math.sin(elapsed * 1.85) * 0.1, 0);
        coinPivot.rotation.x = Math.sin(elapsed * 1.1) * 0.2;
        coinPivot.rotation.y += dt * spinSpeed;
        coinPivot.rotation.z = Math.cos(elapsed * 0.85) * 0.05;
        glintLight.intensity = 12.5;
      }

      renderer.render(scene, camera);
    };
    rafId = window.requestAnimationFrame(tick);

    return () => {
      disposed = true;
      window.cancelAnimationFrame(rafId);
      ro.disconnect();
      edgeGeo.dispose();
      lipGeo.dispose();
      frontDiscGeo.dispose();
      backDiscGeo.dispose();
      edgeMat.dispose();
      lipMat.dispose();
      frontMat.dispose();
      backMat.dispose();
      extraTextures.forEach((t) => t.dispose());
      envRT.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === container) {
        container.removeChild(renderer.domElement);
      }
    };
  }, []);

  return <div ref={hostRef} className="ov-coin3d-canvas" aria-label="Moneda 3D Cara o Cruz" />;
}

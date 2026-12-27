import * as THREE from 'three';

export interface Ship3DSpec {
  id: string;
  name: string;
  role: string;
  cmd: string;
  isNew: boolean;
  accent: string;
  hull: string;
  dark: string;
  engine: number;
}

export interface Ship3DInstance {
  spec: Ship3DSpec;
  root: THREE.Group;
  plumes: THREE.Mesh[];
  portLight: THREE.Mesh;
  stbdLight: THREE.Mesh;
  shieldDome: THREE.Mesh;
  shieldMat: THREE.MeshBasicMaterial;
  trailMesh: THREE.Mesh;
  trailGeo: THREE.BufferGeometry;
  trailPosRing: Float32Array;
  trailRightRing: Float32Array;
  trailHead: number;
  trailFilled: number;
  trailCount: number;
  accentColor: THREE.Color;
  dispose: () => void;
}

/**
 * Full 14-ship 3D PBR catalog:
 * - All 10 canonical SUIT ships (`packages/suit-renderers/src/ships.ts`)
 * - 4 new original 3D models (`phoenix`, `valkyrie`, `shark`, `titan`)
 * 100% cosmetic — zero gameplay stat advantage (ADR-0023 §12).
 */
export const SHIP_3D_CATALOG: readonly Ship3DSpec[] = [
  {
    id: 'falcon',
    name: 'Halcón',
    role: 'Interceptor ligero',
    cmd: '!nave halcon',
    isNew: false,
    accent: '#00d9ff',
    hull: '#0ea5e9',
    dark: '#0c2340',
    engine: 0x38f2ff,
  },
  {
    id: 'lance',
    name: 'Lanza',
    role: 'Corredor de aguja',
    cmd: '!nave lanza',
    isNew: false,
    accent: '#38bdf8',
    hull: '#0284c7',
    dark: '#08203a',
    engine: 0x7dd3fc,
  },
  {
    id: 'manta',
    name: 'Manta',
    role: 'Crucero ala delta',
    cmd: '!nave manta',
    isNew: false,
    accent: '#9568ff',
    hull: '#7c3aed',
    dark: '#24114a',
    engine: 0xc084fc,
  },
  {
    id: 'hammer',
    name: 'Martillo',
    role: 'Vanguardia blindada',
    cmd: '!nave martillo',
    isNew: false,
    accent: '#ffb020',
    hull: '#d97706',
    dark: '#381e06',
    engine: 0xfbbf24,
  },
  {
    id: 'wasp',
    name: 'Avispa',
    role: 'Caza dardo',
    cmd: '!nave avispa',
    isNew: false,
    accent: '#a3e635',
    hull: '#65a30d',
    dark: '#1a2e05',
    engine: 0xbef264,
  },
  {
    id: 'raven',
    name: 'Cuervo',
    role: 'Interceptor furtivo',
    cmd: '!nave cuervo',
    isNew: false,
    accent: '#ff3b5c',
    hull: '#be123c',
    dark: '#180810',
    engine: 0xfb7185,
  },
  {
    id: 'trident',
    name: 'Tridente',
    role: 'Asalto de plasma',
    cmd: '!nave tridente',
    isNew: false,
    accent: '#00e5a0',
    hull: '#059669',
    dark: '#052c22',
    engine: 0x34d399,
  },
  {
    id: 'mule',
    name: 'Mulo',
    role: 'Carguero industrial',
    cmd: '!nave mulo',
    isNew: false,
    accent: '#fb923c',
    hull: '#ea580c',
    dark: '#2d1608',
    engine: 0xfdba74,
  },
  {
    id: 'comet',
    name: 'Cometa',
    role: 'Mensajero solar',
    cmd: '!nave cometa',
    isNew: false,
    accent: '#fde047',
    hull: '#0891b2',
    dark: '#0c2738',
    engine: 0x67e8f9,
  },
  {
    id: 'specter',
    name: 'Espectro',
    role: 'Fantasma de fase',
    cmd: '!nave espectro',
    isNew: false,
    accent: '#c084fc',
    hull: '#6b21a8',
    dark: '#150c2b',
    engine: 0x22d3ee,
  },
  {
    id: 'phoenix',
    name: 'Fénix',
    role: 'Crucero solar',
    cmd: '!nave fenix',
    isNew: true,
    accent: '#f97316',
    hull: '#dc2626',
    dark: '#310a0a',
    engine: 0xfef08a,
  },
  {
    id: 'valkyrie',
    name: 'Valkiria',
    role: 'Dropship táctico',
    cmd: '!nave valkiria',
    isNew: true,
    accent: '#38bdf8',
    hull: '#cbd5e1',
    dark: '#1e293b',
    engine: 0x38bdf8,
  },
  {
    id: 'shark',
    name: 'Tiburón',
    role: 'Cazador espacial',
    cmd: '!nave tiburon',
    isNew: true,
    accent: '#2dd4bf',
    hull: '#0f766e',
    dark: '#0b2226',
    engine: 0x5eead4,
  },
  {
    id: 'titan',
    name: 'Titán',
    role: 'Corbeta pesada',
    cmd: '!nave titan',
    isNew: true,
    accent: '#f43f5e',
    hull: '#64748b',
    dark: '#111827',
    engine: 0xfb7185,
  },
  {
    id: 'kestrel',
    name: 'Cernícalo',
    role: 'Caza de escolta',
    cmd: '!nave cernicalo',
    isNew: true,
    accent: '#38bdf8',
    hull: '#0284c7',
    dark: '#0c2340',
    engine: 0x38f2ff,
  },
  {
    id: 'bison',
    name: 'Bisonte',
    role: 'Minero de Quantanium',
    cmd: '!nave bisonte',
    isNew: true,
    accent: '#facc15',
    hull: '#ca8a04',
    dark: '#2b2006',
    engine: 0xfb923c,
  },
  {
    id: 'scarab',
    name: 'Escarabajo',
    role: 'Salvamento orbital',
    cmd: '!nave escarabajo',
    isNew: true,
    accent: '#f97316',
    hull: '#c2410c',
    dark: '#291408',
    engine: 0xfbbf24,
  },
  {
    id: 'albatross',
    name: 'Albatros',
    role: 'Explorador cuántico',
    cmd: '!nave albatros',
    isNew: true,
    accent: '#60a5fa',
    hull: '#2563eb',
    dark: '#101d3b',
    engine: 0x93c5fd,
  },
  {
    id: 'dragon',
    name: 'Dragón',
    role: 'Asaltante asimétrico',
    cmd: '!nave dragon',
    isNew: true,
    accent: '#ef4444',
    hull: '#b91c1c',
    dark: '#240b0b',
    engine: 0xf87171,
  },
  {
    id: 'seraph',
    name: 'Serafín',
    role: 'Rescate médico',
    cmd: '!nave serafin',
    isNew: true,
    accent: '#f43f5e',
    hull: '#e2e8f0',
    dark: '#334155',
    engine: 0xfda4af,
  },
  {
    id: 'cipher',
    name: 'Cifra',
    role: 'Corredor de datos',
    cmd: '!nave cifra',
    isNew: true,
    accent: '#06b6d4',
    hull: '#cbd5e1',
    dark: '#0f2937',
    engine: 0x22d3ee,
  },
  {
    id: 'umbra',
    name: 'Umbra',
    role: 'Bombardero furtivo',
    cmd: '!nave umbra',
    isNew: true,
    accent: '#8b5cf6',
    hull: '#3b0764',
    dark: '#0e071a',
    engine: 0xa78bfa,
  },
  {
    id: 'bastion',
    name: 'Bastión',
    role: 'Corbeta de flota',
    cmd: '!nave bastion',
    isNew: true,
    accent: '#94a3b8',
    hull: '#475569',
    dark: '#0f172a',
    engine: 0x38bdf8,
  },
  {
    id: 'pulsar',
    name: 'Púlsar',
    role: 'Prototipo de carreras',
    cmd: '!nave pulsar',
    isNew: true,
    accent: '#ec4899',
    hull: '#db2777',
    dark: '#2c081a',
    engine: 0xf472b6,
  },
] as const;

const SHIP_MAP = new Map<string, Ship3DSpec>(SHIP_3D_CATALOG.map((s) => [s.id, s]));

export function getShip3DSpec(id: string): Ship3DSpec {
  return SHIP_MAP.get(id) ?? SHIP_3D_CATALOG[0]!;
}

const panelTextureCache = new Map<
  string,
  { albedo: THREE.CanvasTexture; bump: THREE.CanvasTexture }
>();

function getHullPanelTextures(baseHex: string, stripeHex: string) {
  const key = `${baseHex}|${stripeHex}`;
  const existing = panelTextureCache.get(key);
  if (existing) return existing;

  const albedoC = document.createElement('canvas');
  albedoC.width = 256;
  albedoC.height = 256;
  const g = albedoC.getContext('2d');
  if (g) {
    g.fillStyle = baseHex;
    g.fillRect(0, 0, 256, 256);
    g.fillStyle = 'rgba(255,255,255,0.12)';
    g.fillRect(10, 10, 110, 110);
    g.fillRect(136, 136, 110, 110);
    g.fillStyle = 'rgba(2,6,23,0.22)';
    g.fillRect(136, 10, 110, 110);
    g.fillRect(10, 136, 110, 110);
    g.fillStyle = stripeHex;
    g.globalAlpha = 0.45;
    g.fillRect(116, 0, 24, 256);
    g.globalAlpha = 1;
    g.strokeStyle = 'rgba(2,6,23,0.52)';
    g.lineWidth = 2;
    for (let i = 0; i <= 256; i += 64) {
      g.beginPath();
      g.moveTo(i, 0);
      g.lineTo(i, 256);
      g.stroke();
      g.beginPath();
      g.moveTo(0, i);
      g.lineTo(256, i);
      g.stroke();
    }
    g.fillStyle = 'rgba(255,255,255,0.34)';
    for (let y = 14; y < 256; y += 64) {
      for (let x = 14; x < 256; x += 64) {
        g.fillRect(x, y, 3, 3);
        g.fillRect(x + 34, y + 34, 3, 3);
      }
    }
  }
  const albedo = new THREE.CanvasTexture(albedoC);
  albedo.colorSpace = THREE.SRGBColorSpace;

  const bumpC = document.createElement('canvas');
  bumpC.width = 256;
  bumpC.height = 256;
  const bg = bumpC.getContext('2d');
  if (bg) {
    bg.fillStyle = '#909090';
    bg.fillRect(0, 0, 256, 256);
    bg.strokeStyle = '#181818';
    bg.lineWidth = 3;
    for (let i = 0; i <= 256; i += 64) {
      bg.beginPath();
      bg.moveTo(i, 0);
      bg.lineTo(i, 256);
      bg.stroke();
      bg.beginPath();
      bg.moveTo(0, i);
      bg.lineTo(256, i);
      bg.stroke();
    }
  }
  const bump = new THREE.CanvasTexture(bumpC);

  const pair = { albedo, bump };
  panelTextureCache.set(key, pair);
  return pair;
}

function makeWingGeo(
  span: number,
  rootChord: number,
  tipChord: number,
  sweepBack: number,
  thickness = 0.13,
): THREE.ExtrudeGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(0, rootChord * 0.5);
  shape.lineTo(span, tipChord * 0.5 - sweepBack);
  shape.lineTo(span, -tipChord * 0.5 - sweepBack);
  shape.lineTo(0, -rootChord * 0.5);
  shape.closePath();
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: thickness,
    bevelEnabled: true,
    bevelSize: 0.03,
    bevelThickness: 0.03,
    bevelSegments: 1,
  });
  geo.rotateX(Math.PI * 0.5);
  return geo;
}

function addSymmetric(group: THREE.Group, meshR: THREE.Mesh, xPos: number) {
  meshR.position.x = xPos;
  const meshL = meshR.clone();
  meshL.scale.x *= -1;
  meshL.position.x = -xPos;
  group.add(meshR, meshL);
}

/** Builds a sculpted 3D PBR spacecraft with thrusters, strobes, hover disc, and Shield dome. */
export function buildShip3D(
  shipId: string,
  sharedCanopyMat: THREE.Material,
  glowTex: THREE.Texture,
): Ship3DInstance {
  const spec = getShip3DSpec(shipId);
  const root = new THREE.Group();
  root.name = `ship-${spec.id}`;

  const { albedo, bump } = getHullPanelTextures(spec.hull, spec.accent);
  const hullMat = new THREE.MeshStandardMaterial({
    map: albedo,
    bumpMap: bump,
    bumpScale: 0.045,
    metalness: 0.84,
    roughness: 0.25,
  });
  const darkMat = new THREE.MeshStandardMaterial({
    color: spec.dark,
    metalness: 0.78,
    roughness: 0.36,
  });
  const emissiveMat = new THREE.MeshStandardMaterial({
    color: spec.accent,
    emissive: spec.accent,
    emissiveIntensity: 1.35,
    roughness: 0.2,
  });

  const hullGroup = new THREE.Group();
  root.add(hullGroup);

  let thrusterOffsets: Array<[number, number, number]> = [
    [-0.58, 0.04, -1.78],
    [0.58, 0.04, -1.78],
  ];
  let wingSpan: number;

  switch (spec.id) {
    case 'lance': {
      const needle = new THREE.Mesh(
        new THREE.ConeGeometry(0.46, 4.4, 8).rotateX(Math.PI * 0.5),
        hullMat,
      );
      needle.scale.set(1.0, 0.58, 1);
      needle.position.set(0, 0.06, 1.55);
      needle.castShadow = true;
      const aft = new THREE.Mesh(
        new THREE.CylinderGeometry(0.46, 0.56, 2.2, 8).rotateX(Math.PI * 0.5),
        darkMat,
      );
      aft.scale.set(1.1, 0.65, 1);
      aft.position.set(0, 0.06, -0.95);
      const canopy = new THREE.Mesh(new THREE.SphereGeometry(0.42, 12, 8), sharedCanopyMat);
      canopy.scale.set(0.75, 0.45, 2.1);
      canopy.position.set(0, 0.36, 0.35);
      const canard = new THREE.Mesh(makeWingGeo(1.15, 0.5, 0.22, 0.35), hullMat);
      canard.position.set(0, 0.02, 1.7);
      addSymmetric(hullGroup, canard, 0.28);
      const mainW = new THREE.Mesh(makeWingGeo(1.85, 1.2, 0.38, 0.75), hullMat);
      mainW.position.set(0, 0.06, -0.7);
      mainW.castShadow = true;
      addSymmetric(hullGroup, mainW, 0.38);
      const blade = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.85, 1.85), emissiveMat);
      blade.position.set(0, 0.62, -1.05);
      hullGroup.add(needle, aft, canopy, blade);
      thrusterOffsets = [
        [0, 0.06, -2.05],
        [-0.55, 0.04, -1.88],
        [0.55, 0.04, -1.88],
      ];
      wingSpan = 2.0;
      break;
    }
    case 'manta': {
      const shape = new THREE.Shape();
      shape.moveTo(0, 2.2);
      shape.quadraticCurveTo(2.4, 1.4, 3.3, -1.4);
      shape.quadraticCurveTo(1.7, -0.4, 0, -1.35);
      shape.quadraticCurveTo(-1.7, -0.4, -3.3, -1.4);
      shape.quadraticCurveTo(-2.4, 1.4, 0, 2.2);
      const wingGeo = new THREE.ExtrudeGeometry(shape, {
        depth: 0.32,
        bevelEnabled: true,
        bevelSize: 0.08,
        bevelThickness: 0.08,
        bevelSegments: 2,
      });
      wingGeo.rotateX(Math.PI * 0.5);
      const crescent = new THREE.Mesh(wingGeo, hullMat);
      crescent.position.set(0, 0.22, 0.15);
      crescent.castShadow = true;
      const pod = new THREE.Mesh(new THREE.SphereGeometry(0.76, 14, 10), darkMat);
      pod.scale.set(1.25, 0.48, 2.1);
      pod.position.set(0, 0.22, 0.1);
      const canopy = new THREE.Mesh(new THREE.SphereGeometry(0.54, 14, 10), sharedCanopyMat);
      canopy.scale.set(1.0, 0.45, 1.55);
      canopy.position.set(0, 0.46, 0.65);
      const trimArc = new THREE.Mesh(
        new THREE.TorusGeometry(1.75, 0.06, 6, 20, Math.PI * 0.8),
        emissiveMat,
      );
      trimArc.rotation.x = Math.PI * 0.5;
      trimArc.rotation.z = Math.PI * 0.1;
      trimArc.position.set(0, 0.26, -0.2);
      hullGroup.add(crescent, pod, canopy, trimArc);
      thrusterOffsets = [
        [-0.85, 0.08, -1.35],
        [0.85, 0.08, -1.35],
      ];
      wingSpan = 3.1;
      break;
    }
    case 'hammer': {
      const center = new THREE.Mesh(new THREE.BoxGeometry(1.75, 0.62, 2.6), darkMat);
      center.position.set(0, 0.08, -0.35);
      center.castShadow = true;
      const prow = new THREE.Mesh(new THREE.BoxGeometry(3.45, 0.44, 0.92), hullMat);
      prow.position.set(0, 0.08, 1.55);
      prow.castShadow = true;
      const prowGlow = new THREE.Mesh(new THREE.BoxGeometry(3.1, 0.12, 0.12), emissiveMat);
      prowGlow.position.set(0, 0.12, 2.02);
      const boom = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.46, 3.6), hullMat);
      boom.position.set(0, 0.06, 0.15);
      boom.castShadow = true;
      addSymmetric(hullGroup, boom, 1.45);
      const bridge = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.44, 1.25), sharedCanopyMat);
      bridge.position.set(0, 0.52, -0.15);
      hullGroup.add(center, prow, prowGlow, bridge);
      thrusterOffsets = [
        [-1.45, 0.06, -1.72],
        [0, 0.08, -1.72],
        [1.45, 0.06, -1.72],
      ];
      wingSpan = 1.9;
      break;
    }
    case 'wasp': {
      const body = new THREE.Mesh(
        new THREE.ConeGeometry(0.62, 3.4, 6).rotateX(Math.PI * 0.5),
        hullMat,
      );
      body.scale.set(0.95, 0.62, 1);
      body.position.set(0, 0.08, 0.45);
      body.castShadow = true;
      const canopy = new THREE.Mesh(new THREE.SphereGeometry(0.45, 12, 8), sharedCanopyMat);
      canopy.scale.set(0.85, 0.55, 1.4);
      canopy.position.set(0, 0.42, 0.55);
      const wTop = new THREE.Mesh(makeWingGeo(2.05, 1.0, 0.35, 0.55), hullMat);
      wTop.position.set(0, 0.18, -0.35);
      wTop.rotation.z = 0.24;
      addSymmetric(hullGroup, wTop, 0.4);
      const wBot = new THREE.Mesh(makeWingGeo(1.85, 0.9, 0.3, 0.45), darkMat);
      wBot.position.set(0, -0.02, -0.45);
      wBot.rotation.z = -0.22;
      addSymmetric(hullGroup, wBot, 0.4);
      const stinger = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.68, 1.35), emissiveMat);
      stinger.position.set(0, 0.46, -1.25);
      stinger.rotation.z = -0.32;
      addSymmetric(hullGroup, stinger, 0.65);
      hullGroup.add(body, canopy);
      thrusterOffsets = [
        [-0.45, 0.05, -1.45],
        [0.45, 0.05, -1.45],
      ];
      wingSpan = 2.2;
      break;
    }
    case 'raven': {
      const nose = new THREE.Mesh(
        new THREE.ConeGeometry(0.68, 3.3, 4).rotateX(Math.PI * 0.5).rotateZ(Math.PI * 0.25),
        darkMat,
      );
      nose.scale.set(1.25, 0.42, 1);
      nose.position.set(0, 0.06, 1.25);
      nose.castShadow = true;
      const spine = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.42, 2.65), hullMat);
      spine.position.set(0, 0.12, -0.45);
      const canopy = new THREE.Mesh(new THREE.SphereGeometry(0.46, 10, 8), sharedCanopyMat);
      canopy.scale.set(0.82, 0.42, 1.85);
      canopy.position.set(0, 0.38, 0.45);
      const fwdW = new THREE.Mesh(makeWingGeo(2.4, 1.55, 0.48, -0.78), darkMat);
      fwdW.position.set(0, 0.06, -0.4);
      fwdW.castShadow = true;
      addSymmetric(hullGroup, fwdW, 0.48);
      const edge = new THREE.Mesh(new THREE.BoxGeometry(2.15, 0.09, 0.14), emissiveMat);
      edge.position.set(0, 0.08, 0.36);
      edge.rotation.y = -0.34;
      addSymmetric(hullGroup, edge, 1.55);
      const vTail = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.78, 1.25), hullMat);
      vTail.position.set(0, 0.44, -1.25);
      vTail.rotation.z = -0.42;
      addSymmetric(hullGroup, vTail, 0.78);
      hullGroup.add(nose, spine, canopy);
      thrusterOffsets = [
        [-0.55, 0.06, -1.82],
        [0.55, 0.06, -1.82],
      ];
      wingSpan = 2.6;
      break;
    }
    case 'trident': {
      const body = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.52, 2.5), darkMat);
      body.position.set(0, 0.06, -0.45);
      body.castShadow = true;
      const centerProng = new THREE.Mesh(
        new THREE.ConeGeometry(0.36, 2.8, 6).rotateX(Math.PI * 0.5),
        hullMat,
      );
      centerProng.position.set(0, 0.08, 1.65);
      const sideProng = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.28, 3.15), hullMat);
      sideProng.position.set(0, 0.06, 0.95);
      sideProng.castShadow = true;
      addSymmetric(hullGroup, sideProng, 1.38);
      const plasmaCore = new THREE.Mesh(
        new THREE.CylinderGeometry(0.14, 0.14, 2.3, 8).rotateX(Math.PI * 0.5),
        emissiveMat,
      );
      plasmaCore.position.set(0, 0.12, 0.85);
      addSymmetric(hullGroup, plasmaCore, 0.76);
      const bridge = new THREE.Mesh(new THREE.BoxGeometry(3.1, 0.16, 1.1), darkMat);
      bridge.position.set(0, 0.04, -0.35);
      const canopy = new THREE.Mesh(new THREE.SphereGeometry(0.46, 12, 8), sharedCanopyMat);
      canopy.scale.set(0.86, 0.48, 1.65);
      canopy.position.set(0, 0.44, 0.15);
      hullGroup.add(body, centerProng, bridge, canopy);
      thrusterOffsets = [
        [-0.65, 0.06, -1.78],
        [0.65, 0.06, -1.78],
      ];
      wingSpan = 1.75;
      break;
    }
    case 'mule': {
      const cargo = new THREE.Mesh(new THREE.BoxGeometry(2.15, 0.95, 3.2), hullMat);
      cargo.position.set(0, 0.24, 0.1);
      cargo.castShadow = true;
      const bumper = new THREE.Mesh(new THREE.BoxGeometry(2.45, 0.35, 0.55), darkMat);
      bumper.position.set(0, 0.05, 1.85);
      const cab = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.58, 1.15), sharedCanopyMat);
      cab.position.set(0, 0.78, 0.85);
      const pod = new THREE.Mesh(new THREE.BoxGeometry(0.72, 0.65, 2.4), darkMat);
      pod.position.set(0, 0.16, -0.25);
      pod.castShadow = true;
      addSymmetric(hullGroup, pod, 1.52);
      const hazardBar = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.18, 2.1), emissiveMat);
      hazardBar.position.set(0, 0.52, -0.25);
      addSymmetric(hullGroup, hazardBar, 1.52);
      hullGroup.add(cargo, bumper, cab);
      thrusterOffsets = [
        [-1.52, 0.12, -1.55],
        [-0.62, 0.18, -1.62],
        [0.62, 0.18, -1.62],
        [1.52, 0.12, -1.55],
      ];
      wingSpan = 1.9;
      break;
    }
    case 'comet': {
      const body = new THREE.Mesh(
        new THREE.ConeGeometry(0.6, 3.5, 8).rotateX(Math.PI * 0.5),
        hullMat,
      );
      body.scale.set(1.05, 0.55, 1);
      body.position.set(0, 0.08, 0.75);
      body.castShadow = true;
      const canopy = new THREE.Mesh(new THREE.SphereGeometry(0.48, 12, 8), sharedCanopyMat);
      canopy.scale.set(0.84, 0.48, 1.8);
      canopy.position.set(0, 0.42, 0.65);
      const sail = new THREE.Mesh(makeWingGeo(2.65, 1.4, 0.25, 1.25, 0.08), emissiveMat);
      sail.position.set(0, 0.12, -0.15);
      addSymmetric(hullGroup, sail, 0.48);
      const spar = new THREE.Mesh(new THREE.BoxGeometry(2.5, 0.16, 0.22), darkMat);
      spar.position.set(0, 0.12, -0.1);
      spar.rotation.y = 0.42;
      addSymmetric(hullGroup, spar, 1.45);
      hullGroup.add(body, canopy);
      thrusterOffsets = [
        [-0.48, 0.06, -1.25],
        [0.48, 0.06, -1.25],
      ];
      wingSpan = 2.9;
      break;
    }
    case 'specter': {
      const twin = new THREE.Mesh(
        new THREE.ConeGeometry(0.38, 3.5, 6).rotateX(Math.PI * 0.5),
        hullMat,
      );
      twin.scale.set(0.95, 0.55, 1);
      twin.position.set(0, 0.08, 0.65);
      twin.castShadow = true;
      addSymmetric(hullGroup, twin, 0.72);
      const bridge = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.28, 1.5), darkMat);
      bridge.position.set(0, 0.08, -0.35);
      const canopy = new THREE.Mesh(new THREE.SphereGeometry(0.45, 12, 8), sharedCanopyMat);
      canopy.scale.set(1.0, 0.46, 1.5);
      canopy.position.set(0, 0.36, 0.05);
      const phaseRing = new THREE.Mesh(new THREE.TorusGeometry(1.18, 0.08, 8, 24), emissiveMat);
      phaseRing.position.set(0, 0.18, -1.05);
      const wing = new THREE.Mesh(makeWingGeo(1.7, 1.2, 0.42, 0.7), darkMat);
      wing.position.set(0, 0.08, -0.2);
      addSymmetric(hullGroup, wing, 0.95);
      hullGroup.add(bridge, canopy, phaseRing);
      thrusterOffsets = [
        [-0.72, 0.08, -1.25],
        [0.72, 0.08, -1.25],
      ];
      wingSpan = 2.5;
      break;
    }
    case 'phoenix': {
      const nose = new THREE.Mesh(
        new THREE.ConeGeometry(0.65, 3.6, 8).rotateX(Math.PI * 0.5),
        hullMat,
      );
      nose.scale.set(1.1, 0.5, 1);
      nose.position.set(0, 0.08, 1.15);
      nose.castShadow = true;
      const spine = new THREE.Mesh(new THREE.BoxGeometry(1.25, 0.45, 2.5), darkMat);
      spine.position.set(0, 0.08, -0.45);
      const canopy = new THREE.Mesh(new THREE.SphereGeometry(0.48, 14, 10), sharedCanopyMat);
      canopy.scale.set(0.85, 0.46, 1.9);
      canopy.position.set(0, 0.44, 0.55);
      [0, 1, 2].forEach((tier) => {
        const feather = new THREE.Mesh(
          makeWingGeo(2.65 - tier * 0.35, 0.72, 0.22, 0.85 + tier * 0.22),
          tier === 1 ? emissiveMat : hullMat,
        );
        feather.position.set(0, 0.22 - tier * 0.12, 0.15 - tier * 0.52);
        feather.rotation.z = 0.22 - tier * 0.14;
        feather.castShadow = true;
        addSymmetric(hullGroup, feather, 0.52);
      });
      hullGroup.add(nose, spine, canopy);
      thrusterOffsets = [
        [-0.65, 0.06, -1.78],
        [0, 0.14, -1.85],
        [0.65, 0.06, -1.78],
      ];
      wingSpan = 2.9;
      break;
    }
    case 'valkyrie': {
      const hull = new THREE.Mesh(new THREE.BoxGeometry(1.95, 0.74, 3.4), hullMat);
      hull.position.set(0, 0.18, 0.15);
      hull.castShadow = true;
      const cockpit = new THREE.Mesh(new THREE.BoxGeometry(1.25, 0.46, 1.25), sharedCanopyMat);
      cockpit.position.set(0, 0.64, 0.88);
      const strut = new THREE.Mesh(new THREE.BoxGeometry(3.8, 0.18, 0.85), darkMat);
      strut.position.set(0, 0.24, -0.35);
      const frontStrut = new THREE.Mesh(new THREE.BoxGeometry(3.1, 0.16, 0.62), darkMat);
      frontStrut.position.set(0, 0.14, 1.05);
      const rearPod = new THREE.Mesh(
        new THREE.CylinderGeometry(0.36, 0.42, 1.65, 10).rotateX(Math.PI * 0.5),
        hullMat,
      );
      rearPod.position.set(0, 0.24, -0.55);
      rearPod.castShadow = true;
      addSymmetric(hullGroup, rearPod, 2.05);
      const frontPod = new THREE.Mesh(
        new THREE.CylinderGeometry(0.28, 0.34, 1.25, 10).rotateX(Math.PI * 0.5),
        darkMat,
      );
      frontPod.position.set(0, 0.14, 1.05);
      addSymmetric(hullGroup, frontPod, 1.65);
      const glow = new THREE.Mesh(new THREE.BoxGeometry(1.6, 0.1, 0.12), emissiveMat);
      glow.position.set(0, 0.22, 1.88);
      hullGroup.add(hull, cockpit, strut, frontStrut, glow);
      thrusterOffsets = [
        [-2.05, 0.24, -1.45],
        [-0.55, 0.16, -1.62],
        [0.55, 0.16, -1.62],
        [2.05, 0.24, -1.45],
      ];
      wingSpan = 2.3;
      break;
    }
    case 'shark': {
      const body = new THREE.Mesh(
        new THREE.ConeGeometry(0.75, 4.1, 8).rotateX(Math.PI * 0.5),
        hullMat,
      );
      body.scale.set(1.12, 0.62, 1);
      body.position.set(0, 0.1, 0.65);
      body.castShadow = true;
      const canopy = new THREE.Mesh(new THREE.SphereGeometry(0.5, 12, 8), sharedCanopyMat);
      canopy.scale.set(0.88, 0.44, 1.75);
      canopy.position.set(0, 0.46, 0.7);
      const dorsal = new THREE.Mesh(makeWingGeo(1.15, 1.45, 0.22, 0.72, 0.1), darkMat);
      dorsal.rotation.z = Math.PI * 0.5;
      dorsal.position.set(0.05, 0.35, -0.55);
      const pec = new THREE.Mesh(makeWingGeo(2.35, 1.35, 0.32, 0.92), hullMat);
      pec.position.set(0, 0.02, -0.15);
      pec.rotation.z = -0.14;
      pec.castShadow = true;
      addSymmetric(hullGroup, pec, 0.55);
      const gill = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.22, 0.85), emissiveMat);
      gill.position.set(0, 0.14, 0.75);
      addSymmetric(hullGroup, gill, 0.68);
      hullGroup.add(body, canopy, dorsal);
      thrusterOffsets = [
        [-0.5, 0.08, -1.48],
        [0.5, 0.08, -1.48],
      ];
      wingSpan = 2.7;
      break;
    }
    case 'titan': {
      const lower = new THREE.Mesh(new THREE.BoxGeometry(2.65, 0.52, 3.7), darkMat);
      lower.position.set(0, 0.04, 0.05);
      lower.castShadow = true;
      const upper = new THREE.Mesh(new THREE.BoxGeometry(1.75, 0.48, 2.95), hullMat);
      upper.position.set(0, 0.46, -0.15);
      upper.castShadow = true;
      const prow = new THREE.Mesh(
        new THREE.ConeGeometry(1.35, 1.5, 4).rotateX(Math.PI * 0.5).rotateZ(Math.PI * 0.25),
        hullMat,
      );
      prow.scale.set(1.35, 0.38, 1);
      prow.position.set(0, 0.08, 2.45);
      const bridge = new THREE.Mesh(new THREE.BoxGeometry(1.15, 0.38, 0.95), sharedCanopyMat);
      bridge.position.set(0, 0.82, -0.45);
      const sideFin = new THREE.Mesh(makeWingGeo(1.4, 2.1, 0.8, 0.45, 0.22), darkMat);
      sideFin.position.set(0, 0.08, -0.2);
      addSymmetric(hullGroup, sideFin, 1.25);
      const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.14, 3.1), emissiveMat);
      stripe.position.set(0, 0.34, 0.1);
      addSymmetric(hullGroup, stripe, 1.32);
      hullGroup.add(lower, upper, prow, bridge);
      thrusterOffsets = [
        [-0.88, 0.12, -1.85],
        [0, 0.22, -1.92],
        [0.88, 0.12, -1.85],
      ];
      wingSpan = 2.5;
      break;
    }
    case 'bison': {
      // Industrial Quantanium miner with ore saddlebags & forward laser arm
      const core = new THREE.Mesh(new THREE.BoxGeometry(1.75, 0.85, 2.7), hullMat);
      core.position.set(0, 0.14, -0.1);
      core.castShadow = true;
      const cab = new THREE.Mesh(new THREE.SphereGeometry(0.62, 12, 10), sharedCanopyMat);
      cab.scale.set(1.1, 0.72, 1.15);
      cab.position.set(0, 0.25, 1.35);
      const pod = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.36, 1.65, 10), emissiveMat);
      pod.rotation.x = Math.PI * 0.5;
      pod.position.set(0, 0.05, -0.25);
      addSymmetric(hullGroup, pod, 1.25);
      const laser = new THREE.Mesh(
        new THREE.CylinderGeometry(0.08, 0.12, 1.4, 8).rotateX(Math.PI * 0.5),
        darkMat,
      );
      laser.position.set(0, -0.1, 2.1);
      hullGroup.add(core, cab, laser);
      thrusterOffsets = [
        [-0.78, 0.1, -1.55],
        [0.78, 0.1, -1.55],
      ];
      wingSpan = 1.75;
      break;
    }
    case 'scarab': {
      // Twin-claw orbital salvager
      const bay = new THREE.Mesh(new THREE.BoxGeometry(1.8, 0.78, 2.4), hullMat);
      bay.position.set(0, 0.12, -0.35);
      bay.castShadow = true;
      const claw = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.34, 2.45), darkMat);
      claw.position.set(0, 0.08, 1.45);
      claw.castShadow = true;
      addSymmetric(hullGroup, claw, 0.88);
      const tip = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.18, 0.55), emissiveMat);
      tip.position.set(0, 0.08, 2.65);
      addSymmetric(hullGroup, tip, 0.88);
      const cab = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.45, 0.85), sharedCanopyMat);
      cab.position.set(0, 0.46, 0.55);
      hullGroup.add(bay, cab);
      thrusterOffsets = [
        [-0.72, 0.1, -1.65],
        [0.72, 0.1, -1.65],
      ];
      wingSpan = 1.45;
      break;
    }
    case 'dragon': {
      // Iconic asymmetric tri-wing raider
      const body = new THREE.Mesh(new THREE.BoxGeometry(1.3, 0.56, 3.1), darkMat);
      body.position.set(0, 0.08, 0.1);
      body.castShadow = true;
      const nose = new THREE.Mesh(
        new THREE.ConeGeometry(0.62, 2.0, 4).rotateX(Math.PI * 0.5),
        hullMat,
      );
      nose.scale.set(1.0, 0.55, 1);
      nose.position.set(0, 0.08, 2.45);
      const longWing = new THREE.Mesh(makeWingGeo(3.1, 1.4, 0.4, 0.85), hullMat);
      longWing.position.set(0.55, 0.12, -0.2);
      longWing.castShadow = true;
      const shortTop = new THREE.Mesh(makeWingGeo(1.75, 1.15, 0.35, 0.55), hullMat);
      shortTop.scale.x = -1;
      shortTop.rotation.z = -0.35;
      shortTop.position.set(-0.55, 0.3, -0.25);
      const shortBot = new THREE.Mesh(makeWingGeo(1.75, 1.15, 0.35, 0.55), darkMat);
      shortBot.scale.x = -1;
      shortBot.rotation.z = 0.35;
      shortBot.position.set(-0.55, -0.1, -0.25);
      const canopy = new THREE.Mesh(new THREE.SphereGeometry(0.45, 12, 10), sharedCanopyMat);
      canopy.scale.set(0.85, 0.48, 1.7);
      canopy.position.set(0, 0.42, 0.9);
      hullGroup.add(body, nose, longWing, shortTop, shortBot, canopy);
      thrusterOffsets = [
        [-0.45, 0.06, -1.55],
        [0.45, 0.06, -1.55],
      ];
      wingSpan = 2.9;
      break;
    }
    case 'umbra': {
      // Razor flying-wing stealth bomber
      const core = new THREE.Mesh(
        new THREE.ConeGeometry(0.75, 3.2, 4).rotateX(Math.PI * 0.5),
        darkMat,
      );
      core.scale.set(1.3, 0.32, 1);
      core.position.set(0, 0.05, 0.8);
      const wing = new THREE.Mesh(makeWingGeo(3.2, 2.2, 0.3, 1.4), darkMat);
      wing.position.set(0, 0.02, -0.2);
      wing.castShadow = true;
      addSymmetric(hullGroup, wing, 0.35);
      const slit = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.14, 1.1), sharedCanopyMat);
      slit.position.set(0, 0.24, 0.7);
      const trim = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.08, 1.6), emissiveMat);
      trim.position.set(0, 0.08, -0.4);
      addSymmetric(hullGroup, trim, 1.8);
      hullGroup.add(core, slit);
      thrusterOffsets = [
        [-0.55, 0.04, -1.2],
        [0.55, 0.04, -1.2],
      ];
      wingSpan = 3.2;
      break;
    }
    case 'bastion': {
      // Heavy arrowhead capital fleet corvette
      const hull = new THREE.Mesh(
        new THREE.ConeGeometry(1.55, 4.6, 4).rotateX(Math.PI * 0.5),
        hullMat,
      );
      hull.scale.set(1.35, 0.42, 1);
      hull.position.set(0, 0.12, 0.6);
      hull.castShadow = true;
      const deck = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.55, 2.6), darkMat);
      deck.position.set(0, 0.1, -0.75);
      const bridge = new THREE.Mesh(new THREE.BoxGeometry(0.95, 0.46, 1.25), darkMat);
      bridge.position.set(0, 0.56, -0.45);
      const glass = new THREE.Mesh(new THREE.BoxGeometry(0.84, 0.2, 0.45), sharedCanopyMat);
      glass.position.set(0, 0.58, 0.15);
      hullGroup.add(hull, deck, bridge, glass);
      thrusterOffsets = [
        [-0.82, 0.1, -2.1],
        [-0.28, 0.1, -2.1],
        [0.28, 0.1, -2.1],
        [0.82, 0.1, -2.1],
      ];
      wingSpan = 2.2;
      break;
    }
    case 'kestrel':
    case 'albatross':
    case 'seraph':
    case 'cipher':
    case 'pulsar': {
      // Sleek sculpted starfighter / runner / medical / explorer silhouette
      const wide = spec.id === 'albatross' || spec.id === 'cipher' ? 1.25 : 1.0;
      const nose = new THREE.Mesh(
        new THREE.ConeGeometry(0.62 * wide, 3.2, 6).rotateX(Math.PI * 0.5),
        hullMat,
      );
      nose.scale.set(1.15, 0.46, 1);
      nose.position.set(0, 0.06, 1.65);
      nose.castShadow = true;
      const body = new THREE.Mesh(new THREE.BoxGeometry(1.35 * wide, 0.5, 2.5), darkMat);
      body.position.set(0, 0.04, -0.35);
      body.castShadow = true;
      const canopy = new THREE.Mesh(new THREE.SphereGeometry(0.46, 14, 10), sharedCanopyMat);
      canopy.scale.set(0.84, 0.46, 1.85);
      canopy.position.set(0, 0.42, 0.62);
      const wR = new THREE.Mesh(makeWingGeo(2.45 * wide, 1.75, 0.48, 0.9), hullMat);
      wR.position.set(0, 0.06, -0.25);
      wR.castShadow = true;
      addSymmetric(hullGroup, wR, 0.52 * wide);
      const accentBar = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.12, 1.5), emissiveMat);
      accentBar.position.set(0, 0.32, -0.2);
      hullGroup.add(nose, body, canopy, accentBar);
      if (spec.id === 'cipher') {
        const dish = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.36, 0.1, 14), emissiveMat);
        dish.position.set(0.75, 0.4, -0.45);
        hullGroup.add(dish);
      }
      wingSpan = 2.65 * wide;
      break;
    }
    default: {
      const nose = new THREE.Mesh(
        new THREE.ConeGeometry(0.66, 3.1, 6).rotateX(Math.PI * 0.5),
        hullMat,
      );
      nose.scale.set(1.18, 0.48, 1);
      nose.position.set(0, 0.06, 1.65);
      nose.castShadow = true;
      const body = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.52, 2.45), darkMat);
      body.position.set(0, 0.04, -0.35);
      body.castShadow = true;
      const spine = new THREE.Mesh(new THREE.BoxGeometry(0.84, 0.34, 2.7), hullMat);
      spine.position.set(0, 0.28, -0.1);
      const canopy = new THREE.Mesh(new THREE.SphereGeometry(0.48, 14, 10), sharedCanopyMat);
      canopy.scale.set(0.84, 0.46, 1.85);
      canopy.position.set(0, 0.44, 0.58);
      const wR = new THREE.Mesh(makeWingGeo(2.35, 1.85, 0.55, 0.95), hullMat);
      wR.position.set(0, 0.06, -0.2);
      wR.castShadow = true;
      addSymmetric(hullGroup, wR, 0.55);
      const fin = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.56, 1.15), darkMat);
      fin.position.set(0, 0.16, -0.95);
      fin.rotation.z = -0.22;
      addSymmetric(hullGroup, fin, 2.75);
      const glow = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.1, 1.1), emissiveMat);
      glow.position.set(0, 0.06, -0.85);
      addSymmetric(hullGroup, glow, 2.65);
      hullGroup.add(nose, body, spine, canopy);
      wingSpan = 2.7;
      break;
    }
  }

  const portLight = new THREE.Mesh(
    new THREE.SphereGeometry(0.12, 6, 6),
    new THREE.MeshBasicMaterial({ color: 0xff3b5c }),
  );
  portLight.position.set(wingSpan * 0.9, 0.14, -0.65);
  const stbdLight = new THREE.Mesh(
    new THREE.SphereGeometry(0.12, 6, 6),
    new THREE.MeshBasicMaterial({ color: 0x34d399 }),
  );
  stbdLight.position.set(-wingSpan * 0.9, 0.14, -0.65);
  root.add(portLight, stbdLight);

  const plumes: THREE.Mesh[] = [];
  thrusterOffsets.forEach(([nx, ny, nz]) => {
    const nozzle = new THREE.Mesh(
      new THREE.CylinderGeometry(0.24, 0.29, 0.45, 10).rotateX(Math.PI * 0.5),
      darkMat,
    );
    nozzle.position.set(nx, ny, nz + 0.12);
    root.add(nozzle);

    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.22, 0.04, 6, 14), emissiveMat);
    ring.position.set(nx, ny, nz - 0.12);
    root.add(ring);

    const plumeGeo = new THREE.ConeGeometry(0.27, 2.6, 10, 1, true);
    plumeGeo.rotateX(-Math.PI * 0.5);
    plumeGeo.translate(0, 0, -1.3);
    const plume = new THREE.Mesh(
      plumeGeo,
      new THREE.MeshBasicMaterial({
        color: spec.engine,
        transparent: true,
        opacity: 0.78,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
    );
    plume.position.set(nx, ny, nz - 0.1);
    root.add(plume);
    plumes.push(plume);

    const flare = new THREE.Sprite(
      new THREE.SpriteMaterial({
        map: glowTex,
        color: spec.engine,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        opacity: 0.72,
      }),
    );
    flare.position.set(nx, ny, nz - 0.16);
    flare.scale.set(1.35, 1.35, 1);
    root.add(flare);
  });

  const hoverDisc = new THREE.Mesh(
    new THREE.PlaneGeometry(4.4, 5.4),
    new THREE.MeshBasicMaterial({
      map: glowTex,
      color: spec.engine,
      transparent: true,
      opacity: 0.3,
      blending: THREE.AdditiveBlending,
      depthWrite: false,
    }),
  );
  hoverDisc.rotation.x = -Math.PI * 0.5;
  hoverDisc.position.set(0, -1.05, -0.1);
  root.add(hoverDisc);

  const shieldMat = new THREE.MeshBasicMaterial({
    color: 0x38bdf8,
    wireframe: true,
    transparent: true,
    opacity: 0.24,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
  });
  const shieldDome = new THREE.Mesh(new THREE.IcosahedronGeometry(2.85, 1), shieldMat);
  shieldDome.scale.set(1.05, 0.58, 1.25);
  shieldDome.position.set(0, 0.2, 0.1);
  shieldDome.visible = false;
  root.add(shieldDome);

  const trailCount = 30;
  const trailPositions = new Float32Array(trailCount * 2 * 3);
  const trailColors = new Float32Array(trailCount * 2 * 3);
  const trailIndices: number[] = [];
  for (let i = 0; i < trailCount - 1; i++) {
    const a = i * 2;
    const b = a + 1;
    const c = a + 2;
    const d = a + 3;
    trailIndices.push(a, b, c, b, d, c);
  }
  const trailGeo = new THREE.BufferGeometry();
  trailGeo.setAttribute('position', new THREE.BufferAttribute(trailPositions, 3));
  trailGeo.setAttribute('color', new THREE.BufferAttribute(trailColors, 3));
  trailGeo.setIndex(trailIndices);
  const trailMat = new THREE.MeshBasicMaterial({
    vertexColors: true,
    transparent: true,
    opacity: 0.7,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  });
  const trailMesh = new THREE.Mesh(trailGeo, trailMat);
  trailMesh.frustumCulled = false;

  return {
    spec,
    root,
    plumes,
    portLight,
    stbdLight,
    shieldDome,
    shieldMat,
    trailMesh,
    trailGeo,
    trailPosRing: new Float32Array(trailCount * 3),
    trailRightRing: new Float32Array(trailCount * 3),
    trailHead: 0,
    trailFilled: 0,
    trailCount,
    accentColor: new THREE.Color(spec.engine),
    dispose() {
      root.traverse((obj) => {
        if (obj instanceof THREE.Mesh && obj.geometry) obj.geometry.dispose();
        if (obj instanceof THREE.Sprite) obj.material.dispose();
      });
      hullMat.dispose();
      darkMat.dispose();
      emissiveMat.dispose();
      hoverDisc.material.dispose();
      shieldMat.dispose();
      trailMat.dispose();
      trailGeo.dispose();
    },
  };
}

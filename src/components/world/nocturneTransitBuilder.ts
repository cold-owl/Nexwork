import * as THREE from 'three';
import {
  ESCALATORS,
  MAGLEV_LINES,
  MAGLEV_PLATFORM_Y,
  MAGLEV_STATIONS,
  MOVING_WALKWAYS,
  PRT_POD_ROUTES,
  PRT_POD_STOPS,
  SKYBRIDGES,
  UNDERGROUND_SEGMENTS,
  interpolatePrtPodState,
  type MaglevStationSpec,
  type MaglevTrainState,
  type PrtPodState,
} from '../../lib/nocturneTransit';
import type { NocturneMaterialLibrary } from './nocturneMaterials';
import { safeDisposeResource } from './engine/assetLifecycle';

export interface TransitTrainRig {
  trainId: string;
  group: THREE.Group;
  doorLeft: THREE.Mesh;
  doorRight: THREE.Mesh;
}

export interface TransitPlatformDoorRig {
  stationId: string;
  leftDoor: THREE.Mesh;
  rightDoor: THREE.Mesh;
  axis: 'x' | 'z';
  baseLeftPos: number;
  baseRightPos: number;
}

interface LiveDepartureBoard {
  station: MaglevStationSpec;
  canvas: HTMLCanvasElement;
  tex: THREE.CanvasTexture;
}

export interface NocturneTransitRuntime {
  root: THREE.Group;
  syncVehicles: (
    trains: MaglevTrainState[],
    pods: PrtPodState[],
    timeSec: number,
    podInterpolationAlpha?: number,
  ) => void;
  refreshAfterContextRestore: () => void;
  dispose: () => void;
}

function trackGeo<T extends THREE.BufferGeometry>(list: THREE.BufferGeometry[], g: T): T {
  list.push(g);
  return g;
}

const transitUnitBoxByList = new WeakMap<THREE.BufferGeometry[], THREE.BufferGeometry>();

function getTransitUnitBox(geos: THREE.BufferGeometry[]): THREE.BufferGeometry {
  let g = transitUnitBoxByList.get(geos);
  if (!g) {
    g = trackGeo(geos, new THREE.BoxGeometry(1, 1, 1));
    transitUnitBoxByList.set(geos, g);
  }
  return g;
}

function addBox(
  parent: THREE.Object3D,
  geos: THREE.BufferGeometry[],
  w: number,
  h: number,
  d: number,
  mat: THREE.Material,
  x: number,
  y: number,
  z: number,
  castShadow = false,
  receiveShadow = true,
): THREE.Mesh {
  const m = new THREE.Mesh(getTransitUnitBox(geos), mat);
  m.scale.set(w, h, d);
  m.position.set(x, y, z);
  m.castShadow = castShadow;
  m.receiveShadow = receiveShadow;
  parent.add(m);
  return m;
}

function createStationSignTexture(
  code: string,
  title: string,
  subtitle: string,
  accentHex: number,
  disposables: Array<{ dispose: () => void }>,
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 512;
  canvas.height = 96;
  const ctx = canvas.getContext('2d')!;
  const hex = `#${accentHex.toString(16).padStart(6, '0')}`;

  ctx.fillStyle = '#fbf6eb';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  // Left line code badge
  ctx.fillStyle = hex;
  ctx.fillRect(0, 0, 92, canvas.height);
  ctx.strokeStyle = '#221c33';
  ctx.lineWidth = 5;
  ctx.strokeRect(2.5, 2.5, canvas.width - 5, canvas.height - 5);
  ctx.beginPath();
  ctx.moveTo(92, 0);
  ctx.lineTo(92, canvas.height);
  ctx.stroke();

  ctx.fillStyle = '#1e1a2e';
  ctx.font = '800 36px system-ui, -apple-system, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(code, 46, 50);

  // Station title & line label
  ctx.fillStyle = '#1e1a2e';
  ctx.font = '800 28px system-ui, -apple-system, sans-serif';
  ctx.textAlign = 'left';
  ctx.fillText(title.toUpperCase(), 114, 38);

  ctx.fillStyle = '#534a6b';
  ctx.font = '600 18px system-ui, -apple-system, sans-serif';
  ctx.fillText(subtitle, 114, 68);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  disposables.push(tex);
  return tex;
}

function createChevronBeltTexture(disposables: Array<{ dispose: () => void }>): THREE.CanvasTexture {
  const canvas = document.createElement('canvas');
  canvas.width = 128;
  canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = '#1b222c';
  ctx.fillRect(0, 0, 128, 256);

  // Metallic ribbed grooves
  for (let y = 0; y < 256; y += 16) {
    ctx.fillStyle = '#252f3d';
    ctx.fillRect(0, y, 128, 4);
  }
  // Subtle directional chevron strips
  ctx.strokeStyle = '#38bdf8';
  ctx.lineWidth = 4;
  for (let y = 32; y < 256; y += 64) {
    ctx.beginPath();
    ctx.moveTo(28, y - 14);
    ctx.lineTo(64, y + 12);
    ctx.lineTo(100, y - 14);
    ctx.stroke();
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(1, 18);
  tex.colorSpace = THREE.SRGBColorSpace;
  disposables.push(tex);
  return tex;
}

function drawDepartureDisplay(
  canvas: HTMLCanvasElement,
  station: MaglevStationSpec,
  trains?: MaglevTrainState[],
): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const hex = `#${station.accentHex.toString(16).padStart(6, '0')}`;

  ctx.fillStyle = '#070a10';
  ctx.fillRect(0, 0, 256, 384);
  ctx.fillStyle = hex;
  ctx.fillRect(0, 0, 256, 10);

  ctx.fillStyle = '#eef2f9';
  ctx.font = '700 22px system-ui, sans-serif';
  ctx.fillText(station.code + ' TRANSIT', 22, 48);

  ctx.fillStyle = '#8fa1b9';
  ctx.font = '500 13px system-ui, sans-serif';
  ctx.fillText('PRESS E · DIRECTORY', 22, 74);

  const relevant = (trains ?? []).slice(0, 4);
  if (relevant.length === 0) {
    const rows = ['CORE RING EXPRESS', 'HORIZON NORTH LINE', 'PRT PLAZA PODS', 'SKYBRIDGE ACCESS'];
    rows.forEach((label, idx) => {
      const ry = 122 + idx * 54;
      ctx.fillStyle = '#141c28';
      ctx.fillRect(20, ry - 22, 216, 40);
      ctx.fillStyle = idx === 1 ? '#38bdf8' : hex;
      ctx.fillRect(20, ry - 22, 6, 40);
      ctx.fillStyle = '#dce4ef';
      ctx.font = '600 12px system-ui, sans-serif';
      ctx.fillText(label, 36, ry + 3);
    });
    return;
  }

  relevant.forEach((tr, idx) => {
    const ry = 122 + idx * 56;
    const isHere = tr.stoppedAtStationId === station.id;
    const nextIsHere = tr.nextStationId === station.id;
    const status = isHere
      ? tr.doorProgress > 0.4
        ? 'BOARDING'
        : 'ARRIVED'
      : nextIsHere
        ? `${tr.etaSec}s`
        : `${tr.etaSec + 18}s`;
    const lineShort = tr.lineId === 'core-loop' ? 'CORE RING' : 'HORIZON N';
    ctx.fillStyle = isHere ? '#1e2c40' : '#141c28';
    ctx.fillRect(20, ry - 22, 216, 42);
    ctx.fillStyle = tr.lineId === 'core-loop' ? '#a78bfa' : '#38bdf8';
    ctx.fillRect(20, ry - 22, 6, 42);
    ctx.fillStyle = '#eef2f9';
    ctx.font = '600 13px system-ui, sans-serif';
    ctx.fillText(lineShort, 36, ry - 3);
    ctx.fillStyle = isHere ? '#34d399' : '#9fb1c8';
    ctx.font = '600 11px "JetBrains Mono", monospace';
    ctx.fillText(status, 36, ry + 13);
  });
}

function createDepartureBoard(
  station: MaglevStationSpec,
  disposables: Array<{ dispose: () => void }>,
): LiveDepartureBoard {
  const canvas = document.createElement('canvas');
  canvas.width = 256;
  canvas.height = 384;
  drawDepartureDisplay(canvas, station);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  disposables.push(tex);
  return { station, canvas, tex };
}

function getAccentMat(mats: NocturneMaterialLibrary, key: 'violet' | 'cyan' | 'amber' | 'white'): THREE.Material {
  if (key === 'cyan') return mats.neonCyan;
  if (key === 'amber') return mats.neonAmber;
  if (key === 'white') return mats.lightPrimaryWhite;
  return mats.lightAccentViolet;
}

/** Build a monumental architectural maglev station matching its district roof style */
function buildMaglevStation(
  st: MaglevStationSpec,
  mats: NocturneMaterialLibrary,
  geos: THREE.BufferGeometry[],
  disposables: Array<{ dispose: () => void }>,
): { group: THREE.Group; platformDoors: TransitPlatformDoorRig; board: LiveDepartureBoard } {
  const g = new THREE.Group();
  g.name = `maglev-station-${st.id}`;
  g.position.set(st.x, 0, st.z);

  const platW = st.axis === 'z' ? st.widthM : st.lengthM;
  const platD = st.axis === 'z' ? st.lengthM : st.widthM;
  const accentMat = getAccentMat(mats, st.accentKey);
  const signTex = createStationSignTexture(
    st.code,
    st.shortName,
    st.lines.includes('core-loop') ? 'CORE RING · MAGLEV' : 'HORIZON NORTH · MAGLEV',
    st.accentHex,
    disposables,
  );
  const signMat = new THREE.MeshBasicMaterial({ map: signTex });
  disposables.push(signMat);

  const board = createDepartureBoard(st, disposables);
  const displayMat = new THREE.MeshBasicMaterial({ map: board.tex });
  disposables.push(displayMat);

  // 1. Structural concrete piers supporting elevated platform deck
  const pierOffsets = [-st.lengthM * 0.36, 0, st.lengthM * 0.36];
  pierOffsets.forEach((off) => {
    const px = st.axis === 'z' ? 0 : off;
    const pz = st.axis === 'z' ? off : 0;
    addBox(g, geos, 2.2, MAGLEV_PLATFORM_Y - 0.5, 2.2, mats.texturedConcrete, px, (MAGLEV_PLATFORM_Y - 0.5) * 0.5, pz);
  });

  // 2. Main elevated platform slab (exact match to physics collider)
  addBox(g, geos, platW, 0.5, platD, mats.limestone, 0, MAGLEV_PLATFORM_Y - 0.25, 0);
  // Subtle underside steel fascia trim
  addBox(g, geos, platW + 0.3, 0.18, platD + 0.3, mats.gunmetal, 0, MAGLEV_PLATFORM_Y - 0.55, 0);

  // 3. Canopy structural columns & architectural roof silhouette
  const canopyH = 5.4;
  const roofY = MAGLEV_PLATFORM_Y + canopyH;
  const colPositions: Array<[number, number]> =
    st.axis === 'z'
      ? [
          [-platW * 0.38, -platD * 0.42],
          [platW * 0.38, -platD * 0.42],
          [-platW * 0.38, platD * 0.42],
          [platW * 0.38, platD * 0.42],
          [-platW * 0.38, 0],
          [platW * 0.38, 0],
        ]
      : [
          [-platW * 0.42, -platD * 0.38],
          [-platW * 0.42, platD * 0.38],
          [platW * 0.42, -platD * 0.38],
          [platW * 0.42, platD * 0.38],
          [0, -platD * 0.38],
          [0, platD * 0.38],
        ];
  colPositions.forEach(([cx, cz]) => {
    addBox(g, geos, 0.65, canopyH, 0.65, mats.anodizedAluminium, cx, MAGLEV_PLATFORM_Y + canopyH * 0.5, cz);
  });

  // District-specific roof form (preserving roof.rotation.z & roof.scale contract)
  if (st.roofStyle === 'vault-arch' || st.roofStyle === 'aero-shell') {
    const roof = new THREE.Mesh(
      trackGeo(geos, new THREE.CylinderGeometry(6.8, 6.8, st.lengthM + 4, 16, 1, false, 0, Math.PI)),
      mats.titanium,
    );
    roof.rotation.z = Math.PI * 0.5;
    if (st.axis === 'z') {
      roof.rotation.y = Math.PI * 0.5;
    }
    roof.scale.set(0.42, 1, 1);
    roof.position.y = roofY - 0.8;
    g.add(roof);
  } else if (st.roofStyle === 'timber-canopy' || st.roofStyle === 'stepped-pergola') {
    addBox(g, geos, platW + 2.4, 0.55, platD + 2.4, mats.warmTimber, 0, roofY, 0);
    addBox(g, geos, platW + 3.2, 0.3, platD + 3.2, mats.gunmetal, 0, roofY + 0.4, 0);
  } else {
    addBox(g, geos, platW + 2.8, 0.65, platD + 2.4, mats.titanium, 0, roofY, 0);
    // Skylight glass ribbon running down station centerline
    addBox(
      g,
      geos,
      st.axis === 'z' ? 4.2 : st.lengthM - 6,
      0.24,
      st.axis === 'z' ? st.lengthM - 6 : 4.2,
      mats.clearGlass,
      0,
      roofY + 0.36,
      0,
    );
  }

  // Structural cantilevered truss ribs & luminous arrival fins framing the platform roof
  const ribOffsets = [-st.lengthM * 0.34, -st.lengthM * 0.17, 0, st.lengthM * 0.17, st.lengthM * 0.34];
  ribOffsets.forEach((off) => {
    if (st.axis === 'z') {
      addBox(g, geos, platW + 3.8, 0.34, 0.38, mats.anodizedAluminium, 0, roofY + 0.62, off);
      addBox(g, geos, 0.28, 0.9, 0.28, accentMat, -platW * 0.5 - 1.65, roofY + 0.3, off);
      addBox(g, geos, 0.28, 0.9, 0.28, accentMat, platW * 0.5 + 1.65, roofY + 0.3, off);
    } else {
      addBox(g, geos, 0.38, 0.34, platD + 3.8, mats.anodizedAluminium, off, roofY + 0.62, 0);
      addBox(g, geos, 0.28, 0.9, 0.28, accentMat, off, roofY + 0.3, -platD * 0.5 - 1.65);
      addBox(g, geos, 0.28, 0.9, 0.28, accentMat, off, roofY + 0.3, platD * 0.5 + 1.65);
    }
  });
  // Sculptural overhead holographic arrival halo mounted at the platform center
  const portalArch = new THREE.Mesh(
    trackGeo(geos, new THREE.TorusGeometry(Math.min(platW, platD) * 0.44, 0.14, 8, 24, Math.PI)),
    accentMat,
  );
  portalArch.position.set(0, roofY + 0.55, 0);
  if (st.axis === 'x') portalArch.rotation.y = Math.PI * 0.5;
  g.add(portalArch);

  // Warm overhead linear lighting under canopy + crisp restrained station accent stripe
  addBox(
    g,
    geos,
    st.axis === 'z' ? 0.45 : st.lengthM - 8,
    0.16,
    st.axis === 'z' ? st.lengthM - 8 : 0.45,
    mats.lightPrimaryWarm,
    0,
    roofY - 0.38,
    0,
  );
  addBox(
    g,
    geos,
    st.axis === 'z' ? platW + 2.9 : st.lengthM + 2.9,
    0.18,
    st.axis === 'z' ? st.lengthM + 2.5 : platD + 2.5,
    accentMat,
    0,
    roofY + 0.15,
    0,
  );

  // 4. Exterior Station Signage Boards (both sides of canopy fascia)
  const signW = 9.4;
  const signH = 1.75;
  const signGeo = trackGeo(geos, new THREE.PlaneGeometry(signW, signH));
  if (st.axis === 'z') {
    const s1 = new THREE.Mesh(signGeo, signMat);
    s1.position.set(-platW * 0.5 - 1.5, roofY - 0.1, 0);
    s1.rotation.y = -Math.PI * 0.5;
    const s2 = new THREE.Mesh(signGeo, signMat);
    s2.position.set(platW * 0.5 + 1.5, roofY - 0.1, 0);
    s2.rotation.y = Math.PI * 0.5;
    g.add(s1, s2);
  } else {
    const s1 = new THREE.Mesh(signGeo, signMat);
    s1.position.set(0, roofY - 0.1, platD * 0.5 + 1.4);
    const s2 = new THREE.Mesh(signGeo, signMat);
    s2.position.set(0, roofY - 0.1, -platD * 0.5 - 1.4);
    s2.rotation.y = Math.PI;
    g.add(s1, s2);
  }

  // 5. Glass End Guardrails + Platform Screen Wall with Animated Boarding Doors
  const railH = 1.15;
  if (st.axis === 'z') {
    for (const s of [-1, 1]) {
      addBox(g, geos, platW, railH, 0.16, mats.structuralGlass, 0, MAGLEV_PLATFORM_Y + railH * 0.5, s * (platD * 0.5 - 0.15));
    }
    const trackX = -st.accessSide * (platW * 0.5 - 0.15);
    // Flanking fixed glass screen panels leaving central 5.6 m animated boarding doorway
    const sideLen = (platD - 5.6) * 0.5;
    for (const s of [-1, 1]) {
      addBox(g, geos, 0.16, 2.5, sideLen, mats.structuralGlass, trackX, MAGLEV_PLATFORM_Y + 1.25, s * (2.8 + sideLen * 0.5));
    }
    const leftDoor = addBox(g, geos, 0.18, 2.4, 2.8, mats.clearGlass, trackX, MAGLEV_PLATFORM_Y + 1.2, -1.4);
    const rightDoor = addBox(g, geos, 0.18, 2.4, 2.8, mats.clearGlass, trackX, MAGLEV_PLATFORM_Y + 1.2, 1.4);

    // Waiting benches & subtle ambient passengers
    addBox(g, geos, 0.9, 0.55, 4.2, mats.warmTimber, st.accessSide * 1.6, MAGLEV_PLATFORM_Y + 0.275, 10);
    addBox(g, geos, 0.9, 0.55, 4.2, mats.warmTimber, st.accessSide * 1.6, MAGLEV_PLATFORM_Y + 0.275, -14);

    // Wall Transit Terminal Monolith (platform + ground kiosk)
    const term = addBox(g, geos, 0.55, 2.6, 1.7, mats.gunmetal, st.accessSide * 1.5, MAGLEV_PLATFORM_Y + 1.3, -10);
    const scr = new THREE.Mesh(trackGeo(geos, new THREE.PlaneGeometry(1.42, 2.15)), displayMat);
    scr.position.set(st.accessSide * 1.2, MAGLEV_PLATFORM_Y + 1.42, -10);
    scr.rotation.y = st.accessSide > 0 ? -Math.PI * 0.5 : Math.PI * 0.5;
    g.add(term, scr);

    // Sculptural Ground Holographic Transit Information Monolith
    const kx = st.accessSide * 15;
    addBox(g, geos, 1.35, 0.24, 2.55, mats.titanium, kx, 0.12, -8);
    const gKiosk = addBox(g, geos, 0.62, 2.9, 1.88, mats.gunmetal, kx, 1.55, -8);
    addBox(g, geos, 0.72, 0.14, 2.25, mats.titanium, kx, 3.06, -8);
    addBox(g, geos, 0.1, 2.85, 0.1, accentMat, kx, 1.55, -8.98);
    addBox(g, geos, 0.1, 2.85, 0.1, accentMat, kx, 1.55, -7.02);
    const holoHalo = new THREE.Mesh(trackGeo(geos, new THREE.TorusGeometry(0.95, 0.045, 6, 20)), accentMat);
    holoHalo.rotation.x = Math.PI * 0.5;
    holoHalo.position.set(kx, 3.45, -8);
    g.add(holoHalo);
    const gScr = new THREE.Mesh(trackGeo(geos, new THREE.PlaneGeometry(1.5, 2.2)), displayMat);
    gScr.position.set(kx + (st.accessSide < 0 ? -0.34 : 0.34), 1.62, -8);
    gScr.rotation.y = st.accessSide < 0 ? -Math.PI * 0.5 : Math.PI * 0.5;
    const gScrBack = new THREE.Mesh(trackGeo(geos, new THREE.PlaneGeometry(1.5, 2.2)), displayMat);
    gScrBack.position.set(kx + (st.accessSide < 0 ? 0.34 : -0.34), 1.62, -8);
    gScrBack.rotation.y = st.accessSide < 0 ? Math.PI * 0.5 : -Math.PI * 0.5;
    g.add(gKiosk, gScr, gScrBack);

    return {
      group: g,
      platformDoors: { stationId: st.id, leftDoor, rightDoor, axis: 'z', baseLeftPos: -1.4, baseRightPos: 1.4 },
      board,
    };
  }

  // Horizontal (axis === 'x') stations
  for (const s of [-1, 1]) {
    addBox(g, geos, 0.16, railH, platD, mats.structuralGlass, s * (platW * 0.5 - 0.15), MAGLEV_PLATFORM_Y + railH * 0.5, 0);
  }
  const trackZ = -st.accessSide * (platD * 0.5 - 0.15);
  const sideLen = (platW - 5.6) * 0.5;
  for (const s of [-1, 1]) {
    addBox(g, geos, sideLen, 2.5, 0.16, mats.structuralGlass, s * (2.8 + sideLen * 0.5), MAGLEV_PLATFORM_Y + 1.25, trackZ);
  }
  const leftDoor = addBox(g, geos, 2.8, 2.4, 0.18, mats.clearGlass, -1.4, MAGLEV_PLATFORM_Y + 1.2, trackZ);
  const rightDoor = addBox(g, geos, 2.8, 2.4, 0.18, mats.clearGlass, 1.4, MAGLEV_PLATFORM_Y + 1.2, trackZ);

  addBox(g, geos, 4.2, 0.55, 0.9, mats.warmTimber, 10, MAGLEV_PLATFORM_Y + 0.275, st.accessSide * 1.6);
  addBox(g, geos, 4.2, 0.55, 0.9, mats.warmTimber, -14, MAGLEV_PLATFORM_Y + 0.275, st.accessSide * 1.6);

  const term = addBox(g, geos, 1.7, 2.6, 0.55, mats.gunmetal, -10, MAGLEV_PLATFORM_Y + 1.3, st.accessSide * 1.5);
  const scr = new THREE.Mesh(trackGeo(geos, new THREE.PlaneGeometry(1.42, 2.15)), displayMat);
  scr.position.set(-10, MAGLEV_PLATFORM_Y + 1.42, st.accessSide * 1.2);
  scr.rotation.y = st.accessSide > 0 ? Math.PI : 0;
  g.add(term, scr);

  const kz = st.accessSide * 15;
  addBox(g, geos, 2.55, 0.24, 1.35, mats.titanium, -8, 0.12, kz);
  const gKiosk = addBox(g, geos, 1.88, 2.9, 0.62, mats.gunmetal, -8, 1.55, kz);
  addBox(g, geos, 2.25, 0.14, 0.72, mats.titanium, -8, 3.06, kz);
  addBox(g, geos, 0.1, 2.85, 0.1, accentMat, -8.98, 1.55, kz);
  addBox(g, geos, 0.1, 2.85, 0.1, accentMat, -7.02, 1.55, kz);
  const holoHaloH = new THREE.Mesh(trackGeo(geos, new THREE.TorusGeometry(0.95, 0.045, 6, 20)), accentMat);
  holoHaloH.rotation.x = Math.PI * 0.5;
  holoHaloH.position.set(-8, 3.45, kz);
  g.add(holoHaloH);
  const gScr = new THREE.Mesh(trackGeo(geos, new THREE.PlaneGeometry(1.5, 2.2)), displayMat);
  gScr.position.set(-8, 1.62, kz + (st.accessSide > 0 ? 0.34 : -0.34));
  gScr.rotation.y = st.accessSide > 0 ? 0 : Math.PI;
  const gScrBack = new THREE.Mesh(trackGeo(geos, new THREE.PlaneGeometry(1.5, 2.2)), displayMat);
  gScrBack.position.set(-8, 1.62, kz + (st.accessSide > 0 ? -0.34 : 0.34));
  gScrBack.rotation.y = st.accessSide > 0 ? Math.PI : 0;
  g.add(gKiosk, gScr, gScrBack);

  return {
    group: g,
    platformDoors: { stationId: st.id, leftDoor, rightDoor, axis: 'x', baseLeftPos: -1.4, baseRightPos: 1.4 },
    board,
  };
}

/** Build elevated concrete maglev viaducts, luminous induction rails & piers along a line polyline */
function buildMaglevGuideways(
  parent: THREE.Object3D,
  geos: THREE.BufferGeometry[],
  mats: NocturneMaterialLibrary,
): void {
  const pierGeo = trackGeo(geos, new THREE.CylinderGeometry(0.75, 1.05, MAGLEV_PLATFORM_Y - 0.8, 8));

  for (const line of MAGLEV_LINES) {
    const accentMat = getAccentMat(mats, line.accentKey);
    const pts = line.trackPoints;
    const pierTransforms: THREE.Matrix4[] = [];
    const dummy = new THREE.Object3D();

    for (let i = 1; i < pts.length; i++) {
      const a = pts[i - 1];
      const b = pts[i];
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const len = Math.hypot(dx, dz);
      if (len < 1) continue;
      const mx = (a.x + b.x) * 0.5;
      const mz = (a.z + b.z) * 0.5;
      const yaw = Math.atan2(dx, dz);

      const segGroup = new THREE.Group();
      const lineOffsetY = line.id === 'horizon-spur' ? -0.09 : 0;
      segGroup.position.set(mx, MAGLEV_PLATFORM_Y - 0.55 + lineOffsetY, mz);
      segGroup.rotation.y = yaw;

      // Sculpted elevated brushed-titanium guideway beam integrating cleanly over city streets
      addBox(segGroup, geos, 3.6, 0.85, len + 1.2, mats.travertine, 0, -0.06, 0);
      addBox(segGroup, geos, 3.9, 0.24, len + 1.2, mats.gunmetal, 0, -0.45, 0);
      // Side magnetic induction rails
      addBox(segGroup, geos, 0.22, 0.18, len + 1.0, accentMat, -1.62, 0.46, 0);
      addBox(segGroup, geos, 0.22, 0.18, len + 1.0, accentMat, 1.62, 0.46, 0);
      parent.add(segGroup);

      // Structural piers every ~46 m
      const pierCount = Math.max(1, Math.floor(len / 46));
      for (let p = 0; p < pierCount; p++) {
        const t = (p + 0.5) / pierCount;
        dummy.position.set(a.x + dx * t, (MAGLEV_PLATFORM_Y - 0.8) * 0.5, a.z + dz * t);
        dummy.rotation.set(0, 0, 0);
        dummy.scale.set(1, 1, 1);
        dummy.updateMatrix();
        pierTransforms.push(dummy.matrix.clone());
      }
    }

    if (pierTransforms.length > 0) {
      const piers = new THREE.InstancedMesh(pierGeo, mats.limestone, pierTransforms.length);
      pierTransforms.forEach((m, idx) => piers.setMatrixAt(idx, m));
      piers.instanceMatrix.needsUpdate = true;
      piers.computeBoundingSphere();
      parent.add(piers);
    }
  }
}

/** Build an articulated 3-car futuristic maglev train with animated boarding doors */
function buildMaglevTrainRig(
  trainId: string,
  accentKey: 'violet' | 'cyan',
  geos: THREE.BufferGeometry[],
  mats: NocturneMaterialLibrary,
): TransitTrainRig {
  const g = new THREE.Group();
  const accentMat = getAccentMat(mats, accentKey);

  // 3 articulated cars totaling ~28 m length
  const carOffsets = [-9.4, 0, 9.4];
  carOffsets.forEach((cz, idx) => {
    const carLen = idx === 1 ? 8.6 : 8.8;
    // Lower titanium chassis
    addBox(g, geos, 3.0, 0.85, carLen, mats.gunmetal, 0, 0.9, cz);
    // Upper white/obsidian sculpted hull
    addBox(g, geos, 3.1, 2.05, carLen - 0.3, mats.titanium, 0, 2.35, cz);
    // Continuous panoramic smoked-glass passenger windows
    addBox(g, geos, 3.18, 1.05, carLen - 1.4, mats.smokedGlass, 0, 2.45, cz);
    // Roof fairing + subtle glowing route band
    addBox(g, geos, 2.6, 0.32, carLen - 0.6, mats.anodizedAluminium, 0, 3.45, cz);
    addBox(g, geos, 3.22, 0.16, carLen - 0.4, accentMat, 0, 1.48, cz);
  });

  // Aerodynamic headlights at nose & tail
  for (const endZ of [-13.9, 13.9]) {
    const nose = addBox(g, geos, 2.6, 1.65, 1.4, mats.gunmetal, 0, 1.8, endZ);
    nose.rotation.x = endZ > 0 ? -0.18 : 0.18;
    addBox(g, geos, 1.8, 0.22, 0.16, endZ > 0 ? mats.lightPrimaryWhite : mats.neonAmber, 0, 1.7, endZ + (endZ > 0 ? 0.72 : -0.72));
  }

  // Animated center car sliding passenger doors (both sides move cleanly)
  const doorLeft = addBox(g, geos, 3.28, 2.0, 1.35, mats.clearGlass, 0, 2.05, -0.7);
  const doorRight = addBox(g, geos, 3.28, 2.0, 1.35, mats.clearGlass, 0, 2.05, 0.7);

  return { trainId, group: g, doorLeft, doorRight };
}

/** Build Personal Rapid-Transit (PRT) Pod Stops + Guide Strips + Animated Glass Pods */
function buildPrtPodNetwork(
  parent: THREE.Object3D,
  geos: THREE.BufferGeometry[],
  mats: NocturneMaterialLibrary,
  disposables: Array<{ dispose: () => void }>,
): Map<string, THREE.Group> {
  // Subtle recessed boulevard pod guideway strips
  for (const r of PRT_POD_ROUTES) {
    const lineMat = getAccentMat(mats, r.colorHex === 0x38bdf8 ? 'cyan' : r.colorHex === 0xf59e0b ? 'amber' : 'violet');
    for (let i = 1; i < r.waypoints.length; i++) {
      const a = r.waypoints[i - 1];
      const b = r.waypoints[i];
      const dx = b.x - a.x;
      const dz = b.z - a.z;
      const len = Math.hypot(dx, dz);
      const strip = addBox(parent, geos, 0.28, 0.06, len, lineMat, (a.x + b.x) * 0.5, 0.03, (a.z + b.z) * 0.5, false, false);
      strip.rotation.y = Math.atan2(dx, dz);
    }
  }

  // Sculptural curved arched glass-canopy plaza pod stops
  const podCanopyGeo = trackGeo(geos, new THREE.CylinderGeometry(2.15, 2.15, 5.4, 14, 1, true, 0, Math.PI));
  podCanopyGeo.rotateZ(Math.PI * 0.5);
  const podRibGeo = trackGeo(geos, new THREE.TorusGeometry(2.18, 0.08, 6, 18, Math.PI));
  const podBollardGeo = trackGeo(geos, new THREE.CylinderGeometry(0.08, 0.11, 1.15, 10));
  for (const stop of PRT_POD_STOPS) {
    const sg = new THREE.Group();
    sg.position.set(stop.x, 0, stop.z);
    sg.rotation.y = stop.yaw;

    addBox(sg, geos, 5.6, 0.16, 3.6, mats.travertine, 0, 0.08, 0);
    addBox(sg, geos, 5.7, 0.06, 0.1, mats.neonCyan, 0, 0.16, 1.76);
    addBox(sg, geos, 0.18, 2.7, 0.24, mats.titanium, -2.55, 1.35, -1.2);
    addBox(sg, geos, 0.18, 2.7, 0.24, mats.titanium, 2.55, 1.35, -1.2);
    addBox(sg, geos, 5.2, 2.45, 0.12, mats.structuralGlass, 0, 1.38, -1.28);
    // Arched translucent glass shelter roof & titanium structural hoops
    const archRoof = new THREE.Mesh(podCanopyGeo, mats.structuralGlass);
    archRoof.scale.set(1, 0.58, 0.92);
    archRoof.position.set(0, 2.6, 0.08);
    sg.add(archRoof);
    for (const rx of [-2.4, 0, 2.4]) {
      const rib = new THREE.Mesh(podRibGeo, mats.titanium);
      rib.rotation.y = Math.PI * 0.5;
      rib.scale.set(0.92, 0.59, 1);
      rib.position.set(rx, 2.6, 0.08);
      sg.add(rib);
    }
    // Warm slatted waiting bench with dark bronze legs & twin illuminated arrival bollards
    addBox(sg, geos, 2.6, 0.1, 0.62, mats.warmTimber, 0, 0.52, -0.78);
    for (const bx of [-1.05, 1.05]) {
      addBox(sg, geos, 0.14, 0.44, 0.52, mats.bronze, bx, 0.24, -0.78);
    }
    for (const bx of [-2.95, 2.95]) {
      const bol = new THREE.Mesh(podBollardGeo, mats.gunmetal);
      bol.position.set(bx, 0.6, 1.45);
      sg.add(bol);
      addBox(sg, geos, 0.18, 0.12, 0.18, mats.neonCyan, bx, 1.18, 1.45);
    }

    const signTex = createStationSignTexture('PRT', stop.label.replace(' Pod Stop', ''), 'AUTOMATED POD STOP', 0x38bdf8, disposables);
    const signMat = new THREE.MeshBasicMaterial({ map: signTex });
    disposables.push(signMat);
    const sign = new THREE.Mesh(trackGeo(geos, new THREE.PlaneGeometry(3.4, 0.64)), signMat);
    sign.position.set(0, 3.02, 1.92);
    sg.add(sign);

    parent.add(sg);
  }

  // Animated 2-seat aerodynamic glass-canopy automated transit pods
  const podMeshes = new Map<string, THREE.Group>();
  const hullGeo = trackGeo(geos, new THREE.CapsuleGeometry(0.92, 2.45, 6, 12));
  hullGeo.rotateX(Math.PI * 0.5);
  const canopyDomeGeo = trackGeo(geos, new THREE.SphereGeometry(0.96, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.55));
  const podBrakeMat = new THREE.MeshStandardMaterial({
    color: 0xff3b3b,
    emissive: 0xff2222,
    emissiveIntensity: 1.65,
    roughness: 0.25,
    metalness: 0.15,
  });
  disposables.push(podBrakeMat);
  for (const r of PRT_POD_ROUTES) {
    const pg = new THREE.Group();
    const beltMat = getAccentMat(mats, r.colorHex === 0x38bdf8 ? 'cyan' : r.colorHex === 0xf59e0b ? 'amber' : 'violet');
    // Low hover-skirt undercarriage
    addBox(pg, geos, 1.82, 0.28, 3.55, mats.gunmetal, 0, 0.34, 0);
    // Sleek sculpted aerodynamic capsule fuselage
    const hull = new THREE.Mesh(hullGeo, mats.titanium);
    hull.scale.set(1.04, 0.62, 1.0);
    hull.position.set(0, 0.72, 0);
    pg.add(hull);
    // Smoked panoramic glass canopy bubble
    const dome = new THREE.Mesh(canopyDomeGeo, mats.smokedGlass);
    dome.scale.set(0.94, 0.98, 1.56);
    dome.position.set(0, 1.02, 0);
    pg.add(dome);
    // Continuous glowing beltline trim, headlights & roof telemetry fin
    addBox(pg, geos, 1.98, 0.08, 3.05, beltMat, 0, 0.76, 0);
    addBox(pg, geos, 0.14, 0.18, 0.95, mats.anodizedAluminium, 0, 1.98, -0.35);
    addBox(pg, geos, 1.38, 0.1, 0.12, mats.neonCyan, 0, 0.78, 2.08);
    const tailLight = addBox(pg, geos, 1.38, 0.1, 0.12, mats.neonAmber, 0, 0.78, -2.08);
    tailLight.userData.isPodBrakeLight = true;
    pg.userData.tailLight = tailLight;
    pg.userData.amberMat = mats.neonAmber;
    pg.userData.brakeMat = podBrakeMat;

    parent.add(pg);
    podMeshes.set(`pod-veh-${r.id}`, pg);
  }
  return podMeshes;
}

/** Build 3 Walkable Glass Skybridges, Twin-Lane Moving Walkway, Escalators & Underground Concourse Tunnel */
function buildShortcutsAndCorridors(
  parent: THREE.Object3D,
  geos: THREE.BufferGeometry[],
  mats: NocturneMaterialLibrary,
  disposables: Array<{ dispose: () => void }>,
): { beltTex: THREE.CanvasTexture } {
  // 1. Skybridges (Y = 6.2 m)
  for (const sb of SKYBRIDGES) {
    const w = sb.maxX - sb.minX;
    const d = sb.maxZ - sb.minZ;
    const cx = (sb.minX + sb.maxX) * 0.5;
    const cz = (sb.minZ + sb.maxZ) * 0.5;
    const accentMat = getAccentMat(mats, sb.accentKey);

    addBox(parent, geos, w, 0.45, d, mats.limestone, cx, sb.elevationY - 0.225, cz);
    // Glazed covered side balustrades + roof ribs
    if (sb.axis === 'x') {
      for (const sz of [sb.minZ, sb.maxZ]) {
        addBox(parent, geos, w, 1.25, 0.16, mats.structuralGlass, cx, sb.elevationY + 0.625, sz);
        addBox(parent, geos, w, 0.12, 0.2, accentMat, cx, sb.elevationY - 0.48, sz);
      }
      // Sculptural ribbed arched glass roof canopy & piers
      const vaultX = new THREE.Mesh(
        trackGeo(geos, new THREE.CylinderGeometry(d * 0.56, d * 0.56, w, 14, 1, true, 0, Math.PI)),
        mats.structuralGlass,
      );
      vaultX.rotation.z = Math.PI * 0.5;
      vaultX.scale.set(0.46, 1, 1);
      vaultX.position.set(cx, sb.elevationY + 2.8, cz);
      parent.add(vaultX);
      const ribCount = Math.max(3, Math.floor(w / 20));
      for (let i = 0; i <= ribCount; i++) {
        const rx = sb.minX + (i / ribCount) * w;
        const hoop = new THREE.Mesh(
          trackGeo(geos, new THREE.TorusGeometry(d * 0.58, 0.18, 6, 18, Math.PI)),
          mats.titanium,
        );
        hoop.rotation.y = Math.PI * 0.5;
        hoop.scale.set(1, 0.48, 1);
        hoop.position.set(rx, sb.elevationY + 2.8, cz);
        parent.add(hoop);
        addBox(parent, geos, 0.28, 2.8, 0.28, mats.anodizedAluminium, rx, sb.elevationY + 1.4, sb.minZ);
        addBox(parent, geos, 0.28, 2.8, 0.28, mats.anodizedAluminium, rx, sb.elevationY + 1.4, sb.maxZ);
        if (i % 2 === 1 && i < ribCount) {
          addBox(parent, geos, 1.15, sb.elevationY - 0.4, 1.15, mats.texturedConcrete, rx, (sb.elevationY - 0.4) * 0.5, cz);
        }
      }
    } else {
      for (const sx of [sb.minX, sb.maxX]) {
        addBox(parent, geos, 0.16, 1.25, d, mats.structuralGlass, sx, sb.elevationY + 0.625, cz);
        addBox(parent, geos, 0.2, 0.12, d, accentMat, sx, sb.elevationY - 0.48, cz);
      }
      const vaultZ = new THREE.Mesh(
        trackGeo(geos, new THREE.CylinderGeometry(w * 0.56, w * 0.56, d, 14, 1, true, 0, Math.PI)),
        mats.structuralGlass,
      );
      vaultZ.rotation.set(0, Math.PI * 0.5, Math.PI * 0.5);
      vaultZ.scale.set(0.46, 1, 1);
      vaultZ.position.set(cx, sb.elevationY + 2.8, cz);
      parent.add(vaultZ);
      const ribCount = Math.max(3, Math.floor(d / 22));
      for (let i = 0; i <= ribCount; i++) {
        const rz = sb.minZ + (i / ribCount) * d;
        const hoop = new THREE.Mesh(
          trackGeo(geos, new THREE.TorusGeometry(w * 0.58, 0.18, 6, 18, Math.PI)),
          mats.titanium,
        );
        hoop.scale.set(1, 0.48, 1);
        hoop.position.set(cx, sb.elevationY + 2.8, rz);
        parent.add(hoop);
        addBox(parent, geos, 0.28, 2.8, 0.28, mats.anodizedAluminium, sb.minX, sb.elevationY + 1.4, rz);
        addBox(parent, geos, 0.28, 2.8, 0.28, mats.anodizedAluminium, sb.maxX, sb.elevationY + 1.4, rz);
        if (i % 2 === 1 && i < ribCount) {
          addBox(parent, geos, 1.15, sb.elevationY - 0.4, 1.15, mats.texturedConcrete, cx, (sb.elevationY - 0.4) * 0.5, rz);
        }
      }
    }
  }

  // 2. Covered Twin-Lane Moving Walkway Travelator (Central Nexus <-> Task Court)
  const beltTex = createChevronBeltTexture(disposables);
  const beltMat = new THREE.MeshStandardMaterial({
    map: beltTex,
    roughness: 0.56,
    metalness: 0.28,
  });
  disposables.push(beltMat);

  for (const mw of MOVING_WALKWAYS) {
    const w = mw.maxX - mw.minX;
    const d = mw.maxZ - mw.minZ;
    const cx = (mw.minX + mw.maxX) * 0.5;
    const cz = (mw.minZ + mw.maxZ) * 0.5;
    addBox(parent, geos, w, mw.elevationY, d, beltMat, cx, mw.elevationY * 0.5, cz);
    // Stainless curbs, glowing side guide rails & glass railings
    for (const side of [-1, 1]) {
      addBox(parent, geos, 0.22, 0.95, d, mats.structuralGlass, cx + side * (w * 0.5), 0.475, cz);
      addBox(parent, geos, 0.28, 0.12, d, mats.titanium, cx + side * (w * 0.5), 0.98, cz);
      addBox(parent, geos, 0.08, 0.06, d, mats.neonCyan, cx + side * (w * 0.5 - 0.16), mw.elevationY + 0.05, cz);
    }
  }
  // Sculptural arched glass travelator tunnel overarching both moving lanes
  const mwMinZ = MOVING_WALKWAYS[0].minZ;
  const mwMaxZ = MOVING_WALKWAYS[0].maxZ;
  const mwLen = mwMaxZ - mwMinZ;
  const mwMidZ = (mwMinZ + mwMaxZ) * 0.5;
  const mwVault = new THREE.Mesh(
    trackGeo(geos, new THREE.CylinderGeometry(4.9, 4.9, mwLen, 16, 1, true, 0, Math.PI)),
    mats.structuralGlass,
  );
  mwVault.rotation.set(0, Math.PI * 0.5, Math.PI * 0.5);
  mwVault.scale.set(0.45, 1, 1);
  mwVault.position.set(0, 3.05, mwMidZ);
  parent.add(mwVault);
  const mwRibGeo = trackGeo(geos, new THREE.TorusGeometry(4.95, 0.16, 6, 20, Math.PI));
  for (let z = mwMinZ; z <= mwMaxZ; z += 18) {
    addBox(parent, geos, 0.28, 3.08, 0.28, mats.titanium, -4.65, 1.54, z);
    addBox(parent, geos, 0.28, 3.08, 0.28, mats.titanium, 4.65, 1.54, z);
    const hoop = new THREE.Mesh(mwRibGeo, mats.titanium);
    hoop.scale.set(1, 0.46, 1);
    hoop.position.set(0, 3.05, z);
    parent.add(hoop);
  }
  // Luminous entry/exit portal arches marking the travelator corridor ends
  for (const ez of [mwMinZ, mwMaxZ]) {
    const entryHalo = new THREE.Mesh(trackGeo(geos, new THREE.TorusGeometry(5.05, 0.11, 6, 24, Math.PI)), mats.neonCyan);
    entryHalo.scale.set(1, 0.48, 1);
    entryHalo.position.set(0, 3.05, ez);
    parent.add(entryHalo);
  }

  // 3. Escalators (physical sloped ramps matching exact StairVolume physics!)
  for (const esc of ESCALATORS) {
    const w = esc.maxX - esc.minX;
    const d = esc.maxZ - esc.minZ;
    const cx = (esc.minX + esc.maxX) * 0.5;
    const cz = (esc.minZ + esc.maxZ) * 0.5;
    const run = esc.axis === 'x' ? w : d;
    const rise = esc.endY - esc.startY;
    const hyp = Math.hypot(run, rise);
    const pitch = Math.atan2(rise, run);
    const midY = (esc.startY + esc.endY) * 0.5;

    const eg = new THREE.Group();
    eg.position.set(cx, midY, cz);
    if (esc.axis === 'x') {
      eg.rotation.z = pitch;
      addBox(eg, geos, hyp, 0.35, d, mats.gunmetal, 0, -0.18, 0);
      addBox(eg, geos, hyp, 0.08, d - 0.5, beltMat, 0, 0.04, 0);
      for (const s of [-1, 1]) {
        addBox(eg, geos, hyp, 1.05, 0.14, mats.structuralGlass, 0, 0.52, s * (d * 0.5 - 0.08));
      }
    } else {
      eg.rotation.x = -pitch;
      addBox(eg, geos, w, 0.35, hyp, mats.gunmetal, 0, -0.18, 0);
      addBox(eg, geos, w - 0.5, 0.08, hyp, beltMat, 0, 0.04, 0);
      for (const s of [-1, 1]) {
        addBox(eg, geos, 0.14, 1.05, hyp, mats.structuralGlass, s * (w * 0.5 - 0.08), 0.52, 0);
      }
    }
    parent.add(eg);
  }

  // 4. Illuminated Underground Transit Concourse Tunnel (Y = -4.2 m) + Surface Portal Headhouses
  for (const ug of UNDERGROUND_SEGMENTS) {
    const w = ug.maxX - ug.minX;
    const d = ug.maxZ - ug.minZ;
    const cx = (ug.minX + ug.maxX) * 0.5;
    const cz = (ug.minZ + ug.maxZ) * 0.5;
    const h = ug.ceilingY - ug.floorY;
    const cy = (ug.floorY + ug.ceilingY) * 0.5;

    addBox(parent, geos, w, 0.3, d, mats.polishedConcrete, cx, ug.floorY - 0.15, cz);
    addBox(parent, geos, w, 0.3, d, mats.texturedConcrete, cx, ug.ceilingY + 0.15, cz);
    addBox(parent, geos, w, 0.12, 0.65, mats.lightPrimaryWhite, cx, ug.ceilingY - 0.06, cz);

    // Side concrete tunnel walls
    if (w > d) {
      addBox(parent, geos, w, h, 0.35, mats.basalt, cx, cy, ug.minZ - 0.15);
      addBox(parent, geos, w, h, 0.35, mats.basalt, cx, cy, ug.maxZ + 0.15);
    } else {
      addBox(parent, geos, 0.35, h, d, mats.basalt, ug.minX - 0.15, cy, cz);
      addBox(parent, geos, 0.35, h, d, mats.basalt, ug.maxX + 0.15, cy, cz);
    }
  }

  // Surface architectural portal headhouses marking underground tunnel entrances cleanly on plazas
  const portals: Array<{ x: number; z: number; label: string }> = [
    { x: -60, z: -18, label: 'UNDERGROUND TO ARCHIVE' },
    { x: -260, z: -84, label: 'UNDERGROUND TO CENTRAL' },
  ];
  for (const p of portals) {
    const pg = new THREE.Group();
    pg.position.set(p.x, 0, p.z);
    addBox(pg, geos, 0.28, 3.6, 8.6, mats.structuralGlass, -3.2, 1.8, 4.2);
    addBox(pg, geos, 0.28, 3.6, 8.6, mats.structuralGlass, 3.2, 1.8, 4.2);
    addBox(pg, geos, 0.4, 3.7, 0.4, mats.titanium, -3.2, 1.85, 0.1);
    addBox(pg, geos, 0.4, 3.7, 0.4, mats.titanium, 3.2, 1.85, 0.1);
    addBox(pg, geos, 0.4, 3.7, 0.4, mats.titanium, -3.2, 1.85, 8.3);
    addBox(pg, geos, 0.4, 3.7, 0.4, mats.titanium, 3.2, 1.85, 8.3);
    addBox(pg, geos, 7.0, 0.45, 9.0, mats.titanium, 0, 3.7, 4.2);
    addBox(pg, geos, 6.2, 0.18, 8.2, mats.clearGlass, 0, 3.96, 4.2);
    addBox(pg, geos, 7.0, 0.14, 0.2, mats.neonAmber, 0, 3.92, -0.2);
    const metroHalo = new THREE.Mesh(trackGeo(geos, new THREE.TorusGeometry(3.6, 0.1, 6, 20, Math.PI)), mats.neonAmber);
    metroHalo.scale.set(1, 0.45, 1);
    metroHalo.position.set(0, 3.95, -0.1);
    pg.add(metroHalo);

    const signTex = createStationSignTexture('U1', 'SUBWAY CONCOURSE', p.label, 0xf59e0b, disposables);
    const signMat = new THREE.MeshBasicMaterial({ map: signTex });
    disposables.push(signMat);
    const s = new THREE.Mesh(trackGeo(geos, new THREE.PlaneGeometry(5.8, 1.05)), signMat);
    s.position.set(0, 3.25, -0.25);
    s.rotation.y = Math.PI;
    pg.add(s);
    parent.add(pg);
  }

  return { beltTex };
}

export function buildNocturneTransitNetwork(mats: NocturneMaterialLibrary): NocturneTransitRuntime {
  const root = new THREE.Group();
  root.name = 'nocturne-physical-transit-network';
  const geos: THREE.BufferGeometry[] = [];
  const disposables: Array<{ dispose: () => void }> = [];

  // 1. Elevated Maglev Guideway Viaducts
  buildMaglevGuideways(root, geos, mats);

  // 2. All 9 Monumental Maglev Stations with live departure boards
  const platformDoors = new Map<string, TransitPlatformDoorRig>();
  const departureBoards: LiveDepartureBoard[] = [];
  for (const st of MAGLEV_STATIONS) {
    const built = buildMaglevStation(st, mats, geos, disposables);
    root.add(built.group);
    platformDoors.set(st.id, built.platformDoors);
    departureBoards.push(built.board);
  }

  // 3. Articulated Maglev Train Rigs (2 trains per line = 4 live trains!)
  const trainRigs = new Map<string, TransitTrainRig>();
  for (const line of MAGLEV_LINES) {
    for (let idx = 1; idx <= 2; idx++) {
      const id = `${line.id}-train-${idx}`;
      const rig = buildMaglevTrainRig(id, line.accentKey, geos, mats);
      root.add(rig.group);
      trainRigs.set(id, rig);
    }
  }

  // 4. Personal Rapid-Transit (PRT) Pod Stops + Pods
  const podMeshes = buildPrtPodNetwork(root, geos, mats, disposables);

  // 5. Skybridges, Moving Walkway, Escalators & Underground Concourse
  const { beltTex } = buildShortcutsAndCorridors(root, geos, mats, disposables);

  let lastBoardDrawSec = -10;
  const syncVehicles: NocturneTransitRuntime['syncVehicles'] = (
    trains,
    pods,
    timeSec,
    podInterpolationAlpha = 1,
  ) => {
    // Scroll moving walkway chevron belt continuously
    beltTex.offset.y = -(timeSec * 0.55) % 1;

    // Update live departure display canvases every ~1.4s (zero per-frame canvas thrash)
    if (timeSec - lastBoardDrawSec >= 1.4) {
      lastBoardDrawSec = timeSec;
      for (const b of departureBoards) {
        drawDepartureDisplay(b.canvas, b.station, trains);
        b.tex.needsUpdate = true;
      }
    }

    // Reset platform doors closed, then open for any stopped train
    const openByStation = new Map<string, number>();
    for (const tr of trains) {
      const rig = trainRigs.get(tr.id);
      if (rig) {
        rig.group.position.set(tr.x, tr.y, tr.z);
        rig.group.rotation.y = tr.yaw;
        const slide = tr.doorProgress * 1.1;
        rig.doorLeft.position.z = -0.7 - slide;
        rig.doorRight.position.z = 0.7 + slide;
      }
      if (tr.stoppedAtStationId && tr.doorProgress > 0.05) {
        openByStation.set(
          tr.stoppedAtStationId,
          Math.max(openByStation.get(tr.stoppedAtStationId) ?? 0, tr.doorProgress),
        );
      }
    }

    platformDoors.forEach((pd, stId) => {
      const open = openByStation.get(stId) ?? 0;
      const slide = open * 1.5;
      if (pd.axis === 'z') {
        pd.leftDoor.position.z = pd.baseLeftPos - slide;
        pd.rightDoor.position.z = pd.baseRightPos + slide;
      } else {
        pd.leftDoor.position.x = pd.baseLeftPos - slide;
        pd.rightDoor.position.x = pd.baseRightPos + slide;
      }
    });

    for (const pod of pods) {
      const pm = podMeshes.get(pod.id);
      if (pm) {
        const pose = interpolatePrtPodState(pod, podInterpolationAlpha);
        pm.position.set(pose.x, pose.y, pose.z);
        pm.rotation.y = pose.yaw;
        const tailLight = pm.userData.tailLight as THREE.Mesh | undefined;
        const wantBrake = Boolean(pod.braking || pod.stoppedByObstacle);
        if (tailLight) {
          const targetMat = (wantBrake ? pm.userData.brakeMat : pm.userData.amberMat) as THREE.Material | undefined;
          if (targetMat && tailLight.material !== targetMat) {
            tailLight.material = targetMat;
          }
        }
      }
    }
  };

  const refreshAfterContextRestore = () => {
    beltTex.needsUpdate = true;
    lastBoardDrawSec = -10;
    for (const b of departureBoards) {
      b.tex.needsUpdate = true;
    }
  };

  return {
    root,
    syncVehicles,
    refreshAfterContextRestore,
    dispose: () => {
      geos.forEach((g) => safeDisposeResource(g));
      disposables.forEach((d) => safeDisposeResource(d));
    },
  };
}

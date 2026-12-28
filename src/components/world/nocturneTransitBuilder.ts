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
  syncVehicles: (trains: MaglevTrainState[], pods: PrtPodState[], timeSec: number) => void;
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

  // District-specific roof form
  if (st.roofStyle === 'vault-arch' || st.roofStyle === 'aero-shell') {
    const roof = new THREE.Mesh(
      trackGeo(geos, new THREE.CylinderGeometry(6.8, 6.8, st.lengthM + 4, 16, 1, false, 0, Math.PI)),
      mats.titanium,
    );
    roof.rotation.z = Math.PI * 0.5;
    if (st.axis === 'z') {
      roof.rotation.y = Math.PI * 0.5;
    }
    roof.scale.set(1, 1, 0.42);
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

    const gKiosk = addBox(g, geos, 0.6, 2.7, 1.8, mats.gunmetal, st.accessSide * 15, 1.35, -8);
    const gScr = new THREE.Mesh(trackGeo(geos, new THREE.PlaneGeometry(1.5, 2.2)), displayMat);
    gScr.position.set(st.accessSide * 15 + (st.accessSide < 0 ? -0.34 : 0.34), 1.48, -8);
    gScr.rotation.y = st.accessSide < 0 ? -Math.PI * 0.5 : Math.PI * 0.5;
    g.add(gKiosk, gScr);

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

  const gKiosk = addBox(g, geos, 1.8, 2.7, 0.6, mats.gunmetal, -8, 1.35, st.accessSide * 15);
  const gScr = new THREE.Mesh(trackGeo(geos, new THREE.PlaneGeometry(1.5, 2.2)), displayMat);
  gScr.position.set(-8, 1.48, st.accessSide * 15 + (st.accessSide > 0 ? 0.34 : -0.34));
  gScr.rotation.y = st.accessSide > 0 ? 0 : Math.PI;
  g.add(gKiosk, gScr);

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

      // Sculpted elevated concrete guideway beam
      addBox(segGroup, geos, 3.6, 0.95, len + 1.2, mats.texturedConcrete, 0, -0.1, 0);
      // Side magnetic induction rails
      addBox(segGroup, geos, 0.24, 0.2, len + 1.0, accentMat, -1.6, 0.48, 0);
      addBox(segGroup, geos, 0.24, 0.2, len + 1.0, accentMat, 1.6, 0.48, 0);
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
      const piers = new THREE.InstancedMesh(pierGeo, mats.texturedConcrete, pierTransforms.length);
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

  // Glass-canopy plaza pod stops
  for (const stop of PRT_POD_STOPS) {
    const sg = new THREE.Group();
    sg.position.set(stop.x, 0, stop.z);
    sg.rotation.y = stop.yaw;

    addBox(sg, geos, 5.2, 0.14, 3.2, mats.limestone, 0, 0.07, 0);
    addBox(sg, geos, 0.22, 3.0, 0.22, mats.gunmetal, -2.3, 1.5, -1.3);
    addBox(sg, geos, 0.22, 3.0, 0.22, mats.gunmetal, 2.3, 1.5, -1.3);
    addBox(sg, geos, 5.4, 0.2, 3.2, mats.titanium, 0, 3.05, -0.2);
    addBox(sg, geos, 4.8, 2.6, 0.12, mats.structuralGlass, 0, 1.5, -1.35);
    addBox(sg, geos, 5.2, 0.12, 0.16, mats.neonCyan, 0, 3.16, 1.35);
    addBox(sg, geos, 2.2, 0.45, 0.65, mats.warmTimber, 0, 0.36, -0.75);

    const signTex = createStationSignTexture('PRT', stop.label.replace(' Pod Stop', ''), 'AUTOMATED POD STOP', 0x38bdf8, disposables);
    const signMat = new THREE.MeshBasicMaterial({ map: signTex });
    disposables.push(signMat);
    const sign = new THREE.Mesh(trackGeo(geos, new THREE.PlaneGeometry(3.2, 0.62)), signMat);
    sign.position.set(0, 2.75, 1.42);
    sg.add(sign);

    parent.add(sg);
  }

  // Animated 2-seat glass-canopy automated transit pods
  const podMeshes = new Map<string, THREE.Group>();
  for (const r of PRT_POD_ROUTES) {
    const pg = new THREE.Group();
    // Low sculptural chassis
    addBox(pg, geos, 1.9, 0.62, 3.8, mats.gunmetal, 0, 0.48, 0);
    // White titanium lower body trim
    addBox(pg, geos, 2.0, 0.34, 3.6, mats.titanium, 0, 0.72, 0);
    // Glass panoramic passenger canopy
    addBox(pg, geos, 1.82, 1.08, 2.65, mats.smokedGlass, 0, 1.38, 0);
    // Accent roof rail & glowing front light strip
    addBox(pg, geos, 1.4, 0.12, 2.2, mats.lightPrimaryWhite, 0, 1.98, 0);
    addBox(pg, geos, 1.7, 0.14, 0.12, mats.neonCyan, 0, 0.75, 1.92);
    addBox(pg, geos, 1.7, 0.14, 0.12, mats.neonAmber, 0, 0.75, -1.92);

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
      // Subtle steel arch ribs & glass roof canopy
      addBox(parent, geos, w, 0.18, d + 0.8, mats.clearGlass, cx, sb.elevationY + 3.4, cz);
      const ribCount = Math.max(3, Math.floor(w / 24));
      for (let i = 0; i <= ribCount; i++) {
        const rx = sb.minX + (i / ribCount) * w;
        addBox(parent, geos, 0.45, 3.6, d + 0.6, mats.anodizedAluminium, rx, sb.elevationY + 1.75, cz);
        if (i % 2 === 1 && i < ribCount) {
          addBox(parent, geos, 1.1, sb.elevationY - 0.4, 1.1, mats.texturedConcrete, rx, (sb.elevationY - 0.4) * 0.5, cz);
        }
      }
    } else {
      for (const sx of [sb.minX, sb.maxX]) {
        addBox(parent, geos, 0.16, 1.25, d, mats.structuralGlass, sx, sb.elevationY + 0.625, cz);
        addBox(parent, geos, 0.2, 0.12, d, accentMat, sx, sb.elevationY - 0.48, cz);
      }
      addBox(parent, geos, w + 0.8, 0.18, d, mats.clearGlass, cx, sb.elevationY + 3.4, cz);
      const ribCount = Math.max(3, Math.floor(d / 28));
      for (let i = 0; i <= ribCount; i++) {
        const rz = sb.minZ + (i / ribCount) * d;
        addBox(parent, geos, w + 0.6, 3.6, 0.45, mats.anodizedAluminium, cx, sb.elevationY + 1.75, rz);
        if (i % 2 === 1 && i < ribCount) {
          addBox(parent, geos, 1.1, sb.elevationY - 0.4, 1.1, mats.texturedConcrete, cx, (sb.elevationY - 0.4) * 0.5, rz);
        }
      }
    }
  }

  // 2. Covered Twin-Lane Moving Walkway Travelator (Central Nexus <-> Task Court)
  const beltTex = createChevronBeltTexture(disposables);
  const beltMat = new THREE.MeshStandardMaterial({ map: beltTex, roughness: 0.55, metalness: 0.35 });
  disposables.push(beltMat);

  for (const mw of MOVING_WALKWAYS) {
    const w = mw.maxX - mw.minX;
    const d = mw.maxZ - mw.minZ;
    const cx = (mw.minX + mw.maxX) * 0.5;
    const cz = (mw.minZ + mw.maxZ) * 0.5;
    addBox(parent, geos, w, mw.elevationY, d, beltMat, cx, mw.elevationY * 0.5, cz);
    // Stainless curbs & glass railings
    for (const side of [-1, 1]) {
      addBox(parent, geos, 0.22, 0.95, d, mats.structuralGlass, cx + side * (w * 0.5), 0.475, cz);
      addBox(parent, geos, 0.28, 0.12, d, mats.gunmetal, cx + side * (w * 0.5), 0.98, cz);
    }
  }
  // Shared glass canopy overarching both travelator lanes
  const mwMinZ = MOVING_WALKWAYS[0].minZ;
  const mwMaxZ = MOVING_WALKWAYS[0].maxZ;
  const mwLen = mwMaxZ - mwMinZ;
  const mwMidZ = (mwMinZ + mwMaxZ) * 0.5;
  addBox(parent, geos, 9.2, 0.22, mwLen, mats.clearGlass, 0, 3.85, mwMidZ);
  for (let z = mwMinZ; z <= mwMaxZ; z += 20) {
    addBox(parent, geos, 0.35, 3.9, 0.35, mats.anodizedAluminium, -4.4, 1.95, z);
    addBox(parent, geos, 0.35, 3.9, 0.35, mats.anodizedAluminium, 4.4, 1.95, z);
    addBox(parent, geos, 9.2, 0.25, 0.35, mats.anodizedAluminium, 0, 3.8, z);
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
    addBox(pg, geos, 0.4, 3.6, 8.5, mats.anodizedAluminium, -3.1, 1.8, 4.2);
    addBox(pg, geos, 0.4, 3.6, 8.5, mats.anodizedAluminium, 3.1, 1.8, 4.2);
    addBox(pg, geos, 6.8, 0.45, 8.8, mats.titanium, 0, 3.7, 4.2);
    addBox(pg, geos, 6.8, 0.16, 0.18, mats.neonAmber, 0, 3.9, -0.2);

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
  const syncVehicles: NocturneTransitRuntime['syncVehicles'] = (trains, pods, timeSec) => {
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
        pm.position.set(pod.x, pod.y, pod.z);
        pm.rotation.y = pod.yaw;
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

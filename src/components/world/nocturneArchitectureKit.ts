/**
 * NOCTURNE — Reusable Procedural Architectural Asset Kit.
 *
 * Shared unit geometries + shared toon/standard materials generating cohesive,
 * human-scale interiors across all 9 districts and all 79 registered rooms.
 * Zero per-object geometry duplication, zero GC churn, full resource disposal.
 */

import * as THREE from 'three';
import type { NocturneMaterialLibrary } from './nocturneMaterials';
import type {
  CompositionFurniturePlacement,
  DistrictArchitecturalIdentity,
  RoomCompositionSpec,
} from '../../lib/nocturneRoomComposition';

export interface ArchitectureKitResources {
  geos: {
    box: THREE.BoxGeometry;
    cyl: THREE.CylinderGeometry;
    sphere: THREE.SphereGeometry;
    cone: THREE.ConeGeometry;
    plane: THREE.PlaneGeometry;
  };
  mats: {
    foliageDeep: THREE.MeshToonMaterial;
    foliageMid: THREE.MeshToonMaterial;
    foliageBright: THREE.MeshToonMaterial;
    soil: THREE.MeshToonMaterial;
    ceramic: THREE.MeshToonMaterial;
    upholsterySlate: THREE.MeshToonMaterial;
    upholsteryMoss: THREE.MeshToonMaterial;
    upholsteryPlum: THREE.MeshToonMaterial;
    serverBody: THREE.MeshStandardMaterial;
    serverTrim: THREE.MeshStandardMaterial;
    ledCyan: THREE.MeshBasicMaterial;
    ledAmber: THREE.MeshBasicMaterial;
    ledGreen: THREE.MeshBasicMaterial;
    trophyGold: THREE.MeshStandardMaterial;
    trophySilver: THREE.MeshStandardMaterial;
    pedestalMarble: THREE.MeshToonMaterial;
    displayScreen: THREE.MeshBasicMaterial;
    pinPaper: THREE.MeshToonMaterial;
    lampShade: THREE.MeshToonMaterial;
    slateDark: THREE.MeshStandardMaterial;
    ceilingBaffle: THREE.MeshToonMaterial;
  };
  bookMats: THREE.MeshToonMaterial[];
  rugMatCache: Map<string, THREE.MeshToonMaterial>;
  bezelMatCache: Map<string, THREE.MeshStandardMaterial>;
  accentMatCache: Map<string, THREE.MeshBasicMaterial>;
  disposables: Array<THREE.BufferGeometry | THREE.Material>;
}

export function createArchitectureKitResources(
  lib: NocturneMaterialLibrary,
): ArchitectureKitResources {
  const disposables: Array<THREE.BufferGeometry | THREE.Material> = [];
  const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    disposables.push(g);
    return g;
  };
  const trackMat = <T extends THREE.Material>(m: T): T => {
    disposables.push(m);
    return m;
  };

  const toon = (color: number, emissive = 0x000000, emissiveIntensity = 0) =>
    trackMat(
      new THREE.MeshToonMaterial({
        color,
        emissive,
        emissiveIntensity,
        gradientMap: lib.toonGradient,
      }),
    );

  const bookPalette = [0x8b4a3d, 0x466362, 0x5c5378, 0xb88f4c, 0x3f5469, 0x765242];
  const bookMats = bookPalette.map((hex) => toon(hex));

  return {
    geos: {
      box: trackGeo(new THREE.BoxGeometry(1, 1, 1)),
      cyl: trackGeo(new THREE.CylinderGeometry(0.5, 0.5, 1, 10)),
      sphere: trackGeo(new THREE.SphereGeometry(0.5, 10, 8)),
      cone: trackGeo(new THREE.ConeGeometry(0.5, 1, 8)),
      plane: trackGeo(new THREE.PlaneGeometry(1, 1)),
    },
    mats: {
      foliageDeep: toon(0x3a6443),
      foliageMid: toon(0x528056),
      foliageBright: toon(0x709e69),
      soil: toon(0x3b2c23),
      ceramic: toon(0xd8cbb8),
      upholsterySlate: toon(0x4b5563),
      upholsteryMoss: toon(0x496152),
      upholsteryPlum: toon(0x5d4c68),
      serverBody: trackMat(new THREE.MeshStandardMaterial({ color: 0x1a202c, roughness: 0.45, metalness: 0.58 })),
      serverTrim: trackMat(new THREE.MeshStandardMaterial({ color: 0x374151, roughness: 0.35, metalness: 0.7 })),
      ledCyan: trackMat(new THREE.MeshBasicMaterial({ color: 0x22d3ee })),
      ledAmber: trackMat(new THREE.MeshBasicMaterial({ color: 0xf59e0b })),
      ledGreen: trackMat(new THREE.MeshBasicMaterial({ color: 0x10b981 })),
      trophyGold: trackMat(new THREE.MeshStandardMaterial({ color: 0xd4a44a, roughness: 0.28, metalness: 0.85 })),
      trophySilver: trackMat(new THREE.MeshStandardMaterial({ color: 0xcbd5e1, roughness: 0.25, metalness: 0.88 })),
      pedestalMarble: toon(0xe6dfd3),
      displayScreen: trackMat(new THREE.MeshBasicMaterial({ color: 0x18202c })),
      pinPaper: toon(0xf1e8d6),
      lampShade: toon(0xfff1cf, 0xffd58a, 0.35),
      slateDark: trackMat(new THREE.MeshStandardMaterial({ color: 0x232936, roughness: 0.42, metalness: 0.55 })),
      ceilingBaffle: toon(0xcabaa5),
    },
    bookMats,
    rugMatCache: new Map(),
    bezelMatCache: new Map(),
    accentMatCache: new Map(),
    disposables,
  };
}

function getCachedToon(
  kit: ArchitectureKitResources,
  lib: NocturneMaterialLibrary,
  hex: string,
): THREE.MeshToonMaterial {
  const existing = kit.rugMatCache.get(hex);
  if (existing) return existing;
  const mat = new THREE.MeshToonMaterial({
    color: new THREE.Color(hex),
    gradientMap: lib.toonGradient,
  });
  kit.rugMatCache.set(hex, mat);
  kit.disposables.push(mat);
  return mat;
}

function getCachedBezel(
  kit: ArchitectureKitResources,
  style: DistrictArchitecturalIdentity['bezelStyle'],
): THREE.MeshStandardMaterial {
  const existing = kit.bezelMatCache.get(style);
  if (existing) return existing;
  const colorMap: Record<DistrictArchitecturalIdentity['bezelStyle'], number> = {
    'civic-bronze': 0x5c4a32,
    'studio-titanium': 0x202632,
    'ops-slate': 0x25283a,
    'archive-walnut': 0x3f2b1e,
    'observatory-brass': 0x625031,
    'commons-oak': 0x553d29,
    'arena-graphite': 0x181c24,
    'exchange-marble': 0x343a44,
    'academy-ash': 0x3d3630,
  };
  const mat = new THREE.MeshStandardMaterial({
    color: colorMap[style],
    roughness: 0.36,
    metalness: 0.62,
  });
  kit.bezelMatCache.set(style, mat);
  kit.disposables.push(mat);
  return mat;
}

function getCachedAccent(
  kit: ArchitectureKitResources,
  hex: string,
): THREE.MeshBasicMaterial {
  const existing = kit.accentMatCache.get(hex);
  if (existing) return existing;
  const mat = new THREE.MeshBasicMaterial({ color: new THREE.Color(hex) });
  kit.accentMatCache.set(hex, mat);
  kit.disposables.push(mat);
  return mat;
}

function addBoxPart(
  parent: THREE.Object3D,
  kit: ArchitectureKitResources,
  w: number,
  h: number,
  d: number,
  mat: THREE.Material,
  x: number,
  y: number,
  z: number,
  castShadow = false,
): THREE.Mesh {
  const m = new THREE.Mesh(kit.geos.box, mat);
  m.scale.set(w, h, d);
  m.position.set(x, y, z);
  if (castShadow) m.castShadow = true;
  m.receiveShadow = true;
  parent.add(m);
  return m;
}

function addCylPart(
  parent: THREE.Object3D,
  kit: ArchitectureKitResources,
  rx: number,
  h: number,
  rz: number,
  mat: THREE.Material,
  x: number,
  y: number,
  z: number,
): THREE.Mesh {
  const m = new THREE.Mesh(kit.geos.cyl, mat);
  m.scale.set(rx * 2, h, rz * 2);
  m.position.set(x, y, z);
  parent.add(m);
  return m;
}

function buildChair(
  parent: THREE.Object3D,
  kit: ArchitectureKitResources,
  lib: NocturneMaterialLibrary,
  f: CompositionFurniturePlacement,
  seatMat: THREE.Material,
) {
  const g = new THREE.Group();
  g.position.set(f.x, 0, f.z);
  g.rotation.y = f.rotationY;
  // 4 slender tapered legs
  for (const sx of [-0.2, 0.2]) {
    for (const sz of [-0.2, 0.2]) {
      addBoxPart(g, kit, 0.045, 0.44, 0.045, lib.darkHardwood, sx, 0.22, sz);
    }
  }
  // Contoured seat pad + upright angled backrest
  addBoxPart(g, kit, 0.48, 0.06, 0.46, seatMat, 0, 0.45, 0);
  const back = addBoxPart(g, kit, 0.48, 0.38, 0.055, seatMat, 0, 0.67, -0.2);
  back.rotation.x = -0.1;
  parent.add(g);
}

function buildPlanter(
  parent: THREE.Object3D,
  kit: ArchitectureKitResources,
  lib: NocturneMaterialLibrary,
  f: CompositionFurniturePlacement,
  seed: number,
) {
  const g = new THREE.Group();
  g.position.set(f.x, 0, f.z);
  g.rotation.y = f.rotationY;
  // Ceramic architectural pot + soil bed + timber rim
  addCylPart(g, kit, f.w * 0.44, 0.56, f.d * 0.44, kit.mats.ceramic, 0, 0.28, 0);
  addCylPart(g, kit, f.w * 0.47, 0.06, f.d * 0.47, lib.bronze, 0, 0.54, 0);
  addCylPart(g, kit, f.w * 0.39, 0.05, f.d * 0.39, kit.mats.soil, 0, 0.55, 0);
  // Multi-stem indoor tree / broad-leaf cluster varied deterministically by seed
  addCylPart(g, kit, 0.045, 0.78, 0.045, lib.darkHardwood, 0, 0.92, 0);
  const foliageMats = [kit.mats.foliageDeep, kit.mats.foliageMid, kit.mats.foliageBright];
  const clusters = 4;
  for (let i = 0; i < clusters; i++) {
    const ang = (i / clusters) * Math.PI * 2 + seed * 0.4;
    const rad = i === 0 ? 0.05 : 0.22 + ((seed + i) % 3) * 0.05;
    const s = new THREE.Mesh(kit.geos.sphere, foliageMats[(seed + i) % foliageMats.length]);
    const scale = i === 0 ? 0.52 : 0.34 + ((seed + i) % 2) * 0.08;
    s.scale.set(scale, scale * 0.85, scale);
    s.position.set(Math.cos(ang) * rad, 1.24 + (i === 0 ? 0.2 : 0), Math.sin(ang) * rad);
    g.add(s);
  }
  parent.add(g);
}

function buildPedestal(
  parent: THREE.Object3D,
  kit: ArchitectureKitResources,
  lib: NocturneMaterialLibrary,
  f: CompositionFurniturePlacement,
  accentHex: string,
  seed: number,
) {
  const g = new THREE.Group();
  g.position.set(f.x, 0, f.z);
  g.rotation.y = f.rotationY;
  // Stepped marble plinth + brass collar + display artifact inside glass vitrine
  addBoxPart(g, kit, f.w, 0.14, f.d, kit.mats.pedestalMarble, 0, 0.07, 0);
  addBoxPart(g, kit, f.w * 0.78, 0.86, f.d * 0.78, kit.mats.pedestalMarble, 0, 0.56, 0);
  addBoxPart(g, kit, f.w * 0.84, 0.045, f.d * 0.84, lib.bronze, 0, 1.0, 0);
  // Subtle geometric architectural scale model artifact
  const modelMat = seed % 2 === 0 ? kit.mats.trophyGold : getCachedAccent(kit, accentHex);
  const artifact = new THREE.Mesh(
    seed % 3 === 0 ? kit.geos.cone : kit.geos.box,
    modelMat,
  );
  artifact.scale.set(0.32, 0.42, 0.32);
  artifact.position.set(0, 1.25, 0);
  artifact.rotation.y = 0.55;
  g.add(artifact);
  // Translucent vitrine cover
  addBoxPart(g, kit, f.w * 0.66, 0.56, f.d * 0.66, lib.clearGlass, 0, 1.3, 0);
  parent.add(g);
}

function buildTrophyCase(
  parent: THREE.Object3D,
  kit: ArchitectureKitResources,
  lib: NocturneMaterialLibrary,
  f: CompositionFurniturePlacement,
  accentHex: string,
) {
  const g = new THREE.Group();
  g.position.set(f.x, 0, f.z);
  g.rotation.y = f.rotationY;
  const span = Math.max(f.w, f.d);
  addBoxPart(g, kit, span, 0.56, 0.74, kit.mats.slateDark, 0, 0.28, 0);
  addBoxPart(g, kit, span + 0.08, 0.08, 0.8, lib.bronze, 0, 0.58, 0);
  addBoxPart(g, kit, span + 0.08, 0.1, 0.8, lib.bronze, 0, f.h - 0.05, 0);
  // Side bronze pilasters & shelves
  addBoxPart(g, kit, 0.08, f.h - 0.6, 0.7, lib.bronze, -span * 0.5, f.h * 0.5 + 0.25, 0);
  addBoxPart(g, kit, 0.08, f.h - 0.6, 0.7, lib.bronze, span * 0.5, f.h * 0.5 + 0.25, 0);
  addBoxPart(g, kit, span - 0.12, 0.04, 0.64, lib.bronze, 0, 1.22, 0);
  addBoxPart(g, kit, span - 0.12, 0.04, 0.64, lib.bronze, 0, 1.76, 0);
  addBoxPart(g, kit, span - 0.14, 0.04, 0.1, getCachedAccent(kit, accentHex), 0, f.h - 0.12, 0.26);
  // Gold & silver trophy cups / awards across shelves
  const count = Math.max(3, Math.floor(span / 0.72));
  for (let i = 0; i < count; i++) {
    const tx = -span * 0.36 + (i / Math.max(1, count - 1)) * (span * 0.72);
    const mat = i % 2 === 0 ? kit.mats.trophyGold : kit.mats.trophySilver;
    addCylPart(g, kit, 0.09, 0.28, 0.09, mat, tx, 1.38, 0);
    addCylPart(g, kit, 0.13, 0.16, 0.13, mat, tx, 1.92, 0);
  }
  addBoxPart(g, kit, span - 0.12, f.h - 0.66, 0.04, lib.clearGlass, 0, 1.44, 0.33);
  parent.add(g);
}

function buildServerRack(
  parent: THREE.Object3D,
  kit: ArchitectureKitResources,
  f: CompositionFurniturePlacement,
  seed: number,
) {
  const g = new THREE.Group();
  g.position.set(f.x, 0, f.z);
  g.rotation.y = f.rotationY;
  const span = Math.max(f.w, f.d);
  const bayCount = Math.max(2, Math.floor(span / 1.15));
  const bayW = span / bayCount;
  for (let b = 0; b < bayCount; b++) {
    const bx = -span * 0.5 + (b + 0.5) * bayW;
    addBoxPart(g, kit, bayW - 0.08, f.h, 0.88, kit.mats.serverBody, bx, f.h * 0.5, 0);
    addBoxPart(g, kit, bayW - 0.04, 0.08, 0.92, kit.mats.serverTrim, bx, f.h + 0.02, 0);
    // Horizontal modular blade bays with crisp micro LED status bars
    for (let u = 0; u < 6; u++) {
      const uy = 0.36 + u * 0.38;
      addBoxPart(g, kit, bayW - 0.22, 0.22, 0.04, kit.mats.serverTrim, bx, uy, 0.44);
      const ledMat = (seed + b + u) % 5 === 0 ? kit.mats.ledAmber : (b + u) % 2 === 0 ? kit.mats.ledCyan : kit.mats.ledGreen;
      addBoxPart(g, kit, bayW * 0.28, 0.028, 0.025, ledMat, bx - bayW * 0.18, uy, 0.465);
    }
  }
  parent.add(g);
}

function buildLectureRow(
  parent: THREE.Object3D,
  kit: ArchitectureKitResources,
  lib: NocturneMaterialLibrary,
  f: CompositionFurniturePlacement,
  seatMat: THREE.Material,
) {
  const g = new THREE.Group();
  g.position.set(f.x, 0, f.z);
  g.rotation.y = f.rotationY;
  // Continuous timber desk rail + seating bench + upholstered backrest
  addBoxPart(g, kit, f.w, 0.08, 0.36, lib.warmTimber, 0, 0.78, 0.24);
  addBoxPart(g, kit, f.w - 0.16, 0.74, 0.08, kit.mats.slateDark, 0, 0.37, 0.34);
  addBoxPart(g, kit, f.w - 0.1, 0.09, 0.44, seatMat, 0, 0.48, -0.14);
  addBoxPart(g, kit, f.w - 0.1, 0.42, 0.08, lib.warmTimber, 0, 0.72, -0.34);
  // End modesty legs
  for (const sx of [-1, 1]) {
    addBoxPart(g, kit, 0.1, 0.84, f.d - 0.08, kit.mats.slateDark, sx * (f.w * 0.5 - 0.08), 0.42, 0);
  }
  parent.add(g);
}

function buildSofaCluster(
  parent: THREE.Object3D,
  kit: ArchitectureKitResources,
  lib: NocturneMaterialLibrary,
  f: CompositionFurniturePlacement,
  seatMat: THREE.Material,
) {
  const g = new THREE.Group();
  g.position.set(f.x, 0, f.z);
  g.rotation.y = f.rotationY;
  const sofaW = Math.min(3.0, f.w * 0.74);
  // Main upholstered sofa + armrests + back cushion
  addBoxPart(g, kit, sofaW, 0.34, 0.84, seatMat, 0, 0.24, -0.45);
  addBoxPart(g, kit, sofaW, 0.46, 0.22, seatMat, 0, 0.58, -0.78);
  addBoxPart(g, kit, 0.22, 0.44, 0.84, lib.warmTimber, -sofaW * 0.5 + 0.11, 0.36, -0.45);
  addBoxPart(g, kit, 0.22, 0.44, 0.84, lib.warmTimber, sofaW * 0.5 - 0.11, 0.36, -0.45);
  // Low oak coffee table facing sofa with small book stack
  addBoxPart(g, kit, sofaW * 0.56, 0.07, 0.68, lib.warmTimber, 0, 0.38, 0.52);
  addBoxPart(g, kit, 0.07, 0.36, 0.07, kit.mats.slateDark, -sofaW * 0.22, 0.18, 0.52);
  addBoxPart(g, kit, 0.07, 0.36, 0.07, kit.mats.slateDark, sofaW * 0.22, 0.18, 0.52);
  addBoxPart(g, kit, 0.34, 0.06, 0.26, kit.bookMats[0], -0.22, 0.445, 0.52);
  parent.add(g);
}

function buildPodium(
  parent: THREE.Object3D,
  kit: ArchitectureKitResources,
  lib: NocturneMaterialLibrary,
  f: CompositionFurniturePlacement,
  wsTargetId: string,
  interactableMeshes: THREE.Mesh[],
) {
  const g = new THREE.Group();
  g.position.set(f.x, 0, f.z);
  g.rotation.y = f.rotationY;
  addBoxPart(g, kit, 0.88, 0.12, 0.62, lib.bronze, 0, 0.06, 0);
  const body = addBoxPart(g, kit, 0.66, 0.96, 0.48, lib.warmTimber, 0, 0.58, 0);
  const top = addBoxPart(g, kit, 0.84, 0.08, 0.62, lib.travertine, 0, 1.09, 0.03);
  top.rotation.x = 0.22;
  // Subtle mic stem & brass accent trim
  addCylPart(g, kit, 0.015, 0.22, 0.015, lib.bronze, 0.24, 1.24, 0.14);
  body.userData = { interactableId: wsTargetId };
  interactableMeshes.push(body);
  parent.add(g);
}

/**
 * Populate a single architectural room with its ceiling treatment, woven rug,
 * mounted HUD display frame (unless the live Phase 1 CSS3D portal owns it),
 * wall pinboard, warm standing lamp, and full curated furniture set.
 */
export function populateRoomComposition(
  interiorGroup: THREE.Group,
  kit: ArchitectureKitResources,
  lib: NocturneMaterialLibrary,
  comp: RoomCompositionSpec,
  wsTargetId: string,
  interactableMeshes: THREE.Mesh[],
): void {
  const roomGroup = new THREE.Group();
  const flY = comp.dimensions.floorY;
  roomGroup.position.set(0, flY, 0);

  const seatMat =
    comp.districtId === 'commons' || comp.districtId === 'archive'
      ? kit.mats.upholsteryMoss
      : comp.districtId === 'task-court' || comp.districtId === 'central-nexus'
        ? kit.mats.upholsteryPlum
        : kit.mats.upholsterySlate;

  // 1. Secondary architectural props (area rugs, pinboards, standing lamps)
  for (const prop of comp.secondaryProps) {
    if (prop.kind === 'area-rug') {
      const baseMat = getCachedToon(kit, lib, comp.districtIdentity.rugBaseHex);
      const borderMat = getCachedToon(kit, lib, comp.districtIdentity.rugBorderHex);
      addBoxPart(roomGroup, kit, prop.w + 0.18, 0.018, prop.d + 0.18, borderMat, prop.x, 0.009, prop.z);
      addBoxPart(roomGroup, kit, prop.w, 0.022, prop.d, baseMat, prop.x, 0.012, prop.z);
    } else if (prop.kind === 'standing-lamp') {
      const lx = prop.x;
      const lz = prop.z;
      addCylPart(roomGroup, kit, 0.18, 0.06, 0.18, lib.bronze, lx, 0.03, lz);
      addCylPart(roomGroup, kit, 0.028, prop.h - 0.3, 0.028, lib.bronze, lx, prop.h * 0.5, lz);
      addCylPart(roomGroup, kit, 0.22, 0.28, 0.22, kit.mats.lampShade, lx, prop.h - 0.12, lz);
    } else if (prop.kind === 'wall-pinboard') {
      const pg = new THREE.Group();
      pg.position.set(prop.x, prop.y - flY, prop.z);
      pg.rotation.y = prop.rotationY;
      addBoxPart(pg, kit, prop.w + 0.16, prop.h + 0.16, 0.08, lib.warmTimber, 0, 0, 0);
      addBoxPart(pg, kit, prop.w, prop.h, 0.06, kit.mats.pinPaper, 0, 0, 0.03);
      addBoxPart(pg, kit, prop.w, 0.06, 0.08, getCachedAccent(kit, prop.accentHex ?? comp.hudMount.accentHex), 0, prop.h * 0.5 - 0.03, 0.05);
      // Pinned paper note sheets for handcrafted studio life
      const sheetCount = Math.min(4, Math.max(2, Math.floor(prop.w / 1.05)));
      for (let s = 0; s < sheetCount; s++) {
        const sx = -prop.w * 0.34 + (s / Math.max(1, sheetCount - 1)) * prop.w * 0.68;
        addBoxPart(pg, kit, 0.62, 0.48, 0.02, kit.mats.pedestalMarble, sx, s % 2 === 0 ? 0.18 : -0.16, 0.075);
      }
      roomGroup.add(pg);
    }
  }

  // 2. Full-span flush architectural ceiling beams & wall pilasters per district style
  const ceilLocalY = comp.ceilingDetails.elevationY - flY;
  const rW = comp.dimensions.widthM;
  const rD = comp.dimensions.depthM;
  const rCx = (comp.dimensions.minX + comp.dimensions.maxX) * 0.5;
  const rCz = (comp.dimensions.minZ + comp.dimensions.maxZ) * 0.5;
  const isNorthHud = comp.hudMount.wall === 'north';
  const hudWallZLocal = comp.hudMount.localCenter.z;
  const wallFaceOffset = isNorthHud ? 0.08 : -0.08;
  const trimMat = getCachedBezel(kit, comp.hudMount.bezelStyle);
  const accentMat = getCachedAccent(kit, comp.hudMount.accentHex);

  if (comp.roomId !== 'cn-arrival-atrium' && comp.roomId !== 'ac-entrance' && rW >= 8) {
    const beamMat =
      comp.ceilingDetails.style === 'steel-truss'
        ? kit.mats.slateDark
        : comp.ceilingDetails.style === 'acoustic-baffle'
          ? kit.mats.ceilingBaffle
          : lib.warmTimber;
    const beamCount = Math.max(3, Math.min(6, Math.round(rW / 6.5)));
    const beamDepth = Math.max(3.5, rD - 0.12);
    const slabY = ceilLocalY + 0.34;
    const beamY = slabY - 0.12;
    for (let i = 0; i < beamCount; i++) {
      const bx = rCx - rW * 0.42 + (i / (beamCount - 1)) * rW * 0.84;
      addBoxPart(roomGroup, kit, 0.24, 0.36, beamDepth, beamMat, bx, beamY, rCz);
      // Contrast lower chord strip on steel trusses & timber beams for strong ceiling readability
      addBoxPart(
        roomGroup,
        kit,
        0.26,
        0.045,
        beamDepth,
        comp.ceilingDetails.style === 'steel-truss' ? lib.bronze : trimMat,
        bx,
        beamY - 0.19,
        rCz,
      );
    }
    // Full-width cross tie-beam anchoring ceiling grid visually wall-to-wall
    addBoxPart(roomGroup, kit, Math.max(4, rW - 0.12), 0.28, 0.22, beamMat, rCx, beamY + 0.03, rCz);
    addBoxPart(
      roomGroup,
      kit,
      Math.max(4, rW - 0.12),
      0.045,
      0.24,
      comp.ceilingDetails.style === 'steel-truss' ? accentMat : lib.bronze,
      rCx,
      beamY - 0.12,
      rCz,
    );

    // Wall pilasters flanking the HUD & rhythmic bays along wide walls + continuous baseboard
    addBoxPart(roomGroup, kit, Math.max(4, rW - 0.16), 0.18, 0.14, trimMat, rCx, 0.09, hudWallZLocal + wallFaceOffset);
    addBoxPart(roomGroup, kit, Math.max(4, rW - 0.16), 0.05, 0.1, lib.bronze, rCx, comp.districtIdentity.dadoHeightM, hudWallZLocal + wallFaceOffset);
    const pilasterSpacing = rW >= 24 ? 7.2 : 5.8;
    const pilCount = Math.max(2, Math.floor((rW - 1.6) / pilasterSpacing) + 1);
    for (let p = 0; p < pilCount; p++) {
      const px = comp.dimensions.minX + 1.1 + (p / Math.max(1, pilCount - 1)) * (rW - 2.2);
      // Skip pilasters overlapping the live Phase 1 CSS3D wall display zone
      if (Math.abs(px - comp.hudMount.localCenter.x) < comp.hudMount.widthM * 0.5 + 0.72) continue;
      addBoxPart(roomGroup, kit, 0.28, slabY + 0.06, 0.22, trimMat, px, (slabY + 0.06) * 0.5, hudWallZLocal + wallFaceOffset * 1.15);
      addBoxPart(roomGroup, kit, 0.34, 0.08, 0.26, lib.bronze, px, comp.districtIdentity.dadoHeightM, hudWallZLocal + wallFaceOffset * 1.25);
    }

    // Flanking architectural wall sconces or vertical frame bars beside non-portal HUDs
    const hudHalfW = comp.hudMount.widthM * 0.5;
    for (const side of [-1, 1]) {
      const sx = comp.hudMount.localCenter.x + side * (hudHalfW + 0.58);
      if (sx > comp.dimensions.minX + 0.8 && sx < comp.dimensions.maxX - 0.8) {
        addBoxPart(roomGroup, kit, 0.22, slabY + 0.06, 0.18, trimMat, sx, (slabY + 0.06) * 0.5, hudWallZLocal + wallFaceOffset * 1.15);
        addBoxPart(roomGroup, kit, 0.1, 0.58, 0.12, kit.mats.lampShade, sx, 2.25, hudWallZLocal + wallFaceOffset * 2.2);
      }
    }

    // Pendant light fixture suspended cleanly from the ceiling slab above primary workstation
    const px = comp.primaryWorkstation.x;
    const pz = comp.primaryWorkstation.z;
    const pendantY = Math.max(3.55, slabY - 0.92);
    const rodH = Math.max(0.35, slabY - pendantY + 0.08);
    addCylPart(roomGroup, kit, 0.025, rodH, 0.025, lib.bronze, px, slabY - rodH * 0.5 + 0.04, pz);
    addCylPart(roomGroup, kit, 0.38, 0.14, 0.38, trimMat, px, pendantY + 0.06, pz);
    addCylPart(roomGroup, kit, 0.28, 0.08, 0.28, kit.mats.lampShade, px, pendantY - 0.02, pz);
  }

  // 3. Physical wall-mounted HUD display bezel for every room
  // (Skips pd-discovery-gallery because SpatialWorldCanvas mounts the live CSS3D portal frame there!)
  if (!comp.hudMount.usesLivePortalFrame && comp.roomId !== 'cn-arrival-atrium' && comp.roomId !== 'ac-entrance') {
    const hg = new THREE.Group();
    hg.position.set(comp.hudMount.localCenter.x, comp.hudMount.localCenter.y - flY, comp.hudMount.localCenter.z);
    hg.rotation.y = comp.hudMount.rotationY;
    const bw = comp.hudMount.widthM;
    const bh = comp.hudMount.heightM;
    const bt = 0.12;
    const isDarkHud = comp.districtId === 'frontier' || comp.districtId === 'task-court' || comp.districtId === 'observatory';
    const cardMat = isDarkHud ? kit.mats.slateDark : kit.mats.pedestalMarble;
    const screenBgMat = isDarkHud ? kit.mats.displayScreen : kit.mats.pinPaper;

    addBoxPart(hg, kit, bw + bt * 2, bt, 0.14, trimMat, 0, bh * 0.5 + bt * 0.5, -0.02);
    addBoxPart(hg, kit, bw + bt * 2, bt, 0.14, trimMat, 0, -(bh * 0.5 + bt * 0.5), -0.02);
    addBoxPart(hg, kit, bt, bh, 0.14, trimMat, -(bw * 0.5 + bt * 0.5), 0, -0.02);
    addBoxPart(hg, kit, bt, bh, 0.14, trimMat, bw * 0.5 + bt * 0.5, 0, -0.02);
    addBoxPart(hg, kit, bw + bt * 2, 0.05, 0.06, accentMat, 0, bh * 0.5 + bt + 0.025, 0.03);
    // Clean recessed architectural screen plane
    const screen = addBoxPart(hg, kit, bw, bh, 0.04, screenBgMat, 0, 0, -0.03);
    // Refined structured dashboard schematic (header rail, sidebar, hero metric bar, 3-card grid)
    addBoxPart(hg, kit, bw * 0.94, 0.04, 0.02, lib.bronze, 0, bh * 0.3, 0.0);
    addBoxPart(hg, kit, bw * 0.28, 0.08, 0.022, accentMat, -bw * 0.32, bh * 0.39, 0.005);
    addBoxPart(hg, kit, bw * 0.12, 0.06, 0.02, trimMat, bw * 0.38, bh * 0.39, 0.005);
    // Left navigation rail
    addBoxPart(hg, kit, bw * 0.16, bh * 0.66, 0.02, cardMat, -bw * 0.37, -bh * 0.08, 0.002);
    addBoxPart(hg, kit, bw * 0.11, 0.05, 0.022, accentMat, -bw * 0.37, bh * 0.14, 0.006);
    addBoxPart(hg, kit, bw * 0.1, 0.04, 0.022, lib.bronze, -bw * 0.37, bh * 0.04, 0.006);
    addBoxPart(hg, kit, bw * 0.1, 0.04, 0.022, lib.bronze, -bw * 0.37, -bh * 0.06, 0.006);
    // Main hero banner + 3 structured content cards
    addBoxPart(hg, kit, bw * 0.68, bh * 0.16, 0.02, cardMat, bw * 0.1, bh * 0.15, 0.002);
    addBoxPart(hg, kit, bw * 0.22, 0.045, 0.022, accentMat, -bw * 0.1, bh * 0.16, 0.006);
    for (let c = 0; c < 3; c++) {
      const cx = -bw * 0.13 + c * (bw * 0.23);
      addBoxPart(hg, kit, bw * 0.2, bh * 0.42, 0.02, cardMat, cx, -bh * 0.2, 0.002);
      addBoxPart(hg, kit, bw * 0.14, 0.035, 0.022, c === 0 ? accentMat : lib.bronze, cx - bw * 0.01, -bh * 0.05, 0.006);
      addBoxPart(hg, kit, bw * 0.15, 0.025, 0.022, isDarkHud ? kit.mats.ceilingBaffle : kit.mats.slateDark, cx, -bh * 0.16, 0.006);
      addBoxPart(hg, kit, bw * 0.11, 0.025, 0.022, isDarkHud ? kit.mats.ceilingBaffle : kit.mats.slateDark, cx - bw * 0.02, -bh * 0.24, 0.006);
    }
    screen.userData = { interactableId: wsTargetId };
    interactableMeshes.push(screen);
    roomGroup.add(hg);
  }

  // 4. Populate curated multi-part furniture pieces
  comp.furniture.forEach((f, idx) => {
    const seed = idx * 11 + comp.floorIndex * 7 + comp.roomName.length;
    if (f.kind === 'chair') {
      buildChair(roomGroup, kit, lib, f, seatMat);
    } else if (f.kind === 'planter') {
      buildPlanter(roomGroup, kit, lib, f, seed);
    } else if (f.kind === 'pedestal') {
      buildPedestal(roomGroup, kit, lib, f, comp.hudMount.accentHex, seed);
    } else if (f.kind === 'trophy-case') {
      buildTrophyCase(roomGroup, kit, lib, f, comp.hudMount.accentHex);
    } else if (f.kind === 'server-rack') {
      buildServerRack(roomGroup, kit, f, seed);
    } else if (f.kind === 'lecture-row') {
      buildLectureRow(roomGroup, kit, lib, f, seatMat);
    } else if (f.kind === 'sofa-cluster') {
      buildSofaCluster(roomGroup, kit, lib, f, seatMat);
    } else if (f.kind === 'podium') {
      buildPodium(roomGroup, kit, lib, f, wsTargetId, interactableMeshes);
    } else if (f.kind === 'console') {
      // Sleek low-profile sloped control console so the wall-mounted HUD stays 100% unobstructed
      const base = addBoxPart(roomGroup, kit, f.w, f.h - 0.14, f.d, trimMat, f.x, (f.h - 0.14) * 0.5, f.z, true);
      addBoxPart(roomGroup, kit, f.w + 0.14, 0.1, f.d + 0.14, lib.travertine, f.x, f.h - 0.05, f.z);
      const deck = addBoxPart(roomGroup, kit, f.w * 0.78, 0.07, f.d * 0.54, kit.mats.displayScreen, f.x, f.h + 0.06, f.z);
      deck.rotation.x = isNorthHud ? 0.24 : -0.24;
      addBoxPart(roomGroup, kit, f.w * 0.82, 0.04, 0.07, accentMat, f.x, f.h + 0.03, f.z + (isNorthHud ? 0.26 : -0.26));
      base.userData = { interactableId: wsTargetId };
      deck.userData = { interactableId: wsTargetId };
      interactableMeshes.push(base, deck);
    } else if (f.kind === 'kiosk') {
      // Waist-height architectural touch podium preserving clear view to the wall display
      const body = addBoxPart(roomGroup, kit, f.w * 0.74, f.h * 0.94, f.d * 0.66, trimMat, f.x, f.h * 0.47, f.z, true);
      addBoxPart(roomGroup, kit, f.w * 0.82, 0.1, f.d * 0.76, lib.bronze, f.x, 0.05, f.z);
      addBoxPart(roomGroup, kit, f.w * 0.8, 0.08, f.d * 0.72, lib.travertine, f.x, f.h * 0.94, f.z);
      const panel = addBoxPart(roomGroup, kit, f.w * 0.66, 0.06, f.d * 0.5, kit.mats.displayScreen, f.x, f.h * 0.94 + 0.09, f.z);
      panel.rotation.x = isNorthHud ? 0.28 : -0.28;
      addBoxPart(roomGroup, kit, f.w * 0.72, 0.035, 0.06, accentMat, f.x, f.h * 0.94 + 0.04, f.z + (isNorthHud ? f.d * 0.28 : -f.d * 0.28));
      body.userData = { interactableId: wsTargetId };
      panel.userData = { interactableId: wsTargetId };
      interactableMeshes.push(body, panel);
    } else if (f.kind === 'counter') {
      const ctr = addBoxPart(roomGroup, kit, f.w, f.h - 0.12, f.d, kit.mats.slateDark, f.x, (f.h - 0.12) * 0.5, f.z, true);
      addBoxPart(roomGroup, kit, f.w + 0.22, 0.14, f.d + 0.24, lib.travertine, f.x, f.h - 0.06, f.z);
      addBoxPart(roomGroup, kit, f.w * 0.92, 0.055, 0.09, lib.bronze, f.x, f.h * 0.6, f.z + f.d * 0.5 + 0.02);
      // Ledger stack & divider fin
      addBoxPart(roomGroup, kit, 0.42, 0.08, 0.5, kit.bookMats[seed % kit.bookMats.length], f.x - f.w * 0.28, f.h + 0.04, f.z);
      addBoxPart(roomGroup, kit, 0.06, 0.28, f.d * 0.65, lib.clearGlass, f.x + f.w * 0.06, f.h + 0.14, f.z);
      ctr.userData = { interactableId: wsTargetId };
      interactableMeshes.push(ctr);
    } else if (f.kind === 'desk') {
      const top = addBoxPart(roomGroup, kit, f.w, 0.09, f.d, lib.warmTimber, f.x, f.h - 0.045, f.z, true);
      for (const sx of [-1, 1]) {
        addBoxPart(roomGroup, kit, 0.12, f.h - 0.09, f.d - 0.2, kit.mats.slateDark, f.x + sx * (f.w * 0.5 - 0.2), (f.h - 0.09) * 0.5, f.z);
      }
      // Side-offset low-profile slim laptop/display + book stack + brass task lamp (keeps HUD view crystal clear)
      const monX = f.x + f.w * 0.26;
      const laptopBase = addBoxPart(roomGroup, kit, 0.52, 0.03, 0.36, kit.mats.slateDark, monX, f.h + 0.015, f.z);
      const laptopScr = addBoxPart(roomGroup, kit, 0.52, 0.28, 0.03, kit.mats.displayScreen, monX, f.h + 0.15, f.z - (isNorthHud ? -0.16 : 0.16));
      laptopScr.rotation.x = isNorthHud ? -0.22 : 0.22;
      addBoxPart(roomGroup, kit, 0.38, 0.075, 0.46, kit.bookMats[seed % kit.bookMats.length], f.x - f.w * 0.08, f.h + 0.04, f.z + 0.05);
      addBoxPart(roomGroup, kit, 0.16, 0.03, 0.16, lib.bronze, f.x - f.w * 0.32, f.h + 0.015, f.z - 0.1);
      addBoxPart(roomGroup, kit, 0.032, 0.28, 0.032, lib.bronze, f.x - f.w * 0.32, f.h + 0.16, f.z - 0.1);
      addBoxPart(roomGroup, kit, 0.2, 0.09, 0.2, kit.mats.lampShade, f.x - f.w * 0.32, f.h + 0.32, f.z - 0.1);
      top.userData = { interactableId: wsTargetId };
      laptopBase.userData = { interactableId: wsTargetId };
      laptopScr.userData = { interactableId: wsTargetId };
      interactableMeshes.push(top, laptopBase, laptopScr);
    } else if (f.kind === 'table') {
      // Collaboration/reading table with open folios, books & lamp (zero upright monitor blocking!)
      const top = addBoxPart(roomGroup, kit, f.w, 0.09, f.d, lib.warmTimber, f.x, f.h - 0.045, f.z, true);
      for (const sx of [-1, 1]) {
        addBoxPart(roomGroup, kit, 0.12, f.h - 0.09, f.d - 0.24, kit.mats.slateDark, f.x + sx * (f.w * 0.5 - 0.22), (f.h - 0.09) * 0.5, f.z);
      }
      // Open architectural sketchbook folio + book stack + table lamp
      addBoxPart(roomGroup, kit, 0.64, 0.025, 0.44, kit.mats.pedestalMarble, f.x - 0.12, f.h + 0.015, f.z + 0.04);
      addBoxPart(roomGroup, kit, 0.36, 0.075, 0.44, kit.bookMats[seed % kit.bookMats.length], f.x + f.w * 0.28, f.h + 0.04, f.z - 0.06);
      addBoxPart(roomGroup, kit, 0.32, 0.055, 0.38, kit.bookMats[(seed + 2) % kit.bookMats.length], f.x + f.w * 0.28, f.h + 0.105, f.z - 0.06);
      addCylPart(roomGroup, kit, 0.09, 0.03, 0.09, lib.bronze, f.x - f.w * 0.3, f.h + 0.015, f.z - 0.08);
      addCylPart(roomGroup, kit, 0.024, 0.26, 0.024, lib.bronze, f.x - f.w * 0.3, f.h + 0.15, f.z - 0.08);
      addCylPart(roomGroup, kit, 0.18, 0.12, 0.18, kit.mats.lampShade, f.x - f.w * 0.3, f.h + 0.29, f.z - 0.08);
      top.userData = { interactableId: wsTargetId };
      interactableMeshes.push(top);
    } else if (f.kind === 'bench') {
      addBoxPart(roomGroup, kit, f.w, 0.1, f.d, lib.warmTimber, f.x, f.h - 0.05, f.z, true);
      addBoxPart(roomGroup, kit, f.w - 0.16, f.h - 0.1, f.d - 0.34, kit.mats.slateDark, f.x, (f.h - 0.1) * 0.5, f.z);
      addBoxPart(roomGroup, kit, f.w - 0.14, 0.06, f.d - 0.1, seatMat, f.x, f.h + 0.03, f.z);
    } else if (f.kind === 'bookshelf') {
      addBoxPart(roomGroup, kit, f.w, f.h, f.d, lib.darkHardwood, f.x, f.h * 0.5, f.z, true);
      addBoxPart(roomGroup, kit, f.w + 0.14, 0.12, f.d + 0.14, lib.bronze, f.x, f.h + 0.04, f.z);
      const isAlongZ = f.d > f.w;
      const shelfSpan = isAlongZ ? f.d : f.w;
      let shelfIdx = 0;
      for (let sy = 0.56; sy < f.h - 0.3; sy += 0.65) {
        addBoxPart(roomGroup, kit, f.w + 0.05, 0.055, f.d + 0.05, lib.warmTimber, f.x, sy, f.z);
        const count = Math.max(4, Math.floor((shelfSpan - 0.3) / 0.28));
        const slot = (shelfSpan - 0.24) / count;
        for (let b = 0; b < count; b++) {
          const bSeed = seed + shelfIdx * 7 + b * 13;
          if (bSeed % 8 === 0) continue;
          const bh = 0.3 + (bSeed % 5) * 0.04;
          const offset = -shelfSpan * 0.5 + 0.12 + (b + 0.5) * slot;
          if (isAlongZ) {
            addBoxPart(roomGroup, kit, f.w * 0.82, bh, slot * 0.82, kit.bookMats[bSeed % kit.bookMats.length], f.x, sy + 0.025 + bh * 0.5, f.z + offset);
          } else {
            addBoxPart(roomGroup, kit, slot * 0.82, bh, f.d * 0.82, kit.bookMats[bSeed % kit.bookMats.length], f.x + offset, sy + 0.025 + bh * 0.5, f.z);
          }
        }
        shelfIdx += 1;
      }
    }
  });

  interiorGroup.add(roomGroup);
}

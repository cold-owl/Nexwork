import * as THREE from 'three';
import {
  QUALITY_PROFILES,
  ELEVATED_TRANSIT_RINGS,
  MASTERPLAN_DISTRICTS,
  OUTER_ARCOLOGIES,
  WORLD_ENVELOPE,
  getMasterplanCenterWorld,
  getMasterplanRoadSegments,
  type MasterplanDistrict,
  type MasterplanDistrictId,
  type QualityProfileId,
} from '../../lib/nocturneMasterplan';
import {
  NocturneWorldStreamer,
  type LodLevel,
  type StreamingSnapshot,
} from '../../lib/worldStreaming';
import {
  MEGABUILDING_SPECS,
  type MegabuildingSpec,
} from '../../lib/nocturneBuildingSpecs';
import type { DoorState, ElevatorState } from '../../lib/nocturnePhysics';
import type { NocturneMaterialLibrary } from './nocturneMaterials';
import { DISTRICT_ART_DIRECTION } from '../../lib/nocturneArtDirection';
import {
  buildEnclosedMegabuildingShell,
  buildMegabuildingInterior,
  makeSignageTexture,
  type BuiltMegabuildingInterior,
  type BuiltMegabuildingShell,
  type ElevatorRig,
  type SlidingDoorRig,
} from './nocturneArchitectureBuilder';
import {
  DRAFTWORK_PARK_BENCHES,
  DRAFTWORK_PARK_INTERACTABLES,
  DRAFTWORK_PARK_LANTERNS,
  DRAFTWORK_PARK_PLANTERS,
  DRAFTWORK_PARK_TABLES,
  DRAFTWORK_PARK_WAYFINDER,
  computeParkAmbientMotion,
} from '../../lib/draftworkPark';
import {
  BRIDGE_DECK_STANDARD,
  CIVIC_PLAZA_LAYOUT,
  NOCTURNE_BUILDING_STANDARD,
  computeBridgeRampTransform,
  getCivicPlazaWaterSurfaceY,
} from '../../lib/worldGeometryManifest';
import {
  InteriorInstanceBatcher,
  createArchitectureKitResources,
  type ArchitectureKitResources,
} from './nocturneArchitectureKit';
import {
  AssetCacheManager,
  safeDisposeResource,
  type AssetCacheStats,
} from './engine/assetLifecycle';
import {
  buildNocturneTransitNetwork,
} from './nocturneTransitBuilder';
import type { MaglevTrainState, PrtPodState } from '../../lib/nocturneTransit';
import {
  applyDisplayVisualState,
  type BuiltWorldDisplayHandle,
} from './nocturneDisplayKit';
import type { WorldDisplayInteractionState } from '../../lib/worldDisplayController';

export interface MasterplanDistrictHandle {
  district: MasterplanDistrict;
  spec: MegabuildingSpec;
  root: THREE.Group;
  lod0Group: THREE.Group;
  lod1Group: THREE.Group;
  lod3Group: THREE.Group;
  interiorGroup: THREE.Group | null;
  currentLod: LodLevel;
}

export interface NocturneMasterplanRuntime {
  root: THREE.Group;
  streamer: NocturneWorldStreamer;
  districts: Record<MasterplanDistrictId, MasterplanDistrictHandle>;
  doorRigs: Map<string, SlidingDoorRig>;
  elevatorRigs: Map<string, ElevatorRig>;
  interactableMeshes: THREE.Mesh[];
  buildingSelectionMeshes: THREE.Mesh[];
  displayHandles: Map<string, BuiltWorldDisplayHandle>;
  setDisplayVisualState: (displayId: string, state: WorldDisplayInteractionState) => void;
  setBuildingHighlight: (districtId: MasterplanDistrictId | null, mode: 'none' | 'hover' | 'selected') => void;
  syncMechanicals: (doors: DoorState[], elevators: ElevatorState[], playerX: number, playerZ: number) => void;
  syncTransit: (trains: MaglevTrainState[], pods: PrtPodState[], timeSec: number) => void;
  updateStreaming: (params: {
    cameraX: number;
    cameraZ: number;
    cameraY?: number;
    velocityX: number;
    velocityZ: number;
    targetDistrictId?: MasterplanDistrictId | null;
    activeInteriorDistrictId?: MasterplanDistrictId | null;
    profileId: QualityProfileId;
  }) => StreamingSnapshot;
  animate: (
    timeSec: number,
    dt: number,
    opts: {
      ambientMotion: boolean;
      crowdDensity: 'off' | 'low' | 'medium' | 'high';
      drawDistance: 'near' | 'medium' | 'far';
      motionScale: number;
      cameraY?: number;
    },
  ) => void;
  getLifecycleStats: () => AssetCacheStats;
  refreshAfterContextRestore: () => void;
  dispose: () => void;
}

function trackGeo<T extends THREE.BufferGeometry>(list: THREE.BufferGeometry[], g: T): T {
  list.push(g);
  return g;
}

function addBox(
  parent: THREE.Object3D,
  unitBox: THREE.BufferGeometry,
  w: number,
  h: number,
  d: number,
  mat: THREE.Material,
  x: number,
  y: number,
  z: number,
  castShadow = true,
  receiveShadow = true,
): THREE.Mesh {
  const m = new THREE.Mesh(unitBox, mat);
  m.scale.set(w, h, d);
  m.position.set(x, y, z);
  m.castShadow = castShadow;
  m.receiveShadow = receiveShadow;
  parent.add(m);
  return m;
}

function makeRng(seed: number): () => number {
  let a = seed | 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function pickNeonMat(
  mats: NocturneMaterialLibrary,
  accent: 'violet' | 'cyan' | 'amber' | 'white',
): THREE.Material {
  if (accent === 'cyan') return mats.neonCyan;
  if (accent === 'amber') return mats.neonAmber;
  if (accent === 'white') return mats.lightPrimaryWhite;
  return mats.lightAccentViolet;
}

/** Multi-part reusable architectural street lamp (10 m tall) instanced along boulevards */
function buildInstancedStreetlights(
  parent: THREE.Object3D,
  geos: THREE.BufferGeometry[],
  mats: NocturneMaterialLibrary,
  positions: Array<{ x: number; z: number; yaw: number }>,
) {
  if (positions.length === 0) return;
  const poleGeo = trackGeo(geos, new THREE.CylinderGeometry(0.11, 0.18, 9.6, 8));
  const armGeo = trackGeo(geos, new THREE.BoxGeometry(2.2, 0.14, 0.18));
  const lampGeo = trackGeo(geos, new THREE.BoxGeometry(1.1, 0.12, 0.34));
  const buckets: Array<Array<(typeof positions)[number]>> = [[], [], [], []];
  positions.forEach((position) => {
    const quadrant = (position.x >= 0 ? 1 : 0) + (position.z >= 0 ? 2 : 0);
    buckets[quadrant].push(position);
  });

  const dummy = new THREE.Object3D();
  for (let quadrant = 0; quadrant < buckets.length; quadrant++) {
    const bucket = buckets[quadrant];
    if (bucket.length === 0) continue;
    const poles = new THREE.InstancedMesh(poleGeo, mats.gunmetal, bucket.length);
    const arms = new THREE.InstancedMesh(armGeo, mats.anodizedAluminium, bucket.length);
    const lamps = new THREE.InstancedMesh(lampGeo, mats.lightPrimaryWarm, bucket.length);
    poles.name = `boulevard-streetlight-poles-q${quadrant}`;
    arms.name = `boulevard-streetlight-arms-q${quadrant}`;
    lamps.name = `boulevard-streetlight-lamps-q${quadrant}`;

    bucket.forEach((p, idx) => {
      dummy.position.set(p.x, 4.8, p.z);
      dummy.rotation.set(0, p.yaw, 0);
      dummy.updateMatrix();
      poles.setMatrixAt(idx, dummy.matrix);

      dummy.position.set(p.x + Math.cos(p.yaw) * 0.9, 9.6, p.z - Math.sin(p.yaw) * 0.9);
      dummy.updateMatrix();
      arms.setMatrixAt(idx, dummy.matrix);

      dummy.position.set(p.x + Math.cos(p.yaw) * 1.4, 9.48, p.z - Math.sin(p.yaw) * 1.4);
      dummy.updateMatrix();
      lamps.setMatrixAt(idx, dummy.matrix);
    });

    poles.instanceMatrix.needsUpdate = true;
    arms.instanceMatrix.needsUpdate = true;
    lamps.instanceMatrix.needsUpdate = true;
    poles.computeBoundingSphere();
    arms.computeBoundingSphere();
    lamps.computeBoundingSphere();
    parent.add(poles, arms, lamps);
  }
}

/** Multi-part reusable instanced trees (12–18m tall) with ±15% scale & subtle hue tint */
interface InstancedTreeBatch {
  trunks: THREE.InstancedMesh;
  crownsLow: THREE.InstancedMesh;
  crownsTop: THREE.InstancedMesh;
  trees: Array<{ x: number; z: number; scale: number; tint: number }>;
  indexOffset: number;
  activeCount: number;
}

/** Four broad city quadrants let tree batches be frustum-culled independently. */
function buildInstancedTrees(
  parent: THREE.Object3D,
  geos: THREE.BufferGeometry[],
  mats: NocturneMaterialLibrary,
  trees: Array<{ x: number; z: number; scale: number; tint: number }>,
): InstancedTreeBatch[] {
  if (trees.length === 0) return [];
  // Geometry is shared across all four spatial batches; only instance buffers split.
  const trunkGeo = trackGeo(geos, new THREE.CylinderGeometry(0.32, 0.56, 6.2, 8));
  const crownLowGeo = trackGeo(geos, new THREE.DodecahedronGeometry(3.8, 0));
  const crownTopGeo = trackGeo(geos, new THREE.DodecahedronGeometry(2.7, 0));
  const quadrants: Array<typeof trees> = [[], [], [], []];
  const offsets = [0, 0, 0, 0];
  const quadrantCounts = [0, 0, 0, 0];

  // Deterministic spatial hashing interleaves locations in each quadrant. Prefix
  // instance counts then remain broadly distributed when a live quality tier changes.
  const buckets = new Map<number, typeof trees>([[0, []], [1, []], [2, []], [3, []]]);
  trees.forEach((tree) => {
    const quadrant = (tree.x >= 0 ? 1 : 0) + (tree.z >= 0 ? 2 : 0);
    buckets.get(quadrant)!.push(tree);
    quadrantCounts[quadrant] += 1;
  });
  const spatialHash = (tree: (typeof trees)[number]) => {
    const raw = Math.sin(tree.x * 12.9898 + tree.z * 78.233) * 43758.5453;
    return raw - Math.floor(raw);
  };
  let runningOffset = 0;
  for (let quadrant = 0; quadrant < 4; quadrant++) {
    offsets[quadrant] = runningOffset;
    runningOffset += quadrantCounts[quadrant];
    quadrants[quadrant] = buckets.get(quadrant)!.sort((a, b) => spatialHash(a) - spatialHash(b));
  }

  const dummy = new THREE.Object3D();
  const color = new THREE.Color();
  const result: InstancedTreeBatch[] = [];
  for (let quadrant = 0; quadrant < 4; quadrant++) {
    const batchTrees = quadrants[quadrant];
    if (batchTrees.length === 0) continue;
    const trunks = new THREE.InstancedMesh(trunkGeo, mats.treeBark, batchTrees.length);
    const crownsLow = new THREE.InstancedMesh(crownLowGeo, mats.foliageCanopy, batchTrees.length);
    const crownsTop = new THREE.InstancedMesh(crownTopGeo, mats.foliageCanopy, batchTrees.length);
    trunks.name = `boulevard-tree-trunks-q${quadrant}`;
    crownsLow.name = `boulevard-tree-crowns-low-q${quadrant}`;
    crownsTop.name = `boulevard-tree-crowns-top-q${quadrant}`;

    batchTrees.forEach((tree, idx) => {
      const globalIndex = offsets[quadrant] + idx;
      dummy.position.set(tree.x, 3.1 * tree.scale, tree.z);
      dummy.rotation.set(0, globalIndex * 1.1, 0);
      dummy.scale.setScalar(tree.scale);
      dummy.updateMatrix();
      trunks.setMatrixAt(idx, dummy.matrix);

      dummy.position.set(tree.x, 7.8 * tree.scale, tree.z);
      dummy.scale.set(tree.scale * 1.05, tree.scale * 0.85, tree.scale * 1.05);
      dummy.updateMatrix();
      crownsLow.setMatrixAt(idx, dummy.matrix);

      dummy.position.set(tree.x, 10.6 * tree.scale, tree.z);
      dummy.scale.setScalar(tree.scale * 0.9);
      dummy.updateMatrix();
      crownsTop.setMatrixAt(idx, dummy.matrix);

      color.setHex(tree.tint);
      crownsLow.setColorAt(idx, color);
      crownsTop.setColorAt(idx, color);
    });

    trunks.instanceMatrix.needsUpdate = true;
    crownsLow.instanceMatrix.needsUpdate = true;
    crownsTop.instanceMatrix.needsUpdate = true;
    if (crownsLow.instanceColor) crownsLow.instanceColor.needsUpdate = true;
    if (crownsTop.instanceColor) crownsTop.instanceColor.needsUpdate = true;
    trunks.computeBoundingSphere();
    crownsLow.computeBoundingSphere();
    crownsTop.computeBoundingSphere();
    parent.add(trunks, crownsLow, crownsTop);
    result.push({
      trunks,
      crownsLow,
      crownsTop,
      trees: batchTrees,
      indexOffset: offsets[quadrant],
      activeCount: batchTrees.length,
    });
  }
  return result;
}

/** Layer B — Extended Urban Sectors (r = 900m–1,720m) using sculpted tiered instanced towers */
function buildUrbanSectorsLayerB(
  geos: THREE.BufferGeometry[],
  mats: NocturneMaterialLibrary,
  rng: () => number,
  aoFootprints: Array<{ x: number; z: number; w: number; d: number; yaw: number }>,
): THREE.Group {
  const group = new THREE.Group();
  group.name = 'megacity-layer-b-urban-sectors';

  const blockSpecs: Array<{
    x: number;
    z: number;
    w: number;
    d: number;
    h: number;
    yaw: number;
    accentType: 0 | 1 | 2;
  }> = [];

  // Place structured radial city blocks around the 9 hero districts
  const ringRadii = [995, 1185, 1365, 1650];
  for (let rIdx = 0; rIdx < ringRadii.length; rIdx++) {
    const r = ringRadii[rIdx];
    const count = 24 + rIdx * 10;
    for (let i = 0; i < count; i++) {
      const ang = (i / count) * Math.PI * 2 + (rng() - 0.5) * 0.04;
      const jitterR = r + (rng() - 0.5) * 58;
      const x = Math.cos(ang) * jitterR;
      const z = Math.sin(ang) * jitterR;

      // Clear major north/south/east/west vista corridors
      if (Math.abs(x) < 62 || Math.abs(z) < 62) continue;
      // Clear hero district bounds with comfortable circulation margin
      let tooCloseToHero = false;
      for (const hd of MASTERPLAN_DISTRICTS) {
        const hc = getMasterplanCenterWorld(hd);
        if (Math.hypot(x - hc.x, z - hc.z) < Math.max(hd.widthM, hd.depthM) * 0.68 + 65) {
          tooCloseToHero = true;
          break;
        }
      }
      if (tooCloseToHero) continue;

      const baseH = rIdx === 0 ? 52 : rIdx === 1 ? 74 : rIdx === 2 ? 98 : 118;
      blockSpecs.push({
        x,
        z,
        w: 36 + rng() * 34,
        d: 36 + rng() * 34,
        h: baseH + rng() * 96,
        yaw: Math.floor(rng() * 4) * (Math.PI * 0.25) + (rng() - 0.5) * 0.08,
        accentType: (i % 3) as 0 | 1 | 2,
      });
    }
  }

  const n = blockSpecs.length;
  if (n === 0) return group;

  const podiumGeo = trackGeo(geos, new THREE.BoxGeometry(1, 1, 1));
  const shaftGeo = trackGeo(geos, new THREE.BoxGeometry(0.76, 1, 0.76));
  const crownGeo = trackGeo(geos, new THREE.BoxGeometry(0.54, 1, 0.54));
  const stripGeo = trackGeo(geos, new THREE.BoxGeometry(0.78, 1.4, 0.78));

  const podiums = new THREE.InstancedMesh(podiumGeo, mats.texturedConcrete, n);
  const shafts = new THREE.InstancedMesh(shaftGeo, mats.cityTowerFacade, n);
  const crowns = new THREE.InstancedMesh(crownGeo, mats.gunmetal, n);
  const stripsCyan = new THREE.InstancedMesh(stripGeo, mats.neonCyan, n);
  const stripsViolet = new THREE.InstancedMesh(stripGeo, mats.lightAccentViolet, n);
  const stripsAmber = new THREE.InstancedMesh(stripGeo, mats.neonAmber, n);

  const dummy = new THREE.Object3D();
  const zeroScale = new THREE.Matrix4().makeScale(0, 0, 0);
  const tmpTint = new THREE.Color();
  const towerTints = [0xfcf6e8, 0xf2e7d5, 0xe4ebf2, 0xf5e5d8, 0xe8eee6, 0xebe6f2];
  const podiumTints = [0xf8f2e4, 0xede3d2, 0xe6e8ed, 0xf0e4d8];

  blockSpecs.forEach((b, idx) => {
    const podiumH = 12 + (b.h * 0.08);
    // Grounded podium base
    dummy.position.set(b.x, podiumH * 0.5, b.z);
    dummy.rotation.set(0, b.yaw, 0);
    dummy.scale.set(b.w, podiumH, b.d);
    dummy.updateMatrix();
    podiums.setMatrixAt(idx, dummy.matrix);
    podiums.setColorAt(idx, tmpTint.setHex(podiumTints[idx % podiumTints.length]));

    // Illuminated curtain-wall mid-shaft
    dummy.position.set(b.x, podiumH + (b.h - podiumH) * 0.48, b.z);
    dummy.scale.set(b.w, (b.h - podiumH) * 0.96, b.d);
    dummy.updateMatrix();
    shafts.setMatrixAt(idx, dummy.matrix);
    shafts.setColorAt(idx, tmpTint.setHex(towerTints[(idx * 3 + b.accentType) % towerTints.length]));

    // Architectural mechanical setback crown
    const crownH = 10 + b.h * 0.12;
    dummy.position.set(b.x, b.h + crownH * 0.3, b.z);
    dummy.scale.set(b.w, crownH, b.d);
    dummy.updateMatrix();
    crowns.setMatrixAt(idx, dummy.matrix);

    // Selective roofline trim (split cleanly across 3 instanced mineral accent bands)
    dummy.position.set(b.x, b.h - 2, b.z);
    dummy.scale.set(b.w * 0.99, 1, b.d * 0.99);
    dummy.updateMatrix();
    stripsCyan.setMatrixAt(idx, b.accentType === 0 ? dummy.matrix : zeroScale);
    stripsViolet.setMatrixAt(idx, b.accentType === 1 ? dummy.matrix : zeroScale);
    stripsAmber.setMatrixAt(idx, b.accentType === 2 ? dummy.matrix : zeroScale);

    // Record footprint for shared baked contact-AO apron instancing
    aoFootprints.push({ x: b.x, z: b.z, w: b.w * 1.48, d: b.d * 1.48, yaw: b.yaw });
  });

  if (podiums.instanceColor) podiums.instanceColor.needsUpdate = true;
  if (shafts.instanceColor) shafts.instanceColor.needsUpdate = true;

  [podiums, shafts, crowns, stripsCyan, stripsViolet, stripsAmber].forEach((im) => {
    im.instanceMatrix.needsUpdate = true;
    im.computeBoundingSphere();
    group.add(im);
  });

  return group;
}

/** Layer C — 12 Monumental Arcology Megatowers ringing the city perimeter */
function buildArcologiesLayerC(
  geos: THREE.BufferGeometry[],
  mats: NocturneMaterialLibrary,
  aoFootprints: Array<{ x: number; z: number; w: number; d: number; yaw: number }>,
): { group: THREE.Group; beacons: THREE.Mesh[] } {
  const group = new THREE.Group();
  group.name = 'megacity-layer-c-arcologies';
  const beacons: THREE.Mesh[] = [];

  for (let i = 0; i < OUTER_ARCOLOGIES.length; i++) {
    const a = OUTER_ARCOLOGIES[i];
    const x = Math.cos(a.angleRad) * a.radiusM;
    const z = Math.sin(a.angleRad) * a.radiusM;
    const accentMat = pickNeonMat(mats, a.accent);
    aoFootprints.push({
      x,
      z,
      w: a.baseRadiusM * 3.1,
      d: a.baseRadiusM * 3.1,
      yaw: -a.angleRad,
    });

    const ag = new THREE.Group();
    ag.position.set(x, 0, z);
    ag.rotation.y = -a.angleRad;

    // Monumental flared plinth buttress base
    const base = new THREE.Mesh(
      trackGeo(geos, new THREE.CylinderGeometry(a.baseRadiusM * 0.78, a.baseRadiusM * 1.18, 42, 8)),
      mats.basalt,
    );
    base.position.y = 21;
    ag.add(base);

    // Towering illuminated faceted arcology shaft
    const shaftH = a.heightM - 68;
    const shaft = new THREE.Mesh(
      trackGeo(geos, new THREE.CylinderGeometry(a.baseRadiusM * 0.42, a.baseRadiusM * 0.76, shaftH, 8)),
      mats.arcologyCladding,
    );
    shaft.position.y = 42 + shaftH * 0.5;
    ag.add(shaft);

    // Structural exoskeleton crown & luminous halo ring
    const crown = new THREE.Mesh(
      trackGeo(geos, new THREE.CylinderGeometry(a.baseRadiusM * 0.12, a.baseRadiusM * 0.46, 36, 8)),
      mats.titanium,
    );
    crown.position.y = a.heightM - 18;
    ag.add(crown);

    const halo = new THREE.Mesh(
      trackGeo(geos, new THREE.TorusGeometry(a.baseRadiusM * 0.58, 1.8, 8, 24)),
      accentMat,
    );
    halo.rotation.x = Math.PI / 2;
    halo.position.y = a.heightM - 48;
    ag.add(halo);

    // Vertical beacon needle
    const beacon = new THREE.Mesh(
      trackGeo(geos, new THREE.CylinderGeometry(0.9, 1.8, 48, 8)),
      accentMat,
    );
    beacon.position.y = a.heightM + 20;
    ag.add(beacon);
    beacons.push(beacon);

    // Sculptural cantilevered sky-wing
    const wing = new THREE.Mesh(
      trackGeo(geos, new THREE.BoxGeometry(a.baseRadiusM * 2.1, 14, a.baseRadiusM * 0.44)),
      mats.satinAluminium,
    );
    wing.position.set(0, a.heightM * 0.52, 0);
    ag.add(wing);

    group.add(ag);
  }

  return { group, beacons };
}

/** Layer D — Distant Planetary Horizon Monoliths & Sculpted Ridges (r = 2,500–3,250m) */
function buildHorizonLayerD(
  geos: THREE.BufferGeometry[],
  mats: NocturneMaterialLibrary,
  rng: () => number,
): THREE.Group {
  const group = new THREE.Group();
  group.name = 'megacity-layer-d-horizon';

  // Sculpted natural basin ridges encircling the 6 km megacity
  const ridgeGeo = trackGeo(geos, new THREE.DodecahedronGeometry(1, 0));
  const ridgeCount = 56;
  const ridges = new THREE.InstancedMesh(ridgeGeo, mats.horizonRidge, ridgeCount);
  const dummy = new THREE.Object3D();
  for (let i = 0; i < ridgeCount; i++) {
    const a = (i / ridgeCount) * Math.PI * 2;
    const dist = 2850 + rng() * 380;
    const sx = 240 + rng() * 190;
    const sy = 120 + rng() * 185;
    const sz = 180 + rng() * 140;
    dummy.position.set(Math.cos(a) * dist, sy * 0.22, Math.sin(a) * dist);
    dummy.rotation.set(0, a + rng() * 0.7, 0);
    dummy.scale.set(sx, sy, sz);
    dummy.updateMatrix();
    ridges.setMatrixAt(i, dummy.matrix);
  }
  ridges.instanceMatrix.needsUpdate = true;
  ridges.computeBoundingSphere();
  group.add(ridges);

  // Distant colossal skyline silhouettes dissolving into atmospheric fog
  const monoGeo = trackGeo(geos, new THREE.BoxGeometry(1, 1, 1));
  const monoCount = 46;
  const monoliths = new THREE.InstancedMesh(monoGeo, mats.distantMonolith, monoCount);
  const monoTint = new THREE.Color();
  const monoPalette = [0xf5f8fc, 0xe8edf5, 0xf2eee8, 0xe2eaf2];
  for (let i = 0; i < monoCount; i++) {
    const a = (i / monoCount) * Math.PI * 2 + (rng() - 0.5) * 0.08;
    const dist = 2480 + rng() * 290;
    const w = 62 + rng() * 56;
    const d = 58 + rng() * 52;
    const h = 155 + rng() * 210;
    dummy.position.set(Math.cos(a) * dist, h * 0.5, Math.sin(a) * dist);
    dummy.rotation.set(0, a, 0);
    dummy.scale.set(w, h, d);
    dummy.updateMatrix();
    monoliths.setMatrixAt(i, dummy.matrix);
    monoliths.setColorAt(i, monoTint.setHex(monoPalette[i % monoPalette.length]));
  }
  monoliths.instanceMatrix.needsUpdate = true;
  if (monoliths.instanceColor) monoliths.instanceColor.needsUpdate = true;
  monoliths.computeBoundingSphere();
  group.add(monoliths);

  return group;
}

interface TransitPodHandle {
  obj: THREE.Group;
  radiusM: number;
  elevationY: number;
  angle: number;
  speedRadPerSec: number;
  direction: 1 | -1;
}

interface AerialShuttleHandle {
  obj: THREE.Group;
  radiusM: number;
  elevationY: number;
  angle: number;
  speedRadPerSec: number;
  bobPhase: number;
}

/** Concentric elevated mag-lev transit tracks with moving illuminated trains & structural piers */
function buildElevatedTransitSystem(
  geos: THREE.BufferGeometry[],
  mats: NocturneMaterialLibrary,
): { group: THREE.Group; pods: TransitPodHandle[]; shuttles: AerialShuttleHandle[] } {
  const group = new THREE.Group();
  group.name = 'megacity-elevated-transit';
  const pods: TransitPodHandle[] = [];
  const shuttles: AerialShuttleHandle[] = [];

  for (const ring of ELEVATED_TRANSIT_RINGS) {
    const accentMat = pickNeonMat(mats, ring.accent);
    // Main elevated viaduct deck ring
    const deck = new THREE.Mesh(
      trackGeo(geos, new THREE.TorusGeometry(ring.radiusM, ring.widthM * 0.34, 6, 96)),
      mats.texturedConcrete,
    );
    deck.rotation.x = Math.PI / 2;
    deck.position.y = ring.elevationY;
    deck.scale.set(1, 1, 0.42);
    group.add(deck);

    // Continuous luminous guide rail along inner rim
    const rail = new THREE.Mesh(
      trackGeo(geos, new THREE.TorusGeometry(ring.radiusM - 1.2, 0.45, 6, 96)),
      accentMat,
    );
    rail.rotation.x = Math.PI / 2;
    rail.position.y = ring.elevationY + 2.2;
    group.add(rail);

    // Instanced structural concrete piers down to ground datum Y = 0
    const pierCount = Math.round(ring.radiusM / 55);
    const pierGeo = trackGeo(geos, new THREE.CylinderGeometry(1.8, 2.6, ring.elevationY, 8));
    const piers = new THREE.InstancedMesh(pierGeo, mats.texturedConcrete, pierCount);
    const dummy = new THREE.Object3D();
    for (let i = 0; i < pierCount; i++) {
      const a = (i / pierCount) * Math.PI * 2;
      dummy.position.set(Math.cos(a) * ring.radiusM, ring.elevationY * 0.5, Math.sin(a) * ring.radiusM);
      dummy.rotation.set(0, 0, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      piers.setMatrixAt(i, dummy.matrix);
    }
    piers.instanceMatrix.needsUpdate = true;
    piers.computeBoundingSphere();
    group.add(piers);

    // Animated sleek mag-lev transit pods gliding continuously around the ring
    const podGeo = trackGeo(geos, new THREE.BoxGeometry(5.2, 4.2, 26));
    const podGlowGeo = trackGeo(geos, new THREE.BoxGeometry(5.5, 0.7, 24));
    for (let p = 0; p < ring.podCount; p++) {
      const pod = new THREE.Group();
      const body = new THREE.Mesh(podGeo, mats.transitPodBody);
      const stripe = new THREE.Mesh(podGlowGeo, accentMat);
      stripe.position.y = 0.6;
      pod.add(body, stripe);
      group.add(pod);
      pods.push({
        obj: pod,
        radiusM: ring.radiusM,
        elevationY: ring.elevationY + 4.0,
        angle: (p / ring.podCount) * Math.PI * 2,
        speedRadPerSec: ring.speedRadPerSec,
        direction: ring.direction,
      });
    }
  }

  // Subtle high-altitude aerial shuttles moving calmly between arcologies
  const shuttleGeo = trackGeo(geos, new THREE.BoxGeometry(2.8, 1.4, 9.5));
  const beaconGeo = trackGeo(geos, new THREE.BoxGeometry(3.2, 0.5, 3.2));
  for (let s = 0; s < 14; s++) {
    const g = new THREE.Group();
    const hull = new THREE.Mesh(shuttleGeo, mats.gunmetal);
    const nav = new THREE.Mesh(
      beaconGeo,
      s % 3 === 0 ? mats.neonCyan : s % 3 === 1 ? mats.lightAccentViolet : mats.neonAmber,
    );
    nav.position.y = -0.3;
    g.add(hull, nav);
    group.add(g);
    shuttles.push({
      obj: g,
      radiusM: 640 + (s % 5) * 280,
      elevationY: 138 + (s % 4) * 28,
      angle: (s / 14) * Math.PI * 2,
      speedRadPerSec: (0.018 + (s % 3) * 0.009) * (s % 2 === 0 ? 1 : -1),
      bobPhase: s * 0.9,
    });
  }

  return { group, pods, shuttles };
}

interface PedestrianAgent {
  cx: number;
  cz: number;
  radius: number;
  angle: number;
  speed: number;
  heightScale: number;
  dir: 1 | -1;
}

interface AmbientCrowdBatch {
  mesh: THREE.InstancedMesh;
  headMesh: THREE.InstancedMesh;
  agents: PedestrianAgent[];
  lastUpdateSec: number;
  lastVisibleAgents: number;
  lastMotionActive: boolean;
}

/** Subtle deterministic pedestrians grouped per district for independent frustum culling. */
function buildAmbientCrowd(
  geos: THREE.BufferGeometry[],
  mats: NocturneMaterialLibrary,
  rng: () => number,
): AmbientCrowdBatch[] {
  const bodyGeo = trackGeo(geos, new THREE.CylinderGeometry(0.14, 0.2, 1.42, 12));
  const headGeo = trackGeo(geos, new THREE.SphereGeometry(0.115, 12, 10));

  return MASTERPLAN_DISTRICTS.map((district) => {
    const center = getMasterplanCenterWorld(district);
    const count =
      district.id === 'central-nexus' ? 14 : district.id === 'the-academy' ? 12 : 8;
    const minRadius = district.id === 'central-nexus' ? 42 : 34;
    const maxRadius = district.id === 'central-nexus' ? 62 : 58;
    const agents: PedestrianAgent[] = [];

    for (let i = 0; i < count; i++) {
      agents.push({
        cx: center.x,
        cz: center.z,
        radius: minRadius + rng() * (maxRadius - minRadius),
        angle: rng() * Math.PI * 2,
        speed: 0.018 + rng() * 0.022,
        heightScale: 0.9 + rng() * 0.16,
        dir: rng() > 0.5 ? 1 : -1,
      });
    }

    // The two instanced meshes share geometry/materials. Their conservative
    // district-local bounds are static because each pedestrian stays on a fixed
    // circle around this district center; no 18 bounds recomputations per frame.
    const bounds = new THREE.Sphere(
      new THREE.Vector3(center.x, 0.95, center.z),
      maxRadius + 3.0,
    );
    const mesh = new THREE.InstancedMesh(bodyGeo, mats.ambientCitizen, agents.length);
    const headMesh = new THREE.InstancedMesh(headGeo, mats.titanium, agents.length);
    mesh.boundingSphere = bounds.clone();
    headMesh.boundingSphere = bounds.clone();
    return {
      mesh,
      headMesh,
      agents,
      lastUpdateSec: Number.NEGATIVE_INFINITY,
      lastVisibleAgents: -1,
      lastMotionActive: false,
    };
  });
}

interface ParkAmbientHandles {
  rippleSouth: THREE.Mesh;
  rippleNorth: THREE.Mesh;
  breezeCrowns: Array<{ mesh: THREE.Mesh; baseX: number; baseZ: number; phase: number }>;
  lanternMat: THREE.MeshToonMaterial;
}

/** Build landscaped civic arrival plaza (paving, reflecting pools, instanced planters, trees & benches) outside a building entrance */
function buildCivicEntrancePlaza(
  spec: MegabuildingSpec,
  mats: NocturneMaterialLibrary,
  geos: THREE.BufferGeometry[],
  disposables: Array<{ dispose: () => void }>,
  sharedKit: ArchitectureKitResources,
  plazaBatcher: InteriorInstanceBatcher,
): {
  group: THREE.Group;
  ripple: THREE.Mesh | null;
  parkAmbient: ParkAmbientHandles | null;
  interactableMeshes: THREE.Mesh[];
} {
  const g = new THREE.Group();
  g.position.set(spec.worldCenterX, 0, spec.worldCenterZ);
  const hw = spec.widthM * 0.5;
  const hd = spec.depthM * 0.5;
  const unitBox = sharedKit.geos.box;
  const unitCyl = sharedKit.geos.cyl;
  const unitDodec = sharedKit.geos.bollDodec;
  let ripple: THREE.Mesh | null = null;

  // Compute plaza origin and yaw so repeated props can be instanced globally across all 9 plazas
  const pg = new THREE.Group();
  let offX = 0;
  let offZ = 0;
  let rotY = 0;
  if (spec.entranceSide === 'north') {
    offZ = -hd;
    rotY = Math.PI;
  } else if (spec.entranceSide === 'south') {
    offZ = hd;
    rotY = 0;
  } else if (spec.entranceSide === 'east') {
    offX = hw;
    rotY = Math.PI * 0.5;
  } else {
    offX = -hw;
    rotY = -Math.PI * 0.5;
  }
  pg.position.set(offX, 0, offZ);
  pg.rotation.y = rotY;
  const parentOpts = {
    parentX: spec.worldCenterX + offX,
    parentY: 0,
    parentZ: spec.worldCenterZ + offZ,
    parentRotY: rotY,
  };

  // Grand stone paving apron extending from portal doors (derived from CIVIC_PLAZA_LAYOUT)
  const { apron, promenade, pavingJointZ, lawnStrips, pools, planters, benches } = CIVIC_PLAZA_LAYOUT;
  const leftPool = pools.find((pool) => pool.plazaX < 0);
  const rightPool = pools.find((pool) => pool.plazaX > 0);
  const leftRippleY = leftPool ? getCivicPlazaWaterSurfaceY(leftPool) : 0.195;
  const rightRippleY = rightPool ? getCivicPlazaWaterSurfaceY(rightPool) : leftRippleY;
  addBox(pg, unitBox, spec.widthM + apron.extraWidthM, apron.heightM, apron.depthM, mats.sidewalkStone, 0, apron.centerY, apron.centerZ, false, true);
  // Wide central ceremonial limestone promenade leading straight into doors
  addBox(pg, unitBox, promenade.w, promenade.h, promenade.d, mats.limestone, 0, promenade.centerY, promenade.centerZ, false, true);
  // Subtle recessed architectural paving joints along central promenade (instanced globally)
  for (const pz of pavingJointZ) {
    plazaBatcher.addBox(unitBox, mats.basalt, promenade.w, 0.06, 0.24, 0, 0.22, pz, {
      ...parentOpts,
      castShadow: false,
      receiveShadow: true,
    });
  }

  // Twin flanking architectural reflecting pools + granite curbing + landscaped lawn strips
  for (const pool of pools) {
    addBox(pg, unitBox, pool.curbW, pool.curbH, pool.curbD, mats.basalt, pool.plazaX, pool.curbCenterY, pool.plazaZ, true, true);
    addBox(pg, unitBox, pool.waterW, pool.waterH, pool.waterD, mats.waterSurface, pool.plazaX, pool.waterCenterY, pool.plazaZ, false, true);
  }
  for (const lawn of lawnStrips) {
    addBox(pg, unitBox, lawn.w, lawn.h, lawn.d, mats.parkTurf, lawn.plazaX, lawn.centerY, lawn.plazaZ, false, true);
  }

  // Granite planter boxes with multi-tiered broadleaf trees along plaza edges (instanced globally)
  for (const planter of planters) {
    const sgn = planter.plazaX < 0 ? -1 : 1;
    plazaBatcher.addBox(unitBox, mats.travertine, planter.w, planter.h, planter.d, planter.plazaX, planter.h * 0.5, planter.plazaZ, {
      ...parentOpts,
      castShadow: true,
      receiveShadow: true,
    });
    plazaBatcher.addBox(unitCyl, mats.treeBark, 0.56, 4.6, 0.56, planter.plazaX, 2.7, planter.plazaZ, {
      ...parentOpts,
      castShadow: true,
      receiveShadow: true,
    });
    plazaBatcher.addBox(unitDodec, mats.foliageCanopy, 6.44, 4.03, 6.44, planter.plazaX, 5.4, planter.plazaZ, {
      ...parentOpts,
      castShadow: false,
      receiveShadow: true,
    });
    plazaBatcher.addBox(unitDodec, mats.foliageCanopy, 4.0, 3.2, 4.0, planter.plazaX + sgn * 0.4, 7.1, planter.plazaZ - 0.3, {
      ...parentOpts,
      castShadow: false,
      receiveShadow: true,
    });
  }

  // Timber exterior plaza benches flanking the promenade (instanced globally)
  for (const bench of benches) {
    plazaBatcher.addBox(unitBox, mats.warmTimber, bench.w, bench.h, bench.d, bench.plazaX, bench.h * 0.5, bench.plazaZ, {
      ...parentOpts,
      castShadow: true,
      receiveShadow: true,
    });
  }

  // Subtle concentric water ripple ring on the left reflecting pool
  let parkAmbient: ParkAmbientHandles | null = null;
  const plazaInteractables: THREE.Mesh[] = [];
  if (spec.districtId === 'central-nexus' || spec.districtId === 'the-academy' || spec.districtId === 'observatory') {
    ripple = new THREE.Mesh(trackGeo(geos, new THREE.RingGeometry(0.9, 1.15, 24)), mats.fountainRipple);
    ripple.rotation.x = -Math.PI / 2;
    ripple.position.set(-18, leftRippleY, 25);
    pg.add(ripple);
  }

  // Draftwork Park — reuses existing Commons Garden Courtyard & Gathering Plaza assets
  if (spec.districtId === 'commons') {
    const rippleGeo = trackGeo(geos, new THREE.RingGeometry(0.9, 1.15, 24));
    const rippleSouth = new THREE.Mesh(rippleGeo, mats.fountainRipple);
    rippleSouth.rotation.x = -Math.PI / 2;
    rippleSouth.position.set(-18, leftRippleY, 25);
    pg.add(rippleSouth);
    const rippleNorth = new THREE.Mesh(rippleGeo, mats.fountainRipple);
    rippleNorth.rotation.x = -Math.PI / 2;
    rippleNorth.position.set(18, rightRippleY, 25);
    pg.add(rippleNorth);

    // Additional poolside overlook & lawn grove benches (warm timber + dark bronze legs)
    for (const b of DRAFTWORK_PARK_BENCHES) {
      const seatY = b.baseY + b.h - 0.06;
      plazaBatcher.addBox(unitBox, mats.warmTimber, b.w, 0.1, b.d, b.plazaX, seatY, b.plazaZ, {
        ...parentOpts,
        castShadow: true,
        receiveShadow: true,
      });
      const alongX = b.w > b.d;
      const legOffset = (alongX ? b.w : b.d) * 0.36;
      for (const sgn of [-1, 1]) {
        plazaBatcher.addBox(
          unitBox,
          mats.bronze,
          alongX ? 0.16 : b.w * 0.82,
          b.h - 0.1,
          alongX ? b.d * 0.82 : 0.16,
          b.plazaX + (alongX ? sgn * legOffset : 0),
          b.baseY + (b.h - 0.1) * 0.5,
          b.plazaZ + (alongX ? 0 : sgn * legOffset),
          { ...parentOpts, castShadow: false, receiveShadow: true },
        );
      }
      // Low timber backrest for relaxed poolside/grove seating
      plazaBatcher.addBox(
        unitBox,
        mats.warmTimber,
        alongX ? b.w : 0.09,
        0.34,
        alongX ? 0.09 : b.d,
        b.plazaX + (alongX ? 0 : b.plazaX > 0 ? 0.38 : -0.38),
        b.baseY + b.h + 0.11,
        b.plazaZ + (alongX ? (b.plazaZ > 25 ? 0.36 : -0.36) : 0),
        { ...parentOpts, castShadow: false, receiveShadow: true },
      );
    }

    // Two quiet shaded timber garden/picnic tables on the North & South lawns
    for (const t of DRAFTWORK_PARK_TABLES) {
      plazaBatcher.addBox(unitBox, mats.warmTimber, t.w - 0.7, 0.09, t.d - 0.2, t.plazaX, t.baseY + t.h - 0.045, t.plazaZ, {
        ...parentOpts,
        castShadow: true,
        receiveShadow: true,
      });
      for (const dz of [-0.95, 0.95]) {
        plazaBatcher.addBox(unitCyl, mats.bronze, 0.16, t.h - 0.09, 0.16, t.plazaX, t.baseY + (t.h - 0.09) * 0.5, t.plazaZ + dz, {
          ...parentOpts,
          castShadow: false,
          receiveShadow: true,
        });
      }
      // Attached timber side benches
      for (const sx of [-0.92, 0.92]) {
        plazaBatcher.addBox(unitBox, mats.warmTimber, 0.44, 0.08, t.d - 0.4, t.plazaX + sx, t.baseY + 0.46, t.plazaZ, {
          ...parentOpts,
          castShadow: true,
          receiveShadow: true,
        });
      }
    }

    // Four ornamental garden planters with gently swaying upper canopies (shared bollDodec)
    const breezeCrowns: ParkAmbientHandles['breezeCrowns'] = [];
    DRAFTWORK_PARK_PLANTERS.forEach((p, idx) => {
      const s = p.treeScale ?? 0.65;
      plazaBatcher.addBox(unitBox, mats.travertine, p.w, p.h, p.d, p.plazaX, p.baseY + p.h * 0.5, p.plazaZ, {
        ...parentOpts,
        castShadow: true,
        receiveShadow: true,
      });
      plazaBatcher.addBox(unitCyl, mats.treeBark, 0.42 * s, 3.6 * s, 0.42 * s, p.plazaX, p.baseY + p.h + 1.8 * s, p.plazaZ, {
        ...parentOpts,
        castShadow: true,
        receiveShadow: true,
      });
      plazaBatcher.addBox(unitDodec, mats.foliageCanopy, 4.4 * s, 2.9 * s, 4.4 * s, p.plazaX, p.baseY + p.h + 3.6 * s, p.plazaZ, {
        ...parentOpts,
        castShadow: false,
        receiveShadow: true,
      });
      const crown = new THREE.Mesh(unitDodec, mats.foliageCanopy);
      crown.scale.set(2.9 * s, 2.4 * s, 2.9 * s);
      crown.position.set(p.plazaX, p.baseY + p.h + 4.9 * s, p.plazaZ);
      crown.receiveShadow = true;
      pg.add(crown);
      breezeCrowns.push({ mesh: crown, baseX: p.plazaX, baseZ: p.plazaZ, phase: idx * 1.45 });
    });

    // Six warm garden lantern bollards reusing the shared time-of-day lantern material
    for (const l of DRAFTWORK_PARK_LANTERNS) {
      plazaBatcher.addBox(unitCyl, mats.bronze, 0.16, l.h - 0.24, 0.16, l.plazaX, l.baseY + (l.h - 0.24) * 0.5, l.plazaZ, {
        ...parentOpts,
        castShadow: false,
        receiveShadow: true,
      });
      const cap = new THREE.Mesh(unitDodec, mats.lightPrimaryWarm);
      cap.scale.set(0.24, 0.28, 0.24);
      cap.position.set(l.plazaX, l.baseY + l.h - 0.06, l.plazaZ);
      pg.add(cap);
    }

    // Illustrated vellum Park Wayfinding Signpost reusing makeSignageTexture
    const wf = DRAFTWORK_PARK_WAYFINDER;
    plazaBatcher.addBox(unitBox, mats.bronze, wf.w, 0.1, wf.d, wf.plazaX, wf.baseY + 0.05, wf.plazaZ, {
      ...parentOpts,
      castShadow: false,
      receiveShadow: true,
    });
    plazaBatcher.addBox(unitBox, mats.warmTimber, wf.w - 0.14, wf.h - 0.12, 0.18, wf.plazaX, wf.baseY + 0.1 + (wf.h - 0.12) * 0.5, wf.plazaZ, {
      ...parentOpts,
      castShadow: true,
      receiveShadow: true,
    });
    const parkSignTex = makeSignageTexture(
      'DRAFTWORK PARK',
      '← Cafeteria & Hall  ·  Pools  ·  City Atlas →',
      DISTRICT_ART_DIRECTION.commons.accentHexLight,
    );
    const parkSignMat = new THREE.MeshBasicMaterial({ map: parkSignTex });
    disposables.push(parkSignTex, parkSignMat);
    for (const dir of [1, -1]) {
      const plaque = new THREE.Mesh(sharedKit.geos.plane, parkSignMat);
      plaque.scale.set(wf.w - 0.04, 0.42, 1);
      plaque.position.set(wf.plazaX, wf.baseY + wf.h - 0.36, wf.plazaZ + dir * 0.11);
      plaque.rotation.y = dir > 0 ? 0 : Math.PI;
      pg.add(plaque);
    }

    // Invisible lightweight raycast hit boxes for Draftwork Park social & travel interactables
    const parkHitMat = new THREE.MeshBasicMaterial({ visible: false });
    disposables.push(parkHitMat);
    for (const pint of DRAFTWORK_PARK_INTERACTABLES) {
      const hit = new THREE.Mesh(unitBox, parkHitMat);
      hit.scale.set(2.4, 2.2, 2.4);
      hit.position.set(pint.plazaX, pint.localY, pint.plazaZ);
      hit.userData = {
        interactableId: pint.id,
        kind: 'social',
        label: pint.label,
        subtitle: pint.subtitle,
        actionLabel: pint.actionLabel,
        districtId: 'commons',
      };
      pg.add(hit);
      plazaInteractables.push(hit);
    }

    parkAmbient = { rippleSouth, rippleNorth, breezeCrowns, lanternMat: mats.lightPrimaryWarm };
  }

  g.add(pg);
  return { group: g, ripple, parkAmbient, interactableMeshes: plazaInteractables };
}

/** Build one real megabuilding exterior shell + civic plaza (interior is constructed lazily on demand) */
function buildMasterplanDistrictShell(
  d: MasterplanDistrict,
  mats: NocturneMaterialLibrary,
  geos: THREE.BufferGeometry[],
  disposables: Array<{ dispose: () => void }>,
  sharedKit: ArchitectureKitResources,
  plazaBatcher: InteriorInstanceBatcher,
): {
  handle: MasterplanDistrictHandle;
  shell: BuiltMegabuildingShell;
  ripple: THREE.Mesh | null;
  parkAmbient: ParkAmbientHandles | null;
  plazaInteractables: THREE.Mesh[];
  plazaGroup: THREE.Group;
} {
  const spec = MEGABUILDING_SPECS.find((s) => s.districtId === d.id)!;
  const shell = buildEnclosedMegabuildingShell(spec, mats, geos, disposables, sharedKit);
  const plaza = buildCivicEntrancePlaza(spec, mats, geos, disposables, sharedKit, plazaBatcher);

  return {
    handle: {
      district: d,
      spec,
      root: shell.root,
      lod0Group: shell.lod0Group,
      lod1Group: shell.lod1Group,
      lod3Group: shell.lod3Group,
      interiorGroup: null,
      currentLod: 'LOD3',
    },
    shell,
    ripple: plaza.ripple,
    parkAmbient: plaza.parkAmbient,
    plazaInteractables: plaza.interactableMeshes,
    plazaGroup: plaza.group,
  };
}

export interface BuildNocturneMasterplanOptions {
  initialProfileId?: QualityProfileId;
  skipInitialInterior?: boolean;
}

export function buildNocturneMasterplan(
  mats: NocturneMaterialLibrary,
  options?: BuildNocturneMasterplanOptions,
): NocturneMasterplanRuntime {
  const initProfileId: QualityProfileId = options?.initialProfileId ?? 'balanced';
  const initialProfile = QUALITY_PROFILES[initProfileId];
  const root = new THREE.Group();
  root.name = 'nocturne-megacity-6000x6000';
  const geos: THREE.BufferGeometry[] = [];
  const extraDisposables: Array<{ dispose: () => void }> = [];
  const sharedKit = createArchitectureKitResources(mats);
  const unitBox = sharedKit.geos.box;
  const plazaBatcher = new InteriorInstanceBatcher();
  const streamer = new NocturneWorldStreamer();
  const fountains: Array<{ ripple: THREE.Mesh; phase: number }> = [];
  let parkAmbientRuntime: ParkAmbientHandles | null = null;
  const doorRigs = new Map<string, SlidingDoorRig>();
  const elevatorRigs = new Map<string, ElevatorRig>();
  const interactableMeshes: THREE.Mesh[] = [];
  const displayHandles = new Map<string, BuiltWorldDisplayHandle>();
  const buildingSelectionMeshes: THREE.Mesh[] = [];
  const buildingHighlightFrames = new Map<
    MasterplanDistrictId,
    { group: THREE.Group; mat: THREE.MeshBasicMaterial; beaconMat: THREE.MeshBasicMaterial }
  >();
  const activeInteriors = new Map<MasterplanDistrictId, BuiltMegabuildingInterior>();
  const retainedInteriorIds = new Set<MasterplanDistrictId>();
  const rng = makeRng(90210);

  // Continuous 6,000 × 6,000 m terrain datum with generous skirt so horizon never shows an edge
  const ground = new THREE.Mesh(
    trackGeo(geos, new THREE.PlaneGeometry(WORLD_ENVELOPE.lengthM + 2600, WORLD_ENVELOPE.widthM + 2600, 1, 1)),
    mats.terrainGround,
  );
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = -0.85;
  ground.receiveShadow = true;
  root.add(ground);

  // Outer megacity structural layers (Layers B, C, D) + shared baked contact-AO footprints
  const aoFootprints: Array<{ x: number; z: number; w: number; d: number; yaw: number }> = [];
  const layerB = buildUrbanSectorsLayerB(geos, mats, rng, aoFootprints);
  const layerC = buildArcologiesLayerC(geos, mats, aoFootprints);
  const layerD = buildHorizonLayerD(geos, mats, rng);
  root.add(layerB, layerC.group, layerD);

  // Elevated mag-lev transit rings + moving trains + aerial shuttles
  const transit = buildElevatedTransitSystem(geos, mats);
  root.add(transit.group);
  const physicalTransit = buildNocturneTransitNetwork(mats);
  root.add(physicalTransit.root);

  // Ambient pedestrians are district-local instance batches so off-screen
  // plazas can be frustum-culled without disabling culling for all crowd geometry.
  const crowd = buildAmbientCrowd(geos, mats, rng);
  for (const batch of crowd) root.add(batch.mesh, batch.headMesh);

  // Interconnected road, boulevard (30m), avenue (18m), and architectural bridge (20m) network
  const roadSegments = getMasterplanRoadSegments();
  const streetLights: Array<{ x: number; z: number; yaw: number }> = [];
  const treeSpecs: Array<{ x: number; z: number; scale: number; tint: number }> = [];
  // Harmonious sunlit storybook greens (multiplied over mats.foliageCanopy)
  const foliageTints = [0xc2e6bc, 0xcce8b0, 0xb2dbb9, 0xd4ebb8];

  // Radial outer arterial boulevards starting OUTSIDE core districts (never slicing across Central Nexus)
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2;
    const innerStart = 320;
    const armLen = 1900;
    const mx = Math.cos(a) * (innerStart + armLen * 0.5);
    const mz = Math.sin(a) * (innerStart + armLen * 0.5);
    const arm = new THREE.Group();
    arm.position.set(mx, 0, mz);
    arm.rotation.y = Math.atan2(Math.cos(a), Math.sin(a));
    addBox(arm, unitBox, 26, 0.96, armLen, mats.roadAsphalt, 0, -0.46, 0, false, true);
    // Unified warm ivory-gold median stripe matching inner district boulevards
    addBox(arm, unitBox, 0.52, 0.08, armLen - 40, mats.lightFunctionalPath, 0, 0.08, 0, false, false);
    root.add(arm);
  }

  // Inter-district boulevards CLIPPED cleanly outside both endpoints' building/plaza setbacks
  const setbackByDistrict = new Map<MasterplanDistrictId, number>();
  for (const bSpec of MEGABUILDING_SPECS) {
    setbackByDistrict.set(bSpec.districtId, Math.max(bSpec.widthM, bSpec.depthM) * 0.5 + 32);
  }

  for (const seg of roadSegments) {
    const fullDx = seg.end.x - seg.start.x;
    const fullDz = seg.end.z - seg.start.z;
    const fullLen = Math.hypot(fullDx, fullDz);
    if (fullLen < 1) continue;
    const ux = fullDx / fullLen;
    const uz = fullDz / fullLen;
    const trimStart = setbackByDistrict.get(seg.from) ?? 72;
    const trimEnd = setbackByDistrict.get(seg.to) ?? 72;
    const length = fullLen - trimStart - trimEnd;
    if (length < 24) continue;

    const sx = seg.start.x + ux * trimStart;
    const sz = seg.start.z + uz * trimStart;
    const ex = seg.end.x - ux * trimEnd;
    const ez = seg.end.z - uz * trimEnd;
    const angle = Math.atan2(fullDx, fullDz);
    const mx = (sx + ex) * 0.5;
    const mz = (sz + ez) * 0.5;

    const isBridge = seg.kind === 'bridge';
    const roadGroup = new THREE.Group();
    roadGroup.position.set(mx, isBridge ? 6.0 : 0, mz);
    roadGroup.rotation.y = angle;

    const deck = addBox(
      roadGroup,
      unitBox,
      seg.widthM,
      isBridge ? 1.8 : 0.96,
      length,
      mats.roadAsphalt,
      0,
      isBridge ? 0 : -0.46,
      0,
      false,
      true,
    );
    deck.receiveShadow = true;

    for (const side of [-1, 1]) {
      addBox(
        roadGroup,
        unitBox,
        4.2,
        isBridge ? 0.42 : 1.12,
        length,
        mats.sidewalkStone,
        side * (seg.widthM * 0.5 + 2.1),
        isBridge ? 0.92 : -0.4,
        0,
        false,
        true,
      );
    }

    addBox(
      roadGroup,
      unitBox,
      0.48,
      0.08,
      Math.max(10, length - 12),
      mats.lightFunctionalPath,
      0,
      isBridge ? BRIDGE_DECK_STANDARD.medianStripeLocalY : 0.08,
      0,
      false,
      false,
    );

    if (seg.kind === 'bridge') {
      const pierCount = Math.max(2, Math.floor(length / 90));
      for (let i = 1; i < pierCount; i++) {
        const zOff = -length * 0.5 + (i / pierCount) * length;
        addBox(roadGroup, unitBox, 3.2, 6.2, 3.2, mats.texturedConcrete, -seg.widthM * 0.4, -3.1, zOff, false, true);
        addBox(roadGroup, unitBox, 3.2, 6.2, 3.2, mats.texturedConcrete, seg.widthM * 0.4, -3.1, zOff, false, true);
      }
      // Sloped concrete approach ramps aligned exactly to physics deckTopY (0.00m → 6.90m)
      for (const endDir of [-1, 1] as const) {
        const rampSpec = computeBridgeRampTransform(length, endDir);
        const ramp = addBox(
          roadGroup,
          unitBox,
          seg.widthM + 4.2,
          rampSpec.thicknessM,
          rampSpec.lengthHypM,
          mats.roadAsphalt,
          0,
          rampSpec.localY,
          rampSpec.localZ,
          false,
          true,
        );
        ramp.rotation.x = rampSpec.rotationX;
      }
    }

    root.add(roadGroup);

    const nx = Math.cos(angle);
    const nz = -Math.sin(angle);
    const steps = Math.max(2, Math.floor(length / 68));
    for (let i = 1; i < steps; i++) {
      const t = i / steps;
      const px = sx + (ex - sx) * t;
      const pz = sz + (ez - sz) * t;
      for (const side of [-1, 1]) {
        const lx = px + nx * side * (seg.widthM * 0.5 + 3.4);
        const lz = pz + nz * side * (seg.widthM * 0.5 + 3.4);
        streetLights.push({ x: lx, z: lz, yaw: angle + (side > 0 ? Math.PI : 0) });

        if (i % 2 === 0 && seg.kind !== 'bridge') {
          treeSpecs.push({
            x: px + nx * side * (seg.widthM * 0.5 + 11.5),
            z: pz + nz * side * (seg.widthM * 0.5 + 11.5),
            scale: 0.85 + rng() * 0.3,
            tint: foliageTints[Math.floor(rng() * foliageTints.length)],
          });
        }
      }
    }
  }

  buildInstancedStreetlights(root, geos, mats, streetLights);
  // Keep one compact full-capacity instance buffer; profile changes alter draw
  // counts in-place, so the governor can raise/lower density without rebuilding.
  const treeHandles = buildInstancedTrees(root, geos, mats, treeSpecs);

  // Build all 9 megabuilding exterior shells + instanced civic plazas (interiors stream lazily on demand)
  const districts = {} as Record<MasterplanDistrictId, MasterplanDistrictHandle>;
  for (let i = 0; i < MASTERPLAN_DISTRICTS.length; i++) {
    const d = MASTERPLAN_DISTRICTS[i];
    const { handle, shell, ripple, parkAmbient, plazaInteractables, plazaGroup } = buildMasterplanDistrictShell(
      d,
      mats,
      geos,
      extraDisposables,
      sharedKit,
      plazaBatcher,
    );
    districts[d.id] = handle;
    doorRigs.set(shell.doorRig.doorId, shell.doorRig);
    interactableMeshes.push(...shell.interactableMeshes, ...plazaInteractables);
    if (ripple) fountains.push({ ripple, phase: i * 0.37 });
    if (parkAmbient) parkAmbientRuntime = parkAmbient;
    root.add(handle.root, plazaGroup);

    // Record hero building footprint for unified baked contact-AO apron instancing
    aoFootprints.push({
      x: handle.spec.worldCenterX,
      z: handle.spec.worldCenterZ,
      w: handle.spec.widthM * 1.38 + 26,
      d: handle.spec.depthM * 1.38 + 26,
      yaw: 0,
    });

    // Invisible building-footprint raycast proxy on layer 1 (strictly real building dimensions)
    const spec = handle.spec;
    const proxyMat = new THREE.MeshBasicMaterial({ visible: false });
    extraDisposables.push(proxyMat);
    const proxyMesh = new THREE.Mesh(unitBox, proxyMat);
    proxyMesh.scale.set(spec.widthM + 6, spec.shellHeightM + 8, spec.depthM + 6);
    proxyMesh.position.set(spec.worldCenterX, (spec.shellHeightM + 8) * 0.5, spec.worldCenterZ);
    proxyMesh.layers.set(1);
    proxyMesh.userData.atlasDistrictId = d.id;
    root.add(proxyMesh);
    buildingSelectionMeshes.push(proxyMesh);

    // Crisp inked sketchbook ground perimeter frame & crown rim for Atlas hover/selection
    const hlColor = DISTRICT_ART_DIRECTION[d.id].accentHexLight;
    const hlMat = new THREE.MeshBasicMaterial({
      color: hlColor,
      transparent: true,
      opacity: 0.9,
      depthWrite: false,
    });
    const beaconMat = new THREE.MeshBasicMaterial({
      color: hlColor,
      transparent: true,
      opacity: 0.72,
      depthWrite: false,
    });
    extraDisposables.push(hlMat, beaconMat);
    const hlGroup = new THREE.Group();
    hlGroup.position.set(spec.worldCenterX, 0, spec.worldCenterZ);
    hlGroup.visible = false;
    const padX = spec.widthM * 0.5 + 5.5;
    const padZ = spec.depthM * 0.5 + 5.5;
    const barW = 1.65;
    const barH = 0.28;
    addBox(hlGroup, unitBox, padX * 2 + barW, barH, barW, hlMat, 0, 0.36, -padZ, false, false);
    addBox(hlGroup, unitBox, padX * 2 + barW, barH, barW, hlMat, 0, 0.36, padZ, false, false);
    addBox(hlGroup, unitBox, barW, barH, padZ * 2, hlMat, -padX, 0.36, 0, false, false);
    addBox(hlGroup, unitBox, barW, barH, padZ * 2, hlMat, padX, 0.36, 0, false, false);
    // Subtle roofline crown halo matching the real building silhouette
    const roofY = spec.shellHeightM + 1.2;
    const rBarW = 0.9;
    addBox(hlGroup, unitBox, spec.widthM + 2, 0.55, rBarW, beaconMat, 0, roofY, -spec.depthM * 0.5 - 1, false, false);
    addBox(hlGroup, unitBox, spec.widthM + 2, 0.55, rBarW, beaconMat, 0, roofY, spec.depthM * 0.5 + 1, false, false);
    addBox(hlGroup, unitBox, rBarW, 0.55, spec.depthM + 2, beaconMat, -spec.widthM * 0.5 - 1, roofY, 0, false, false);
    addBox(hlGroup, unitBox, rBarW, 0.55, spec.depthM + 2, beaconMat, spec.widthM * 0.5 + 1, roofY, 0, false, false);
    root.add(hlGroup);
    buildingHighlightFrames.set(d.id, { group: hlGroup, mat: hlMat, beaconMat });

    streamer.retainAsset(`district:${d.id}:lod3`);
  }

  // Flush globally instanced civic plaza props (planters, trees, benches, paving joints) across all 9 districts
  plazaBatcher.flush(root, extraDisposables);

  // One InstancedMesh of manicured park turf aprons framing each hero district
  const lawnGeo = trackGeo(geos, new THREE.PlaneGeometry(1, 1));
  lawnGeo.rotateX(-Math.PI / 2);
  const lawnPads = new THREE.InstancedMesh(lawnGeo, mats.parkTurf, MASTERPLAN_DISTRICTS.length);
  lawnPads.name = 'megacity-district-turf-aprons';
  lawnPads.receiveShadow = true;
  const lawnDummy = new THREE.Object3D();
  MASTERPLAN_DISTRICTS.forEach((d, idx) => {
    const spec = districts[d.id].spec;
    lawnDummy.position.set(spec.worldCenterX, -0.81, spec.worldCenterZ);
    lawnDummy.rotation.set(0, 0, 0);
    lawnDummy.scale.set(spec.widthM + 68, 1, spec.depthM + 68);
    lawnDummy.updateMatrix();
    lawnPads.setMatrixAt(idx, lawnDummy.matrix);
  });
  lawnPads.instanceMatrix.needsUpdate = true;
  lawnPads.computeBoundingSphere();
  root.add(lawnPads);

  // One InstancedMesh of low botanical corner shrub clusters framing each district setback
  const shrubCount = MASTERPLAN_DISTRICTS.length * 8;
  const shrubGeo = trackGeo(geos, new THREE.DodecahedronGeometry(1, 0));
  const shrubs = new THREE.InstancedMesh(shrubGeo, mats.foliageCanopy, shrubCount);
  shrubs.name = 'megacity-district-corner-shrubs';
  shrubs.receiveShadow = true;
  const shrubTint = new THREE.Color();
  let shrubIdx = 0;
  MASTERPLAN_DISTRICTS.forEach((d) => {
    const spec = districts[d.id].spec;
    const rx = spec.widthM * 0.5 + 26;
    const rz = spec.depthM * 0.5 + 26;
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const cx = spec.worldCenterX + sx * rx;
        const cz = spec.worldCenterZ + sz * rz;
        // Two-lobe natural cluster per corner
        for (let k = 0; k < 2; k++) {
          const ox = k === 0 ? 0 : sx * -3.4;
          const oz = k === 0 ? sz * -3.4 : 0;
          const sc = k === 0 ? 2.8 + rng() * 0.9 : 2.0 + rng() * 0.8;
          lawnDummy.position.set(cx + ox, sc * 0.35 - 0.55, cz + oz);
          lawnDummy.rotation.set(0, rng() * Math.PI * 2, 0);
          lawnDummy.scale.set(sc * 1.15, sc * 0.72, sc * 1.05);
          lawnDummy.updateMatrix();
          shrubs.setMatrixAt(shrubIdx, lawnDummy.matrix);
          shrubTint.setHex(foliageTints[(shrubIdx + k) % foliageTints.length]);
          shrubs.setColorAt(shrubIdx, shrubTint);
          shrubIdx += 1;
        }
      }
    }
  });
  shrubs.instanceMatrix.needsUpdate = true;
  if (shrubs.instanceColor) shrubs.instanceColor.needsUpdate = true;
  shrubs.computeBoundingSphere();
  root.add(shrubs);

  // One InstancedMesh of soft baked contact-AO aprons beneath ALL hero buildings,
  // Layer B urban towers, and Layer C arcologies (grounds city even with shadow maps off)
  if (aoFootprints.length > 0) {
    const aoGeo = trackGeo(geos, new THREE.PlaneGeometry(1, 1));
    aoGeo.rotateX(-Math.PI / 2);
    const aoMesh = new THREE.InstancedMesh(aoGeo, mats.buildingAoMat, aoFootprints.length);
    aoMesh.name = 'megacity-baked-building-ao';
    aoMesh.renderOrder = 1;
    aoFootprints.forEach((fp, idx) => {
      lawnDummy.position.set(fp.x, -0.77, fp.z);
      lawnDummy.rotation.set(0, fp.yaw, 0);
      lawnDummy.scale.set(fp.w, 1, fp.d);
      lawnDummy.updateMatrix();
      aoMesh.setMatrixAt(idx, lawnDummy.matrix);
    });
    aoMesh.instanceMatrix.needsUpdate = true;
    aoMesh.computeBoundingSphere();
    root.add(aoMesh);
  }

  // Reference-counted LRU cache for expensive multi-floor building interiors
  let activeStreamingProfileId: QualityProfileId = initProfileId;
  const interiorCache = new AssetCacheManager<BuiltMegabuildingInterior>(
    {
      maxCached: initialProfile.maxResidentInteriors,
      maxBudgetBytes: initialProfile.interiorCacheBudgetMb * 1024 * 1024,
    },
    {
      onAttach: (bundle) => {
        const handle = districts[bundle.districtId];
        if (!handle) return;
        handle.root.add(bundle.group);
        bundle.group.visible = true;
        handle.interiorGroup = bundle.group;
        activeInteriors.set(bundle.districtId, bundle);
        elevatorRigs.set(bundle.elevatorRig.elevatorId, bundle.elevatorRig);
        for (const m of bundle.interactableMeshes) {
          if (!interactableMeshes.includes(m)) interactableMeshes.push(m);
        }
        for (const dh of bundle.displayHandles) {
          displayHandles.set(dh.displayId, dh);
        }
      },
      onDetach: (bundle) => {
        bundle.group.removeFromParent();
        const handle = districts[bundle.districtId];
        if (handle && handle.interiorGroup === bundle.group) {
          handle.interiorGroup = null;
        }
        if (activeInteriors.get(bundle.districtId) === bundle) {
          activeInteriors.delete(bundle.districtId);
        }
        if (elevatorRigs.get(bundle.elevatorRig.elevatorId) === bundle.elevatorRig) {
          elevatorRigs.delete(bundle.elevatorRig.elevatorId);
        }
        if (bundle.interactableMeshes.length > 0) {
          const dropSet = new Set(bundle.interactableMeshes);
          for (let i = interactableMeshes.length - 1; i >= 0; i--) {
            if (dropSet.has(interactableMeshes[i])) {
              interactableMeshes.splice(i, 1);
            }
          }
        }
        for (const dh of bundle.displayHandles) {
          if (displayHandles.get(dh.displayId) === dh) {
            displayHandles.delete(dh.displayId);
          }
        }
      },
    },
  );

  // Unified hand-inked architectural line pass with fair per-district & transit budgets
  const inkEdgeGroups: Array<{ targets: THREE.Object3D[]; maxCount: number }> = [
    ...Object.values(districts).map((h) => ({
      targets: [h.lod3Group, h.lod1Group, h.lod0Group],
      maxCount: NOCTURNE_BUILDING_STANDARD.materialsAndLighting.perDistrictInkEdgeBudget,
    })),
    {
      targets: [physicalTransit.root],
      maxCount: NOCTURNE_BUILDING_STANDARD.materialsAndLighting.transitInkEdgeBudget,
    },
  ];
  const inkEdgeCache = new WeakMap<THREE.BufferGeometry, THREE.EdgesGeometry>();
  for (const group of inkEdgeGroups) {
    let groupInkCount = 0;
    for (const target of group.targets) {
      if (groupInkCount >= group.maxCount) break;
      const meshesToInk: THREE.Mesh[] = [];
      target.traverse((obj) => {
        if (obj instanceof THREE.Mesh && !(obj instanceof THREE.InstancedMesh) && obj.visible) {
          const mat = obj.material;
          if (mat instanceof THREE.MeshToonMaterial && !mat.transparent) {
            meshesToInk.push(obj);
          }
        }
      });
      for (const mesh of meshesToInk) {
        if (groupInkCount >= group.maxCount) break;
        const geo = mesh.geometry;
        const posAttr = geo.getAttribute('position');
        if (!posAttr || posAttr.count > 260) continue;
        let edges = inkEdgeCache.get(geo);
        if (!edges) {
          edges = new THREE.EdgesGeometry(geo, 32);
          inkEdgeCache.set(geo, edges);
          extraDisposables.push(edges);
        }
        const line = new THREE.LineSegments(edges, mats.inkLineMat);
        line.renderOrder = 1;
        line.raycast = () => {};
        mesh.add(line);
        groupInkCount += 1;
      }
    }
  }

  let activeHoveredId: MasterplanDistrictId | null = null;
  let activeSelectedId: MasterplanDistrictId | null = null;
  let lastOccupancyLightingUpdateMs = Number.NEGATIVE_INFINITY;

  const refreshHighlightFrames = () => {
    for (const [id, frame] of buildingHighlightFrames.entries()) {
      if (id === activeSelectedId) {
        frame.group.visible = true;
        frame.mat.opacity = 0.92;
        frame.beaconMat.opacity = 0.72;
      } else if (id === activeHoveredId) {
        frame.group.visible = true;
        frame.mat.opacity = 0.74;
        frame.beaconMat.opacity = 0.5;
      } else {
        frame.group.visible = false;
      }
    }
  };

  const setBuildingHighlight: NocturneMasterplanRuntime['setBuildingHighlight'] = (districtId, mode) => {
    if (mode === 'selected') {
      activeSelectedId = districtId;
    } else if (mode === 'hover') {
      activeHoveredId = districtId;
    } else {
      if (districtId === null) {
        activeHoveredId = null;
        activeSelectedId = null;
      } else {
        if (activeHoveredId === districtId) activeHoveredId = null;
        if (activeSelectedId === districtId) activeSelectedId = null;
      }
    }
    refreshHighlightFrames();
  };

  const setDisplayVisualState: NocturneMasterplanRuntime['setDisplayVisualState'] = (displayId, state) => {
    const handle = displayHandles.get(displayId);
    if (!handle) return;
    applyDisplayVisualState(handle, state);
  };

  const syncMechanicals: NocturneMasterplanRuntime['syncMechanicals'] = (doors, elevators, playerX, playerZ) => {
    for (const d of doors) {
      const rig = doorRigs.get(d.id);
      if (!rig) continue;
      const slide = d.openProgress * rig.halfTravelM;
      if (rig.slideAxis === 'x') {
        rig.leftLeaf.position.x = rig.baseLeftX - slide;
        rig.rightLeaf.position.x = rig.baseRightX + slide;
        rig.lowDetailLeftLeaf.position.x = rig.baseLeftX - slide;
        rig.lowDetailRightLeaf.position.x = rig.baseRightX + slide;
      } else {
        rig.leftLeaf.position.z = rig.baseLeftZ - slide;
        rig.rightLeaf.position.z = rig.baseRightZ + slide;
        rig.lowDetailLeftLeaf.position.z = rig.baseLeftZ - slide;
        rig.lowDetailRightLeaf.position.z = rig.baseRightZ + slide;
      }
      // The detailed pair is parented to LOD0; use it only while that group is live.
      const detailedDoorVisible = rig.leftLeaf.parent?.visible ?? false;
      rig.lowDetailLeftLeaf.visible = !detailedDoorVisible;
      rig.lowDetailRightLeaf.visible = !detailedDoorVisible;
    }
    for (const el of elevators) {
      const rig = elevatorRigs.get(el.id);
      if (!rig) continue;
      rig.cabGroup.position.y = el.currentY;
      const slide = el.doorProgress * 0.85;
      rig.doorLeft.position.z = -0.95 - slide;
      rig.doorRight.position.z = 0.95 + slide;
    }
    // Profile-gated occupancy lighting updates at 5 Hz, not on every physics
    // frame. Tiny residual differences are ignored to avoid perpetual material writes.
    const lightingNow = performance.now();
    if (lightingNow - lastOccupancyLightingUpdateMs >= 200) {
      lastOccupancyLightingUpdateMs = lightingNow;
      const interiorLightingEnabled = QUALITY_PROFILES[activeStreamingProfileId].enableInteriorLighting;
      const baseLantern = mats.lightPrimaryWarm.emissiveIntensity;
      for (const [districtId, interior] of activeInteriors.entries()) {
        const spec = districts[districtId].spec;
        const dist = Math.hypot(playerX - spec.worldCenterX, playerZ - spec.worldCenterZ);
        const targetIntensity = interiorLightingEnabled
          ? (dist < 82 ? Math.min(0.95, baseLantern * 1.05) : baseLantern * 0.55)
          : Math.min(0.12, baseLantern * 0.45);
        for (const m of interior.occupancyMats) {
          const delta = targetIntensity - m.emissiveIntensity;
          if (Math.abs(delta) > 0.003) m.emissiveIntensity += delta * 0.42;
        }
      }
    }
  };

  let tickCounter = 0;
  let lastAmbientDetailUpdateSec = Number.NEGATIVE_INFINITY;
  let treeMotionWasActive = false;
  let transitTransformsInitialized = false;
  let transitMotionWasActive = false;
  let lastTransitTransformUpdateSec = Number.NEGATIVE_INFINITY;
  let beaconMotionWasActive = false;
  let lastBeaconUpdateSec = Number.NEGATIVE_INFINITY;
  const animDummy = new THREE.Object3D();

  const updateStreaming: NocturneMasterplanRuntime['updateStreaming'] = (params) => {
    tickCounter += 1;
    if (params.profileId !== activeStreamingProfileId) {
      activeStreamingProfileId = params.profileId;
      const prof = QUALITY_PROFILES[params.profileId];
      interiorCache.setBudget({
        maxCached: prof.maxResidentInteriors,
        maxBudgetBytes: prof.interiorCacheBudgetMb * 1024 * 1024,
      });
    }

    const treeDensityRatio = QUALITY_PROFILES[params.profileId].treeDensityRatio;
    for (const batch of treeHandles) {
      const nextCount = Math.max(0, Math.min(
        batch.trees.length,
        Math.round(batch.trees.length * treeDensityRatio),
      ));
      if (nextCount !== batch.activeCount) {
        batch.trunks.count = nextCount;
        batch.crownsLow.count = nextCount;
        batch.crownsTop.count = nextCount;
        batch.activeCount = nextCount;
      }
    }

    const snap = streamer.update({
      cameraX: params.cameraX,
      cameraZ: params.cameraZ,
      velocityX: params.velocityX,
      velocityZ: params.velocityZ,
      targetDistrictId: params.targetDistrictId ?? null,
      profileId: params.profileId,
      tick: tickCounter,
    });

    const interiorActiveIds = new Set<MasterplanDistrictId>();
    if (params.activeInteriorDistrictId) interiorActiveIds.add(params.activeInteriorDistrictId);
    if (params.targetDistrictId) interiorActiveIds.add(params.targetDistrictId);

    const prof = QUALITY_PROFILES[params.profileId];
    const maxInteriorBuildsPerTick =
      params.profileId === 'mobile' || params.profileId === 'performance'
        ? 1
        : Math.min(2, prof.maxConcurrentLoads);
    let builtThisTick = 0;

    for (const d of MASTERPLAN_DISTRICTS) {
      const handle = districts[d.id];
      const entry = snap.districtLods[d.id];
      handle.currentLod = entry.lod;
      handle.lod3Group.visible = true;
      handle.lod1Group.visible = entry.lod === 'LOD0' || entry.lod === 'LOD1' || entry.lod === 'LOD2';
      handle.lod0Group.visible = entry.lod === 'LOD0' || entry.lod === 'LOD1' || interiorActiveIds.has(d.id);

      const isHighOverview = params.cameraY !== undefined && params.cameraY > 260;
      const shouldLoadInterior =
        (!isHighOverview && entry.lod === 'LOD0') || interiorActiveIds.has(d.id);
      const key = `district:${d.id}:interior`;
      const isRetained = retainedInteriorIds.has(d.id);

      if (shouldLoadInterior && !isRetained) {
        const isExplicitTarget = interiorActiveIds.has(d.id);
        // Never exceed per-tick concurrency budget for speculative proximity loads
        if (!isExplicitTarget && builtThisTick >= maxInteriorBuildsPerTick) continue;
        retainedInteriorIds.add(d.id);
        const acquisition = interiorCache.acquire(
          key,
          () => buildMegabuildingInterior(handle.spec, mats, sharedKit),
        );
        if (!acquisition.hit) {
          builtThisTick += 1;
        }
        if (streamer.getAssetRefCount(key) === 0) {
          streamer.retainAsset(key);
        }
      } else if (!shouldLoadInterior && isRetained) {
        retainedInteriorIds.delete(d.id);
        interiorCache.release(key);
        if (streamer.getAssetRefCount(key) > 0) {
          streamer.releaseAsset(key);
        }
      }
    }

    return snap;
  };

  const animate: NocturneMasterplanRuntime['animate'] = (timeSec, dt, opts) => {
    // Live draw distance toggles visibility of outer megacity rings cleanly
    layerB.visible = true;
    layerC.group.visible = opts.drawDistance !== 'near';
    layerD.visible = opts.drawDistance === 'far';

    // Crowd density visibility count (no allocation). Each district owns a small
    // spatial batch with a current bounding sphere, so distant districts drop out.
    const ratio =
      opts.crowdDensity === 'off'
        ? 0
        : opts.crowdDensity === 'low'
          ? 0.35
          : opts.crowdDensity === 'medium'
            ? 0.7
            : 1.0;
    const s = opts.ambientMotion ? opts.motionScale : 0;
    const highAerialView = (opts.cameraY ?? 0) > 260;
    const crowdMotionActive = s > 0 && !highAerialView;

    for (const batch of crowd) {
      // Crowd silhouettes are too small to matter from the high city atlas.
      // Hide their instance counts there and restore them on the next street-level pass.
      const visibleAgents = highAerialView ? 0 : Math.round(batch.agents.length * ratio);
      const densityChanged = batch.lastVisibleAgents !== visibleAgents;
      const firstPopulationUpdate = !Number.isFinite(batch.lastUpdateSec);
      const motionUpdateDue = crowdMotionActive && timeSec - batch.lastUpdateSec >= 1 / 15;
      const motionStopped = !crowdMotionActive && batch.lastMotionActive;
      if (!densityChanged && !firstPopulationUpdate && !motionUpdateDue && !motionStopped) continue;

      batch.mesh.count = visibleAgents;
      batch.headMesh.count = visibleAgents;
      batch.mesh.visible = visibleAgents > 0;
      batch.headMesh.visible = visibleAgents > 0;

      if (visibleAgents > 0) {
        const elapsed = firstPopulationUpdate
          ? 0
          : Math.max(0, Math.min(0.25, timeSec - batch.lastUpdateSec));
        for (let i = 0; i < visibleAgents; i++) {
          const ag = batch.agents[i];
          if (crowdMotionActive) ag.angle += ag.speed * ag.dir * elapsed * s;
          const px = ag.cx + Math.cos(ag.angle) * ag.radius;
          const pz = ag.cz + Math.sin(ag.angle) * ag.radius;
          const bob = crowdMotionActive ? Math.abs(Math.sin(timeSec * 4.2 + i)) * 0.06 : 0;
          animDummy.position.set(px, 0.85 * ag.heightScale + bob, pz);
          animDummy.rotation.set(0, -ag.angle + (ag.dir > 0 ? 0 : Math.PI), 0);
          animDummy.scale.setScalar(ag.heightScale);
          animDummy.updateMatrix();
          batch.mesh.setMatrixAt(i, animDummy.matrix);

          animDummy.position.set(px, 1.72 * ag.heightScale + bob, pz);
          animDummy.scale.setScalar(ag.heightScale);
          animDummy.updateMatrix();
          batch.headMesh.setMatrixAt(i, animDummy.matrix);
        }

        batch.mesh.instanceMatrix.needsUpdate = true;
        batch.headMesh.instanceMatrix.needsUpdate = true;
        batch.lastUpdateSec = timeSec;
      }
      batch.lastVisibleAgents = visibleAgents;
      batch.lastMotionActive = crowdMotionActive;
    }

    // Transit props are initialized once, updated at 30 Hz while moving, and
    // left untouched between updates. Turning motion off restores shuttle cruise
    // altitude once; idle frames no longer upload unchanged Object3D transforms.
    const transitTransformDue =
      !transitTransformsInitialized ||
      (s > 0 && timeSec - lastTransitTransformUpdateSec >= 1 / 30) ||
      (s <= 0 && transitMotionWasActive);
    if (transitTransformDue) {
      const transitElapsedSec = Number.isFinite(lastTransitTransformUpdateSec)
        ? Math.max(0, Math.min(0.1, timeSec - lastTransitTransformUpdateSec))
        : 0;
      for (const p of transit.pods) {
        if (s > 0) p.angle += p.speedRadPerSec * p.direction * transitElapsedSec * s;
        const px = Math.cos(p.angle) * p.radiusM;
        const pz = Math.sin(p.angle) * p.radiusM;
        p.obj.position.set(px, p.elevationY, pz);
        p.obj.rotation.y = -p.angle + (p.direction > 0 ? Math.PI : 0);
      }
      for (const sh of transit.shuttles) {
        if (s > 0) sh.angle += sh.speedRadPerSec * transitElapsedSec * s;
        const px = Math.cos(sh.angle) * sh.radiusM;
        const pz = Math.sin(sh.angle) * sh.radiusM;
        const py = sh.elevationY + (s > 0 ? Math.sin(timeSec * 0.45 + sh.bobPhase) * 4.5 * s : 0);
        sh.obj.position.set(px, py, pz);
        sh.obj.rotation.y = -sh.angle + (sh.speedRadPerSec > 0 ? Math.PI : 0);
      }
      transitTransformsInitialized = true;
      transitMotionWasActive = s > 0;
      lastTransitTransformUpdateSec = timeSec;
    }

    // Beacon pulses are intentionally low-frequency. Restore a neutral scale once
    // when motion stops, including when the outer ring is hidden during that change.
    const beaconUpdateDue =
      (s > 0 && layerC.group.visible && timeSec - lastBeaconUpdateSec >= 1 / 15) ||
      (s <= 0 && beaconMotionWasActive);
    if (beaconUpdateDue) {
      for (let i = 0; i < layerC.beacons.length; i++) {
        const b = layerC.beacons[i];
        b.scale.y = s > 0 ? 0.94 + Math.sin(timeSec * 0.9 + i * 1.1) * 0.08 * s : 1;
      }
      lastBeaconUpdateSec = timeSec;
    }
    // Remember motion state even while the outer ring is culled, so a later
    // motion-off transition can still restore the hidden beacon transforms.
    beaconMotionWasActive = s > 0;

    // Tree motion is unnecessary from the high aerial atlas. Restore every crown
    // once when leaving the animated street-level view or disabling ambient motion.
    const treeMotionActive = s > 0 && !highAerialView;
    const treeMotionDue =
      (treeMotionActive && Math.floor(timeSec * 6) !== Math.floor((timeSec - dt) * 6)) ||
      (!treeMotionActive && treeMotionWasActive);
    if (treeHandles.length > 0 && treeMotionDue) {
      const breeze = treeMotionActive ? Math.sin(timeSec * 1.1) * 0.22 * s : 0;
      for (const batch of treeHandles) {
        const updateCount = treeMotionActive ? batch.activeCount : batch.trees.length;
        for (let i = 0; i < updateCount; i++) {
          const tree = batch.trees[i];
          const globalIndex = batch.indexOffset + i;
          const localSway = breeze * Math.sin(globalIndex * 0.7 + timeSec * 0.5);
          animDummy.position.set(tree.x + localSway, 10.6 * tree.scale, tree.z);
          animDummy.rotation.set(0, globalIndex * 1.1, localSway * 0.08);
          animDummy.scale.setScalar(tree.scale * 0.9);
          animDummy.updateMatrix();
          batch.crownsTop.setMatrixAt(i, animDummy.matrix);
        }
        batch.crownsTop.instanceMatrix.needsUpdate = true;
      }
    }
    treeMotionWasActive = treeMotionActive;

    if (s <= 0 || highAerialView) return;
    // Ambient water, lantern and foliage animation needs only 30 Hz updates.
    if (timeSec - lastAmbientDetailUpdateSec < 1 / 30) return;
    lastAmbientDetailUpdateSec = timeSec;

    // Animated plaza reflecting pool ripple rings
    for (const fn of fountains) {
      const phase = (timeSec * 0.55 + fn.phase) % 1;
      const scale = 0.65 + phase * 2.85;
      fn.ripple.scale.set(scale, scale, 1);
    }

    // Gentle Draftwork Park ambient motion (twin pool ripples, canopy sway, breathing lantern glow)
    if (parkAmbientRuntime) {
      const motion = computeParkAmbientMotion(timeSec, s);
      parkAmbientRuntime.rippleSouth.scale.set(motion.poolRippleSouthScale, motion.poolRippleSouthScale, 1);
      parkAmbientRuntime.rippleNorth.scale.set(motion.poolRippleNorthScale, motion.poolRippleNorthScale, 1);
      for (const bc of parkAmbientRuntime.breezeCrowns) {
        const local = Math.sin(timeSec * 0.85 + bc.phase) * 0.14 * s;
        bc.mesh.position.x = bc.baseX + local;
        bc.mesh.position.z = bc.baseZ + motion.canopySwayZ;
        bc.mesh.rotation.z = motion.canopyRotZ * Math.cos(bc.phase);
      }
    }


  };

  // Run initial streaming & animation positioning pass respecting the caller's actual quality profile
  updateStreaming({
    cameraX: 0,
    cameraZ: 0,
    cameraY: options?.skipInitialInterior ? 505 : 0,
    velocityX: 0,
    velocityZ: 0,
    targetDistrictId: options?.skipInitialInterior ? null : 'central-nexus',
    profileId: initProfileId,
  });
  animate(1.2, 0.016, {
    ambientMotion: false,
    crowdDensity: initialProfile.crowdDensity,
    drawDistance: initialProfile.drawDistance,
    motionScale: 1,
    cameraY: options?.skipInitialInterior ? 505 : 0,
  });

  const getLifecycleStats = () => interiorCache.getStats();

  const refreshAfterContextRestore = () => {
    physicalTransit.refreshAfterContextRestore();
    for (const interior of activeInteriors.values()) {
      interior.group.traverse((obj) => {
        if (obj instanceof THREE.Mesh) {
          const matsList = Array.isArray(obj.material) ? obj.material : [obj.material];
          for (const mat of matsList) {
            const candidate = mat as THREE.MeshBasicMaterial | THREE.MeshStandardMaterial | THREE.MeshToonMaterial;
            if (candidate.map) candidate.map.needsUpdate = true;
          }
        }
      });
    }
  };

  return {
    root,
    streamer,
    districts,
    doorRigs,
    elevatorRigs,
    interactableMeshes,
    buildingSelectionMeshes,
    displayHandles,
    setDisplayVisualState,
    setBuildingHighlight,
    syncMechanicals,
    syncTransit: physicalTransit.syncVehicles,
    updateStreaming,
    animate,
    getLifecycleStats,
    refreshAfterContextRestore,
    dispose: () => {
      retainedInteriorIds.clear();
      interiorCache.disposeAll();
      physicalTransit.dispose();
      for (const g of geos) safeDisposeResource(g);
      for (const d of extraDisposables) safeDisposeResource(d);
      for (const d of sharedKit.disposables) safeDisposeResource(d);
    },
  };
}

import * as THREE from 'three';
import {
  QUALITY_PROFILES,
  ELEVATED_TRANSIT_RINGS,
  MASTERPLAN_DISTRICTS,
  OUTER_ARCOLOGIES,
  getMasterplanCenterWorld,
  type MasterplanDistrict,
  type MasterplanDistrictId,
  type QualityProfileId,
} from '../../lib/nocturneMasterplan';
import {
  NocturneWorldStreamer,
  type ExternalMemoryUsage,
  type LodLevel,
  type StreamingSnapshot,
} from '../../lib/worldStreaming';
import {
  MEGABUILDING_SPECS,
  type MegabuildingSpec,
} from '../../lib/nocturneBuildingSpecs';
import {
  invalidatePhysicsWorldCache,
  type CylinderCollider,
  type DoorState,
  type ElevatorState,
  type PhysicsWorld,
} from '../../lib/nocturnePhysics';
import {
  getMasterplanLayout,
  getTrimmedRoadSegments,
  type MasterplanLayoutData,
  type TreeSpecies,
} from '../../lib/worldCollisionRegistry';
import type { NocturneMaterialLibrary } from './nocturneMaterials';
import { DISTRICT_ART_DIRECTION } from '../../lib/nocturneArtDirection';
import {
  buildEnclosedMegabuildingShell,
  buildMegabuildingInterior,
  makeSignageTexture,
  type BuiltMegabuildingInterior,
  type BuiltMegabuildingShell,
  type ElevatorRig,
  type SharedShellGeometries,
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
  CIVIC_STREETLIGHT_GEOMETRY,
  BRIDGE_DECK_STANDARD,
  CIVIC_PLAZA_LAYOUT,
  NOCTURNE_BUILDING_STANDARD,
  computeBridgeRampTransform,
  civicPlazaLocalToWorld,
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
import {
  buildObsidianMirrorfield,
  type BuiltObsidianFoundation,
} from './nocturneObsidianFoundation';
import {
  computeContinuousBaseSpec,
  type ContinuousBaseSpec,
} from '../../lib/obsidianFoundationLayout';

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
  terrainGroundMesh: THREE.Mesh;
  continuousBaseSpec: ContinuousBaseSpec;
  obsidianFoundation: BuiltObsidianFoundation;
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
  syncTransit: (
    trains: MaglevTrainState[],
    pods: PrtPodState[],
    timeSec: number,
    podInterpolationAlpha?: number,
  ) => void;
  updateStreaming: (params: {
    cameraX: number;
    cameraZ: number;
    cameraY?: number;
    velocityX: number;
    velocityZ: number;
    targetDistrictId?: MasterplanDistrictId | null;
    activeInteriorDistrictId?: MasterplanDistrictId | null;
    profileId: QualityProfileId;
    externalMemory?: ExternalMemoryUsage;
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

/** Futuristic dual-cantilever aerodynamic street luminaire mast (10.5 m tall), quadrant-instanced */
function buildInstancedStreetlights(
  parent: THREE.Object3D,
  geos: THREE.BufferGeometry[],
  mats: NocturneMaterialLibrary,
  positions: Array<{ x: number; z: number; yaw: number; baseY?: number }>,
) {
  if (positions.length === 0) return;
  const plinthGeo = trackGeo(geos, new THREE.CylinderGeometry(CIVIC_STREETLIGHT_GEOMETRY.plinthTopRadiusM, CIVIC_STREETLIGHT_GEOMETRY.plinthBottomRadiusM, CIVIC_STREETLIGHT_GEOMETRY.plinthHeightM, 8));
  const baseRingGeo = trackGeo(geos, new THREE.TorusGeometry(CIVIC_STREETLIGHT_GEOMETRY.baseRingRadiusM, CIVIC_STREETLIGHT_GEOMETRY.baseRingTubeM, 6, 16));
  const poleGeo = trackGeo(geos, new THREE.CylinderGeometry(CIVIC_STREETLIGHT_GEOMETRY.poleTopRadiusM, CIVIC_STREETLIGHT_GEOMETRY.poleBottomRadiusM, CIVIC_STREETLIGHT_GEOMETRY.poleHeightM, 8));
  const spineGeo = trackGeo(geos, new THREE.BoxGeometry(0.055, 5.2, 0.055));
  const armGeo = trackGeo(geos, new THREE.BoxGeometry(3.2, 0.11, 0.34));
  const bladeGeo = trackGeo(geos, new THREE.BoxGeometry(1.55, 0.09, 0.46));
  const lampGeo = trackGeo(geos, new THREE.BoxGeometry(1.38, 0.055, 0.24));
  const buckets: Array<Array<(typeof positions)[number]>> = [[], [], [], []];
  positions.forEach((position) => {
    const quadrant = (position.x >= 0 ? 1 : 0) + (position.z >= 0 ? 2 : 0);
    buckets[quadrant].push(position);
  });

  const dummy = new THREE.Object3D();
  for (let quadrant = 0; quadrant < buckets.length; quadrant++) {
    const bucket = buckets[quadrant];
    if (bucket.length === 0) continue;
    const plinths = new THREE.InstancedMesh(plinthGeo, mats.titanium, bucket.length);
    const baseRings = new THREE.InstancedMesh(baseRingGeo, mats.neonUltraviolet, bucket.length);
    const poles = new THREE.InstancedMesh(poleGeo, mats.gunmetal, bucket.length);
    const spines = new THREE.InstancedMesh(spineGeo, mats.lightAccentViolet, bucket.length);
    const arms = new THREE.InstancedMesh(armGeo, mats.anodizedAluminium, bucket.length);
    const blades = new THREE.InstancedMesh(bladeGeo, mats.titanium, bucket.length);
    const lamps = new THREE.InstancedMesh(lampGeo, mats.lightPrimaryWhite, bucket.length);
    plinths.name = `boulevard-streetlight-plinths-q${quadrant}`;
    baseRings.name = `boulevard-streetlight-rings-q${quadrant}`;
    poles.name = `boulevard-streetlight-poles-q${quadrant}`;
    spines.name = `boulevard-streetlight-spines-q${quadrant}`;
    arms.name = `boulevard-streetlight-arms-q${quadrant}`;
    blades.name = `boulevard-streetlight-blades-q${quadrant}`;
    lamps.name = `boulevard-streetlight-lamps-q${quadrant}`;

    bucket.forEach((p, idx) => {
      const cosY = Math.cos(p.yaw);
      const sinY = Math.sin(p.yaw);
      const baseY = Number.isFinite(p.baseY) ? (p.baseY ?? 0) : 0;
      dummy.position.set(p.x, baseY + CIVIC_STREETLIGHT_GEOMETRY.plinthCenterY, p.z);
      dummy.rotation.set(0, p.yaw, 0);
      dummy.scale.set(1, 1, 1);
      dummy.updateMatrix();
      plinths.setMatrixAt(idx, dummy.matrix);

      dummy.position.set(p.x, baseY + CIVIC_STREETLIGHT_GEOMETRY.baseRingCenterY, p.z);
      dummy.rotation.set(Math.PI * 0.5, 0, p.yaw);
      dummy.updateMatrix();
      baseRings.setMatrixAt(idx, dummy.matrix);

      dummy.position.set(p.x, baseY + CIVIC_STREETLIGHT_GEOMETRY.poleCenterY, p.z);
      dummy.rotation.set(0, p.yaw, 0);
      dummy.updateMatrix();
      poles.setMatrixAt(idx, dummy.matrix);

      dummy.position.set(p.x + cosY * 0.14, baseY + 5.8, p.z - sinY * 0.14);
      dummy.updateMatrix();
      spines.setMatrixAt(idx, dummy.matrix);

      // Swept asymmetric cantilevered wing spanning both street and sidewalk
      dummy.position.set(p.x + cosY * 0.82, baseY + 10.1, p.z - sinY * 0.82);
      dummy.rotation.set(0, p.yaw, 0.08);
      dummy.updateMatrix();
      arms.setMatrixAt(idx, dummy.matrix);

      dummy.position.set(p.x + cosY * 1.92, baseY + 10.22, p.z - sinY * 1.92);
      dummy.rotation.set(0, p.yaw, 0.04);
      dummy.updateMatrix();
      blades.setMatrixAt(idx, dummy.matrix);

      dummy.position.set(p.x + cosY * 1.92, baseY + 10.12, p.z - sinY * 1.92);
      dummy.rotation.set(0, p.yaw, 0.04);
      dummy.updateMatrix();
      lamps.setMatrixAt(idx, dummy.matrix);
    });

    [plinths, baseRings, poles, spines, arms, blades, lamps].forEach((im) => {
      im.instanceMatrix.needsUpdate = true;
      im.computeBoundingSphere();
      parent.add(im);
    });
  }
}

/**
 * Multi-species reusable instanced trees (4 botanical silhouettes):
 *  0 — Broadleaf Plane/Oak (multi-lobe asymmetric crown)
 *  1 — Mediterranean Cypress (slender tall tapered column)
 *  2 — Layered Cedar/Pine (3-tier conical conifer silhouette)
 *  3 — Ornamental Blossom (airy warm blush/golden canopy)
 */

interface TreeSpec {
  id?: string;
  x: number;
  z: number;
  scale: number;
  tint: number;
  species?: TreeSpecies;
}

interface InstancedTreeBatch {
  trunks: THREE.InstancedMesh;
  crownsLow: THREE.InstancedMesh;
  crownsTop: THREE.InstancedMesh;
  trees: Array<{ id?: string; x: number; z: number; scale: number; tint: number; species: TreeSpecies }>;
  indexOffset: number;
  activeCount: number;
}

/** Four broad city quadrants let tree batches be frustum-culled independently. */
function buildInstancedTrees(
  parent: THREE.Object3D,
  geos: THREE.BufferGeometry[],
  mats: NocturneMaterialLibrary,
  trees: TreeSpec[],
): InstancedTreeBatch[] {
  if (trees.length === 0) return [];
  const trunkGeo = trackGeo(geos, new THREE.CylinderGeometry(0.36, 0.68, 8.2, 7));
  const broadGeo = trackGeo(geos, new THREE.DodecahedronGeometry(5.2, 0));
  const coneGeo = trackGeo(geos, new THREE.ConeGeometry(3.6, 11.4, 7));
  const blossomGeo = trackGeo(geos, new THREE.IcosahedronGeometry(4.6, 0));

  const normalized = trees.map((t, i) => ({
    id: t.id,
    x: t.x,
    z: t.z,
    scale: t.scale,
    tint: t.tint,
    species: (t.species ?? (i % 4)) as TreeSpecies,
  }));

  const speciesLabels = ['broad', 'cypress', 'pine', 'blossom'] as const;
  const dummy = new THREE.Object3D();
  const color = new THREE.Color();
  const result: InstancedTreeBatch[] = [];
  let runningOffset = 0;

  for (let sp = 0; sp < 4; sp++) {
    const ofSpecies = normalized.filter((t) => t.species === sp);
    if (ofSpecies.length === 0) continue;
    const crownGeoA = sp === 1 || sp === 2 ? coneGeo : sp === 3 ? blossomGeo : broadGeo;
    const crownGeoB = sp === 1 || sp === 2 ? coneGeo : sp === 3 ? blossomGeo : broadGeo;

    for (let quadrant = 0; quadrant < 4; quadrant++) {
      const batchTrees = ofSpecies
        .filter((tree) => ((tree.x >= 0 ? 1 : 0) + (tree.z >= 0 ? 2 : 0)) === quadrant)
        .sort((a, b) => {
          const ha = Math.sin(a.x * 12.9898 + a.z * 78.233) * 43758.5453;
          const hb = Math.sin(b.x * 12.9898 + b.z * 78.233) * 43758.5453;
          return (ha - Math.floor(ha)) - (hb - Math.floor(hb));
        });
      if (batchTrees.length === 0) continue;

      const trunks = new THREE.InstancedMesh(trunkGeo, mats.treeBark, batchTrees.length);
      const crownsLow = new THREE.InstancedMesh(crownGeoA, mats.foliageCanopy, batchTrees.length);
      const crownsTop = new THREE.InstancedMesh(crownGeoB, mats.foliageCanopy, batchTrees.length);
      const sLabel = speciesLabels[sp];
      trunks.name = `boulevard-tree-${sLabel}-trunks-q${quadrant}`;
      crownsLow.name = `boulevard-tree-${sLabel}-low-q${quadrant}`;
      crownsTop.name = `boulevard-tree-${sLabel}-top-q${quadrant}`;

      batchTrees.forEach((tree, idx) => {
        const globalIndex = runningOffset + idx;
        const rot = globalIndex * 1.37;
        const sc = tree.scale;

        if (sp === 1) {
          // Mediterranean Cypress — slender tall dark-olive column
          dummy.position.set(tree.x, 2.4 * sc, tree.z);
          dummy.rotation.set(0, rot, 0);
          dummy.scale.set(sc * 0.65, sc * 0.64, sc * 0.65);
          dummy.updateMatrix();
          trunks.setMatrixAt(idx, dummy.matrix);

          dummy.position.set(tree.x, 10.2 * sc, tree.z);
          dummy.scale.set(sc * 0.78, sc * 1.36, sc * 0.78);
          dummy.updateMatrix();
          crownsLow.setMatrixAt(idx, dummy.matrix);

          dummy.position.set(tree.x, 16.0 * sc, tree.z);
          dummy.scale.set(sc * 0.54, sc * 1.08, sc * 0.54);
          dummy.updateMatrix();
          crownsTop.setMatrixAt(idx, dummy.matrix);
        } else if (sp === 2) {
          // Layered Cedar/Pine — wide crisp conifer tiers
          dummy.position.set(tree.x, 3.1 * sc, tree.z);
          dummy.rotation.set(0, rot, 0);
          dummy.scale.set(sc * 0.88, sc * 0.82, sc * 0.88);
          dummy.updateMatrix();
          trunks.setMatrixAt(idx, dummy.matrix);

          dummy.position.set(tree.x, 9.0 * sc, tree.z);
          dummy.scale.set(sc * 1.56, sc * 0.76, sc * 1.56);
          dummy.updateMatrix();
          crownsLow.setMatrixAt(idx, dummy.matrix);

          dummy.position.set(tree.x, 14.0 * sc, tree.z);
          dummy.scale.set(sc * 1.08, sc * 0.86, sc * 1.08);
          dummy.updateMatrix();
          crownsTop.setMatrixAt(idx, dummy.matrix);
        } else if (sp === 3) {
          // Ornamental Flowering Blossom — airy offset spring crown
          dummy.position.set(tree.x, 3.6 * sc, tree.z);
          dummy.rotation.set(0, rot, 0);
          dummy.scale.set(sc * 0.8, sc * 0.9, sc * 0.8);
          dummy.updateMatrix();
          trunks.setMatrixAt(idx, dummy.matrix);

          dummy.position.set(tree.x + Math.cos(rot) * 0.9 * sc, 9.2 * sc, tree.z + Math.sin(rot) * 0.9 * sc);
          dummy.scale.set(sc * 1.08, sc * 0.82, sc * 1.08);
          dummy.updateMatrix();
          crownsLow.setMatrixAt(idx, dummy.matrix);

          dummy.position.set(tree.x - Math.cos(rot) * 0.65 * sc, 11.6 * sc, tree.z - Math.sin(rot) * 0.65 * sc);
          dummy.scale.set(sc * 0.82, sc * 0.68, sc * 0.82);
          dummy.updateMatrix();
          crownsTop.setMatrixAt(idx, dummy.matrix);
        } else {
          // Broadleaf Oak / Plane — wide asymmetric painterly canopy
          dummy.position.set(tree.x, 4.0 * sc, tree.z);
          dummy.rotation.set(0, rot, 0);
          dummy.scale.setScalar(sc);
          dummy.updateMatrix();
          trunks.setMatrixAt(idx, dummy.matrix);

          dummy.position.set(tree.x, 10.2 * sc, tree.z);
          dummy.scale.set(sc * 1.24, sc * 0.82, sc * 1.14);
          dummy.updateMatrix();
          crownsLow.setMatrixAt(idx, dummy.matrix);

          dummy.position.set(tree.x + Math.sin(rot) * 1.2 * sc, 13.6 * sc, tree.z + Math.cos(rot) * 0.95 * sc);
          dummy.scale.set(sc * 0.92, sc * 0.78, sc * 0.86);
          dummy.updateMatrix();
          crownsTop.setMatrixAt(idx, dummy.matrix);
        }

        color.setHex(tree.tint);
        crownsLow.setColorAt(idx, color);
        // Subtle sunlit highlight shift on upper canopy tier for painted gouache depth
        color.offsetHSL(0.015, 0.02, 0.06);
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
        indexOffset: runningOffset,
        activeCount: batchTrees.length,
      });
      runningOffset += batchTrees.length;
    }
  }
  return result;
}

/**
 * Layer B — Rich Garden-City Urban Fabric, Grand Canal Ring & Outer Sectors.
 *
 * Replaces sparse uniform chess-piece towers floating in empty sand with:
 *  - Landscaped parkland greenbelt ovals unifying the 9 hero districts
 *  - Inner garden-city neighborhoods (low 10–28m courtyard/villa blocks so hero
 *    landmarks stand proud and unmistakable!)
 *  - Grand Ring Canal (r = 1005–1060m) with stone quay embankments & radial bridges
 *  - Outer mid/high-rise sectors (r = 1110–1660m) with 5 distinct sculpted
 *    architectural archetypes in coherent street-aligned neighborhood clusters
 */
function buildUrbanSectorsLayerB(
  geos: THREE.BufferGeometry[],
  mats: NocturneMaterialLibrary,
  layout: MasterplanLayoutData,
  aoFootprints: Array<{ x: number; z: number; w: number; d: number; yaw: number }>,
): THREE.Group {
  const group = new THREE.Group();
  group.name = 'megacity-layer-b-urban-sectors';

  const canalInnerR = 1005;
  const canalOuterR = 1062;
  const canalMidR = (canalInnerR + canalOuterR) * 0.5;
  const canalWidth = canalOuterR - canalInnerR;

  // ── 1. Grand Circular Painted Canal & Recessed Stone Quay Embankments ──
  const canalWaterGeo = trackGeo(geos, new THREE.RingGeometry(canalInnerR, canalOuterR, 128));
  canalWaterGeo.rotateX(-Math.PI / 2);
  const canalWater = new THREE.Mesh(canalWaterGeo, mats.waterSurface);
  canalWater.position.y = -0.58;
  canalWater.name = 'grand-ring-canal-water';
  group.add(canalWater);

  // Inner & outer stone quay promenade walls rising slightly ABOVE canal water (-0.46 > -0.58)
  for (const quayR of [canalInnerR - 12, canalOuterR + 12]) {
    const quayGeo = trackGeo(geos, new THREE.RingGeometry(quayR - 12, quayR + 12, 128));
    quayGeo.rotateX(-Math.PI / 2);
    const quay = new THREE.Mesh(quayGeo, mats.travertine);
    quay.position.y = -0.46;
    quay.receiveShadow = true;
    group.add(quay);
  }

  // Lush continuous riverfront greenbelt parkway along outer quay
  const bankBeltGeo = trackGeo(geos, new THREE.RingGeometry(canalOuterR + 24, canalOuterR + 58, 128));
  bankBeltGeo.rotateX(-Math.PI / 2);
  const bankBelt = new THREE.Mesh(bankBeltGeo, mats.parkTurf);
  bankBelt.position.y = -0.62;
  bankBelt.receiveShadow = true;
  group.add(bankBelt);

  // Sleek waterfront architectural coping rims framing both Grand Canal quay walls
  for (const rimR of [canalInnerR - 0.9, canalOuterR + 0.9]) {
    const rimGeo = trackGeo(geos, new THREE.RingGeometry(rimR - 0.9, rimR + 0.9, 128));
    rimGeo.rotateX(-Math.PI / 2);
    const rim = new THREE.Mesh(rimGeo, mats.lightFunctionalPath);
    rim.position.y = -0.43;
    group.add(rim);
  }

  // Concentric inner garden-city architectural stone promenade rings linking districts & parks
  for (const [rIn, rOut] of [[492, 520], [742, 768], [964, 986]] as const) {
    const promGeo = trackGeo(geos, new THREE.RingGeometry(rIn, rOut, 112));
    promGeo.rotateX(-Math.PI / 2);
    const prom = new THREE.Mesh(promGeo, mats.sidewalkStone);
    prom.position.y = -0.74;
    prom.receiveShadow = true;
    group.add(prom);
  }

  // Outer metropolitan architectural stone terrace deck anchoring the soaring skyscraper rings
  const metroDeckGeo = trackGeo(geos, new THREE.RingGeometry(1118, 1940, 128));
  metroDeckGeo.rotateX(-Math.PI / 2);
  const metroDeck = new THREE.Mesh(metroDeckGeo, mats.sidewalkStone);
  metroDeck.position.y = -0.76;
  metroDeck.receiveShadow = true;
  group.add(metroDeck);

  // Alternating planted greenbelt corridor rings carved across the outer metropolitan deck
  for (const [rIn, rOut] of [[1240, 1276], [1412, 1450], [1602, 1642], [1810, 1898]] as const) {
    const gBandGeo = trackGeo(geos, new THREE.RingGeometry(rIn, rOut, 112));
    gBandGeo.rotateX(-Math.PI / 2);
    const gBand = new THREE.Mesh(gBandGeo, mats.parkTurf);
    gBand.position.y = -0.68;
    gBand.receiveShadow = true;
    group.add(gBand);
  }

  // ── 2. Inner Landscaped Greenbelt Park Ovals between the 9 Hero Districts ──
  const innerParks = layout.innerParks;
  const ovalGeo = trackGeo(geos, new THREE.CircleGeometry(1, 32));
  ovalGeo.rotateX(-Math.PI / 2);
  const parkMeshes = new THREE.InstancedMesh(ovalGeo, mats.parkTurf, innerParks.length);
  parkMeshes.name = 'garden-city-greenbelt-parks';
  const parkPlazaGeo = trackGeo(geos, new THREE.CircleGeometry(1, 24));
  parkPlazaGeo.rotateX(-Math.PI / 2);
  const parkPlazaMeshes = new THREE.InstancedMesh(parkPlazaGeo, mats.travertine, innerParks.length);
  parkPlazaMeshes.name = 'garden-city-park-clearings';
  const parkCurbGeo = trackGeo(geos, new THREE.RingGeometry(0.92, 1.0, 32));
  parkCurbGeo.rotateX(-Math.PI / 2);
  const parkCurbMeshes = new THREE.InstancedMesh(parkCurbGeo, mats.travertine, innerParks.length);
  parkCurbMeshes.name = 'garden-city-park-curbs';
  const parkPathGeo = trackGeo(geos, new THREE.BoxGeometry(1, 0.08, 1));
  const parkPathMeshes = new THREE.InstancedMesh(parkPathGeo, mats.sidewalkStone, innerParks.length * 2);
  parkPathMeshes.name = 'garden-city-park-paths';
  const parkPondGeo = trackGeo(geos, new THREE.CircleGeometry(1, 24));
  parkPondGeo.rotateX(-Math.PI / 2);
  const pondCount = innerParks.filter((pk) => pk.hasPond).length;
  const parkPondMeshes = new THREE.InstancedMesh(parkPondGeo, mats.waterSurface, pondCount);
  parkPondMeshes.name = 'garden-city-park-ponds';
  let pondCursor = 0;
  const parkDummy = new THREE.Object3D();
  innerParks.forEach((pk, idx) => {
    parkDummy.position.set(pk.x, -0.64, pk.z);
    parkDummy.rotation.set(0, pk.rot, 0);
    parkDummy.scale.set(pk.rx, 1, pk.rz);
    parkDummy.updateMatrix();
    parkMeshes.setMatrixAt(idx, parkDummy.matrix);

    // Sculpted travertine perimeter border framing each botanical garden oval
    parkDummy.position.set(pk.x, -0.56, pk.z);
    parkDummy.updateMatrix();
    parkCurbMeshes.setMatrixAt(idx, parkDummy.matrix);

    // Crosswise stone garden walkways giving every park real architectural structure
    parkDummy.position.set(pk.x, -0.58, pk.z);
    parkDummy.scale.set(pk.rx * 1.92, 1, 7.5);
    parkDummy.updateMatrix();
    parkPathMeshes.setMatrixAt(idx * 2, parkDummy.matrix);
    parkDummy.scale.set(7.5, 1, pk.rz * 1.92);
    parkDummy.updateMatrix();
    parkPathMeshes.setMatrixAt(idx * 2 + 1, parkDummy.matrix);

    // Warm stone garden clearing at the heart of each park oval
    const clearingR = Math.min(pk.rx, pk.rz) * 0.28;
    parkDummy.position.set(pk.x, -0.54, pk.z);
    parkDummy.scale.set(clearingR, 1, clearingR);
    parkDummy.updateMatrix();
    parkPlazaMeshes.setMatrixAt(idx, parkDummy.matrix);

    // Luminous reflecting basin inside open garden parks without an aero-observatory
    if (pk.hasPond) {
      parkDummy.position.set(pk.x, -0.50, pk.z);
      parkDummy.scale.set(pk.pondRadiusM, 1, pk.pondRadiusM);
      parkDummy.updateMatrix();
      parkPondMeshes.setMatrixAt(pondCursor++, parkDummy.matrix);
    }
  });
  [parkMeshes, parkCurbMeshes, parkPlazaMeshes, parkPathMeshes, parkPondMeshes].forEach((im) => {
    im.instanceMatrix.needsUpdate = true;
    im.computeBoundingSphere();
    group.add(im);
  });

  // Sleek autonomous metallic hydro-skimmers gliding along the Grand Ring Canal
  const bargeAngles = [0.42, 1.88, -0.58, -1.92, 2.72];
  for (const ba of bargeAngles) {
    const skimmer = new THREE.Group();
    skimmer.position.set(Math.cos(ba) * canalMidR, -0.35, Math.sin(ba) * canalMidR);
    skimmer.rotation.y = -ba;
    const hull = new THREE.Mesh(trackGeo(geos, new THREE.BoxGeometry(5.6, 0.95, 20.0)), mats.gunmetal);
    const prow = new THREE.Mesh(trackGeo(geos, new THREE.ConeGeometry(3.2, 5.2, 4)), mats.titanium);
    prow.rotation.x = Math.PI * 0.5;
    prow.rotation.y = Math.PI * 0.25;
    prow.scale.set(1.2, 1.0, 0.36);
    prow.position.set(0, 0.05, 11.8);
    const trim = new THREE.Mesh(trackGeo(geos, new THREE.BoxGeometry(5.9, 0.16, 18.8)), mats.neonCyan);
    trim.position.set(0, -0.22, 0);
    const cabin = new THREE.Mesh(trackGeo(geos, new THREE.BoxGeometry(3.8, 1.65, 9.6)), mats.structuralGlass);
    cabin.position.set(0, 1.25, -1.4);
    const roof = new THREE.Mesh(trackGeo(geos, new THREE.BoxGeometry(4.2, 0.28, 10.6)), mats.satinAluminium);
    roof.position.set(0, 2.15, -1.4);
    skimmer.add(hull, prow, trim, cabin, roof);
    group.add(skimmer);
  }

  // Sculptural Suspended Aero-Observatory Pavilions hovering above 4 inner garden clearings
  const aeroIndices = [0, 2, 5, 7];
  const aeroMastGeo = trackGeo(geos, new THREE.CylinderGeometry(1.1, 2.1, 34, 8));
  const aeroRingGeo = trackGeo(geos, new THREE.TorusGeometry(22, 2.6, 8, 28));
  const aeroDeckGeo = trackGeo(geos, new THREE.CylinderGeometry(18, 13, 3.2, 20));
  const aeroDomeGeo = trackGeo(geos, new THREE.SphereGeometry(12, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.5));
  const aeroAccentGeo = trackGeo(geos, new THREE.TorusGeometry(24.2, 0.45, 6, 28));
  for (const pi of aeroIndices) {
    const pk = innerParks[pi];
    if (!pk) continue;
    const ag = new THREE.Group();
    ag.position.set(pk.x, 0, pk.z);
    for (let mi = 0; mi < 3; mi++) {
      const a = (mi / 3) * Math.PI * 2 + pi * 0.4;
      const mast = new THREE.Mesh(aeroMastGeo, mats.satinAluminium);
      mast.position.set(Math.cos(a) * 14, 15.5, Math.sin(a) * 14);
      mast.rotation.z = -Math.cos(a) * 0.22;
      mast.rotation.x = Math.sin(a) * 0.22;
      ag.add(mast);
    }
    const ring = new THREE.Mesh(aeroRingGeo, mats.arcologyCladding);
    ring.rotation.x = Math.PI / 2;
    ring.position.y = 32;
    const deck = new THREE.Mesh(aeroDeckGeo, mats.limestone);
    deck.position.y = 30.8;
    const lawn = new THREE.Mesh(trackGeo(geos, new THREE.CircleGeometry(14.5, 20)), mats.parkTurf);
    lawn.rotation.x = -Math.PI / 2;
    lawn.position.y = 32.6;
    const dome = new THREE.Mesh(aeroDomeGeo, mats.structuralGlass);
    dome.position.y = 32.6;
    const glow = new THREE.Mesh(aeroAccentGeo, pi % 3 === 2 ? mats.neonCyan : mats.lightAccentViolet);
    glow.rotation.x = Math.PI / 2;
    glow.position.y = 30.6;
    ag.add(ring, deck, lawn, dome, glow);
    group.add(ag);
  }

  // Monumental Futuristic Parabolic Arch Bridges across the Grand Ring Canal
  const bridgeArchGeo = trackGeo(geos, new THREE.TorusGeometry((canalWidth + 14) * 0.5, 1.35, 8, 24, Math.PI));
  const cableGeo = trackGeo(geos, new THREE.CylinderGeometry(0.24, 0.24, 1, 6));
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2;
    const bg = new THREE.Group();
    bg.position.set(Math.cos(a) * canalMidR, 0, Math.sin(a) * canalMidR);
    bg.rotation.y = Math.atan2(Math.cos(a), Math.sin(a));
    const bridgeDeck = new THREE.Mesh(trackGeo(geos, new THREE.BoxGeometry(36, 2.2, canalWidth + 18)), mats.limestone);
    bridgeDeck.position.y = 0.6;
    const parapL = new THREE.Mesh(trackGeo(geos, new THREE.BoxGeometry(1.4, 2.6, canalWidth + 16)), mats.travertine);
    parapL.position.set(-17.4, 2.4, 0);
    const parapR = parapL.clone();
    parapR.position.x = 17.4;
    const glowDeck = new THREE.Mesh(
      trackGeo(geos, new THREE.BoxGeometry(0.9, 0.35, canalWidth + 14)),
      i % 2 === 0 ? mats.lightAccentViolet : mats.neonUltraviolet,
    );
    glowDeck.position.y = 1.85;
    bg.add(bridgeDeck, parapL, parapR, glowDeck);
    // Twin soaring parabolic aluminium suspension arches + vertical hanger cables
    for (const sgn of [-1, 1]) {
      const arch = new THREE.Mesh(bridgeArchGeo, mats.satinAluminium);
      arch.rotation.y = Math.PI * 0.5;
      arch.scale.set(1, 0.72, 1);
      arch.position.set(sgn * 16.5, 1.2, 0);
      bg.add(arch);
      for (let ci = -3; ci <= 3; ci++) {
        const zPos = ci * 8.2;
        const archR = (canalWidth + 14) * 0.5;
        const hCable = Math.sqrt(Math.max(0, archR * archR - zPos * zPos)) * 0.72;
        if (hCable < 3) continue;
        const cable = new THREE.Mesh(cableGeo, mats.anodizedAluminium);
        cable.scale.set(1, hCable, 1);
        cable.position.set(sgn * 16.5, 1.2 + hCable * 0.5, zPos);
        bg.add(cable);
      }
    }
    group.add(bg);
  }

  // 4 Monumental Cardinal Gateway Twin-Tower Sky-Arches framing the radial boulevards outside the canal
  const gateTowerGeo = trackGeo(geos, new THREE.CylinderGeometry(16, 24, 152, 8));
  const gateArchGeo = trackGeo(geos, new THREE.TorusGeometry(42, 4.2, 8, 24, Math.PI));
  const gateDeckGeo = trackGeo(geos, new THREE.BoxGeometry(92, 9.5, 18));
  const gateHaloGeo = trackGeo(geos, new THREE.BoxGeometry(88, 0.9, 19.2));
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2;
    const gg = new THREE.Group();
    gg.position.set(Math.cos(a) * 1142, 0, Math.sin(a) * 1142);
    gg.rotation.y = Math.atan2(Math.cos(a), Math.sin(a));
    for (const sgn of [-1, 1]) {
      const tw = new THREE.Mesh(gateTowerGeo, mats.arcologyCladding);
      tw.position.set(sgn * 44, 76, 0);
      const spire = new THREE.Mesh(trackGeo(geos, new THREE.ConeGeometry(8.5, 36, 8)), mats.satinAluminium);
      spire.position.set(sgn * 44, 170, 0);
      gg.add(tw, spire);
    }
    const bridgeDeck = new THREE.Mesh(gateDeckGeo, mats.structuralGlass);
    bridgeDeck.position.set(0, 118, 0);
    const bridgeBand = new THREE.Mesh(gateHaloGeo, i === 3 ? mats.neonCyan : mats.lightAccentViolet);
    bridgeBand.position.set(0, 113, 0);
    const crownArch = new THREE.Mesh(gateArchGeo, mats.satinAluminium);
    crownArch.scale.set(1.06, 0.92, 1);
    crownArch.position.set(0, 134, 0);
    // Anchored structural sky-portal collar & horizontal tie-beams supporting the gateway aperture ring
    const tieBeamGeo = trackGeo(geos, new THREE.BoxGeometry(88, 3.6, 8.2));
    const tieBeam = new THREE.Mesh(tieBeamGeo, mats.satinAluminium);
    tieBeam.position.set(0, 72, 0);
    gg.add(tieBeam);
    const gateBeaconRing = new THREE.Mesh(
      trackGeo(geos, new THREE.TorusGeometry(22, 1.35, 8, 32)),
      mats.satinAluminium,
    );
    gateBeaconRing.position.set(0, 72, 0);
    const gateAccentRing = new THREE.Mesh(
      trackGeo(geos, new THREE.TorusGeometry(20.4, 0.45, 6, 32)),
      i % 2 === 0 ? mats.neonLavender : mats.neonUltraviolet,
    );
    gateAccentRing.position.set(0, 72, 0);
    gg.add(bridgeDeck, bridgeBand, crownArch, gateBeaconRing, gateAccentRing);
    group.add(gg);
  }

  // ── 3 & 4. Authoritative Layer-B Urban Blocks & Inter-Tower Skybridges (single source of truth with physics) ──
  const blocks = layout.urbanBlocks;
  const interSkybridges = layout.interSkybridges;

  const n = blocks.length;
  if (n === 0) return group;

  const ensureStaticUv1 = (geo: THREE.BufferGeometry): THREE.BufferGeometry => {
    const uv = geo.getAttribute('uv');
    if (uv && !geo.getAttribute('uv1')) geo.setAttribute('uv1', uv.clone());
    return geo;
  };
  const boxGeo = ensureStaticUv1(trackGeo(geos, new THREE.BoxGeometry(1, 1, 1)));
  const hexGeo = ensureStaticUv1(trackGeo(geos, new THREE.CylinderGeometry(0.46, 0.58, 1, 6)));
  const ovalCylGeo = ensureStaticUv1(trackGeo(geos, new THREE.CylinderGeometry(0.36, 0.54, 1, 12)));
  const domeGeo = trackGeo(geos, new THREE.SphereGeometry(0.5, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.5));
  const haloGeo = trackGeo(geos, new THREE.TorusGeometry(0.52, 0.022, 6, 24));
  haloGeo.rotateX(Math.PI / 2);
  const pyramidGeo = ensureStaticUv1(trackGeo(geos, new THREE.CylinderGeometry(0.18, 0.68, 1, 4)));
  pyramidGeo.rotateY(Math.PI * 0.25);
  const vaultGeo = trackGeo(geos, new THREE.CylinderGeometry(0.5, 0.5, 1, 12, 1, false, 0, Math.PI));
  vaultGeo.rotateZ(Math.PI * 0.5);
  vaultGeo.rotateY(Math.PI * 0.5);

  const podiums = new THREE.InstancedMesh(boxGeo, mats.limestone, n);
  const shaftsBox = new THREE.InstancedMesh(boxGeo, mats.cityTowerFacade, n * 3);
  const shaftsHex = new THREE.InstancedMesh(hexGeo, mats.arcologyCladding, n * 3);
  const shaftsCurved = new THREE.InstancedMesh(ovalCylGeo, mats.cityTowerFacade, n);
  const pyramids = new THREE.InstancedMesh(pyramidGeo, mats.arcologyCladding, n);
  const vaults = new THREE.InstancedMesh(vaultGeo, mats.ceramicPanel, n);
  const crowns = new THREE.InstancedMesh(boxGeo, mats.compositePanel, n * 2);
  const domes = new THREE.InstancedMesh(domeGeo, mats.structuralGlass, n);
  const halos = new THREE.InstancedMesh(haloGeo, mats.satinAluminium, n);
  const terraces = new THREE.InstancedMesh(boxGeo, mats.parkTurf, n * 2);
  const spires = new THREE.InstancedMesh(hexGeo, mats.satinAluminium, n * 2);
  const accentBands = new THREE.InstancedMesh(boxGeo, mats.lightAccentViolet, n * 2);
  const verticalNeonRibs = new THREE.InstancedMesh(boxGeo, mats.neonUltraviolet, n);
  const crownNeonBeacons = new THREE.InstancedMesh(boxGeo, mats.neonLavender, n);

  const dummy = new THREE.Object3D();
  const zero = new THREE.Matrix4().makeScale(0, 0, 0);
  const tmpTint = new THREE.Color();
  const towerTints = [
    0xf4eee2, // warm ivory ceramic
    0xdcccb6, // pale sandstone / limestone
    0x9aaab9, // muted blue-grey slate
    0x7c828c, // architectural graphite
    0x687b91, // deep midnight blue-slate
    0xe8e3d8, // off-white porcelain panel
    0xb5a694, // warm taupe sandstone
    0x6a8387, // dark teal-slate architectural tone
    0xcdd2d6, // restrained neutral stone-grey
    0x8f7d6c, // muted warm earth umber-stone
  ];
  const podiumTints = [
    0xf0e7d8, // warm limestone
    0xd8cbb6, // sandstone
    0x6a7079, // dark graphite stone
    0xbeb6a8, // honed warm concrete
    0x87939f, // muted blue-grey slate
    0xe3ddd1, // ivory travertine
  ];
  const vaultTints = [
    0xeae2d4, // warm ivory ceramic shell
    0x8796a6, // slate composite
    0xb5a38d, // sandstone composite
    0x636b78, // charcoal slate
    0xcfc7b8, // pale concrete vault
  ];

  for (let i = 0; i < n; i++) {
    shaftsBox.setMatrixAt(i * 3, zero);
    shaftsBox.setMatrixAt(i * 3 + 1, zero);
    shaftsBox.setMatrixAt(i * 3 + 2, zero);
    shaftsHex.setMatrixAt(i * 3, zero);
    shaftsHex.setMatrixAt(i * 3 + 1, zero);
    shaftsHex.setMatrixAt(i * 3 + 2, zero);
    shaftsCurved.setMatrixAt(i, zero);
    pyramids.setMatrixAt(i, zero);
    vaults.setMatrixAt(i, zero);
    crowns.setMatrixAt(i * 2, zero);
    crowns.setMatrixAt(i * 2 + 1, zero);
    domes.setMatrixAt(i, zero);
    halos.setMatrixAt(i, zero);
    terraces.setMatrixAt(i * 2, zero);
    terraces.setMatrixAt(i * 2 + 1, zero);
    spires.setMatrixAt(i * 2, zero);
    spires.setMatrixAt(i * 2 + 1, zero);
    accentBands.setMatrixAt(i * 2, zero);
    accentBands.setMatrixAt(i * 2 + 1, zero);
    verticalNeonRibs.setMatrixAt(i, zero);
    crownNeonBeacons.setMatrixAt(i, zero);
  }

  blocks.forEach((b, idx) => {
    const cosY = Math.cos(b.yaw);
    const sinY = Math.sin(b.yaw);
    const podiumH = b.isInner ? 6.5 : 14 + b.h * 0.06;
    const bodyH = Math.max(10, b.h - podiumH);
    const wallTint = towerTints[(idx * 3 + b.accentType) % towerTints.length];
    const altTint = towerTints[(idx * 3 + b.accentType + 4) % towerTints.length];
    const crownTint = vaultTints[(idx + b.accentType) % vaultTints.length];

    dummy.rotation.set(0, b.yaw, 0);
    dummy.position.set(b.x, podiumH * 0.5, b.z);
    dummy.scale.set(b.w, podiumH, b.d);
    dummy.updateMatrix();
    podiums.setMatrixAt(idx, dummy.matrix);
    podiums.setColorAt(idx, tmpTint.setHex(podiumTints[idx % podiumTints.length]));

    if (b.archetype === 0) {
      // Twisted / Tapered Sculpted Skyscraper (3 rotated setback hexagonal tiers + crown halo)
      for (let tier = 0; tier < 3; tier++) {
        const tf = 1 - tier * 0.2;
        const th = bodyH * (tier === 0 ? 0.44 : tier === 1 ? 0.34 : 0.26);
        const ty = podiumH + (tier === 0 ? th * 0.5 : tier === 1 ? bodyH * 0.42 + th * 0.5 : bodyH * 0.74 + th * 0.5);
        dummy.rotation.set(0, b.yaw + tier * 0.38, 0);
        dummy.position.set(b.x, ty, b.z);
        dummy.scale.set(b.w * 0.76 * tf, th, b.d * 0.76 * tf);
        dummy.updateMatrix();
        shaftsHex.setMatrixAt(idx * 3 + tier, dummy.matrix);
        shaftsHex.setColorAt(idx * 3 + tier, tmpTint.setHex(tier === 1 ? altTint : wallTint));
      }
      dummy.rotation.set(0, b.yaw, 0);
      dummy.position.set(b.x, b.h - 1.5, b.z);
      dummy.scale.set(b.w * 0.44, 1.5, b.d * 0.44);
      dummy.updateMatrix();
      halos.setMatrixAt(idx, dummy.matrix);
      dummy.position.set(b.x, b.h + 15, b.z);
      dummy.scale.set(2.4, 26 + b.h * 0.1, 2.4);
      dummy.updateMatrix();
      spires.setMatrixAt(idx * 2, dummy.matrix);
    } else if (b.archetype === 1) {
      // Terraced Biophilic Research Campus with sky-gardens & glass conservatory dome
      dummy.position.set(b.x, podiumH + bodyH * 0.35, b.z);
      dummy.scale.set(b.w * 0.96, bodyH * 0.7, b.d * 0.92);
      dummy.updateMatrix();
      shaftsBox.setMatrixAt(idx * 3, dummy.matrix);
      shaftsBox.setColorAt(idx * 3, tmpTint.setHex(wallTint));

      dummy.position.set(b.x, podiumH + bodyH * 0.72, b.z);
      dummy.scale.set(b.w * 0.98, 1.4, b.d * 0.94);
      dummy.updateMatrix();
      terraces.setMatrixAt(idx * 2, dummy.matrix);

      dummy.position.set(b.x + cosY * b.w * 0.14, podiumH + bodyH * 0.88, b.z - sinY * b.w * 0.14);
      dummy.scale.set(b.w * 0.62, bodyH * 0.34, b.d * 0.64);
      dummy.updateMatrix();
      shaftsBox.setMatrixAt(idx * 3 + 1, dummy.matrix);
      shaftsBox.setColorAt(idx * 3 + 1, tmpTint.setHex(altTint));

      dummy.position.set(b.x - cosY * b.w * 0.18, podiumH + bodyH * 0.72 + 1.5, b.z + sinY * b.w * 0.18);
      dummy.scale.set(b.w * 0.44, Math.min(18, b.d * 0.38), b.d * 0.44);
      dummy.updateMatrix();
      domes.setMatrixAt(idx, dummy.matrix);
    } else if (b.archetype === 2) {
      // Twin-Tower Skybridge Complex (two asymmetric slender blades linked by 2 glazed bridges!)
      const sep = b.w * 0.27;
      const hA = bodyH * 1.06;
      const hB = bodyH * 0.86;
      dummy.position.set(b.x - cosY * sep, podiumH + hA * 0.5, b.z + sinY * sep);
      dummy.scale.set(b.w * 0.36, hA, b.d * 0.74);
      dummy.updateMatrix();
      shaftsBox.setMatrixAt(idx * 3, dummy.matrix);
      shaftsBox.setColorAt(idx * 3, tmpTint.setHex(wallTint));

      dummy.position.set(b.x + cosY * sep, podiumH + hB * 0.5, b.z - sinY * sep);
      dummy.scale.set(b.w * 0.34, hB, b.d * 0.68);
      dummy.updateMatrix();
      shaftsBox.setMatrixAt(idx * 3 + 1, dummy.matrix);
      shaftsBox.setColorAt(idx * 3 + 1, tmpTint.setHex(altTint));

      // Twin skybridges linking blade A and blade B
      for (let bi = 0; bi < 2; bi++) {
        const by = podiumH + hB * (bi === 0 ? 0.48 : 0.84);
        dummy.position.set(b.x, by, b.z);
        dummy.scale.set(sep * 2.1, 4.4, b.d * 0.32);
        dummy.updateMatrix();
        crowns.setMatrixAt(idx * 2 + bi, dummy.matrix);
        crowns.setColorAt(idx * 2 + bi, tmpTint.setHex(crownTint));
        dummy.position.set(b.x, by - 2.4, b.z);
        dummy.scale.set(sep * 2.1, 0.7, b.d * 0.35);
        dummy.updateMatrix();
        accentBands.setMatrixAt(idx * 2 + bi, dummy.matrix);
      }
      dummy.position.set(b.x - cosY * sep, podiumH + hA + 12, b.z + sinY * sep);
      dummy.scale.set(1.8, 24, 1.8);
      dummy.updateMatrix();
      spires.setMatrixAt(idx * 2, dummy.matrix);
    } else if (b.archetype === 3) {
      // Curved Crescent Sail Tower (aerodynamic tapered curved fuselage + cantilevered sky-deck disc)
      dummy.position.set(b.x, podiumH + bodyH * 0.5, b.z);
      dummy.scale.set(b.w * 0.58, bodyH * 1.04, b.d * 0.88);
      dummy.updateMatrix();
      shaftsCurved.setMatrixAt(idx, dummy.matrix);
      shaftsCurved.setColorAt(idx, tmpTint.setHex(wallTint));

      // Sweeping vertical dorsal spine fin in composite cladding
      dummy.position.set(b.x + cosY * b.w * 0.24, podiumH + bodyH * 0.56, b.z - sinY * b.w * 0.24);
      dummy.scale.set(2.4, bodyH * 1.24, b.d * 0.34);
      dummy.updateMatrix();
      crowns.setMatrixAt(idx * 2, dummy.matrix);
      crowns.setColorAt(idx * 2, tmpTint.setHex(crownTint));

      // Tight architectural crown collar & recessed observation deck ring
      dummy.position.set(b.x, podiumH + bodyH * 0.88, b.z);
      dummy.scale.set(b.w * 0.48, 1.6, b.d * 0.72);
      dummy.updateMatrix();
      halos.setMatrixAt(idx, dummy.matrix);
    } else if (b.archetype === 4) {
      // Cantilevered Sky-Habitat: grounded structural twin-core lifting a balanced sky-deck
      dummy.position.set(b.x, podiumH + bodyH * 0.44, b.z);
      dummy.scale.set(b.w * 0.54, bodyH * 0.88, b.d * 0.58);
      dummy.updateMatrix();
      shaftsHex.setMatrixAt(idx * 3, dummy.matrix);
      shaftsHex.setColorAt(idx * 3, tmpTint.setHex(altTint));

      // Balanced cantilevered sky-volume overhanging cleanly from a solid structural core
      const off = b.w * 0.14;
      dummy.position.set(b.x + cosY * off, podiumH + bodyH * 0.78, b.z - sinY * off);
      dummy.scale.set(b.w * 0.88, Math.max(10, bodyH * 0.34), b.d * 0.72);
      dummy.updateMatrix();
      shaftsBox.setMatrixAt(idx * 3, dummy.matrix);
      shaftsBox.setColorAt(idx * 3, tmpTint.setHex(wallTint));

      // Secondary lower terrace podium counter-balancing the upper overhang
      dummy.position.set(b.x - cosY * off * 0.85, podiumH + bodyH * 0.24, b.z + sinY * off * 0.85);
      dummy.scale.set(b.w * 0.74, bodyH * 0.48, b.d * 0.64);
      dummy.updateMatrix();
      shaftsBox.setMatrixAt(idx * 3 + 1, dummy.matrix);
      shaftsBox.setColorAt(idx * 3 + 1, tmpTint.setHex(crownTint));

      // Crisp underside rim highlighting the cantilevered soffit cleanly
      dummy.position.set(b.x + cosY * off, podiumH + bodyH * 0.61, b.z - sinY * off);
      dummy.scale.set(b.w * 0.9, 0.8, b.d * 0.74);
      dummy.updateMatrix();
      accentBands.setMatrixAt(idx * 2, dummy.matrix);

      // Green sky-park roof garden atop the cantilevered deck
      dummy.position.set(b.x + cosY * off, podiumH + bodyH * 0.96, b.z - sinY * off);
      dummy.scale.set(b.w * 0.78, 1.3, b.d * 0.58);
      dummy.updateMatrix();
      terraces.setMatrixAt(idx * 2, dummy.matrix);
    } else if (b.archetype === 5) {
      // Diagrid Pyramid / Eco-Ziggurat Megastructure with open halo crown & twin antennas
      dummy.position.set(b.x, podiumH + bodyH * 0.52, b.z);
      dummy.scale.set(b.w * 1.05, bodyH * 1.04, b.d * 1.05);
      dummy.updateMatrix();
      pyramids.setMatrixAt(idx, dummy.matrix);
      pyramids.setColorAt(idx, tmpTint.setHex(wallTint));

      dummy.position.set(b.x, podiumH + bodyH * 0.86, b.z);
      dummy.scale.set(b.w * 0.34, 1.4, b.d * 0.34);
      dummy.updateMatrix();
      halos.setMatrixAt(idx, dummy.matrix);

      for (const sgn of [-1, 1]) {
        dummy.position.set(b.x + cosY * sgn * 4.5, podiumH + bodyH + 14, b.z - sinY * sgn * 4.5);
        dummy.scale.set(1.6, 28, 1.6);
        dummy.updateMatrix();
        spires.setMatrixAt(idx * 2 + (sgn > 0 ? 1 : 0), dummy.matrix);
      }
    } else if (b.archetype === 6) {
      // Vaulted Futuristic Civic / Transit Hall
      dummy.position.set(b.x, podiumH + bodyH * 0.34, b.z);
      dummy.scale.set(b.w * 0.92, bodyH * 0.68, b.d * 0.84);
      dummy.updateMatrix();
      shaftsBox.setMatrixAt(idx * 3, dummy.matrix);
      shaftsBox.setColorAt(idx * 3, tmpTint.setHex(wallTint));

      dummy.position.set(b.x, podiumH + bodyH * 0.68, b.z);
      dummy.scale.set(b.w * 0.96, Math.min(20, b.d * 0.46), b.d * 0.86);
      dummy.updateMatrix();
      vaults.setMatrixAt(idx, dummy.matrix);
      vaults.setColorAt(idx, tmpTint.setHex(crownTint));

      dummy.position.set(b.x, podiumH + bodyH * 0.68 + Math.min(20, b.d * 0.46) * 0.52, b.z);
      dummy.scale.set(b.w * 0.72, 1.2, 2.2);
      dummy.updateMatrix();
      accentBands.setMatrixAt(idx * 2, dummy.matrix);
    } else {
      // Needle Spire Triad: 3 slender unequal hexagonal towers on a shared podium
      const triadOff: Array<[number, number, number, number]> = [
        [-b.w * 0.24, -b.d * 0.14, 1.18, 0.34],
        [b.w * 0.22, -b.d * 0.12, 0.92, 0.28],
        [0, b.d * 0.22, 0.74, 0.25],
      ];
      triadOff.forEach(([ox, oz, hMul, wMul], ti) => {
        const wx = b.x + cosY * ox + sinY * oz;
        const wz = b.z - sinY * ox + cosY * oz;
        const th = bodyH * hMul;
        dummy.position.set(wx, podiumH + th * 0.5, wz);
        dummy.scale.set(b.w * wMul, th, b.d * wMul);
        dummy.updateMatrix();
        shaftsHex.setMatrixAt(idx * 3 + ti, dummy.matrix);
        shaftsHex.setColorAt(idx * 3 + ti, tmpTint.setHex(ti === 0 ? wallTint : ti === 1 ? altTint : crownTint));
      });
      dummy.position.set(b.x - cosY * b.w * 0.24 + sinY * -b.d * 0.14, podiumH + bodyH * 1.18 + 14, b.z + sinY * b.w * 0.24 + cosY * -b.d * 0.14);
      dummy.scale.set(1.5, 28, 1.5);
      dummy.updateMatrix();
      spires.setMatrixAt(idx * 2, dummy.matrix);
    }

    // Selective purple/ultraviolet facade channels & lavender crown accents (skyline hierarchy, never every building)
    const hierarchyRoll = (idx * 7 + b.accentType * 3) % 10;
    if (hierarchyRoll < 4 && bodyH >= 24) {
      // Recessed-style thin vertical ultraviolet structural channel along one tower edge
      const sideSign = idx % 2 === 0 ? 1 : -1;
      const ribH = bodyH * (0.48 + (hierarchyRoll % 3) * 0.16);
      const ribY = podiumH + bodyH * (0.28 + (hierarchyRoll % 2) * 0.14) + ribH * 0.5;
      dummy.rotation.set(0, b.yaw, 0);
      dummy.position.set(
        b.x + cosY * sideSign * (b.w * 0.37),
        Math.min(b.h - ribH * 0.5, ribY),
        b.z - sinY * sideSign * (b.w * 0.37),
      );
      dummy.scale.set(0.55, Math.min(ribH, bodyH * 0.78), 0.72);
      dummy.updateMatrix();
      verticalNeonRibs.setMatrixAt(idx, dummy.matrix);
    }
    if ((b.archetype === 0 || b.archetype === 2 || b.archetype === 3 || b.archetype === 5) && idx % 3 === 0) {
      // Crisp selective lavender crown highlight bar establishing tall skyline focal hierarchy
      dummy.rotation.set(0, b.yaw, 0);
      dummy.position.set(b.x, b.h - 0.6, b.z);
      dummy.scale.set(b.w * 0.38, 0.75, 0.9);
      dummy.updateMatrix();
      crownNeonBeacons.setMatrixAt(idx, dummy.matrix);
    }

    aoFootprints.push({ x: b.x, z: b.z, w: b.w * 1.42, d: b.d * 1.42, yaw: b.yaw });
  });

  [
    podiums,
    shaftsBox,
    shaftsHex,
    shaftsCurved,
    pyramids,
    vaults,
    crowns,
    domes,
    halos,
    terraces,
    spires,
    accentBands,
    verticalNeonRibs,
    crownNeonBeacons,
  ].forEach((im) => {
    im.instanceMatrix.needsUpdate = true;
    if (im.instanceColor) im.instanceColor.needsUpdate = true;
    im.computeBoundingSphere();
    group.add(im);
  });

  // Instanced elevated inter-tower skybridges linking outer skyscraper clusters
  if (interSkybridges.length > 0) {
    const sbBody = new THREE.InstancedMesh(boxGeo, mats.structuralGlass, interSkybridges.length);
    const sbTrim = new THREE.InstancedMesh(boxGeo, mats.lightAccentViolet, interSkybridges.length);
    interSkybridges.forEach((sb, i) => {
      const dx = sb.x2 - sb.x1;
      const dz = sb.z2 - sb.z1;
      const len = Math.hypot(dx, dz);
      const yaw = Math.atan2(dx, dz);
      dummy.position.set((sb.x1 + sb.x2) * 0.5, sb.y, (sb.z1 + sb.z2) * 0.5);
      dummy.rotation.set(0, yaw, 0);
      dummy.scale.set(6.4, 5.2, len);
      dummy.updateMatrix();
      sbBody.setMatrixAt(i, dummy.matrix);

      dummy.position.set((sb.x1 + sb.x2) * 0.5, sb.y - 2.9, (sb.z1 + sb.z2) * 0.5);
      dummy.scale.set(6.8, 0.9, len);
      dummy.updateMatrix();
      sbTrim.setMatrixAt(i, dummy.matrix);
    });
    [sbBody, sbTrim].forEach((im) => {
      im.instanceMatrix.needsUpdate = true;
      im.computeBoundingSphere();
      group.add(im);
    });
  }

  return group;
}

/** Layer C — 12 Monumental Arcologies across 4 futuristic megastructure families */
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
    const family = i % 4;
    aoFootprints.push({
      x,
      z,
      w: a.baseRadiusM * 3.2,
      d: a.baseRadiusM * 3.2,
      yaw: -a.angleRad,
    });

    const ag = new THREE.Group();
    ag.position.set(x, 0, z);
    ag.rotation.y = -a.angleRad;

    if (family === 0) {
      // Family 0: Curved Sail Hyper-Spire with soaring parabolic arches & triple glowing halos
      const base = new THREE.Mesh(
        trackGeo(geos, new THREE.CylinderGeometry(a.baseRadiusM * 0.85, a.baseRadiusM * 1.32, 54, 10)),
        mats.limestone,
      );
      base.position.y = 27;
      ag.add(base);
      const shaftH = a.heightM - 62;
      const shaft = new THREE.Mesh(
        trackGeo(geos, new THREE.CylinderGeometry(a.baseRadiusM * 0.3, a.baseRadiusM * 0.74, shaftH, 12)),
        mats.arcologyCladding,
      );
      shaft.position.y = 54 + shaftH * 0.5;
      ag.add(shaft);
      for (let ri = 0; ri < 4; ri++) {
        const ra = (ri / 4) * Math.PI * 2;
        const arch = new THREE.Mesh(
          trackGeo(geos, new THREE.TorusGeometry(a.baseRadiusM * 0.88, 3.2, 8, 24, Math.PI * 0.5)),
          mats.satinAluminium,
        );
        arch.rotation.y = -ra;
        arch.scale.set(1, 3.2, 1);
        arch.position.y = 20;
        ag.add(arch);
      }
      for (const hf of [0.52, 0.76, 0.9]) {
        const halo = new THREE.Mesh(
          trackGeo(geos, new THREE.TorusGeometry(a.baseRadiusM * (0.76 - hf * 0.36), 2.2, 8, 28)),
          accentMat,
        );
        halo.rotation.x = Math.PI / 2;
        halo.position.y = a.heightM * hf;
        ag.add(halo);
      }
      const beacon = new THREE.Mesh(
        trackGeo(geos, new THREE.CylinderGeometry(1.0, 2.8, 68, 8)),
        accentMat,
      );
      beacon.position.y = a.heightM + 26;
      ag.add(beacon);
      beacons.push(beacon);
    } else if (family === 1) {
      // Family 1: Suspended Torus Ring Arcology — 4 leaning anchor mega-piers cradling a hovering sky-city ring
      const pierH = a.heightM * 0.76;
      for (let pi = 0; pi < 4; pi++) {
        const pa = (pi / 4) * Math.PI * 2 + Math.PI * 0.25;
        const pier = new THREE.Mesh(
          trackGeo(geos, new THREE.BoxGeometry(19, pierH, 20)),
          mats.arcologyCladding,
        );
        pier.position.set(Math.cos(pa) * a.baseRadiusM * 0.95, pierH * 0.5, Math.sin(pa) * a.baseRadiusM * 0.95);
        pier.rotation.z = -Math.cos(pa) * 0.14;
        pier.rotation.x = Math.sin(pa) * 0.14;
        ag.add(pier);
      }
      const skyRing = new THREE.Mesh(
        trackGeo(geos, new THREE.TorusGeometry(a.baseRadiusM * 1.12, 12.5, 10, 32)),
        mats.compositePanel,
      );
      skyRing.rotation.x = Math.PI / 2;
      skyRing.position.y = pierH * 0.9;
      ag.add(skyRing);
      const ringGarden = new THREE.Mesh(
        trackGeo(geos, new THREE.TorusGeometry(a.baseRadiusM * 1.12, 6.2, 8, 28)),
        mats.parkTurf,
      );
      ringGarden.rotation.x = Math.PI / 2;
      ringGarden.position.y = pierH * 0.9 + 9.2;
      ag.add(ringGarden);
      const ringGlow = new THREE.Mesh(
        trackGeo(geos, new THREE.TorusGeometry(a.baseRadiusM * 1.24, 1.8, 6, 32)),
        accentMat,
      );
      ringGlow.rotation.x = Math.PI / 2;
      ringGlow.position.y = pierH * 0.9 - 9.0;
      ag.add(ringGlow);
      const coreSpire = new THREE.Mesh(
        trackGeo(geos, new THREE.CylinderGeometry(5.5, 14, a.heightM * 0.98, 10)),
        mats.structuralGlass,
      );
      coreSpire.position.y = a.heightM * 0.49;
      ag.add(coreSpire);
      const beacon = new THREE.Mesh(
        trackGeo(geos, new THREE.CylinderGeometry(1.1, 2.4, 48, 8)),
        accentMat,
      );
      beacon.position.y = a.heightM + 20;
      ag.add(beacon);
      beacons.push(beacon);
    } else if (family === 2) {
      // Family 2: Twin-Blade Sky-Gate Portal with 3 glazed skybridges & soaring crown parabolic arch
      const bladeH = a.heightM * 0.96;
      for (const sgn of [-1, 1]) {
        const blade = new THREE.Mesh(
          trackGeo(geos, new THREE.BoxGeometry(a.baseRadiusM * 0.66, bladeH, a.baseRadiusM * 1.08)),
          mats.cityTowerFacade,
        );
        blade.position.set(sgn * a.baseRadiusM * 0.78, bladeH * 0.5, 0);
        ag.add(blade);
        const cap = new THREE.Mesh(
          trackGeo(geos, new THREE.CylinderGeometry(1.2, a.baseRadiusM * 0.46, 40, 4)),
          mats.bronze,
        );
        cap.rotation.y = Math.PI * 0.25;
        cap.position.set(sgn * a.baseRadiusM * 0.78, bladeH + 20, 0);
        ag.add(cap);
      }
      for (const frac of [0.38, 0.62, 0.84]) {
        const bridge = new THREE.Mesh(
          trackGeo(geos, new THREE.BoxGeometry(a.baseRadiusM * 1.98, 12, a.baseRadiusM * 0.52)),
          mats.structuralGlass,
        );
        bridge.position.set(0, bladeH * frac, 0);
        ag.add(bridge);
      }
      const crownArch = new THREE.Mesh(
        trackGeo(geos, new THREE.TorusGeometry(a.baseRadiusM * 0.78, 4.4, 8, 24, Math.PI)),
        mats.compositePanel,
      );
      crownArch.position.set(0, bladeH - 12, 0);
      ag.add(crownArch);
      const beacon = new THREE.Mesh(
        trackGeo(geos, new THREE.BoxGeometry(a.baseRadiusM * 1.6, 4.8, 7)),
        accentMat,
      );
      beacon.position.set(0, bladeH * 0.88, 0);
      ag.add(beacon);
      beacons.push(beacon);
    } else {
      // Family 3: Colossal Stepped Eco-Pyramid Citadel with 5 planted terraces & corner spires
      const tiers = 5;
      let curY = 0;
      for (let t = 0; t < tiers; t++) {
        const frac = 1 - t * 0.16;
        const tierH = (a.heightM * 0.88) / tiers;
        const span = a.baseRadiusM * frac * 1.88;
        const tierMesh = new THREE.Mesh(
          trackGeo(geos, new THREE.BoxGeometry(span, tierH, span)),
          t % 2 === 0 ? mats.arcologyCladding : mats.limestone,
        );
        tierMesh.position.y = curY + tierH * 0.5;
        ag.add(tierMesh);
        const garden = new THREE.Mesh(
          trackGeo(geos, new THREE.BoxGeometry(span * 1.06, 3.6, span * 1.06)),
          mats.parkTurf,
        );
        garden.position.y = curY + tierH + 1.5;
        ag.add(garden);
        curY += tierH;
      }
      const conservatory = new THREE.Mesh(
        trackGeo(geos, new THREE.SphereGeometry(a.baseRadiusM * 0.44, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.5)),
        mats.structuralGlass,
      );
      conservatory.position.y = curY + 2;
      ag.add(conservatory);
      const beacon = new THREE.Mesh(
        trackGeo(geos, new THREE.CylinderGeometry(1.0, 2.2, 46, 8)),
        accentMat,
      );
      beacon.position.y = curY + 34;
      ag.add(beacon);
      beacons.push(beacon);
    }

    group.add(ag);
  }

  return { group, beacons };
}

/** Build a continuous displaced ridge ring so the horizon reads as natural rolling hills/mountains */
function buildContinuousRidgeRing(
  geos: THREE.BufferGeometry[],
  innerR: number,
  outerR: number,
  segments: number,
  heightBase: number,
  heightAmp: number,
  phase: number,
  mat: THREE.Material,
): THREE.Mesh {
  const geo = new THREE.BufferGeometry();
  const positions: number[] = [];
  const indices: number[] = [];
  const rings = 4; // 0: inner foot, 1: shoulder, 2: crest ridge, 3: outer skirt
  for (let i = 0; i <= segments; i++) {
    const a = (i / segments) * Math.PI * 2;
    const harmonic =
      0.52 +
      0.28 * Math.sin(a * 5 + phase) +
      0.19 * Math.cos(a * 9 - phase * 1.4) +
      0.14 * Math.sin(a * 17 + phase * 0.7);
    const crestH = heightBase + harmonic * heightAmp;
    const cosA = Math.cos(a);
    const sinA = Math.sin(a);
    for (let r = 0; r < rings; r++) {
      const t = r / (rings - 1);
      const rad = innerR + (outerR - innerR) * t;
      const profile = r === 0 ? -4 : r === 1 ? crestH * 0.62 : r === 2 ? crestH : -10;
      positions.push(cosA * rad, profile, sinA * rad);
    }
  }
  for (let i = 0; i < segments; i++) {
    for (let r = 0; r < rings - 1; r++) {
      const a = i * rings + r;
      const b = a + 1;
      const c = a + rings;
      const d = c + 1;
      indices.push(a, c, b, b, c, d);
    }
  }
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  trackGeo(geos, geo);
  return new THREE.Mesh(geo, mat);
}

/** Layer D — Continuous Sculpted Basin Foothills, Alpine Ridges & Horizon Silhouettes */
function buildHorizonLayerD(
  geos: THREE.BufferGeometry[],
  mats: NocturneMaterialLibrary,
  rng: () => number,
): THREE.Group {
  const group = new THREE.Group();
  group.name = 'megacity-layer-d-horizon';

  // Inner soft sage rolling foothill band clearly framing the outer arcologies from aerial views
  const foothills = buildContinuousRidgeRing(geos, 1960, 2540, 96, 92, 195, 0.4, mats.parkTurf);
  foothills.name = 'horizon-rolling-foothills';
  group.add(foothills);

  // Outer misty painted alpine mountain range enclosing the basin
  const mountains = buildContinuousRidgeRing(geos, 2360, 3380, 120, 175, 380, 1.9, mats.horizonRidge);
  mountains.name = 'horizon-mountain-range';
  group.add(mountains);

  // Stepped distant skyline clusters nestled gracefully in the foothill valleys
  const monoGeo = trackGeo(geos, new THREE.BoxGeometry(1, 1, 1));
  const monoCount = 36;
  const monoliths = new THREE.InstancedMesh(monoGeo, mats.distantMonolith, monoCount);
  const dummy = new THREE.Object3D();
  const monoTint = new THREE.Color();
  const monoPalette = [0xf2f6fb, 0xe6ecf4, 0xf0ece5, 0xe0e8f0];
  for (let i = 0; i < monoCount; i++) {
    const a = (i / monoCount) * Math.PI * 2 + (rng() - 0.5) * 0.08;
    const dist = 2320 + rng() * 260;
    const w = 52 + rng() * 48;
    const d = 48 + rng() * 44;
    const h = 115 + rng() * 175;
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

interface RadialCapsuleHandle {
  obj: THREE.Group;
  angle: number;
  t: number;
  speed: number;
  dir: 1 | -1;
}

/** Concentric elevated mag-lev tracks, architectural transit hubs, radial hyper-viaducts & aerial shuttles */
function buildElevatedTransitSystem(
  geos: THREE.BufferGeometry[],
  mats: NocturneMaterialLibrary,
): {
  group: THREE.Group;
  pods: TransitPodHandle[];
  shuttles: AerialShuttleHandle[];
  radialCapsules: RadialCapsuleHandle[];
} {
  const group = new THREE.Group();
  group.name = 'megacity-elevated-transit';
  const pods: TransitPodHandle[] = [];
  const shuttles: AerialShuttleHandle[] = [];
  const radialCapsules: RadialCapsuleHandle[] = [];

  const hubDeckGeo = trackGeo(geos, new THREE.BoxGeometry(72, 4.8, 28));
  const hubCanopyGeo = trackGeo(geos, new THREE.CylinderGeometry(16.5, 16.5, 68, 14, 1, false, 0, Math.PI));
  hubCanopyGeo.rotateZ(Math.PI * 0.5);
  const hubPylonGeo = trackGeo(geos, new THREE.BoxGeometry(6.2, 1, 10.5));
  const hubGlowGeo = trackGeo(geos, new THREE.BoxGeometry(72, 1.1, 29.0));

  for (const ring of ELEVATED_TRANSIT_RINGS) {
    const accentMat = pickNeonMat(mats, ring.accent);
    // Double-track sculpted limestone elevated viaduct deck ring
    const deck = new THREE.Mesh(
      trackGeo(geos, new THREE.TorusGeometry(ring.radiusM, ring.widthM * 0.56, 6, 96)),
      mats.limestone,
    );
    deck.rotation.x = Math.PI / 2;
    deck.position.y = ring.elevationY;
    deck.scale.set(1, 1, 0.36);
    group.add(deck);

    // Parallel twin glowing mineral induction guide rails
    for (const rOff of [-2.4, 2.4]) {
      const rail = new THREE.Mesh(
        trackGeo(geos, new THREE.TorusGeometry(ring.radiusM + rOff, 0.58, 6, 96)),
        accentMat,
      );
      rail.rotation.x = Math.PI / 2;
      rail.position.y = ring.elevationY + 2.2;
      group.add(rail);
    }

    // Instanced structural limestone piers down to ground datum Y = 0
    const pierCount = Math.round(ring.radiusM / 56);
    const pierGeo = trackGeo(geos, new THREE.CylinderGeometry(1.9, 2.8, ring.elevationY, 8));
    const piers = new THREE.InstancedMesh(pierGeo, mats.limestone, pierCount);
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

    // 8 Architectural Futuristic Elevated Transit Hubs evenly spaced around each ring
    for (let hi = 0; hi < 8; hi++) {
      const ha = (hi / 8) * Math.PI * 2 + (ring.radiusM > 1200 ? Math.PI / 8 : 0);
      const hg = new THREE.Group();
      hg.position.set(Math.cos(ha) * ring.radiusM, 0, Math.sin(ha) * ring.radiusM);
      hg.rotation.y = -ha + Math.PI * 0.5;
      const plat = new THREE.Mesh(hubDeckGeo, mats.satinAluminium);
      plat.position.y = ring.elevationY + 1.2;
      const canopy = new THREE.Mesh(hubCanopyGeo, mats.layeredGlassFacade);
      canopy.position.y = ring.elevationY + 3.2;
      const glow = new THREE.Mesh(hubGlowGeo, accentMat);
      glow.position.y = ring.elevationY - 0.6;
      hg.add(plat, canopy, glow);
      for (const sx of [-19, 19]) {
        const pylon = new THREE.Mesh(hubPylonGeo, mats.districtFacades['central-nexus']);
        pylon.scale.set(1, ring.elevationY + 1.2, 1);
        pylon.position.set(sx, (ring.elevationY + 1.2) * 0.5, 0);
        hg.add(pylon);
      }
      group.add(hg);
    }

    // Streamlined articulated mag-lev carriages with tapered nose cones & panoramic windows
    const chassisGeo = trackGeo(geos, new THREE.BoxGeometry(5.0, 1.3, 25));
    const bodyGeo = trackGeo(geos, new THREE.BoxGeometry(5.4, 2.7, 21));
    const glassGeo = trackGeo(geos, new THREE.BoxGeometry(5.52, 1.18, 18.2));
    const noseGeo = trackGeo(geos, new THREE.ConeGeometry(2.9, 5.2, 6));
    noseGeo.rotateX(Math.PI * 0.5);
    const stripeGeo = trackGeo(geos, new THREE.BoxGeometry(5.58, 0.42, 21));
    for (let p = 0; p < ring.podCount; p++) {
      const pod = new THREE.Group();
      const chassis = new THREE.Mesh(chassisGeo, mats.carbonComposite);
      chassis.position.y = -1.2;
      const body = new THREE.Mesh(bodyGeo, mats.transitPodBody);
      body.position.y = 0.55;
      const glass = new THREE.Mesh(glassGeo, mats.reflectiveGlass);
      glass.position.y = 0.85;
      const stripe = new THREE.Mesh(stripeGeo, accentMat);
      stripe.position.y = -0.35;
      const noseF = new THREE.Mesh(noseGeo, mats.polishedMetalTrim);
      noseF.position.set(0, 0.25, 12.6);
      const noseB = new THREE.Mesh(noseGeo, mats.polishedMetalTrim);
      noseB.rotation.y = Math.PI;
      noseB.position.set(0, 0.25, -12.6);
      pod.add(chassis, body, glass, stripe, noseF, noseB);
      group.add(pod);
      pods.push({
        obj: pod,
        radiusM: ring.radiusM,
        elevationY: ring.elevationY + 4.4,
        angle: (p / ring.podCount) * Math.PI * 2,
        speedRadPerSec: ring.speedRadPerSec,
        direction: ring.direction,
      });
    }
  }

  // 4 High-Elevation Radial Hyper-Transit Viaducts linking Outer Arcologies straight to Inner Loop
  const hyperGeo = trackGeo(geos, new THREE.BoxGeometry(9.2, 2.8, 980));
  const hyperRailGeo = trackGeo(geos, new THREE.BoxGeometry(0.85, 0.7, 980));
  const hyperPierGeo = trackGeo(geos, new THREE.CylinderGeometry(1.6, 2.6, 54, 8));
  const capBodyGeo = trackGeo(geos, new THREE.CapsuleGeometry(2.1, 14, 4, 8));
  capBodyGeo.rotateX(Math.PI * 0.5);
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2;
    const vg = new THREE.Group();
    vg.position.set(Math.cos(a) * 1430, 0, Math.sin(a) * 1430);
    vg.rotation.y = Math.atan2(Math.cos(a), Math.sin(a));
    const deck = new THREE.Mesh(hyperGeo, mats.satinAluminium);
    deck.position.y = 54;
    const rail = new THREE.Mesh(hyperRailGeo, i === 3 ? mats.neonCyan : mats.lightAccentViolet);
    rail.position.y = 55.8;
    vg.add(deck, rail);
    for (let pz = -420; pz <= 420; pz += 140) {
      if (Math.abs(pz + 398) < 55) continue; // clear Grand Canal water channel
      const pier = new THREE.Mesh(hyperPierGeo, mats.limestone);
      pier.position.set(0, 27, pz);
      vg.add(pier);
    }
    group.add(vg);
    // Two opposing animated hyper-capsules cruising along each radial express viaduct
    for (const dir of [1, -1] as const) {
      const cg = new THREE.Group();
      const shell = new THREE.Mesh(capBodyGeo, mats.transitPodBody);
      const band = new THREE.Mesh(trackGeo(geos, new THREE.BoxGeometry(4.4, 0.5, 11)), dir > 0 ? mats.neonLavender : mats.neonUltraviolet);
      cg.add(shell, band);
      group.add(cg);
      radialCapsules.push({
        obj: cg,
        angle: a,
        t: dir > 0 ? 0.18 + i * 0.14 : 0.82 - i * 0.11,
        speed: 0.085 + i * 0.008,
        dir,
      });
    }
  }

  // 26 Streamlined Twin-Fin Aerial Shuttles soaring along two organized orbital sky-lanes
  const shuttleFuselageGeo = trackGeo(geos, new THREE.ConeGeometry(1.7, 13.5, 8));
  shuttleFuselageGeo.rotateX(Math.PI * 0.5);
  const shuttleWingGeo = trackGeo(geos, new THREE.BoxGeometry(8.8, 0.32, 3.6));
  const beaconGeo = trackGeo(geos, new THREE.SphereGeometry(0.55, 8, 6));
  for (let s = 0; s < 26; s++) {
    const g = new THREE.Group();
    const hull = new THREE.Mesh(shuttleFuselageGeo, mats.satinAluminium);
    const wing = new THREE.Mesh(shuttleWingGeo, mats.gunmetal);
    wing.position.set(0, -0.1, -1.2);
    const nav = new THREE.Mesh(
      beaconGeo,
      s % 4 === 0 ? mats.neonCyan : s % 4 === 3 ? mats.neonAmber : mats.neonLavender,
    );
    nav.position.set(0, -0.5, -2.5);
    g.add(hull, wing, nav);
    group.add(g);
    shuttles.push({
      obj: g,
      radiusM: s < 13 ? 520 + (s % 5) * 140 : 1180 + (s % 4) * 190,
      elevationY: s < 13 ? 132 + (s % 4) * 24 : 185 + (s % 4) * 26,
      angle: (s / 26) * Math.PI * 2,
      speedRadPerSec: (0.018 + (s % 3) * 0.009) * (s % 2 === 0 ? 1 : -1),
      bobPhase: s * 0.9,
    });
  }

  return { group, pods, shuttles, radialCapsules };
}

interface PedestrianAgent {
  startX: number;
  startZ: number;
  endX: number;
  endZ: number;
  lengthM: number;
  progress: number;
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
    const hostSpec = MEGABUILDING_SPECS.find((building) => building.districtId === district.id);
    const count =
      district.id === 'central-nexus' ? 14 : district.id === 'the-academy' ? 12 : 8;
    const agents: PedestrianAgent[] = [];
    let maxDistanceFromCenter = 0;
    const lanes = CIVIC_PLAZA_LAYOUT.pedestrianLanes;

    // Populate only the two protected civic-plaza walking lanes. The previous
    // district-centred circular orbits crossed vehicle roads and looked like
    // pedestrians were walking on moving treadmills in traffic.
    if (hostSpec) {
      for (let i = 0; i < count; i++) {
        const laneX = lanes.laneX[i % lanes.laneX.length];
        const start = civicPlazaLocalToWorld(hostSpec, laneX, lanes.startZ);
        const end = civicPlazaLocalToWorld(hostSpec, laneX, lanes.endZ);
        const lengthM = Math.hypot(end.x - start.x, end.z - start.z);
        const progress = ((Math.floor(i / lanes.laneX.length) + 0.5) /
          Math.ceil(count / lanes.laneX.length));
        maxDistanceFromCenter = Math.max(
          maxDistanceFromCenter,
          Math.hypot(start.x - center.x, start.z - center.z),
          Math.hypot(end.x - center.x, end.z - center.z),
        );
        agents.push({
          startX: start.x,
          startZ: start.z,
          endX: end.x,
          endZ: end.z,
          lengthM,
          progress,
          speed: 0.65 + rng() * 0.35,
          heightScale: 0.9 + rng() * 0.16,
          dir: rng() > 0.5 ? 1 : -1,
        });
      }
    }

    // Static bounds include the complete entrance apron, regardless of which
    // side of the building the plaza occupies, so no lane is prematurely culled.
    const bounds = new THREE.Sphere(
      new THREE.Vector3(center.x, 0.95, center.z),
      Math.max(8, maxDistanceFromCenter + 3.0),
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
  lanternMat: THREE.MeshStandardMaterial;
}

interface StreetKineticHandle {
  ring: THREE.Mesh;
  baseY: number;
  phase: number;
  speed: number;
}

interface StreetHoloHandle {
  halo: THREE.Mesh;
  baseY: number;
  phase: number;
}

interface StreetHoverShuttle {
  obj: THREE.Group;
  sx: number;
  sz: number;
  ex: number;
  ez: number;
  yaw: number;
  t: number;
  speed: number;
  laneOffsetX: number;
  laneOffsetZ: number;
}

interface SharedPlazaGeometries {
  bollardGeo: THREE.CylinderGeometry;
  bollardCapGeo: THREE.CylinderGeometry;
  rippleGeo: THREE.RingGeometry;
  plinthSculpGeo: THREE.CylinderGeometry;
  spireSculpGeo: THREE.CylinderGeometry;
  sculpRingGeo: THREE.TorusGeometry;
  holoHaloGeo: THREE.TorusGeometry;
}

/** Build futuristic civic arrival plaza (paving, kinetic reflecting pools, holo displays, gardens, glass colonnades & benches) outside a building entrance */
function buildCivicEntrancePlaza(
  spec: MegabuildingSpec,
  mats: NocturneMaterialLibrary,
  disposables: Array<{ dispose: () => void }>,
  sharedKit: ArchitectureKitResources,
  plazaBatcher: InteriorInstanceBatcher,
  sharedPlazaGeos: SharedPlazaGeometries,
): {
  group: THREE.Group;
  ripple: THREE.Mesh | null;
  secondaryRipples: THREE.Mesh[];
  kineticRings: StreetKineticHandle[];
  holoHalos: StreetHoloHandle[];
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
  plazaBatcher.addBox(unitBox, mats.sidewalkStone, spec.widthM + apron.extraWidthM, apron.heightM, apron.depthM, 0, apron.centerY, apron.centerZ, {
    ...parentOpts,
    castShadow: false,
    receiveShadow: true,
  });
  // Wide central ceremonial honed-slate promenade leading straight into doors
  plazaBatcher.addBox(unitBox, mats.travertine, promenade.w, promenade.h, promenade.d, 0, promenade.centerY, promenade.centerZ, {
    ...parentOpts,
    castShadow: false,
    receiveShadow: true,
  });
  // Subtle precision architectural paving joints along central promenade (instanced globally)
  for (const pz of pavingJointZ) {
    plazaBatcher.addBox(unitBox, mats.sidewalkStone, promenade.w, 0.025, 0.08, 0, 0.205, pz, {
      ...parentOpts,
      castShadow: false,
      receiveShadow: true,
    });
  }

  // Recessed luminous promenade edge guide strips & futuristic flanking path bollards (clear of |plazaX| < 7.25)
  const { bollardGeo, bollardCapGeo, rippleGeo, plinthSculpGeo, spireSculpGeo, sculpRingGeo, holoHaloGeo } = sharedPlazaGeos;
  const accentMatHex = DISTRICT_ART_DIRECTION[spec.districtId].accentHexLight;
  // Reuse the shared catalog district accent material instead of allocating 9 duplicate materials
  const distAccentMat = mats.districtAccents[spec.districtId];
  for (const sgn of [-1, 1]) {
    plazaBatcher.addBox(unitBox, mats.neonUltraviolet, 0.09, 0.04, promenade.d - 2, sgn * 7.12, 0.225, promenade.centerZ, {
      ...parentOpts,
      castShadow: false,
      receiveShadow: false,
    });
    for (const bz of CIVIC_PLAZA_LAYOUT.pathBollards.z) {
      const bx = sgn * CIVIC_PLAZA_LAYOUT.pathBollards.offsetX;
      plazaBatcher.addBox(bollardGeo, mats.gunmetal, 1, 1, 1, bx, 0.56, bz, {
        ...parentOpts,
        castShadow: false,
        receiveShadow: true,
      });
      plazaBatcher.addBox(bollardCapGeo, distAccentMat, 1, 1, 1, bx, 1.08, bz, {
        ...parentOpts,
        castShadow: false,
        receiveShadow: false,
      });
    }
  }

  // Twin flanking architectural reflecting pools: hollow travertine stone rim, glowing trim, cerulean water & kinetic hydro-sculptures
  const secondaryRipples: THREE.Mesh[] = [];
  const kineticRings: StreetKineticHandle[] = [];
  const holoHalos: StreetHoloHandle[] = [];
  for (const pool of pools) {
    const rimX = (pool.curbW - pool.waterW) * 0.5;
    const rimZ = (pool.curbD - pool.waterD) * 0.5;
    // 4 perimeter rim rails matching the exact curbW × curbD × curbH physics footprint
    for (const sgn of [-1, 1]) {
      plazaBatcher.addBox(unitBox, mats.travertine, pool.curbW, pool.curbH, rimZ, pool.plazaX, pool.curbCenterY, pool.plazaZ + sgn * (pool.waterD + rimZ) * 0.5, {
        ...parentOpts,
        castShadow: true,
        receiveShadow: true,
      });
      plazaBatcher.addBox(unitBox, mats.travertine, rimX, pool.curbH, pool.waterD, pool.plazaX + sgn * (pool.waterW + rimX) * 0.5, pool.curbCenterY, pool.plazaZ, {
        ...parentOpts,
        castShadow: true,
        receiveShadow: true,
      });
      // Continuous recessed under-rim cyan architectural waterline accent (all 4 inner edges)
      plazaBatcher.addBox(unitBox, mats.neonCyan, pool.waterW, 0.05, 0.07, pool.plazaX, 0.24, pool.plazaZ + sgn * (pool.waterD * 0.5 - 0.02), {
        ...parentOpts,
        castShadow: false,
        receiveShadow: false,
      });
      plazaBatcher.addBox(unitBox, mats.neonCyan, 0.07, 0.05, pool.waterD, pool.plazaX + sgn * (pool.waterW * 0.5 - 0.02), 0.24, pool.plazaZ, {
        ...parentOpts,
        castShadow: false,
        receiveShadow: false,
      });
    }
    // Pale sunlit stone basin floor resting directly below the transparent cerulean water surface
    plazaBatcher.addBox(unitBox, mats.sidewalkStone, pool.waterW + 0.12, 0.06, pool.waterD + 0.12, pool.plazaX, pool.waterCenterY - pool.waterH * 0.5 + 0.03, pool.plazaZ, {
      ...parentOpts,
      castShadow: false,
      receiveShadow: true,
    });
    // Luminous cerulean water volume flush inside the hollow travertine rim (top y = 0.18 < rim top y = 0.27)
    plazaBatcher.addBox(unitBox, mats.waterSurface, pool.waterW, pool.waterH, pool.waterD, pool.plazaX, pool.waterCenterY, pool.plazaZ, {
      ...parentOpts,
      castShadow: false,
      receiveShadow: true,
    });

    // Sculptural kinetic hydro-light installation anchored safely inside each water basin
    const scPlinth = new THREE.Mesh(plinthSculpGeo, mats.titanium);
    scPlinth.position.set(pool.plazaX, 0.34, pool.plazaZ);
    pg.add(scPlinth);
    const scSpire = new THREE.Mesh(spireSculpGeo, mats.structuralGlass);
    scSpire.position.set(pool.plazaX, 2.55, pool.plazaZ);
    pg.add(scSpire);
    const scRing = new THREE.Mesh(sculpRingGeo, pool.plazaX < 0 ? mats.titanium : distAccentMat);
    scRing.position.set(pool.plazaX, 3.1, pool.plazaZ);
    scRing.rotation.set(0.55, 0, pool.plazaX < 0 ? 0.32 : -0.32);
    pg.add(scRing);
    kineticRings.push({
      ring: scRing,
      baseY: 3.1,
      phase: (pool.plazaX < 0 ? 0 : 1.7) + spec.worldCenterX * 0.01,
      speed: pool.plazaX < 0 ? 0.42 : -0.36,
    });

    const poolRippleY = getCivicPlazaWaterSurfaceY(pool);
    const rMesh = new THREE.Mesh(rippleGeo, mats.fountainRipple);
    rMesh.rotation.x = -Math.PI / 2;
    rMesh.position.set(pool.plazaX, poolRippleY, pool.plazaZ);
    pg.add(rMesh);
    if (!ripple && pool.plazaX < 0) {
      ripple = rMesh;
    } else {
      secondaryRipples.push(rMesh);
    }
  }
  for (const lawn of lawnStrips) {
    plazaBatcher.addBox(unitBox, mats.parkTurf, lawn.w, lawn.h, lawn.d, lawn.plazaX, lawn.centerY, lawn.plazaZ, {
      ...parentOpts,
      castShadow: false,
      receiveShadow: true,
    });
    // Low brushed-titanium landscape edging framing each integrated plaza garden
    for (const sgn of [-1, 1]) {
      plazaBatcher.addBox(unitBox, mats.titanium, lawn.w + 0.3, 0.16, 0.24, lawn.plazaX, 0.12, lawn.plazaZ + sgn * (lawn.d * 0.5), {
        ...parentOpts,
        castShadow: false,
        receiveShadow: true,
      });
    }
  }

  // Tiered futuristic integrated garden planters (titanium rims, glowing under-lighting, shrubs & multi-tiered trees)
  for (const planter of planters) {
    const sgn = planter.plazaX < 0 ? -1 : 1;
    plazaBatcher.addBox(unitBox, mats.travertine, planter.w, planter.h, planter.d, planter.plazaX, planter.h * 0.5, planter.plazaZ, {
      ...parentOpts,
      castShadow: true,
      receiveShadow: true,
    });
    plazaBatcher.addBox(unitBox, mats.titanium, planter.w + 0.28, 0.14, planter.d + 0.28, planter.plazaX, planter.h + 0.04, planter.plazaZ, {
      ...parentOpts,
      castShadow: false,
      receiveShadow: true,
    });
    plazaBatcher.addBox(unitBox, distAccentMat, planter.w + 0.16, 0.06, planter.d + 0.16, planter.plazaX, 0.1, planter.plazaZ, {
      ...parentOpts,
      castShadow: false,
      receiveShadow: false,
    });
    // Low integrated shrubbery mound softening the planter base
    plazaBatcher.addBox(unitDodec, mats.parkTurf, 2.7, 0.95, 2.7, planter.plazaX, planter.h + 0.42, planter.plazaZ, {
      ...parentOpts,
      castShadow: false,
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

  // Glass-covered side walkway colonnade canopies framing outer plaza lawns (overhead clear at 4.6m, zero path obstruction)
  for (const sgn of [-1, 1]) {
    const cx = sgn * 29.8;
    const canopyD = 20.0;
    const cz = 25.0;
    plazaBatcher.addBox(unitBox, mats.structuralGlass, 4.6, 0.16, canopyD, cx, 4.65, cz, {
      ...parentOpts,
      castShadow: false,
      receiveShadow: false,
    });
    plazaBatcher.addBox(unitBox, mats.titanium, 4.85, 0.18, 0.22, cx, 4.7, cz - canopyD * 0.5, {
      ...parentOpts,
      castShadow: false,
      receiveShadow: false,
    });
    plazaBatcher.addBox(unitBox, mats.titanium, 4.85, 0.18, 0.22, cx, 4.7, cz + canopyD * 0.5, {
      ...parentOpts,
      castShadow: false,
      receiveShadow: false,
    });
    for (const pz of [16, 25, 34]) {
      plazaBatcher.addBox(unitBox, mats.titanium, 0.24, 4.65, 0.24, cx + sgn * 2.0, 2.32, pz, {
        ...parentOpts,
        castShadow: true,
        receiveShadow: true,
      });
      plazaBatcher.addBox(unitBox, mats.titanium, 0.24, 4.65, 0.24, cx - sgn * 2.0, 2.32, pz, {
        ...parentOpts,
        castShadow: true,
        receiveShadow: true,
      });
      plazaBatcher.addBox(unitBox, mats.anodizedAluminium, 4.65, 0.24, 0.26, cx, 4.55, pz, {
        ...parentOpts,
        castShadow: false,
        receiveShadow: false,
      });
    }
    // Elevated terrace timber overlook strip & glass balustrade framing far outer flank
    plazaBatcher.addBox(unitBox, mats.warmTimber, 3.6, 0.48, 16.0, sgn * 41.5, 0.26, 25.0, {
      ...parentOpts,
      castShadow: true,
      receiveShadow: true,
    });
    plazaBatcher.addBox(unitBox, mats.clearGlass, 0.12, 1.05, 16.0, sgn * 43.2, 0.98, 25.0, {
      ...parentOpts,
      castShadow: false,
      receiveShadow: false,
    });
  }

  // Architectural Holographic Wayfinding & Interactive Information Monoliths flanking promenade entry (x = ±10.6, z = 43.5 — clear outside doors & paths!)
  const holoTex = makeSignageTexture(
    spec.name.toUpperCase(),
    `${spec.floors.length} LEVELS · MAGLEV & PRT ACCESS`,
    accentMatHex,
  );
  const holoMat = new THREE.MeshStandardMaterial({
    map: holoTex,
    emissive: new THREE.Color('#c8ecff'),
    emissiveMap: holoTex,
    emissiveIntensity: 0.56,
    roughness: 0.14,
    metalness: 0.3,
    transparent: true,
    depthWrite: false,
    opacity: 0.9,
  });
  disposables.push(holoTex, holoMat);
  for (const sgn of [-1, 1]) {
    const hx = sgn * 10.6;
    const hz = 43.5;
    plazaBatcher.addBox(unitBox, mats.titanium, 2.25, 0.24, 0.95, hx, 0.12, hz, {
      ...parentOpts,
      castShadow: true,
      receiveShadow: true,
    });
    plazaBatcher.addBox(unitBox, mats.gunmetal, 1.92, 3.1, 0.34, hx, 1.68, hz, {
      ...parentOpts,
      castShadow: true,
      receiveShadow: true,
    });
    plazaBatcher.addBox(unitBox, distAccentMat, 0.08, 3.0, 0.1, hx - 1.0, 1.68, hz, {
      ...parentOpts,
      castShadow: false,
      receiveShadow: false,
    });
    plazaBatcher.addBox(unitBox, distAccentMat, 0.08, 3.0, 0.1, hx + 1.0, 1.68, hz, {
      ...parentOpts,
      castShadow: false,
      receiveShadow: false,
    });
    plazaBatcher.addBox(unitBox, mats.titanium, 2.38, 0.12, 0.56, hx, 3.28, hz, {
      ...parentOpts,
      castShadow: false,
      receiveShadow: false,
    });
    for (const faceDir of [1, -1]) {
      const scr = new THREE.Mesh(sharedKit.geos.plane, holoMat);
      scr.scale.set(1.74, 2.25, 1);
      scr.position.set(hx, 1.82, hz + faceDir * 0.2);
      scr.rotation.y = faceDir > 0 ? 0 : Math.PI;
      pg.add(scr);
    }
    const halo = new THREE.Mesh(holoHaloGeo, distAccentMat);
    halo.rotation.x = Math.PI * 0.5;
    halo.position.set(hx, 3.65, hz);
    pg.add(halo);
    holoHalos.push({
      halo,
      baseY: 3.65,
      phase: sgn > 0 ? 0.6 : 2.1,
    });
  }

  // Crafted exterior plaza benches: slatted timber seat, bronze legs, titanium edge cap & low backrest
  for (const bench of benches) {
    plazaBatcher.addBox(unitBox, mats.warmTimber, bench.w, 0.12, bench.d, bench.plazaX, bench.h - 0.06, bench.plazaZ, {
      ...parentOpts,
      castShadow: true,
      receiveShadow: true,
    });
    plazaBatcher.addBox(unitBox, mats.neonCyan, 0.05, 0.04, bench.d - 0.2, bench.plazaX + (bench.plazaX < 0 ? 0.42 : -0.42), 0.18, bench.plazaZ, {
      ...parentOpts,
      castShadow: false,
      receiveShadow: false,
    });
    for (const sgn of [-1, 1]) {
      plazaBatcher.addBox(unitBox, mats.bronze, bench.w * 0.86, bench.h - 0.12, 0.18, bench.plazaX, (bench.h - 0.12) * 0.5, bench.plazaZ + sgn * (bench.d * 0.36), {
        ...parentOpts,
        castShadow: false,
        receiveShadow: true,
      });
    }
    const backSide = bench.plazaX < 0 ? -0.34 : 0.34;
    plazaBatcher.addBox(unitBox, mats.warmTimber, 0.09, 0.36, bench.d, bench.plazaX + backSide, bench.h + 0.14, bench.plazaZ, {
      ...parentOpts,
      castShadow: false,
      receiveShadow: true,
    });
  }

  let parkAmbient: ParkAmbientHandles | null = null;
  const plazaInteractables: THREE.Mesh[] = [];

  // Draftwork Park — reuses existing Commons Garden Courtyard & Gathering Plaza assets
  if (spec.districtId === 'commons') {
    // Reuse the canonical pool ripples created from CIVIC_PLAZA_LAYOUT.
    // Creating a second pair at the same coordinates caused coplanar overlap
    // (z-fighting) and made the water read as a clipped/half-rendered fountain.
    const rippleSouth = ripple;
    const rippleNorth = secondaryRipples[0] ?? null;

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

    if (rippleSouth && rippleNorth) {
      parkAmbient = { rippleSouth, rippleNorth, breezeCrowns, lanternMat: mats.lightPrimaryWarm };
    }
  }

  g.add(pg);
  return { group: g, ripple, secondaryRipples, kineticRings, holoHalos, parkAmbient, interactableMeshes: plazaInteractables };
}

/** Build one real megabuilding exterior shell + civic plaza (interior is constructed lazily on demand) */
function buildMasterplanDistrictShell(
  d: MasterplanDistrict,
  mats: NocturneMaterialLibrary,
  geos: THREE.BufferGeometry[],
  disposables: Array<{ dispose: () => void }>,
  sharedKit: ArchitectureKitResources,
  plazaBatcher: InteriorInstanceBatcher,
  sharedShellGeos: SharedShellGeometries,
  sharedPlazaGeos: SharedPlazaGeometries,
): {
  handle: MasterplanDistrictHandle;
  shell: BuiltMegabuildingShell;
  ripple: THREE.Mesh | null;
  secondaryRipples: THREE.Mesh[];
  kineticRings: StreetKineticHandle[];
  holoHalos: StreetHoloHandle[];
  parkAmbient: ParkAmbientHandles | null;
  plazaInteractables: THREE.Mesh[];
  plazaGroup: THREE.Group;
} {
  const spec = MEGABUILDING_SPECS.find((s) => s.districtId === d.id)!;
  const shell = buildEnclosedMegabuildingShell(spec, mats, geos, disposables, sharedKit, sharedShellGeos);
  const plaza = buildCivicEntrancePlaza(spec, mats, disposables, sharedKit, plazaBatcher, sharedPlazaGeos);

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
    secondaryRipples: plaza.secondaryRipples,
    kineticRings: plaza.kineticRings,
    holoHalos: plaza.holoHalos,
    parkAmbient: plaza.parkAmbient,
    plazaInteractables: plaza.interactableMeshes,
    plazaGroup: plaza.group,
  };
}

export interface BuildNocturneMasterplanOptions {
  initialProfileId?: QualityProfileId;
  skipInitialInterior?: boolean;
  /** Optional PhysicsWorld to keep tree trunk collider active state in sync with quality density tiers. */
  physicsWorld?: PhysicsWorld;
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
  const kineticSculptures: StreetKineticHandle[] = [];
  const holoHeaderHalos: StreetHoloHandle[] = [];
  const streetHoverShuttles: StreetHoverShuttle[] = [];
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

  // Outer megacity structural layers (Layers B, C, D) + shared baked contact-AO footprints
  const layout = getMasterplanLayout();
  const aoFootprints: Array<{ x: number; z: number; w: number; d: number; yaw: number }> = [];

  // Architectural Obsidian Mirrorfield plates, inlays, glass insets, and edge ribs
  // sit above the restored continuous terrainGround base mesh below.
  const obsidianFoundation = buildObsidianMirrorfield(
    {
      parks: layout.innerParks,
      roads: layout.roadSegments
        .filter((seg) => seg.kind !== 'bridge')
        .map((seg) => ({
          sx: seg.start.x,
          sz: seg.start.z,
          ex: seg.end.x,
          ez: seg.end.z,
          halfWidthM: seg.widthM * 0.5 + 4.8,
        })),
      districts: MEGABUILDING_SPECS.map((bSpec) => {
        const d = MASTERPLAN_DISTRICTS.find((md) => md.id === bSpec.districtId);
        const center = d ? getMasterplanCenterWorld(d) : { x: 0, z: 0 };
        return {
          x: center.x,
          z: center.z,
          halfW: Math.max(bSpec.widthM * 0.5 + 24, 52),
          halfD: Math.max(bSpec.depthM * 0.5 + 32, 62),
        };
      }),
    },
    mats,
  );

  // Restore genuine continuous rendered ground mesh strictly beneath all foundation
  // plates, expansion-seam sub-bases, canal basin segments, roads, parks, and plazas.
  const continuousBaseSpec = computeContinuousBaseSpec(obsidianFoundation.layout, {
    sizeM: 7200,
    clearanceM: 0.16,
  });
  const terrainGroundGeo = trackGeo(
    geos,
    new THREE.PlaneGeometry(continuousBaseSpec.widthM, continuousBaseSpec.depthM, 1, 1),
  );
  terrainGroundGeo.rotateX(-Math.PI * 0.5);
  terrainGroundGeo.computeBoundingBox();
  terrainGroundGeo.computeBoundingSphere();
  const terrainGroundMesh = new THREE.Mesh(terrainGroundGeo, mats.terrainGround);
  terrainGroundMesh.name = 'nocturne-continuous-base-terrain';
  terrainGroundMesh.position.set(0, continuousBaseSpec.elevationY, 0);
  terrainGroundMesh.receiveShadow = true;
  terrainGroundMesh.castShadow = false;
  terrainGroundMesh.visible = true;
  terrainGroundMesh.userData.continuousBaseSpec = continuousBaseSpec;
  terrainGroundMesh.updateMatrixWorld(true);

  root.add(terrainGroundMesh);
  root.add(obsidianFoundation.group);

  const layerB = buildUrbanSectorsLayerB(geos, mats, layout, aoFootprints);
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
  const roadSegments = layout.roadSegments;
  const streetLights = layout.streetLights;
  const treeSpecs: TreeSpec[] = layout.trees;

  // Radial outer arterial boulevards with raised stone sidewalks, planted medians, lamps & trees
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2;
    const innerStart = 360;
    const armLen = 1860;
    const cosA = Math.cos(a);
    const sinA = Math.sin(a);
    const mx = cosA * (innerStart + armLen * 0.5);
    const mz = sinA * (innerStart + armLen * 0.5);
    const arm = new THREE.Group();
    arm.position.set(mx, 0, mz);
    arm.rotation.y = Math.atan2(cosA, sinA);
    addBox(arm, unitBox, 26, 0.96, armLen, mats.roadAsphalt, 0, -0.46, 0, false, true);
    for (const side of [-1, 1]) {
      addBox(arm, unitBox, 4.4, 1.12, armLen, mats.sidewalkStone, side * 15.2, -0.4, 0, false, true);
      // Brushed-titanium raised curbstone rail & subtle recessed corridor guide strip
      addBox(arm, unitBox, 0.28, 0.14, armLen, mats.titanium, side * 13.05, 0.12, 0, false, true);
      addBox(arm, unitBox, 0.22, 0.04, armLen - 40, mats.lightFunctionalPath, side * 12.6, 0.045, 0, false, false);
    }
    addBox(arm, unitBox, 2.2, 0.22, armLen - 80, mats.parkTurf, 0, 0.04, 0, false, true);
    addBox(arm, unitBox, 0.42, 0.08, armLen - 40, mats.lightFunctionalPath, 0, 0.14, 0, false, false);
    root.add(arm);
  }

  // Use the same exact trimmed road placements as physics. This keeps
  // elevated decks, ramps, piers and visual asphalt on identical endpoints.
  for (const tr of getTrimmedRoadSegments(roadSegments)) {
    const { seg, sx, sz, ex, ez, ux, uz, length, angle } = tr;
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
        isBridge ? BRIDGE_DECK_STANDARD.sidewalkWidthM : 4.2,
        isBridge ? BRIDGE_DECK_STANDARD.sidewalkThicknessM : 1.12,
        length,
        mats.sidewalkStone,
        side * (seg.widthM * 0.5 + (isBridge ? BRIDGE_DECK_STANDARD.sidewalkCenterOffsetM : 2.1)),
        isBridge ? BRIDGE_DECK_STANDARD.sidewalkCenterY : -0.4,
        0,
        false,
        true,
      );
      // Brushed-titanium curb rails & subtle cyan transit-corridor induction edge strips
      addBox(
        roadGroup,
        unitBox,
        0.26,
        0.14,
        length,
        mats.titanium,
        side * (seg.widthM * 0.5 + 0.08),
        isBridge ? 1.12 : 0.12,
        0,
        false,
        true,
      );
      addBox(
        roadGroup,
        unitBox,
        0.22,
        0.045,
        Math.max(8, length - 10),
        mats.lightFunctionalPath,
        side * (seg.widthM * 0.5 - 0.5),
        isBridge ? 0.93 : 0.045,
        0,
        false,
        false,
      );
    }

    // Crisp luminous pedestrian crosswalk zebra bars near both ends of ground boulevards
    if (!isBridge && length > 56) {
      for (const endDir of [-1, 1]) {
        const cz = endDir * (length * 0.5 - 6.5);
        for (let bx = -seg.widthM * 0.38; bx <= seg.widthM * 0.38 + 0.01; bx += 2.6) {
          addBox(roadGroup, unitBox, 1.35, 0.035, 3.6, mats.titanium, bx, 0.038, cz, false, false);
        }
      }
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
      // Sculptural glass parapet balustrades & sweeping overhead titanium viaduct arch ribs
      for (const side of [-1, 1]) {
        addBox(roadGroup, unitBox, 0.16, 1.35, length, mats.structuralGlass, side * (seg.widthM * 0.5 + 3.95), 1.65, 0, false, false);
        addBox(roadGroup, unitBox, 0.24, 0.16, length, mats.titanium, side * (seg.widthM * 0.5 + 3.95), 2.38, 0, false, false);
      }
      const bridgeArchGeo = trackGeo(geos, new THREE.TorusGeometry(seg.widthM * 0.5 + 3.8, 0.42, 6, 24, Math.PI));
      const archCount = Math.max(2, Math.floor(length / 72));
      for (let i = 1; i < archCount; i++) {
        const zOff = -length * 0.5 + (i / archCount) * length;
        const arch = new THREE.Mesh(bridgeArchGeo, mats.titanium);
        arch.scale.set(1, 0.54, 1);
        arch.position.set(0, 1.15, zOff);
        roadGroup.add(arch);
      }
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
          seg.widthM + BRIDGE_DECK_STANDARD.sidewalkOuterExtensionM * 2,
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

    // Subtle animated autonomous street-level hover shuttles cruising along longer ground boulevards
    if (!isBridge && length > 95) {
      const carChassisGeo = trackGeo(geos, new THREE.CapsuleGeometry(0.86, 2.55, 5, 10));
      carChassisGeo.rotateX(Math.PI * 0.5);
      const carDomeGeo = trackGeo(geos, new THREE.SphereGeometry(0.84, 12, 8, 0, Math.PI * 2, 0, Math.PI * 0.5));
      for (const dir of [1, -1] as const) {
        const car = new THREE.Group();
        const body = new THREE.Mesh(carChassisGeo, dir > 0 ? mats.titanium : mats.satinAluminium);
        body.scale.set(1.05, 0.54, 1.0);
        body.position.y = 0.58;
        const canopy = new THREE.Mesh(carDomeGeo, mats.smokedGlass);
        canopy.scale.set(0.92, 0.72, 1.55);
        canopy.position.set(0, 0.86, 0);
        const headLight = addBox(car, unitBox, 1.38, 0.1, 0.12, dir > 0 ? mats.neonCyan : mats.lightPrimaryWhite, 0, 0.62, 2.02, false, false);
        const tailLight = addBox(car, unitBox, 1.38, 0.1, 0.12, mats.neonAmber, 0, 0.62, -2.02, false, false);
        car.add(body, canopy, headLight, tailLight);
        root.add(car);
        const nxLane = Math.cos(angle) * dir * 4.6;
        const nzLane = -Math.sin(angle) * dir * 4.6;
        streetHoverShuttles.push({
          obj: car,
          sx: dir > 0 ? sx + ux * 16 : ex - ux * 16,
          sz: dir > 0 ? sz + uz * 16 : ez - uz * 16,
          ex: dir > 0 ? ex - ux * 16 : sx + ux * 16,
          ez: dir > 0 ? ez - uz * 16 : sz + uz * 16,
          yaw: dir > 0 ? angle : angle + Math.PI,
          t: (dir > 0 ? 0.18 : 0.64) + (streetHoverShuttles.length % 3) * 0.19,
          speed: 18 / Math.max(80, length),
          laneOffsetX: nxLane,
          laneOffsetZ: nzLane,
        });
      }
    }

  }

  buildInstancedStreetlights(root, geos, mats, streetLights);
  // Keep one compact full-capacity instance buffer; profile changes alter draw
  // counts in-place, so the governor can raise/lower density without rebuilding.
  const treeHandles = buildInstancedTrees(root, geos, mats, treeSpecs);
  // Index tree trunk CylinderColliders once so density-tier changes never leave invisible trunks.
  const treeColliderById = new Map<string, CylinderCollider>();
  if (options?.physicsWorld?.cylinders) {
    for (const cyl of options.physicsWorld.cylinders) {
      if (cyl.id.startsWith('tree:')) {
        treeColliderById.set(cyl.id, cyl);
      }
    }
  }

  // Build all 9 megabuilding exterior shells + instanced civic plazas (interiors stream lazily on demand)
  const sharedShellGeos: SharedShellGeometries = {
    bolBaseGeo: trackGeo(geos, new THREE.CylinderGeometry(0.19, 0.23, 0.1, 16)),
    bolStemGeo: trackGeo(geos, new THREE.CylinderGeometry(0.105, 0.145, 0.88, 16)),
    bolDiffGeo: trackGeo(geos, new THREE.CylinderGeometry(0.092, 0.092, 0.12, 16)),
    bolRingGeo: trackGeo(geos, new THREE.TorusGeometry(0.112, 0.012, 8, 20)),
    bolCapGeo: trackGeo(geos, new THREE.CylinderGeometry(0.14, 0.16, 0.09, 16)),
  };
  const sharedPlazaGeos: SharedPlazaGeometries = {
    bollardGeo: trackGeo(geos, new THREE.CylinderGeometry(0.08, 0.12, 0.96, 10)),
    bollardCapGeo: trackGeo(geos, new THREE.CylinderGeometry(0.11, 0.08, 0.12, 10)),
    rippleGeo: trackGeo(geos, new THREE.RingGeometry(0.95, 1.22, 28)),
    plinthSculpGeo: trackGeo(geos, new THREE.CylinderGeometry(1.15, 1.55, 0.72, 8)),
    spireSculpGeo: trackGeo(geos, new THREE.CylinderGeometry(0.14, 0.44, 4.2, 8)),
    sculpRingGeo: trackGeo(geos, new THREE.TorusGeometry(1.75, 0.09, 8, 28)),
    holoHaloGeo: trackGeo(geos, new THREE.TorusGeometry(0.92, 0.045, 6, 24)),
  };
  const districts = {} as Record<MasterplanDistrictId, MasterplanDistrictHandle>;
  const skyBeamMats: THREE.ShaderMaterial[] = [];

  // Lightweight layered indigo-violet atmospheric haze rings separating mid-distance & skyline silhouettes
  const hazeMats: THREE.ShaderMaterial[] = [];
  const hazeRings: Array<{ r: number; h: number; y: number; colorHex: number; maxAlpha: number }> = [
    { r: 520, h: 120, y: 42, colorHex: 0x3b155f, maxAlpha: 0.11 },
    { r: 940, h: 175, y: 66, colorHex: 0x2b1152, maxAlpha: 0.155 },
    { r: 1480, h: 240, y: 88, colorHex: 0x1d0d3d, maxAlpha: 0.205 },
  ];
  for (let hi = 0; hi < hazeRings.length; hi++) {
    const hr = hazeRings[hi];
    const hazeGeo = trackGeo(geos, new THREE.CylinderGeometry(hr.r, hr.r * 0.96, hr.h, 36, 1, true));
    const hazeMat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.BackSide,
      blending: THREE.NormalBlending,
      toneMapped: false,
      fog: false,
      uniforms: {
        uColor: { value: new THREE.Color(hr.colorHex) },
        uOpacity: { value: 0.0 },
        uMaxAlpha: { value: hr.maxAlpha },
        uPhase: { value: hi * 1.7 },
      },
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        void main() {
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        uniform vec3 uColor;
        uniform float uOpacity;
        uniform float uMaxAlpha;
        uniform float uPhase;
        varying vec2 vUv;
        void main() {
          float vertical = smoothstep(0.0, 0.28, vUv.y) * smoothstep(1.0, 0.18, vUv.y);
          float band = 0.82 + 0.18 * sin(vUv.x * 18.84955 + uPhase);
          float alpha = vertical * band * uOpacity * uMaxAlpha;
          if (alpha < 0.002) discard;
          gl_FragColor = vec4(uColor, alpha);
          #include <colorspace_fragment>
        }
      `,
    });
    extraDisposables.push(hazeMat);
    hazeMats.push(hazeMat);
    const hazeMesh = new THREE.Mesh(hazeGeo, hazeMat);
    hazeMesh.name = `nocturne-atmospheric-haze-ring-${hi}`;
    hazeMesh.position.y = hr.y;
    hazeMesh.renderOrder = 3;
    hazeMesh.frustumCulled = false;
    root.add(hazeMesh);
  }
  for (let i = 0; i < MASTERPLAN_DISTRICTS.length; i++) {
    const d = MASTERPLAN_DISTRICTS[i];
    const { handle, shell, ripple, secondaryRipples, kineticRings, holoHalos, parkAmbient, plazaInteractables, plazaGroup } = buildMasterplanDistrictShell(
      d,
      mats,
      geos,
      extraDisposables,
      sharedKit,
      plazaBatcher,
      sharedShellGeos,
      sharedPlazaGeos,
    );
    districts[d.id] = handle;
    doorRigs.set(shell.doorRig.doorId, shell.doorRig);
    interactableMeshes.push(...shell.interactableMeshes, ...plazaInteractables);
    // Commons pool ripples are animated by the dedicated Park ambient controller.
    // All other district ripples use the shared fountain animation below.
    if (d.id !== 'commons') {
      if (ripple) fountains.push({ ripple, phase: i * 0.37 });
      secondaryRipples.forEach((sr, sIdx) => fountains.push({ ripple: sr, phase: i * 0.37 + 0.52 + sIdx * 0.19 }));
    }
    kineticSculptures.push(...kineticRings);
    holoHeaderHalos.push(...holoHalos);
    if (parkAmbient) parkAmbientRuntime = parkAmbient;
    root.add(handle.root, plazaGroup);

    // Subtle atmospheric volumetric sky-beam rising from 5 iconic hero district crowns
    const isBeaconHero =
      d.id === 'central-nexus' ||
      d.id === 'observatory' ||
      d.id === 'frontier' ||
      d.id === 'archive' ||
      d.id === 'the-academy';
    if (isBeaconHero) {
      const beamHeight = d.id === 'central-nexus' ? 190 : 140;
      const beamBaseR = d.id === 'central-nexus' ? 2.8 : 2.1;
      const beamTopR = d.id === 'central-nexus' ? 13.5 : 10.0;
      const beamGeo = trackGeo(geos, new THREE.CylinderGeometry(beamTopR, beamBaseR, beamHeight, 14, 1, true));
      const beamColorHex = new THREE.Color(DISTRICT_ART_DIRECTION[d.id].accentHexDark).lerp(
        new THREE.Color(0x7c3aed),
        0.65,
      );
      const beamMat = new THREE.ShaderMaterial({
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
        side: THREE.DoubleSide,
        toneMapped: false,
        uniforms: {
          uColor: { value: beamColorHex },
          uOpacity: { value: 0.05 },
        },
        vertexShader: /* glsl */ `
          varying vec2 vUv;
          varying vec3 vNormalW;
          varying vec3 vViewDir;
          void main() {
            vUv = uv;
            vec4 wp = modelMatrix * vec4(position, 1.0);
            vNormalW = normalize(mat3(modelMatrix) * normal);
            vViewDir = normalize(cameraPosition - wp.xyz);
            gl_Position = projectionMatrix * viewMatrix * wp;
          }
        `,
        fragmentShader: /* glsl */ `
          uniform vec3 uColor;
          uniform float uOpacity;
          varying vec2 vUv;
          varying vec3 vNormalW;
          varying vec3 vViewDir;
          void main() {
            float edge = pow(abs(dot(normalize(vNormalW), normalize(vViewDir))), 2.4);
            float axial = smoothstep(0.0, 0.16, vUv.y) * smoothstep(1.0, 0.06, vUv.y);
            float alpha = edge * axial * uOpacity;
            gl_FragColor = vec4(uColor, alpha);
            #include <colorspace_fragment>
          }
        `,
      });
      extraDisposables.push(beamMat);
      skyBeamMats.push(beamMat);
      const beamMesh = new THREE.Mesh(beamGeo, beamMat);
      beamMesh.position.set(
        handle.spec.worldCenterX,
        handle.spec.shellHeightM + 26 + beamHeight * 0.5,
        handle.spec.worldCenterZ,
      );
      beamMesh.renderOrder = 4;
      beamMesh.frustumCulled = true;
      root.add(beamMesh);
    }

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
        const foliageTints = [0x2a6144, 0x336e4d, 0x22523a, 0x3c7857];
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
      minCachedAgeOps: 2,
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
      onEvict: (bundle) => {
        streamer.markAssetDisposed(`district:${bundle.districtId}:interior`);
      },
    },
  );

  // Unified hand-inked architectural line pass with fair per-district & transit budgets
  const inkEdgeGroups: Array<{ targets: THREE.Object3D[]; maxCount: number; soft?: boolean }> = [
    ...Object.values(districts).map((h) => ({
      targets: [h.lod3Group, h.lod1Group, h.lod0Group],
      maxCount: NOCTURNE_BUILDING_STANDARD.materialsAndLighting.perDistrictInkEdgeBudget,
    })),
    {
      targets: [physicalTransit.root],
      maxCount: NOCTURNE_BUILDING_STANDARD.materialsAndLighting.transitInkEdgeBudget,
      soft: true,
    },
  ];
  const inkEdgeCache = new WeakMap<THREE.BufferGeometry, THREE.EdgesGeometry>();
  for (const group of inkEdgeGroups) {
    let groupInkCount = 0;
    const edgeMat = group.soft ? mats.inkLineSoftMat : mats.inkLineMat;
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
        const line = new THREE.LineSegments(edges, edgeMat);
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
      for (const landingDoor of rig.landingDoors) {
        const stop = el.floors[landingDoor.floorIndex];
        const docked = Boolean(
          stop &&
          el.currentFloorIndex === landingDoor.floorIndex &&
          Math.abs(el.currentY - stop.elevationY) <= 0.04
        );
        const landingSlide = docked ? el.doorProgress * 2.32 : 0;
        landingDoor.leftLeaf.position.z = landingDoor.baseLeftZ - landingSlide;
        landingDoor.rightLeaf.position.z = landingDoor.baseRightZ + landingSlide;
      }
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
  let lastHighOverview = false;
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
        minCachedAgeOps: 2,
      });
    }

    const treeDensityRatio = QUALITY_PROFILES[params.profileId].treeDensityRatio;
    let treeCollidersChanged = false;
    for (const batch of treeHandles) {
      const nextCount = Math.max(0, Math.min(
        batch.trees.length,
        Math.round(batch.trees.length * treeDensityRatio),
      ));
      if (nextCount !== batch.activeCount) {
        batch.trunks.count = nextCount;
        batch.crownsLow.count = nextCount;
        batch.crownsTop.count = nextCount;
        if (treeColliderById.size > 0) {
          for (let ti = 0; ti < batch.trees.length; ti++) {
            const tid = batch.trees[ti].id;
            if (!tid) continue;
            const cyl = treeColliderById.get(tid);
            if (!cyl) continue;
            const shouldBeActive = ti < nextCount;
            if ((cyl.active ?? true) !== shouldBeActive) {
              cyl.active = shouldBeActive;
              treeCollidersChanged = true;
            }
          }
        }
        batch.activeCount = nextCount;
      }
    }
    if (treeCollidersChanged && options?.physicsWorld) {
      invalidatePhysicsWorldCache(options.physicsWorld);
    }

    const interiorStats = interiorCache.getStats();
    const ext = params.externalMemory;
    const snap = streamer.update({
      cameraX: params.cameraX,
      cameraZ: params.cameraZ,
      velocityX: params.velocityX,
      velocityZ: params.velocityZ,
      targetDistrictId: params.targetDistrictId ?? null,
      profileId: params.profileId,
      tick: tickCounter,
      externalMemory: {
        geometryBytes: (ext?.geometryBytes ?? 0) + interiorStats.activeEstimatedBytes,
        textureBytes: ext?.textureBytes ?? 0,
        materialBytes: ext?.materialBytes ?? 0,
        renderTargetBytes: ext?.renderTargetBytes ?? 0,
        cachedAssetBytes: (ext?.cachedAssetBytes ?? 0) + interiorStats.cachedEstimatedBytes,
        cpuBytes: (ext?.cpuBytes ?? 0) + (interiorStats.totalCpuBytes ?? Math.round(interiorStats.totalEstimatedBytes * 0.5)),
      },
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

    const isHighOverview =
      params.cameraY !== undefined &&
      (lastHighOverview ? params.cameraY > 245 : params.cameraY > 275);
    lastHighOverview = isHighOverview;
    for (const d of MASTERPLAN_DISTRICTS) {
      const handle = districts[d.id];
      const entry = snap.districtLods[d.id];
      handle.currentLod = entry.lod;
      handle.lod3Group.visible = true;
      handle.lod1Group.visible = entry.lod === 'LOD0' || entry.lod === 'LOD1' || entry.lod === 'LOD2';
      handle.lod0Group.visible = entry.lod === 'LOD0' || entry.lod === 'LOD1' || interiorActiveIds.has(d.id);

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
    // Continuous base ground and Obsidian Mirrorfield remain attached & visible at all draw distances
    if (terrainGroundMesh.parent !== root) {
      root.add(terrainGroundMesh);
    }
    terrainGroundMesh.visible = true;
    layerB.visible = true;
    layerC.group.visible = opts.drawDistance !== 'near';
    layerD.visible = opts.drawDistance !== 'near';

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
          if (crowdMotionActive && ag.lengthM > 0) {
            ag.progress += (ag.speed * elapsed * s / ag.lengthM) * ag.dir;
            if (ag.progress >= 1) {
              ag.progress = 1;
              ag.dir = -1;
            } else if (ag.progress <= 0) {
              ag.progress = 0;
              ag.dir = 1;
            }
          }
          const px = ag.startX + (ag.endX - ag.startX) * ag.progress;
          const pz = ag.startZ + (ag.endZ - ag.startZ) * ag.progress;
          const laneYaw = Math.atan2(ag.endX - ag.startX, ag.endZ - ag.startZ);
          const bob = crowdMotionActive ? Math.abs(Math.sin(timeSec * 4.2 + i)) * 0.06 : 0;
          animDummy.position.set(px, 0.85 * ag.heightScale + bob, pz);
          animDummy.rotation.set(0, laneYaw + (ag.dir > 0 ? 0 : Math.PI), 0);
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
      for (const rc of transit.radialCapsules) {
        if (s > 0) {
          rc.t += rc.speed * rc.dir * transitElapsedSec * s;
          if (rc.t > 1) rc.t -= 1;
          if (rc.t < 0) rc.t += 1;
        }
        const dist = 940 + rc.t * 980;
        rc.obj.position.set(Math.cos(rc.angle) * dist, 57.5, Math.sin(rc.angle) * dist);
        rc.obj.rotation.y = Math.atan2(Math.cos(rc.angle), Math.sin(rc.angle)) + (rc.dir < 0 ? Math.PI : 0);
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
          const rot = globalIndex * 1.37;
          const sc = tree.scale;
          const localSway = breeze * Math.sin(globalIndex * 0.7 + timeSec * 0.5);
          const sp = tree.species;
          if (sp === 1) {
            animDummy.position.set(tree.x + localSway, 16.0 * sc, tree.z);
            animDummy.scale.set(sc * 0.54, sc * 1.08, sc * 0.54);
          } else if (sp === 2) {
            animDummy.position.set(tree.x + localSway * 0.75, 14.0 * sc, tree.z);
            animDummy.scale.set(sc * 1.08, sc * 0.86, sc * 1.08);
          } else if (sp === 3) {
            animDummy.position.set(tree.x - Math.cos(rot) * 0.65 * sc + localSway, 11.6 * sc, tree.z - Math.sin(rot) * 0.65 * sc);
            animDummy.scale.set(sc * 0.82, sc * 0.68, sc * 0.82);
          } else {
            animDummy.position.set(tree.x + Math.sin(rot) * 1.2 * sc + localSway, 13.6 * sc, tree.z + Math.cos(rot) * 0.95 * sc);
            animDummy.scale.set(sc * 0.92, sc * 0.78, sc * 0.86);
          }
          animDummy.rotation.set(0, rot, localSway * 0.08);
          animDummy.updateMatrix();
          batch.crownsTop.setMatrixAt(i, animDummy.matrix);
        }
        batch.crownsTop.instanceMatrix.needsUpdate = true;
      }
    }
    treeMotionWasActive = treeMotionActive;

    // Sync atmospheric violet sky-beams & layered skyline haze rings from NOCTURNE_LIGHTING_PRESETS
    const presetBeam =
      typeof mats.lightAccentViolet.userData.skyBeamOpacity === 'number'
        ? (mats.lightAccentViolet.userData.skyBeamOpacity as number)
        : 0.012;
    const todMode = mats.lightAccentViolet.userData.timeOfDay as string | undefined;
    const hazeWeight = todMode === 'night' ? 1.0 : todMode === 'evening' ? 0.56 : 0.0;
    for (let bi = 0; bi < skyBeamMats.length; bi++) {
      skyBeamMats[bi].uniforms.uOpacity.value = presetBeam;
    }
    for (let hi = 0; hi < hazeMats.length; hi++) {
      hazeMats[hi].uniforms.uOpacity.value = hazeWeight;
    }

    if (s <= 0) return;
    // Ambient water, lantern and foliage animation needs only 30 Hz updates.
    if (timeSec - lastAmbientDetailUpdateSec < 1 / 30) return;
    lastAmbientDetailUpdateSec = timeSec;

    // Gentle living sky/sun/city reflection shimmer on Grand Ring Canal & all plaza pools
    mats.animateWater?.(timeSec);

    if (highAerialView) return;

    // Animated plaza reflecting pool ripple rings (all 9 districts, staggered phases)
    for (const fn of fountains) {
      const phase = (timeSec * 0.55 + fn.phase) % 1;
      const scale = 0.65 + phase * 3.1;
      fn.ripple.scale.set(scale, scale, 1);
    }

    // Sculptural kinetic hydro-light rings counter-rotating & gently breathing inside all plaza pools
    for (const kr of kineticSculptures) {
      kr.ring.rotation.y = timeSec * kr.speed * s;
      kr.ring.position.y = kr.baseY + Math.sin(timeSec * 1.1 + kr.phase) * 0.14 * s;
    }

    // Gentle hovering halo animation atop holographic wayfinding monoliths
    for (const hh of holoHeaderHalos) {
      hh.halo.position.y = hh.baseY + Math.sin(timeSec * 1.6 + hh.phase) * 0.08 * s;
      hh.halo.rotation.z = timeSec * 0.55 * s;
    }

    // Autonomous street-level hover shuttles cruising along ground boulevard lanes
    for (const sh of streetHoverShuttles) {
      const u = (sh.t + timeSec * sh.speed * s) % 1;
      const x = sh.sx + (sh.ex - sh.sx) * u + sh.laneOffsetX;
      const z = sh.sz + (sh.ez - sh.sz) * u + sh.laneOffsetZ;
      sh.obj.position.set(x, 0.36 + Math.sin(timeSec * 2.2 + sh.t * 12) * 0.04 * s, z);
      sh.obj.rotation.y = sh.yaw;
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
    if (terrainGroundMesh.parent !== root) {
      root.add(terrainGroundMesh);
    }
    terrainGroundMesh.visible = true;
    if (mats.terrainGround.map) mats.terrainGround.map.needsUpdate = true;
    if (mats.terrainGround.roughnessMap) mats.terrainGround.roughnessMap.needsUpdate = true;
    if (obsidianFoundation.group.parent !== root) {
      root.add(obsidianFoundation.group);
    }
    obsidianFoundation.group.visible = true;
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
    terrainGroundMesh,
    continuousBaseSpec,
    obsidianFoundation,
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
      obsidianFoundation.dispose();
      for (const g of geos) safeDisposeResource(g);
      for (const d of extraDisposables) safeDisposeResource(d);
      for (const d of sharedKit.disposables) safeDisposeResource(d);
    },
  };
}

import * as THREE from 'three';
import {
  MASTERPLAN_DISTRICTS,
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
import type { NocturneMaterialLibrary } from './nocturneMaterials';
import { buildSculptedDistrictArchitecture } from './nocturneMegastructures';

export interface MasterplanDistrictHandle {
  district: MasterplanDistrict;
  root: THREE.Group;
  /** High-detail exterior portal & near-field architecture (LOD0) */
  lod0Group: THREE.Group;
  /** Mid-detail exterior wings, exoskeleton ribs & skybridges (LOD1) */
  lod1Group: THREE.Group;
  /** Simplified bespoke monumental silhouette visible from 350m–1400m (LOD2/LOD3) */
  lod3Group: THREE.Group;
  /** Hollow matching multi-storey interior streamed on demand */
  interiorGroup: THREE.Group;
  currentLod: LodLevel;
}

export interface NocturneMasterplanRuntime {
  root: THREE.Group;
  streamer: NocturneWorldStreamer;
  districts: Record<MasterplanDistrictId, MasterplanDistrictHandle>;
  updateStreaming: (params: {
    cameraX: number;
    cameraZ: number;
    velocityX: number;
    velocityZ: number;
    targetDistrictId?: MasterplanDistrictId | null;
    activeInteriorDistrictId?: MasterplanDistrictId | null;
    profileId: QualityProfileId;
  }) => StreamingSnapshot;
  dispose: () => void;
}

function trackGeo<T extends THREE.BufferGeometry>(list: THREE.BufferGeometry[], g: T): T {
  list.push(g);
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
  castShadow = true,
  receiveShadow = true,
): THREE.Mesh {
  const m = new THREE.Mesh(trackGeo(geos, new THREE.BoxGeometry(w, h, d)), mat);
  m.position.set(x, y, z);
  m.castShadow = castShadow;
  m.receiveShadow = receiveShadow;
  parent.add(m);
  return m;
}

/** Deterministic PRNG for landscaping & street furniture placement */
function makeRng(seed: number): () => number {
  let a = seed | 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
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

  const poles = new THREE.InstancedMesh(poleGeo, mats.gunmetal, positions.length);
  const arms = new THREE.InstancedMesh(armGeo, mats.anodizedAluminium, positions.length);
  const lamps = new THREE.InstancedMesh(lampGeo, mats.lightPrimaryWarm, positions.length);
  const dummy = new THREE.Object3D();

  positions.forEach((p, idx) => {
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

/** Multi-part reusable instanced trees (12–18m tall) with ±15% scale & subtle hue tint */
function buildInstancedTrees(
  parent: THREE.Object3D,
  geos: THREE.BufferGeometry[],
  mats: NocturneMaterialLibrary,
  trees: Array<{ x: number; z: number; scale: number; tint: number }>,
) {
  if (trees.length === 0) return;
  const trunkGeo = trackGeo(geos, new THREE.CylinderGeometry(0.32, 0.56, 6.2, 8));
  const crownLowGeo = trackGeo(geos, new THREE.DodecahedronGeometry(3.8, 0));
  const crownTopGeo = trackGeo(geos, new THREE.DodecahedronGeometry(2.7, 0));

  const trunks = new THREE.InstancedMesh(trunkGeo, mats.treeBark, trees.length);
  const crownsLow = new THREE.InstancedMesh(crownLowGeo, mats.foliageCanopy, trees.length);
  const crownsTop = new THREE.InstancedMesh(crownTopGeo, mats.foliageCanopy, trees.length);
  const dummy = new THREE.Object3D();
  const color = new THREE.Color();

  trees.forEach((t, idx) => {
    dummy.position.set(t.x, 3.1 * t.scale, t.z);
    dummy.rotation.set(0, idx * 1.1, 0);
    dummy.scale.setScalar(t.scale);
    dummy.updateMatrix();
    trunks.setMatrixAt(idx, dummy.matrix);

    dummy.position.set(t.x, 7.8 * t.scale, t.z);
    dummy.scale.set(t.scale * 1.05, t.scale * 0.85, t.scale * 1.05);
    dummy.updateMatrix();
    crownsLow.setMatrixAt(idx, dummy.matrix);

    dummy.position.set(t.x, 10.6 * t.scale, t.z);
    dummy.scale.setScalar(t.scale * 0.9);
    dummy.updateMatrix();
    crownsTop.setMatrixAt(idx, dummy.matrix);

    color.setHex(t.tint);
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
}

/** Build one bespoke futuristic megastructure district with LOD0 / LOD1 / LOD3 + progressive interior */
function buildMasterplanDistrict(
  d: MasterplanDistrict,
  mats: NocturneMaterialLibrary,
  geos: THREE.BufferGeometry[],
): MasterplanDistrictHandle {
  const root = new THREE.Group();
  const center = getMasterplanCenterWorld(d);
  root.position.set(center.x, 0, center.z);
  root.name = `district-megastructure-${d.id}`;

  const parts = buildSculptedDistrictArchitecture(d, mats, geos);
  root.add(parts.lod3Group, parts.lod1Group, parts.lod0Group, parts.interiorGroup);

  return {
    district: d,
    root,
    lod0Group: parts.lod0Group,
    lod1Group: parts.lod1Group,
    lod3Group: parts.lod3Group,
    interiorGroup: parts.interiorGroup,
    currentLod: 'LOD3',
  };
}

export function buildNocturneMasterplan(mats: NocturneMaterialLibrary): NocturneMasterplanRuntime {
  const root = new THREE.Group();
  root.name = 'nocturne-masterplan-2400x2000';
  const geos: THREE.BufferGeometry[] = [];
  const streamer = new NocturneWorldStreamer();

  // Continuous 2,400 × 2,000 m terrain datum at Y = 0 (with slight outer margin so horizon dissolves seamlessly)
  const ground = new THREE.Mesh(
    trackGeo(geos, new THREE.PlaneGeometry(WORLD_ENVELOPE.lengthM + 1200, WORLD_ENVELOPE.widthM + 1200, 1, 1)),
    mats.terrainGround,
  );
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = -0.18;
  ground.receiveShadow = true;
  root.add(ground);

  // Natural perimeter ridge ring (no rectangular floating walls)
  const rng = makeRng(90210);
  const ridgeGeo = trackGeo(geos, new THREE.DodecahedronGeometry(1, 0));
  const ridgeCount = 44;
  const ridges = new THREE.InstancedMesh(ridgeGeo, mats.horizonRidge, ridgeCount);
  const rDummy = new THREE.Object3D();
  for (let i = 0; i < ridgeCount; i++) {
    const a = (i / ridgeCount) * Math.PI * 2;
    const rx = Math.cos(a) * (1120 + rng() * 180);
    const rz = Math.sin(a) * (940 + rng() * 180);
    const sx = 120 + rng() * 90;
    const sy = 45 + rng() * 75;
    const sz = 95 + rng() * 70;
    rDummy.position.set(rx, sy * 0.25, rz);
    rDummy.rotation.set(0, a + rng() * 0.8, 0);
    rDummy.scale.set(sx, sy, sz);
    rDummy.updateMatrix();
    ridges.setMatrixAt(i, rDummy.matrix);
  }
  ridges.instanceMatrix.needsUpdate = true;
  ridges.computeBoundingSphere();
  root.add(ridges);

  // Interconnected road, boulevard (30m), avenue (18m), and architectural bridge (20m) network
  const roadSegments = getMasterplanRoadSegments();
  const streetLights: Array<{ x: number; z: number; yaw: number }> = [];
  const treeSpecs: Array<{ x: number; z: number; scale: number; tint: number }> = [];
  const foliageTints = [0x4b6855, 0x55735e, 0x435e4c, 0x5d7a61];

  for (const seg of roadSegments) {
    const dx = seg.end.x - seg.start.x;
    const dz = seg.end.z - seg.start.z;
    const length = Math.hypot(dx, dz);
    const angle = Math.atan2(dx, dz);
    const mx = (seg.start.x + seg.end.x) * 0.5;
    const mz = (seg.start.z + seg.end.z) * 0.5;

    const roadGroup = new THREE.Group();
    roadGroup.position.set(mx, seg.kind === 'bridge' ? 6.0 : 0.08, mz);
    roadGroup.rotation.y = angle;

    const deck = addBox(roadGroup, geos, seg.widthM, seg.kind === 'bridge' ? 1.8 : 0.26, length, mats.roadAsphalt, 0, 0, 0, false, true);
    deck.receiveShadow = true;

    // Raised pedestrian sidewalks on both flanks
    for (const side of [-1, 1]) {
      addBox(
        roadGroup,
        geos,
        4.2,
        0.38,
        length,
        mats.sidewalkStone,
        side * (seg.widthM * 0.5 + 2.1),
        0.14,
        0,
        false,
        true,
      );
    }

    // Center functional guide line
    addBox(roadGroup, geos, 0.45, 0.06, Math.max(10, length - 40), mats.lightFunctionalPath, 0, 0.16, 0, false, false);

    // Bridge structural piers reaching ground Y = 0
    if (seg.kind === 'bridge') {
      const pierCount = Math.max(2, Math.floor(length / 90));
      for (let i = 1; i < pierCount; i++) {
        const zOff = -length * 0.5 + (i / pierCount) * length;
        addBox(roadGroup, geos, 3.2, 6.2, 3.2, mats.texturedConcrete, -seg.widthM * 0.4, -3.1, zOff, false, true);
        addBox(roadGroup, geos, 3.2, 6.2, 3.2, mats.texturedConcrete, seg.widthM * 0.4, -3.1, zOff, false, true);
      }
    }

    root.add(roadGroup);

    // Populate instanced streetlights & boulevard trees outside the inner nexus r <= 85m zone
    const nx = Math.cos(angle);
    const nz = -Math.sin(angle);
    const steps = Math.max(2, Math.floor(length / 68));
    for (let i = 1; i < steps; i++) {
      const t = i / steps;
      const px = seg.start.x + dx * t;
      const pz = seg.start.z + dz * t;
      if (Math.hypot(px, pz) < 92) continue;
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
  buildInstancedTrees(root, geos, mats, treeSpecs);

  // Build all 9 monumental masterplan districts with hierarchical LOD groups
  const districts = {} as Record<MasterplanDistrictId, MasterplanDistrictHandle>;
  for (const d of MASTERPLAN_DISTRICTS) {
    const handle = buildMasterplanDistrict(d, mats, geos);
    districts[d.id] = handle;
    root.add(handle.root);
    streamer.retainAsset(`district:${d.id}:lod3`);
  }

  let tickCounter = 0;

  const updateStreaming: NocturneMasterplanRuntime['updateStreaming'] = (params) => {
    tickCounter += 1;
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

    for (const d of MASTERPLAN_DISTRICTS) {
      const handle = districts[d.id];
      const entry = snap.districtLods[d.id];
      handle.currentLod = entry.lod;
      handle.lod3Group.visible = true; // Always maintain bespoke skyline silhouette
      handle.lod1Group.visible = entry.lod === 'LOD0' || entry.lod === 'LOD1' || entry.lod === 'LOD2';
      handle.lod0Group.visible = entry.lod === 'LOD0' || entry.lod === 'LOD1' || interiorActiveIds.has(d.id);
      const showInterior = entry.lod === 'LOD0' || interiorActiveIds.has(d.id);
      handle.interiorGroup.visible = showInterior;
      const key = `district:${d.id}:interior`;
      if (showInterior && streamer.getAssetRefCount(key) === 0) {
        streamer.retainAsset(key);
      } else if (!showInterior && streamer.getAssetRefCount(key) > 0) {
        streamer.releaseAsset(key);
      }
    }

    return snap;
  };

  // Run initial streaming pass from Central Nexus arrival point (0, 0)
  updateStreaming({
    cameraX: 0,
    cameraZ: 0,
    velocityX: 0,
    velocityZ: 0,
    targetDistrictId: 'central-nexus',
    profileId: 'balanced',
  });

  return {
    root,
    streamer,
    districts,
    updateStreaming,
    dispose: () => {
      for (const g of geos) g.dispose();
    },
  };
}

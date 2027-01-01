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
import { getWorldDisplayForRoom } from '../../lib/worldDisplayRegistry';
import {
  buildWorldDisplayAnchor,
  type BuiltWorldDisplayHandle,
  type DisplayKitContext,
} from './nocturneDisplayKit';

export class InteriorInstanceBatcher {
  private readonly buckets = new Map<
    string,
    {
      geo: THREE.BufferGeometry;
      mat: THREE.Material;
      castShadow: boolean;
      receiveShadow: boolean;
      matrices: THREE.Matrix4[];
    }
  >();
  private readonly matIds = new WeakMap<THREE.Material, number>();
  private readonly geoIds = new WeakMap<THREE.BufferGeometry, number>();
  private nextMatId = 1;
  private nextGeoId = 1;
  private offsetY = 0;
  private readonly tmpPos = new THREE.Vector3();
  private readonly tmpQuat = new THREE.Quaternion();
  private readonly tmpEuler = new THREE.Euler();
  private readonly tmpScale = new THREE.Vector3();
  private readonly tmpParentPos = new THREE.Vector3();
  private readonly tmpParentQuat = new THREE.Quaternion();
  private readonly tmpLocalMat = new THREE.Matrix4();
  private readonly tmpParentMat = new THREE.Matrix4();

  setOffsetY(y: number): void {
    this.offsetY = y;
  }

  getOffsetY(): number {
    return this.offsetY;
  }

  private getGeoId(geo: THREE.BufferGeometry): number {
    let id = this.geoIds.get(geo);
    if (!id) {
      id = this.nextGeoId++;
      this.geoIds.set(geo, id);
    }
    return id;
  }

  private getMatId(mat: THREE.Material): number {
    let id = this.matIds.get(mat);
    if (!id) {
      id = this.nextMatId++;
      this.matIds.set(mat, id);
    }
    return id;
  }

  addBox(
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    w: number,
    h: number,
    d: number,
    x: number,
    y: number,
    z: number,
    opts?: {
      parentX?: number;
      parentY?: number;
      parentZ?: number;
      parentRotY?: number;
      rotX?: number;
      rotY?: number;
      rotZ?: number;
      castShadow?: boolean;
      receiveShadow?: boolean;
    },
  ): void {
    const castShadow = opts?.castShadow ?? false;
    const receiveShadow = opts?.receiveShadow ?? true;
    const key = `${this.getGeoId(geo)}:${this.getMatId(mat)}:${castShadow ? 1 : 0}:${receiveShadow ? 1 : 0}`;
    let bucket = this.buckets.get(key);
    if (!bucket) {
      bucket = { geo, mat, castShadow, receiveShadow, matrices: [] };
      this.buckets.set(key, bucket);
    }

    const hasParent =
      opts?.parentX !== undefined ||
      opts?.parentY !== undefined ||
      opts?.parentZ !== undefined ||
      opts?.parentRotY !== undefined;
    this.tmpPos.set(x, hasParent ? y : y + this.offsetY, z);
    this.tmpEuler.set(opts?.rotX ?? 0, opts?.rotY ?? 0, opts?.rotZ ?? 0);
    this.tmpQuat.setFromEuler(this.tmpEuler);
    this.tmpScale.set(w, h, d);
    this.tmpLocalMat.compose(this.tmpPos, this.tmpQuat, this.tmpScale);

    if (hasParent) {
      this.tmpParentPos.set(opts?.parentX ?? 0, (opts?.parentY ?? 0) + this.offsetY, opts?.parentZ ?? 0);
      this.tmpEuler.set(0, opts?.parentRotY ?? 0, 0);
      this.tmpParentQuat.setFromEuler(this.tmpEuler);
      this.tmpScale.set(1, 1, 1);
      this.tmpParentMat.compose(this.tmpParentPos, this.tmpParentQuat, this.tmpScale);
      const worldMat = this.tmpParentMat.clone().multiply(this.tmpLocalMat);
      bucket.matrices.push(worldMat);
    } else {
      bucket.matrices.push(this.tmpLocalMat.clone());
    }
  }

  /** Flush all queued instances into `targetGroup` as InstancedMeshes and return byte stats. */
  flushWithStats(
    targetGroup: THREE.Object3D,
    ownedDisposables: Array<{ dispose: () => void }>,
  ): { instanceMeshCount: number; singleMeshCount: number; instanceMatrixBytes: number } {
    let instanceMeshCount = 0;
    let singleMeshCount = 0;
    let instanceMatrixBytes = 0;
    for (const bucket of this.buckets.values()) {
      const count = bucket.matrices.length;
      if (count === 0) continue;
      if (count === 1) {
        const m = new THREE.Mesh(bucket.geo, bucket.mat);
        m.applyMatrix4(bucket.matrices[0]);
        if (bucket.castShadow) m.castShadow = true;
        m.receiveShadow = bucket.receiveShadow;
        targetGroup.add(m);
        singleMeshCount += 1;
        continue;
      }
      const im = new THREE.InstancedMesh(bucket.geo, bucket.mat, count);
      for (let i = 0; i < count; i++) {
        im.setMatrixAt(i, bucket.matrices[i]);
      }
      im.instanceMatrix.needsUpdate = true;
      im.computeBoundingSphere();
      if (bucket.castShadow) im.castShadow = true;
      im.receiveShadow = bucket.receiveShadow;
      targetGroup.add(im);
      ownedDisposables.push(im);
      instanceMeshCount += 1;
      instanceMatrixBytes += im.instanceMatrix.array.byteLength;
    }
    this.buckets.clear();
    return { instanceMeshCount, singleMeshCount, instanceMatrixBytes };
  }

  /** Flush all queued instances into `targetGroup` as InstancedMeshes; tracks instance buffers in `ownedDisposables`. */
  flush(targetGroup: THREE.Object3D, ownedDisposables: Array<{ dispose: () => void }>): number {
    return this.flushWithStats(targetGroup, ownedDisposables).instanceMeshCount;
  }
}

export interface ArchitectureKitResources {
  geos: {
    box: THREE.BoxGeometry;
    cyl: THREE.CylinderGeometry;
    sphere: THREE.SphereGeometry;
    cone: THREE.ConeGeometry;
    plane: THREE.PlaneGeometry;
    bollDodec: THREE.DodecahedronGeometry;
  };
  mats: {
    foliageDeep: THREE.MeshStandardMaterial;
    foliageMid: THREE.MeshStandardMaterial;
    foliageBright: THREE.MeshStandardMaterial;
    soil: THREE.MeshStandardMaterial;
    ceramic: THREE.MeshStandardMaterial;
    upholsterySlate: THREE.MeshStandardMaterial;
    upholsteryMoss: THREE.MeshStandardMaterial;
    upholsteryPlum: THREE.MeshStandardMaterial;
    serverBody: THREE.MeshStandardMaterial;
    serverTrim: THREE.MeshStandardMaterial;
    ledCyan: THREE.MeshBasicMaterial;
    ledAmber: THREE.MeshBasicMaterial;
    ledGreen: THREE.MeshBasicMaterial;
    trophyGold: THREE.MeshStandardMaterial;
    trophySilver: THREE.MeshStandardMaterial;
    pedestalMarble: THREE.MeshStandardMaterial;
    displayScreen: THREE.MeshBasicMaterial;
    pinPaper: THREE.MeshStandardMaterial;
    chalkBoard: THREE.MeshStandardMaterial;
    rugNeutral: THREE.MeshStandardMaterial;
    lampShade: THREE.MeshStandardMaterial;
    slateDark: THREE.MeshStandardMaterial;
    ceilingBaffle: THREE.MeshStandardMaterial;
  };
  bookMats: THREE.MeshStandardMaterial[];
  rugMatCache: Map<string, THREE.MeshStandardMaterial>;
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
  const tintFrom = <T extends THREE.MeshStandardMaterial>(base: T, hex: number): T => {
    const cloned = base.clone() as T;
    cloned.color.setHex(hex);
    return trackMat(cloned);
  };

  const pbr = (
    color: number,
    roughness = 0.58,
    metalness = 0.12,
    emissive = 0x000000,
    emissiveIntensity = 0,
  ) =>
    trackMat(
      new THREE.MeshStandardMaterial({
        color,
        roughness,
        metalness,
        emissive,
        emissiveIntensity,
      }),
    );

  const bookPalette = [0x3b5c7d, 0x2c4b59, 0x4b4668, 0x73634a, 0x2d3f54, 0x4f4448];
  const bookMats = bookPalette.map((hex) => tintFrom(lib.mattePolymer, hex));

  return {
    geos: {
      box: trackGeo(new THREE.BoxGeometry(1, 1, 1)),
      cyl: trackGeo(new THREE.CylinderGeometry(0.5, 0.5, 1, 10)),
      sphere: trackGeo(new THREE.SphereGeometry(0.5, 10, 8)),
      cone: trackGeo(new THREE.ConeGeometry(0.5, 1, 8)),
      plane: trackGeo(new THREE.PlaneGeometry(1, 1)),
      bollDodec: trackGeo(new THREE.DodecahedronGeometry(0.5, 1)),
    },
    mats: {
      foliageDeep: tintFrom(lib.foliageCanopy, 0x1f4f38),
      foliageMid: tintFrom(lib.foliageCanopy, 0x2c6648),
      foliageBright: tintFrom(lib.foliageCanopy, 0x3e7d58),
      soil: pbr(0x22262e, 0.94, 0.0),
      ceramic: tintFrom(lib.ceramicPanel, 0xd4dce6),
      upholsterySlate: tintFrom(lib.upholsteryFabric, 0x2e3a4d),
      upholsteryMoss: tintFrom(lib.upholsteryFabric, 0x2c4d44),
      upholsteryPlum: tintFrom(lib.upholsteryFabric, 0x413859),
      serverBody: tintFrom(lib.paintedIndustrial, 0x1e293b),
      serverTrim: tintFrom(lib.carbonComposite, 0x3a4d68),
      ledCyan: trackMat(new THREE.MeshBasicMaterial({ color: 0x38d6f5 })),
      ledAmber: trackMat(new THREE.MeshBasicMaterial({ color: 0xf59e3d })),
      ledGreen: trackMat(new THREE.MeshBasicMaterial({ color: 0x34d399 })),
      trophyGold: pbr(0xd4a84f, 0.16, 0.94, 0xc78d2c, 0.06),
      trophySilver: tintFrom(lib.polishedMetalTrim, 0xdce6f2),
      pedestalMarble: tintFrom(lib.interiorFlooring, 0x46546b),
      displayScreen: trackMat(new THREE.MeshBasicMaterial({ color: 0x0e1626 })),
      pinPaper: pbr(0xdce6f2, 0.72, 0.0),
      chalkBoard: tintFrom(lib.mattePolymer, 0x182436),
      rugNeutral: tintFrom(lib.upholsteryFabric, 0x2c384c),
      lampShade: pbr(0xeef6ff, 0.22, 0.04, 0x99d6ff, 0.38),
      slateDark: tintFrom(lib.highDensityStructural, 0x263144),
      ceilingBaffle: tintFrom(lib.ceilingAcoustic, 0x34435a),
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
  _lib: NocturneMaterialLibrary,
  hex: string,
): THREE.MeshStandardMaterial {
  const existing = kit.rugMatCache.get(hex);
  if (existing) return existing;
  const mat = new THREE.MeshStandardMaterial({
    color: new THREE.Color(hex),
    roughness: 0.78,
    metalness: 0.08,
  });
  kit.rugMatCache.set(hex, mat);
  kit.disposables.push(mat);
  return mat;
}

function getCachedBezel(
  kit: ArchitectureKitResources,
  _lib: NocturneMaterialLibrary,
  style: DistrictArchitecturalIdentity['bezelStyle'],
): THREE.MeshStandardMaterial {
  const existing = kit.bezelMatCache.get(style);
  if (existing) return existing;
  const colorMap: Record<DistrictArchitecturalIdentity['bezelStyle'], number> = {
    'civic-bronze': 0x5c6678,
    'studio-titanium': 0x3a4a63,
    'ops-slate': 0x2c364d,
    'archive-walnut': 0x2b3b52,
    'observatory-brass': 0x5d6e82,
    'commons-oak': 0x3e4d63,
    'arena-graphite': 0x1c2536,
    'exchange-marble': 0x425066,
    'academy-ash': 0x38465a,
  };
  const mat = new THREE.MeshStandardMaterial({
    color: colorMap[style],
    roughness: 0.28,
    metalness: 0.82,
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
  batcher?: InteriorInstanceBatcher,
) {
  if (batcher) {
    const p = { parentX: f.x, parentY: 0, parentZ: f.z, parentRotY: f.rotationY };
    for (const sx of [-0.2, 0.2]) {
      for (const sz of [-0.2, 0.2]) {
        batcher.addBox(kit.geos.box, lib.darkHardwood, 0.045, 0.44, 0.045, sx, 0.22, sz, p);
      }
    }
    batcher.addBox(kit.geos.box, seatMat, 0.48, 0.06, 0.46, 0, 0.45, 0, p);
    batcher.addBox(kit.geos.box, seatMat, 0.48, 0.38, 0.055, 0, 0.67, -0.2, { ...p, rotX: -0.1 });
    return;
  }
  const g = new THREE.Group();
  g.position.set(f.x, 0, f.z);
  g.rotation.y = f.rotationY;
  for (const sx of [-0.2, 0.2]) {
    for (const sz of [-0.2, 0.2]) {
      addBoxPart(g, kit, 0.045, 0.44, 0.045, lib.darkHardwood, sx, 0.22, sz);
    }
  }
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
  batcher?: InteriorInstanceBatcher,
) {
  const foliageMats = [kit.mats.foliageDeep, kit.mats.foliageMid, kit.mats.foliageBright];
  if (batcher) {
    const p = { parentX: f.x, parentY: 0, parentZ: f.z, parentRotY: f.rotationY, receiveShadow: false };
    batcher.addBox(kit.geos.cyl, kit.mats.ceramic, f.w * 0.88, 0.56, f.d * 0.88, 0, 0.28, 0, p);
    batcher.addBox(kit.geos.cyl, lib.bronze, f.w * 0.94, 0.06, f.d * 0.94, 0, 0.54, 0, p);
    batcher.addBox(kit.geos.cyl, kit.mats.soil, f.w * 0.78, 0.05, f.d * 0.78, 0, 0.55, 0, p);
    batcher.addBox(kit.geos.cyl, lib.darkHardwood, 0.09, 0.78, 0.09, 0, 0.92, 0, p);
    for (let i = 0; i < 4; i++) {
      const ang = (i / 4) * Math.PI * 2 + seed * 0.4;
      const rad = i === 0 ? 0.05 : 0.22 + ((seed + i) % 3) * 0.05;
      const scale = i === 0 ? 0.52 : 0.34 + ((seed + i) % 2) * 0.08;
      batcher.addBox(
        kit.geos.sphere,
        foliageMats[(seed + i) % foliageMats.length],
        scale,
        scale * 0.85,
        scale,
        Math.cos(ang) * rad,
        1.24 + (i === 0 ? 0.2 : 0),
        Math.sin(ang) * rad,
        p,
      );
    }
    return;
  }
  const g = new THREE.Group();
  g.position.set(f.x, 0, f.z);
  g.rotation.y = f.rotationY;
  addCylPart(g, kit, f.w * 0.44, 0.56, f.d * 0.44, kit.mats.ceramic, 0, 0.28, 0);
  addCylPart(g, kit, f.w * 0.47, 0.06, f.d * 0.47, lib.bronze, 0, 0.54, 0);
  addCylPart(g, kit, f.w * 0.39, 0.05, f.d * 0.39, kit.mats.soil, 0, 0.55, 0);
  addCylPart(g, kit, 0.045, 0.78, 0.045, lib.darkHardwood, 0, 0.92, 0);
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
  batcher?: InteriorInstanceBatcher,
) {
  const modelMat = seed % 2 === 0 ? kit.mats.trophyGold : getCachedAccent(kit, accentHex);
  const artifactGeo = seed % 3 === 0 ? kit.geos.cone : kit.geos.box;
  if (batcher) {
    const p = { parentX: f.x, parentY: 0, parentZ: f.z, parentRotY: f.rotationY };
    batcher.addBox(kit.geos.box, kit.mats.pedestalMarble, f.w, 0.14, f.d, 0, 0.07, 0, p);
    batcher.addBox(kit.geos.box, kit.mats.pedestalMarble, f.w * 0.78, 0.86, f.d * 0.78, 0, 0.56, 0, p);
    batcher.addBox(kit.geos.box, lib.bronze, f.w * 0.84, 0.045, f.d * 0.84, 0, 1.0, 0, p);
    batcher.addBox(artifactGeo, modelMat, 0.32, 0.42, 0.32, 0, 1.25, 0, { ...p, rotY: 0.55, receiveShadow: false });
    batcher.addBox(kit.geos.box, lib.clearGlass, f.w * 0.66, 0.56, f.d * 0.66, 0, 1.3, 0, { ...p, receiveShadow: false });
    return;
  }
  const g = new THREE.Group();
  g.position.set(f.x, 0, f.z);
  g.rotation.y = f.rotationY;
  addBoxPart(g, kit, f.w, 0.14, f.d, kit.mats.pedestalMarble, 0, 0.07, 0);
  addBoxPart(g, kit, f.w * 0.78, 0.86, f.d * 0.78, kit.mats.pedestalMarble, 0, 0.56, 0);
  addBoxPart(g, kit, f.w * 0.84, 0.045, f.d * 0.84, lib.bronze, 0, 1.0, 0);
  const artifact = new THREE.Mesh(artifactGeo, modelMat);
  artifact.scale.set(0.32, 0.42, 0.32);
  artifact.position.set(0, 1.25, 0);
  artifact.rotation.y = 0.55;
  g.add(artifact);
  addBoxPart(g, kit, f.w * 0.66, 0.56, f.d * 0.66, lib.clearGlass, 0, 1.3, 0);
  parent.add(g);
}

function buildTrophyCase(
  parent: THREE.Object3D,
  kit: ArchitectureKitResources,
  lib: NocturneMaterialLibrary,
  f: CompositionFurniturePlacement,
  accentHex: string,
  batcher?: InteriorInstanceBatcher,
) {
  const span = Math.max(f.w, f.d);
  const count = Math.max(3, Math.floor(span / 0.72));
  const accentMat = getCachedAccent(kit, accentHex);
  if (batcher) {
    const p = { parentX: f.x, parentY: 0, parentZ: f.z, parentRotY: f.rotationY };
    batcher.addBox(kit.geos.box, kit.mats.slateDark, span, 0.56, 0.74, 0, 0.28, 0, p);
    batcher.addBox(kit.geos.box, lib.bronze, span + 0.08, 0.08, 0.8, 0, 0.58, 0, p);
    batcher.addBox(kit.geos.box, lib.bronze, span + 0.08, 0.1, 0.8, 0, f.h - 0.05, 0, p);
    batcher.addBox(kit.geos.box, lib.bronze, 0.08, f.h - 0.6, 0.7, -span * 0.5, f.h * 0.5 + 0.25, 0, p);
    batcher.addBox(kit.geos.box, lib.bronze, 0.08, f.h - 0.6, 0.7, span * 0.5, f.h * 0.5 + 0.25, 0, p);
    batcher.addBox(kit.geos.box, lib.bronze, span - 0.12, 0.04, 0.64, 0, 1.22, 0, p);
    batcher.addBox(kit.geos.box, lib.bronze, span - 0.12, 0.04, 0.64, 0, 1.76, 0, p);
    batcher.addBox(kit.geos.box, accentMat, span - 0.14, 0.04, 0.1, 0, f.h - 0.12, 0.26, { ...p, receiveShadow: false });
    for (let i = 0; i < count; i++) {
      const tx = -span * 0.36 + (i / Math.max(1, count - 1)) * (span * 0.72);
      const mat = i % 2 === 0 ? kit.mats.trophyGold : kit.mats.trophySilver;
      batcher.addBox(kit.geos.cyl, mat, 0.18, 0.28, 0.18, tx, 1.38, 0, { ...p, receiveShadow: false });
      batcher.addBox(kit.geos.cyl, mat, 0.26, 0.16, 0.26, tx, 1.92, 0, { ...p, receiveShadow: false });
    }
    batcher.addBox(kit.geos.box, lib.clearGlass, span - 0.12, f.h - 0.66, 0.04, 0, 1.44, 0.33, { ...p, receiveShadow: false });
    return;
  }
  const g = new THREE.Group();
  g.position.set(f.x, 0, f.z);
  g.rotation.y = f.rotationY;
  addBoxPart(g, kit, span, 0.56, 0.74, kit.mats.slateDark, 0, 0.28, 0);
  addBoxPart(g, kit, span + 0.08, 0.08, 0.8, lib.bronze, 0, 0.58, 0);
  addBoxPart(g, kit, span + 0.08, 0.1, 0.8, lib.bronze, 0, f.h - 0.05, 0);
  addBoxPart(g, kit, 0.08, f.h - 0.6, 0.7, lib.bronze, -span * 0.5, f.h * 0.5 + 0.25, 0);
  addBoxPart(g, kit, 0.08, f.h - 0.6, 0.7, lib.bronze, span * 0.5, f.h * 0.5 + 0.25, 0);
  addBoxPart(g, kit, span - 0.12, 0.04, 0.64, lib.bronze, 0, 1.22, 0);
  addBoxPart(g, kit, span - 0.12, 0.04, 0.64, lib.bronze, 0, 1.76, 0);
  addBoxPart(g, kit, span - 0.14, 0.04, 0.1, accentMat, 0, f.h - 0.12, 0.26);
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
  batcher?: InteriorInstanceBatcher,
) {
  const span = Math.max(f.w, f.d);
  const bayCount = Math.max(2, Math.floor(span / 1.15));
  const bayW = span / bayCount;
  if (batcher) {
    const p = { parentX: f.x, parentY: 0, parentZ: f.z, parentRotY: f.rotationY };
    for (let b = 0; b < bayCount; b++) {
      const bx = -span * 0.5 + (b + 0.5) * bayW;
      batcher.addBox(kit.geos.box, kit.mats.serverBody, bayW - 0.08, f.h, 0.88, bx, f.h * 0.5, 0, p);
      batcher.addBox(kit.geos.box, kit.mats.serverTrim, bayW - 0.04, 0.08, 0.92, bx, f.h + 0.02, 0, p);
      for (let u = 0; u < 6; u++) {
        const uy = 0.36 + u * 0.38;
        batcher.addBox(kit.geos.box, kit.mats.serverTrim, bayW - 0.22, 0.22, 0.04, bx, uy, 0.44, p);
        const ledMat = (seed + b + u) % 5 === 0 ? kit.mats.ledAmber : (b + u) % 2 === 0 ? kit.mats.ledCyan : kit.mats.ledGreen;
        batcher.addBox(kit.geos.box, ledMat, bayW * 0.28, 0.028, 0.025, bx - bayW * 0.18, uy, 0.465, p);
      }
    }
    return;
  }
  const g = new THREE.Group();
  g.position.set(f.x, 0, f.z);
  g.rotation.y = f.rotationY;
  for (let b = 0; b < bayCount; b++) {
    const bx = -span * 0.5 + (b + 0.5) * bayW;
    addBoxPart(g, kit, bayW - 0.08, f.h, 0.88, kit.mats.serverBody, bx, f.h * 0.5, 0);
    addBoxPart(g, kit, bayW - 0.04, 0.08, 0.92, kit.mats.serverTrim, bx, f.h + 0.02, 0);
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
  batcher?: InteriorInstanceBatcher,
) {
  if (batcher) {
    const p = { parentX: f.x, parentY: 0, parentZ: f.z, parentRotY: f.rotationY };
    batcher.addBox(kit.geos.box, lib.warmTimber, f.w, 0.08, 0.36, 0, 0.78, 0.24, p);
    batcher.addBox(kit.geos.box, kit.mats.slateDark, f.w - 0.16, 0.74, 0.08, 0, 0.37, 0.34, p);
    batcher.addBox(kit.geos.box, seatMat, f.w - 0.1, 0.09, 0.44, 0, 0.48, -0.14, p);
    batcher.addBox(kit.geos.box, lib.warmTimber, f.w - 0.1, 0.42, 0.08, 0, 0.72, -0.34, p);
    for (const sx of [-1, 1]) {
      batcher.addBox(kit.geos.box, kit.mats.slateDark, 0.1, 0.84, f.d - 0.08, sx * (f.w * 0.5 - 0.08), 0.42, 0, p);
    }
    return;
  }
  const g = new THREE.Group();
  g.position.set(f.x, 0, f.z);
  g.rotation.y = f.rotationY;
  addBoxPart(g, kit, f.w, 0.08, 0.36, lib.warmTimber, 0, 0.78, 0.24);
  addBoxPart(g, kit, f.w - 0.16, 0.74, 0.08, kit.mats.slateDark, 0, 0.37, 0.34);
  addBoxPart(g, kit, f.w - 0.1, 0.09, 0.44, seatMat, 0, 0.48, -0.14);
  addBoxPart(g, kit, f.w - 0.1, 0.42, 0.08, lib.warmTimber, 0, 0.72, -0.34);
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
  batcher?: InteriorInstanceBatcher,
) {
  const sofaW = Math.min(3.0, f.w * 0.74);
  if (batcher) {
    const p = { parentX: f.x, parentY: 0, parentZ: f.z, parentRotY: f.rotationY };
    batcher.addBox(kit.geos.box, seatMat, sofaW, 0.34, 0.84, 0, 0.24, -0.45, p);
    batcher.addBox(kit.geos.box, seatMat, sofaW, 0.46, 0.22, 0, 0.58, -0.78, p);
    batcher.addBox(kit.geos.box, lib.warmTimber, 0.22, 0.44, 0.84, -sofaW * 0.5 + 0.11, 0.36, -0.45, p);
    batcher.addBox(kit.geos.box, lib.warmTimber, 0.22, 0.44, 0.84, sofaW * 0.5 - 0.11, 0.36, -0.45, p);
    batcher.addBox(kit.geos.box, lib.warmTimber, sofaW * 0.56, 0.07, 0.68, 0, 0.38, 0.52, p);
    batcher.addBox(kit.geos.box, kit.mats.slateDark, 0.07, 0.36, 0.07, -sofaW * 0.22, 0.18, 0.52, p);
    batcher.addBox(kit.geos.box, kit.mats.slateDark, 0.07, 0.36, 0.07, sofaW * 0.22, 0.18, 0.52, p);
    batcher.addBox(kit.geos.box, kit.bookMats[0], 0.34, 0.06, 0.26, -0.22, 0.445, 0.52, p);
    return;
  }
  const g = new THREE.Group();
  g.position.set(f.x, 0, f.z);
  g.rotation.y = f.rotationY;
  addBoxPart(g, kit, sofaW, 0.34, 0.84, seatMat, 0, 0.24, -0.45);
  addBoxPart(g, kit, sofaW, 0.46, 0.22, seatMat, 0, 0.58, -0.78);
  addBoxPart(g, kit, 0.22, 0.44, 0.84, lib.warmTimber, -sofaW * 0.5 + 0.11, 0.36, -0.45);
  addBoxPart(g, kit, 0.22, 0.44, 0.84, lib.warmTimber, sofaW * 0.5 - 0.11, 0.36, -0.45);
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
  g.position.set(f.x, f.baseY ?? 0, f.z);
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
 * unified physical wall-mounted display anchor, wall pinboard, warm standing
 * lamp, and full curated furniture set.
 */
export function populateRoomComposition(
  interiorGroup: THREE.Group,
  kit: ArchitectureKitResources,
  lib: NocturneMaterialLibrary,
  comp: RoomCompositionSpec,
  wsTargetId: string,
  interactableMeshes: THREE.Mesh[],
  displayHandlesOut?: BuiltWorldDisplayHandle[],
  ownedDisposables?: Array<{ dispose: () => void }>,
  sharedBatcher?: InteriorInstanceBatcher,
): void {
  const roomGroup = new THREE.Group();
  const flY = comp.dimensions.floorY;
  roomGroup.position.set(0, flY, 0);
  const localDisposables = ownedDisposables ?? [];
  const ownsBatcher = !sharedBatcher;
  const batcher = sharedBatcher ?? new InteriorInstanceBatcher();
  const prevOffsetY = batcher.getOffsetY();
  if (!ownsBatcher) {
    batcher.setOffsetY(flY);
  }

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
      batcher.addBox(kit.geos.box, borderMat, prop.w + 0.18, 0.018, prop.d + 0.18, prop.x, 0.009, prop.z);
      batcher.addBox(kit.geos.box, baseMat, prop.w, 0.022, prop.d, prop.x, 0.012, prop.z);
    } else if (prop.kind === 'standing-lamp') {
      const lx = prop.x;
      const ly = prop.y - flY;
      const lz = prop.z;
      batcher.addBox(kit.geos.cyl, lib.bronze, 0.36, 0.06, 0.36, lx, ly + 0.03, lz, { receiveShadow: false });
      batcher.addBox(kit.geos.cyl, lib.bronze, 0.056, prop.h - 0.3, 0.056, lx, ly + prop.h * 0.5, lz, { receiveShadow: false });
      batcher.addBox(kit.geos.cyl, kit.mats.lampShade, 0.44, 0.28, 0.44, lx, ly + prop.h - 0.12, lz, { receiveShadow: false });
    } else if (prop.kind === 'wall-pinboard') {
      const p = { parentX: prop.x, parentY: prop.y - flY, parentZ: prop.z, parentRotY: prop.rotationY, receiveShadow: false };
      batcher.addBox(kit.geos.box, lib.warmTimber, prop.w + 0.16, prop.h + 0.16, 0.08, 0, 0, 0, p);
      batcher.addBox(kit.geos.box, kit.mats.pinPaper, prop.w, prop.h, 0.06, 0, 0, 0.03, p);
      batcher.addBox(kit.geos.box, getCachedAccent(kit, prop.accentHex ?? comp.hudMount.accentHex), prop.w, 0.06, 0.08, 0, prop.h * 0.5 - 0.03, 0.05, p);
      const sheetCount = Math.min(4, Math.max(2, Math.floor(prop.w / 1.05)));
      for (let s = 0; s < sheetCount; s++) {
        const sx = -prop.w * 0.34 + (s / Math.max(1, sheetCount - 1)) * prop.w * 0.68;
        batcher.addBox(kit.geos.box, kit.mats.pedestalMarble, 0.62, 0.48, 0.02, sx, s % 2 === 0 ? 0.18 : -0.16, 0.075, p);
      }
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
  const trimMat = getCachedBezel(kit, lib, comp.hudMount.bezelStyle);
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
    const lowerChordMat = comp.ceilingDetails.style === 'steel-truss' ? lib.bronze : trimMat;
    for (let i = 0; i < beamCount; i++) {
      const bx = rCx - rW * 0.42 + (i / (beamCount - 1)) * rW * 0.84;
      batcher.addBox(kit.geos.box, beamMat, 0.24, 0.36, beamDepth, bx, beamY, rCz);
      batcher.addBox(kit.geos.box, lowerChordMat, 0.26, 0.045, beamDepth, bx, beamY - 0.19, rCz);
    }
    batcher.addBox(kit.geos.box, beamMat, Math.max(4, rW - 0.12), 0.28, 0.22, rCx, beamY + 0.03, rCz);
    batcher.addBox(
      kit.geos.box,
      comp.ceilingDetails.style === 'steel-truss' ? accentMat : lib.bronze,
      Math.max(4, rW - 0.12),
      0.045,
      0.24,
      rCx,
      beamY - 0.12,
      rCz,
    );

    // Wall pilasters flanking the HUD & rhythmic bays along wide walls + continuous baseboard
    const hudHalfW = comp.hudMount.widthM * 0.5;
    batcher.addBox(kit.geos.box, trimMat, Math.max(4, rW - 0.16), 0.18, 0.14, rCx, 0.09, hudWallZLocal + wallFaceOffset);
    const dadoLeftEdge = comp.dimensions.minX + 0.08;
    const dadoRightEdge = comp.dimensions.maxX - 0.08;
    const gapHalfW = hudHalfW + 0.18;
    const gapLeft = comp.hudMount.localCenter.x - gapHalfW;
    const gapRight = comp.hudMount.localCenter.x + gapHalfW;
    if (gapLeft - dadoLeftEdge > 0.25) {
      const segW = gapLeft - dadoLeftEdge;
      batcher.addBox(kit.geos.box, lib.bronze, segW, 0.05, 0.1, dadoLeftEdge + segW * 0.5, comp.districtIdentity.dadoHeightM, hudWallZLocal + wallFaceOffset);
    }
    if (dadoRightEdge - gapRight > 0.25) {
      const segW = dadoRightEdge - gapRight;
      batcher.addBox(kit.geos.box, lib.bronze, segW, 0.05, 0.1, gapRight + segW * 0.5, comp.districtIdentity.dadoHeightM, hudWallZLocal + wallFaceOffset);
    }
    const pilasterSpacing = rW >= 24 ? 7.2 : 5.8;
    const pilCount = Math.max(2, Math.floor((rW - 1.6) / pilasterSpacing) + 1);
    for (let p = 0; p < pilCount; p++) {
      const px = comp.dimensions.minX + 1.1 + (p / Math.max(1, pilCount - 1)) * (rW - 2.2);
      if (Math.abs(px - comp.hudMount.localCenter.x) < comp.hudMount.widthM * 0.5 + 0.72) continue;
      batcher.addBox(kit.geos.box, trimMat, 0.28, slabY + 0.06, 0.22, px, (slabY + 0.06) * 0.5, hudWallZLocal + wallFaceOffset * 1.15);
      batcher.addBox(kit.geos.box, lib.bronze, 0.34, 0.08, 0.26, px, comp.districtIdentity.dadoHeightM, hudWallZLocal + wallFaceOffset * 1.25);
    }

    // Flanking architectural wall sconces framing the wall display anchor
    for (const side of [-1, 1]) {
      const sx = comp.hudMount.localCenter.x + side * (hudHalfW + 0.58);
      if (sx > comp.dimensions.minX + 0.8 && sx < comp.dimensions.maxX - 0.8) {
        batcher.addBox(kit.geos.box, trimMat, 0.22, slabY + 0.06, 0.18, sx, (slabY + 0.06) * 0.5, hudWallZLocal + wallFaceOffset * 1.15);
        batcher.addBox(kit.geos.box, kit.mats.lampShade, 0.1, 0.58, 0.12, sx, 2.25, hudWallZLocal + wallFaceOffset * 2.2);
      }
    }

    // Pendant light fixture suspended cleanly from the ceiling slab above primary workstation
    const px = comp.primaryWorkstation.x;
    const pz = comp.primaryWorkstation.z;
    const pendantY = Math.max(3.55, slabY - 0.92);
    const rodH = Math.max(0.35, slabY - pendantY + 0.08);
    batcher.addBox(kit.geos.cyl, lib.bronze, 0.05, rodH, 0.05, px, slabY - rodH * 0.5 + 0.04, pz, { receiveShadow: false });
    batcher.addBox(kit.geos.cyl, trimMat, 0.76, 0.14, 0.76, px, pendantY + 0.06, pz, { receiveShadow: false });
    batcher.addBox(kit.geos.cyl, kit.mats.lampShade, 0.56, 0.08, 0.56, px, pendantY - 0.02, pz, { receiveShadow: false });
  }

  // 3. Unified physical wall-mounted display anchor (derived from WORLD_DISPLAY_REGISTRY)
  const displayDef = getWorldDisplayForRoom(comp.roomId);
  if (displayDef) {
    const displayDisposables: Array<THREE.BufferGeometry | THREE.Material | THREE.Texture> = [];
    const displayCtx: DisplayKitContext = {
      unitBox: kit.geos.box,
      unitCyl: kit.geos.cyl,
      mats: {
        slateDark: kit.mats.slateDark,
        pedestalMarble: kit.mats.pedestalMarble,
        displayScreen: kit.mats.displayScreen,
        pinPaper: kit.mats.pinPaper,
        ceilingBaffle: kit.mats.ceilingBaffle,
        lampShade: kit.mats.lampShade,
      },
      disposables: displayDisposables,
      getBezelMat: (tone) =>
        getCachedBezel(kit, lib, tone as DistrictArchitecturalIdentity['bezelStyle']),
      getAccentMat: (hex) => getCachedAccent(kit, hex),
      addStaticPart: (geo, mat, w, h, d, x, y, z, opts) =>
        batcher.addBox(geo, mat, w, h, d, x, y, z, opts),
    };
    const handle = buildWorldDisplayAnchor(
      roomGroup,
      displayCtx,
      lib,
      comp,
      displayDef,
      wsTargetId,
      interactableMeshes,
    );
    localDisposables.push(...displayDisposables);
    displayHandlesOut?.push(handle);
  }

  // 4. Populate curated multi-part furniture pieces (repeated micro-parts batched into building InstancedMeshes)
  comp.furniture.forEach((f, idx) => {
    const seed = idx * 11 + comp.floorIndex * 7 + comp.roomName.length;
    if (f.kind === 'chair') {
      buildChair(roomGroup, kit, lib, f, seatMat, batcher);
    } else if (f.kind === 'planter') {
      buildPlanter(roomGroup, kit, lib, f, seed, batcher);
    } else if (f.kind === 'pedestal') {
      buildPedestal(roomGroup, kit, lib, f, comp.hudMount.accentHex, seed, batcher);
    } else if (f.kind === 'trophy-case') {
      buildTrophyCase(roomGroup, kit, lib, f, comp.hudMount.accentHex, batcher);
    } else if (f.kind === 'server-rack') {
      buildServerRack(roomGroup, kit, f, seed, batcher);
    } else if (f.kind === 'lecture-row') {
      buildLectureRow(roomGroup, kit, lib, f, seatMat, batcher);
    } else if (f.kind === 'sofa-cluster') {
      buildSofaCluster(roomGroup, kit, lib, f, seatMat, batcher);
    } else if (f.kind === 'podium') {
      buildPodium(roomGroup, kit, lib, f, wsTargetId, interactableMeshes);
    } else if (f.kind === 'console') {
      const base = addBoxPart(roomGroup, kit, f.w, f.h - 0.14, f.d, trimMat, f.x, (f.h - 0.14) * 0.5, f.z, true);
      batcher.addBox(kit.geos.box, lib.travertine, f.w + 0.14, 0.1, f.d + 0.14, f.x, f.h - 0.05, f.z);
      const deck = addBoxPart(roomGroup, kit, f.w * 0.78, 0.07, f.d * 0.54, kit.mats.displayScreen, f.x, f.h + 0.06, f.z);
      deck.rotation.x = isNorthHud ? 0.24 : -0.24;
      batcher.addBox(kit.geos.box, accentMat, f.w * 0.82, 0.04, 0.07, f.x, f.h + 0.03, f.z + (isNorthHud ? 0.26 : -0.26));
      base.userData = { interactableId: wsTargetId };
      deck.userData = { interactableId: wsTargetId };
      interactableMeshes.push(base, deck);
    } else if (f.kind === 'kiosk') {
      const body = addBoxPart(roomGroup, kit, f.w * 0.74, f.h * 0.94, f.d * 0.66, trimMat, f.x, f.h * 0.47, f.z, true);
      batcher.addBox(kit.geos.box, lib.bronze, f.w * 0.82, 0.1, f.d * 0.76, f.x, 0.05, f.z);
      batcher.addBox(kit.geos.box, lib.travertine, f.w * 0.8, 0.08, f.d * 0.72, f.x, f.h * 0.94, f.z);
      const panel = addBoxPart(roomGroup, kit, f.w * 0.66, 0.06, f.d * 0.5, kit.mats.displayScreen, f.x, f.h * 0.94 + 0.09, f.z);
      panel.rotation.x = isNorthHud ? 0.28 : -0.28;
      batcher.addBox(kit.geos.box, accentMat, f.w * 0.72, 0.035, 0.06, f.x, f.h * 0.94 + 0.04, f.z + (isNorthHud ? f.d * 0.28 : -f.d * 0.28));
      body.userData = { interactableId: wsTargetId };
      panel.userData = { interactableId: wsTargetId };
      interactableMeshes.push(body, panel);
    } else if (f.kind === 'counter') {
      const ctr = addBoxPart(roomGroup, kit, f.w, f.h - 0.12, f.d, kit.mats.slateDark, f.x, (f.h - 0.12) * 0.5, f.z, true);
      batcher.addBox(kit.geos.box, lib.travertine, f.w + 0.22, 0.14, f.d + 0.24, f.x, f.h - 0.06, f.z);
      batcher.addBox(kit.geos.box, lib.bronze, f.w * 0.92, 0.055, 0.09, f.x, f.h * 0.6, f.z + f.d * 0.5 + 0.02);
      batcher.addBox(kit.geos.box, kit.bookMats[seed % kit.bookMats.length], 0.42, 0.08, 0.5, f.x - f.w * 0.28, f.h + 0.04, f.z);
      batcher.addBox(kit.geos.box, lib.clearGlass, 0.06, 0.28, f.d * 0.65, f.x + f.w * 0.06, f.h + 0.14, f.z);
      ctr.userData = { interactableId: wsTargetId };
      interactableMeshes.push(ctr);
    } else if (f.kind === 'desk') {
      const top = addBoxPart(roomGroup, kit, f.w, 0.09, f.d, lib.warmTimber, f.x, f.h - 0.045, f.z, true);
      for (const sx of [-1, 1]) {
        batcher.addBox(kit.geos.box, kit.mats.slateDark, 0.12, f.h - 0.09, f.d - 0.2, f.x + sx * (f.w * 0.5 - 0.2), (f.h - 0.09) * 0.5, f.z);
      }
      const monX = f.x + f.w * 0.26;
      const laptopBase = addBoxPart(roomGroup, kit, 0.52, 0.03, 0.36, kit.mats.slateDark, monX, f.h + 0.015, f.z);
      const laptopScr = addBoxPart(roomGroup, kit, 0.52, 0.28, 0.03, kit.mats.displayScreen, monX, f.h + 0.15, f.z - (isNorthHud ? -0.16 : 0.16));
      laptopScr.rotation.x = isNorthHud ? -0.22 : 0.22;
      batcher.addBox(kit.geos.box, kit.bookMats[seed % kit.bookMats.length], 0.38, 0.075, 0.46, f.x - f.w * 0.08, f.h + 0.04, f.z + 0.05);
      batcher.addBox(kit.geos.box, lib.bronze, 0.16, 0.03, 0.16, f.x - f.w * 0.32, f.h + 0.015, f.z - 0.1);
      batcher.addBox(kit.geos.box, lib.bronze, 0.032, 0.28, 0.032, f.x - f.w * 0.32, f.h + 0.16, f.z - 0.1);
      batcher.addBox(kit.geos.box, kit.mats.lampShade, 0.2, 0.09, 0.2, f.x - f.w * 0.32, f.h + 0.32, f.z - 0.1);
      top.userData = { interactableId: wsTargetId };
      laptopBase.userData = { interactableId: wsTargetId };
      laptopScr.userData = { interactableId: wsTargetId };
      interactableMeshes.push(top, laptopBase, laptopScr);
    } else if (f.kind === 'table') {
      const top = addBoxPart(roomGroup, kit, f.w, 0.09, f.d, lib.warmTimber, f.x, f.h - 0.045, f.z, true);
      for (const sx of [-1, 1]) {
        batcher.addBox(kit.geos.box, kit.mats.slateDark, 0.12, f.h - 0.09, f.d - 0.24, f.x + sx * (f.w * 0.5 - 0.22), (f.h - 0.09) * 0.5, f.z);
      }
      batcher.addBox(kit.geos.box, kit.mats.pedestalMarble, 0.64, 0.025, 0.44, f.x - 0.12, f.h + 0.015, f.z + 0.04);
      batcher.addBox(kit.geos.box, kit.bookMats[seed % kit.bookMats.length], 0.36, 0.075, 0.44, f.x + f.w * 0.28, f.h + 0.04, f.z - 0.06);
      batcher.addBox(kit.geos.box, kit.bookMats[(seed + 2) % kit.bookMats.length], 0.32, 0.055, 0.38, f.x + f.w * 0.28, f.h + 0.105, f.z - 0.06);
      batcher.addBox(kit.geos.cyl, lib.bronze, 0.18, 0.03, 0.18, f.x - f.w * 0.3, f.h + 0.015, f.z - 0.08, { receiveShadow: false });
      batcher.addBox(kit.geos.cyl, lib.bronze, 0.048, 0.26, 0.048, f.x - f.w * 0.3, f.h + 0.15, f.z - 0.08, { receiveShadow: false });
      batcher.addBox(kit.geos.cyl, kit.mats.lampShade, 0.36, 0.12, 0.36, f.x - f.w * 0.3, f.h + 0.29, f.z - 0.08, { receiveShadow: false });
      top.userData = { interactableId: wsTargetId };
      interactableMeshes.push(top);
    } else if (f.kind === 'bench') {
      batcher.addBox(kit.geos.box, lib.warmTimber, f.w, 0.1, f.d, f.x, f.h - 0.05, f.z, { castShadow: true });
      batcher.addBox(kit.geos.box, kit.mats.slateDark, f.w - 0.16, f.h - 0.1, f.d - 0.34, f.x, (f.h - 0.1) * 0.5, f.z);
      batcher.addBox(kit.geos.box, seatMat, f.w - 0.14, 0.06, f.d - 0.1, f.x, f.h + 0.03, f.z);
    } else if (f.kind === 'bookshelf') {
      batcher.addBox(kit.geos.box, lib.darkHardwood, f.w, f.h, f.d, f.x, f.h * 0.5, f.z, { castShadow: true });
      batcher.addBox(kit.geos.box, lib.bronze, f.w + 0.14, 0.12, f.d + 0.14, f.x, f.h + 0.04, f.z);
      const isAlongZ = f.d > f.w;
      const shelfSpan = isAlongZ ? f.d : f.w;
      let shelfIdx = 0;
      for (let sy = 0.56; sy < f.h - 0.3; sy += 0.65) {
        batcher.addBox(kit.geos.box, lib.warmTimber, f.w + 0.05, 0.055, f.d + 0.05, f.x, sy, f.z);
        const count = Math.max(4, Math.floor((shelfSpan - 0.3) / 0.28));
        const slot = (shelfSpan - 0.24) / count;
        for (let b = 0; b < count; b++) {
          const bSeed = seed + shelfIdx * 7 + b * 13;
          if (bSeed % 8 === 0) continue;
          const bh = 0.3 + (bSeed % 5) * 0.04;
          const offset = -shelfSpan * 0.5 + 0.12 + (b + 0.5) * slot;
          if (isAlongZ) {
            batcher.addBox(kit.geos.box, kit.bookMats[bSeed % kit.bookMats.length], f.w * 0.82, bh, slot * 0.82, f.x, sy + 0.025 + bh * 0.5, f.z + offset);
          } else {
            batcher.addBox(kit.geos.box, kit.bookMats[bSeed % kit.bookMats.length], slot * 0.82, bh, f.d * 0.82, f.x + offset, sy + 0.025 + bh * 0.5, f.z);
          }
        }
        shelfIdx += 1;
      }
    }
  });

  // Flush only when caller did not provide a building-level sharedBatcher
  if (ownsBatcher) {
    batcher.flush(roomGroup, localDisposables);
  } else {
    batcher.setOffsetY(prevOffsetY);
  }
  interiorGroup.add(roomGroup);
}

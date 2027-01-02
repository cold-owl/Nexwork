import * as THREE from 'three';
import { getRoofMountedFeatureCenterY, type MegabuildingSpec } from '../../lib/nocturneBuildingSpecs';
import type { NocturneMaterialLibrary } from './nocturneMaterials';
import {
  InteriorInstanceBatcher,
  createArchitectureKitResources,
  populateRoomComposition,
  type ArchitectureKitResources,
} from './nocturneArchitectureKit';
import type { BuiltWorldDisplayHandle } from './nocturneDisplayKit';
import { safeDisposeResource } from './engine/assetLifecycle';
import { estimateGeometryBytes, estimateTextureBytes } from './engine/renderProfile';
import {
  DRAFTWORK_CAFETERIA_COUNTER,
  DRAFTWORK_CAFETERIA_INTERACTABLES,
  DRAFTWORK_CAFETERIA_KIOSK,
  DRAFTWORK_CAFETERIA_RUG,
  DRAFTWORK_CAFETERIA_TABLES,
} from '../../lib/draftworkCafeteria';
import {
  CIVIC_PORTICO_GEOMETRY,
  COMMUNITY_THEATRE_GEOMETRY,
  DRAFTWORK_CAFETERIA_ARCH,
  NOCTURNE_BUILDING_STANDARD,
  getAtriumCornerColumnSpecs,
  getAtriumFixtureSpecs,
  getAtriumSideWallPinboardCenterZ,
  getFloorCeilingElevationY,
  splitFacadeSpanAroundOpening,
} from '../../lib/worldGeometryManifest';
import {
  ART_DIRECTION_TYPOGRAPHY,
  DISTRICT_ART_DIRECTION,
  SIGNAGE_PLAQUE_STYLE,
} from '../../lib/nocturneArtDirection';

/**
 * NOCTURNE — 5-Stage Architectural Builder for Real Enclosed Multi-Floor Megabuildings.
 *
 * Every building is generated directly from `MegabuildingSpec` (single source of truth
 * shared with `nocturnePhysics.ts`):
 *  Stage 1: Primary enclosed structural massing (walls, real doorway portals, floor slabs, roof parapet)
 *  Stage 2: Structural frame (columns, pilasters, spandrel beams, entrance portico canopy)
 *  Stage 3: Facade systems (recessed glazed window bands, fins/louvers, mechanical crown, silhouette tower/dome)
 *  Stage 4: Real multi-floor interiors (atrium railings, partitions, stepped stairs, elevator shaft & cab,
 *           sliding double doors, furniture, bookshelves, interactive stations, warm cove illumination)
 *  Stage 5: Restrained cool architectural neon accent lines (never defining structural silhouette)
 */

export interface SlidingDoorRig {
  doorId: string;
  leftLeaf: THREE.Object3D;
  rightLeaf: THREE.Object3D;
  /** Simplified moving door panels used while the building is in LOD2/LOD3. */
  lowDetailLeftLeaf: THREE.Object3D;
  lowDetailRightLeaf: THREE.Object3D;
  baseLeftX: number;
  baseLeftZ: number;
  baseRightX: number;
  baseRightZ: number;
  slideAxis: 'x' | 'z';
  halfTravelM: number;
}

export interface ElevatorLandingDoorRig {
  floorIndex: number;
  leftLeaf: THREE.Mesh;
  rightLeaf: THREE.Mesh;
  baseLeftZ: number;
  baseRightZ: number;
}

export interface ElevatorRig {
  elevatorId: string;
  cabGroup: THREE.Group;
  doorLeft: THREE.Mesh;
  doorRight: THREE.Mesh;
  landingDoors: ElevatorLandingDoorRig[];
}

export interface BuiltMegabuilding {
  districtId: MegabuildingSpec['districtId'];
  root: THREE.Group;
  lod0Group: THREE.Group;
  lod1Group: THREE.Group;
  lod3Group: THREE.Group;
  interiorGroup: THREE.Group;
  doorRig: SlidingDoorRig;
  elevatorRig: ElevatorRig;
  interactableMeshes: THREE.Mesh[];
  displayHandles: BuiltWorldDisplayHandle[];
  occupancyMats: THREE.MeshStandardMaterial[];
}

export interface BuiltMegabuildingInterior {
  id: string;
  districtId: MegabuildingSpec['districtId'];
  group: THREE.Group;
  elevatorRig: ElevatorRig;
  interactableMeshes: THREE.Mesh[];
  displayHandles: BuiltWorldDisplayHandle[];
  occupancyMats: THREE.MeshStandardMaterial[];
  estimatedBytes: number;
  resourceCounts: {
    geometries: number;
    materials: number;
    textures: number;
  };
  dispose: () => void;
}

export interface BuiltMegabuildingShell {
  districtId: MegabuildingSpec['districtId'];
  root: THREE.Group;
  lod0Group: THREE.Group;
  lod1Group: THREE.Group;
  lod3Group: THREE.Group;
  doorRig: SlidingDoorRig;
  interactableMeshes: THREE.Mesh[];
}

export interface SharedShellGeometries {
  bolBaseGeo: THREE.CylinderGeometry;
  bolStemGeo: THREE.CylinderGeometry;
  bolDiffGeo: THREE.CylinderGeometry;
  bolRingGeo: THREE.TorusGeometry;
  bolCapGeo: THREE.CylinderGeometry;
}

function trackGeo<T extends THREE.BufferGeometry>(geos: THREE.BufferGeometry[], g: T): T {
  geos.push(g);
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
  const geometry = trackGeo(geos, new THREE.BoxGeometry(w, h, d));
  if (mat instanceof THREE.MeshStandardMaterial && mat.aoMap) {
    const uv = geometry.getAttribute('uv');
    if (uv && !geometry.getAttribute('uv2')) geometry.setAttribute('uv2', uv.clone());
  }
  const m = new THREE.Mesh(geometry, mat);
  m.position.set(x, y, z);
  m.castShadow = castShadow;
  m.receiveShadow = receiveShadow;
  parent.add(m);
  return m;
}

function addScaledBox(
  parent: THREE.Object3D,
  unitBox: THREE.BoxGeometry,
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
  if (mat instanceof THREE.MeshStandardMaterial && mat.aoMap) {
    const uv = unitBox.getAttribute('uv');
    if (uv && !unitBox.getAttribute('uv2')) unitBox.setAttribute('uv2', uv.clone());
  }
  const m = new THREE.Mesh(unitBox, mat);
  m.scale.set(w, h, d);
  m.position.set(x, y, z);
  m.castShadow = castShadow;
  m.receiveShadow = receiveShadow;
  parent.add(m);
  return m;
}
const _createBoxMesh = addBox;
const _createScaledBoxMesh = addScaledBox;

function pickPalette(spec: MegabuildingSpec, mats: NocturneMaterialLibrary) {
  const profile = DISTRICT_ART_DIRECTION[spec.districtId];
  const r = profile.materialRoles;
  return {
    primary: mats[r.primary],
    secondary: mats[r.secondary],
    trim: mats[r.trim],
    fin: mats[r.fin],
    floorMat: mats[r.floor],
    interiorWall: mats[r.interiorWall],
    roof: mats.districtRoofs[spec.districtId],
    cladding: mats.districtCladding[spec.districtId],
    facade: mats.districtFacades[spec.districtId],
    upholstery: mats.districtUpholstery[spec.districtId],
    accent: mats.districtAccents[spec.districtId],
  };
}

/** Generate a sleek smoked-obsidian holographic architectural signage plaque */
export function makeSignageTexture(
  title: string,
  subtitle: string,
  accentCss: string,
  opts?: { width?: number; height?: number },
): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = opts?.width ?? 1024;
  c.height = opts?.height ?? 148;
  const sx = c.width / 1024;
  const sy = c.height / 148;
  const ctx = c.getContext('2d')!;

  // Smoked obsidian glass backing gradient (from unified SIGNAGE_PLAQUE_STYLE)
  const bg = ctx.createLinearGradient(0, 0, c.width, c.height);
  bg.addColorStop(0, SIGNAGE_PLAQUE_STYLE.vellumTopHex);
  bg.addColorStop(1, SIGNAGE_PLAQUE_STYLE.vellumBottomHex);
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, c.width, c.height);

  // Faint holographic scanline lattice
  ctx.strokeStyle = SIGNAGE_PLAQUE_STYLE.rulingLineCss;
  ctx.lineWidth = 1;
  for (let y = 12 * sy; y < c.height; y += 10 * sy) {
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(c.width, y);
    ctx.stroke();
  }

  // Machined metallic outer frame & subtle inner hairline
  ctx.strokeStyle = SIGNAGE_PLAQUE_STYLE.inkBorderHex;
  ctx.lineWidth = Math.max(2, 4 * sx);
  ctx.strokeRect(4 * sx, 4 * sy, c.width - 8 * sx, c.height - 8 * sy);
  ctx.strokeStyle = 'rgba(158, 197, 227, 0.25)';
  ctx.lineWidth = Math.max(1, 1.5 * sx);
  ctx.strokeRect(14 * sx, 14 * sy, c.width - 28 * sx, c.height - 28 * sy);

  // Corner holographic targeting brackets
  const bLen = 20 * sx;
  ctx.strokeStyle = accentCss;
  ctx.lineWidth = Math.max(2, 3 * sx);
  for (const [cx, cy, dx, dy] of [
    [14 * sx, 14 * sy, 1, 1],
    [c.width - 14 * sx, 14 * sy, -1, 1],
    [14 * sx, c.height - 14 * sy, 1, -1],
    [c.width - 14 * sx, c.height - 14 * sy, -1, -1],
  ]) {
    ctx.beginPath();
    ctx.moveTo(cx + dx * bLen, cy);
    ctx.lineTo(cx, cy);
    ctx.lineTo(cx, cy + dy * bLen);
    ctx.stroke();
  }

  // District accent vertical bar & thin glowing datum line
  ctx.fillStyle = accentCss;
  ctx.fillRect(16 * sx, 18 * sy, Math.max(4, 10 * sx), c.height - 36 * sy);
  ctx.fillRect(16 * sx, c.height - 20 * sy, c.width - 32 * sx, Math.max(2, 3 * sy));

  // Status indicator node in upper right
  ctx.fillStyle = SIGNAGE_PLAQUE_STYLE.rivetBrassHex;
  ctx.beginPath();
  ctx.arc(c.width - 34 * sx, 34 * sy, Math.max(3, 5 * sx), 0, Math.PI * 2);
  ctx.fill();

  // Dynamic font fit so long titles retain generous horizontal breathing room
  const maxTextW = c.width - 130 * sx;
  let titlePx = Math.round(44 * sy);
  const minTitlePx = Math.round(26 * sy);
  ctx.font = `${ART_DIRECTION_TYPOGRAPHY.signageTitleWeight} ${titlePx}px ${ART_DIRECTION_TYPOGRAPHY.displayFamily}`;
  while (titlePx > minTitlePx && ctx.measureText(title).width > maxTextW) {
    titlePx -= Math.max(1, Math.round(2 * sy));
    ctx.font = `${ART_DIRECTION_TYPOGRAPHY.signageTitleWeight} ${titlePx}px ${ART_DIRECTION_TYPOGRAPHY.displayFamily}`;
  }
  ctx.fillStyle = SIGNAGE_PLAQUE_STYLE.inkTitleHex;
  ctx.textBaseline = 'middle';
  ctx.fillText(title, 54 * sx, 58 * sy);

  ctx.font = `${ART_DIRECTION_TYPOGRAPHY.signageSubtitleWeight} ${Math.max(10, Math.round(20 * sy))}px ${ART_DIRECTION_TYPOGRAPHY.monoFamily}`;
  ctx.fillStyle = SIGNAGE_PLAQUE_STYLE.inkSubtitleHex;
  ctx.fillText(subtitle.toUpperCase(), 54 * sx, 102 * sy);

  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

function resolveAccentHex(spec: MegabuildingSpec): string {
  return DISTRICT_ART_DIRECTION[spec.districtId].accentHexLight;
}

/**
 * Builds ONLY the lightweight exterior architectural shell, facade systems, crown silhouette,
 * entrance portico, signage plaque, sliding entrance doors, and door hit proxy.
 * Expensive multi-floor interiors are constructed lazily via `buildMegabuildingInterior`.
 */
export function buildEnclosedMegabuildingShell(
  spec: MegabuildingSpec,
  mats: NocturneMaterialLibrary,
  geos: THREE.BufferGeometry[],
  disposables: Array<{ dispose: () => void }>,
  sharedKit?: ArchitectureKitResources,
  sharedShellGeos?: SharedShellGeometries,
): BuiltMegabuildingShell {
  const root = new THREE.Group();
  root.position.set(spec.worldCenterX, 0, spec.worldCenterZ);
  root.name = `megabuilding-${spec.districtId}`;

  const lod3Group = new THREE.Group();
  const lod1Group = new THREE.Group();
  const lod0Group = new THREE.Group();
  const interactableMeshes: THREE.Mesh[] = [];
  const unitBox = sharedKit?.geos.box ?? trackGeo(geos, new THREE.BoxGeometry(1, 1, 1));
  const unitUv = unitBox.getAttribute('uv');
  if (unitUv) {
    if (!unitBox.getAttribute('uv1')) unitBox.setAttribute('uv1', unitUv.clone());
    if (!unitBox.getAttribute('uv2')) unitBox.setAttribute('uv2', unitUv.clone());
  }
  const shellBatcher = new InteriorInstanceBatcher();
  const shellLod3Batcher = new InteriorInstanceBatcher();
  const shellLod0Batcher = new InteriorInstanceBatcher();
  let shellPorticoGroup: THREE.Group | null = null;
  const resolveStaticBatchTarget = (
    parent: THREE.Object3D,
  ): { batcher: InteriorInstanceBatcher; usePorticoTransform: boolean } | null => {
    if (parent === lod3Group) return { batcher: shellLod3Batcher, usePorticoTransform: false };
    if (parent === lod1Group) return { batcher: shellBatcher, usePorticoTransform: false };
    if (parent === lod0Group) return { batcher: shellLod0Batcher, usePorticoTransform: false };
    if (shellPorticoGroup && parent === shellPorticoGroup) {
      return { batcher: shellBatcher, usePorticoTransform: true };
    }
    return null;
  };
  // Local shadow wrappers route static exterior boxes into per-LOD InstancedMeshes
  // instead of allocating unique BoxGeometries and individual draw calls per wall/trim.
  const addBox = (
    parent: THREE.Object3D,
    geoList: THREE.BufferGeometry[],
    w: number,
    h: number,
    d: number,
    mat: THREE.Material,
    x: number,
    y: number,
    z: number,
    castShadow = true,
    receiveShadow = true,
  ): THREE.Mesh | null => {
    const target = resolveStaticBatchTarget(parent);
    if (!target) {
      return _createBoxMesh(parent, geoList, w, h, d, mat, x, y, z, castShadow, receiveShadow);
    }
    target.batcher.addBox(unitBox, mat, w, h, d, x, y, z, {
      ...(target.usePorticoTransform && shellPorticoGroup
        ? {
            parentX: shellPorticoGroup.position.x,
            parentY: shellPorticoGroup.position.y,
            parentZ: shellPorticoGroup.position.z,
            parentRotY: shellPorticoGroup.rotation.y,
          }
        : {}),
      castShadow,
      receiveShadow,
    });
    return null;
  };
  const addScaledBox = (
    parent: THREE.Object3D,
    boxGeo: THREE.BoxGeometry,
    w: number,
    h: number,
    d: number,
    mat: THREE.Material,
    x: number,
    y: number,
    z: number,
    castShadow = true,
    receiveShadow = true,
  ): THREE.Mesh | null => {
    const target = resolveStaticBatchTarget(parent);
    if (!target || boxGeo !== unitBox) {
      return _createScaledBoxMesh(parent, boxGeo, w, h, d, mat, x, y, z, castShadow, receiveShadow);
    }
    target.batcher.addBox(unitBox, mat, w, h, d, x, y, z, {
      ...(target.usePorticoTransform && shellPorticoGroup
        ? {
            parentX: shellPorticoGroup.position.x,
            parentY: shellPorticoGroup.position.y,
            parentZ: shellPorticoGroup.position.z,
            parentRotY: shellPorticoGroup.rotation.y,
          }
        : {}),
      castShadow,
      receiveShadow,
    });
    return null;
  };

  const pal = pickPalette(spec, mats);
  const w = spec.widthM;
  const d = spec.depthM;
  const hw = w * 0.5;
  const hd = d * 0.5;
  const h = spec.shellHeightM;
  const accentHex = resolveAccentHex(spec);

  // ── STAGE 1: Primary Enclosed Shell, Doorway Cutout, Floor Slabs & Roof Parapet ──
  for (const ws of spec.walls) {
    if (ws.kind === 'exterior') {
      const mat = ws.glazed ? pal.primary : pal.secondary;
      addBox(lod3Group, geos, ws.w, ws.h, ws.d, mat, ws.x, ws.y, ws.z, true, true);
    } else if (ws.kind === 'slab') {
      addBox(lod3Group, geos, ws.w, ws.h, ws.d, pal.floorMat, ws.x, ws.y, ws.z, false, true);
    } else if (ws.kind === 'ceiling') {
      const ceilingMaterial = ws.glazed ? mats.structuralGlass : pal.roof;
      addBox(lod3Group, geos, ws.w, ws.h, ws.d, ceilingMaterial, ws.x, ws.y, ws.z, true, true);
    }
  }

  // Roof perimeter panels are rendered from the same specification as physics.
  const skyW = spec.atriumWidthM + 4;
  const skyD = spec.atriumDepthM + 4;

  // The glass skylight is rendered from the shared spec above, alongside its
  // ceiling collider. Do not add a second untracked pane here.

  // Batch repeated skylight steel ribs into InstancedMesh
  for (let rx = -skyW * 0.5 + 4; rx < skyW * 0.5; rx += 6) {
    shellBatcher.addBox(unitBox, pal.fin, 0.45, 0.9, skyD + 0.4, rx, h + 1.0, 0, { castShadow: true, receiveShadow: false });
  }
  for (let rz = -skyD * 0.5 + 4; rz < skyD * 0.5; rz += 6) {
    shellBatcher.addBox(unitBox, pal.fin, skyW + 0.4, 0.7, 0.4, 0, h + 1.0, rz, { castShadow: true, receiveShadow: false });
  }

  // Deep exterior stepped parapet crown fascia (unit box scaled)
  addScaledBox(lod3Group, unitBox, w + 5.2, 1.8, 1.8, pal.trim, 0, h + 2.2, -(hd + 1.8), true, true);
  addScaledBox(lod3Group, unitBox, w + 5.2, 1.8, 1.8, pal.trim, 0, h + 2.2, hd + 1.8, true, true);
  addScaledBox(lod3Group, unitBox, 1.8, 1.8, d + 5.2, pal.trim, -(hw + 1.8), h + 2.2, 0, true, true);
  addScaledBox(lod3Group, unitBox, 1.8, 1.8, d + 5.2, pal.trim, hw + 1.8, h + 2.2, 0, true, true);

  // Ground plinth podium ring elevating exterior base cleanly against street plaza
  addBox(lod3Group, geos, w + 12, 0.36, d + 12, mats.sidewalkStone, 0, -0.22, 0, false, true);

  // ── STAGE 2 & 3: Structural Frame, Spandrels, Recessed Glazing, Vertical Fins & Distinct Crown ──
  const buildFacadeDressing = (side: 'north' | 'south' | 'east' | 'west') => {
    const isH = side === 'north' || side === 'south';
    const span = isH ? w : d;
    const isEntrance = side === spec.entranceSide;
    const outward = side === 'north' || side === 'west' ? -1 : 1;
    const facePos = isH ? outward * (hd + 0.9) : outward * (hw + 0.9);
    const finSpacing = 6.5;
    const finCount = Math.floor(span / finSpacing);

    for (const fl of spec.floors) {
      const spY = fl.elevationY === 0 ? 0.35 : fl.elevationY - 0.15;
      const shouldSplitDoor = isEntrance && fl.index === 0;
      if (shouldSplitDoor) {
        // Keep the entrance threshold visually open; the old full-span beam crossed the portal.
        for (const segment of splitFacadeSpanAroundOpening(span, spec.doorWidthM, 0.9)) {
          if (isH) {
            shellBatcher.addBox(unitBox, pal.trim, segment.spanM, 0.72, 0.9, segment.centerOffsetM, spY, facePos, { castShadow: true, receiveShadow: true });
          } else {
            shellBatcher.addBox(unitBox, pal.trim, 0.9, 0.72, segment.spanM, facePos, spY, segment.centerOffsetM, { castShadow: true, receiveShadow: true });
          }
        }
      } else if (isH) {
        shellBatcher.addBox(unitBox, pal.trim, span + 1.8, 0.72, 0.9, 0, spY, facePos, { castShadow: true, receiveShadow: true });
      } else {
        shellBatcher.addBox(unitBox, pal.trim, 0.9, 0.72, span + 1.8, facePos, spY, 0, { castShadow: true, receiveShadow: true });
      }

      const floorH = spec.floors[1] ? spec.floors[1].elevationY : 5.2;
      const winH = Math.max(2.6, floorH - 1.5);
      const winY = fl.elevationY + 0.8 + winH * 0.5;
      const winOffset = facePos + outward * 0.12;

      if (!shouldSplitDoor) {
        if (isH) {
          shellBatcher.addBox(unitBox, mats.smokedGlass, span - 3.6, winH, 0.18, 0, winY, winOffset, { receiveShadow: false });
        } else {
          shellBatcher.addBox(unitBox, mats.smokedGlass, 0.18, winH, span - 3.6, winOffset, winY, 0, { receiveShadow: false });
        }
      } else {
        const wingW = (span - spec.doorWidthM - 6.0) * 0.5;
        for (const sgn of [-1, 1]) {
          const off = sgn * (spec.doorWidthM * 0.5 + 1.8 + wingW * 0.5);
          if (isH) {
            shellBatcher.addBox(unitBox, mats.smokedGlass, wingW, winH, 0.18, off, winY, winOffset, { receiveShadow: false });
          } else {
            shellBatcher.addBox(unitBox, mats.smokedGlass, 0.18, winH, wingW, winOffset, winY, off, { receiveShadow: false });
          }
        }
      }
    }

    for (let i = 0; i <= finCount; i++) {
      const u = -span * 0.5 + (i / finCount) * span;
      if (isEntrance && Math.abs(u) < spec.doorWidthM * 0.5 + 2.2) continue;
      const isCorner = i === 0 || i === finCount;
      const fw = isCorner ? 2.4 : 0.72;
      const fd = isCorner ? 2.4 : 1.35;
      const finMat = isCorner ? pal.secondary : pal.fin;
      if (isH) {
        shellBatcher.addBox(unitBox, finMat, fw, h + 1.2, fd, u, h * 0.5 + 0.3, facePos + outward * (fd * 0.35), { castShadow: true, receiveShadow: true });
      } else {
        shellBatcher.addBox(unitBox, finMat, fd, h + 1.2, fw, facePos + outward * (fd * 0.35), h * 0.5 + 0.3, u, { castShadow: true, receiveShadow: true });
      }
    }
  };
  buildFacadeDressing('north');
  buildFacadeDressing('south');
  buildFacadeDressing('east');
  buildFacadeDressing('west');

  // Monumental Cantilevered Entrance Portico Canopy, Flared Piers & Illuminated Signage
  const isEntH = spec.entranceSide === 'north' || spec.entranceSide === 'south';
  const porticoDepth = CIVIC_PORTICO_GEOMETRY.depthM;
  const porticoWidth = spec.doorWidthM + CIVIC_PORTICO_GEOMETRY.widthBeyondDoorM;
  const porticoH = spec.doorHeightM + CIVIC_PORTICO_GEOMETRY.heightBeyondDoorM;
  const porticoGroup = new THREE.Group();
  shellPorticoGroup = porticoGroup;
  if (spec.entranceSide === 'north') {
    porticoGroup.position.set(0, 0, -hd);
    porticoGroup.rotation.y = Math.PI;
  } else if (spec.entranceSide === 'south') {
    porticoGroup.position.set(0, 0, hd);
    porticoGroup.rotation.y = 0;
  } else if (spec.entranceSide === 'east') {
    porticoGroup.position.set(hw, 0, 0);
    porticoGroup.rotation.y = Math.PI * 0.5;
  } else {
    porticoGroup.position.set(-hw, 0, 0);
    porticoGroup.rotation.y = -Math.PI * 0.5;
  }
  addScaledBox(porticoGroup, unitBox, porticoWidth, 1.38, porticoDepth, pal.secondary, 0, porticoH + 0.54, porticoDepth * 0.5, true, true);
  addScaledBox(porticoGroup, unitBox, porticoWidth + 0.28, 0.16, porticoDepth + 0.24, mats.architecturalMetalDetail, 0, porticoH + 1.28, porticoDepth * 0.5, true, true);
  addScaledBox(porticoGroup, unitBox, porticoWidth + 0.16, 0.12, porticoDepth + 0.12, pal.fin, 0, porticoH - 0.16, porticoDepth * 0.5, false, true);
  addScaledBox(porticoGroup, unitBox, porticoWidth - 1.2, 0.08, porticoDepth - 1.0, pal.fin, 0, porticoH - 0.21, porticoDepth * 0.5, false, true);

  const ribCount = 5;
  for (let ri = 0; ri < ribCount; ri++) {
    const rx = -porticoWidth * 0.36 + (ri / (ribCount - 1)) * (porticoWidth * 0.72);
    addScaledBox(porticoGroup, unitBox, 0.22, 0.16, porticoDepth - 1.3, mats.architecturalMetalDetail, rx, porticoH - 0.26, porticoDepth * 0.5, false, false);
  }
  for (const lz of [porticoDepth * 0.34, porticoDepth * 0.68]) {
    addScaledBox(porticoGroup, unitBox, porticoWidth - 3.0, 0.07, 0.24, mats.lightPrimaryWarm, 0, porticoH - 0.25, lz, false, false);
  }

  // Recessed metal jambs and an almost flush mapped-stone sill make the entrance
  // readable as a real door opening without creating a step or a collision lip.
  const portalJambX = spec.doorWidthM * 0.5 + 0.16;
  for (const side of [-1, 1]) {
    addScaledBox(porticoGroup, unitBox, 0.2, spec.doorHeightM, 0.22,
      mats.architecturalMetalDetail, side * portalJambX, spec.doorHeightM * 0.5, 0.12, false, true);
  }
  addScaledBox(porticoGroup, unitBox, spec.doorWidthM + 0.4, 0.2, 0.24,
    mats.architecturalMetalDetail, 0, spec.doorHeightM + 0.08, 0.12, false, true);
  addScaledBox(porticoGroup, unitBox, spec.doorWidthM + 1.0, 0.08, 1.6,
    mats.architecturalStoneDetail, 0, 0.015, 0.35, false, true);
  // Thin emissive inlays guide both arrival and departure; no extra point lights.
  for (const side of [-1, 1]) {
    addScaledBox(porticoGroup, unitBox, 0.075, 0.035, porticoDepth + 4.0,
      mats.lightFunctionalPath, side * (spec.doorWidthM * 0.5 + 0.9), 0.038,
      (porticoDepth + 4.0) * 0.5, false, false);
  }

  // Share bollard geometries across all 9 districts (fallback to local if called standalone)
  const bolBaseGeo = sharedShellGeos?.bolBaseGeo ?? trackGeo(geos, new THREE.CylinderGeometry(0.19, 0.23, 0.1, 16));
  const bolStemGeo = sharedShellGeos?.bolStemGeo ?? trackGeo(geos, new THREE.CylinderGeometry(0.105, 0.145, 0.88, 16));
  const bolDiffGeo = sharedShellGeos?.bolDiffGeo ?? trackGeo(geos, new THREE.CylinderGeometry(0.092, 0.092, 0.12, 16));
  const bolRingGeo = sharedShellGeos?.bolRingGeo ?? trackGeo(geos, new THREE.TorusGeometry(0.112, 0.012, 8, 20));
  const bolCapGeo = sharedShellGeos?.bolCapGeo ?? trackGeo(geos, new THREE.CylinderGeometry(0.14, 0.16, 0.09, 16));

  for (const sgn of [-1, 1]) {
    const pierX = sgn * (porticoWidth * 0.5 - CIVIC_PORTICO_GEOMETRY.pierInsetFromOuterEdgeM);
    addScaledBox(porticoGroup, unitBox, CIVIC_PORTICO_GEOMETRY.pierBodyFootprintM, porticoH + 0.08, CIVIC_PORTICO_GEOMETRY.pierBodyFootprintM, pal.trim, pierX, porticoH * 0.5, porticoDepth - CIVIC_PORTICO_GEOMETRY.pierInsetFromOuterEdgeM, true, true);
    addScaledBox(porticoGroup, unitBox, CIVIC_PORTICO_GEOMETRY.pierBaseFootprintM, CIVIC_PORTICO_GEOMETRY.pierBaseHeightM, CIVIC_PORTICO_GEOMETRY.pierBaseFootprintM, mats.highDensityStructural, pierX, CIVIC_PORTICO_GEOMETRY.pierBaseHeightM * 0.5, porticoDepth - CIVIC_PORTICO_GEOMETRY.pierInsetFromOuterEdgeM, true, true);
    addScaledBox(porticoGroup, unitBox, 1.88, 0.14, 1.88, mats.polishedMetalTrim, pierX, 0.58, porticoDepth - CIVIC_PORTICO_GEOMETRY.pierInsetFromOuterEdgeM, true, false);
    addScaledBox(porticoGroup, unitBox, 0.16, porticoH - 1.2, 0.12, mats.carbonComposite, pierX, porticoH * 0.5 + 0.22, porticoDepth - 0.3, false, false);
    addScaledBox(porticoGroup, unitBox, 0.06, porticoH - 1.8, 0.05, pal.accent, pierX, porticoH * 0.5 + 0.22, porticoDepth - 0.24, false, false);

    const bolX = sgn * (spec.doorWidthM * 0.5 + CIVIC_PORTICO_GEOMETRY.bollardDoorClearanceM);
    const bolZ = porticoDepth + CIVIC_PORTICO_GEOMETRY.bollardForwardOffsetM;
    const bolBase = new THREE.Mesh(bolBaseGeo, pal.secondary);
    bolBase.position.set(bolX, 0.05, bolZ);
    bolBase.receiveShadow = true;
    const bolStem = new THREE.Mesh(bolStemGeo, pal.fin);
    bolStem.position.set(bolX, 0.54, bolZ);
    bolStem.castShadow = true;
    bolStem.receiveShadow = true;
    const bolDiffuser = new THREE.Mesh(bolDiffGeo, mats.lightPrimaryWarm);
    bolDiffuser.position.set(bolX, 1.03, bolZ);
    const bolAccentRing = new THREE.Mesh(bolRingGeo, pal.accent);
    bolAccentRing.rotation.x = Math.PI / 2;
    bolAccentRing.position.set(bolX, 0.96, bolZ);
    const bolCap = new THREE.Mesh(bolCapGeo, pal.trim);
    bolCap.position.set(bolX, 1.13, bolZ);
    bolCap.castShadow = true;
    porticoGroup.add(bolBase, bolStem, bolDiffuser, bolAccentRing, bolCap);
  }

  const signW = Math.min(porticoWidth - 3.8, 13.6);
  const signH = 1.48;
  const signY = porticoH + 0.54;
  const signZ = porticoDepth + 0.11;
  addScaledBox(porticoGroup, unitBox, signW + 0.36, signH + 0.24, 0.18, pal.trim, 0, signY, signZ - 0.05, true, false);
  addScaledBox(porticoGroup, unitBox, signW + 0.44, 0.08, 0.24, pal.fin, 0, signY + signH * 0.5 + 0.1, signZ - 0.01, false, false);
  addScaledBox(porticoGroup, unitBox, signW + 0.44, 0.08, 0.24, pal.fin, 0, signY - signH * 0.5 - 0.1, signZ - 0.01, false, false);
  addScaledBox(porticoGroup, unitBox, 0.1, signH + 0.24, 0.24, pal.fin, -signW * 0.5 - 0.17, signY, signZ - 0.01, false, false);
  addScaledBox(porticoGroup, unitBox, 0.1, signH + 0.24, 0.24, pal.fin, signW * 0.5 + 0.17, signY, signZ - 0.01, false, false);

  const signTex = makeSignageTexture(spec.name, `PUBLIC ENTRY · EXIT · L1–L${spec.floors.length}`, accentHex);
  disposables.push(signTex);
  const signMat = new THREE.MeshStandardMaterial({
    map: signTex,
    roughness: 0.72,
    metalness: 0.05,
    emissive: new THREE.Color('#c8e8ff'),
    emissiveMap: signTex,
    emissiveIntensity: 0.46,
  });
  disposables.push(signMat);
  const signMesh = new THREE.Mesh(trackGeo(geos, new THREE.PlaneGeometry(signW, signH)), signMat);
  signMesh.position.set(0, signY, signZ + 0.045);
  signMesh.name = 'portal-sign-' + spec.districtId + '-outside';
  porticoGroup.add(signMesh);
  const insideSignMesh = signMesh.clone();
  insideSignMesh.name = 'portal-sign-' + spec.districtId + '-inside';
  insideSignMesh.rotation.y = Math.PI;
  porticoGroup.add(insideSignMesh);

  addScaledBox(porticoGroup, unitBox, porticoWidth + 0.22, 0.08, 0.12, pal.accent, 0, porticoH + 1.38, porticoDepth + 0.08, false, false);

  // Distinctive sculptural entrance crown framing per district (strictly above porticoH + 1.4; zero collision impact)
  if (spec.style === 'rotunda-civic') {
    const portalHalo = new THREE.Mesh(
      trackGeo(geos, new THREE.TorusGeometry(porticoWidth * 0.44, 0.28, 8, 28, Math.PI)),
      mats.titanium,
    );
    portalHalo.position.set(0, porticoH + 1.4, porticoDepth - 0.8);
    porticoGroup.add(portalHalo);
    const portalGlow = new THREE.Mesh(
      trackGeo(geos, new THREE.TorusGeometry(porticoWidth * 0.44 + 0.36, 0.09, 6, 28, Math.PI)),
      pal.accent,
    );
    portalGlow.position.set(0, porticoH + 1.4, porticoDepth - 0.65);
    porticoGroup.add(portalGlow);
  } else if (spec.style === 'cantilever-studio') {
    const fin = new THREE.Mesh(trackGeo(geos, new THREE.BoxGeometry(porticoWidth + 5.2, 0.42, 4.6)), mats.titanium);
    fin.rotation.z = 0.07;
    fin.position.set(1.4, porticoH + 2.6, porticoDepth * 0.62);
    porticoGroup.add(fin);
    addScaledBox(porticoGroup, unitBox, 0.28, 2.2, 4.2, pal.accent, -porticoWidth * 0.46, porticoH + 2.1, porticoDepth * 0.62, false, false);
  } else if (spec.style === 'terraced-court') {
    for (let si = 0; si < 3; si++) {
      const sw = porticoWidth * (0.94 - si * 0.22);
      addScaledBox(porticoGroup, unitBox, sw, 0.32, 3.2 - si * 0.6, mats.titanium, 0, porticoH + 1.7 + si * 0.62, porticoDepth - 1.2 - si * 0.9, true, false);
      addScaledBox(porticoGroup, unitBox, sw + 0.2, 0.08, 0.14, pal.accent, 0, porticoH + 1.88 + si * 0.62, porticoDepth + 0.42 - si * 1.2, false, false);
    }
  } else if (spec.style === 'clerestory-archive') {
    const pedR = porticoWidth * 0.52;
    const pediment = new THREE.Mesh(trackGeo(geos, new THREE.CylinderGeometry(pedR, pedR, 2.4, 3)), mats.bronze);
    pediment.rotation.set(Math.PI * 0.5, Math.PI, 0);
    pediment.scale.set(1, 1, 0.26);
    pediment.position.set(0, porticoH + 1.65 + pedR * 0.13, porticoDepth - 0.6);
    porticoGroup.add(pediment);
    addScaledBox(porticoGroup, unitBox, porticoWidth + 0.8, 0.24, 2.4, mats.darkBronzeFin, 0, porticoH + 1.55, porticoDepth - 0.5, true, false);
  } else if (spec.style === 'panoramic-observatory') {
    const sensorArc = new THREE.Mesh(
      trackGeo(geos, new THREE.TorusGeometry(porticoWidth * 0.48, 0.22, 8, 30, Math.PI)),
      mats.satinAluminium,
    );
    sensorArc.scale.set(1, 0.42, 1);
    sensorArc.position.set(0, porticoH + 1.5, porticoDepth - 0.5);
    porticoGroup.add(sensorArc);
    const lens = new THREE.Mesh(trackGeo(geos, new THREE.SphereGeometry(0.45, 10, 8)), mats.neonCyan);
    lens.position.set(0, porticoH + 3.4, porticoDepth - 0.4);
    porticoGroup.add(lens);
  } else if (spec.style === 'timber-commons') {
    for (let bi = -3; bi <= 3; bi++) {
      addScaledBox(porticoGroup, unitBox, 0.34, 0.36, 4.6, mats.warmTimber, bi * (porticoWidth * 0.13), porticoH + 1.85, porticoDepth * 0.66, true, false);
    }
    addScaledBox(porticoGroup, unitBox, porticoWidth * 0.92, 0.22, 0.38, mats.foliageCanopy, 0, porticoH + 2.18, porticoDepth - 0.5, false, false);
  } else if (spec.style === 'arena-frontier') {
    for (const sgn of [-1, 1]) {
      addScaledBox(porticoGroup, unitBox, 0.85, 2.8, 1.8, mats.gunmetal, sgn * (porticoWidth * 0.45), porticoH + 2.7, porticoDepth - 1.1, true, false);
    }
    addScaledBox(porticoGroup, unitBox, porticoWidth * 0.96, 0.68, 1.6, mats.titanium, 0, porticoH + 3.9, porticoDepth - 1.1, true, false);
    addScaledBox(porticoGroup, unitBox, porticoWidth * 0.72, 0.14, 0.24, mats.neonAmber, 0, porticoH + 4.3, porticoDepth - 0.22, false, false);
  } else if (spec.style === 'vault-exchange') {
    for (const sgn of [-1, 1]) {
      const blade = new THREE.Mesh(trackGeo(geos, new THREE.BoxGeometry(0.48, 3.8, 2.4)), mats.bronze);
      blade.rotation.z = sgn * -0.18;
      blade.position.set(sgn * (porticoWidth * 0.46), porticoH + 3.1, porticoDepth - 0.9);
      porticoGroup.add(blade);
    }
    addScaledBox(porticoGroup, unitBox, porticoWidth * 0.86, 0.42, 1.4, mats.titanium, 0, porticoH + 4.4, porticoDepth - 0.9, true, false);
  } else if (spec.style === 'academy-quad') {
    const atriumVault = new THREE.Mesh(
      trackGeo(geos, new THREE.CylinderGeometry(porticoWidth * 0.44, porticoWidth * 0.44, porticoDepth * 0.92, 16, 1, true, 0, Math.PI)),
      mats.structuralGlass,
    );
    atriumVault.rotation.set(0, Math.PI * 0.5, Math.PI * 0.5);
    atriumVault.scale.set(0.36, 1, 1);
    atriumVault.position.set(0, porticoH + 1.4, porticoDepth * 0.5);
    porticoGroup.add(atriumVault);
    for (const rz of [0.22, 0.54, 0.86]) {
      const rib = new THREE.Mesh(trackGeo(geos, new THREE.TorusGeometry(porticoWidth * 0.45, 0.18, 6, 20, Math.PI)), mats.titanium);
      rib.scale.set(1, 0.37, 1);
      rib.position.set(0, porticoH + 1.4, porticoDepth * rz);
      porticoGroup.add(rib);
    }
  }

  lod1Group.add(porticoGroup);

  // ── STAGE 3: Nine Unmistakable Futuristic District Architectural Complexes (strictly above roof h; zero physics impact) ──
  if (spec.style === 'rotunda-civic') {
    // CENTRAL NEXUS — Monumental Futuristic City Hub: sculptural cathedral dome, exoskeleton arches,
    // double cantilevered observation halos, flaring aerodynamic core spire, and 4 corner transit pylons
    const drumBase = new THREE.Mesh(trackGeo(geos, new THREE.CylinderGeometry(20.6, 22.8, 3.6, 32)), pal.cladding);
    drumBase.position.set(0, h + 2.0, 0);
    lod3Group.add(drumBase);
    const drum = new THREE.Mesh(
      trackGeo(geos, new THREE.CylinderGeometry(18.6, 19.6, 11.0, 32, 1, true)),
      mats.layeredGlassFacade,
    );
    drum.position.set(0, h + 8.6, 0);
    lod3Group.add(drum);
    for (let mi = 0; mi < 20; mi++) {
      const a = (mi / 20) * Math.PI * 2;
      shellBatcher.addBox(unitBox, pal.fin, 0.48, 11.4, 0.9, Math.cos(a) * 19.0, h + 8.6, Math.sin(a) * 19.0, { rotY: -a, castShadow: true, receiveShadow: false });
    }
    const ringTop = new THREE.Mesh(trackGeo(geos, new THREE.TorusGeometry(19.0, 1.15, 10, 48)), mats.polishedMetalTrim);
    ringTop.rotation.x = Math.PI / 2;
    ringTop.position.set(0, h + 14.0, 0);
    lod3Group.add(ringTop);
    // Luminous sculpted civic cupola dome cradled inside exoskeleton ribs
    const dome = new THREE.Mesh(
      trackGeo(geos, new THREE.SphereGeometry(18.4, 28, 16, 0, Math.PI * 2, 0, Math.PI * 0.5)),
      mats.reflectiveGlass,
    );
    dome.position.set(0, h + 13.8, 0);
    dome.scale.set(1, 0.86, 1);
    lod3Group.add(dome);
    // Four soaring parabolic titanium exoskeleton arches cradling the spire complex
    for (let ai = 0; ai < 4; ai++) {
      const ang = (ai / 4) * Math.PI * 2 + Math.PI * 0.25;
      const arch = new THREE.Mesh(trackGeo(geos, new THREE.TorusGeometry(32, 1.85, 8, 32, Math.PI * 0.5)), mats.titanium);
      arch.rotation.y = -ang;
      arch.position.set(0, h + 14.0, 0);
      arch.scale.set(1.12, 1.72, 1);
      lod3Group.add(arch);
    }
    // Lower monumental cantilevered transit & sky-observation halo
    const skyHalo = new THREE.Mesh(trackGeo(geos, new THREE.TorusGeometry(26.0, 1.9, 10, 48)), pal.cladding);
    skyHalo.rotation.x = Math.PI / 2;
    skyHalo.position.set(0, h + 44.0, 0);
    lod3Group.add(skyHalo);
    const skyHaloGlass = new THREE.Mesh(trackGeo(geos, new THREE.CylinderGeometry(26.8, 25.0, 4.4, 36, 1, true)), mats.smartGlass);
    skyHaloGlass.position.set(0, h + 46.6, 0);
    lod3Group.add(skyHaloGlass);
    const accentHalo = new THREE.Mesh(trackGeo(geos, new THREE.TorusGeometry(27.4, 0.42, 6, 48)), pal.accent);
    accentHalo.rotation.x = Math.PI / 2;
    accentHalo.position.set(0, h + 44.0, 0);
    lod3Group.add(accentHalo);
    // Mid observation disc halo
    const midHalo = new THREE.Mesh(trackGeo(geos, new THREE.TorusGeometry(16.2, 1.25, 8, 36)), mats.polishedMetalTrim);
    midHalo.rotation.x = Math.PI / 2;
    midHalo.position.set(0, h + 68.0, 0);
    lod3Group.add(midHalo);
    // Soaring tiered crystalline central spire core with 4 flaring wing-fins
    const midCore = new THREE.Mesh(trackGeo(geos, new THREE.CylinderGeometry(7.2, 11.4, 42, 12)), pal.facade);
    midCore.position.set(0, h + 44.0, 0);
    lod3Group.add(midCore);
    const upperCore = new THREE.Mesh(trackGeo(geos, new THREE.CylinderGeometry(3.6, 7.0, 38, 12)), mats.illuminatedGlass);
    upperCore.position.set(0, h + 80.0, 0);
    lod3Group.add(upperCore);
    for (let fi = 0; fi < 4; fi++) {
      const fa = (fi / 4) * Math.PI * 2;
      const fin = new THREE.Mesh(trackGeo(geos, new THREE.BoxGeometry(1.25, 76, 5.4)), mats.titanium);
      fin.rotation.y = -fa;
      fin.position.set(Math.cos(fa) * 7.2, h + 62.0, Math.sin(fa) * 7.2);
      lod3Group.add(fin);
    }
    // Upper glowing crown ring & beacon spire reaching ~h + 132m
    const crownHalo = new THREE.Mesh(trackGeo(geos, new THREE.TorusGeometry(10.2, 0.52, 8, 32)), pal.accent);
    crownHalo.rotation.x = Math.PI / 2;
    crownHalo.position.set(0, h + 96.0, 0);
    lod3Group.add(crownHalo);
    const finial = new THREE.Mesh(trackGeo(geos, new THREE.CylinderGeometry(0.28, 1.5, 32, 8)), mats.titanium);
    finial.position.set(0, h + 115.0, 0);
    lod3Group.add(finial);
    const apexBeacon = new THREE.Mesh(trackGeo(geos, new THREE.SphereGeometry(1.85, 12, 10)), pal.accent);
    apexBeacon.position.set(0, h + 131.5, 0);
    lod3Group.add(apexBeacon);
    // Four corner sculpted transit pylons linked by elevated sky-ring conduits
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const px = sx * (w * 0.37);
        const pz = sz * (d * 0.35);
        const pav = new THREE.Mesh(trackGeo(geos, new THREE.CylinderGeometry(5.6, 7.6, 12.0, 8)), pal.secondary);
        pav.position.set(px, h + 6.0, pz);
        lod3Group.add(pav);
        const capGlass = new THREE.Mesh(trackGeo(geos, new THREE.CylinderGeometry(6.8, 5.6, 3.2, 8)), mats.structuralGlass);
        capGlass.position.set(px, h + 13.4, pz);
        lod3Group.add(capGlass);
        const pylonRing = new THREE.Mesh(trackGeo(geos, new THREE.TorusGeometry(7.0, 0.32, 6, 20)), pal.accent);
        pylonRing.rotation.x = Math.PI / 2;
        pylonRing.position.set(px, h + 15.0, pz);
        lod3Group.add(pylonRing);
        const pylonMast = new THREE.Mesh(trackGeo(geos, new THREE.CylinderGeometry(0.25, 0.7, 14, 6)), mats.titanium);
        pylonMast.position.set(px, h + 21.8, pz);
        lod3Group.add(pylonMast);
      }
    }
    // Sweeping perimeter nexus transport beams tying the 4 corner pylons together
    addBox(lod3Group, geos, w * 0.74, 1.4, 2.2, mats.satinAluminium, 0, h + 11.2, d * 0.35, false, false);
    addBox(lod3Group, geos, w * 0.74, 1.4, 2.2, mats.satinAluminium, 0, h + 11.2, -d * 0.35, false, false);
    addBox(lod3Group, geos, 2.2, 1.4, d * 0.7, mats.satinAluminium, w * 0.37, h + 11.2, 0, false, false);
    addBox(lod3Group, geos, 2.2, 1.4, d * 0.7, mats.satinAluminium, -w * 0.37, h + 11.2, 0, false, false);
  } else if (spec.style === 'cantilever-studio') {
    // PROJECT DISTRICT — Creative Technology Campus: asymmetric glass towers, bold suspended studio volume,
    // triple staggered skybridges, north-light exhibition sawtooths, and roof terrace garden
    // Low sawtooth Exhibition Pavilion on West half
    addBox(lod3Group, geos, w * 0.48, 8.8, d * 0.68, pal.secondary, -w * 0.21, h + 5.2, 0, true, true);
    addScaledBox(lod1Group, unitBox, w * 0.44, 5.6, 0.3, mats.structuralGlass, -w * 0.21, h + 5.2, d * 0.34, false, false);
    for (let si = 0; si < 4; si++) {
      const rx = -w * 0.38 + si * 12.6;
      const shed = new THREE.Mesh(trackGeo(geos, new THREE.CylinderGeometry(4.4, 4.4, 46, 3)), pal.cladding);
      shed.rotation.z = Math.PI * 0.5;
      shed.rotation.y = Math.PI * 0.5;
      shed.position.set(rx, h + 11.2, -2);
      lod3Group.add(shed);
      const skylight = new THREE.Mesh(trackGeo(geos, new THREE.BoxGeometry(1.8, 3.2, 44)), mats.structuralGlass);
      skylight.position.set(rx + 2.5, h + 11.6, -2);
      lod3Group.add(skylight);
    }
    // Roof garden deck over central terrace
    addScaledBox(lod3Group, unitBox, 26, 0.6, 28, mats.parkTurf, -w * 0.04, getRoofMountedFeatureCenterY(h, 0.6), d * 0.24, false, true);
    // Primary sculpted Milestone Glass Tower (East-North)
    const t1x = w * 0.31;
    const t1z = -d * 0.14;
    const t1 = new THREE.Mesh(trackGeo(geos, new THREE.CylinderGeometry(8.4, 12.2, 62, 8)), mats.arcologyCladding);
    t1.position.set(t1x, h + 31, t1z);
    lod3Group.add(t1);
    const t1Crown = new THREE.Mesh(trackGeo(geos, new THREE.CylinderGeometry(6.2, 8.8, 18, 8)), mats.structuralGlass);
    t1Crown.position.set(t1x, h + 70, t1z);
    lod3Group.add(t1Crown);
    const t1Ring = new THREE.Mesh(trackGeo(geos, new THREE.TorusGeometry(9.6, 0.42, 6, 24)), pal.accent);
    t1Ring.rotation.x = Math.PI / 2;
    t1Ring.position.set(t1x, h + 61.5, t1z);
    lod3Group.add(t1Ring);
    // Secondary slender curtain-wall Research Blade (Center-North)
    const t2x = w * 0.04;
    const t2z = -d * 0.22;
    const t2 = new THREE.Mesh(trackGeo(geos, new THREE.BoxGeometry(11.5, 58, 16.5)), mats.cityTowerFacade);
    t2.position.set(t2x, h + 29, t2z);
    lod3Group.add(t2);
    // Diagonal sliced architectural cap
    const t2Cap = new THREE.Mesh(trackGeo(geos, new THREE.BoxGeometry(12.2, 1.4, 17.2)), mats.titanium);
    t2Cap.rotation.z = 0.22;
    t2Cap.position.set(t2x, h + 58.6, t2z);
    lod3Group.add(t2Cap);
    // Third Tower — South-East glass studio core supporting the cantilevered floating box
    const t3x = w * 0.29;
    const t3z = d * 0.24;
    const t3 = new THREE.Mesh(trackGeo(geos, new THREE.BoxGeometry(13.5, 44, 13.5)), mats.cityTowerFacade);
    t3.position.set(t3x, h + 22, t3z);
    lod3Group.add(t3);
    // Dramatic SUSPENDED glass creative studio box cantilevered boldly westward over the pavilion
    const studioBox = new THREE.Mesh(trackGeo(geos, new THREE.BoxGeometry(34, 8.8, 15.5)), mats.structuralGlass);
    studioBox.position.set(w * 0.07, h + 34, d * 0.22);
    lod3Group.add(studioBox);
    addBox(lod3Group, geos, 35.4, 1.1, 16.8, mats.titanium, w * 0.07, h + 38.8, d * 0.22, true, true);
    addBox(lod3Group, geos, 35.4, 1.1, 16.8, mats.gunmetal, w * 0.07, h + 29.2, d * 0.22, true, true);
    addScaledBox(lod3Group, unitBox, 35.4, 0.34, 0.36, pal.accent, w * 0.07, h + 28.6, d * 0.22 + 8.4, false, false);
    // Diagonal tension struts cradling the suspended studio from the South-East core
    for (const sz of [-5.8, 5.8]) {
      const strut = new THREE.Mesh(trackGeo(geos, new THREE.BoxGeometry(1.1, 22, 1.1)), mats.titanium);
      strut.rotation.z = 0.58;
      strut.position.set(w * 0.16, h + 20, d * 0.22 + sz);
      lod3Group.add(strut);
    }
    // Triple staggered glazed skybridges connecting the studio campus towers
    for (const [bx1, bz1, bx2, bz2, by] of [
      [t1x, t1z, t2x, t2z, 26],
      [t1x, t1z, t2x, t2z, 46],
      [t1x, t1z, t3x, t3z, 36],
    ] as const) {
      const len = Math.hypot(bx2 - bx1, bz2 - bz1);
      const ang = Math.atan2(bz2 - bz1, bx2 - bx1);
      const bGroup = new THREE.Group();
      bGroup.position.set((bx1 + bx2) * 0.5, h + by, (bz1 + bz2) * 0.5);
      bGroup.rotation.y = -ang;
      const bridge = new THREE.Mesh(trackGeo(geos, new THREE.BoxGeometry(len, 3.8, 6.2)), mats.structuralGlass);
      bGroup.add(bridge);
      addScaledBox(bGroup, unitBox, len, 0.34, 6.6, pal.accent, 0, -2.0, 0, false, false);
      lod3Group.add(bGroup);
    }
    // Sweeping vertical titanium sky-fin & antenna mast
    addBox(lod3Group, geos, 2.8, 86, 20, mats.titanium, t1x + 8.0, h + 43, t1z, true, true);
    const mast = new THREE.Mesh(trackGeo(geos, new THREE.CylinderGeometry(0.28, 0.9, 26, 8)), pal.trim);
    mast.position.set(t1x + 8.0, h + 98, t1z);
    lod3Group.add(mast);
  } else if (spec.style === 'terraced-court') {
    // TASK COURT — Dramatic Tiered Megastructure: 5 cantilevered stepped biophilic decks,
    // sweeping curved solar-glass canopy, diagonal circulation tube, and monolithic command blade
    const terrColors = DISTRICT_ART_DIRECTION['task-court'].subWingHexes ?? ['#647087', '#3f68a8', '#6a58a8', '#3c7a62'];
    const tiers = 5;
    for (let idx = 0; idx < tiers; idx++) {
      const tx = -30 + idx * 14.8;
      const th = 9.5 + idx * 7.8;
      const tz = -16 + (idx % 2 === 0 ? 4 : -4);
      const tw = 16.5 - idx * 0.4;
      const td = 26 - idx * 1.4;
      addBox(lod3Group, geos, tw, th, td, pal.cladding, tx, h + th * 0.5 + 0.6, tz, true, true);
      // Cantilevered upper floor slab overhang creating unmistakable layered profile
      addBox(lod3Group, geos, tw + 4.4, 1.4, td + 4.0, pal.facade, tx, h + th + 0.4, tz, true, true);
      addScaledBox(lod3Group, unitBox, tw + 2.8, 0.55, td + 2.4, mats.parkTurf, tx, h + th + 1.25, tz, false, true);
      // Transparent perimeter sky-deck balustrades
      addScaledBox(lod3Group, unitBox, tw + 4.0, 1.6, 0.22, mats.clearGlass, tx, h + th + 2.2, tz + (td + 3.6) * 0.5, false, false);
      const hex = terrColors[idx % terrColors.length];
      const tMat = new THREE.MeshStandardMaterial({
        color: hex,
        emissive: hex,
        emissiveIntensity: 0.42,
        roughness: 0.58,
        metalness: 0.10,
      });
      disposables.push(tMat);
      addScaledBox(lod3Group, unitBox, tw + 4.4, 0.4, 0.42, tMat, tx, h + th + 0.25, tz + (td + 4.1) * 0.5, false, false);
    }
    // Sweeping curved cantilevered solar-glass vaulted canopy arcing over upper terraces
    const canopyGroup = new THREE.Group();
    canopyGroup.position.set(0, h + 18, -10);
    const canopy = new THREE.Mesh(
      trackGeo(geos, new THREE.CylinderGeometry(26, 26, 68, 22, 1, true, 0.14, Math.PI - 0.28)),
      mats.structuralGlass,
    );
    canopy.rotation.z = Math.PI * 0.5;
    canopyGroup.add(canopy);
    for (let ri = 0; ri < 7; ri++) {
      const rib = new THREE.Mesh(
        trackGeo(geos, new THREE.TorusGeometry(26.35, 0.72, 6, 24, Math.PI - 0.28)),
        mats.titanium,
      );
      rib.rotation.set(0, Math.PI * 0.5, 0.14);
      rib.position.x = -32 + ri * 10.6;
      canopyGroup.add(rib);
    }
    const canopyEdge = new THREE.Mesh(trackGeo(geos, new THREE.BoxGeometry(68, 0.65, 1.1)), pal.accent);
    canopyEdge.position.set(0, 3.6, 25.8);
    canopyGroup.add(canopyEdge);
    lod3Group.add(canopyGroup);
    // Sculptural diagonal enclosed glass circulation / sky-escalator tube rising across front deck
    const tubeGroup = new THREE.Group();
    tubeGroup.position.set(-4, h + 21, 18);
    tubeGroup.rotation.z = 0.54;
    const tube = new THREE.Mesh(trackGeo(geos, new THREE.BoxGeometry(58, 4.2, 5.2)), mats.structuralGlass);
    tubeGroup.add(tube);
    addScaledBox(tubeGroup, unitBox, 59, 0.5, 5.6, mats.titanium, 0, -2.3, 0, false, false);
    addScaledBox(tubeGroup, unitBox, 59, 0.5, 5.6, mats.titanium, 0, 2.3, 0, false, false);
    lod3Group.add(tubeGroup);
    // Monolithic sloped Command Blade rising at the apex (East end)
    const cmdTower = new THREE.Mesh(trackGeo(geos, new THREE.BoxGeometry(12.5, 62, 16)), mats.arcologyCladding);
    cmdTower.position.set(w * 0.32, h + 31, -d * 0.14);
    lod3Group.add(cmdTower);
    const cmdSideFin = new THREE.Mesh(trackGeo(geos, new THREE.BoxGeometry(2.2, 74, 19)), mats.titanium);
    cmdSideFin.position.set(w * 0.32 + 6.8, h + 37, -d * 0.14);
    lod3Group.add(cmdSideFin);
    const cmdCap = new THREE.Mesh(trackGeo(geos, new THREE.CylinderGeometry(0.4, 1.2, 20, 8)), pal.accent);
    cmdCap.position.set(w * 0.32 + 6.8, h + 82, -d * 0.14);
    lod3Group.add(cmdCap);
    // Elevated workflow sky-pavilion deck facing arrival court
    addBox(lod3Group, geos, w * 0.46, 5.0, 14, mats.structuralGlass, -6, h + 3.8, 18, false, false);
  } else if (spec.style === 'clerestory-archive') {
    // ARCHIVE — Monumental Futuristic Knowledge Institution: ribbed bronze-titanium vault basilica,
    // floating geometric Prism Repository, twin hexagonal data stacks, and soaring Knowledge Spire
    // Central grand glass & bronze-ribbed basilica vault
    addBox(lod3Group, geos, w * 0.72, 10.5, d * 0.44, pal.primary, 0, h + 5.8, 4, true, true);
    const barrel = new THREE.Mesh(
      trackGeo(geos, new THREE.CylinderGeometry(d * 0.24, d * 0.24, w * 0.76, 20, 1, false, 0, Math.PI)),
      mats.structuralGlass,
    );
    barrel.rotation.z = Math.PI * 0.5;
    barrel.scale.set(0.58, 1, 1);
    barrel.position.set(0, h + 10.8, 4);
    lod3Group.add(barrel);
    for (let ri = -4; ri <= 4; ri++) {
      const rib = new THREE.Mesh(trackGeo(geos, new THREE.TorusGeometry(d * 0.246, 0.58, 6, 22, Math.PI)), mats.bronze);
      rib.rotation.y = Math.PI * 0.5;
      rib.scale.set(1, 0.59, 1);
      rib.position.set(ri * (w * 0.088), h + 10.8, 4);
      lod3Group.add(rib);
    }
    // Floating tilted geometric Prism Repository hovering over rear cradle struts
    const prismCradle = new THREE.Group();
    prismCradle.position.set(0, h + 40, -d * 0.24);
    const prism = new THREE.Mesh(trackGeo(geos, new THREE.OctahedronGeometry(14.5, 0)), pal.facade);
    prism.scale.set(1.35, 0.95, 1.0);
    prism.rotation.y = Math.PI * 0.25;
    prismCradle.add(prism);
    const prismBand = new THREE.Mesh(trackGeo(geos, new THREE.TorusGeometry(16.8, 0.55, 8, 4)), mats.bronze);
    prismBand.rotation.x = Math.PI / 2;
    prismCradle.add(prismBand);
    const prismGlow = new THREE.Mesh(trackGeo(geos, new THREE.TorusGeometry(17.4, 0.34, 6, 32)), pal.accent);
    prismGlow.rotation.x = Math.PI / 2;
    prismCradle.add(prismGlow);
    lod3Group.add(prismCradle);
    // Four inclined monumental cradle piers lifting the prism vault
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        const pier = new THREE.Mesh(trackGeo(geos, new THREE.BoxGeometry(2.6, 38, 2.6)), mats.darkBronzeFin);
        pier.position.set(sx * 10.5, h + 19, -d * 0.24 + sz * 7.5);
        pier.rotation.z = sx * 0.16;
        pier.rotation.x = -sz * 0.14;
        lod3Group.add(pier);
      }
    }
    // Twin hexagonal Data Archive Vault monolith towers flanking the basilica
    for (const [sx, th] of [[-1, 56], [1, 46]] as const) {
      const tx = sx * (w * 0.34);
      const vault = new THREE.Mesh(trackGeo(geos, new THREE.CylinderGeometry(7.8, 9.2, th, 6)), mats.cityTowerFacade);
      vault.position.set(tx, h + th * 0.5, -d * 0.12);
      lod3Group.add(vault);
      const collar = new THREE.Mesh(trackGeo(geos, new THREE.CylinderGeometry(9.2, 9.2, 2.2, 6)), mats.bronze);
      collar.position.set(tx, h + th - 1.0, -d * 0.12);
      lod3Group.add(collar);
      const crownSlit = new THREE.Mesh(trackGeo(geos, new THREE.BoxGeometry(1.2, 9.5, 16.5)), pal.accent);
      crownSlit.position.set(tx, h + th - 5.5, -d * 0.12);
      lod3Group.add(crownSlit);
    }
    // Slender Knowledge Telemetry Needle rising behind the floating prism
    const needle = new THREE.Mesh(trackGeo(geos, new THREE.CylinderGeometry(0.32, 2.2, 54, 8)), mats.titanium);
    needle.position.set(0, h + 64, -d * 0.24);
    lod3Group.add(needle);
    for (const ry of [60, 72]) {
      const ring = new THREE.Mesh(trackGeo(geos, new THREE.TorusGeometry(ry > 65 ? 4.2 : 6.4, 0.38, 6, 20)), mats.bronze);
      ring.rotation.x = Math.PI / 2;
      ring.position.set(0, h + ry, -d * 0.24);
      lod3Group.add(ring);
    }
    // Expansive warm-glowing clerestory facade strips
    addScaledBox(lod0Group, unitBox, w * 0.68, 0.45, 0.35, pal.accent, 0, h + 10.6, d * 0.22 + 4.2, false, false);
    addScaledBox(lod0Group, unitBox, w * 0.68, 0.45, 0.35, pal.accent, 0, h + 10.6, -d * 0.22 + 3.8, false, false);
  } else if (spec.style === 'panoramic-observatory') {
    // OBSERVATORY — Spectacular Skyline Landmark: triple hyperboloid buttresses, tallest tapered spire,
    // double cantilevered observation saucers, split titanium dome with cyan optical slit, & 3 orbital rings
    const towerH = 84;
    const ox = 0;
    const oz = -d * 0.14;
    // Central tapered titanium-and-glass telemetry shaft
    const shaft = new THREE.Mesh(trackGeo(geos, new THREE.CylinderGeometry(9.2, 16.2, towerH, 16)), mats.arcologyCladding);
    shaft.position.set(ox, h + towerH * 0.5, oz);
    lod3Group.add(shaft);
    // Three soaring sculpted tripod buttress fins anchoring the tower
    for (let bi = 0; bi < 3; bi++) {
      const ba = (bi / 3) * Math.PI * 2 + Math.PI / 6;
      const fin = new THREE.Mesh(trackGeo(geos, new THREE.BoxGeometry(3.2, 62, 12.0)), mats.titanium);
      fin.rotation.y = -ba;
      fin.rotation.z = 0.18;
      fin.position.set(ox + Math.cos(ba) * 14.2, h + 28, oz + Math.sin(ba) * 14.2);
      lod3Group.add(fin);
    }
    // Lower cantilevered glass sky-lounge saucer
    const lowerDeck = new THREE.Mesh(trackGeo(geos, new THREE.CylinderGeometry(22.0, 11.8, 4.2, 28)), pal.cladding);
    lowerDeck.position.set(ox, h + towerH * 0.56, oz);
    lod3Group.add(lowerDeck);
    const lowerGlass = new THREE.Mesh(trackGeo(geos, new THREE.CylinderGeometry(20.6, 20.6, 3.6, 28)), mats.structuralGlass);
    lowerGlass.position.set(ox, h + towerH * 0.56 + 3.6, oz);
    lod3Group.add(lowerGlass);
    // Massive upper panoramic observatory saucer gallery
    const deckPlinth = new THREE.Mesh(trackGeo(geos, new THREE.CylinderGeometry(27.0, 15.0, 4.6, 32)), pal.cladding);
    deckPlinth.position.set(ox, h + towerH - 0.8, oz);
    lod3Group.add(deckPlinth);
    const obsDeck = new THREE.Mesh(trackGeo(geos, new THREE.CylinderGeometry(25.6, 23.2, 7.8, 32)), mats.structuralGlass);
    obsDeck.position.set(ox, h + towerH + 5.2, oz);
    lod3Group.add(obsDeck);
    const deckRim = new THREE.Mesh(trackGeo(geos, new THREE.TorusGeometry(26.4, 0.48, 8, 40)), pal.accent);
    deckRim.rotation.x = Math.PI / 2;
    deckRim.position.set(ox, h + towerH + 1.6, oz);
    lod3Group.add(deckRim);
    // Sculptural SPLIT architectural ceramic astronomical dome revealing luminous cyan zenith aperture slit
    for (const sgn of [-1, 1]) {
      const halfDome = new THREE.Mesh(
        trackGeo(geos, new THREE.SphereGeometry(16.2, 20, 14, sgn > 0 ? 0.22 : Math.PI + 0.22, Math.PI - 0.44, 0, Math.PI * 0.52)),
        mats.ceramicPanel,
      );
      halfDome.position.set(ox + sgn * 1.4, h + towerH + 8.6, oz);
      lod3Group.add(halfDome);
    }
    const zenithSlit = new THREE.Mesh(trackGeo(geos, new THREE.BoxGeometry(2.4, 15.5, 29.0)), mats.neonCyan);
    zenithSlit.position.set(ox, h + towerH + 14.5, oz);
    lod3Group.add(zenithSlit);
    // Triple intersecting tilted orbital armillary rings framing the crown
    const armConfigs = [
      { r: 24.5, tube: 0.68, mat: mats.bronze, rx: Math.PI * 0.34, ry: 0.4, rz: 0 },
      { r: 21.8, tube: 0.54, mat: mats.titanium, rx: -Math.PI * 0.28, ry: -0.65, rz: 0.3 },
      { r: 27.6, tube: 0.36, mat: pal.accent, rx: Math.PI * 0.48, ry: 0.15, rz: -0.45 },
    ];
    for (const cfg of armConfigs) {
      const arm = new THREE.Mesh(trackGeo(geos, new THREE.TorusGeometry(cfg.r, cfg.tube, 8, 44)), cfg.mat);
      arm.rotation.set(cfg.rx, cfg.ry, cfg.rz);
      arm.position.set(ox, h + towerH + 18.0, oz);
      lod3Group.add(arm);
    }
    // Needle telemetry spire reaching h + 124m
    const spire = new THREE.Mesh(trackGeo(geos, new THREE.CylinderGeometry(0.32, 1.45, 32, 12)), mats.titanium);
    spire.position.set(ox, h + towerH + 34, oz);
    lod3Group.add(spire);
    const beacon = new THREE.Mesh(trackGeo(geos, new THREE.SphereGeometry(1.4, 10, 8)), pal.accent);
    beacon.position.set(ox, h + towerH + 50, oz);
    lod3Group.add(beacon);
  } else if (spec.style === 'timber-commons') {
    // COMMONS — Futuristic Botanical District: triple undulating glass conservatory geodesic domes,
    // warm acoustic-timber pavilions, elevated sky-garden loop, rooftop water strips, and botanical light spires
    // Central monumental Grand Botanical Conservatory Dome
    const centerBase = new THREE.Mesh(trackGeo(geos, new THREE.CylinderGeometry(23.5, 25.0, 4.4, 24)), mats.warmTimber);
    centerBase.position.set(0, h + 2.4, 0);
    lod3Group.add(centerBase);
    const centerDome = new THREE.Mesh(
      trackGeo(geos, new THREE.SphereGeometry(22.5, 22, 12, 0, Math.PI * 2, 0, Math.PI * 0.52)),
      mats.structuralGlass,
    );
    centerDome.position.set(0, h + 4.4, 0);
    centerDome.scale.set(1.12, 0.96, 1.0);
    lod3Group.add(centerDome);
    // Gleaming diagrid arch ribs arcing over the central conservatory dome
    for (let ai = 0; ai < 6; ai++) {
      const arch = new THREE.Mesh(trackGeo(geos, new THREE.TorusGeometry(23.2, 0.58, 6, 26, Math.PI)), mats.titanium);
      arch.rotation.y = (ai / 6) * Math.PI;
      arch.scale.set(1.08, 0.94, 1.0);
      arch.position.set(0, h + 4.4, 0);
      lod3Group.add(arch);
    }
    // Lush emerald canopy mounds visible inside the transparent conservatory!
    for (const [gx, gz, gr] of [[0, 0, 8.5], [-9, -5, 5.8], [9, 4, 6.2], [-4, 8, 5.0]] as const) {
      const treeBall = new THREE.Mesh(trackGeo(geos, new THREE.DodecahedronGeometry(gr, 1)), mats.foliageCanopy);
      treeBall.scale.set(1.0, 0.85, 1.0);
      treeBall.position.set(gx, h + 7.2 + gr * 0.4, gz);
      lod3Group.add(treeBall);
    }
    // Twin flanking glass conservatory garden domes + elevated linking sky-walkways
    for (const sx of [-1, 1]) {
      const dx = sx * (w * 0.34);
      const sideBase = new THREE.Mesh(trackGeo(geos, new THREE.CylinderGeometry(12.2, 13.5, 3.6, 18)), mats.warmTimber);
      sideBase.position.set(dx, h + 2.0, -4);
      lod3Group.add(sideBase);
      const sideDome = new THREE.Mesh(
        trackGeo(geos, new THREE.SphereGeometry(11.8, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.52)),
        mats.clearGlass,
      );
      sideDome.position.set(dx, h + 3.8, -4);
      lod3Group.add(sideDome);
      const sideRing = new THREE.Mesh(trackGeo(geos, new THREE.TorusGeometry(12.2, 0.52, 6, 24)), mats.titanium);
      sideRing.rotation.x = Math.PI / 2;
      sideRing.position.set(dx, h + 3.8, -4);
      lod3Group.add(sideRing);
      const innerFoliage = new THREE.Mesh(trackGeo(geos, new THREE.DodecahedronGeometry(5.6, 1)), mats.foliageCanopy);
      innerFoliage.position.set(dx, h + 7.6, -4);
      lod3Group.add(innerFoliage);
      // Connecting elevated glass botanical walkway bridge
      const linkBridge = new THREE.Mesh(trackGeo(geos, new THREE.BoxGeometry(16, 2.8, 5.2)), mats.structuralGlass);
      linkBridge.position.set(sx * (w * 0.2), h + 9.2, -2);
      lod3Group.add(linkBridge);
      // Slender bio-luminescent garden light spires flanking the rear terrace
      const spireCol = new THREE.Mesh(trackGeo(geos, new THREE.CylinderGeometry(2.6, 4.8, 34, 8)), mats.structuralGlass);
      spireCol.position.set(dx, h + 17, -d * 0.28);
      lod3Group.add(spireCol);
      const halo = new THREE.Mesh(trackGeo(geos, new THREE.TorusGeometry(4.4, 0.36, 6, 20)), pal.accent);
      halo.rotation.x = Math.PI / 2;
      halo.position.set(dx, h + 31, -d * 0.28);
      lod3Group.add(halo);
    }
    // Sweeping rooftop water reflection basins & landscaped emerald turf plazas
    for (const sz of [-1, 1]) {
      addScaledBox(lod3Group, unitBox, w * 0.68, 0.52, 10.0, mats.parkTurf, 0, getRoofMountedFeatureCenterY(h, 0.52), sz * (d * 0.34), false, true);
      addScaledBox(lod3Group, unitBox, w * 0.44, 0.58, 3.2, mats.waterSurface, 0, getRoofMountedFeatureCenterY(h, 0.58), sz * (d * 0.34), false, false);
    }
  } else if (spec.style === 'arena-frontier') {
    // FRONTIER — Experimental Tech & Industrial Megastructure: 4 massive leaning mega-pylon buttresses,
    // suspended Oculus Arena ring with truss cables, twin industrial test reactors, & overhead gantry crane
    const collar = new THREE.Mesh(trackGeo(geos, new THREE.CylinderGeometry(31, 39, 12.8, 8)), pal.cladding);
    collar.position.set(0, h + 6.4, 0);
    lod3Group.add(collar);
    const upperRing = new THREE.Mesh(trackGeo(geos, new THREE.TorusGeometry(29, 2.5, 8, 16)), mats.gunmetal);
    upperRing.rotation.x = Math.PI / 2;
    upperRing.position.set(0, h + 14.0, 0);
    lod3Group.add(upperRing);
    const oculusDome = new THREE.Mesh(
      trackGeo(geos, new THREE.CylinderGeometry(18, 28, 8.2, 16, 1, true)),
      mats.structuralGlass,
    );
    oculusDome.position.set(0, h + 17.2, 0);
    lod3Group.add(oculusDome);
    // Glowing recessed fusion/telemetry aperture floor beneath the floating ring
    const dish = new THREE.Mesh(trackGeo(geos, new THREE.CylinderGeometry(12, 14, 1.2, 24)), pal.accent);
    dish.position.set(0, h + 13.4, 0);
    lod3Group.add(dish);
    // Suspended elevated industrial Oculus Arena Halo hovering dramatically at h + 40m
    const suspendedHalo = new THREE.Mesh(trackGeo(geos, new THREE.TorusGeometry(25.5, 2.1, 8, 32)), mats.gunmetal);
    suspendedHalo.rotation.x = Math.PI / 2;
    suspendedHalo.position.set(0, h + 40.0, 0);
    lod3Group.add(suspendedHalo);
    const arenaBeacon = new THREE.Mesh(trackGeo(geos, new THREE.TorusGeometry(27.2, 0.44, 6, 36)), pal.accent);
    arenaBeacon.rotation.x = Math.PI / 2;
    arenaBeacon.position.set(0, h + 40.0, 0);
    lod3Group.add(arenaBeacon);
    // Four colossal leaning mega-buttress pylons cradling the floating ring + diagonal truss struts
    for (let pi = 0; pi < 4; pi++) {
      const a = (pi / 4) * Math.PI * 2 + Math.PI * 0.25;
      const px = Math.cos(a) * (w * 0.39);
      const pz = Math.sin(a) * (d * 0.37);
      const pylon = new THREE.Mesh(trackGeo(geos, new THREE.BoxGeometry(6.4, 58, 6.4)), pal.secondary);
      pylon.position.set(px * 0.9, h + 29.0, pz * 0.9);
      pylon.rotation.z = -Math.cos(a) * 0.14;
      pylon.rotation.x = Math.sin(a) * 0.14;
      lod3Group.add(pylon);
      // Brushed steel exoskeleton spine along each pylon
      const spine = new THREE.Mesh(trackGeo(geos, new THREE.BoxGeometry(2.0, 62, 7.6)), mats.titanium);
      spine.rotation.y = -a;
      spine.position.set(px * 0.88, h + 31.0, pz * 0.88);
      spine.rotation.z = -Math.cos(a) * 0.14;
      spine.rotation.x = Math.sin(a) * 0.14;
      lod3Group.add(spine);
      const tip = new THREE.Mesh(trackGeo(geos, new THREE.ConeGeometry(4.6, 13.5, 4)), pal.accent);
      tip.rotation.y = Math.PI * 0.25;
      tip.position.set(px * 0.78, h + 63.5, pz * 0.78);
      lod3Group.add(tip);
    }
    // Twin industrial test reactor cylinders with amber telemetry rings along the North deck
    for (const sx of [-1, 1]) {
      const rx = sx * (w * 0.32);
      const rz = -d * 0.29;
      const reactor = new THREE.Mesh(trackGeo(geos, new THREE.CylinderGeometry(6.2, 7.2, 24, 14)), pal.cladding);
      reactor.position.set(rx, h + 12, rz);
      lod3Group.add(reactor);
      const rRing = new THREE.Mesh(trackGeo(geos, new THREE.TorusGeometry(6.8, 0.35, 6, 20)), mats.neonAmber);
      rRing.rotation.x = Math.PI / 2;
      rRing.position.set(rx, h + 21, rz);
      lod3Group.add(rRing);
    }
    // Heavy overhead industrial gantry truss beam spanning the North test deck
    addBox(lod3Group, geos, w * 0.68, 2.4, 3.2, mats.titanium, 0, h + 28.5, -d * 0.29, false, false);
  } else if (spec.style === 'vault-exchange') {
    // EXCHANGE — Monumental Financial Skyscraper Citadel: soaring asymmetrical twin glass skyscrapers
    // with sliced crowns, massive cantilevered suspended sky-vault atrium block, & champagne-titanium trim
    const podium = addBox(lod3Group, geos, w * 0.78, 7.2, d * 0.72, pal.cladding, 0, h + 3.8, 0, true, true);
    void podium;
    addScaledBox(lod3Group, unitBox, w * 0.8, 0.85, d * 0.74, mats.bronze, 0, h + 7.5, 0, true, true);
    // Twin soaring asymmetrical glass-and-limestone skyscrapers with diagonal chamfered bronze crowns
    const towerOffset = w * 0.27;
    for (const [sx, towerH, rotZ] of [[-1, 88, 0.26], [1, 74, -0.22]] as const) {
      const tx = sx * towerOffset;
      const core = new THREE.Mesh(trackGeo(geos, new THREE.BoxGeometry(19.5, towerH, 22.0)), mats.cityTowerFacade);
      core.position.set(tx, h + towerH * 0.5 + 4, 0);
      lod3Group.add(core);
      // Premium champagne-bronze vertical structural edge columns
      for (const cx of [-9.9, 9.9]) {
        for (const cz of [-11.2, 11.2]) {
          addBox(lod3Group, geos, 1.35, towerH + 3, 1.35, mats.bronze, tx + cx, h + towerH * 0.5 + 4.5, cz, false, false);
        }
      }
      // Sculpted diagonally sliced crown parapet in district stone-bronze palette
      const crown = new THREE.Mesh(trackGeo(geos, new THREE.BoxGeometry(20.6, 5.2, 23.0)), pal.roof);
      crown.rotation.z = rotZ;
      crown.position.set(tx, h + towerH + 4.5, 0);
      lod3Group.add(crown);
      // Luminous subtle roofline trim band
      addScaledBox(lod3Group, unitBox, 20.8, 0.36, 0.36, pal.accent, tx, h + towerH + 1.5, 11.4, false, false);
    }
    // MASSIVE SUSPENDED SKY-VAULT ATRIUM BLOCK floating cleanly between both skyscrapers at h + 52m
    const vaultY = h + 52;
    const vaultBlock = new THREE.Mesh(trackGeo(geos, new THREE.BoxGeometry(towerOffset * 2 - 4, 14.5, 18.5)), mats.structuralGlass);
    vaultBlock.position.set(0, vaultY, 0);
    lod3Group.add(vaultBlock);
    // Premium brushed bronze upper & charcoal structural lower coffer plates
    addBox(lod3Group, geos, towerOffset * 2 - 2, 1.6, 19.8, mats.bronze, 0, vaultY + 7.8, 0, true, true);
    addBox(lod3Group, geos, towerOffset * 2 - 2, 1.8, 19.8, pal.secondary, 0, vaultY - 7.8, 0, true, true);
    addScaledBox(lod3Group, unitBox, towerOffset * 2 - 2, 0.42, 0.42, pal.accent, 0, vaultY - 8.7, 9.8, false, false);
    addScaledBox(lod3Group, unitBox, towerOffset * 2 - 2, 0.42, 0.42, pal.accent, 0, vaultY - 8.7, -9.8, false, false);
    // Lower panoramic skybridge connecting podium lobby levels
    const lowBridge = new THREE.Mesh(trackGeo(geos, new THREE.BoxGeometry(towerOffset * 2 - 6, 4.2, 8.8)), mats.structuralGlass);
    lowBridge.position.set(0, h + 22, 0);
    lod3Group.add(lowBridge);
    // Slender executive mast atop the taller West skyscraper reaching h + 114m
    const mast = new THREE.Mesh(trackGeo(geos, new THREE.CylinderGeometry(0.3, 1.25, 24, 8)), mats.titanium);
    mast.position.set(-towerOffset, h + 104, 0);
    lod3Group.add(mast);
  } else if (spec.style === 'academy-quad') {
    // THE ACADEMY — Spectacular Futuristic University Campus: iconic central spire complex with
    // double cantilevered halo decks, arched-glass Lecture Hall wing, Research Tower with floating lab pods,
    // twin Seminar Pavilions, 4 elevated glass skybridges, and an elevated landscaped Quad Sky-Garden!
    // 1. Elevated Landscaped Central Quad Sky-Garden & Reflecting Courtyard Pool
    addScaledBox(lod3Group, unitBox, w * 0.56, 0.55, d * 0.52, mats.parkTurf, 0, getRoofMountedFeatureCenterY(h, 0.55), 8, false, true);
    addScaledBox(lod3Group, unitBox, 16, 0.62, 11, mats.waterSurface, 0, getRoofMountedFeatureCenterY(h, 0.62), 12, false, false);
    for (const [gx, gz] of [[-16, 12], [16, 12], [-18, 2], [18, 2]] as const) {
      const tree = new THREE.Mesh(trackGeo(geos, new THREE.DodecahedronGeometry(3.4, 1)), mats.foliageCanopy);
      tree.position.set(gx, h + 4.4, gz);
      lod3Group.add(tree);
    }
    // 2. Iconic Central University Rotunda & Spire Complex (North-Center)
    const acZ = -d * 0.25;
    const baseDrum = new THREE.Mesh(trackGeo(geos, new THREE.CylinderGeometry(14.5, 16.5, 22, 16)), pal.cladding);
    baseDrum.position.set(0, h + 11, acZ);
    lod3Group.add(baseDrum);
    const baseGlass = new THREE.Mesh(trackGeo(geos, new THREE.CylinderGeometry(13.8, 13.8, 18, 16, 1, true)), mats.structuralGlass);
    baseGlass.position.set(0, h + 30, acZ);
    lod3Group.add(baseGlass);
    const midT = new THREE.Mesh(trackGeo(geos, new THREE.CylinderGeometry(8.6, 11.4, 34, 10)), pal.facade);
    midT.position.set(0, h + 52, acZ);
    lod3Group.add(midT);
    // Double cantilevered circular library & observatory halo decks
    for (const [ry, rad] of [[38.0, 17.5], [64.0, 12.2]] as const) {
      const disc = new THREE.Mesh(trackGeo(geos, new THREE.TorusGeometry(rad, 1.55, 8, 32)), pal.cladding);
      disc.rotation.x = Math.PI / 2;
      disc.position.set(0, h + ry, acZ);
      lod3Group.add(disc);
      const glowRing = new THREE.Mesh(trackGeo(geos, new THREE.TorusGeometry(rad + 1.4, 0.34, 6, 32)), pal.accent);
      glowRing.rotation.x = Math.PI / 2;
      glowRing.position.set(0, h + ry, acZ);
      lod3Group.add(glowRing);
    }
    // Four vertical aerodynamic steel fins framing the spire
    for (let fi = 0; fi < 4; fi++) {
      const fa = (fi / 4) * Math.PI * 2;
      const fin = new THREE.Mesh(trackGeo(geos, new THREE.BoxGeometry(1.1, 66, 4.4)), mats.brushedSteel);
      fin.rotation.y = -fa;
      fin.position.set(Math.cos(fa) * 9.8, h + 44, acZ + Math.sin(fa) * 9.8);
      lod3Group.add(fin);
    }
    const spire = new THREE.Mesh(trackGeo(geos, new THREE.ConeGeometry(8.0, 32.0, 8)), pal.roof);
    spire.position.set(0, h + 84.0, acZ);
    lod3Group.add(spire);
    const apex = new THREE.Mesh(trackGeo(geos, new THREE.SphereGeometry(1.5, 10, 8)), pal.accent);
    apex.position.set(0, h + 101.0, acZ);
    lod3Group.add(apex);
    // 3. West Wing — Monumental Arched-Glass Lecture Hall Complex with parallel structural ribs
    const wx = -w * 0.34;
    addBox(lod3Group, geos, 22, 11.5, d * 0.64, pal.cladding, wx, h + 5.8, 4, true, true);
    const lecVault = new THREE.Mesh(
      trackGeo(geos, new THREE.CylinderGeometry(12.8, 12.8, d * 0.66, 16, 1, false, 0, Math.PI)),
      mats.structuralGlass,
    );
    lecVault.rotation.set(0, Math.PI * 0.5, Math.PI * 0.5);
    lecVault.scale.set(0.56, 1, 1);
    lecVault.position.set(wx, h + 11.6, 4);
    lod3Group.add(lecVault);
    for (let ri = -3; ri <= 3; ri++) {
      const archRib = new THREE.Mesh(trackGeo(geos, new THREE.TorusGeometry(13.0, 0.52, 6, 20, Math.PI)), mats.brushedSteel);
      archRib.scale.set(1, 0.56, 1);
      archRib.position.set(wx, h + 11.6, 4 + ri * 8.2);
      lod3Group.add(archRib);
    }
    // 4. East Wing — Advanced Research Tower with protruding floating lab pods
    const ex = w * 0.34;
    const resTower = new THREE.Mesh(trackGeo(geos, new THREE.BoxGeometry(19, 60, 24)), mats.cityTowerFacade);
    resTower.position.set(ex, h + 30, -4);
    lod3Group.add(resTower);
    for (const [py, pxOff] of [[24, -6.5], [40, -8.5], [52, -5.0]] as const) {
      const pod = new THREE.Mesh(trackGeo(geos, new THREE.BoxGeometry(12, 6.4, 14)), mats.structuralGlass);
      pod.position.set(ex + pxOff, h + py, -4);
      lod3Group.add(pod);
      addScaledBox(lod3Group, unitBox, 12.4, 0.32, 14.4, pal.accent, ex + pxOff, h + py - 3.3, -4, false, false);
    }
    const resCap = new THREE.Mesh(trackGeo(geos, new THREE.BoxGeometry(20, 1.8, 25)), pal.roof);
    resCap.rotation.z = -0.18;
    resCap.position.set(ex, h + 61, -4);
    lod3Group.add(resCap);
    // 5. South-East & South-West Corner Seminar Pavilions with canted skylight roofs
    for (const sx of [-1, 1]) {
      const sxPos = sx * (w * 0.34);
      const pav = new THREE.Mesh(trackGeo(geos, new THREE.BoxGeometry(18, 13.5, 16)), pal.cladding);
      pav.position.set(sxPos, h + 6.8, d * 0.32);
      lod3Group.add(pav);
      const roof = new THREE.Mesh(trackGeo(geos, new THREE.BoxGeometry(19.5, 1.2, 17.5)), mats.structuralGlass);
      roof.rotation.x = 0.24;
      roof.position.set(sxPos, h + 14.5, d * 0.32);
      lod3Group.add(roof);
    }
    // 6. Network of 4 Elevated Glass Skybridges interconnecting the entire university campus
    for (const [bx1, bz1, bx2, bz2, by] of [
      [wx + 8, 2, 0, acZ, 18],
      [ex - 6, -4, 0, acZ, 26],
      [ex - 6, -4, 0, acZ, 40],
      [wx + 10, 14, ex - 10, 14, 16],
    ] as const) {
      const len = Math.hypot(bx2 - bx1, bz2 - bz1);
      const ang = Math.atan2(bz2 - bz1, bx2 - bx1);
      const bGroup = new THREE.Group();
      bGroup.position.set((bx1 + bx2) * 0.5, h + by, (bz1 + bz2) * 0.5);
      bGroup.rotation.y = -ang;
      const bridge = new THREE.Mesh(trackGeo(geos, new THREE.BoxGeometry(len, 3.6, 5.8)), mats.structuralGlass);
      bGroup.add(bridge);
      addScaledBox(bGroup, unitBox, len, 0.34, 6.2, pal.accent, 0, -1.9, 0, false, false);
      lod3Group.add(bGroup);
    }
  }

  // Stage 5: Restrained crisp roofline edge accent strips (shared unit box)
  addScaledBox(lod0Group, unitBox, w + 5.0, 0.22, 0.22, pal.accent, 0, h + 2.9, -(hd + 2.7), false, false);
  addScaledBox(lod0Group, unitBox, w + 5.0, 0.22, 0.22, pal.accent, 0, h + 2.9, hd + 2.7, false, false);
  addScaledBox(lod0Group, unitBox, 0.22, 0.22, d + 5.0, pal.accent, -(hw + 2.7), h + 2.9, 0, false, false);
  addScaledBox(lod0Group, unitBox, 0.22, 0.22, d + 5.0, pal.accent, hw + 2.7, h + 2.9, 0, false, false);

  shellLod3Batcher.flush(lod3Group, disposables);
  shellBatcher.flush(lod1Group, disposables);
  shellLod0Batcher.flush(lod0Group, disposables);

  // ── STAGE 4 (Exterior Shell Portion): Sliding Monumental Double Entrance Doors ──
  const leafW = spec.doorWidthM * 0.5;
  const leafH = spec.doorHeightM;
  const dLocalX = spec.entranceSide === 'west' ? -hw : spec.entranceSide === 'east' ? hw : 0;
  const dLocalZ = spec.entranceSide === 'north' ? -hd : spec.entranceSide === 'south' ? hd : 0;
  const glassGeo = trackGeo(geos, new THREE.BoxGeometry(isEntH ? leafW : 0.14, leafH, isEntH ? 0.14 : leafW));
  const frameGeo = trackGeo(geos, new THREE.BoxGeometry(isEntH ? leafW : 0.24, 0.22, isEntH ? 0.24 : leafW));
  const handleGeo = trackGeo(geos, new THREE.CylinderGeometry(0.032, 0.032, 1.48, 12));
  const mountGeo = trackGeo(geos, new THREE.CylinderGeometry(0.02, 0.02, 0.34, 8));
  // PBR AO maps sample UV2; mirror the existing UV set on the small cylindrical hardware too.
  for (const detailGeo of [handleGeo, mountGeo]) {
    const uv = detailGeo.getAttribute('uv');
    if (uv && !detailGeo.getAttribute('uv2')) detailGeo.setAttribute('uv2', uv.clone());
  }

  const makeDoorLeaf = () => {
    const g = new THREE.Group();
    const glass = new THREE.Mesh(glassGeo, mats.clearGlass);
    const frameTop = new THREE.Mesh(frameGeo, pal.fin);
    frameTop.position.y = leafH * 0.5 - 0.11;
    const frameBot = new THREE.Mesh(frameGeo, pal.fin);
    frameBot.position.y = -leafH * 0.5 + 0.11;
    const handleBar = new THREE.Mesh(handleGeo, mats.architecturalMetalDetail);
    handleBar.position.set(isEntH ? 0 : 0.16, -0.45, isEntH ? 0.16 : 0);
    const handleBarBack = new THREE.Mesh(handleGeo, mats.architecturalMetalDetail);
    handleBarBack.position.set(isEntH ? 0 : -0.16, -0.45, isEntH ? -0.16 : 0);
    const mountTop = new THREE.Mesh(mountGeo, mats.architecturalMetalDetail);
    mountTop.rotation.z = isEntH ? 0 : Math.PI * 0.5;
    mountTop.rotation.x = isEntH ? Math.PI * 0.5 : 0;
    mountTop.position.y = 0.08;
    const mountBot = new THREE.Mesh(mountGeo, mats.architecturalMetalDetail);
    mountBot.rotation.z = isEntH ? 0 : Math.PI * 0.5;
    mountBot.rotation.x = isEntH ? Math.PI * 0.5 : 0;
    mountBot.position.y = -0.98;
    g.add(glass, frameTop, frameBot, handleBar, handleBarBack, mountTop, mountBot);
    return g;
  };
  const leftLeaf = makeDoorLeaf();
  const rightLeaf = makeDoorLeaf();
  const baseLeftX = dLocalX + (isEntH ? -leafW * 0.5 : 0);
  const baseLeftZ = dLocalZ + (isEntH ? 0 : -leafW * 0.5);
  const baseRightX = dLocalX + (isEntH ? leafW * 0.5 : 0);
  const baseRightZ = dLocalZ + (isEntH ? 0 : leafW * 0.5);
  leftLeaf.position.set(baseLeftX, leafH * 0.5, baseLeftZ);
  rightLeaf.position.set(baseRightX, leafH * 0.5, baseRightZ);
  lod0Group.add(leftLeaf, rightLeaf);

  // Distant LODs still need a visible entrance, not a bare hole in the shell.
  // These two light panels animate on the same rig as the close-up glass/handle doors.
  const lowDoorGeo = trackGeo(
    geos,
    new THREE.BoxGeometry(isEntH ? leafW : 0.12, leafH, isEntH ? 0.12 : leafW),
  );
  const lowDoorFrame = (panel: THREE.Group) => {
    const addRail = (w: number, h: number, d: number, x: number, y: number, z: number) => {
      const rail = new THREE.Mesh(unitBox, pal.fin);
      rail.scale.set(w, h, d);
      rail.position.set(x, y, z);
      panel.add(rail);
    };
    if (isEntH) {
      addRail(leafW, 0.12, 0.16, 0, leafH * 0.5 - 0.06, 0);
      addRail(leafW, 0.12, 0.16, 0, -leafH * 0.5 + 0.06, 0);
      addRail(0.12, leafH, 0.16, -leafW * 0.5 + 0.06, 0, 0);
      addRail(0.12, leafH, 0.16, leafW * 0.5 - 0.06, 0, 0);
    } else {
      addRail(0.16, 0.12, leafW, 0, leafH * 0.5 - 0.06, 0);
      addRail(0.16, 0.12, leafW, 0, -leafH * 0.5 + 0.06, 0);
      addRail(0.16, leafH, 0.12, 0, 0, -leafW * 0.5 + 0.06);
      addRail(0.16, leafH, 0.12, 0, 0, leafW * 0.5 - 0.06);
    }
  };
  const makeLowDetailDoorLeaf = () => {
    const panel = new THREE.Group();
    panel.add(new THREE.Mesh(lowDoorGeo, mats.structuralGlass));
    lowDoorFrame(panel);
    return panel;
  };
  const lowDetailLeftLeaf = makeLowDetailDoorLeaf();
  const lowDetailRightLeaf = makeLowDetailDoorLeaf();
  lowDetailLeftLeaf.position.set(baseLeftX, leafH * 0.5, baseLeftZ);
  lowDetailRightLeaf.position.set(baseRightX, leafH * 0.5, baseRightZ);
  // Detailed leaves live in LOD0; low-detail leaves are toggled on when that group is culled.
  lowDetailLeftLeaf.visible = false;
  lowDetailRightLeaf.visible = false;
  lod3Group.add(lowDetailLeftLeaf, lowDetailRightLeaf);

  const doorHitProxy = new THREE.Mesh(
    trackGeo(geos, new THREE.BoxGeometry(isEntH ? spec.doorWidthM : 0.6, leafH, isEntH ? 0.6 : spec.doorWidthM)),
    mats.clearGlass,
  );
  doorHitProxy.visible = false;
  doorHitProxy.position.set(dLocalX, leafH * 0.5, dLocalZ);
  doorHitProxy.userData = { interactableId: `${spec.districtId}:int:door` };
  lod0Group.add(doorHitProxy);
  interactableMeshes.push(doorHitProxy);

  root.add(lod3Group, lod1Group, lod0Group);

  return {
    districtId: spec.districtId,
    root,
    lod0Group,
    lod1Group,
    lod3Group,
    doorRig: {
      doorId: `${spec.districtId}:door:main`,
      leftLeaf,
      rightLeaf,
      lowDetailLeftLeaf,
      lowDetailRightLeaf,
      baseLeftX,
      baseLeftZ,
      baseRightX,
      baseRightZ,
      slideAxis: isEntH ? 'x' : 'z',
      halfTravelM: leafW - 0.35,
    },
    interactableMeshes,
  };
}

/**
 * Lazily constructs a single megabuilding's complete multi-floor interior with explicit
 * resource ownership. Evicting/disposing the returned bundle releases EVERY geometry,
 * material, CanvasTexture, and InstancedMesh buffer owned exclusively by this interior
 * without touching shared city materials or the shared ArchitectureKitResources.
 */
export function buildMegabuildingInterior(
  spec: MegabuildingSpec,
  mats: NocturneMaterialLibrary,
  sharedKit: ArchitectureKitResources,
): BuiltMegabuildingInterior {
  const interiorGroup = new THREE.Group();
  interiorGroup.name = `megabuilding-interior-${spec.districtId}`;
  const ownedGeos: THREE.BufferGeometry[] = [];
  const ownedDisposables: Array<{ dispose: () => void }> = [];
  const interactableMeshes: THREE.Mesh[] = [];
  const displayHandles: BuiltWorldDisplayHandle[] = [];
  const occupancyMats: THREE.MeshStandardMaterial[] = [];
  const batcher = new InteriorInstanceBatcher();
  let textureCount = 0;
  let textureBytes = 0;
  let materialCount = 0;

  const trackOwnedMat = <T extends THREE.Material>(m: T): T => {
    ownedDisposables.push(m);
    materialCount += 1;
    return m;
  };
  const trackOwnedTex = (t: THREE.CanvasTexture): THREE.CanvasTexture => {
    ownedDisposables.push(t);
    textureCount += 1;
    textureBytes += estimateTextureBytes(t, 512, 96);
    return t;
  };

  const pal = pickPalette(spec, mats);
  const w = spec.widthM;
  const d = spec.depthM;
  const hw = w * 0.5;
  const hd = d * 0.5;
  const h = spec.shellHeightM;
  const accentHex = resolveAccentHex(spec);
  const unitBox = sharedKit.geos.box;
  const unitCyl = sharedKit.geos.cyl;
  const unitSphere = sharedKit.geos.sphere;
  const unitDodec = sharedKit.geos.bollDodec;

  // Interior pillars, partitions & glass balustrades (batched cleanly via unitBox)
  for (const ws of spec.walls) {
    if (ws.kind === 'pillar') {
      batcher.addBox(unitBox, pal.trim, ws.w, ws.h, ws.d, ws.x, ws.y, ws.z, { castShadow: true, receiveShadow: true });
    } else if (ws.kind === 'partition') {
      batcher.addBox(unitBox, pal.interiorWall, ws.w, ws.h, ws.d, ws.x, ws.y, ws.z, { castShadow: true, receiveShadow: true });
    } else if (ws.kind === 'railing') {
      const isAlongX = ws.w >= ws.d;
      const glassW = isAlongX ? ws.w : ws.w * 0.45;
      const glassD = isAlongX ? ws.d * 0.45 : ws.d;
      const railW = isAlongX ? ws.w : Math.max(0.14, ws.w * 0.8);
      const railD = isAlongX ? Math.max(0.14, ws.d * 0.8) : ws.d;
      batcher.addBox(unitBox, mats.clearGlass, glassW, ws.h - 0.12, glassD, ws.x, ws.y - 0.06, ws.z, { receiveShadow: false });
      batcher.addBox(unitBox, pal.trim, railW, 0.1, railD, ws.x, ws.y + ws.h * 0.5 - 0.05, ws.z, { receiveShadow: true });
    }
  }

  // Open-riser cantilevered feature staircase
  for (const s of spec.stairs) {
    const fromY = spec.floors[s.fromFloor]?.elevationY ?? 0;
    const toY = spec.floors[s.toFloor]?.elevationY ?? 5.2;
    const rise = toY - fromY;
    const run = s.maxZ - s.minZ;
    const stairW = s.maxX - s.minX;
    const cx = (s.minX + s.maxX) * 0.5;
    const stepCount = 16;
    const stepRise = rise / stepCount;
    const stepRun = run / stepCount;

    for (let i = 0; i < stepCount; i++) {
      const zCenter = s.maxZ - (i + 0.5) * stepRun;
      const topY = fromY + (i + 1) * stepRise;
      batcher.addBox(unitBox, mats.warmTimber, stairW, 0.16, stepRun * 0.9, cx, topY - 0.08, zCenter, { castShadow: true, receiveShadow: true });
    }

    const slopeLen = Math.hypot(run, rise);
    const slopeAng = Math.atan2(rise, run);
    for (const side of [-1, 1]) {
      const sx = cx + side * (stairW * 0.5 + 0.16);
      batcher.addBox(unitBox, pal.fin, 0.24, 0.42, slopeLen, sx, (fromY + toY) * 0.5 - 0.14, (s.minZ + s.maxZ) * 0.5, { rotX: slopeAng, receiveShadow: false });
      batcher.addBox(unitBox, pal.trim, 0.12, 0.09, slopeLen, sx, (fromY + toY) * 0.5 + 1.0, (s.minZ + s.maxZ) * 0.5, { rotX: slopeAng, receiveShadow: false });
    }
  }

  // Working enclosed glass elevator shaft, moving cab & floor call buttons
  const el = spec.elevator;
  const elCx = (el.localMinX + el.localMaxX) * 0.5;
  const elCz = (el.localMinZ + el.localMaxZ) * 0.5;
  const elW = el.localMaxX - el.localMinX;
  const elD = el.localMaxZ - el.localMinZ;

  for (const dx of [-elW * 0.5, elW * 0.5]) {
    for (const dz of [-elD * 0.5, elD * 0.5]) {
      batcher.addBox(unitBox, pal.fin, 0.24, h, 0.24, elCx + dx, h * 0.5, elCz + dz, { receiveShadow: true });
    }
  }
  const cabGroup = new THREE.Group();
  cabGroup.position.set(elCx, 0, elCz);
  addScaledBox(cabGroup, unitBox, elW - 0.35, 0.22, elD - 0.35, mats.rubberFloor, 0, 0.11, 0, false, true);
  addScaledBox(cabGroup, unitBox, elW - 0.35, 0.26, elD - 0.35, mats.polishedMetalTrim, 0, 2.85, 0, false, false);
  addScaledBox(cabGroup, unitBox, elW - 0.6, 0.08, elD - 0.6, mats.lightPrimaryWarm, 0, 2.68, 0, false, false);
  addScaledBox(cabGroup, unitBox, 0.12, 2.6, elD - 0.4, mats.smartGlass, elW * 0.5 - 0.22, 1.45, 0, false, false);
  addScaledBox(cabGroup, unitBox, elW - 0.4, 2.6, 0.12, mats.smartGlass, 0, 1.45, -elD * 0.5 + 0.22, false, false);
  addScaledBox(cabGroup, unitBox, elW - 0.4, 2.6, 0.12, mats.smartGlass, 0, 1.45, elD * 0.5 - 0.22, false, false);
  const elDoorGeo = trackGeo(ownedGeos, new THREE.BoxGeometry(0.1, 2.45, (elD - 0.6) * 0.5));
  const doorLeft = new THREE.Mesh(elDoorGeo, mats.machinedSteel);
  doorLeft.position.set(-elW * 0.5 + 0.22, 1.38, -(elD - 0.6) * 0.25);
  const doorRight = new THREE.Mesh(elDoorGeo, mats.machinedSteel);
  doorRight.position.set(-elW * 0.5 + 0.22, 1.38, (elD - 0.6) * 0.25);
  cabGroup.add(doorLeft, doorRight);
  interiorGroup.add(cabGroup);

  // Every floor has a pair of physical landing leaves; these remain closed
  // unless the elevator cabin is aligned with that floor and its doors are open.
  const landingDoorGeo = trackGeo(ownedGeos, new THREE.BoxGeometry(0.1, 2.45, elD * 0.5 + 0.08));
  const landingDoors: ElevatorLandingDoorRig[] = [];
  for (const floor of spec.floors) {
    const baseLeftZ = elCz - elD * 0.25;
    const baseRightZ = elCz + elD * 0.25;
    const leftLeaf = new THREE.Mesh(landingDoorGeo, mats.machinedSteel);
    const rightLeaf = new THREE.Mesh(landingDoorGeo, mats.machinedSteel);
    leftLeaf.position.set(el.localMinX + 0.12, floor.elevationY + 1.38, baseLeftZ);
    rightLeaf.position.set(el.localMinX + 0.12, floor.elevationY + 1.38, baseRightZ);
    interiorGroup.add(leftLeaf, rightLeaf);
    landingDoors.push({ floorIndex: floor.index, leftLeaf, rightLeaf, baseLeftZ, baseRightZ });
  }

  for (const fl of spec.floors) {
    const callBtn = addScaledBox(
      interiorGroup,
      unitBox,
      0.26,
      0.56,
      0.22,
      pal.fin,
      el.localMinX - 0.55,
      fl.elevationY + 1.25,
      elCz + 1.85,
      false,
      false,
    );
    callBtn.userData = { interactableId: `${spec.districtId}:int:el-call-${fl.index}` };
    interactableMeshes.push(callBtn);
    batcher.addBox(unitBox, pal.accent, 0.14, 0.14, 0.26, el.localMinX - 0.55, fl.elevationY + 1.35, elCz + 1.85, { receiveShadow: false });
  }

  // Per-district occupancy light material & accent border (only 2 bespoke mats; rest come from sharedKit!)
  const occMat = trackOwnedMat(
    new THREE.MeshStandardMaterial({
      color: 0xdff2ff,
      emissive: 0x5cc4f5,
      emissiveIntensity: 0.38,
      roughness: 0.58,
      metalness: 0.08,
    }),
  );
  occupancyMats.push(occMat);

  const rugMat = sharedKit.mats.rugNeutral;
  // Reuse pooled district accent material across rug borders, benches, and wayfinding columns
  const rugBorderMat = pal.accent;
  const chalkMat = sharedKit.mats.chalkBoard;
  const pinPaperMat = sharedKit.mats.pinPaper;
  const soilMat = sharedKit.mats.soil;

  const addWallPinboard = (x: number, y: number, z: number, rotY: number, bw = 4.4, bh = 2.0) => {
    const p = { parentX: x, parentY: y, parentZ: z, parentRotY: rotY, receiveShadow: false };
    batcher.addBox(unitBox, mats.warmTimber, bw + 0.24, bh + 0.24, 0.14, 0, 0, 0, p);
    batcher.addBox(unitBox, chalkMat, bw, bh, 0.16, 0, 0, 0.04, p);
    const sheetOffsets = [-bw * 0.28, 0.04, bw * 0.28];
    sheetOffsets.forEach((sx, i) => {
      batcher.addBox(
        unitBox,
        pinPaperMat,
        bw * 0.22,
        bh * (i === 1 ? 0.62 : 0.48),
        0.03,
        sx,
        i === 1 ? 0.06 : -0.08 + (i % 2) * 0.22,
        0.135,
        { ...p, rotZ: (i - 1) * 0.045 },
      );
      batcher.addBox(unitBox, mats.bronze, 0.07, 0.07, 0.05, sx, bh * 0.26, 0.155, p);
    });
  };

  const addIndoorPlanter = (x: number, flY: number, z: number, scale = 1.0) => {
    batcher.addBox(unitBox, mats.warmTimber, 1.45 * scale, 0.62 * scale, 1.45 * scale, x, flY + 0.31 * scale, z, { castShadow: true, receiveShadow: true });
    batcher.addBox(unitBox, mats.bronze, 1.58 * scale, 0.12 * scale, 1.58 * scale, x, flY + 0.64 * scale, z, { receiveShadow: true });
    batcher.addBox(unitBox, soilMat, 1.25 * scale, 0.08 * scale, 1.25 * scale, x, flY + 0.63 * scale, z, { receiveShadow: false });
    batcher.addBox(unitCyl, mats.treeBark, 0.23 * scale, 1.65 * scale, 0.23 * scale, x, flY + 1.42 * scale, z, { receiveShadow: false });
    batcher.addBox(unitDodec, mats.foliageCanopy, 1.56 * 1.12 * scale, 1.56 * 0.78 * scale, 1.56 * 1.12 * scale, x, flY + 2.25 * scale, z, { receiveShadow: false });
    batcher.addBox(unitDodec, mats.foliageCanopy, 1.04 * scale, 1.04 * scale, 1.04 * scale, x + 0.28 * scale, flY + 2.75 * scale, z - 0.18 * scale, { receiveShadow: false });
  };

  const aHalfW = spec.atriumWidthM * 0.5;
  const aHalfD = spec.atriumDepthM * 0.5;
  const atriumSideBoardZ = getAtriumSideWallPinboardCenterZ({
    entranceSide: spec.entranceSide,
    atriumDepthM: spec.atriumDepthM,
    doorWidthM: spec.doorWidthM,
    pinboardWidthM: 4.84,
  });

  // Ground atrium central woven rug & wayfinding lectern
  batcher.addBox(unitBox, rugBorderMat, Math.min(spec.atriumWidthM - 2.4, 14), 0.03, Math.min(spec.atriumDepthM - 2.4, 12), 0, 0.025, 0, { receiveShadow: true });
  batcher.addBox(unitBox, rugMat, Math.min(spec.atriumWidthM - 3.6, 12.6), 0.035, Math.min(spec.atriumDepthM - 3.6, 10.6), 0, 0.038, 0, { receiveShadow: true });

  const atriumFx = getAtriumFixtureSpecs(spec.districtId, spec.atriumWidthM, spec.atriumDepthM);
  const wcol = atriumFx.wayfindingColumn;
  batcher.addBox(unitBox, mats.travertine, wcol.baseW, wcol.baseH, wcol.baseD, wcol.x, wcol.baseH * 0.5, wcol.z, { castShadow: true, receiveShadow: true });
  batcher.addBox(unitBox, mats.warmTimber, wcol.shaftW, wcol.shaftH, wcol.shaftD, wcol.x, wcol.baseH + wcol.shaftH * 0.5, wcol.z, { castShadow: true, receiveShadow: true });
  batcher.addBox(unitBox, mats.bronze, wcol.capW, wcol.capH, wcol.capD, wcol.x, wcol.totalH - wcol.capH * 0.5, wcol.z, { receiveShadow: true });
  batcher.addBox(unitBox, rugBorderMat, 0.16, 2.8, 0.78, wcol.x, wcol.baseH + wcol.shaftH * 0.5, wcol.z, { receiveShadow: false });

  for (const p of atriumFx.planters) {
    addIndoorPlanter(p.x, 0, p.z, p.scale);
  }

  // Board backs now sit flush on the matching physical side-wall panels.
  addWallPinboard(-aHalfW + 0.25, 2.25, atriumSideBoardZ, Math.PI * 0.5, 4.6, 2.0);
  addWallPinboard(aHalfW - 0.25, 2.25, atriumSideBoardZ, -Math.PI * 0.5, 4.6, 2.0);

  const atriumCornerCols = getAtriumCornerColumnSpecs(spec.atriumWidthM, spec.atriumDepthM);
  for (const fl of spec.floors) {
    const floorCeilY = getFloorCeilingElevationY(spec.floors, fl.index, spec.shellHeightM);
    const floorSpanH = floorCeilY - fl.elevationY;
    const ceilY = floorCeilY - 0.08;
    batcher.addBox(unitBox, occMat, 18, 0.12, 1.2, -hw * 0.58, ceilY, -hd * 0.55, { receiveShadow: false });
    batcher.addBox(unitBox, occMat, 18, 0.12, 1.2, hw * 0.58, ceilY, -hd * 0.55, { receiveShadow: false });
    batcher.addBox(unitBox, occMat, 18, 0.12, 1.2, -hw * 0.58, ceilY, hd * 0.55, { receiveShadow: false });
    batcher.addBox(unitBox, occMat, 18, 0.12, 1.2, hw * 0.58, ceilY, hd * 0.55, { receiveShadow: false });

    batcher.addBox(unitBox, mats.warmTimber, spec.widthM - 1.8, 0.12, 0.16, 0, fl.elevationY + 1.05, -hd + 0.72, { receiveShadow: false });
    batcher.addBox(unitBox, mats.warmTimber, 0.16, 0.12, spec.depthM - 1.8, -hw + 0.72, fl.elevationY + 1.05, 0, { receiveShadow: false });
    batcher.addBox(unitBox, mats.warmTimber, 0.16, 0.12, spec.depthM - 1.8, hw - 0.72, fl.elevationY + 1.05, 0, { receiveShadow: false });

    for (const bx of [-hw * 0.55, hw * 0.55]) {
      batcher.addBox(unitBox, mats.warmTimber, 0.34, 0.42, spec.depthM - 2.4, bx, ceilY - 0.15, 0, { receiveShadow: false });
      for (const lz of [-aHalfD * 0.6, aHalfD * 0.6]) {
        batcher.addBox(unitCyl, mats.bronze, 0.06, 1.05, 0.06, bx, ceilY - 0.72, lz, { receiveShadow: false });
        batcher.addBox(unitSphere, occMat, 0.56, 0.56, 0.56, bx, ceilY - 1.28, lz, { receiveShadow: false });
        batcher.addBox(unitCyl, mats.bronze, 0.38, 0.12, 0.38, bx, ceilY - 1.05, lz, { receiveShadow: false });
      }
    }

    // Four structural atrium-edge columns shared 1:1 with physics colliders via
    // `getAtriumCornerColumnSpecs()`, spanning cleanly from floor to slab/roof underside.
    for (const col of atriumCornerCols) {
      const shaftH = Math.max(0.5, floorSpanH - col.baseHeightM - col.capHeightM);
      batcher.addBox(unitBox, mats.travertine, col.footprintM, col.baseHeightM, col.footprintM, col.x, fl.elevationY + col.baseHeightM * 0.5, col.z, { receiveShadow: true });
      batcher.addBox(unitBox, pal.primary, col.shaftWidthM, shaftH, col.shaftWidthM, col.x, fl.elevationY + col.baseHeightM + shaftH * 0.5, col.z, { castShadow: true, receiveShadow: true });
      batcher.addBox(unitBox, mats.bronze, col.capWidthM, col.capHeightM, col.capWidthM, col.x, floorCeilY - col.capHeightM * 0.5, col.z, { receiveShadow: false });
    }

    const elSignTex = trackOwnedTex(
      makeSignageTexture(`L${fl.index + 1}`, spec.name.split(' ')[0] ?? 'Floor', accentHex, { width: 384, height: 74 }),
    );
    const elSignMat = trackOwnedMat(new THREE.MeshBasicMaterial({ map: elSignTex }));
    const elPlaque = new THREE.Mesh(sharedKit.geos.plane, elSignMat);
    elPlaque.scale.set(2.4, 0.68, 1);
    elPlaque.position.set(el.localMinX - 0.08, fl.elevationY + 2.95, elCz);
    elPlaque.rotation.y = -Math.PI * 0.5;
    interiorGroup.add(elPlaque);
  }

  // Dedicated room placards, portal header accent strips & threshold inlays (reusing shared inlay mats by hex)
  const roomInlayMatCache = new Map<string, THREE.MeshStandardMaterial>();
  const getRoomInlayMat = (hex: string) => {
    const existing = roomInlayMatCache.get(hex);
    if (existing) return existing;
    const mat = trackOwnedMat(
      new THREE.MeshStandardMaterial({
        color: hex,
        emissive: hex,
        emissiveIntensity: 0.36,
        roughness: 0.62,
        metalness: 0.10,
      }),
    );
    roomInlayMatCache.set(hex, mat);
    return mat;
  };

  for (const rm of spec.rooms) {
    if (!rm.endpointId) continue;
    const flY = spec.floors[rm.floorIndex]?.elevationY ?? 0;
    const rW = rm.maxX - rm.minX;
    const rD = rm.maxZ - rm.minZ;
    const rCx = (rm.minX + rm.maxX) * 0.5;
    const rCz = (rm.minZ + rm.maxZ) * 0.5;
    const roomAccentHex = rm.accentHex ?? accentHex;
    const inlayMat = getRoomInlayMat(roomAccentHex);

    if (rW >= 6.5) {
      const signW = Math.min(rW - 1.4, 6.4);
      const signH = 0.92;
      const roomTex = trackOwnedTex(
        makeSignageTexture(
          rm.name,
          `${spec.floors[rm.floorIndex]?.label ?? `L${rm.floorIndex + 1}`} · ${rm.workstationLabel ?? 'Station'}`,
          roomAccentHex,
          { width: 512, height: 74 },
        ),
      );
      const roomSignMat = trackOwnedMat(new THREE.MeshBasicMaterial({ map: roomTex }));
      const signStd = NOCTURNE_BUILDING_STANDARD.interior.boardsAndSignage;
      const outwardSign = rm.doorFacing === 'south' ? 1 : -1;
      const lintelOuterZ = rm.doorFacing === 'south' ? rm.maxZ - 0.06 : rm.minZ + 0.06;
      const backingCenterZ = lintelOuterZ + outwardSign * (signStd.roomPortalSignThicknessM * 0.5);
      const planeZ = backingCenterZ + outwardSign * signStd.roomPortalSignPlaneOffsetM;
      batcher.addBox(unitBox, mats.warmTimber, signW + 0.22, signH + 0.18, signStd.roomPortalSignThicknessM, rCx, flY + signStd.roomPortalSignCenterOffsetY, backingCenterZ, { receiveShadow: false });
      const signPlane = new THREE.Mesh(sharedKit.geos.plane, roomSignMat);
      signPlane.scale.set(signW, signH, 1);
      signPlane.position.set(rCx, flY + signStd.roomPortalSignCenterOffsetY, planeZ);
      signPlane.rotation.y = rm.doorFacing === 'south' ? 0 : Math.PI;
      interiorGroup.add(signPlane);

      const portalAccentW = Math.min(rW * 0.56, 5.6);
      batcher.addBox(unitBox, inlayMat, portalAccentW, 0.1, 0.18, rCx, flY + 3.2, rm.doorFacing === 'south' ? rm.maxZ - 0.24 : rm.minZ + 0.24, { receiveShadow: false });
      const stripZ = rm.doorFacing === 'south' ? rm.maxZ - 0.35 : rm.minZ + 0.35;
      batcher.addBox(unitBox, inlayMat, portalAccentW, 0.035, 0.22, rCx, flY + 0.02, stripZ, { receiveShadow: false });
    } else if (rD >= 6.5) {
      batcher.addBox(unitBox, inlayMat, 0.22, 0.035, Math.min(rD * 0.35, 3.2), rCx, flY + 0.02, rCz, { receiveShadow: false });
    }
  }

  for (const bench of spec.furniture.filter((f) => f.id.includes(':f:bench-'))) {
    const flY = spec.floors[bench.floorIndex]?.elevationY ?? 0;
    batcher.addBox(unitBox, mats.warmTimber, bench.w, 0.12, bench.d, bench.x, flY + bench.h - 0.06, bench.z, { castShadow: true, receiveShadow: true });
    batcher.addBox(unitBox, pal.fin, bench.w - 0.16, bench.h - 0.12, bench.d - 0.4, bench.x, flY + (bench.h - 0.12) * 0.5, bench.z, { castShadow: true, receiveShadow: true });
    batcher.addBox(unitBox, rugBorderMat, bench.w - 0.14, 0.06, bench.d - 0.1, bench.x, flY + bench.h + 0.03, bench.z, { receiveShadow: false });
  }

  // Draftwork Cafeteria (reuses Commons Main Gathering Hall + sharedKit + InteriorInstanceBatcher)
  if (spec.districtId === 'commons') {
    const rug = DRAFTWORK_CAFETERIA_RUG;
    // Warm woven cafeteria floor runner & amber border inlay
    batcher.addBox(unitBox, mats.bronze, rug.w + 0.5, 0.024, rug.d + 0.5, rug.x, 0.018, rug.z, { receiveShadow: true });
    batcher.addBox(unitBox, rugMat, rug.w, 0.032, rug.d, rug.x, 0.028, rug.z, { receiveShadow: true });

    // Timber & brass entrance archway on the East arrival edge (derived from DRAFTWORK_CAFETERIA_ARCH)
    const arch = DRAFTWORK_CAFETERIA_ARCH;
    for (const az of arch.postZ) {
      batcher.addBox(unitBox, mats.travertine, arch.baseW, arch.baseH, arch.baseD, arch.x, arch.baseH * 0.5, az, { receiveShadow: true });
      batcher.addBox(unitBox, mats.warmTimber, arch.postW, arch.postH, arch.postD, arch.x, arch.baseH + arch.postH * 0.5, az, { castShadow: true, receiveShadow: true });
    }
    batcher.addBox(unitBox, mats.warmTimber, arch.lintelW, arch.lintelH, arch.lintelD, arch.x, arch.lintelCenterY, arch.centerZ, { castShadow: true, receiveShadow: true });
    batcher.addBox(unitBox, mats.bronze, 0.44, 0.1, arch.lintelD + 0.1, arch.x, arch.totalH - 0.05, arch.centerZ, { receiveShadow: false });

    const cafeSignTex = trackOwnedTex(
      makeSignageTexture('DRAFTWORK CAFETERIA', 'Commons Gathering Hall · Espresso & Open Seating', DISTRICT_ART_DIRECTION.commons.accentHexLight),
    );
    const cafeSignMat = trackOwnedMat(new THREE.MeshBasicMaterial({ map: cafeSignTex }));
    const cafeSign = new THREE.Mesh(sharedKit.geos.plane, cafeSignMat);
    cafeSign.scale.set(3.1, 0.58, 1);
    cafeSign.position.set(arch.x + 0.24, arch.lintelCenterY, arch.centerZ);
    cafeSign.rotation.y = Math.PI * 0.5;
    interiorGroup.add(cafeSign);

    // Espresso & Refreshment Counter
    const ctr = DRAFTWORK_CAFETERIA_COUNTER;
    batcher.addBox(unitBox, mats.warmTimber, ctr.w, ctr.h - 0.12, ctr.d, ctr.x, (ctr.h - 0.12) * 0.5, ctr.z, { castShadow: true, receiveShadow: true });
    batcher.addBox(unitBox, mats.travertine, ctr.w + 0.16, 0.12, ctr.d + 0.16, ctr.x, ctr.h - 0.06, ctr.z, { castShadow: true, receiveShadow: true });
    batcher.addBox(unitBox, mats.bronze, ctr.w - 0.3, 0.06, 0.08, ctr.x, 0.28, ctr.z - ctr.d * 0.5 - 0.06, { receiveShadow: false });
    // Dual espresso machines + ceramic mugs + warm pastry display case
    for (const ex of [-1.6, 0.1]) {
      batcher.addBox(unitBox, pal.fin, 0.78, 0.56, 0.52, ctr.x + ex, ctr.h + 0.28, ctr.z + 0.1, { castShadow: true, receiveShadow: false });
      batcher.addBox(unitBox, mats.bronze, 0.62, 0.08, 0.14, ctr.x + ex, ctr.h + 0.24, ctr.z - 0.18, { receiveShadow: false });
      batcher.addBox(unitCyl, mats.limestone, 0.1, 0.12, 0.1, ctr.x + ex - 0.15, ctr.h + 0.06, ctr.z - 0.24, { receiveShadow: false });
      batcher.addBox(unitCyl, mats.limestone, 0.1, 0.12, 0.1, ctr.x + ex + 0.15, ctr.h + 0.06, ctr.z - 0.24, { receiveShadow: false });
    }
    batcher.addBox(unitBox, mats.clearGlass, 1.35, 0.42, 0.62, ctr.x + 1.85, ctr.h + 0.21, ctr.z - 0.05, { receiveShadow: false });
    batcher.addBox(unitBox, mats.warmTimber, 1.38, 0.06, 0.66, ctr.x + 1.85, ctr.h + 0.03, ctr.z - 0.05, { receiveShadow: false });

    // Welcome / Menu Board Kiosk near the entrance
    const k = DRAFTWORK_CAFETERIA_KIOSK;
    batcher.addBox(unitBox, mats.bronze, k.w, 0.12, k.d, k.x, 0.06, k.z, { receiveShadow: true });
    batcher.addBox(unitBox, mats.warmTimber, k.w - 0.12, k.h - 0.14, k.d - 0.26, k.x, 0.12 + (k.h - 0.14) * 0.5, k.z, { castShadow: true, receiveShadow: true });
    const menuTex = trackOwnedTex(
      makeSignageTexture('MENU & GATHERING', 'Espresso · Pour-Over · Tea · Pull up a chair', DISTRICT_ART_DIRECTION.commons.accentHexLight),
    );
    const menuMat = trackOwnedMat(new THREE.MeshBasicMaterial({ map: menuTex }));
    const menuSign = new THREE.Mesh(sharedKit.geos.plane, menuMat);
    menuSign.scale.set(k.w - 0.22, 0.56, 1);
    menuSign.position.set(k.x, k.h - 0.42, k.z - (k.d - 0.26) * 0.5 - 0.02);
    menuSign.rotation.y = Math.PI;
    interiorGroup.add(menuSign);

    // 4 Reusable Gathering Tables & Paired Benches / Chairs
    for (const entry of DRAFTWORK_CAFETERIA_TABLES) {
      const tbl = entry.table;
      batcher.addBox(unitBox, mats.warmTimber, tbl.w, 0.08, tbl.d, tbl.x, tbl.h - 0.04, tbl.z, { castShadow: true, receiveShadow: true });
      batcher.addBox(unitCyl, pal.fin, 0.16, tbl.h - 0.08, 0.16, tbl.x - tbl.w * 0.28, (tbl.h - 0.08) * 0.5, tbl.z, { castShadow: true, receiveShadow: true });
      batcher.addBox(unitCyl, pal.fin, 0.16, tbl.h - 0.08, 0.16, tbl.x + tbl.w * 0.28, (tbl.h - 0.08) * 0.5, tbl.z, { castShadow: true, receiveShadow: true });
      batcher.addBox(unitBox, mats.bronze, tbl.w * 0.72, 0.04, 0.36, tbl.x, 0.02, tbl.z, { receiveShadow: false });
      // Tabletop warm lantern & coffee mugs
      batcher.addBox(unitCyl, occMat, 0.14, 0.22, 0.14, tbl.x, tbl.h + 0.11, tbl.z, { receiveShadow: false });
      batcher.addBox(unitCyl, mats.bronze, 0.18, 0.04, 0.18, tbl.x, tbl.h + 0.02, tbl.z, { receiveShadow: false });
      batcher.addBox(unitCyl, mats.limestone, 0.09, 0.11, 0.09, tbl.x - 0.42, tbl.h + 0.055, tbl.z + 0.22, { receiveShadow: false });
      batcher.addBox(unitCyl, mats.limestone, 0.09, 0.11, 0.09, tbl.x + 0.38, tbl.h + 0.055, tbl.z - 0.2, { receiveShadow: false });

      for (const s of entry.seats) {
        if (s.kind === 'bench') {
          batcher.addBox(unitBox, mats.warmTimber, s.w, 0.08, s.d, s.x, s.h - 0.04, s.z, { castShadow: true, receiveShadow: true });
          batcher.addBox(unitBox, pal.fin, 0.12, s.h - 0.08, s.d - 0.1, s.x - s.w * 0.38, (s.h - 0.08) * 0.5, s.z, { receiveShadow: true });
          batcher.addBox(unitBox, pal.fin, 0.12, s.h - 0.08, s.d - 0.1, s.x + s.w * 0.38, (s.h - 0.08) * 0.5, s.z, { receiveShadow: true });
        } else {
          batcher.addBox(unitBox, mats.warmTimber, s.w, 0.07, s.d, s.x, s.h - 0.035, s.z, { castShadow: true, receiveShadow: true });
          batcher.addBox(unitCyl, pal.fin, 0.1, s.h - 0.07, 0.1, s.x, (s.h - 0.07) * 0.5, s.z, { receiveShadow: true });
          const backSign = s.x < tbl.x ? -1 : 1;
          batcher.addBox(unitBox, mats.warmTimber, 0.08, 0.42, s.d * 0.88, s.x + backSign * (s.w * 0.42), s.h + 0.21, s.z, { receiveShadow: false });
        }
      }
    }

    // Warm pendant lights suspended cleanly over espresso counter and gathering tables
    const cafeCeilY = (spec.floors[1]?.elevationY ?? 5.4) - 0.6;
    for (const px of [-8.8, -2.8, 2.8, 7.8]) {
      batcher.addBox(unitCyl, mats.bronze, 0.05, 1.35, 0.05, px, cafeCeilY - 0.68, 9.2, { receiveShadow: false });
      batcher.addBox(unitSphere, occMat, 0.48, 0.42, 0.48, px, cafeCeilY - 1.38, 9.2, { receiveShadow: false });
    }

    // Lightweight invisible raycast hit volumes for cafeteria interaction points
    const hitMat = trackOwnedMat(
      new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false }),
    );
    for (const item of DRAFTWORK_CAFETERIA_INTERACTABLES) {
      const hitMesh = new THREE.Mesh(unitBox, hitMat);
      hitMesh.scale.set(item.role === 'espresso' ? 3.8 : item.role === 'menu' ? 1.5 : 2.1, 1.6, item.role === 'espresso' ? 1.5 : 1.4);
      hitMesh.position.set(item.localX, item.localY, item.localZ);
      hitMesh.userData = { interactableId: item.id };
      interiorGroup.add(hitMesh);
      interactableMeshes.push(hitMesh);
    }

    // Commons Community Theatre — Auditorium Entrance & Presentation Stage inside cm-events-pavilion
    const ent = COMMUNITY_THEATRE_GEOMETRY.entrance;
    const halfEnt = ent.widthM * 0.5;
    for (const side of [-1, 1]) {
      const px = ent.x + side * halfEnt;
      batcher.addBox(unitBox, mats.travertine, ent.postBaseW, ent.postBaseH, ent.postBaseD, px, ent.postBaseH * 0.5, ent.z, { receiveShadow: true });
      batcher.addBox(unitBox, mats.warmTimber, ent.postW, ent.heightM, ent.postW, px, ent.postBaseH + ent.heightM * 0.5 - ent.postBaseH, ent.z, { castShadow: true, receiveShadow: true });
      batcher.addBox(unitBox, mats.bronze, 0.48, 0.08, 0.48, px, ent.heightM - 0.04, ent.z, { receiveShadow: false });
      batcher.addBox(unitCyl, pal.fin, ent.bollardDia, ent.bollardH, ent.bollardDia, px + side * ent.bollardOffsetX, ent.bollardH * 0.5, ent.z + ent.bollardOffsetZ, { receiveShadow: true });
      batcher.addBox(unitSphere, occMat, ent.bollardDia + 0.02, ent.bollardCapH, ent.bollardDia + 0.02, px + side * ent.bollardOffsetX, ent.bollardH + 0.04, ent.z + ent.bollardOffsetZ, { receiveShadow: false });
    }
    batcher.addBox(unitBox, mats.warmTimber, ent.widthM + 0.9, 0.46, 0.5, ent.x, ent.heightM + 0.16, ent.z, { castShadow: true, receiveShadow: true });
    batcher.addBox(unitBox, mats.bronze, ent.widthM + 1.0, 0.09, 0.56, ent.x, ent.heightM + 0.42, ent.z, { receiveShadow: false });
    const theatreSignTex = trackOwnedTex(
      makeSignageTexture('COMMUNITY THEATRE', 'Live Events · Talks · Demos · Commons Auditorium', DISTRICT_ART_DIRECTION.commons.accentHexLight),
    );
    const theatreSignMat = trackOwnedMat(new THREE.MeshBasicMaterial({ map: theatreSignTex }));
    const theatreSignFront = new THREE.Mesh(sharedKit.geos.plane, theatreSignMat);
    theatreSignFront.scale.set(4.5, 0.72, 1);
    theatreSignFront.position.set(ent.x, ent.heightM + 0.16, ent.z - 0.28);
    theatreSignFront.rotation.y = Math.PI;
    interiorGroup.add(theatreSignFront);
    const theatreSignBack = new THREE.Mesh(sharedKit.geos.plane, theatreSignMat);
    theatreSignBack.scale.set(4.5, 0.72, 1);
    theatreSignBack.position.set(ent.x, ent.heightM + 0.16, ent.z + 0.28);
    interiorGroup.add(theatreSignBack);

    const st = COMMUNITY_THEATRE_GEOMETRY.stage;
    batcher.addBox(unitBox, mats.warmTimber, st.w, st.h, st.d, st.x, st.h * 0.5, st.z, { castShadow: true, receiveShadow: true });
    batcher.addBox(unitBox, mats.bronze, st.w + 0.12, 0.07, 0.09, st.x, st.h - 0.035, st.z - st.d * 0.5 - 0.02, { receiveShadow: false });
    batcher.addBox(unitBox, rugMat, 2.0, 0.025, 13.0, st.x, 0.015, 22.8, { receiveShadow: true });
    for (const side of [-1, 1]) {
      batcher.addBox(unitBox, mats.bronze, 0.08, 0.03, 13.0, st.x + side * 1.04, 0.018, 22.8, { receiveShadow: false });
      const sx = st.x + side * (st.w * 0.5 - st.stepInsetX);
      batcher.addBox(unitBox, mats.warmTimber, st.stepW, st.stepH, st.stepD, sx, st.stepH * 0.5, st.stepCenterZ, { receiveShadow: true });
    }
    const prosceniumZ = st.prosceniumZ;
    const beamY = st.prosceniumBeamY;
    const bannerY = st.bannerY;
    for (const side of [-1, 1]) {
      const cx = st.x + side * st.prosceniumHalfSpan;
      batcher.addBox(unitBox, pal.fin, st.prosceniumColW, beamY - st.h, st.prosceniumColW, cx, st.h + (beamY - st.h) * 0.5, prosceniumZ, { castShadow: true, receiveShadow: true });
      batcher.addBox(unitBox, mats.bronze, st.prosceniumBaseW, 0.12, st.prosceniumBaseW, cx, st.h + 0.06, prosceniumZ, { receiveShadow: false });
    }
    batcher.addBox(unitBox, pal.fin, st.prosceniumHalfSpan * 2 + 0.8, 0.22, 0.34, st.x, beamY, prosceniumZ, { receiveShadow: false });
    batcher.addBox(unitBox, occMat, st.prosceniumHalfSpan * 1.55, 0.07, 0.16, st.x, beamY - 0.14, prosceniumZ - 0.04, { receiveShadow: false });
    batcher.addBox(unitBox, pal.fin, 7.68, 0.94, 0.14, st.x, bannerY, prosceniumZ, { receiveShadow: false });
    batcher.addBox(unitBox, mats.bronze, 7.78, 0.06, 0.18, st.x, bannerY - 0.5, prosceniumZ - 0.02, { receiveShadow: false });

    const stageBannerTex = trackOwnedTex(
      makeSignageTexture('DRAFTWORK LIVE STAGE', 'Press [E] at Podium or Open Theatre Panel', DISTRICT_ART_DIRECTION.commons.accentHexLight),
    );
    const stageBannerMat = trackOwnedMat(new THREE.MeshBasicMaterial({ map: stageBannerTex }));
    const stageBanner = new THREE.Mesh(sharedKit.geos.plane, stageBannerMat);
    stageBanner.scale.set(7.4, 0.84, 1);
    stageBanner.position.set(st.x, bannerY, prosceniumZ - 0.08);
    stageBanner.rotation.y = Math.PI;
    interiorGroup.add(stageBanner);
  }

  // Populate all rooms INTO the shared building-level batcher so identical furniture,
  // beams, pilasters, pinboards & static display frames share minimal InstancedMeshes.
  for (const comp of spec.compositions) {
    const matchingInt = spec.interactables.find((i) => i.roomId === comp.roomId);
    const wsTargetId = matchingInt?.id ?? `${spec.districtId}:int:ws-primary`;
    populateRoomComposition(
      interiorGroup,
      sharedKit,
      mats,
      comp,
      wsTargetId,
      interactableMeshes,
      displayHandles,
      ownedDisposables,
      batcher,
    );
  }
  batcher.setOffsetY(0);

  const batchStats = batcher.flushWithStats(interiorGroup, ownedDisposables);

  // Accurate GPU/RAM estimate for LRU cache budgeting (mipmapped CanvasTextures + actual owned geo buffers + instance matrices)
  let ownedGeoBytes = 0;
  for (const g of ownedGeos) {
    ownedGeoBytes += estimateGeometryBytes(g);
  }
  const estimatedBytes =
    textureBytes +
    ownedGeoBytes +
    batchStats.instanceMatrixBytes +
    materialCount * 4 * 1024;

  const dispose = () => {
    for (const g of ownedGeos) safeDisposeResource(g);
    for (const d of ownedDisposables) safeDisposeResource(d);
    interiorGroup.clear();
  };

  return {
    id: `district:${spec.districtId}:interior`,
    districtId: spec.districtId,
    group: interiorGroup,
    elevatorRig: {
      elevatorId: spec.elevator.id,
      cabGroup,
      doorLeft,
      doorRight,
      landingDoors,
    },
    interactableMeshes,
    displayHandles,
    occupancyMats,
    estimatedBytes,
    resourceCounts: {
      geometries: ownedGeos.length,
      materials: materialCount,
      textures: textureCount,
    },
    dispose,
  };
}

/** Backwards-compatible eager builder combining shell + interior */
export function buildEnclosedMegabuilding(
  spec: MegabuildingSpec,
  mats: NocturneMaterialLibrary,
  geos: THREE.BufferGeometry[],
  disposables: Array<{ dispose: () => void }>,
): BuiltMegabuilding {
  const sharedKit = createArchitectureKitResources(mats);
  disposables.push(...sharedKit.disposables);
  const shell = buildEnclosedMegabuildingShell(spec, mats, geos, disposables, sharedKit);
  const interior = buildMegabuildingInterior(spec, mats, sharedKit);
  shell.root.add(interior.group);
  disposables.push(interior);
  return {
    districtId: spec.districtId,
    root: shell.root,
    lod0Group: shell.lod0Group,
    lod1Group: shell.lod1Group,
    lod3Group: shell.lod3Group,
    interiorGroup: interior.group,
    doorRig: shell.doorRig,
    elevatorRig: interior.elevatorRig,
    interactableMeshes: [...shell.interactableMeshes, ...interior.interactableMeshes],
    displayHandles: interior.displayHandles,
    occupancyMats: interior.occupancyMats,
  };
}

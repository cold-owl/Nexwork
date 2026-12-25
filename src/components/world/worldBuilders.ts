import * as THREE from 'three';
import {
  WORLD_DISTRICTS,
  computeCommunityNodePositions,
  computeProjectNodePositions,
  getUniqueWorldEdges,
  type WorldCommunityNodeInput,
  type WorldDistrict,
  type WorldDistrictId,
  type WorldProjectNodeInput,
} from '../../lib/spatialWorld';
import type { WorldPalette } from './worldMaterials';

export interface AnimatedRef {
  obj: THREE.Object3D;
  kind: 'spinY' | 'spinX' | 'spinZ' | 'bob';
  speed: number;
  amp?: number;
  phase?: number;
  baseY?: number;
}

export interface WorldEntityMeta {
  kind: 'district' | 'project' | 'community';
  id: string;
  label: string;
  subtitle: string;
  route: string;
}

export interface CausewayEdgeRef {
  from: WorldDistrictId;
  to: WorldDistrictId;
  rail: THREE.Mesh;
}

export interface BuiltWorld {
  root: THREE.Group;
  districtGroups: Record<WorldDistrictId, THREE.Group>;
  interactables: THREE.Object3D[];
  dynamicProjectGroup: THREE.Group;
  dynamicCommunityGroup: THREE.Group;
  animated: AnimatedRef[];
  beaconRings: Record<WorldDistrictId, THREE.Mesh>;
  causewayEdges: CausewayEdgeRef[];
  geometries: THREE.BufferGeometry[];
  rebuildProjectNodes: (projects: WorldProjectNodeInput[]) => void;
  rebuildCommunityNodes: (nodes: WorldCommunityNodeInput[]) => void;
}

function track<T extends THREE.BufferGeometry>(list: THREE.BufferGeometry[], g: T): T {
  list.push(g);
  return g;
}

/** Create a clean chamfered/beveled architectural block centered at XZ origin, bottom at y = 0 */
function createBeveledBox(
  geos: THREE.BufferGeometry[],
  w: number,
  h: number,
  d: number,
  bevel = 0.04,
): THREE.BufferGeometry {
  const hw = Math.max(0.05, w * 0.5 - bevel);
  const hd = Math.max(0.05, d * 0.5 - bevel);
  const shape = new THREE.Shape();
  shape.moveTo(-hw, -hd);
  shape.lineTo(hw, -hd);
  shape.lineTo(hw, hd);
  shape.lineTo(-hw, hd);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: Math.max(0.04, h - bevel * 2),
    bevelEnabled: true,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: 2,
    curveSegments: 1,
  });
  geo.rotateX(-Math.PI / 2);
  geo.translate(0, bevel, 0);
  geo.computeVertexNormals();
  return track(geos, geo);
}

/** Create a tapered architectural fin/blade extruded horizontally along Z, bottom at y = 0 */
function createCantedMonolith(
  geos: THREE.BufferGeometry[],
  bottomW: number,
  topW: number,
  height: number,
  depth: number,
  skewX = 0,
  bevel = 0.05,
): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(-bottomW * 0.5, 0);
  shape.lineTo(bottomW * 0.5, 0);
  shape.lineTo(topW * 0.5 + skewX, height);
  shape.lineTo(-topW * 0.5 + skewX, height);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: Math.max(0.08, depth - bevel * 2),
    bevelEnabled: true,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: 2,
  });
  geo.translate(0, 0, -(depth - bevel * 2) * 0.5);
  geo.computeVertexNormals();
  return track(geos, geo);
}

/** Helper to place a crisp architectural mesh grounded with shadows */
function addSolid(
  parent: THREE.Group,
  geo: THREE.BufferGeometry,
  mat: THREE.Material,
  x: number,
  y: number,
  z: number,
  rotY = 0,
  cast = true,
  receive = true,
): THREE.Mesh {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  if (rotY !== 0) m.rotation.y = rotY;
  m.castShadow = cast;
  m.receiveShadow = receive;
  parent.add(m);
  return m;
}

/** Stepped monumental basalt plinth with recessed cove reveal & aluminum trim */
function addMonumentalPlinth(
  group: THREE.Group,
  palette: WorldPalette,
  geos: THREE.BufferGeometry[],
  radius: number,
  segments = 16,
): THREE.Mesh {
  // Soft ambient occlusion shadow grounded beneath podium
  const shadow = new THREE.Mesh(
    track(geos, new THREE.PlaneGeometry(radius * 3.3, radius * 3.3)),
    palette.contactShadow,
  );
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = 0.015;
  group.add(shadow);

  // Broad lower basalt apron
  addSolid(
    group,
    track(geos, new THREE.CylinderGeometry(radius, radius * 1.08, 0.22, segments)),
    palette.basaltMatte,
    0, 0.11, 0, 0, false, true,
  );

  // Recessed shadow reveal step
  addSolid(
    group,
    track(geos, new THREE.CylinderGeometry(radius * 0.84, radius * 0.86, 0.08, segments)),
    palette.obsidianMirror,
    0, 0.25, 0, 0, false, true,
  );

  // Main upper podium terrace
  addSolid(
    group,
    track(geos, new THREE.CylinderGeometry(radius * 0.82, radius * 0.85, 0.18, segments)),
    palette.obsidian,
    0, 0.37, 0, 0, true, true,
  );

  // Razor-thin recessed active datum ring flush into podium lip
  const ring = new THREE.Mesh(
    track(geos, new THREE.TorusGeometry(radius * 0.825, 0.026, 6, Math.max(segments * 2, 48))),
    palette.cobaltSoft,
  );
  ring.rotation.x = Math.PI / 2;
  ring.position.y = 0.46;
  group.add(ring);

  // Outer machined aluminum chamfer curb
  const curb = new THREE.Mesh(
    track(geos, new THREE.TorusGeometry(radius * 0.995, 0.02, 6, Math.max(segments * 2, 48))),
    palette.brushedAluminum,
  );
  curb.rotation.x = Math.PI / 2;
  curb.position.y = 0.225;
  group.add(curb);

  return ring;
}

function registerHitProxy(
  group: THREE.Group,
  palette: WorldPalette,
  geos: THREE.BufferGeometry[],
  interactables: THREE.Object3D[],
  meta: WorldEntityMeta,
  dims: { radius: number; height: number },
) {
  const proxy = new THREE.Mesh(
    track(geos, new THREE.CylinderGeometry(dims.radius, dims.radius, dims.height, 10)),
    palette.hitProxy,
  );
  proxy.position.y = dims.height * 0.5;
  proxy.layers.set(1);
  proxy.userData.entity = meta;
  group.add(proxy);
  interactables.push(proxy);
}

/**
 * 01 — CENTRAL HUB: The Draftwork Sovereign Atrium
 * Iconic twin canted basalt-and-titanium monolith towers framing a razor-thin
 * vertical cobalt light aperture, bridged by a cantilevered brushed-aluminum
 * collar and reflecting obsidian water basin. ZERO cones, hoops, or diamonds.
 */
function buildCentralHub(
  group: THREE.Group,
  palette: WorldPalette,
  geos: THREE.BufferGeometry[],
  _animated: AnimatedRef[],
) {
  const baseY = 0.46;

  // Reflecting obsidian water basin sunk into central terrace
  addSolid(
    group,
    track(geos, new THREE.CylinderGeometry(3.45, 3.45, 0.06, 48)),
    palette.obsidianMirror,
    0, baseY + 0.03, 0, 0, false, true,
  );
  // Subtle recessed brushed aluminum perimeter lip around basin
  const basinLip = new THREE.Mesh(
    track(geos, new THREE.TorusGeometry(3.46, 0.03, 6, 64)),
    palette.brushedAluminum,
  );
  basinLip.rotation.x = Math.PI / 2;
  basinLip.position.y = baseY + 0.065;
  group.add(basinLip);

  // Twin monumental canted split towers rising on either side of a central void slit
  const leftTowerGeo = createCantedMonolith(geos, 2.3, 1.35, 9.6, 1.75, 0.55, 0.06);
  const rightTowerGeo = createCantedMonolith(geos, 2.3, 1.35, 9.6, 1.75, -0.55, 0.06);
  addSolid(group, leftTowerGeo, palette.obsidian, -1.65, baseY + 0.02, 0);
  addSolid(group, rightTowerGeo, palette.obsidian, 1.65, baseY + 0.02, 0);

  // Sculpted outer titanium structural ribs cladding each monolith flank
  const ribGeo = createCantedMonolith(geos, 0.42, 0.24, 8.8, 2.02, 0.35, 0.03);
  const ribGeoR = createCantedMonolith(geos, 0.42, 0.24, 8.8, 2.02, -0.35, 0.03);
  addSolid(group, ribGeo, palette.titanium, -2.52, baseY + 0.02, 0);
  addSolid(group, ribGeoR, palette.titanium, 2.52, baseY + 0.02, 0);

  // Subtle horizontal precast cladding reveal bands adding architectural scale
  for (const bandY of [2.15, 6.95]) {
    addSolid(group, createBeveledBox(geos, 2.15, 0.045, 1.88, 0.006), palette.basaltMatte, -1.62, baseY + bandY, 0);
    addSolid(group, createBeveledBox(geos, 2.15, 0.045, 1.88, 0.006), palette.basaltMatte, 1.62, baseY + bandY, 0);
  }

  // Razor-thin vertical interior brushed-aluminum inner edge plates lining the light slit
  const edgePlateGeo = createBeveledBox(geos, 0.09, 9.2, 1.88, 0.015);
  addSolid(group, edgePlateGeo, palette.brushedAluminum, -0.52, baseY + 0.15, 0);
  addSolid(group, edgePlateGeo, palette.brushedAluminum, 0.52, baseY + 0.15, 0);

  // The single signature focal aperture: restrained vertical cobalt architectural light slit
  const slitGeo = track(geos, new THREE.BoxGeometry(0.08, 8.5, 0.22));
  addSolid(group, slitGeo, palette.cobaltSlit, 0, baseY + 4.75, 0, 0, false, false);

  // Horizontal precision smoked-glass & aluminum sky-gallery bridge bisecting mid-height
  const bridgeFrameGeo = createBeveledBox(geos, 5.2, 0.38, 2.45, 0.03);
  addSolid(group, bridgeFrameGeo, palette.titanium, 0, baseY + 4.2, 0);
  addSolid(group, createBeveledBox(geos, 4.9, 0.06, 2.52, 0.01), palette.brushedAluminum, 0, baseY + 4.58, 0);
  addSolid(group, createBeveledBox(geos, 4.4, 0.04, 1.9, 0.01), palette.coveWhite, 0, baseY + 4.16, 0, 0, false, false);

  // Crown lintel locking the split towers into one serene sovereign portal silhouette
  addSolid(group, createBeveledBox(geos, 3.6, 0.42, 1.65, 0.04), palette.titanium, 0, baseY + 9.48, 0);
  addSolid(group, createBeveledBox(geos, 3.3, 0.05, 1.4, 0.01), palette.coveWhite, 0, baseY + 9.43, 0, 0, false, false);

  // Flank approach colonnade buttresses grounding the monument horizontally
  const buttressGeo = createBeveledBox(geos, 0.58, 2.4, 2.8, 0.035);
  for (const x of [-4.1, 4.1]) {
    addSolid(group, buttressGeo, palette.basaltMatte, x, baseY, 0);
    addSolid(group, createBeveledBox(geos, 0.62, 0.08, 2.86, 0.01), palette.brushedAluminum, x, baseY + 2.4, 0);
  }

  // Stepped entry slabs facing the hero camera
  for (const z of [4.2, -4.2]) {
    addSolid(group, createBeveledBox(geos, 3.8, 0.22, 1.15, 0.025), palette.basaltMatte, 0, baseY - 0.08, z);
    addSolid(group, createBeveledBox(geos, 2.6, 0.03, 0.14, 0.005), palette.coveWhite, 0, baseY + 0.14, z + (z > 0 ? 0.52 : -0.52), 0, false, false);
  }

  // Low smoked-glass atrium gallery tucked cleanly between lower tower bases
  addSolid(group, createBeveledBox(geos, 2.65, 2.8, 1.35, 0.02), palette.smokedGlass, 0, baseY + 0.06, 0, 0, false, true);
}

/**
 * 02 — DASHBOARD: Low-slung cantilevered concrete & smoked-glass Command Pavilion
 */
function buildCommandDistrict(
  group: THREE.Group,
  palette: WorldPalette,
  geos: THREE.BufferGeometry[],
  _animated: AnimatedRef[],
) {
  const baseY = 0.46;
  // Grounded concrete core anchoring a wide cantilevered roof deck
  addSolid(group, createBeveledBox(geos, 2.8, 2.4, 2.4, 0.04), palette.basaltMatte, -0.7, baseY, -0.4);
  addSolid(group, createBeveledBox(geos, 5.8, 0.48, 3.6, 0.04), palette.obsidian, 0.2, baseY + 2.4, 0.2);
  addSolid(group, createBeveledBox(geos, 5.86, 0.07, 3.66, 0.01), palette.brushedAluminum, 0.2, baseY + 2.88, 0.2);
  // Warm recessed soffit strip under cantilever
  addSolid(group, createBeveledBox(geos, 4.9, 0.04, 0.18, 0.005), palette.coveWhite, 0.2, baseY + 2.36, 1.65, 0, false, false);

  // Smoked-glass studio curtain wall recessed under roof
  addSolid(group, createBeveledBox(geos, 3.8, 2.15, 2.3, 0.02), palette.smokedGlass, 0.85, baseY + 0.2, 0.35, 0, false, true);

  // Precision aluminum vertical mullions rhythmically dividing glass wall
  const mullionGeo = createBeveledBox(geos, 0.09, 2.32, 0.16, 0.01);
  for (let i = 0; i < 5; i++) {
    addSolid(group, mullionGeo, palette.brushedAluminum, -0.6 + i * 0.86, baseY + 0.08, 1.5);
  }

  // Secondary vertical stair/archive monolith slab piercing canopy
  addSolid(group, createBeveledBox(geos, 0.9, 4.6, 1.65, 0.04), palette.titanium, -1.65, baseY, -0.4);
  addSolid(group, createBeveledBox(geos, 0.08, 3.4, 0.12, 0.01), palette.cobaltSlit, -1.18, baseY + 0.9, 0.36, 0, false, false);
}

/**
 * 03 — DISCOVER: Open Museum Exhibition Colonnade framing real project steles
 */
function buildDiscoverDistrict(
  group: THREE.Group,
  palette: WorldPalette,
  geos: THREE.BufferGeometry[],
  _animated: AnimatedRef[],
) {
  const baseY = 0.46;
  // Sweeping monumental horizontal gallery portal framing open plaza
  const colGeo = createBeveledBox(geos, 0.56, 3.9, 0.72, 0.035);
  for (const x of [-2.4, -0.8, 0.8, 2.4]) {
    addSolid(group, colGeo, palette.basaltMatte, x, baseY, -1.85);
  }
  // Cantilevered brushed-aluminum exhibition cornice resting cleanly on colonnade
  addSolid(group, createBeveledBox(geos, 6.2, 0.52, 2.1, 0.04), palette.obsidian, 0, baseY + 3.9, -1.55);
  addSolid(group, createBeveledBox(geos, 6.26, 0.07, 2.16, 0.01), palette.brushedAluminum, 0, baseY + 4.42, -1.55);
  addSolid(group, createBeveledBox(geos, 5.4, 0.04, 0.14, 0.005), palette.coveWhite, 0, baseY + 3.86, -0.78, 0, false, false);

  // Quiet stone reflection bench in foreground
  addSolid(group, createBeveledBox(geos, 3.2, 0.34, 0.7, 0.025), palette.obsidianMirror, 0, baseY, 0.2);
}

/**
 * 04 — PROJECTS: Modular Creative Fabrication Hall with interlocking cantilevered bays
 */
function buildProjectsDistrict(
  group: THREE.Group,
  palette: WorldPalette,
  geos: THREE.BufferGeometry[],
  _animated: AnimatedRef[],
) {
  const baseY = 0.46;
  // Central vertical structural core
  addSolid(group, createBeveledBox(geos, 1.85, 5.8, 1.85, 0.04), palette.basaltMatte, 0, baseY, 0);

  // Three stepped interlocking modular studio bays cantilevering along orthogonal axes
  addSolid(group, createBeveledBox(geos, 4.4, 1.3, 2.2, 0.035), palette.obsidian, 0.85, baseY + 0.55, 0.2);
  addSolid(group, createBeveledBox(geos, 2.4, 1.3, 4.2, 0.035), palette.titanium, -0.35, baseY + 2.1, 0.55);
  addSolid(group, createBeveledBox(geos, 4.0, 1.25, 2.0, 0.035), palette.obsidian, 0.65, baseY + 3.65, -0.35);

  // Smoked-glass studio window bands inset cleanly
  addSolid(group, createBeveledBox(geos, 4.46, 0.68, 1.65, 0.01), palette.smokedGlass, 0.85, baseY + 0.86, 0.2, 0, false, true);
  addSolid(group, createBeveledBox(geos, 1.8, 0.68, 4.26, 0.01), palette.smokedGlass, -0.35, baseY + 2.41, 0.55, 0, false, true);
  addSolid(group, createBeveledBox(geos, 4.06, 0.62, 1.45, 0.01), palette.smokedGlass, 0.65, baseY + 3.96, -0.35, 0, false, true);

  // Crisp aluminum edge fascia plates finishing each bay
  addSolid(group, createBeveledBox(geos, 4.46, 0.07, 2.26, 0.01), palette.brushedAluminum, 0.85, baseY + 1.85, 0.2);
  addSolid(group, createBeveledBox(geos, 2.46, 0.07, 4.26, 0.01), palette.brushedAluminum, -0.35, baseY + 3.4, 0.55);
  addSolid(group, createBeveledBox(geos, 4.06, 0.07, 2.06, 0.01), palette.brushedAluminum, 0.65, baseY + 4.9, -0.35);

  // Warm recessed soffit light under top overhang
  addSolid(group, createBeveledBox(geos, 2.2, 0.04, 0.14, 0.005), palette.coveWhite, 1.35, baseY + 3.61, 0.45, 0, false, false);
}

/**
 * 05 — COMMUNITY: Open Forum Terrace with opposing curved stone galleries & skybridge
 */
function buildCommunityDistrict(
  group: THREE.Group,
  palette: WorldPalette,
  geos: THREE.BufferGeometry[],
  _animated: AnimatedRef[],
) {
  const baseY = 0.46;
  // Two opposing curved amphitheater wall segments framing a gathering court
  const arcGeo = track(geos, new THREE.CylinderGeometry(2.85, 2.95, 2.1, 24, 1, true, 0, Math.PI * 0.62));
  const arcMat = palette.basaltMatte.clone();
  arcMat.side = THREE.DoubleSide;
  const arcA = addSolid(group, arcGeo, arcMat, 0, baseY + 1.05, 0, Math.PI * 0.19);
  arcA.castShadow = true;
  const arcB = addSolid(group, arcGeo, arcMat, 0, baseY + 1.05, 0, Math.PI * 1.19);
  arcB.castShadow = true;

  // Stone coping ring capping amphitheater wall
  const capA = new THREE.Mesh(
    track(geos, new THREE.TorusGeometry(2.86, 0.12, 8, 28, Math.PI * 0.62)),
    palette.brushedAluminum,
  );
  capA.rotation.x = Math.PI / 2;
  capA.rotation.z = -Math.PI * 0.19;
  capA.position.y = baseY + 2.12;
  group.add(capA);

  const capB = new THREE.Mesh(
    track(geos, new THREE.TorusGeometry(2.86, 0.12, 8, 28, Math.PI * 0.62)),
    palette.brushedAluminum,
  );
  capB.rotation.x = Math.PI / 2;
  capB.rotation.z = -Math.PI * 1.19;
  capB.position.y = baseY + 2.12;
  group.add(capB);

  // Twin slender portal piers supporting an elevated horizontal gathering sky-gallery
  addSolid(group, createBeveledBox(geos, 0.65, 4.4, 0.85, 0.03), palette.titanium, -1.75, baseY, 0);
  addSolid(group, createBeveledBox(geos, 0.65, 4.4, 0.85, 0.03), palette.titanium, 1.75, baseY, 0);
  addSolid(group, createBeveledBox(geos, 5.2, 0.42, 1.45, 0.035), palette.obsidian, 0, baseY + 4.4, 0);
  addSolid(group, createBeveledBox(geos, 5.26, 0.06, 1.5, 0.01), palette.brushedAluminum, 0, baseY + 4.82, 0);
  addSolid(group, createBeveledBox(geos, 3.6, 0.04, 0.12, 0.005), palette.coveWhite, 0, baseY + 4.36, 0, 0, false, false);

  // Central hearth reflection disc
  addSolid(group, track(geos, new THREE.CylinderGeometry(1.15, 1.25, 0.18, 32)), palette.obsidianMirror, 0, baseY + 0.09, 0, 0, false, true);
}

/**
 * 06 — PROFILE: Tadao-Ando-Inspired Quiet Slit Monolith Sanctuary
 */
function buildProfileDistrict(
  group: THREE.Group,
  palette: WorldPalette,
  geos: THREE.BufferGeometry[],
  _animated: AnimatedRef[],
) {
  const baseY = 0.46;
  // Twin serene monolith walls with precision vertical light aperture
  addSolid(group, createBeveledBox(geos, 1.65, 6.2, 0.62, 0.04), palette.basaltMatte, -1.05, baseY, 0);
  addSolid(group, createBeveledBox(geos, 1.65, 6.2, 0.62, 0.04), palette.basaltMatte, 1.05, baseY, 0);
  addSolid(group, createBeveledBox(geos, 0.06, 5.4, 0.14, 0.01), palette.coveWhite, 0, baseY + 3.0, 0, 0, false, false);

  // Flanking perpendicular enclosure walls forming quiet architectural courtyard
  addSolid(group, createBeveledBox(geos, 0.48, 3.4, 3.4, 0.03), palette.obsidian, -2.05, baseY, 1.1);
  addSolid(group, createBeveledBox(geos, 0.48, 3.4, 3.4, 0.03), palette.obsidian, 2.05, baseY, 1.1);
  addSolid(group, createBeveledBox(geos, 4.6, 0.28, 0.72, 0.02), palette.brushedAluminum, 0, baseY + 6.2, 0);

  // Polished obsidian reflection slab anchored in courtyard
  addSolid(group, createBeveledBox(geos, 2.2, 0.16, 2.2, 0.02), palette.obsidianMirror, 0, baseY, 1.55, 0, false, true);
}

/**
 * 07 — WALLET: Precision-Engineered Monolithic Vault Terminal
 * Five strictly separated architectural ledger galleries recessed inside twin
 * heavy titanium buttress walls — solid, grounded, unmistakable permanence.
 */
function buildWalletDistrict(
  group: THREE.Group,
  palette: WorldPalette,
  geos: THREE.BufferGeometry[],
  _animated: AnimatedRef[],
) {
  const baseY = 0.46;
  // Twin heavy obsidian vault side-walls grounding the entire structure
  for (const x of [-2.45, 2.45]) {
    addSolid(group, createBeveledBox(geos, 0.72, 5.5, 2.8, 0.04), palette.basaltMatte, x, baseY, 0);
    addSolid(group, createBeveledBox(geos, 0.78, 0.08, 2.86, 0.01), palette.brushedAluminum, x, baseY + 5.5, 0);
  }
  // Solid rear core spine tying every isolated vault plane structurally
  addSolid(group, createBeveledBox(geos, 4.4, 5.1, 0.55, 0.03), palette.obsidian, 0, baseY, -0.95);

  // 5 strictly separated horizontal vault gallery drawers (DP, PR, Gaming XP, Nysor XP, Commerce)
  const layers: Array<{ y: number; h: number; d: number; trim: THREE.Material }> = [
    { y: 0.35, h: 0.62, d: 2.35, trim: palette.emeraldVault },
    { y: 1.32, h: 0.58, d: 2.15, trim: palette.cobaltSlit },
    { y: 2.26, h: 0.54, d: 1.98, trim: palette.coveWhite },
    { y: 3.16, h: 0.5, d: 1.82, trim: palette.brushedAluminum },
    { y: 4.02, h: 0.46, d: 1.66, trim: palette.brushedAluminum },
  ];
  for (const l of layers) {
    addSolid(group, createBeveledBox(geos, 4.2, l.h, l.d, 0.028), palette.titanium, 0, baseY + l.y, 0.08);
    // Razor-thin precision status reveal inset along front edge of each vault drawer
    addSolid(group, createBeveledBox(geos, 3.8, 0.055, 0.06, 0.008), l.trim, 0, baseY + l.y + l.h * 0.5, 0.08 + l.d * 0.5 + 0.01, 0, false, false);
  }

  // Heavy top vault cornice
  addSolid(group, createBeveledBox(geos, 5.75, 0.42, 3.05, 0.04), palette.obsidian, 0, baseY + 5.12, 0);
}

/**
 * 08 — GAMING: Monumental Ribbed Brutalist Arena Rotunda
 * 16 angled chamfered buttress fins cradling a recessed drum & cobalt track ring.
 */
function buildGamingDistrict(
  group: THREE.Group,
  palette: WorldPalette,
  geos: THREE.BufferGeometry[],
  _animated: AnimatedRef[],
) {
  const baseY = 0.46;
  // Inner recessed dark arena bowl wall
  addSolid(
    group,
    track(geos, new THREE.CylinderGeometry(3.05, 3.35, 2.2, 32, 1, false)),
    palette.obsidian,
    0, baseY + 1.1, 0,
  );
  // Recessed interior floor & subtle glowing perimeter track ring
  addSolid(
    group,
    track(geos, new THREE.CylinderGeometry(2.65, 2.65, 0.08, 32)),
    palette.obsidianMirror,
    0, baseY + 2.21, 0, 0, false, true,
  );
  const trackRing = new THREE.Mesh(
    track(geos, new THREE.TorusGeometry(2.2, 0.05, 8, 48)),
    palette.cobaltSlit,
  );
  trackRing.rotation.x = Math.PI / 2;
  trackRing.position.y = baseY + 2.26;
  group.add(trackRing);

  // 16 monumental chamfered radial buttress fins
  const finGeo = createCantedMonolith(geos, 0.36, 0.22, 3.85, 1.15, 0.26, 0.03);
  const finCount = 16;
  for (let i = 0; i < finCount; i++) {
    const a = (i / finCount) * Math.PI * 2;
    const fin = addSolid(group, finGeo, i % 2 === 0 ? palette.basaltMatte : palette.titanium, Math.cos(a) * 3.55, baseY, Math.sin(a) * 3.55, -a + Math.PI * 0.5);
    fin.castShadow = true;
  }

  // Precision-machined architectural compression collar locking all 16 buttresses together
  const crown = new THREE.Mesh(
    track(geos, new THREE.TorusGeometry(3.52, 0.22, 10, 64)),
    palette.titanium,
  );
  crown.rotation.x = Math.PI / 2;
  crown.scale.set(1, 1, 0.46);
  crown.position.y = baseY + 3.88;
  crown.castShadow = true;
  group.add(crown);

  const crownEdge = new THREE.Mesh(
    track(geos, new THREE.TorusGeometry(3.74, 0.028, 6, 64)),
    palette.brushedAluminum,
  );
  crownEdge.rotation.x = Math.PI / 2;
  crownEdge.position.y = baseY + 3.93;
  group.add(crownEdge);
}

/**
 * 09 — NYSOR: Five-Tier Stepped Ascent Ziggurat (Recruit → Steward)
 * Offset basalt-and-titanium terraces with warm recessed riser illumination.
 */
function buildNysorDistrict(
  group: THREE.Group,
  palette: WorldPalette,
  geos: THREE.BufferGeometry[],
  _animated: AnimatedRef[],
) {
  const baseY = 0.46;
  const tiers = [
    { w: 5.4, d: 5.4, h: 0.72, ox: 0, oz: 0, mat: palette.basaltMatte },
    { w: 4.3, d: 4.3, h: 0.74, ox: -0.22, oz: 0.16, mat: palette.obsidian },
    { w: 3.3, d: 3.3, h: 0.78, ox: 0.18, oz: -0.18, mat: palette.titanium },
    { w: 2.35, d: 2.35, h: 0.82, ox: -0.12, oz: -0.1, mat: palette.graphite },
    { w: 1.45, d: 1.45, h: 0.96, ox: 0, oz: 0, mat: palette.obsidian },
  ];

  let yCursor = baseY;
  tiers.forEach((t, i) => {
    addSolid(group, createBeveledBox(geos, t.w, t.h, t.d, 0.035), t.mat, t.ox, yCursor, t.oz);
    // Razor-thin recessed step illumination lining each rank terrace
    addSolid(
      group,
      createBeveledBox(geos, t.w * 0.78, 0.035, 0.06, 0.005),
      i === 4 ? palette.cobaltSlit : palette.coveWhite,
      t.ox, yCursor + t.h + 0.005, t.oz + t.d * 0.5 - 0.08,
      0, false, false,
    );
    yCursor += t.h;
  });

  // Grounded Steward apex sanctuary stele (solid, never floating)
  addSolid(group, createBeveledBox(geos, 0.76, 1.85, 0.34, 0.03), palette.brushedAluminum, 0, yCursor, 0);
  addSolid(group, createBeveledBox(geos, 0.08, 1.35, 0.38, 0.01), palette.cobaltSlit, 0, yCursor + 0.32, 0, 0, false, false);
}

/**
 * 10 — SETTINGS: Precision-Machined Calibration Chamber
 * Grounded anodized aluminum instrument cube inside a louvered basalt recess.
 */
function buildSettingsDistrict(
  group: THREE.Group,
  palette: WorldPalette,
  geos: THREE.BufferGeometry[],
  _animated: AnimatedRef[],
) {
  const baseY = 0.46;
  // Circular dark recessed instrument collar
  addSolid(group, track(geos, new THREE.CylinderGeometry(2.4, 2.55, 0.32, 32)), palette.basaltMatte, 0, baseY + 0.16, 0);
  // Central machined calibration monolith
  addSolid(group, createBeveledBox(geos, 2.2, 2.9, 2.2, 0.05), palette.obsidian, 0, baseY + 0.3, 0);
  addSolid(group, createBeveledBox(geos, 2.26, 0.07, 2.26, 0.01), palette.brushedAluminum, 0, baseY + 3.2, 0);

  // Horizontal precision cooling/shadow louvers wrapping front & back faces
  const louverGeo = createBeveledBox(geos, 2.32, 0.07, 2.32, 0.01);
  for (let i = 0; i < 6; i++) {
    addSolid(group, louverGeo, palette.titanium, 0, baseY + 0.78 + i * 0.36, 0);
  }
  // Single precision vertical cobalt calibration datum slit
  addSolid(group, createBeveledBox(geos, 0.08, 2.15, 0.12, 0.01), palette.cobaltSlit, 0, baseY + 0.72, 1.14, 0, false, false);
}

/** Monumental distant architectural horizon walls, viaduct slabs & stepped citadel silhouettes */
function buildHorizonArchitecture(
  root: THREE.Group,
  palette: WorldPalette,
  geos: THREE.BufferGeometry[],
) {
  const group = new THREE.Group();

  // Continuous low perimeter retaining wall ringing the plateau edge (grounds the world!)
  const wallSegments = 24;
  const wallRadius = 56;
  const segLen = (2 * Math.PI * wallRadius) / wallSegments + 0.4;
  const wallGeo = createBeveledBox(geos, segLen, 2.2, 2.4, 0.08);
  for (let i = 0; i < wallSegments; i++) {
    const a = (i / wallSegments) * Math.PI * 2;
    const hScale = i % 3 === 0 ? 1.55 : i % 2 === 0 ? 1.0 : 0.72;
    const m = new THREE.Mesh(wallGeo, palette.horizonMass);
    m.position.set(Math.cos(a) * wallRadius, 0, Math.sin(a) * wallRadius);
    m.rotation.y = -a + Math.PI * 0.5;
    m.scale.set(1, hScale, 1);
    m.receiveShadow = true;
    group.add(m);
  }

  // Low, broad distant architectural horizon ridges fading seamlessly into sky mist
  const silhouettes: Array<[number, number, number, number, number]> = [
    [-86, -68, 46, 8.5, 16],
    [-46, -98, 52, 6.5, 14],
    [16, -104, 48, 10.5, 18],
    [76, -78, 44, 7.5, 16],
    [98, -20, 32, 9.0, 42],
    [92, 56, 44, 6.8, 22],
    [-98, 18, 30, 7.8, 38],
    [-76, 76, 46, 8.0, 18],
    [12, 104, 58, 6.0, 14],
  ];
  for (const [x, z, w, h, d] of silhouettes) {
    const m = addSolid(group, createBeveledBox(geos, w, h, d, 0.14), palette.horizonMass, x, 0, z, Math.atan2(x, z), false, false);
    m.matrixAutoUpdate = false;
    m.updateMatrix();
  }

  root.add(group);
}

/** Flush honed basalt avenues bordered by twin machined aluminum curbs & hairline slit */
function buildCauseways(
  root: THREE.Group,
  palette: WorldPalette,
  geos: THREE.BufferGeometry[],
): CausewayEdgeRef[] {
  const edges = getUniqueWorldEdges();
  const edgeRefs: CausewayEdgeRef[] = [];

  for (const { from, to } of edges) {
    const dx = to.position.x - from.position.x;
    const dz = to.position.z - from.position.z;
    const len = Math.hypot(dx, dz);
    const angle = Math.atan2(dx, dz);
    const mx = (from.position.x + to.position.x) * 0.5;
    const mz = (from.position.z + to.position.z) * 0.5;
    const span = Math.max(1, len - 2.4);

    const avenue = new THREE.Group();
    avenue.position.set(mx, 0, mz);
    avenue.rotation.y = angle;

    // Dark honed stone roadway slab
    const slab = new THREE.Mesh(
      track(geos, new THREE.BoxGeometry(1.55, 0.05, span)),
      palette.causeway,
    );
    slab.position.y = 0.025;
    slab.receiveShadow = true;
    avenue.add(slab);

    // Twin precision aluminum side curbs
    const curbGeo = track(geos, new THREE.BoxGeometry(0.06, 0.08, span));
    for (const sx of [-0.79, 0.79]) {
      const curb = new THREE.Mesh(curbGeo, palette.causewayCurb);
      curb.position.set(sx, 0.04, 0);
      avenue.add(curb);
    }

    // Razor-thin recessed centerline slit (lights softly cobalt when active)
    const rail = new THREE.Mesh(
      track(geos, new THREE.BoxGeometry(0.035, 0.062, span)),
      palette.causewayRail,
    );
    rail.position.y = 0.031;
    avenue.add(rail);

    root.add(avenue);
    edgeRefs.push({ from: from.id, to: to.id, rail });
  }
  return edgeRefs;
}

export function buildDraftworkWorld(
  palette: WorldPalette,
  _particleCount: number,
): BuiltWorld {
  const root = new THREE.Group();
  const geometries: THREE.BufferGeometry[] = [];
  const animated: AnimatedRef[] = [];
  const interactables: THREE.Object3D[] = [];
  const districtGroups = {} as Record<WorldDistrictId, THREE.Group>;
  const beaconRings = {} as Record<WorldDistrictId, THREE.Mesh>;

  // Atmospheric gradient sky dome wrapping entire world seamlessly
  const skyDome = new THREE.Mesh(
    track(geometries, new THREE.SphereGeometry(190, 32, 20)),
    palette.skyMaterial,
  );
  root.add(skyDome);

  // Expansive honed basalt paving ground fading gracefully into atmospheric horizon
  const ground = new THREE.Mesh(
    track(geometries, new THREE.CircleGeometry(155, 72)),
    palette.ground,
  );
  ground.rotation.x = -Math.PI / 2;
  ground.receiveShadow = true;
  root.add(ground);

  // Subtle inlaid architectural brass/aluminum datum rings on the plaza floor
  for (const r of [14, 30, 46]) {
    const inlay = new THREE.Mesh(
      track(geometries, new THREE.TorusGeometry(r, 0.025, 6, 128)),
      palette.causewayCurb,
    );
    inlay.rotation.x = Math.PI / 2;
    inlay.position.y = 0.018;
    root.add(inlay);
  }

  const causewayEdges = buildCauseways(root, palette, geometries);
  buildHorizonArchitecture(root, palette, geometries);

  // Build all 10 distinct architectural districts
  const builders: Record<WorldDistrictId, (g: THREE.Group) => void> = {
    home: (g) => buildCentralHub(g, palette, geometries, animated),
    dashboard: (g) => buildCommandDistrict(g, palette, geometries, animated),
    discover: (g) => buildDiscoverDistrict(g, palette, geometries, animated),
    projects: (g) => buildProjectsDistrict(g, palette, geometries, animated),
    community: (g) => buildCommunityDistrict(g, palette, geometries, animated),
    profile: (g) => buildProfileDistrict(g, palette, geometries, animated),
    wallet: (g) => buildWalletDistrict(g, palette, geometries, animated),
    gaming: (g) => buildGamingDistrict(g, palette, geometries, animated),
    nysor: (g) => buildNysorDistrict(g, palette, geometries, animated),
    settings: (g) => buildSettingsDistrict(g, palette, geometries, animated),
  };

  for (const d of WORLD_DISTRICTS) {
    const g = new THREE.Group();
    g.position.set(d.position.x, d.position.y, d.position.z);
    const ring = addMonumentalPlinth(g, palette, geometries, d.plinthRadius, d.id === 'home' ? 32 : 20);
    beaconRings[d.id] = ring;
    builders[d.id](g);
    registerHitProxy(
      g,
      palette,
      geometries,
      interactables,
      {
        kind: 'district',
        id: d.id,
        label: d.label,
        subtitle: d.purpose,
        route: d.route,
      },
      {
        radius: d.plinthRadius * 0.92,
        height: d.id === 'home' ? 10.6 : 6.2,
      },
    );
    districtGroups[d.id] = g;
    root.add(g);
  }

  // Dynamic real-data node containers (sculpted gallery steles & grounded forum lanterns)
  const dynamicProjectGroup = new THREE.Group();
  const dynamicCommunityGroup = new THREE.Group();
  root.add(dynamicProjectGroup);
  root.add(dynamicCommunityGroup);

  const projectGeos: THREE.BufferGeometry[] = [];
  const projectInteractables: THREE.Object3D[] = [];

  const communityGeos: THREE.BufferGeometry[] = [];
  const communityInteractables: THREE.Object3D[] = [];

  const clearDynamic = (
    group: THREE.Group,
    geoList: THREE.BufferGeometry[],
    dynInteractables: THREE.Object3D[],
  ) => {
    for (const obj of dynInteractables) {
      const idx = interactables.indexOf(obj);
      if (idx !== -1) interactables.splice(idx, 1);
    }
    dynInteractables.length = 0;
    while (group.children.length > 0) {
      group.remove(group.children[0]);
    }
    while (geoList.length > 0) {
      geoList.pop()?.dispose();
    }
  };

  const rebuildProjectNodes = (projects: WorldProjectNodeInput[]) => {
    clearDynamic(dynamicProjectGroup, projectGeos, projectInteractables);
    const layout = computeProjectNodePositions(projects);
    for (const node of layout) {
      const g = new THREE.Group();
      g.position.set(node.position.x, node.position.y, node.position.z);

      // Grounded museum exhibition stele with brushed-aluminum top cap
      const stele = addSolid(
        g,
        createBeveledBox(projectGeos, 0.56, node.height, 0.34, 0.02),
        palette.titanium,
        0, 0.46, 0, -node.angle,
      );
      stele.castShadow = true;
      addSolid(
        g,
        createBeveledBox(projectGeos, 0.58, 0.05, 0.36, 0.008),
        palette.brushedAluminum,
        0, 0.46 + node.height, 0, -node.angle, false, false,
      );

      const proxy = new THREE.Mesh(
        track(projectGeos, new THREE.BoxGeometry(1.05, node.height + 0.7, 1.05)),
        palette.hitProxy,
      );
      proxy.position.y = 0.46 + (node.height + 0.7) * 0.5;
      proxy.layers.set(1);
      proxy.userData.entity = {
        kind: 'project',
        id: node.slug,
        label: node.name,
        subtitle: 'Open project workspace',
        route: `/projects/${encodeURIComponent(node.slug)}`,
      } satisfies WorldEntityMeta;
      g.add(proxy);

      interactables.push(proxy);
      projectInteractables.push(proxy);
      dynamicProjectGroup.add(g);
    }
  };

  const rebuildCommunityNodes = (nodes: WorldCommunityNodeInput[]) => {
    clearDynamic(dynamicCommunityGroup, communityGeos, communityInteractables);
    const layout = computeCommunityNodePositions(nodes);
    const centerDistrict: WorldDistrict = WORLD_DISTRICTS.find((d) => d.id === 'community')!;

    for (const node of layout) {
      const bollardH = 1.15 + (node.position.y - 1.1) * 0.35;
      const g = new THREE.Group();
      g.position.set(node.position.x, 0, node.position.z);

      // Grounded architectural stone bollard lantern (zero floating orbs!)
      addSolid(
        g,
        createBeveledBox(communityGeos, 0.28, bollardH, 0.28, 0.02),
        palette.titanium,
        0, 0.46, 0,
      );
      addSolid(
        g,
        createBeveledBox(communityGeos, 0.22, 0.14, 0.22, 0.01),
        palette.coveWhite,
        0, 0.46 + bollardH, 0, 0, false, false,
      );
      addSolid(
        g,
        createBeveledBox(communityGeos, 0.32, 0.05, 0.32, 0.01),
        palette.brushedAluminum,
        0, 0.46 + bollardH + 0.14, 0,
      );

      // Floor inlay connecting bollard to central Forum hearth
      const dx = centerDistrict.position.x - node.position.x;
      const dz = centerDistrict.position.z - node.position.z;
      const len = Math.hypot(dx, dz);
      const inlay = new THREE.Mesh(
        track(communityGeos, new THREE.BoxGeometry(0.03, 0.02, Math.max(0.5, len - 1.2))),
        palette.causewayCurb,
      );
      inlay.position.set(dx * 0.5, 0.47, dz * 0.5);
      inlay.rotation.y = Math.atan2(dx, dz);
      g.add(inlay);

      if (node.username) {
        const proxy = new THREE.Mesh(
          track(communityGeos, new THREE.CylinderGeometry(0.55, 0.55, bollardH + 0.8, 8)),
          palette.hitProxy,
        );
        proxy.position.y = 0.46 + (bollardH + 0.8) * 0.5;
        proxy.layers.set(1);
        proxy.userData.entity = {
          kind: 'community',
          id: node.id,
          label: node.label,
          subtitle: `Open @${node.username} profile`,
          route: `/u/${encodeURIComponent(node.username)}`,
        } satisfies WorldEntityMeta;
        g.add(proxy);
        interactables.push(proxy);
        communityInteractables.push(proxy);
      }
      dynamicCommunityGroup.add(g);
    }
  };

  return {
    root,
    districtGroups,
    interactables,
    dynamicProjectGroup,
    dynamicCommunityGroup,
    animated,
    beaconRings,
    causewayEdges,
    geometries,
    rebuildProjectNodes,
    rebuildCommunityNodes,
  };
}

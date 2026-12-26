import * as THREE from 'three';
import {
  WORLD_DISTRICTS,
  computeCommunityNodePositions,
  computeProjectArchitectureSpec,
  computeProjectNodePositions,
  getDistrictById,
  getUniqueWorldEdges,
  type ActiveProjectTelemetry,
  type WorldCommunityNodeInput,
  type WorldDistrict,
  type WorldDistrictId,
  type WorldProjectNodeInput,
} from '../../lib/spatialWorld';
import {
  computeProjectSanctuaryLayout,
  type SanctuaryEntityType,
  type SanctuarySceneData,
  type SanctuarySelection,
  type SanctuaryZoneId,
} from '../../lib/projectSanctuary';
import type { CircleCollider } from '../../lib/nocturneAssets';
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
  kind: 'district' | 'project' | 'community' | 'sanctuary';
  id: string;
  label: string;
  subtitle: string;
  route: string;
  zone?: SanctuaryZoneId;
  entityType?: SanctuaryEntityType;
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
  dynamicProjectSanctuaryGroup: THREE.Group;
  animated: AnimatedRef[];
  beaconRings: Record<WorldDistrictId, THREE.Mesh>;
  causewayEdges: CausewayEdgeRef[];
  colliders: CircleCollider[];
  geometries: THREE.BufferGeometry[];
  rebuildProjectNodes: (projects: WorldProjectNodeInput[]) => void;
  highlightProjectNode: (slug: string | null) => void;
  rebuildActiveProjectSanctuary: (telemetry: ActiveProjectTelemetry | null) => void;
  rebuildInteractiveProjectSanctuary: (
    data: SanctuarySceneData | null,
    selection: SanctuarySelection | null,
    taskPositions?: Record<string, { x: number; y: number; z: number }>,
  ) => void;
  highlightSanctuarySelection: (selection: SanctuarySelection | null) => void;
  rebuildCommunityNodes: (nodes: WorldCommunityNodeInput[]) => void;
  registerInteractable: (obj: THREE.Object3D) => void;
  unregisterInteractable: (obj: THREE.Object3D) => void;
}

function track<T extends THREE.BufferGeometry>(list: THREE.BufferGeometry[], g: T): T {
  list.push(g);
  return g;
}

function addMesh(
  parent: THREE.Object3D,
  geo: THREE.BufferGeometry,
  mat: THREE.Material,
  x = 0,
  y = 0,
  z = 0,
  castShadow = true,
  receiveShadow = true,
): THREE.Mesh {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  m.castShadow = castShadow;
  m.receiveShadow = receiveShadow;
  parent.add(m);
  return m;
}

/** Deterministic PRNG for procedural skyline layout */
function makeRng(seed: number): () => number {
  let a = seed | 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Soft radial ground contact shadow anchoring monumental bases into the stone basin */
function addContactShadow(
  group: THREE.Group,
  palette: WorldPalette,
  geos: THREE.BufferGeometry[],
  radius: number,
  y = 0.015,
) {
  const disc = new THREE.Mesh(
    track(geos, new THREE.CircleGeometry(radius, 48)),
    palette.contactShadowMat,
  );
  disc.rotation.x = -Math.PI / 2;
  disc.position.y = y;
  disc.renderOrder = 1;
  group.add(disc);
}

/** Monumental stepped architectural plinth with bevel ledges and recessed halo groove */
function addSteppedPlinth(
  group: THREE.Group,
  palette: WorldPalette,
  geos: THREE.BufferGeometry[],
  radius: number,
  ringMat: THREE.Material,
  tiers = 3,
): THREE.Mesh {
  addContactShadow(group, palette, geos, radius * 1.42, 0.012);

  for (let i = 0; i < tiers; i++) {
    const t = i / Math.max(1, tiers - 1);
    const rOuter = radius * (1.18 - t * 0.24);
    const rInner = rOuter * 0.96;
    const h = 0.22;
    const yBase = i * 0.2;
    const mesh = addMesh(
      group,
      track(geos, new THREE.CylinderGeometry(rInner, rOuter, h, 48)),
      i === tiers - 1 ? palette.courtyardSlab : palette.basaltConcrete,
      0,
      yBase + h * 0.5,
      0,
      false,
      true,
    );
    mesh.receiveShadow = true;

    // Hairline gunmetal nosing rim along each architectural step
    const trim = new THREE.Mesh(
      track(geos, new THREE.TorusGeometry(rInner + 0.01, 0.022, 6, 64)),
      palette.gunmetalSteel,
    );
    trim.rotation.x = Math.PI / 2;
    trim.position.y = yBase + h;
    group.add(trim);
  }

  // Subtle recessed brushed-silver compass circle
  const compass = new THREE.Mesh(
    track(geos, new THREE.TorusGeometry(radius * 0.68, 0.018, 8, 64)),
    palette.brushedSilver,
  );
  compass.rotation.x = Math.PI / 2;
  compass.position.y = tiers * 0.2 + 0.015;
  group.add(compass);

  // Outer electric-violet datum ring activated by focus or proximity
  const halo = new THREE.Mesh(
    track(geos, new THREE.TorusGeometry(radius * 1.01, 0.045, 10, 80)),
    ringMat,
  );
  halo.rotation.x = Math.PI / 2;
  halo.position.y = 0.24;
  group.add(halo);

  return halo;
}

/** Instanced monumental fluted column ring with plinth bases and capitals */
function addFlutedColumnRing(
  group: THREE.Group,
  palette: WorldPalette,
  geos: THREE.BufferGeometry[],
  options: {
    count: number;
    radius: number;
    height: number;
    columnRadius: number;
    baseY?: number;
    skipAngle?: number;
    skipHalfArc?: number;
    withCapitals?: boolean;
  },
) {
  const {
    count,
    radius,
    height,
    columnRadius,
    baseY = 0.6,
    skipAngle = 999,
    skipHalfArc = 0,
    withCapitals = true,
  } = options;

  const placedAngles: number[] = [];
  for (let i = 0; i < count; i++) {
    const a = (i / count) * Math.PI * 2;
    const delta = Math.abs(Math.atan2(Math.sin(a - skipAngle), Math.cos(a - skipAngle)));
    if (skipHalfArc > 0 && delta < skipHalfArc) continue;
    placedAngles.push(a);
  }
  if (placedAngles.length === 0) return;

  const shaftGeo = track(
    geos,
    new THREE.CylinderGeometry(columnRadius * 0.86, columnRadius, height, 18),
  );
  const inst = new THREE.InstancedMesh(shaftGeo, palette.flutedGranite, placedAngles.length);
  inst.castShadow = true;
  inst.receiveShadow = true;

  const baseGeo = track(
    geos,
    new THREE.BoxGeometry(columnRadius * 2.7, 0.55, columnRadius * 2.7),
  );
  const bases = new THREE.InstancedMesh(baseGeo, palette.basaltConcrete, placedAngles.length);
  bases.castShadow = true;
  bases.receiveShadow = true;

  const capGeo = track(
    geos,
    new THREE.BoxGeometry(columnRadius * 2.9, 0.42, columnRadius * 2.9),
  );
  const caps = withCapitals
    ? new THREE.InstancedMesh(capGeo, palette.gunmetalSteel, placedAngles.length)
    : null;
  if (caps) {
    caps.castShadow = true;
    caps.receiveShadow = true;
  }

  const dummy = new THREE.Object3D();
  placedAngles.forEach((a, idx) => {
    const cx = Math.cos(a) * radius;
    const cz = Math.sin(a) * radius;

    dummy.position.set(cx, baseY + height * 0.5, cz);
    dummy.rotation.set(0, -a, 0);
    dummy.scale.set(1, 1, 1);
    dummy.updateMatrix();
    inst.setMatrixAt(idx, dummy.matrix);

    dummy.position.set(cx, baseY + 0.275, cz);
    dummy.updateMatrix();
    bases.setMatrixAt(idx, dummy.matrix);

    if (caps) {
      dummy.position.set(cx, baseY + height + 0.21, cz);
      dummy.updateMatrix();
      caps.setMatrixAt(idx, dummy.matrix);
    }
  });

  inst.instanceMatrix.needsUpdate = true;
  inst.computeBoundingSphere();
  bases.instanceMatrix.needsUpdate = true;
  bases.computeBoundingSphere();
  group.add(inst, bases);
  if (caps) {
    caps.instanceMatrix.needsUpdate = true;
    caps.computeBoundingSphere();
    group.add(caps);
  }
}

/** Steady, zero-flicker volumetric light shaft softened by Fresnel and axial fade */
function addVolumetricShaft(
  group: THREE.Group,
  material: THREE.ShaderMaterial,
  geos: THREE.BufferGeometry[],
  options: {
    topRadius: number;
    bottomRadius: number;
    height: number;
    x?: number;
    y?: number;
    z?: number;
    rotX?: number;
    rotZ?: number;
  },
) {
  const geo = track(
    geos,
    new THREE.CylinderGeometry(options.topRadius, options.bottomRadius, options.height, 36, 1, true),
  );
  const mesh = new THREE.Mesh(geo, material);
  mesh.position.set(options.x ?? 0, options.y ?? options.height * 0.5, options.z ?? 0);
  mesh.rotation.set(options.rotX ?? 0, 0, options.rotZ ?? 0);
  mesh.renderOrder = 4;
  group.add(mesh);
  return mesh;
}

/** Grand architectural stepped approach staircase */
function addGrandStaircase(
  group: THREE.Group,
  palette: WorldPalette,
  geos: THREE.BufferGeometry[],
  options: {
    width: number;
    steps: number;
    stepDepth: number;
    stepHeight: number;
    startRadius: number;
    angle: number;
  },
) {
  const { width, steps, stepDepth, stepHeight, startRadius, angle } = options;
  const stairGroup = new THREE.Group();
  stairGroup.rotation.y = angle;
  for (let i = 0; i < steps; i++) {
    const h = (steps - i) * stepHeight;
    const z = startRadius + i * stepDepth;
    const step = addMesh(
      stairGroup,
      track(geos, new THREE.BoxGeometry(width, h, stepDepth + 0.04)),
      i % 2 === 0 ? palette.basaltConcrete : palette.courtyardSlab,
      0,
      h * 0.5,
      z,
      false,
      true,
    );
    step.receiveShadow = true;
  }
  // Flanking low balustrade cheek walls
  const totalLen = steps * stepDepth;
  const cheekH = steps * stepHeight + 0.45;
  const cheekGeo = track(geos, new THREE.BoxGeometry(0.48, cheekH, totalLen));
  for (const side of [-1, 1]) {
    addMesh(
      stairGroup,
      cheekGeo,
      palette.gunmetalSteel,
      side * (width * 0.5 + 0.24),
      cheekH * 0.5,
      startRadius + totalLen * 0.5 - stepDepth * 0.5,
      true,
      true,
    );
  }
  group.add(stairGroup);
}

/** Extruded brutalist chamfered buttress fin geometry */
function makeButtressGeo(
  geos: THREE.BufferGeometry[],
  baseWidth: number,
  topWidth: number,
  height: number,
  thickness: number,
): THREE.BufferGeometry {
  const shape = new THREE.Shape();
  shape.moveTo(0, 0);
  shape.lineTo(baseWidth, 0);
  shape.lineTo(baseWidth * 0.86, height * 0.28);
  shape.lineTo(topWidth, height);
  shape.lineTo(0, height);
  shape.closePath();

  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: thickness,
    bevelEnabled: true,
    bevelThickness: 0.08,
    bevelSize: 0.06,
    bevelSegments: 2,
  });
  geo.translate(0, 0, -thickness * 0.5);
  return track(geos, geo);
}

/**
 * 01 — ATRIUM / CENTRAL NEXUS (Home)
 * Monumental 38m open Pantheon Rotunda: 3-tier amphitheater base, 16 fluted columns
 * with an open hero entrance portal facing the landing camera, 4 sweeping exterior
 * buttress pylons, coffered skylight oculus ring, steady volumetric light shafts,
 * and the signature smoked-glass trefoil aperture hovering inside the cathedral vault.
 */
function buildAtriumInstallation(
  group: THREE.Group,
  palette: WorldPalette,
  geos: THREE.BufferGeometry[],
  animated: AnimatedRef[],
  colliders: CircleCollider[],
  worldPos: THREE.Vector3,
) {
  // Dramatic open entrance portal facing camera angle (~1.16 rad in XZ)
  const portalAngle = Math.atan2(22.4, 9.8);

  // Inner grand rotunda colonnade (16 massive 16.5m fluted stone columns)
  addFlutedColumnRing(group, palette, geos, {
    count: 16,
    radius: 7.8,
    height: 16.2,
    columnRadius: 0.56,
    baseY: 0.6,
    skipAngle: portalAngle,
    skipHalfArc: 0.52,
  });

  // Grand approach staircase aligned cleanly with the open entrance portal
  addGrandStaircase(group, palette, geos, {
    width: 6.4,
    steps: 6,
    stepDepth: 0.52,
    stepHeight: 0.1,
    startRadius: 7.2,
    angle: Math.PI / 2 - portalAngle,
  });

  // Monumental coffered entablature & open skylight oculus ring crowning the columns
  const entablature = addMesh(
    group,
    track(geos, new THREE.TorusGeometry(7.9, 1.05, 10, 64)),
    palette.basaltConcrete,
    0,
    17.8,
    0,
    true,
    true,
  );
  entablature.rotation.x = Math.PI / 2;

  const corniceSilver = addMesh(
    group,
    track(geos, new THREE.TorusGeometry(8.98, 0.08, 8, 96)),
    palette.gunmetalSteel,
    0,
    18.55,
    0,
    false,
    true,
  );
  corniceSilver.rotation.x = Math.PI / 2;

  const oculusViolet = addMesh(
    group,
    track(geos, new THREE.TorusGeometry(6.95, 0.075, 10, 96)),
    palette.electricVioletGlow,
    0,
    17.25,
    0,
    false,
    false,
  );
  oculusViolet.rotation.x = Math.PI / 2;

  // Large illuminated warm-white skylight ceiling diffuser ring inside the entablature
  const entablatureWarm = addMesh(
    group,
    track(geos, new THREE.TorusGeometry(7.9, 0.24, 8, 64)),
    palette.skylightPanel,
    0,
    16.92,
    0,
    false,
    false,
  );
  entablatureWarm.rotation.x = Math.PI / 2;

  // Recessed warm-white architectural uplight collars anchoring each fluted column
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2;
    const delta = Math.abs(Math.atan2(Math.sin(a - portalAngle), Math.cos(a - portalAngle)));
    if (delta < 0.52) continue;
    const uplight = addMesh(
      group,
      track(geos, new THREE.TorusGeometry(0.86, 0.05, 6, 16)),
      palette.warmArchLight,
      Math.cos(a) * 7.8,
      1.18,
      Math.sin(a) * 7.8,
      false,
      false,
    );
    uplight.rotation.x = Math.PI / 2;
  }

  // Cool-silver floor guidance strips flanking the grand entrance staircase
  for (const side of [-1, 1]) {
    const guide = addMesh(
      group,
      track(geos, new THREE.BoxGeometry(0.1, 0.04, 3.2)),
      palette.coolStripLight,
      0,
      0.7,
      0,
      false,
      false,
    );
    const stairYaw = Math.PI / 2 - portalAngle;
    const rMid = 8.6;
    const lx = side * 3.1;
    guide.position.set(
      Math.cos(stairYaw) * lx + Math.sin(stairYaw) * rMid,
      0.32,
      -Math.sin(stairYaw) * lx + Math.cos(stairYaw) * rMid,
    );
    guide.rotation.y = stairYaw;
    guide.rotation.x = 0.19;
  }

  // Vaulted structural ribs arching up to a 28m open crown oculus
  const ribCurvePts = [
    new THREE.Vector3(7.6, 17.8, 0),
    new THREE.Vector3(6.8, 22.8, 0),
    new THREE.Vector3(4.6, 26.8, 0),
    new THREE.Vector3(3.1, 28.4, 0),
  ];
  const ribGeo = track(
    geos,
    new THREE.TubeGeometry(new THREE.CatmullRomCurve3(ribCurvePts), 24, 0.34, 8, false),
  );
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2 + 0.25;
    const rib = addMesh(group, ribGeo, palette.gunmetalSteel, 0, 0, 0, true, true);
    rib.rotation.y = a;
  }

  // Crown oculus ring suspended at 28.4m
  const crownOculus = addMesh(
    group,
    track(geos, new THREE.TorusGeometry(3.2, 0.45, 10, 48)),
    palette.basaltConcrete,
    0,
    28.4,
    0,
    true,
    true,
  );
  crownOculus.rotation.x = Math.PI / 2;
  const crownSkylight = addMesh(
    group,
    track(geos, new THREE.TorusGeometry(2.95, 0.18, 8, 64)),
    palette.skylightPanel,
    0,
    28.05,
    0,
    false,
    false,
  );
  crownSkylight.rotation.x = Math.PI / 2;
  const crownHalo = addMesh(
    group,
    track(geos, new THREE.TorusGeometry(2.85, 0.055, 8, 64)),
    palette.silverGlow,
    0,
    28.1,
    0,
    false,
    false,
  );
  crownHalo.rotation.x = Math.PI / 2;

  // Four towering 34m brutalist corner buttress pylons anchoring the cathedral silhouette
  const buttressGeo = makeButtressGeo(geos, 4.2, 1.35, 34, 1.3);
  const pylonAngles = [portalAngle + 0.82, portalAngle + 2.15, portalAngle - 2.15, portalAngle - 0.82];
  for (const a of pylonAngles) {
    const pylon = addMesh(group, buttressGeo, palette.basaltConcrete, 0, 0, 0, true, true);
    pylon.position.set(Math.cos(a) * 10.6, 0, Math.sin(a) * 10.6);
    pylon.rotation.y = -a + Math.PI;

    // Vertical gunmetal lightning fin along pylon spine
    const strip = addMesh(
      group,
      track(geos, new THREE.BoxGeometry(0.14, 24, 0.14)),
      palette.electricVioletGlow,
      Math.cos(a) * 9.55,
      14.0,
      Math.sin(a) * 9.55,
      false,
      false,
    );
    strip.rotation.y = -a;

    colliders.push({
      id: `home-pylon-${a.toFixed(2)}`,
      x: worldPos.x + Math.cos(a) * 10.6,
      z: worldPos.z + Math.sin(a) * 10.6,
      radius: 1.8,
    });
  }

  // Twin sentinel entrance obelisks framing the approach portal cleanly
  for (const offset of [-0.46, 0.46]) {
    const a = portalAngle + offset;
    const ox = Math.cos(a) * 10.4;
    const oz = Math.sin(a) * 10.4;
    addMesh(group, track(geos, new THREE.BoxGeometry(1.15, 7.2, 1.15)), palette.basaltConcrete, ox, 3.6, oz);
    addMesh(group, track(geos, new THREE.BoxGeometry(1.28, 0.25, 1.28)), palette.gunmetalSteel, ox, 7.2, oz);
    addMesh(group, track(geos, new THREE.BoxGeometry(0.12, 4.8, 0.12)), palette.highlightVioletGlow, ox * 0.94, 3.8, oz * 0.94, false, false);
  }

  // Central monumental obsidian altar plinth
  addMesh(group, track(geos, new THREE.CylinderGeometry(2.3, 2.8, 1.1, 32)), palette.basaltConcrete, 0, 1.15, 0);
  addMesh(group, track(geos, new THREE.CylinderGeometry(2.4, 2.4, 0.12, 32)), palette.gunmetalSteel, 0, 1.72, 0);

  // Signature smoked-glass trefoil aperture hovering calmly at the heart of the rotunda
  const knotGeo = track(geos, new THREE.TorusKnotGeometry(2.35, 0.44, 168, 30, 2, 3));
  const knot = addMesh(group, knotGeo, palette.smokedViolet, 0, 6.2, 0, false, false);
  animated.push({ obj: knot, kind: 'spinY', speed: 0.045 });

  const meridian = addMesh(
    group,
    track(geos, new THREE.TorusGeometry(3.85, 0.055, 10, 96)),
    palette.brushedSilver,
    0,
    6.2,
    0,
    false,
    false,
  );
  meridian.rotation.set(Math.PI * 0.28, 0.55, 0.25);
  animated.push({ obj: meridian, kind: 'spinZ', speed: 0.032 });

  const outerHalo = addMesh(
    group,
    track(geos, new THREE.TorusGeometry(4.55, 0.038, 10, 96)),
    palette.electricVioletGlow,
    0,
    6.2,
    0,
    false,
    false,
  );
  outerHalo.rotation.set(-Math.PI * 0.34, 0.85, -0.18);
  animated.push({ obj: outerHalo, kind: 'spinY', speed: -0.025 });

  // Luminous cool-silver heart suspended within the smoked glass knot
  addMesh(group, track(geos, new THREE.SphereGeometry(0.72, 40, 28)), palette.silverGlow, 0, 6.2, 0, false, false);

  // Steady warm skylight shaft intersecting cool silver and restrained violet through the Pantheon oculus
  addVolumetricShaft(group, palette.volumetricShaftWarm, geos, {
    topRadius: 2.8,
    bottomRadius: 6.4,
    height: 28,
    x: 0.0,
    y: 14.5,
    z: 0.0,
    rotX: 0.02,
    rotZ: 0.03,
  });
  addVolumetricShaft(group, palette.volumetricShaftSilver, geos, {
    topRadius: 2.5,
    bottomRadius: 5.6,
    height: 28,
    x: -0.8,
    y: 14.5,
    z: -0.5,
    rotX: 0.05,
    rotZ: 0.08,
  });
  addVolumetricShaft(group, palette.volumetricShaftViolet, geos, {
    topRadius: 3.1,
    bottomRadius: 7.4,
    height: 29,
    x: 0.6,
    y: 14.5,
    z: 0.4,
    rotX: -0.04,
    rotZ: -0.06,
  });

  colliders.push({ id: 'home-altar', x: worldPos.x, z: worldPos.z, radius: 2.8 });
}

/**
 * 02 — DASHBOARD: The Observatory Tower
 * 28m cantilevered brutalist slit-dome observatory with viewing terrace,
 * colonnade piers, and precision rotating armillary transit arcs.
 */
function buildDashboardInstallation(
  group: THREE.Group,
  palette: WorldPalette,
  geos: THREE.BufferGeometry[],
  animated: AnimatedRef[],
  colliders: CircleCollider[],
  worldPos: THREE.Vector3,
) {
  // Lower octagonal drum & colonnaded terrace
  addMesh(group, track(geos, new THREE.CylinderGeometry(4.2, 4.9, 5.2, 8)), palette.basaltConcrete, 0, 3.2, 0);
  addMesh(group, track(geos, new THREE.CylinderGeometry(4.65, 4.65, 0.4, 16)), palette.gunmetalSteel, 0, 5.9, 0);

  // Recessed glazed observation gallery belt
  addMesh(group, track(geos, new THREE.CylinderGeometry(3.85, 3.85, 2.2, 24)), palette.archGlass, 0, 7.1, 0, false, false);

  // Cantilevered upper masonry drum rising to 18.5m
  addMesh(group, track(geos, new THREE.CylinderGeometry(3.5, 4.4, 10.6, 12)), palette.basaltConcrete, 0, 13.4, 0);
  addFlutedColumnRing(group, palette, geos, {
    count: 8,
    radius: 4.5,
    height: 5.4,
    columnRadius: 0.34,
    baseY: 6.0,
  });

  // Twin slit observatory dome shells crowning at ~26m
  const shellGeo = track(geos, new THREE.SphereGeometry(4.2, 32, 20, 0.14, Math.PI - 0.28, 0, Math.PI * 0.56));
  const domeL = addMesh(group, shellGeo, palette.gunmetalSteel, 0, 18.6, 0, true, true);
  domeL.rotation.y = 0.25;
  const domeR = addMesh(group, shellGeo, palette.gunmetalSteel, 0, 18.6, 0, true, true);
  domeR.rotation.y = Math.PI + 0.25;

  // Warm-white architectural clerestory bands & dome slit lighting
  const obsClerestoryLow = addMesh(
    group,
    track(geos, new THREE.TorusGeometry(4.02, 0.09, 8, 48)),
    palette.warmArchLight,
    0,
    6.18,
    0,
    false,
    false,
  );
  obsClerestoryLow.rotation.x = Math.PI / 2;
  const obsClerestoryHigh = addMesh(
    group,
    track(geos, new THREE.TorusGeometry(3.98, 0.09, 8, 48)),
    palette.warmArchLight,
    0,
    8.16,
    0,
    false,
    false,
  );
  obsClerestoryHigh.rotation.x = Math.PI / 2;
  const obsTerraceRim = addMesh(
    group,
    track(geos, new THREE.TorusGeometry(4.72, 0.05, 8, 48)),
    palette.coolStripLight,
    0,
    5.92,
    0,
    false,
    false,
  );
  obsTerraceRim.rotation.x = Math.PI / 2;

  // Vertical luminous transit slit facing sky
  addMesh(group, track(geos, new THREE.BoxGeometry(0.24, 6.2, 0.22)), palette.warmArchLight, 0, 21.2, 2.6, false, false);

  // Precision rotating armillary rings mounted above the terrace
  const rings: Array<[number, number, THREE.Material, number, number]> = [
    [5.2, 0.16, palette.gunmetalSteel, 0.32, 0.036],
    [4.45, 0.06, palette.brushedSilver, -0.45, -0.048],
    [3.85, 0.045, palette.electricVioletGlow, 0.58, 0.062],
  ];
  for (const [r, tube, mat, tilt, spd] of rings) {
    const ring = addMesh(group, track(geos, new THREE.TorusGeometry(r, tube, 14, 72)), mat, 0, 22.8, 0, false, false);
    ring.rotation.set(Math.PI * 0.4 + tilt, tilt * 0.7, 0);
    animated.push({ obj: ring, kind: 'spinY', speed: spd });
  }

  addVolumetricShaft(group, palette.volumetricShaftWarm, geos, {
    topRadius: 1.4,
    bottomRadius: 4.8,
    height: 18,
    y: 26,
    rotZ: -0.18,
  });

  colliders.push({ id: 'dashboard-tower', x: worldPos.x, z: worldPos.z, radius: 4.6 });
}

/**
 * 03 — DISCOVER: The Exhibition Hall & Monumental Portals
 * Sweeping twin 22m cantilevered steel-and-basalt arch portals framing the real-data
 * project monolith towers ringing the terrace.
 */
function buildDiscoverInstallation(
  group: THREE.Group,
  palette: WorldPalette,
  geos: THREE.BufferGeometry[],
  _animated: AnimatedRef[],
  colliders: CircleCollider[],
  worldPos: THREE.Vector3,
) {
  // Twin soaring parabolic portal ribs spanning 14.5m clear width
  for (const zOff of [-3.6, 3.6]) {
    const pts: THREE.Vector3[] = [];
    for (let i = 0; i <= 24; i++) {
      const t = i / 24;
      const a = (t - 0.5) * Math.PI * 1.05;
      pts.push(new THREE.Vector3(Math.sin(a) * 6.8, 0.6 + Math.cos(a) * 18.8, zOff));
    }
    const curve = new THREE.CatmullRomCurve3(pts);
    addMesh(
      group,
      track(geos, new THREE.TubeGeometry(curve, 52, 0.68, 12, false)),
      palette.basaltConcrete,
      0,
      0,
      0,
      true,
      true,
    );
    // Razor-thin electric violet soffit strip tracing the underside of each rib
    const innerPts = pts.map((p) => new THREE.Vector3(p.x * 0.94, p.y - 0.62, p.z));
    addMesh(
      group,
      track(geos, new THREE.TubeGeometry(new THREE.CatmullRomCurve3(innerPts), 40, 0.06, 8, false)),
      palette.electricVioletGlow,
      0,
      0,
      0,
      false,
      false,
    );
  }

  // Steel longitudinal roof purlins tying the twin portal arches together
  for (let i = 0; i <= 4; i++) {
    const t = i / 4;
    const x = (t - 0.5) * 9.0;
    const y = Math.sqrt(Math.max(0.2, 1 - (x / 7.2) ** 2)) * 18.6;
    addMesh(group, track(geos, new THREE.BoxGeometry(0.45, 0.45, 7.8)), palette.gunmetalSteel, x, y, 0, true, false);
  }

  // Elevated glass gallery bridge spine with warm architectural strip lighting
  addMesh(group, track(geos, new THREE.BoxGeometry(10.8, 0.42, 3.2)), palette.gunmetalSteel, 0, 12.2, 0, true, true);
  addMesh(group, track(geos, new THREE.BoxGeometry(10.4, 2.2, 2.8)), palette.archGlass, 0, 13.5, 0, false, false);
  addMesh(group, track(geos, new THREE.BoxGeometry(10.8, 0.36, 3.2)), palette.basaltConcrete, 0, 14.7, 0, true, true);
  // Warm soffit strips beneath gallery bridge + canopy diffuser between portal ribs
  addMesh(group, track(geos, new THREE.BoxGeometry(10.2, 0.1, 0.22)), palette.warmArchLight, 0, 11.96, 1.3, false, false);
  addMesh(group, track(geos, new THREE.BoxGeometry(10.2, 0.1, 0.22)), palette.warmArchLight, 0, 11.96, -1.3, false, false);
  addMesh(group, track(geos, new THREE.BoxGeometry(6.8, 0.16, 6.2)), palette.skylightPanel, 0, 18.05, 0, false, false);
  // Cool-silver perimeter collar around Discover exhibition floor
  const discoverCollar = addMesh(
    group,
    track(geos, new THREE.TorusGeometry(4.95, 0.045, 8, 64)),
    palette.coolStripLight,
    0,
    0.66,
    0,
    false,
    false,
  );
  discoverCollar.rotation.x = Math.PI / 2;

  addVolumetricShaft(group, palette.volumetricShaftWarm, geos, {
    topRadius: 2.6,
    bottomRadius: 6.8,
    height: 19,
    y: 9.8,
  });

  // Only add colliders at portal pier bases so center stays open for project towers
  colliders.push(
    { id: 'discover-pier-nw', x: worldPos.x - 6.6, z: worldPos.z - 3.6, radius: 1.2 },
    { id: 'discover-pier-ne', x: worldPos.x + 6.6, z: worldPos.z - 3.6, radius: 1.2 },
    { id: 'discover-pier-sw', x: worldPos.x - 6.6, z: worldPos.z + 3.6, radius: 1.2 },
    { id: 'discover-pier-se', x: worldPos.x + 6.6, z: worldPos.z + 3.6, radius: 1.2 },
  );
}

/**
 * 04 — PROJECTS: The Sanctuary Gateway
 * Towering basalt colonnade & overhead gantry truss flanking West/North so the
 * entire East wing (`local x: +4..+18`) stays completely unobstructed for the
 * 4-region Spatial Task Court.
 */
function buildProjectsInstallation(
  group: THREE.Group,
  palette: WorldPalette,
  geos: THREE.BufferGeometry[],
  animated: AnimatedRef[],
  colliders: CircleCollider[],
  worldPos: THREE.Vector3,
) {
  // Monumental asymmetric Western pylon wall framing the Sanctuary entry
  addMesh(group, track(geos, new THREE.BoxGeometry(2.6, 23.0, 9.6)), palette.basaltConcrete, -6.2, 11.5, 0);
  addMesh(group, track(geos, new THREE.BoxGeometry(2.9, 0.65, 10.2)), palette.gunmetalSteel, -6.2, 23.2, 0);
  // Horizontal warm-white illuminated architectural bands on the brutalist monolith wall
  for (const sy of [6.5, 12.2, 17.8]) {
    addMesh(group, track(geos, new THREE.BoxGeometry(0.18, 0.22, 8.2)), palette.warmArchLight, -4.85, sy, 0, false, false);
  }

  // Cantilevered brutalist canopy beam with warm soffit diffuser (East Task Court stays unobstructed)
  addMesh(group, track(geos, new THREE.BoxGeometry(11.4, 1.4, 3.8)), palette.basaltConcrete, -1.2, 18.6, 0);
  addMesh(group, track(geos, new THREE.BoxGeometry(10.6, 0.12, 2.6)), palette.skylightPanel, -1.2, 17.86, 0, false, false);
  addMesh(group, track(geos, new THREE.BoxGeometry(11.8, 0.18, 0.14)), palette.electricVioletGlow, -1.2, 17.85, 1.75, false, false);

  // Two North colonnade towers reinforcing architectural framing
  for (const xPos of [-3.5, 2.2]) {
    addMesh(group, track(geos, new THREE.CylinderGeometry(0.65, 0.82, 18.0, 14)), palette.flutedGranite, xPos, 9.2, -5.8);
    addMesh(group, track(geos, new THREE.BoxGeometry(1.9, 0.5, 1.9)), palette.gunmetalSteel, xPos, 18.4, -5.8);
  }

  // Floating precision interlocking sanctuary core shells
  const shellGeo = track(geos, new THREE.SphereGeometry(2.35, 36, 20, 0, Math.PI * 1.15, 0.35, Math.PI * 0.52));
  const s1 = addMesh(group, shellGeo, palette.smokedUltraviolet, -0.4, 4.2, 0, false, false);
  s1.rotation.set(0.3, 0.5, -0.4);
  animated.push({ obj: s1, kind: 'spinY', speed: 0.046 });

  const s2 = addMesh(group, shellGeo, palette.nightVioletMatte, 0.4, 5.2, 0.2, false, false);
  s2.scale.setScalar(0.84);
  s2.rotation.set(-0.35, 2.8, 0.45);
  animated.push({ obj: s2, kind: 'spinY', speed: -0.04 });

  addMesh(group, track(geos, new THREE.SphereGeometry(0.55, 28, 22)), palette.highlightVioletGlow, 0, 4.7, 0, false, false);

  colliders.push({ id: 'projects-west-wall', x: worldPos.x - 6.2, z: worldPos.z, radius: 2.8 });
}

/**
 * 05 — COMMUNITY: The Commons Amphitheater Forum
 * Grand circular forum colonnade (12 fluted 13m columns), suspended ring cornice,
 * terraced stone seating, steady center volumetric light beam, and elevated beacon.
 */
function buildCommunityInstallation(
  group: THREE.Group,
  palette: WorldPalette,
  geos: THREE.BufferGeometry[],
  animated: AnimatedRef[],
  colliders: CircleCollider[],
  worldPos: THREE.Vector3,
) {
  // 12 fluted columns supporting the monumental forum ring cornice
  addFlutedColumnRing(group, palette, geos, {
    count: 12,
    radius: 6.8,
    height: 12.6,
    columnRadius: 0.42,
    baseY: 0.6,
  });

  const cornice = addMesh(
    group,
    track(geos, new THREE.TorusGeometry(6.8, 0.78, 10, 64)),
    palette.basaltConcrete,
    0,
    13.8,
    0,
    true,
    true,
  );
  cornice.rotation.x = Math.PI / 2;

  const corniceLight = addMesh(
    group,
    track(geos, new THREE.TorusGeometry(6.15, 0.055, 8, 72)),
    palette.highlightVioletGlow,
    0,
    13.25,
    0,
    false,
    false,
  );
  corniceLight.rotation.x = Math.PI / 2;

  // Warm-white amphitheater cornice soffit ring illuminating seating & forum floor
  const corniceWarm = addMesh(
    group,
    track(geos, new THREE.TorusGeometry(6.8, 0.2, 8, 64)),
    palette.warmArchLight,
    0,
    13.02,
    0,
    false,
    false,
  );
  corniceWarm.rotation.x = Math.PI / 2;

  // Perimeter bollard lights guiding entry into the amphitheater
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2 + Math.PI / 6;
    const bx = Math.cos(a) * 8.1;
    const bz = Math.sin(a) * 8.1;
    addMesh(group, track(geos, new THREE.BoxGeometry(0.28, 1.4, 0.28)), palette.basaltConcrete, bx, 1.1, bz);
    addMesh(group, track(geos, new THREE.BoxGeometry(0.18, 0.55, 0.18)), palette.warmArchLight, bx, 1.55, bz, false, false);
  }

  // Inner amphitheater stone speaker drum
  addMesh(group, track(geos, new THREE.CylinderGeometry(1.4, 2.0, 1.4, 24)), palette.basaltConcrete, 0, 1.3, 0);

  // Floating sculpted signal amphora petals
  const petalGeo = track(geos, new THREE.TorusGeometry(2.55, 0.28, 16, 60, Math.PI * 0.88));
  const p1 = addMesh(group, petalGeo, palette.gunmetalSteel, 0, 4.6, 0, false, false);
  p1.rotation.set(0.45, 0.6, Math.PI * 0.08);
  const p2 = addMesh(group, petalGeo, palette.smokedViolet, 0, 4.7, 0, false, false);
  p2.rotation.set(-0.55, Math.PI + 0.5, -Math.PI * 0.08);
  animated.push({ obj: p1, kind: 'spinY', speed: 0.036 });
  animated.push({ obj: p2, kind: 'spinY', speed: -0.044 });

  addMesh(group, track(geos, new THREE.SphereGeometry(0.84, 36, 26)), palette.highlightVioletGlow, 0, 4.75, 0, false, false);

  addVolumetricShaft(group, palette.volumetricShaftWarm, geos, {
    topRadius: 2.0,
    bottomRadius: 5.8,
    height: 20,
    y: 10.6,
  });

  colliders.push({ id: 'community-core', x: worldPos.x, z: worldPos.z, radius: 1.9 });
}

/**
 * 06 — PROFILE: The Identity Spire
 * Monumental 32m tapered fluted obelisk rising from a stepped brutalist pedestal
 * with razor-thin silver edge slots and 4 sentinel perimeter bollards.
 */
function buildProfileInstallation(
  group: THREE.Group,
  palette: WorldPalette,
  geos: THREE.BufferGeometry[],
  animated: AnimatedRef[],
  colliders: CircleCollider[],
  worldPos: THREE.Vector3,
) {
  // Heavy stepped architectural plinth pedestal
  addMesh(group, track(geos, new THREE.BoxGeometry(4.8, 2.2, 4.8)), palette.basaltConcrete, 0, 1.7, 0);
  addMesh(group, track(geos, new THREE.BoxGeometry(3.6, 2.8, 3.6)), palette.gunmetalSteel, 0, 4.2, 0);

  // Towering tapered obelisk rising to 31m
  const pts = [
    new THREE.Vector2(0.01, 0),
    new THREE.Vector2(1.95, 0),
    new THREE.Vector2(1.55, 8.0),
    new THREE.Vector2(1.05, 19.5),
    new THREE.Vector2(0.42, 23.8),
    new THREE.Vector2(0.01, 26.2),
  ];
  addMesh(group, track(geos, new THREE.LatheGeometry(pts, 4)), palette.flutedGranite, 0, 5.4, 0, true, true);

  // Four vertical cool-silver light channels along the obelisk corners + warm grazing pedestal collar
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
    addMesh(
      group,
      track(geos, new THREE.BoxGeometry(0.14, 21.0, 0.14)),
      palette.coolStripLight,
      Math.cos(a) * 1.15,
      16.2,
      Math.sin(a) * 1.15,
      false,
      false,
    );
  }
  addMesh(group, track(geos, new THREE.BoxGeometry(4.92, 0.16, 4.92)), palette.warmArchLight, 0, 2.82, 0, false, false);

  // Slowly orbiting electric-violet crown collar
  const collar = addMesh(
    group,
    track(geos, new THREE.TorusGeometry(3.2, 0.065, 10, 72)),
    palette.electricVioletGlow,
    0,
    14.5,
    0,
    false,
    false,
  );
  collar.rotation.set(Math.PI * 0.42, 0.35, 0);
  animated.push({ obj: collar, kind: 'spinZ', speed: 0.036 });

  // Four perimeter sentinel warm light bollards
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2;
    const bx = Math.cos(a) * 4.4;
    const bz = Math.sin(a) * 4.4;
    addMesh(group, track(geos, new THREE.BoxGeometry(0.48, 2.4, 0.48)), palette.basaltConcrete, bx, 1.8, bz);
    addMesh(group, track(geos, new THREE.BoxGeometry(0.16, 1.25, 0.16)), palette.warmArchLight, bx, 2.2, bz, false, false);
  }

  colliders.push({ id: 'profile-spire', x: worldPos.x, z: worldPos.z, radius: 2.8 });
}

/**
 * 07 — WALLET: The Exchange Vault Pavilion
 * 24m octagonal brutalist vault with 8 chamfered buttress blades, smoked glass atrium
 * dome, and the 5 strictly separated instrument rings (DP, PR, Gaming XP, Nysor XP, Commerce).
 */
function buildWalletInstallation(
  group: THREE.Group,
  palette: WorldPalette,
  geos: THREE.BufferGeometry[],
  animated: AnimatedRef[],
  colliders: CircleCollider[],
  worldPos: THREE.Vector3,
) {
  // Eight monumental chamfered radial buttress fins with warm-white architectural wall sconces
  const finGeo = makeButtressGeo(geos, 2.4, 0.85, 18.5, 0.72);
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    const fin = addMesh(group, finGeo, palette.basaltConcrete, 0, 0.6, 0, true, true);
    fin.position.set(Math.cos(a) * 5.2, 0.6, Math.sin(a) * 5.2);
    fin.rotation.y = -a + Math.PI;
    addMesh(
      group,
      track(geos, new THREE.BoxGeometry(0.16, 12.0, 0.16)),
      palette.warmArchLight,
      Math.cos(a) * 4.15,
      8.8,
      Math.sin(a) * 4.15,
      false,
      false,
    ).rotation.y = -a;
  }

  // Heavy vault entablature ring with illuminated skylight diffuser crown
  const vaultRing = addMesh(
    group,
    track(geos, new THREE.TorusGeometry(4.4, 0.68, 10, 8)),
    palette.gunmetalSteel,
    0,
    18.8,
    0,
    true,
    true,
  );
  vaultRing.rotation.x = Math.PI / 2;

  const vaultSkylight = addMesh(
    group,
    track(geos, new THREE.TorusGeometry(3.85, 0.18, 8, 48)),
    palette.skylightPanel,
    0,
    18.38,
    0,
    false,
    false,
  );
  vaultSkylight.rotation.x = Math.PI / 2;

  // Smoked-glass vault skylight crown
  addMesh(
    group,
    track(geos, new THREE.SphereGeometry(3.85, 24, 16, 0, Math.PI * 2, 0, Math.PI * 0.45)),
    palette.archGlass,
    0,
    18.8,
    0,
    false,
    false,
  );

  // Five strictly separated instrument rings (DP, PR, Gaming XP, Nysor XP, Commerce)
  const layers: Array<[number, number, THREE.Material, number, number]> = [
    [3.05, 0.08, palette.highlightVioletGlow, 0.0, 0.038],   // Spendable DP
    [2.55, 0.072, palette.silverGlow, 0.28, -0.048],           // Non-spendable PR
    [2.08, 0.064, palette.indigoVioletGlow, -0.35, 0.056],     // Gaming XP
    [1.62, 0.062, palette.neonVioletGlow, 0.52, -0.062],       // Nysor XP
    [1.18, 0.052, palette.brushedSilver, -0.22, 0.068],        // Commerce
  ];
  for (const [r, tube, mat, tilt, spd] of layers) {
    const ring = addMesh(group, track(geos, new THREE.TorusGeometry(r, tube, 14, 72)), mat, 0, 5.8, 0, false, false);
    ring.rotation.set(Math.PI * 0.48 + tilt, tilt * 0.7, 0);
    animated.push({ obj: ring, kind: 'spinY', speed: spd });
  }
  addMesh(group, track(geos, new THREE.SphereGeometry(0.48, 24, 18)), palette.silverGlow, 0, 5.8, 0, false, false);

  addVolumetricShaft(group, palette.volumetricShaftWarm, geos, {
    topRadius: 1.8,
    bottomRadius: 5.1,
    height: 19,
    y: 10.0,
  });

  colliders.push({ id: 'wallet-core', x: worldPos.x, z: worldPos.z, radius: 1.8 });
}

/**
 * 08 — GAMING: The Frontier Arena Citadel
 * 26m brutalist stadium ring with double-tiered tribunes, 4 soaring floodlight pylons
 * casting soft steady volumetric cones, and the central braided kinetic helix spire.
 */
function buildGamingInstallation(
  group: THREE.Group,
  palette: WorldPalette,
  geos: THREE.BufferGeometry[],
  animated: AnimatedRef[],
  colliders: CircleCollider[],
  worldPos: THREE.Vector3,
) {
  // Double-tiered arena drum rings
  const lowerRing = addMesh(
    group,
    track(geos, new THREE.TorusGeometry(6.2, 0.72, 10, 48)),
    palette.basaltConcrete,
    0,
    2.4,
    0,
    true,
    true,
  );
  lowerRing.rotation.x = Math.PI / 2;

  const upperRing = addMesh(
    group,
    track(geos, new THREE.TorusGeometry(7.0, 0.85, 10, 48)),
    palette.gunmetalSteel,
    0,
    7.8,
    0,
    true,
    true,
  );
  upperRing.rotation.x = Math.PI / 2;

  // Warm-white architectural tribune light bands wrapping the stadium tiers
  const lowerBand = addMesh(
    group,
    track(geos, new THREE.TorusGeometry(6.2, 0.09, 8, 64)),
    palette.warmArchLight,
    0,
    3.12,
    0,
    false,
    false,
  );
  lowerBand.rotation.x = Math.PI / 2;
  const upperBand = addMesh(
    group,
    track(geos, new THREE.TorusGeometry(7.0, 0.1, 8, 64)),
    palette.warmArchLight,
    0,
    8.64,
    0,
    false,
    false,
  );
  upperBand.rotation.x = Math.PI / 2;

  // Four soaring 26m angled floodlight pylons
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
    const px = Math.cos(a) * 7.8;
    const pz = Math.sin(a) * 7.8;
    const pylon = addMesh(group, track(geos, new THREE.BoxGeometry(1.1, 25.0, 1.4)), palette.basaltConcrete, px, 12.5, pz);
    pylon.rotation.y = -a;

    // Angled luminaire head facing arena center (warm-white architectural stadium floodlight)
    addMesh(
      group,
      track(geos, new THREE.BoxGeometry(2.4, 0.78, 1.25)),
      i % 2 === 0 ? palette.warmArchLight : palette.coolStripLight,
      Math.cos(a) * 6.9,
      24.2,
      Math.sin(a) * 6.9,
      false,
      false,
    ).rotation.y = -a;

    // Soft steady volumetric stadium cone angled inward
    addVolumetricShaft(group, i % 2 === 0 ? palette.volumetricShaftWarm : palette.volumetricShaftSilver, geos, {
      topRadius: 0.75,
      bottomRadius: 5.0,
      height: 24,
      x: Math.cos(a) * 3.6,
      y: 12.4,
      z: Math.sin(a) * 3.6,
      rotZ: Math.cos(a) * 0.28,
      rotX: -Math.sin(a) * 0.28,
    });

    colliders.push({ id: `gaming-pylon-${i}`, x: worldPos.x + px, z: worldPos.z + pz, radius: 1.5 });
  }

  // Central braided electric-indigo & smoked-violet helix spire
  const helixGroup = new THREE.Group();
  helixGroup.position.y = 1.2;
  for (let strand = 0; strand < 2; strand++) {
    const pts: THREE.Vector3[] = [];
    for (let i = 0; i <= 42; i++) {
      const t = i / 42;
      const a = t * Math.PI * 3.2 + strand * Math.PI;
      const r = 2.6 * (1.0 - 0.35 * Math.sin(t * Math.PI));
      pts.push(new THREE.Vector3(Math.cos(a) * r, 0.8 + t * 14.5, Math.sin(a) * r));
    }
    const curve = new THREE.CatmullRomCurve3(pts);
    const mat = strand === 0 ? palette.smokedIndigo : palette.smokedViolet;
    addMesh(helixGroup, track(geos, new THREE.TubeGeometry(curve, 64, 0.34, 12, false)), mat, 0, 0, 0, false, false);
  }
  animated.push({ obj: helixGroup, kind: 'spinY', speed: 0.068 });
  group.add(helixGroup);

  addMesh(group, track(geos, new THREE.SphereGeometry(0.92, 32, 24)), palette.indigoVioletGlow, 0, 9.2, 0, false, false);
}

/**
 * 09 — NYSOR: The Ascending Ziggurat Sanctum
 * Monumental 34m 5-tier stepped brutalist ziggurat temple with axial grand staircase,
 * ceremonial twin obelisks, and cool-silver Steward apex crown.
 */
function buildNysorInstallation(
  group: THREE.Group,
  palette: WorldPalette,
  geos: THREE.BufferGeometry[],
  _animated: AnimatedRef[],
  colliders: CircleCollider[],
  worldPos: THREE.Vector3,
) {
  const tiers = 5;
  for (let i = 0; i < tiers; i++) {
    const size = 9.6 - i * 1.45;
    const h = 4.6 - i * 0.35;
    const yBase = 0.6 + i * 4.25;
    addMesh(
      group,
      track(geos, new THREE.BoxGeometry(size, h, size)),
      i % 2 === 0 ? palette.basaltConcrete : palette.flutedGranite,
      0,
      yBase + h * 0.5,
      0,
      true,
      true,
    );
    // Warm-white architectural cove rim lighting wrapping every ziggurat tier
    const rim = addMesh(
      group,
      track(geos, new THREE.BoxGeometry(size + 0.3, 0.16, size + 0.3)),
      i === tiers - 1 ? palette.skylightPanel : palette.warmArchLight,
      0,
      yBase + h + 0.08,
      0,
      false,
      false,
    );
    rim.receiveShadow = false;

    // Electric-violet inner vertical accent slot on upper faces
    addMesh(
      group,
      track(geos, new THREE.BoxGeometry(0.18, h * 0.85, size + 0.12)),
      palette.electricVioletGlow,
      0,
      yBase + h * 0.5,
      0,
      false,
      false,
    );
  }

  // Grand ceremonial approach staircase facing Atrium
  addGrandStaircase(group, palette, geos, {
    width: 3.4,
    steps: 10,
    stepDepth: 0.48,
    stepHeight: 0.4,
    startRadius: 5.0,
    angle: -Math.PI * 0.72,
  });

  // Apex Steward sanctuary crown spire rising to ~34m
  addMesh(group, track(geos, new THREE.CylinderGeometry(0.12, 1.15, 9.5, 4)), palette.gunmetalSteel, 0, 26.2, 0);
  addMesh(group, track(geos, new THREE.SphereGeometry(0.75, 32, 24)), palette.silverGlow, 0, 31.6, 0, false, false);

  addVolumetricShaft(group, palette.volumetricShaftSilver, geos, {
    topRadius: 0.85,
    bottomRadius: 4.4,
    height: 18,
    y: 34,
  });

  colliders.push({ id: 'nysor-ziggurat', x: worldPos.x, z: worldPos.z, radius: 5.2 });
}

/**
 * 10 — SETTINGS: The Calibration Chamber
 * 18m precision brutalist acoustic dome with chamfered gunmetal fins, recessed
 * glazing slits, and brushed-titanium calibration gimbals.
 */
function buildSettingsInstallation(
  group: THREE.Group,
  palette: WorldPalette,
  geos: THREE.BufferGeometry[],
  animated: AnimatedRef[],
  colliders: CircleCollider[],
  worldPos: THREE.Vector3,
) {
  addMesh(group, track(geos, new THREE.CylinderGeometry(4.2, 4.8, 3.6, 16)), palette.basaltConcrete, 0, 2.4, 0);

  // 12 radial acoustic fin ribs with cool-silver cove strips arching around the precision dome
  const finGeo = makeButtressGeo(geos, 1.5, 0.4, 11.8, 0.36);
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    const fin = addMesh(group, finGeo, palette.gunmetalSteel, 0, 4.2, 0, true, true);
    fin.position.set(Math.cos(a) * 4.0, 4.2, Math.sin(a) * 4.0);
    fin.rotation.y = -a + Math.PI;
    if (i % 2 === 0) {
      addMesh(
        group,
        track(geos, new THREE.BoxGeometry(0.1, 8.6, 0.1)),
        palette.coolStripLight,
        Math.cos(a) * 3.7,
        9.4,
        Math.sin(a) * 3.7,
        false,
        false,
      ).rotation.y = -a;
    }
  }

  // Frosted smoked-silver calibration sphere enclosed by titanium gimbals
  addMesh(group, track(geos, new THREE.SphereGeometry(2.15, 36, 26)), palette.smokedSilver, 0, 8.2, 0, false, false);

  const m1 = addMesh(group, track(geos, new THREE.TorusGeometry(3.25, 0.068, 10, 64)), palette.brushedSilver, 0, 8.2, 0, false, false);
  m1.rotation.set(Math.PI * 0.35, 0.4, 0);
  animated.push({ obj: m1, kind: 'spinY', speed: 0.048 });

  const m2 = addMesh(group, track(geos, new THREE.TorusGeometry(3.75, 0.052, 10, 64)), palette.electricVioletGlow, 0, 8.2, 0, false, false);
  m2.rotation.set(-Math.PI * 0.42, 1.1, 0.2);
  animated.push({ obj: m2, kind: 'spinX', speed: 0.04 });

  // Upper precision crown ring with illuminated warm skylight halo
  const capRing = addMesh(
    group,
    track(geos, new THREE.TorusGeometry(2.8, 0.38, 10, 48)),
    palette.basaltConcrete,
    0,
    16.2,
    0,
    true,
    true,
  );
  capRing.rotation.x = Math.PI / 2;
  const capSkylight = addMesh(
    group,
    track(geos, new THREE.TorusGeometry(2.55, 0.14, 8, 48)),
    palette.skylightPanel,
    0,
    15.9,
    0,
    false,
    false,
  );
  capSkylight.rotation.x = Math.PI / 2;

  colliders.push({ id: 'settings-chamber', x: worldPos.x, z: worldPos.z, radius: 4.4 });
}

/**
 * MASSIVE RECEDING BRUTALIST MEGASTRUCTURE SKYLINE (r = 68m..168m)
 * Instanced tiered skyscrapers, monolithic slabs, and dark facade-louver towers
 * rising 34m–112m into the exponential horizon fog for unmistakable AAA scale.
 */
function buildMonumentalSkyline(
  root: THREE.Group,
  palette: WorldPalette,
  geos: THREE.BufferGeometry[],
) {
  const rng = makeRng(42071);

  const baseBox = track(geos, new THREE.BoxGeometry(1, 1, 1));
  const dummy = new THREE.Object3D();

  // Ring 1: Low architectural perimeter plinth curbing framing the Central Nexus arrival basin (r = 55..58m)
  // Sightlines stay wide open toward all 9 monumental masterplan districts across the 2.4 x 2.0 km world.
  const bastionCount = 40;
  const bastions = new THREE.InstancedMesh(baseBox, palette.basaltConcrete, bastionCount);
  bastions.receiveShadow = true;
  for (let i = 0; i < bastionCount; i++) {
    const a = (i / bastionCount) * Math.PI * 2;
    const r = 56 + (i % 2) * 1.4;
    const w = 3.8 + rng() * 2.4;
    const d = 1.1 + rng() * 0.6;
    const h = 0.65 + (Math.sin(a * 4) * 0.5 + 0.5) * 1.15 + rng() * 0.45;
    // Leave wide cardinal openings for the 30m boulevards linking outward districts
    const cardDist = Math.min(Math.abs(Math.sin(a * 2)), Math.abs(Math.cos(a * 2)));
    const scaleH = cardDist < 0.24 ? 0.12 : h;
    dummy.position.set(Math.cos(a) * r, scaleH * 0.5 - 0.05, Math.sin(a) * r);
    dummy.rotation.set(0, -a + Math.PI / 2, 0);
    dummy.scale.set(w, scaleH, d);
    dummy.updateMatrix();
    bastions.setMatrixAt(i, dummy.matrix);
  }
  bastions.instanceMatrix.needsUpdate = true;
  bastions.computeBoundingSphere();
  root.add(bastions);

  // Monumental perimeter datum ring grounding the central basin into the masterplan limestone plaza
  const outerRing = new THREE.Mesh(
    track(geos, new THREE.TorusGeometry(54.2, 0.16, 8, 128)),
    palette.gunmetalSteel,
  );
  outerRing.rotation.x = Math.PI / 2;
  outerRing.position.y = 0.09;
  root.add(outerRing);
}

/**
 * Elevated Stone-and-Gunmetal Viaduct Causeways linking every destination,
 * supported by instanced structural piers and crowned with subtle guide rails.
 */
function buildViaductCauseways(
  root: THREE.Group,
  palette: WorldPalette,
  geos: THREE.BufferGeometry[],
): CausewayEdgeRef[] {
  const edges = getUniqueWorldEdges();
  const edgeRefs: CausewayEdgeRef[] = [];

  const pierPositions: Array<{ x: number; y: number; z: number; rotY: number }> = [];
  const deckGeo = track(geos, new THREE.BoxGeometry(1.65, 0.24, 1));
  const pierGeo = track(geos, new THREE.CylinderGeometry(0.18, 0.28, 1, 8));

  for (const { from, to } of edges) {
    const pStart = new THREE.Vector3(from.position.x, 0, from.position.z);
    const pEnd = new THREE.Vector3(to.position.x, 0, to.position.z);
    const dir = pEnd.clone().sub(pStart);
    const fullDist = dir.length();
    const u = dir.normalize();

    // Trim cleanly at each plinth border so viaducts meet steps flush without clipping interiors
    const p0 = pStart.clone().addScaledVector(u, from.plinthRadius * 1.12);
    const p2 = pEnd.clone().addScaledVector(u, -to.plinthRadius * 1.12);
    const spanLen = p0.distanceTo(p2);
    if (spanLen < 1.5) continue;

    p0.y = 0.22;
    p2.y = 0.22;
    const mid = p0.clone().add(p2).multiplyScalar(0.5);
    const yaw = Math.atan2(u.x, u.z);

    // Solid low stone viaduct roadway deck with cool-silver guidance edge strips
    const deck = addMesh(root, deckGeo, palette.basaltConcrete, mid.x, 0.14, mid.z, false, true);
    deck.scale.set(1, 1, spanLen);
    deck.rotation.y = yaw;
    const stripGeo = track(geos, new THREE.BoxGeometry(0.06, 0.03, spanLen));
    const rightStripX = Math.cos(yaw) * 0.72;
    const rightStripZ = -Math.sin(yaw) * 0.72;
    for (const side of [-1, 1]) {
      const strip = addMesh(
        root,
        stripGeo,
        palette.coolStripLight,
        mid.x + rightStripX * side,
        0.275,
        mid.z + rightStripZ * side,
        false,
        false,
      );
      strip.rotation.y = yaw;
    }

    // Twin hairline architectural guide rails
    const curve = new THREE.QuadraticBezierCurve3(
      new THREE.Vector3(p0.x, 0.3, p0.z),
      new THREE.Vector3(mid.x, Math.min(0.62, 0.36 + fullDist * 0.008), mid.z),
      new THREE.Vector3(p2.x, 0.3, p2.z),
    );
    const rail = new THREE.Mesh(
      track(geos, new THREE.TubeGeometry(curve, 24, 0.042, 6, false)),
      palette.ribbonInactive,
    );
    root.add(rail);
    edgeRefs.push({ from: from.id, to: to.id, rail });

    // Instanced structural bollard piers along both flanks of the causeway
    const numSteps = Math.max(1, Math.floor(spanLen / 6.5));
    const rightX = Math.cos(yaw) * 0.78;
    const rightZ = -Math.sin(yaw) * 0.78;
    for (let s = 1; s < numSteps; s++) {
      const f = s / numSteps;
      const px = p0.x + (p2.x - p0.x) * f;
      const pz = p0.z + (p2.z - p0.z) * f;
      pierPositions.push({ x: px + rightX, y: 0.38, z: pz + rightZ, rotY: yaw });
      pierPositions.push({ x: px - rightX, y: 0.38, z: pz - rightZ, rotY: yaw });
    }
  }

  if (pierPositions.length > 0) {
    const piers = new THREE.InstancedMesh(pierGeo, palette.gunmetalSteel, pierPositions.length);
    const dummy = new THREE.Object3D();
    pierPositions.forEach((p, idx) => {
      dummy.position.set(p.x, p.y * 0.5, p.z);
      dummy.rotation.set(0, p.rotY, 0);
      dummy.scale.set(1, p.y, 1);
      dummy.updateMatrix();
      piers.setMatrixAt(idx, dummy.matrix);
    });
    piers.instanceMatrix.needsUpdate = true;
    piers.computeBoundingSphere();
    root.add(piers);
  }

  return edgeRefs;
}

/** Whisper-subtle high-altitude silver & violet reference motes providing parallax scale */
function buildAmbientOrbs(
  root: THREE.Group,
  palette: WorldPalette,
  geos: THREE.BufferGeometry[],
  animated: AnimatedRef[],
) {
  const specs: Array<[number, number, number, number, THREE.Material, number]> = [
    [-18, 19.2, -20, 0.16, palette.highlightVioletGlow, 0.2],
    [21, 22.0, -14, 0.14, palette.silverGlow, 1.4],
    [-28, 17.6, 15, 0.15, palette.neonVioletGlow, 2.7],
    [27, 18.6, 18, 0.13, palette.silverGlow, 4.1],
    [5, 24.5, 26, 0.16, palette.electricVioletGlow, 5.2],
    [-12, 20.2, 28, 0.14, palette.indigoVioletGlow, 0.9],
    [16, 16.8, -28, 0.15, palette.highlightVioletGlow, 3.3],
  ];
  const orbGeo = track(geos, new THREE.SphereGeometry(1, 12, 10));
  for (const [x, y, z, s, mat, phase] of specs) {
    const m = new THREE.Mesh(orbGeo, mat);
    m.position.set(x, y, z);
    m.scale.setScalar(s);
    root.add(m);
    animated.push({ obj: m, kind: 'bob', speed: 0.18, amp: 0.12, baseY: y, phase });
  }
}

/**
 * 11 — THE ACADEMY
 * Monumental 10-wing technical learning campus: Grand Entrance colonnade,
 * Language Atrium rotunda, Architecture Hall truss bay, Development Laboratories
 * glass cantilever, Knowledge Library stacks, Lecture Theatre amphitheater,
 * Assignment Chambers twin monoliths, Discussion Forum cloister, central 24m
 * illuminated AI Mentor oculus sanctum, and Achievement Gallery colonnade.
 */
function buildAcademyInstallation(
  group: THREE.Group,
  palette: WorldPalette,
  geos: THREE.BufferGeometry[],
  animated: AnimatedRef[],
  colliders: CircleCollider[],
  worldPos: THREE.Vector3,
) {
  // 09 — AI Mentor Chamber (central illuminated oculus sanctum at 0,0,0)
  addFlutedColumnRing(group, palette, geos, {
    count: 10,
    radius: 4.35,
    height: 11.4,
    columnRadius: 0.34,
    baseY: 0.6,
    skipAngle: Math.PI / 2,
    skipHalfArc: 0.42,
  });

  const oculusEntablature = addMesh(
    group,
    track(geos, new THREE.TorusGeometry(4.4, 0.56, 10, 48)),
    palette.basaltConcrete,
    0,
    12.4,
    0,
    true,
    true,
  );
  oculusEntablature.rotation.x = Math.PI / 2;

  const skylightRing = addMesh(
    group,
    track(geos, new THREE.TorusGeometry(3.55, 0.14, 8, 48)),
    palette.skylightPanel,
    0,
    12.95,
    0,
    false,
    false,
  );
  skylightRing.rotation.x = Math.PI / 2;

  const mentorDome = addMesh(
    group,
    track(geos, new THREE.SphereGeometry(3.6, 24, 14, 0, Math.PI * 2, 0, Math.PI * 0.46)),
    palette.archGlass,
    0,
    12.8,
    0,
    false,
    false,
  );
  mentorDome.renderOrder = 2;

  const outerMeridian = addMesh(
    group,
    track(geos, new THREE.TorusGeometry(2.45, 0.055, 10, 64)),
    palette.brushedSilver,
    0,
    6.4,
    0,
    false,
    false,
  );
  outerMeridian.rotation.x = 0.52;
  animated.push({ obj: outerMeridian, kind: 'spinY', speed: 0.11 });

  const innerMeridian = addMesh(
    group,
    track(geos, new THREE.TorusGeometry(1.72, 0.045, 10, 56)),
    palette.electricVioletGlow,
    0,
    6.4,
    0,
    false,
    false,
  );
  innerMeridian.rotation.z = 0.78;
  animated.push({ obj: innerMeridian, kind: 'spinX', speed: -0.09 });

  const mentorCore = addMesh(
    group,
    track(geos, new THREE.OctahedronGeometry(0.76, 1)),
    palette.warmArchLight,
    0,
    6.4,
    0,
    false,
    false,
  );
  animated.push({ obj: mentorCore, kind: 'bob', speed: 0.32, amp: 0.16, baseY: 6.4, phase: 0.4 });

  // Warm steady volumetric light shaft descending from central skylight oculus
  addVolumetricShaft(group, palette.volumetricShaftWarm, geos, {
    topRadius: 2.35,
    bottomRadius: 3.85,
    height: 12.2,
    y: 6.6,
  });

  // 01 — Grand Entrance (fluted colonnade & staircase facing South / z: +6.2)
  addGrandStaircase(group, palette, geos, {
    width: 4.8,
    steps: 5,
    stepDepth: 0.46,
    stepHeight: 0.12,
    startRadius: 5.8,
    angle: 0,
  });
  const portalPierGeo = track(geos, new THREE.BoxGeometry(0.72, 8.4, 0.72));
  for (const sx of [-2.4, 2.4]) {
    addMesh(group, portalPierGeo, palette.flutedGranite, sx, 4.4, 6.2, true, true);
    addMesh(
      group,
      track(geos, new THREE.BoxGeometry(0.14, 6.2, 0.14)),
      palette.warmArchLight,
      sx + (sx < 0 ? 0.38 : -0.38),
      3.9,
      6.2,
      false,
      false,
    );
  }
  addMesh(
    group,
    track(geos, new THREE.BoxGeometry(6.4, 0.92, 1.35)),
    palette.basaltConcrete,
    0,
    8.9,
    6.2,
    true,
    true,
  );
  addMesh(
    group,
    track(geos, new THREE.BoxGeometry(5.6, 0.14, 0.38)),
    palette.warmArchLight,
    0,
    8.42,
    6.2,
    false,
    false,
  );

  // 10 — Achievement Gallery (elevated horizon colonnade at z: +3.6)
  for (const gx of [-3.2, -1.6, 1.6, 3.2]) {
    addMesh(
      group,
      track(geos, new THREE.BoxGeometry(0.28, 3.4, 0.28)),
      palette.brushedSilver,
      gx,
      2.3,
      3.6,
      false,
      true,
    );
    addMesh(
      group,
      track(geos, new THREE.BoxGeometry(0.42, 0.08, 0.42)),
      palette.coolStripLight,
      gx,
      4.04,
      3.6,
      false,
      false,
    );
  }

  // 02 — Language Atrium (skylit circular rotunda at x: -5.4, z: +1.6)
  const langGroup = new THREE.Group();
  langGroup.position.set(-5.4, 0, 1.6);
  addMesh(
    langGroup,
    track(geos, new THREE.CylinderGeometry(2.15, 2.35, 0.42, 24)),
    palette.courtyardSlab,
    0,
    0.21,
    0,
    false,
    true,
  );
  addMesh(
    langGroup,
    track(geos, new THREE.CylinderGeometry(1.75, 1.75, 4.6, 20, 1, true)),
    palette.archGlass,
    0,
    2.72,
    0,
    false,
    false,
  );
  const langCap = addMesh(
    langGroup,
    track(geos, new THREE.TorusGeometry(1.85, 0.22, 8, 32)),
    palette.gunmetalSteel,
    0,
    5.15,
    0,
    true,
    true,
  );
  langCap.rotation.x = Math.PI / 2;
  const langLight = addMesh(
    langGroup,
    track(geos, new THREE.TorusGeometry(1.42, 0.07, 8, 32)),
    palette.coolStripLight,
    0,
    5.05,
    0,
    false,
    false,
  );
  langLight.rotation.x = Math.PI / 2;
  group.add(langGroup);

  // 03 — Architecture Hall (steel-truss hall with blueprint monoliths at x: +5.4, z: +1.6)
  const archGroup = new THREE.Group();
  archGroup.position.set(5.4, 0, 1.6);
  addMesh(
    archGroup,
    track(geos, new THREE.BoxGeometry(3.8, 0.42, 3.2)),
    palette.basaltConcrete,
    0,
    0.21,
    0,
    false,
    true,
  );
  for (const bx of [-1.25, 0, 1.25]) {
    addMesh(
      archGroup,
      track(geos, new THREE.BoxGeometry(0.45, 4.2 + (bx === 0 ? 1.1 : 0), 1.45)),
      palette.facadeLouver,
      bx,
      (4.2 + (bx === 0 ? 1.1 : 0)) * 0.5 + 0.4,
      0,
      true,
      true,
    );
  }
  addMesh(
    archGroup,
    track(geos, new THREE.BoxGeometry(4.2, 0.34, 3.5)),
    palette.gunmetalSteel,
    0,
    5.9,
    0,
    true,
    true,
  );
  addMesh(
    archGroup,
    track(geos, new THREE.BoxGeometry(3.4, 0.08, 0.2)),
    palette.warmArchLight,
    0,
    5.7,
    0.9,
    false,
    false,
  );
  group.add(archGroup);

  // 04 — Development Laboratories (cantilevered glass studio at x: -6.2, z: -3.8)
  const labGroup = new THREE.Group();
  labGroup.position.set(-6.2, 0, -3.8);
  addMesh(
    labGroup,
    track(geos, new THREE.BoxGeometry(2.8, 2.2, 2.6)),
    palette.basaltConcrete,
    0,
    1.1,
    0,
    true,
    true,
  );
  addMesh(
    labGroup,
    track(geos, new THREE.BoxGeometry(3.8, 1.9, 2.2)),
    palette.archGlass,
    0.5,
    3.1,
    0.2,
    false,
    false,
  );
  addMesh(
    labGroup,
    track(geos, new THREE.BoxGeometry(4.0, 0.24, 2.4)),
    palette.gunmetalSteel,
    0.5,
    4.18,
    0.2,
    true,
    true,
  );
  addMesh(
    labGroup,
    track(geos, new THREE.BoxGeometry(3.4, 0.08, 0.14)),
    palette.electricVioletGlow,
    0.5,
    2.18,
    1.28,
    false,
    false,
  );
  group.add(labGroup);

  // 05 — Knowledge Library (stepped stone-and-glass stacks at x: 0, z: -5.6)
  const libGroup = new THREE.Group();
  libGroup.position.set(0, 0, -5.6);
  for (let tier = 0; tier < 3; tier++) {
    const w = 4.6 - tier * 0.72;
    const h = 2.4;
    addMesh(
      libGroup,
      track(geos, new THREE.BoxGeometry(w, h, 2.2 - tier * 0.25)),
      tier % 2 === 0 ? palette.flutedGranite : palette.basaltConcrete,
      0,
      tier * 2.3 + h * 0.5,
      -tier * 0.2,
      true,
      true,
    );
    addMesh(
      libGroup,
      track(geos, new THREE.BoxGeometry(w - 0.25, 0.12, 0.12)),
      palette.warmArchLight,
      0,
      tier * 2.3 + h - 0.18,
      (2.2 - tier * 0.25) * 0.5 + 0.03 - tier * 0.2,
      false,
      false,
    );
  }
  group.add(libGroup);

  // 06 — Lecture Theatre (tiered amphitheater arc at x: +6.0, z: -3.8)
  const thGroup = new THREE.Group();
  thGroup.position.set(6.0, 0, -3.8);
  for (let step = 0; step < 3; step++) {
    const r = 1.15 + step * 0.62;
    const arc = addMesh(
      thGroup,
      track(geos, new THREE.TorusGeometry(r, 0.22, 8, 28, Math.PI)),
      palette.courtyardSlab,
      0,
      0.24 + step * 0.42,
      0,
      false,
      true,
    );
    arc.rotation.x = Math.PI / 2;
    arc.rotation.z = Math.PI;
  }
  addMesh(
    thGroup,
    track(geos, new THREE.BoxGeometry(3.2, 2.2, 0.24)),
    palette.gunmetalSteel,
    0,
    1.95,
    1.15,
    true,
    true,
  );
  addMesh(
    thGroup,
    track(geos, new THREE.BoxGeometry(2.75, 1.55, 0.06)),
    palette.skylightPanel,
    0,
    1.98,
    1.0,
    false,
    false,
  );
  group.add(thGroup);

  // 07 — Assignment Chambers (twin fluted monolith bays at x: -3.2, z: -7.0)
  for (const ax of [-3.95, -2.45]) {
    addMesh(
      group,
      track(geos, new THREE.BoxGeometry(0.95, 6.2, 1.25)),
      palette.flutedGranite,
      ax,
      3.1,
      -7.0,
      true,
      true,
    );
    addMesh(
      group,
      track(geos, new THREE.BoxGeometry(0.16, 4.8, 0.12)),
      palette.coolStripLight,
      ax,
      3.0,
      -6.34,
      false,
      false,
    );
  }

  // 08 — Discussion Forum (open cloister courtyard at x: +3.2, z: -7.0)
  const forumGroup = new THREE.Group();
  forumGroup.position.set(3.2, 0, -7.0);
  addMesh(
    forumGroup,
    track(geos, new THREE.CylinderGeometry(2.1, 2.3, 0.34, 24)),
    palette.courtyardSlab,
    0,
    0.17,
    0,
    false,
    true,
  );
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    addMesh(
      forumGroup,
      track(geos, new THREE.CylinderGeometry(0.16, 0.2, 3.2, 12)),
      palette.brushedSilver,
      Math.cos(a) * 1.75,
      1.9,
      Math.sin(a) * 1.75,
      false,
      true,
    );
  }
  const forumHalo = addMesh(
    forumGroup,
    track(geos, new THREE.TorusGeometry(1.75, 0.1, 8, 32)),
    palette.warmArchLight,
    0,
    3.58,
    0,
    false,
    false,
  );
  forumHalo.rotation.x = Math.PI / 2;
  group.add(forumGroup);

  // Subtle floor guidance strips connecting Grand Entrance to central Mentor sanctum
  addMesh(
    group,
    track(geos, new THREE.BoxGeometry(0.14, 0.04, 5.2)),
    palette.warmArchLight,
    0,
    0.62,
    3.1,
    false,
    false,
  );

  colliders.push({ id: 'academy-mentor-sanctum', x: worldPos.x, z: worldPos.z, radius: 4.5 });
}

export function buildDraftworkWorld(
  palette: WorldPalette,
  _particleCount: number,
): BuiltWorld {
  const root = new THREE.Group();
  const geometries: THREE.BufferGeometry[] = [];
  const animated: AnimatedRef[] = [];
  const interactables: THREE.Object3D[] = [];
  const colliders: CircleCollider[] = [];
  const districtGroups = {} as Record<WorldDistrictId, THREE.Group>;
  const beaconRings = {} as Record<WorldDistrictId, THREE.Mesh>;

  // Atmospheric Nocturne sky dome (encloses full 6,000 × 6,000 m megacity and outer horizon ridges)
  const skyDome = new THREE.Mesh(
    track(geometries, new THREE.SphereGeometry(4400, 40, 28)),
    palette.skyMaterial,
  );
  root.add(skyDome);

  // Central arrival basin inside the 54.2m datum ring, raised slightly to prevent z-fighting with Y=0 terrain
  const liquidFloor = new THREE.Mesh(
    track(geometries, new THREE.CircleGeometry(62, 72)),
    palette.liquidFloorMaterial,
  );
  liquidFloor.rotation.x = -Math.PI / 2;
  liquidFloor.position.y = 0.04;
  liquidFloor.receiveShadow = true;
  root.add(liquidFloor);

  // Monumental skyline, elevated viaduct causeways & distant scale motes
  buildMonumentalSkyline(root, palette, geometries);
  const causewayEdges = buildViaductCauseways(root, palette, geometries);
  buildAmbientOrbs(root, palette, geometries, animated);

  const builders: Record<WorldDistrictId, (g: THREE.Group, pos: THREE.Vector3) => void> = {
    home: (g, pos) => buildAtriumInstallation(g, palette, geometries, animated, colliders, pos),
    dashboard: (g, pos) => buildDashboardInstallation(g, palette, geometries, animated, colliders, pos),
    discover: (g, pos) => buildDiscoverInstallation(g, palette, geometries, animated, colliders, pos),
    projects: (g, pos) => buildProjectsInstallation(g, palette, geometries, animated, colliders, pos),
    community: (g, pos) => buildCommunityInstallation(g, palette, geometries, animated, colliders, pos),
    profile: (g, pos) => buildProfileInstallation(g, palette, geometries, animated, colliders, pos),
    wallet: (g, pos) => buildWalletInstallation(g, palette, geometries, animated, colliders, pos),
    gaming: (g, pos) => buildGamingInstallation(g, palette, geometries, animated, colliders, pos),
    nysor: (g, pos) => buildNysorInstallation(g, palette, geometries, animated, colliders, pos),
    settings: (g, pos) => buildSettingsInstallation(g, palette, geometries, animated, colliders, pos),
    academy: (g, pos) => buildAcademyInstallation(g, palette, geometries, animated, colliders, pos),
  };

  for (const d of WORLD_DISTRICTS) {
    const g = new THREE.Group();
    const pos = new THREE.Vector3(d.position.x, d.position.y, d.position.z);
    g.position.copy(pos);

    const halo = addSteppedPlinth(g, palette, geometries, d.plinthRadius, palette.poolRing, 3);
    beaconRings[d.id] = halo;

    builders[d.id](g, pos);

    const hitRadius = d.plinthRadius * 1.02;
    const hitHeight = Math.max(12.0, d.labelHeight + 4.0);
    const proxy = new THREE.Mesh(
      track(geometries, new THREE.CylinderGeometry(hitRadius, hitRadius, hitHeight, 14)),
      palette.hitProxy,
    );
    proxy.position.y = hitHeight * 0.5;
    proxy.layers.set(1);
    proxy.userData.entity = {
      kind: 'district',
      id: d.id,
      label: d.label,
      subtitle: d.purpose,
      route: d.route,
    } satisfies WorldEntityMeta;
    g.add(proxy);
    interactables.push(proxy);

    districtGroups[d.id] = g;
    root.add(g);
  }

  // Dynamic real-data sculptural node containers
  const dynamicProjectGroup = new THREE.Group();
  const dynamicCommunityGroup = new THREE.Group();
  const dynamicProjectSanctuaryGroup = new THREE.Group();
  const projectsDistrict = getDistrictById('projects');
  dynamicProjectSanctuaryGroup.position.set(
    projectsDistrict.position.x,
    projectsDistrict.position.y,
    projectsDistrict.position.z,
  );
  root.add(dynamicProjectGroup);
  root.add(dynamicCommunityGroup);
  root.add(dynamicProjectSanctuaryGroup);

  const projectGeos: THREE.BufferGeometry[] = [];
  const projectInteractables: THREE.Object3D[] = [];
  const projectRings = new Map<string, THREE.Mesh>();
  const projectCaps = new Map<string, THREE.Mesh>();
  const communityGeos: THREE.BufferGeometry[] = [];
  const communityInteractables: THREE.Object3D[] = [];
  const sanctuaryGeos: THREE.BufferGeometry[] = [];
  const sanctuaryInteractables: THREE.Object3D[] = [];
  const sanctuarySelectionRings = new Map<string, THREE.Mesh>();
  const sanctuaryZonePads = new Map<string, THREE.Mesh>();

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

  let highlightedProjectSlug: string | null = null;

  const highlightProjectNode = (slug: string | null) => {
    highlightedProjectSlug = slug;
    projectRings.forEach((ring, key) => {
      ring.material = slug && key === slug ? palette.electricVioletGlow : palette.poolRing;
    });
    projectCaps.forEach((cap, key) => {
      cap.material = slug && key === slug ? palette.silverGlow : palette.brushedSilver;
    });
  };

  const rebuildProjectNodes = (projects: WorldProjectNodeInput[]) => {
    clearDynamic(dynamicProjectGroup, projectGeos, projectInteractables);
    projectRings.clear();
    projectCaps.clear();
    const layout = computeProjectNodePositions(projects);

    const plinthGeo = track(projectGeos, new THREE.BoxGeometry(1.18, 0.42, 1.18));
    const coreGeo = track(projectGeos, new THREE.BoxGeometry(0.76, 1.0, 0.76));
    const ribGeo = track(projectGeos, new THREE.BoxGeometry(0.84, 1.0, 0.14));
    const capGeo = track(projectGeos, new THREE.BoxGeometry(0.92, 0.12, 0.92));
    const ringGeo = track(projectGeos, new THREE.TorusGeometry(0.78, 0.028, 8, 32));

    layout.forEach((node, idx) => {
      const g = new THREE.Group();
      g.position.set(node.position.x, node.position.y, node.position.z);

      // Grounded basalt monolith plinth seated squarely on courtyard terrace
      const plinth = new THREE.Mesh(plinthGeo, palette.basaltConcrete);
      plinth.position.y = 0.21;
      plinth.receiveShadow = true;
      g.add(plinth);

      // Architectural stepped monolith tower scaled by real maturity & open tasks
      const mat =
        idx % 3 === 0
          ? palette.facadeLouver
          : idx % 3 === 1
            ? palette.flutedGranite
            : palette.basaltConcrete;
      const shaftH = Math.max(1.8, node.height * 2.15);
      const shaft = new THREE.Mesh(coreGeo, mat);
      shaft.scale.set(1, shaftH, 1);
      shaft.position.y = 0.42 + shaftH * 0.5;
      shaft.castShadow = true;
      shaft.receiveShadow = true;
      g.add(shaft);

      const rib = new THREE.Mesh(ribGeo, palette.gunmetalSteel);
      rib.scale.set(1, shaftH * 0.96, 1);
      rib.position.y = 0.42 + shaftH * 0.5;
      g.add(rib);

      const cap = new THREE.Mesh(capGeo, palette.brushedSilver);
      cap.position.y = 0.48 + shaftH;
      g.add(cap);
      projectCaps.set(node.slug, cap);

      const ring = new THREE.Mesh(ringGeo, palette.poolRing);
      ring.rotation.x = Math.PI / 2;
      ring.position.y = 0.06;
      g.add(ring);
      projectRings.set(node.slug, ring);

      const proxy = new THREE.Mesh(
        track(projectGeos, new THREE.CylinderGeometry(0.82, 0.82, shaftH + 0.8, 10)),
        palette.hitProxy,
      );
      proxy.position.y = (shaftH + 0.6) * 0.5;
      proxy.layers.set(1);
      proxy.userData.entity = {
        kind: 'project',
        id: node.slug,
        label: node.name,
        subtitle: 'Enter project spatial workspace',
        route: `/projects/${encodeURIComponent(node.slug)}`,
      } satisfies WorldEntityMeta;
      g.add(proxy);

      interactables.push(proxy);
      projectInteractables.push(proxy);
      dynamicProjectGroup.add(g);
    });

    if (highlightedProjectSlug) {
      highlightProjectNode(highlightedProjectSlug);
    }
  };

  const makeSanctuaryKey = (entityType: SanctuaryEntityType, entityId: string | null) =>
    `${entityType}:${entityId ?? 'none'}`;

  const highlightSanctuarySelection = (selection: SanctuarySelection | null) => {
    const activeKey = selection?.entityId ? makeSanctuaryKey(selection.entityType, selection.entityId) : null;
    sanctuarySelectionRings.forEach((ring, key) => {
      ring.material = activeKey && key === activeKey ? palette.electricVioletGlow : palette.poolRing;
      ring.scale.setScalar(activeKey && key === activeKey ? 1.18 : 1.0);
    });
    sanctuaryZonePads.forEach((pad, zone) => {
      pad.material =
        selection && selection.zone === zone && zone !== 'core'
          ? palette.nightVioletMatte
          : palette.basaltConcrete;
    });
  };

  const rebuildActiveProjectSanctuary = (telemetry: ActiveProjectTelemetry | null) => {
    if (!telemetry) {
      if (sanctuaryInteractables.length === 0) {
        clearDynamic(dynamicProjectSanctuaryGroup, sanctuaryGeos, sanctuaryInteractables);
        const pd = districtGroups.projects;
        if (pd) pd.visible = true;
      }
      return;
    }
    if (sanctuaryInteractables.length > 0) return;
    clearDynamic(dynamicProjectSanctuaryGroup, sanctuaryGeos, sanctuaryInteractables);
    const spec = computeProjectArchitectureSpec(telemetry);
    for (let t = 0; t < spec.maturityTiers; t++) {
      const outerR = 3.6 - t * 0.62;
      const tierMesh = new THREE.Mesh(
        track(sanctuaryGeos, new THREE.CylinderGeometry(outerR * 0.96, outerR, 0.16, 32)),
        t === spec.maturityTiers - 1 ? palette.courtyardSlab : palette.basaltConcrete,
      );
      tierMesh.position.y = 0.08 + t * 0.16;
      tierMesh.receiveShadow = true;
      dynamicProjectSanctuaryGroup.add(tierMesh);
    }
  };

  /**
   * Full interactive Project Sanctuary built strictly from real project entities.
   * East wing (`local x: +4..+18`) remains completely open for the 4-region Spatial Task Court.
   */
  const rebuildInteractiveProjectSanctuary = (
    data: SanctuarySceneData | null,
    selection: SanctuarySelection | null,
    taskPositions?: Record<string, { x: number; y: number; z: number }>,
  ) => {
    clearDynamic(dynamicProjectSanctuaryGroup, sanctuaryGeos, sanctuaryInteractables);
    sanctuarySelectionRings.clear();
    sanctuaryZonePads.clear();

    const projectsShell = districtGroups.projects;
    if (!data) {
      if (projectsShell) projectsShell.visible = true;
      return;
    }
    if (projectsShell) projectsShell.visible = false;

    const layout = computeProjectSanctuaryLayout(data);
    const projectRoute = `/projects/${encodeURIComponent(data.slug)}`;

    // Architectural perimeter backdrop piers positioned safely West/North (never blocking Task Court)
    const backdropPiers: Array<[number, number, number]> = [
      [-9.6, -5.5, 19.0],
      [-9.6, 5.5, 19.0],
      [-4.2, -9.2, 16.0],
      [2.2, -9.2, 16.0],
    ];
    for (const [bx, bz, bh] of backdropPiers) {
      addMesh(
        dynamicProjectSanctuaryGroup,
        track(sanctuaryGeos, new THREE.BoxGeometry(1.4, bh, 1.4)),
        palette.basaltConcrete,
        bx,
        bh * 0.5,
        bz,
        true,
        true,
      );
      addMesh(
        dynamicProjectSanctuaryGroup,
        track(sanctuaryGeos, new THREE.BoxGeometry(1.65, 0.35, 1.65)),
        palette.gunmetalSteel,
        bx,
        bh + 0.15,
        bz,
        false,
        true,
      );
    }

    // Continuous sanctuary floor datum rings & cardinal axis causeways
    const outerCompass = new THREE.Mesh(
      track(sanctuaryGeos, new THREE.TorusGeometry(5.55, 0.028, 8, 96)),
      palette.poolRing,
    );
    outerCompass.rotation.x = Math.PI / 2;
    outerCompass.position.y = 0.03;
    dynamicProjectSanctuaryGroup.add(outerCompass);

    const innerCompass = new THREE.Mesh(
      track(sanctuaryGeos, new THREE.TorusGeometry(2.85, 0.02, 8, 72)),
      palette.brushedSilver,
    );
    innerCompass.rotation.x = Math.PI / 2;
    innerCompass.position.y = 0.035;
    dynamicProjectSanctuaryGroup.add(innerCompass);

    const railGeo = track(sanctuaryGeos, new THREE.BoxGeometry(0.12, 0.035, 2.7));
    const cardinals: Array<[number, number, number]> = [
      [0, -4.1, 0],
      [0, 4.1, 0],
      [4.1, 0, Math.PI / 2],
      [-4.1, 0, Math.PI / 2],
    ];
    for (const [rx, rz, rot] of cardinals) {
      const rMesh = new THREE.Mesh(railGeo, palette.gunmetalSteel);
      rMesh.position.set(rx, 0.025, rz);
      rMesh.rotation.y = rot;
      dynamicProjectSanctuaryGroup.add(rMesh);
    }

    // 1. CENTRAL PROJECT CORE
    for (let t = 0; t < layout.maturityTiers; t++) {
      const outerR = 2.65 - t * 0.44;
      const tierMesh = new THREE.Mesh(
        track(sanctuaryGeos, new THREE.CylinderGeometry(outerR * 0.96, outerR, 0.16, 32)),
        t === layout.maturityTiers - 1 ? palette.courtyardSlab : palette.basaltConcrete,
      );
      tierMesh.position.y = 0.08 + t * 0.16;
      tierMesh.receiveShadow = true;
      dynamicProjectSanctuaryGroup.add(tierMesh);
    }

    const coreBaseY = layout.maturityTiers * 0.16;
    const spireH = layout.progressSpireHeight * 1.15;
    const spireMesh = new THREE.Mesh(
      track(sanctuaryGeos, new THREE.CylinderGeometry(0.32, 0.56, spireH, 16)),
      layout.tasksTotal > 0 && layout.completionRatio >= 0.75
        ? palette.smokedViolet
        : layout.tasksTotal > 0
          ? palette.smokedIndigo
          : palette.flutedGranite,
    );
    spireMesh.position.y = coreBaseY + spireH * 0.5;
    dynamicProjectSanctuaryGroup.add(spireMesh);

    const collarMesh = new THREE.Mesh(
      track(sanctuaryGeos, new THREE.TorusGeometry(0.92, 0.042, 12, 48)),
      layout.completionRatio > 0 ? palette.electricVioletGlow : palette.brushedSilver,
    );
    collarMesh.rotation.x = Math.PI / 2;
    collarMesh.position.y = coreBaseY + spireH * (0.28 + layout.completionRatio * 0.62);
    dynamicProjectSanctuaryGroup.add(collarMesh);

    const finial = new THREE.Mesh(
      track(sanctuaryGeos, new THREE.OctahedronGeometry(0.28, 0)),
      palette.silverGlow,
    );
    finial.position.y = coreBaseY + spireH + 0.36;
    dynamicProjectSanctuaryGroup.add(finial);

    const coreProxy = new THREE.Mesh(
      track(sanctuaryGeos, new THREE.CylinderGeometry(1.45, 1.85, spireH + 1.0, 12)),
      palette.hitProxy,
    );
    coreProxy.position.y = (spireH + 0.8) * 0.5;
    coreProxy.layers.set(1);
    coreProxy.userData.entity = {
      kind: 'sanctuary',
      id: 'core',
      label: data.name,
      subtitle: `${data.maturityLevel} · ${layout.tasksCompleted}/${layout.tasksTotal} tasks · ${data.members.length} members`,
      route: projectRoute,
      zone: 'core',
      entityType: 'none',
    } satisfies WorldEntityMeta;
    dynamicProjectSanctuaryGroup.add(coreProxy);
    interactables.push(coreProxy);
    sanctuaryInteractables.push(coreProxy);

    const addSectorPad = (
      zone: Exclude<SanctuaryZoneId, 'core' | 'discussions' | 'github' | 'activity' | 'settings'>,
      label: string,
      subtitle: string,
      x: number,
      z: number,
      w: number,
      d: number,
      rotY: number,
    ) => {
      const pad = new THREE.Mesh(
        track(sanctuaryGeos, new THREE.BoxGeometry(w, 0.1, d)),
        palette.basaltConcrete,
      );
      pad.position.set(x, 0.05, z);
      pad.rotation.y = rotY;
      pad.receiveShadow = true;
      dynamicProjectSanctuaryGroup.add(pad);
      sanctuaryZonePads.set(zone, pad);

      const trim = new THREE.Mesh(
        track(sanctuaryGeos, new THREE.BoxGeometry(w + 0.08, 0.018, d + 0.08)),
        palette.gunmetalSteel,
      );
      trim.position.set(x, 0.015, z);
      trim.rotation.y = rotY;
      dynamicProjectSanctuaryGroup.add(trim);

      const padProxy = new THREE.Mesh(
        track(sanctuaryGeos, new THREE.BoxGeometry(w, 0.45, d)),
        palette.hitProxy,
      );
      padProxy.position.set(x, 0.22, z);
      padProxy.rotation.y = rotY;
      padProxy.layers.set(1);
      padProxy.userData.entity = {
        kind: 'sanctuary',
        id: zone,
        label,
        subtitle,
        route: `${projectRoute}?tab=${zone}`,
        zone,
        entityType: 'none',
      } satisfies WorldEntityMeta;
      dynamicProjectSanctuaryGroup.add(padProxy);
      interactables.push(padProxy);
      sanctuaryInteractables.push(padProxy);
    };

    addSectorPad('roadmap', 'Roadmap', `${layout.milestoneNodes.length} milestones`, 0, -5.8, 5.6, 2.2, 0);
    addSectorPad('knowledge', 'Knowledge', `${layout.documentNodes.length} documents`, -5.55, 0, 2.4, 5.2, 0);
    addSectorPad('team', 'Team', `${layout.memberNodes.length} active members`, 0, 5.35, 5.4, 2.1, 0);

    // 3. ROADMAP SECTOR
    if (layout.milestoneNodes.length > 1) {
      const curvePts = layout.milestoneNodes.map((m) => new THREE.Vector3(m.position.x, 0.16, m.position.z));
      const railCurve = new THREE.CatmullRomCurve3(curvePts);
      dynamicProjectSanctuaryGroup.add(
        new THREE.Mesh(
          track(sanctuaryGeos, new THREE.TubeGeometry(railCurve, 40, 0.036, 8, false)),
          palette.brushedSilver,
        ),
      );
    }

    const msRingGeo = track(sanctuaryGeos, new THREE.TorusGeometry(0.96, 0.028, 8, 32));
    for (const mn of layout.milestoneNodes) {
      const mg = new THREE.Group();
      mg.position.set(mn.position.x, 0.08, mn.position.z);
      mg.rotation.y = mn.rotationY;

      const archMat =
        mn.status === 'completed'
          ? palette.silverGlow
          : mn.status === 'in_progress'
            ? palette.electricVioletGlow
            : palette.brushedSilver;

      const pierGeo = track(sanctuaryGeos, new THREE.BoxGeometry(0.22, mn.archHeight * 0.72, 0.28));
      const leftPier = new THREE.Mesh(pierGeo, palette.flutedGranite);
      leftPier.position.set(-0.72, mn.archHeight * 0.36, 0);
      mg.add(leftPier);
      const rightPier = new THREE.Mesh(pierGeo, palette.flutedGranite);
      rightPier.position.set(0.72, mn.archHeight * 0.36, 0);
      mg.add(rightPier);

      const archSpan = new THREE.Mesh(
        track(sanctuaryGeos, new THREE.TorusGeometry(0.72, 0.09, 12, 28, Math.PI)),
        archMat,
      );
      archSpan.position.set(0, mn.archHeight * 0.72, 0);
      mg.add(archSpan);

      const selRing = new THREE.Mesh(msRingGeo, palette.poolRing);
      selRing.rotation.x = Math.PI / 2;
      selRing.position.y = 0.02;
      mg.add(selRing);
      sanctuarySelectionRings.set(makeSanctuaryKey('milestone', mn.id), selRing);

      const proxy = new THREE.Mesh(
        track(sanctuaryGeos, new THREE.BoxGeometry(1.85, mn.archHeight + 0.5, 0.9)),
        palette.hitProxy,
      );
      proxy.position.y = (mn.archHeight + 0.4) * 0.5;
      proxy.layers.set(1);
      proxy.userData.entity = {
        kind: 'sanctuary',
        id: mn.id,
        label: mn.title,
        subtitle: `Milestone · ${mn.status.replace('_', ' ')}${mn.dueDate ? ` · Due ${mn.dueDate}` : ''}`,
        route: `${projectRoute}?tab=roadmap`,
        zone: 'roadmap',
        entityType: 'milestone',
      } satisfies WorldEntityMeta;
      mg.add(proxy);
      interactables.push(proxy);
      sanctuaryInteractables.push(proxy);
      dynamicProjectSanctuaryGroup.add(mg);
    }

    for (const link of layout.milestoneTaskLinks) {
      const targetPos = taskPositions?.[link.taskId] ?? link.to;
      const start = new THREE.Vector3(link.from.x, link.from.y, link.from.z);
      const end = new THREE.Vector3(targetPos.x, targetPos.y + 0.45, targetPos.z);
      const mid = start.clone().add(end).multiplyScalar(0.5);
      mid.y += 1.45;
      const curve = new THREE.QuadraticBezierCurve3(start, mid, end);
      const isSelectedLink =
        (selection?.entityType === 'task' && selection.entityId === link.taskId) ||
        (selection?.entityType === 'milestone' && selection.entityId === link.milestoneId);
      dynamicProjectSanctuaryGroup.add(
        new THREE.Mesh(
          track(sanctuaryGeos, new THREE.TubeGeometry(curve, 24, isSelectedLink ? 0.022 : 0.012, 6, false)),
          isSelectedLink ? palette.ribbonActive : palette.ribbonInactive,
        ),
      );
    }

    // 4. KNOWLEDGE SECTOR
    const folioRingGeo = track(sanctuaryGeos, new THREE.TorusGeometry(0.62, 0.022, 8, 28));
    for (const dn of layout.documentNodes) {
      const dg = new THREE.Group();
      dg.position.set(dn.position.x, 0.08, dn.position.z);
      dg.rotation.y = dn.rotationY;

      const folio = new THREE.Mesh(
        track(sanctuaryGeos, new THREE.BoxGeometry(0.92, dn.height, 0.18)),
        palette.basaltConcrete,
      );
      folio.position.y = dn.height * 0.5;
      dg.add(folio);

      const facet = new THREE.Mesh(
        track(sanctuaryGeos, new THREE.BoxGeometry(0.84, dn.height - 0.16, 0.03)),
        palette.gunmetalSteel,
      );
      facet.position.set(0, dn.height * 0.5, 0.1);
      dg.add(facet);

      const spine = new THREE.Mesh(
        track(sanctuaryGeos, new THREE.BoxGeometry(0.06, dn.height + 0.04, 0.22)),
        palette.electricVioletGlow,
      );
      spine.position.set(-0.44, dn.height * 0.5, 0);
      dg.add(spine);

      const selRing = new THREE.Mesh(folioRingGeo, palette.poolRing);
      selRing.rotation.x = Math.PI / 2;
      selRing.position.y = 0.02;
      dg.add(selRing);
      sanctuarySelectionRings.set(makeSanctuaryKey('document', dn.id), selRing);

      const proxy = new THREE.Mesh(
        track(sanctuaryGeos, new THREE.BoxGeometry(1.15, dn.height + 0.3, 0.65)),
        palette.hitProxy,
      );
      proxy.position.y = (dn.height + 0.2) * 0.5;
      proxy.layers.set(1);
      proxy.userData.entity = {
        kind: 'sanctuary',
        id: dn.id,
        label: dn.title,
        subtitle: `Document · ${dn.section}`,
        route: `${projectRoute}?tab=knowledge`,
        zone: 'knowledge',
        entityType: 'document',
      } satisfies WorldEntityMeta;
      dg.add(proxy);
      interactables.push(proxy);
      sanctuaryInteractables.push(proxy);
      dynamicProjectSanctuaryGroup.add(dg);
    }

    if (layout.repoAnchor) {
      const rg = new THREE.Group();
      rg.position.set(layout.repoAnchor.x, 0.08, layout.repoAnchor.z);
      const repoSlab = new THREE.Mesh(
        track(sanctuaryGeos, new THREE.BoxGeometry(0.8, 1.45, 0.8)),
        palette.gunmetalSteel,
      );
      repoSlab.position.y = 0.725;
      rg.add(repoSlab);
      const repoCap = new THREE.Mesh(
        track(sanctuaryGeos, new THREE.BoxGeometry(0.86, 0.09, 0.86)),
        palette.electricVioletGlow,
      );
      repoCap.position.y = 1.48;
      rg.add(repoCap);
      const rProxy = new THREE.Mesh(
        track(sanctuaryGeos, new THREE.BoxGeometry(1.05, 1.75, 1.05)),
        palette.hitProxy,
      );
      rProxy.position.y = 0.85;
      rProxy.layers.set(1);
      rProxy.userData.entity = {
        kind: 'sanctuary',
        id: 'github',
        label: 'GitHub Repository',
        subtitle: 'Inspect linked repository & sync status',
        route: `${projectRoute}?tab=github`,
        zone: 'github',
        entityType: 'none',
      } satisfies WorldEntityMeta;
      rg.add(rProxy);
      interactables.push(rProxy);
      sanctuaryInteractables.push(rProxy);
      dynamicProjectSanctuaryGroup.add(rg);
    }

    // 5. TEAM SECTOR
    const memRingGeo = track(sanctuaryGeos, new THREE.TorusGeometry(0.46, 0.02, 8, 24));
    for (const mem of layout.memberNodes) {
      const mg = new THREE.Group();
      mg.position.set(mem.position.x, 0.08, mem.position.z);

      const pylon = new THREE.Mesh(
        track(sanctuaryGeos, new THREE.CylinderGeometry(0.11, 0.18, mem.height, 8)),
        palette.flutedGranite,
      );
      pylon.position.y = mem.height * 0.5;
      mg.add(pylon);

      const roleCollar = new THREE.Mesh(
        track(sanctuaryGeos, new THREE.TorusGeometry(0.17, 0.026, 8, 24)),
        mem.roleRank === 3
          ? palette.electricVioletGlow
          : mem.roleRank === 2
            ? palette.silverGlow
            : palette.brushedSilver,
      );
      roleCollar.rotation.x = Math.PI / 2;
      roleCollar.position.y = mem.height * 0.78;
      mg.add(roleCollar);

      const crown = new THREE.Mesh(
        track(sanctuaryGeos, new THREE.SphereGeometry(mem.roleRank === 3 ? 0.12 : 0.09, 14, 12)),
        mem.roleRank === 3 ? palette.highlightVioletGlow : palette.silverGlow,
      );
      crown.position.y = mem.height + 0.12;
      mg.add(crown);

      const selRing = new THREE.Mesh(memRingGeo, palette.poolRing);
      selRing.rotation.x = Math.PI / 2;
      selRing.position.y = 0.02;
      mg.add(selRing);
      sanctuarySelectionRings.set(makeSanctuaryKey('member', mem.id), selRing);

      const proxy = new THREE.Mesh(
        track(sanctuaryGeos, new THREE.CylinderGeometry(0.48, 0.48, mem.height + 0.4, 8)),
        palette.hitProxy,
      );
      proxy.position.y = (mem.height + 0.3) * 0.5;
      proxy.layers.set(1);
      proxy.userData.entity = {
        kind: 'sanctuary',
        id: mem.id,
        label: mem.displayName,
        subtitle: `Team · ${mem.role}`,
        route: `${projectRoute}?tab=team`,
        zone: 'team',
        entityType: 'member',
      } satisfies WorldEntityMeta;
      mg.add(proxy);
      interactables.push(proxy);
      sanctuaryInteractables.push(proxy);
      dynamicProjectSanctuaryGroup.add(mg);
    }

    if (selection) {
      highlightSanctuarySelection(selection);
    }
  };

  const rebuildCommunityNodes = (nodes: WorldCommunityNodeInput[]) => {
    clearDynamic(dynamicCommunityGroup, communityGeos, communityInteractables);
    const layout = computeCommunityNodePositions(nodes);
    const centerDistrict: WorldDistrict = WORLD_DISTRICTS.find((d) => d.id === 'community')!;
    const plinthGeo = track(communityGeos, new THREE.CylinderGeometry(0.24, 0.32, 0.65, 8));
    const orbGeo = track(communityGeos, new THREE.SphereGeometry(0.22, 18, 14));

    for (const node of layout) {
      const g = new THREE.Group();
      g.position.set(node.position.x, 0, node.position.z);
      const h = 1.65 + (node.position.y - 1.1) * 0.85;

      const plinth = new THREE.Mesh(plinthGeo, palette.flutedGranite);
      plinth.position.y = 0.325;
      g.add(plinth);

      const orb = new THREE.Mesh(orbGeo, palette.highlightVioletGlow);
      orb.position.y = h;
      g.add(orb);

      const p0 = new THREE.Vector3(0, h, 0);
      const p2 = new THREE.Vector3(
        centerDistrict.position.x - node.position.x,
        4.6,
        centerDistrict.position.z - node.position.z,
      );
      const mid = p0.clone().add(p2).multiplyScalar(0.5);
      mid.y += 0.65;
      const curve = new THREE.QuadraticBezierCurve3(p0, mid, p2);
      g.add(
        new THREE.Mesh(
          track(communityGeos, new THREE.TubeGeometry(curve, 16, 0.018, 5, false)),
          palette.ribbonInactive,
        ),
      );

      if (node.username) {
        const proxy = new THREE.Mesh(
          track(communityGeos, new THREE.SphereGeometry(0.68, 8, 8)),
          palette.hitProxy,
        );
        proxy.position.y = h;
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
    dynamicProjectSanctuaryGroup,
    animated,
    beaconRings,
    causewayEdges,
    colliders,
    geometries,
    rebuildProjectNodes,
    highlightProjectNode,
    rebuildActiveProjectSanctuary,
    rebuildInteractiveProjectSanctuary,
    highlightSanctuarySelection,
    rebuildCommunityNodes,
    registerInteractable: (obj: THREE.Object3D) => {
      if (!interactables.includes(obj)) interactables.push(obj);
    },
    unregisterInteractable: (obj: THREE.Object3D) => {
      const idx = interactables.indexOf(obj);
      if (idx !== -1) interactables.splice(idx, 1);
    },
  };
}

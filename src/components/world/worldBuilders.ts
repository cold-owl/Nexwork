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
  dynamicProjectSanctuaryGroup: THREE.Group;
  animated: AnimatedRef[];
  beaconRings: Record<WorldDistrictId, THREE.Mesh>;
  causewayEdges: CausewayEdgeRef[];
  geometries: THREE.BufferGeometry[];
  rebuildProjectNodes: (projects: WorldProjectNodeInput[]) => void;
  highlightProjectNode: (slug: string | null) => void;
  rebuildActiveProjectSanctuary: (telemetry: ActiveProjectTelemetry | null) => void;
  rebuildCommunityNodes: (nodes: WorldCommunityNodeInput[]) => void;
}

function track<T extends THREE.BufferGeometry>(list: THREE.BufferGeometry[], g: T): T {
  list.push(g);
  return g;
}

/** Grounded obsidian sanctuary dais with recessed ultraviolet halo rim */
function addSanctuaryPool(
  group: THREE.Group,
  palette: WorldPalette,
  geos: THREE.BufferGeometry[],
  radius: number,
  ringMat: THREE.Material,
): THREE.Mesh {
  const profile = [
    new THREE.Vector2(0, 0.02),
    new THREE.Vector2(radius * 0.72, 0.025),
    new THREE.Vector2(radius * 0.88, 0.11),
    new THREE.Vector2(radius * 0.96, 0.085),
    new THREE.Vector2(radius * 1.1, 0.0),
  ];
  const base = new THREE.Mesh(track(geos, new THREE.LatheGeometry(profile, 64)), palette.poolDisc);
  base.receiveShadow = true;
  group.add(base);

  // Inner subtle architectural hairline groove
  const innerLine = new THREE.Mesh(
    track(geos, new THREE.TorusGeometry(radius * 0.62, 0.014, 8, 64)),
    palette.brushedSilver,
  );
  innerLine.rotation.x = Math.PI / 2;
  innerLine.position.y = 0.032;
  group.add(innerLine);

  // Outer luminous electric-violet halo activated on focus or proximity
  const halo = new THREE.Mesh(
    track(geos, new THREE.TorusGeometry(radius * 0.9, 0.028, 12, 72)),
    ringMat,
  );
  halo.rotation.x = Math.PI / 2;
  halo.position.y = 0.115;
  group.add(halo);

  return halo;
}

function addSculpture(
  parent: THREE.Object3D,
  geo: THREE.BufferGeometry,
  mat: THREE.Material,
  x = 0,
  y = 0,
  z = 0,
  castShadow = true,
): THREE.Mesh {
  const m = new THREE.Mesh(geo, mat);
  m.position.set(x, y, z);
  m.castShadow = castShadow;
  m.receiveShadow = true;
  parent.add(m);
  return m;
}

/**
 * 01 — ATRIUM (Home): The Obsidian Aperture
 * Monumental smoked-glass twisted aperture framed by dark obsidian crescents,
 * brushed silver meridian rings, and a focused electric-violet core orb.
 */
function buildAtriumInstallation(
  group: THREE.Group,
  palette: WorldPalette,
  geos: THREE.BufferGeometry[],
  animated: AnimatedRef[],
) {
  // Grounded obsidian crescent cradles anchoring the monument to the dais
  const crescentGeo = track(geos, new THREE.TorusGeometry(3.45, 0.22, 18, 64, Math.PI * 0.72));
  const c1 = addSculpture(group, crescentGeo, palette.obsidianMatte, 0, 1.48, 0, true);
  c1.rotation.set(Math.PI * 0.42, 0.35, 0.22);
  const c2 = addSculpture(group, crescentGeo, palette.nightVioletMatte, 0, 1.98, 0, true);
  c2.rotation.set(-Math.PI * 0.38, -2.5, 0.4);

  // Centerpiece floating smoked-glass trefoil aperture with sharp electric-violet Fresnel edge
  const knotGeo = track(geos, new THREE.TorusKnotGeometry(2.18, 0.42, 168, 30, 2, 3));
  const knot = addSculpture(group, knotGeo, palette.smokedViolet, 0, 4.5, 0, false);
  animated.push({ obj: knot, kind: 'spinY', speed: 0.08 });
  animated.push({ obj: knot, kind: 'bob', speed: 0.52, amp: 0.14, baseY: 4.5, phase: 0 });

  // Precision brushed-silver inner meridian
  const meridian = addSculpture(
    group,
    track(geos, new THREE.TorusGeometry(3.48, 0.032, 10, 96)),
    palette.brushedSilver,
    0, 4.5, 0, false,
  );
  meridian.rotation.set(Math.PI * 0.28, 0.55, 0.25);
  animated.push({ obj: meridian, kind: 'spinZ', speed: 0.048 });

  // Razor-thin electric violet outer orbital ring
  const outerHalo = addSculpture(
    group,
    track(geos, new THREE.TorusGeometry(4.12, 0.024, 10, 96)),
    palette.electricVioletGlow,
    0, 4.5, 0, false,
  );
  outerHalo.rotation.set(-Math.PI * 0.34, 0.85, -0.18);
  animated.push({ obj: outerHalo, kind: 'spinY', speed: -0.038 });

  // Luminous cool-silver heart suspended within the smoked glass knot
  const core = addSculpture(
    group,
    track(geos, new THREE.SphereGeometry(0.66, 40, 28)),
    palette.silverGlow,
    0, 4.5, 0, false,
  );
  animated.push({ obj: core, kind: 'bob', speed: 0.62, amp: 0.1, baseY: 4.5, phase: 1.2 });

  // Three poised satellite pearls — minimal, restrained ultraviolet hierarchy
  const pearlSpecs: Array<[number, number, number, number, THREE.Material, number]> = [
    [-3.15, 6.25, 1.35, 0.22, palette.highlightVioletGlow, 0.4],
    [3.38, 3.28, -1.18, 0.19, palette.neonVioletGlow, 2.1],
    [1.62, 7.15, 1.88, 0.17, palette.silverGlow, 3.8],
  ];
  for (const [x, y, z, r, mat, phase] of pearlSpecs) {
    const p = addSculpture(group, track(geos, new THREE.SphereGeometry(r, 24, 18)), mat, x, y, z, false);
    animated.push({ obj: p, kind: 'bob', speed: 0.68, amp: 0.19, baseY: y, phase });
  }
}

/**
 * 02 — DASHBOARD: The Obsidian Lens
 * Precision stacked obsidian, smoked-silver, and brushed titanium rings.
 */
function buildDashboardInstallation(
  group: THREE.Group,
  palette: WorldPalette,
  geos: THREE.BufferGeometry[],
  animated: AnimatedRef[],
) {
  const rings: Array<[number, number, THREE.Material, number, number]> = [
    [2.58, 0.16, palette.obsidianMatte, 0.35, 0.04],
    [1.94, 0.22, palette.smokedSilver, -0.45, -0.055],
    [1.34, 0.08, palette.brushedSilver, 0.62, 0.075],
  ];
  for (const [r, tube, mat, tilt, spd] of rings) {
    const ring = addSculpture(group, track(geos, new THREE.TorusGeometry(r, tube, 16, 72)), mat, 0, 3.12, 0, false);
    ring.rotation.set(Math.PI * 0.4 + tilt, tilt * 0.8, 0);
    animated.push({ obj: ring, kind: 'spinY', speed: spd });
  }
  const lens = addSculpture(group, track(geos, new THREE.SphereGeometry(0.52, 32, 24)), palette.silverGlow, 0, 3.12, 0, false);
  animated.push({ obj: lens, kind: 'bob', speed: 0.58, amp: 0.11, baseY: 3.12, phase: 0.5 });
}

/**
 * 03 — DISCOVER: The Ultraviolet Arch
 * Sweeping smoked-glass canopy arching gracefully over real-data project monoliths.
 */
function buildDiscoverInstallation(
  group: THREE.Group,
  palette: WorldPalette,
  geos: THREE.BufferGeometry[],
  animated: AnimatedRef[],
) {
  const pts: THREE.Vector3[] = [];
  for (let i = 0; i <= 24; i++) {
    const t = i / 24;
    const angle = (t - 0.5) * Math.PI * 1.15;
    pts.push(
      new THREE.Vector3(
        Math.sin(angle) * 3.85,
        2.2 + Math.cos(angle) * 2.45 + Math.sin(t * Math.PI * 2) * 0.32,
        Math.sin(t * Math.PI) * -0.9,
      ),
    );
  }
  const archCurve = new THREE.CatmullRomCurve3(pts);
  const arch = addSculpture(
    group,
    track(geos, new THREE.TubeGeometry(archCurve, 64, 0.38, 18, false)),
    palette.smokedViolet,
    0, 0.4, 0, false,
  );
  animated.push({ obj: arch, kind: 'bob', speed: 0.44, amp: 0.1, baseY: 0.4, phase: 1.0 });

  const ribbonCurve = new THREE.CatmullRomCurve3([
    new THREE.Vector3(-3.45, 1.3, -1.6),
    new THREE.Vector3(-1.1, 4.95, 0.2),
    new THREE.Vector3(1.8, 4.45, 0.8),
    new THREE.Vector3(3.45, 1.2, -1.2),
  ]);
  addSculpture(
    group,
    track(geos, new THREE.TubeGeometry(ribbonCurve, 48, 0.048, 10, false)),
    palette.brushedSilver,
    0, 0, 0, false,
  );

  const focal = addSculpture(group, track(geos, new THREE.SphereGeometry(0.42, 28, 22)), palette.electricVioletGlow, 0, 4.9, 0, false);
  animated.push({ obj: focal, kind: 'bob', speed: 0.68, amp: 0.16, baseY: 4.9, phase: 2.0 });
}

/**
 * 04 — PROJECTS: The Cantilever Shells
 * Interlocking carved obsidian and smoked-ultraviolet architectural shells.
 */
function buildProjectsInstallation(
  group: THREE.Group,
  palette: WorldPalette,
  geos: THREE.BufferGeometry[],
  animated: AnimatedRef[],
) {
  const shellGeo = track(geos, new THREE.SphereGeometry(2.18, 36, 20, 0, Math.PI * 1.15, 0.35, Math.PI * 0.52));
  const s1 = addSculpture(group, shellGeo, palette.smokedUltraviolet, -0.5, 2.55, 0, false);
  s1.rotation.set(0.3, 0.5, -0.4);
  animated.push({ obj: s1, kind: 'spinY', speed: 0.052 });

  const s2 = addSculpture(group, shellGeo, palette.nightVioletMatte, 0.5, 3.68, 0.2, false);
  s2.scale.setScalar(0.82);
  s2.rotation.set(-0.35, 2.8, 0.45);
  animated.push({ obj: s2, kind: 'spinY', speed: -0.044 });

  const heart = addSculpture(group, track(geos, new THREE.SphereGeometry(0.46, 28, 22)), palette.highlightVioletGlow, 0, 3.22, 0, false);
  animated.push({ obj: heart, kind: 'bob', speed: 0.62, amp: 0.14, baseY: 3.22, phase: 0.8 });
}

/**
 * 05 — COMMUNITY: The Signal Amphora
 * Luminous ultraviolet highlight core embraced by dark obsidian & smoked-glass petals.
 */
function buildCommunityInstallation(
  group: THREE.Group,
  palette: WorldPalette,
  geos: THREE.BufferGeometry[],
  animated: AnimatedRef[],
) {
  const petalGeo = track(geos, new THREE.TorusGeometry(2.38, 0.26, 16, 60, Math.PI * 0.88));
  const p1 = addSculpture(group, petalGeo, palette.obsidianMatte, 0, 2.75, 0, false);
  p1.rotation.set(0.45, 0.6, Math.PI * 0.08);
  const p2 = addSculpture(group, petalGeo, palette.smokedViolet, 0, 2.85, 0, false);
  p2.rotation.set(-0.55, Math.PI + 0.5, -Math.PI * 0.08);
  animated.push({ obj: p1, kind: 'spinY', speed: 0.038 });
  animated.push({ obj: p2, kind: 'spinY', speed: -0.048 });

  const hearth = addSculpture(group, track(geos, new THREE.SphereGeometry(0.76, 36, 26)), palette.highlightVioletGlow, 0, 2.88, 0, false);
  animated.push({ obj: hearth, kind: 'bob', speed: 0.55, amp: 0.13, baseY: 2.88, phase: 1.5 });

  const halo = addSculpture(group, track(geos, new THREE.TorusGeometry(3.18, 0.028, 8, 72)), palette.brushedSilver, 0, 2.2, 0, false);
  halo.rotation.x = Math.PI / 2;
}

/**
 * 06 — PROFILE: The Mirror Spire
 * Carved smoked-silver teardrop poised within a whisper-thin electric collar.
 */
function buildProfileInstallation(
  group: THREE.Group,
  palette: WorldPalette,
  geos: THREE.BufferGeometry[],
  animated: AnimatedRef[],
) {
  const pts = [
    new THREE.Vector2(0.01, 0),
    new THREE.Vector2(0.92, 0.75),
    new THREE.Vector2(1.18, 1.85),
    new THREE.Vector2(0.82, 3.25),
    new THREE.Vector2(0.3, 4.45),
    new THREE.Vector2(0.01, 5.2),
  ];
  const drop = addSculpture(group, track(geos, new THREE.LatheGeometry(pts, 48)), palette.smokedSilver, 0, 0.85, 0, false);
  animated.push({ obj: drop, kind: 'bob', speed: 0.5, amp: 0.13, baseY: 0.85, phase: 0.3 });

  const collar = addSculpture(group, track(geos, new THREE.TorusGeometry(1.98, 0.036, 10, 72)), palette.electricVioletGlow, 0, 2.95, 0, false);
  collar.rotation.set(Math.PI * 0.42, 0.35, 0);
  animated.push({ obj: collar, kind: 'spinZ', speed: 0.056 });
}

/**
 * 07 — WALLET: The Nocturne Astrolabe
 * Five strictly separated instrument rings (DP, PR, Gaming XP, Nysor XP, Commerce)
 * sealed inside a dark smoked-chrome glass sanctuary dome.
 */
function buildWalletInstallation(
  group: THREE.Group,
  palette: WorldPalette,
  geos: THREE.BufferGeometry[],
  animated: AnimatedRef[],
) {
  const layers: Array<[number, number, THREE.Material, number, number]> = [
    [2.65, 0.068, palette.highlightVioletGlow, 0.0, 0.042],   // Spendable DP
    [2.22, 0.06, palette.silverGlow, 0.28, -0.052],           // Non-spendable PR
    [1.82, 0.052, palette.indigoVioletGlow, -0.35, 0.062],    // Gaming XP
    [1.42, 0.052, palette.neonVioletGlow, 0.52, -0.068],      // Nysor XP
    [1.02, 0.044, palette.brushedSilver, -0.22, 0.075],       // Commerce
  ];
  for (const [r, tube, mat, tilt, spd] of layers) {
    const ring = addSculpture(group, track(geos, new THREE.TorusGeometry(r, tube, 14, 72)), mat, 0, 3.25, 0, false);
    ring.rotation.set(Math.PI * 0.48 + tilt, tilt * 0.7, 0);
    animated.push({ obj: ring, kind: 'spinY', speed: spd });
  }
  const dome = addSculpture(group, track(geos, new THREE.SphereGeometry(2.96, 36, 24)), palette.darkChrome, 0, 3.25, 0, false);
  dome.material = palette.darkChrome;

  addSculpture(group, track(geos, new THREE.SphereGeometry(0.4, 24, 18)), palette.silverGlow, 0, 3.25, 0, false);
}

/**
 * 08 — GAMING: The Kinetic Helix
 * Braided electric-indigo & smoked-violet vortex strands around a crisp luminous core.
 */
function buildGamingInstallation(
  group: THREE.Group,
  palette: WorldPalette,
  geos: THREE.BufferGeometry[],
  animated: AnimatedRef[],
) {
  const helixGroup = new THREE.Group();
  helixGroup.position.y = 0.5;
  for (let strand = 0; strand < 2; strand++) {
    const pts: THREE.Vector3[] = [];
    for (let i = 0; i <= 40; i++) {
      const t = i / 40;
      const a = t * Math.PI * 3.0 + strand * Math.PI;
      const r = 2.08 * (1.0 - 0.35 * Math.sin(t * Math.PI));
      pts.push(new THREE.Vector3(Math.cos(a) * r, 0.6 + t * 4.9, Math.sin(a) * r));
    }
    const curve = new THREE.CatmullRomCurve3(pts);
    const mat = strand === 0 ? palette.smokedIndigo : palette.smokedViolet;
    addSculpture(helixGroup, track(geos, new THREE.TubeGeometry(curve, 64, 0.24, 14, false)), mat, 0, 0, 0, false);
  }
  animated.push({ obj: helixGroup, kind: 'spinY', speed: 0.14 });
  group.add(helixGroup);

  const pulseCore = addSculpture(group, track(geos, new THREE.SphereGeometry(0.62, 32, 24)), palette.indigoVioletGlow, 0, 3.2, 0, false);
  animated.push({ obj: pulseCore, kind: 'bob', speed: 0.8, amp: 0.2, baseY: 3.2, phase: 0 });
}

/**
 * 09 — NYSOR: The Ascending Sanctuary
 * Five obsidian & smoked-ultraviolet lotus tiers rising to a cool silver Steward apex.
 */
function buildNysorInstallation(
  group: THREE.Group,
  palette: WorldPalette,
  geos: THREE.BufferGeometry[],
  animated: AnimatedRef[],
) {
  const tiers = 5;
  for (let i = 0; i < tiers; i++) {
    const r = 2.95 - i * 0.46;
    const y = 0.85 + i * 0.96;
    const profile = [
      new THREE.Vector2(r * 0.32, -0.06),
      new THREE.Vector2(r * 0.78, -0.02),
      new THREE.Vector2(r, 0.14),
      new THREE.Vector2(r * 0.85, 0.18),
      new THREE.Vector2(r * 0.32, 0.04),
    ];
    const discMat = i % 2 === 0 ? palette.smokedUltraviolet : palette.obsidianMatte;
    const disc = addSculpture(group, track(geos, new THREE.LatheGeometry(profile, 48)), discMat, 0, y, 0, false);
    animated.push({ obj: disc, kind: 'bob', speed: 0.52, amp: 0.085, baseY: y, phase: i * 0.6 });
  }
  const apex = addSculpture(group, track(geos, new THREE.SphereGeometry(0.46, 32, 24)), palette.silverGlow, 0, 5.95, 0, false);
  animated.push({ obj: apex, kind: 'bob', speed: 0.62, amp: 0.16, baseY: 5.95, phase: 2.2 });
}

/**
 * 10 — SETTINGS: The Calibration Gimbal
 * Frosted smoked-silver sphere enclosed by thin brushed titanium meridians.
 */
function buildSettingsInstallation(
  group: THREE.Group,
  palette: WorldPalette,
  geos: THREE.BufferGeometry[],
  animated: AnimatedRef[],
) {
  addSculpture(group, track(geos, new THREE.SphereGeometry(1.42, 36, 26)), palette.smokedSilver, 0, 2.75, 0, false);

  const m1 = addSculpture(group, track(geos, new THREE.TorusGeometry(2.15, 0.042, 10, 64)), palette.brushedSilver, 0, 2.75, 0, false);
  m1.rotation.set(Math.PI * 0.35, 0.4, 0);
  animated.push({ obj: m1, kind: 'spinY', speed: 0.056 });

  const m2 = addSculpture(group, track(geos, new THREE.TorusGeometry(2.45, 0.032, 10, 64)), palette.deepUltraMatte, 0, 2.75, 0, false);
  m2.rotation.set(-Math.PI * 0.42, 1.1, 0.2);
  animated.push({ obj: m2, kind: 'spinX', speed: 0.048 });
}

/** Sleek low-slung curved architectural perimeter fins framing the obsidian sanctuary */
function buildHorizonMonolithRing(
  root: THREE.Group,
  palette: WorldPalette,
  geos: THREE.BufferGeometry[],
) {
  const count = 48;
  const finGeo = track(geos, new THREE.BoxGeometry(0.18, 1, 5.2));
  const inst = new THREE.InstancedMesh(finGeo, palette.monolithFin, count);
  const dummy = new THREE.Object3D();

  for (let i = 0; i < count; i++) {
    const a = (i / count) * Math.PI * 2;
    const radius = 54;
    const wave = Math.sin(a * 3.0) * 0.5 + 0.5;
    const h = 0.85 + wave * 2.4;
    dummy.position.set(Math.cos(a) * radius, h * 0.5 - 0.05, Math.sin(a) * radius);
    dummy.rotation.set(0, -a, 0);
    dummy.scale.set(1, h, 1);
    dummy.updateMatrix();
    inst.setMatrixAt(i, dummy.matrix);
  }
  inst.instanceMatrix.needsUpdate = true;
  root.add(inst);

  // Subtle recessed horizon perimeter ring grounding the architectural circle
  const outerRing = new THREE.Mesh(
    track(geos, new THREE.TorusGeometry(53.2, 0.065, 8, 128)),
    palette.poolRing,
  );
  outerRing.rotation.x = Math.PI / 2;
  outerRing.position.y = 0.06;
  root.add(outerRing);
}

/** Flowing luminous curved electric-violet passage ribbons linking every space */
function buildLightRibbons(
  root: THREE.Group,
  palette: WorldPalette,
  geos: THREE.BufferGeometry[],
): CausewayEdgeRef[] {
  const edges = getUniqueWorldEdges();
  const edgeRefs: CausewayEdgeRef[] = [];

  for (const { from, to } of edges) {
    const p0 = new THREE.Vector3(from.position.x, 0.16, from.position.z);
    const p2 = new THREE.Vector3(to.position.x, 0.16, to.position.z);
    const mid = p0.clone().add(p2).multiplyScalar(0.5);
    const dist = p0.distanceTo(p2);
    mid.y = Math.min(2.4, 0.58 + dist * 0.04);

    const curve = new THREE.QuadraticBezierCurve3(p0, mid, p2);
    const rail = new THREE.Mesh(
      track(geos, new THREE.TubeGeometry(curve, 36, 0.036, 6, false)),
      palette.ribbonInactive,
    );
    root.add(rail);
    edgeRefs.push({ from: from.id, to: to.id, rail });
  }
  return edgeRefs;
}

/** Whisper-subtle drifting ultraviolet & silver motes providing spatial parallax depth */
function buildAmbientOrbs(
  root: THREE.Group,
  palette: WorldPalette,
  geos: THREE.BufferGeometry[],
  animated: AnimatedRef[],
) {
  const specs: Array<[number, number, number, number, THREE.Material, number]> = [
    [-16, 11.2, -18, 0.17, palette.highlightVioletGlow, 0.2],
    [19, 13.0, -12, 0.14, palette.silverGlow, 1.4],
    [-26, 9.6, 14, 0.16, palette.neonVioletGlow, 2.7],
    [25, 10.6, 16, 0.13, palette.silverGlow, 4.1],
    [4, 14.5, 22, 0.16, palette.electricVioletGlow, 5.2],
    [-10, 12.2, 26, 0.14, palette.indigoVioletGlow, 0.9],
    [14, 9.8, -26, 0.15, palette.highlightVioletGlow, 3.3],
    [-34, 11.0, -4, 0.13, palette.silverGlow, 2.2],
    [35, 11.8, -2, 0.15, palette.neonVioletGlow, 4.8],
  ];
  const orbGeo = track(geos, new THREE.SphereGeometry(1, 14, 10));
  for (const [x, y, z, s, mat, phase] of specs) {
    const m = new THREE.Mesh(orbGeo, mat);
    m.position.set(x, y, z);
    m.scale.setScalar(s);
    root.add(m);
    animated.push({ obj: m, kind: 'bob', speed: 0.4, amp: 0.48, baseY: y, phase });
  }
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

  // Void-black to deep-ultraviolet animated atmospheric sky dome
  const skyDome = new THREE.Mesh(
    track(geometries, new THREE.SphereGeometry(190, 36, 24)),
    palette.skyMaterial,
  );
  root.add(skyDome);

  // Seamless reflective obsidian basin
  const liquidFloor = new THREE.Mesh(
    track(geometries, new THREE.CircleGeometry(165, 72)),
    palette.liquidFloorMaterial,
  );
  liquidFloor.rotation.x = -Math.PI / 2;
  liquidFloor.receiveShadow = true;
  root.add(liquidFloor);

  // Monumental perimeter architecture reinforcing unified world scale
  buildHorizonMonolithRing(root, palette, geometries);
  const causewayEdges = buildLightRibbons(root, palette, geometries);
  buildAmbientOrbs(root, palette, geometries, animated);

  const builders: Record<WorldDistrictId, (g: THREE.Group) => void> = {
    home: (g) => buildAtriumInstallation(g, palette, geometries, animated),
    dashboard: (g) => buildDashboardInstallation(g, palette, geometries, animated),
    discover: (g) => buildDiscoverInstallation(g, palette, geometries, animated),
    projects: (g) => buildProjectsInstallation(g, palette, geometries, animated),
    community: (g) => buildCommunityInstallation(g, palette, geometries, animated),
    profile: (g) => buildProfileInstallation(g, palette, geometries, animated),
    wallet: (g) => buildWalletInstallation(g, palette, geometries, animated),
    gaming: (g) => buildGamingInstallation(g, palette, geometries, animated),
    nysor: (g) => buildNysorInstallation(g, palette, geometries, animated),
    settings: (g) => buildSettingsInstallation(g, palette, geometries, animated),
  };

  for (const d of WORLD_DISTRICTS) {
    const g = new THREE.Group();
    g.position.set(d.position.x, d.position.y, d.position.z);

    const halo = addSanctuaryPool(g, palette, geometries, d.plinthRadius, palette.poolRing);
    beaconRings[d.id] = halo;

    builders[d.id](g);

    const hitRadius = d.plinthRadius * 0.96;
    const hitHeight = Math.max(6.5, d.labelHeight - 0.8);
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

    const plinthGeo = track(projectGeos, new THREE.CylinderGeometry(0.46, 0.56, 0.14, 16));
    const coreGeo = track(projectGeos, new THREE.CylinderGeometry(0.24, 0.31, 1.0, 12));
    const capGeo = track(projectGeos, new THREE.CylinderGeometry(0.28, 0.28, 0.06, 12));
    const ringGeo = track(projectGeos, new THREE.TorusGeometry(0.62, 0.022, 8, 32));

    layout.forEach((node, idx) => {
      const g = new THREE.Group();
      g.position.set(node.position.x, node.position.y, node.position.z);

      // Grounded obsidian plinth seated squarely at y = 0
      const plinth = new THREE.Mesh(plinthGeo, palette.obsidianMatte);
      plinth.position.y = 0.07;
      plinth.receiveShadow = true;
      g.add(plinth);

      // Smoked-glass architectural monolith shaft scaled strictly by real maturity & open tasks
      const mat =
        idx % 3 === 0
          ? palette.smokedViolet
          : idx % 3 === 1
            ? palette.smokedIndigo
            : palette.smokedSilver;
      const shaftH = Math.max(0.85, node.height * 0.92);
      const shaft = new THREE.Mesh(coreGeo, mat);
      shaft.scale.set(1, shaftH, 1);
      shaft.position.y = 0.14 + shaftH * 0.5;
      shaft.castShadow = false;
      g.add(shaft);

      // Brushed-silver architectural crown collar
      const cap = new THREE.Mesh(capGeo, palette.brushedSilver);
      cap.position.y = 0.17 + shaftH;
      g.add(cap);
      projectCaps.set(node.slug, cap);

      // Grounded sanctuary selection ring
      const ring = new THREE.Mesh(ringGeo, palette.poolRing);
      ring.rotation.x = Math.PI / 2;
      ring.position.y = 0.04;
      g.add(ring);
      projectRings.set(node.slug, ring);

      const proxy = new THREE.Mesh(
        track(projectGeos, new THREE.CylinderGeometry(0.68, 0.68, shaftH + 0.6, 10)),
        palette.hitProxy,
      );
      proxy.position.y = (shaftH + 0.4) * 0.5;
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

  /**
   * Data-driven architectural rig mounted inside the Projects sanctuary strictly from
   * real activeProjectTelemetry. Zero fake progress, milestones, or collaborators.
   */
  const rebuildActiveProjectSanctuary = (telemetry: ActiveProjectTelemetry | null) => {
    clearDynamic(dynamicProjectSanctuaryGroup, sanctuaryGeos, []);
    if (!telemetry) return;

    const spec = computeProjectArchitectureSpec(telemetry);

    // 1. Maturity tier plinth discs (1 = idea, 2 = active, 3 = established)
    for (let t = 0; t < spec.maturityTiers; t++) {
      const outerR = 3.6 - t * 0.62;
      const tierGeo = track(sanctuaryGeos, new THREE.CylinderGeometry(outerR * 0.96, outerR, 0.14, 32));
      const tierMesh = new THREE.Mesh(
        tierGeo,
        t === spec.maturityTiers - 1 ? palette.nightVioletMatte : palette.obsidianMatte,
      );
      tierMesh.position.y = 0.07 + t * 0.15;
      tierMesh.receiveShadow = true;
      dynamicProjectSanctuaryGroup.add(tierMesh);
    }

    // 2. Central real-progress column & brushed-silver completion collar
    const colBaseY = spec.maturityTiers * 0.15;
    const colH = spec.progressColumnHeight;
    const colGeo = track(sanctuaryGeos, new THREE.CylinderGeometry(0.42, 0.56, colH, 16));
    const colMat = spec.hasTasks && spec.completionRatio >= 0.75
      ? palette.smokedViolet
      : spec.hasTasks
        ? palette.smokedIndigo
        : palette.obsidianMatte;
    const colMesh = new THREE.Mesh(colGeo, colMat);
    colMesh.position.y = colBaseY + colH * 0.5;
    dynamicProjectSanctuaryGroup.add(colMesh);

    const collarGeo = track(sanctuaryGeos, new THREE.TorusGeometry(0.76, 0.036, 10, 48));
    const collarMat = spec.hasTasks && spec.completionRatio > 0
      ? palette.electricVioletGlow
      : palette.brushedSilver;
    const collar = new THREE.Mesh(collarGeo, collarMat);
    collar.rotation.x = Math.PI / 2;
    collar.position.y = colBaseY + colH;
    dynamicProjectSanctuaryGroup.add(collar);

    // 3. Milestone architectural arc ribs (exact count up to 6 from real project milestones)
    if (spec.milestoneArcs > 0) {
      const arcGeo = track(sanctuaryGeos, new THREE.TorusGeometry(2.85, 0.032, 8, 36, Math.PI * 0.24));
      for (let i = 0; i < spec.milestoneArcs; i++) {
        const arc = new THREE.Mesh(arcGeo, i % 2 === 0 ? palette.brushedSilver : palette.highlightVioletGlow);
        arc.position.y = 2.6 + (i % 2) * 0.35;
        arc.rotation.set(
          Math.PI * 0.42,
          spec.focusPlaneAngle + (i / spec.milestoneArcs) * Math.PI * 2,
          0.18,
        );
        dynamicProjectSanctuaryGroup.add(arc);
      }
    }

    // 4. Collaborator perimeter pylons (exact count up to 12 from real active members)
    if (spec.memberPylons > 0) {
      const pylonGeo = track(sanctuaryGeos, new THREE.CylinderGeometry(0.055, 0.08, 1.05, 8));
      const beaconGeo = track(sanctuaryGeos, new THREE.SphereGeometry(0.085, 12, 10));
      for (let i = 0; i < spec.memberPylons; i++) {
        const a = (i / spec.memberPylons) * Math.PI * 2 + spec.focusPlaneAngle * 0.5;
        const r = 4.18;
        const px = Math.cos(a) * r;
        const pz = Math.sin(a) * r;
        const pylon = new THREE.Mesh(pylonGeo, palette.obsidianMatte);
        pylon.position.set(px, 0.52, pz);
        dynamicProjectSanctuaryGroup.add(pylon);

        const tip = new THREE.Mesh(beaconGeo, palette.silverGlow);
        tip.position.set(px, 1.1, pz);
        dynamicProjectSanctuaryGroup.add(tip);
      }
    }
  };

  const rebuildCommunityNodes = (nodes: WorldCommunityNodeInput[]) => {
    clearDynamic(dynamicCommunityGroup, communityGeos, communityInteractables);
    const layout = computeCommunityNodePositions(nodes);
    const centerDistrict: WorldDistrict = WORLD_DISTRICTS.find((d) => d.id === 'community')!;
    const orbGeo = track(communityGeos, new THREE.SphereGeometry(0.22, 18, 14));

    for (const node of layout) {
      const g = new THREE.Group();
      g.position.set(node.position.x, 0, node.position.z);
      const h = 1.15 + (node.position.y - 1.1) * 0.65;

      const orb = new THREE.Mesh(orbGeo, palette.highlightVioletGlow);
      orb.position.y = h;
      g.add(orb);

      const p0 = new THREE.Vector3(0, h, 0);
      const p2 = new THREE.Vector3(
        centerDistrict.position.x - node.position.x,
        2.6,
        centerDistrict.position.z - node.position.z,
      );
      const mid = p0.clone().add(p2).multiplyScalar(0.5);
      mid.y += 0.45;
      const curve = new THREE.QuadraticBezierCurve3(p0, mid, p2);
      g.add(
        new THREE.Mesh(
          track(communityGeos, new THREE.TubeGeometry(curve, 16, 0.016, 5, false)),
          palette.ribbonInactive,
        ),
      );

      if (node.username) {
        const proxy = new THREE.Mesh(
          track(communityGeos, new THREE.SphereGeometry(0.65, 8, 8)),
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
    geometries,
    rebuildProjectNodes,
    highlightProjectNode,
    rebuildActiveProjectSanctuary,
    rebuildCommunityNodes,
  };
}

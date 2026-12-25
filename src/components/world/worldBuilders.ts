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
  kind: 'spinY' | 'spinX' | 'spinZ' | 'bob' | 'pulseScale';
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

export interface BuiltWorld {
  root: THREE.Group;
  districtGroups: Record<WorldDistrictId, THREE.Group>;
  interactables: THREE.Object3D[];
  dynamicProjectGroup: THREE.Group;
  dynamicCommunityGroup: THREE.Group;
  animated: AnimatedRef[];
  beaconRings: Record<WorldDistrictId, THREE.Mesh>;
  geometries: THREE.BufferGeometry[];
  rebuildProjectNodes: (projects: WorldProjectNodeInput[]) => void;
  rebuildCommunityNodes: (nodes: WorldCommunityNodeInput[]) => void;
}

function track<T extends THREE.BufferGeometry>(list: THREE.BufferGeometry[], g: T): T {
  list.push(g);
  return g;
}

function addPlinth(
  group: THREE.Group,
  palette: WorldPalette,
  geos: THREE.BufferGeometry[],
  radius: number,
  segments = 8,
): THREE.Mesh {
  const shadow = new THREE.Mesh(
    track(geos, new THREE.PlaneGeometry(radius * 3.1, radius * 3.1)),
    palette.contactShadow,
  );
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = 0.015;
  group.add(shadow);

  const outer = new THREE.Mesh(
    track(geos, new THREE.CylinderGeometry(radius, radius * 1.07, 0.24, segments)),
    palette.obsidian,
  );
  outer.position.y = 0.12;
  outer.receiveShadow = true;
  outer.castShadow = true;
  group.add(outer);

  const inner = new THREE.Mesh(
    track(geos, new THREE.CylinderGeometry(radius * 0.78, radius * 0.84, 0.18, segments)),
    palette.graphite,
  );
  inner.position.y = 0.31;
  inner.receiveShadow = true;
  inner.castShadow = true;
  group.add(inner);

  const ring = new THREE.Mesh(
    track(geos, new THREE.TorusGeometry(radius * 0.81, 0.045, 8, Math.max(segments * 2, 32))),
    palette.electricSoft,
  );
  ring.rotation.x = Math.PI / 2;
  ring.position.y = 0.41;
  group.add(ring);

  return ring;
}

function registerHitProxy(
  parent: THREE.Group,
  palette: WorldPalette,
  geos: THREE.BufferGeometry[],
  interactables: THREE.Object3D[],
  meta: WorldEntityMeta,
  size: { radius: number; height: number },
) {
  const proxy = new THREE.Mesh(
    track(geos, new THREE.CylinderGeometry(size.radius, size.radius, size.height, 8)),
    palette.hitProxy,
  );
  proxy.position.y = size.height * 0.5;
  proxy.layers.set(1);
  proxy.userData.entity = meta;
  parent.add(proxy);
  interactables.push(proxy);
}

/** 01 — Central Hub: Monumental twisted obsidian spire + triple gyro orbital rings */
function buildCentralHub(
  group: THREE.Group,
  palette: WorldPalette,
  geos: THREE.BufferGeometry[],
  animated: AnimatedRef[],
) {
  const baseY = 0.4;
  // Four structural buttress fins anchoring the central spire
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI * 2 + Math.PI / 4;
    const fin = new THREE.Mesh(
      track(geos, new THREE.BoxGeometry(0.46, 5.2, 1.55)),
      palette.graphite,
    );
    fin.position.set(Math.cos(a) * 2.05, baseY + 2.4, Math.sin(a) * 2.05);
    fin.rotation.y = -a;
    fin.rotation.z = 0.14;
    fin.castShadow = true;
    fin.receiveShadow = true;
    group.add(fin);

    const trim = new THREE.Mesh(
      track(geos, new THREE.BoxGeometry(0.08, 4.9, 0.14)),
      palette.brushedSilver,
    );
    trim.position.set(Math.cos(a) * 1.48, baseY + 2.55, Math.sin(a) * 1.48);
    trim.rotation.y = -a;
    trim.rotation.z = 0.14;
    group.add(trim);
  }

  // Tapered primary monolith spire
  const spireLower = new THREE.Mesh(
    track(geos, new THREE.CylinderGeometry(0.86, 1.38, 4.6, 6)),
    palette.obsidianGloss,
  );
  spireLower.position.y = baseY + 2.3;
  spireLower.castShadow = true;
  group.add(spireLower);

  const spireUpper = new THREE.Mesh(
    track(geos, new THREE.CylinderGeometry(0.22, 0.82, 4.8, 6)),
    palette.gunmetal,
  );
  spireUpper.position.y = baseY + 6.95;
  spireUpper.rotation.y = Math.PI / 6;
  spireUpper.castShadow = true;
  group.add(spireUpper);

  // Floating electric beacon core nestled at crown
  const core = new THREE.Mesh(
    track(geos, new THREE.OctahedronGeometry(0.55, 0)),
    palette.electricAccent,
  );
  core.position.y = baseY + 9.95;
  group.add(core);
  animated.push({ obj: core, kind: 'bob', speed: 1.3, amp: 0.22, baseY: baseY + 9.95 });
  animated.push({ obj: core, kind: 'spinY', speed: 0.65 });

  // Triple concentric architectural gyro rings
  const ring1 = new THREE.Mesh(
    track(geos, new THREE.TorusGeometry(3.85, 0.08, 12, 64)),
    palette.darkChrome,
  );
  ring1.position.y = baseY + 4.4;
  ring1.rotation.x = Math.PI * 0.34;
  group.add(ring1);
  animated.push({ obj: ring1, kind: 'spinY', speed: 0.22 });

  const ring2 = new THREE.Mesh(
    track(geos, new THREE.TorusGeometry(3.15, 0.055, 10, 56)),
    palette.brushedSilver,
  );
  ring2.position.y = baseY + 4.4;
  ring2.rotation.z = Math.PI * 0.28;
  group.add(ring2);
  animated.push({ obj: ring2, kind: 'spinZ', speed: -0.18 });

  const ring3 = new THREE.Mesh(
    track(geos, new THREE.TorusGeometry(4.65, 0.032, 8, 64)),
    palette.electricAccent,
  );
  ring3.position.y = baseY + 2.2;
  ring3.rotation.x = Math.PI / 2;
  group.add(ring3);
  animated.push({ obj: ring3, kind: 'spinZ', speed: 0.09 });
}

/** 02 — Dashboard / Command Environment: Semi-circular tiered console amphitheater */
function buildCommandDistrict(
  group: THREE.Group,
  palette: WorldPalette,
  geos: THREE.BufferGeometry[],
  animated: AnimatedRef[],
) {
  const baseY = 0.4;
  const arcSegments = 7;
  for (let i = 0; i < arcSegments; i++) {
    const t = (i / (arcSegments - 1)) * Math.PI * 1.3 - Math.PI * 0.65;
    const r = 2.8;
    const h = 1.6 + Math.abs(i - 3) * 0.35;
    const blade = new THREE.Mesh(
      track(geos, new THREE.BoxGeometry(0.95, h, 0.28)),
      i % 2 === 0 ? palette.graphite : palette.gunmetal,
    );
    blade.position.set(Math.sin(t) * r, baseY + h / 2, -Math.cos(t) * r);
    blade.rotation.y = -t;
    blade.castShadow = true;
    group.add(blade);

    const lightBar = new THREE.Mesh(
      track(geos, new THREE.BoxGeometry(0.75, 0.06, 0.32)),
      i === 3 ? palette.electricAccent : palette.electricSoft,
    );
    lightBar.position.set(Math.sin(t) * r, baseY + h - 0.14, -Math.cos(t) * r);
    lightBar.rotation.y = -t;
    group.add(lightBar);
  }

  // Central holographic table cylinder & hovering dial
  const desk = new THREE.Mesh(
    track(geos, new THREE.CylinderGeometry(1.35, 1.05, 1.05, 8)),
    palette.obsidianGloss,
  );
  desk.position.y = baseY + 0.52;
  desk.castShadow = true;
  group.add(desk);

  const dial = new THREE.Mesh(
    track(geos, new THREE.TorusGeometry(1.2, 0.055, 8, 36)),
    palette.electricAccent,
  );
  dial.rotation.x = Math.PI / 2;
  dial.position.y = baseY + 1.45;
  group.add(dial);
  animated.push({ obj: dial, kind: 'bob', speed: 1.1, amp: 0.1, baseY: baseY + 1.45 });

  const prism = new THREE.Mesh(
    track(geos, new THREE.CylinderGeometry(0.08, 0.45, 1.8, 4)),
    palette.brushedSilver,
  );
  prism.position.y = baseY + 2.85;
  group.add(prism);
  animated.push({ obj: prism, kind: 'spinY', speed: 0.4 });
}

/** 03 — Discover / Exploration Field: Central survey obelisk + live project monolith ring */
function buildDiscoverDistrict(
  group: THREE.Group,
  palette: WorldPalette,
  geos: THREE.BufferGeometry[],
  animated: AnimatedRef[],
) {
  const baseY = 0.4;
  const beacon = new THREE.Mesh(
    track(geos, new THREE.CylinderGeometry(0.32, 0.68, 4.4, 4)),
    palette.gunmetal,
  );
  beacon.position.y = baseY + 2.2;
  beacon.castShadow = true;
  group.add(beacon);

  const crown = new THREE.Mesh(
    track(geos, new THREE.TorusGeometry(1.55, 0.045, 8, 40)),
    palette.brushedSilver,
  );
  crown.rotation.x = Math.PI * 0.42;
  crown.position.y = baseY + 3.2;
  group.add(crown);
  animated.push({ obj: crown, kind: 'spinY', speed: 0.3 });

  const tip = new THREE.Mesh(
    track(geos, new THREE.OctahedronGeometry(0.32, 0)),
    palette.electricAccent,
  );
  tip.position.y = baseY + 4.9;
  group.add(tip);
  animated.push({ obj: tip, kind: 'spinY', speed: 0.8 });
}

/** 04 — Project District: Cantilevered brutalist architectural pavilion */
function buildProjectsDistrict(
  group: THREE.Group,
  palette: WorldPalette,
  geos: THREE.BufferGeometry[],
  animated: AnimatedRef[],
) {
  const baseY = 0.4;
  const core = new THREE.Mesh(
    track(geos, new THREE.BoxGeometry(1.5, 4.5, 1.5)),
    palette.obsidianGloss,
  );
  core.position.set(-0.6, baseY + 2.25, -0.4);
  core.castShadow = true;
  group.add(core);

  const cantilever1 = new THREE.Mesh(
    track(geos, new THREE.BoxGeometry(4.4, 0.62, 1.9)),
    palette.graphite,
  );
  cantilever1.position.set(0.65, baseY + 2.2, 0.2);
  cantilever1.castShadow = true;
  group.add(cantilever1);

  const cantilever2 = new THREE.Mesh(
    track(geos, new THREE.BoxGeometry(3.2, 0.56, 2.3)),
    palette.gunmetal,
  );
  cantilever2.position.set(-0.2, baseY + 3.7, 0.6);
  cantilever2.castShadow = true;
  group.add(cantilever2);

  const strip = new THREE.Mesh(
    track(geos, new THREE.BoxGeometry(4.44, 0.08, 0.1)),
    palette.electricAccent,
  );
  strip.position.set(0.65, baseY + 2.52, 1.12);
  group.add(strip);

  const strut = new THREE.Mesh(
    track(geos, new THREE.BoxGeometry(0.18, 2.2, 0.18)),
    palette.brushedSilver,
  );
  strut.position.set(2.3, baseY + 1.1, 0.8);
  group.add(strut);

  const beacon = new THREE.Mesh(
    track(geos, new THREE.BoxGeometry(0.45, 0.45, 0.45)),
    palette.electricAccent,
  );
  beacon.position.set(-0.6, baseY + 5.15, -0.4);
  group.add(beacon);
  animated.push({ obj: beacon, kind: 'spinY', speed: 0.45 });
}

/** 05 — Community / The Network: Interconnected structural relay tower + orbital lattice */
function buildCommunityDistrict(
  group: THREE.Group,
  palette: WorldPalette,
  geos: THREE.BufferGeometry[],
  animated: AnimatedRef[],
) {
  const baseY = 0.4;
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2;
    const pylon = new THREE.Mesh(
      track(geos, new THREE.CylinderGeometry(0.16, 0.34, 4.2, 6)),
      palette.graphite,
    );
    pylon.position.set(Math.cos(a) * 1.45, baseY + 2.0, Math.sin(a) * 1.45);
    pylon.rotation.z = Math.cos(a) * 0.22;
    pylon.rotation.x = -Math.sin(a) * 0.22;
    pylon.castShadow = true;
    group.add(pylon);
  }

  const hubSphere = new THREE.Mesh(
    track(geos, new THREE.IcosahedronGeometry(0.85, 1)),
    palette.darkChrome,
  );
  hubSphere.position.y = baseY + 3.45;
  hubSphere.castShadow = true;
  group.add(hubSphere);
  animated.push({ obj: hubSphere, kind: 'spinY', speed: 0.28 });

  const wireMesh = new THREE.LineSegments(
    track(geos, new THREE.EdgesGeometry(new THREE.IcosahedronGeometry(1.38, 1))),
    palette.accentLine,
  );
  wireMesh.position.y = baseY + 3.45;
  group.add(wireMesh);
  animated.push({ obj: wireMesh, kind: 'spinY', speed: -0.22 });
}

/** 06 — Profile / Personal Space: Rotunda colonnade with suspended identity prism */
function buildProfileDistrict(
  group: THREE.Group,
  palette: WorldPalette,
  geos: THREE.BufferGeometry[],
  animated: AnimatedRef[],
) {
  const baseY = 0.4;
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2;
    const col = new THREE.Mesh(
      track(geos, new THREE.BoxGeometry(0.28, 3.8, 0.28)),
      palette.graphite,
    );
    col.position.set(Math.cos(a) * 2.25, baseY + 1.9, Math.sin(a) * 2.25);
    col.rotation.y = -a;
    col.castShadow = true;
    group.add(col);
  }

  const halo = new THREE.Mesh(
    track(geos, new THREE.TorusGeometry(2.25, 0.14, 10, 40)),
    palette.gunmetal,
  );
  halo.rotation.x = Math.PI / 2;
  halo.position.y = baseY + 3.88;
  group.add(halo);

  const emblem = new THREE.Mesh(
    track(geos, new THREE.OctahedronGeometry(0.92, 0)),
    palette.brushedSilver,
  );
  emblem.position.y = baseY + 2.4;
  emblem.scale.set(0.85, 1.55, 0.85);
  emblem.castShadow = true;
  group.add(emblem);
  animated.push({ obj: emblem, kind: 'spinY', speed: 0.42 });
  animated.push({ obj: emblem, kind: 'bob', speed: 0.9, amp: 0.18, baseY: baseY + 2.4 });
}

/** 07 — Wallet / Financial Terminal: 5 strictly separated horizontal architectural vault planes */
function buildWalletDistrict(
  group: THREE.Group,
  palette: WorldPalette,
  geos: THREE.BufferGeometry[],
  animated: AnimatedRef[],
) {
  const baseY = 0.4;
  // Twin vertical anchor pylons framing the vault slabs
  for (const side of [-2.4, 2.4]) {
    const pillar = new THREE.Mesh(
      track(geos, new THREE.BoxGeometry(0.36, 4.9, 0.72)),
      palette.obsidianGloss,
    );
    pillar.position.set(side, baseY + 2.45, 0);
    pillar.castShadow = true;
    group.add(pillar);
  }

  // Strictly separated slabs: DP, PR, Gaming XP, Nysor XP, Commerce
  const slabConfigs = [
    { y: 0.85, w: 4.1, d: 2.3, mat: palette.electricAccent },
    { y: 1.65, w: 3.7, d: 2.0, mat: palette.tealAccent },
    { y: 2.45, w: 3.3, d: 1.75, mat: palette.gunmetal },
    { y: 3.25, w: 2.9, d: 1.5, mat: palette.graphite },
    { y: 4.05, w: 2.5, d: 1.25, mat: palette.brushedSilver },
  ];

  slabConfigs.forEach((s, i) => {
    const slab = new THREE.Mesh(
      track(geos, new THREE.BoxGeometry(s.w, 0.24, s.d)),
      s.mat,
    );
    slab.position.y = baseY + s.y;
    slab.castShadow = true;
    group.add(slab);
    animated.push({
      obj: slab,
      kind: 'bob',
      speed: 0.7 + i * 0.12,
      amp: 0.055,
      phase: i * 0.9,
      baseY: baseY + s.y,
    });
  });
}

/** 08 — Gaming / The Arena: Colosseum ring of ascending angled track pylons */
function buildGamingDistrict(
  group: THREE.Group,
  palette: WorldPalette,
  geos: THREE.BufferGeometry[],
  animated: AnimatedRef[],
) {
  const baseY = 0.4;
  const count = 10;
  for (let i = 0; i < count; i++) {
    const a = (i / count) * Math.PI * 2;
    const h = 1.6 + (i % 5) * 0.52;
    const pylon = new THREE.Mesh(
      track(geos, new THREE.BoxGeometry(0.48, h, 0.9)),
      i % 3 === 0 ? palette.gunmetal : palette.graphite,
    );
    pylon.position.set(Math.cos(a) * 3.15, baseY + h / 2, Math.sin(a) * 3.15);
    pylon.rotation.y = -a;
    pylon.castShadow = true;
    group.add(pylon);

    const cap = new THREE.Mesh(
      track(geos, new THREE.BoxGeometry(0.5, 0.09, 0.22)),
      i % 2 === 0 ? palette.electricAccent : palette.brushedSilver,
    );
    cap.position.set(Math.cos(a) * 2.9, baseY + h + 0.04, Math.sin(a) * 2.9);
    cap.rotation.y = -a;
    group.add(cap);
  }

  const arenaRing = new THREE.Mesh(
    track(geos, new THREE.TorusGeometry(1.9, 0.11, 10, 48)),
    palette.electricAccent,
  );
  arenaRing.rotation.x = Math.PI / 2;
  arenaRing.position.y = baseY + 1.2;
  group.add(arenaRing);
  animated.push({ obj: arenaRing, kind: 'spinZ', speed: 0.4 });

  const core = new THREE.Mesh(
    track(geos, new THREE.IcosahedronGeometry(0.75, 0)),
    palette.obsidianGloss,
  );
  core.position.y = baseY + 2.3;
  group.add(core);
  animated.push({ obj: core, kind: 'spinY', speed: 0.65 });
}

/** 09 — Nysor Sanctuary: 5-tier stepped pyramid ascending Recruit -> Steward */
function buildNysorDistrict(
  group: THREE.Group,
  palette: WorldPalette,
  geos: THREE.BufferGeometry[],
  animated: AnimatedRef[],
) {
  const baseY = 0.4;
  const tiers = [
    { size: 4.9, h: 0.65, mat: palette.obsidian },
    { size: 3.9, h: 0.65, mat: palette.graphite },
    { size: 3.0, h: 0.65, mat: palette.gunmetal },
    { size: 2.1, h: 0.68, mat: palette.darkChrome },
    { size: 1.25, h: 0.72, mat: palette.brushedSilver },
  ];

  let yCursor = baseY;
  tiers.forEach((tier, i) => {
    const step = new THREE.Mesh(
      track(geos, new THREE.CylinderGeometry(tier.size * 0.56, tier.size * 0.64, tier.h, 4)),
      tier.mat,
    );
    step.position.y = yCursor + tier.h / 2;
    step.rotation.y = Math.PI / 4 + i * 0.06;
    step.castShadow = true;
    step.receiveShadow = true;
    group.add(step);

    if (i === 4 || i === 2) {
      const trim = new THREE.Mesh(
        track(geos, new THREE.TorusGeometry(tier.size * 0.62, 0.04, 8, 40)),
        palette.tealAccent,
      );
      trim.rotation.x = Math.PI / 2;
      trim.position.y = yCursor + tier.h;
      group.add(trim);
    }
    yCursor += tier.h;
  });

  const apex = new THREE.Mesh(
    track(geos, new THREE.OctahedronGeometry(0.62, 0)),
    palette.electricAccent,
  );
  apex.position.y = yCursor + 1.3;
  group.add(apex);
  animated.push({ obj: apex, kind: 'bob', speed: 0.95, amp: 0.16, baseY: yCursor + 1.3 });
  animated.push({ obj: apex, kind: 'spinY', speed: 0.35 });
}

/** 10 — Settings / Control Chamber: Precision nested gimbal calibration rings */
function buildSettingsDistrict(
  group: THREE.Group,
  palette: WorldPalette,
  geos: THREE.BufferGeometry[],
  animated: AnimatedRef[],
) {
  const baseY = 0.4;
  const g1 = new THREE.Mesh(
    track(geos, new THREE.TorusGeometry(2.35, 0.09, 10, 48)),
    palette.gunmetal,
  );
  g1.position.y = baseY + 2.55;
  group.add(g1);
  animated.push({ obj: g1, kind: 'spinY', speed: 0.25 });

  const g2 = new THREE.Mesh(
    track(geos, new THREE.TorusGeometry(1.75, 0.075, 10, 40)),
    palette.brushedSilver,
  );
  g2.position.y = baseY + 2.55;
  g2.rotation.x = Math.PI / 3;
  group.add(g2);
  animated.push({ obj: g2, kind: 'spinX', speed: -0.32 });

  const g3 = new THREE.Mesh(
    track(geos, new THREE.TorusGeometry(1.15, 0.05, 8, 32)),
    palette.electricAccent,
  );
  g3.position.y = baseY + 2.55;
  g3.rotation.z = Math.PI / 4;
  group.add(g3);
  animated.push({ obj: g3, kind: 'spinZ', speed: 0.5 });

  const core = new THREE.Mesh(
    track(geos, new THREE.SphereGeometry(0.45, 20, 20)),
    palette.obsidianGloss,
  );
  core.position.y = baseY + 2.55;
  group.add(core);
}

/** Horizon monolith field surrounding the plateau so the world never drops off into a bare slab */
function buildHorizonMonoliths(
  root: THREE.Group,
  palette: WorldPalette,
  geos: THREE.BufferGeometry[],
) {
  const count = 42;
  const boxGeo = track(geos, new THREE.BoxGeometry(1, 1, 1));
  const instanced = new THREE.InstancedMesh(boxGeo, palette.horizonMonolith, count);
  const dummy = new THREE.Object3D();

  for (let i = 0; i < count; i++) {
    const a = (i / count) * Math.PI * 2 + Math.sin(i * 1.7) * 0.08;
    const dist = 58 + (i % 4) * 9.5 + Math.cos(i * 2.3) * 4;
    const w = 3.2 + (i % 3) * 2.2;
    const d = 2.6 + ((i + 1) % 3) * 1.8;
    const h = 6 + (i % 5) * 4.8 + Math.sin(i * 3.1) * 3;
    dummy.position.set(Math.cos(a) * dist, h / 2, Math.sin(a) * dist);
    dummy.rotation.set(0, -a + (i % 2) * 0.35, 0);
    dummy.scale.set(w, h, d);
    dummy.updateMatrix();
    instanced.setMatrixAt(i, dummy.matrix);
  }
  instanced.instanceMatrix.needsUpdate = true;
  root.add(instanced);
}

/** Recessed glowing architectural causeways linking all connected districts */
function buildCauseways(
  root: THREE.Group,
  palette: WorldPalette,
  geos: THREE.BufferGeometry[],
) {
  const edges = getUniqueWorldEdges();
  for (const { from, to } of edges) {
    const dx = to.position.x - from.position.x;
    const dz = to.position.z - from.position.z;
    const len = Math.hypot(dx, dz);
    const angle = Math.atan2(dx, dz);
    const mx = (from.position.x + to.position.x) * 0.5;
    const mz = (from.position.z + to.position.z) * 0.5;

    const slab = new THREE.Mesh(
      track(geos, new THREE.BoxGeometry(1.15, 0.06, Math.max(1, len - 2.0))),
      palette.causeway,
    );
    slab.position.set(mx, 0.03, mz);
    slab.rotation.y = angle;
    slab.receiveShadow = true;
    root.add(slab);

    const rail = new THREE.Mesh(
      track(geos, new THREE.BoxGeometry(0.08, 0.08, Math.max(1, len - 2.4))),
      palette.causewayRail,
    );
    rail.position.set(mx, 0.075, mz);
    rail.rotation.y = angle;
    root.add(rail);
  }
}

export function buildDraftworkWorld(
  palette: WorldPalette,
  particleCount: number,
): BuiltWorld {
  const root = new THREE.Group();
  const geometries: THREE.BufferGeometry[] = [];
  const animated: AnimatedRef[] = [];
  const interactables: THREE.Object3D[] = [];
  const districtGroups = {} as Record<WorldDistrictId, THREE.Group>;
  const beaconRings = {} as Record<WorldDistrictId, THREE.Mesh>;

  // Expansive continuous architectural ground plateau fading seamlessly into FogExp2
  const groundGeo = track(geometries, new THREE.CircleGeometry(145, 72));
  const ground = new THREE.Mesh(groundGeo, palette.ground);
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = 0;
  ground.receiveShadow = true;
  root.add(ground);

  // Outer compass rings engraved onto the world floor
  for (const r of [14, 28, 42]) {
    const compass = new THREE.Mesh(
      track(geometries, new THREE.TorusGeometry(r, 0.045, 6, 96)),
      palette.graphite,
    );
    compass.rotation.x = Math.PI / 2;
    compass.position.y = 0.025;
    root.add(compass);
  }

  buildCauseways(root, palette, geometries);
  buildHorizonMonoliths(root, palette, geometries);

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
    const ring = addPlinth(g, palette, geometries, d.plinthRadius, d.id === 'home' ? 12 : 8);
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
        subtitle: d.subtitle,
        route: d.route,
      },
      {
        radius: d.plinthRadius * 0.92,
        height: d.id === 'home' ? 10.6 : 6.4,
      },
    );
    districtGroups[d.id] = g;
    root.add(g);
  }

  // Dynamic real-data node containers (project monoliths + community network nodes)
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

      const slab = new THREE.Mesh(
        track(projectGeos, new THREE.BoxGeometry(0.68, node.height, 0.42)),
        palette.gunmetal,
      );
      slab.position.y = 0.4 + node.height * 0.5;
      slab.rotation.y = -node.angle;
      slab.castShadow = true;
      g.add(slab);

      const cap = new THREE.Mesh(
        track(projectGeos, new THREE.BoxGeometry(0.7, 0.1, 0.44)),
        palette.electricAccent,
      );
      cap.position.y = 0.4 + node.height + 0.05;
      cap.rotation.y = -node.angle;
      g.add(cap);

      const proxy = new THREE.Mesh(
        track(projectGeos, new THREE.BoxGeometry(1.15, node.height + 0.8, 1.15)),
        palette.hitProxy,
      );
      proxy.position.y = 0.4 + (node.height + 0.8) * 0.5;
      proxy.layers.set(1);
      proxy.userData.entity = {
        kind: 'project',
        id: node.slug,
        label: node.name,
        subtitle: 'Open project workspace',
        route: `/projects/${node.slug}`,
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
      const orb = new THREE.Mesh(
        track(communityGeos, new THREE.OctahedronGeometry(0.32, 0)),
        palette.tealAccent,
      );
      orb.position.set(node.position.x, node.position.y + 0.4, node.position.z);
      dynamicCommunityGroup.add(orb);

      // Tether line connecting contributor node to The Network central relay
      const lineGeo = track(
        communityGeos,
        new THREE.BufferGeometry().setFromPoints([
          new THREE.Vector3(centerDistrict.position.x, 3.85, centerDistrict.position.z),
          new THREE.Vector3(node.position.x, node.position.y + 0.4, node.position.z),
        ]),
      );
      const tether = new THREE.Line(lineGeo, palette.wireLine);
      dynamicCommunityGroup.add(tether);

      if (node.username) {
        const proxy = new THREE.Mesh(
          track(communityGeos, new THREE.SphereGeometry(0.68, 8, 8)),
          palette.hitProxy,
        );
        proxy.position.set(node.position.x, node.position.y + 0.4, node.position.z);
        proxy.layers.set(1);
        proxy.userData.entity = {
          kind: 'community',
          id: node.id,
          label: node.label,
          subtitle: `Open @${node.username} profile`,
          route: `/u/${node.username}`,
        } satisfies WorldEntityMeta;
        dynamicCommunityGroup.add(proxy);
        interactables.push(proxy);
        communityInteractables.push(proxy);
      }
    }
  };

  // Ambient architectural atmospheric dust field
  if (particleCount > 0) {
    const pos = new Float32Array(particleCount * 3);
    for (let i = 0; i < particleCount; i++) {
      const a = (i * 2.39996) % (Math.PI * 2);
      const r = 6 + ((i * 37) % 52);
      pos[i * 3] = Math.cos(a) * r;
      pos[i * 3 + 1] = 1.2 + ((i * 19) % 18);
      pos[i * 3 + 2] = Math.sin(a) * r;
    }
    const ptsGeo = track(geometries, new THREE.BufferGeometry());
    ptsGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const dust = new THREE.Points(ptsGeo, palette.dust);
    root.add(dust);
  }

  return {
    root,
    districtGroups,
    interactables,
    dynamicProjectGroup,
    dynamicCommunityGroup,
    animated,
    beaconRings,
    geometries,
    rebuildProjectNodes,
    rebuildCommunityNodes,
  };
}

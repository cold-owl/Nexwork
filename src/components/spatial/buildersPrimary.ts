import * as THREE from 'three';
import { createSeededRng, type SpatialSceneData, type TierRenderConfig } from '../../lib/spatialEngine';
import { addArchitecturalPlinth, addDustField, type SpatialPalette } from './spatialMaterials';

export interface BuiltSpatialScene {
  root: THREE.Group;
  geometries: THREE.BufferGeometry[];
  cameraPos: [number, number, number];
  cameraTarget: [number, number, number];
  fov: number;
  animate: (elapsed: number, dt: number, ptrX: number, ptrY: number) => void;
}

const _dummy = new THREE.Object3D();
const _vA = new THREE.Vector3();
const _vB = new THREE.Vector3();

/** 1. Dashboard / Home — Signature evolving architectural ecosystem monument */
export function buildDashboardSculpture(
  palette: SpatialPalette,
  tier: TierRenderConfig,
  data: SpatialSceneData,
): BuiltSpatialScene {
  const root = new THREE.Group();
  const geometries: THREE.BufferGeometry[] = [];
  const rand = createSeededRng(data.seed || 'draftwork-ecosystem');
  const seg = Math.max(24, tier.radialSegments);

  addArchitecturalPlinth(root, palette, geometries, { radius: 2.35, y: -1.65, segments: 8 });

  // Central multi-tiered architectural column assembly
  const monument = new THREE.Group();
  root.add(monument);

  const spineGeo = new THREE.CylinderGeometry(0.18, 0.34, 2.3, 6);
  geometries.push(spineGeo);
  const spine = new THREE.Mesh(spineGeo, palette.graphite);
  spine.position.y = -0.35;
  spine.castShadow = true;
  monument.add(spine);

  const coreCrystalGeo = new THREE.OctahedronGeometry(0.56, 0);
  geometries.push(coreCrystalGeo);
  const coreCrystal = new THREE.Mesh(coreCrystalGeo, palette.electricAccent);
  coreCrystal.position.y = 0.25;
  coreCrystal.castShadow = true;
  monument.add(coreCrystal);

  const cageGeo = new THREE.EdgesGeometry(new THREE.OctahedronGeometry(1.02, 0));
  geometries.push(cageGeo);
  const cage = new THREE.LineSegments(cageGeo, palette.accentLine);
  cage.position.y = 0.25;
  monument.add(cage);

  // Two precision intersecting metallic calibration rings
  const outerRingGeo = new THREE.TorusGeometry(2.65, 0.022, 10, seg);
  geometries.push(outerRingGeo);
  const outerRing = new THREE.Mesh(outerRingGeo, palette.gunmetal);
  outerRing.position.y = 0.2;
  outerRing.rotation.x = Math.PI * 0.43;
  outerRing.rotation.y = -Math.PI * 0.14;
  monument.add(outerRing);

  const innerRingGeo = new THREE.TorusGeometry(1.85, 0.018, 10, seg);
  geometries.push(innerRingGeo);
  const innerRing = new THREE.Mesh(innerRingGeo, palette.brushedSilver);
  innerRing.position.y = 0.2;
  innerRing.rotation.x = Math.PI * 0.2;
  innerRing.rotation.z = Math.PI * 0.22;
  monument.add(innerRing);

  // 3 cantilevered architectural fins radiating from the spine
  const finGeo = new THREE.BoxGeometry(0.055, 1.25, 0.34);
  geometries.push(finGeo);
  for (let i = 0; i < 3; i++) {
    const a = (i / 3) * Math.PI * 2;
    const fin = new THREE.Mesh(finGeo, palette.graphite);
    fin.position.set(Math.cos(a) * 0.56, -0.68, Math.sin(a) * 0.56);
    fin.rotation.y = -a + Math.PI / 2;
    fin.rotation.z = 0.08;
    fin.castShadow = true;
    monument.add(fin);
  }

  // Satellites reflecting real project/task counts (instanced)
  const rawCount = Math.max(12, Math.min(36, (data.primaryCount ?? 4) * 3 + (data.secondaryCount ?? 4) + 12));
  const nodeCount = Math.max(8, Math.round(rawCount * tier.instanceFactor));
  const nodePositions: THREE.Vector3[] = [];
  const goldenAngle = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < nodeCount; i++) {
    const y = 1 - (i / Math.max(1, nodeCount - 1)) * 2;
    const rAtY = Math.sqrt(Math.max(0, 1 - y * y));
    const theta = goldenAngle * i + rand() * 0.25;
    const r = i % 3 === 0 ? 1.7 + rand() * 0.3 : 2.35 + rand() * 0.55;
    nodePositions.push(new THREE.Vector3(Math.cos(theta) * rAtY * r, y * r * 0.56 + 0.25, Math.sin(theta) * rAtY * r));
  }

  const nodeGeo = new THREE.OctahedronGeometry(0.085, 0);
  geometries.push(nodeGeo);
  const inst = new THREE.InstancedMesh(nodeGeo, palette.brushedSilver, nodePositions.length);
  nodePositions.forEach((p, idx) => {
    _dummy.position.copy(p);
    _dummy.rotation.set(rand() * Math.PI, rand() * Math.PI, 0);
    _dummy.scale.setScalar(idx % 4 === 0 ? 1.35 : 0.78 + rand() * 0.35);
    _dummy.updateMatrix();
    inst.setMatrixAt(idx, _dummy.matrix);
  });
  inst.computeBoundingSphere();
  monument.add(inst);

  // Architectural tension lines
  const neutralVerts: number[] = [];
  const accentVerts: number[] = [];
  for (let i = 0; i < nodePositions.length; i++) {
    _vA.copy(nodePositions[i]);
    if (i % 4 === 0) accentVerts.push(0, 0.25, 0, _vA.x, _vA.y, _vA.z);
    for (let j = i + 1; j < nodePositions.length; j++) {
      _vB.copy(nodePositions[j]);
      if (_vA.distanceTo(_vB) < 1.95) {
        if (i % 4 === 0) accentVerts.push(_vA.x, _vA.y, _vA.z, _vB.x, _vB.y, _vB.z);
        else neutralVerts.push(_vA.x, _vA.y, _vA.z, _vB.x, _vB.y, _vB.z);
      }
    }
  }
  const nGeo = new THREE.BufferGeometry();
  nGeo.setAttribute('position', new THREE.Float32BufferAttribute(neutralVerts, 3));
  geometries.push(nGeo);
  monument.add(new THREE.LineSegments(nGeo, palette.wireLine));

  const aGeo = new THREE.BufferGeometry();
  aGeo.setAttribute('position', new THREE.Float32BufferAttribute(accentVerts, 3));
  geometries.push(aGeo);
  monument.add(new THREE.LineSegments(aGeo, palette.accentLine));

  const dust = addDustField(root, palette, geometries, Math.round(90 * tier.particleFactor), rand, 5.2);

  return {
    root,
    geometries,
    cameraPos: [0.4, 0.78, 9.0],
    cameraTarget: [0, -0.15, 0],
    fov: 35,
    animate: (elapsed, _dt, ptrX, ptrY) => {
      monument.rotation.y = elapsed * 0.1 + ptrX * 0.22;
      monument.rotation.x = Math.sin(elapsed * 0.16) * 0.04 + ptrY * 0.1;
      coreCrystal.rotation.y = -elapsed * 0.28;
      cage.rotation.y = elapsed * 0.18;
      innerRing.rotation.z = Math.PI * 0.22 - elapsed * 0.08;
      if (dust) dust.rotation.y = -elapsed * 0.025;
    },
  };
}

/** 2. Projects — Dimensional project environment driven by real maturity, team & task counts */
export function buildProjectEnvironment(
  palette: SpatialPalette,
  tier: TierRenderConfig,
  data: SpatialSceneData,
): BuiltSpatialScene {
  const root = new THREE.Group();
  const geometries: THREE.BufferGeometry[] = [];
  const rand = createSeededRng(data.seed || 'project');
  const stage = Math.max(0, Math.min(2, data.stage ?? 1)); // 0=idea, 1=active, 2=established
  const seg = Math.max(20, tier.radialSegments);

  addArchitecturalPlinth(root, palette, geometries, { radius: 2.1, y: -1.3, segments: 6 });

  const structure = new THREE.Group();
  root.add(structure);

  // Core silhouette evolves with maturity level (idea -> active -> established)
  if (stage === 0) {
    const wireGeo = new THREE.EdgesGeometry(new THREE.IcosahedronGeometry(1.05, 0));
    geometries.push(wireGeo);
    structure.add(new THREE.LineSegments(wireGeo, palette.accentLine));

    const seedGeo = new THREE.OctahedronGeometry(0.36, 0);
    geometries.push(seedGeo);
    const seedMesh = new THREE.Mesh(seedGeo, palette.electricAccent);
    structure.add(seedMesh);
  } else {
    const monolithGeo = new THREE.CylinderGeometry(0.58, 0.72, stage === 2 ? 1.95 : 1.35, 6);
    geometries.push(monolithGeo);
    const monolith = new THREE.Mesh(monolithGeo, palette.graphite);
    monolith.position.y = -0.1;
    monolith.castShadow = true;
    structure.add(monolith);

    const collarGeo = new THREE.TorusGeometry(0.95, 0.04, 10, seg);
    geometries.push(collarGeo);
    const collar = new THREE.Mesh(collarGeo, palette.gunmetal);
    collar.rotation.x = Math.PI / 2;
    collar.position.y = 0.25;
    structure.add(collar);

    const capGeo = new THREE.OctahedronGeometry(0.32, 0);
    geometries.push(capGeo);
    const cap = new THREE.Mesh(capGeo, palette.electricAccent);
    cap.position.y = stage === 2 ? 1.2 : 0.92;
    structure.add(cap);

    if (stage === 2) {
      const armorGeo = new THREE.TorusGeometry(1.48, 0.024, 10, seg);
      geometries.push(armorGeo);
      const armor = new THREE.Mesh(armorGeo, palette.brushedSilver);
      armor.rotation.x = Math.PI * 0.36;
      armor.rotation.y = Math.PI * 0.16;
      structure.add(armor);
    }
  }

  // Task / milestone orbital pylons
  const orbitalCount = Math.max(3, Math.min(12, data.primaryCount ?? 5));
  const pylonGeo = new THREE.BoxGeometry(0.11, 0.42, 0.11);
  geometries.push(pylonGeo);
  const inst = new THREE.InstancedMesh(pylonGeo, palette.brushedSilver, orbitalCount);
  for (let i = 0; i < orbitalCount; i++) {
    const a = (i / orbitalCount) * Math.PI * 2;
    const r = 1.65;
    const y = -0.4 + Math.sin(a * 2 + rand()) * 0.45;
    _dummy.position.set(Math.cos(a) * r, y, Math.sin(a) * r);
    _dummy.rotation.set(0, -a, 0);
    _dummy.scale.set(1, 0.7 + rand() * 0.9, 1);
    _dummy.updateMatrix();
    inst.setMatrixAt(i, _dummy.matrix);
  }
  inst.computeBoundingSphere();
  structure.add(inst);

  // Outer blueprint frame ring
  const frameGeo = new THREE.TorusGeometry(2.15, 0.012, 8, seg);
  geometries.push(frameGeo);
  const frame = new THREE.Mesh(frameGeo, palette.gunmetal);
  frame.rotation.x = Math.PI * 0.5;
  frame.position.y = -0.45;
  structure.add(frame);

  return {
    root,
    geometries,
    cameraPos: [2.8, 1.35, 6.2],
    cameraTarget: [0, 0.05, 0],
    fov: 35,
    animate: (elapsed, _dt, ptrX, ptrY) => {
      structure.rotation.y = elapsed * 0.14 + ptrX * 0.25;
      structure.rotation.x = ptrY * 0.08;
    },
  };
}

/** 3. Discover — Spatial constellation of filtered projects arranged by maturity elevation */
export function buildDiscoverField(
  palette: SpatialPalette,
  tier: TierRenderConfig,
  data: SpatialSceneData,
): BuiltSpatialScene {
  const root = new THREE.Group();
  const geometries: THREE.BufferGeometry[] = [];
  const rand = createSeededRng(data.seed || 'discover-field');
  const seg = Math.max(24, tier.radialSegments);

  // Recessed concentric architectural radar floor
  for (const r of [1.2, 2.2, 3.2]) {
    const ringGeo = new THREE.TorusGeometry(r, 0.012, 8, seg);
    geometries.push(ringGeo);
    const ring = new THREE.Mesh(ringGeo, palette.gunmetal);
    ring.rotation.x = Math.PI / 2;
    ring.position.y = -1.1;
    root.add(ring);
  }

  const field = new THREE.Group();
  root.add(field);

  const items = data.nodes && data.nodes.length > 0
    ? data.nodes.slice(0, 28)
    : Array.from({ length: Math.max(6, Math.min(18, data.primaryCount ?? 10)) }, (_, idx) => ({
        id: `p-${idx}`,
        label: `Node ${idx + 1}`,
        weight: 0.4 + (idx % 3) * 0.3,
        highlighted: idx % 4 === 0,
      }));

  const count = Math.max(4, Math.round(items.length * Math.max(0.65, tier.instanceFactor)));
  const activeItems = items.slice(0, count);
  const blockGeo = new THREE.CylinderGeometry(0.14, 0.18, 1, 6);
  geometries.push(blockGeo);
  const capGeo = new THREE.OctahedronGeometry(0.14, 0);
  geometries.push(capGeo);

  const pillarInst = new THREE.InstancedMesh(blockGeo, palette.graphite, activeItems.length);
  const highlightNodes: THREE.Vector3[] = [];
  const linkVerts: number[] = [];

  activeItems.forEach((item, i) => {
    const angle = (i / activeItems.length) * Math.PI * 2 + rand() * 0.25;
    const radius = 0.95 + (i % 3) * 0.9 + rand() * 0.35;
    const h = 0.45 + (item.weight ?? 0.5) * 1.45;
    const x = Math.cos(angle) * radius;
    const z = Math.sin(angle) * radius;
    _dummy.position.set(x, -1.1 + h / 2, z);
    _dummy.rotation.set(0, angle, 0);
    _dummy.scale.set(1, h, 1);
    _dummy.updateMatrix();
    pillarInst.setMatrixAt(i, _dummy.matrix);

    const top = new THREE.Vector3(x, -1.0 + h + 0.18, z);
    if (i === data.selectedIndex || item.highlighted || i % 3 === 0) highlightNodes.push(top);
    if (i > 0) {
      const prevAngle = ((i - 1) / activeItems.length) * Math.PI * 2;
      const prevR = 0.95 + ((i - 1) % 3) * 0.9;
      linkVerts.push(Math.cos(prevAngle) * prevR, -0.75, Math.sin(prevAngle) * prevR, x, top.y - 0.18, z);
    }
  });
  pillarInst.computeBoundingSphere();
  field.add(pillarInst);

  if (highlightNodes.length > 0) {
    const capInst = new THREE.InstancedMesh(capGeo, palette.electricAccent, highlightNodes.length);
    highlightNodes.forEach((pos, idx) => {
      _dummy.position.copy(pos);
      _dummy.rotation.set(0.3, idx * 0.8, 0);
      _dummy.scale.setScalar(1);
      _dummy.updateMatrix();
      capInst.setMatrixAt(idx, _dummy.matrix);
    });
    capInst.computeBoundingSphere();
    field.add(capInst);
  }

  const lineGeo = new THREE.BufferGeometry();
  lineGeo.setAttribute('position', new THREE.Float32BufferAttribute(linkVerts, 3));
  geometries.push(lineGeo);
  field.add(new THREE.LineSegments(lineGeo, palette.accentLine));

  addDustField(root, palette, geometries, Math.round(60 * tier.particleFactor), rand, 5.5);

  const selectedIdx = typeof data.selectedIndex === 'number' && data.selectedIndex >= 0 && data.selectedIndex < activeItems.length
    ? data.selectedIndex
    : -1;
  if (selectedIdx >= 0) {
    const selAngle = (selectedIdx / activeItems.length) * Math.PI * 2;
    field.rotation.y = -selAngle + Math.PI / 2;
  }

  return {
    root,
    geometries,
    cameraPos: selectedIdx >= 0 ? [0.2, 2.35, 6.2] : [0.3, 2.85, 7.2],
    cameraTarget: [0, -0.45, 0],
    fov: 36,
    animate: (elapsed, _dt, ptrX, ptrY) => {
      if (selectedIdx < 0) {
        field.rotation.y = elapsed * 0.08 + ptrX * 0.2;
      } else {
        field.rotation.y += (ptrX * 0.14 - 0) * 0.02;
      }
      field.rotation.x = ptrY * 0.06;
    },
  };
}

/** 4. Community — Interactive collaboration graph derived from real discussions & authors */
export function buildCommunityNetwork(
  palette: SpatialPalette,
  tier: TierRenderConfig,
  data: SpatialSceneData,
): BuiltSpatialScene {
  const root = new THREE.Group();
  const geometries: THREE.BufferGeometry[] = [];
  const rand = createSeededRng(data.seed || 'community-graph');
  const seg = Math.max(20, tier.radialSegments);

  const graph = new THREE.Group();
  root.add(graph);

  const rawNodes = Math.max(8, Math.min(26, data.primaryCount ?? 12));
  const nodeCount = Math.max(6, Math.round(rawNodes * Math.max(0.65, tier.instanceFactor)));
  const positions: THREE.Vector3[] = [];
  const golden = Math.PI * (3 - Math.sqrt(5));

  for (let i = 0; i < nodeCount; i++) {
    const y = 1 - (i / Math.max(1, nodeCount - 1)) * 2;
    const rY = Math.sqrt(Math.max(0, 1 - y * y));
    const t = golden * i + rand() * 0.3;
    const r = 1.65 + (i % 2) * 0.65;
    positions.push(new THREE.Vector3(Math.cos(t) * rY * r, y * 1.15, Math.sin(t) * rY * r));
  }

  // Central hub collar
  const hubGeo = new THREE.TorusGeometry(0.9, 0.025, 10, seg);
  geometries.push(hubGeo);
  const hub = new THREE.Mesh(hubGeo, palette.gunmetal);
  hub.rotation.x = Math.PI / 2;
  graph.add(hub);

  const nodeGeo = new THREE.DodecahedronGeometry(0.11, 0);
  geometries.push(nodeGeo);
  const accentCount = Math.max(2, Math.floor(nodeCount / 4));
  const neutralInst = new THREE.InstancedMesh(nodeGeo, palette.brushedSilver, nodeCount - accentCount);
  const accentInst = new THREE.InstancedMesh(nodeGeo, palette.electricAccent, accentCount);

  let nIdx = 0;
  let aIdx = 0;
  const links: number[] = [];
  const accentLinks: number[] = [];

  positions.forEach((p, i) => {
    _dummy.position.copy(p);
    _dummy.rotation.set(i * 0.4, i * 0.6, 0);
    const isAccent = i % 4 === 0 && aIdx < accentCount;
    _dummy.scale.setScalar(isAccent ? 1.35 : 0.9);
    _dummy.updateMatrix();
    if (isAccent) {
      accentInst.setMatrixAt(aIdx++, _dummy.matrix);
      accentLinks.push(0, 0, 0, p.x, p.y, p.z);
    } else if (nIdx < nodeCount - accentCount) {
      neutralInst.setMatrixAt(nIdx++, _dummy.matrix);
    }
    for (let j = i + 1; j < positions.length; j++) {
      if (p.distanceTo(positions[j]) < 1.95) {
        if (isAccent) accentLinks.push(p.x, p.y, p.z, positions[j].x, positions[j].y, positions[j].z);
        else links.push(p.x, p.y, p.z, positions[j].x, positions[j].y, positions[j].z);
      }
    }
  });
  neutralInst.computeBoundingSphere();
  accentInst.computeBoundingSphere();
  graph.add(neutralInst, accentInst);

  const lGeo = new THREE.BufferGeometry();
  lGeo.setAttribute('position', new THREE.Float32BufferAttribute(links, 3));
  geometries.push(lGeo);
  graph.add(new THREE.LineSegments(lGeo, palette.wireLine));

  const alGeo = new THREE.BufferGeometry();
  alGeo.setAttribute('position', new THREE.Float32BufferAttribute(accentLinks, 3));
  geometries.push(alGeo);
  graph.add(new THREE.LineSegments(alGeo, palette.accentLine));

  return {
    root,
    geometries,
    cameraPos: [0, 0.55, 6.2],
    cameraTarget: [0, 0, 0],
    fov: 38,
    animate: (elapsed, _dt, ptrX, ptrY) => {
      graph.rotation.y = elapsed * 0.11 + ptrX * 0.25;
      graph.rotation.x = Math.sin(elapsed * 0.18) * 0.05 + ptrY * 0.12;
      hub.rotation.z = elapsed * 0.12;
    },
  };
}

/** 5. Profile — Individual deterministic sculptural identity emblem */
export function buildProfileIdentity(
  palette: SpatialPalette,
  tier: TierRenderConfig,
  data: SpatialSceneData,
): BuiltSpatialScene {
  const root = new THREE.Group();
  const geometries: THREE.BufferGeometry[] = [];
  const rand = createSeededRng(data.seed || 'contributor');
  const seg = Math.max(24, tier.radialSegments);

  addArchitecturalPlinth(root, palette, geometries, { radius: 1.55, y: -1.35, segments: 6 });

  const emblem = new THREE.Group();
  emblem.position.y = 0.05;
  root.add(emblem);

  // Faceted obsidian core shaped uniquely per user seed
  const coreDetail = Math.floor(rand() * 2);
  const coreGeo = coreDetail === 0
    ? new THREE.OctahedronGeometry(0.72, 0)
    : new THREE.DodecahedronGeometry(0.68, 0);
  geometries.push(coreGeo);
  const core = new THREE.Mesh(coreGeo, palette.graphite);
  core.castShadow = true;
  emblem.add(core);

  const innerGeo = new THREE.OctahedronGeometry(0.36, 0);
  geometries.push(innerGeo);
  const inner = new THREE.Mesh(innerGeo, (data.secondaryCount ?? 0) > 0 ? palette.electricAccent : palette.brushedSilver);
  emblem.add(inner);

  // Orbital identity bands proportional to skill & verified work count
  const ringCount = Math.min(3, Math.max(1, 1 + Math.floor((data.primaryCount ?? 2) / 3)));
  const rings: THREE.Mesh[] = [];
  for (let i = 0; i < ringCount; i++) {
    const rGeo = new THREE.TorusGeometry(1.05 + i * 0.28, 0.018, 10, seg);
    geometries.push(rGeo);
    const ring = new THREE.Mesh(rGeo, i === 0 ? palette.brushedSilver : palette.gunmetal);
    ring.rotation.set(rand() * Math.PI, rand() * Math.PI, 0);
    emblem.add(ring);
    rings.push(ring);
  }

  return {
    root,
    geometries,
    cameraPos: [0, 0.55, 6.2],
    cameraTarget: [0, -0.22, 0],
    fov: 35,
    animate: (elapsed, _dt, ptrX, ptrY) => {
      emblem.rotation.y = elapsed * 0.16 + ptrX * 0.25;
      emblem.rotation.x = ptrY * 0.12;
      rings.forEach((r, idx) => {
        r.rotation.z = elapsed * (0.14 + idx * 0.07) * (idx % 2 === 0 ? 1 : -1);
      });
    },
  };
}

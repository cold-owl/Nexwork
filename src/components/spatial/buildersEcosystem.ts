import * as THREE from 'three';
import { computeWalletPlaneMetrics, createSeededRng, type SpatialSceneData, type TierRenderConfig } from '../../lib/spatialEngine';
import { addArchitecturalPlinth, addDustField, type SpatialPalette } from './spatialMaterials';
import type { BuiltSpatialScene } from './buildersPrimary';

const _dummy = new THREE.Object3D();

/**
 * 6. Wallet — Dimensional economy vault enforcing strict visual separation:
 *    - Central Electric Blue Core: Draft Points (DP — sole spendable currency)
 *    - Lower Gunmetal Monolith Ring: Platform Reputation (PR — non-spendable)
 *    - Ascending Split Arcs: Gaming XP & Nysor XP (progression, not currency)
 *    - Detached Outer Obsidian Plate: Draftwork Commerce (INR/USD, isolated)
 */
export function buildWalletVault(
  palette: SpatialPalette,
  tier: TierRenderConfig,
  data: SpatialSceneData,
): BuiltSpatialScene {
  const root = new THREE.Group();
  const geometries: THREE.BufferGeometry[] = [];
  const seg = Math.max(24, tier.radialSegments);
  const metrics = computeWalletPlaneMetrics(data.economy);

  addArchitecturalPlinth(root, palette, geometries, { radius: 2.3, y: -1.45, segments: 8 });

  const vault = new THREE.Group();
  root.add(vault);

  // Pillar 1 — DP Spendable Core (suspended precision prism)
  const dpHeight = 0.55 + metrics.dpRatio * 0.9;
  const dpGeo = new THREE.OctahedronGeometry(0.46 + metrics.dpRatio * 0.16, 0);
  geometries.push(dpGeo);
  const dpCore = new THREE.Mesh(dpGeo, palette.electricAccent);
  dpCore.position.y = 0.35;
  dpCore.scale.set(1, dpHeight, 1);
  dpCore.castShadow = true;
  vault.add(dpCore);

  const dpFrameGeo = new THREE.EdgesGeometry(new THREE.OctahedronGeometry(0.82, 0));
  geometries.push(dpFrameGeo);
  const dpFrame = new THREE.LineSegments(dpFrameGeo, palette.accentLine);
  dpFrame.position.y = 0.35;
  vault.add(dpFrame);

  // Pillar 2 — PR Non-Spendable Ring (solid machined gunmetal band separated vertically)
  const prRingGeo = new THREE.TorusGeometry(1.38, 0.095, 12, seg);
  geometries.push(prRingGeo);
  const prRing = new THREE.Mesh(prRingGeo, palette.mutedAccent);
  prRing.rotation.x = Math.PI / 2;
  prRing.position.y = -0.58;
  vault.add(prRing);

  const prShieldGeo = new THREE.TorusGeometry(1.52, 0.018, 8, seg);
  geometries.push(prShieldGeo);
  const prShield = new THREE.Mesh(prShieldGeo, palette.brushedSilver);
  prShield.rotation.x = Math.PI / 2;
  prShield.position.y = -0.58;
  vault.add(prShield);

  // Progression Arcs — Gaming XP (left arc) & Nysor XP (right arc)
  const gameArcGeo = new THREE.TorusGeometry(2.05, 0.036, 10, Math.max(16, Math.round(seg * 0.5)), Math.PI * (0.3 + metrics.gamingRatio * 0.45));
  geometries.push(gameArcGeo);
  const gameArc = new THREE.Mesh(gameArcGeo, palette.brushedSilver);
  gameArc.rotation.set(Math.PI * 0.42, 0, Math.PI * 0.65);
  vault.add(gameArc);

  const nysorArcGeo = new THREE.TorusGeometry(2.05, 0.036, 10, Math.max(16, Math.round(seg * 0.5)), Math.PI * (0.3 + metrics.nysorRatio * 0.45));
  geometries.push(nysorArcGeo);
  const nysorArc = new THREE.Mesh(nysorArcGeo, palette.gunmetal);
  nysorArc.rotation.set(Math.PI * 0.42, 0, -Math.PI * 0.35);
  vault.add(nysorArc);

  // Detached Real-Money Commerce Plane (explicitly separated to the rear right)
  const commGeo = new THREE.BoxGeometry(0.95, 0.06, 0.62);
  geometries.push(commGeo);
  const commPlate = new THREE.Mesh(commGeo, metrics.hasCommerce ? palette.brushedSilver : palette.obsidian);
  commPlate.position.set(1.95, -0.95, -0.95);
  commPlate.rotation.y = -0.45;
  vault.add(commPlate);

  const commEdgeGeo = new THREE.EdgesGeometry(commGeo);
  geometries.push(commEdgeGeo);
  const commEdge = new THREE.LineSegments(commEdgeGeo, palette.wireLine);
  commEdge.position.copy(commPlate.position);
  commEdge.rotation.copy(commPlate.rotation);
  vault.add(commEdge);

  const ft = data.focusTarget ?? 'overview';
  const cameraMap: Record<string, { pos: [number, number, number]; target: [number, number, number] }> = {
    overview: { pos: [0.55, 1.5, 7.6], target: [0.1, -0.35, 0] },
    dp: { pos: [0.15, 0.72, 5.2], target: [0, 0.28, 0] },
    reputation: { pos: [-1.4, 0.95, 6.4], target: [0, -0.58, 0] },
    pr: { pos: [-1.4, 0.95, 6.4], target: [0, -0.58, 0] },
    gaming: { pos: [-2.8, 1.9, 6.6], target: [-0.45, -0.1, 0] },
    nysor: { pos: [2.8, 1.9, 6.6], target: [0.45, -0.1, 0] },
    commerce: { pos: [3.2, 0.65, 4.9], target: [1.65, -0.85, -0.75] },
    timeline: { pos: [0.55, 1.5, 7.6], target: [0.1, -0.35, 0] },
  };
  const view = cameraMap[ft] ?? cameraMap.overview;

  return {
    root,
    geometries,
    cameraPos: view.pos,
    cameraTarget: view.target,
    fov: 35,
    animate: (elapsed, _dt, ptrX, ptrY) => {
      vault.rotation.y = (ft === 'overview' || ft === 'timeline' ? elapsed * 0.09 : Math.sin(elapsed * 0.3) * 0.14) + ptrX * 0.2;
      vault.rotation.x = ptrY * 0.07;
      dpCore.rotation.y = -elapsed * (ft === 'dp' ? 0.65 : 0.32);
      dpFrame.rotation.y = elapsed * 0.18;
      prRing.rotation.z = elapsed * (ft === 'reputation' || ft === 'pr' ? 0.16 : 0.06);
    },
  };
}

/** 7. Gaming — Spatial arena & tiered progression pylons reflecting real level & tracks */
export function buildGamingArena(
  palette: SpatialPalette,
  tier: TierRenderConfig,
  data: SpatialSceneData,
): BuiltSpatialScene {
  const root = new THREE.Group();
  const geometries: THREE.BufferGeometry[] = [];
  const rand = createSeededRng(data.seed || 'gaming-arena');
  const seg = Math.max(20, tier.radialSegments);

  addArchitecturalPlinth(root, palette, geometries, { radius: 2.5, y: -1.2, segments: 8 });

  const arena = new THREE.Group();
  root.add(arena);

  // Arena perimeter track ring
  const trackGeo = new THREE.TorusGeometry(2.05, 0.05, 10, 8);
  geometries.push(trackGeo);
  const track = new THREE.Mesh(trackGeo, palette.gunmetal);
  track.rotation.x = Math.PI / 2;
  track.position.y = -0.98;
  arena.add(track);

  // 8 ascending track pylons representing competitive engineering progression
  const level = Math.max(1, data.primaryCount ?? 3);
  const pylonGeo = new THREE.BoxGeometry(0.24, 1, 0.24);
  geometries.push(pylonGeo);
  const capGeo = new THREE.BoxGeometry(0.26, 0.06, 0.26);
  geometries.push(capGeo);
  const pylonInst = new THREE.InstancedMesh(pylonGeo, palette.graphite, 8);
  const capInst = new THREE.InstancedMesh(capGeo, palette.electricAccent, 8);

  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2;
    const active = i < Math.min(8, Math.max(2, level));
    const h = active ? 0.55 + (i * 0.19) + rand() * 0.1 : 0.28;
    const x = Math.cos(a) * 1.68;
    const z = Math.sin(a) * 1.68;
    _dummy.position.set(x, -1.0 + h / 2, z);
    _dummy.rotation.set(0, -a, 0);
    _dummy.scale.set(1, h, 1);
    _dummy.updateMatrix();
    pylonInst.setMatrixAt(i, _dummy.matrix);

    _dummy.position.set(x, -1.0 + h + 0.04, z);
    _dummy.scale.setScalar(active ? 1 : 0.001);
    _dummy.updateMatrix();
    capInst.setMatrixAt(i, _dummy.matrix);
  }
  pylonInst.computeBoundingSphere();
  capInst.computeBoundingSphere();
  arena.add(pylonInst, capInst);

  // Central arena beacon
  const beaconGeo = new THREE.OctahedronGeometry(0.52, 0);
  geometries.push(beaconGeo);
  const beacon = new THREE.Mesh(beaconGeo, palette.brushedSilver);
  beacon.position.y = 0.2;
  arena.add(beacon);

  const haloGeo = new THREE.TorusGeometry(0.95, 0.018, 8, seg);
  geometries.push(haloGeo);
  const halo = new THREE.Mesh(haloGeo, palette.electricAccent);
  halo.rotation.x = Math.PI * 0.35;
  halo.position.y = 0.2;
  arena.add(halo);

  addDustField(root, palette, geometries, Math.round(50 * tier.particleFactor), rand, 5.0);

  return {
    root,
    geometries,
    cameraPos: [0, 2.3, 6.9],
    cameraTarget: [0, -0.38, 0],
    fov: 36,
    animate: (elapsed, _dt, ptrX, ptrY) => {
      arena.rotation.y = elapsed * 0.1 + ptrX * 0.22;
      arena.rotation.x = ptrY * 0.06;
      beacon.rotation.y = -elapsed * 0.28;
      halo.rotation.z = elapsed * 0.22;
    },
  };
}

/** 8. Nysor — Immersive stepped sanctuary / citadel rings ascending from Recruit to Steward */
export function buildNysorWorld(
  palette: SpatialPalette,
  tier: TierRenderConfig,
  data: SpatialSceneData,
): BuiltSpatialScene {
  const root = new THREE.Group();
  const geometries: THREE.BufferGeometry[] = [];
  const rand = createSeededRng(data.seed || 'nysor-citadel');
  const stage = Math.max(0, Math.min(5, data.stage ?? 1)); // rank tier 0..5
  const seg = Math.max(24, tier.radialSegments);

  const citadel = new THREE.Group();
  root.add(citadel);

  // 5 concentric stepped architectural terraces rising with contributor rank
  for (let i = 0; i < 5; i++) {
    const r = 2.2 - i * 0.34;
    const h = 0.18;
    const y = -1.15 + i * 0.32;
    const stepGeo = new THREE.CylinderGeometry(r * 0.96, r, h, 8);
    geometries.push(stepGeo);
    const active = i <= stage;
    const mesh = new THREE.Mesh(stepGeo, active ? palette.graphite : palette.obsidian);
    mesh.position.y = y;
    mesh.receiveShadow = true;
    citadel.add(mesh);

    const trimGeo = new THREE.TorusGeometry(r * 0.98, 0.014, 8, seg);
    geometries.push(trimGeo);
    const trim = new THREE.Mesh(trimGeo, active ? palette.electricAccent : palette.gunmetal);
    trim.rotation.x = Math.PI / 2;
    trim.position.y = y + h / 2 + 0.01;
    citadel.add(trim);
  }

  // Crown spire at summit
  const spireGeo = new THREE.ConeGeometry(0.32, 1.15, 6);
  geometries.push(spireGeo);
  const spire = new THREE.Mesh(spireGeo, palette.brushedSilver);
  spire.position.y = 0.95;
  spire.castShadow = true;
  citadel.add(spire);

  const shadowGeo = new THREE.PlaneGeometry(6.2, 6.2);
  geometries.push(shadowGeo);
  const shadow = new THREE.Mesh(shadowGeo, palette.contactShadow);
  shadow.rotation.x = -Math.PI / 2;
  shadow.position.y = -1.26;
  citadel.add(shadow);

  addDustField(root, palette, geometries, Math.round(70 * tier.particleFactor), rand, 5.2);

  return {
    root,
    geometries,
    cameraPos: [2.8, 1.8, 6.7],
    cameraTarget: [0, -0.34, 0],
    fov: 35,
    animate: (elapsed, _dt, ptrX, ptrY) => {
      citadel.rotation.y = elapsed * 0.08 + ptrX * 0.24;
      citadel.rotation.x = ptrY * 0.07;
      spire.rotation.y = -elapsed * 0.25;
    },
  };
}

/** 9. Settings — Precision machined calibration instrument reacting to active Quality Tier */
export function buildSettingsControl(
  palette: SpatialPalette,
  tier: TierRenderConfig,
  data: SpatialSceneData,
): BuiltSpatialScene {
  const root = new THREE.Group();
  const geometries: THREE.BufferGeometry[] = [];
  const seg = Math.max(24, tier.radialSegments);

  const dial = new THREE.Group();
  root.add(dial);

  const outerGeo = new THREE.TorusGeometry(1.72, 0.14, 14, seg);
  geometries.push(outerGeo);
  const outer = new THREE.Mesh(outerGeo, palette.obsidian);
  dial.add(outer);

  const midGeo = new THREE.TorusGeometry(1.22, 0.04, 10, seg);
  geometries.push(midGeo);
  const mid = new THREE.Mesh(midGeo, palette.brushedSilver);
  mid.position.z = 0.08;
  dial.add(mid);

  const coreGeo = new THREE.CylinderGeometry(0.68, 0.72, 0.28, 32);
  geometries.push(coreGeo);
  const core = new THREE.Mesh(coreGeo, palette.graphite);
  core.rotation.x = Math.PI / 2;
  core.position.z = 0.04;
  dial.add(core);

  // Calibrated tick marks around the perimeter
  const tickGeo = new THREE.BoxGeometry(0.04, 0.18, 0.06);
  geometries.push(tickGeo);
  const tickInst = new THREE.InstancedMesh(tickGeo, palette.electricAccent, 12);
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2;
    _dummy.position.set(Math.cos(a) * 1.48, Math.sin(a) * 1.48, 0.12);
    _dummy.rotation.set(0, 0, a - Math.PI / 2);
    _dummy.scale.set(1, i % 3 === 0 ? 1.35 : 0.75, 1);
    _dummy.updateMatrix();
    tickInst.setMatrixAt(i, _dummy.matrix);
  }
  tickInst.computeBoundingSphere();
  dial.add(tickInst);

  // Indicator needle angles correspond to tier preview: lite (left), balanced (top), full (right)
  const preview = data.previewTier ?? tier.tier;
  const targetAngle = preview === 'lite' ? 0.65 : preview === 'balanced' ? 0 : -0.65;
  const needleGeo = new THREE.BoxGeometry(0.055, 1.12, 0.06);
  geometries.push(needleGeo);
  const needle = new THREE.Mesh(needleGeo, palette.electricAccent);
  needle.position.set(0, 0, 0.22);
  needle.rotation.z = targetAngle;
  dial.add(needle);

  return {
    root,
    geometries,
    cameraPos: [0, 0.1, 7.6],
    cameraTarget: [0, -0.22, 0],
    fov: 38,
    animate: (elapsed, _dt, ptrX, ptrY) => {
      dial.rotation.y = Math.sin(elapsed * 0.25) * 0.12 + ptrX * 0.22;
      dial.rotation.x = ptrY * 0.14;
      mid.rotation.z = elapsed * 0.08;
    },
  };
}

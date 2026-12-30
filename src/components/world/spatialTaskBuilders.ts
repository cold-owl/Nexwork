import * as THREE from 'three';
import {
  TASK_REGION_SPECS,
  computeTaskCourtLayout,
  getRelatedTaskIds,
  matchesTaskCourtFilter,
  type TaskCourtFilter,
  type TaskCourtLayout,
  type TaskCourtNode,
  type TaskRegionId,
} from '../../lib/spatialTaskCourt';
import type { SanctuarySceneData, SanctuarySelection } from '../../lib/projectSanctuary';
import type { WorldEntityMeta } from './worldBuilders';
import { createTaskArtifactFaceTexture } from './spatialTaskTextures';

export interface TaskCourtMaterials {
  obsidianMatte: THREE.Material;
  nightVioletMatte: THREE.Material;
  brushedSilver: THREE.Material;
  silverGlow: THREE.Material;
  neonVioletGlow: THREE.Material;
  hitProxy: THREE.Material;
  toonGradient?: THREE.DataTexture | null;
}

interface TaskArtifactInstance {
  id: string;
  group: THREE.Group;
  bladePivot: THREE.Group;
  spine: THREE.Mesh;
  faceMesh: THREE.Mesh;
  faceMat: THREE.MeshToonMaterial;
  faceTex: THREE.CanvasTexture;
  faceKey: string;
  crestBar: THREE.Mesh;
  bodyMesh: THREE.Mesh;
  selRing: THREE.Mesh;
  blockerBracket: THREE.Mesh;
  proxy: THREE.Mesh;
  targetPos: THREE.Vector3;
  targetRotY: number;
  targetTiltX: number;
  targetScale: number;
  currentScale: number;
  targetLift: number;
  currentLift: number;
  currentTiltX: number;
}

interface DependencyEdgeInstance {
  id: string;
  taskId: string;
  dependsOnTaskId: string;
  resolved: boolean;
  mesh: THREE.Mesh;
  cone: THREE.Mesh;
}

interface TerraceHandle {
  group: THREE.Group;
  pad: THREE.Mesh;
  trim: THREE.Mesh;
  stepBar: THREE.Mesh;
  proxy: THREE.Mesh;
  baseDepth: number;
  elevation: number;
}

export interface SpatialTaskCourtHandle {
  group: THREE.Group;
  getLayout: () => TaskCourtLayout | null;
  sync: (
    data: SanctuarySceneData | null,
    selection: SanctuarySelection | null,
    focusedRegion: TaskRegionId | null,
    filter: TaskCourtFilter,
    theme: 'dark' | 'light',
    reducedMotion: boolean,
  ) => void;
  updateSelectionAndFilter: (
    selection: SanctuarySelection | null,
    focusedRegion: TaskRegionId | null,
    filter: TaskCourtFilter,
    theme: 'dark' | 'light',
  ) => void;
  animate: (dt: number, reducedMotion: boolean) => boolean;
  dispose: () => void;
}

const _tmpVec = new THREE.Vector3();

function createRoundedRectShape(width: number, height: number, radius: number): THREE.Shape {
  const s = new THREE.Shape();
  const hw = width * 0.5;
  const hh = height * 0.5;
  const r = Math.min(radius, hw * 0.48, hh * 0.48);
  s.moveTo(-hw + r, -hh);
  s.lineTo(hw - r, -hh);
  s.quadraticCurveTo(hw, -hh, hw, -hh + r);
  s.lineTo(hw, hh - r);
  s.quadraticCurveTo(hw, hh, hw - r, hh);
  s.lineTo(-hw + r, hh);
  s.quadraticCurveTo(-hw, hh, -hw, hh - r);
  s.lineTo(-hw, -hh + r);
  s.quadraticCurveTo(-hw, -hh, -hw + r, -hh);
  return s;
}

/** Rounded beveled terrace slab rotated cleanly onto XZ plane sitting from y=0 to y=height */
function createTerraceSlabGeometry(width: number, depth: number, height: number, radius: number): THREE.BufferGeometry {
  const bevel = Math.min(0.022, height * 0.25);
  const coreDepth = Math.max(0.015, height - bevel * 2);
  const shape = createRoundedRectShape(width - bevel * 2, depth - bevel * 2, Math.max(0.06, radius - bevel));
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: coreDepth,
    bevelEnabled: true,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: 3,
    curveSegments: 12,
  });
  geo.rotateX(-Math.PI / 2);
  geo.computeBoundingBox();
  if (geo.boundingBox) {
    geo.translate(0, -geo.boundingBox.min.y, 0);
  }
  geo.computeVertexNormals();
  return geo;
}

/** Hollow rounded-rectangle perimeter inlay ring sitting flat atop a terrace */
function createTerraceTrimRingGeometry(width: number, depth: number, radius: number, borderW: number): THREE.BufferGeometry {
  const outer = createRoundedRectShape(width + borderW, depth + borderW, radius + borderW * 0.4);
  const innerW = width - borderW;
  const innerD = depth - borderW;
  const innerR = Math.max(0.04, radius - borderW * 0.5);
  const hw = innerW * 0.5;
  const hh = innerD * 0.5;
  const hole = new THREE.Path();
  hole.moveTo(-hw + innerR, -hh);
  hole.lineTo(hw - innerR, -hh);
  hole.quadraticCurveTo(hw, -hh, hw, -hh + innerR);
  hole.lineTo(hw, hh - innerR);
  hole.quadraticCurveTo(hw, hh, hw - innerR, hh);
  hole.lineTo(-hw + innerR, hh);
  hole.quadraticCurveTo(-hw, hh, -hw, hh - innerR);
  hole.lineTo(-hw, -hh + innerR);
  hole.quadraticCurveTo(-hw, -hh, -hw + innerR, -hh);
  outer.holes.push(hole);

  const geo = new THREE.ExtrudeGeometry(outer, {
    depth: 0.012,
    bevelEnabled: true,
    bevelThickness: 0.004,
    bevelSize: 0.004,
    bevelSegments: 2,
    curveSegments: 12,
  });
  geo.rotateX(-Math.PI / 2);
  geo.computeBoundingBox();
  if (geo.boundingBox) {
    geo.translate(0, -geo.boundingBox.min.y, 0);
  }
  geo.computeVertexNormals();
  return geo;
}

/** Sleek beveled rounded-corner anodized display housing centered at origin */
function createBeveledBladeGeometry(width: number, height: number, depth: number, radius: number): THREE.BufferGeometry {
  const bevel = 0.016;
  const core = Math.max(0.014, depth - bevel * 2);
  const shape = createRoundedRectShape(width - bevel * 2, height - bevel * 2, Math.max(0.02, radius - bevel));
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: core,
    bevelEnabled: true,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: 3,
    curveSegments: 10,
  });
  geo.center();
  geo.computeVertexNormals();
  return geo;
}

/** Rounded display face plane with normalized [0..1] UVs */
function createRoundedFaceGeometry(width: number, height: number, radius: number): THREE.BufferGeometry {
  const shape = createRoundedRectShape(width, height, radius);
  const geo = new THREE.ShapeGeometry(shape, 10);
  const pos = geo.attributes.position as THREE.BufferAttribute;
  const uv = geo.attributes.uv as THREE.BufferAttribute;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    const y = pos.getY(i);
    uv.setXY(i, x / width + 0.5, y / height + 0.5);
  }
  uv.needsUpdate = true;
  geo.computeVertexNormals();
  return geo;
}

/** Tapered machined pedestal shaft profile (unit height y ∈ [-0.5, 0.5]) */
function createSculptedSpineGeometry(): THREE.BufferGeometry {
  const pts = [
    new THREE.Vector2(0.068, -0.5),
    new THREE.Vector2(0.056, -0.44),
    new THREE.Vector2(0.036, -0.25),
    new THREE.Vector2(0.031, 0.0),
    new THREE.Vector2(0.034, 0.3),
    new THREE.Vector2(0.052, 0.45),
    new THREE.Vector2(0.06, 0.5),
  ];
  const geo = new THREE.LatheGeometry(pts, 18);
  geo.computeVertexNormals();
  return geo;
}

function makeFaceKey(node: TaskCourtNode, theme: string, selected: boolean, dimmed: boolean): string {
  return [
    node.id,
    node.title,
    node.status,
    node.priority,
    node.assignedUserName ?? '',
    node.milestoneDueDate ?? '',
    node.milestoneTitle ?? '',
    node.blocked ? node.incompleteBlockerCount : 0,
    node.blockerIds.length,
    node.dependentIds.length,
    theme,
    selected ? 1 : 0,
    dimmed ? 1 : 0,
  ].join('|');
}

/**
 * Builds and manages the persistent 4-region Spatial Task Court inside the Projects Sanctuary.
 * Sculpted rounded beveled stone terraces, hollow metallic perimeter inlays, lathed pedestal stems,
 * and beveled anodized display cradles with zero harsh card boxes or legacy decals.
 */
export function createSpatialTaskCourtController(
  palette: TaskCourtMaterials,
  projectsOrigin: { x: number; y: number; z: number },
  registerInteractable: (obj: THREE.Object3D) => void,
  unregisterInteractable: (obj: THREE.Object3D) => void,
  maxAnisotropy: number,
): SpatialTaskCourtHandle {
  const group = new THREE.Group();
  const staticGeos: THREE.BufferGeometry[] = [];
  const staticMats: THREE.Material[] = [];

  const terraceGroup = new THREE.Group();
  const artifactGroup = new THREE.Group();
  const edgeGroup = new THREE.Group();
  group.add(terraceGroup, edgeGroup, artifactGroup);

  const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
    staticGeos.push(g);
    return g;
  };

  // Sculpted shared artifact sub-part geometries
  const plinthGeo = trackGeo(new THREE.CylinderGeometry(0.32, 0.37, 0.048, 24));
  plinthGeo.scale(1.26, 1, 0.88);
  const collarGeo = trackGeo(new THREE.CylinderGeometry(0.082, 0.122, 0.042, 20));
  const spineGeo = trackGeo(createSculptedSpineGeometry());
  const yokeGeo = trackGeo(new THREE.BoxGeometry(0.24, 0.045, 0.095));

  const bladeW = 1.08;
  const bladeH = 0.78;
  const bladeBodyGeo = trackGeo(createBeveledBladeGeometry(bladeW, bladeH, 0.068, 0.065));
  const faceGeo = trackGeo(createRoundedFaceGeometry(bladeW - 0.075, bladeH - 0.075, 0.045));
  const crestGeo = trackGeo(createBeveledBladeGeometry(bladeW * 0.44, 0.024, 0.056, 0.012));
  const bracketGeo = trackGeo(createBeveledBladeGeometry(bladeW * 0.56, 0.032, 0.064, 0.014));
  const ringGeo = trackGeo(new THREE.TorusGeometry(0.47, 0.014, 10, 40));
  ringGeo.scale(1.18, 0.88, 1);
  const proxyGeo = trackGeo(new THREE.BoxGeometry(1.22, 1.72, 0.82));
  const arrowGeo = trackGeo(new THREE.ConeGeometry(0.044, 0.13, 10));

  // Unified cel-shaded architectural materials (mineral slate/indigo, restrained iris only on focus/selection)
  const toonGrad = palette.toonGradient ?? undefined;
  const terraceDeckMat = new THREE.MeshToonMaterial({
    gradientMap: toonGrad,
    color: 0x3f4759,
  });
  const terraceFocusMat = new THREE.MeshToonMaterial({
    gradientMap: toonGrad,
    color: 0x4f4a78,
  });
  const terraceDoneMat = new THREE.MeshToonMaterial({
    gradientMap: toonGrad,
    color: 0x334742,
  });
  const trimIdleMat = new THREE.MeshToonMaterial({
    gradientMap: toonGrad,
    color: 0x736c82,
  });
  const trimFocusMat = new THREE.MeshToonMaterial({
    gradientMap: toonGrad,
    color: 0x6448b5,
    emissive: 0x5c47a8,
    emissiveIntensity: 0.42,
  });
  const depActiveMat = new THREE.MeshToonMaterial({
    gradientMap: toonGrad,
    color: 0x6a58a8,
    emissive: 0x4f46b8,
    emissiveIntensity: 0.28,
    transparent: true,
    opacity: 0.58,
  });
  const depQuietMat = new THREE.MeshToonMaterial({
    gradientMap: toonGrad,
    color: 0x647087,
    transparent: true,
    opacity: 0.22,
  });
  const depResolvedMat = new THREE.MeshToonMaterial({
    gradientMap: toonGrad,
    color: 0x8b95a8,
    transparent: true,
    opacity: 0.3,
  });
  const depDimMat = new THREE.MeshToonMaterial({
    gradientMap: toonGrad,
    color: 0x4f5668,
    transparent: true,
    opacity: 0.1,
  });
  const depHighlightMat = new THREE.MeshToonMaterial({
    gradientMap: toonGrad,
    color: 0x8f9bff,
    emissive: 0x5d68db,
    emissiveIntensity: 0.56,
    transparent: true,
    opacity: 0.92,
  });
  const blockedBracketMat = new THREE.MeshToonMaterial({
    gradientMap: toonGrad,
    color: 0xb0485c,
    emissive: 0x7d293a,
    emissiveIntensity: 0.24,
  });

  staticMats.push(
    terraceDeckMat,
    terraceFocusMat,
    terraceDoneMat,
    trimIdleMat,
    trimFocusMat,
    depActiveMat,
    depQuietMat,
    depResolvedMat,
    depDimMat,
    depHighlightMat,
    blockedBracketMat,
  );

  // Build 4 sculpted rounded-corner terraced status courts
  const terraces = new Map<TaskRegionId, TerraceHandle>();
  const terraceProxies: THREE.Mesh[] = [];

  for (const spec of TASK_REGION_SPECS) {
    const tg = new THREE.Group();
    tg.position.set(spec.center.x, 0, spec.center.z);
    tg.rotation.y = spec.rotationY;

    const padH = Math.max(0.08, spec.elevation);
    const pad = new THREE.Mesh(
      trackGeo(createTerraceSlabGeometry(spec.width, spec.depth, padH, 0.28)),
      spec.id === 'completed' ? terraceDoneMat : terraceDeckMat,
    );
    pad.receiveShadow = true;
    pad.castShadow = true;
    tg.add(pad);

    // True hollow rounded perimeter metallic inlay frame (never covers deck surface)
    const trim = new THREE.Mesh(
      trackGeo(createTerraceTrimRingGeometry(spec.width - 0.08, spec.depth - 0.08, 0.24, 0.055)),
      trimIdleMat,
    );
    trim.position.y = padH - 0.002;
    tg.add(trim);

    // Sleek front datum index rail
    const stepBar = new THREE.Mesh(
      trackGeo(createBeveledBladeGeometry(spec.width * 0.42, 0.018, 0.044, 0.01)),
      palette.brushedSilver,
    );
    stepBar.rotation.x = Math.PI / 2;
    stepBar.position.set(0, padH + 0.008, spec.depth * 0.5 - 0.16);
    tg.add(stepBar);

    const proxy = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(spec.width, 0.28, spec.depth)),
      palette.hitProxy,
    );
    proxy.position.y = padH * 0.5 + 0.1;
    proxy.layers.set(1);
    proxy.userData.entity = {
      kind: 'sanctuary',
      id: `region:${spec.id}`,
      label: spec.label,
      subtitle: spec.description,
      route: '?tab=tasks',
      zone: 'tasks',
      entityType: 'none',
    } satisfies WorldEntityMeta;
    tg.add(proxy);
    terraceProxies.push(proxy);

    terraceGroup.add(tg);
    terraces.set(spec.id, {
      group: tg,
      pad,
      trim,
      stepBar,
      proxy,
      baseDepth: spec.depth,
      elevation: padH,
    });
  }

  // Quiet flush metallic conduit arcs connecting Backlog -> Active -> Review -> Done
  for (let i = 0; i < TASK_REGION_SPECS.length - 1; i++) {
    const a = TASK_REGION_SPECS[i];
    const b = TASK_REGION_SPECS[i + 1];
    const ax = a.center.x + Math.cos(a.rotationY) * (a.width * 0.48);
    const az = a.center.z - Math.sin(a.rotationY) * (a.width * 0.48);
    const bx = b.center.x - Math.cos(b.rotationY) * (b.width * 0.48);
    const bz = b.center.z + Math.sin(b.rotationY) * (b.width * 0.48);
    const p0 = new THREE.Vector3(ax, Math.max(0.05, a.elevation * 0.55), az);
    const p2 = new THREE.Vector3(bx, Math.max(0.05, b.elevation * 0.55), bz);
    const mid = p0.clone().add(p2).multiplyScalar(0.5);
    mid.y = Math.min(a.elevation, b.elevation) * 0.4 + 0.03;
    const curve = new THREE.QuadraticBezierCurve3(p0, mid, p2);
    const bridge = new THREE.Mesh(
      trackGeo(new THREE.TubeGeometry(curve, 16, 0.018, 10, false)),
      trimIdleMat,
    );
    terraceGroup.add(bridge);
  }

  let currentLayout: TaskCourtLayout | null = null;
  let currentProjectSlug = '';
  let proxiesRegistered = false;
  const artifacts = new Map<string, TaskArtifactInstance>();
  let edgeInstances: DependencyEdgeInstance[] = [];
  let edgeGeos: THREE.BufferGeometry[] = [];

  const clearEdges = () => {
    while (edgeGroup.children.length > 0) edgeGroup.remove(edgeGroup.children[0]);
    while (edgeGeos.length > 0) edgeGeos.pop()?.dispose();
    edgeInstances = [];
  };

  const clearArtifacts = () => {
    artifacts.forEach((inst) => {
      unregisterInteractable(inst.proxy);
      inst.faceTex.dispose();
      inst.faceMat.dispose();
      artifactGroup.remove(inst.group);
    });
    artifacts.clear();
  };

  const syncDeckProxies = (active: boolean) => {
    if (active && !proxiesRegistered) {
      for (const p of terraceProxies) registerInteractable(p);
      proxiesRegistered = true;
    } else if (!active && proxiesRegistered) {
      for (const p of terraceProxies) unregisterInteractable(p);
      proxiesRegistered = false;
    }
  };

  const rebuildEdges = (layout: TaskCourtLayout) => {
    clearEdges();
    const dense = layout.dependencyLinks.length > 24;
    const radius = dense ? 0.01 : 0.016;
    for (const link of layout.dependencyLinks) {
      const start = new THREE.Vector3(link.from.x, link.from.y, link.from.z);
      const end = new THREE.Vector3(link.to.x, link.to.y, link.to.z);
      const mid = start.clone().add(end).multiplyScalar(0.5);
      const dist = start.distanceTo(end);
      mid.y += Math.min(1.5, 0.42 + dist * 0.12);

      const curve = new THREE.QuadraticBezierCurve3(start, mid, end);
      const tubeGeo = new THREE.TubeGeometry(curve, dense ? 14 : 22, radius, 8, false);
      edgeGeos.push(tubeGeo);
      const baseMat = link.resolved ? depResolvedMat : dense ? depQuietMat : depActiveMat;
      const mesh = new THREE.Mesh(tubeGeo, baseMat);
      edgeGroup.add(mesh);

      const conePos = curve.getPoint(0.84);
      const tangent = curve.getTangent(0.84).normalize();
      const cone = new THREE.Mesh(arrowGeo, baseMat);
      cone.scale.setScalar(dense ? 0.72 : 0.9);
      cone.position.copy(conePos);
      cone.quaternion.setFromUnitVectors(_tmpVec.set(0, 1, 0), tangent);
      edgeGroup.add(cone);

      edgeInstances.push({
        id: link.id,
        taskId: link.taskId,
        dependsOnTaskId: link.dependsOnTaskId,
        resolved: link.resolved,
        mesh,
        cone,
      });
    }
  };

  const updateTerraceVisuals = (
    layout: TaskCourtLayout | null,
    focusedRegion: TaskRegionId | null,
    theme: 'dark' | 'light',
  ) => {
    const isDark = theme === 'dark';
    terraceDeckMat.color.setHex(isDark ? 0x110e19 : 0xe5e0ef);
    terraceFocusMat.color.setHex(isDark ? 0x1b132b : 0xdad0ec);
    terraceDoneMat.color.setHex(isDark ? 0x0c0a12 : 0xedeaf4);
    trimIdleMat.color.setHex(isDark ? 0x5c526e : 0x9b90ad);

    for (const spec of TASK_REGION_SPECS) {
      const th = terraces.get(spec.id);
      if (!th) continue;
      const isFocused = focusedRegion === spec.id;
      th.pad.material = isFocused ? terraceFocusMat : spec.id === 'completed' ? terraceDoneMat : terraceDeckMat;
      th.trim.material = isFocused ? trimFocusMat : trimIdleMat;

      // Adapt terrace slab depth cleanly when a region holds many tasks (grow backwards)
      const rLayout = layout?.regions.find((r) => r.id === spec.id);
      const targetDepth = rLayout ? rLayout.effectiveDepth : th.baseDepth;
      const scaleZ = targetDepth / th.baseDepth;
      const zShift = -(targetDepth - th.baseDepth) * 0.5;
      th.pad.scale.z = scaleZ;
      th.pad.position.z = zShift;
      th.trim.scale.z = scaleZ;
      th.trim.position.z = zShift;
      th.proxy.scale.z = scaleZ;
      th.proxy.position.z = zShift;
    }
  };

  const applySelectionAndFilterVisuals = (
    selection: SanctuarySelection | null,
    focusedRegion: TaskRegionId | null,
    filter: TaskCourtFilter,
    theme: 'dark' | 'light',
  ) => {
    if (!currentLayout) return;
    const selectedTaskId =
      selection?.zone === 'tasks' && selection.entityType === 'task' ? selection.entityId : null;
    const selectedNode = selectedTaskId ? currentLayout.nodesById[selectedTaskId] ?? null : null;
    const relatedIds = getRelatedTaskIds(selectedNode, currentLayout.nodes);
    const hasFilter =
      filter.query.trim().length > 0 || filter.priority !== 'all' || filter.onlyBlocked || filter.onlyMine;
    const denseEdges = edgeInstances.length > 24;

    for (const node of currentLayout.nodes) {
      const inst = artifacts.get(node.id);
      if (!inst) continue;

      const isSelected = selectedTaskId === node.id;
      const matchesFilter = matchesTaskCourtFilter(node, filter);
      const isRelated = !selectedNode || relatedIds.has(node.id);
      const isDimmed = (Boolean(selectedNode) && !isRelated) || (hasFilter && !matchesFilter);

      const nextKey = makeFaceKey(node, theme, isSelected, isDimmed);
      if (inst.faceKey !== nextKey) {
        const prevTex = inst.faceTex;
        inst.faceTex = createTaskArtifactFaceTexture(node, theme, maxAnisotropy, {
          selected: isSelected,
          dimmed: isDimmed,
        });
        inst.faceMat.map = inst.faceTex;
        inst.faceMat.emissiveIntensity = isSelected ? 0.24 : isDimmed ? 0.03 : node.status === 'completed' ? 0.08 : 0.14;
        inst.faceMat.needsUpdate = true;
        inst.faceKey = nextKey;
        prevTex.dispose();
      }

      inst.selRing.material = isSelected
        ? trimFocusMat
        : selectedNode && relatedIds.has(node.id)
          ? palette.silverGlow
          : trimIdleMat;
      inst.selRing.scale.set(isSelected ? 1.16 : 1.0, isSelected ? 1.16 : 1.0, 1);
      inst.crestBar.material =
        isSelected
          ? trimFocusMat
          : node.status === 'completed'
            ? trimIdleMat
            : node.priority === 'high'
              ? palette.neonVioletGlow
              : palette.brushedSilver;
      inst.bodyMesh.material = isDimmed
        ? palette.obsidianMatte
        : node.status === 'completed'
          ? palette.obsidianMatte
          : palette.nightVioletMatte;
      inst.blockerBracket.visible = node.blocked;
      inst.targetLift = isSelected ? 0.14 : 0;
    }

    for (const edge of edgeInstances) {
      const touchesSelected =
        Boolean(selectedTaskId) &&
        (edge.taskId === selectedTaskId || edge.dependsOnTaskId === selectedTaskId);
      const mat = selectedTaskId
        ? touchesSelected
          ? depHighlightMat
          : depDimMat
        : edge.resolved
          ? depResolvedMat
          : denseEdges
            ? depQuietMat
            : depActiveMat;
      edge.mesh.material = mat;
      edge.cone.material = mat;
    }

    updateTerraceVisuals(currentLayout, focusedRegion, theme);
  };

  const sync = (
    data: SanctuarySceneData | null,
    selection: SanctuarySelection | null,
    focusedRegion: TaskRegionId | null,
    filter: TaskCourtFilter,
    theme: 'dark' | 'light',
    reducedMotion: boolean,
  ) => {
    if (!data) {
      group.visible = false;
      syncDeckProxies(false);
      clearEdges();
      clearArtifacts();
      currentLayout = null;
      currentProjectSlug = '';
      return;
    }

    group.visible = true;
    syncDeckProxies(true);

    if (currentProjectSlug !== data.slug) {
      clearArtifacts();
      currentProjectSlug = data.slug;
    }

    const layout = computeTaskCourtLayout(
      data.tasks,
      data.taskDependencies ?? [],
      data.milestones,
      projectsOrigin,
    );
    currentLayout = layout;

    const projectRoute = `/projects/${encodeURIComponent(data.slug)}`;
    const liveIds = new Set<string>();

    for (const node of layout.nodes) {
      liveIds.add(node.id);
      let inst = artifacts.get(node.id);
      if (!inst) {
        const g = new THREE.Group();
        g.position.set(node.position.x, node.position.y, node.position.z);
        g.rotation.y = node.rotationY;
        g.scale.setScalar(node.scale);

        const plinth = new THREE.Mesh(plinthGeo, palette.obsidianMatte);
        plinth.position.y = 0.024;
        plinth.receiveShadow = true;
        plinth.castShadow = true;
        g.add(plinth);

        const collar = new THREE.Mesh(collarGeo, palette.brushedSilver);
        collar.position.y = 0.068;
        g.add(collar);

        const spine = new THREE.Mesh(spineGeo, palette.brushedSilver);
        spine.scale.set(1, node.spineHeight, 1);
        spine.position.y = 0.048 + node.spineHeight * 0.5;
        spine.castShadow = true;
        g.add(spine);

        const bladePivot = new THREE.Group();
        bladePivot.position.set(0, 0.048 + node.spineHeight + 0.3, 0);
        bladePivot.rotation.x = node.tiltX;
        g.add(bladePivot);

        const yoke = new THREE.Mesh(yokeGeo, palette.obsidianMatte);
        yoke.position.set(0, -bladeH * 0.48, -0.02);
        bladePivot.add(yoke);

        const bodyMesh = new THREE.Mesh(bladeBodyGeo, palette.nightVioletMatte);
        bodyMesh.castShadow = true;
        bladePivot.add(bodyMesh);

        const faceTex = createTaskArtifactFaceTexture(node, theme, maxAnisotropy);
        const faceMat = new THREE.MeshToonMaterial({
          gradientMap: toonGrad,
          map: faceTex,
          emissive: 0xffffff,
          emissiveMap: faceTex,
          emissiveIntensity: node.status === 'completed' ? 0.08 : 0.14,
        });
        const faceMesh = new THREE.Mesh(faceGeo, faceMat);
        faceMesh.position.z = 0.036;
        bladePivot.add(faceMesh);

        const crestBar = new THREE.Mesh(crestGeo, palette.brushedSilver);
        crestBar.position.set(0, bladeH * 0.5 + 0.008, 0.004);
        bladePivot.add(crestBar);

        const blockerBracket = new THREE.Mesh(bracketGeo, blockedBracketMat);
        blockerBracket.position.set(0, -bladeH * 0.5 - 0.012, 0.012);
        blockerBracket.visible = node.blocked;
        bladePivot.add(blockerBracket);

        const selRing = new THREE.Mesh(ringGeo, trimIdleMat);
        selRing.rotation.x = Math.PI / 2;
        selRing.position.y = 0.014;
        g.add(selRing);

        const proxy = new THREE.Mesh(proxyGeo, palette.hitProxy);
        proxy.position.y = node.spineHeight + 0.3;
        proxy.layers.set(1);
        g.add(proxy);

        registerInteractable(proxy);
        artifactGroup.add(g);

        inst = {
          id: node.id,
          group: g,
          bladePivot,
          spine,
          faceMesh,
          faceMat,
          faceTex,
          faceKey: makeFaceKey(node, theme, false, false),
          crestBar,
          bodyMesh,
          selRing,
          blockerBracket,
          proxy,
          targetPos: new THREE.Vector3(node.position.x, node.position.y, node.position.z),
          targetRotY: node.rotationY,
          targetTiltX: node.tiltX,
          targetScale: node.scale,
          currentScale: node.scale,
          targetLift: 0,
          currentLift: 0,
          currentTiltX: node.tiltX,
        };
        artifacts.set(node.id, inst);
      }

      inst.targetPos.set(node.position.x, node.position.y, node.position.z);
      inst.targetRotY = node.rotationY;
      inst.targetTiltX = node.tiltX;
      inst.targetScale = node.scale;
      inst.spine.scale.set(1, node.spineHeight, 1);
      inst.spine.position.y = 0.048 + node.spineHeight * 0.5;
      inst.bladePivot.position.y = 0.048 + node.spineHeight + 0.3;
      inst.proxy.position.y = node.spineHeight + 0.3;
      inst.proxy.userData.entity = {
        kind: 'sanctuary',
        id: node.id,
        label: node.title,
        subtitle: `${node.status.replace('_', ' ')} · ${node.priority} priority${
          node.assignedUserName ? ` · ${node.assignedUserName}` : ''
        }${node.blocked ? ` · Blocked (${node.incompleteBlockerCount})` : ''}`,
        route: `${projectRoute}?tab=tasks`,
        zone: 'tasks',
        entityType: 'task',
      } satisfies WorldEntityMeta;

      if (reducedMotion) {
        inst.group.position.copy(inst.targetPos);
        inst.group.rotation.y = inst.targetRotY;
        inst.currentScale = inst.targetScale;
        inst.group.scale.setScalar(inst.targetScale);
        inst.currentTiltX = inst.targetTiltX;
        inst.bladePivot.rotation.x = inst.targetTiltX;
      }
    }

    artifacts.forEach((inst, id) => {
      if (!liveIds.has(id)) {
        unregisterInteractable(inst.proxy);
        inst.faceTex.dispose();
        inst.faceMat.dispose();
        artifactGroup.remove(inst.group);
        artifacts.delete(id);
      }
    });

    rebuildEdges(layout);
    applySelectionAndFilterVisuals(selection, focusedRegion, filter, theme);
  };

  const animate = (dt: number, reducedMotion: boolean): boolean => {
    let moving = false;
    const lambda = reducedMotion ? 100 : 6.8;
    artifacts.forEach((inst) => {
      const dist = inst.group.position.distanceTo(inst.targetPos);
      if (dist > 0.004) {
        inst.group.position.x = THREE.MathUtils.damp(inst.group.position.x, inst.targetPos.x, lambda, dt);
        inst.group.position.y = THREE.MathUtils.damp(inst.group.position.y, inst.targetPos.y, lambda, dt);
        inst.group.position.z = THREE.MathUtils.damp(inst.group.position.z, inst.targetPos.z, lambda, dt);
        moving = true;
      }
      if (Math.abs(inst.group.rotation.y - inst.targetRotY) > 0.004) {
        inst.group.rotation.y = THREE.MathUtils.damp(inst.group.rotation.y, inst.targetRotY, lambda, dt);
        moving = true;
      }
      if (Math.abs(inst.currentScale - inst.targetScale) > 0.004) {
        inst.currentScale = THREE.MathUtils.damp(inst.currentScale, inst.targetScale, lambda, dt);
        inst.group.scale.setScalar(inst.currentScale);
        moving = true;
      }
      if (Math.abs(inst.currentTiltX - inst.targetTiltX) > 0.004) {
        inst.currentTiltX = THREE.MathUtils.damp(inst.currentTiltX, inst.targetTiltX, lambda, dt);
        inst.bladePivot.rotation.x = inst.currentTiltX;
        moving = true;
      }
      if (Math.abs(inst.currentLift - inst.targetLift) > 0.003) {
        inst.currentLift = THREE.MathUtils.damp(inst.currentLift, inst.targetLift, 7.5, dt);
        const node = currentLayout?.nodesById[inst.id];
        if (node) {
          inst.bladePivot.position.y = 0.048 + node.spineHeight + 0.3 + inst.currentLift;
        }
        moving = true;
      }
    });
    return moving;
  };

  const dispose = () => {
    syncDeckProxies(false);
    clearEdges();
    clearArtifacts();
    for (const m of staticMats) m.dispose();
    for (const g of staticGeos) g.dispose();
  };

  return {
    group,
    getLayout: () => currentLayout,
    sync,
    updateSelectionAndFilter: applySelectionAndFilterVisuals,
    animate,
    dispose,
  };
}

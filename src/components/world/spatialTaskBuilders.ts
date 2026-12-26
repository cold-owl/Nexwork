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
import type { WorldPalette } from './worldMaterials';
import { createTaskArtifactFaceTexture } from './spatialTaskTextures';

interface TaskArtifactInstance {
  id: string;
  group: THREE.Group;
  bladePivot: THREE.Group;
  spine: THREE.Mesh;
  faceMesh: THREE.Mesh;
  faceMat: THREE.MeshStandardMaterial;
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
 * Uses calm architectural obsidian slabs, restrained electric violet strictly on focus/selection,
 * adaptive depth scaling for up to 100+ tasks, and zero duplicated floor text decals.
 */
export function createSpatialTaskCourtController(
  palette: WorldPalette,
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

  // Shared artifact sub-part geometries (allocated once, reused across every real task)
  const plinthGeo = trackGeo(new THREE.BoxGeometry(0.86, 0.065, 0.56));
  const collarGeo = trackGeo(new THREE.CylinderGeometry(0.11, 0.14, 0.04, 16));
  const spineGeo = trackGeo(new THREE.BoxGeometry(0.085, 1.0, 0.085));
  const bladeBodyGeo = trackGeo(new THREE.BoxGeometry(1.16, 0.86, 0.075));
  const faceGeo = trackGeo(new THREE.PlaneGeometry(1.12, 0.82));
  const crestGeo = trackGeo(new THREE.BoxGeometry(1.18, 0.028, 0.095));
  const bracketGeo = trackGeo(new THREE.BoxGeometry(1.22, 0.045, 0.12));
  const ringGeo = trackGeo(new THREE.TorusGeometry(0.64, 0.018, 8, 36));
  const proxyGeo = trackGeo(new THREE.BoxGeometry(1.36, 1.82, 0.92));
  const arrowGeo = trackGeo(new THREE.ConeGeometry(0.048, 0.14, 8));

  // Calm matte architectural materials (zero constant neon glow wash)
  const terraceDeckMat = new THREE.MeshStandardMaterial({
    color: 0x0d0914,
    roughness: 0.78,
    metalness: 0.18,
  });
  const terraceFocusMat = new THREE.MeshStandardMaterial({
    color: 0x150e23,
    roughness: 0.68,
    metalness: 0.24,
  });
  const terraceDoneMat = new THREE.MeshStandardMaterial({
    color: 0x09070f,
    roughness: 0.86,
    metalness: 0.12,
  });
  const trimIdleMat = new THREE.MeshStandardMaterial({
    color: 0x453b57,
    roughness: 0.48,
    metalness: 0.62,
  });
  const trimFocusMat = new THREE.MeshStandardMaterial({
    color: 0xb46bfa,
    emissive: 0x7629d9,
    emissiveIntensity: 0.72,
    roughness: 0.24,
    metalness: 0.42,
  });
  const depActiveMat = new THREE.MeshStandardMaterial({
    color: 0x9b6ae0,
    emissive: 0x5b21b6,
    emissiveIntensity: 0.42,
    roughness: 0.36,
    metalness: 0.38,
    transparent: true,
    opacity: 0.62,
  });
  const depQuietMat = new THREE.MeshStandardMaterial({
    color: 0x6b5c85,
    roughness: 0.55,
    metalness: 0.3,
    transparent: true,
    opacity: 0.2,
  });
  const depResolvedMat = new THREE.MeshStandardMaterial({
    color: 0x9a90ac,
    roughness: 0.48,
    metalness: 0.55,
    transparent: true,
    opacity: 0.28,
  });
  const depDimMat = new THREE.MeshStandardMaterial({
    color: 0x453b57,
    roughness: 0.8,
    metalness: 0.15,
    transparent: true,
    opacity: 0.08,
  });
  const depHighlightMat = new THREE.MeshStandardMaterial({
    color: 0xd8b4fe,
    emissive: 0xa855f7,
    emissiveIntensity: 1.05,
    roughness: 0.2,
    metalness: 0.4,
    transparent: true,
    opacity: 0.94,
  });
  const blockedBracketMat = new THREE.MeshStandardMaterial({
    color: 0xd66d86,
    emissive: 0x8a2840,
    emissiveIntensity: 0.38,
    roughness: 0.38,
    metalness: 0.48,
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

  // Build 4 persistent terraced status courts (no redundant floor decal text — HTML anchors own labels)
  const terraces = new Map<TaskRegionId, TerraceHandle>();
  const terraceProxies: THREE.Mesh[] = [];

  for (const spec of TASK_REGION_SPECS) {
    const tg = new THREE.Group();
    tg.position.set(spec.center.x, 0, spec.center.z);
    tg.rotation.y = spec.rotationY;

    const padH = Math.max(0.06, spec.elevation);
    const pad = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(spec.width, padH, spec.depth)),
      spec.id === 'completed' ? terraceDoneMat : terraceDeckMat,
    );
    pad.position.y = padH * 0.5;
    pad.receiveShadow = true;
    tg.add(pad);

    // Subtle metallic perimeter hairline (lit with electric violet ONLY when region is focused)
    const trim = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(spec.width + 0.05, 0.014, spec.depth + 0.05)),
      trimIdleMat,
    );
    trim.position.y = padH + 0.002;
    tg.add(trim);

    // Single front architectural step index bar
    const stepBar = new THREE.Mesh(
      trackGeo(new THREE.BoxGeometry(spec.width * 0.52, 0.02, 0.04)),
      palette.brushedSilver,
    );
    stepBar.position.set(0, padH + 0.01, spec.depth * 0.5 - 0.14);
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

  // Quiet brushed-silver progression rails connecting Backlog -> Active -> Review -> Done
  for (let i = 0; i < TASK_REGION_SPECS.length - 1; i++) {
    const a = TASK_REGION_SPECS[i];
    const b = TASK_REGION_SPECS[i + 1];
    const p0 = new THREE.Vector3(a.center.x + Math.cos(a.rotationY) * (a.width * 0.46), a.elevation + 0.02, a.center.z);
    const p2 = new THREE.Vector3(b.center.x - Math.cos(b.rotationY) * (b.width * 0.46), b.elevation + 0.02, b.center.z);
    const mid = p0.clone().add(p2).multiplyScalar(0.5);
    mid.y = Math.max(a.elevation, b.elevation) + 0.03;
    const curve = new THREE.QuadraticBezierCurve3(p0, mid, p2);
    const bridge = new THREE.Mesh(
      trackGeo(new THREE.TubeGeometry(curve, 16, 0.02, 6, false)),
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
    const radius = dense ? 0.011 : 0.018;
    for (const link of layout.dependencyLinks) {
      const start = new THREE.Vector3(link.from.x, link.from.y, link.from.z);
      const end = new THREE.Vector3(link.to.x, link.to.y, link.to.z);
      const mid = start.clone().add(end).multiplyScalar(0.5);
      const dist = start.distanceTo(end);
      mid.y += Math.min(1.65, 0.45 + dist * 0.14);

      const curve = new THREE.QuadraticBezierCurve3(start, mid, end);
      const tubeGeo = new THREE.TubeGeometry(curve, dense ? 14 : 22, radius, 6, false);
      edgeGeos.push(tubeGeo);
      const baseMat = link.resolved ? depResolvedMat : dense ? depQuietMat : depActiveMat;
      const mesh = new THREE.Mesh(tubeGeo, baseMat);
      edgeGroup.add(mesh);

      const conePos = curve.getPoint(0.84);
      const tangent = curve.getTangent(0.84).normalize();
      const cone = new THREE.Mesh(arrowGeo, baseMat);
      cone.scale.setScalar(dense ? 0.72 : 0.92);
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
    terraceDeckMat.color.setHex(isDark ? 0x0d0914 : 0xe5e0ef);
    terraceFocusMat.color.setHex(isDark ? 0x160e26 : 0xdad0ec);
    terraceDoneMat.color.setHex(isDark ? 0x09070f : 0xedeaf4);
    trimIdleMat.color.setHex(isDark ? 0x453b57 : 0x9b90ad);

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
        inst.faceMat.emissiveIntensity = isSelected ? 0.28 : isDimmed ? 0.03 : node.status === 'completed' ? 0.08 : 0.14;
        inst.faceMat.needsUpdate = true;
        inst.faceKey = nextKey;
        prevTex.dispose();
      }

      inst.selRing.material = isSelected
        ? trimFocusMat
        : selectedNode && relatedIds.has(node.id)
          ? palette.silverGlow
          : trimIdleMat;
      inst.selRing.scale.setScalar(isSelected ? 1.18 : 1.0);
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
        plinth.position.y = 0.032;
        plinth.receiveShadow = true;
        g.add(plinth);

        const collar = new THREE.Mesh(collarGeo, palette.brushedSilver);
        collar.position.y = 0.08;
        g.add(collar);

        const spine = new THREE.Mesh(spineGeo, palette.obsidianMatte);
        spine.scale.set(1, node.spineHeight, 1);
        spine.position.y = 0.065 + node.spineHeight * 0.5;
        g.add(spine);

        const bladePivot = new THREE.Group();
        bladePivot.position.set(0, 0.065 + node.spineHeight + 0.34, 0);
        bladePivot.rotation.x = node.tiltX;
        g.add(bladePivot);

        const bodyMesh = new THREE.Mesh(bladeBodyGeo, palette.nightVioletMatte);
        bladePivot.add(bodyMesh);

        const faceTex = createTaskArtifactFaceTexture(node, theme, maxAnisotropy);
        const faceMat = new THREE.MeshStandardMaterial({
          map: faceTex,
          emissive: 0xffffff,
          emissiveMap: faceTex,
          emissiveIntensity: node.status === 'completed' ? 0.08 : 0.14,
          roughness: 0.42,
          metalness: 0.14,
        });
        const faceMesh = new THREE.Mesh(faceGeo, faceMat);
        faceMesh.position.z = 0.04;
        bladePivot.add(faceMesh);

        const crestBar = new THREE.Mesh(crestGeo, palette.brushedSilver);
        crestBar.position.set(0, 0.44, 0);
        bladePivot.add(crestBar);

        const blockerBracket = new THREE.Mesh(bracketGeo, blockedBracketMat);
        blockerBracket.position.set(0, -0.44, 0.015);
        blockerBracket.visible = node.blocked;
        bladePivot.add(blockerBracket);

        const selRing = new THREE.Mesh(ringGeo, trimIdleMat);
        selRing.rotation.x = Math.PI / 2;
        selRing.position.y = 0.018;
        g.add(selRing);

        const proxy = new THREE.Mesh(proxyGeo, palette.hitProxy);
        proxy.position.y = node.spineHeight + 0.34;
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
      inst.spine.position.y = 0.065 + node.spineHeight * 0.5;
      inst.bladePivot.position.y = 0.065 + node.spineHeight + 0.34;
      inst.proxy.position.y = node.spineHeight + 0.34;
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
          inst.bladePivot.position.y = 0.065 + node.spineHeight + 0.34 + inst.currentLift;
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

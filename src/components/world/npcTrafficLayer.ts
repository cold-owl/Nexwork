/**
 * NOCTURNE — Pooled Autonomous NPC Traffic 3D Renderer Layer.
 *
 * Renders the 5 distinct futuristic vehicle archetypes from `NocturneTrafficSimulation`
 * using shared geometries, cached materials, strict frustum culling, and low-poly
 * distant LOD proxies — zero per-frame mesh allocations or React state updates.
 *
 * Never spawns floating player nameplates above NPC cars.
 */

import * as THREE from 'three';
import {
  NPC_VEHICLE_SPECS,
  NocturneTrafficSimulation,
  type NpcTrafficVehicle,
  type NpcVehicleArchetypeId,
  type TrafficDiagnostics,
  type TrafficStepContext,
} from '../../lib/nocturneTraffic';
import type { DynamicEntity } from '../../lib/dynamicCollision';
import { TRAFFIC_BUDGETS_BY_QUALITY } from '../../lib/nocturneTraffic';

interface PooledVehicleNode {
  slotIndex: number;
  root: THREE.Group;
  detailGroup: THREE.Group;
  lodGroup: THREE.Group;
  archetype: NpcVehicleArchetypeId | null;
  hullMesh: THREE.Mesh | null;
  lodMesh: THREE.Mesh | null;
  bodyMat: THREE.MeshPhysicalMaterial;
  emissiveMat: THREE.MeshBasicMaterial;
  tailMat: THREE.MeshBasicMaterial;
  lodMat: THREE.MeshBasicMaterial;
  lastColorHex: number;
  lastEmissiveHex: number;
}

export interface NpcTrafficLayer {
  readonly root: THREE.Group;
  readonly simulation: NocturneTrafficSimulation;
  step(ctx: TrafficStepContext, camera?: THREE.Camera): void;
  applyCollisionImpact(vehicleId: string, speedFactor: number, lateralPushM?: number): void;
  getDynamicEntitiesNear(x: number, z: number, radiusM: number): DynamicEntity[];
  getDiagnostics(): TrafficDiagnostics & { visibleMeshes: number; lodLowCount: number };
  dispose(): void;
}

interface ArchetypeSharedGeo {
  hull: THREE.BufferGeometry;
  cabin: THREE.BufferGeometry;
  trim: THREE.BufferGeometry;
  headlight: THREE.BufferGeometry;
  taillight: THREE.BufferGeometry;
  glow: THREE.BufferGeometry;
  lodBox: THREE.BufferGeometry;
  cabinOffsetY: number;
  cabinOffsetZ: number;
  lightZ: number;
  lightY: number;
  glowY: number;
  trimY: number;
}

function buildArchetypeGeos(): Record<NpcVehicleArchetypeId, ArchetypeSharedGeo> {
  // 1. Commuter Pod: compact rounded aero capsule
  const podHull = new THREE.BoxGeometry(1.56, 0.56, 2.86);
  const podCabin = new THREE.BoxGeometry(1.32, 0.46, 1.72);
  const podTrim = new THREE.BoxGeometry(1.62, 0.12, 2.48);

  // 2. Hover Sedan: low sleek coupe silhouette
  const sedanHull = new THREE.BoxGeometry(1.82, 0.52, 4.18);
  const sedanCabin = new THREE.BoxGeometry(1.48, 0.38, 2.05);
  const sedanTrim = new THREE.BoxGeometry(1.88, 0.10, 3.72);

  // 3. Utility Rig: sturdy wide work chassis with forward cab
  const rigHull = new THREE.BoxGeometry(2.04, 0.72, 4.58);
  const rigCabin = new THREE.BoxGeometry(1.84, 0.62, 1.85);
  const rigTrim = new THREE.BoxGeometry(2.10, 0.16, 4.25);

  // 4. Delivery Van: tall sleek autonomous cargo carrier
  const vanHull = new THREE.BoxGeometry(1.98, 1.18, 4.98);
  const vanCabin = new THREE.BoxGeometry(1.78, 0.48, 1.15);
  const vanTrim = new THREE.BoxGeometry(2.04, 0.14, 4.72);

  // 5. Service Shuttle: elongated panoramic transit shuttle
  const shuttleHull = new THREE.BoxGeometry(2.18, 1.24, 5.95);
  const shuttleCabin = new THREE.BoxGeometry(2.02, 0.54, 4.45);
  const shuttleTrim = new THREE.BoxGeometry(2.24, 0.15, 5.55);

  return {
    'commuter-pod': {
      hull: podHull,
      cabin: podCabin,
      trim: podTrim,
      headlight: new THREE.BoxGeometry(1.18, 0.09, 0.08),
      taillight: new THREE.BoxGeometry(1.22, 0.09, 0.08),
      glow: new THREE.PlaneGeometry(1.25, 2.2),
      lodBox: new THREE.BoxGeometry(1.56, 0.92, 2.86),
      cabinOffsetY: 0.44,
      cabinOffsetZ: -0.05,
      lightZ: 1.44,
      lightY: 0.10,
      glowY: -0.22,
      trimY: -0.14,
    },
    'hover-sedan': {
      hull: sedanHull,
      cabin: sedanCabin,
      trim: sedanTrim,
      headlight: new THREE.BoxGeometry(1.48, 0.08, 0.08),
      taillight: new THREE.BoxGeometry(1.54, 0.08, 0.08),
      glow: new THREE.PlaneGeometry(1.52, 3.4),
      lodBox: new THREE.BoxGeometry(1.82, 0.85, 4.18),
      cabinOffsetY: 0.40,
      cabinOffsetZ: -0.16,
      lightZ: 2.10,
      lightY: 0.08,
      glowY: -0.20,
      trimY: -0.12,
    },
    'utility-rig': {
      hull: rigHull,
      cabin: rigCabin,
      trim: rigTrim,
      headlight: new THREE.BoxGeometry(1.66, 0.12, 0.09),
      taillight: new THREE.BoxGeometry(1.66, 0.12, 0.09),
      glow: new THREE.PlaneGeometry(1.75, 3.8),
      lodBox: new THREE.BoxGeometry(2.04, 1.32, 4.58),
      cabinOffsetY: 0.58,
      cabinOffsetZ: 0.85,
      lightZ: 2.30,
      lightY: 0.12,
      glowY: -0.28,
      trimY: -0.20,
    },
    'delivery-van': {
      hull: vanHull,
      cabin: vanCabin,
      trim: vanTrim,
      headlight: new THREE.BoxGeometry(1.58, 0.11, 0.08),
      taillight: new THREE.BoxGeometry(1.62, 0.12, 0.08),
      glow: new THREE.PlaneGeometry(1.68, 4.2),
      lodBox: new THREE.BoxGeometry(1.98, 1.54, 4.98),
      cabinOffsetY: 0.56,
      cabinOffsetZ: 1.85,
      lightZ: 2.50,
      lightY: -0.10,
      glowY: -0.52,
      trimY: -0.44,
    },
    'service-shuttle': {
      hull: shuttleHull,
      cabin: shuttleCabin,
      trim: shuttleTrim,
      headlight: new THREE.BoxGeometry(1.82, 0.12, 0.08),
      taillight: new THREE.BoxGeometry(1.86, 0.12, 0.08),
      glow: new THREE.PlaneGeometry(1.86, 5.1),
      lodBox: new THREE.BoxGeometry(2.18, 1.62, 5.95),
      cabinOffsetY: 0.56,
      cabinOffsetZ: 0.05,
      lightZ: 2.98,
      lightY: -0.10,
      glowY: -0.56,
      trimY: -0.46,
    },
  };
}

export function createNpcTrafficLayer(): NpcTrafficLayer {
  const root = new THREE.Group();
  root.name = 'npc-traffic-layer';

  const simulation = new NocturneTrafficSimulation();
  const archetypeGeos = buildArchetypeGeos();
  const sharedDarkMat = new THREE.MeshStandardMaterial({
    color: 0x182030,
    metalness: 0.52,
    roughness: 0.42,
  });
  const sharedGlassMat = new THREE.MeshPhysicalMaterial({
    color: 0x102438,
    metalness: 0.15,
    roughness: 0.10,
    clearcoat: 1.0,
    clearcoatRoughness: 0.06,
    emissive: 0x0b2336,
    emissiveIntensity: 0.2,
  });
  const sharedHeadlightMat = new THREE.MeshBasicMaterial({ color: 0xeaf6ff });

  const poolNodes: PooledVehicleNode[] = [];
  const bodyMatCache = new Map<number, THREE.MeshPhysicalMaterial>();
  const lodMatCache = new Map<number, THREE.MeshBasicMaterial>();
  const getPooledBodyMat = (hex: number): THREE.MeshPhysicalMaterial => {
    const key = hex & 0xffffff;
    let m = bodyMatCache.get(key);
    if (!m) {
      m = new THREE.MeshPhysicalMaterial({
        color: key,
        metalness: 0.66,
        roughness: 0.28,
        clearcoat: 0.85,
        clearcoatRoughness: 0.14,
      });
      bodyMatCache.set(key, m);
    }
    return m;
  };
  const getPooledLodMat = (hex: number): THREE.MeshBasicMaterial => {
    const key = hex & 0xffffff;
    let m = lodMatCache.get(key);
    if (!m) {
      m = new THREE.MeshBasicMaterial({ color: key });
      lodMatCache.set(key, m);
    }
    return m;
  };
  const frustum = new THREE.Frustum();
  const projScreenMatrix = new THREE.Matrix4();
  const boundsSphere = new THREE.Sphere(new THREE.Vector3(), 3.6);
  let visibleMeshes = 0;
  let lodLowCount = 0;
  let disposed = false;

  // Populate reusable node pool sized to simulation.pool.
  for (let i = 0; i < simulation.pool.length; i++) {
    const nodeRoot = new THREE.Group();
    nodeRoot.name = `npc-vehicle:${i}`;
    nodeRoot.visible = false;

    const detailGroup = new THREE.Group();
    const lodGroup = new THREE.Group();
    nodeRoot.add(detailGroup, lodGroup);
    root.add(nodeRoot);

    const bodyMat = getPooledBodyMat(0x3f536e);
    const emissiveMat = new THREE.MeshBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.42,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const tailMat = new THREE.MeshBasicMaterial({ color: 0xd93a54 });
    const lodMat = getPooledLodMat(0x3f536e);

    poolNodes.push({
      slotIndex: i,
      root: nodeRoot,
      detailGroup,
      lodGroup,
      archetype: null,
      hullMesh: null,
      lodMesh: null,
      bodyMat,
      emissiveMat,
      tailMat,
      lodMat,
      lastColorHex: 0x3f536e,
      lastEmissiveHex: 0x38bdf8,
    });
  }

  const configureNodeArchetype = (node: PooledVehicleNode, arch: NpcVehicleArchetypeId): void => {
    if (node.archetype === arch) return;
    node.archetype = arch;
    node.detailGroup.clear();
    node.lodGroup.clear();

    const g = archetypeGeos[arch];
    const hull = new THREE.Mesh(g.hull, node.bodyMat);
    hull.position.y = 0.28;
    hull.castShadow = false;
    hull.receiveShadow = false;
    node.detailGroup.add(hull);
    node.hullMesh = hull;

    const cabin = new THREE.Mesh(g.cabin, sharedGlassMat);
    cabin.position.set(0, 0.28 + g.cabinOffsetY, g.cabinOffsetZ);
    node.detailGroup.add(cabin);

    const trim = new THREE.Mesh(g.trim, sharedDarkMat);
    trim.position.y = 0.28 + g.trimY;
    node.detailGroup.add(trim);

    const hl = new THREE.Mesh(g.headlight, sharedHeadlightMat);
    hl.position.set(0, 0.28 + g.lightY, g.lightZ);
    node.detailGroup.add(hl);

    const tl = new THREE.Mesh(g.taillight, node.tailMat);
    tl.position.set(0, 0.28 + g.lightY, -g.lightZ);
    node.detailGroup.add(tl);

    const glow = new THREE.Mesh(g.glow, node.emissiveMat);
    glow.rotation.x = -Math.PI / 2;
    glow.position.y = 0.28 + g.glowY;
    node.detailGroup.add(glow);

    const lodMesh = new THREE.Mesh(g.lodBox, node.lodMat);
    lodMesh.position.y = 0.44;
    node.lodGroup.add(lodMesh);
    node.lodMesh = lodMesh;
  };

  let elapsedSec = 0;

  return {
    root,
    simulation,
    step(ctx: TrafficStepContext, camera?: THREE.Camera) {
      if (disposed) return;
      elapsedSec += Math.min(0.05, Math.max(0, ctx.dt));
      simulation.step(ctx);

      const budget = TRAFFIC_BUDGETS_BY_QUALITY[ctx.qualityProfile] ?? TRAFFIC_BUDGETS_BY_QUALITY.balanced;
      const useFrustum = Boolean(camera);
      if (useFrustum && camera) {
        camera.updateMatrixWorld();
        projScreenMatrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse);
        frustum.setFromProjectionMatrix(projScreenMatrix);
      }

      let vis = 0;
      let low = 0;
      for (let i = 0; i < simulation.pool.length; i++) {
        const v: NpcTrafficVehicle = simulation.pool[i];
        const node = poolNodes[i];
        if (!v.active) {
          node.root.visible = false;
          continue;
        }

        const spec = NPC_VEHICLE_SPECS[v.archetype];
        const inFrustum =
          !useFrustum ||
          frustum.intersectsSphere(
            boundsSphere.set(boundsSphere.center.set(v.x, v.y + spec.heightM * 0.45, v.z), spec.halfLengthM + 1.2),
          );
        if (!inFrustum) {
          node.root.visible = false;
          continue;
        }

        configureNodeArchetype(node, v.archetype);
        if (node.lastColorHex !== v.bodyColorHex) {
          node.lastColorHex = v.bodyColorHex;
          const nextBody = getPooledBodyMat(v.bodyColorHex);
          const nextLod = getPooledLodMat(v.bodyColorHex);
          node.bodyMat = nextBody;
          node.lodMat = nextLod;
          if (node.hullMesh) node.hullMesh.material = nextBody;
          if (node.lodMesh) node.lodMesh.material = nextLod;
        }
        if (node.lastEmissiveHex !== v.emissiveHex) {
          node.lastEmissiveHex = v.emissiveHex;
          node.emissiveMat.color.setHex(v.emissiveHex);
        }
        node.tailMat.color.setHex(v.braking ? 0xff9b73 : 0xc93a54);

        const hoverBob = v.cameraDistM < budget.detailRadiusM
          ? Math.sin(elapsedSec * 3.8 + v.hoverPhase) * 0.025
          : 0;
        node.root.position.set(v.x, v.y + hoverBob, v.z);
        node.root.rotation.y = v.yaw;
        node.root.visible = true;

        const isDetail = v.cameraDistM <= budget.detailRadiusM;
        node.detailGroup.visible = isDetail;
        node.lodGroup.visible = !isDetail;
        if (!isDetail) low += 1;
        vis += 1;
      }

      visibleMeshes = vis;
      lodLowCount = low;
    },
    applyCollisionImpact(vehicleId, speedFactor, lateralPushM = 0) {
      simulation.applyCollisionImpact(vehicleId, speedFactor, lateralPushM);
    },
    getDynamicEntitiesNear(x, z, radiusM) {
      return simulation.getDynamicEntitiesNear(x, z, radiusM);
    },
    getDiagnostics() {
      return {
        ...simulation.getDiagnostics(),
        visibleMeshes,
        lodLowCount,
      };
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      root.removeFromParent();
      for (const node of poolNodes) {
        node.emissiveMat.dispose();
        node.tailMat.dispose();
      }
      for (const mat of bodyMatCache.values()) {
        mat.dispose();
      }
      bodyMatCache.clear();
      for (const mat of lodMatCache.values()) {
        mat.dispose();
      }
      lodMatCache.clear();
      for (const g of Object.values(archetypeGeos)) {
        g.hull.dispose();
        g.cabin.dispose();
        g.trim.dispose();
        g.headlight.dispose();
        g.taillight.dispose();
        g.glow.dispose();
        g.lodBox.dispose();
      }
      sharedDarkMat.dispose();
      sharedGlassMat.dispose();
      sharedHeadlightMat.dispose();
      root.clear();
    },
  };
}

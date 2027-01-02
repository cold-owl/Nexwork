/**
 * Unified NOCTURNE World Consistency Validator.
 *
 * Pure deterministic module (zero Three.js / DOM dependencies) that cross-checks:
 *  - masterplan layout generation & placement exclusions
 *  - duplicate IDs & duplicate physics volumes (AABB, cylinder, OBB, interactables)
 *  - building spec <-> atlas alignment & non-overlapping footprints
 *  - interior architectural clearances across all 9 buildings
 *  - minimap floor A* room-to-room connectivity across every building and floor
 *  - deterministic reproducibility across repeated generation calls
 */

import { getAtlasBuildings } from './nocturneAtlas';
import { auditAllBuildingInteriors } from './interiorArchitectureAudit';
import {
  buildMasterPhysicsWorld,
  MEGABUILDING_SPECS,
} from './nocturneBuildingSpecs';
import {
  MASTERPLAN_DISTRICTS,
  getMasterplanCenterWorld,
} from './nocturneMasterplan';
import {
  createNocturneCityMiniMapLayout,
  createNocturneDistrictMiniMapLayout,
  createNocturneFloorMiniMapLayout,
  findFloorNavigationRoute,
} from './nocturneMiniMap';
import {
  generateMasterplanLayout,
  getMasterplanLayout,
  validateWorldPlacement,
} from './worldCollisionRegistry';
import { validatePhysicsWorldColliders } from './worldGeometryManifest';

export type ConsistencySeverity = 'critical' | 'high' | 'medium' | 'low';

export interface ConsistencyIssue {
  severity: ConsistencySeverity;
  category:
    | 'determinism'
    | 'duplicate-id'
    | 'duplicate-collider'
    | 'placement'
    | 'collider-bounds'
    | 'spec-atlas-sync'
    | 'footprint-overlap'
    | 'interior'
    | 'minimap-connectivity';
  message: string;
  entityId?: string;
}

export interface WorldConsistencyReport {
  valid: boolean;
  countsBySeverity: Record<ConsistencySeverity, number>;
  stats: {
    districts: number;
    buildings: number;
    floors: number;
    rooms: number;
    roomPairsChecked: number;
    roomPairsReachable: number;
    aabbs: number;
    cylinders: number;
    orientedBoxes: number;
    interactables: number;
    trees: number;
    streetLights: number;
    urbanBlocks: number;
  };
  issues: ConsistencyIssue[];
}

function addDuplicateKeyIssues(
  keys: Iterable<string>,
  category: ConsistencyIssue['category'],
  label: string,
  severity: ConsistencySeverity,
  issues: ConsistencyIssue[],
): void {
  const seen = new Map<string, number>();
  for (const key of keys) {
    seen.set(key, (seen.get(key) ?? 0) + 1);
  }
  for (const [key, count] of seen.entries()) {
    if (count > 1) {
      issues.push({
        severity,
        category,
        entityId: key,
        message: `Duplicate ${label} "${key}" appeared ${count} times`,
      });
    }
  }
}

export function runWorldConsistencyAudit(options?: {
  checkDeterminism?: boolean;
}): WorldConsistencyReport {
  const checkDeterminism = options?.checkDeterminism ?? true;
  const issues: ConsistencyIssue[] = [];

  const layout = getMasterplanLayout();
  const { physicsWorld, interactables } = buildMasterPhysicsWorld();
  const atlas = getAtlasBuildings();

  // 1. Determinism check
  if (checkDeterminism) {
    const secondLayout = generateMasterplanLayout();
    if (
      layout.trees.length !== secondLayout.trees.length ||
      layout.streetLights.length !== secondLayout.streetLights.length ||
      layout.urbanBlocks.length !== secondLayout.urbanBlocks.length ||
      JSON.stringify(layout.diagnostics) !== JSON.stringify(secondLayout.diagnostics)
    ) {
      issues.push({
        severity: 'critical',
        category: 'determinism',
        message: 'Masterplan generation produced non-deterministic counts or diagnostics across repeated calls',
      });
    }
    const secondPhysics = buildMasterPhysicsWorld();
    if (
      physicsWorld.colliders.length !== secondPhysics.physicsWorld.colliders.length ||
      interactables.length !== secondPhysics.interactables.length
    ) {
      issues.push({
        severity: 'critical',
        category: 'determinism',
        message: 'Physics world generation produced non-deterministic collider or interactable counts',
      });
    }
  }

  // 2. Duplicate IDs & exact duplicate geometry volumes
  addDuplicateKeyIssues(
    physicsWorld.colliders.map((c) => c.id),
    'duplicate-id',
    'AABB collider ID',
    'critical',
    issues,
  );
  addDuplicateKeyIssues(
    interactables.map((i) => i.id),
    'duplicate-id',
    'interactable ID',
    'critical',
    issues,
  );
  addDuplicateKeyIssues(
    MEGABUILDING_SPECS.map((s) => s.districtId),
    'duplicate-id',
    'building districtId',
    'critical',
    issues,
  );

  addDuplicateKeyIssues(
    physicsWorld.colliders.map(
      (c) =>
        `${c.minX.toFixed(2)}|${c.maxX.toFixed(2)}|${c.minY.toFixed(2)}|${c.maxY.toFixed(2)}|${c.minZ.toFixed(2)}|${c.maxZ.toFixed(2)}`,
    ),
    'duplicate-collider',
    'AABB collider box',
    'high',
    issues,
  );
  addDuplicateKeyIssues(
    (physicsWorld.cylinders ?? []).map(
      (c) => `${c.x.toFixed(2)}|${c.z.toFixed(2)}|${c.radius.toFixed(2)}|${c.minY.toFixed(2)}|${c.maxY.toFixed(2)}`,
    ),
    'duplicate-collider',
    'cylinder collider',
    'high',
    issues,
  );
  addDuplicateKeyIssues(
    (physicsWorld.orientedBoxes ?? []).map(
      (c) =>
        `${c.centerX.toFixed(2)}|${c.centerZ.toFixed(2)}|${c.rotY.toFixed(4)}|${c.halfWidthM.toFixed(2)}|${c.halfDepthM.toFixed(2)}|${c.minY.toFixed(2)}|${c.maxY.toFixed(2)}`,
    ),
    'duplicate-collider',
    'oriented box collider',
    'high',
    issues,
  );

  // 3. Placement & collider bounds validation
  const placement = validateWorldPlacement(physicsWorld, layout);
  for (const issue of placement.issues) {
    issues.push({
      severity: issue.severity === 'error' ? 'high' : 'medium',
      category: 'placement',
      entityId: issue.assetId,
      message: issue.detail,
    });
  }

  const colliderBounds = validatePhysicsWorldColliders(physicsWorld.colliders);
  for (const id of colliderBounds.duplicateIds) {
    issues.push({
      severity: 'critical',
      category: 'collider-bounds',
      entityId: id,
      message: `Duplicate collider reported by manifest validator: ${id}`,
    });
  }
  for (const id of colliderBounds.invalidBoundIds) {
    issues.push({
      severity: 'critical',
      category: 'collider-bounds',
      entityId: id,
      message: `Invalid/inverted collider bounds: ${id}`,
    });
  }

  // 4. Masterplan <-> Spec <-> Atlas alignment & footprint overlap check
  if (MEGABUILDING_SPECS.length !== MASTERPLAN_DISTRICTS.length) {
    issues.push({
      severity: 'critical',
      category: 'spec-atlas-sync',
      message: `MEGABUILDING_SPECS (${MEGABUILDING_SPECS.length}) != MASTERPLAN_DISTRICTS (${MASTERPLAN_DISTRICTS.length})`,
    });
  }
  if (atlas.length !== MEGABUILDING_SPECS.length) {
    issues.push({
      severity: 'critical',
      category: 'spec-atlas-sync',
      message: `Atlas buildings (${atlas.length}) != MEGABUILDING_SPECS (${MEGABUILDING_SPECS.length})`,
    });
  }

  for (const spec of MEGABUILDING_SPECS) {
    const atlasEntry = atlas.find((b) => b.districtId === spec.districtId);
    if (!atlasEntry) {
      issues.push({
        severity: 'critical',
        category: 'spec-atlas-sync',
        entityId: spec.districtId,
        message: `Missing atlas entry for district "${spec.districtId}"`,
      });
      continue;
    }
    const masterDistrict = MASTERPLAN_DISTRICTS.find((d) => d.id === spec.districtId);
    if (masterDistrict) {
      const mc = getMasterplanCenterWorld(masterDistrict);
      const dist = Math.hypot(spec.worldCenterX - mc.x, spec.worldCenterZ - mc.z);
      if (dist > masterDistrict.widthM) {
        issues.push({
          severity: 'high',
          category: 'spec-atlas-sync',
          entityId: spec.districtId,
          message: `Building center (${spec.worldCenterX}, ${spec.worldCenterZ}) is ${dist.toFixed(1)}m from district center`,
        });
      }
    }
  }

  for (let i = 0; i < MEGABUILDING_SPECS.length; i++) {
    for (let j = i + 1; j < MEGABUILDING_SPECS.length; j++) {
      const a = MEGABUILDING_SPECS[i];
      const b = MEGABUILDING_SPECS[j];
      const overlapX =
        Math.min(a.worldCenterX + a.widthM * 0.5, b.worldCenterX + b.widthM * 0.5) -
        Math.max(a.worldCenterX - a.widthM * 0.5, b.worldCenterX - b.widthM * 0.5);
      const overlapZ =
        Math.min(a.worldCenterZ + a.depthM * 0.5, b.worldCenterZ + b.depthM * 0.5) -
        Math.max(a.worldCenterZ - a.depthM * 0.5, b.worldCenterZ - b.depthM * 0.5);
      if (overlapX > 0 && overlapZ > 0) {
        issues.push({
          severity: 'critical',
          category: 'footprint-overlap',
          entityId: `${a.districtId}:${b.districtId}`,
          message: `Building footprints overlap by ${overlapX.toFixed(1)}m × ${overlapZ.toFixed(1)}m`,
        });
      }
    }
  }

  // 5. Interior architecture audit across all 9 buildings
  const interiorReport = auditAllBuildingInteriors();
  for (const building of interiorReport.buildings) {
    for (const issue of building.issues) {
      issues.push({
        severity: issue.severity,
        category: 'interior',
        entityId: `${building.districtId}:${issue.floorIndex ?? 'all'}`,
        message: `[${issue.code}] ${issue.message}`,
      });
    }
  }

  // 6. Minimap layouts + full floor A* room-to-room connectivity across all 9 buildings
  const cityMap = createNocturneCityMiniMapLayout();
  if (cityMap.districts.length !== MASTERPLAN_DISTRICTS.length) {
    issues.push({
      severity: 'high',
      category: 'minimap-connectivity',
      message: `City minimap districts (${cityMap.districts.length}) != MASTERPLAN_DISTRICTS (${MASTERPLAN_DISTRICTS.length})`,
    });
  }

  let totalFloors = 0;
  let totalRooms = 0;
  let roomPairsChecked = 0;
  let roomPairsReachable = 0;

  for (const b of atlas) {
    const distMap = createNocturneDistrictMiniMapLayout(b.districtId);
    if (!distMap) {
      issues.push({
        severity: 'high',
        category: 'minimap-connectivity',
        entityId: b.districtId,
        message: `District minimap layout missing for "${b.districtId}"`,
      });
    }
    for (const f of b.floors) {
      totalFloors += 1;
      const floorMap = createNocturneFloorMiniMapLayout(b, f.index);
      if (!floorMap) {
        issues.push({
          severity: 'high',
          category: 'minimap-connectivity',
          entityId: `${b.districtId}:F${f.index}`,
          message: `Floor minimap layout missing for ${b.districtId} floor ${f.index}`,
        });
        continue;
      }
      totalRooms += floorMap.rooms.length;
      for (let i = 0; i < floorMap.rooms.length; i++) {
        for (let j = i + 1; j < floorMap.rooms.length; j++) {
          const rA = floorMap.rooms[i];
          const rB = floorMap.rooms[j];
          const ax = (rA.boundsLocal.minX + rA.boundsLocal.maxX) * 0.5;
          const az = (rA.boundsLocal.minZ + rA.boundsLocal.maxZ) * 0.5;
          const bx = (rB.boundsLocal.minX + rB.boundsLocal.maxX) * 0.5;
          const bz = (rB.boundsLocal.minZ + rB.boundsLocal.maxZ) * 0.5;
          roomPairsChecked += 1;
          const route = findFloorNavigationRoute(floorMap.districtId, floorMap.floorIndex, ax, az, bx, bz);
          if (route.reachable) {
            roomPairsReachable += 1;
          } else {
            issues.push({
              severity: 'high',
              category: 'minimap-connectivity',
              entityId: `${b.districtId}:F${f.index}:${rA.roomId}->${rB.roomId}`,
              message: `Minimap A* cannot route between "${rA.roomId}" and "${rB.roomId}" on ${b.districtId} F${f.index}`,
            });
          }
        }
      }
    }
  }

  const countsBySeverity: Record<ConsistencySeverity, number> = {
    critical: 0,
    high: 0,
    medium: 0,
    low: 0,
  };
  for (const issue of issues) {
    countsBySeverity[issue.severity] += 1;
  }

  return {
    valid: countsBySeverity.critical === 0 && countsBySeverity.high === 0,
    countsBySeverity,
    stats: {
      districts: MASTERPLAN_DISTRICTS.length,
      buildings: MEGABUILDING_SPECS.length,
      floors: totalFloors,
      rooms: totalRooms,
      roomPairsChecked,
      roomPairsReachable,
      aabbs: physicsWorld.colliders.length,
      cylinders: physicsWorld.cylinders?.length ?? 0,
      orientedBoxes: physicsWorld.orientedBoxes?.length ?? 0,
      interactables: interactables.length,
      trees: layout.trees.length,
      streetLights: layout.streetLights.length,
      urbanBlocks: layout.urbanBlocks.length,
    },
    issues,
  };
}

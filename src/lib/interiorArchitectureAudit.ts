/**
 * NOCTURNE — Automated Universal Interior Architecture Audit & Validator.
 *
 * Pure deterministic inspection module (zero React / Three.js / DOM imports)
 * evaluating actual generated building specs, room compositions, wall junctions,
 * atrium fixtures, elevator shafts, staircases, ceilings, signage, and physics
 * colliders across all 9 districts and every floor against
 * `NOCTURNE_BUILDING_STANDARD`.
 */

import {
  MEGABUILDING_SPECS,
  buildMasterPhysicsWorld,
  type MegabuildingSpec,
} from './nocturneBuildingSpecs.ts';

type BuildingWallSpec = MegabuildingSpec['walls'][number];
import {
  NOCTURNE_BUILDING_STANDARD,
  getAtriumCornerColumnSpecs,
  getAtriumFixtureLocalBoxes,
  getBuildingEntranceCorridorBounds,
  getFloorCeilingElevationY,
  intersectsLocalXZBounds,
  type LocalXZBounds,
} from './worldGeometryManifest.ts';
import type { AABBCollider } from './nocturnePhysics.ts';

export type ArchitectureIssueSeverity = 'critical' | 'high' | 'medium' | 'low';

export type ArchitectureIssueCategory =
  | 'corridor'
  | 'wall'
  | 'pillar'
  | 'board-signage'
  | 'ceiling-vertical'
  | 'furniture'
  | 'render-physics'
  | 'stair-elevator';

export interface ArchitectureIssue {
  districtId: MegabuildingSpec['districtId'];
  floorIndex: number | null;
  roomId?: string;
  category: ArchitectureIssueCategory;
  severity: ArchitectureIssueSeverity;
  code: string;
  message: string;
  elementIds: string[];
  measuredM?: number;
  requiredM?: number;
}

export interface BuildingInteriorAuditReport {
  districtId: MegabuildingSpec['districtId'];
  buildingName: string;
  entranceSide: MegabuildingSpec['entranceSide'];
  floorsInspected: number;
  roomsInspected: number;
  compositionsInspected: number;
  wallsInspected: number;
  pillarsInspected: number;
  boardsInspected: number;
  furnitureInspected: number;
  issues: ArchitectureIssue[];
  countsBySeverity: Record<ArchitectureIssueSeverity, number>;
  countsByCategory: Record<ArchitectureIssueCategory, number>;
}

export interface WorldInteriorAuditReport {
  buildings: BuildingInteriorAuditReport[];
  totalIssues: number;
  countsBySeverity: Record<ArchitectureIssueSeverity, number>;
}

function rotatedBoundsXZ(p: {
  x: number;
  z: number;
  w: number;
  d: number;
  rotationY?: number;
}): LocalXZBounds {
  const c = Math.abs(Math.cos(p.rotationY ?? 0));
  const s = Math.abs(Math.sin(p.rotationY ?? 0));
  const hx = (p.w * c + p.d * s) * 0.5;
  const hz = (p.w * s + p.d * c) * 0.5;
  return {
    minX: p.x - hx,
    maxX: p.x + hx,
    minZ: p.z - hz,
    maxZ: p.z + hz,
  };
}

function wallBoundsXZ(w: BuildingWallSpec): LocalXZBounds {
  return {
    minX: w.x - w.w * 0.5,
    maxX: w.x + w.w * 0.5,
    minZ: w.z - w.d * 0.5,
    maxZ: w.z + w.d * 0.5,
  };
}

function overlapXZ(a: LocalXZBounds, b: LocalXZBounds): { ox: number; oz: number } | null {
  const ox = Math.min(a.maxX, b.maxX) - Math.max(a.minX, b.minX);
  const oz = Math.min(a.maxZ, b.maxZ) - Math.max(a.minZ, b.minZ);
  return ox > 0 && oz > 0 ? { ox, oz } : null;
}

function verticalOverlap(
  aMinY: number,
  aMaxY: number,
  bMinY: number,
  bMaxY: number,
  eps = 0.05,
): boolean {
  return aMaxY > bMinY + eps && aMinY < bMaxY - eps;
}

function countBySeverity(issues: ArchitectureIssue[]): Record<ArchitectureIssueSeverity, number> {
  const counts: Record<ArchitectureIssueSeverity, number> = {
    critical: 0,
    high: 0,
    medium: 0,
    low: 0,
  };
  for (const iss of issues) counts[iss.severity] += 1;
  return counts;
}

function countByCategory(issues: ArchitectureIssue[]): Record<ArchitectureIssueCategory, number> {
  const counts: Record<ArchitectureIssueCategory, number> = {
    corridor: 0,
    wall: 0,
    pillar: 0,
    'board-signage': 0,
    'ceiling-vertical': 0,
    furniture: 0,
    'render-physics': 0,
    'stair-elevator': 0,
  };
  for (const iss of issues) counts[iss.category] += 1;
  return counts;
}

export function auditBuildingInterior(
  building: MegabuildingSpec,
  worldColliders?: ReadonlyArray<AABBCollider>,
): BuildingInteriorAuditReport {
  const std = NOCTURNE_BUILDING_STANDARD;
  const iStd = std.interior;
  const issues: ArchitectureIssue[] = [];
  const push = (issue: Omit<ArchitectureIssue, 'districtId'>) => {
    issues.push({ districtId: building.districtId, ...issue });
  };

  const hw = building.widthM * 0.5;
  const hd = building.depthM * 0.5;
  const ahw = building.atriumWidthM * 0.5;
  const wt = building.wallThicknessM;
  const mainCorridor = getBuildingEntranceCorridorBounds({
    widthM: building.widthM,
    depthM: building.depthM,
    atriumWidthM: building.atriumWidthM,
    atriumDepthM: building.atriumDepthM,
    doorWidthM: building.doorWidthM,
    entranceSide: building.entranceSide,
    lateralClearanceM: 0,
  });

  // Track duplicates across wall IDs, room IDs, furniture IDs
  const seenWallIds = new Set<string>();
  for (const w of building.walls) {
    if (seenWallIds.has(w.id)) {
      push({
        floorIndex: null,
        category: 'wall',
        severity: 'high',
        code: 'DUPLICATE_WALL_ID',
        message: `Duplicate wall spec ID ${w.id}`,
        elementIds: [w.id],
      });
    }
    seenWallIds.add(w.id);
    if (w.w <= 0 || w.h <= 0 || w.d <= 0 || !Number.isFinite(w.x) || !Number.isFinite(w.y) || !Number.isFinite(w.z)) {
      push({
        floorIndex: null,
        category: 'wall',
        severity: 'critical',
        code: 'INVALID_WALL_BOUNDS',
        message: `Wall ${w.id} has non-positive or non-finite dimensions`,
        elementIds: [w.id],
      });
    }
  }

  // 1. Main entrance corridor width & obstructions
  const corridorWidth = building.entranceSide === 'north' || building.entranceSide === 'south'
    ? mainCorridor.maxX - mainCorridor.minX
    : mainCorridor.maxZ - mainCorridor.minZ;
  if (corridorWidth < iStd.corridors.mainPublicMinM) {
    push({
      floorIndex: 0,
      category: 'corridor',
      severity: 'critical',
      code: 'MAIN_CORRIDOR_NARROW',
      message: `Main entrance corridor width ${corridorWidth.toFixed(2)}m < ${iStd.corridors.mainPublicMinM}m`,
      elementIds: [`${building.districtId}:door:main`],
      measuredM: corridorWidth,
      requiredM: iStd.corridors.mainPublicMinM,
    });
  }
  for (const w of building.walls) {
    if (w.kind === 'slab' || w.kind === 'ceiling') continue;
    if (!verticalOverlap(w.y - w.h * 0.5, w.y + w.h * 0.5, 0, iStd.verticalClearance.minHeadroomM, 0.02)) continue;
    if (intersectsLocalXZBounds(wallBoundsXZ(w), mainCorridor)) {
      push({
        floorIndex: 0,
        category: 'corridor',
        severity: 'critical',
        code: 'MAIN_CORRIDOR_BLOCKED',
        message: `${w.kind} ${w.id} intrudes into main ${building.entranceSide} entrance corridor`,
        elementIds: [w.id],
      });
    }
  }

  // 2. Ceiling & vertical headroom standards per floor
  for (const fl of building.floors) {
    const ceilY = getFloorCeilingElevationY(building.floors, fl.index, building.shellHeightM);
    const headroom = ceilY - fl.elevationY;
    if (headroom < iStd.verticalClearance.minHeadroomM) {
      push({
        floorIndex: fl.index,
        category: 'ceiling-vertical',
        severity: 'critical',
        code: 'FLOOR_HEADROOM_LOW',
        message: `Floor ${fl.index} clear headroom ${headroom.toFixed(2)}m < ${iStd.verticalClearance.minHeadroomM}m`,
        elementIds: [`${building.districtId}:floor:${fl.index}`],
        measuredM: headroom,
        requiredM: iStd.verticalClearance.minHeadroomM,
      });
    }
  }

  // 3. Partitions thickness, height & divider back-wall continuity
  const partitionWalls = building.walls.filter((w) => w.kind === 'partition');
  for (const w of partitionWalls) {
    const t = Math.min(w.w, w.d);
    if (t < iStd.partitions.thicknessMinM - 1e-4 || t > iStd.partitions.thicknessMaxM + 1e-4) {
      push({
        floorIndex: null,
        category: 'wall',
        severity: 'medium',
        code: 'PARTITION_THICKNESS_NONSTANDARD',
        message: `Partition ${w.id} thickness ${t.toFixed(3)}m outside [${iStd.partitions.thicknessMinM}, ${iStd.partitions.thicknessMaxM}]m`,
        elementIds: [w.id],
        measuredM: t,
        requiredM: iStd.partitions.standardThicknessM,
      });
    }
    // Check divider walls reach exterior wall inner face on north/south bands
    if (w.id.includes(':div:w')) {
      const isNorth = w.z < 0;
      const extInnerZ = isNorth ? -(hd - wt * 0.5) : hd - wt * 0.5;
      const divBackZ = isNorth ? w.z - w.d * 0.5 : w.z + w.d * 0.5;
      const backGap = isNorth ? divBackZ - extInnerZ : extInnerZ - divBackZ;
      if (backGap > 0.08) {
        // Ignore if intentionally cut by a public corridor opening on ground floor
        const inGroundNorthCorridor = building.entranceSide === 'north' && isNorth && Math.abs(w.x) < building.doorWidthM * 0.5;
        const inGroundSouthCorridor = building.entranceSide === 'south' && !isNorth && Math.abs(w.x) < building.doorWidthM * 0.5;
        if (!inGroundNorthCorridor && !inGroundSouthCorridor) {
          push({
            floorIndex: Math.round((w.y - w.h * 0.5) / (building.floors[1]?.elevationY ?? 5.2)),
            category: 'wall',
            severity: 'high',
            code: 'DIVIDER_BACK_WALL_GAP',
            message: `Divider ${w.id} stops ${backGap.toFixed(2)}m short of the ${isNorth ? 'north' : 'south'} exterior wall inner face`,
            elementIds: [w.id, `${building.districtId}:ext:${isNorth ? 'north' : 'south'}`],
            measuredM: backGap,
            requiredM: 0,
          });
        }
      }
    }
  }

  // 4. Atrium corner structural columns: physics parity + corridor/stair clearance
  const expectedCornerCols = getAtriumCornerColumnSpecs(building.atriumWidthM, building.atriumDepthM);
  for (const fl of building.floors) {
    const ceilY = getFloorCeilingElevationY(building.floors, fl.index, building.shellHeightM);
    for (const col of expectedCornerCols) {
      const expectedId = `${building.districtId}:atrium:col:f${fl.index}:${col.idSuffix}`;
      const found = building.walls.find((w) => w.id === expectedId && w.kind === 'pillar');
      if (!found) {
        push({
          floorIndex: fl.index,
          category: 'render-physics',
          severity: 'high',
          code: 'ATRIUM_COLUMN_MISSING_COLLIDER',
          message: `Rendered atrium corner column ${expectedId} has no matching physical pillar collider`,
          elementIds: [expectedId],
        });
      } else {
        if (Math.abs((found.y - found.h * 0.5) - fl.elevationY) > 0.05 || Math.abs((found.y + found.h * 0.5) - ceilY) > 0.05) {
          push({
            floorIndex: fl.index,
            category: 'ceiling-vertical',
            severity: 'high',
            code: 'ATRIUM_COLUMN_HEIGHT_MISMATCH',
            message: `Atrium column ${expectedId} vertical span [${(found.y - found.h * 0.5).toFixed(2)}, ${(found.y + found.h * 0.5).toFixed(2)}] does not match floor/ceiling [${fl.elevationY.toFixed(2)}, ${ceilY.toFixed(2)}]`,
            elementIds: [expectedId],
          });
        }
        if (Math.abs(found.w - col.footprintM) > 0.02 || Math.abs(found.d - col.footprintM) > 0.02) {
          push({
            floorIndex: fl.index,
            category: 'render-physics',
            severity: 'medium',
            code: 'ATRIUM_COLUMN_FOOTPRINT_MISMATCH',
            message: `Atrium column ${expectedId} collider ${found.w}x${found.d}m != rendered ${col.footprintM}m`,
            elementIds: [expectedId],
          });
        }
      }
      const colBox: LocalXZBounds = {
        minX: col.x - col.footprintM * 0.5,
        maxX: col.x + col.footprintM * 0.5,
        minZ: col.z - col.footprintM * 0.5,
        maxZ: col.z + col.footprintM * 0.5,
      };
      if (fl.index === 0 && intersectsLocalXZBounds(colBox, mainCorridor)) {
        push({
          floorIndex: fl.index,
          category: 'pillar',
          severity: 'critical',
          code: 'PILLAR_BLOCKS_MAIN_CORRIDOR',
          message: `Atrium column ${expectedId} blocks ground-floor entrance corridor`,
          elementIds: [expectedId],
        });
      }
      for (const stair of building.stairs) {
        if (stair.fromFloor !== fl.index && stair.toFloor !== fl.index) continue;
        if (overlapXZ(colBox, { minX: stair.minX, maxX: stair.maxX, minZ: stair.minZ, maxZ: stair.maxZ })) {
          push({
            floorIndex: fl.index,
            category: 'pillar',
            severity: 'high',
            code: 'PILLAR_OVERLAPS_STAIR',
            message: `Atrium column ${expectedId} overlaps staircase ${stair.id}`,
            elementIds: [expectedId, stair.id],
          });
        }
      }
    }
  }

  // 5. Elevator shaft lobby width, landing gates & shaft walls
  const el = building.elevator;
  const eastRail = building.walls.find((w) => w.id === `${building.districtId}:rail:f1:e`);
  const eastRailOuterX = eastRail ? eastRail.x + eastRail.w * 0.5 : ahw + std.railings.colliderThicknessM * 0.5;
  const elLobbyClearM = el.localMinX - eastRailOuterX;
  if (elLobbyClearM < iStd.verticalClearance.elevatorLobbyMinDepthM - 1e-4) {
    push({
      floorIndex: 1,
      category: 'corridor',
      severity: 'high',
      code: 'ELEVATOR_LOBBY_NARROW',
      message: `Elevator lobby depth ${elLobbyClearM.toFixed(2)}m < ${iStd.verticalClearance.elevatorLobbyMinDepthM}m secondary corridor standard`,
      elementIds: [el.id, eastRail?.id ?? `${building.districtId}:rail:f1:e`],
      measuredM: elLobbyClearM,
      requiredM: iStd.verticalClearance.elevatorLobbyMinDepthM,
    });
  }
  for (const wallId of [`${building.districtId}:el:n`, `${building.districtId}:el:s`, `${building.districtId}:el:e`]) {
    const sw = building.walls.find((w) => w.id === wallId);
    if (!sw) {
      push({
        floorIndex: null,
        category: 'stair-elevator',
        severity: 'critical',
        code: 'ELEVATOR_WALL_MISSING',
        message: `Elevator shaft wall ${wallId} is missing`,
        elementIds: [wallId, el.id],
      });
    } else if (Math.abs((sw.y + sw.h * 0.5) - building.shellHeightM) > 0.05) {
      push({
        floorIndex: null,
        category: 'ceiling-vertical',
        severity: 'high',
        code: 'ELEVATOR_WALL_ROOF_GAP',
        message: `Elevator shaft wall ${wallId} stops below roof underside`,
        elementIds: [wallId],
      });
    }
  }

  // 6. Staircases: clear width, obstruction & upper-floor cutout safety railings
  for (const stair of building.stairs) {
    const stairWidth = stair.maxX - stair.minX;
    if (stairWidth < iStd.verticalClearance.stairClearWidthMinM) {
      push({
        floorIndex: stair.fromFloor,
        category: 'stair-elevator',
        severity: 'high',
        code: 'STAIR_NARROW',
        message: `Staircase ${stair.id} width ${stairWidth.toFixed(2)}m < ${iStd.verticalClearance.stairClearWidthMinM}m`,
        elementIds: [stair.id],
        measuredM: stairWidth,
        requiredM: iStd.verticalClearance.stairClearWidthMinM,
      });
    }
    const stairBox: LocalXZBounds = { minX: stair.minX, maxX: stair.maxX, minZ: stair.minZ, maxZ: stair.maxZ };
    const fromY = building.floors[stair.fromFloor]?.elevationY ?? 0;
    const toY = building.floors[stair.toFloor]?.elevationY ?? 5.2;
    for (const w of building.walls) {
      if (w.kind === 'slab' || w.kind === 'ceiling') continue;
      if (!verticalOverlap(w.y - w.h * 0.5, w.y + w.h * 0.5, fromY + 0.1, toY + 1.8, 0.05)) continue;
      const ov = overlapXZ(stairBox, wallBoundsXZ(w));
      if (ov && ov.ox > 0.02 && ov.oz > 0.02) {
        push({
          floorIndex: stair.fromFloor,
          category: 'stair-elevator',
          severity: 'high',
          code: 'STAIR_OBSTRUCTED',
          message: `Staircase ${stair.id} overlaps ${w.kind} ${w.id} (${ov.ox.toFixed(2)}×${ov.oz.toFixed(2)}m)`,
          elementIds: [stair.id, w.id],
        });
      }
    }
    // Check upper-floor slab cutout safety guardrails on landing floor (west, east, south open drops)
    if (stair.fromFloor >= 1) {
      const topFloorIdx = stair.toFloor;
      const railsOnTop = building.walls.filter(
        (w) => w.kind === 'railing' && w.id.startsWith(`${building.districtId}:rail:f${topFloorIdx}:stair`),
      );
      const hasWest = railsOnTop.some((r) => Math.abs(r.x - stair.minX) < 0.35 && r.d >= 4.0);
      const hasEast = railsOnTop.some((r) => Math.abs(r.x - stair.maxX) < 0.35 && r.d >= 4.0);
      const hasSouth = railsOnTop.some((r) => Math.abs(r.z - stair.maxZ) < 0.35 && r.w >= stairWidth - 0.5);
      if (!hasWest || !hasEast || !hasSouth) {
        push({
          floorIndex: topFloorIdx,
          category: 'stair-elevator',
          severity: 'critical',
          code: 'UPPER_STAIR_MISSING_GUARDRAIL',
          message: `Floor ${topFloorIdx} cutout for ${stair.id} is missing safety guardrails (west=${hasWest}, east=${hasEast}, south=${hasSouth})`,
          elementIds: [stair.id],
        });
      }
    }
  }

  // 7. Room compositions: ceiling datum, containment, overlaps, pinboards, signage, HUD
  let boardsInspected = 0;
  let furnitureInspected = 0;

  for (const comp of building.compositions) {
    const isAtrium = comp.roomId === 'cn-arrival-atrium' || comp.roomId === 'ac-entrance';
    const expectedCeilY = getFloorCeilingElevationY(building.floors, comp.floorIndex, building.shellHeightM);
    if (Math.abs(comp.ceilingDetails.elevationY - expectedCeilY) > 0.15) {
      push({
        floorIndex: comp.floorIndex,
        roomId: comp.roomId,
        category: 'ceiling-vertical',
        severity: 'high',
        code: 'ROOM_CEILING_DATUM_MISMATCH',
        message: `Room ${comp.roomId} ceilingDetails.elevationY=${comp.ceilingDetails.elevationY.toFixed(2)}m != actual ceiling datum ${expectedCeilY.toFixed(2)}m`,
        elementIds: [comp.roomId],
        measuredM: comp.ceilingDetails.elevationY,
        requiredM: expectedCeilY,
      });
    }

    // Room HUD mount bounds vs ceiling/floor
    const hudTop = comp.hudMount.localCenter.y + comp.hudMount.heightM * 0.5;
    const hudBottom = comp.hudMount.localCenter.y - comp.hudMount.heightM * 0.5;
    if (hudTop > expectedCeilY + 0.01 || hudBottom < comp.dimensions.floorY - 0.01) {
      push({
        floorIndex: comp.floorIndex,
        roomId: comp.roomId,
        category: 'board-signage',
        severity: 'high',
        code: 'HUD_MOUNT_VERTICAL_CLIP',
        message: `HUD display in ${comp.roomId} [${hudBottom.toFixed(2)}, ${hudTop.toFixed(2)}] clips floor/ceiling [${comp.dimensions.floorY.toFixed(2)}, ${expectedCeilY.toFixed(2)}]`,
        elementIds: [comp.roomId],
      });
    }
    boardsInspected += 1;

    // Furniture containment, overlap with other furniture, overlap with walls & physics sync
    furnitureInspected += comp.furniture.length;
    for (let i = 0; i < comp.furniture.length; i++) {
      const f = comp.furniture[i];
      const fb = rotatedBoundsXZ(f);
      if (!isAtrium) {
        if (
          fb.minX < comp.dimensions.minX - 0.02 ||
          fb.maxX > comp.dimensions.maxX + 0.02 ||
          fb.minZ < comp.dimensions.minZ - 0.02 ||
          fb.maxZ > comp.dimensions.maxZ + 0.02
        ) {
          push({
            floorIndex: comp.floorIndex,
            roomId: comp.roomId,
            category: 'furniture',
            severity: 'high',
            code: 'FURNITURE_OUTSIDE_ROOM',
            message: `${f.id} [${fb.minX.toFixed(2)}..${fb.maxX.toFixed(2)}, ${fb.minZ.toFixed(2)}..${fb.maxZ.toFixed(2)}] extends outside room bounds [${comp.dimensions.minX.toFixed(2)}..${comp.dimensions.maxX.toFixed(2)}, ${comp.dimensions.minZ.toFixed(2)}..${comp.dimensions.maxZ.toFixed(2)}]`,
            elementIds: [f.id],
          });
        }
      }
      for (let j = i + 1; j < comp.furniture.length; j++) {
        const other = comp.furniture[j];
        const ov = overlapXZ(fb, rotatedBoundsXZ(other));
        if (ov && ov.ox > 0.04 && ov.oz > 0.04) {
          push({
            floorIndex: comp.floorIndex,
            roomId: comp.roomId,
            category: 'furniture',
            severity: 'high',
            code: 'FURNITURE_OVERLAP',
            message: `${f.id} overlaps ${other.id} by ${ov.ox.toFixed(2)}×${ov.oz.toFixed(2)}m`,
            elementIds: [f.id, other.id],
          });
        }
      }
      // Furniture vs walls
      const fMinY = comp.dimensions.floorY + (f.baseY ?? 0);
      const fMaxY = fMinY + f.h;
      for (const w of building.walls) {
        if (w.kind === 'slab' || w.kind === 'ceiling') continue;
        if (!verticalOverlap(w.y - w.h * 0.5, w.y + w.h * 0.5, fMinY, fMaxY, 0.05)) continue;
        const ov = overlapXZ(fb, wallBoundsXZ(w));
        if (ov && ov.ox > 0.04 && ov.oz > 0.04) {
          push({
            floorIndex: comp.floorIndex,
            roomId: comp.roomId,
            category: 'furniture',
            severity: 'high',
            code: 'FURNITURE_WALL_COLLISION',
            message: `${f.id} penetrates ${w.kind} ${w.id} (${ov.ox.toFixed(2)}×${ov.oz.toFixed(2)}m)`,
            elementIds: [f.id, w.id],
          });
        }
      }
      // Render-to-physics footprint parity for collidable furniture
      if (f.collides) {
        const sf = building.furniture.find((item) => item.id === f.id);
        if (!sf) {
          push({
            floorIndex: comp.floorIndex,
            roomId: comp.roomId,
            category: 'render-physics',
            severity: 'high',
            code: 'FURNITURE_MISSING_COLLIDER',
            message: `Collidable furniture ${f.id} missing from building physics spec`,
            elementIds: [f.id],
          });
        } else {
          const renderedW = fb.maxX - fb.minX;
          const renderedD = fb.maxZ - fb.minZ;
          if (Math.abs(sf.w - renderedW) > 0.04 || Math.abs(sf.d - renderedD) > 0.04) {
            push({
              floorIndex: comp.floorIndex,
              roomId: comp.roomId,
              category: 'render-physics',
              severity: 'high',
              code: 'FURNITURE_ROTATED_COLLIDER_MISMATCH',
              message: `${f.id} physics footprint ${sf.w.toFixed(2)}×${sf.d.toFixed(2)}m != rotated visual footprint ${renderedW.toFixed(2)}×${renderedD.toFixed(2)}m`,
              elementIds: [f.id],
            });
          }
        }
      }
    }

    // Wall-mounted pinboards & standing lamps
    for (const prop of comp.secondaryProps) {
      if (prop.kind === 'area-rug') continue;
      if (prop.kind === 'wall-pinboard') {
        boardsInspected += 1;
        const boardMinY = prop.y - prop.h * 0.5;
        const boardMaxY = prop.y + prop.h * 0.5;
        if (boardMinY < comp.dimensions.floorY + iStd.boardsAndSignage.minMountBottomY - 0.01) {
          push({
            floorIndex: comp.floorIndex,
            roomId: comp.roomId,
            category: 'board-signage',
            severity: 'medium',
            code: 'BOARD_TOO_LOW',
            message: `Pinboard ${prop.id} bottom at ${(boardMinY - comp.dimensions.floorY).toFixed(2)}m`,
            elementIds: [prop.id],
          });
        }
        if (boardMaxY > expectedCeilY - iStd.boardsAndSignage.maxCeilingMarginM) {
          push({
            floorIndex: comp.floorIndex,
            roomId: comp.roomId,
            category: 'board-signage',
            severity: 'medium',
            code: 'BOARD_TOO_HIGH',
            message: `Pinboard ${prop.id} top ${boardMaxY.toFixed(2)}m too close to ceiling ${expectedCeilY.toFixed(2)}m`,
            elementIds: [prop.id],
          });
        }
        // Host wall check: exterior west wall OR partition divider just west of room minX
        const rearX = prop.x - 0.04;
        const extInnerX = -hw + wt * 0.5;
        const nearExt = Math.abs(rearX - (extInnerX + iStd.boardsAndSignage.wallRevealM)) <= 0.03;
        const hostDiv = building.walls.find(
          (w) =>
            w.kind === 'partition' &&
            w.id.includes(':div:w') &&
            Math.abs(rearX - (w.x + w.w * 0.5 + iStd.boardsAndSignage.wallRevealM)) <= 0.03 &&
            prop.z >= w.z - w.d * 0.5 &&
            prop.z <= w.z + w.d * 0.5 &&
            verticalOverlap(w.y - w.h * 0.5, w.y + w.h * 0.5, boardMinY, boardMaxY, 0.01),
        );
        if (!nearExt && !hostDiv) {
          push({
            floorIndex: comp.floorIndex,
            roomId: comp.roomId,
            category: 'board-signage',
            severity: 'high',
            code: 'BOARD_NO_HOST_WALL',
            message: `Pinboard ${prop.id} rear face at x=${rearX.toFixed(3)}m is not mounted flush to a valid host wall`,
            elementIds: [prop.id],
          });
        }
      }

      // Props vs furniture 3D check
      const pb = rotatedBoundsXZ(prop);
      const pMinY = prop.kind === 'wall-pinboard' ? prop.y - prop.h * 0.5 : prop.y;
      const pMaxY = prop.kind === 'wall-pinboard' ? prop.y + prop.h * 0.5 : prop.y + prop.h;
      for (const f of comp.furniture) {
        const fMinY = comp.dimensions.floorY + (f.baseY ?? 0);
        const fMaxY = fMinY + f.h;
        if (!verticalOverlap(pMinY, pMaxY, fMinY, fMaxY, 0.05)) continue;
        const ov = overlapXZ(pb, rotatedBoundsXZ(f));
        if (ov && ov.ox > 0.04 && ov.oz > 0.04) {
          push({
            floorIndex: comp.floorIndex,
            roomId: comp.roomId,
            category: 'board-signage',
            severity: 'medium',
            code: 'PROP_OVERLAPS_FURNITURE',
            message: `Prop ${prop.id} overlaps ${f.id} (${ov.ox.toFixed(2)}×${ov.oz.toFixed(2)}m)`,
            elementIds: [prop.id, f.id],
          });
        }
      }
    }
  }

  // 8. Atrium side directory boards backing walls + atrium fixtures
  const atriumFixtures = getAtriumFixtureLocalBoxes(building.districtId, building.atriumWidthM, building.atriumDepthM);
  boardsInspected += 2;
  for (const side of ['west', 'east'] as const) {
    const sbwId = `${building.districtId}:atrium:side-board-wall:${side}`;
    const sbw = building.walls.find((w) => w.id === sbwId);
    if (!sbw) {
      push({
        floorIndex: 0,
        category: 'board-signage',
        severity: 'high',
        code: 'ATRIUM_BOARD_BACKING_MISSING',
        message: `Atrium side board backing wall ${sbwId} missing`,
        elementIds: [sbwId],
      });
    } else if (Math.abs((sbw.y + sbw.h * 0.5) - getFloorCeilingElevationY(building.floors, 0, building.shellHeightM)) > 0.05) {
      push({
        floorIndex: 0,
        category: 'ceiling-vertical',
        severity: 'high',
        code: 'ATRIUM_BOARD_WALL_CEILING_GAP',
        message: `Atrium side board wall ${sbwId} does not reach ground-floor ceiling underside`,
        elementIds: [sbwId],
      });
    }
  }

  // 9. Optional physics world reconciliation for ceilings, pillars & doors
  if (worldColliders) {
    for (const w of building.walls) {
      if (w.kind === 'slab') continue;
      if (!worldColliders.some((c) => c.id === w.id)) {
        push({
          floorIndex: null,
          category: 'render-physics',
          severity: 'high',
          code: 'WALL_MISSING_WORLD_COLLIDER',
          message: `Building ${w.kind} ${w.id} missing from master physics world`,
          elementIds: [w.id],
        });
      }
    }
    for (const fx of atriumFixtures) {
      if (!worldColliders.some((c) => c.id === fx.id)) {
        push({
          floorIndex: 0,
          category: 'render-physics',
          severity: 'high',
          code: 'ATRIUM_FIXTURE_MISSING_COLLIDER',
          message: `Atrium fixture ${fx.id} missing from master physics world`,
          elementIds: [fx.id],
        });
      }
    }
  }

  return {
    districtId: building.districtId,
    buildingName: building.name,
    entranceSide: building.entranceSide,
    floorsInspected: building.floors.length,
    roomsInspected: building.rooms.length,
    compositionsInspected: building.compositions.length,
    wallsInspected: building.walls.length,
    pillarsInspected: building.walls.filter((w) => w.kind === 'pillar').length,
    boardsInspected,
    furnitureInspected,
    issues,
    countsBySeverity: countBySeverity(issues),
    countsByCategory: countByCategory(issues),
  };
}

export function auditAllBuildingInteriors(): WorldInteriorAuditReport {
  const { physicsWorld } = buildMasterPhysicsWorld();
  const buildings = MEGABUILDING_SPECS.map((b) => auditBuildingInterior(b, physicsWorld.colliders));
  const allIssues = buildings.flatMap((b) => b.issues);
  return {
    buildings,
    totalIssues: allIssues.length,
    countsBySeverity: countBySeverity(allIssues),
  };
}

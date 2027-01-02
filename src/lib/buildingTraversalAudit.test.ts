/**
 * All-Building End-to-End Traversal & Floor Integrity Audit.
 *
 * Covers every one of the 9 megabuildings in `MEGABUILDING_SPECS`:
 * - Ground & upper-floor BFS reachability (plaza spawn -> entrance -> atrium ->
 *   exit spawn -> stairs -> elevator lobby -> every room -> workstations -> call buttons)
 * - Physics-simulated walking UP and DOWN all 17 staircases along centerline + west/east edges
 *   plus vertical slab/obstacle headroom verification
 * - Physics-simulated elevator entry (center + doorway edges), riding up through every floor
 *   and back down to Ground L1, mid-flight retargeting, locked landing gates on un-docked floors,
 *   and exit into every floor lobby
 * - Automatic two-way main entrance door walk-in and walk-out across all 9 buildings
 * - Tight 0.5m guardrail continuity along every upper-floor atrium balcony & upper stairwell cutout
 * - Continuous roof perimeter + skylight enclosure across all 9 megabuilding footprints
 * - All 6 camera presets (474 poses across 79 endpoint rooms) clear of solid colliders, ceiling,
 *   and standing on valid floor slabs, plus exterior cinematic entry arrival verification
 * - `locatePlayerInWorld` floor-accurate room identity on upper-floor concourses (no ground atrium leak)
 * - Commons Draftwork Cafeteria, Community Theatre (archway + stage steps), and Draftwork Park
 * - Full inter-district bridge crossing (approach ramp -> deck -> far ramp -> ground y=0)
 * - `NOCTURNE_ENDPOINT_ROOMS` and `WORLD_DISPLAY_REGISTRY` room/floor integrity
 */
import assert from 'node:assert/strict';
import test from 'node:test';
import {
  MEGABUILDING_SPECS,
  buildMasterPhysicsWorld,
  getBuildingExteriorExitSpawnWorld,
  getPlazaSpawnWorld,
  locatePlayerInWorld,
  type MegabuildingSpec,
} from './nocturneBuildingSpecs.ts';
import {
  MAX_SLOPE_RAD,
  PLAYER_HEIGHT_M,
  PLAYER_RADIUS_M,
  callElevatorToFloor,
  createInitialPlayerState,
  stepDoors,
  stepElevators,
  stepPlayerPhysics,
  type AABBCollider,
  type PhysicsWorld,
} from './nocturnePhysics.ts';
import {
  NOCTURNE_ENDPOINT_ROOMS,
  getBuildingRoomCameraPose,
} from './nocturneEndpointRegistry.ts';
import {
  ROOM_CAMERA_PRESET_ORDER,
  buildCinematicRoomEntryToHudPath,
  resolveWorldCameraPreset,
} from './nocturneCameraPresets.ts';
import {
  DRAFTWORK_CAFETERIA_ENTRANCE_LOCAL,
  DRAFTWORK_CAFETERIA_ID,
  DRAFTWORK_CAFETERIA_SPAWN_LOCAL,
  DRAFTWORK_CAFETERIA_TABLES,
  getDraftworkCafeteriaTableGatherPoseWorld,
} from './draftworkCafeteria.ts';
import {
  COMMUNITY_THEATRE_ENTRANCE_LOCAL,
  COMMUNITY_THEATRE_ROOM_ID,
  COMMUNITY_THEATRE_SPAWN_LOCAL,
  COMMUNITY_THEATRE_STAGE,
} from './communityTheatre.ts';
import { getTrimmedRoadSegments } from './worldCollisionRegistry.ts';
import { BRIDGE_DECK_STANDARD } from './worldGeometryManifest.ts';
import { WORLD_DISPLAY_REGISTRY } from './worldDisplayRegistry.ts';

function isSolidBlockingCapsule(
  world: PhysicsWorld,
  x: number,
  feetY: number,
  z: number,
  openDoors: Set<string>,
  radius = PLAYER_RADIUS_M,
  height = PLAYER_HEIGHT_M,
): AABBCollider | null {
  const minY = feetY + 0.25;
  const maxY = feetY + height - 0.12;
  for (const c of world.colliders) {
    if (c.active === false) continue;
    if (c.category === 'floor' || c.category === 'ceiling') continue;
    if (c.doorId && openDoors.has(c.doorId)) continue;
    if (c.maxY <= minY || c.minY >= maxY) continue;
    const cx = Math.max(c.minX, Math.min(x, c.maxX));
    const cz = Math.max(c.minZ, Math.min(z, c.maxZ));
    const dx = x - cx;
    const dz = z - cz;
    if (dx * dx + dz * dz < radius * radius) return c;
  }
  return null;
}

function isPointInsideSolid(
  world: PhysicsWorld,
  x: number,
  y: number,
  z: number,
  openDoors: Set<string>,
  pad = 0.05,
): AABBCollider | null {
  for (const c of world.colliders) {
    if (c.active === false) continue;
    if (c.doorId && openDoors.has(c.doorId)) continue;
    if (
      x >= c.minX + pad && x <= c.maxX - pad &&
      y >= c.minY + pad && y <= c.maxY - pad &&
      z >= c.minZ + pad && z <= c.maxZ - pad
    ) {
      return c;
    }
  }
  return null;
}

function hasFloorSupportAt(
  world: PhysicsWorld,
  x: number,
  feetY: number,
  z: number,
  tol = 0.35,
): boolean {
  if (Math.abs(feetY) <= tol) return true;
  for (const c of world.colliders) {
    if (c.category !== 'floor') continue;
    if (x < c.minX - 0.05 || x > c.maxX + 0.05 || z < c.minZ - 0.05 || z > c.maxZ + 0.05) continue;
    if (Math.abs(c.maxY - feetY) <= tol) return true;
  }
  return false;
}

function hasCeilingAbove(world: PhysicsWorld, x: number, y: number, z: number): boolean {
  for (const c of world.colliders) {
    if (c.category !== 'ceiling') continue;
    if (x >= c.minX - 0.05 && x <= c.maxX + 0.05 && z >= c.minZ - 0.05 && z <= c.maxZ + 0.05 && c.maxY >= y) {
      return true;
    }
  }
  return false;
}

function getFloorCeilingY(b: MegabuildingSpec, floorIndex: number): number {
  const nextFloor = b.floors[floorIndex + 1];
  return nextFloor ? nextFloor.elevationY - nextFloor.slabThicknessM : b.shellHeightM;
}

function bfsReachable(
  world: PhysicsWorld,
  b: MegabuildingSpec,
  floorY: number,
  startX: number,
  startZ: number,
  openDoors: Set<string>,
  step = 0.75,
  extraPad = 14,
) {
  const minX = b.worldCenterX - b.widthM * 0.5 - extraPad;
  const maxX = b.worldCenterX + b.widthM * 0.5 + extraPad;
  const minZ = b.worldCenterZ - b.depthM * 0.5 - extraPad;
  const maxZ = b.worldCenterZ + b.depthM * 0.5 + extraPad;

  const snap = (v: number, origin: number) => Math.round((v - origin) / step);
  const toWorldX = (ix: number) => b.worldCenterX + ix * step;
  const toWorldZ = (iz: number) => b.worldCenterZ + iz * step;
  const keyIx = (ix: number, iz: number) => `${ix},${iz}`;
  const toWorld = (k: string): [number, number] => {
    const [ix, iz] = k.split(',').map(Number);
    return [toWorldX(ix), toWorldZ(iz)];
  };

  const isWalkable = (x: number, z: number): boolean =>
    x >= minX &&
    x <= maxX &&
    z >= minZ &&
    z <= maxZ &&
    hasFloorSupportAt(world, x, floorY, z, 0.35) &&
    !isSolidBlockingCapsule(world, x, floorY, z, openDoors, PLAYER_RADIUS_M);

  const visited = new Set<string>();
  const sx = snap(startX, b.worldCenterX);
  const sz = snap(startZ, b.worldCenterZ);
  const q: Array<[number, number]> = [];
  let seeded = false;
  for (let dx = -2; dx <= 2 && !seeded; dx++) {
    for (let dz = -2; dz <= 2 && !seeded; dz++) {
      const wx = toWorldX(sx + dx);
      const wz = toWorldZ(sz + dz);
      if (Math.hypot(wx - startX, wz - startZ) <= 1.6 && isWalkable(wx, wz)) {
        visited.add(keyIx(sx + dx, sz + dz));
        q.push([sx + dx, sz + dz]);
        seeded = true;
      }
    }
  }

  let head = 0;
  const dirs: ReadonlyArray<[number, number]> = [
    [1, 0],
    [-1, 0],
    [0, 1],
    [0, -1],
  ];
  while (head < q.length) {
    const [ix, iz] = q[head++];
    for (const [dx, dz] of dirs) {
      const nx = ix + dx;
      const nz = iz + dz;
      const k = keyIx(nx, nz);
      if (visited.has(k)) continue;
      if (!isWalkable(toWorldX(nx), toWorldZ(nz))) continue;
      visited.add(k);
      q.push([nx, nz]);
    }
  }

  return { visited, toWorld };
}

function isNearVisited(
  bfs: ReturnType<typeof bfsReachable>,
  b: MegabuildingSpec,
  x: number,
  z: number,
  maxDist = 1.6,
  step = 0.75,
): boolean {
  const cx = Math.round((x - b.worldCenterX) / step);
  const cz = Math.round((z - b.worldCenterZ) / step);
  const r = Math.ceil(maxDist / step);
  for (let dx = -r; dx <= r; dx++) {
    for (let dz = -r; dz <= r; dz++) {
      const k = `${cx + dx},${cz + dz}`;
      if (!bfs.visited.has(k)) continue;
      const [wx, wz] = bfs.toWorld(k);
      if (Math.hypot(wx - x, wz - z) <= maxDist) return true;
    }
  }
  return false;
}

function isAnyRoomPointVisited(
  bfs: ReturnType<typeof bfsReachable>,
  b: MegabuildingSpec,
  r: MegabuildingSpec['rooms'][number],
  step = 0.75,
): boolean {
  for (let x = b.worldCenterX + r.minX + 0.5; x <= b.worldCenterX + r.maxX - 0.5; x += step) {
    for (let z = b.worldCenterZ + r.minZ + 0.5; z <= b.worldCenterZ + r.maxZ - 0.5; z += step) {
      if (isNearVisited(bfs, b, x, z, 0.85, step)) return true;
    }
  }
  return false;
}

test('Every building floor, room, stair landing, elevator lobby, and exit is continuously reachable', () => {
  const { physicsWorld } = buildMasterPhysicsWorld();
  const findings: string[] = [];

  for (const b of MEGABUILDING_SPECS) {
    const openMain = new Set<string>([`${b.districtId}:door:main`]);
    const plaza = getPlazaSpawnWorld(b.districtId);
    const exit = getBuildingExteriorExitSpawnWorld(b.districtId);

    const plazaHit = isSolidBlockingCapsule(physicsWorld, plaza.x, plaza.y, plaza.z, openMain);
    if (plazaHit) findings.push(`[${b.districtId}] plaza spawn blocked by ${plazaHit.id}`);
    const exitHit = isSolidBlockingCapsule(physicsWorld, exit.x, exit.y, exit.z, openMain);
    if (exitHit) findings.push(`[${b.districtId}] exit spawn blocked by ${exitHit.id}`);

    const gBfs = bfsReachable(physicsWorld, b, 0, plaza.x, plaza.z, openMain, 0.75, 48);
    if (!isNearVisited(gBfs, b, b.worldCenterX, b.worldCenterZ, 2.0)) {
      findings.push(`[${b.districtId}] F0 cannot walk from plaza spawn to atrium center`);
    }
    if (!isNearVisited(gBfs, b, exit.x, exit.z, 1.5)) {
      findings.push(`[${b.districtId}] F0 cannot walk from plaza spawn to exit spawn`);
    }

    const elDoorX = b.worldCenterX + b.elevator.localMinX - 0.9;
    const elDoorZ = b.worldCenterZ + (b.elevator.localMinZ + b.elevator.localMaxZ) * 0.5;

    for (const f of b.floors) {
      const openDoors = new Set<string>([
        `${b.districtId}:door:main`,
        `${b.elevator.id}:landing:${f.index}`,
      ]);
      const floorBfs =
        f.index === 0
          ? gBfs
          : bfsReachable(physicsWorld, b, f.elevationY, elDoorX, elDoorZ, openDoors, 0.75, 4);

      if (!isNearVisited(floorBfs, b, elDoorX, elDoorZ, 1.6)) {
        findings.push(`[${b.districtId}] F${f.index} elevator lobby unreachable`);
      }

      for (const s of b.stairs) {
        const midX = b.worldCenterX + (s.minX + s.maxX) * 0.5;
        if (s.toFloor === f.index) {
          const topZ = b.worldCenterZ + s.minZ - 0.8;
          if (!hasFloorSupportAt(physicsWorld, midX, f.elevationY, topZ, 0.35)) {
            findings.push(`[${b.districtId}] F${f.index} stair ${s.id} top landing missing slab`);
          }
          if (!isNearVisited(floorBfs, b, midX, topZ, 1.8)) {
            findings.push(`[${b.districtId}] F${f.index} stair ${s.id} top landing disconnected from lobby`);
          }
        }
        if (s.fromFloor === f.index) {
          const botZ = b.worldCenterZ + s.maxZ + 0.8;
          if (!hasFloorSupportAt(physicsWorld, midX, f.elevationY, botZ, 0.35)) {
            findings.push(`[${b.districtId}] F${f.index} stair ${s.id} bottom landing missing slab`);
          }
          if (!isNearVisited(floorBfs, b, midX, botZ, 1.8)) {
            findings.push(`[${b.districtId}] F${f.index} stair ${s.id} bottom landing disconnected from lobby`);
          }
        }
      }

      for (const r of b.rooms.filter((rm) => rm.floorIndex === f.index)) {
        if (!isAnyRoomPointVisited(floorBfs, b, r, 0.75)) {
          findings.push(`[${b.districtId}] F${f.index} room ${r.id} unreachable`);
        }
        const ws = b.interactables.find((i) => i.roomId === r.id && i.kind === 'workstation');
        if (ws && !isNearVisited(floorBfs, b, b.worldCenterX + ws.localX, b.worldCenterZ + ws.localZ, 2.2)) {
          findings.push(`[${b.districtId}] F${f.index} workstation ${ws.id} unreachable`);
        }
      }

      const callBtn = b.interactables.find((i) => i.kind === 'elevator-call' && i.floorIndex === f.index);
      if (callBtn && !isNearVisited(floorBfs, b, b.worldCenterX + callBtn.localX, b.worldCenterZ + callBtn.localZ, 1.8)) {
        findings.push(`[${b.districtId}] F${f.index} elevator call button ${callBtn.id} unreachable`);
      }

      const floorStep = b.floors[1]?.elevationY ?? 5.4;
      for (const er of NOCTURNE_ENDPOINT_ROOMS.filter((x) => x.districtId === b.districtId && x.floorIndex === f.index)) {
        const pose = getBuildingRoomCameraPose(er, b.widthM, b.depthM, b.atriumWidthM, b.atriumDepthM, b.wallThicknessM, floorStep);
        const px = b.worldCenterX + pose.localCamOffset.x;
        const pz = b.worldCenterZ + pose.localCamOffset.z;
        if (!isNearVisited(floorBfs, b, px, pz, 1.6)) {
          findings.push(`[${b.districtId}] F${f.index} room pose ${er.roomId} cannot reach lobby/exit`);
        }
      }
    }
  }

  assert.deepEqual(findings, [], findings.join('\n'));
});

test('All 17 staircases are walkable UP and DOWN across centerline and both edges with full headroom', () => {
  const { physicsWorld } = buildMasterPhysicsWorld();
  const findings: string[] = [];

  for (const b of MEGABUILDING_SPECS) {
    for (const s of b.stairs) {
      const pv = physicsWorld.stairs.find((st) => st.id === s.id)!;
      const fromY = b.floors[s.fromFloor].elevationY;
      const toY = b.floors[s.toFloor].elevationY;
      const span = pv.axis === 'x' ? pv.maxX - pv.minX : pv.maxZ - pv.minZ;
      const slope = Math.atan2(Math.abs(pv.endY - pv.startY), span);
      if (slope > MAX_SLOPE_RAD) {
        findings.push(`[${b.districtId}] stair ${s.id} slope exceeds MAX_SLOPE_RAD`);
      }

      for (const [label, x] of [
        ['west-edge', pv.minX + 0.55],
        ['center', (pv.minX + pv.maxX) * 0.5],
        ['east-edge', pv.maxX - 0.55],
      ] as const) {
        let up = createInitialPlayerState(x, fromY, pv.maxZ + 1.0, Math.PI);
        for (let i = 0; i < 600; i++) {
          up = stepPlayerPhysics(up, { moveX: 0, moveZ: 1, run: true }, physicsWorld, 1 / 60);
          if (up.z <= pv.minZ - 1.2) break;
        }
        if (Math.abs(up.y - toY) > 0.35 || up.z > pv.minZ - 0.3) {
          findings.push(`[${b.districtId}] ${s.id} (${label}) UP walk failed: y=${up.y.toFixed(2)} want=${toY.toFixed(2)}`);
        }

        let down = createInitialPlayerState(x, toY, pv.minZ - 1.0, 0);
        for (let i = 0; i < 600; i++) {
          down = stepPlayerPhysics(down, { moveX: 0, moveZ: 1, run: true }, physicsWorld, 1 / 60);
          if (down.z >= pv.maxZ + 1.2) break;
        }
        if (Math.abs(down.y - fromY) > 0.35 || down.z < pv.maxZ + 0.3) {
          findings.push(`[${b.districtId}] ${s.id} (${label}) DOWN walk failed: y=${down.y.toFixed(2)} want=${fromY.toFixed(2)}`);
        }
      }

      const midX = (pv.minX + pv.maxX) * 0.5;
      for (let t = 0; t <= 10; t++) {
        const frac = t / 10;
        const z = pv.maxZ + (pv.minZ - pv.maxZ) * frac;
        const stepY = fromY + (toY - fromY) * frac;
        const hit = isSolidBlockingCapsule(physicsWorld, midX, stepY, z, new Set());
        if (hit) findings.push(`[${b.districtId}] ${s.id} headroom hit ${hit.id} at t=${frac}`);
        for (const c of physicsWorld.colliders) {
          if (c.category !== 'floor') continue;
          if (midX < c.minX || midX > c.maxX || z < c.minZ || z > c.maxZ) continue;
          if (c.minY > stepY + 0.4 && c.minY < stepY + PLAYER_HEIGHT_M + 0.15) {
            findings.push(`[${b.districtId}] ${s.id} low slab ${c.id} clearance=${(c.minY - stepY).toFixed(2)}m`);
          }
        }
      }
    }
  }

  assert.deepEqual(findings, [], findings.join('\n'));
});

test('All 9 elevators transport riders cleanly, lock empty shafts, support mid-flight retarget, and open doors at edges', () => {
  const { physicsWorld } = buildMasterPhysicsWorld();
  const findings: string[] = [];

  for (const b of MEGABUILDING_SPECS) {
    const el = physicsWorld.elevators.find((e) => e.id === b.elevator.id)!;
    const elMidX = (el.minX + el.maxX) * 0.5;
    const elMidZ = (el.minZ + el.maxZ) * 0.5;

    el.currentY = 0;
    el.currentFloorIndex = 0;
    el.targetFloorIndex = 0;
    el.doorProgress = 1;
    el.moving = false;
    stepElevators([el], 1 / 60, physicsWorld.doors);

    // Locked landing doors must strictly block walking into empty shaft on upper floors
    for (let fi = 1; fi < b.floors.length; fi++) {
      let p = createInitialPlayerState(el.minX - 1.0, b.floors[fi].elevationY, elMidZ, Math.PI * 0.5);
      for (let i = 0; i < 120; i++) {
        p = stepPlayerPhysics(p, { moveX: 0, moveZ: 1, run: true }, physicsWorld, 1 / 60);
      }
      if (p.x > el.minX - 0.1) {
        findings.push(`[${b.districtId}] F${fi} player entered empty shaft while cab at F0`);
      }
    }

    // Doorway edges at F0 must allow entry
    for (const [label, z] of [['north-edge', el.minZ + 0.65], ['south-edge', el.maxZ - 0.65]] as const) {
      let p = createInitialPlayerState(el.minX - 1.0, 0, z, Math.PI * 0.5);
      for (let i = 0; i < 120; i++) {
        p = stepPlayerPhysics(p, { moveX: 0, moveZ: 1, run: false }, physicsWorld, 1 / 60);
        if (p.x >= elMidX) break;
      }
      if (p.x < el.minX + 0.35) {
        findings.push(`[${b.districtId}] elevator ${label} blocked entry`);
      }
    }

    // Full ride UP through every floor and back DOWN to Ground L1
    let rider = createInitialPlayerState(el.minX - 1.0, 0, elMidZ, Math.PI * 0.5);
    for (let i = 0; i < 120; i++) {
      rider = stepPlayerPhysics(rider, { moveX: 0, moveZ: 1, run: false }, physicsWorld, 1 / 60);
      if (rider.x >= elMidX) break;
    }
    const rideTargets = [...b.floors.slice(1).map((f) => f.index), 0];
    for (const tf of rideTargets) {
      callElevatorToFloor(el, tf);
      for (let i = 0; i < 900; i++) {
        stepElevators([el], 1 / 60, physicsWorld.doors);
        rider = stepPlayerPhysics(rider, { moveX: 0, moveZ: 0, run: false }, physicsWorld, 1 / 60);
        if (!el.moving && el.currentFloorIndex === tf && el.doorProgress >= 0.99) break;
      }
      const targetY = b.floors[tf].elevationY;
      if (Math.abs(rider.y - targetY) > 0.25) {
        findings.push(`[${b.districtId}] rider y=${rider.y.toFixed(2)} != F${tf} y=${targetY.toFixed(2)}`);
      }
      let out = { ...rider, yaw: -Math.PI * 0.5 };
      for (let i = 0; i < 180; i++) {
        out = stepPlayerPhysics(out, { moveX: 0, moveZ: 1, run: false }, physicsWorld, 1 / 60);
        if (out.x <= el.minX - 1.0) break;
      }
      if (out.x > el.minX - 0.5 || Math.abs(out.y - targetY) > 0.25) {
        findings.push(`[${b.districtId}] elevator exit failed at F${tf}`);
      }
    }

    // Mid-flight retarget on 3-floor buildings (F0 -> F2 -> retarget F1)
    if (b.floors.length >= 3) {
      let rtRider = createInitialPlayerState(elMidX, 0, elMidZ, -Math.PI * 0.5);
      callElevatorToFloor(el, b.floors.length - 1);
      for (let i = 0; i < 120; i++) {
        stepElevators([el], 1 / 60, physicsWorld.doors);
        rtRider = stepPlayerPhysics(rtRider, { moveX: 0, moveZ: 0, run: false }, physicsWorld, 1 / 60);
      }
      callElevatorToFloor(el, 1);
      for (let i = 0; i < 900; i++) {
        stepElevators([el], 1 / 60, physicsWorld.doors);
        rtRider = stepPlayerPhysics(rtRider, { moveX: 0, moveZ: 0, run: false }, physicsWorld, 1 / 60);
        if (!el.moving && el.currentFloorIndex === 1 && el.doorProgress >= 0.99) break;
      }
      for (let i = 0; i < 180; i++) {
        rtRider = stepPlayerPhysics(rtRider, { moveX: 0, moveZ: 1, run: false }, physicsWorld, 1 / 60);
      }
      if (el.currentFloorIndex !== 1 || rtRider.x > el.minX - 0.5 || Math.abs(rtRider.y - b.floors[1].elevationY) > 0.25) {
        findings.push(`[${b.districtId}] mid-flight retarget to F1 failed`);
      }
    }
  }

  assert.deepEqual(findings, [], findings.join('\n'));
});

test('All 9 main entrance doors open both ways and admit/exit players cleanly', () => {
  const { physicsWorld } = buildMasterPhysicsWorld();
  const findings: string[] = [];

  for (const b of MEGABUILDING_SPECS) {
    const mainDoor = physicsWorld.doors.find((d) => d.id === `${b.districtId}:door:main`)!;
    mainDoor.openProgress = 0;
    mainDoor.manualOpen = false;
    const exit = getBuildingExteriorExitSpawnWorld(b.districtId);

    let p = createInitialPlayerState(exit.x, 0, exit.z, exit.yaw);
    for (let i = 0; i < 360; i++) {
      stepDoors(physicsWorld.doors, p.x, p.y, p.z, 1 / 60);
      p = stepPlayerPhysics(p, { moveX: 0, moveZ: 1, run: true }, physicsWorld, 1 / 60);
    }
    const locIn = locatePlayerInWorld(p.x, p.y, p.z);
    if (!locIn.insideBuilding || locIn.districtId !== b.districtId) {
      findings.push(`[${b.districtId}] main door walk-in failed`);
    }

    p = { ...p, yaw: exit.yaw + Math.PI };
    for (let i = 0; i < 360; i++) {
      stepDoors(physicsWorld.doors, p.x, p.y, p.z, 1 / 60);
      p = stepPlayerPhysics(p, { moveX: 0, moveZ: 1, run: true }, physicsWorld, 1 / 60);
    }
    if (locatePlayerInWorld(p.x, p.y, p.z).insideBuilding) {
      findings.push(`[${b.districtId}] main door walk-out failed`);
    }
  }

  assert.deepEqual(findings, [], findings.join('\n'));
});

test('Upper atrium balconies, stairwell cutouts, and roof/skylight enclosures have zero gaps', () => {
  const { physicsWorld } = buildMasterPhysicsWorld();
  const findings: string[] = [];

  for (const b of MEGABUILDING_SPECS) {
    const ahw = b.atriumWidthM * 0.5;
    const ahd = b.atriumDepthM * 0.5;
    const mainStair = b.stairs.find((s) => s.id === `${b.districtId}:stair:main`);
    const upperStair = b.stairs.find((s) => s.id === `${b.districtId}:stair:upper`);

    for (let fi = 1; fi < b.floors.length; fi++) {
      const flY = b.floors[fi].elevationY;
      for (let x = -ahw + 0.5; x <= ahw - 0.5; x += 0.5) {
        const inMainGap = fi === 1 && mainStair && x >= mainStair.minX - 0.5 && x <= mainStair.maxX + 0.5;
        if (!inMainGap && !isSolidBlockingCapsule(physicsWorld, b.worldCenterX + x, flY, b.worldCenterZ - ahd, new Set(), 0.28)) {
          findings.push(`[${b.districtId}] F${fi} unguarded north atrium edge x=${x.toFixed(1)}`);
        }
        if (!isSolidBlockingCapsule(physicsWorld, b.worldCenterX + x, flY, b.worldCenterZ + ahd, new Set(), 0.28)) {
          findings.push(`[${b.districtId}] F${fi} unguarded south atrium edge x=${x.toFixed(1)}`);
        }
      }
      for (let z = -ahd + 0.5; z <= ahd - 0.5; z += 0.5) {
        if (!isSolidBlockingCapsule(physicsWorld, b.worldCenterX - ahw, flY, b.worldCenterZ + z, new Set(), 0.28)) {
          findings.push(`[${b.districtId}] F${fi} unguarded west atrium edge z=${z.toFixed(1)}`);
        }
        if (!isSolidBlockingCapsule(physicsWorld, b.worldCenterX + ahw, flY, b.worldCenterZ + z, new Set(), 0.28)) {
          findings.push(`[${b.districtId}] F${fi} unguarded east atrium edge z=${z.toFixed(1)}`);
        }
      }

      if (fi >= 2 && upperStair) {
        const cutMinZ = Math.max(-ahd, upperStair.minZ);
        const cutMaxZ = Math.min(ahd, upperStair.maxZ);
        for (let z = cutMinZ + 0.5; z <= cutMaxZ - 0.1; z += 0.5) {
          if (!isSolidBlockingCapsule(physicsWorld, b.worldCenterX + upperStair.minX - 0.12, flY, b.worldCenterZ + z, new Set(), 0.28)) {
            findings.push(`[${b.districtId}] F${fi} unguarded upper stair west edge z=${z.toFixed(1)}`);
          }
          if (!isSolidBlockingCapsule(physicsWorld, b.worldCenterX + upperStair.maxX + 0.12, flY, b.worldCenterZ + z, new Set(), 0.28)) {
            findings.push(`[${b.districtId}] F${fi} unguarded upper stair east edge z=${z.toFixed(1)}`);
          }
        }
        for (let x = upperStair.minX; x <= upperStair.maxX; x += 0.5) {
          if (!isSolidBlockingCapsule(physicsWorld, b.worldCenterX + x, flY, b.worldCenterZ + cutMaxZ + 0.12, new Set(), 0.28)) {
            findings.push(`[${b.districtId}] F${fi} unguarded upper stair south edge x=${x.toFixed(1)}`);
          }
        }
      }
    }

    for (let lx = -b.widthM * 0.45; lx <= b.widthM * 0.45; lx += 4) {
      for (let lz = -b.depthM * 0.45; lz <= b.depthM * 0.45; lz += 4) {
        if (!hasCeilingAbove(physicsWorld, b.worldCenterX + lx, b.shellHeightM - 0.5, b.worldCenterZ + lz)) {
          findings.push(`[${b.districtId}] missing roof/skylight collider at (${lx.toFixed(1)}, ${lz.toFixed(1)})`);
        }
      }
    }
  }

  assert.deepEqual(findings, [], findings.join('\n'));
});

test('All 474 room camera presets and cinematic arrivals are clear of walls, ceilings, and furniture', () => {
  const { physicsWorld } = buildMasterPhysicsWorld();
  const findings: string[] = [];

  for (const er of NOCTURNE_ENDPOINT_ROOMS) {
    const b = MEGABUILDING_SPECS.find((sp) => sp.districtId === er.districtId)!;
    const flY = b.floors[er.floorIndex].elevationY;
    const ceilY = getFloorCeilingY(b, er.floorIndex);
    const openDoors = new Set<string>([`${b.districtId}:door:main`, `${b.elevator.id}:landing:${er.floorIndex}`]);
    const plaza = getPlazaSpawnWorld(b.districtId);

    for (const presetId of ROOM_CAMERA_PRESET_ORDER) {
      const pose = resolveWorldCameraPreset(er.districtId, er.roomId, presetId);
      assert.ok(pose, `Missing preset ${presetId} for ${er.roomId}`);
      const camHit = isPointInsideSolid(physicsWorld, pose.position.x, pose.position.y, pose.position.z, openDoors, 0.05);
      if (camHit) findings.push(`[${er.districtId}] ${er.roomId}:${presetId} camera inside ${camHit.id}`);
      if (presetId === 'hud' || presetId === 'entry' || presetId === 'workstation' || presetId === 'exit') {
        const capHit = isSolidBlockingCapsule(physicsWorld, pose.position.x, pose.floorY, pose.position.z, openDoors);
        if (capHit) findings.push(`[${er.districtId}] ${er.roomId}:${presetId} player capsule overlaps ${capHit.id}`);
        if (!hasFloorSupportAt(physicsWorld, pose.position.x, pose.floorY, pose.position.z, 0.35)) {
          findings.push(`[${er.districtId}] ${er.roomId}:${presetId} missing floor slab`);
        }
      }
      if (pose.position.y >= ceilY - 0.15) {
        findings.push(`[${er.districtId}] ${er.roomId}:${presetId} camera above ceiling`);
      }
      if (pose.position.y <= flY + 0.5) {
        findings.push(`[${er.districtId}] ${er.roomId}:${presetId} camera below floor threshold`);
      }
    }

    const cine = buildCinematicRoomEntryToHudPath(
      er.districtId,
      er.roomId,
      { x: plaza.x, y: 1.64, z: plaza.z },
      { x: b.worldCenterX, y: 1.64, z: b.worldCenterZ },
      62,
      { targetPresetId: 'entry' },
    );
    if (cine) {
      const arrHit = isSolidBlockingCapsule(physicsWorld, cine.arrivalPose.position.x, cine.arrivalPose.floorY, cine.arrivalPose.position.z, openDoors);
      if (arrHit) findings.push(`[${er.districtId}] ${er.roomId} cinematic arrival overlaps ${arrHit.id}`);
    }
  }

  assert.deepEqual(findings, [], findings.join('\n'));
});

test('locatePlayerInWorld returns floor-accurate concourse identity on upper floors instead of ground atrium', () => {
  for (const b of MEGABUILDING_SPECS) {
    for (const f of b.floors) {
      const lx = b.elevator.localMinX - 1.0;
      const lz = (b.elevator.localMinZ + b.elevator.localMaxZ) * 0.5;
      const loc = locatePlayerInWorld(b.worldCenterX + lx, f.elevationY, b.worldCenterZ + lz);
      assert.equal(loc.insideBuilding, true);
      assert.equal(loc.districtId, b.districtId);
      assert.equal(loc.floorIndex, f.index);
      assert.ok(loc.roomId, `Expected non-null interior roomId for ${b.districtId} F${f.index}`);
      if (f.index > 0) {
        assert.notEqual(
          loc.roomId,
          `${b.districtId}:r:atrium`,
          `${b.districtId} F${f.index} concourse must not leak ground-floor atrium roomId`,
        );
        const groundAtrium = b.rooms.find((r) => r.floorIndex === 0 && r.id === `${b.districtId}:r:atrium`);
        if (groundAtrium) {
          assert.notEqual(
            loc.roomName,
            groundAtrium.name,
            `${b.districtId} F${f.index} concourse must not leak ground-floor atrium roomName`,
          );
        }
      }
    }
  }
});

test('Commons Draftwork Cafeteria, Community Theatre, inter-district bridges, and display destinations are traversable', () => {
  const { physicsWorld } = buildMasterPhysicsWorld();
  const commons = MEGABUILDING_SPECS.find((b) => b.districtId === 'commons')!;
  const open = new Set<string>(['commons:door:main']);

  // Cafeteria entrance, spawn, tables, and walk-in
  assert.equal(isSolidBlockingCapsule(physicsWorld, commons.worldCenterX + DRAFTWORK_CAFETERIA_ENTRANCE_LOCAL.x, 0, commons.worldCenterZ + DRAFTWORK_CAFETERIA_ENTRANCE_LOCAL.z, open), null);
  assert.equal(isSolidBlockingCapsule(physicsWorld, commons.worldCenterX + DRAFTWORK_CAFETERIA_SPAWN_LOCAL.x, 0, commons.worldCenterZ + DRAFTWORK_CAFETERIA_SPAWN_LOCAL.z, open), null);
  for (const tbl of DRAFTWORK_CAFETERIA_TABLES) {
    const gp = getDraftworkCafeteriaTableGatherPoseWorld(tbl, commons.worldCenterX, commons.worldCenterZ);
    assert.equal(isSolidBlockingCapsule(physicsWorld, gp.x, gp.y, gp.z, open), null, `Cafeteria table ${tbl.id} gather pose blocked`);
  }
  let cafeWalk = createInitialPlayerState(
    commons.worldCenterX + DRAFTWORK_CAFETERIA_ENTRANCE_LOCAL.x + 1.5,
    0,
    commons.worldCenterZ + DRAFTWORK_CAFETERIA_ENTRANCE_LOCAL.z,
    DRAFTWORK_CAFETERIA_ENTRANCE_LOCAL.yaw,
  );
  for (let i = 0; i < 120; i++) {
    cafeWalk = stepPlayerPhysics(cafeWalk, { moveX: 0, moveZ: 1, run: false }, physicsWorld, 1 / 60);
  }
  assert.equal(locatePlayerInWorld(cafeWalk.x, cafeWalk.y, cafeWalk.z).roomId, DRAFTWORK_CAFETERIA_ID);

  // Community Theatre entrance, spawn, walk-in, and both stage steps
  assert.equal(isSolidBlockingCapsule(physicsWorld, commons.worldCenterX + COMMUNITY_THEATRE_ENTRANCE_LOCAL.x, 0, commons.worldCenterZ + COMMUNITY_THEATRE_ENTRANCE_LOCAL.z, open), null);
  assert.equal(isSolidBlockingCapsule(physicsWorld, commons.worldCenterX + COMMUNITY_THEATRE_SPAWN_LOCAL.x, 0, commons.worldCenterZ + COMMUNITY_THEATRE_SPAWN_LOCAL.z, open), null);
  let theatreWalk = createInitialPlayerState(
    commons.worldCenterX + COMMUNITY_THEATRE_ENTRANCE_LOCAL.x,
    0,
    commons.worldCenterZ + COMMUNITY_THEATRE_ENTRANCE_LOCAL.z - 2.0,
    0,
  );
  for (let i = 0; i < 180; i++) {
    theatreWalk = stepPlayerPhysics(theatreWalk, { moveX: 0, moveZ: 1, run: false }, physicsWorld, 1 / 60);
  }
  assert.equal(locatePlayerInWorld(theatreWalk.x, theatreWalk.y, theatreWalk.z).roomId, COMMUNITY_THEATRE_ROOM_ID);
  const st = COMMUNITY_THEATRE_STAGE;
  for (const side of [-1, 1]) {
    const sx = commons.worldCenterX + st.x + side * (st.w * 0.5 - 1.2);
    let stepWalk = createInitialPlayerState(sx, 0, commons.worldCenterZ + st.z - st.d * 0.5 - 1.4, 0);
    for (let i = 0; i < 180; i++) {
      stepWalk = stepPlayerPhysics(stepWalk, { moveX: 0, moveZ: 1, run: false }, physicsWorld, 1 / 60);
    }
    assert.ok(stepWalk.y >= st.h - 0.15, `Stage step side=${side} failed to climb onto stage`);
  }

  // Full bridge crossings (ramp -> deck -> far ramp -> ground)
  for (const tr of getTrimmedRoadSegments()) {
    if (tr.seg.kind !== 'bridge') continue;
    const mx = (tr.sx + tr.ex) * 0.5;
    const mz = (tr.sz + tr.ez) * 0.5;
    const sinR = Math.sin(tr.angle);
    const cosR = Math.cos(tr.angle);
    const totalHalf = tr.length * 0.5 + BRIDGE_DECK_STANDARD.rampLengthM + 2.0;
    const sx = mx - sinR * totalHalf;
    const sz = mz - cosR * totalHalf;
    const ex = mx + sinR * totalHalf;
    const ez = mz + cosR * totalHalf;
    let p = createInitialPlayerState(sx, 0, sz, Math.atan2(ex - sx, ez - sz));
    let maxY = 0;
    for (let i = 0; i < 12000; i++) {
      p = stepPlayerPhysics(p, { moveX: 0, moveZ: 1, run: true }, physicsWorld, 1 / 60);
      if (p.y > maxY) maxY = p.y;
      if (Math.hypot(p.x - ex, p.z - ez) < 1.5) break;
    }
    assert.ok(maxY >= BRIDGE_DECK_STANDARD.deckTopY - 0.2, `Bridge ${tr.seg.id} did not reach deck height`);
    assert.ok(Math.hypot(p.x - ex, p.z - ez) < 3.0, `Bridge ${tr.seg.id} did not finish crossing (distLeft=${Math.hypot(p.x - ex, p.z - ez).toFixed(1)})`);
    assert.ok(p.y <= 0.35, `Bridge ${tr.seg.id} did not return to ground y=0 (endY=${p.y.toFixed(2)})`);
  }

  // Portal/display registry and endpoint registry rooms all exist on their declared floors
  for (const er of NOCTURNE_ENDPOINT_ROOMS) {
    const b = MEGABUILDING_SPECS.find((sp) => sp.districtId === er.districtId);
    assert.ok(b, `Missing building for endpoint ${er.roomId}`);
    const r = b.rooms.find((rm) => rm.id === er.roomId);
    assert.ok(r, `Missing room ${er.roomId} in ${er.districtId}`);
    assert.equal(r.floorIndex, er.floorIndex, `Floor mismatch for ${er.roomId}`);
  }
  for (const disp of WORLD_DISPLAY_REGISTRY) {
    const b = MEGABUILDING_SPECS.find((sp) => sp.districtId === disp.districtId);
    assert.ok(b, `Missing building for display ${disp.id}`);
    assert.ok(b.rooms.some((rm) => rm.id === disp.roomId), `Display ${disp.id} targets missing room ${disp.roomId}`);
  }
});

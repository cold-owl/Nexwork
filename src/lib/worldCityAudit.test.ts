import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  MEGABUILDING_SPECS,
  buildMasterPhysicsWorld,
  getPlazaSpawnWorld,
} from './nocturneBuildingSpecs.ts';
import {
  ESCALATORS,
  PRT_POD_ROUTES,
  PRT_POD_STOPS,
  appendTransitPhysics,
} from './nocturneTransit.ts';
import {
  PLAYER_HEIGHT_M,
  PLAYER_RADIUS_M,
  callElevatorToFloor,
  createInitialPlayerState,
  isColliderActive,
  stepDoors,
  stepPlayerPhysics,
} from './nocturnePhysics.ts';

function buildFullWorld() {
  const { physicsWorld, interactables } = buildMasterPhysicsWorld();
  appendTransitPhysics(physicsWorld, interactables);
  return { world: physicsWorld, interactables };
}

function getSolidHitsAtPoint(
  world: ReturnType<typeof buildFullWorld>['world'],
  x: number,
  y: number,
  z: number,
  radius = PLAYER_RADIUS_M,
  height = PLAYER_HEIGHT_M,
  includeFloors = false,
): string[] {
  const hits: string[] = [];
  for (const c of world.colliders) {
    if (c.category === 'door') continue;
    if (!includeFloors && c.category === 'floor' && c.maxY <= y + 0.08) continue;
    const dx = Math.max(c.minX - x, 0, x - c.maxX);
    const dz = Math.max(c.minZ - z, 0, z - c.maxZ);
    if (dx * dx + dz * dz < radius * radius) {
      if (y < c.maxY - 0.06 && y + height > c.minY + 0.06) {
        hits.push(`${c.id}(${c.category})`);
      }
    }
  }
  return hits;
}

describe('NOCTURNE nine-district city architecture & reachability audit', () => {
  it('registers a live, interactable sliding entrance door and collider for all nine buildings', () => {
    const { world, interactables } = buildFullWorld();
    const mainDoors = world.doors.filter((door) => door.id.endsWith(':door:main'));
    assert.equal(mainDoors.length, MEGABUILDING_SPECS.length);
    assert.equal(
      world.doors.length,
      MEGABUILDING_SPECS.length + MEGABUILDING_SPECS.reduce((sum, building) => sum + building.floors.length, 0),
      'Every elevator floor must also have a registered landing gate',
    );

    const doorsById = new Map(world.doors.map((door) => [door.id, door]));
    for (const building of MEGABUILDING_SPECS) {
      const doorId = `${building.districtId}:door:main`;
      const door = doorsById.get(doorId);
      assert.ok(door, `${building.districtId} missing physical sliding door state`);
      assert.equal(door.widthM, building.doorWidthM);
      assert.equal(door.heightM, building.doorHeightM);
      assert.equal(door.manualOpen, false);
      assert.equal(door.slideAxis, building.entranceSide === 'north' || building.entranceSide === 'south' ? 'x' : 'z');

      const collider = world.colliders.find((candidate) => candidate.id === `${doorId}:col`);
      assert.ok(collider, `${building.districtId} missing door collision volume`);
      assert.equal(door.collider, collider);
      assert.equal(collider.doorId, doorId);

      const interactable = interactables.find((candidate) => candidate.doorId === doorId);
      assert.ok(interactable, `${building.districtId} missing raycast/proximity door interactable`);
      assert.equal(interactable.kind, 'door');

      const doorMap = new Map(world.doors.map((entry) => [entry.id, entry]));
      assert.equal(isColliderActive(collider, doorMap), true, `${building.districtId} door must block while closed`);
      door.manualOpen = true;
      stepDoors(world.doors, door.centerX, 0, door.centerZ, 1);
      assert.equal(door.openProgress, 1, `${building.districtId} door must animate fully open`);
      assert.equal(isColliderActive(collider, doorMap), false, `${building.districtId} door collider must release when open`);

      door.manualOpen = false;
      stepDoors(world.doors, door.centerX + 100, 0, door.centerZ + 100, 1);
      assert.equal(door.openProgress, 0, `${building.districtId} door must animate closed when unoccupied`);
      assert.equal(isColliderActive(collider, doorMap), true, `${building.districtId} closed door must restore collision`);
    }
  });

  it('keeps every building monumental entrance unobstructed from plaza into the atrium', () => {
    const { world } = buildFullWorld();
    for (const b of MEGABUILDING_SPECS) {
      const hw = b.widthM * 0.5;
      const hd = b.depthM * 0.5;
      let sx = b.worldCenterX;
      let sz = b.worldCenterZ;
      let dx = 0;
      let dz = 0;
      let maxD = 0;
      if (b.entranceSide === 'north') { sz -= hd + 6; dz = 1; maxD = hd + 12; }
      if (b.entranceSide === 'south') { sz += hd + 6; dz = -1; maxD = hd + 12; }
      if (b.entranceSide === 'east') { sx += hw + 6; dx = -1; maxD = hw + 12; }
      if (b.entranceSide === 'west') { sx -= hw + 6; dx = 1; maxD = hw + 12; }
      for (let d = 0; d <= maxD; d += 0.5) {
        const px = sx + dx * d;
        const pz = sz + dz * d;
        const hits = getSolidHitsAtPoint(world, px, 0, pz);
        assert.deepEqual(
          hits,
          [],
          `${b.districtId} (${b.entranceSide}) entrance blocked at d=${d}m local=(${(px - b.worldCenterX).toFixed(1)}, ${(pz - b.worldCenterZ).toFixed(1)})`,
        );
      }
      const spawn = getPlazaSpawnWorld(b.districtId);
      assert.deepEqual(
        getSolidHitsAtPoint(world, spawn.x, spawn.y, spawn.z),
        [],
        `${b.districtId} plaza spawn intersects solid geometry`,
      );
    }
  });

  it('keeps every elevator shaft vertically open through upper floor slabs and delivers riders cleanly', () => {
    const { world } = buildFullWorld();
    const eps = 1e-3;
    for (const b of MEGABUILDING_SPECS) {
      const el = world.elevators.find((e) => e.id === `${b.districtId}:elevator:main`);
      assert.ok(el, `Missing elevator for ${b.districtId}`);
      const interiorOverlapSlabs = world.colliders.filter(
        (c) =>
          c.category === 'floor' &&
          c.maxY > 1 &&
          c.minX < el.maxX - eps &&
          c.maxX > el.minX + eps &&
          c.minZ < el.maxZ - eps &&
          c.maxZ > el.minZ + eps,
      );
      assert.deepEqual(
        interiorOverlapSlabs.map((c) => c.id),
        [],
        `${b.districtId} elevator shaft sliced by upper floor slab(s)`,
      );

      let player = createInitialPlayerState(
        (el.minX + el.maxX) * 0.5,
        0,
        (el.minZ + el.maxZ) * 0.5,
        0,
      );
      const topIndex = b.floors.length - 1;
      const topY = b.floors[topIndex].elevationY;
      callElevatorToFloor(el, topIndex);
      for (let i = 0; i < 400; i++) {
        player = stepPlayerPhysics(player, { moveX: 0, moveZ: 0, run: false }, world, 0.02);
      }
      assert.ok(
        Math.abs(player.y - topY) < 0.25,
        `${b.districtId} elevator failed to reach top floor (${player.y.toFixed(2)} vs ${topY.toFixed(2)})`,
      );
    }
  });

  it('keeps upper stairwells open through L3 floor slabs and walkable to the top floor', () => {
    const { world } = buildFullWorld();
    const eps = 1e-3;
    for (const b of MEGABUILDING_SPECS) {
      const upper = world.stairs.find((s) => s.id === `${b.districtId}:stair:upper`);
      if (!upper) continue;
      const topFloorY = b.floors[2].elevationY;
      const blockingSlabs = world.colliders.filter(
        (c) =>
          c.category === 'floor' &&
          Math.abs(c.maxY - topFloorY) < 0.25 &&
          c.minX < upper.maxX - eps &&
          c.maxX > upper.minX + eps &&
          c.minZ < upper.maxZ - 0.1 &&
          c.maxZ > upper.minZ + 0.5,
      );
      assert.deepEqual(
        blockingSlabs.map((c) => c.id),
        [],
        `${upper.id} blocked by L3 slab cutout omission`,
      );

      const cx = (upper.minX + upper.maxX) * 0.5;
      let player = createInitialPlayerState(cx, upper.endY, upper.maxZ - 0.3, Math.PI);
      for (let i = 0; i < 450; i++) {
        player = stepPlayerPhysics(
          player,
          { moveX: 0, moveZ: 1, run: true, referenceYaw: Math.PI },
          world,
          0.02,
        );
      }
      assert.ok(
        Math.abs(player.y - upper.startY) < 0.35,
        `${upper.id} climb stopped at ${player.y.toFixed(2)} (expected ${upper.startY.toFixed(2)})`,
      );
    }
  });

  it('provides walkable elevated physics decks and ramps for both diagonal inter-district bridges', () => {
    const { world } = buildFullWorld();
    const decks = (world.orientedDecks ?? []).filter((d) => d.id.endsWith(':deck'));
    assert.equal(decks.length, 2, 'Expected both inter-district road bridges to have oriented deck colliders');
    for (const deck of decks) {
      let player = createInitialPlayerState(deck.centerX, deck.startY, deck.centerZ, 0);
      player = stepPlayerPhysics(player, { moveX: 0, moveZ: 0, run: false }, world, 0.05);
      assert.ok(
        Math.abs(player.y - deck.startY) < 0.15,
        `${deck.id} did not support standing player at deck top (${player.y.toFixed(2)} vs ${deck.startY})`,
      );
    }
  });

  it('keeps all skybridge, station, and underground escalators clear of walls and pools', () => {
    const { world } = buildFullWorld();
    for (const esc of ESCALATORS) {
      const cx = (esc.minX + esc.maxX) * 0.5;
      const cz = (esc.minZ + esc.maxZ) * 0.5;
      for (let t = 0.08; t <= 0.92; t += 0.14) {
        const x = esc.axis === 'x' ? esc.minX + (esc.maxX - esc.minX) * t : cx;
        const z = esc.axis === 'z' ? esc.minZ + (esc.maxZ - esc.minZ) * t : cz;
        const y = esc.startY + (esc.endY - esc.startY) * t;
        const hits = getSolidHitsAtPoint(world, x, y, z, 0.28, 1.7, true);
        assert.deepEqual(
          hits,
          [],
          `Escalator ${esc.id} intersects solid geometry at t=${t.toFixed(2)}`,
        );
      }
    }
  });

  it('keeps all PRT pod stops clear of reflecting pools and anchored to their route endpoints', () => {
    const { world } = buildFullWorld();
    const stopMap = new Map(PRT_POD_STOPS.map((s) => [s.id, s]));
    for (const stop of PRT_POD_STOPS) {
      assert.deepEqual(
        getSolidHitsAtPoint(world, stop.x, 0, stop.z, 0.35, 1.7),
        [],
        `PRT pod stop ${stop.id} intersects solid geometry or reflecting pool`,
      );
    }
    for (const route of PRT_POD_ROUTES) {
      const from = stopMap.get(route.fromStopId);
      const to = stopMap.get(route.toStopId);
      assert.ok(from && to, `Route ${route.id} references unknown stop`);
      const first = route.waypoints[0];
      const last = route.waypoints[route.waypoints.length - 1];
      assert.ok(Math.hypot(first.x - from.x, first.z - from.z) < 0.01, `${route.id} start mismatches ${from.id}`);
      assert.ok(Math.hypot(last.x - to.x, last.z - to.z) < 0.01, `${route.id} end mismatches ${to.id}`);
    }
  });
});

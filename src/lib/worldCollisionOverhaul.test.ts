import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  PLAYER_RADIUS_M,
  VEHICLE_COLLISION_RADIUS_M,
  createInitialPlayerState,
  getDynamicColliderCount,
  hasDynamicCollider,
  invalidatePhysicsWorldCache,
  queryPhysicsWorldNearby,
  registerDynamicCollider,
  stepPlayerPhysics,
  unregisterDynamicCollider,
  updateDynamicCollider,
  type PhysicsWorld,
} from './nocturnePhysics';
import { MEGABUILDING_SPECS, buildMasterPhysicsWorld } from './nocturneBuildingSpecs';
import {
  MAGLEV_STATIONS,
  PRT_POD_STOPS,
  appendTransitPhysics,
} from './nocturneTransit';
import {
  CANAL_INNER_R_M,
  CANAL_OUTER_R_M,
  UNDERGROUND_PORTAL_HEADHOUSES,
  getMasterplanLayout,
  getTreeTrunkCollisionRadius,
  isPointInsidePrecomputedOBB,
  validateWorldPlacement,
} from './worldCollisionRegistry';
import { civicPlazaLocalToWorld } from './worldGeometryManifest';

function walkIntoPoint(
  world: PhysicsWorld,
  startX: number,
  startZ: number,
  targetX: number,
  targetZ: number,
  opts?: { y?: number; vehicleMode?: boolean; steps?: number; dt?: number },
) {
  const dx = targetX - startX;
  const dz = targetZ - startZ;
  const yaw = Math.atan2(dx, dz);
  let state = createInitialPlayerState(startX, opts?.y ?? 0, startZ, yaw);
  const steps = opts?.steps ?? 120;
  const dt = opts?.dt ?? 1 / 60;
  for (let i = 0; i < steps; i++) {
    state = stepPlayerPhysics(state, { moveX: 0, moveZ: 1, run: true, vehicleMode: opts?.vehicleMode }, world, dt);
  }
  return state;
}

describe('Complete World Collision Overhaul', () => {
  it('keeps the padded broadphase conservative for diagonal corners of rotated building and hub-pylon OBBs', () => {
    const c = Math.SQRT1_2;
    const obb = {
      id: 'rotated-clearance-regression',
      x: 0,
      z: 0,
      cosR: c,
      sinR: c,
      halfW: 10,
      halfD: 1,
      boundHalfX: c * 11,
      boundHalfZ: c * 11,
    };

    // This point is inside the expanded local box (x=13.8, z=4.9),
    // but outside the old under-sized world AABB broadphase.
    const expandedX = (13.8 + 4.9) * c;
    const expandedZ = (-13.8 + 4.9) * c;
    assert.equal(isPointInsidePrecomputedOBB(expandedX, expandedZ, obb, 4), true);

    // A point just beyond the padded local width is still rejected.
    const outsideX = 14.1 * c;
    const outsideZ = -14.1 * c;
    assert.equal(isPointInsidePrecomputedOBB(outsideX, outsideZ, obb, 4), false);
  });

  it('passes automatic placement validation with zero errors across the full 6km x 6km masterplan', () => {
    const { physicsWorld, interactables } = buildMasterPhysicsWorld();
    appendTransitPhysics(physicsWorld, interactables);
    const layout = getMasterplanLayout();
    const report = validateWorldPlacement(physicsWorld, layout);

    if (report.errorCount > 0) {
      console.error('Placement validation errors:', report.issues.slice(0, 15));
    }
    assert.equal(report.errorCount, 0, `Expected 0 placement errors, got ${report.errorCount}`);
    assert.ok(report.counts.trees > 600, `Expected lush relocated tree population (>600), got ${report.counts.trees}`);
    assert.ok(report.counts.streetLights >= 50, `Expected >=50 validated boulevard streetlights, got ${report.counts.streetLights}`);
    assert.ok(report.counts.relocatedTrees > 0, 'Expected placement validator to relocate offending trees out of roads/paths');
    assert.ok(report.counts.urbanBlocks > 150, `Expected >150 Layer-B urban blocks, got ${report.counts.urbanBlocks}`);
    assert.ok(report.counts.cylinders > report.counts.trees + report.counts.streetLights);
    assert.ok(report.counts.orientedBoxes > report.counts.urbanBlocks);
    assert.ok(report.counts.convexVolumes > 40, 'Expected Grand Ring Canal convex barrier segments');
  });

  it('still rejects undeclared elevated streetlights while allowing declared bridge-mounted fixtures', () => {
    const { physicsWorld } = buildMasterPhysicsWorld();
    const layout = getMasterplanLayout();
    const groundLight = layout.streetLights.find((light) => light.baseY === 0);
    assert.ok(groundLight, 'expected a ground-mounted boulevard streetlight');
    const groundPlinth = (physicsWorld.cylinders ?? []).find((c) => c.id === groundLight!.id);
    assert.ok(groundPlinth, 'expected its ground plinth collider');

    const unexpectedId = 'streetlight:unapproved-floating-fixture';
    physicsWorld.cylinders!.push({
      ...groundPlinth!,
      id: unexpectedId,
      x: 5_700,
      z: 5_700,
      minY: 1,
      maxY: 2,
    });
    const report = validateWorldPlacement(physicsWorld, layout);
    assert.ok(
      report.issues.some((issue) => issue.code === 'floating-solid' && issue.assetId === unexpectedId),
      'an elevated streetlight not declared by the layout must remain a placement error',
    );
  });

  it('registers solid colliders for portico piers, bollards, colonnade posts, balustrades & holo monoliths across all 9 districts', () => {
    const { physicsWorld, interactables } = buildMasterPhysicsWorld();
    appendTransitPhysics(physicsWorld, interactables);

    const aabbIds = new Set(physicsWorld.colliders.map((c) => c.id));
    const cylIds = new Set((physicsWorld.cylinders ?? []).map((c) => c.id));
    const obbIds = new Set((physicsWorld.orientedBoxes ?? []).map((c) => c.id));

    for (const spec of MEGABUILDING_SPECS) {
      for (const side of ['l', 'r']) {
        const pierId = `${spec.districtId}:portico-pier:${side}`;
        assert.ok(aabbIds.has(pierId) || obbIds.has(pierId), `Missing ${pierId}`);
        assert.ok(cylIds.has(`${spec.districtId}:portico-bollard:${side}`), `Missing portico bollard ${side} for ${spec.districtId}`);
        assert.ok(aabbIds.has(`${spec.districtId}:plaza:balustrade:${side}`), `Missing plaza balustrade ${side} for ${spec.districtId}`);
        assert.ok(aabbIds.has(`${spec.districtId}:plaza:holo-monolith:${side}`), `Missing holo monolith ${side} for ${spec.districtId}`);
        for (const bz of [10, 16, 22, 28, 34, 40, 46]) {
          assert.ok(cylIds.has(`${spec.districtId}:plaza-bollard:${side}:${bz}`), `Missing plaza bollard ${bz}`);
        }
        for (const pz of [16, 25, 34]) {
          assert.ok(aabbIds.has(`${spec.districtId}:plaza:colonnade-post:${side}:${pz}:in`), `Missing colonnade post in ${pz}`);
          assert.ok(aabbIds.has(`${spec.districtId}:plaza:colonnade-post:${side}:${pz}:out`), `Missing colonnade post out ${pz}`);
        }
      }
    }
  });

  it('registers all transit structure colliders (maglev piers, canopy cols, benches, kiosks, PRT pod stops, travelator, headhouses)', () => {
    const { physicsWorld, interactables } = buildMasterPhysicsWorld();
    appendTransitPhysics(physicsWorld, interactables);
    const aabbIds = new Set(physicsWorld.colliders.map((c) => c.id));
    const cylIds = new Set((physicsWorld.cylinders ?? []).map((c) => c.id));
    const obbIds = new Set((physicsWorld.orientedBoxes ?? []).map((c) => c.id));

    for (const st of MAGLEV_STATIONS) {
      for (let i = 0; i < 3; i++) assert.ok(aabbIds.has(`${st.id}:pier:${i}`), `Missing station pier ${st.id}:${i}`);
      for (let i = 0; i < 6; i++) assert.ok(aabbIds.has(`${st.id}:canopy-col:${i}`), `Missing canopy col ${st.id}:${i}`);
      assert.ok(aabbIds.has(`${st.id}:platform-terminal`), `Missing platform terminal ${st.id}`);
      assert.ok(aabbIds.has(`${st.id}:ground-kiosk`), `Missing ground kiosk ${st.id}`);
    }
    for (const stop of PRT_POD_STOPS) {
      assert.ok(obbIds.has(`${stop.id}:rear-wall`), `Missing pod stop wall ${stop.id}`);
      assert.ok(obbIds.has(`${stop.id}:post:l`) && obbIds.has(`${stop.id}:post:r`), `Missing pod stop posts ${stop.id}`);
      assert.ok(obbIds.has(`${stop.id}:bench`), `Missing pod stop bench ${stop.id}`);
      assert.ok(cylIds.has(`${stop.id}:bollard:l`) && cylIds.has(`${stop.id}:bollard:r`), `Missing pod stop bollards ${stop.id}`);
    }
    for (const head of UNDERGROUND_PORTAL_HEADHOUSES) {
      assert.ok(aabbIds.has(`${head.id}:wall:l`) && aabbIds.has(`${head.id}:wall:r`), `Missing headhouse walls ${head.id}`);
    }
    assert.ok([...cylIds].some((id) => id.startsWith('maglev-pier:core-loop:')));
    assert.ok([...cylIds].some((id) => id.startsWith('maglev-pier:horizon-spur:')));
    assert.ok([...aabbIds].some((id) => id.startsWith('travelator-arch-post:')));
  });

  it('physically blocks both walking player AND hover-vehicle against trees, streetlights, bollards, and Layer-B blocks', () => {
    const { physicsWorld, interactables } = buildMasterPhysicsWorld();
    appendTransitPhysics(physicsWorld, interactables);
    const layout = getMasterplanLayout();

    // 1. Tree trunk (walking + hover vehicle)
    const tree = layout.trees[0];
    const trunkR = getTreeTrunkCollisionRadius(tree.species, tree.scale);
    const pTree = walkIntoPoint(physicsWorld, tree.x, tree.z - (trunkR + 4.5), tree.x, tree.z, { steps: 90 });
    assert.ok(
      Math.hypot(pTree.x - tree.x, pTree.z - tree.z) >= trunkR + PLAYER_RADIUS_M - 0.05,
      `Player clipped into tree trunk ${tree.id}`,
    );
    const vTree = walkIntoPoint(physicsWorld, tree.x, tree.z - (trunkR + 8.0), tree.x, tree.z, { vehicleMode: true, steps: 60 });
    assert.ok(
      Math.hypot(vTree.x - tree.x, vTree.z - tree.z) >= trunkR + VEHICLE_COLLISION_RADIUS_M - 0.08,
      `Vehicle clipped into tree trunk ${tree.id}`,
    );

    // 2. Streetlight pole
    const lamp = layout.streetLights[0];
    const pLamp = walkIntoPoint(physicsWorld, lamp.x, lamp.z - 4.0, lamp.x, lamp.z, { steps: 90 });
    assert.ok(
      Math.hypot(pLamp.x - lamp.x, pLamp.z - lamp.z) >= 0.42 + PLAYER_RADIUS_M - 0.05,
      `Player clipped into streetlight ${lamp.id}`,
    );

    // 3. Central Nexus plaza bollard
    const nexus = MEGABUILDING_SPECS.find((b) => b.districtId === 'central-nexus')!;
    const bolPos = civicPlazaLocalToWorld(nexus, 7.85, 28, 0);
    const pBol = walkIntoPoint(physicsWorld, bolPos.x, bolPos.z - 3.0, bolPos.x, bolPos.z, { steps: 90 });
    assert.ok(
      Math.hypot(pBol.x - bolPos.x, pBol.z - bolPos.z) >= 0.14 + PLAYER_RADIUS_M - 0.05,
      'Player clipped into civic plaza bollard',
    );

    // 4. Layer-B rotated urban block
    const blk = layout.urbanBlocks[0];
    const rad = Math.max(blk.w, blk.d) * 0.5 + 10;
    const pBlk = walkIntoPoint(physicsWorld, blk.x + rad, blk.z, blk.x, blk.z, { steps: 140 });
    assert.ok(
      Math.hypot(pBlk.x - blk.x, pBlk.z - blk.z) > Math.min(blk.w, blk.d) * 0.45,
      `Player penetrated Layer-B urban block ${blk.id}`,
    );
  });

  it('allows walking straight across the Grand Ring Canal cardinal bridge while blocking water off-bridge', () => {
    const { physicsWorld, interactables } = buildMasterPhysicsWorld();
    appendTransitPhysics(physicsWorld, interactables);

    // On bridge (east cardinal, angle = 0 -> x = 995..1072, z = 0)
    const onBridge = walkIntoPoint(physicsWorld, CANAL_INNER_R_M - 16, 0, CANAL_OUTER_R_M + 16, 0, {
      vehicleMode: true,
      steps: 80,
    });
    assert.ok(onBridge.x > CANAL_INNER_R_M + 8, `Expected bridge crossing to advance past canal inner wall, got x=${onBridge.x}`);

    // Off bridge (diagonal angle = PI/4 -> midpoint inside water channel)
    const ang = Math.PI * 0.25;
    const sx = Math.cos(ang) * (CANAL_INNER_R_M - 8);
    const sz = Math.sin(ang) * (CANAL_INNER_R_M - 8);
    const tx = Math.cos(ang) * (CANAL_OUTER_R_M + 8);
    const tz = Math.sin(ang) * (CANAL_OUTER_R_M + 8);
    const offBridge = walkIntoPoint(physicsWorld, sx, sz, tx, tz, { steps: 140 });
    assert.ok(
      Math.hypot(offBridge.x, offBridge.z) <= CANAL_INNER_R_M + 0.5,
      `Expected canal water barrier to block off-bridge player, got r=${Math.hypot(offBridge.x, offBridge.z)}`,
    );
  });

  it('matches spatial hash grid queries to brute-force across cylinders, OBBs, capsules, and convex volumes', () => {
    const world: PhysicsWorld = {
      colliders: [],
      stairs: [],
      doors: [],
      elevators: [],
      cylinders: [
        { id: 'c1', category: 'pillar', x: 5, z: 5, radius: 1.5, minY: 0, maxY: 4 },
        { id: 'c2', category: 'pillar', x: 500, z: 500, radius: 2, minY: 0, maxY: 4 },
      ],
      orientedBoxes: [
        { id: 'o1', category: 'wall', centerX: 12, centerZ: -4, rotY: 0.7, halfWidthM: 3, halfDepthM: 1, minY: 0, maxY: 4 },
        { id: 'o2', category: 'wall', centerX: -300, centerZ: 200, rotY: 0.2, halfWidthM: 5, halfDepthM: 5, minY: 0, maxY: 4 },
      ],
      capsules: [
        { id: 'cap1', category: 'pillar', ax: 2, ay: 0, az: 2, bx: 2, by: 3, bz: 2, radius: 0.6 },
      ],
      convexVolumes: [
        {
          id: 'cv1',
          category: 'water',
          minY: 0,
          maxY: 2,
          vertices: [
            { x: -10, z: -10 },
            { x: -6, z: -10 },
            { x: -6, z: -6 },
            { x: -10, z: -6 },
          ],
        },
      ],
    };

    const near = queryPhysicsWorldNearby(world, 4, 2, 12);
    assert.ok(near.cylinders.some((c) => c.id === 'c1'));
    assert.ok(!near.cylinders.some((c) => c.id === 'c2'));
    assert.ok(near.orientedBoxes.some((b) => b.id === 'o1'));
    assert.ok(!near.orientedBoxes.some((b) => b.id === 'o2'));
    assert.ok(near.capsules.some((c) => c.id === 'cap1'));
    assert.ok(near.convexVolumes.some((v) => v.id === 'cv1'));
  });

  it('supports dynamic collider register/update/unregister lifecycle with zero duplicates and immediate cache invalidation', () => {
    const world: PhysicsWorld = { colliders: [], stairs: [], doors: [], elevators: [] };
    const id = 'dynamic:test-crate';

    registerDynamicCollider(world, {
      id,
      kind: 'aabb',
      collider: { id, category: 'furniture', minX: -1, maxX: 1, minY: 0, maxY: 2, minZ: 4, maxZ: 6 },
    });
    assert.equal(getDynamicColliderCount(world), 1);
    assert.ok(hasDynamicCollider(world, id));

    const blocked = walkIntoPoint(world, 0, 0, 0, 10, { steps: 90 });
    assert.ok(blocked.z <= 4 - PLAYER_RADIUS_M + 0.05, `Expected dynamic crate to block player, got z=${blocked.z}`);

    // Replace/update with same ID (must NOT duplicate!)
    updateDynamicCollider(world, {
      id,
      kind: 'cylinder',
      collider: { id, category: 'pillar', x: 0, z: 20, radius: 1, minY: 0, maxY: 3 },
    });
    assert.equal(getDynamicColliderCount(world), 1);
    assert.equal(world.colliders.length, 0);
    assert.equal(world.cylinders?.length, 1);

    // Unregister cleanly and verify path is immediately open
    assert.equal(unregisterDynamicCollider(world, id), true);
    assert.equal(getDynamicColliderCount(world), 0);
    assert.equal(hasDynamicCollider(world, id), false);
    assert.equal(world.cylinders?.length, 0);

    const openPath = walkIntoPoint(world, 0, 0, 0, 10, { steps: 160 });
    assert.ok(openPath.z > 6, `Expected removed dynamic crate to open path, got z=${openPath.z}`);

    // Verify in-place active=false toggle + invalidatePhysicsWorldCache disables collision immediately
    registerDynamicCollider(world, {
      id: 'tree:toggle-test',
      kind: 'cylinder',
      collider: { id: 'tree:toggle-test', category: 'pillar', x: 0, z: 4, radius: 0.8, minY: 0, maxY: 4 },
    });
    const blockedCyl = walkIntoPoint(world, 0, 0, 0, 8, { steps: 120 });
    assert.ok(blockedCyl.z <= 4 - 0.8 - PLAYER_RADIUS_M + 0.06);
    world.cylinders![0].active = false;
    invalidatePhysicsWorldCache(world);
    const passedDisabled = walkIntoPoint(world, 0, 0, 0, 8, { steps: 160 });
    assert.ok(passedDisabled.z > 6);
  });
});

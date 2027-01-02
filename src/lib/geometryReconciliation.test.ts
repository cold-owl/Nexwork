import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import {
  MEGABUILDING_SPECS,
  buildMasterPhysicsWorld,
  getMegabuildingSpec,
  getBuildingExteriorExitSpawnWorld,
  getPlazaSpawnWorld,
  locatePlayerInWorld,
} from './nocturneBuildingSpecs.ts';
import {
  MAX_STEP_HEIGHT_M,
  PLAYER_HEIGHT_M,
  PLAYER_RADIUS_M,
  createInitialPlayerState,
  stepPlayerPhysics,
  type AABBCollider,
} from './nocturnePhysics.ts';
import { computeSafeThirdPersonDistance } from './thirdPersonCamera.ts';
import { getMasterplanLayout, getTrimmedRoadSegments } from './worldCollisionRegistry.ts';
import {
  BENCH_BACKREST_TOP_EXTENSION_M,
  CIVIC_PORTICO_GEOMETRY,
  CIVIC_STREETLIGHT_GEOMETRY,
  BRIDGE_DECK_STANDARD,
  CIVIC_PLAZA_LAYOUT,
  getBridgeSidewalkTopY,
  getCivicPlazaWaterSurfaceY,
  COMMUNITY_THEATRE_GEOMETRY,
  DRAFTWORK_CAFETERIA_ARCH,
  RENDER_PHYSICS_ASSET_MANIFEST,
  civicPlazaLocalToWorld,
  civicPlazaLocalToWorldAABB,
  civicPlazaWorldToLocal,
  classifyColliderRole,
  getAtriumFixtureSpecs,
  getCivicPlazaLocalBoxes,
  validatePhysicsWorldColliders,
} from './worldGeometryManifest.ts';
import {
  DRAFTWORK_PARK_BENCHES,
  DRAFTWORK_PARK_FURNITURE,
  getDraftworkParkSpawnWorld,
  parkPlazaLocalToWorld,
} from './draftworkPark.ts';
import {
  DRAFTWORK_CAFETERIA_ENTRANCE_LOCAL,
  DRAFTWORK_CAFETERIA_TABLES,
  getDraftworkCafeteriaSpawnWorld,
} from './draftworkCafeteria.ts';
import {
  COMMUNITY_THEATRE_ROOM_ID,
  COMMUNITY_THEATRE_STAGE,
  getCommunityTheatreSpawnWorld,
} from './communityTheatre.ts';

function capsuleOverlapsCollider(
  x: number,
  y: number,
  z: number,
  c: AABBCollider,
): boolean {
  if (c.category === 'floor' || c.category === 'ceiling') return false;
  if (c.maxY <= y + MAX_STEP_HEIGHT_M * 0.55 || c.minY >= y + PLAYER_HEIGHT_M - 0.08) {
    return false;
  }
  const cx = Math.max(c.minX, Math.min(x, c.maxX));
  const cz = Math.max(c.minZ, Math.min(z, c.maxZ));
  return Math.hypot(x - cx, z - cz) < PLAYER_RADIUS_M;
}

describe('Phase 7 — render-to-physics geometry reconciliation', () => {
  it('returns the physical player fully outside every building after an exit across all entrance orientations', () => {
    const { physicsWorld } = buildMasterPhysicsWorld();
    for (const spec of MEGABUILDING_SPECS) {
      const spawn = getBuildingExteriorExitSpawnWorld(spec.districtId);
      const occupancy = locatePlayerInWorld(spawn.x, spawn.y, spawn.z);

      assert.equal(
        occupancy.insideBuilding,
        false,
        `${spec.districtId} exit spawn must not retain interior occupancy`,
      );
      assert.equal(
        occupancy.districtId,
        spec.districtId,
        `${spec.districtId} exit spawn must resolve to its own civic plaza`,
      );
      assert.equal(occupancy.nearPlaza, true, `${spec.districtId} exit spawn must remain near its plaza`);

      const dx = Math.abs(spawn.x - spec.worldCenterX);
      const dz = Math.abs(spawn.z - spec.worldCenterZ);
      const outsideX = Math.max(0, dx - spec.widthM * 0.5);
      const outsideZ = Math.max(0, dz - spec.depthM * 0.5);
      assert.ok(
        Math.hypot(outsideX, outsideZ) >= 1.5,
        `${spec.districtId} exit spawn must clear its shell by at least the minimum exit clearance`,
      );

      // The exit point must also be a genuinely free physical spawn, not merely
      // outside according to the room-membership classifier.
      let player = createInitialPlayerState(spawn.x, spawn.y, spawn.z, spawn.yaw);
      for (let frame = 0; frame < 12; frame++) {
        player = stepPlayerPhysics(
          player,
          { moveX: 0, moveZ: 0, run: false },
          physicsWorld,
          1 / 60,
        );
      }
      assert.ok(
        Math.hypot(player.x - spawn.x, player.z - spawn.z) < 0.05,
        `${spec.districtId} exit spawn must not overlap a wall, bollard, board, or other solid collider`,
      );
      assert.equal(player.grounded, true, `${spec.districtId} exit spawn must have ground support`);
    }
  });


  it('validates zero duplicate IDs and strictly positive finite bounds across all world colliders', () => {
    const { physicsWorld } = buildMasterPhysicsWorld();
    const validation = validatePhysicsWorldColliders(physicsWorld.colliders);
    assert.equal(validation.valid, true, JSON.stringify(validation));
    assert.equal(validation.duplicateIds.length, 0);
    assert.equal(validation.invalidBoundIds.length, 0);

    // Confirm validator rejects duplicate IDs and inverted/NaN bounds
    const bad = validatePhysicsWorldColliders([
      { id: 'dup', category: 'wall', minX: 0, maxX: 1, minY: 0, maxY: 1, minZ: 0, maxZ: 1 },
      { id: 'dup', category: 'wall', minX: 0, maxX: 1, minY: 0, maxY: 1, minZ: 0, maxZ: 1 },
      { id: 'inv', category: 'wall', minX: 2, maxX: 1, minY: 0, maxY: 1, minZ: 0, maxZ: 1 },
      { id: 'nan', category: 'wall', minX: 0, maxX: Number.NaN, minY: 0, maxY: 1, minZ: 0, maxZ: 1 },
    ]);
    assert.equal(bad.valid, false);
    assert.deepEqual(bad.duplicateIds, ['dup']);
    assert.deepEqual(bad.invalidBoundIds, ['inv', 'nan']);
  });

  it('classifies every collider category and manifests all custom render assets explicitly', () => {
    assert.equal(classifyColliderRole('floor'), 'walkable-support');
    assert.equal(classifyColliderRole('water'), 'non-walkable-volume');
    assert.equal(classifyColliderRole('wall'), 'solid');
    assert.equal(classifyColliderRole('pillar'), 'solid');
    assert.equal(classifyColliderRole('railing'), 'solid');
    assert.equal(classifyColliderRole('furniture'), 'solid');
    assert.equal(classifyColliderRole('door'), 'solid');
    assert.equal(classifyColliderRole('curb'), 'solid');

    const keys = new Set(RENDER_PHYSICS_ASSET_MANIFEST.map((m) => m.assetKey));
    for (const required of [
      'plaza-reflecting-pools',
      'plaza-granite-planters',
      'plaza-timber-benches',
      'atrium-wayfinding-column',
      'atrium-indoor-planters',
      'cafeteria-archway-posts',
      'theatre-stage-deck',
      'theatre-stage-access-steps',
      'theatre-proscenium-columns',
      'theatre-podium',
      'plaza-apron-promenade-lawn-ripples-canopies',
    ]) {
      assert.ok(keys.has(required), `missing manifest entry ${required}`);
    }
  });

  it('round-trips civic plaza coordinate transforms across all 4 entrance orientations', () => {
    for (const spec of MEGABUILDING_SPECS) {
      const sample = { plazaX: 18, plazaZ: 25 };
      const world = civicPlazaLocalToWorld(spec, sample.plazaX, sample.plazaZ, 0);
      const back = civicPlazaWorldToLocal(spec, world.x, world.z);
      assert.ok(
        Math.abs(back.plazaX - sample.plazaX) < 1e-6 && Math.abs(back.plazaZ - sample.plazaZ) < 1e-6,
        `${spec.districtId} (${spec.entranceSide}) round-trip mismatch`,
      );
    }

    // Verify Commons east-facing plaza transform matches existing parkPlazaLocalToWorld bit-for-bit
    const commons = getMegabuildingSpec('commons');
    const a = civicPlazaLocalToWorld(commons, -18, 25, 0.25);
    const b = parkPlazaLocalToWorld(commons.worldCenterX, commons.worldCenterZ, -18, 25, 0.25);
    assert.ok(Math.abs(a.x - b.x) < 1e-6);
    assert.ok(Math.abs(a.y - b.y) < 1e-6);
    assert.ok(Math.abs(a.z - b.z) < 1e-6);
  });

  it('anchors fountain ripple effects just above the actual pool water and below the basin rim', () => {
    for (const pool of CIVIC_PLAZA_LAYOUT.pools) {
      const waterTop = pool.waterCenterY + pool.waterH * 0.5;
      const curbTop = pool.curbCenterY + pool.curbH * 0.5;
      const rippleY = getCivicPlazaWaterSurfaceY(pool);
      assert.ok(rippleY > waterTop, `${pool.id} ripple must clear the water surface`);
      assert.ok(rippleY - waterTop <= 0.02, `${pool.id} ripple must stay close to the water surface`);
      assert.ok(rippleY < curbTop, `${pool.id} ripple must remain below the stone rim`);
    }
  });

  it('keeps reflecting water below its stone rim and Commons park bench backrests joined to their seats', () => {
    for (const pool of CIVIC_PLAZA_LAYOUT.pools) {
      const curbBottom = pool.curbCenterY - pool.curbH * 0.5;
      const curbTop = pool.curbCenterY + pool.curbH * 0.5;
      const waterBottom = pool.waterCenterY - pool.waterH * 0.5;
      const waterTop = pool.waterCenterY + pool.waterH * 0.5;
      assert.ok(waterBottom > curbBottom, `${pool.id} water bottom must sit inside the basin`);
      assert.ok(waterTop < curbTop, `${pool.id} water surface must remain below the stone rim`);
      assert.ok(pool.waterW < pool.curbW && pool.waterD < pool.curbD);
    }

    for (const bench of DRAFTWORK_PARK_BENCHES) {
      const seatTop = bench.baseY + bench.h - 0.01;
      const backrestBottom = bench.baseY + bench.h + 0.11 - 0.17;
      assert.ok(
        backrestBottom < seatTop,
        `${bench.id} backrest must intersect the seat instead of floating above it`,
      );
    }

  });

  it('extends civic and Commons Park bench colliders over their rendered backrests', () => {
    const { physicsWorld } = buildMasterPhysicsWorld();
    const collisionById = new Map(physicsWorld.colliders.map((collider) => [collider.id, collider]));

    for (const bench of CIVIC_PLAZA_LAYOUT.benches) {
      const collider = collisionById.get(`commons:plaza:${bench.id}`);
      assert.ok(collider, `Missing civic bench collider ${bench.id}`);
      assert.ok(
        Math.abs(collider.maxY - (bench.h + BENCH_BACKREST_TOP_EXTENSION_M)) < 1e-6,
        `${bench.id} collider must cover the rendered backrest top`,
      );
    }

    for (const bench of DRAFTWORK_PARK_FURNITURE.filter((fixture) => fixture.kind === 'bench')) {
      const collider = collisionById.get(bench.id);
      assert.ok(collider, `Missing Park bench collider ${bench.id}`);
      assert.ok(
        Math.abs(collider.maxY - (bench.baseY + bench.h + BENCH_BACKREST_TOP_EXTENSION_M)) < 1e-6,
        `${bench.id} collider must cover the rendered backrest top`,
      );
    }
  });

  it('matches boulevard streetlight plinth and pole collision volumes to visible geometry', () => {
    const { physicsWorld } = buildMasterPhysicsWorld();
    const layout = getMasterplanLayout();
    const cylinders = physicsWorld.cylinders ?? [];
    assert.ok(layout.streetLights.length > 0, 'expected registered boulevard streetlights');

    for (const light of layout.streetLights) {
      const plinth = cylinders.find((c) => c.id === light.id);
      const pole = cylinders.find((c) => c.id === `streetlight-shaft:${light.id}`);
      assert.ok(plinth, `${light.id} missing ground plinth collider`);
      assert.ok(pole, `${light.id} missing pole-shaft collider`);
      assert.equal(plinth.x, light.x);
      assert.equal(plinth.z, light.z);
      assert.equal(plinth.radius, CIVIC_STREETLIGHT_GEOMETRY.plinthBottomRadiusM);
      assert.equal(plinth.minY, light.baseY);
      assert.equal(plinth.maxY, light.baseY + CIVIC_STREETLIGHT_GEOMETRY.plinthHeightM);
      assert.equal(pole.x, light.x);
      assert.equal(pole.z, light.z);
      assert.equal(pole.radius, CIVIC_STREETLIGHT_GEOMETRY.poleBottomRadiusM);
      assert.equal(
        pole.minY,
        light.baseY + CIVIC_STREETLIGHT_GEOMETRY.poleCenterY - CIVIC_STREETLIGHT_GEOMETRY.poleHeightM * 0.5,
      );
      assert.equal(
        pole.maxY,
        light.baseY + CIVIC_STREETLIGHT_GEOMETRY.poleCenterY + CIVIC_STREETLIGHT_GEOMETRY.poleHeightM * 0.5,
      );
      assert.ok(pole.radius < plinth.radius, 'shaft collider must not inherit the plinth width');
    }
  });

  it('mounts bridge streetlights on the raised sidewalk and clear of pedestrian paths and parapets', () => {
    const { physicsWorld } = buildMasterPhysicsWorld();
    const layout = getMasterplanLayout();
    const bridgeLights = layout.streetLights.filter((light) => light.baseY > 0);
    const bridges = getTrimmedRoadSegments(layout.roadSegments).filter((road) => road.seg.kind === 'bridge');
    assert.ok(bridgeLights.length > 0, 'expected dedicated raised bridge luminaires');
    assert.ok(bridges.length > 0, 'expected elevated road bridges');

    const sidewalkTopY = getBridgeSidewalkTopY();
    assert.equal(
      sidewalkTopY,
      BRIDGE_DECK_STANDARD.deckGroupY +
        BRIDGE_DECK_STANDARD.sidewalkCenterY +
        BRIDGE_DECK_STANDARD.sidewalkThicknessM * 0.5,
    );

    for (const light of bridgeLights) {
      assert.equal(light.baseY, sidewalkTopY, `${light.id} must sit on the raised sidewalk`);
      const bridge = bridges.find((road) => {
        const along = (light.x - road.sx) * road.ux + (light.z - road.sz) * road.uz;
        const cross = Math.abs(
          (light.x - road.sx) * -road.uz + (light.z - road.sz) * road.ux,
        );
        return along >= 0 && along <= road.length && cross < road.seg.widthM * 0.5 + 6;
      });
      assert.ok(bridge, `${light.id} must belong to a trimmed bridge segment`);
      const offsetFromRoadEdge = Math.abs(
        (light.x - bridge!.sx) * -bridge!.uz + (light.z - bridge!.sz) * bridge!.ux,
      ) - bridge!.seg.widthM * 0.5;
      assert.ok(
        Math.abs(offsetFromRoadEdge - BRIDGE_DECK_STANDARD.streetlightOffsetFromRoadEdgeM) < 0.02,
        `${light.id} must use the bridge sidewalk mounting offset`,
      );

      const parapetCenterOffsetM = bridge!.seg.widthM * 0.5 + 3.95;
      const fixtureToParapetM = parapetCenterOffsetM -
        (bridge!.seg.widthM * 0.5 + BRIDGE_DECK_STANDARD.streetlightOffsetFromRoadEdgeM);
      assert.ok(
        fixtureToParapetM >
          CIVIC_STREETLIGHT_GEOMETRY.plinthBottomRadiusM + 0.14 + 0.2,
        `${light.id} plinth must clear the parapet collider`,
      );
      assert.ok(
        BRIDGE_DECK_STANDARD.streetlightOffsetFromRoadEdgeM -
          BRIDGE_DECK_STANDARD.sidewalkCenterOffsetM >
          0.3 + CIVIC_STREETLIGHT_GEOMETRY.plinthBottomRadiusM + 0.1,
        `${light.id} plinth must clear the pedestrian centerline`,
      );

      const plinth = (physicsWorld.cylinders ?? []).find((c) => c.id === light.id);
      const shaft = (physicsWorld.cylinders ?? []).find((c) => c.id === `streetlight-shaft:${light.id}`);
      assert.ok(plinth && shaft, `${light.id} must register both raised collision volumes`);
      assert.equal(plinth!.minY, sidewalkTopY);
      assert.equal(plinth!.maxY, sidewalkTopY + CIVIC_STREETLIGHT_GEOMETRY.plinthHeightM);
      assert.ok(
        shaft!.minY > BRIDGE_DECK_STANDARD.deckTopY,
        `${light.id} pole shaft must begin above the raised deck, not pierce it`,
      );
    }
  });

  it('keeps all nine rendered portico piers aligned with their physical collision footprints', () => {
    const { physicsWorld } = buildMasterPhysicsWorld();
    for (const spec of MEGABUILDING_SPECS) {
      const porticoWidth = spec.doorWidthM + CIVIC_PORTICO_GEOMETRY.widthBeyondDoorM;
      const porticoHeight = spec.doorHeightM + CIVIC_PORTICO_GEOMETRY.heightBeyondDoorM;
      for (const side of [-1, 1] as const) {
        const sideLabel = side < 0 ? 'l' : 'r';
        const plazaX = side * (
          porticoWidth * 0.5 - CIVIC_PORTICO_GEOMETRY.pierInsetFromOuterEdgeM
        );
        const plazaZ = CIVIC_PORTICO_GEOMETRY.depthM - CIVIC_PORTICO_GEOMETRY.pierInsetFromOuterEdgeM;
        const compareFootprint = (
          id: string,
          footprintM: number,
          minY: number,
          maxY: number,
        ) => {
          const expected = civicPlazaLocalToWorldAABB(spec, {
            id: `portico-pier-test-${sideLabel}`,
            category: 'pillar',
            role: 'solid',
            plazaX,
            plazaZ,
            w: footprintM,
            d: footprintM,
            minY,
            maxY,
          });
          const actual = physicsWorld.colliders.find(
            (collider) => collider.id === id,
          );
          assert.ok(actual, `${spec.districtId} missing collider ${id}`);
          for (const key of ['minX', 'maxX', 'minY', 'maxY', 'minZ', 'maxZ'] as const) {
            assert.ok(
              Math.abs(actual[key] - expected[key]) < 1e-6,
              `${spec.districtId} ${sideLabel} portico ${id} ${key} mismatch: ${actual[key]} vs ${expected[key]}`,
            );
          }
        };
        compareFootprint(
          `${spec.districtId}:portico-pier:${sideLabel}`,
          CIVIC_PORTICO_GEOMETRY.pierBodyFootprintM,
          0,
          porticoHeight + 0.08,
        );
        compareFootprint(
          `${spec.districtId}:portico-pier-base:${sideLabel}`,
          CIVIC_PORTICO_GEOMETRY.pierBaseFootprintM,
          0,
          CIVIC_PORTICO_GEOMETRY.pierBaseHeightM,
        );
        const trimBottom = CIVIC_PORTICO_GEOMETRY.pierTrimCenterY - CIVIC_PORTICO_GEOMETRY.pierTrimHeightM * 0.5;
        const trimTop = CIVIC_PORTICO_GEOMETRY.pierTrimCenterY + CIVIC_PORTICO_GEOMETRY.pierTrimHeightM * 0.5;
        compareFootprint(
          `${spec.districtId}:portico-pier-trim:${sideLabel}`,
          CIVIC_PORTICO_GEOMETRY.pierTrimFootprintM,
          trimBottom,
          trimTop,
        );
      }
    }
  });

  it('registers reflecting pools, planters, and benches on all 9 civic plazas and blocks walking on water', () => {
    const { physicsWorld } = buildMasterPhysicsWorld();
    const expectedBoxes = getCivicPlazaLocalBoxes();

    for (const spec of MEGABUILDING_SPECS) {
      for (const box of expectedBoxes) {
        const expected = civicPlazaLocalToWorldAABB(spec, box);
        const found = physicsWorld.colliders.find((c) => c.id === expected.id);
        assert.ok(found, `missing plaza collider ${expected.id}`);
        assert.equal(found.category, expected.category);
        assert.equal(classifyColliderRole(found.category), box.role);
        assert.ok(Math.abs(found.minX - expected.minX) < 1e-6);
        assert.ok(Math.abs(found.maxX - expected.maxX) < 1e-6);
        assert.ok(Math.abs(found.minZ - expected.minZ) < 1e-6);
        assert.ok(Math.abs(found.maxZ - expected.maxZ) < 1e-6);
        assert.ok(Math.abs(found.maxY - expected.maxY) < 1e-6);
      }

      // Walk straight toward the left reflecting pool from the central promenade -> must be blocked before water interior
      const pool = CIVIC_PLAZA_LAYOUT.pools[0];
      const poolCol = physicsWorld.colliders.find((c) => c.id === `${spec.districtId}:plaza:${pool.id}`)!;
      const start = civicPlazaLocalToWorld(spec, -4.0, pool.plazaZ, 0);
      const target = civicPlazaLocalToWorld(spec, pool.plazaX, pool.plazaZ, 0);
      const yaw = Math.atan2(target.x - start.x, target.z - start.z);
      let p = createInitialPlayerState(start.x, 0, start.z, yaw);
      for (let i = 0; i < 6 * 60; i++) {
        p = stepPlayerPhysics(p, { moveX: 0, moveZ: 1, run: true }, physicsWorld, 1 / 60);
      }
      const insideWaterInterior =
        p.x > poolCol.minX + 0.05 &&
        p.x < poolCol.maxX - 0.05 &&
        p.z > poolCol.minZ + 0.05 &&
        p.z < poolCol.maxZ - 0.05;
      assert.equal(
        insideWaterInterior,
        false,
        `${spec.districtId} player walked into reflecting pool ${pool.id} at (${p.x.toFixed(2)}, ${p.z.toFixed(2)})`,
      );
      assert.equal(p.y, 0, `${spec.districtId} player should not stand elevated on reflecting pool water`);

      // Central promenade (|plazaX| < 7.25) must stay completely clear of invisible solid barriers
      for (const pz of [6, 14, 22, 30, 38, 46]) {
        const pt = civicPlazaLocalToWorld(spec, 0, pz, 0);
        const hits = physicsWorld.colliders.filter((c) => capsuleOverlapsCollider(pt.x, 0, pt.z, c));
        assert.equal(
          hits.length,
          0,
          `${spec.districtId} promenade obstructed at plazaZ=${pz}: ${hits.map((h) => h.id).join(', ')}`,
        );
      }
    }

    // Confirm third-person camera boom ignores low non-walkable water basins
    const poolCol = physicsWorld.colliders.find((c) => c.id === 'commons:plaza:pool-l')!;
    const pivot = { x: (poolCol.minX + poolCol.maxX) * 0.5, y: 0.3, z: poolCol.minZ - 2.0 };
    const idealCamera = { x: pivot.x, y: 0.3, z: pivot.z + 6.0 };
    const camRes = computeSafeThirdPersonDistance(pivot, idealCamera, [poolCol]);
    assert.equal(camRes.hit, false, 'reflecting pool basin must not snap third-person camera boom inward');
    assert.equal(camRes.safeDistanceM, 6.0);
  });

  it('registers atrium fixtures on all 9 megabuildings and reconciles Community Theatre stage, steps, proscenium, and podium', () => {
    const { physicsWorld } = buildMasterPhysicsWorld();
    for (const spec of MEGABUILDING_SPECS) {
      const fx = getAtriumFixtureSpecs(spec.districtId, spec.atriumWidthM, spec.atriumDepthM);
      assert.ok(physicsWorld.colliders.some((c) => c.id === fx.wayfindingColumn.id));
      for (const planter of fx.planters) {
        assert.ok(physicsWorld.colliders.some((c) => c.id === planter.id));
      }
    }

    const commons = getMegabuildingSpec('commons');
    const ox = commons.worldCenterX;
    const oz = commons.worldCenterZ;

    // Cafeteria archway posts exist and leave entrance corridor unobstructed
    for (const id of ['commons:cafeteria:arch-post-n', 'commons:cafeteria:arch-post-s']) {
      assert.ok(physicsWorld.colliders.some((c) => c.id === id), `missing ${id}`);
    }
    const cafeEnt = DRAFTWORK_CAFETERIA_ENTRANCE_LOCAL;
    assert.ok(
      DRAFTWORK_CAFETERIA_ARCH.postZ[1] - DRAFTWORK_CAFETERIA_ARCH.postZ[0] - DRAFTWORK_CAFETERIA_ARCH.baseD > 2.0,
      'cafeteria archway opening must comfortably admit human capsule',
    );
    const entHits = physicsWorld.colliders.filter((c) =>
      capsuleOverlapsCollider(ox + cafeEnt.x, 0, oz + cafeEnt.z, c),
    );
    assert.equal(entHits.length, 0);

    // Community Theatre stage deck, twin steps, proscenium columns, entrance piers & bollards
    const stageDeck = physicsWorld.colliders.find((c) => c.id === 'commons:theatre:stage-deck')!;
    assert.ok(stageDeck);
    assert.equal(stageDeck.category, 'floor');
    assert.equal(stageDeck.maxY, COMMUNITY_THEATRE_STAGE.h);

    for (const side of ['w', 'e']) {
      const step = physicsWorld.colliders.find((c) => c.id === `commons:theatre:stage-step-${side}`)!;
      assert.ok(step, `missing stage step ${side}`);
      assert.equal(step.category, 'floor');
      assert.ok(step.maxY <= MAX_STEP_HEIGHT_M, 'first step rise exceeds MAX_STEP_HEIGHT_M');
      assert.ok(stageDeck.maxY - step.maxY <= MAX_STEP_HEIGHT_M, 'second step rise exceeds MAX_STEP_HEIGHT_M');
      assert.ok(physicsWorld.colliders.some((c) => c.id === `commons:theatre:proscenium-col-${side}`));
      assert.ok(physicsWorld.colliders.some((c) => c.id === `commons:theatre:arch-post-${side}`));
      assert.ok(physicsWorld.colliders.some((c) => c.id === `commons:theatre:bollard-${side}`));
    }

    // Speaker podium rests flush on top of the 0.56 m raised stage in both spec and physics collider
    const podiumCol = physicsWorld.colliders.find((c) => c.id === 'cm-events-pavilion:ws')!;
    assert.ok(podiumCol);
    assert.ok(Math.abs(podiumCol.minY - COMMUNITY_THEATRE_STAGE.h) < 1e-6);
    assert.ok(Math.abs(podiumCol.maxY - (COMMUNITY_THEATRE_STAGE.h + 1.18)) < 1e-6);

    // Theatre room standing lamp sits on stage elevation and omits lip-clipping area rug
    const theatreComp = commons.compositions.find((c) => c.roomId === COMMUNITY_THEATRE_ROOM_ID)!;
    const lamp = theatreComp.secondaryProps.find((p) => p.kind === 'standing-lamp');
    assert.ok(lamp);
    assert.ok(Math.abs(lamp.y - COMMUNITY_THEATRE_STAGE.h) < 1e-6);
    assert.equal(theatreComp.secondaryProps.some((p) => p.kind === 'area-rug'), false);

    // Physical traversal test: walk from auditorium floor up east side step onto raised stage
    const st = COMMUNITY_THEATRE_GEOMETRY.stage;
    const eastStepX = ox + st.x + (st.w * 0.5 - st.stepInsetX);
    const startZ = oz + st.stepCenterZ - 1.2;
    let p = createInitialPlayerState(eastStepX, 0, startZ, 0);
    for (let i = 0; i < 3 * 60; i++) {
      p = stepPlayerPhysics(p, { moveX: 0, moveZ: 1, run: false }, physicsWorld, 1 / 60);
    }
    assert.ok(
      Math.abs(p.y - COMMUNITY_THEATRE_STAGE.h) < 0.05,
      `expected player to climb stage steps to y=${COMMUNITY_THEATRE_STAGE.h}, got y=${p.y.toFixed(3)} at z=${(p.z - oz).toFixed(2)}`,
    );
  });

  it('guarantees spawn-point capsule clearance and valid reachability across districts and social hubs', () => {
    const { physicsWorld } = buildMasterPhysicsWorld();
    const commons = getMegabuildingSpec('commons');
    const spawns = [
      ...MEGABUILDING_SPECS.map((b) => ({ name: `plaza:${b.districtId}`, ...getPlazaSpawnWorld(b.districtId) })),
      { name: 'draftwork-park', ...getDraftworkParkSpawnWorld(commons.worldCenterX, commons.worldCenterZ) },
      { name: 'draftwork-cafeteria', ...getDraftworkCafeteriaSpawnWorld(commons.worldCenterX, commons.worldCenterZ) },
      { name: 'community-theatre', ...getCommunityTheatreSpawnWorld(commons.worldCenterX, commons.worldCenterZ) },
      ...DRAFTWORK_CAFETERIA_TABLES.map((t) => ({
        name: `cafeteria-gather:${t.id}`,
        x: commons.worldCenterX + t.gatherPoseLocal.x,
        y: t.gatherPoseLocal.y,
        z: commons.worldCenterZ + t.gatherPoseLocal.z,
      })),
    ];

    for (const sp of spawns) {
      const hits = physicsWorld.colliders.filter((c) => capsuleOverlapsCollider(sp.x, sp.y, sp.z, c));
      assert.equal(
        hits.length,
        0,
        `spawn ${sp.name} overlaps colliders: ${hits.map((h) => h.id).join(', ')}`,
      );
    }

    // Draftwork Park spawn walks unobstructed along central limestone promenade into Commons Civic House
    const parkSpawn = getDraftworkParkSpawnWorld(commons.worldCenterX, commons.worldCenterZ);
    let p = createInitialPlayerState(parkSpawn.x, parkSpawn.y, parkSpawn.z, parkSpawn.yaw);
    for (let i = 0; i < 18 * 60; i++) {
      p = stepPlayerPhysics(p, { moveX: 0, moveZ: 1, run: true }, physicsWorld, 1 / 60);
    }
    const loc = locatePlayerInWorld(p.x, p.y, p.z);
    assert.equal(loc.insideBuilding, true);
    assert.equal(loc.districtId, 'commons');
  });
});

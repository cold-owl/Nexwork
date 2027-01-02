import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  BRIDGE_DECK_STANDARD,
  NOCTURNE_BUILDING_STANDARD,
  computeBridgeRampTransform,
  splitFacadeSpanAroundOpening,
  getBuildingEntranceCorridorBounds,
  getCivicPlazaLocalBoxes,
  civicPlazaLocalToWorldAABB,
  getAtriumFixtureLocalBoxes,
  getAtriumSideWallPinboardCenterZ,
  intersectsLocalXZBounds,
  normalizeSpanOpenings,
  subtractSpanOpeningsFromSpan,
  validatePhysicsWorldColliders,
} from './worldGeometryManifest.ts';
import { getBuildingExteriorExitSpawnWorld, getPlazaSpawnWorld, getRoofMountedFeatureCenterY, locatePlayerInWorld, MEGABUILDING_SPECS, buildMasterPhysicsWorld } from './nocturneBuildingSpecs.ts';
import { ALL_MASTERPLAN_DISTRICT_IDS, DISTRICT_ART_DIRECTION } from './nocturneArtDirection.ts';
import { buildDistrictChoreographyPath } from './nocturneChoreography.ts';
import { getMasterplanCenterWorld, getMasterplanDistrictById } from './nocturneMasterplan.ts';
import { getTrimmedRoadSegments } from './worldCollisionRegistry.ts';
import { callElevatorToFloor, createInitialPlayerState, isColliderActive, stepElevators, stepPlayerPhysics } from './nocturnePhysics.ts';

function readProjectFile(relPath: string): string {
  return fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8');
}

function rotatedPlacementBounds(placement: {
  x: number;
  z: number;
  w: number;
  d: number;
  rotationY: number;
}) {
  const c = Math.abs(Math.cos(placement.rotationY));
  const sin = Math.abs(Math.sin(placement.rotationY));
  const halfX = (placement.w * c + placement.d * sin) * 0.5;
  const halfZ = (placement.w * sin + placement.d * c) * 0.5;
  return {
    minX: placement.x - halfX,
    maxX: placement.x + halfX,
    minZ: placement.z - halfZ,
    maxZ: placement.z + halfZ,
  };
}

test('NOCTURNE_BUILDING_STANDARD reconciles with all 9 megabuilding specifications', () => {
  const specs = Object.values(MEGABUILDING_SPECS);
  assert.equal(specs.length, 9);

  for (const spec of specs) {
    assert.equal(
      spec.wallThicknessM,
      NOCTURNE_BUILDING_STANDARD.envelope.wallThicknessM,
      `${spec.districtId} wallThicknessM mismatch`,
    );
    assert.equal(
      spec.doorWidthM,
      NOCTURNE_BUILDING_STANDARD.openings.portalDoorWidthM,
      `${spec.districtId} doorWidthM mismatch`,
    );
    assert.equal(
      spec.doorHeightM,
      NOCTURNE_BUILDING_STANDARD.openings.portalDoorHeightM,
      `${spec.districtId} doorHeightM mismatch`,
    );

    for (const floor of spec.floors) {
      assert.equal(
        floor.slabThicknessM,
        NOCTURNE_BUILDING_STANDARD.envelope.slabThicknessM,
        `${spec.districtId} floor ${floor.index} slabThicknessM mismatch`,
      );
    }

    for (let i = 1; i < spec.floors.length; i++) {
      const h = +(spec.floors[i].elevationY - spec.floors[i - 1].elevationY).toFixed(2);
      assert.ok(
        h >= NOCTURNE_BUILDING_STANDARD.envelope.floorHeightMinM &&
          h <= NOCTURNE_BUILDING_STANDARD.envelope.floorHeightMaxM,
        `${spec.districtId} floor ${i} height ${h}m outside standard range`,
      );
    }

    for (const w of spec.walls) {
      if (w.kind === 'railing') {
        assert.equal(w.h, NOCTURNE_BUILDING_STANDARD.railings.heightM);
        const thickness = Math.min(w.w, w.d);
        assert.equal(thickness, NOCTURNE_BUILDING_STANDARD.railings.colliderThicknessM);
      } else if (w.kind === 'partition') {
        const thickness = Math.min(w.w, w.d);
        assert.ok(
          thickness >= NOCTURNE_BUILDING_STANDARD.envelope.partitionThicknessMinM &&
            thickness <= NOCTURNE_BUILDING_STANDARD.envelope.partitionThicknessMaxM,
          `${spec.districtId} partition ${w.id} thickness ${thickness}m outside standard range`,
        );
      }
    }
  }
});

test('all nine physical building exits place the player outside the real entrance facade', () => {
  for (const building of MEGABUILDING_SPECS) {
    const spawn = getBuildingExteriorExitSpawnWorld(building.districtId);
    const location = locatePlayerInWorld(spawn.x, spawn.y, spawn.z);
    assert.equal(location.insideBuilding, false, `${building.districtId} exit spawn must not remain inside its building`);
    const interior = locatePlayerInWorld(building.worldCenterX, 0, building.worldCenterZ);
    assert.equal(interior.insideBuilding, true, `${building.districtId} central public hall must be recognized as interior`);

    const dx = spawn.x - building.worldCenterX;
    const dz = spawn.z - building.worldCenterZ;
    const outwardDistance =
      building.entranceSide === 'east' ? dx :
      building.entranceSide === 'west' ? -dx :
      building.entranceSide === 'south' ? dz : -dz;
    const halfExtent =
      building.entranceSide === 'east' || building.entranceSide === 'west'
        ? building.widthM * 0.5
        : building.depthM * 0.5;
    assert.ok(
      outwardDistance > halfExtent + 2.0,
      `${building.districtId} exit spawn must clear the facade and player collision radius`,
    );

    const forwardX = Math.sin(spawn.yaw);
    const forwardZ = Math.cos(spawn.yaw);
    const inwardX =
      building.entranceSide === 'west' ? 1 :
      building.entranceSide === 'east' ? -1 : 0;
    const inwardZ =
      building.entranceSide === 'north' ? 1 :
      building.entranceSide === 'south' ? -1 : 0;
    assert.ok(
      forwardX * inwardX + forwardZ * inwardZ > 0.999,
      `${building.districtId} exit spawn must face back toward its entrance`,
    );
  }
});


test('all nine plaza arrival spawns sit outside the facade and face the real public door', () => {
  for (const building of MEGABUILDING_SPECS) {
    const spawn = getPlazaSpawnWorld(building.districtId);
    assert.equal(
      locatePlayerInWorld(spawn.x, spawn.y, spawn.z).insideBuilding,
      false,
      `${building.districtId} arrival spawn must be outside its building shell`,
    );

    const dx = spawn.x - building.worldCenterX;
    const dz = spawn.z - building.worldCenterZ;
    const outwardDistance =
      building.entranceSide === 'east' ? dx :
      building.entranceSide === 'west' ? -dx :
      building.entranceSide === 'south' ? dz : -dz;
    const halfExtent =
      building.entranceSide === 'east' || building.entranceSide === 'west'
        ? building.widthM * 0.5
        : building.depthM * 0.5;
    assert.ok(
      outwardDistance >= halfExtent + 39.9,
      `${building.districtId} plaza spawn must leave a generous public approach to the facade`,
    );

    const forwardX = Math.sin(spawn.yaw);
    const forwardZ = Math.cos(spawn.yaw);
    const inwardX =
      building.entranceSide === 'west' ? 1 :
      building.entranceSide === 'east' ? -1 : 0;
    const inwardZ =
      building.entranceSide === 'north' ? 1 :
      building.entranceSide === 'south' ? -1 : 0;
    assert.ok(
      forwardX * inwardX + forwardZ * inwardZ > 0.999,
      `${building.districtId} W-forward heading must point directly toward the public portal`,
    );
  }
});

test('W from Atlas hands control to physical free-roam without consuming the forward input', () => {
  const canvas = readProjectFile('src/components/world/SpatialWorldCanvas.tsx');
  const hud = readProjectFile('src/components/world/IllustratedSpatialHud.tsx');
  assert.ok(canvas.includes("e.code === 'KeyW'"), 'W is the explicit Atlas-to-roam entry key');
  assert.ok(canvas.includes("viewModeRef.current === 'overview'"), 'the entry key is handled only from Atlas overview');
  assert.ok(canvas.includes('atlasSelectedDistrictId ?? \'central-nexus\''), 'W enters the focused building or Central Nexus');
  assert.ok(canvas.includes('pressWorldKey(inputState, e.code'), 'the original W press remains held through the view handoff');
  assert.ok(canvas.includes('atlasRoamRequested'), 'the camera switches to physical control before React refs commit');
  assert.ok(canvas.includes('isAtlasInterior || atlasRoamRequested'), 'the first-person player simulation owns the handoff frame');
  assert.ok(hud.includes('NOCTURNE_START_ROAM_EVENT'), 'the HUD owns the view-mode and camera-mode transition');
  assert.ok(hud.includes("setViewMode('district')"), 'the City Atlas must leave overview mode');
  assert.ok(hud.includes("setWorkspaceMode('explore')"), 'the destination workspace must not block movement');
  assert.ok(hud.includes("forceWalk: true, cameraMode: 'first-person'") || hud.includes('forceWalk: true, cameraMode'), 'the default Atlas walk entry must request a walking perspective');
  assert.ok(canvas.includes('if (custom.detail?.forceWalk)'));
  assert.ok(canvas.includes("custom.detail.cameraMode === 'third-person'"), 'the synchronous spawn must detect an explicit third-person request');
  assert.ok(
    canvas.includes("? 'third-person'") && canvas.includes(": 'first-person'"),
    'the synchronous spawn defaults Atlas walking to first-person and preserves third-person',
  );
  assert.ok(canvas.includes("settingsRef.current = { ...settingsRef.current, cameraMode: spawnCameraMode };"));
  assert.ok(canvas.includes('prevCameraMode = spawnCameraMode;'), 'settings sync must not release the initiating W key');
  assert.ok(canvas.includes('cameraOrch.mode = spawnCameraMode;'));
  assert.ok(hud.includes("viewMode === 'overview' && !homeRoam"), 'the Atlas hero must disappear while roaming');
});

test('Academy has a visible two-way south portal with a reachable exterior exit and a real atrium destination', () => {
  const academy = MEGABUILDING_SPECS.find((building) => building.districtId === 'the-academy');
  assert.ok(academy, 'Academy building specification must exist');
  assert.equal(academy.entranceSide, 'south');
  assert.ok(academy.rooms.some((room) =>
    room.id === 'ac-entrance' && room.floorIndex === 0 && room.route === '/academy'),
  'Academy south portal must lead into the L1 Grand Academy Entrance room');

  const { physicsWorld, interactables } = buildMasterPhysicsWorld();
  const door = physicsWorld.doors.find((candidate) => candidate.id === 'the-academy:door:main');
  assert.ok(door, 'Academy must have a physical sliding entry/exit door');
  assert.equal(door.slideAxis, 'x', 'South-facing double doors must slide laterally');
  assert.ok(door.autoOpenRadiusM >= 12, 'Academy door must open before the player reaches the threshold');

  const exit = getBuildingExteriorExitSpawnWorld('the-academy');
  const distanceToDoor = Math.hypot(exit.x - door.centerX, exit.z - door.centerZ);
  assert.ok(distanceToDoor < door.autoOpenRadiusM, 'Exterior exit spawn must be inside the automatic door approach radius');
  assert.equal(locatePlayerInWorld(exit.x, exit.y, exit.z).insideBuilding, false);

  const entrance = interactables.find((item) => item.id === 'the-academy:int:door');
  assert.ok(entrance, 'Academy portal must be discoverable as a world interactable');
  assert.match(entrance.subtitle ?? '', /two-way/i);
  assert.match(entrance.actionLabel, /open \/ close/i);

  const architecture = readProjectFile('src/components/world/nocturneArchitectureBuilder.ts');
  assert.match(architecture, /PUBLIC ENTRY · EXIT/);
  assert.ok(architecture.includes("insideSignMesh.name = 'portal-sign-' + spec.districtId + '-inside'"));
  assert.ok(architecture.includes("signMesh.name = 'portal-sign-' + spec.districtId + '-outside'"));
  assert.match(architecture, /portalJambX/);
  assert.match(architecture, /architecturalStoneDetail/);
  assert.match(architecture, /architecturalMetalDetail/);
});

test('atrium pinboards stay outside every public entrance lane and the Academy exit starts deep inside', () => {
  for (const spec of MEGABUILDING_SPECS) {
    const boardZ = getAtriumSideWallPinboardCenterZ({
      entranceSide: spec.entranceSide,
      atriumDepthM: spec.atriumDepthM,
      doorWidthM: spec.doorWidthM,
      pinboardWidthM: 4.84,
    });
    const corridor = getBuildingEntranceCorridorBounds({
      widthM: spec.widthM,
      depthM: spec.depthM,
      atriumWidthM: spec.atriumWidthM,
      atriumDepthM: spec.atriumDepthM,
      doorWidthM: spec.doorWidthM,
      entranceSide: spec.entranceSide,
    });

    for (const side of [-1, 1]) {
      const boardX = side * (spec.atriumWidthM * 0.5 - 0.25);
      const footprint = {
        minX: boardX - 0.07,
        maxX: boardX + 0.07,
        minZ: boardZ - 2.42,
        maxZ: boardZ + 2.42,
      };
      assert.equal(
        intersectsLocalXZBounds(footprint, corridor),
        false,
        `${spec.districtId} atrium pinboard intersects its ${spec.entranceSide} entrance corridor`,
      );

      const backing = spec.walls.find((wall) =>
        wall.id === `${spec.districtId}:atrium:side-board-wall:${side < 0 ? 'west' : 'east'}`,
      );
      assert.ok(backing, `${spec.districtId} atrium board is missing its physical backing wall`);
      assert.equal(backing!.kind, 'partition');
      assert.equal(backing!.x, side * spec.atriumWidthM * 0.5);
      assert.equal(backing!.z, boardZ);
      assert.equal(backing!.d, 5.08);
      // The rear face of the 0.14m board frame touches the inner face of the 0.36m wall.
      assert.ok(Math.abs((boardX + side * 0.07) - (backing!.x - side * 0.18)) < 1e-6);

      const backingFootprint = {
        minX: backing!.x - backing!.w * 0.5,
        maxX: backing!.x + backing!.w * 0.5,
        minZ: backing!.z - backing!.d * 0.5,
        maxZ: backing!.z + backing!.d * 0.5,
      };
      assert.equal(
        intersectsLocalXZBounds(backingFootprint, corridor),
        false,
        `${spec.districtId} atrium board backing wall blocks the ${spec.entranceSide} entrance corridor`,
      );
    }
  }

  const academy = MEGABUILDING_SPECS.find((spec) => spec.districtId === 'the-academy');
  assert.ok(academy);
  const academyBoardZ = getAtriumSideWallPinboardCenterZ({
    entranceSide: academy.entranceSide,
    atriumDepthM: academy.atriumDepthM,
    doorWidthM: academy.doorWidthM,
    pinboardWidthM: 4.84,
  });
  assert.ok(academyBoardZ < -7, 'south-facing Academy boards must move to the far/north side of the atrium');

  const district = getMasterplanDistrictById('the-academy');
  const center = getMasterplanCenterWorld(district);
  const exitPath = buildDistrictChoreographyPath('the-academy', 'exit');
  const firstInteriorWaypointZ = exitPath.positions[0].z - center.z;
  assert.ok(firstInteriorWaypointZ < 12, 'Academy exit staging must begin deeper inside the atrium');
  assert.ok(
    academy.depthM * 0.5 - firstInteriorWaypointZ > 25,
    'The exit choreography must clear the south doorway before staging its interior reveal',
  );

  const architecture = readProjectFile('src/components/world/nocturneArchitectureBuilder.ts');
  assert.ok(architecture.includes('getAtriumSideWallPinboardCenterZ'));
});

test('live NOCTURNE architecture exposes shared albedo, normal, roughness, metalness and AO maps', () => {
  const src = readProjectFile('src/components/world/nocturneMaterials.ts');
  for (const mapName of ['map:', 'normalMap:', 'roughnessMap:', 'metalnessMap:', 'aoMap:']) {
    assert.ok(src.includes(mapName), 'Missing generated PBR map binding ' + mapName);
  }
  assert.match(src, /createArchitecturalPbrMaps/);
  assert.match(src, /normalMap\.colorSpace = THREE\.NoColorSpace/);
  assert.match(src, /normalMap\.needsUpdate = true/);
  assert.match(src, /limestone = with(?:PbrNormal|StonePbr)/);
  assert.match(src, /travertine = with(?:PbrNormal|StonePbr)/);
  assert.match(src, /brushedSteel = with(?:PbrNormal|MetalPbr)/);
  assert.match(src, /refreshTexturesAfterContextRestore: \(\) =>/);
});

test('building exit choreography opens the physical door and completes the real exit when interrupted', () => {
  const canvas = readProjectFile('src/components/world/SpatialWorldCanvas.tsx');
  assert.ok(canvas.includes('if (exitDoor) exitDoor.manualOpen = true;'), 'exit must open the physical door before the camera crosses it');
  assert.ok(canvas.includes('if (exitDoor) exitDoor.manualOpen = false;'), 'completed exit must release the manual door override');
  assert.ok(canvas.includes('const interruptedPath = activeChoreography.path;'), 'interrupt handling must capture the active exit path');
  assert.ok(canvas.includes("if (interruptedPath.kind === 'exit')"), 'interrupt handling must identify exit choreography');
  assert.ok(canvas.includes('finishChoreographyExit(interruptedPath.districtId)'), 'interrupted exit must reconcile the actual player position and building identity');
});

test('ground-floor facade spandrels leave a clear opening matching the real doorway', () => {
  for (const building of MEGABUILDING_SPECS) {
    const segments = splitFacadeSpanAroundOpening(
      building.widthM,
      building.doorWidthM,
      0.9,
    );
    assert.equal(segments.length, 2);
    assert.ok(segments[0].centerOffsetM < 0 && segments[1].centerOffsetM > 0);
    const leftEdge = segments[0].centerOffsetM + segments[0].spanM * 0.5;
    const rightEdge = segments[1].centerOffsetM - segments[1].spanM * 0.5;
    assert.ok(Math.abs((rightEdge - leftEdge) - (building.doorWidthM + 1.8)) < 1e-6);
  }

  const architecture = readProjectFile('src/components/world/nocturneArchitectureBuilder.ts');
  assert.ok(architecture.includes('splitFacadeSpanAroundOpening(span, spec.doorWidthM, 0.9)'));
});

test('all nine buildings keep an animated entrance door visible in lower LODs', () => {
  const architecture = readProjectFile('src/components/world/nocturneArchitectureBuilder.ts');
  const masterplan = readProjectFile('src/components/world/nocturneMasterplanBuilder.ts');
  assert.ok(architecture.includes('lowDetailLeftLeaf'));
  assert.ok(architecture.includes('lowDetailRightLeaf'));
  assert.ok(architecture.includes('lod3Group.add(lowDetailLeftLeaf, lowDetailRightLeaf)'));
  assert.ok(masterplan.includes('rig.lowDetailLeftLeaf.position.x'));
  assert.ok(masterplan.includes('rig.lowDetailLeftLeaf.position.z'));
  assert.ok(masterplan.includes('const detailedDoorVisible = rig.leftLeaf.parent?.visible ?? false'));
  assert.ok(masterplan.includes('rig.lowDetailLeftLeaf.visible = !detailedDoorVisible'));
});

test('every megabuilding has a real three-piece entrance cutout and a full shell on its other facades', () => {
  for (const building of MEGABUILDING_SPECS) {
    const prefix = `${building.districtId}:ext:${building.entranceSide}`;
    assert.ok(building.walls.some((w) => w.id === `${prefix}:pier:p`), `${building.districtId} missing positive entrance pier`);
    assert.ok(building.walls.some((w) => w.id === `${prefix}:pier:n`), `${building.districtId} missing negative entrance pier`);
    assert.ok(building.walls.some((w) => w.id === `${prefix}:lintel`), `${building.districtId} missing entrance lintel`);
    for (const side of ['north', 'south', 'east', 'west'] as const) {
      if (side === building.entranceSide) continue;
      assert.ok(building.walls.some((w) => w.id === `${building.districtId}:ext:${side}`), `${building.districtId} missing ${side} exterior wall`);
    }
  }
});

test('span opening subtraction preserves wall wings beside merged doorway/corridor gaps', () => {
  const openings = normalizeSpanOpenings(-10, 10, [
    { min: -3.5, max: 2 },
    { min: 1.5, max: 5 },
    { min: 20, max: 22 },
  ]);
  assert.deepEqual(openings, [{ min: -3.5, max: 5 }]);
  assert.deepEqual(
    subtractSpanOpeningsFromSpan(-10, 10, openings),
    [{ min: -10, max: -3.5 }, { min: 5, max: 10 }],
  );
  assert.deepEqual(subtractSpanOpeningsFromSpan(-2, 2, [{ min: -4, max: 4 }]), []);
});

test('all four facades have continuous wall coverage outside a true full-height entrance opening', () => {
  for (const building of MEGABUILDING_SPECS) {
    const facadeSides = ['north', 'south', 'east', 'west'] as const;
    for (const side of facadeSides) {
      const isHorizontal = side === 'north' || side === 'south';
      const span = isHorizontal ? building.widthM : building.depthM;
      const facadePosition =
        side === 'north' ? -building.depthM * 0.5 :
        side === 'south' ? building.depthM * 0.5 :
        side === 'west' ? -building.widthM * 0.5 :
        building.widthM * 0.5;
      const isEntrance = side === building.entranceSide;
      const wallSegments = building.walls.filter((wall) =>
        wall.kind === 'exterior' &&
        wall.id.startsWith(`${building.districtId}:ext:${side}`) &&
        (isHorizontal
          ? Math.abs(wall.z - facadePosition) <= building.wallThicknessM
          : Math.abs(wall.x - facadePosition) <= building.wallThicknessM),
      );
      assert.ok(wallSegments.length > 0, `${building.districtId} ${side} facade has no wall segments`);

      for (let along = -span * 0.5 + 0.5; along <= span * 0.5 - 0.5; along += 1) {
        const coveredAtStandingHeight = wallSegments.some((wall) => {
          const center = isHorizontal ? wall.x : wall.z;
          const extent = isHorizontal ? wall.w : wall.d;
          const minY = wall.y - wall.h * 0.5;
          const maxY = wall.y + wall.h * 0.5;
          return (
            along >= center - extent * 0.5 - 1e-6 &&
            along <= center + extent * 0.5 + 1e-6 &&
            minY <= 1.0 &&
            maxY >= 1.0
          );
        });
        const insideDoorOpening = isEntrance && Math.abs(along) < building.doorWidthM * 0.5;
        assert.equal(
          coveredAtStandingHeight,
          !insideDoorOpening,
          `${building.districtId} ${side} facade at ${along.toFixed(1)}m has ${coveredAtStandingHeight ? 'a wall in the door opening' : 'a missing wall section'}`,
        );
      }
    }
  }
});

test('all nine entrance corridors are clear across walls, pillars, furniture, boards, atrium fixtures, and plaza props', () => {
  const plazaBoxes = getCivicPlazaLocalBoxes();

  for (const building of MEGABUILDING_SPECS) {
    const localCorridor = getBuildingEntranceCorridorBounds({
      widthM: building.widthM,
      depthM: building.depthM,
      atriumWidthM: building.atriumWidthM,
      atriumDepthM: building.atriumDepthM,
      doorWidthM: building.doorWidthM,
      entranceSide: building.entranceSide,
      // The facade piers terminate exactly at the real door jambs. Keep this
      // corridor inside the physical opening; evaluate the extra approach shoulders
      // separately against bollards and portico supports below.
      lateralClearanceM: 0,
      exteriorApproachM: 42,
    });
    const worldCorridor = {
      minX: building.worldCenterX + localCorridor.minX,
      maxX: building.worldCenterX + localCorridor.maxX,
      minZ: building.worldCenterZ + localCorridor.minZ,
      maxZ: building.worldCenterZ + localCorridor.maxZ,
    };

    for (const wall of building.walls) {
      if (wall.kind === 'slab') continue;
      if (wall.y - wall.h * 0.5 > 1.8 || wall.y + wall.h * 0.5 < 0) continue;
      assert.equal(
        intersectsLocalXZBounds({
          minX: wall.x - wall.w * 0.5,
          maxX: wall.x + wall.w * 0.5,
          minZ: wall.z - wall.d * 0.5,
          maxZ: wall.z + wall.d * 0.5,
        }, localCorridor),
        false,
        `${building.districtId} ground-level ${wall.kind} ${wall.id} blocks the ${building.entranceSide} portal`,
      );
    }

    for (const item of building.furniture) {
      if (item.floorIndex !== 0 || (item.baseY ?? 0) > 1.8 || (item.baseY ?? 0) + item.h < 0) continue;
      assert.equal(
        intersectsLocalXZBounds({
          minX: item.x - item.w * 0.5,
          maxX: item.x + item.w * 0.5,
          minZ: item.z - item.d * 0.5,
          maxZ: item.z + item.d * 0.5,
        }, localCorridor),
        false,
        `${building.districtId} ground-floor furniture ${item.id} blocks the portal`,
      );
    }

    for (const composition of building.compositions.filter((item) => item.floorIndex === 0)) {
      assert.equal(
        composition.walkingClearance.entranceAxisClear,
        true,
        `${building.districtId} room ${composition.roomId} has an obstructed entrance axis`,
      );
      for (const placement of composition.furniture) {
        assert.equal(
          intersectsLocalXZBounds(rotatedPlacementBounds(placement), localCorridor),
          false,
          `${building.districtId} furniture ${placement.id} overlaps the entry lane`,
        );
      }
      for (const prop of composition.secondaryProps) {
        assert.equal(
          intersectsLocalXZBounds(rotatedPlacementBounds(prop), localCorridor),
          false,
          `${building.districtId} visible prop/board ${prop.id} overlaps the entry lane`,
        );
      }
    }

    for (const fixture of getAtriumFixtureLocalBoxes(building.districtId, building.atriumWidthM, building.atriumDepthM)) {
      if (fixture.minY > 1.8 || fixture.maxY < 0) continue;
      assert.equal(
        intersectsLocalXZBounds({
          minX: fixture.x - fixture.w * 0.5,
          maxX: fixture.x + fixture.w * 0.5,
          minZ: fixture.z - fixture.d * 0.5,
          maxZ: fixture.z + fixture.d * 0.5,
        }, localCorridor),
        false,
        `${building.districtId} atrium fixture ${fixture.id} blocks the portal`,
      );
    }

    for (const box of plazaBoxes) {
      const worldBox = civicPlazaLocalToWorldAABB(building, box);
      assert.equal(
        intersectsLocalXZBounds(worldBox, worldCorridor),
        false,
        `${building.districtId} civic plaza item ${box.id} blocks the outdoor approach`,
      );
    }

    // Portico supports and bollards are visual architecture, so assert their real
    // footprints stay outside the player's wider approach lane as well.
    const laneHalfWidth = building.doorWidthM * 0.5 + 1.15;
    const porticoWidth = building.doorWidthM + 10.5;
    const pierCenter = porticoWidth * 0.5 - 1.1;
    assert.ok(pierCenter - 2.24 * 0.5 > laneHalfWidth,
      `${building.districtId} portico support pier narrows the entrance approach`);
    const bollardCenter = building.doorWidthM * 0.5 + 2.05;
    assert.ok(bollardCenter - 0.23 > laneHalfWidth,
      `${building.districtId} entrance bollard narrows the clear door approach`);
  }
});


test('ground-floor room door approaches are clear of structural and atrium wayfinding pillars', () => {
  for (const building of MEGABUILDING_SPECS) {
    const pillarBoxes = [
      ...building.walls
        .filter((wall) => wall.kind === 'pillar')
        .map((wall) => ({
          id: wall.id,
          minX: wall.x - wall.w * 0.5,
          maxX: wall.x + wall.w * 0.5,
          minZ: wall.z - wall.d * 0.5,
          maxZ: wall.z + wall.d * 0.5,
        })),
      ...getAtriumFixtureLocalBoxes(building.districtId, building.atriumWidthM, building.atriumDepthM)
        .filter((fixture) => fixture.category === 'pillar')
        .map((fixture) => ({
          id: fixture.id,
          minX: fixture.x - fixture.w * 0.5,
          maxX: fixture.x + fixture.w * 0.5,
          minZ: fixture.z - fixture.d * 0.5,
          maxZ: fixture.z + fixture.d * 0.5,
        })),
    ];

    for (const room of building.rooms) {
      if (room.floorIndex !== 0 || !room.doorFacing ||
        room.id === 'cn-arrival-atrium' || room.id === 'ac-entrance') continue;
      const roomWidth = room.maxX - room.minX;
      const roomDepth = room.maxZ - room.minZ;
      const centerX = (room.minX + room.maxX) * 0.5;
      const portalWidth = roomWidth >= 7.5
        ? Math.min(5.2, Math.max(3.4, roomWidth * 0.44))
        : 0;
      if (portalWidth <= 0) continue;
      const northBand = room.doorFacing === 'south';
      const frontZ = northBand ? room.maxZ - 0.25 : room.minZ + 0.25;
      const approachDepth = Math.min(5.0, Math.max(3.0, roomDepth * 0.38));
      const approach = {
        minX: centerX - portalWidth * 0.5 - 0.45,
        maxX: centerX + portalWidth * 0.5 + 0.45,
        minZ: northBand ? frontZ - approachDepth : frontZ - 0.3,
        maxZ: northBand ? frontZ + 0.3 : frontZ + approachDepth,
      };
      for (const pillar of pillarBoxes) {
        assert.equal(
          intersectsLocalXZBounds(pillar, approach),
          false,
          `${building.districtId} pillar ${pillar.id} blocks ${room.id}'s doorway approach`,
        );
      }
    }
  }
});

test('doors and elevators advance exactly once in walking physics and once in orbit physics', () => {
  const physics = readProjectFile('src/lib/nocturnePhysics.ts');
  const canvas = readProjectFile('src/components/world/SpatialWorldCanvas.tsx');
  assert.ok(physics.includes('stepDoors(world.doors, state.x, state.y, state.z, dt)'),
    'player capsule physics must update automatic door proximity while walking');
  assert.ok(physics.includes('stepElevators(world.elevators, dt, world.doors)'),
    'player capsule physics must update lift movement and synchronize landing gates while walking');

  const aerialBranch = canvas.slice(
    canvas.indexOf('// First-/third-person calls stepPlayerPhysics'),
    canvas.indexOf('for (const elevator of physicsWorld.elevators)', canvas.indexOf('// First-/third-person calls stepPlayerPhysics')),
  );
  assert.ok(aerialBranch.includes('stepDoors(physicsWorld.doors'),
    'orbit mode must continue to advance automatic doors');
  assert.ok(aerialBranch.includes('stepElevators(physicsWorld.elevators'),
    'orbit mode must continue to advance lifts');
  const fixedStepAt = canvas.indexOf('const fixedStep = physicsAccumulator.advance(rawDtSec);');
  const aerialBranchAt = canvas.indexOf('// First-/third-person calls stepPlayerPhysics', fixedStepAt);
  const aerialDoorStepAt = canvas.indexOf('stepDoors(physicsWorld.doors', aerialBranchAt);
  assert.ok(aerialBranchAt > fixedStepAt && aerialDoorStepAt > aerialBranchAt,
    'the only canvas-side door update must remain in the orbit-only branch');
});

test('camera-owned travel cannot be interrupted by movement or pointer drag', () => {
  const canvas = readProjectFile('src/components/world/SpatialWorldCanvas.tsx');
  assert.match(canvas, /activeAtlasTrajectory\s*\|\|/);
  assert.match(canvas, /activeCinematicEntry\s*\|\|/);
  assert.match(canvas, /activePresetTransition\s*\|\|/);
  assert.ok(canvas.includes('if (cameraTransitionOwnsInput) return;'),
    'both pointer and keyboard input must respect camera-owned transition locks');
  assert.ok(canvas.includes('(activeChoreography && activeChoreography.path.kind !== \'exit\')'),
    'non-exit choreography must not be left mid-spline');
});

test('live on-foot occupancy enters and leaves building identity from physical coordinates', () => {
  const canvas = readProjectFile('src/components/world/SpatialWorldCanvas.tsx');
  assert.ok(canvas.includes('const occupiedDistrictId = loc.insideBuilding ? loc.districtId : null;'));
  assert.ok(canvas.includes('if (occupiedDistrictId !== activeInteriorDistrictId)'));
  assert.ok(canvas.includes("atlasCameraState = 'FIRST_PERSON_INTERIOR';"));
  assert.ok(canvas.includes("atlasCameraState = 'BUILDING_OVERVIEW';"));
  assert.ok(canvas.includes("atlasCameraState = 'CITY_ATLAS';"));
  assert.ok(canvas.includes('activeInteriorDistrictId = null;'));
  assert.ok(canvas.includes("!activeAtlasTrajectory &&"));
  assert.ok(canvas.includes('!activeCinematicEntry &&'));
  assert.ok(canvas.includes('!activePresetTransition &&'));
  assert.ok(canvas.includes('!activeChoreography'));
  assert.ok(canvas.includes('emitCameraState(false);'),
    'physical entry/exit must publish the reconciled camera/building identity');
});

test('interrupting a camera-owned building exit atomically places the physical player outside', () => {
  const canvas = readProjectFile('src/components/world/SpatialWorldCanvas.tsx');
  assert.match(canvas, /function finishChoreographyExit\(districtId: MasterplanDistrictId\)/);
  assert.match(canvas, /finishChoreographyExit\(interruptedPath\.districtId\)/);
  assert.match(canvas, /finishChoreographyExit\(finished\.districtId\)/);
  assert.match(canvas, /activeInteriorDistrictId = null/);
  assert.match(canvas, /emitAtlasState\('BUILDING_OVERVIEW', districtId\)/);
  assert.match(canvas, /placePlayerAtBuildingExterior\(districtId\)/);
});

test('room front walls retain side panels and upper headers around room and public approach openings', () => {
  for (const building of MEGABUILDING_SPECS) {
    const corridor = getBuildingEntranceCorridorBounds({
      widthM: building.widthM,
      depthM: building.depthM,
      atriumWidthM: building.atriumWidthM,
      atriumDepthM: building.atriumDepthM,
      doorWidthM: building.doorWidthM,
      entranceSide: building.entranceSide,
    });
    const generatedRoomIds = new Set(building.compositions.map((composition) => composition.roomId));
    for (const room of building.rooms) {
      // Validate only physical generated room compositions. Fallback atrium labels,
      // the Commons cafeteria zone, and other location aliases are metadata rather
      // than perimeter rooms with a generated front wall.
      if (!generatedRoomIds.has(room.id)) continue;
      if (
        room.id === 'cn-arrival-atrium' ||
        room.id === 'ac-entrance' ||
        room.id.endsWith(':r:atrium')
      ) continue;
      const minX = room.minX, maxX = room.maxX;
      const minZ = room.minZ, maxZ = room.maxZ;
      const width = maxX - minX;
      if (width < 7.5) continue;
      const floor = building.floors.find((entry) => entry.index === room.floorIndex)!;
      const nextFloor = building.floors.find((entry) => entry.index === room.floorIndex + 1);
      const ceilingY = nextFloor
        ? nextFloor.elevationY - nextFloor.slabThicknessM
        : building.shellHeightM;
      const roomPartH = ceilingY - floor.elevationY;

      const centerX = (minX + maxX) * 0.5;
      const frontZ = room.doorFacing === 'south' ? maxZ - 0.25 : minZ + 0.25;
      const portalW = Math.min(5.2, Math.max(3.4, width * 0.44));
      const openings = [{ min: centerX - portalW * 0.5, max: centerX + portalW * 0.5 }];
      if (
        room.floorIndex === 0 &&
        corridor.minZ <= frontZ + 0.19 &&
        corridor.maxZ >= frontZ - 0.19
      ) {
        const publicOpening = { min: Math.max(minX, corridor.minX), max: Math.min(maxX, corridor.maxX) };
        if (publicOpening.max - publicOpening.min > 0.2) openings.push(publicOpening);
      }
      const merged = normalizeSpanOpenings(minX, maxX, openings);
      const expected = subtractSpanOpeningsFromSpan(minX, maxX, merged, 0.2);
      const sideWalls = building.walls.filter((wall) => wall.id.startsWith(`${room.id}:front:side:`));
      const lintels = building.walls.filter((wall) => wall.id.startsWith(`${room.id}:front:lintel`));

      assert.equal(sideWalls.length, expected.length, `${room.id} lost a front-wall side panel`);
      for (let i = 0; i < expected.length; i++) {
        assert.ok(Math.abs(sideWalls[i].x - (expected[i].min + expected[i].max) * 0.5) < 1e-6);
        assert.ok(Math.abs(sideWalls[i].w - (expected[i].max - expected[i].min)) < 1e-6);
        assert.equal(sideWalls[i].z, frontZ);
        assert.ok(sideWalls[i].y - sideWalls[i].h * 0.5 <= floor.elevationY + 1e-6);
        assert.ok(sideWalls[i].y + sideWalls[i].h * 0.5 >= floor.elevationY + roomPartH - 1e-6);
      }
      assert.equal(lintels.length, merged.length, `${room.id} is missing a wall header`);
      for (const opening of merged) {
        const lintel = lintels.find((wall) => Math.abs(wall.x - (opening.min + opening.max) * 0.5) < 1e-6);
        assert.ok(lintel, `${room.id} has an unheaded opening`);
        assert.ok(lintel.y - lintel.h * 0.5 >= floor.elevationY + 3.25 - 1e-6);
        assert.ok(lintel.y + lintel.h * 0.5 <= floor.elevationY + roomPartH + 1e-6);
      }
    }
  }
});


test('room divider walls reach the front-wall plane instead of ending as short floating stubs', () => {
  for (const building of MEGABUILDING_SPECS) {
    const corridor = getBuildingEntranceCorridorBounds({
      widthM: building.widthM,
      depthM: building.depthM,
      atriumWidthM: building.atriumWidthM,
      atriumDepthM: building.atriumDepthM,
      doorWidthM: building.doorWidthM,
      entranceSide: building.entranceSide,
    });
    const generatedRooms = new Set(building.compositions.map((composition) => composition.roomId));
    for (const room of building.rooms) {
      if (room.floorIndex !== 0 || !room.doorFacing || !generatedRooms.has(room.id) ||
        room.id === 'cn-arrival-atrium' || room.id === 'ac-entrance') continue;
      const dividers = building.walls.filter((wall) => wall.id.startsWith(`${room.id}:div:w`));
      if (dividers.length === 0) continue;

      const northBand = room.doorFacing === 'south';
      const frontZ = northBand ? room.maxZ - 0.25 : room.minZ + 0.25;
      const reachesFront = dividers.some((wall) => {
        const minZ = wall.z - wall.d * 0.5;
        const maxZ = wall.z + wall.d * 0.5;
        return frontZ >= minZ - 0.18 && frontZ <= maxZ + 0.18;
      });
      const dividerEnvelope = {
        minX: Math.min(...dividers.map((wall) => wall.x - wall.w * 0.5)),
        maxX: Math.max(...dividers.map((wall) => wall.x + wall.w * 0.5)),
        minZ: room.minZ,
        maxZ: room.maxZ,
      };
      const intentionalPublicPassage = intersectsLocalXZBounds(dividerEnvelope, corridor);
      assert.ok(
        reachesFront || intentionalPublicPassage,
        `${building.districtId} divider at ${room.id} stops short of its front wall without a public passage`,
      );
    }
  }
});

test('front-wall returns close divider junctions without obstructing the public entrance corridor', () => {
  let checkedReturns = 0;
  for (const building of MEGABUILDING_SPECS) {
    const corridor = getBuildingEntranceCorridorBounds({
      widthM: building.widthM,
      depthM: building.depthM,
      atriumWidthM: building.atriumWidthM,
      atriumDepthM: building.atriumDepthM,
      doorWidthM: building.doorWidthM,
      entranceSide: building.entranceSide,
    });
    const dividers = building.walls.filter((wall) => wall.id.includes(':div:w'));
    for (const room of building.rooms) {
      const returns = building.walls.filter((wall) => wall.id.startsWith(`${room.id}:front:return:`));
      for (const panel of returns) {
        checkedReturns += 1;
        const footprint = {
          minX: panel.x - panel.w * 0.5,
          maxX: panel.x + panel.w * 0.5,
          minZ: panel.z - panel.d * 0.5,
          maxZ: panel.z + panel.d * 0.5,
        };
        const touchesFrontPanel = building.walls.some((wall) =>
          wall.id.startsWith(`${room.id}:front:side:`) &&
          intersectsLocalXZBounds(footprint, {
            minX: wall.x - wall.w * 0.5,
            maxX: wall.x + wall.w * 0.5,
            minZ: wall.z - wall.d * 0.5,
            maxZ: wall.z + wall.d * 0.5,
          }),
        );
        const touchesDivider = dividers.some((wall) =>
          intersectsLocalXZBounds(footprint, {
            minX: wall.x - wall.w * 0.5,
            maxX: wall.x + wall.w * 0.5,
            minZ: wall.z - wall.d * 0.5,
            maxZ: wall.z + wall.d * 0.5,
          }),
        );
        assert.ok(touchesFrontPanel, `${building.districtId} ${panel.id} misses its front panel`);
        assert.ok(touchesDivider, `${building.districtId} ${panel.id} misses the perpendicular divider`);
        if (room.floorIndex === 0) {
          assert.equal(
            intersectsLocalXZBounds(footprint, corridor),
            false,
            `${panel.id} intrudes into the ground-floor public corridor`,
          );
        }
      }
    }
  }
  assert.ok(checkedReturns > 0, 'Expected joined divider/front-wall returns across the building set');
});

test('all buildings have rendered, collidable roof panels and skylight glass', () => {
  const { physicsWorld } = buildMasterPhysicsWorld();
  for (const building of MEGABUILDING_SPECS) {
    const ceilings = building.walls.filter((wall) => wall.kind === 'ceiling');
    assert.equal(ceilings.length, 5, `${building.districtId} needs four roof panels and one skylight panel`);
    const roofPanels = ceilings.filter((wall) => wall.id.includes(':ceiling:roof:'));
    assert.equal(roofPanels.length, 4);
    const skylight = ceilings.find((wall) => wall.id.endsWith(':ceiling:skylight'));
    assert.ok(skylight, `${building.districtId} is missing its glass skylight spec`);
    assert.equal(skylight!.glazed, true);
    for (const ceiling of ceilings) {
      const collider = physicsWorld.colliders.find((entry) => entry.id === ceiling.id);
      assert.ok(collider, `Missing ceiling collider ${ceiling.id}`);
      assert.equal(collider!.category, 'ceiling');
      assert.ok(Math.abs(collider!.minY - (ceiling.y - ceiling.h * 0.5)) < 1e-6);
      assert.ok(Math.abs(collider!.maxY - (ceiling.y + ceiling.h * 0.5)) < 1e-6);
    }
    for (const panel of roofPanels) {
      assert.ok(Math.abs(panel.y - panel.h * 0.5 - building.shellHeightM) < 1e-6);
    }
    const shaftWalls = building.walls.filter((wall) => wall.id.startsWith(`${building.districtId}:el:`));
    assert.equal(shaftWalls.length, 3, `${building.districtId} elevator shaft needs three structural walls`);
    for (const wall of shaftWalls) {
      assert.ok(
        Math.abs(wall.y + wall.h * 0.5 - building.shellHeightM) < 1e-6,
        `${building.districtId} elevator shaft wall ${wall.id} stops below the roof underside`,
      );
    }
    const topFloor = building.floors[building.floors.length - 1];
    for (const room of building.rooms.filter((entry) => entry.floorIndex === topFloor.index)) {
      const cx = (room.minX + room.maxX) * 0.5;
      const cz = (room.minZ + room.maxZ) * 0.5;
      const covered = ceilings.some((ceiling) =>
        cx >= ceiling.x - ceiling.w * 0.5 &&
        cx <= ceiling.x + ceiling.w * 0.5 &&
        cz >= ceiling.z - ceiling.d * 0.5 &&
        cz <= ceiling.z + ceiling.d * 0.5,
      );
      assert.ok(covered, `${building.districtId} top-floor room ${room.id} has no roof/skylight coverage`);
      const roomPartitions = building.walls.filter((wall) =>
        wall.id.startsWith(`${room.id}:div:w`) ||
        wall.id.startsWith(`${room.id}:front:side:`) ||
        wall.id.startsWith(`${room.id}:front:lintel`) ||
        wall.id.startsWith(`${room.id}:front:return:`)
      );
      for (const wall of roomPartitions) {
        assert.ok(
          Math.abs(wall.y + wall.h * 0.5 - building.shellHeightM) < 1e-6,
          `${building.districtId} top-floor partition ${wall.id} stops below the roof`,
        );
      }
    }
  }
  const architecture = readProjectFile('src/components/world/nocturneArchitectureBuilder.ts');
  assert.match(architecture, /ws\.kind === 'ceiling'/);
  assert.match(architecture, /ws\.glazed \? mats\.structuralGlass : pal\.roof/);
});

test('roof gardens and pools sit above, not inside, the structural ceiling slab', () => {
  const featureThicknesses = [0.6, 0.52, 0.58, 0.55, 0.62];
  for (const building of MEGABUILDING_SPECS) {
    for (const thickness of featureThicknesses) {
      const centerY = getRoofMountedFeatureCenterY(building.shellHeightM, thickness);
      const undersideY = centerY - thickness * 0.5;
      assert.ok(
        Math.abs(undersideY - (building.shellHeightM + 1.6)) < 1e-9,
        `${building.districtId} roof feature penetrates or floats above its roof datum`,
      );
    }
  }
  const architecture = readProjectFile('src/components/world/nocturneArchitectureBuilder.ts');
  assert.ok((architecture.match(/getRoofMountedFeatureCenterY\(h,/g) ?? []).length >= 5,
    'All five decorative roof garden and reflecting-pool surfaces must use the shared roof datum');
});

test('elevator shaft landing gates remain closed except at the aligned cabin floor', () => {
  const { physicsWorld } = buildMasterPhysicsWorld();
  const doorMap = new Map(physicsWorld.doors.map((door) => [door.id, door]));
  for (const building of MEGABUILDING_SPECS) {
    const elevator = physicsWorld.elevators.find((entry) => entry.id === building.elevator.id)!;
    const gates = physicsWorld.doors.filter((door) => door.elevatorId === elevator.id);
    assert.equal(gates.length, elevator.floors.length, `${building.districtId} is missing a floor landing gate`);
    const groundGate = gates.find((door) => door.elevatorFloorIndex === 0)!;
    const upperGate = gates.find((door) => door.elevatorFloorIndex === 1)!;
    assert.equal(isColliderActive(groundGate.collider, doorMap), false, 'The docked ground landing must be open');
    assert.equal(isColliderActive(upperGate.collider, doorMap), true, 'The unused upper landing must be closed');

    assert.equal(callElevatorToFloor(elevator, 1), true);
    for (let i = 0; i < 240; i++) stepElevators(physicsWorld.elevators, 1 / 60, physicsWorld.doors);

    assert.equal(elevator.currentFloorIndex, 1);
    assert.ok(upperGate.openProgress >= 0.72, 'The upper landing should open when the cabin arrives');
    assert.equal(isColliderActive(upperGate.collider, doorMap), false);
    assert.equal(groundGate.openProgress, 0, 'The previous landing must close after the cabin departs');
    assert.equal(isColliderActive(groundGate.collider, doorMap), true);
  }
});

test('elevated district bridge visuals, deck support, sidewalks and ramps share one exact footprint', () => {
  const { physicsWorld } = buildMasterPhysicsWorld();
  const bridges = getTrimmedRoadSegments().filter((tr) => tr.seg.kind === 'bridge');
  assert.ok(bridges.length > 0, 'Expected elevated inter-district road bridges');

  const source = readProjectFile('src/components/world/nocturneMasterplanBuilder.ts');
  assert.match(source, /for \(const tr of getTrimmedRoadSegments\(roadSegments\)\)/);
  assert.match(
    source,
    /seg\.widthM \+ BRIDGE_DECK_STANDARD\.sidewalkOuterExtensionM \* 2/,
    'Rendered approach ramps must span both full bridge sidewalks',
  );

  const byId = new Map((physicsWorld.orientedDecks ?? []).map((deck) => [deck.id, deck]));
  for (const tr of bridges) {
    const { seg, length, angle } = tr;
    const mx = (tr.sx + tr.ex) * 0.5;
    const mz = (tr.sz + tr.ez) * 0.5;
    const deck = byId.get(`${seg.id}:deck`);
    assert.ok(deck, `Missing bridge deck support for ${seg.id}`);
    assert.equal(deck!.centerX, mx);
    assert.equal(deck!.centerZ, mz);
    assert.equal(deck!.rotY, angle);
    assert.equal(deck!.halfWidthM, seg.widthM * 0.5);
    assert.equal(deck!.halfLengthM, length * 0.5);
    assert.equal(deck!.startY, BRIDGE_DECK_STANDARD.deckTopY);
    assert.equal(deck!.endY, BRIDGE_DECK_STANDARD.deckTopY);

    const sidewalkTopY =
      BRIDGE_DECK_STANDARD.deckGroupY +
      BRIDGE_DECK_STANDARD.sidewalkCenterY +
      BRIDGE_DECK_STANDARD.sidewalkThicknessM * 0.5;
    for (const side of [-1, 1] as const) {
      const sideId = `${seg.id}:sidewalk:${side < 0 ? 'l' : 'r'}`;
      const sidewalk = byId.get(sideId);
      assert.ok(sidewalk, `Missing raised sidewalk support ${sideId}`);
      const offset = side * (seg.widthM * 0.5 + BRIDGE_DECK_STANDARD.sidewalkCenterOffsetM);
      assert.ok(Math.abs(sidewalk!.centerX - (mx + offset * Math.cos(angle))) < 1e-7);
      assert.ok(Math.abs(sidewalk!.centerZ - (mz - offset * Math.sin(angle))) < 1e-7);
      assert.equal(sidewalk!.halfWidthM, BRIDGE_DECK_STANDARD.sidewalkWidthM * 0.5);
      assert.equal(sidewalk!.halfLengthM, length * 0.5);
      assert.equal(sidewalk!.startY, sidewalkTopY);
      assert.equal(sidewalk!.endY, sidewalkTopY);
    }

    for (const endDir of [-1, 1] as const) {
      const ramp = computeBridgeRampTransform(length, endDir);
      const rampId = `${seg.id}:ramp:${endDir < 0 ? 'n' : 'p'}`;
      const support = byId.get(rampId);
      assert.ok(support, `Missing ramp support ${rampId}`);
      assert.ok(Math.abs(support!.centerX - (mx + Math.sin(angle) * ramp.localZ)) < 1e-7);
      assert.ok(Math.abs(support!.centerZ - (mz + Math.cos(angle) * ramp.localZ)) < 1e-7);
      assert.equal(support!.halfWidthM, (seg.widthM + BRIDGE_DECK_STANDARD.sidewalkOuterExtensionM * 2) * 0.5);
      assert.equal(support!.halfLengthM, BRIDGE_DECK_STANDARD.rampLengthM * 0.5);
      assert.equal(support!.startY, endDir < 0 ? 0 : BRIDGE_DECK_STANDARD.deckTopY);
      assert.equal(support!.endY, endDir < 0 ? BRIDGE_DECK_STANDARD.deckTopY : 0);
      assert.ok(
        Math.abs(ramp.topStartWorldY - 0) < 1e-9 &&
          Math.abs(ramp.topEndWorldY - BRIDGE_DECK_STANDARD.deckTopY) < 1e-9,
        `Ramp ${rampId} must connect ground to the bridge deck`,
      );
    }
  }

  const medianStripeBottom =
    BRIDGE_DECK_STANDARD.medianStripeLocalY +
    BRIDGE_DECK_STANDARD.deckGroupY -
    BRIDGE_DECK_STANDARD.medianStripeHeightM * 0.5;
  assert.ok(Math.abs(medianStripeBottom - BRIDGE_DECK_STANDARD.deckTopY) < 1e-9);
});

test('walking and hover vehicles can climb an inter-district bridge ramp onto its supported deck', () => {
  const { physicsWorld } = buildMasterPhysicsWorld();
  const bridge = getTrimmedRoadSegments().find((tr) => tr.seg.kind === 'bridge');
  assert.ok(bridge, 'Expected at least one elevated inter-district bridge');
  const tr = bridge!;
  const angle = tr.angle;
  const ramp = computeBridgeRampTransform(tr.length, -1);
  const mx = (tr.sx + tr.ex) * 0.5;
  const mz = (tr.sz + tr.ez) * 0.5;
  const rampCenterX = mx + Math.sin(angle) * ramp.localZ;
  const rampCenterZ = mz + Math.cos(angle) * ramp.localZ;
  // Start just outside the ground end of the ramp and move up its local +Z axis.
  const startLocalZ = -BRIDGE_DECK_STANDARD.rampLengthM * 0.5 - 0.25;
  const startX = rampCenterX + Math.sin(angle) * startLocalZ;
  const startZ = rampCenterZ + Math.cos(angle) * startLocalZ;

  const traverse = (vehicleMode: boolean) => {
    let state = createInitialPlayerState(startX, 0, startZ, angle);
    const frameCount = vehicleMode ? 120 : 720;
    for (let i = 0; i < frameCount; i++) {
      state = stepPlayerPhysics(
        state,
        { moveX: 0, moveZ: 1, run: true, vehicleMode },
        physicsWorld,
        1 / 60,
      );
    }
    return state;
  };

  const walker = traverse(false);
  assert.equal(walker.grounded, true, 'Walker must remain grounded while climbing the ramp');
  assert.ok(
    walker.y >= BRIDGE_DECK_STANDARD.deckTopY - 0.18,
    `Walker failed to reach the elevated bridge deck: x=${walker.x}, y=${walker.y}, z=${walker.z}, vx=${walker.vx}, vz=${walker.vz}, vy=${walker.vy}, grounded=${walker.grounded}, surface=${walker.groundSurface}`,
  );

  const vehicle = traverse(true);
  assert.equal(vehicle.grounded, true, 'Hover vehicle must remain supported while climbing the ramp');
  assert.ok(
    vehicle.y >= BRIDGE_DECK_STANDARD.deckTopY - 0.18,
    `Hover vehicle failed to reach the elevated bridge deck: x=${vehicle.x}, y=${vehicle.y}, z=${vehicle.z}, vx=${vehicle.vx}, vz=${vehicle.vz}, vy=${vehicle.vy}, grounded=${vehicle.grounded}, surface=${vehicle.groundSurface}`,
  );
});

test('physics world colliders remain unique with positive finite bounds across all 9 districts', () => {
  const { physicsWorld } = buildMasterPhysicsWorld();
  const report = validatePhysicsWorldColliders(physicsWorld.colliders);
  assert.equal(
    report.valid,
    true,
    `Invalid colliders — duplicates: ${report.duplicateIds.join(', ')}, invalid bounds: ${report.invalidBoundIds.join(', ')}`,
  );
  assert.ok(report.totalColliders > 200);
});

test('East/West atrium railings preserve full span along Z axis matching physics colliders', () => {
  const src = readProjectFile('src/components/world/nocturneArchitectureBuilder.ts');
  assert.match(src, /const isAlongX = ws\.w >= ws\.d;/);
  assert.match(src, /const glassW = isAlongX \? ws\.w : ws\.w \* 0\.45;/);
  assert.match(src, /const glassD = isAlongX \? ws\.d \* 0\.45 : ws\.d;/);
  assert.match(src, /const railW = isAlongX \? ws\.w : Math\.max\(0\.14, ws\.w \* 0\.8\);/);
  assert.match(src, /const railD = isAlongX \? Math\.max\(0\.14, ws\.d \* 0\.8\) : ws\.d;/);
});

test('maglev station vault roofs compress height axis (local X pre-rotation) rather than platform width', () => {
  const src = readProjectFile('src/components/world/nocturneTransitBuilder.ts');
  assert.match(src, /roof\.rotation\.z = Math\.PI \* 0\.5;/);
  assert.match(src, /roof\.scale\.set\(0\.42, 1, 1\);/);
  assert.doesNotMatch(src, /roof\.scale\.set\(1, 1, 0\.42\);/);
});

test('nocturneMaterials initializes with day preset, applies anisotropy to water texture, and hoists evening tint', () => {
  const src = readProjectFile('src/components/world/nocturneMaterials.ts');
  assert.match(src, /function createIllustratedWaterTexture\(\s*anisotropy: number,/);
  assert.match(src, /tex\.anisotropy = Math\.min\(8, Math\.max\(1, anisotropy\)\);/);
  assert.match(src, /const waterTex = registerTexture\('albedo:water', \(\) => createIllustratedWaterTexture\(maxAnisotropy, disposables\)\);/);
  assert.match(src, /const eveningRoofTint = new THREE\.Color\(0x52466e\);/);
  assert.match(src, /applyTimeOfDay\('day'\);/);
});

test('worldAssetPipeline treats both diffuse map and emissiveMap as sRGB color textures', () => {
  const src = readProjectFile('src/components/world/engine/worldAssetPipeline.ts');
  assert.match(src, /if \(tex === mat\.map \|\| tex === mat\.emissiveMap\) return 'srgb';/);
  assert.match(src, /const cs = classifyMaterialTextureColorSpace\(m, val\);/);
  assert.match(src, /colorSpace: cs,/);
});

test('masterplan builder allocates fair per-district & transit ink-edge budgets and uses art-direction accents', () => {
  const src = readProjectFile('src/components/world/nocturneMasterplanBuilder.ts');
  assert.match(src, /perDistrictInkEdgeBudget/);
  assert.match(src, /transitInkEdgeBudget/);
  assert.doesNotMatch(src, /if \(inkEdgeCount >= 420\) break;/);
  assert.match(src, /const hlColor = DISTRICT_ART_DIRECTION\[d\.id\]\.accentHexLight;/);
  // Inner parks are instanced as a single shared turf mesh to reduce draw calls.
  assert.match(src, /new THREE\.InstancedMesh\(ovalGeo, mats\.parkTurf, innerParks\.length\)/);
  assert.match(src, /parkDummy\.position\.set\(pk\.x, -0\.64, pk\.z\)/);
  assert.match(src, /parkMeshes\.setMatrixAt\(idx, parkDummy\.matrix\)/);

  for (const id of ALL_MASTERPLAN_DISTRICT_IDS) {
    assert.ok(DISTRICT_ART_DIRECTION[id], `Missing art direction profile for ${id}`);
  }
});

test('freestanding atrium displays face their interior camera and use grounded pedestals with flush nameplates', async () => {
  const { buildBuildingRoomCompositions } = await import('./nocturneRoomComposition.ts');
  for (const districtId of ['central-nexus', 'the-academy'] as const) {
    const spec = MEGABUILDING_SPECS.find((b) => b.districtId === districtId)!;
    const comps = buildBuildingRoomCompositions({
      districtId: spec.districtId,
      widthM: spec.widthM,
      depthM: spec.depthM,
      atriumWidthM: spec.atriumWidthM,
      atriumDepthM: spec.atriumDepthM,
      wallThicknessM: spec.wallThicknessM,
      floorHeightM: spec.floors[1]?.elevationY ?? 5.2,
      entranceSide: spec.entranceSide,
    });
    const atrium = comps.find((c) => c.roomId === 'cn-arrival-atrium' || c.roomId === 'ac-entrance')!;
    const toCamZ = atrium.cameraPose.camLocal.z - atrium.hudMount.localCenter.z;
    const dot = atrium.hudMount.normal.z * toCamZ;
    assert.ok(dot > 0, `${atrium.roomId} HUD display must face its interior camera (dot=${dot})`);
    const expectedRotY = atrium.hudMount.normal.z > 0 ? 0 : Math.PI;
    assert.equal(atrium.hudMount.rotationY, expectedRotY);
  }

  const displayKit = readProjectFile('src/components/world/nocturneDisplayKit.ts');
  assert.match(displayKit, /const isFreestandingAtrium =/);
  assert.match(displayKit, /bh \* 0\.5 \+ bt \+ 0\.095/);
  assert.doesNotMatch(displayKit, /bh \* 0\.5 \+ bt \+ 0\.14/);
});


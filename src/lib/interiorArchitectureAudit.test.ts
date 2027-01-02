import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

import {
  auditAllBuildingInteriors,
  auditBuildingInterior,
} from './interiorArchitectureAudit.ts';
import {
  MEGABUILDING_SPECS,
  buildMasterPhysicsWorld,
} from './nocturneBuildingSpecs.ts';
import {
  NOCTURNE_BUILDING_STANDARD,
  getAtriumCornerColumnSpecs,
  getFloorCeilingElevationY,
} from './worldGeometryManifest.ts';
import {
  NOCTURNE_ENDPOINT_ROOMS,
  computeRoomBoundsInBuilding,
} from './nocturneEndpointRegistry.ts';

function readProjectFile(relPath: string): string {
  return fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8');
}

describe('Universal Interior Architecture Audit & Regression Suite (all 9 buildings)', () => {
  it('audits all 9 buildings and every floor with zero interior defects', () => {
    const report = auditAllBuildingInteriors();
    assert.equal(report.buildings.length, 9);
    assert.equal(
      report.totalIssues,
      0,
      `Expected 0 interior architecture issues across all 9 buildings, found ${report.totalIssues}:\n${report.buildings
        .flatMap((b) => b.issues.map((i) => `[${i.districtId}][${i.severity}] ${i.code}: ${i.message}`))
        .join('\n')}`,
    );
  });

  it('enforces NOCTURNE_BUILDING_STANDARD interior thresholds across all 4 entrance orientations', () => {
    const orientations = new Set(MEGABUILDING_SPECS.map((b) => b.entranceSide));
    assert.deepEqual([...orientations].sort(), ['east', 'north', 'south', 'west']);

    const { interior } = NOCTURNE_BUILDING_STANDARD;
    assert.ok(interior.corridors.mainPublicMinM >= 3.6);
    assert.ok(interior.corridors.secondaryMinM >= 2.4);
    assert.ok(interior.corridors.roomAisleMinM >= 1.5);
    assert.ok(interior.partitions.standardThicknessM >= 0.34 && interior.partitions.standardThicknessM <= 0.38);
    assert.ok(interior.verticalClearance.minHeadroomM >= 2.4);
    assert.ok(interior.verticalClearance.elevatorLobbyMinDepthM >= interior.corridors.secondaryMinM);
  });

  it('gives every building matching physical and rendered atrium corner columns spanning floor-to-ceiling', () => {
    const { physicsWorld } = buildMasterPhysicsWorld();
    const colliderIds = new Set(physicsWorld.colliders.map((c) => c.id));
    for (const spec of MEGABUILDING_SPECS) {
      const colSpecs = getAtriumCornerColumnSpecs(spec.atriumWidthM, spec.atriumDepthM);
      assert.equal(colSpecs.length, 4);
      for (const fl of spec.floors) {
        const ceilY = getFloorCeilingElevationY(spec.floors, fl.index, spec.shellHeightM);
        for (const col of colSpecs) {
          const id = `${spec.districtId}:atrium:col:f${fl.index}:${col.idSuffix}`;
          const wall = spec.walls.find((w) => w.id === id);
          assert.ok(wall, `Missing atrium corner column spec ${id}`);
          assert.equal(wall!.kind, 'pillar');
          assert.ok(colliderIds.has(id), `Missing physics world collider for ${id}`);
          assert.ok(Math.abs(wall!.y - wall!.h * 0.5 - fl.elevationY) < 1e-6);
          assert.ok(Math.abs(wall!.y + wall!.h * 0.5 - ceilY) < 1e-6);
          assert.equal(wall!.w, col.footprintM);
          assert.equal(wall!.d, col.footprintM);
        }
      }
    }

    const archBuilder = readProjectFile('src/components/world/nocturneArchitectureBuilder.ts');
    assert.ok(archBuilder.includes('getAtriumCornerColumnSpecs(spec.atriumWidthM, spec.atriumDepthM)'));
    assert.ok(archBuilder.includes('getFloorCeilingElevationY(spec.floors, fl.index, spec.shellHeightM)'));
  });

  it('protects every upper-floor stairwell slab cutout with three slab-seated guardrails and an open north landing', () => {
    for (const spec of MEGABUILDING_SPECS) {
      const upperStair = spec.stairs.find((s) => s.fromFloor === 1);
      if (!upperStair) continue;
      const topFloor = upperStair.toFloor;
      const west = spec.walls.find((w) => w.id === `${spec.districtId}:rail:f${topFloor}:stair:w`);
      const east = spec.walls.find((w) => w.id === `${spec.districtId}:rail:f${topFloor}:stair:e`);
      const south = spec.walls.find((w) => w.id === `${spec.districtId}:rail:f${topFloor}:stair:s`);
      const north = spec.walls.find((w) => w.id === `${spec.districtId}:rail:f${topFloor}:stair:n`);
      assert.ok(west && east && south, `${spec.districtId} missing upper stairwell safety guardrails`);
      assert.equal(north, undefined, `${spec.districtId} must keep top north landing open`);
      // Seated strictly outside the stairwell opening on the F2 slab
      assert.ok(west!.x + west!.w * 0.5 <= upperStair.minX + 1e-6);
      assert.ok(east!.x - east!.w * 0.5 >= upperStair.maxX - 1e-6);
      assert.ok(south!.z - south!.d * 0.5 >= upperStair.maxZ - 1e-6);
    }
  });

  it('keeps every elevator lobby at least 2.4m deep clear of the atrium railing on all 9 buildings', () => {
    for (const spec of MEGABUILDING_SPECS) {
      const eastRail = spec.walls.find((w) => w.id === `${spec.districtId}:rail:f1:e`)!;
      assert.ok(eastRail, `${spec.districtId} missing east balcony railing`);
      const clearDepth = spec.elevator.localMinX - (eastRail.x + eastRail.w * 0.5);
      assert.ok(
        clearDepth >= NOCTURNE_BUILDING_STANDARD.interior.corridors.secondaryMinM,
        `${spec.districtId} elevator lobby clear depth ${clearDepth.toFixed(2)}m < 2.4m`,
      );
    }
  });

  it('reaches the real back exterior wall with every room divider partition across all buildings', () => {
    for (const spec of MEGABUILDING_SPECS) {
      const hd = spec.depthM * 0.5;
      const wt = spec.wallThicknessM;
      const dividers = spec.walls.filter((w) => w.id.includes(':div:w'));
      for (const div of dividers) {
        const isNorth = div.z < 0;
        const extInnerZ = isNorth ? -(hd - wt * 0.5) : hd - wt * 0.5;
        const divBackZ = isNorth ? div.z - div.d * 0.5 : div.z + div.d * 0.5;
        const gap = isNorth ? divBackZ - extInnerZ : extInnerZ - divBackZ;
        assert.ok(
          gap <= 0.05,
          `${spec.districtId} divider ${div.id} leaves ${gap.toFixed(2)}m gap to exterior wall`,
        );
      }
    }
  });

  it('keeps all server racks, trophy cases, and planters aligned between visuals and physics with zero room overflow', () => {
    for (const spec of MEGABUILDING_SPECS) {
      const report = auditBuildingInterior(spec);
      const furnIssues = report.issues.filter((i) =>
        i.code === 'FURNITURE_OUTSIDE_ROOM' ||
        i.code === 'FURNITURE_OVERLAP' ||
        i.code === 'FURNITURE_WALL_COLLISION' ||
        i.code === 'FURNITURE_ROTATED_COLLIDER_MISMATCH',
      );
      assert.equal(furnIssues.length, 0, JSON.stringify(furnIssues, null, 2));
    }
  });

  it('mounts room portal signage flush outside front:lintel walls and aligns top-floor room ceilings to roof underside', () => {
    const archBuilder = readProjectFile('src/components/world/nocturneArchitectureBuilder.ts');
    assert.ok(archBuilder.includes('const lintelOuterZ = rm.doorFacing === \'south\' ? rm.maxZ - 0.06 : rm.minZ + 0.06;'));
    assert.ok(archBuilder.includes('NOCTURNE_BUILDING_STANDARD.interior.boardsAndSignage'));

    const archKit = readProjectFile('src/components/world/nocturneArchitectureKit.ts');
    assert.ok(archKit.includes('const slabY = ceilLocalY;'));
    assert.ok(!archKit.includes('const slabY = ceilLocalY + 0.34;'));

    for (const spec of MEGABUILDING_SPECS) {
      const topFloor = spec.floors[spec.floors.length - 1];
      for (const comp of spec.compositions.filter((c) => c.floorIndex === topFloor.index)) {
        assert.ok(
          Math.abs(comp.ceilingDetails.elevationY - spec.shellHeightM) < 1e-6,
          `${spec.districtId} top-floor room ${comp.roomId} ceiling ${comp.ceilingDetails.elevationY} != shellHeightM ${spec.shellHeightM}`,
        );
      }
    }
  });

  it('preserves locked live CSS3D portal frame coordinates for pd-discovery-gallery and valid room bounds for all 79 registered rooms', () => {
    const pd = MEGABUILDING_SPECS.find((b) => b.districtId === 'project-district')!;
    const gallery = pd.compositions.find((c) => c.roomId === 'pd-discovery-gallery')!;
    assert.equal(gallery.hudMount.usesLivePortalFrame, true);
    assert.equal(gallery.hudMount.localCenter.x, -25.6);
    assert.equal(gallery.hudMount.localCenter.y, 2.05);
    assert.equal(gallery.hudMount.widthM, 6.6);
    assert.equal(gallery.hudMount.heightM, 3.2);
    assert.equal(gallery.cameraPose.camLocal.x, -25.6);
    assert.equal(gallery.cameraPose.camLocal.y, 1.64);
    assert.equal(gallery.cameraPose.camLocal.z, -34.75);

    for (const room of NOCTURNE_ENDPOINT_ROOMS) {
      const b = MEGABUILDING_SPECS.find((s) => s.districtId === room.districtId)!;
      const bounds = computeRoomBoundsInBuilding(
        room,
        b.widthM,
        b.depthM,
        b.atriumWidthM,
        b.atriumDepthM,
        b.wallThicknessM,
      );
      assert.ok(bounds.maxX - bounds.minX >= 6.0, `${room.roomId} width too narrow`);
      assert.ok(bounds.maxZ - bounds.minZ >= 6.0, `${room.roomId} depth too narrow`);
    }
  });

  it('detects synthetic interior defects when injected into a cloned building spec', () => {
    const obs = structuredClone(MEGABUILDING_SPECS.find((b) => b.districtId === 'observatory')!);
    // Inject a missing atrium column collider and a non-standard partition thickness
    obs.walls = obs.walls.filter((w) => w.id !== 'observatory:atrium:col:f0:nw');
    obs.walls.push({
      id: 'observatory:bad-thin-partition',
      x: 0,
      y: 2.5,
      z: -20,
      w: 0.12,
      h: 4.5,
      d: 4,
      kind: 'partition',
    });
    const report = auditBuildingInterior(obs);
    assert.ok(report.issues.some((i) => i.code === 'ATRIUM_COLUMN_MISSING_COLLIDER'));
    assert.ok(report.issues.some((i) => i.code === 'PARTITION_THICKNESS_NONSTANDARD'));
  });
});

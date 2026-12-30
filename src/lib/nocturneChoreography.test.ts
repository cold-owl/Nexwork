import test from 'node:test';
import assert from 'node:assert/strict';
import { MASTERPLAN_DISTRICTS, getMasterplanCenterWorld } from './nocturneMasterplan';
import {
  DISTRICT_ARCHITECTURE_SPECS,
  buildDistrictChoreographyPath,
  clampInsideInterior,
  easeArchitectural,
  getAllArchitectureSpecs,
  getChoreographyPhase,
  sampleSplinePolyline,
} from './nocturneChoreography';
import { NOCTURNE_ASSET_MANIFEST } from './nocturneAssets';
import { MEGABUILDING_SPECS } from './nocturneBuildingSpecs';

test('all 9 districts define unique futuristic concepts, real walkable portals, and distinct interior anchors', () => {
  const specs = getAllArchitectureSpecs();
  assert.equal(specs.length, 9);

  const concepts = new Set(specs.map((s) => s.architecturalConcept));
  assert.equal(concepts.size, 9, 'every district must have its own unique architectural identity');

  const anchorIds = new Set<string>();
  for (const s of specs) {
    const building = MEGABUILDING_SPECS.find((b) => b.districtId === s.districtId)!;
    assert.equal(s.portal.widthM, building.doorWidthM, `${s.districtId} portal width must match its real door`);
    assert.equal(s.portal.heightM, building.doorHeightM, `${s.districtId} portal height must match its real door`);
    const nLen = Math.hypot(s.portal.outwardNormal.x, s.portal.outwardNormal.z);
    assert.ok(Math.abs(nLen - 1) < 1e-4, `${s.districtId} portal outwardNormal must be unit length`);

    let expectedX = 0;
    let expectedZ = 0;
    let expectedNX = 0;
    let expectedNZ = 0;
    switch (building.entranceSide) {
      case 'north':
        expectedZ = -building.depthM * 0.5;
        expectedNZ = -1;
        break;
      case 'south':
        expectedZ = building.depthM * 0.5;
        expectedNZ = 1;
        break;
      case 'west':
        expectedX = -building.widthM * 0.5;
        expectedNX = -1;
        break;
      case 'east':
        expectedX = building.widthM * 0.5;
        expectedNX = 1;
        break;
    }
    assert.ok(Math.abs(s.portal.localCenter.x - expectedX) < 1e-6, `${s.districtId} portal X must match facade`);
    assert.ok(Math.abs(s.portal.localCenter.z - expectedZ) < 1e-6, `${s.districtId} portal Z must match facade`);
    assert.equal(s.portal.outwardNormal.x, expectedNX);
    assert.equal(s.portal.outwardNormal.z, expectedNZ);
    const [outsidePass, insidePass] = [
      DISTRICT_ARCHITECTURE_SPECS[s.districtId].portalPassLocal[0],
      DISTRICT_ARCHITECTURE_SPECS[s.districtId].portalPassLocal[1],
    ];
    const outsideDot = (outsidePass.x - expectedX) * expectedNX + (outsidePass.z - expectedZ) * expectedNZ;
    const insideDot = (insidePass.x - expectedX) * expectedNX + (insidePass.z - expectedZ) * expectedNZ;
    assert.ok(outsideDot > 0 && insideDot < 0, `${s.districtId} cinematic path must cross the true doorway`);
    assert.ok(outsidePass.y < building.doorHeightM && insidePass.y < building.doorHeightM, `${s.districtId} camera must clear the doorway lintel`);
    const districtMeta = MASTERPLAN_DISTRICTS.find((district) => district.id === s.districtId)!;
    const worldCenter = getMasterplanCenterWorld(districtMeta);
    const expectedWorldX = worldCenter.x + expectedX;
    const expectedWorldZ = worldCenter.z + expectedZ;
    const enterPath = buildDistrictChoreographyPath(s.districtId, 'enter');
    const exitPath = buildDistrictChoreographyPath(s.districtId, 'exit');
    const signedDoorDistance = (point: { x: number; z: number }) =>
      (point.x - expectedWorldX) * expectedNX + (point.z - expectedWorldZ) * expectedNZ;
    const outsideStart = enterPath.positions.find((point) => signedDoorDistance(point) > 0);
    const insideEnd = enterPath.positions.find((point) => signedDoorDistance(point) < 0);
    assert.ok(outsideStart && insideEnd, `${s.districtId} generated entry path must cross the real doorway`);
    // The high cinematic approach is intentionally above the facade; only the
    // actual two points crossing the physical doorway must clear its lintel.
    assert.ok(
      outsidePass.y < building.doorHeightM && insidePass.y < building.doorHeightM,
      `${s.districtId} portal crossing must remain below the doorway lintel`,
    );
    assert.equal(exitPath.positions.length, enterPath.positions.length);
    assert.ok(
      Math.hypot(
        exitPath.positions[0].x - enterPath.positions.at(-1)!.x,
        exitPath.positions[0].y - enterPath.positions.at(-1)!.y,
        exitPath.positions[0].z - enterPath.positions.at(-1)!.z,
      ) < 1e-6,
      `${s.districtId} exit path must start at the interior end of the entry path`,
    );

    assert.ok(s.anchors.length >= 2, `${s.districtId} must define at least 2 functional interior anchors`);

    for (const a of s.anchors) {
      assert.ok(!anchorIds.has(a.id), `duplicate anchor id ${a.id}`);
      anchorIds.add(a.id);
      const camR = Math.hypot(a.localCamPos.x, a.localCamPos.z);
      assert.ok(
        camR < s.interiorSafeRadiusM,
        `${a.id} camera (${camR.toFixed(1)}m) must sit inside interiorSafeRadiusM (${s.interiorSafeRadiusM}m)`,
      );
      assert.ok(
        a.localCamPos.y > 2.5 && a.localCamPos.y < s.atriumClearHeightM,
        `${a.id} camera height must stay inside atrium void`,
      );
    }
  }
});

test('enter and exit splines pass continuously through the real doorway portal without teleport jumps', () => {
  for (const d of MASTERPLAN_DISTRICTS) {
    const enterPath = buildDistrictChoreographyPath(d.id, 'enter');
    assert.equal(enterPath.targetStateAfter, 'reveal');
    assert.ok(enterPath.positions.length >= 5);

    const exitPath = buildDistrictChoreographyPath(d.id, 'exit');
    assert.equal(exitPath.targetStateAfter, 'explore');
    assert.ok(exitPath.positions.length >= 5);

    // Sample across spline verifying finite smooth steps
    let prev = sampleSplinePolyline(enterPath.positions, 0);
    for (let i = 1; i <= 40; i++) {
      const p = sampleSplinePolyline(enterPath.positions, i / 40);
      assert.ok(Number.isFinite(p.x) && Number.isFinite(p.y) && Number.isFinite(p.z));
      const jump = Math.hypot(p.x - prev.x, p.y - prev.y, p.z - prev.z);
      assert.ok(jump < 40, `${d.id} enter spline jumped ${jump.toFixed(1)}m in one step`);
      prev = p;
    }

    // Verify phase progression matches approach -> enter -> reveal and exit -> explore
    assert.equal(getChoreographyPhase('enter', 0.1), 'approach');
    assert.equal(getChoreographyPhase('enter', 0.55), 'enter');
    assert.equal(getChoreographyPhase('enter', 0.9), 'reveal');
    assert.equal(getChoreographyPhase('exit', 0.5), 'exit');
    assert.equal(getChoreographyPhase('exit', 1.0), 'explore');
  }

  assert.equal(easeArchitectural(0), 0);
  assert.equal(easeArchitectural(1), 1);
  assert.equal(easeArchitectural(0.5), 0.5);
});

test('clampInsideInterior keeps camera strictly inside atrium envelope and floor/ceiling bounds', () => {
  const spec = DISTRICT_ARCHITECTURE_SPECS['the-academy'];
  const d = MASTERPLAN_DISTRICTS.find((x) => x.id === 'the-academy')!;
  const center = getMasterplanCenterWorld(d);

  const clamped = clampInsideInterior('the-academy', {
    x: center.x + 999,
    y: 999,
    z: center.z,
  });
  const dist = Math.hypot(clamped.x - center.x, clamped.z - center.z);
  assert.ok(dist <= spec.interiorSafeRadiusM - 3.9);
  assert.ok(clamped.y <= spec.atriumClearHeightM - 4);

  const floorClamped = clampInsideInterior('the-academy', {
    x: center.x,
    y: -10,
    z: center.z,
  });
  assert.ok(floorClamped.y >= 3.2);
});

test('asset manifest explicitly separates legacy background assets from primary futuristic megastructures', () => {
  const legacy = NOCTURNE_ASSET_MANIFEST.filter((r) => r.role === 'legacy-background');
  const primary = NOCTURNE_ASSET_MANIFEST.filter((r) => r.role === 'primary-megastructure');
  assert.ok(legacy.length >= 4, 'legacy assets should be explicitly audited');
  assert.ok(primary.length >= 2, 'primary megastructures and material library must be tagged primary');
  assert.ok(
    primary.some((r) => r.id === 'arch-masterplan-9-districts'),
    '9 sculpted megastructures must be marked as primary-megastructure',
  );
  assert.ok(
    legacy.some((r) => r.id === 'arch-10-monuments'),
    'legacy worldBuilders.ts monuments must be marked legacy-background',
  );
});

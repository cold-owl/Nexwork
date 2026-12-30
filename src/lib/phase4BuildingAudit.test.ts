import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  BRIDGE_DECK_STANDARD,
  NOCTURNE_BUILDING_STANDARD,
  computeBridgeRampTransform,
  validatePhysicsWorldColliders,
} from './worldGeometryManifest.ts';
import { MEGABUILDING_SPECS, buildMasterPhysicsWorld } from './nocturneBuildingSpecs.ts';
import { ALL_MASTERPLAN_DISTRICT_IDS, DISTRICT_ART_DIRECTION } from './nocturneArtDirection.ts';

function readProjectFile(relPath: string): string {
  return fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf8');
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

test('bridge ramp visual top surface aligns exactly with ground (0m) and physics deckTopY (6.9m)', () => {
  const { physicsWorld } = buildMasterPhysicsWorld();
  const bridgeDecks = (physicsWorld.orientedDecks ?? []).filter((d) => d.id.endsWith(':deck'));
  assert.ok(bridgeDecks.length > 0, 'Expected at least one elevated road bridge deck');

  for (const deck of bridgeDecks) {
    assert.equal(deck.startY, BRIDGE_DECK_STANDARD.deckTopY);
    assert.equal(deck.endY, BRIDGE_DECK_STANDARD.deckTopY);
  }

  for (const endDir of [-1, 1] as const) {
    const t = computeBridgeRampTransform(140, endDir);
    assert.ok(
      Math.abs(t.topStartWorldY - 0) < 1e-9,
      `Ramp ground end (${endDir}) should touch Y=0.00m, got ${t.topStartWorldY}`,
    );
    assert.ok(
      Math.abs(t.topEndWorldY - BRIDGE_DECK_STANDARD.deckTopY) < 1e-9,
      `Ramp deck end (${endDir}) should touch Y=${BRIDGE_DECK_STANDARD.deckTopY}m, got ${t.topEndWorldY}`,
    );
    assert.equal(Math.sign(t.rotationX), endDir);
  }
  const medianStripeBottom =
    BRIDGE_DECK_STANDARD.medianStripeLocalY +
    BRIDGE_DECK_STANDARD.deckGroupY -
    BRIDGE_DECK_STANDARD.medianStripeHeightM * 0.5;
  assert.ok(
    Math.abs(medianStripeBottom - BRIDGE_DECK_STANDARD.deckTopY) < 1e-9,
    `Bridge median stripe underside must sit flush on deckTopY (${BRIDGE_DECK_STANDARD.deckTopY}), got ${medianStripeBottom}`,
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
  assert.match(src, /const waterTex = createIllustratedWaterTexture\(maxAnisotropy, disposables\);/);
  assert.match(src, /const eveningRoofTint = new THREE\.Color\(0xe6bfa0\);/);
  assert.match(src, /applyTimeOfDay\('day'\);/);
});

test('worldAssetPipeline treats both diffuse map and emissiveMap as sRGB color textures', () => {
  const src = readProjectFile('src/components/world/engine/worldAssetPipeline.ts');
  assert.match(src, /const isColorTex = val === stdMat\.map \|\| val === stdMat\.emissiveMap;/);
  assert.match(src, /colorSpace: isColorTex \? 'srgb' : 'linear',/);
});

test('masterplan builder allocates fair per-district & transit ink-edge budgets and uses art-direction accents', () => {
  const src = readProjectFile('src/components/world/nocturneMasterplanBuilder.ts');
  assert.match(src, /perDistrictInkEdgeBudget/);
  assert.match(src, /transitInkEdgeBudget/);
  assert.doesNotMatch(src, /if \(inkEdgeCount >= 420\) break;/);
  assert.match(src, /const hlColor = DISTRICT_ART_DIRECTION\[d\.id\]\.accentHexLight;/);
  assert.match(src, /mats\.parkTurf, lawn\.plazaX, lawn\.centerY, lawn\.plazaZ/);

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


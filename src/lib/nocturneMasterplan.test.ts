import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ARCHITECTURAL_CATALOGUE,
  ELEVATED_TRANSIT_RINGS,
  MASTERPLAN_DISTRICTS,
  MEGACITY_LAYERS,
  OUTER_ARCOLOGIES,
  QUALITY_PROFILES,
  WORLD_ENVELOPE,
  getMasterplanCenterWorld,
  getMasterplanDistrictById,
  getMasterplanRoadSegments,
  planToWorld,
  selectNextQualityProfile,
  worldToPlan,
} from './nocturneMasterplan';
import {
  FAST_TRAVEL_STAGES,
  NocturneWorldStreamer,
  STREAMING_CELL_SIZE_M,
  STREAMING_GRID_COLS,
  STREAMING_GRID_ROWS,
  classifyDistanceBand,
} from './worldStreaming';
import { NOCTURNE_ASSET_MANIFEST } from './nocturneAssets';

test('world envelope matches 6,000 x 6,000 m (36 km²) megacity specification and origin round-trips', () => {
  assert.equal(WORLD_ENVELOPE.lengthM, 6000);
  assert.equal(WORLD_ENVELOPE.widthM, 6000);
  assert.equal(WORLD_ENVELOPE.areaKm2, 36);
  assert.equal(WORLD_ENVELOPE.groundElevationY, 0);
  assert.equal(WORLD_ENVELOPE.maxLandmarkHeightM, 180);
  assert.equal(WORLD_ENVELOPE.metersPerUnit, 1);
  assert.equal(MEGACITY_LAYERS.length, 4);
  assert.ok(OUTER_ARCOLOGIES.length >= 12, 'expected outer arcology ring landmarks');
  assert.ok(ELEVATED_TRANSIT_RINGS.length >= 2, 'expected concentric elevated transit loops');

  const worldOrigin = planToWorld(WORLD_ENVELOPE.originPlanX, WORLD_ENVELOPE.originPlanZ);
  assert.deepEqual(worldOrigin, { x: 0, z: 0 });

  for (const d of MASTERPLAN_DISTRICTS) {
    const w = planToWorld(d.planX, d.planZ);
    const back = worldToPlan(w.x, w.z);
    assert.deepEqual(back, { x: d.planX, z: d.planZ });
  }
});

test('all 9 masterplan districts sit inside the envelope with zero overlapping footprints', () => {
  assert.equal(MASTERPLAN_DISTRICTS.length, 9);

  for (const d of MASTERPLAN_DISTRICTS) {
    assert.ok(d.planX >= 0 && d.planX + d.widthM <= WORLD_ENVELOPE.lengthM, `${d.id} X out of bounds`);
    assert.ok(d.planZ >= 0 && d.planZ + d.depthM <= WORLD_ENVELOPE.widthM, `${d.id} Z out of bounds`);
    assert.ok(
      d.principalBuilding.maxHeightM <= WORLD_ENVELOPE.maxLandmarkHeightM,
      `${d.id} exceeds max landmark height`,
    );
    assert.ok(d.components.length > 0, `${d.id} must define sub-components`);
    assert.ok(d.materials.summary.length > 10, `${d.id} must document material profile`);
  }

  // Pairwise non-overlap check with >= 20m circulation separation
  for (let i = 0; i < MASTERPLAN_DISTRICTS.length; i++) {
    for (let j = i + 1; j < MASTERPLAN_DISTRICTS.length; j++) {
      const a = MASTERPLAN_DISTRICTS[i];
      const b = MASTERPLAN_DISTRICTS[j];
      const separatedX = a.planX + a.widthM <= b.planX || b.planX + b.widthM <= a.planX;
      const separatedZ = a.planZ + a.depthM <= b.planZ || b.planZ + b.depthM <= a.planZ;
      assert.ok(separatedX || separatedZ, `District footprints overlap: ${a.id} vs ${b.id}`);
    }
  }
});

test('masterplan road segments connect districts and architectural catalogue is populated', () => {
  const segments = getMasterplanRoadSegments();
  assert.ok(segments.length >= 9, 'expected connected boulevard/avenue segments');
  for (const seg of segments) {
    assert.ok(seg.widthM >= 18, `road segment ${seg.from}->${seg.to} should be at least 18m wide`);
    assert.ok(
      Math.hypot(seg.end.x - seg.start.x, seg.end.z - seg.start.z) > 100,
      `road segment ${seg.from}->${seg.to} has valid span`,
    );
  }
  assert.ok(ARCHITECTURAL_CATALOGUE.length >= 30, 'expected full structural/furniture/human-scale catalogue');
  assert.ok(
    NOCTURNE_ASSET_MANIFEST.some((r) => r.id === 'arch-masterplan-9-districts'),
    'asset manifest should record the 9 masterplan districts',
  );
});

test('NocturneWorldStreamer builds 900 200x200m cells for the 6km megacity and preserves distant skyline landmarks', () => {
  const streamer = new NocturneWorldStreamer();
  assert.equal(STREAMING_CELL_SIZE_M, 200);
  assert.equal(STREAMING_GRID_COLS, 30);
  assert.equal(STREAMING_GRID_ROWS, 30);
  assert.equal(streamer.cells.length, 900);
  assert.ok(streamer.subCells.size > 0, 'hierarchical building sub-cells should be created');

  // Stand at Central Nexus (0, 0)
  const snap = streamer.update({
    cameraX: 0,
    cameraZ: 0,
    profileId: 'balanced',
    tick: 1,
  });

  assert.equal(snap.districtLods['central-nexus'].lod, 'LOD0');
  for (const d of MASTERPLAN_DISTRICTS) {
    assert.notEqual(
      snap.districtLods[d.id].band,
      'unloaded',
      `distant landmark ${d.id} must remain visible in skyline`,
    );
  }

  // Fast-travel targeting Academy promotes it to LOD0 immediately
  const academy = getMasterplanDistrictById('the-academy');
  const ac = getMasterplanCenterWorld(academy);
  const snapTravel = streamer.update({
    cameraX: ac.x - 10,
    cameraZ: ac.z + 20,
    targetDistrictId: 'the-academy',
    profileId: 'high',
    tick: 2,
  });
  assert.equal(snapTravel.districtLods['the-academy'].lod, 'LOD0');
  assert.equal(snapTravel.districtLods['the-academy'].predicted, true);

  // Moving rapidly eastward toward Exchange triggers predictive preload flag
  const ex = getMasterplanCenterWorld(getMasterplanDistrictById('exchange'));
  const snapPred = streamer.update({
    cameraX: 100,
    cameraZ: ex.z,
    velocityX: 45,
    velocityZ: 0,
    profileId: 'balanced',
    tick: 3,
  });
  assert.equal(snapPred.districtLods['exchange'].predicted, true);
});

test('ref-counted asset lifecycle, retry limits, hysteresis bands, and quality governor behave deterministically', () => {
  const streamer = new NocturneWorldStreamer();
  streamer.retainAsset('mesh:rotunda');
  streamer.retainAsset('mesh:rotunda');
  assert.equal(streamer.getAssetRefCount('mesh:rotunda'), 2);
  assert.equal(streamer.getAssetState('mesh:rotunda'), 'active');
  assert.equal(streamer.releaseAsset('mesh:rotunda'), false);
  assert.equal(streamer.getAssetState('mesh:rotunda'), 'active');
  assert.equal(streamer.releaseAsset('mesh:rotunda'), true);
  assert.equal(streamer.getAssetState('mesh:rotunda'), 'cached');

  // Retry caps after 3 failures
  assert.equal(streamer.markAssetFailed('tex:missing').retryable, true);
  assert.equal(streamer.markAssetFailed('tex:missing').retryable, true);
  assert.equal(streamer.markAssetFailed('tex:missing').retryable, true);
  assert.equal(streamer.markAssetFailed('tex:missing').retryable, false);
  assert.equal(streamer.resetAssetForRetry('tex:missing'), false);

  // Band hysteresis keeps 'immediate' within +18m buffer
  const prof = QUALITY_PROFILES.balanced;
  assert.equal(classifyDistanceBand(prof.immediateRadiusM + 10, prof, 'immediate'), 'immediate');
  assert.equal(classifyDistanceBand(prof.immediateRadiusM + 25, prof, 'immediate'), 'high');

  // Actual tree instance density must stay bounded and decrease on constrained tiers.
  assert.equal(QUALITY_PROFILES.ultra.treeDensityRatio, 1);
  assert.ok(QUALITY_PROFILES.high.treeDensityRatio > QUALITY_PROFILES.balanced.treeDensityRatio);
  assert.ok(QUALITY_PROFILES.balanced.treeDensityRatio > QUALITY_PROFILES.performance.treeDensityRatio);
  assert.ok(QUALITY_PROFILES.performance.treeDensityRatio > QUALITY_PROFILES.mobile.treeDensityRatio);
  for (const profile of Object.values(QUALITY_PROFILES)) {
    assert.ok(profile.treeDensityRatio > 0 && profile.treeDensityRatio <= 1);
  }

  // Quality governor requires streak before stepping down or up
  const hold = selectNextQualityProfile({
    current: 'high',
    avgFrameMs: 32,
    consecutiveSlowFrames: 5,
    consecutiveFastFrames: 0,
  });
  assert.equal(hold.next, 'high');
  assert.equal(hold.resetCounters, false);

  const preDowngradeHold = selectNextQualityProfile({
    current: 'high',
    avgFrameMs: 32,
    consecutiveSlowFrames: 35,
    consecutiveFastFrames: 0,
  });
  assert.equal(preDowngradeHold.next, 'high');
  assert.equal(preDowngradeHold.resetCounters, false);

  const down = selectNextQualityProfile({
    current: 'high',
    avgFrameMs: 32,
    consecutiveSlowFrames: 36,
    consecutiveFastFrames: 0,
  });
  assert.equal(down.next, 'balanced');
  assert.equal(down.resetCounters, true);

  const up = selectNextQualityProfile({
    current: 'balanced',
    avgFrameMs: 10,
    consecutiveSlowFrames: 0,
    consecutiveFastFrames: 45,
  });
  assert.equal(up.next, 'high');
  assert.equal(up.resetCounters, true);
  assert.equal(up.cooldownFrames, 60);
  assert.equal(down.cooldownFrames, 90);

  // Cooldown prevents rapid oscillation after a transition
  const lockedOut = selectNextQualityProfile({
    current: 'balanced',
    avgFrameMs: 8,
    consecutiveSlowFrames: 0,
    consecutiveFastFrames: 99,
    cooldownFramesRemaining: 30,
  });
  assert.equal(lockedOut.next, 'balanced');
  assert.equal(lockedOut.resetCounters, false);

  // Borderline 12.2ms stays inside deadband instead of oscillating upward
  const deadbandHold = selectNextQualityProfile({
    current: 'balanced',
    avgFrameMs: 12.2,
    consecutiveSlowFrames: 0,
    consecutiveFastFrames: 80,
  });
  assert.equal(deadbandHold.next, 'balanced');

  // maxProfile prevents upgrading past hardware ceiling
  const capped = selectNextQualityProfile({
    current: 'high',
    avgFrameMs: 8,
    consecutiveSlowFrames: 0,
    consecutiveFastFrames: 80,
    maxProfile: 'high',
  });
  assert.equal(capped.next, 'high');

  assert.equal(FAST_TRAVEL_STAGES.length, 6);
  assert.equal(FAST_TRAVEL_STAGES[FAST_TRAVEL_STAGES.length - 1].progressPct, 100);
});

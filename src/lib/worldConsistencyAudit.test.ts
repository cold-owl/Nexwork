import test from 'node:test';
import assert from 'node:assert/strict';
import { runWorldConsistencyAudit } from './worldConsistencyAudit';
import { resolveAutomaticMiniMapLevel } from './nocturneMiniMap';
import { MASTERPLAN_DISTRICTS, getMasterplanCenterWorld } from './nocturneMasterplan';
import { NocturneWorldStreamer } from './worldStreaming';

test('unified world consistency audit passes with zero critical/high issues across all 9 districts', () => {
  const report = runWorldConsistencyAudit({ checkDeterminism: true });
  assert.equal(report.stats.districts, 9);
  assert.equal(report.stats.buildings, 9);
  assert.equal(report.countsBySeverity.critical, 0, JSON.stringify(report.issues.filter((i) => i.severity === 'critical')));
  assert.equal(report.countsBySeverity.high, 0, JSON.stringify(report.issues.filter((i) => i.severity === 'high')));
  assert.equal(report.valid, true);
  assert.equal(
    report.stats.roomPairsReachable,
    report.stats.roomPairsChecked,
    `Expected all floor room pairs to be A* reachable (${report.stats.roomPairsReachable}/${report.stats.roomPairsChecked})`,
  );
  assert.ok(report.stats.roomPairsChecked >= 140);
});

test('resolveAutomaticMiniMapLevel enforces enter/exit hysteresis to prevent boundary flickering', () => {
  const dist = MASTERPLAN_DISTRICTS.find((d) => d.id === 'central-nexus')!;
  const center = getMasterplanCenterWorld(dist);
  const halfW = dist.widthM * 0.5;

  // Outside enter threshold (halfW + 30m, default enter=20m, exit=44m)
  const inHysteresisBandX = center.x + halfW + 30;
  assert.equal(
    resolveAutomaticMiniMapLevel({
      insideBuilding: false,
      districtId: dist.id,
      playerX: inHysteresisBandX,
      playerZ: center.z,
      previousLevel: 'city',
    }),
    'city',
    'Should stay in city mode until inside enter padding',
  );
  assert.equal(
    resolveAutomaticMiniMapLevel({
      insideBuilding: false,
      districtId: dist.id,
      playerX: inHysteresisBandX,
      playerZ: center.z,
      previousLevel: 'district',
    }),
    'district',
    'Should remain in district mode inside exit hysteresis band',
  );

  // Far outside exit threshold switches cleanly back to city
  assert.equal(
    resolveAutomaticMiniMapLevel({
      insideBuilding: false,
      districtId: dist.id,
      playerX: center.x + halfW + 55,
      playerZ: center.z,
      previousLevel: 'district',
    }),
    'city',
  );

  // Inside building always yields floor
  assert.equal(
    resolveAutomaticMiniMapLevel({
      insideBuilding: true,
      districtId: dist.id,
      playerX: center.x + 500,
      playerZ: center.z + 500,
      previousLevel: 'city',
    }),
    'floor',
  );
});

test('NocturneWorldStreamer stays within cache budgets without thrashing on mobile, performance, and balanced profiles', () => {
  const profiles = ['mobile', 'performance', 'balanced', 'high', 'ultra'] as const;
  const budgetByProfile = { mobile: 128, performance: 192, balanced: 256, high: 384, ultra: 512 };

  for (const profileId of profiles) {
    const streamer = new NocturneWorldStreamer();
    let lastSnap = streamer.update({ cameraX: 0, cameraZ: 0, profileId, tick: 0 });
    for (let tick = 1; tick <= 60; tick++) {
      lastSnap = streamer.update({
        cameraX: Math.cos(tick * 0.1) * 900,
        cameraZ: Math.sin(tick * 0.1) * 900,
        velocityX: -Math.sin(tick * 0.1) * 40,
        velocityZ: Math.cos(tick * 0.1) * 40,
        profileId,
        tick,
      });
    }
    assert.ok(
      lastSnap.estimatedResidentMb <= budgetByProfile[profileId],
      `${profileId} residentMb (${lastSnap.estimatedResidentMb}) exceeded budget (${budgetByProfile[profileId]})`,
    );
  }
});

import assert from 'node:assert/strict';
import test from 'node:test';
import { NOCTURNE_ENDPOINT_ROOMS } from './nocturneEndpointRegistry';
import { getMegabuildingSpec } from './nocturneBuildingSpecs';
import {
  buildCinematicRoomEntryToHudPath,
  buildPresetTransitionPath,
  buildRoomCameraPresets,
  resolveTransitionDuration,
  ROOM_CAMERA_PRESET_ORDER,
  sampleFovCurve,
} from './nocturneCameraPresets';

test('Every one of the 79 rooms exposes all 6 finite presets safely inside walls', () => {
  assert.equal(NOCTURNE_ENDPOINT_ROOMS.length, 79);
  for (const room of NOCTURNE_ENDPOINT_ROOMS) {
    const spec = getMegabuildingSpec(room.districtId);
    const comp = spec.compositions.find((c) => c.roomId === room.roomId)!;
    assert.ok(comp, `Missing composition for ${room.roomId}`);
    const presets = buildRoomCameraPresets(comp);

    for (const presetId of ROOM_CAMERA_PRESET_ORDER) {
      const p = presets[presetId];
      assert.ok(p, `Missing preset ${presetId} for ${room.roomId}`);
      assert.ok(Number.isFinite(p.camLocal.x) && Number.isFinite(p.camLocal.y) && Number.isFinite(p.camLocal.z));
      assert.ok(Number.isFinite(p.lookLocal.x) && Number.isFinite(p.lookLocal.y) && Number.isFinite(p.lookLocal.z));
      assert.ok(p.fov >= 40 && p.fov <= 78, `FOV out of range in ${room.roomId}:${presetId}`);

      // Stay strictly inside room envelope
      assert.ok(p.camLocal.x >= comp.dimensions.minX - 0.01 && p.camLocal.x <= comp.dimensions.maxX + 0.01);
      assert.ok(p.camLocal.z >= comp.dimensions.minZ - 0.01 && p.camLocal.z <= comp.dimensions.maxZ + 0.01);
      assert.ok(p.camLocal.y >= comp.dimensions.floorY + 1.2 && p.camLocal.y <= comp.dimensions.floorY + comp.dimensions.heightM);
    }

    // HUD preset must never stop dangerously close to the screen
    const hudDist = Math.abs(presets.hud.camLocal.z - comp.hudMount.localCenter.z);
    assert.ok(hudDist >= 3.1, `HUD camera too close (${hudDist.toFixed(2)}m) in ${room.roomId}`);
  }
});

test('pd-discovery-gallery HUD preset preserves exact Phase 1 live CSS3D portal coordinates', () => {
  const spec = getMegabuildingSpec('project-district');
  const comp = spec.compositions.find((c) => c.roomId === 'pd-discovery-gallery')!;
  const presets = buildRoomCameraPresets(comp);

  assert.equal(presets.hud.camLocal.x, -25.6);
  assert.equal(presets.hud.camLocal.y, 1.64);
  assert.equal(presets.hud.camLocal.z, -34.75);
  assert.equal(presets.hud.fov, 58);
});

test('buildCinematicRoomEntryToHudPath passes through building doorway from exterior and frames HUD', () => {
  const path = buildCinematicRoomEntryToHudPath(
    'archive',
    'ar-repo-stacks',
    { x: 600, y: 120, z: 600 },
    { x: 0, y: 0, z: 0 },
    48,
    { reducedMotion: false },
  );
  assert.ok(path);
  assert.ok(path.positions.length >= 6);
  assert.equal(path.fovStops.length, path.positions.length);
  assert.equal(path.targetPresetId, 'hud');
  assert.ok(path.durationSec > 1.5);
  assert.ok(path.doorOpenAtProgress > 0 && path.doorOpenAtProgress < 0.5);

  const last = path.positions[path.positions.length - 1];
  assert.equal(last.x, path.arrivalPose.position.x);
  assert.equal(last.y, path.arrivalPose.position.y);
  assert.equal(last.z, path.arrivalPose.position.z);
});

test('Reduced motion collapses transition durations cleanly to zero and FOV interpolates smoothly', () => {
  assert.equal(resolveTransitionDuration(2.4, true), 0);
  assert.equal(resolveTransitionDuration(2.4, false), 2.4);

  const tr = buildPresetTransitionPath(
    { position: { x: 0, y: 2, z: 0 }, target: { x: 0, y: 2, z: -5 }, fov: 60 },
    { position: { x: 2, y: 2, z: 4 }, target: { x: 0, y: 2, z: -5 }, fov: 54 },
    {
      presetId: 'workstation',
      roomId: 'ar-repo-stacks',
      districtId: 'archive',
      floorY: 0,
      reducedMotion: true,
    },
  );
  assert.equal(tr.durationSec, 0);

  assert.equal(sampleFovCurve([48, 60, 54], 0), 48);
  assert.equal(sampleFovCurve([48, 60, 54], 0.5), 60);
  assert.equal(sampleFovCurve([48, 60, 54], 1), 54);
});

test('buildCinematicRoomEntryToHudPath stops crisply at entry framing without duplicate trailing waypoints', () => {
  const path = buildCinematicRoomEntryToHudPath(
    'archive',
    'ar-repo-stacks',
    { x: 600, y: 120, z: 600 },
    { x: 0, y: 0, z: 0 },
    48,
    { reducedMotion: false, targetPresetId: 'entry' },
  );
  assert.ok(path);
  assert.equal(path.targetPresetId, 'entry');
  assert.equal(path.arrivalPose.presetId, 'entry');
  assert.equal(path.fovStops.length, path.positions.length);

  const prev = path.positions[path.positions.length - 2];
  const last = path.positions[path.positions.length - 1];
  const trailingDist = Math.hypot(last.x - prev.x, last.y - prev.y, last.z - prev.z);
  assert.ok(trailingDist > 0.1, `Expected distinct final waypoint, got distance ${trailingDist}`);
});


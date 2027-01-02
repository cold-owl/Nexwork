import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import {
  clampCrowdDensity,
  clampDrawDistance,
  computeNeonSpillAttenuation,
  createContextLossSnapshot,
  resolveWorldFormMix,
  shouldFallbackPermanentlyOnRestoreFailure,
} from './worldEnvironment.ts';
import {
  createDashDiagnosticsState,
  createDiagAttrWriter,
  inspectObjectRigMeshes,
  isFallbackRigInspectionValid,
  isFullRigInspectionValid,
} from './worldCharacterRig.ts';
import {
  evaluateProjectedLabelBounds,
  isColliderSolidForCamera,
  resetProjectedRect,
  resolveBuildingExitCameraMode,
  syncDoorLookupMap,
} from './worldBuildingExit.ts';
import { pushCameraHistoryEntry } from './worldCamera.ts';
import { createPrtStepContextBuilder } from './worldTransitStepContext.ts';
import type { DynamicEntity } from '../../../lib/dynamicCollision.ts';
import type { PrtPodStepContext } from '../../../lib/nocturneTransit.ts';

describe('worldEnvironment helpers', () => {
  it('smoothly attenuates neon spill lights by distance with zero allocation', () => {
    const anchor = [0, 0, 0, 100] as const;
    assert.equal(computeNeonSpillAttenuation(anchor, 0, 0, 0, 0), 0);
    assert.equal(computeNeonSpillAttenuation(anchor, 28, 50, 0, 0), 28);
    assert.equal(computeNeonSpillAttenuation(anchor, 28, 250, 0, 0), 0);
    const mid = computeNeonSpillAttenuation(anchor, 28, 165, 0, 0);
    assert.ok(mid > 0 && mid < 28, `expected midpoint attenuation, got ${mid}`);
  });

  it('clamps draw distance and crowd density to ceiling tier', () => {
    assert.equal(clampDrawDistance('far', 'medium'), 'medium');
    assert.equal(clampDrawDistance('near', 'far'), 'near');
    assert.equal(clampCrowdDensity('high', 'low'), 'low');
    assert.equal(clampCrowdDensity('off', 'high'), 'off');
  });

  it('computes deterministic character/vehicle transition mix factors', () => {
    assert.deepEqual(
      resolveWorldFormMix({ targetForm: 'character', transitionDirection: null, progress: 0 }),
      { vehicleMix: 0, characterMix: 1 },
    );
    assert.deepEqual(
      resolveWorldFormMix({ targetForm: 'vehicle', transitionDirection: 'to-vehicle', progress: 0.25 }),
      { vehicleMix: 0.25, characterMix: 0.75 },
    );
    assert.deepEqual(
      resolveWorldFormMix({ targetForm: 'character', transitionDirection: 'to-character', progress: 0.25 }),
      { vehicleMix: 0.75, characterMix: 0.25 },
    );
    assert.deepEqual(
      resolveWorldFormMix({ targetForm: 'vehicle', transitionDirection: null, progress: 5 }),
      { vehicleMix: 1, characterMix: 0 },
    );
  });

  it('builds context-loss snapshots and enforces permanent fallback threshold', () => {
    const snap = createContextLossSnapshot({
      profile: 'balanced',
      width: 1280,
      height: 720,
      pixelRatio: 1.5,
      metrics: { geometries: 42, textures: 18, programs: 9 },
    });
    assert.deepEqual(snap, {
      profile: 'balanced',
      width: 1280,
      height: 720,
      pixelRatio: 1.5,
      geometries: 42,
      textures: 18,
      programs: 9,
    });
    assert.equal(shouldFallbackPermanentlyOnRestoreFailure(2), false);
    assert.equal(shouldFallbackPermanentlyOnRestoreFailure(3), true);
  });
});

describe('worldCharacterRig helpers', () => {
  it('inspects mesh visibility, geometry buffers, and missing vertex colors', () => {
    const root = new THREE.Group();
    const validGeo = new THREE.BoxGeometry(1, 1, 1);
    const validMat = new THREE.MeshBasicMaterial({ color: 0xffffff });
    const mesh = new THREE.Mesh(validGeo, validMat);
    root.add(mesh);

    const okStats = inspectObjectRigMeshes(root);
    assert.equal(isFullRigInspectionValid(okStats), true);
    assert.equal(isFallbackRigInspectionValid(okStats), true);

    // Hidden mesh fails full rig visibility check while passing fallback geometry check
    mesh.visible = false;
    const hiddenStats = inspectObjectRigMeshes(root);
    assert.equal(isFullRigInspectionValid(hiddenStats), false);
    assert.equal(isFallbackRigInspectionValid(hiddenStats), true);

    // Material requesting vertexColors without a color attribute fails both checks
    mesh.visible = true;
    validMat.vertexColors = true;
    const badColorStats = inspectObjectRigMeshes(root);
    assert.equal(badColorStats.missingVertexColorCount, 1);
    assert.equal(isFullRigInspectionValid(badColorStats), false);
    assert.equal(isFallbackRigInspectionValid(badColorStats), false);

    validGeo.dispose();
    validMat.dispose();
  });

  it('deduplicates redundant diagnostic attribute writes and initializes dash diagnostics', () => {
    const writes: Array<[string, string]> = [];
    const writer = createDiagAttrWriter({
      setAttribute: (name, value) => writes.push([name, value]),
    });
    writer.set('data-player-form', 'character');
    writer.set('data-player-form', 'character');
    writer.set('data-player-form', 'vehicle');
    assert.deepEqual(writes, [
      ['data-player-form', 'character'],
      ['data-player-form', 'vehicle'],
    ]);
    writer.clear();
    writer.set('data-player-form', 'vehicle');
    assert.equal(writes.length, 3);

    const dash = createDashDiagnosticsState();
    assert.deepEqual(dash, {
      activationCount: 0,
      rejectionCount: 0,
      lastActivatedAtMs: null,
      lastRejectionReason: null,
    });
  });
});

describe('worldBuildingExit & worldCamera helpers', () => {
  it('syncs door lookup map only when source array or length changes', () => {
    const map = new Map<string, { id: string }>();
    const doors = [{ id: 'd1' }, { id: 'd2' }];
    const ref1 = syncDoorLookupMap(null, doors, map);
    assert.equal(ref1, doors);
    assert.equal(map.size, 2);

    // Swap an entry keeping map.size === doors.length to prove same ref+length skips rebuild
    map.delete('d1');
    map.set('sentinel', { id: 'sentinel' });
    syncDoorLookupMap(ref1, doors, map);
    assert.equal(map.has('sentinel'), true);

    // Length changed -> rebuilds cleanly
    doors.push({ id: 'd3' });
    syncDoorLookupMap(ref1, doors, map);
    assert.equal(map.has('sentinel'), false);
    assert.equal(map.size, 3);
  });

  it('excludes curb/railing/water from camera occlusion and resolves exit camera mode', () => {
    assert.equal(isColliderSolidForCamera({ category: 'curb' }, () => true), false);
    assert.equal(isColliderSolidForCamera({ category: 'railing' }, () => true), false);
    assert.equal(isColliderSolidForCamera({ category: 'water' }, () => true), false);
    assert.equal(isColliderSolidForCamera({ category: 'wall' }, () => true), true);
    assert.equal(isColliderSolidForCamera({ category: 'wall' }, () => false), false);
    assert.equal(resolveBuildingExitCameraMode('first-person'), 'first-person');
    assert.equal(resolveBuildingExitCameraMode('orbit'), 'third-person');
  });

  it('resets ProjectedRect in place and evaluates label screen bounds accurately', () => {
    const rect = resetProjectedRect({
      left: 10,
      top: 10,
      right: 50,
      bottom: 50,
      width: 40,
      height: 40,
      centerX: 30,
      centerY: 30,
      visibleCornerCount: 4,
      offscreen: false,
      behindCamera: false,
      clamped: true,
      valid: true,
    });
    assert.equal(rect.valid, false);
    assert.equal(rect.offscreen, true);
    assert.equal(rect.width, 0);

    assert.equal(
      evaluateProjectedLabelBounds({
        ndcZ: 0.2,
        screenX: 600,
        screenY: 300,
        minX: 44,
        maxX: 1200,
        minY: 84,
        maxY: 640,
        excludeTopLeftPlate: { maxX: 470, maxY: 176 },
      }).visible,
      true,
    );
    // Blocked by top-left title plate
    assert.equal(
      evaluateProjectedLabelBounds({
        ndcZ: 0.2,
        screenX: 200,
        screenY: 120,
        minX: 44,
        maxX: 1200,
        minY: 84,
        maxY: 640,
        excludeTopLeftPlate: { maxX: 470, maxY: 176 },
      }).visible,
      false,
    );
    // Behind camera
    assert.equal(
      evaluateProjectedLabelBounds({
        ndcZ: 1.5,
        screenX: 600,
        screenY: 300,
        minX: 44,
        maxX: 1200,
        minY: 84,
        maxY: 640,
      }).visible,
      false,
    );
  });

  it('bounds camera history stack cleanly', () => {
    const stack: Parameters<typeof pushCameraHistoryEntry>[0] = [];
    for (let i = 0; i < 10; i++) {
      pushCameraHistoryEntry(stack, {
        position: { x: i, y: 0, z: 0 },
        target: { x: 0, y: 0, z: 0 },
        fov: 60,
        roomId: null,
        districtId: 'central-nexus',
        floorY: 0,
        preset: 'free',
      });
    }
    assert.equal(stack.length, 8);
    assert.equal(stack[0]?.position.x, 2);
  });
});

describe('worldTransitStepContext pooling', () => {
  it('pools remote obstacle slots, filters interior remotes, and switches local player form', () => {
    const builder = createPrtStepContextBuilder({
      world: {} as PrtPodStepContext['world'],
      scratch: {} as PrtPodStepContext['scratch'],
      playerRadiusM: 0.45,
      playerHeightM: 1.8,
      hoverVehicleHalfWidthM: 1.0,
      hoverVehicleHalfLengthM: 2.2,
      hoverVehicleHeightM: 1.3,
    });

    let remoteCalls = 0;
    const sampleRemotes: DynamicEntity[] = [
      {
        id: 'remote-ped-1',
        kind: 'player-ped',
        source: 'remote',
        x: 10,
        y: 0,
        z: 12,
        vx: 0,
        vy: 0,
        vz: 0,
        yaw: 0,
        radiusM: 0.45,
        halfWidthM: 0.45,
        halfLengthM: 0.45,
        heightM: 1.8,
        massKg: 75,
        roomScope: 'exterior',
        districtId: 'central-nexus',
      },
      {
        id: 'remote-interior',
        kind: 'player-ped',
        source: 'remote',
        x: 1,
        y: 0,
        z: 2,
        vx: 0,
        vy: 0,
        vz: 0,
        yaw: 0,
        radiusM: 0.45,
        halfWidthM: 0.45,
        halfLengthM: 0.45,
        heightM: 1.8,
        massKg: 75,
        roomScope: 'room-lobby',
        districtId: 'central-nexus',
      },
      {
        id: 'remote-veh-1',
        kind: 'player-vehicle',
        source: 'remote',
        x: 20,
        y: 0.5,
        z: 24,
        vx: 0,
        vy: 0,
        vz: 0,
        yaw: 0,
        radiusM: 2.4,
        halfWidthM: 1.0,
        halfLengthM: 2.2,
        heightM: 1.3,
        massKg: 900,
        roomScope: 'exterior',
        districtId: 'central-nexus',
      },
    ];

    const collect = (_x: number, _z: number, _r: number, _out: DynamicEntity[]) => {
      remoteCalls += 1;
      return sampleRemotes;
    };

    const ctx1 = builder.build({
      playerX: 3,
      playerY: 0,
      playerZ: 4,
      localIsExterior: true,
      localIsVehicle: false,
      reuseRemotes: false,
      collectRemoteEntities: collect,
    });
    assert.equal(remoteCalls, 1);
    const peds1 = ctx1.pedestrians ?? [];
    const vehs1 = ctx1.vehicles ?? [];
    assert.equal(peds1.length, 2); // local + 1 exterior remote ped
    assert.equal(vehs1.length, 1); // 1 exterior remote vehicle
    const remotePedRef = peds1[1];
    const remoteVehRef = vehs1[0];

    // Reusing remotes skips collectRemoteEntities and respects local vehicle switch
    const ctx2 = builder.build({
      playerX: 5,
      playerY: 0.5,
      playerZ: 6,
      localIsExterior: true,
      localIsVehicle: true,
      reuseRemotes: true,
      collectRemoteEntities: collect,
    });
    assert.equal(ctx2, ctx1); // same scratch context object
    assert.equal(remoteCalls, 1);
    const peds2 = ctx2.pedestrians ?? [];
    const vehs2 = ctx2.vehicles ?? [];
    assert.equal(peds2.length, 1); // remote ped only
    assert.equal(vehs2.length, 2); // local vehicle + remote vehicle
    assert.equal(peds2[0], remotePedRef);
    assert.equal(vehs2[1], remoteVehRef);

    // Refreshing remotes mutates existing pooled slot objects in place
    sampleRemotes[0] = { ...sampleRemotes[0], x: 99 };
    const ctx3 = builder.build({
      playerX: 5,
      playerY: 0.5,
      playerZ: 6,
      localIsExterior: false,
      localIsVehicle: true,
      reuseRemotes: false,
      collectRemoteEntities: collect,
    });
    assert.equal(remoteCalls, 2);
    const peds3 = ctx3.pedestrians ?? [];
    const vehs3 = ctx3.vehicles ?? [];
    assert.equal(peds3.length, 1); // interior local omitted
    assert.equal(vehs3.length, 1);
    assert.equal(peds3[0], remotePedRef);
    assert.equal(peds3[0].x, 99);
  });
});

import assert from 'node:assert/strict';
import test from 'node:test';

import {
  DEFAULT_AVATAR_APPEARANCE,
  DEFAULT_VEHICLE_APPEARANCE,
  AVATAR_PRESETS,
  VEHICLE_PRESETS,
  buildAvatarAppearanceKey,
  buildVehicleAppearanceKey,
  sanitizeAvatarAppearance,
  sanitizeVehicleAppearance,
} from './nocturneCustomization.ts';
import {
  AVATAR_COAT_PALETTE,
  DEFAULT_PERSONALIZATION_PREFS,
  parsePersonalizationPrefs,
  sanitizePersonalizationPrefs,
  sanitizePersonalizationPrefsPatch,
} from './nocturnePersonalization.ts';
import fs from 'node:fs';
import path from 'node:path';
import {
  PRT_POD_HALF_LENGTH_M,
  PRT_POD_HALF_WIDTH_M,
  PRT_POD_HEIGHT_M,
  PRT_POD_MASS_KG,
  MAX_DYNAMIC_PUSH_PER_STEP_M,
  MAX_PEDESTRIAN_KNOCKBACK_MPS,
  createDynamicCollisionStats,
  createPlayerPedEntity,
  createPlayerVehicleEntity,
  canEntitiesPhysicallyInteract,
  solveDynamicCollisions,
} from './dynamicCollision.ts';
import {
  POD_CRUISE_MPS,
  PRT_POD_DIMENSIONS,
  PRT_POD_ROUTES,
  applyPrtPodCollisionImpact,
  createInitialPrtPods,
  getPrtPodDiagnostics,
  getPrtPodDynamicEntities,
  stepPrtPods,
} from './nocturneTransit.ts';
import {
  formatCompactPositionUpdate,
  isEquivalentMovePose,
  parseAndValidateClientMessage,
  validateMovementPlausibility,
} from './nocturneRealtime.ts';
import { syncRemoteParticipants, createRemoteAvatarRegistry, applyRemoteAvatarPosition } from './remoteAvatars.ts';

test('dynamic collision: player-player capsules separate smoothly without exploding', () => {
  const stats = createDynamicCollisionStats();
  const a = createPlayerPedEntity({
    id: 'p1', source: 'local', x: 0, y: 0, z: 0, vx: 4.5, vz: 0, yaw: Math.PI / 2,
    roomScope: 'exterior', districtId: 'central-nexus', kinematic: false,
  });
  const b = createPlayerPedEntity({
    id: 'p2', source: 'remote', x: 0.35, y: 0, z: 0, vx: -2.0, vz: 0, yaw: -Math.PI / 2,
    roomScope: 'exterior', districtId: 'central-nexus', kinematic: false,
  });

  const res = solveDynamicCollisions([a, b], 'p1', stats, 2);
  assert.equal(res.events.length, 1);
  assert.equal(res.events[0]!.type, 'player-player');
  assert.ok(Math.hypot(a.x - b.x, a.z - b.z) >= 0.58);
  assert.ok(Math.abs(res.localDeltaX) <= MAX_DYNAMIC_PUSH_PER_STEP_M);
  assert.ok(Number.isFinite(a.vx) && Number.isFinite(b.vx));
  assert.equal(stats.playerPlayerCount, 1);
});

test('dynamic collision: respects room, district scope, vertical separation, and stale flags', () => {
  const base = createPlayerPedEntity({
    id: 'a', source: 'local', x: 0, y: 0, z: 0, yaw: 0,
    roomScope: 'exterior', districtId: 'central-nexus', kinematic: false,
  });
  const otherRoom = createPlayerPedEntity({
    id: 'b', source: 'remote', x: 0, y: 0, z: 0, yaw: 0,
    roomScope: 'room:central-nexus:lobby', districtId: 'central-nexus', kinematic: true,
  });
  const upperDeck = createPlayerPedEntity({
    id: 'c', source: 'remote', x: 0, y: 6.5, z: 0, yaw: 0,
    roomScope: 'exterior', districtId: 'central-nexus', kinematic: true,
  });
  const stalePeer = createPlayerPedEntity({
    id: 'd', source: 'remote', x: 0, y: 0, z: 0, yaw: 0,
    roomScope: 'exterior', districtId: 'central-nexus', kinematic: true,
  });
  stalePeer.stale = true;

  assert.equal(canEntitiesPhysicallyInteract(base, otherRoom), false);
  assert.equal(canEntitiesPhysicallyInteract(base, upperDeck), false);
  assert.equal(canEntitiesPhysicallyInteract(base, stalePeer), false);

  const res = solveDynamicCollisions([base, otherRoom, upperDeck, stalePeer], 'a');
  assert.equal(res.events.length, 0);
});

test('dynamic collision: swept high-speed vehicle-vehicle head-on collision prevents tunneling', () => {
  const stats = createDynamicCollisionStats();
  // Both vehicles start far apart at prevX/prevZ and cross over each other in a single boosted frame.
  const v1 = createPlayerVehicleEntity({
    id: 'v1', source: 'local', x: 1.5, y: 0, z: 0, prevX: -1.5, prevZ: 0,
    vx: 38, vz: 0, yaw: Math.PI / 2, roomScope: 'exterior', districtId: 'central-nexus', kinematic: false,
  });
  const v2 = createPlayerVehicleEntity({
    id: 'v2', source: 'remote', x: -1.5, y: 0, z: 0, prevX: 1.5, prevZ: 0,
    vx: -38, vz: 0, yaw: -Math.PI / 2, roomScope: 'exterior', districtId: 'central-nexus', kinematic: true,
  });

  const res = solveDynamicCollisions([v1, v2], 'v1', stats, 2);
  assert.ok(res.events.length >= 1, 'swept test must catch boosted crossing vehicles');
  assert.equal(res.events[0]!.type, 'vehicle-vehicle');
  assert.ok(res.vehicleBrakingFactor < 1.0);
  assert.ok(res.localVx < 38, 'head-on impact must deflect forward velocity');
  assert.equal(stats.vehicleVehicleCount, 1);
});

test('dynamic collision: vehicle-pedestrian produces bounded recoverable knockback and vehicle braking', () => {
  const veh = createPlayerVehicleEntity({
    id: 'v-npc', source: 'remote', x: 0, y: 0, z: 0, vx: 0, vz: 22, yaw: 0,
    roomScope: 'exterior', districtId: 'central-nexus', kinematic: false,
  });
  const ped = createPlayerPedEntity({
    id: 'p-local', source: 'local', x: 0.1, y: 0, z: 1.65, vx: 0, vz: 0, yaw: 0,
    roomScope: 'exterior', districtId: 'central-nexus', kinematic: false,
  });

  const res = solveDynamicCollisions([veh, ped], 'p-local');
  assert.equal(res.events.length, 1);
  assert.equal(res.events[0]!.type, 'vehicle-pedestrian');
  const kbMag = Math.hypot(res.pedestrianKnockbackVx, res.pedestrianKnockbackVz);
  assert.ok(kbMag > 1.0, 'pedestrian should receive gentle knockback');
  assert.ok(kbMag <= MAX_PEDESTRIAN_KNOCKBACK_MPS + 1e-3, 'knockback must stay safely capped');
  assert.ok(Math.hypot(veh.vx, veh.vz) < 22, 'vehicle must apply safety braking after pedestrian contact');
});

test('dynamic collision: handles crowded multi-player groups without NaN or runaway displacement', () => {
  const group = Array.from({ length: 12 }, (_, i) =>
    createPlayerPedEntity({
      id: `crowd-${i}`,
      source: i === 0 ? 'local' : 'remote',
      x: Math.cos((i / 12) * Math.PI * 2) * 0.25,
      y: 0,
      z: Math.sin((i / 12) * Math.PI * 2) * 0.25,
      vx: Math.cos(i) * 3,
      vz: Math.sin(i) * 3,
      yaw: i,
      roomScope: 'exterior',
      districtId: 'central-nexus',
      kinematic: false,
    }),
  );
  const res = solveDynamicCollisions(group, 'crowd-0', undefined, 3);
  assert.ok(res.events.length > 0);
  for (const e of group) {
    assert.ok(Number.isFinite(e.x) && Number.isFinite(e.z));
    assert.ok(Number.isFinite(e.vx) && Number.isFinite(e.vz));
  }
});

test('npc traffic removal: extra road-car modules and runtime integration are completely removed', () => {
  const root = process.cwd();
  assert.equal(fs.existsSync(path.resolve(root, 'src/lib/nocturneTraffic.ts')), false);
  assert.equal(fs.existsSync(path.resolve(root, 'src/components/world/npcTrafficLayer.ts')), false);
  const canvasSrc = fs.readFileSync(
    path.resolve(root, 'src/components/world/SpatialWorldCanvas.tsx'),
    'utf8',
  );
  assert.equal(canvasSrc.includes('npcTraffic'), false);
  assert.equal(canvasSrc.includes('createNpcTrafficLayer'), false);
  assert.equal(canvasSrc.includes('npc-veh-'), false);
});

test('prt pods: authoritative footprint, odd-pod heading, obstacle braking, vertical isolation, and collision recovery', () => {
  // Authoritative rendered dimensions: 1.98m W x 4.30m L x 2.08m H, mass 1150 kg
  assert.equal(PRT_POD_HALF_WIDTH_M, 0.99);
  assert.equal(PRT_POD_HALF_LENGTH_M, 2.15);
  assert.equal(PRT_POD_HEIGHT_M, 2.08);
  assert.equal(PRT_POD_MASS_KG, 1150);
  assert.equal(PRT_POD_DIMENSIONS.widthM, 1.98);
  assert.equal(PRT_POD_DIMENSIONS.lengthM, 4.3);
  assert.equal(PRT_POD_DIMENSIONS.heightM, 2.08);

  const pods = createInitialPrtPods();
  assert.equal(pods.length, PRT_POD_ROUTES.length);
  const oddPod = pods.find((p) => p.direction === -1);
  assert.ok(oddPod, 'expected at least one reverse-direction initial pod');
  assert.ok(oddPod.speedMps > 0, 'reverse-direction pod should start moving along its route');

  // Verify moving pod yields and brakes for a pedestrian directly ahead on the same elevation.
  const testPod = oddPod;
  testPod.dwellTimerSec = 0;
  testPod.speedMps = POD_CRUISE_MPS * 0.7;
  const fx = Math.sin(testPod.yaw);
  const fz = Math.cos(testPod.yaw);
  const startSpeed = testPod.speedMps;

  // Vertical separation: a pedestrian on the skybridge (Y = 6.2) must NOT stop a street pod.
  stepPrtPods(pods, 1 / 60, {
    pedestrians: [{
      id: 'skybridge-ped',
      x: testPod.x + fx * 5.0,
      y: testPod.y + 6.2,
      z: testPod.z + fz * 5.0,
      radiusM: 0.35,
      heightM: 1.75,
      roomScope: 'exterior',
    }],
  });
  assert.notEqual(testPod.blockedByKind, 'pedestrian', 'elevated pedestrian must not block ground pod');

  // Ground-level pedestrian directly ahead triggers braking and yields.
  for (let i = 0; i < 45; i++) {
    stepPrtPods(pods, 1 / 60, {
      pedestrians: [{
        id: 'blocker-ped',
        x: testPod.x + fx * 4.2,
        y: testPod.y,
        z: testPod.z + fz * 4.2,
        radiusM: 0.35,
        heightM: 1.75,
        roomScope: 'exterior',
      }],
    });
  }
  assert.equal(testPod.braking, true, 'pod must brake for pedestrian directly ahead');
  assert.ok(testPod.speedMps < startSpeed, 'pod speed must decrease while braking for pedestrian');
  assert.equal(testPod.blockedByKind, 'pedestrian');

  // Dynamic entities & impact recovery preserve route integrity.
  const dynEnts = getPrtPodDynamicEntities(pods, testPod.x, testPod.z, 12);
  assert.ok(dynEnts.some((e) => e.id === testPod.id));
  const beforeCollisions = testPod.collisionCount ?? 0;
  assert.equal(applyPrtPodCollisionImpact(pods, testPod.id, 0.4, 0.12), true);
  assert.equal(testPod.collisionCount, beforeCollisions + 1);
  assert.ok(Number.isFinite(testPod.x) && Number.isFinite(testPod.z));
  const diag = getPrtPodDiagnostics(pods);
  assert.equal(diag.activeCount, pods.length);
  assert.ok(diag.collisionCount >= 1);
});

test('customization: strict sanitization, presets, legacy coat compatibility, and persistence patch', () => {
  // Invalid / injected values safely fall back to allowlisted defaults.
  const dirtyAvatar = sanitizeAvatarAppearance({
    presetId: 'evil<script>' as never,
    skinToneHex: 0x123456,
    hairStyle: 'laser-mohawk' as never,
    coatColorHex: 999999999,
    accessory: 'jetpack' as never,
  }, AVATAR_COAT_PALETTE[1]);
  assert.equal(dirtyAvatar.presetId, DEFAULT_AVATAR_APPEARANCE.presetId);
  assert.equal(dirtyAvatar.skinToneHex, DEFAULT_AVATAR_APPEARANCE.skinToneHex);
  assert.equal(dirtyAvatar.coatColorHex, AVATAR_COAT_PALETTE[1]);
  assert.equal(dirtyAvatar.accessory, DEFAULT_AVATAR_APPEARANCE.accessory);

  const dirtyVehicle = sanitizeVehicleAppearance({
    presetId: 'invalid' as never,
    bodyColorHex: 0xdeadbe,
    propulsionStyle: 'warp' as never,
    decalStyle: 'flames' as never,
  });
  assert.equal(dirtyVehicle.presetId, DEFAULT_VEHICLE_APPEARANCE.presetId);
  assert.equal(dirtyVehicle.bodyColorHex, DEFAULT_VEHICLE_APPEARANCE.bodyColorHex);
  assert.equal(dirtyVehicle.propulsionStyle, DEFAULT_VEHICLE_APPEARANCE.propulsionStyle);
  assert.equal(dirtyVehicle.decalStyle, DEFAULT_VEHICLE_APPEARANCE.decalStyle);

  // All curated presets pass sanitization losslessly.
  for (const preset of AVATAR_PRESETS) {
    assert.deepEqual(sanitizeAvatarAppearance(preset.appearance), preset.appearance);
    assert.ok(buildAvatarAppearanceKey(preset.appearance).length > 10);
  }
  for (const preset of VEHICLE_PRESETS) {
    assert.deepEqual(sanitizeVehicleAppearance(preset.appearance), preset.appearance);
    assert.ok(buildVehicleAppearanceKey(preset.appearance).length > 10);
  }

  // Personalization persistence round-trip preserves legacy avatarColorHex sync.
  const chosenAvatar = AVATAR_PRESETS[2]!.appearance;
  const chosenVehicle = VEHICLE_PRESETS[3]!.appearance;
  const patch = sanitizePersonalizationPrefsPatch({
    avatarAppearance: chosenAvatar,
    vehicleAppearance: chosenVehicle,
  });
  assert.deepEqual(patch.avatarAppearance, chosenAvatar);
  assert.deepEqual(patch.vehicleAppearance, chosenVehicle);
  const parsed = parsePersonalizationPrefs(JSON.stringify({ ...DEFAULT_PERSONALIZATION_PREFS, ...patch }));
  assert.deepEqual(parsed.avatarAppearance, chosenAvatar);
  assert.deepEqual(parsed.vehicleAppearance, chosenVehicle);
  assert.equal(
    sanitizePersonalizationPrefs({ avatarColorHex: AVATAR_COAT_PALETTE[4] }).avatarAppearance.coatColorHex,
    AVATAR_COAT_PALETTE[4],
  );
});

test('realtime protocol: validates form, velocity, customization sync, and impossible movement rejection', () => {
  const moveMsg = parseAndValidateClientMessage(JSON.stringify({
    type: 'presence:move',
    x: 12.5,
    y: 0.4,
    z: -48.2,
    yaw: 1.57,
    districtId: 'central-nexus',
    roomId: 'cn-exterior',
    form: 'vehicle',
    vx: 24.5,
    vy: 0,
    vz: -8.2,
    vehicleSpeedMps: 25.8,
  }));
  assert.equal(moveMsg.ok, true);
  if (moveMsg.ok && moveMsg.message.type === 'presence:move') {
    assert.equal(moveMsg.message.form, 'vehicle');
    assert.equal(moveMsg.message.vx, 24.5);
    assert.equal(moveMsg.message.vehicleSpeedMps, 25.8);
  }

  // Equivalent pose detects form transitions even at identical coordinates.
  assert.equal(
    isEquivalentMovePose(
      { x: 0, y: 0, z: 0, yaw: 0, districtId: 'central-nexus', roomId: 'r1', form: 'character' },
      { x: 0, y: 0, z: 0, yaw: 0, districtId: 'central-nexus', roomId: 'r1', form: 'vehicle' },
    ),
    false,
  );

  // Compact position update preserves form & velocity.
  const compact = formatCompactPositionUpdate({
    userId: 'u1',
    username: 'alex',
    displayName: 'Alex Vance',
    avatarColorHex: AVATAR_COAT_PALETTE[0]!,
    availability: 'available',
    visibility: 'everyone',
    statusMessage: '',
    districtId: 'central-nexus',
    roomId: 'cn-exterior',
    roomScope: 'public:central-nexus',
    x: 10.123,
    y: 0.25,
    z: 20.456,
    yaw: 0.5,
    form: 'vehicle',
    vx: 15.2,
    vy: 0,
    vz: -4.1,
    vehicleSpeedMps: 15.7,
    updatedAt: 1000,
  });
  assert.equal(compact.form, 'vehicle');
  assert.equal(compact.vx, 15.2);
  assert.equal(compact.vehicleSpeedMps, 15.7);

  // Server movement plausibility validator allows normal driving and room teleports, rejects sustained hacking jumps.
  const now = 10_000;
  assert.equal(
    validateMovementPlausibility(
      { x: 0, y: 0, z: 0, districtId: 'central-nexus', roomId: 'cn-exterior', form: 'vehicle', updatedAt: now - 1000 },
      { x: 35, y: 0, z: 0, districtId: 'central-nexus', roomId: 'cn-exterior', form: 'vehicle' },
      now,
    ).allowed,
    true,
  );
  assert.equal(
    validateMovementPlausibility(
      { x: 0, y: 0, z: 0, districtId: 'central-nexus', roomId: 'cn-exterior', form: 'character', updatedAt: now - 500 },
      { x: 180, y: 0, z: 0, districtId: 'central-nexus', roomId: 'cn-exterior', form: 'character' },
      now,
    ).allowed,
    false,
  );
  assert.equal(
    validateMovementPlausibility(
      { x: 0, y: 0, z: 0, districtId: 'central-nexus', roomId: 'cn-exterior', form: 'character', updatedAt: now - 100 },
      { x: 600, y: 0, z: 0, districtId: 'project-district', roomId: 'pd-atrium', form: 'character' },
      now,
    ).allowed,
    true,
    'discrete district/room travel must be permitted',
  );

  // Remote avatar registry tracks remote vehicle form, velocity & custom appearances.
  const reg = createRemoteAvatarRegistry();
  syncRemoteParticipants(
    reg,
    [{
      userId: 'peer-2',
      username: 'maya',
      displayName: 'Maya Chen',
      avatarColorHex: AVATAR_COAT_PALETTE[3]!,
      avatarAppearance: AVATAR_PRESETS[1]!.appearance,
      vehicleAppearance: VEHICLE_PRESETS[2]!.appearance,
      availability: 'available',
      visibility: 'everyone',
      statusMessage: '',
      districtId: 'central-nexus',
      roomId: 'cn-exterior',
      roomScope: 'public:central-nexus',
      x: 5,
      y: 0,
      z: 5,
      yaw: 0,
      form: 'vehicle',
      vx: 18,
      vz: 0,
      vehicleSpeedMps: 18,
      updatedAt: now,
    }],
    { selfUserId: 'self-1', nowMs: now },
  );
  const peer = reg.entries.get('peer-2')!;
  assert.equal(peer.form, 'vehicle');
  assert.equal(peer.avatarAppearance.presetId, 'courier');
  assert.equal(peer.vehicleAppearance.presetId, 'cobalt');

  const applied = applyRemoteAvatarPosition(
    reg,
    {
      type: 'presence:position',
      userId: 'peer-2',
      districtId: 'central-nexus',
      roomId: 'cn-exterior',
      locationKind: 'exterior',
      buildingId: null,
      stationId: null,
      x: 8,
      y: 0,
      z: 5,
      yaw: Math.PI / 2,
      form: 'vehicle',
      vx: 26,
      vy: 0,
      vz: 0,
      vehicleSpeedMps: 26,
      updatedAt: now + 120,
    },
    { nowMs: now + 120 },
  );
  assert.equal(applied, true);
  assert.equal(peer.velX, 26);
  assert.equal(peer.vehicleSpeedMps, 26);
});

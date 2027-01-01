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
import {
  MAX_DYNAMIC_PUSH_PER_STEP_M,
  MAX_PEDESTRIAN_KNOCKBACK_MPS,
  createDynamicCollisionStats,
  createPlayerPedEntity,
  createPlayerVehicleEntity,
  canEntitiesPhysicallyInteract,
  solveDynamicCollisions,
} from './dynamicCollision.ts';
import {
  NPC_ARCHETYPE_ORDER,
  NPC_VEHICLE_SPECS,
  NocturneTrafficSimulation,
  TRAFFIC_BUDGETS_BY_QUALITY,
  buildTrafficLanes,
  computeDeterministicSlotState,
  isTrafficSpawnSafe,
} from './nocturneTraffic.ts';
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

test('npc traffic: builds valid exterior lanes covering all 5 futuristic vehicle archetypes', () => {
  const lanes = buildTrafficLanes();
  assert.ok(lanes.length >= 24, `expected rich road lane network, got ${lanes.length}`);
  assert.equal(NPC_ARCHETYPE_ORDER.length, 5);
  for (const id of NPC_ARCHETYPE_ORDER) {
    assert.ok(NPC_VEHICLE_SPECS[id].massKg > 900);
    assert.ok(NPC_VEHICLE_SPECS[id].halfLengthM > 1.2);
  }
  for (const lane of lanes) {
    // Lane offset plus widest possible vehicle must remain strictly inside asphalt curb bounds.
    assert.ok(
      lane.lateralOffsetM + 1.12 <= lane.asphaltHalfWidthM,
      `lane ${lane.id} too close to sidewalk curb`,
    );
    assert.ok(lane.lengthM >= 32);
    assert.ok(lane.surfaceY === 0.02 || lane.surfaceY === 6.90);
  }
});

test('npc traffic: deterministic multi-client coherence, quality scaling, and pedestrian yielding', () => {
  const lanes = buildTrafficLanes();
  const sampleLane = lanes[0]!;
  const stateA = computeDeterministicSlotState(sampleLane, 0, 1735700000);
  const stateB = computeDeterministicSlotState(sampleLane, 0, 1735700000);
  assert.deepEqual(stateA, stateB, 'two clients at same epoch must produce identical slot state');

  const sim = new NocturneTrafficSimulation(lanes);
  sim.seedInitialTraffic({
    dt: 1 / 60,
    viewerX: 0,
    viewerZ: 0,
    qualityProfile: 'balanced',
    epochTimeSec: 1735700000,
    minCameraSpawnDistM: 20,
  });
  const diagBalanced = sim.getDiagnostics();
  assert.ok(diagBalanced.activeVehicles > 0);
  assert.ok(diagBalanced.activeVehicles <= TRAFFIC_BUDGETS_BY_QUALITY.balanced.maxActive);

  // Lowering quality profile immediately enforces tighter vehicle cap.
  sim.step({
    dt: 1 / 60,
    viewerX: 0,
    viewerZ: 0,
    qualityProfile: 'mobile',
    epochTimeSec: 1735700001,
  });
  assert.ok(sim.getDiagnostics().activeVehicles <= TRAFFIC_BUDGETS_BY_QUALITY.mobile.maxActive);

  // Pedestrian placed directly ahead of an active car triggers yielding/braking.
  const activeCar = sim.pool.find((v) => v.active)!;
  const carLane = lanes.find((l) => l.id === activeCar.laneId)!;
  const startSpeed = activeCar.speedMps;
  sim.step({
    dt: 0.05,
    viewerX: activeCar.x + 60,
    viewerZ: activeCar.z + 60,
    qualityProfile: 'ultra',
    epochTimeSec: 1735700002,
    pedestrians: [{
      id: 'blocker-ped',
      x: activeCar.x + carLane.ux * 5.0,
      y: carLane.surfaceY,
      z: activeCar.z + carLane.uz * 5.0,
      radiusM: 0.35,
      roomScope: 'exterior',
    }],
  });
  assert.equal(activeCar.yieldingToPedestrian, true);
  assert.ok(activeCar.speedMps < startSpeed, 'car must brake when yielding to pedestrian');

  // Camera proximity exclusion rejects spawning directly onto viewer.
  assert.equal(
    isTrafficSpawnSafe(
      sampleLane.startX, sampleLane.startZ, sampleLane, 0.94, 2.15, [], sampleLane.startX, sampleLane.startZ, 34,
    ),
    false,
  );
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

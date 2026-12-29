import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  NOCTURNE_ENDPOINT_ROOMS,
  type RoomArchetype,
} from './nocturneEndpointRegistry';
import {
  DISPLAY_EXCLUDED_ROOM_IDS,
  WORLD_DISPLAY_REGISTRY,
  validateWorldDisplayRegistry,
} from './worldDisplayRegistry';
import {
  ROOM_ARCHETYPE_HUD_PROFILES,
  UNIVERSAL_ROOM_HUD_REGISTRY,
  buildRoomHudCoverageMatrix,
  buildRoomHudStateSnapshot,
  getRoomHudConfigByRoomId,
  getRoomHudConfigsByDistrict,
  resolveRoomHudResponsiveMode,
  validateUniversalRoomHudCoverage,
} from './spatialRoomHud';

test('UNIVERSAL_ROOM_HUD_REGISTRY covers all 79 registered rooms without silent fallthrough', () => {
  const report = validateUniversalRoomHudCoverage();
  assert.equal(report.valid, true, report.errors.join('\n'));
  assert.equal(report.totalRooms, 79);
  assert.equal(UNIVERSAL_ROOM_HUD_REGISTRY.length, 79);
  assert.equal(report.coveredCount, NOCTURNE_ENDPOINT_ROOMS.length);
  assert.equal(report.displayBackedCount, WORLD_DISPLAY_REGISTRY.length);
  assert.equal(report.displayBackedCount, 78);
  assert.equal(report.concourseCount, DISPLAY_EXCLUDED_ROOM_IDS.size);
  assert.deepEqual(report.missingRoomIds, []);
  assert.deepEqual(report.duplicateRoomIds, []);
  assert.deepEqual(report.orphanDisplayIds, []);
  assert.deepEqual(report.unclassifiedArchetypes, []);
  assert.equal(report.errors.length, 0);
});

test('Open arrival concourse has an explicit concourse-hud while remaining excluded from wall displays', () => {
  const atrium = getRoomHudConfigByRoomId('cn-arrival-atrium');
  assert.ok(atrium);
  assert.equal(atrium.presentationMode, 'concourse-hud');
  assert.equal(atrium.hasDisplay, false);
  assert.equal(atrium.displayId, null);
  assert.ok(atrium.contextualActions.some((a) => a.id === 'open-directory'));
  assert.ok(atrium.contextualActions.some((a) => a.id === 'open-transit'));
  assert.equal(
    atrium.contextualActions.some((a) => a.id === 'open-workspace'),
    false,
  );
  assert.equal(atrium.availableCameraPresets.includes('hud'), false);

  // Confirm WORLD_DISPLAY_REGISTRY remains untouched (78 display-backed rooms)
  const displayReport = validateWorldDisplayRegistry();
  assert.equal(displayReport.valid, true);
  assert.equal(displayReport.displayCount, 78);
});

test('Every RoomArchetype (all 29) maps to an explicit HUD profile and non-empty actions', () => {
  const usedArchetypes = new Set<RoomArchetype>(
    NOCTURNE_ENDPOINT_ROOMS.map((room) => room.roomArchetype),
  );
  const definedArchetypes = Object.keys(ROOM_ARCHETYPE_HUD_PROFILES) as RoomArchetype[];
  assert.equal(definedArchetypes.length, 29);

  for (const arch of usedArchetypes) {
    const profile = ROOM_ARCHETYPE_HUD_PROFILES[arch];
    assert.ok(profile, `Missing profile for archetype: ${arch}`);
    assert.ok(profile.label.length > 0);
    assert.ok(profile.focus.length > 0);
    assert.ok(profile.extraActions.length > 0);
  }
});

test('spatialRoomHud.ts contains zero hardcoded per-room-ID configurations', () => {
  const source = readFileSync(resolve(process.cwd(), 'src/lib/spatialRoomHud.ts'), 'utf8');
  const forbiddenIds = NOCTURNE_ENDPOINT_ROOMS.map((r) => r.roomId);
  for (const roomId of forbiddenIds) {
    assert.equal(
      source.includes(`'${roomId}'`) || source.includes(`"${roomId}"`),
      false,
      `Found hardcoded roomId literal "${roomId}" in spatialRoomHud.ts`,
    );
  }
});

test('Presentation classifications separate concourse, sanctuary, academy, ops, and enclosed rooms', () => {
  const sanctuary = getRoomHudConfigByRoomId('pd-project-command');
  assert.ok(sanctuary);
  assert.equal(sanctuary.presentationMode, 'sanctuary-hud');
  assert.equal(sanctuary.isParameterized, true);
  assert.ok(sanctuary.indicatorIds.includes('parameterized-context'));

  const academyLab = getRoomHudConfigByRoomId('ac-labs');
  assert.ok(academyLab);
  assert.equal(academyLab.presentationMode, 'academy-hud');

  const ops = getRoomHudConfigByRoomId('cn-admin-ops');
  assert.ok(ops);
  assert.equal(ops.presentationMode, 'ops-hud');
  assert.equal(ops.requiresAuth, true);
  assert.ok(ops.indicatorIds.includes('auth-boundary'));

  const wallet = getRoomHudConfigByRoomId('ex-dp-ledger');
  assert.ok(wallet);
  assert.equal(wallet.economyBoundary, 'dp-spendable');
  assert.ok(wallet.indicatorIds.includes('economy-boundary'));

  const gallery = getRoomHudConfigByRoomId('pd-discovery-gallery');
  assert.ok(gallery);
  assert.equal(gallery.presentationMode, 'enclosed-room-hud');
  assert.equal(gallery.hasDisplay, true);
  assert.ok(gallery.displayId);

  assert.equal(getRoomHudConfigsByDistrict('commons').length, 14);
  assert.equal(getRoomHudConfigsByDistrict('the-academy').length, 11);
});

test('resolveRoomHudResponsiveMode handles desktop, tablet, mobile, reduced-motion, and WebGL fallback', () => {
  assert.equal(
    resolveRoomHudResponsiveMode({ viewportWidth: 1440 }),
    'desktop-rail',
  );
  assert.equal(
    resolveRoomHudResponsiveMode({ viewportWidth: 960 }),
    'tablet-compact',
  );
  assert.equal(
    resolveRoomHudResponsiveMode({ viewportWidth: 1280, coarsePointer: true }),
    'tablet-compact',
  );
  assert.equal(
    resolveRoomHudResponsiveMode({ viewportWidth: 390 }),
    'mobile-sheet',
  );
  assert.equal(
    resolveRoomHudResponsiveMode({ viewportWidth: 1440, reducedMotion: true }),
    'reduced-motion-static',
  );
  assert.equal(
    resolveRoomHudResponsiveMode({ viewportWidth: 1440, worldFallback: true }),
    'webgl-fallback-bar',
  );
});

test('buildRoomHudStateSnapshot preserves separation between HUD, physical display, and portal workspace', () => {
  const closedState = buildRoomHudStateSnapshot({
    roomId: 'pd-discovery-gallery',
    cameraState: {
      inBuilding: true,
      districtId: 'project-district',
      roomId: 'pd-discovery-gallery',
      activePreset: 'entry',
      canReturn: true,
      transitioning: false,
      inspectionLabel: 'Showcase Wall',
    },
    displayInteractionState: 'hover',
    portalState: 'idle',
    isWorkspaceVisible: false,
    realtimeConnected: true,
    presenceCount: 3,
    viewportWidth: 1440,
  });

  assert.ok(closedState);
  assert.equal(closedState.visible, true);
  assert.equal(closedState.display.isDistinctFromHud, true);
  assert.equal(closedState.display.canActivateDisplay, true);
  assert.equal(closedState.display.interactionState, 'hover');
  assert.equal(closedState.camera.inBuilding, true);
  assert.equal(closedState.camera.activePreset, 'entry');
  assert.equal(closedState.camera.canReturn, true);
  assert.equal(closedState.navigation.totalBuildingRooms, 11);
  assert.ok(closedState.navigation.previousRoomId);
  assert.ok(closedState.navigation.nextRoomId);
  assert.equal(closedState.realtime.connected, true);
  assert.equal(closedState.realtime.presenceCount, 3);
  assert.equal(closedState.indicators.find((i) => i.id === 'display-state')?.value, 'Display hovered');
  assert.equal(closedState.actions.find((a) => a.id === 'return-camera')?.available, true);

  // When workspace portal is open, room HUD hides and cannot re-trigger display activation
  const openState = buildRoomHudStateSnapshot({
    roomId: 'pd-discovery-gallery',
    portalState: 'open',
    isWorkspaceVisible: true,
    viewportWidth: 1440,
  });
  assert.ok(openState);
  assert.equal(openState.visible, false);
  assert.equal(openState.display.canActivateDisplay, false);
  assert.equal(openState.display.isDistinctFromHud, true);
  assert.equal(openState.indicators.find((i) => i.id === 'display-state')?.value, 'Workspace open');

  // Auth-gated display disables activation when signed out
  const signedOutOps = buildRoomHudStateSnapshot({
    roomId: 'cn-admin-ops',
    isAuthenticated: false,
    viewportWidth: 390,
  });
  assert.ok(signedOutOps);
  assert.equal(signedOutOps.responsiveMode, 'mobile-sheet');
  assert.equal(signedOutOps.display.canActivateDisplay, false);
  assert.equal(signedOutOps.actions.find((a) => a.id === 'open-workspace')?.available, false);
  assert.equal(
    signedOutOps.actions.find((a) => a.id === 'open-workspace')?.disabledReason,
    'Sign in required.',
  );
  assert.equal(signedOutOps.indicators.find((i) => i.id === 'auth-boundary')?.value, 'Sign in required');
});

test('buildRoomHudCoverageMatrix emits complete serializable audit rows for all 79 rooms', () => {
  const matrix = buildRoomHudCoverageMatrix();
  assert.equal(matrix.length, 79);
  for (const row of matrix) {
    assert.ok(row.roomId.length > 0);
    assert.ok(row.actionIds.length > 0);
    assert.ok(row.indicatorIds.length > 0);
    assert.ok(row.cameraPresetCount >= 5);
    assert.equal(row.hasFallbackModes, true);
  }
});

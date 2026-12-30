import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { NOCTURNE_ENDPOINT_ROOMS } from './nocturneEndpointRegistry';
import {
  buildRoomHudStateSnapshot,
  type RoomHudPresentationMode,
} from './spatialRoomHud';
import { resolveContextualHudActions } from './spatialRoomHudActions';
import {
  formatPortalStatusLabel,
  formatRealtimeStatusLabel,
  isSameAtlasStateForHud,
  isSameCameraStateForHud,
  isSameOrientationForHud,
  resolveActiveHudRoomId,
  resolveFirstRoomOnFloor,
  shouldShowUniversalRoomHud,
} from './universalRoomHudRuntime';
import { UniversalRoomHudView } from '../components/world/UniversalRoomHud';
import type { NocturneOrientationSnapshot } from './nocturneEvents';

const noop = () => {};

function renderRoomHud(
  roomId: string,
  overrides: (Parameters<typeof buildRoomHudStateSnapshot>[0] extends infer T ? Partial<T> : never) & {
    viewportHeight?: number;
    joystickVisible?: boolean;
    exitWalkVisible?: boolean;
    defaultMenuOpen?: boolean;
  } = {},
) {
  const hudState = buildRoomHudStateSnapshot({
    roomId,
    viewportWidth: 1440,
    ...overrides,
  });
  assert.ok(hudState, `Expected HUD state for ${roomId}`);
  const contextualActions = resolveContextualHudActions({
    roomId,
    isAuthenticated: overrides.isAuthenticated,
    inBuilding: Boolean(overrides.cameraState?.inBuilding || overrides.orientation?.insideBuilding),
    worldFallback: Boolean(overrides.worldFallback),
    realtimeConnected: overrides.realtimeConnected,
  });
  assert.ok(contextualActions, `Expected contextual actions for ${roomId}`);
  const html = renderToStaticMarkup(
    createElement(UniversalRoomHudView, {
      hudState,
      contextualActions,
      realtimeLabel: formatRealtimeStatusLabel(
        overrides.realtimeConnected ? 'connected' : 'disconnected',
        overrides.presenceCount,
        Boolean(overrides.worldFallback),
      ),
      portalLabel: formatPortalStatusLabel(overrides.portalState ?? 'idle', Boolean(overrides.isWorkspaceVisible)),
      workspaceReopenVisible: true,
      exitWalkVisible: Boolean(overrides.exitWalkVisible),
      joystickVisible: Boolean(overrides.joystickVisible),
      viewportWidth: overrides.viewportWidth ?? 1440,
      viewportHeight: overrides.viewportHeight ?? 900,
      coarsePointer: Boolean(overrides.coarsePointer),
      reducedMotion: Boolean(overrides.reducedMotion),
      defaultMenuOpen: Boolean(overrides.defaultMenuOpen),
      onCameraPreset: noop,
      onTravelRoom: noop,
      onSwitchFloor: noop,
      onReturnBuilding: noop,
      onReturnAtlas: noop,
      onExecuteContextualAction: noop,
    }),
  );
  return { hudState, html };
}

test('1. UniversalRoomHudView renders cleanly for every presentation mode', () => {
  const samples: Array<{ roomId: string; mode: RoomHudPresentationMode; badge: string }> = [
    { roomId: 'cn-arrival-atrium', mode: 'concourse-hud', badge: 'Concourse' },
    { roomId: 'pd-discovery-gallery', mode: 'enclosed-room-hud', badge: 'Room' },
    { roomId: 'cn-admin-ops', mode: 'ops-hud', badge: 'Operations' },
    { roomId: 'pd-project-command', mode: 'sanctuary-hud', badge: 'Sanctuary' },
    { roomId: 'ac-labs', mode: 'academy-hud', badge: 'Academy' },
  ];

  for (const sample of samples) {
    const { hudState, html } = renderRoomHud(sample.roomId, {
      cameraState: {
        inBuilding: true,
        districtId: null,
        roomId: sample.roomId,
        activePreset: 'entry',
        canReturn: true,
        transitioning: false,
      },
    });
    assert.equal(hudState.presentationMode, sample.mode);
    assert.ok(html.includes(`data-presentation-mode="${sample.mode}"`));
    assert.ok(html.includes(`data-room-id="${sample.roomId}"`));
    assert.ok(html.includes('data-display-distinct="true"'));
    assert.ok(html.includes('data-testid="hud-context-menu-toggle"'));
    assert.equal(html.includes('data-testid="hud-details-toggle"'), false);
    assert.equal(html.includes('data-testid="spatial-camera-preset-bar"'), false);

    const open = renderRoomHud(sample.roomId, {
      defaultMenuOpen: true,
      cameraState: {
        inBuilding: true,
        districtId: null,
        roomId: sample.roomId,
        activePreset: 'entry',
        canReturn: true,
        transitioning: false,
      },
    });
    assert.ok(open.html.includes('data-testid="spatial-camera-preset-bar"'));
  }
});

test('2. All 79 registered rooms resolve to a valid HUD state and render without throwing', () => {
  assert.equal(NOCTURNE_ENDPOINT_ROOMS.length, 79);
  for (const room of NOCTURNE_ENDPOINT_ROOMS) {
    const { hudState, html } = renderRoomHud(room.roomId);
    assert.equal(hudState.identity.roomId, room.roomId);
    assert.equal(hudState.display.isDistinctFromHud, true);
    assert.ok(html.includes(`data-room-id="${room.roomId}"`));
    assert.ok(html.includes('data-testid="universal-room-hud"'));
  }
});

test('3. Arrival concourse (cn-arrival-atrium) renders active concourse-hud with no fake wall display', () => {
  const { hudState, html } = renderRoomHud('cn-arrival-atrium');
  assert.equal(hudState.presentationMode, 'concourse-hud');
  assert.equal(hudState.display.hasDisplay, false);
  assert.equal(hudState.display.displayId, null);
  assert.ok(html.includes('data-has-display="false"'));
  assert.ok(html.includes('data-testid="hud-action-open-directory"'));
  assert.ok(html.includes('data-testid="hud-action-open-transit"'));
  // Strictly at most TWO primary actions inline; Search lives in UnifiedTopBar and Controls drawer.
  assert.equal(html.includes('data-testid="hud-action-open-search"'), false);
  assert.ok(html.includes('data-testid="hud-context-menu-toggle"'));
  assert.equal(html.includes('data-testid="camera-preset-hud"'), false);

  const openConcourse = renderRoomHud('cn-arrival-atrium', { defaultMenuOpen: true });
  assert.ok(openConcourse.html.includes('No wall display'));
  assert.ok(openConcourse.html.includes('data-testid="hud-menu-action-open-search"'));

  const activeRoomId = resolveActiveHudRoomId({
    cameraState: null,
    atlasState: null,
    travelRoomId: null,
    exitedToExterior: false,
    homeRoam: true,
    isHomeHub: true,
    isProjectSanctuary: false,
    routeRoomId: 'cn-arrival-atrium',
    viewMode: 'overview',
    workspaceMode: 'explore',
    insideBuilding: false,
  });
  assert.equal(activeRoomId, 'cn-arrival-atrium');
});

test('4 & 5. Room travel, floor switching, and sibling room navigation update accurately', () => {
  // Active travel target updates room identity before camera settles
  const traveled = resolveActiveHudRoomId({
    cameraState: null,
    atlasState: null,
    travelRoomId: 'tc-review-territory',
    exitedToExterior: false,
    homeRoam: false,
    isHomeHub: false,
    isProjectSanctuary: false,
    routeRoomId: 'tc-workflow-court',
    viewMode: 'district',
    workspaceMode: 'explore',
    insideBuilding: false,
  });
  assert.equal(traveled, 'tc-review-territory');

  // Settled camera state overrides stale travel target
  const settled = resolveActiveHudRoomId({
    cameraState: {
      inBuilding: true,
      districtId: 'task-court',
      roomId: 'tc-cloud-bay',
      activePreset: 'entry',
      canReturn: false,
      transitioning: false,
    },
    atlasState: null,
    travelRoomId: 'tc-review-territory',
    exitedToExterior: false,
    homeRoam: false,
    isHomeHub: false,
    isProjectSanctuary: false,
    routeRoomId: 'tc-workflow-court',
    viewMode: 'district',
    workspaceMode: 'explore',
    insideBuilding: true,
  });
  assert.equal(settled, 'tc-cloud-bay');

  // Floor lookup resolves valid first room on each floor
  assert.equal(resolveFirstRoomOnFloor('task-court', 0), 'tc-workflow-court');
  assert.equal(resolveFirstRoomOnFloor('task-court', 1), 'tc-review-territory');
  assert.equal(resolveFirstRoomOnFloor('task-court', 2), 'tc-cloud-bay');
  assert.equal(resolveFirstRoomOnFloor('task-court', 99), null);

  // Sibling navigation & floor switcher render cleanly inside the progressive-disclosure Controls drawer
  const { html } = renderRoomHud('tc-workflow-court', { defaultMenuOpen: true });
  assert.ok(html.includes('data-testid="hud-prev-room"'));
  assert.ok(html.includes('data-testid="hud-next-room"'));
  assert.ok(html.includes('data-testid="hud-floor-switcher"'));
});

test('6. Camera preset controls expose existing Wide, Entry, HUD, Desk, Detail, Return, and Exit actions inside Controls drawer', () => {
  const { html } = renderRoomHud('pd-discovery-gallery', {
    defaultMenuOpen: true,
    cameraState: {
      inBuilding: true,
      districtId: 'project-district',
      roomId: 'pd-discovery-gallery',
      activePreset: 'hud',
      canReturn: true,
      transitioning: false,
      inspectionLabel: 'Showcase Wall',
    },
  });
  for (const id of [
    'camera-preset-establishing',
    'camera-preset-entry',
    'camera-preset-hud',
    'camera-preset-workstation',
    'camera-preset-inspection',
    'camera-preset-return',
    'camera-preset-exit-building',
  ]) {
    assert.ok(html.includes(`data-testid="${id}"`), `Missing control ${id}`);
  }
  assert.ok(html.includes('title="Showcase Wall"'));
});

test('7. Visibility coordinates room entry, workspace open/close, failed/cancelled portal, and room exit', () => {
  // Active room visible
  assert.equal(
    shouldShowUniversalRoomHud({
      activeRoomId: 'pd-discovery-gallery',
      hudHidden: false,
      showRoomStage: false,
      portalState: 'idle',
    }),
    true,
  );
  // Hidden while workspace covers screen or portal opens
  assert.equal(
    shouldShowUniversalRoomHud({
      activeRoomId: 'pd-discovery-gallery',
      hudHidden: false,
      showRoomStage: true,
      portalState: 'open',
    }),
    false,
  );
  assert.equal(
    shouldShowUniversalRoomHud({
      activeRoomId: 'pd-discovery-gallery',
      hudHidden: false,
      showRoomStage: false,
      portalState: 'approaching',
    }),
    false,
  );
  // Immediately restored after cancelled/failed portal transition
  assert.equal(
    shouldShowUniversalRoomHud({
      activeRoomId: 'pd-discovery-gallery',
      hudHidden: false,
      showRoomStage: false,
      portalState: 'cancelled',
    }),
    true,
  );
  // Hidden during active transit or hudHidden
  assert.equal(
    shouldShowUniversalRoomHud({
      activeRoomId: 'pd-discovery-gallery',
      hudHidden: true,
      showRoomStage: false,
      portalState: 'idle',
    }),
    false,
  );
  assert.equal(
    shouldShowUniversalRoomHud({
      activeRoomId: 'pd-discovery-gallery',
      hudHidden: false,
      showRoomStage: false,
      portalState: 'idle',
      inTransit: true,
    }),
    false,
  );

  // Returning to City Atlas overview clears active roomId so stale room info never lingers
  const atlasExit = resolveActiveHudRoomId({
    cameraState: {
      inBuilding: false,
      districtId: null,
      roomId: null,
      activePreset: 'free',
      canReturn: false,
      transitioning: false,
    },
    atlasState: {
      state: 'CITY_ATLAS',
      uiMode: 'CITY_ATLAS',
      hoveredDistrictId: null,
      selectedDistrictId: null,
      selectedFloorIndex: 0,
      selectedRoomId: null,
      activeBuildingName: null,
      activeRoomName: null,
      progress: 1,
    },
    travelRoomId: null,
    exitedToExterior: true,
    homeRoam: false,
    isHomeHub: true,
    isProjectSanctuary: false,
    routeRoomId: 'cn-arrival-atrium',
    viewMode: 'overview',
    workspaceMode: 'explore',
    insideBuilding: false,
  });
  assert.equal(atlasExit, null);
});

test('8. Realtime, fallback, and event coalescing handle unavailable data safely without jitter rerenders', () => {
  assert.equal(formatRealtimeStatusLabel(undefined, undefined, false), 'Local');
  assert.equal(formatRealtimeStatusLabel('unavailable', 0, false), 'Offline');
  assert.equal(formatRealtimeStatusLabel('connected', 4, false), 'Live · 4');
  assert.equal(formatRealtimeStatusLabel('connected', 4, true), '2D Fallback');
  assert.equal(formatPortalStatusLabel('idle', false), 'Idle');
  assert.equal(formatPortalStatusLabel('cancelled', false), 'Cancelled');
  assert.equal(formatPortalStatusLabel('open', true), 'Open');

  const baseSnap: NocturneOrientationSnapshot = {
    cameraMode: 'first-person',
    districtId: 'task-court',
    districtName: 'Task Court',
    buildingName: 'Task Court Operations Hall',
    floorIndex: 0,
    floorLabel: 'Level 1',
    roomName: 'Workflow Court',
    insideBuilding: true,
    grounded: true,
    playerX: 1.0,
    playerY: 0,
    playerZ: 2.0,
    headingDeg: 10,
    nearbyInteractable: null,
    activeElevator: null,
    speedMps: 0,
    isRunning: false,
    pointerLocked: false,
  };
  // Sub-meter coordinate jitter does NOT trigger rerender
  assert.equal(
    isSameOrientationForHud(baseSnap, { ...baseSnap, playerX: 1.4, headingDeg: 22, speedMps: 3.2 }),
    true,
  );
  // Real floor / interactable change DOES trigger rerender
  assert.equal(
    isSameOrientationForHud(baseSnap, { ...baseSnap, floorIndex: 1, floorLabel: 'Level 2' }),
    false,
  );
  assert.equal(
    isSameCameraStateForHud(
      { inBuilding: true, districtId: 'task-court', roomId: 'tc-workflow-court', activePreset: 'entry', canReturn: false, transitioning: false },
      { inBuilding: true, districtId: 'task-court', roomId: 'tc-workflow-court', activePreset: 'entry', canReturn: false, transitioning: false },
    ),
    true,
  );
  assert.equal(
    isSameAtlasStateForHud(
      { state: 'ROOM_ENTRY', uiMode: 'ROOM_ENTRY', hoveredDistrictId: null, selectedDistrictId: 'task-court', selectedFloorIndex: 0, selectedRoomId: 'tc-workflow-court', activeBuildingName: 'A', activeRoomName: 'B', progress: 0.2 },
      { state: 'ROOM_ENTRY', uiMode: 'ROOM_ENTRY', hoveredDistrictId: null, selectedDistrictId: 'task-court', selectedFloorIndex: 0, selectedRoomId: 'tc-workflow-court', activeBuildingName: 'A', activeRoomName: 'B', progress: 0.8 },
    ),
    true,
  );
});

test('9. UniversalRoomHud pairs every event listener and subscription with unmount cleanup', () => {
  const source = readFileSync(
    resolve(process.cwd(), 'src/components/world/UniversalRoomHud.tsx'),
    'utf8',
  );
  const added = [...source.matchAll(/window\.addEventListener\(([A-Z0-9_]+),\s*(\w+)\)/g)];
  assert.ok(added.length >= 8, `Expected >= 8 window listeners, got ${added.length}`);
  for (const [, eventName, handler] of added) {
    assert.ok(
      source.includes(`window.removeEventListener(${eventName}, ${handler})`),
      `Missing cleanup for ${eventName} (${handler})`,
    );
  }
  assert.ok(source.includes('unsubDisplayState();'));
  assert.ok(source.includes('unsubDisplayVisual();'));
  assert.ok(source.includes('window.clearTimeout(interactionTimerRef.current);'));
  // Zero hardcoded room ID literals inside UniversalRoomHud.tsx
  for (const room of NOCTURNE_ENDPOINT_ROOMS) {
    assert.equal(
      source.includes(`'${room.roomId}'`) || source.includes(`"${room.roomId}"`),
      false,
      `Found hardcoded roomId "${room.roomId}" in UniversalRoomHud.tsx`,
    );
  }
});

test('10. Responsive, mobile joystick clearance, reduced-motion, and WebGL fallback modes render properly', () => {
  const tablet = renderRoomHud('ac-library', { viewportWidth: 960, viewportHeight: 700 });
  assert.equal(tablet.hudState.responsiveMode, 'tablet-compact');
  assert.ok(tablet.html.includes('data-responsive-mode="tablet-compact"'));
  assert.ok(tablet.html.includes('data-viewport-class="tablet"'));

  const mobileTouch = renderRoomHud('ac-library', {
    viewportWidth: 390,
    viewportHeight: 844,
    coarsePointer: true,
    joystickVisible: true,
  });
  assert.equal(mobileTouch.hudState.responsiveMode, 'mobile-sheet');
  assert.ok(mobileTouch.html.includes('data-viewport-class="mobile-portrait"'));
  assert.ok(mobileTouch.html.includes('bottom:112px'));

  const reduced = renderRoomHud('ac-library', { viewportWidth: 1440, reducedMotion: true });
  assert.equal(reduced.hudState.responsiveMode, 'reduced-motion-static');
  assert.ok(reduced.html.includes('transition-none'));

  const fallback = renderRoomHud('ac-library', { viewportWidth: 1440, worldFallback: true });
  assert.equal(fallback.hudState.responsiveMode, 'webgl-fallback-bar');
  assert.ok(fallback.html.includes('2D Fallback'));
  assert.ok(fallback.html.includes('data-testid="hud-primary-actions"'));
});

test('11. Consolidated ownership keeps read-only badges in HUD with zero duplicate activation buttons', () => {
  const baseOrientation: NocturneOrientationSnapshot = {
    cameraMode: 'first-person',
    districtId: 'project-district',
    districtName: 'Project District',
    buildingName: 'Project Hub',
    floorIndex: 0,
    floorLabel: 'Level 1',
    roomName: 'Discovery Gallery',
    insideBuilding: true,
    grounded: true,
    playerX: 0,
    playerY: 0,
    playerZ: 0,
    headingDeg: 0,
    nearbyInteractable: {
      id: 'disp-pd-discovery',
      kind: 'display',
      label: 'Showcase Wall',
      actionLabel: 'Open projects',
      districtId: 'project-district',
      distanceM: 1.8,
    },
    activeElevator: null,
    speedMps: 0,
    isRunning: false,
    pointerLocked: false,
  };

  const nearby = renderRoomHud('pd-discovery-gallery', { orientation: baseOrientation });
  assert.ok(nearby.html.includes('data-hud-activation-suppressed="true"'));
  assert.ok(nearby.html.includes('data-testid="hud-interactable-status"'));
  assert.ok(nearby.html.includes('Showcase Wall'));
  assert.equal(nearby.html.includes('data-testid="hud-nearby-interactable"'), false);
  assert.equal(nearby.html.includes('data-testid="hud-interaction-feedback"'), false);
  assert.equal(nearby.html.includes('[E]'), false);

  const elevator = renderRoomHud('pd-discovery-gallery', {
    orientation: {
      ...baseOrientation,
      nearbyInteractable: null,
      activeElevator: {
        elevatorId: 'el-pd',
        label: 'Main Lift',
        currentFloor: 1,
        targetFloor: 2,
        moving: true,
        doorOpen: false,
        floors: [
          { index: 0, label: 'Level 1', elevationY: 0 },
          { index: 1, label: 'Level 2', elevationY: 5 },
          { index: 2, label: 'Level 3', elevationY: 10 },
        ],
      },
    },
  });
  assert.ok(elevator.html.includes('data-testid="hud-elevator-status"'));
  assert.ok(elevator.html.includes('Lift L2→L3'));
  assert.equal(elevator.html.includes('data-testid="elevator-cabin-panel"'), false);
});

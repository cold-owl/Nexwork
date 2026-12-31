import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  WORLD_SHORTCUT_DEFINITIONS,
  WORLD_MOVEMENT_KEY_CODES,
  getShortcutHint,
  getShortcutLegend,
  isShortcutTargetBlocked,
  matchShortcutEvent,
  validateShortcutRegistry,
} from './worldShortcutRegistry';
import { buildRoomHudStateSnapshot } from './spatialRoomHud';
import { resolveContextualHudActions } from './spatialRoomHudActions';
import {
  MAX_INLINE_PRIMARY_ACTIONS,
  UniversalRoomHudView,
} from '../components/world/UniversalRoomHud';
import { NOCTURNE_ENDPOINT_ROOMS } from './nocturneEndpointRegistry';

const noop = () => {};

test('1. Shortcut registry passes conflict, completeness, and world-modifier validation', () => {
  const issues = validateShortcutRegistry();
  assert.deepEqual(issues, [], `Unexpected registry issues: ${JSON.stringify(issues)}`);
  assert.ok(WORLD_SHORTCUT_DEFINITIONS.length >= 10);

  for (const def of WORLD_SHORTCUT_DEFINITIONS) {
    assert.ok(def.owner.trim().length > 0, `${def.id} missing owner`);
    assert.ok(def.displayHint.trim().length > 0, `${def.id} missing displayHint`);
    assert.ok(def.purpose.trim().length > 0, `${def.id} missing purpose`);
    assert.ok(def.label.trim().length > 0, `${def.id} missing label`);
  }

  // World shortcuts must never claim browser modifier keys.
  assert.equal(WORLD_MOVEMENT_KEY_CODES.has('ControlLeft'), false);
  assert.equal(WORLD_MOVEMENT_KEY_CODES.has('ControlRight'), false);
  assert.equal(WORLD_MOVEMENT_KEY_CODES.has('MetaLeft'), false);
  assert.equal(WORLD_MOVEMENT_KEY_CODES.has('AltLeft'), false);
});

test('2. Shortcut validator detects conflicts and illegal world modifiers', () => {
  const bad = validateShortcutRegistry([
    {
      id: 'a',
      owner: 'Test',
      scope: 'world',
      codes: ['KeyQ'],
      modifiers: ['ctrl'],
      displayHint: 'Ctrl+Q',
      label: 'Bad',
      purpose: 'Should fail',
      allowInEditable: false,
      allowInDialog: false,
      configurable: false,
      enabledByDefault: true,
      category: 'actions',
    },
    {
      id: 'b',
      owner: 'Test',
      scope: 'world',
      codes: ['KeyQ'],
      modifiers: ['ctrl'],
      displayHint: 'Ctrl+Q',
      label: 'Conflict',
      purpose: 'Should fail',
      allowInEditable: false,
      allowInDialog: false,
      configurable: false,
      enabledByDefault: true,
      category: 'actions',
    },
  ]);
  assert.ok(bad.some((i) => i.kind === 'world-modifier'));
  assert.ok(bad.some((i) => i.kind === 'conflict'));
});

test('3. Shortcut target guard blocks text inputs, contenteditable, and modal dialogs', () => {
  assert.equal(isShortcutTargetBlocked({ tagName: 'INPUT' }), true);
  assert.equal(isShortcutTargetBlocked({ tagName: 'textarea' }), true);
  assert.equal(isShortcutTargetBlocked({ tagName: 'SELECT' }), true);
  assert.equal(isShortcutTargetBlocked({ isContentEditable: true }), true);
  assert.equal(
    isShortcutTargetBlocked({
      tagName: 'DIV',
      getAttribute: (n) => (n === 'role' ? 'textbox' : null),
    }),
    true,
  );
  assert.equal(
    isShortcutTargetBlocked({
      tagName: 'BUTTON',
      closest: (sel) => (sel.includes('[role="dialog"]') ? {} : null),
    }),
    true,
  );
  assert.equal(
    isShortcutTargetBlocked(
      {
        tagName: 'BUTTON',
        closest: (sel) => (sel.includes('[role="dialog"]') ? {} : null),
      },
      { allowInDialog: true },
    ),
    false,
  );
  assert.equal(isShortcutTargetBlocked({ tagName: 'CANVAS' }), false);
});

test('4. Shortcut matching honors modifiers, disabled overrides, and platform formatting', () => {
  assert.equal(matchShortcutEvent('world.action.dash', { code: 'KeyQ' }), true);
  assert.equal(matchShortcutEvent('world.action.dash', { code: 'KeyQ', ctrlKey: true }), false);
  assert.equal(matchShortcutEvent('world.action.dash', { code: 'KeyQ', metaKey: true }), false);
  assert.equal(matchShortcutEvent('world.action.dash', { code: 'KeyQ', altKey: true }), false);

  assert.equal(matchShortcutEvent('global.search.palette', { key: 'k', metaKey: true }), true);
  assert.equal(matchShortcutEvent('global.search.palette', { key: 'K', ctrlKey: true }), true);
  assert.equal(matchShortcutEvent('global.search.slash', { key: '/' }), true);
  assert.equal(
    matchShortcutEvent('global.search.slash', { key: '/' }, { disabledIds: new Set(['global.search.slash']) }),
    false,
  );

  // Non-configurable shortcuts stay active even if someone passes their id in disabledIds.
  assert.equal(
    matchShortcutEvent('world.action.interact', { code: 'KeyE' }, { disabledIds: new Set(['world.action.interact']) }),
    true,
  );

  assert.equal(getShortcutHint('global.search.palette', true), '⌘K');
  assert.equal(getShortcutHint('global.search.palette', false), 'Ctrl+K');
  assert.equal(getShortcutHint('global.workstation.next', false), 'Ctrl+Shift+→');
  assert.ok(getShortcutLegend(['world']).some((item) => item.hint === 'Q'));
});

test('5. UniversalRoomHud enforces <= 2 primary contextual actions across all 79 rooms (desktop and mobile)', () => {
  assert.equal(MAX_INLINE_PRIMARY_ACTIONS, 2);
  for (const room of NOCTURNE_ENDPOINT_ROOMS) {
    const hudState = buildRoomHudStateSnapshot({ roomId: room.roomId, viewportWidth: 1440 });
    const contextualActions = resolveContextualHudActions({ roomId: room.roomId });
    assert.ok(hudState && contextualActions);

    for (const withFeatured of [false, true]) {
      const html = renderToStaticMarkup(
        createElement(UniversalRoomHudView, {
          hudState,
          contextualActions,
          realtimeLabel: 'Local',
          portalLabel: 'Idle',
          featuredActivity: withFeatured
            ? { label: 'Open Activity', testId: 'hud-featured-test', onClick: noop }
            : null,
          onCameraPreset: noop,
          onTravelRoom: noop,
          onSwitchFloor: noop,
          onReturnBuilding: noop,
          onReturnAtlas: noop,
          onExecuteContextualAction: noop,
        }),
      );
      const inlineActions = html.match(/data-testid="hud-action-[^"]+"/g) ?? [];
      const featuredCount = html.includes('data-testid="hud-featured-test"') ? 1 : 0;
      assert.ok(
        inlineActions.length + featuredCount <= 2,
        `Room ${room.roomId} (featured=${withFeatured}) rendered ${inlineActions.length + featuredCount} primary actions`,
      );
    }
  }
});

test('6. UniversalRoomHud removes debug labels, backdrop-blur, duplicate chevron, and exposes inline utilities', () => {
  const hudState = buildRoomHudStateSnapshot({ roomId: 'cn-arrival-atrium', viewportWidth: 1440 });
  const contextualActions = resolveContextualHudActions({ roomId: 'cn-arrival-atrium' });
  assert.ok(hudState && contextualActions);

  const html = renderToStaticMarkup(
    createElement(UniversalRoomHudView, {
      hudState,
      contextualActions,
      realtimeLabel: 'Local',
      portalLabel: 'Idle',
      defaultMenuOpen: true,
      onToggleCameraMode: noop,
      onOpenPeople: noop,
      onCameraPreset: noop,
      onTravelRoom: noop,
      onSwitchFloor: noop,
      onReturnBuilding: noop,
      onReturnAtlas: noop,
      onExecuteContextualAction: noop,
    }),
  );

  // Clean inline controls
  assert.ok(html.includes('data-testid="hud-inline-form-toggle"'));
  assert.ok(html.includes('data-testid="hud-inline-camera-toggle"'));
  assert.ok(html.includes('data-testid="hud-people-button"'));
  assert.ok(html.includes('data-testid="hud-context-menu-toggle"'));
  assert.ok(html.includes('data-testid="hud-context-menu-close"'));
  assert.ok(html.includes('data-testid="hud-shortcuts-section"'));

  // Zero competing duplicate chevron or raw debug labels
  assert.equal(html.includes('data-testid="hud-details-toggle"'), false);
  assert.equal(html.includes('Route:'), false);
  assert.equal(html.includes('Sync:'), false);
  assert.equal(html.includes('backdrop-blur'), false);
});

test('camera perspective shortcuts are owned by the mounted overlay and accept top-row and numpad digits', () => {
  const overlay = readFileSync(resolve(process.cwd(), 'src/components/world/SpatialWorldOverlay.tsx'), 'utf8');
  const retiredHud = readFileSync(resolve(process.cwd(), 'src/components/world/IllustratedSpatialHud.tsx'), 'utf8');
  const cases = [
    ['world.camera.first-person', 'Digit1', 'Numpad1', '1'],
    ['world.camera.third-person', 'Digit2', 'Numpad2', '2'],
    ['world.camera.orbit', 'Digit3', 'Numpad3', '3'],
  ] as const;

  for (const [id, topRowCode, numpadCode, hint] of cases) {
    const def = WORLD_SHORTCUT_DEFINITIONS.find((item) => item.id === id);
    assert.ok(def);
    assert.equal(def.owner, 'SpatialWorldOverlay');
    assert.ok(def.codes?.includes(topRowCode));
    assert.ok(def.codes?.includes(numpadCode));
    assert.equal(matchShortcutEvent(id, { code: topRowCode }), true);
    assert.equal(matchShortcutEvent(id, { code: numpadCode }), true);
    assert.equal(matchShortcutEvent(id, { code: topRowCode, shiftKey: true }), false);
    assert.equal(matchShortcutEvent(id, { code: topRowCode }, { disabledIds: new Set([id]) }), false);
    assert.equal(getShortcutHint(id, false), hint);
    assert.ok(getShortcutLegend(['world']).some((item) => item.id === id && item.hint === hint));
  }

  assert.ok(overlay.includes('onPerspectiveShortcut'));
  assert.ok(overlay.includes("window.addEventListener('keydown', onPerspectiveShortcut, true)"));
  assert.ok(overlay.includes('NOCTURNE_MASTERPLAN_TRAVEL_EVENT'));
  assert.equal(retiredHud.includes('onPerspectiveShortcut'), false);
  assert.equal(WORLD_MOVEMENT_KEY_CODES.has('Digit1'), false);
  assert.equal(WORLD_MOVEMENT_KEY_CODES.has('Digit2'), false);
  assert.equal(WORLD_MOVEMENT_KEY_CODES.has('Digit3'), false);
});

test('camera perspective shortcuts map 1/2/3 directly and appear in the World shortcut legend', () => {
  const cases = [
    ['world.camera.first-person', 'Digit1', '1'],
    ['world.camera.third-person', 'Digit2', '2'],
    ['world.camera.orbit', 'Digit3', '3'],
  ] as const;

  for (const [id, code, hint] of cases) {
    assert.equal(matchShortcutEvent(id, { code }), true, `${id} must match ${code}`);
    assert.equal(matchShortcutEvent(id, { code, shiftKey: true }), false, `${id} must reject modifiers`);
    assert.equal(
      matchShortcutEvent(id, { code }, { disabledIds: new Set([id]) }),
      false,
      `${id} must respect the user's disabled-shortcut preference`,
    );
    assert.equal(getShortcutHint(id, false), hint);
    assert.ok(getShortcutLegend(['world']).some((item) => item.id === id && item.hint === hint));
  }

  assert.equal(WORLD_MOVEMENT_KEY_CODES.has('Digit1'), false);
  assert.equal(WORLD_MOVEMENT_KEY_CODES.has('Digit2'), false);
  assert.equal(WORLD_MOVEMENT_KEY_CODES.has('Digit3'), false);
});

test('Atlas can spawn directly at the selected public plaza and touch users can deploy the vehicle', () => {
  const overlay = readFileSync(resolve(process.cwd(), 'src/components/world/SpatialWorldOverlay.tsx'), 'utf8');

  assert.ok(overlay.includes('data-testid="atlas-spawn-outside"'));
  assert.ok(overlay.includes('spawnAtSelectedPlaza(selectedBuilding.districtId)'));
  assert.ok(overlay.includes('data-testid="atlas-enter-room-button"'));
  assert.ok(overlay.includes('data-testid="atlas-building-directory"'));
  assert.ok(overlay.includes('aria-label="Switch to hover vehicle"'));
  assert.ok(overlay.includes('NOCTURNE_TRANSFORM_EVENT'));
});

test('7. Phase 6 modified HUD & top-bar source files avoid backdrop-blur and hardcoded key walls', () => {
  const hudSrc = readFileSync(resolve(process.cwd(), 'src/components/world/UniversalRoomHud.tsx'), 'utf8');
  const topBarSrc = readFileSync(resolve(process.cwd(), 'src/components/world/UnifiedTopBar.tsx'), 'utf8');
  const surfaceSrc = readFileSync(resolve(process.cwd(), 'src/components/world/SpatialHudSurface.tsx'), 'utf8');

  assert.equal(hudSrc.includes('backdrop-blur'), false);
  assert.equal(hudSrc.includes('WASD move · Shift sprint/boost'), false);
  assert.ok(hudSrc.includes('getShortcutLegend'));
  assert.ok(topBarSrc.includes('matchShortcutEvent'));
  assert.ok(topBarSrc.includes('search-recent-locations'));
  assert.ok(topBarSrc.includes('search-pinned-workstations'));
  assert.equal(surfaceSrc.includes('WASD move · Drag outside to look'), false);
});

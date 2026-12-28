import test from 'node:test';
import assert from 'node:assert/strict';
import {
  DISPLAY_EXCLUDED_ROOM_IDS,
  WORLD_DISPLAY_REGISTRY,
  getWorldDisplayForRoom,
  getWorldDisplayForUrl,
  resolveWorldDisplayRoute,
  validateWorldDisplayRegistry,
} from './worldDisplayRegistry';
import { WorldDisplayController } from './worldDisplayController';
import { NOCTURNE_ENDPOINT_ROOMS } from './nocturneEndpointRegistry';

test('World Display Registry passes complete self-validation across all applicable rooms', () => {
  const report = validateWorldDisplayRegistry();
  assert.equal(report.valid, true, report.errors.join('\n'));
  assert.equal(
    report.displayCount,
    NOCTURNE_ENDPOINT_ROOMS.length - DISPLAY_EXCLUDED_ROOM_IDS.size,
  );
  assert.equal(report.errors.length, 0);
});

test('Every registered display has a unique ID, valid room reference, and safe concrete route', () => {
  const ids = new Set<string>();
  const rooms = new Set<string>();

  for (const display of WORLD_DISPLAY_REGISTRY) {
    assert.equal(ids.has(display.id), false, `duplicate id: ${display.id}`);
    ids.add(display.id);
    assert.equal(rooms.has(display.roomId), false, `duplicate room: ${display.roomId}`);
    rooms.add(display.roomId);

    assert.equal(display.interaction.action, 'open-workspace');
    assert.equal(display.interaction.enabled, true);
    assert.ok(display.destination.concreteRoute.startsWith('/'));
    assert.equal(display.destination.concreteRoute.startsWith('//'), false);
    assert.equal(display.destination.concreteRoute.includes(':slug'), false);
    assert.equal(display.destination.concreteRoute.includes(':username'), false);
  }
});

test('URL resolution maps concrete, query-driven, aliased, and parameterized routes to the right display', () => {
  const discover = getWorldDisplayForUrl('/discover');
  assert.ok(discover);
  assert.equal(discover.roomId, 'pd-discovery-gallery');
  assert.equal(discover.appearance.displayType, 'gallery-panel');

  const taskStatus = getWorldDisplayForUrl('/dashboard', '?status=in_review');
  assert.ok(taskStatus);
  assert.equal(taskStatus.roomId, 'tc-review-territory');
  assert.equal(taskStatus.destination.params.status, 'in_review');

  const projectTasks = getWorldDisplayForUrl('/projects/kestrel-spatial-engine', '?tab=tasks');
  assert.ok(projectTasks);
  assert.equal(projectTasks.roomId, 'pd-project-tasks');
  assert.equal(
    resolveWorldDisplayRoute(projectTasks, { pathParams: { slug: 'kestrel-spatial-engine' } }),
    '/projects/kestrel-spatial-engine?tab=tasks',
  );
  assert.equal(
    resolveWorldDisplayRoute(projectTasks),
    '/discover',
  );

  const walletDp = getWorldDisplayForUrl('/wallet', '?section=dp');
  assert.ok(walletDp);
  assert.equal(walletDp.roomId, 'ex-dp-ledger');

  const academyLabs = getWorldDisplayForUrl('/academy/labs');
  assert.ok(academyLabs);
  assert.equal(academyLabs.roomId, 'ac-labs');

  const admin = getWorldDisplayForUrl('/admin');
  assert.ok(admin);
  assert.equal(admin.destination.requiresAuth, true);
  assert.equal(admin.appearance.displayType, 'ops-telemetry');

  // Home courtyard intentionally excluded from wall portal anchors
  assert.equal(getWorldDisplayForRoom('cn-arrival-atrium'), null);
});

test('WorldDisplayController handles hover, focus, selection, debounce, workspace close, and switching displays cleanly', () => {
  let clock = 1000;
  const ctrl = new WorldDisplayController({ activationCooldownMs: 300, now: () => clock });
  const selectedEvents: string[] = [];
  const cameraEvents: string[] = [];
  const openEvents: string[] = [];
  const closeEvents: Array<string | null> = [];
  const visualTransitions: string[] = [];

  ctrl.onSelect((e) => selectedEvents.push(`${e.display.id}:${e.route}:${e.source}`));
  ctrl.onCameraRequest((r) => cameraEvents.push(`${r.displayId}:${r.cameraPreset}`));
  ctrl.onWorkspaceOpen((r) => openEvents.push(r.route));
  ctrl.onWorkspaceClose((r) => closeEvents.push(r.displayId));
  ctrl.onVisualStateChange((id, state) => visualTransitions.push(`${id}=${state}`));

  const discoverId = getWorldDisplayForRoom('pd-discovery-gallery')!.id;
  const dashboardId = getWorldDisplayForRoom('tc-workflow-court')!.id;

  ctrl.setHovered(discoverId);
  assert.equal(ctrl.getVisualState(discoverId), 'hover');

  ctrl.setFocused(discoverId);
  assert.equal(ctrl.getVisualState(discoverId), 'focus');

  // First activation succeeds
  const first = ctrl.selectDisplay(discoverId, { source: 'pointer' });
  assert.ok(first);
  assert.equal(first.route, '/discover');
  assert.equal(ctrl.getVisualState(discoverId), 'activating');

  // Rapid duplicate tap within cooldown is ignored
  clock += 120;
  const dup = ctrl.selectDisplay(discoverId, { source: 'touch' });
  assert.equal(dup, null);
  assert.equal(selectedEvents.length, 1);

  // Rapid cross-display click while discoverId is still actively transitioning is rejected
  clock += 50;
  assert.equal(ctrl.selectDisplay(dashboardId, { source: 'keyboard' }), null);
  assert.equal(ctrl.getVisualState(discoverId), 'activating');
  assert.equal(ctrl.getVisualState(dashboardId), 'idle');
  assert.equal(selectedEvents.length, 1);

  // Once discoverId settles to 'selected', switching to a different display transitions cleanly
  ctrl.markSelected(discoverId);
  assert.equal(ctrl.getVisualState(discoverId), 'selected');
  const second = ctrl.selectDisplay(dashboardId, { source: 'keyboard' });
  assert.ok(second);
  assert.equal(second.route, '/dashboard');
  assert.equal(ctrl.getVisualState(discoverId), 'focus');
  assert.equal(ctrl.getVisualState(dashboardId), 'activating');
  assert.equal(selectedEvents.length, 2);
  assert.equal(cameraEvents.length, 2);
  assert.equal(openEvents.length, 2);

  // Closing workspace clears active & selected cleanly
  ctrl.closeWorkspace();
  assert.equal(ctrl.getSnapshot().activeDisplayId, null);
  assert.equal(ctrl.getSnapshot().selectedDisplayId, null);
  assert.deepEqual(closeEvents, [dashboardId]);

  // Dispose removes all listeners and resets state
  ctrl.dispose();
  assert.ok(ctrl.selectDisplay(discoverId));
  assert.equal(selectedEvents.length, 2);
  assert.ok(visualTransitions.length > 0);
});

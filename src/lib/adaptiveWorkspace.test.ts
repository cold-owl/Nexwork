import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  computeWorkspaceContainerHeightPx,
  createViewportMetrics,
  getActivePresentationSlot,
  isEditableEventTarget,
  resolveAdaptiveWorkspaceLayout,
  resolveAdaptiveWorkspacePresentation,
  resolveWorkspaceEscapeAction,
  resolveWorkspaceIdentity,
  resolveWorkspaceSource,
  shouldSuspendWorldInput,
} from './adaptiveWorkspace';
import { PortalTransitionController } from './portalTransitionController';
import { getWorldDisplayForRoom } from './worldDisplayRegistry';

test('1. Strictly one authoritative route tree and presentation slot is active at any time', () => {
  const home = getActivePresentationSlot({
    isHomeHub: true,
    isProjectSanctuary: false,
    viewMode: 'overview',
    workspaceMode: 'explore',
    hudHidden: false,
  });
  assert.equal(home, 'courtyard-overlay');

  const sanctuary = getActivePresentationSlot({
    isHomeHub: false,
    isProjectSanctuary: true,
    viewMode: 'district',
    workspaceMode: 'destination',
    hudHidden: false,
  });
  assert.equal(sanctuary, 'sanctuary-overlay');

  const workspace = getActivePresentationSlot({
    isHomeHub: false,
    isProjectSanctuary: false,
    viewMode: 'district',
    workspaceMode: 'destination',
    hudHidden: false,
  });
  assert.equal(workspace, 'adaptive-workspace');

  const worldOnly = getActivePresentationSlot({
    isHomeHub: false,
    isProjectSanctuary: false,
    viewMode: 'district',
    workspaceMode: 'explore',
    hudHidden: false,
  });
  assert.equal(worldOnly, 'none');

  // Verify App.tsx mounts strictly one <Routes> block inside one <AppLayout>
  const appSrc = readFileSync(new URL('../App.tsx', import.meta.url), 'utf8');
  assert.equal((appSrc.match(/<Routes\b/g) ?? []).length, 1);
  assert.equal((appSrc.match(/<AppLayout\b/g) ?? []).length, 1);
  assert.equal((appSrc.match(/<Outlet\b/g) ?? []).length, 0);
});

test('2. Workspace opening, portal handoff, and closing preserve route and return cleanly', () => {
  const display = getWorldDisplayForRoom('pd-discovery-gallery');
  assert.ok(display);
  const ctrl = new PortalTransitionController();

  const originPose = {
    position: { x: 10, y: 1.7, z: -20 },
    target: { x: 10, y: 2.0, z: -30 },
    fov: 60,
    floorY: 0,
    roomId: display.roomId,
    districtId: display.districtId,
    presetId: 'free' as const,
  };
  const tx = ctrl.beginOpen({ displayId: display.id, originPose, reducedMotion: true });
  assert.ok(tx !== null);
  assert.equal(resolveWorkspaceSource('preparing', display.id), 'portal');
  assert.equal(
    resolveWorkspaceIdentity({
      routeTitle: 'Projects',
      routeRoomName: 'Project Discovery Gallery',
      routeDistrictId: 'project-district',
      routeBayLabel: 'Titanium Pavilion',
      routeAccentHex: '#22d3ee',
      portalState: 'preparing',
      portalDisplayId: display.id,
      portalRoomId: display.roomId,
      portalDistrictId: display.districtId,
      portalTitle: 'Project Discovery',
      portalSectorCode: 'SEC-PD',
      portalAccentHex: '#22d3ee',
    }).source,
    'portal',
  );
  assert.equal(resolveWorkspaceSource(ctrl.getSnapshot().state, ctrl.getSnapshot().displayId), 'portal');
  assert.equal(ctrl.markRouteReady(tx), true);
  assert.equal(ctrl.completeOpen(tx), true);

  const openIdentity = resolveWorkspaceIdentity({
    routeTitle: 'Projects',
    routeRoomName: 'Project Discovery Gallery',
    routeDistrictId: 'project-district',
    routeBayLabel: 'Titanium Pavilion',
    routeAccentHex: '#22d3ee',
    portalState: ctrl.getSnapshot().state,
    portalDisplayId: ctrl.getSnapshot().displayId,
    portalRoomId: ctrl.getSnapshot().roomId,
    portalDistrictId: ctrl.getSnapshot().districtId,
    portalTitle: ctrl.getSnapshot().title,
    portalSectorCode: ctrl.getSnapshot().sectorCode,
    portalAccentHex: ctrl.getSnapshot().accentHex,
  });
  assert.equal(openIdentity.source, 'portal');
  assert.equal(openIdentity.displayId, display.id);
  assert.ok(openIdentity.sectorCode);

  const closeTx = ctrl.beginClose({ reducedMotion: true });
  assert.ok(closeTx !== null);
  assert.equal(ctrl.getSnapshot().state, 'idle');
  ctrl.dispose();
});

test('3 & 4. Route changes while open preserve active presentation mode and drop stale portal origin cleanly', () => {
  const display = getWorldDisplayForRoom('pd-discovery-gallery');
  assert.ok(display);
  const ctrl = new PortalTransitionController();
  const tx = ctrl.beginOpen({ displayId: display.id, reducedMotion: true });
  assert.ok(tx !== null);
  ctrl.markRouteReady(tx);
  ctrl.completeOpen(tx);

  // Navigating to a sibling route drops the stale display origin while keeping workspace usable
  ctrl.syncExternalRouteChange('/tasks');
  assert.equal(ctrl.getSnapshot().state, 'idle');
  assert.equal(resolveWorkspaceSource(ctrl.getSnapshot().state, ctrl.getSnapshot().displayId), 'direct');

  // Same destination route preserves portal origin
  const tx2 = ctrl.beginOpen({ displayId: display.id, reducedMotion: true });
  assert.ok(tx2 !== null);
  ctrl.markRouteReady(tx2);
  ctrl.completeOpen(tx2);
  ctrl.syncExternalRouteChange('/discover');
  assert.equal(ctrl.getSnapshot().state, 'open');
  assert.equal(ctrl.getSnapshot().displayId, display.id);
  ctrl.dispose();
});

test('5. Desktop, tablet, and mobile presentation modes match real viewport dimensions', () => {
  const v1440 = createViewportMetrics(1440, 900);
  const v1366 = createViewportMetrics(1366, 768);
  const v1024 = createViewportMetrics(1024, 768);
  const v820 = createViewportMetrics(820, 1180, { coarsePointer: true });
  const v390 = createViewportMetrics(390, 844, { coarsePointer: true });
  const v360 = createViewportMetrics(360, 800, { coarsePointer: true });
  const vShortLandscape = createViewportMetrics(1180, 480, { coarsePointer: true });

  assert.equal(resolveAdaptiveWorkspacePresentation({ viewport: v1440, webglAvailable: true }), 'immersive');
  assert.equal(resolveAdaptiveWorkspacePresentation({ viewport: v1366, webglAvailable: true }), 'immersive');
  assert.equal(resolveAdaptiveWorkspacePresentation({ viewport: v1024, webglAvailable: true }), 'immersive');
  assert.equal(resolveAdaptiveWorkspacePresentation({ viewport: v820, webglAvailable: true }), 'adaptive');
  assert.equal(resolveAdaptiveWorkspacePresentation({ viewport: v390, webglAvailable: true }), 'focused');
  assert.equal(resolveAdaptiveWorkspacePresentation({ viewport: v360, webglAvailable: true }), 'focused');
  assert.equal(resolveAdaptiveWorkspacePresentation({ viewport: vShortLandscape, webglAvailable: true }), 'adaptive');

  const dLayout = resolveAdaptiveWorkspaceLayout({
    viewport: v1440,
    webglAvailable: true,
    reducedMotion: false,
    workspaceOpen: true,
    portalActive: false,
    source: 'direct',
  });
  assert.equal(dLayout.showSurroundingWorld, true);
  assert.equal(dLayout.suppressWorldRendering, false);
  assert.equal(dLayout.fullBleed, false);
  assert.ok(dLayout.gutterX >= 28);
  assert.ok(dLayout.maxWidthPx !== null && dLayout.maxWidthPx < 1440);

  const tLayout = resolveAdaptiveWorkspaceLayout({
    viewport: v820,
    webglAvailable: true,
    reducedMotion: false,
    workspaceOpen: true,
    portalActive: false,
    source: 'direct',
  });
  assert.equal(tLayout.mode, 'adaptive');
  assert.equal(tLayout.showSurroundingWorld, true);
  assert.ok(tLayout.gutterX < dLayout.gutterX);
  assert.ok(tLayout.controlBarHeightPx >= 40);

  const mLayout = resolveAdaptiveWorkspaceLayout({
    viewport: v390,
    webglAvailable: true,
    reducedMotion: false,
    workspaceOpen: true,
    portalActive: false,
    source: 'direct',
  });
  assert.equal(mLayout.mode, 'focused');
  assert.equal(mLayout.fullBleed, true);
  assert.equal(mLayout.gutterX, 0);
  assert.equal(mLayout.suppressWorldRendering, true);
  assert.equal(mLayout.showReturnControl, true);
});

test('6 & 7. Interaction isolation suspends world input while workspace or portal is active, never inside full 3D scenes', () => {
  assert.equal(
    shouldSuspendWorldInput({ workspaceOpen: true, portalActive: false, isFull3DScene: false }),
    true,
  );
  assert.equal(
    shouldSuspendWorldInput({ workspaceOpen: false, portalActive: true, isFull3DScene: true }),
    true,
  );
  assert.equal(
    shouldSuspendWorldInput({ workspaceOpen: false, portalActive: false, isFull3DScene: false }),
    false,
  );
  assert.equal(
    shouldSuspendWorldInput({ workspaceOpen: true, portalActive: false, isFull3DScene: true }),
    false,
  );

  // Form inputs, textareas, selects, and contentEditable editors never leak shortcuts
  assert.equal(isEditableEventTarget({ tagName: 'input' }), true);
  assert.equal(isEditableEventTarget({ tagName: 'TEXTAREA' }), true);
  assert.equal(isEditableEventTarget({ tagName: 'SELECT' }), true);
  assert.equal(isEditableEventTarget({ tagName: 'DIV', isContentEditable: true }), true);
  assert.equal(isEditableEventTarget({ tagName: 'BUTTON', isContentEditable: false }), false);
});

test('8. Escape key policy respects editors, dialogs, defaultPrevented, and portal priority', () => {
  assert.equal(
    resolveWorkspaceEscapeAction({
      key: 'Escape',
      workspaceOpen: true,
      portalActive: false,
      isEditable: false,
      hasOpenDialog: false,
    }),
    'close-workspace',
  );
  assert.equal(
    resolveWorkspaceEscapeAction({
      key: 'Escape',
      workspaceOpen: true,
      portalActive: true,
      isEditable: false,
      hasOpenDialog: false,
    }),
    'cancel-portal',
  );
  assert.equal(
    resolveWorkspaceEscapeAction({
      key: 'Escape',
      workspaceOpen: true,
      portalActive: false,
      isEditable: true,
      hasOpenDialog: false,
    }),
    'none',
  );
  assert.equal(
    resolveWorkspaceEscapeAction({
      key: 'Escape',
      workspaceOpen: true,
      portalActive: false,
      isEditable: false,
      hasOpenDialog: true,
    }),
    'none',
  );
  assert.equal(
    resolveWorkspaceEscapeAction({
      key: 'Escape',
      workspaceOpen: true,
      portalActive: false,
      isEditable: false,
      hasOpenDialog: false,
      defaultPrevented: true,
    }),
    'none',
  );
  assert.equal(
    resolveWorkspaceEscapeAction({
      key: 'Enter',
      workspaceOpen: true,
      portalActive: false,
      isEditable: false,
      hasOpenDialog: false,
    }),
    'none',
  );
});

test('9. Direct URL loading resolves clean non-portal workspace identity without forcing animation', () => {
  const identity = resolveWorkspaceIdentity({
    routeTitle: 'Tasks',
    routeRoomName: 'Task Kanban Court',
    routeDistrictId: 'task-court',
    routeBayLabel: 'Workflow Citadel',
    routeAccentHex: '#8b5cf6',
    portalState: 'idle',
    portalDisplayId: null,
    portalRoomId: null,
    portalDistrictId: null,
    portalTitle: '',
    portalSectorCode: '',
    portalAccentHex: '',
  });
  assert.equal(identity.source, 'direct');
  assert.equal(identity.displayId, null);
  assert.equal(identity.sectorCode, null);
  assert.equal(identity.title, 'Tasks');
  assert.equal(identity.accentHex, '#8b5cf6');
});

test('10. Resize, orientation change, and virtual keyboard dynamically adjust container height safely', () => {
  const normalMobile = createViewportMetrics(390, 844, { visualHeight: 844 });
  assert.equal(normalMobile.portrait, true);
  assert.equal(normalMobile.keyboardOpen, false);
  assert.equal(computeWorkspaceContainerHeightPx(normalMobile), 800);

  // Virtual keyboard shrinks visual viewport by 310px
  const keyboardMobile = createViewportMetrics(390, 844, { visualHeight: 534, visualOffsetTop: 0 });
  assert.equal(keyboardMobile.keyboardOpen, true);
  assert.equal(computeWorkspaceContainerHeightPx(keyboardMobile), 490);

  // Rotated to landscape tablet/phone
  const landscape = createViewportMetrics(844, 390, { visualHeight: 390 });
  assert.equal(landscape.portrait, false);
  assert.equal(resolveAdaptiveWorkspacePresentation({ viewport: landscape, webglAvailable: true }), 'adaptive');
  assert.equal(computeWorkspaceContainerHeightPx(landscape), 346);
});

test('11 & 12. Reduced-motion and WebGL-unavailable fallbacks remain fully functional and accessible', () => {
  const desktop = createViewportMetrics(1440, 900);
  const reduced = resolveAdaptiveWorkspaceLayout({
    viewport: desktop,
    webglAvailable: true,
    reducedMotion: true,
    workspaceOpen: true,
    portalActive: false,
    source: 'direct',
  });
  assert.equal(reduced.reducedMotion, true);
  assert.equal(reduced.mode, 'immersive');

  const noWebgl = resolveAdaptiveWorkspaceLayout({
    viewport: desktop,
    webglAvailable: false,
    reducedMotion: false,
    workspaceOpen: true,
    portalActive: false,
    source: 'direct',
  });
  assert.equal(noWebgl.mode, 'focused');
  assert.equal(noWebgl.fullBleed, true);
  assert.equal(noWebgl.suppressWorldRendering, true);
  assert.equal(noWebgl.showReturnControl, false);
  assert.equal(noWebgl.showSurroundingWorld, false);

  // Mobile lite World: WebGL unavailable, physical lite map navigation IS available
  const mobileLite = resolveAdaptiveWorkspaceLayout({
    viewport: createViewportMetrics(390, 844, { coarsePointer: true }),
    webglAvailable: false,
    worldNavigationAvailable: true,
    reducedMotion: false,
    workspaceOpen: true,
    portalActive: false,
    source: 'direct',
  });
  assert.equal(mobileLite.mode, 'focused');
  assert.equal(mobileLite.fullBleed, true);
  assert.equal(mobileLite.showReturnControl, true);
  assert.equal(mobileLite.controlBarHeightPx, 44);
});

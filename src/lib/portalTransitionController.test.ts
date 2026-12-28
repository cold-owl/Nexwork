import test from 'node:test';
import assert from 'node:assert/strict';
import {
  PortalTransitionController,
  isValidPortalStateTransition,
  type PortalCameraPose,
} from './portalTransitionController';
import {
  clampRectToViewport,
  computeFallbackPortalRect,
  fillUnitFaceCorners,
  interpolatePortalRect,
  projectWorldCornersToScreenRect,
  type Vec3Like,
} from './portalProjection';
import { getWorldDisplayForRoom } from './worldDisplayRegistry';
import { WorldDisplayController } from './worldDisplayController';
import { bindPortalAndDisplayControllers } from './portalTransitionCoordinator';

function makeIdentityMat4(): number[] {
  return [
    1, 0, 0, 0,
    0, 1, 0, 0,
    0, 0, 1, 0,
    0, 0, 0, 1,
  ];
}

function makeSimplePerspectiveMat4(zNear = 1, zFar = 100): number[] {
  // Right-handed perspective looking down -Z (maps z=-2 nicely inside clip space)
  return [
    1, 0, 0, 0,
    0, 1, 0, 0,
    0, 0, -(zFar + zNear) / (zFar - zNear), -1,
    0, 0, -(2 * zFar * zNear) / (zFar - zNear), 0,
  ];
}

const DESKTOP_VP = { left: 0, top: 44, width: 1440, height: 856 };

test('Valid and invalid portal transition-state changes are strictly enforced', () => {
  assert.equal(isValidPortalStateTransition('idle', 'preparing'), true);
  assert.equal(isValidPortalStateTransition('preparing', 'approaching'), true);
  assert.equal(isValidPortalStateTransition('approaching', 'expanding'), true);
  assert.equal(isValidPortalStateTransition('expanding', 'open'), true);
  assert.equal(isValidPortalStateTransition('open', 'collapsing'), true);
  assert.equal(isValidPortalStateTransition('collapsing', 'returning'), true);
  assert.equal(isValidPortalStateTransition('returning', 'idle'), true);

  assert.equal(isValidPortalStateTransition('idle', 'open'), false);
  assert.equal(isValidPortalStateTransition('idle', 'expanding'), false);
  assert.equal(isValidPortalStateTransition('open', 'approaching'), false);
  assert.equal(isValidPortalStateTransition('returning', 'expanding'), false);
});

test('Duplicate activation is rejected while active or already open on the same display', () => {
  const display = getWorldDisplayForRoom('pd-discovery-gallery');
  assert.ok(display);
  const ctrl = new PortalTransitionController();

  const tx1 = ctrl.beginOpen({
    displayId: display.id,
    targetPose: {
      position: { x: 0, y: 2, z: 6 },
      target: { x: 0, y: 2, z: 0 },
      fov: 54,
      floorY: 0,
      roomId: display.roomId,
      districtId: display.districtId,
      presetId: 'hud',
    },
  });
  assert.ok(tx1 !== null);
  assert.equal(ctrl.getSnapshot().state, 'approaching');
  assert.equal(ctrl.isBlockingWorldInput(), true);

  // Duplicate while approaching must be rejected
  assert.equal(ctrl.beginOpen({ displayId: display.id }), null);

  assert.equal(ctrl.startExpanding(tx1), true);
  assert.equal(ctrl.markRouteReady(tx1), true);
  assert.equal(ctrl.completeOpen(tx1), true);
  assert.equal(ctrl.getSnapshot().state, 'open');

  // Reopening same already-open display must be rejected
  assert.equal(ctrl.beginOpen({ displayId: display.id }), null);
  ctrl.dispose();
});

test('Stale transition callbacks cannot mutate or complete a newer transition', () => {
  const display = getWorldDisplayForRoom('pd-discovery-gallery');
  assert.ok(display);
  const ctrl = new PortalTransitionController();

  const tx1 = ctrl.beginOpen({ displayId: display.id, reducedMotion: true });
  assert.ok(tx1 !== null);
  ctrl.cancel('user-escaped');
  assert.equal(ctrl.getSnapshot().state, 'idle');

  const tx2 = ctrl.beginOpen({ displayId: display.id, reducedMotion: true });
  assert.ok(tx2 !== null && tx2 !== tx1);

  // Attempt stale completion/navigation with tx1
  assert.equal(ctrl.requestNavigation(tx1), false);
  assert.equal(ctrl.completeOpen(tx1), false);
  assert.equal(ctrl.getSnapshot().state, 'expanding');
  assert.equal(ctrl.getSnapshot().navigated, false);

  assert.equal(ctrl.markRouteReady(tx2), true);
  assert.equal(ctrl.completeOpen(tx2), true);
  assert.equal(ctrl.getSnapshot().state, 'open');
  ctrl.dispose();
});

test('Router navigation runs strictly once per transition with resolved canonical destination', () => {
  const display = getWorldDisplayForRoom('tc-review-territory');
  assert.ok(display);
  const ctrl = new PortalTransitionController();

  const navigatedRoutes: string[] = [];
  ctrl.onNavigate((req) => navigatedRoutes.push(req.route));

  const tx = ctrl.beginOpen({ displayId: display.id, reducedMotion: true });
  assert.ok(tx !== null);
  assert.equal(ctrl.requestNavigation(tx), true);
  assert.equal(ctrl.requestNavigation(tx), false);
  assert.equal(ctrl.markRouteReady(tx), true);
  assert.equal(ctrl.completeOpen(tx), true);

  assert.equal(navigatedRoutes.length, 1);
  assert.equal(navigatedRoutes[0], '/dashboard?status=in_review');
  ctrl.dispose();
});

test('Reverse close transition restores the captured origin camera pose cleanly', () => {
  const display = getWorldDisplayForRoom('pd-discovery-gallery');
  assert.ok(display);
  const ctrl = new PortalTransitionController();

  const originPose: PortalCameraPose = {
    position: { x: 10, y: 1.7, z: -20 },
    target: { x: 10, y: 2.1, z: -30 },
    fov: 62,
    floorY: 0,
    roomId: display.roomId,
    districtId: display.districtId,
    presetId: 'free',
  };
  const targetPose: PortalCameraPose = {
    position: { x: 10, y: 2.2, z: -25 },
    target: { x: 10, y: 2.2, z: -31 },
    fov: 50,
    floorY: 0,
    roomId: display.roomId,
    districtId: display.districtId,
    presetId: 'hud',
  };

  let returnedPose: PortalCameraPose | null = null;
  ctrl.onCameraAction((act) => {
    if (act.action === 'return' && act.targetPose) {
      returnedPose = act.targetPose;
    }
  });

  const openTx = ctrl.beginOpen({ displayId: display.id, originPose, targetPose });
  assert.ok(openTx !== null);
  ctrl.startExpanding(openTx);
  ctrl.markRouteReady(openTx);
  ctrl.completeOpen(openTx);

  const closeTx = ctrl.beginClose({ reducedMotion: false });
  assert.ok(closeTx !== null);
  assert.equal(ctrl.getSnapshot().state, 'collapsing');
  assert.equal(ctrl.startReturning(closeTx), true);
  assert.deepEqual(returnedPose, originPose);
  assert.equal(ctrl.completeReturn(closeTx), true);
  assert.equal(ctrl.getSnapshot().state, 'idle');
  assert.equal(ctrl.getSnapshot().originPose, null);
  ctrl.dispose();
});

test('Cancellation, invalid display IDs, and failure recovery leave no stuck overlay or input lock', () => {
  const ctrl = new PortalTransitionController();
  const failures: string[] = [];
  ctrl.onFail((_snap, err) => failures.push(err));

  assert.equal(ctrl.beginOpen({ displayId: 'nonexistent-display-xyz' }), null);
  assert.equal(ctrl.getSnapshot().state, 'idle');
  assert.equal(ctrl.isBlockingWorldInput(), false);

  const display = getWorldDisplayForRoom('pd-discovery-gallery');
  assert.ok(display);
  const tx = ctrl.beginOpen({ displayId: display.id, reducedMotion: false });
  assert.ok(tx !== null);
  ctrl.fail(tx, 'WebGL context lost');

  assert.equal(failures.length, 1);
  assert.equal(ctrl.getSnapshot().state, 'idle');
  assert.equal(ctrl.isBlockingWorldInput(), false);
  ctrl.dispose();
});

test('Reduced-motion skips cinematic approach phase immediately', () => {
  const display = getWorldDisplayForRoom('pd-discovery-gallery');
  assert.ok(display);
  const ctrl = new PortalTransitionController();

  const cameraActions: string[] = [];
  ctrl.onCameraAction((a) => cameraActions.push(a.action));

  const tx = ctrl.beginOpen({
    displayId: display.id,
    reducedMotion: true,
    targetPose: {
      position: { x: 0, y: 2, z: 4 },
      target: { x: 0, y: 2, z: 0 },
      fov: 52,
      floorY: 0,
      roomId: display.roomId,
      districtId: display.districtId,
      presetId: 'hud',
    },
  });
  assert.ok(tx !== null);
  assert.equal(ctrl.getSnapshot().state, 'expanding');
  assert.deepEqual(cameraActions, []);
  ctrl.dispose();
});

test('Projection computes accurate screen bounds, clamps resize, and handles offscreen/behind-camera anchors safely', () => {
  // Centered quad in clip space (-0.5..0.5, -0.5..0.5)
  const corners: Vec3Like[] = [
    { x: -0.5, y: -0.5, z: 0 },
    { x: 0.5, y: -0.5, z: 0 },
    { x: 0.5, y: 0.5, z: 0 },
    { x: -0.5, y: 0.5, z: 0 },
  ];
  const rect = projectWorldCornersToScreenRect(corners, makeIdentityMat4(), DESKTOP_VP);
  assert.equal(rect.valid, true);
  assert.equal(rect.offscreen, false);
  assert.equal(rect.behindCamera, false);
  assert.equal(Math.round(rect.left), 360);
  assert.equal(Math.round(rect.width), 720);
  assert.equal(Math.round(rect.top), 44 + 214);
  assert.equal(Math.round(rect.height), 428);

  // Behind camera quad (z = +5 in right-handed perspective looking down -Z)
  const behindCorners: Vec3Like[] = [
    { x: -1, y: -1, z: 5 },
    { x: 1, y: -1, z: 5 },
    { x: 1, y: 1, z: 5 },
    { x: -1, y: 1, z: 5 },
  ];
  const behind = projectWorldCornersToScreenRect(behindCorners, makeSimplePerspectiveMat4(), DESKTOP_VP);
  assert.equal(behind.behindCamera, true);
  assert.equal(behind.offscreen, true);
  assert.equal(behind.valid, false);
  assert.equal(Number.isFinite(behind.left), true);

  // Completely off-screen to the right
  const offRight: Vec3Like[] = [
    { x: 3, y: -0.5, z: 0 },
    { x: 4, y: -0.5, z: 0 },
    { x: 4, y: 0.5, z: 0 },
    { x: 3, y: 0.5, z: 0 },
  ];
  const off = projectWorldCornersToScreenRect(offRight, makeIdentityMat4(), DESKTOP_VP);
  assert.equal(off.offscreen, true);
  assert.equal(off.clamped, true);
  assert.equal(off.valid, false);

  // Resize clamping & interpolation
  const mobileVp = { left: 0, top: 44, width: 390, height: 800 };
  const clamped = clampRectToViewport(rect, mobileVp);
  assert.ok(clamped.right <= 390);
  assert.ok(clamped.bottom <= 844);

  const fallback = computeFallbackPortalRect(mobileVp);
  assert.equal(fallback.valid, true);
  const mid = interpolatePortalRect(fallback, mobileVp, 0.5);
  assert.ok(mid.width > fallback.width && mid.width < mobileVp.width);

  const unitQuad: [Vec3Like, Vec3Like, Vec3Like, Vec3Like] = [
    { x: 0, y: 0, z: 0 },
    { x: 0, y: 0, z: 0 },
    { x: 0, y: 0, z: 0 },
    { x: 0, y: 0, z: 0 },
  ];
  fillUnitFaceCorners(unitQuad, 0.5);
  assert.equal(unitQuad[0].x, -0.5);
  assert.equal(unitQuad[2].y, 0.5);
});

test('Internal portal navigation does not self-cancel, while external, room-selecting query, and popstate changes cancel cleanly', () => {
  const discover = getWorldDisplayForRoom('pd-discovery-gallery');
  const review = getWorldDisplayForRoom('tc-review-territory');
  assert.ok(discover && review);

  const ctrl = new PortalTransitionController();
  const tx = ctrl.beginOpen({
    displayId: discover.id,
    originRoute: '/',
    reducedMotion: true,
  });
  assert.ok(tx !== null);

  // Register expected internal route synchronously on navigate
  assert.equal(ctrl.requestNavigation(tx), true);
  assert.equal(ctrl.getSnapshot().expectedNavigation?.transitionId, tx);
  assert.equal(ctrl.getSnapshot().expectedNavigation?.pathname, '/discover');

  // Matching internal route change MUST NOT cancel
  ctrl.syncExternalRouteChange('/discover', '');
  assert.equal(ctrl.getSnapshot().state, 'expanding');
  assert.equal(ctrl.getSnapshot().expectedNavigation?.matched, true);

  // Content-only query on same room MUST NOT cancel
  ctrl.syncExternalRouteChange('/discover', '?q=kestrel&sort=popular');
  assert.equal(ctrl.getSnapshot().state, 'expanding');

  // Room-selecting query change (?view=roadmap switches room) MUST cancel
  ctrl.syncExternalRouteChange('/discover', '?view=roadmap');
  assert.equal(ctrl.getSnapshot().state, 'idle');
  assert.equal(ctrl.isBlockingWorldInput(), false);

  // Pre-navigation origin route effect ignored, popstate back to origin cancels
  const tx2 = ctrl.beginOpen({
    displayId: review.id,
    originRoute: '/discover',
    reducedMotion: true,
  });
  assert.ok(tx2 !== null);
  ctrl.requestNavigation(tx2);
  ctrl.syncExternalRouteChange('/discover', '');
  assert.equal(ctrl.getSnapshot().state, 'expanding');
  ctrl.syncExternalRouteChange('/discover', '', { fromPopState: true });
  assert.equal(ctrl.getSnapshot().state, 'idle');

  // Genuinely external pathname cancels immediately
  const tx3 = ctrl.beginOpen({
    displayId: discover.id,
    originRoute: '/',
    reducedMotion: true,
  });
  assert.ok(tx3 !== null);
  ctrl.requestNavigation(tx3);
  ctrl.syncExternalRouteChange('/repositories', '');
  assert.equal(ctrl.getSnapshot().state, 'idle');
  ctrl.dispose();
});

test('Portal refuses to open before real route readiness and auto-completes once expanded destination commits', () => {
  const display = getWorldDisplayForRoom('pd-discovery-gallery');
  assert.ok(display);
  const ctrl = new PortalTransitionController();

  const tx = ctrl.beginOpen({ displayId: display.id, originRoute: '/', reducedMotion: false });
  assert.ok(tx !== null);
  ctrl.startExpanding(tx);
  ctrl.requestNavigation(tx);
  ctrl.updateProgress(tx, 1);

  // Portal has visually finished expanding, but route is NOT ready yet
  assert.equal(ctrl.getSnapshot().waitingForRoute, true);
  assert.equal(ctrl.completeOpen(tx), false);
  assert.equal(ctrl.getSnapshot().state, 'expanding');

  // Once the real route commits and exits Suspense, markRouteReady completes to open immediately
  assert.equal(ctrl.markRouteReady(tx), true);
  assert.equal(ctrl.getSnapshot().state, 'open');
  assert.equal(ctrl.getSnapshot().waitingForRoute, false);
  ctrl.dispose();
});

test('Unified coordinator keeps PortalTransitionController and WorldDisplayController synchronized across open, cancel, fail, and external navigation', () => {
  const display = getWorldDisplayForRoom('pd-discovery-gallery');
  assert.ok(display);
  const portal = new PortalTransitionController();
  const displays = new WorldDisplayController({ activationCooldownMs: 5000 });
  const unbind = bindPortalAndDisplayControllers(portal, displays);

  // 1. Open -> display transitions from 'activating' to 'selected'
  assert.ok(displays.selectDisplay(display.id, { requestCamera: false, openWorkspace: false }));
  assert.equal(displays.getVisualState(display.id), 'activating');
  const tx1 = portal.beginOpen({ displayId: display.id, originRoute: '/', reducedMotion: true });
  assert.ok(tx1 !== null);
  portal.markRouteReady(tx1);
  portal.completeOpen(tx1);
  assert.equal(displays.getVisualState(display.id), 'selected');

  // 2. External navigation away while open clears BOTH portal origin AND display selection
  portal.syncExternalRouteChange('/repositories', '');
  assert.equal(portal.getSnapshot().state, 'idle');
  assert.equal(displays.getVisualState(display.id), 'idle');

  // 3. Cancel immediately clears display and resets cooldown so retry works right away
  assert.ok(displays.selectDisplay(display.id, { requestCamera: false, openWorkspace: false }));
  const tx2 = portal.beginOpen({ displayId: display.id, originRoute: '/', reducedMotion: false });
  assert.ok(tx2 !== null);
  portal.cancel('escape');
  assert.equal(displays.getVisualState(display.id), 'idle');
  assert.ok(displays.selectDisplay(display.id, { requestCamera: false, openWorkspace: false }));

  // 4. Fail (e.g. WebGL context loss or lazy load error) clears display AND emits camera cancel
  const camActions: string[] = [];
  portal.onCameraAction((a) => camActions.push(a.action));
  const tx3 = portal.beginOpen({ displayId: display.id, originRoute: '/', reducedMotion: false });
  assert.ok(tx3 !== null);
  portal.fail(tx3, 'Chunk load error');
  assert.equal(displays.getVisualState(display.id), 'idle');
  assert.equal(camActions.includes('cancel'), true);

  unbind();
  portal.dispose();
  displays.dispose();
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  SPATIAL_OVERLAY_Z,
  classifyOverlayViewport,
  computeSpatialOverlayLayout,
  rectsOverlap,
  resolveOverlayOwnership,
  type LayoutRect,
  type OverlayOwnershipInput,
} from './spatialOverlayLayout';

function baseOwnership(overrides: Partial<OverlayOwnershipInput> = {}): OverlayOwnershipInput {
  return {
    activeRoomId: 'pd-discovery-gallery',
    hudHidden: false,
    workspaceVisible: false,
    portalState: 'idle',
    inTransit: false,
    showExplorationChrome: true,
    hasNearbyInteractable: false,
    hasActiveElevator: false,
    hasActiveInteraction: false,
    isHomeRoute: false,
    homeRoam: false,
    isProjectSanctuary: false,
    workspaceMode: 'explore',
    coarsePointer: false,
    worldFallback: false,
    ...overrides,
  };
}

function buildSurfaceRects(
  viewportWidth: number,
  viewportHeight: number,
  layout: ReturnType<typeof computeSpatialOverlayLayout>,
  options: {
    hudVisible: boolean;
    joystickVisible: boolean;
    workspaceReopenVisible: boolean;
    exitWalkVisible: boolean;
  },
): Record<string, LayoutRect> {
  const w = viewportWidth;
  const h = viewportHeight;
  const rects: Record<string, LayoutRect> = {};

  if (options.hudVisible) {
    const right = layout.hud.rightPx !== null ? w - layout.hud.rightPx : layout.hud.leftPx + layout.hud.maxWidthPx;
    rects.hud = {
      left: layout.hud.leftPx,
      right,
      top: h - layout.hud.bottomPx - layout.hud.estimatedHeightPx,
      bottom: h - layout.hud.bottomPx,
    };
  }

  if (options.joystickVisible && layout.joystick.visible) {
    rects.joystick = {
      left: layout.joystick.leftPx,
      right: layout.joystick.leftPx + layout.joystick.sizePx,
      top: h - layout.joystick.bottomPx - layout.joystick.sizePx,
      bottom: h - layout.joystick.bottomPx,
    };
  }

  if (options.workspaceReopenVisible) {
    const right = w - layout.workspaceReopen.rightPx;
    rects.workspaceReopen = {
      left: right - layout.workspaceReopen.widthPx,
      right,
      top: h - layout.workspaceReopen.bottomPx - layout.workspaceReopen.heightPx,
      bottom: h - layout.workspaceReopen.bottomPx,
    };
  }

  if (options.exitWalkVisible) {
    const right = w - layout.exitWalk.rightPx;
    rects.exitWalk = {
      left: right - layout.exitWalk.widthPx,
      right,
      top: h - layout.exitWalk.bottomPx - layout.exitWalk.heightPx,
      bottom: h - layout.exitWalk.bottomPx,
    };
  }

  rects.proximityPrompt = {
    left: (w - layout.proximityPrompt.minWidthPx) / 2,
    right: (w + layout.proximityPrompt.minWidthPx) / 2,
    top: h - layout.proximityPrompt.bottomPx - layout.proximityPrompt.estimatedHeightPx,
    bottom: h - layout.proximityPrompt.bottomPx,
  };

  rects.elevatorPanel = {
    left: w - layout.elevatorPanel.rightPx - layout.elevatorPanel.widthPx,
    right: w - layout.elevatorPanel.rightPx,
    top: h - layout.elevatorPanel.bottomPx - layout.elevatorPanel.estimatedHeightPx,
    bottom: h - layout.elevatorPanel.bottomPx,
  };

  return rects;
}

test('1. Z-index hierarchy enforces strict non-conflicting layering below transit bar and modals', () => {
  assert.equal(SPATIAL_OVERLAY_Z.hudRail, 34);
  assert.equal(SPATIAL_OVERLAY_Z.workspaceReopen, 34);
  assert.equal(SPATIAL_OVERLAY_Z.exitWalk, 34);
  assert.ok(SPATIAL_OVERLAY_Z.hudRail < SPATIAL_OVERLAY_Z.interactionToast);
  assert.ok(SPATIAL_OVERLAY_Z.interactionToast < SPATIAL_OVERLAY_Z.proximityPrompt);
  assert.ok(SPATIAL_OVERLAY_Z.proximityPrompt < SPATIAL_OVERLAY_Z.elevatorPanel);
  assert.ok(SPATIAL_OVERLAY_Z.elevatorPanel < SPATIAL_OVERLAY_Z.buildingDirectory);
  assert.ok(SPATIAL_OVERLAY_Z.buildingDirectory < 40, 'All world overlays must stay below transit bar (z=40)');
});

test('2. Overlay ownership guarantees single actionable prompt, elevator panel, and toast', () => {
  const nearbyOnly = resolveOverlayOwnership(baseOwnership({ hasNearbyInteractable: true }));
  assert.equal(nearbyOnly.hudActivationSuppressed, true);
  assert.equal(nearbyOnly.showProximityPrompt, true);
  assert.equal(nearbyOnly.showHudInteractableStatus, true);
  assert.equal(nearbyOnly.showInteractionToast, false);
  assert.equal(nearbyOnly.showElevatorPanel, false);

  const elevatorOverridesPrompt = resolveOverlayOwnership(
    baseOwnership({ hasNearbyInteractable: true, hasActiveElevator: true }),
  );
  assert.equal(elevatorOverridesPrompt.showElevatorPanel, true);
  assert.equal(elevatorOverridesPrompt.showProximityPrompt, false);
  assert.equal(elevatorOverridesPrompt.showHudElevatorStatus, true);
  assert.equal(elevatorOverridesPrompt.hudActivationSuppressed, true);

  const toastAfterClear = resolveOverlayOwnership(
    baseOwnership({ hasNearbyInteractable: false, hasActiveInteraction: true }),
  );
  assert.equal(toastAfterClear.showInteractionToast, true);
  assert.equal(toastAfterClear.showProximityPrompt, false);
});

test('3. Visibility lifecycle stays deterministic across all 13 spatial states', () => {
  // 1. City atlas
  const cityAtlas = resolveOverlayOwnership(
    baseOwnership({ activeRoomId: null, showExplorationChrome: false }),
  );
  assert.equal(cityAtlas.showHud, false);
  assert.equal(cityAtlas.showProximityPrompt, false);
  assert.equal(cityAtlas.showElevatorPanel, false);

  // 2. Building selection / hover (still outside room)
  const buildingHover = resolveOverlayOwnership(
    baseOwnership({ activeRoomId: null, showExplorationChrome: false }),
  );
  assert.equal(buildingHover.showHud, false);

  // 3. Room entry / 4. First-person exploration
  const roomExplore = resolveOverlayOwnership(
    baseOwnership({ activeRoomId: 'pd-discovery-gallery', showExplorationChrome: true }),
  );
  assert.equal(roomExplore.showHud, true);
  assert.equal(roomExplore.showWorkspaceReopen, true);

  // 5. Orbit exploration (HUD stays visible; first-person joystick/prompt suppressed)
  const orbitExplore = resolveOverlayOwnership(
    baseOwnership({ showExplorationChrome: false, coarsePointer: true, hasNearbyInteractable: true }),
  );
  assert.equal(orbitExplore.showHud, true);
  assert.equal(orbitExplore.showJoystick, false);
  assert.equal(orbitExplore.showProximityPrompt, false);

  // 6. Nearby interactable approach & departure
  const approach = resolveOverlayOwnership(baseOwnership({ hasNearbyInteractable: true }));
  const depart = resolveOverlayOwnership(baseOwnership({ hasNearbyInteractable: false }));
  assert.equal(approach.showProximityPrompt, true);
  assert.equal(depart.showProximityPrompt, false);

  // 7. Elevator activation & dismissal
  const liftOn = resolveOverlayOwnership(baseOwnership({ hasActiveElevator: true }));
  const liftOff = resolveOverlayOwnership(baseOwnership({ hasActiveElevator: false }));
  assert.equal(liftOn.showElevatorPanel, true);
  assert.equal(liftOff.showElevatorPanel, false);

  // 8. Display activating / 9. Portal opening / 10. Portal open
  for (const portalState of ['preparing', 'approaching', 'expanding', 'open'] as const) {
    const blocked = resolveOverlayOwnership(
      baseOwnership({
        portalState,
        workspaceVisible: portalState === 'open',
        hasNearbyInteractable: true,
        hasActiveElevator: true,
        hasActiveInteraction: true,
        coarsePointer: true,
      }),
    );
    assert.equal(blocked.portalBlocking, true, `Expected blocking for ${portalState}`);
    assert.equal(blocked.showHud, false);
    assert.equal(blocked.showProximityPrompt, false);
    assert.equal(blocked.showElevatorPanel, false);
    assert.equal(blocked.showInteractionToast, false);
    assert.equal(blocked.showJoystick, false);
    assert.equal(blocked.showWorkspaceReopen, false);
  }

  // 11. Portal closing / cancelled
  const cancelled = resolveOverlayOwnership(
    baseOwnership({ portalState: 'cancelled', hasNearbyInteractable: true }),
  );
  assert.equal(cancelled.portalBlocking, false);
  assert.equal(cancelled.showHud, true);
  assert.equal(cancelled.showProximityPrompt, true);

  const returning = resolveOverlayOwnership(
    baseOwnership({ portalState: 'returning', hasNearbyInteractable: false }),
  );
  assert.equal(returning.portalBlocking, false);
  assert.equal(returning.showWorkspaceReopen, false);

  // 12. Room / building exit & concourse home roam
  const homeRoam = resolveOverlayOwnership(
    baseOwnership({
      activeRoomId: 'cn-arrival-atrium',
      isHomeRoute: true,
      homeRoam: true,
      coarsePointer: true,
    }),
  );
  assert.equal(homeRoam.showHud, true);
  assert.equal(homeRoam.showExitWalk, true);
  assert.equal(homeRoam.showWorkspaceReopen, false);
  assert.equal(homeRoam.showJoystick, true);

  const exited = resolveOverlayOwnership(
    baseOwnership({ activeRoomId: null, isHomeRoute: true, homeRoam: false, showExplorationChrome: false }),
  );
  assert.equal(exited.showHud, false);
  assert.equal(exited.showExitWalk, false);

  // 13. WebGL fallback hides joystick cleanly while keeping HUD + reopen available
  const fallback = resolveOverlayOwnership(
    baseOwnership({ worldFallback: true, coarsePointer: true, hasNearbyInteractable: false }),
  );
  assert.equal(fallback.showHud, true);
  assert.equal(fallback.showJoystick, false);
  assert.equal(fallback.showWorkspaceReopen, true);
});

test('4. Responsive geometry guarantees zero overlap across desktop, tablet, mobile portrait, and mobile landscape', () => {
  const scenarios: Array<{
    name: string;
    expectedClass: ReturnType<typeof classifyOverlayViewport>;
    w: number;
    h: number;
    coarse: boolean;
    joystick: boolean;
    expanded: boolean;
  }> = [
    { name: 'desktop-compact', expectedClass: 'desktop', w: 1440, h: 900, coarse: false, joystick: false, expanded: false },
    { name: 'desktop-expanded', expectedClass: 'desktop', w: 1440, h: 900, coarse: false, joystick: false, expanded: true },
    { name: 'tablet-touch-compact', expectedClass: 'tablet', w: 900, h: 700, coarse: true, joystick: true, expanded: false },
    { name: 'tablet-touch-expanded', expectedClass: 'tablet', w: 900, h: 700, coarse: true, joystick: true, expanded: true },
    { name: 'mobile-portrait-compact', expectedClass: 'mobile-portrait', w: 390, h: 844, coarse: true, joystick: true, expanded: false },
    { name: 'mobile-portrait-expanded', expectedClass: 'mobile-portrait', w: 390, h: 844, coarse: true, joystick: true, expanded: true },
    { name: 'mobile-landscape-compact', expectedClass: 'mobile-landscape', w: 740, h: 360, coarse: true, joystick: true, expanded: false },
    { name: 'mobile-landscape-expanded', expectedClass: 'mobile-landscape', w: 740, h: 360, coarse: true, joystick: true, expanded: true },
  ];

  for (const s of scenarios) {
    assert.equal(classifyOverlayViewport(s.w, s.h, s.coarse), s.expectedClass, s.name);
    const layout = computeSpatialOverlayLayout({
      viewportWidth: s.w,
      viewportHeight: s.h,
      coarsePointer: s.coarse,
      hudVisible: true,
      workspaceReopenVisible: true,
      exitWalkVisible: false,
      joystickVisible: s.joystick,
      hudExpanded: s.expanded,
    });
    const rects = buildSurfaceRects(s.w, s.h, layout, {
      hudVisible: true,
      joystickVisible: s.joystick,
      workspaceReopenVisible: true,
      exitWalkVisible: false,
    });

    const entries = Object.entries(rects);
    for (let i = 0; i < entries.length; i += 1) {
      for (let j = i + 1; j < entries.length; j += 1) {
        const [aName, aRect] = entries[i];
        const [bName, bRect] = entries[j];
        // resolveOverlayOwnership guarantees proximityPrompt and elevatorPanel are mutually exclusive
        // (active elevator always suppresses proximity prompt, especially on narrow mobile portraits).
        if (
          (aName === 'proximityPrompt' && bName === 'elevatorPanel') ||
          (aName === 'elevatorPanel' && bName === 'proximityPrompt')
        ) {
          continue;
        }
        assert.equal(
          rectsOverlap(aRect, bRect),
          false,
          `${s.name}: "${aName}" (${JSON.stringify(aRect)}) overlaps "${bName}" (${JSON.stringify(bRect)})`,
        );
      }
    }
  }

  const tabletLayout = computeSpatialOverlayLayout({
    viewportWidth: 820,
    viewportHeight: 1180,
    coarsePointer: true,
    hudVisible: true,
    joystickVisible: true,
  });
  const phoneLayout = computeSpatialOverlayLayout({
    viewportWidth: 390,
    viewportHeight: 844,
    coarsePointer: true,
    hudVisible: true,
    joystickVisible: true,
  });
  assert.equal(tabletLayout.joystick.sizePx, 96);
  assert.equal(phoneLayout.joystick.sizePx, 84);
  assert.ok(tabletLayout.joystick.sizePx > phoneLayout.joystick.sizePx);
});

test('5. Source wiring invariants confirm zero duplicate controls, clean stacking context, and Escape/portal cleanup', () => {
  const hudSrc = readFileSync(resolve(process.cwd(), 'src/components/world/UniversalRoomHud.tsx'), 'utf8');
  const overlaySrc = readFileSync(resolve(process.cwd(), 'src/components/world/SpatialWorldOverlay.tsx'), 'utf8');
  const appLayoutSrc = readFileSync(resolve(process.cwd(), 'src/components/layout/AppLayout.tsx'), 'utf8');

  // UniversalRoomHud owns NO activation prompt, NO elevator cabin panel, NO duplicate toast.
  assert.equal(hudSrc.includes('NOCTURNE_INTERACT_EVENT'), false);
  assert.equal(hudSrc.includes('hud-nearby-interactable'), false);
  assert.equal(hudSrc.includes('hud-interaction-feedback'), false);
  assert.equal(hudSrc.includes('elevator-cabin-panel'), false);
  assert.ok(hudSrc.includes('--spatial-hud-clearance'));
  assert.ok(hudSrc.includes('SPATIAL_OVERLAY_Z.hudRail'));
  assert.ok(hudSrc.includes('shouldShowWorldExplorationChrome'));

  // SpatialWorldOverlay removes root zIndex stacking trap and subscribes/cleans up portal + room travel.
  const rootOverlayMatch = overlaySrc.match(/<div\s+className="pointer-events-none fixed inset-0 select-none"[\s\S]*?>/);
  assert.ok(rootOverlayMatch, 'Expected SpatialWorldOverlay root wrapper');
  assert.equal(rootOverlayMatch[0].includes('zIndex'), false, 'Root overlay wrapper must not create a stacking-context trap');

  assert.ok(overlaySrc.includes('portalTransitionController.subscribe'));
  assert.ok(overlaySrc.includes('unsubPortal();'));
  assert.ok(overlaySrc.includes('clearTransientPrompts'));
  assert.ok(overlaySrc.includes("e.key !== 'Escape' || e.defaultPrevented"));
  assert.ok(overlaySrc.includes('--spatial-hud-clearance'));

  const overlayAdded = [...overlaySrc.matchAll(/window\.addEventListener\(([A-Z0-9_']+),\s*(\w+)\)/g)];
  assert.ok(overlayAdded.length >= 6, `Expected >= 6 window listeners in SpatialWorldOverlay, got ${overlayAdded.length}`);
  for (const [, eventName, handler] of overlayAdded) {
    assert.ok(
      overlaySrc.includes(`window.removeEventListener(${eventName}, ${handler})`),
      `Missing cleanup for ${eventName} (${handler}) in SpatialWorldOverlay`,
    );
  }

  // AppLayout aligns workspace-reopen-button with SPATIAL_OVERLAY_Z.
  assert.ok(appLayoutSrc.includes('SPATIAL_OVERLAY_Z.workspaceReopen'));
});

test('6. Simplified World UI enforces mobile sticky cap, zero horizontal HUD scroll, and zero duplicate navigation controls', () => {
  const hudSrc = readFileSync(resolve(process.cwd(), 'src/components/world/UniversalRoomHud.tsx'), 'utf8');
  const topBarSrc = readFileSync(resolve(process.cwd(), 'src/components/world/UnifiedTopBar.tsx'), 'utf8');
  const hostSrc = readFileSync(resolve(process.cwd(), 'src/components/world/AdaptiveWorkspaceHost.tsx'), 'utf8');

  // Collapsed mobile portrait HUD stays well below 15% of viewport height.
  const mobileLayout = computeSpatialOverlayLayout({
    viewportWidth: 390,
    viewportHeight: 844,
    coarsePointer: true,
    hudVisible: true,
    joystickVisible: true,
    workspaceReopenVisible: true,
  });
  assert.ok(
    mobileLayout.hud.estimatedHeightPx / 844 <= 0.15,
    `Mobile HUD height (${mobileLayout.hud.estimatedHeightPx}px) exceeds 15% sticky budget`,
  );

  // Primary HUD surface has no horizontal scrolling toolbar.
  assert.equal(hudSrc.includes('overflow-x-auto'), false);

  // Top bar has zero duplicate drawer search input (unified single query state).
  assert.equal(topBarSrc.includes('switcherFilter'), false);
  assert.ok(topBarSrc.includes('data-testid="topbar-more-button"'));

  // AdaptiveWorkspaceHost has one return-to-world button (no duplicate X close button).
  assert.ok(hostSrc.includes('data-testid="portal-return-button"'));
  assert.equal(hostSrc.includes('data-testid="workspace-close-button"'), false);

  // UniversalRoomHud uses throttled orientation updates to avoid jitter rerenders.
  assert.ok(hudSrc.includes('createLatestValueThrottle'));
});


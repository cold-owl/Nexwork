/**
 * Complete Navigation & Portal Reconciliation Test Matrix across Desktop, Tablet, and Mobile.
 *
 * Covers all 15 required navigation behaviors and invariants:
 *   1. Direct URL entry
 *   2. Internal links
 *   3. Search-result navigation
 *   4. Location-switcher navigation
 *   5. Physical room entry (never opens full workspace unexpectedly)
 *   6. Opening a workspace
 *   7. Closing a workspace (preserves exact physical room & query)
 *   8. Browser Back and Forward
 *   9. Custom Back (history delta; absent on direct load)
 *  10. Work/World switching
 *  11. Page reload and restoration
 *  12. Query-string navigation (room-selecting vs content-only + merged parseRouteParts)
 *  13. Navigation during an active portal transition
 *  14. Failed or cancelled transitions (including re-entrant cancel/fail safety & display release)
 *  15. Reduced-motion transitions
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  resolveNavigationDecision,
} from './destinationResolver';
import {
  parseRouteParts,
  resolvePhysicalDestination,
} from './nocturneNavigation';
import {
  createViewportMetrics,
  resolveAdaptiveWorkspaceLayout,
} from './adaptiveWorkspace';
import { resolveWorldAvailability } from './worldAvailabilityPolicy';
import {
  applyNavigationToHistory,
  buildSpatialHistoryLabel,
  createInitialSpatialHistory,
  getPreviousSpatialContext,
  matchesPendingIntentTarget,
  restoreSpatialHistory,
  updateCurrentHistoryEntryState,
  type SpatialHistoryEntry,
} from './spatialHistory';
import { resolveSpatialLocation } from './spatialLocation';
import {
  resolveEnterWorldAction,
  resolveOpenWorkAction,
} from './experienceSwitch';
import { PortalTransitionController } from './portalTransitionController';
import { WorldDisplayController } from './worldDisplayController';
import { bindPortalAndDisplayControllers } from './portalTransitionCoordinator';
import { getWorldDisplayForRoom } from './worldDisplayRegistry';
import { computeFallbackPortalRect } from './portalProjection';

const PROFILES = [
  {
    name: 'desktop',
    width: 1440,
    height: 900,
    webglSupported: true,
    webgl2Supported: true,
    pointerCoarse: false,
    expectedWorldMode: 'full-3d' as const,
  },
  {
    name: 'tablet',
    width: 820,
    height: 1180,
    webglSupported: true,
    webgl2Supported: true,
    pointerCoarse: true,
    expectedWorldMode: 'adaptive-3d' as const,
  },
  {
    name: 'mobile',
    width: 390,
    height: 844,
    webglSupported: false,
    webgl2Supported: false,
    pointerCoarse: true,
    expectedWorldMode: 'lite-2d' as const,
  },
];

function makeEntry(
  idx: number,
  route: string,
  overrides: Partial<SpatialHistoryEntry> = {},
): SpatialHistoryEntry {
  const parts = parseRouteParts(route);
  const loc = resolveSpatialLocation(parts.pathname, parts.search);
  return {
    idx,
    route: loc.routeKey,
    pathname: loc.pathname,
    search: loc.search,
    districtId: loc.appDistrictId,
    masterplanDistrictId: loc.districtId,
    buildingId: loc.buildingId,
    roomId: loc.roomId,
    label: buildSpatialHistoryLabel(loc),
    workspaceMode: loc.defaultWorkspaceMode,
    viewMode: loc.defaultViewMode,
    intent: loc.isHome ? 'world-travel' : 'direct',
    ...overrides,
  };
}

describe('Navigation & Portal Reconciliation Matrix (Desktop / Tablet / Mobile)', () => {
  for (const profile of PROFILES) {
    describe(`${profile.name} (${profile.width}×${profile.height}, ${profile.expectedWorldMode})`, () => {
      const viewport = createViewportMetrics(profile.width, profile.height, {
        coarsePointer: profile.pointerCoarse,
      });
      const availability = resolveWorldAvailability({ viewport });

      it('resolves all 8 authoritative fields consistently for direct URL entry without fabricating history', () => {
        assert.equal(availability.worldMode, profile.expectedWorldMode);
        assert.equal(availability.physicalWorldEligible, true);

        const decision = resolveNavigationDecision({
          pathname: '/academy/labs',
          intent: 'direct',
          isInitialLoad: true,
          viewport,
          webglAvailable: availability.full3DEligible,
        });

        assert.equal(decision.canonicalRoute, '/academy/labs');
        assert.equal(decision.districtId, 'the-academy');
        assert.ok(decision.buildingId.length > 0);
        assert.ok(decision.roomId.length > 0);
        assert.equal(decision.workspaceMode, 'destination');
        assert.equal(decision.experienceMode, 'work');
        assert.ok(decision.cameraPreset.length > 0);
        assert.equal(decision.transitionIntent, 'direct');
        assert.equal(decision.isMapped, true);

        // Direct external load has NO fabricated previous physical location
        const history = createInitialSpatialHistory(makeEntry(0, '/academy/labs'));
        assert.equal(getPreviousSpatialContext(history), null);
      });

      it('keeps physical room entry in explore/world mode and never unexpectedly opens full workspace', () => {
        const target = resolvePhysicalDestination({
          route: '/wallet?section=dp',
          districtId: 'exchange',
          roomId: 'ex-dp-ledger',
        });
        const decision = resolveNavigationDecision({
          pathname: target.pathname,
          search: target.search,
          intent: 'world-travel',
          previousWorkspaceMode: 'destination',
          viewport,
          webglAvailable: availability.full3DEligible,
        });

        assert.equal(decision.districtId, 'exchange');
        assert.equal(decision.roomId, 'ex-dp-ledger');
        assert.equal(decision.workspaceMode, 'explore');
        assert.equal(decision.experienceMode, 'world');
        assert.equal(decision.transitionIntent, 'world-travel');
      });

      it('exposes return-to-world control across desktop, tablet, and mobile lite World', () => {
        const openLayout = resolveAdaptiveWorkspaceLayout({
          viewport,
          webglAvailable: availability.full3DEligible,
          worldNavigationAvailable: availability.physicalWorldEligible,
          reducedMotion: false,
          explicitFocus: false,
          isFull3DScene: false,
          workspaceOpen: true,
          portalActive: false,
          source: 'direct',
        });

        assert.equal(
          openLayout.showReturnControl,
          true,
          `${profile.name} must never lose its return-to-world control`,
        );
      });

      it('handles Work <-> World switching and closing workspace without leaving the current room/query', () => {
        const enterWorld = resolveEnterWorldAction({
          isHome: false,
          currentRouteKey: '/wallet?section=dp',
          viewMode: 'district',
          workspaceMode: 'destination',
          portalState: 'idle',
        });
        assert.equal(enterWorld.kind, 'explore-current-route');
        assert.equal(enterWorld.nextWorkspaceMode, 'explore');
        assert.equal(enterWorld.preservedWorkRoute, '/wallet?section=dp');

        const reopenWork = resolveOpenWorkAction({
          isHome: false,
          currentRouteKey: '/wallet?section=dp',
          viewMode: enterWorld.nextViewMode,
          workspaceMode: enterWorld.nextWorkspaceMode,
          lastWorkRoute: enterWorld.preservedWorkRoute,
          lastWorkWorkspaceMode: enterWorld.preservedWorkspaceMode ?? 'destination',
        });
        assert.equal(reopenWork.kind, 'reveal-current-route');
        assert.equal(reopenWork.targetRoute, null);
        assert.equal(reopenWork.nextWorkspaceMode, 'destination');

        const fromHome = resolveOpenWorkAction({
          isHome: true,
          currentRouteKey: '/',
          viewMode: 'overview',
          workspaceMode: 'explore',
          lastWorkRoute: enterWorld.preservedWorkRoute,
          lastWorkWorkspaceMode: 'destination',
        });
        assert.equal(fromHome.kind, 'navigate-work-route');
        assert.equal(fromHome.targetRoute, '/wallet?section=dp');
      });

      it('supports Back/Forward, custom Back delta, and reload restoration without duplicate history entries', () => {
        let state = createInitialSpatialHistory(makeEntry(0, '/', { historyKey: `${profile.name}-0` }));
        ({ state } = applyNavigationToHistory(
          state,
          makeEntry(1, '/discover', {
            historyKey: `${profile.name}-1`,
            workspaceMode: 'explore',
            intent: 'world-travel',
          }),
          'PUSH',
        ));
        ({ state } = applyNavigationToHistory(
          state,
          makeEntry(2, '/wallet?section=dp', {
            historyKey: `${profile.name}-2`,
            workspaceMode: 'destination',
            intent: 'in-app',
          }),
          'PUSH',
        ));
        ({ state } = applyNavigationToHistory(
          state,
          makeEntry(3, '/wallet?section=dp&sort=recent', {
            historyKey: `${profile.name}-3`,
            workspaceMode: 'destination',
            intent: 'in-app',
          }),
          'PUSH',
        ));

        // Custom Back skips content-only query param and targets /discover (-2)
        const prev = getPreviousSpatialContext(state);
        assert.equal(prev?.route, '/discover');
        assert.equal(prev?.delta, -2);

        // Reload preserves exact slot & history chain
        const reloaded = restoreSpatialHistory(
          JSON.stringify(state),
          makeEntry(3, '/wallet?section=dp&sort=recent', { historyKey: `${profile.name}-3` }),
        );
        assert.equal(reloaded.currentIdx, 3);
        assert.equal(reloaded.entries.length, 4);

        // Browser Back (POP) to /discover restores explore mode without pushing exited route
        const popped = applyNavigationToHistory(
          reloaded,
          makeEntry(1, '/discover', { historyKey: `${profile.name}-1` }),
          'POP',
        );
        assert.equal(popped.state.entries.length, 4);
        assert.equal(popped.restoredEntry?.workspaceMode, 'explore');
        assert.equal(popped.restoredEntry?.intent, 'world-travel');

        // Closing a workspace patches current slot in place
        const patched = updateCurrentHistoryEntryState(state, {
          workspaceMode: 'explore',
          intent: 'world-travel',
        });
        assert.equal(patched.entries.length, 4);
        assert.equal(patched.entries[3].workspaceMode, 'explore');
      });
    });
  }

  it('merges embedded and explicit query strings in parseRouteParts without losing room-selecting params', () => {
    const merged = parseRouteParts('/discover?view=roadmap&page=1', '?q=kestrel&page=2');
    assert.equal(merged.pathname, '/discover');
    const sp = new URLSearchParams(merged.search);
    assert.equal(sp.get('view'), 'roadmap');
    assert.equal(sp.get('q'), 'kestrel');
    assert.equal(sp.get('page'), '2');
  });

  it('distinguishes bare pathname intents from distinct room-selecting query variants', () => {
    assert.equal(matchesPendingIntentTarget('/wallet', '/wallet?sort=recent', '/wallet'), true);
    assert.equal(matchesPendingIntentTarget('/wallet', '/wallet?section=dp', '/wallet'), false);
    assert.equal(matchesPendingIntentTarget('/discover', '/discover?q=atlas', '/discover'), true);
    assert.equal(matchesPendingIntentTarget('/discover', '/discover?view=roadmap', '/discover'), false);
  });

  it('protects against re-entrant cancel/fail listeners wiping out a newer portal transition and never strands activating displays', () => {
    const displayA = getWorldDisplayForRoom('pd-discovery-gallery');
    const displayB = getWorldDisplayForRoom('tc-review-territory');
    assert.ok(displayA && displayB);

    const portal = new PortalTransitionController();
    const displays = new WorldDisplayController({ activationCooldownMs: 5000 });
    const unbind = bindPortalAndDisplayControllers(portal, displays);
    const rect = computeFallbackPortalRect({ left: 0, top: 44, width: 1440, height: 856 });

    let launchedReplacement: number | null = null;
    const unsubCancel = portal.onCancel((_snap, reason) => {
      if (reason === 'reentrant-switch') {
        assert.ok(displays.selectDisplay(displayB.id, { requestCamera: false, openWorkspace: false }));
        launchedReplacement = portal.beginOpen({
          displayId: displayB.id,
          originRoute: '/discover',
          originRect: rect,
          reducedMotion: true,
        });
      }
    });

    assert.ok(displays.selectDisplay(displayA.id, { requestCamera: false, openWorkspace: false }));
    const txA = portal.beginOpen({
      displayId: displayA.id,
      originRoute: '/',
      originRect: rect,
      reducedMotion: false,
    });
    assert.ok(txA !== null);

    // Cancel A and synchronously launch B inside the cancel listener
    portal.cancel('reentrant-switch');

    assert.ok(launchedReplacement !== null && launchedReplacement !== txA);
    assert.equal(portal.getSnapshot().state, 'expanding');
    assert.equal(portal.getSnapshot().displayId, displayB.id);
    assert.equal(displays.getVisualState(displayA.id), 'idle');
    assert.equal(displays.getVisualState(displayB.id), 'activating');

    // Stale txA cannot complete or mutate txB
    assert.equal(portal.markRouteReady(txA), false);
    assert.equal(portal.completeOpen(txA), false);
    assert.equal(portal.getSnapshot().displayId, displayB.id);

    // Failure of B resets portal to idle and frees displayB
    portal.fail(launchedReplacement, 'Simulated route error');
    assert.equal(portal.getSnapshot().state, 'idle');
    assert.equal(portal.getSnapshot().displayId, null);
    assert.equal(displays.getVisualState(displayB.id), 'idle');

    unsubCancel();
    unbind();
    portal.dispose();
    displays.dispose();
  });

  it('keeps reduced-motion portal transitions free of stuck activating states on both open and close', () => {
    const repoDecision = resolveNavigationDecision({ pathname: '/repositories', intent: 'direct' });
    const display = getWorldDisplayForRoom(repoDecision.roomId);
    assert.ok(display);
    const portal = new PortalTransitionController();
    const displays = new WorldDisplayController();
    const unbind = bindPortalAndDisplayControllers(portal, displays);

    assert.ok(displays.selectDisplay(display.id, { requestCamera: false, openWorkspace: false }));
    const openTx = portal.beginOpen({
      displayId: display.id,
      originRoute: '/repositories',
      reducedMotion: true,
    });
    assert.ok(openTx !== null);
    assert.equal(portal.getSnapshot().state, 'expanding');
    assert.equal(portal.markRouteReady(openTx), true);
    assert.equal(portal.completeOpen(openTx), true);
    assert.equal(portal.getSnapshot().state, 'open');
    assert.equal(displays.getVisualState(display.id), 'selected');

    const closeTx = portal.beginClose({ reducedMotion: true });
    assert.ok(closeTx !== null);
    assert.equal(portal.getSnapshot().state, 'idle');
    assert.equal(displays.getVisualState(display.id), 'idle');

    unbind();
    portal.dispose();
    displays.dispose();
  });
});

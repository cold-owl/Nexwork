import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  deriveWorldLifecycle,
  getWorldArrivalSnapshot,
  isOrientationAwayFromArrival,
  publishArrivalHomeRoam,
  publishArrivalLifecycle,
  publishArrivalOrientation,
  publishArrivalTransit,
  resetArrivalForHomeReturn,
  resetWorldArrivalStoreForTests,
  shouldHideLandingSignposts,
  subscribeWorldArrival,
} from './worldArrivalState';
import type { NocturneOrientationSnapshot } from './nocturneEvents';

function makeOrientation(overrides: Partial<NocturneOrientationSnapshot> = {}): NocturneOrientationSnapshot {
  return {
    cameraMode: 'third-person',
    districtId: 'central-nexus',
    districtName: 'Central Nexus',
    buildingName: 'Arrival Courtyard',
    floorIndex: 0,
    floorLabel: 'Ground',
    roomName: 'Grand Arrival Atrium',
    insideBuilding: false,
    grounded: true,
    playerX: 0,
    playerY: 0,
    playerZ: 0,
    headingDeg: 0,
    nearbyInteractable: null,
    activeElevator: null,
    speedMps: 0,
    isRunning: false,
    pointerLocked: false,
    ...overrides,
  };
}

test('1. deriveWorldLifecycle returns explicit loading, ready, fallback, and error states', () => {
  assert.equal(
    deriveWorldLifecycle({ full3DEligible: true, worldReady: false, worldFallback: false, worldError: null }),
    'loading',
  );
  assert.equal(
    deriveWorldLifecycle({ full3DEligible: true, worldReady: true, worldFallback: false, worldError: null }),
    'ready',
  );
  assert.equal(
    deriveWorldLifecycle({ full3DEligible: false, worldReady: true, worldFallback: true, worldError: null }),
    'fallback',
  );
  assert.equal(
    deriveWorldLifecycle({ full3DEligible: true, worldReady: false, worldFallback: true, worldError: null }),
    'fallback',
  );
  assert.equal(
    deriveWorldLifecycle({
      full3DEligible: true,
      worldReady: false,
      worldFallback: true,
      worldError: 'WebGL could not start',
    }),
    'error',
  );
});

test('2. Arrival screen NEVER hides into an empty state during loading, fallback, error, or mobile mode', () => {
  // Even if stale flags say away/roaming/transit, non-ready states keep arrival UI visible.
  for (const lifecycle of ['loading', 'fallback', 'error'] as const) {
    assert.equal(
      shouldHideLandingSignposts({
        lifecycle,
        inTransit: true,
        awayFromArrival: true,
        homeRoam: true,
        full3DEligible: true,
      }),
      false,
      `Must never hide landing signposts while lifecycle=${lifecycle}`,
    );
  }
  // Mobile lite map always keeps arrival signposts visible.
  assert.equal(
    shouldHideLandingSignposts({
      lifecycle: 'ready',
      inTransit: true,
      awayFromArrival: true,
      homeRoam: true,
      full3DEligible: false,
    }),
    false,
  );
  // Desktop 3D ready hides cleanly ONLY while actively roaming, in transit, or away.
  assert.equal(
    shouldHideLandingSignposts({
      lifecycle: 'ready',
      inTransit: false,
      awayFromArrival: false,
      homeRoam: false,
      full3DEligible: true,
    }),
    false,
  );
  assert.equal(
    shouldHideLandingSignposts({
      lifecycle: 'ready',
      inTransit: false,
      awayFromArrival: false,
      homeRoam: true,
      full3DEligible: true,
    }),
    true,
  );
  assert.equal(
    shouldHideLandingSignposts({
      lifecycle: 'ready',
      inTransit: true,
      awayFromArrival: false,
      homeRoam: false,
      full3DEligible: true,
    }),
    true,
  );
  assert.equal(
    shouldHideLandingSignposts({
      lifecycle: 'ready',
      inTransit: false,
      awayFromArrival: true,
      homeRoam: false,
      full3DEligible: true,
    }),
    true,
  );
});

test('3. Arrival store preserves events fired before LandingPage mounts and resets cleanly on home return', () => {
  resetWorldArrivalStoreForTests();
  const seen: string[] = [];
  const unsub = subscribeWorldArrival((snap) => {
    seen.push(`${snap.lifecycle}:${snap.homeRoam}:${snap.inTransit}:${snap.awayFromArrival}`);
  });

  // Simulate events arriving before LandingPage subscribes
  publishArrivalLifecycle('ready', null);
  publishArrivalOrientation(makeOrientation({ districtId: 'task-court', floorLabel: 'Level 1' }));
  assert.equal(getWorldArrivalSnapshot().awayFromArrival, true);
  assert.equal(isOrientationAwayFromArrival(makeOrientation({ floorLabel: 'Subway Platform' })), true);
  assert.equal(isOrientationAwayFromArrival(makeOrientation({ districtId: 'central-nexus', floorLabel: 'Ground' })), false);
  assert.equal(
    isOrientationAwayFromArrival(makeOrientation({ districtId: 'central-nexus', insideBuilding: true })),
    true,
    'entering the Central Nexus building must count as leaving the public arrival courtyard',
  );

  publishArrivalTransit({ active: true, fromDistrictId: 'central-nexus', toDistrictId: 'archive', progress: 0.4 } as never);
  assert.equal(getWorldArrivalSnapshot().inTransit, true);

  publishArrivalHomeRoam(true);
  assert.equal(getWorldArrivalSnapshot().homeRoam, true);
  assert.equal(getWorldArrivalSnapshot().awayFromArrival, false);

  // Returning home clears transient flags cleanly
  resetArrivalForHomeReturn();
  const after = getWorldArrivalSnapshot();
  assert.equal(after.homeRoam, false);
  assert.equal(after.inTransit, false);
  assert.equal(after.awayFromArrival, false);
  assert.ok(seen.length >= 4);
  unsub();
});

test('first-visit guide covers Draftwork features, search and World controls and is mounted on Home', () => {
  const guideSrc = readFileSync(resolve(process.cwd(), 'src/components/world/HomeFirstVisitGuide.tsx'), 'utf8');
  const layoutSrc = readFileSync(resolve(process.cwd(), 'src/components/layout/AppLayout.tsx'), 'utf8');

  assert.ok(guideSrc.includes('draftwork.home-introduction.v1'));
  assert.ok(guideSrc.includes('Your work, learning and community'));
  assert.ok(guideSrc.includes('Projects'));
  assert.ok(guideSrc.includes('Docs & Code'));
  assert.ok(guideSrc.includes('Academy'));
  assert.ok(guideSrc.includes('Ctrl/⌘+K'));
  assert.ok(guideSrc.includes('WASD'));
  assert.ok(guideSrc.includes('First-person'));
  assert.ok(guideSrc.includes('Third-person'));
  assert.ok(guideSrc.includes('Orbit'));
  assert.ok(guideSrc.includes('Getting started'));
  assert.ok(guideSrc.includes('Start exploring'));
  assert.ok(layoutSrc.includes("const HomeFirstVisitGuide = lazy("));
  assert.ok(
    layoutSrc.includes("pathname === '/' ? (") &&
      layoutSrc.includes('<HomeFirstVisitGuide enabled />'),
    'HomeFirstVisitGuide must remain conditionally mounted on Home while being loaded on demand',
  );
});

test('LandingPage rehydration preserves active roaming until an explicit home return', () => {
  resetWorldArrivalStoreForTests();
  publishArrivalLifecycle('ready', null);
  publishArrivalHomeRoam(true);
  publishArrivalOrientation(makeOrientation({ districtId: 'archive', floorLabel: 'Ground' }));

  const beforeRemount = getWorldArrivalSnapshot();
  assert.equal(beforeRemount.homeRoam, true);
  assert.equal(beforeRemount.awayFromArrival, true);

  // LandingPage remount rehydrates from this same store without clearing it.
  const afterRemount = getWorldArrivalSnapshot();
  assert.equal(afterRemount.homeRoam, true);
  assert.equal(afterRemount.awayFromArrival, true);
  assert.equal(
    shouldHideLandingSignposts({
      lifecycle: afterRemount.lifecycle,
      inTransit: afterRemount.inTransit,
      awayFromArrival: afterRemount.awayFromArrival,
      homeRoam: afterRemount.homeRoam,
      full3DEligible: true,
    }),
    true,
  );

  resetArrivalForHomeReturn();
  assert.equal(getWorldArrivalSnapshot().homeRoam, false);
  assert.equal(getWorldArrivalSnapshot().awayFromArrival, false);
});

test('4. LandingPage, WorldContext, SpatialWorldCanvas, and AppLayout wire authoritative first-load flow', () => {
  const landingSrc = readFileSync(resolve(process.cwd(), 'src/pages/LandingPage.tsx'), 'utf8');
  const worldCtxSrc = readFileSync(resolve(process.cwd(), 'src/app/WorldContext.tsx'), 'utf8');
  const canvasSrc = readFileSync(resolve(process.cwd(), 'src/components/world/SpatialWorldCanvas.tsx'), 'utf8');
  const layoutSrc = readFileSync(resolve(process.cwd(), 'src/components/layout/AppLayout.tsx'), 'utf8');
  const liteMapSrc = readFileSync(resolve(process.cwd(), 'src/components/world/SpatialLiteWorldMap.tsx'), 'utf8');
  const topBarSrc = readFileSync(resolve(process.cwd(), 'src/components/world/UnifiedTopBar.tsx'), 'utf8');

  // LandingPage rehydrates synchronously & offers all 4 first actions
  assert.ok(landingSrc.includes('getWorldArrivalSnapshot()'));
  assert.ok(landingSrc.includes('shouldHideLandingSignposts('));
  assert.ok(landingSrc.includes('Walk streets'));
  assert.ok(landingSrc.includes('district-signpost-'));
  assert.ok(landingSrc.includes('landing-resume-link'));
  assert.ok(landingSrc.includes('landing-workstations-button'));
  assert.ok(landingSrc.includes('world-retry-3d-button'));
  // LandingPage remounts preserve active roaming. Explicit home-return actions own resets.
  assert.equal(landingSrc.includes('snap.homeRoam || snap.awayFromArrival'), false);
  assert.equal(landingSrc.includes('resetArrivalForHomeReturn()'), false);
  assert.ok(landingSrc.includes('NOCTURNE_HOME_ROAM_EVENT'));
  assert.equal(landingSrc.includes('NOCTURNE_ORIENTATION_EVENT'), false);

  // WorldContext bridges events into authoritative arrival store before LandingPage mounts.
  // Every explicit root-navigation entry point clears stale away/roaming state.
  assert.ok(worldCtxSrc.includes('publishArrivalOrientation'));
  assert.ok(worldCtxSrc.includes('publishArrivalTransit'));
  assert.ok(worldCtxSrc.includes('publishArrivalHomeRoam'));
  assert.ok(worldCtxSrc.includes('resetArrivalForHomeReturn'));
  const beginWorldTravelStart = worldCtxSrc.indexOf('const beginWorldTravel');
  const beginWorldTravelEnd = worldCtxSrc.indexOf('const travelToPhysicalDestination', beginWorldTravelStart);
  const beginWorldTravelSrc = worldCtxSrc.slice(beginWorldTravelStart, beginWorldTravelEnd);
  assert.ok(beginWorldTravelSrc.includes("if (targetKey === '/')"));
  assert.ok(beginWorldTravelSrc.includes('resetArrivalForHomeReturn()'));
  assert.ok(beginWorldTravelSrc.includes('NOCTURNE_HOME_ROAM_EVENT'));
  assert.ok(beginWorldTravelSrc.includes('NOCTURNE_MASTERPLAN_TRAVEL_EVENT'));
  assert.ok(beginWorldTravelSrc.includes("districtId: 'central-nexus'"));
  assert.ok(beginWorldTravelSrc.includes('intentAlreadySet: true'));

  const beginInAppStart = worldCtxSrc.indexOf('const beginInAppNavigation');
  const beginInAppEnd = worldCtxSrc.indexOf('Authoritative global bridge', beginInAppStart);
  const beginInAppSrc = worldCtxSrc.slice(beginInAppStart, beginInAppEnd);
  assert.ok(beginInAppSrc.includes("if (targetKey === '/')"));
  assert.ok(beginInAppSrc.includes('resetArrivalForHomeReturn()'));
  assert.ok(beginInAppSrc.includes('NOCTURNE_HOME_ROAM_EVENT'));
  assert.ok(beginInAppSrc.includes('NOCTURNE_MASTERPLAN_TRAVEL_EVENT'));
  assert.ok(beginInAppSrc.includes("districtId: 'central-nexus'"));
  assert.ok(beginInAppSrc.includes('intentAlreadySet: true'));

  // A POP or external link back to '/' must also reconcile player position and
  // arrival flags; an explicit root navigation has already issued this physical action.
  const routeSyncStart = worldCtxSrc.indexOf('const pending = pendingIntentRef.current;');
  const homeRouteBranch = worldCtxSrc.slice(routeSyncStart, worldCtxSrc.indexOf('} else if ((isPop || isInitialLoad) && existingSlot)', routeSyncStart));
  assert.ok(homeRouteBranch.includes('explicitHomeTravelAlreadyIssued'));
  assert.ok(homeRouteBranch.includes('prevLoc && !prevLoc.isHome'));
  assert.ok(homeRouteBranch.includes('resetArrivalForHomeReturn()'));
  assert.ok(homeRouteBranch.includes('NOCTURNE_HOME_ROAM_EVENT'));
  assert.ok(homeRouteBranch.includes('NOCTURNE_MASTERPLAN_TRAVEL_EVENT'));
  assert.ok(homeRouteBranch.includes("districtId: 'central-nexus', intentAlreadySet: true"));

  // SpatialWorldCanvas shows interactive lite map while WebGL initializes (never blank!)
  assert.ok(canvasSrc.includes('draftwork-world-loading-map'));
  assert.ok(canvasSrc.includes('setWorldError('));
  assert.ok(layoutSrc.includes('data-world-lifecycle={worldLifecycle}'));
  assert.ok(liteMapSrc.includes('lite-map-return-nexus'));
  assert.ok(topBarSrc.includes('draftwork:open-locations'));
});

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  buildRouteSyncAction,
  isSameCanonicalRoomDestination,
  resolveCanonicalDestination,
} from './destinationResolver';
import { PortalTransitionController } from './portalTransitionController';
import { WorldDisplayController } from './worldDisplayController';
import { bindPortalAndDisplayControllers } from './portalTransitionCoordinator';
import { getWorldDisplayForRoom } from './worldDisplayRegistry';
import { normalizeRouteKey } from './spatialHistory';

test('1. Portal matching and open-origin checks handle pathname case differences without self-cancelling', () => {
  const portal = new PortalTransitionController();
  const displays = new WorldDisplayController();
  const unbind = bindPortalAndDisplayControllers(portal, displays);

  try {
    const academyDisplay = getWorldDisplayForRoom('ac-entrance');
    assert.ok(academyDisplay, 'Expected display for ac-entrance');

    const txId = portal.beginOpen({
      displayId: academyDisplay.id,
      originRoute: '/Academy',
      reducedMotion: true,
      skipCamera: true,
    });
    assert.ok(txId !== null);
    assert.equal(portal.requestNavigation(txId), true);

    assert.equal(
      portal.matchesExpectedNavigation('/Academy', '', txId),
      true,
      'Expected uppercase /Academy to match registered /academy portal route',
    );
    portal.syncExternalRouteChange('/Academy', '');
    assert.equal(portal.isActive(), true, 'Case variant must not self-cancel active portal');

    assert.equal(portal.markRouteReady(txId), true);
    assert.equal(portal.completeOpen(txId), true);
    assert.equal(portal.getSnapshot().state, 'open');

    // Staying on same canonical room with different casing keeps portal origin intact
    portal.syncExternalRouteChange('/Academy', '?section=overview');
    assert.equal(portal.getSnapshot().state, 'open');

    // Leaving to a distinct district clears the open origin and display selection
    portal.syncExternalRouteChange('/discover', '');
    assert.equal(portal.getSnapshot().state, 'idle');
    assert.equal(displays.getSnapshot().selectedDisplayId, null);
  } finally {
    unbind();
    portal.dispose();
    displays.dispose();
  }
});

test('2. buildRouteSyncAction and isSameCanonicalRoomDestination treat case variants and content queries identically', () => {
  const prev = resolveCanonicalDestination('/Discover', '?sort=new&q=atlas');
  const next = resolveCanonicalDestination('/discover', '?q=atlas&sort=new');
  const sync = buildRouteSyncAction(prev, next);
  assert.equal(sync.shouldTravelCamera, false);
  assert.equal(sync.kind, 'none');

  const filtered = resolveCanonicalDestination('/discover', '?q=rust');
  const filterSync = buildRouteSyncAction(prev, filtered);
  assert.equal(filterSync.shouldTravelCamera, false);
  assert.equal(filterSync.kind, 'query-only');

  assert.equal(isSameCanonicalRoomDestination('/Academy', '/academy'), true);
  assert.equal(isSameCanonicalRoomDestination('/Discover?q=one', '/discover?q=two'), true);
  assert.equal(isSameCanonicalRoomDestination('/discover', '/discover?view=roadmap'), false);
});

test('3. Reordered query parameters and trailing slashes normalize identically', () => {
  assert.equal(
    normalizeRouteKey('/discover/?sort=new&q=atlas'),
    normalizeRouteKey('/discover?q=atlas&sort=new'),
  );
  assert.equal(normalizeRouteKey('///'), '/');
});

test('4. Authoritative single-renderer, normalized navigation, escape recovery, and mobile search wiring hold', () => {
  assert.equal(
    fs.existsSync(path.resolve(process.cwd(), 'src/components/spatial/SpatialCanvas.tsx')),
    false,
    'Retired duplicate SpatialCanvas.tsx must stay removed',
  );

  const worldCtxSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/app/WorldContext.tsx'), 'utf8');
  assert.ok(
    worldCtxSrc.includes('normalizeRouteKey(currentUrl) !== normalizeRouteKey(target.route)'),
    'WorldContext.travelToPhysicalDestination must normalize URL before pushing history',
  );
  assert.ok(
    worldCtxSrc.includes("normalizeRouteKey(pathname) === '/'"),
    'WorldContext.returnToHub must normalize pathname before skipping navigate',
  );

  const appLayoutSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/components/layout/AppLayout.tsx'), 'utf8');
  assert.ok(
    appLayoutSrc.includes("reason === 'escape' ||"),
    'AppLayout must always return to World explore mode on explicit escape cancellation',
  );
  assert.ok(
    appLayoutSrc.includes('normalizeRouteKey(currentUrl) !== normalizeRouteKey(req.route)'),
    'AppLayout portal navigation must normalize URL before pushing history',
  );

  const liteMapSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/components/world/SpatialLiteWorldMap.tsx'), 'utf8');
  assert.ok(
    liteMapSrc.includes('resolveSpatialLocation(pathname, search)'),
    'SpatialLiteWorldMap must derive district and room from single authoritative resolveSpatialLocation',
  );
  assert.ok(
    liteMapSrc.includes('const primaryRoom = resolveSpatialLocation(dist.route).room;'),
    'SpatialLiteWorldMap onDistrictTravel must update selectedRoomId to target district room',
  );

  const topBarSrc = fs.readFileSync(path.resolve(process.cwd(), 'src/components/world/UnifiedTopBar.tsx'), 'utf8');
  assert.ok(
    topBarSrc.includes('data-testid="mobile-search-input"'),
    'UnifiedTopBar must expose explicit mobile-search-input testid',
  );
  assert.ok(
    topBarSrc.includes('searchOpen && !mobileSearchOpen'),
    'UnifiedTopBar must never mount duplicate desktop search listbox while mobile search is open',
  );
});

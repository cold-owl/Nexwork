import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  NOCTURNE_PLACES,
  getPlaceByMasterplanId,
  parseRouteParts,
  resolveHeaderRouteLabel,
  resolveMasterplanDistrictForRoute,
  resolvePhysicalDestination,
  resolvePlaceForRoute,
  shouldShowWorldExplorationChrome,
  getUniqueNavigableDistrictRooms,
} from './nocturneNavigation';
import { MASTERPLAN_DISTRICTS } from './nocturneMasterplan';
import { getDistrictForRoute } from './spatialWorld';

test('NOCTURNE_PLACES covers every single masterplan district exactly once', () => {
  const masterplanIds = new Set(MASTERPLAN_DISTRICTS.map((d) => d.id));
  const placeIds = new Set(NOCTURNE_PLACES.map((p) => p.id));
  assert.equal(NOCTURNE_PLACES.length, MASTERPLAN_DISTRICTS.length);
  assert.equal(placeIds.size, masterplanIds.size);
  for (const id of masterplanIds) {
    assert.ok(placeIds.has(id), `Missing unified place for district ${id}`);
  }
});

test('every application route resolves deterministically to its matching physical 3D district', () => {
  assert.equal(resolveMasterplanDistrictForRoute('/'), 'central-nexus');
  assert.equal(resolveMasterplanDistrictForRoute('/dashboard'), 'task-court');
  assert.equal(resolveMasterplanDistrictForRoute('/discover'), 'project-district');
  assert.equal(resolveMasterplanDistrictForRoute('/projects/my-app'), 'project-district');
  assert.equal(resolveMasterplanDistrictForRoute('/repositories'), 'archive');
  assert.equal(resolveMasterplanDistrictForRoute('/search'), 'archive');
  assert.equal(resolveMasterplanDistrictForRoute('/notifications'), 'central-nexus');
  assert.equal(resolveMasterplanDistrictForRoute('/discover', '?view=roadmap'), 'observatory');
  assert.equal(resolveMasterplanDistrictForRoute('/projects/my-app', '?tab=roadmap'), 'observatory');
  assert.equal(resolveMasterplanDistrictForRoute('/projects/my-app', '?tab=activity'), 'observatory');
  assert.equal(resolveMasterplanDistrictForRoute('/projects/my-app', '?tab=knowledge'), 'archive');
  assert.equal(resolveMasterplanDistrictForRoute('/community'), 'commons');
  assert.equal(resolveMasterplanDistrictForRoute('/network'), 'commons');
  assert.equal(resolveMasterplanDistrictForRoute('/wallet'), 'exchange');
  assert.equal(resolveMasterplanDistrictForRoute('/services'), 'exchange');
  assert.equal(resolveMasterplanDistrictForRoute('/academy'), 'the-academy');
  assert.equal(resolveMasterplanDistrictForRoute('/academy/labs'), 'the-academy');
  assert.equal(resolveMasterplanDistrictForRoute('/gaming'), 'frontier');
  assert.equal(resolveMasterplanDistrictForRoute('/nysor'), 'frontier');
  assert.equal(resolveMasterplanDistrictForRoute('/academy/mentor'), 'the-academy');
  assert.equal(resolveMasterplanDistrictForRoute('/wallet', '?section=reputation'), 'exchange');
  assert.equal(resolveMasterplanDistrictForRoute('/network', '?tab=messages'), 'commons');
  assert.equal(resolveMasterplanDistrictForRoute('/u/example'), 'commons');
  assert.equal(resolveMasterplanDistrictForRoute('/u/example/portfolio'), 'commons');
  assert.equal(resolveMasterplanDistrictForRoute('/admin'), 'central-nexus');
  assert.equal(resolveMasterplanDistrictForRoute('/settings'), 'central-nexus');
  assert.equal(resolveMasterplanDistrictForRoute('/projects/example', '?tab=tasks'), 'project-district');
});

test('game exploration chrome (crosshair, WASD, joystick) never leaks onto workspaces, hero, or overlays', () => {
  const base = {
    cameraMode: 'first-person' as const,
    viewMode: 'district' as const,
    workspaceVisible: false,
    isProjectSanctuary: false,
    homeHeroVisible: false,
    overlayOpen: false,
    inTransit: false,
  };
  assert.equal(shouldShowWorldExplorationChrome(base), true);
  assert.equal(shouldShowWorldExplorationChrome({ ...base, cameraMode: 'third-person' }), true);
  assert.equal(shouldShowWorldExplorationChrome({ ...base, workspaceVisible: true }), false);
  assert.equal(shouldShowWorldExplorationChrome({ ...base, isProjectSanctuary: true }), false);
  assert.equal(shouldShowWorldExplorationChrome({ ...base, homeHeroVisible: true }), false);
  assert.equal(shouldShowWorldExplorationChrome({ ...base, overlayOpen: true }), false);
  assert.equal(shouldShowWorldExplorationChrome({ ...base, inTransit: true }), false);
  assert.equal(shouldShowWorldExplorationChrome({ ...base, viewMode: 'overview' }), false);
  assert.equal(shouldShowWorldExplorationChrome({ ...base, cameraMode: 'orbit' }), false);
});

test('secondary and aliased routes never fall back to the city home overview', () => {
  const cases: Array<[string, string]> = [
    ['/repositories', 'discover'],
    ['/search', 'discover'],
    ['/about', 'discover'],
    ['/guidelines', 'discover'],
    ['/privacy', 'discover'],
    ['/terms', 'discover'],
    ['/collaboration', 'community'],
    ['/mentorship', 'academy'],
    ['/opportunities', 'community'],
    ['/talent', 'community'],
    ['/services', 'wallet'],
    ['/orders', 'wallet'],
    ['/portfolio/example', 'community'],
    ['/u/example/portfolio', 'community'],
    ['/organizations', 'discover'],
    ['/organizations/example', 'discover'],
    ['/achievements', 'gaming'],
    ['/contact', 'settings'],
    ['/forgot-password', 'settings'],
    ['/verify-email', 'settings'],
  ];
  for (const [route, expected] of cases) {
    assert.equal(getDistrictForRoute(route), expected, route + ' must resolve to ' + expected);
  }
});

test('header labels and place helpers return clear plain-language labels', () => {
  assert.equal(resolveHeaderRouteLabel('/wallet'), 'Wallet');
  assert.equal(resolveHeaderRouteLabel('/settings'), 'Settings');
  assert.equal(resolveHeaderRouteLabel('/projects/create'), 'New project');
  assert.equal(resolvePlaceForRoute('/wallet').worldName, 'Exchange');
  assert.equal(getPlaceByMasterplanId('task-court').label, 'Dashboard');
});

test('getUniqueNavigableDistrictRooms never emits duplicate fallback routes', () => {
  const doorways = getUniqueNavigableDistrictRooms('project-district', 8);
  const seen = new Set<string>();
  for (const d of doorways) {
    assert.ok(!seen.has(d.route), `duplicate doorway route found: ${d.route}`);
    seen.add(d.route);
  }
  assert.ok(doorways.length >= 2);
});

test('Phase 2: embedded query strings resolve Observatory accurately and preserve explicit room identity', () => {
  assert.deepEqual(parseRouteParts('/discover?view=roadmap'), {
    pathname: '/discover',
    search: '?view=roadmap',
  });
  assert.equal(resolveMasterplanDistrictForRoute('/discover?view=roadmap'), 'observatory');
  assert.equal(resolveMasterplanDistrictForRoute('/discover?view=roadmap', ''), 'observatory');

  const observatory = resolvePhysicalDestination({ route: '/discover?view=roadmap' });
  assert.equal(observatory.districtId, 'observatory');
  assert.equal(observatory.route, '/discover?view=roadmap');
  assert.ok(observatory.roomId);
  assert.ok(observatory.buildingId);

  // Explicit parameterized roomId must NOT be collapsed to the generic /discover room
  const tasksRoom = resolvePhysicalDestination({
    districtId: 'project-district',
    roomId: 'pd-project-tasks',
    route: '/discover',
  });
  assert.equal(tasksRoom.roomId, 'pd-project-tasks');
  assert.equal(tasksRoom.districtId, 'project-district');
  assert.equal(tasksRoom.route, '/discover');
});

test('Phase 2: navigation surfaces dispatch one authoritative command with no conflicting events', async () => {
  const fs = await import('node:fs');

  const overlaySrc = fs.readFileSync('src/components/world/SpatialWorldOverlay.tsx', 'utf8');
  const atlasHudSrc = fs.readFileSync('src/components/world/IllustratedSpatialHud.tsx', 'utf8');
  // Only the unified Atlas HUD owns building selection, room entry and app launch.
  assert.equal(overlaySrc.includes("type: 'enter-room'"), false);
  assert.equal(overlaySrc.includes("type: 'open-workspace'"), false);
  assert.equal(overlaySrc.includes('Focused building floor/room entry picker'), false);
  assert.equal(atlasHudSrc.includes("type: 'set-floor'"), true);
  assert.equal(atlasHudSrc.includes("type: 'set-room'"), true);
  assert.equal(atlasHudSrc.includes("type: 'enter-room'"), true);
  assert.equal(atlasHudSrc.includes("type: 'open-workspace'"), true);
  assert.equal(atlasHudSrc.includes('data-testid="atlas-spawn-outside"'), true);

  const topBarSrc = fs.readFileSync('src/components/world/UnifiedTopBar.tsx', 'utf8');
  assert.equal(topBarSrc.includes('_districtId'), false);
  assert.equal(topBarSrc.includes('_roomId'), false);
  assert.equal(topBarSrc.includes('NOCTURNE_MASTERPLAN_TRAVEL_EVENT'), false);
  assert.equal(topBarSrc.includes('NOCTURNE_ROOM_TRAVEL_EVENT'), false);
  assert.equal(topBarSrc.includes('travelToPhysicalDestination'), true);

  const landingSrc = fs.readFileSync('src/pages/LandingPage.tsx', 'utf8');
  assert.equal(landingSrc.includes('NOCTURNE_MASTERPLAN_TRAVEL_EVENT'), false);
  assert.equal(landingSrc.includes('travelToPhysicalDestination'), true);
  assert.equal(landingSrc.includes('district-signpost-'), true);
});

test('Phase 6: resolveHeaderRouteLabel honors query-driven Observatory destinations and rejects invalid prefixes', () => {
  assert.equal(resolveHeaderRouteLabel('/discover', '?view=roadmap'), 'Roadmaps');
  assert.equal(resolveHeaderRouteLabel('/discover?view=roadmap'), 'Roadmaps');
  assert.equal(resolveHeaderRouteLabel('/discover'), 'Projects');
  assert.equal(resolveHeaderRouteLabel('/roadmap'), 'Roadmaps');
  assert.equal(resolveHeaderRouteLabel('/discoverx', '?view=roadmap'), 'Not found');
  assert.equal(resolveHeaderRouteLabel('/communityx'), 'Not found');
  assert.equal(resolveHeaderRouteLabel('/academyx'), 'Not found');
  assert.equal(resolveHeaderRouteLabel('/discover2'), 'Not found');
  assert.equal(resolveHeaderRouteLabel('/walletfoo'), 'Not found');
  assert.equal(resolveHeaderRouteLabel('/projects/demo/extra'), 'Not found');
  assert.equal(resolveHeaderRouteLabel('/academy/nonexistent-chamber'), 'Not found');
});


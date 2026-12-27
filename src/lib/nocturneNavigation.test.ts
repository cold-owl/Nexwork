import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  NOCTURNE_PLACES,
  getPlaceByMasterplanId,
  resolveHeaderRouteLabel,
  resolveMasterplanDistrictForRoute,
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


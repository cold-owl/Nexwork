import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  DISTRICT_BUILDING_INFO,
  NOCTURNE_ENDPOINT_ROOMS,
  computeRoomBoundsInBuilding,
  getBuildingRoomCameraPose,
  getConcreteNavigationRoute,
  getEndpointRoomsByDistrict,
  resolveEndpointRoomForUrl,
  searchEndpointRooms,
} from './nocturneEndpointRegistry';
import { MASTERPLAN_DISTRICTS } from './nocturneMasterplan';
import { MEGABUILDING_SPECS } from './nocturneBuildingSpecs';
import { ACADEMY_CHAMBERS } from './academy';

test('every masterplan district maps to a coherent building and houses dedicated rooms', () => {
  assert.equal(Object.keys(DISTRICT_BUILDING_INFO).length, MASTERPLAN_DISTRICTS.length);
  for (const d of MASTERPLAN_DISTRICTS) {
    const rooms = getEndpointRoomsByDistrict(d.id);
    assert.ok(rooms.length >= 2, `District ${d.id} must have multiple dedicated rooms, got ${rooms.length}`);
    const bInfo = DISTRICT_BUILDING_INFO[d.id];
    assert.ok(bInfo.buildingName.length > 5);
    for (const r of rooms) {
      assert.equal(r.buildingId, bInfo.buildingId);
      assert.equal(r.buildingName, bInfo.buildingName);
    }
  }
});

test('every non-alias endpoint has a globally UNIQUE roomId and endpointId', () => {
  const roomIds = new Set<string>();
  const endpointIds = new Set<string>();
  const routes = new Set<string>();

  for (const r of NOCTURNE_ENDPOINT_ROOMS) {
    assert.ok(!roomIds.has(r.roomId), `Duplicate roomId detected: ${r.roomId}`);
    assert.ok(!endpointIds.has(r.endpointId), `Duplicate endpointId detected: ${r.endpointId}`);
    assert.ok(!routes.has(r.route), `Duplicate canonical route detected: ${r.route}`);
    roomIds.add(r.roomId);
    endpointIds.add(r.endpointId);
    routes.add(r.route);
  }
  assert.equal(NOCTURNE_ENDPOINT_ROOMS.length, 79, `Expected 79 dedicated endpoint rooms, got ${NOCTURNE_ENDPOINT_ROOMS.length}`);
});

test('zero legacy sculpture identifiers appear in roomIds, endpointIds, or labels', () => {
  const forbidden = ['monolith', 'spire', 'sculpture', 'pedestal-only', 'floating-shard', 'polyhedron'];
  for (const r of NOCTURNE_ENDPOINT_ROOMS) {
    const hay = `${r.roomId} ${r.endpointId} ${r.roomName} ${r.buildingName}`.toLowerCase();
    for (const term of forbidden) {
      assert.ok(!hay.includes(term), `Legacy sculpture term "${term}" found in ${r.roomId}`);
    }
  }
});

test('all 10 Academy chambers map to 10 distinct dedicated rooms in Academy University Complex', () => {
  const academyRoomIds = new Set<string>();
  for (const ch of ACADEMY_CHAMBERS) {
    const resolved = resolveEndpointRoomForUrl(ch.route);
    assert.equal(resolved.districtId, 'the-academy', `Academy chamber ${ch.id} must live in the-academy`);
    assert.ok(!academyRoomIds.has(resolved.roomId), `Academy chamber ${ch.id} shares roomId ${resolved.roomId}`);
    academyRoomIds.add(resolved.roomId);
  }
  assert.equal(academyRoomIds.size, ACADEMY_CHAMBERS.length);
});

test('DP, PR, Gaming XP, Nysor Rank, and Commerce occupy strictly separate Exchange rooms', () => {
  const overview = resolveEndpointRoomForUrl('/wallet');
  const dp = resolveEndpointRoomForUrl('/wallet', '?section=dp');
  const pr = resolveEndpointRoomForUrl('/wallet', '?section=reputation');
  const gaming = resolveEndpointRoomForUrl('/wallet', '?section=gaming');
  const nysor = resolveEndpointRoomForUrl('/wallet', '?section=nysor');
  const commerce = resolveEndpointRoomForUrl('/wallet', '?section=commerce');
  const services = resolveEndpointRoomForUrl('/services');
  const ordersAlias = resolveEndpointRoomForUrl('/orders');
  const creditsAlias = resolveEndpointRoomForUrl('/credits');

  const distinct = new Set([overview.roomId, dp.roomId, pr.roomId, gaming.roomId, nysor.roomId, commerce.roomId, services.roomId]);
  assert.equal(distinct.size, 7, 'Each economy/commerce section must have its own dedicated room');
  assert.equal(creditsAlias.roomId, overview.roomId, '/credits alias must share /wallet canonical room');
  assert.equal(ordersAlias.roomId, services.roomId, '/orders alias must share /services canonical room');
  assert.equal(dp.economyBoundary, 'dp-spendable');
  assert.equal(pr.economyBoundary, 'pr-non-spendable');
  assert.equal(commerce.economyBoundary, 'commerce-real-money');
  assert.equal(services.economyBoundary, 'commerce-real-money');
});

test('all routes, nested Network tabs, and Project Sanctuary tabs resolve cleanly without collisions', () => {
  const sampleUrls: Array<[string, string]> = [
    ['/', ''],
    ['/login', ''],
    ['/register', ''],
    ['/verify-email', ''],
    ['/forgot-password', ''],
    ['/reset-password', ''],
    ['/dashboard', ''],
    ['/dashboard', '?status=open'],
    ['/dashboard', '?status=in_progress'],
    ['/dashboard', '?status=in_review'],
    ['/dashboard', '?status=completed'],
    ['/notifications', ''],
    ['/settings', ''],
    ['/ecosystem', ''],
    ['/assistant', ''],
    ['/admin', ''],
    ['/search', ''],
    ['/discover', ''],
    ['/repositories', ''],
    ['/projects/create', ''],
    ['/projects/demo', ''],
    ['/projects/demo', '?tab=tasks'],
    ['/projects/demo', '?tab=roadmap'],
    ['/projects/demo', '?tab=knowledge'],
    ['/projects/demo', '?tab=discussions'],
    ['/projects/demo', '?tab=team'],
    ['/projects/demo', '?tab=github'],
    ['/projects/demo', '?tab=settings'],
    ['/projects/demo', '?tab=activity'],
    ['/organizations', ''],
    ['/organizations/acme', ''],
    ['/extensions', ''],
    ['/cloud', ''],
    ['/community', ''],
    ['/network', ''],
    ['/network', '?tab=messages'],
    ['/network', '?tab=spaces'],
    ['/network', '?tab=events'],
    ['/network', '?tab=connections'],
    ['/network', '?tab=preferences'],
    ['/guilds', ''],
    ['/guilds/core', ''],
    ['/collaboration', ''],
    ['/opportunities', ''],
    ['/talent', ''],
    ['/mentorship', ''],
    ['/u/alice', ''],
    ['/u/alice/portfolio', ''],
    ['/gaming', ''],
    ['/gaming', '?track=nysor'],
    ['/nysor', ''],
    ['/challenges', ''],
    ['/challenges/graph-1', ''],
    ['/leaderboards', ''],
    ['/achievements', ''],
    ['/about', ''],
    ['/guidelines', ''],
    ['/privacy', ''],
    ['/terms', ''],
    ['/contact', ''],
  ];

  const seen = new Set<string>();
  for (const [pathname, search] of sampleUrls) {
    const resolved = resolveEndpointRoomForUrl(pathname, search);
    assert.ok(!seen.has(resolved.roomId), `URL ${pathname}${search} collided onto room ${resolved.roomId}`);
    seen.add(resolved.roomId);
    assert.ok(!getConcreteNavigationRoute(resolved).includes(':'));
  }
});

test('every computed room lies strictly inside its parent megabuilding footprint and valid floor index', () => {
  for (const r of NOCTURNE_ENDPOINT_ROOMS) {
    const spec = MEGABUILDING_SPECS.find((b) => b.districtId === r.districtId);
    assert.ok(spec, `Missing MegabuildingSpec for ${r.districtId}`);
    assert.ok(
      r.floorIndex >= 0 && r.floorIndex < spec.floors.length,
      `Room ${r.roomId} references invalid floor ${r.floorIndex} in ${spec.districtId} (floors: ${spec.floors.length})`,
    );

    const bounds = computeRoomBoundsInBuilding(
      r,
      spec.widthM,
      spec.depthM,
      spec.atriumWidthM,
      spec.atriumDepthM,
      spec.wallThicknessM,
    );
    const hw = spec.widthM * 0.5;
    const hd = spec.depthM * 0.5;
    assert.ok(bounds.minX > -hw && bounds.maxX < hw, `Room ${r.roomId} X out of bounds`);
    assert.ok(bounds.minZ > -hd && bounds.maxZ < hd, `Room ${r.roomId} Z out of bounds`);
    assert.ok(bounds.maxX - bounds.minX >= 6, `Room ${r.roomId} too narrow: ${bounds.maxX - bounds.minX}`);
    assert.ok(bounds.maxZ - bounds.minZ >= 6, `Room ${r.roomId} too shallow: ${bounds.maxZ - bounds.minZ}`);
  }
});

test('reconciled district ownership and zero empty/orphan floors across all 9 megabuildings', () => {
  assert.equal(resolveEndpointRoomForUrl('/notifications').districtId, 'central-nexus');
  assert.equal(resolveEndpointRoomForUrl('/roadmap').roomId, 'ob-horizon-overview');
  assert.equal(resolveEndpointRoomForUrl('/analytics').roomId, 'ob-horizon-overview');
  assert.equal(resolveEndpointRoomForUrl('/projects/demo', '?tab=roadmap').districtId, 'observatory');
  assert.equal(resolveEndpointRoomForUrl('/projects/demo', '?tab=activity').districtId, 'observatory');
  assert.equal(resolveEndpointRoomForUrl('/projects/demo', '?tab=knowledge').districtId, 'archive');

  const taskTerritories = [
    resolveEndpointRoomForUrl('/dashboard', '?status=open'),
    resolveEndpointRoomForUrl('/dashboard', '?status=in_progress'),
    resolveEndpointRoomForUrl('/dashboard', '?status=in_review'),
    resolveEndpointRoomForUrl('/dashboard', '?status=completed'),
  ];
  assert.equal(new Set(taskTerritories.map((r) => r.roomId)).size, 4);
  for (const r of taskTerritories) {
    assert.equal(r.districtId, 'task-court');
  }

  for (const spec of MEGABUILDING_SPECS) {
    const rooms = getEndpointRoomsByDistrict(spec.districtId);
    for (let fl = 0; fl < spec.floors.length; fl++) {
      const floorRooms = rooms.filter((r) => r.floorIndex === fl);
      assert.ok(
        floorRooms.length >= 1,
        `Orphan empty floor L${fl + 1} detected in ${spec.districtId} (${spec.name})`,
      );
    }
  }
});

test('getBuildingRoomCameraPose produces finite non-clipping positions inside every room footprint', () => {
  for (const r of NOCTURNE_ENDPOINT_ROOMS) {
    const spec = MEGABUILDING_SPECS.find((b) => b.districtId === r.districtId)!;
    const floor = spec.floors[r.floorIndex]!;
    const floorStep = spec.floors[1]?.elevationY ?? 5.4;
    const bounds = computeRoomBoundsInBuilding(
      r,
      spec.widthM,
      spec.depthM,
      spec.atriumWidthM,
      spec.atriumDepthM,
      spec.wallThicknessM,
    );
    const pose = getBuildingRoomCameraPose(
      r,
      spec.widthM,
      spec.depthM,
      spec.atriumWidthM,
      spec.atriumDepthM,
      spec.wallThicknessM,
      floorStep,
    );
    const cam = pose.localCamOffset;
    const look = pose.localLookOffset;
    assert.ok(Number.isFinite(cam.x) && Number.isFinite(cam.y) && Number.isFinite(cam.z));
    assert.ok(Number.isFinite(look.x) && Number.isFinite(look.y) && Number.isFinite(look.z));
    assert.ok(Number.isFinite(pose.fov));
    const isAtrium = r.roomId === 'cn-arrival-atrium' || r.roomId === 'ac-entrance';
    if (!isAtrium) {
      assert.ok(
        cam.x >= bounds.minX && cam.x <= bounds.maxX,
        `Camera X (${cam.x}) outside room ${r.roomId} [${bounds.minX}, ${bounds.maxX}]`,
      );
      assert.ok(
        cam.z >= bounds.minZ && cam.z <= bounds.maxZ,
        `Camera Z (${cam.z}) outside room ${r.roomId} [${bounds.minZ}, ${bounds.maxZ}]`,
      );
    }
    assert.ok(cam.y > floor.elevationY && cam.y < floor.elevationY + 3.0);
  }
});

test('searchEndpointRooms finds dedicated rooms by label, building, district, and floor', () => {
  assert.ok(searchEndpointRooms('backlog').some((r) => r.roomId === 'tc-backlog-territory'));
  assert.ok(searchEndpointRooms('roadmap').some((r) => r.districtId === 'observatory'));
  assert.ok(searchEndpointRooms('dp').some((r) => r.roomId === 'ex-dp-ledger'));
  assert.ok(searchEndpointRooms('labs').some((r) => r.districtId === 'the-academy'));
  assert.equal(searchEndpointRooms('zzz-nonexistent-room-token').length, 0);
});



test('NOCTURNE route alias documentation matches the canonical room registry', () => {
  const docsPath = path.resolve(process.cwd(), 'docs/NOCTURNE_ENDPOINT_COVERAGE.md');
  const docs = fs.readFileSync(docsPath, 'utf8');
  const aliasSection = docs.split('## Route Aliases')[1] ?? '';
  const documented = [...aliasSection.matchAll(/^\| `([^\`]+)` \| `([^\`]+)` \|$/gm)]
    .map((match) => ({ route: match[1], roomId: match[2] }))
    .sort((a, b) => a.route.localeCompare(b.route));

  const expected = NOCTURNE_ENDPOINT_ROOMS.flatMap((room) =>
    room.aliases
      .filter((route) => route !== room.route)
      .map((route) => ({ route, roomId: room.roomId })),
  ).sort((a, b) => a.route.localeCompare(b.route));

  assert.deepEqual(documented, expected, 'Documented aliases must match the actual room registry exactly.');
});

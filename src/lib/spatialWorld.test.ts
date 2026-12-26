import test from 'node:test';
import assert from 'node:assert/strict';
import {
  WORLD_DISTRICTS,
  WORLD_PAN_LIMIT,
  clampPanTarget,
  computeCommunityNodePositions,
  computeProjectArchitectureSpec,
  computeProjectNodePositions,
  computeWorldPathWaypoints,
  findNearestDistrict,
  formatDistrictCoords,
  getAdjacentDistrict,
  getCameraPoseForDistrict,
  getDistrictByHotkey,
  getDistrictById,
  getDistrictForRoute,
  getUniqueWorldEdges,
  parseRecentWorldHistory,
  popSpatialReturnPoint,
  pushSpatialReturnPoint,
  recordRecentDistrict,
  recordRecentProject,
  resolveCollidingLabels,
  resolveDistrictRoute,
} from './spatialWorld';

test('defines all 11 unique well-separated districts with zero colliding plinths', () => {
  assert.equal(WORLD_DISTRICTS.length, 11);
  const ids = new Set(WORLD_DISTRICTS.map((d) => d.id));
  assert.equal(ids.size, 11);

  for (let i = 0; i < WORLD_DISTRICTS.length; i++) {
    for (let j = i + 1; j < WORLD_DISTRICTS.length; j++) {
      const a = WORLD_DISTRICTS[i];
      const b = WORLD_DISTRICTS[j];
      const dist = Math.hypot(a.position.x - b.position.x, a.position.z - b.position.z);
      assert.ok(
        dist >= a.plinthRadius + b.plinthRadius + 3.0,
        `Districts ${a.id} and ${b.id} are too close (${dist.toFixed(2)}m)`,
      );
    }
  }
});

test('maps every primary and secondary route to its matching 3D district', () => {
  assert.equal(getDistrictForRoute('/'), 'home');
  assert.equal(getDistrictForRoute('/dashboard'), 'dashboard');
  assert.equal(getDistrictForRoute('/discover'), 'discover');
  assert.equal(getDistrictForRoute('/projects/kestrel-spatial-engine'), 'projects');
  assert.equal(getDistrictForRoute('/community'), 'community');
  assert.equal(getDistrictForRoute('/u/elena-vance'), 'community');
  assert.equal(getDistrictForRoute('/wallet'), 'wallet');
  assert.equal(getDistrictForRoute('/gaming?track=nysor'), 'gaming');
  assert.equal(getDistrictForRoute('/nysor'), 'nysor');
  assert.equal(getDistrictForRoute('/settings#spatial'), 'settings');
  assert.equal(getDistrictForRoute('/academy'), 'academy');
  assert.equal(getDistrictForRoute('/academy/labs'), 'academy');
  assert.equal(getDistrictForRoute('/unknown-route'), 'settings');
});

test('computes distinct finite camera poses for explore, destination, focused, mobile, and overview', () => {
  const hubDesk = getCameraPoseForDistrict('home');
  const hubMobile = getCameraPoseForDistrict('home', { isMobile: true });
  const overview = getCameraPoseForDistrict('home', { viewMode: 'overview' });
  const walletDest = getCameraPoseForDistrict('wallet', { workspaceMode: 'destination' });
  const walletFocus = getCameraPoseForDistrict('wallet', { workspaceMode: 'focused' });
  const walletExplore = getCameraPoseForDistrict('wallet', { workspaceMode: 'explore' });
  const projOverview = getCameraPoseForDistrict('projects', { workspaceMode: 'destination', activeTab: 'overview' });
  const projTasks = getCameraPoseForDistrict('projects', { workspaceMode: 'destination', activeTab: 'tasks' });

  for (const pose of [hubDesk, hubMobile, overview, walletDest, walletFocus, walletExplore, projOverview, projTasks]) {
    assert.ok(Number.isFinite(pose.position.x) && Number.isFinite(pose.position.y) && Number.isFinite(pose.position.z));
    assert.ok(pose.position.y > 0);
  }
  assert.ok(hubMobile.position.y > hubDesk.position.y, 'Mobile camera frames higher/wider');
  assert.ok(overview.position.y > hubDesk.position.y * 4, 'Overview elevates into aerial atlas view');
  assert.notEqual(walletDest.target.y, walletExplore.target.y, 'Destination mode frames monument above integrated stage');
  assert.ok(walletFocus.position.y > walletDest.position.y, 'Focused mode steps camera back/higher for tranquil backdrop');
  assert.notEqual(projOverview.position.x, projTasks.position.x, 'Switching project tabs shifts sanctuary camera orbit');
});

test('computes deterministic project architecture spec strictly from real telemetry', () => {
  const emptySpec = computeProjectArchitectureSpec(null);
  assert.equal(emptySpec.maturityTiers, 1);
  assert.equal(emptySpec.hasTasks, false);
  assert.equal(emptySpec.completionRatio, 0);
  assert.equal(emptySpec.milestoneArcs, 0);
  assert.equal(emptySpec.memberPylons, 0);

  const ideaSpec = computeProjectArchitectureSpec({
    slug: 'seed-idea',
    name: 'Seed Idea',
    maturityLevel: 'idea',
    tasksTotal: 0,
    tasksCompleted: 0,
    milestonesCount: 0,
    membersCount: 1,
    activeTab: 'overview',
  });
  const activeSpec = computeProjectArchitectureSpec({
    slug: 'kestrel',
    name: 'Kestrel',
    maturityLevel: 'established',
    tasksTotal: 4,
    tasksCompleted: 3,
    milestonesCount: 4,
    membersCount: 5,
    activeTab: 'roadmap',
  });

  assert.equal(ideaSpec.maturityTiers, 1);
  assert.equal(ideaSpec.memberPylons, 1);
  assert.equal(activeSpec.maturityTiers, 3);
  assert.equal(activeSpec.completionRatio, 0.75);
  assert.ok(activeSpec.progressColumnHeight > ideaSpec.progressColumnHeight);
  assert.equal(activeSpec.milestoneArcs, 4);
  assert.equal(activeSpec.memberPylons, 5);
  assert.notEqual(activeSpec.focusPlaneAngle, ideaSpec.focusPlaneAngle);
});

test('manages spatial return-point navigation stack cleanly without consecutive duplicates', () => {
  let stack = pushSpatialReturnPoint([], { route: '/', districtId: 'home', label: 'Atrium' });
  stack = pushSpatialReturnPoint(stack, { route: '/', districtId: 'home', label: 'Atrium' });
  assert.equal(stack.length, 1);
  stack = pushSpatialReturnPoint(stack, { route: '/discover', districtId: 'discover', label: 'Discover' });
  assert.equal(stack.length, 2);

  const firstPop = popSpatialReturnPoint(stack);
  assert.equal(firstPop.target?.route, '/discover');
  assert.equal(firstPop.rest.length, 1);

  const secondPop = popSpatialReturnPoint(firstPop.rest);
  assert.equal(secondPop.target?.route, '/');
  assert.equal(secondPop.rest.length, 0);

  const emptyPop = popSpatialReturnPoint([]);
  assert.equal(emptyPop.target, null);
});

test('cycles districts forward/back and resolves numeric hotkeys cleanly', () => {
  assert.equal(getAdjacentDistrict('home', 1).id, 'dashboard');
  assert.equal(getAdjacentDistrict('home', -1).id, 'academy');
  assert.equal(getAdjacentDistrict('academy', 1).id, 'home');
  assert.equal(getDistrictByHotkey('1')?.id, 'home');
  assert.equal(getDistrictByHotkey('7')?.id, 'wallet');
  assert.equal(getDistrictByHotkey('0')?.id, 'settings');
  assert.equal(getDistrictByHotkey('a')?.id, 'academy');
  assert.equal(getDistrictByHotkey('x'), null);
});

test('produces deduplicated connected world graph edges and valid waypoints', () => {
  const edges = getUniqueWorldEdges();
  assert.ok(edges.length >= 10, 'Every district should be linked into the continuous world');
  const keys = edges.map((e) => [e.from.id, e.to.id].sort().join('::'));
  assert.equal(new Set(keys).size, edges.length, 'Edges must not duplicate');

  const pts = computeWorldPathWaypoints({ x: 0, y: 0, z: 0 }, { x: 10, y: 0, z: -10 }, 4);
  assert.equal(pts.length, 5);
  assert.equal(pts[0].x, 0);
  assert.equal(pts[4].x, 10);
});

test('places live project monoliths and community nodes cleanly around district origins', () => {
  const discover = getDistrictById('discover');
  const nodes = computeProjectNodePositions([
    { slug: 'alpha', name: 'Alpha', maturityLevel: 1 },
    { slug: 'beta', name: 'Beta', maturityLevel: 4 },
    { slug: 'gamma', name: 'Gamma', maturityLevel: 5 },
  ]);
  assert.equal(nodes.length, 3);
  assert.ok(nodes[2].height > nodes[0].height, 'Higher maturity projects stand taller');
  for (const n of nodes) {
    const r = Math.hypot(n.position.x - discover.position.x, n.position.z - discover.position.z);
    assert.ok(r >= 2.5 && r <= 5.0);
  }

  const cNodes = computeCommunityNodePositions([
    { id: 'u1', label: 'Elena', username: 'elena-vance' },
    { id: 'u2', label: 'Marcus', username: 'marcus' },
  ]);
  assert.equal(cNodes.length, 2);
});

test('clamps free-roam XZ coordinates and locates nearest district accurately', () => {
  const clamped = clampPanTarget(999, -999);
  assert.equal(clamped.x, WORLD_PAN_LIMIT);
  assert.equal(clamped.z, -WORLD_PAN_LIMIT);

  assert.equal(findNearestDistrict(0, 0).id, 'home');
  assert.equal(findNearestDistrict(-18, 22).id, 'wallet');
  assert.equal(findNearestDistrict(20, 21).id, 'nysor');
  assert.equal(formatDistrictCoords(getDistrictById('home')), '+0E / +0N');
});

test('resolves Projects and Profile routes dynamically without hardcoded demo slugs', () => {
  assert.equal(resolveDistrictRoute('projects'), '/discover');
  assert.equal(
    resolveDistrictRoute('projects', { firstProjectSlug: 'atlas-core' }),
    '/projects/atlas-core',
  );
  assert.equal(
    resolveDistrictRoute('projects', {
      recentProjectSlug: 'my-active-build',
      firstProjectSlug: 'atlas-core',
    }),
    '/projects/my-active-build',
  );
  assert.equal(resolveDistrictRoute('profile'), '/login');
  assert.equal(resolveDistrictRoute('profile', { username: 'saikia' }), '/u/saikia');
  assert.equal(resolveDistrictRoute('wallet'), '/wallet');
});

test('parses and updates real recent-world history safely and deduplicates entries', () => {
  assert.deepEqual(parseRecentWorldHistory(null), { recentDistricts: [], recentProjects: [] });
  assert.deepEqual(parseRecentWorldHistory('{not-json'), { recentDistricts: [], recentProjects: [] });

  let state = parseRecentWorldHistory(
    JSON.stringify({
      recentDistricts: ['wallet', 'invalid-id', 'gaming'],
      recentProjects: [{ slug: 'alpha', name: 'Alpha', visitedAt: 100 }, { bad: true }],
    }),
  );
  assert.deepEqual(state.recentDistricts, ['wallet', 'gaming']);
  assert.equal(state.recentProjects.length, 1);

  state = recordRecentDistrict(state, 'home');
  assert.deepEqual(state.recentDistricts, ['wallet', 'gaming']);

  state = recordRecentDistrict(state, 'gaming');
  assert.deepEqual(state.recentDistricts, ['gaming', 'wallet']);

  state = recordRecentProject(state, { slug: 'beta', name: 'Beta' }, 200);
  state = recordRecentProject(state, { slug: 'alpha', name: 'Alpha Updated' }, 300);
  assert.equal(state.recentProjects[0].slug, 'alpha');
  assert.equal(state.recentProjects[0].name, 'Alpha Updated');
  assert.equal(state.recentProjects.length, 2);
});

test('separates overlapping 3D-projected district labels deterministically', () => {
  const placed = resolveCollidingLabels(
    [
      { id: 'discover', x: 420, y: 310, width: 96, height: 28, priority: 180, visible: true },
      { id: 'settings', x: 428, y: 314, width: 96, height: 28, priority: 120, visible: true },
      { id: 'wallet', x: 180, y: 500, width: 88, height: 28, priority: 150, visible: true },
      { id: 'home', x: 700, y: 400, width: 76, height: 28, priority: 900, visible: false },
    ],
    { viewportHeight: 900 },
  );

  assert.equal(placed.home.visible, false);
  assert.equal(placed.discover.visible, true);
  assert.equal(placed.settings.visible, true);
  assert.ok(
    Math.abs(placed.discover.y - placed.settings.y) >= 28,
    'Colliding labels must separate vertically by at least one label height',
  );
  assert.equal(placed.wallet.y, 500, 'Non-overlapping labels remain anchored');
});

test('every district exposes a concise plain-language purpose for first-time users', () => {
  for (const d of WORLD_DISTRICTS) {
    assert.ok(d.purpose.trim().length >= 8 && d.purpose.trim().length <= 40, `${d.id} purpose: ${d.purpose}`);
  }
});

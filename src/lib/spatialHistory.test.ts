import assert from 'node:assert/strict';
import test from 'node:test';
import {
  applyNavigationToHistory,
  buildSpatialHistoryLabel,
  createInitialSpatialHistory,
  getPreviousSpatialContext,
  isDistinctHistoryDestination,
  matchesPendingIntentTarget,
  normalizeRouteKey,
  readBrowserHistoryIdx,
  readBrowserHistoryKey,
  restoreSpatialHistory,
  updateCurrentHistoryEntryState,
  type SpatialHistoryEntry,
} from './spatialHistory';
import { resolveSpatialLocation } from './spatialLocation';

function makeEntry(
  idx: number,
  route: string,
  overrides: Partial<SpatialHistoryEntry> = {},
): SpatialHistoryEntry {
  const qIdx = route.indexOf('?');
  const pathname = qIdx >= 0 ? route.slice(0, qIdx) : route;
  const search = qIdx >= 0 ? route.slice(qIdx) : '';
  const loc = resolveSpatialLocation(pathname, search);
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

test('readBrowserHistoryIdx validates non-negative integer idx values only', () => {
  assert.equal(readBrowserHistoryIdx({ idx: 0 }), 0);
  assert.equal(readBrowserHistoryIdx({ idx: 4 }), 4);
  assert.equal(readBrowserHistoryIdx({ idx: -1 }), null);
  assert.equal(readBrowserHistoryIdx({ idx: 1.5 }), null);
  assert.equal(readBrowserHistoryIdx({ idx: '2' }), null);
  assert.equal(readBrowserHistoryIdx(null), null);
  assert.equal(readBrowserHistoryIdx(undefined), null);
  assert.equal(readBrowserHistoryIdx({}), null);
  assert.equal(readBrowserHistoryKey({ key: 'slot-abc' }), 'slot-abc');
  assert.equal(readBrowserHistoryKey({ key: 42 }), null);
  assert.equal(readBrowserHistoryKey(null), null);
});

test('reload restoration retains the active history slot, previous context, and saved workspace mode', () => {
  let state = createInitialSpatialHistory(makeEntry(0, '/', { historyKey: 'home-key' }));
  ({ state } = applyNavigationToHistory(
    state,
    makeEntry(1, '/discover', {
      historyKey: 'discover-key',
      workspaceMode: 'explore',
      viewMode: 'district',
      intent: 'world-travel',
    }),
    'PUSH',
  ));
  ({ state } = applyNavigationToHistory(
    state,
    makeEntry(2, '/wallet?section=dp', {
      historyKey: 'wallet-key',
      workspaceMode: 'focused',
      viewMode: 'district',
      intent: 'in-app',
    }),
    'PUSH',
  ));

  const restored = restoreSpatialHistory(
    JSON.stringify(state),
    makeEntry(2, '/wallet?section=dp', { historyKey: 'wallet-key' }),
  );
  assert.equal(restored.currentIdx, 2);
  assert.equal(restored.entries.length, 3);
  assert.equal(restored.entries[2].workspaceMode, 'focused');
  assert.equal(restored.entries[2].intent, 'in-app');
  assert.equal(getPreviousSpatialContext(restored)?.route, '/discover');
  assert.equal(getPreviousSpatialContext(restored)?.delta, -1);
});

test('reload restoration rejects mismatched active routes, browser keys, and malformed storage', () => {
  const state = createInitialSpatialHistory(makeEntry(0, '/', { historyKey: 'old-key' }));
  const serialized = JSON.stringify(state);

  const changedKey = restoreSpatialHistory(
    serialized,
    makeEntry(0, '/', { historyKey: 'new-key' }),
  );
  assert.equal(changedKey.entries.length, 1);
  assert.equal(changedKey.entries[0].historyKey, 'new-key');
  assert.equal(getPreviousSpatialContext(changedKey), null);

  const changedRoute = restoreSpatialHistory(serialized, makeEntry(0, '/discover'));
  assert.equal(changedRoute.entries.length, 1);
  assert.equal(changedRoute.entries[0].route, '/discover');

  const malformed = restoreSpatialHistory('{not-json', makeEntry(3, '/wallet'));
  assert.equal(malformed.currentIdx, 3);
  assert.equal(malformed.entries[0].route, '/wallet');
});

test('normalizeRouteKey strips hash, trailing slash, and sorts query parameters deterministically', () => {
  assert.equal(normalizeRouteKey('/wallet/?section=dp&tab=all#top'), '/wallet?section=dp&tab=all');
  assert.equal(normalizeRouteKey('/wallet?tab=all&section=dp'), '/wallet?section=dp&tab=all');
  assert.equal(normalizeRouteKey('/'), '/');
  assert.equal(normalizeRouteKey('/discover/'), '/discover');
  assert.equal(normalizeRouteKey('repositories'), '/repositories');
});

test('direct URL load produces null previousContext (no fabricated world history)', () => {
  const state = createInitialSpatialHistory(makeEntry(0, '/academy/labs'));
  assert.equal(getPreviousSpatialContext(state), null);
});

test('PUSH chain records ordered history and truncates forward entries after POP', () => {
  let state = createInitialSpatialHistory(makeEntry(0, '/'));
  ({ state } = applyNavigationToHistory(state, makeEntry(1, '/discover'), 'PUSH'));
  ({ state } = applyNavigationToHistory(state, makeEntry(2, '/repositories'), 'PUSH'));
  assert.equal(state.entries.length, 3);
  assert.equal(getPreviousSpatialContext(state)?.route, '/discover');
  assert.equal(getPreviousSpatialContext(state)?.delta, -1);

  // Browser Back to /discover (idx 1)
  const popBack = applyNavigationToHistory(state, makeEntry(1, '/discover'), 'POP');
  state = popBack.state;
  assert.equal(popBack.restoredEntry?.route, '/discover');
  assert.equal(state.entries.length, 3, 'POP must not duplicate or push exited route');
  assert.equal(getPreviousSpatialContext(state)?.route, '/');
  assert.equal(getPreviousSpatialContext(state)?.delta, -1);

  // Navigate to a new route /wallet (idx 2): forward entry /repositories is truncated
  ({ state } = applyNavigationToHistory(state, makeEntry(2, '/wallet'), 'PUSH'));
  assert.deepEqual(
    state.entries.map((e) => e.route),
    ['/', '/discover', '/wallet'],
  );
  assert.equal(getPreviousSpatialContext(state)?.route, '/discover');
});

test('POP restores saved workspaceMode, viewMode, intent, district, and room without pushing exited route', () => {
  let state = createInitialSpatialHistory(makeEntry(0, '/'));
  ({ state } = applyNavigationToHistory(
    state,
    makeEntry(1, '/repositories', {
      workspaceMode: 'explore',
      viewMode: 'district',
      intent: 'world-travel',
    }),
    'PUSH',
  ));
  ({ state } = applyNavigationToHistory(
    state,
    makeEntry(2, '/wallet?section=dp', {
      workspaceMode: 'destination',
      viewMode: 'district',
      intent: 'in-app',
    }),
    'PUSH',
  ));

  // Browser Back to /repositories
  const backRes = applyNavigationToHistory(state, makeEntry(1, '/repositories'), 'POP');
  state = backRes.state;
  assert.ok(backRes.restoredEntry);
  assert.equal(backRes.restoredEntry.workspaceMode, 'explore');
  assert.equal(backRes.restoredEntry.viewMode, 'district');
  assert.equal(backRes.restoredEntry.intent, 'world-travel');
  assert.equal(backRes.restoredEntry.roomId, makeEntry(1, '/repositories').roomId);
  assert.equal(state.currentIdx, 1);
  assert.equal(getPreviousSpatialContext(state)?.route, '/');

  // Browser Forward back to /wallet?section=dp
  const fwdRes = applyNavigationToHistory(state, makeEntry(2, '/wallet?section=dp'), 'POP');
  state = fwdRes.state;
  assert.ok(fwdRes.restoredEntry);
  assert.equal(fwdRes.restoredEntry.workspaceMode, 'destination');
  assert.equal(fwdRes.restoredEntry.intent, 'in-app');
  assert.equal(getPreviousSpatialContext(state)?.route, '/repositories');
});

test('query-string changes that map to distinct rooms are treated as distinct history destinations', () => {
  const walletDp = makeEntry(1, '/wallet?section=dp');
  const walletGaming = makeEntry(2, '/wallet?section=gaming');
  assert.equal(isDistinctHistoryDestination(walletDp, walletGaming), true);

  let state = createInitialSpatialHistory(makeEntry(0, '/'));
  ({ state } = applyNavigationToHistory(state, walletDp, 'PUSH'));
  ({ state } = applyNavigationToHistory(state, walletGaming, 'PUSH'));
  const prevWallet = getPreviousSpatialContext(state);
  assert.equal(prevWallet?.route, '/wallet?section=dp');
  assert.equal(prevWallet?.delta, -1);

  const discover = makeEntry(3, '/discover');
  const discoverRoadmap = makeEntry(4, '/discover?view=roadmap');
  assert.equal(isDistinctHistoryDestination(discover, discoverRoadmap), true);
  ({ state } = applyNavigationToHistory(state, discover, 'PUSH'));
  ({ state } = applyNavigationToHistory(state, discoverRoadmap, 'PUSH'));
  assert.equal(getPreviousSpatialContext(state)?.route, '/discover');
  assert.equal(getPreviousSpatialContext(state)?.delta, -1);

  const projectOverview = makeEntry(5, '/projects/demo-app');
  const projectTasks = makeEntry(6, '/projects/demo-app?tab=tasks');
  assert.equal(isDistinctHistoryDestination(projectOverview, projectTasks), true);
  ({ state } = applyNavigationToHistory(state, projectOverview, 'PUSH'));
  ({ state } = applyNavigationToHistory(state, projectTasks, 'PUSH'));
  assert.equal(getPreviousSpatialContext(state)?.route, '/projects/demo-app');
  assert.equal(getPreviousSpatialContext(state)?.delta, -1);
});

test('non-room query filters are skipped when computing previousContext delta', () => {
  let state = createInitialSpatialHistory(makeEntry(0, '/repositories'));
  ({ state } = applyNavigationToHistory(state, makeEntry(1, '/discover'), 'PUSH'));
  ({ state } = applyNavigationToHistory(state, makeEntry(2, '/discover?q=rust'), 'PUSH'));
  const prev = getPreviousSpatialContext(state);
  assert.equal(prev?.route, '/repositories');
  assert.equal(prev?.delta, -2);

  // Direct load followed only by a filter change still has null previousContext
  let directFiltered = createInitialSpatialHistory(makeEntry(0, '/discover'));
  ({ state: directFiltered } = applyNavigationToHistory(
    directFiltered,
    makeEntry(1, '/discover?q=rust'),
    'PUSH',
  ));
  assert.equal(getPreviousSpatialContext(directFiltered), null);
});

test('updateCurrentHistoryEntryState patches current slot in place without altering prior slots', () => {
  let state = createInitialSpatialHistory(makeEntry(0, '/discover', { workspaceMode: 'destination' }));
  ({ state } = applyNavigationToHistory(
    state,
    makeEntry(1, '/repositories', { workspaceMode: 'destination', intent: 'portal' }),
    'PUSH',
  ));

  // Closing a portal returns current room to explore mode in place
  const closed = updateCurrentHistoryEntryState(state, {
    workspaceMode: 'explore',
    viewMode: 'district',
    intent: 'world-travel',
  });
  assert.equal(closed.entries[0].workspaceMode, 'destination');
  assert.equal(closed.entries[1].workspaceMode, 'explore');
  assert.equal(closed.entries[1].intent, 'world-travel');
  assert.equal(getPreviousSpatialContext(closed)?.route, '/discover');

  // Identical patch returns same state reference (no unnecessary rerenders)
  const noop = updateCurrentHistoryEntryState(closed, {
    workspaceMode: 'explore',
    viewMode: 'district',
    intent: 'world-travel',
  });
  assert.equal(noop, closed);
});

test('REPLACE overwrites the current slot while preserving forward history', () => {
  let state = createInitialSpatialHistory(makeEntry(0, '/discover'));
  ({ state } = applyNavigationToHistory(state, makeEntry(1, '/repositories'), 'PUSH'));
  ({ state } = applyNavigationToHistory(state, makeEntry(0, '/academy/labs'), 'REPLACE'));
  assert.deepEqual(
    state.entries.map((e) => e.route),
    ['/academy/labs', '/repositories'],
  );
  assert.equal(state.currentIdx, 0);
});

test('matchesPendingIntentTarget honors query params and rejects distinct room-selecting query variants', () => {
  assert.equal(matchesPendingIntentTarget('/wallet?section=dp', '/wallet?section=dp', '/wallet'), true);
  assert.equal(matchesPendingIntentTarget('/wallet?section=dp', '/wallet?section=gaming', '/wallet'), false);
  assert.equal(matchesPendingIntentTarget('/wallet', '/wallet?sort=recent', '/wallet'), true);
  assert.equal(matchesPendingIntentTarget('/wallet', '/wallet?section=gaming', '/wallet'), false);
  assert.equal(matchesPendingIntentTarget('/discover', '/discover?q=rust', '/discover'), true);
  assert.equal(matchesPendingIntentTarget('/discover', '/discover?view=roadmap', '/discover'), false);
  assert.equal(matchesPendingIntentTarget(undefined, '/wallet', '/wallet'), true);
});

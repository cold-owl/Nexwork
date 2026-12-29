import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { getActivePresentationSlot } from './adaptiveWorkspace';
import {
  DEFAULT_WORK_ROUTE,
  resolveEnterWorldAction,
  resolveExperienceMode,
  resolveOpenWorkAction,
  sanitizeWorkRoute,
} from './experienceSwitch';

test('resolveExperienceMode accurately distinguishes Work vs World states', () => {
  assert.equal(
    resolveExperienceMode({ isHome: true, viewMode: 'overview', workspaceMode: 'explore' }),
    'world',
  );
  assert.equal(
    resolveExperienceMode({ isHome: false, viewMode: 'district', workspaceMode: 'explore' }),
    'world',
  );
  assert.equal(
    resolveExperienceMode({ isHome: false, viewMode: 'overview', workspaceMode: 'destination' }),
    'world',
  );
  assert.equal(
    resolveExperienceMode({ isHome: false, viewMode: 'district', workspaceMode: 'destination', hudHidden: true }),
    'world',
  );
  assert.equal(
    resolveExperienceMode({ isHome: false, viewMode: 'district', workspaceMode: 'destination' }),
    'work',
  );
  assert.equal(
    resolveExperienceMode({ isHome: false, viewMode: 'district', workspaceMode: 'focused' }),
    'work',
  );
});

test('entering World from a Work route preserves the route and composition preference', () => {
  const fromFramed = resolveEnterWorldAction({
    isHome: false,
    currentRouteKey: '/discover?tab=people',
    viewMode: 'district',
    workspaceMode: 'destination',
    portalState: 'idle',
  });
  assert.equal(fromFramed.kind, 'explore-current-route');
  assert.equal(fromFramed.nextViewMode, 'district');
  assert.equal(fromFramed.nextWorkspaceMode, 'explore');
  assert.equal(fromFramed.preservedWorkRoute, '/discover?tab=people');
  assert.equal(fromFramed.preservedWorkspaceMode, 'destination');

  const fromFocused = resolveEnterWorldAction({
    isHome: false,
    currentRouteKey: '/projects/kestrel-spatial-engine?tab=tasks',
    viewMode: 'district',
    workspaceMode: 'focused',
    portalState: 'idle',
  });
  assert.equal(fromFocused.kind, 'explore-current-route');
  assert.equal(fromFocused.preservedWorkRoute, '/projects/kestrel-spatial-engine?tab=tasks');
  assert.equal(fromFocused.preservedWorkspaceMode, 'focused');
});

test('entering World closes an open portal or cancels an active portal cleanly', () => {
  const openPortal = resolveEnterWorldAction({
    isHome: false,
    currentRouteKey: '/discover',
    viewMode: 'district',
    workspaceMode: 'destination',
    portalState: 'open',
  });
  assert.equal(openPortal.kind, 'close-portal');
  assert.equal(openPortal.preservedWorkRoute, '/discover');

  const expandingPortal = resolveEnterWorldAction({
    isHome: false,
    currentRouteKey: '/academy',
    viewMode: 'district',
    workspaceMode: 'explore',
    portalState: 'expanding',
  });
  assert.equal(expandingPortal.kind, 'cancel-portal');
});

test('opening Work reveals the current route or restores the preserved Work destination from home', () => {
  // Returning to Work while still on /discover?tab=people stays on that route and restores focused mode
  const revealSameRoute = resolveOpenWorkAction({
    isHome: false,
    currentRouteKey: '/discover?tab=people',
    viewMode: 'district',
    workspaceMode: 'explore',
    lastWorkRoute: '/academy',
    lastWorkWorkspaceMode: 'focused',
  });
  assert.equal(revealSameRoute.kind, 'reveal-current-route');
  assert.equal(revealSameRoute.targetRoute, null);
  assert.equal(revealSameRoute.nextWorkspaceMode, 'focused');

  // Opening Work from `/` restores the exact original Work route (including query string)
  const restoreFromHome = resolveOpenWorkAction({
    isHome: true,
    currentRouteKey: '/',
    viewMode: 'overview',
    workspaceMode: 'explore',
    lastWorkRoute: '/projects/kestrel-spatial-engine?tab=tasks',
    lastWorkWorkspaceMode: 'destination',
  });
  assert.equal(restoreFromHome.kind, 'navigate-work-route');
  assert.equal(restoreFromHome.targetRoute, '/projects/kestrel-spatial-engine?tab=tasks');
  assert.equal(restoreFromHome.nextWorkspaceMode, 'destination');

  // Fresh session at `/` with no prior Work route opens DEFAULT_WORK_ROUTE
  const freshFromHome = resolveOpenWorkAction({
    isHome: true,
    currentRouteKey: '/',
    viewMode: 'overview',
    workspaceMode: 'explore',
    lastWorkRoute: null,
    lastWorkWorkspaceMode: 'destination',
  });
  assert.equal(freshFromHome.kind, 'navigate-work-route');
  assert.equal(freshFromHome.targetRoute, DEFAULT_WORK_ROUTE);

  // Clicking Work when already in Work is a safe no-op
  const alreadyWork = resolveOpenWorkAction({
    isHome: false,
    currentRouteKey: '/settings',
    viewMode: 'district',
    workspaceMode: 'destination',
    lastWorkRoute: '/settings',
    lastWorkWorkspaceMode: 'destination',
  });
  assert.equal(alreadyWork.kind, 'already-work');
});

test('sanitizeWorkRoute rejects home, external, and malformed paths', () => {
  assert.equal(sanitizeWorkRoute('/'), null);
  assert.equal(sanitizeWorkRoute(''), null);
  assert.equal(sanitizeWorkRoute('//evil.com/path'), null);
  assert.equal(sanitizeWorkRoute('https://evil.com'), null);
  assert.equal(sanitizeWorkRoute('/discover?b=2&a=1'), '/discover?a=1&b=2');
});

test('getActivePresentationSlot hides project sanctuary when exploring World on desktop', () => {
  assert.equal(
    getActivePresentationSlot({
      isHomeHub: false,
      isProjectSanctuary: true,
      viewMode: 'district',
      workspaceMode: 'explore',
      hudHidden: false,
    }),
    'none',
  );
  assert.equal(
    getActivePresentationSlot({
      isHomeHub: false,
      isProjectSanctuary: true,
      viewMode: 'district',
      workspaceMode: 'destination',
      hudHidden: false,
    }),
    'sanctuary-overlay',
  );
});

test('UnifiedTopBar gates Work/World switch strictly on worldEligible with no duplicate nav bar or renderer', () => {
  const topBarSrc = readFileSync(resolve(process.cwd(), 'src/components/world/UnifiedTopBar.tsx'), 'utf8');
  const appLayoutSrc = readFileSync(resolve(process.cwd(), 'src/components/layout/AppLayout.tsx'), 'utf8');
  const appSrc = readFileSync(resolve(process.cwd(), 'src/App.tsx'), 'utf8');

  assert.equal((topBarSrc.match(/<header\b/g) ?? []).length, 1);
  assert.ok(topBarSrc.includes('data-testid="experience-mode-switch"'));
  assert.ok(topBarSrc.includes('data-testid="switch-to-work-button"'));
  assert.ok(topBarSrc.includes('data-testid="switch-to-world-button"'));
  assert.ok(
    /\{worldEligible \? \([\s\S]*?data-testid="experience-mode-switch"/.test(topBarSrc),
    'Work | World switch must be gated behind worldEligible so mobile never sees World launch controls',
  );
  assert.ok(appLayoutSrc.includes('enterWorld()'));
  assert.ok(appLayoutSrc.includes('onClick={openWork}'));
  assert.equal((appSrc.match(/<Routes\b/g) ?? []).length, 1);
  assert.equal((appLayoutSrc.match(/<SpatialWorldCanvas\b/g) ?? []).length, 1);
});

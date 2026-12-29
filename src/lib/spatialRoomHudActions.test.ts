import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  NOCTURNE_ENDPOINT_ROOMS,
  type RoomArchetype,
} from './nocturneEndpointRegistry';
import {
  ARCHETYPE_CONTEXTUAL_ACTIONS,
  extractDynamicRouteContext,
  resolveContextualHudActions,
} from './spatialRoomHudActions';

const REAL_ROUTE_BASES = new Set([
  '/',
  '/discover',
  '/repositories',
  '/search',
  '/roadmap',
  '/analytics',
  '/projects/create',
  '/community',
  '/dashboard',
  '/notifications',
  '/settings',
  '/mentorship',
  '/organizations',
  '/opportunities',
  '/services',
  '/orders',
  '/ecosystem',
  '/extensions',
  '/wallet',
  '/credits',
  '/cloud',
  '/achievements',
  '/gaming',
  '/nysor',
  '/challenges',
  '/guilds',
  '/collaboration',
  '/leaderboards',
  '/talent',
  '/assistant',
  '/admin',
  '/network',
  '/academy',
  '/academy/labs',
  '/academy/assignments',
  '/academy/library',
  '/academy/theatre',
  '/academy/mentor',
  '/academy/achievements',
  '/login',
  '/register',
  '/forgot-password',
  '/reset-password',
  '/verify-email',
  '/about',
  '/guidelines',
  '/privacy',
  '/terms',
  '/contact',
]);

function isValidTargetRoute(route: string): boolean {
  const base = route.split('?')[0];
  if (REAL_ROUTE_BASES.has(base)) return true;
  if (/^\/(projects|organizations|guilds|challenges)\/[^/:]+$/.test(base)) return true;
  if (/^\/u\/[^/:]+(\/portfolio)?$/.test(base)) return true;
  return false;
}

test('All 29 RoomArchetype values have explicit contextual action specs and zero hardcoded roomIds', () => {
  const usedArchetypes = new Set<RoomArchetype>(NOCTURNE_ENDPOINT_ROOMS.map((r) => r.roomArchetype));
  const defined = Object.keys(ARCHETYPE_CONTEXTUAL_ACTIONS) as RoomArchetype[];
  assert.equal(defined.length, 29);

  for (const arch of usedArchetypes) {
    const specs = ARCHETYPE_CONTEXTUAL_ACTIONS[arch];
    assert.ok(specs && specs.length >= 3, `Archetype ${arch} should define >= 3 contextual actions`);
    assert.ok(
      specs.some((s) => s.tier === 'primary'),
      `Archetype ${arch} must have at least one primary action`,
    );
  }

  const source = readFileSync(resolve(process.cwd(), 'src/lib/spatialRoomHudActions.ts'), 'utf8');
  for (const room of NOCTURNE_ENDPOINT_ROOMS) {
    assert.equal(
      source.includes(`'${room.roomId}'`) || source.includes(`"${room.roomId}"`),
      false,
      `Found hardcoded roomId literal "${room.roomId}" in spatialRoomHudActions.ts`,
    );
  }
});

test('All 79 registered rooms resolve valid contextual actions pointing strictly to real routes/events/controllers', () => {
  assert.equal(NOCTURNE_ENDPOINT_ROOMS.length, 79);
  for (const room of NOCTURNE_ENDPOINT_ROOMS) {
    const res = resolveContextualHudActions({
      roomId: room.roomId,
      isAuthenticated: true,
      platformRole: 'admin',
      inBuilding: true,
      realtimeConnected: true,
      dynamicContext: {
        projectSlug: 'kestrel-spatial-engine',
        orgSlug: 'north-foundry',
        guildSlug: 'atlas-builders',
        challengeSlug: 'graph-paths',
        username: 'maya-dev',
      },
    });
    assert.ok(res, `Expected contextual actions for ${room.roomId}`);
    assert.ok(res.primaryActions.length >= 1, `Missing primary action for ${room.roomId}`);
    assert.ok(res.allActions.length >= 3, `Too few actions for ${room.roomId}`);
    for (const action of res.allActions) {
      if (action.dispatch?.kind === 'route') {
        assert.ok(
          isValidTargetRoute(action.dispatch.route),
          `Room ${room.roomId} action ${action.id} targets invalid route: ${action.dispatch.route}`,
        );
      }
      if (!action.available) {
        assert.ok(action.disabledReason && action.disabledReason.length > 0);
      }
    }
  }
});

test('Parameterized project and entity context is preserved and never silently redirected', () => {
  assert.deepEqual(extractDynamicRouteContext('/projects/kestrel-spatial-engine'), {
    projectSlug: 'kestrel-spatial-engine',
    slug: 'kestrel-spatial-engine',
  });
  assert.deepEqual(extractDynamicRouteContext('/u/maya-dev/portfolio'), { username: 'maya-dev' });
  assert.deepEqual(extractDynamicRouteContext('/projects/create'), {});

  // With projectSlug present
  const bound = resolveContextualHudActions({
    roomId: 'pd-project-command',
    isAuthenticated: true,
    dynamicContext: { projectSlug: 'kestrel-spatial-engine' },
  });
  assert.ok(bound);
  assert.equal(bound.entityLabel, 'kestrel-spatial-engine');
  const docsAction = bound.allActions.find((a) => a.id === 'open-project-docs');
  assert.equal(docsAction?.available, true);
  assert.deepEqual(docsAction?.dispatch, {
    kind: 'route',
    route: '/projects/kestrel-spatial-engine?tab=knowledge',
    intent: 'in-app',
  });
  const tasksAction = bound.primaryActions.find((a) => a.id === 'open-project-tasks');
  assert.deepEqual(tasksAction?.dispatch, {
    kind: 'route',
    route: '/projects/kestrel-spatial-engine?tab=tasks',
    intent: 'in-app',
  });

  // Without projectSlug present, slug-bound actions disable explicitly
  const unbound = resolveContextualHudActions({
    roomId: 'pd-project-command',
    isAuthenticated: true,
    dynamicContext: {},
  });
  assert.ok(unbound);
  assert.equal(unbound.entityLabel, null);
  const unboundTasks = unbound.allActions.find((a) => a.id === 'open-project-tasks');
  assert.equal(unboundTasks?.available, false);
  assert.equal(unboundTasks?.disabledReason, 'Select a project first.');
  const browse = unbound.allActions.find((a) => a.id === 'browse-all-projects');
  assert.equal(browse?.available, true);
});

test('Authentication and platformRole restrictions protect admin-ops, private-booth, and wallet-vault', () => {
  const signedOutAdmin = resolveContextualHudActions({
    roomId: 'cn-admin-ops',
    isAuthenticated: false,
  });
  assert.equal(signedOutAdmin?.primaryActions[0]?.available, false);
  assert.equal(signedOutAdmin?.primaryActions[0]?.disabledReason, 'Sign in required.');

  const memberAdmin = resolveContextualHudActions({
    roomId: 'cn-admin-ops',
    isAuthenticated: true,
    platformRole: 'user',
  });
  assert.equal(memberAdmin?.primaryActions[0]?.available, false);
  assert.equal(memberAdmin?.primaryActions[0]?.disabledReason, 'Admin or moderator role required.');

  const modAdmin = resolveContextualHudActions({
    roomId: 'cn-admin-ops',
    isAuthenticated: true,
    platformRole: 'moderator',
  });
  assert.equal(modAdmin?.primaryActions[0]?.available, true);
  assert.equal(modAdmin?.primaryActions[0]?.requiresConfirmation, true);

  const signedOutPrivate = resolveContextualHudActions({
    roomId: 'cm-messages-booth',
    isAuthenticated: false,
  });
  assert.equal(signedOutPrivate?.primaryActions[0]?.available, false);
  assert.equal(signedOutPrivate?.primaryActions[0]?.disabledReason, 'Sign in required.');

  const signedOutWallet = resolveContextualHudActions({
    roomId: 'ex-dp-ledger',
    isAuthenticated: false,
  });
  assert.equal(signedOutWallet?.primaryActions[0]?.available, false);
  assert.equal(signedOutWallet?.primaryActions[0]?.disabledReason, 'Sign in required.');
});

test('Economy-boundary rooms require confirmation for real-currency actions and isolate ledgers', () => {
  const commerce = resolveContextualHudActions({
    roomId: 'ex-commerce-counter',
    isAuthenticated: true,
    platformRole: 'user',
  });
  assert.ok(commerce);
  const openExchange = commerce.primaryActions.find((a) => a.id === 'open-commerce');
  assert.equal(openExchange?.requiresConfirmation, true);
  const services = commerce.secondaryActions.find((a) => a.id === 'open-services');
  assert.equal(services?.requiresConfirmation, true);

  const dp = resolveContextualHudActions({
    roomId: 'ex-dp-ledger',
    isAuthenticated: true,
    platformRole: 'user',
    currentRoute: '/wallet?section=dp',
  });
  assert.ok(dp);
  const dupDp = dp.secondaryActions.find((a) => a.id === 'open-dp-ledger');
  assert.equal(dupDp?.available, false);
  assert.equal(dupDp?.disabledReason, 'Already viewing this destination.');
  assert.equal(dp.secondaryActions.find((a) => a.id === 'open-pr-chamber')?.available, true);
});

test('Arrival atrium retains concourse actions with zero display controls and respects interior gating', () => {
  const atrium = resolveContextualHudActions({
    roomId: 'cn-arrival-atrium',
    isAuthenticated: false,
    inBuilding: false,
  });
  assert.ok(atrium);
  assert.equal(atrium.hasDisplay, false);
  assert.deepEqual(
    atrium.primaryActions.map((a) => a.id),
    ['open-directory', 'open-transit', 'open-search'],
  );
  assert.equal(
    atrium.allActions.some((a) => a.dispatch?.kind === 'display'),
    false,
  );

  // Exterior camera inspection action disables cleanly outside a building
  const outsideGallery = resolveContextualHudActions({
    roomId: 'pd-discovery-gallery',
    inBuilding: false,
  });
  const inspect = outsideGallery?.allActions.find((a) => a.id === 'inspect-exhibit');
  assert.equal(inspect?.available, false);
  assert.equal(inspect?.disabledReason, 'Enter room first.');
});

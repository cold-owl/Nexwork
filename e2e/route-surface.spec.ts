import { expect, test } from '@playwright/test';
import {
  NOCTURNE_ENDPOINT_ROOMS,
  resolveDynamicRouteWithContext,
} from '../src/lib/nocturneEndpointRegistry';
import {
  assertNoHorizontalOverflow,
  attachRuntimeMonitor,
} from './helpers/readiness';

const ROUTE_CONTEXT = {
  slug: 'route-smoke-item',
  projectSlug: 'route-smoke-project',
  orgSlug: 'route-smoke-organization',
  guildSlug: 'route-smoke-guild',
  challengeSlug: 'route-smoke-challenge',
  username: 'route-smoke-member',
  chamber: 'languages',
};

function buildRouteSurfaceCases() {
  const cases = new Map<string, string>();

  for (const room of NOCTURNE_ENDPOINT_ROOMS) {
    const templates = new Set([room.route, ...room.aliases]);
    for (const template of templates) {
      const route = resolveDynamicRouteWithContext(
        { ...room, route: template },
        ROUTE_CONTEXT,
      );
      if (!route) {
        throw new Error(`Could not resolve route template "${template}" for room ${room.roomId}.`);
      }
      const existingRoom = cases.get(route);
      if (existingRoom && existingRoom !== room.roomId) {
        throw new Error(`Route "${route}" maps to both ${existingRoom} and ${room.roomId}.`);
      }
      cases.set(route, room.roomId);
    }
  }

  return [...cases.entries()]
    .map(([route, roomId]) => ({ route, roomId }))
    .sort((a, b) => a.route.localeCompare(b.route));
}

const ROUTE_SURFACE_CASES = buildRouteSurfaceCases();

test.describe('Complete Nocturne route surface', () => {
  test('every registered room and explicit alias is directly served and resolves to its unique room', async ({ page, request }) => {
    test.setTimeout(240_000);
    expect(ROUTE_SURFACE_CASES.length).toBeGreaterThanOrEqual(79);

    // Confirm direct links work too, not only in-app navigation.
    for (let offset = 0; offset < ROUTE_SURFACE_CASES.length; offset += 8) {
      const batch = ROUTE_SURFACE_CASES.slice(offset, offset + 8);
      await Promise.all(batch.map(async ({ route }) => {
        const response = await request.get(route);
        expect(response.status(), `Direct route failed: ${route}`).toBe(200);
        expect(
          response.headers()['content-type'] ?? '',
          `Direct route did not return HTML: ${route}`,
        ).toContain('text/html');
      }));
    }

    await page.emulateMedia({ reducedMotion: 'reduce' });
    const monitor = attachRuntimeMonitor(page);
    await page.goto('/');
    const appShell = page.locator('[data-canonical-room]');

    for (const { route, roomId } of ROUTE_SURFACE_CASES) {
      // BrowserRouter listens for popstate. This exercises the real route component and
      // persistent world shell without paying the cost of reloading the 3D scene each time.
      await page.evaluate((nextRoute) => {
        const next = new URL(nextRoute, window.location.origin);
        window.history.pushState({}, '', `${next.pathname}${next.search}${next.hash}`);
        window.dispatchEvent(new PopStateEvent('popstate', { state: window.history.state }));
      }, route);

      await expect(
        appShell,
        `${route} must resolve to the dedicated room ${roomId}`,
      ).toHaveAttribute('data-canonical-room', roomId, { timeout: 12_000 });
      await expect(appShell).toHaveAttribute('data-destination-mapped', 'true');
      await expect(page.locator('body')).toBeVisible();
      await assertNoHorizontalOverflow(page);
    }

    expect(monitor.pageErrors, `Uncaught page errors: ${monitor.pageErrors.join('; ')}`).toEqual([]);
    const unexpectedApiErrors = monitor.apiServerErrors.filter((entry) => /^50[024] /.test(entry));
    expect(
      unexpectedApiErrors,
      `Unexpected API server errors: ${unexpectedApiErrors.join('; ')}`,
    ).toEqual([]);
    monitor.detach();
  });
});

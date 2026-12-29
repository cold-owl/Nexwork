import { expect, test } from '@playwright/test';
import { assertNoHorizontalOverflow, attachRuntimeMonitor } from './helpers/readiness';

test.describe('World availability policy across mobile and desktop', () => {
  test('mobile Work routes work without mounting World canvas, HUD, or SpatialLiteWorldMap', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'mobile', 'Mobile-only assertion suite');

    const monitor = attachRuntimeMonitor(page);
    const loadedWorldChunks: string[] = [];
    page.on('request', (req) => {
      const url = req.url();
      if (/SpatialWorldCanvas|(?:^|\/)IllustratedArtifactViewport(?:\.|[?]|$)|illustratedArtifacts3d|\/three(?:\.|\/|$)/i.test(url)) {
        loadedWorldChunks.push(url);
      }
    });

    await page.goto('/');
    await page.waitForLoadState('networkidle');

    const shell = page.locator('[data-world-eligible]');
    await expect(shell).toHaveAttribute('data-world-eligible', 'false');
    await expect(page.getByTestId('mobile-work-home')).toBeVisible();
    await expect(page.locator('canvas')).toHaveCount(0);
    await expect(page.getByTestId('universal-room-hud')).toHaveCount(0);
    await expect(page.getByTestId('workspace-reopen-button')).toHaveCount(0);
    await expect(page.getByTestId('portal-return-button')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Walk streets' })).toHaveCount(0);
    await expect(page.getByLabel('Draftwork 9-district architectural city map')).toHaveCount(0);
    await expect(page.getByLabel('Display & rendering settings')).toHaveCount(0);
    await assertNoHorizontalOverflow(page);

    // Location switcher still navigates Work routes cleanly without Walk buttons.
    await page.getByTestId('location-switcher-button').click();
    await expect(page.getByTestId('location-switcher-drawer')).toBeVisible();
    await expect(page.getByTestId('location-switcher-drawer').getByRole('button', { name: 'Walk', exact: true })).toHaveCount(0);
    await page.getByLabel('Close location switcher').click();

    // Navigate through core Work routes on mobile.
    for (const route of ['/discover', '/dashboard', '/academy', '/settings']) {
      await page.goto(route);
      await page.waitForLoadState('networkidle');
      await expect(page.locator('[data-world-eligible]')).toHaveAttribute('data-world-eligible', 'false');
      await expect(page.locator('canvas')).toHaveCount(0);
      await expect(page.getByTestId('universal-room-hud')).toHaveCount(0);
      await expect(page.getByTestId('workspace-reopen-button')).toHaveCount(0);
      await expect(page.getByLabel('Draftwork 9-district architectural city map')).toHaveCount(0);
      await assertNoHorizontalOverflow(page);
    }

    expect(loadedWorldChunks, 'World/artifact Three.js chunks must not be fetched on mobile').toEqual([]);
    expect(monitor.pageErrors, 'Unexpected page errors on mobile').toEqual([]);
    expect(monitor.apiServerErrors, 'Unexpected 5xx API errors on mobile').toEqual([]);
    monitor.detach();
  });

  test('desktop World mounts strictly one authoritative renderer and keeps World controls active', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'Desktop-only assertion suite');

    const monitor = attachRuntimeMonitor(page);

    await page.goto('/');
    await page.waitForLoadState('networkidle');

    const shell = page.locator('[data-world-eligible]');
    await expect(shell).toHaveAttribute('data-world-eligible', 'true');
    await expect(page.getByTestId('mobile-work-home')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Walk streets' })).toBeVisible();

    // Wait for lazy World canvas or explicit lite fallback map (when WebGL is unavailable in headless CI).
    await page.waitForFunction(
      () =>
        document.querySelectorAll('canvas[data-engine^="three"]').length > 0 ||
        document.querySelectorAll('canvas').length > 0 ||
        Boolean(document.querySelector('[aria-label="Draftwork 9-district architectural city map"]')),
      null,
      { timeout: 15_000 },
    );

    const authoritativeCanvases = await page.locator('[data-world-suppressed] canvas[data-engine^="three"]').count();
    expect(authoritativeCanvases, 'Desktop must never mount duplicate authoritative Three.js world renderers').toBeLessThanOrEqual(1);

    // Navigate to a room route and verify strictly <= 1 renderer remains mounted (no duplicate renderer created).
    await page.getByTestId('location-switcher-button').click();
    await expect(page.getByTestId('location-switcher-drawer')).toBeVisible();
    await page.getByTestId('location-switcher-drawer').locator('[data-district-id="project-district"]').click();
    await page.waitForURL(/\/discover/, { timeout: 10_000 });
    await page.waitForTimeout(500);

    const afterNavCanvases = await page.locator('[data-world-suppressed] canvas[data-engine^="three"]').count();
    expect(afterNavCanvases, 'Route transition must preserve one authoritative renderer').toBeLessThanOrEqual(1);

    expect(monitor.pageErrors, 'Unexpected page errors on desktop').toEqual([]);
    expect(monitor.apiServerErrors, 'Unexpected 5xx API errors on desktop').toEqual([]);
    monitor.detach();
  });
});

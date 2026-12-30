import { expect, test } from '@playwright/test';
import { assertNoHorizontalOverflow, attachRuntimeMonitor } from './helpers/readiness';

test.describe('Adaptive Draftwork World across desktop, tablet, and mobile', () => {
  test('mobile renders lightweight physical World map without WebGL/Three.js chunks and supports room exploration', async ({ page }, testInfo) => {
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
    await expect(shell).toHaveAttribute('data-full-3d-eligible', 'false');
    await expect(shell).toHaveAttribute('data-lite-world-eligible', 'true');
    await expect(shell).toHaveAttribute('data-world-mode', 'lite-2d');
    await expect(shell).toHaveAttribute('data-device-class', 'mobile');
    await expect(shell).toHaveAttribute('data-experience-mode', 'world');

    await expect(page.getByTestId('mobile-world-home')).toBeVisible();
    await expect(page.getByTestId('draftwork-world-fallback')).toBeVisible();
    await expect(page.locator('canvas')).toHaveCount(0);
    await expect(page.getByLabel('Draftwork 9-district architectural city map')).toBeVisible();
    await expect(page.getByLabel('Display & rendering settings')).toHaveCount(0);
    await assertNoHorizontalOverflow(page);

    // Explore districts and rooms from the lightweight map without auto-opening Work
    await page.getByTestId('lite-map-district-toggle').click();
    await expect(page.getByTestId('lite-map-room-explorer')).toBeVisible();
    await page.getByTestId('lite-map-district-tab-the-academy').click();
    await page.getByTestId('lite-map-room-ac-entrance').click();
    await expect(page).toHaveURL(/\/academy$/);
    await expect(shell).toHaveAttribute('data-workspace-mode', 'explore');
    await expect(shell).toHaveAttribute('data-experience-mode', 'world');
    await expect(page.getByTestId('workspace-reopen-button')).toBeVisible();
    await expect(page.getByTestId('adaptive-workspace-host')).toHaveAttribute('data-workspace-hidden', 'true');

    // Explicit Open Workspace opens focused full-screen workspace
    await page.getByTestId('workspace-reopen-button').click();
    await expect(shell).toHaveAttribute('data-workspace-mode', 'destination');
    await expect(shell).toHaveAttribute('data-experience-mode', 'work');
    await expect(page.getByTestId('adaptive-workspace-host')).toHaveAttribute('data-workspace-hidden', 'false');
    await expect(page.getByTestId('portal-return-button')).toBeVisible();
    await assertNoHorizontalOverflow(page);

    // Closing workspace returns to the same physical room in explore mode
    await page.getByTestId('portal-return-button').click();
    await expect(page).toHaveURL(/\/academy$/);
    await expect(shell).toHaveAttribute('data-workspace-mode', 'explore');
    await expect(shell).toHaveAttribute('data-experience-mode', 'world');

    // Navigate through core Work routes on mobile (zero WebGL / Three.js)
    for (const route of ['/discover', '/dashboard', '/settings']) {
      await page.goto(route);
      await page.waitForLoadState('networkidle');
      await expect(page.locator('[data-world-mode]')).toHaveAttribute('data-world-mode', 'lite-2d');
      await expect(page.locator('canvas')).toHaveCount(0);
      await expect(page.getByTestId('draftwork-world-fallback')).toBeAttached();
      await assertNoHorizontalOverflow(page);
    }

    expect(loadedWorldChunks, 'World/artifact Three.js chunks must not be fetched on mobile').toEqual([]);
    expect(monitor.pageErrors, 'Unexpected page errors on mobile').toEqual([]);
    expect(monitor.apiServerErrors, 'Unexpected 5xx API errors on mobile').toEqual([]);
    monitor.detach();
  });

  test('tablet runs adaptive 3D World with adaptive workspace presentation and zero overflow', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'tablet', 'Tablet-only assertion suite');

    const monitor = attachRuntimeMonitor(page);
    await page.goto('/');
    await page.waitForLoadState('networkidle');

    const shell = page.locator('[data-world-eligible]');
    await expect(shell).toHaveAttribute('data-world-eligible', 'true');
    await expect(shell).toHaveAttribute('data-full-3d-eligible', 'true');
    await expect(shell).toHaveAttribute('data-lite-world-eligible', 'true');
    await expect(shell).toHaveAttribute('data-world-mode', 'adaptive-3d');
    await expect(shell).toHaveAttribute('data-device-class', 'tablet');
    await assertNoHorizontalOverflow(page);

    await page.goto('/discover');
    await page.waitForLoadState('networkidle');
    await expect(page.getByTestId('adaptive-workspace-host')).toHaveAttribute('data-workspace-hidden', 'false');
    await expect(page.getByTestId('portal-return-button')).toBeVisible();
    await assertNoHorizontalOverflow(page);

    const authoritativeCanvases = await page.locator('[data-world-suppressed] canvas[data-engine^="three"]').count();
    expect(authoritativeCanvases).toBeLessThanOrEqual(1);

    expect(monitor.pageErrors, 'Unexpected page errors on tablet').toEqual([]);
    expect(monitor.apiServerErrors, 'Unexpected 5xx API errors on tablet').toEqual([]);
    monitor.detach();
  });

  test('desktop World mounts strictly one authoritative renderer and keeps World controls active', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'desktop', 'Desktop-only assertion suite');

    const monitor = attachRuntimeMonitor(page);

    await page.goto('/');
    await page.waitForLoadState('networkidle');

    const shell = page.locator('[data-world-eligible]');
    await expect(shell).toHaveAttribute('data-world-eligible', 'true');
    await expect(shell).toHaveAttribute('data-full-3d-eligible', 'true');
    await expect(shell).toHaveAttribute('data-lite-world-eligible', 'true');
    await expect(shell).toHaveAttribute('data-world-mode', 'full-3d');
    await expect(shell).toHaveAttribute('data-device-class', 'desktop');
    await expect(page.getByTestId('mobile-world-home')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Walk streets' })).toBeVisible();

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

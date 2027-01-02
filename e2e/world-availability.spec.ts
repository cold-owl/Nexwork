import { expect, test } from '@playwright/test';
import { assertNoHorizontalOverflow, attachRuntimeMonitor } from './helpers/readiness';

test.describe('Adaptive Draftwork World across desktop, tablet, and mobile', () => {
  test('mobile renders lightweight physical World map without WebGL/Three.js chunks and supports room exploration', async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== 'mobile', 'Mobile-only assertion suite');

    const monitor = attachRuntimeMonitor(page);
    const loadedWorldChunks: string[] = [];
    page.on('request', (req) => {
      const url = req.url();
      if (/SpatialWorldCanvas|(?:^|\/)IllustratedArtifactViewport(?:\.|[?]|$)|illustratedArtifacts3d|(?:^|\/)three(?:[-./]|$)/i.test(url)) {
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

    const worldCanvas = page.locator('canvas[data-testid="draftwork-world-canvas"]');
    const initialCanvasCount = await worldCanvas.count();
    expect(initialCanvasCount, 'Desktop must never mount duplicate Three.js canvases').toBeLessThanOrEqual(1);

    const hadWebGlRenderer = initialCanvasCount === 1;
    let initialContextLossCount = 0;
    let initialCanvasHandle: Awaited<ReturnType<typeof worldCanvas.elementHandle>> = null;
    if (hadWebGlRenderer) {
      await expect(worldCanvas).toBeVisible();
      initialCanvasHandle = await worldCanvas.elementHandle();
      expect(initialCanvasHandle, 'The authoritative renderer canvas must be attached').not.toBeNull();
      const initialDebug = await page.evaluate(() => {
        const debug = (window as unknown as {
          __draftworkWorldDebug?: () => {
            contextLost?: boolean;
            blinkDiagnostics?: {
              context?: { status?: string; lossCount?: number; restoreCount?: number };
            };
          };
        }).__draftworkWorldDebug?.();
        if (!debug?.blinkDiagnostics?.context) return null;
        return {
          contextLost: Boolean(debug.contextLost),
          status: debug.blinkDiagnostics.context.status ?? null,
          lossCount: debug.blinkDiagnostics.context.lossCount ?? 0,
          restoreCount: debug.blinkDiagnostics.context.restoreCount ?? 0,
        };
      });
      expect(initialDebug, 'A mounted 3D renderer must expose World stability diagnostics').not.toBeNull();
      expect(initialDebug!.contextLost, 'WebGL context must be healthy at first observation').toBe(false);
      expect(initialDebug!.status).toBe('healthy');
      initialContextLossCount = initialDebug!.lossCount;

      // Hold the scene idle long enough to catch context loss/restore loops and
      // renderer remounts that a one-frame smoke assertion would miss.
      await page.waitForTimeout(2_000);
      const stableDebug = await page.evaluate(() => {
        const debug = (window as unknown as {
          __draftworkWorldDebug?: () => {
            contextLost?: boolean;
            blinkDiagnostics?: {
              context?: { status?: string; lossCount?: number; restoreCount?: number };
            };
          };
        }).__draftworkWorldDebug?.();
        if (!debug?.blinkDiagnostics?.context) return null;
        return {
          contextLost: Boolean(debug.contextLost),
          status: debug.blinkDiagnostics.context.status ?? null,
          lossCount: debug.blinkDiagnostics.context.lossCount ?? 0,
          restoreCount: debug.blinkDiagnostics.context.restoreCount ?? 0,
        };
      });
      expect(stableDebug, 'World diagnostics must remain available during idle').not.toBeNull();
      expect(stableDebug!.contextLost).toBe(false);
      expect(stableDebug!.status).toBe('healthy');
      expect(stableDebug!.lossCount, 'WebGL must not lose its context while the World is idle').toBe(initialContextLossCount);
      const sameCanvasAfterIdle = await initialCanvasHandle!.evaluate((initial) =>
        initial.isConnected &&
        document.querySelector('canvas[data-testid="draftwork-world-canvas"]') === initial,
      );
      expect(sameCanvasAfterIdle, 'The idle World must not silently replace its renderer canvas').toBe(true);
      await expect(worldCanvas).toHaveCount(1);
      await expect(worldCanvas).toBeVisible();
    } else {
      await expect(page.getByTestId('draftwork-world-fallback')).toBeVisible();
    }

    // The first real user gesture must unlock the Web Audio context. This
    // catches the silent-World regression that canvas/render health alone misses.
    await page.getByTestId('location-switcher-button').click();
    await expect.poll(() => page.evaluate(() => {
      const debug = (window as unknown as {
        __draftworkWorldDebug?: () => { audio?: { contextState?: string; enabled?: boolean; initialized?: boolean } };
      }).__draftworkWorldDebug?.();
      return debug?.audio?.contextState ?? 'unavailable';
    })).toBe('running');
    const audioDebug = await page.evaluate(() => {
      const debug = (window as unknown as {
        __draftworkWorldDebug?: () => { audio?: { enabled?: boolean; initialized?: boolean; targetMasterGain?: number } };
      }).__draftworkWorldDebug?.();
      return debug?.audio ?? null;
    });
    expect(audioDebug?.enabled, 'World audio must be enabled after the first gesture').toBe(true);
    expect(audioDebug?.initialized, 'World audio graph must initialize successfully').toBe(true);
    expect(audioDebug?.targetMasterGain ?? 0, 'World audio master gain must be above zero').toBeGreaterThan(0);
    await expect(page.getByTestId('location-switcher-drawer')).toBeVisible();
    await page.getByTestId('location-switcher-drawer').locator('[data-district-id="project-district"]').click();
    await page.waitForURL(/\/discover/, { timeout: 10_000 });
    await page.waitForTimeout(500);

    if (hadWebGlRenderer) {
      await expect(worldCanvas, 'Route changes must preserve the authoritative renderer').toHaveCount(1);
      await expect(worldCanvas).toBeVisible();
      const sameCanvasAfterRoute = await initialCanvasHandle!.evaluate((initial) =>
        initial.isConnected &&
        document.querySelector('canvas[data-testid="draftwork-world-canvas"]') === initial,
      );
      expect(sameCanvasAfterRoute, 'District navigation must preserve the same renderer canvas').toBe(true);
    } else {
      await expect(page.getByTestId('draftwork-world-fallback')).toBeVisible();
    }

    expect(monitor.pageErrors, 'Unexpected page errors on desktop').toEqual([]);
    expect(monitor.apiServerErrors, 'Unexpected 5xx API errors on desktop').toEqual([]);
    monitor.detach();
  });
});

import { expect, test } from '@playwright/test';

test.describe('Explicit Work <-> World navigation switch across desktop, tablet, and mobile', () => {
  test('users on desktop, tablet, and mobile can enter World, return to Work, preserve original destination across home, and keep Locations working', async ({ page }, testInfo) => {
    const workRoute = '/discover?tab=people';
    await page.goto(workRoute);
    await page.waitForLoadState('networkidle');

    const shell = page.locator('[data-world-eligible]');
    const expectedMode =
      testInfo.project.name === 'desktop'
        ? 'full-3d'
        : testInfo.project.name === 'tablet'
          ? 'adaptive-3d'
          : 'lite-2d';
    await expect(shell).toHaveAttribute('data-world-mode', expectedMode);
    await expect(shell).toHaveAttribute('data-lite-world-eligible', 'true');
    await expect(shell).toHaveAttribute('data-experience-mode', 'work');
    await expect(page.getByTestId('switch-to-work-button')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('switch-to-world-button')).toHaveAttribute('aria-pressed', 'false');
    await expect(page.getByTestId('adaptive-workspace-host')).toHaveAttribute('data-workspace-hidden', 'false');

    // One deliberate click enters World while preserving the exact route and query string.
    await page.getByTestId('switch-to-world-button').click();
    await expect(shell).toHaveAttribute('data-experience-mode', 'world');
    await expect(page.getByTestId('switch-to-world-button')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByTestId('adaptive-workspace-host')).toHaveAttribute('data-workspace-hidden', 'true');
    expect(new URL(page.url()).pathname + new URL(page.url()).search).toBe(workRoute);

    if (testInfo.project.name === 'mobile') {
      await expect(page.locator('canvas')).toHaveCount(0);
      await expect(page.getByTestId('draftwork-world-fallback')).toBeVisible();
    }

    // One deliberate click returns to Work on the exact same route.
    await page.getByTestId('switch-to-work-button').click();
    await expect(shell).toHaveAttribute('data-experience-mode', 'work');
    await expect(page.getByTestId('adaptive-workspace-host')).toHaveAttribute('data-workspace-hidden', 'false');
    expect(new URL(page.url()).pathname + new URL(page.url()).search).toBe(workRoute);

    // Enter World, navigate to Central Nexus (/), then click Work to restore the original Work destination.
    await page.getByTestId('switch-to-world-button').click();
    await expect(shell).toHaveAttribute('data-experience-mode', 'world');
    await page.getByRole('link', { name: /Draftwork — Arrival Courtyard/i }).click();
    await page.waitForURL((u) => u.pathname === '/', { timeout: 10_000 });
    await expect(shell).toHaveAttribute('data-experience-mode', 'world');

    await page.getByTestId('switch-to-work-button').click();
    await page.waitForURL((u) => u.pathname === '/discover', { timeout: 10_000 });
    expect(new URL(page.url()).pathname + new URL(page.url()).search).toBe(workRoute);
    await expect(shell).toHaveAttribute('data-experience-mode', 'work');

    // World Locations drawer remains functional across all viewports.
    await page.getByTestId('location-switcher-button').click();
    await expect(page.getByTestId('location-switcher-drawer')).toBeVisible();
    await page.getByTestId('location-switcher-drawer').locator('[data-district-id="the-academy"]').click();
    await page.waitForURL(/\/academy/, { timeout: 10_000 });
    await expect(shell).toHaveAttribute('data-workspace-mode', 'explore');

    const authoritativeCanvases = await page.locator('[data-world-suppressed] canvas[data-engine^="three"]').count();
    expect(authoritativeCanvases).toBeLessThanOrEqual(1);
  });
});

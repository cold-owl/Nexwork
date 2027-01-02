import { expect, test } from '@playwright/test';

test.describe('Navigation & Portal Reconciliation Matrix', () => {
  test('direct URL entry opens destination cleanly with no fabricated Back control', async ({ page }) => {
    await page.goto('/academy/labs');
    await expect(page.getByTestId('adaptive-workspace-host')).toHaveAttribute(
      'data-workspace-hidden',
      'false',
    );
    await expect(page.getByTestId('portal-return-button')).toBeVisible();
    // Direct external load must never fabricate a previous location return arrow in the top bar
    await expect(
      page.getByTestId('unified-top-bar').getByRole('button', { name: /^Return to / }),
    ).toHaveCount(0);
  });

  test('legacy /projects landing URL resolves to the canonical project discovery route', async ({ page }) => {
    await page.goto('/projects');
    await expect.poll(() => page.evaluate(() => window.location.pathname)).toBe('/discover');
    await expect(page.getByTestId('adaptive-workspace-host')).toHaveAttribute('data-workspace-hidden', 'false');
    await expect(page.getByTestId('unified-top-bar')).toBeVisible();
  });

  test('closing a workspace preserves exact room and query string while keeping reopen action', async ({
    page,
  }) => {
    await page.goto('/discover?q=atlas');
    const host = page.getByTestId('adaptive-workspace-host');
    await expect(host).toHaveAttribute('data-workspace-hidden', 'false');

    await page.getByTestId('portal-return-button').click();
    await expect(host).toHaveAttribute('data-workspace-hidden', 'true');
    await expect(page).toHaveURL(/\/discover\?q=atlas(&sort=relevance)?$/);
    await expect(page.getByTestId('workspace-reopen-button')).toBeVisible();

    await page.getByTestId('workspace-reopen-button').click();
    await expect(host).toHaveAttribute('data-workspace-hidden', 'false');
    await expect(page).toHaveURL(/\/discover\?q=atlas(&sort=relevance)?$/);
  });

  test('Work <-> World switching, reload restoration, and Browser Back/Forward stay synchronized', async ({
    page,
  }) => {
    await page.goto('/');
    await page.getByTestId('location-switcher-button').click();
    const drawer = page.getByTestId('location-switcher-drawer');
    await expect(drawer).toBeVisible();

    // Physical room entry keeps user in World explore mode
    await drawer.getByRole('button', { name: /Projects/i }).first().click();
    await expect(page).toHaveURL(/\/discover$/);
    await expect(page.getByTestId('adaptive-workspace-host')).toHaveAttribute(
      'data-workspace-hidden',
      'true',
    );

    // Switch to Work
    await page.getByTestId('switch-to-work-button').click();
    await expect(page.getByTestId('adaptive-workspace-host')).toHaveAttribute(
      'data-workspace-hidden',
      'false',
    );

    // Switch to World, reload, and verify explore mode restores cleanly
    await page.getByTestId('switch-to-world-button').click();
    await expect(page.getByTestId('adaptive-workspace-host')).toHaveAttribute(
      'data-workspace-hidden',
      'true',
    );
    await page.reload();
    await expect(page.getByTestId('adaptive-workspace-host')).toHaveAttribute(
      'data-workspace-hidden',
      'true',
    );

    // Browser Back returns to Central Nexus (/) cleanly
    await page.goBack();
    await expect(page).toHaveURL(/\/$/);
    await expect(page.getByTestId('unified-top-bar')).toBeVisible();
  });

  test('search-result navigation and reduced-motion leave zero stuck portals', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.goto('/repositories');
    const search = page.getByTestId('global-search-input');
    await search.fill('roadmap');
    await search.press('ArrowDown');
    await search.press('Enter');

    await expect(page).not.toHaveURL(/\/repositories$/);
    const layer = page.getByTestId('portal-transition-layer');
    if (await layer.count()) {
      await expect(layer).toHaveAttribute('data-portal-state', /idle|open/);
    }
  });
});

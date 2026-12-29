import { expect, test } from '@playwright/test';
import {
  IS_READ_ONLY,
  assertNoHorizontalOverflow,
  attachRuntimeMonitor,
  loginWithCredentials,
  markBlocked,
} from './helpers/readiness';

test.describe('Core navigation, responsiveness, and session flow', () => {
  test('home page loads cleanly with no JS errors, 5xx responses, or horizontal overflow', async ({ page }) => {
    const monitor = attachRuntimeMonitor(page);
    await page.goto('/');
    await expect(page.locator('body')).toBeVisible();
    await assertNoHorizontalOverflow(page);
    expect(monitor.pageErrors, `Uncaught page errors: ${monitor.pageErrors.join('; ')}`).toEqual([]);
    expect(monitor.apiServerErrors, `API 5xx errors: ${monitor.apiServerErrors.join('; ')}`).toEqual([]);
    monitor.detach();
  });

  test('primary routes render without runtime crashes or horizontal overflow', async ({ page }) => {
    // Full navigations remount the spatial world; allow sufficient time for the seven-route sweep.
    test.setTimeout(90_000);
    const monitor = attachRuntimeMonitor(page);
    for (const route of ['/discover', '/community', '/gaming', '/nysor', '/repositories', '/login', '/register']) {
      await page.goto(route);
      await expect(page.locator('body')).toBeVisible();
      await assertNoHorizontalOverflow(page);
    }
    expect(monitor.pageErrors, `Uncaught page errors: ${monitor.pageErrors.join('; ')}`).toEqual([]);
    expect(monitor.apiServerErrors, `API 5xx errors: ${monitor.apiServerErrors.join('; ')}`).toEqual([]);
    monitor.detach();
  });

  test('protected /dashboard route handles unauthenticated access gracefully', async ({ page }) => {
    const monitor = attachRuntimeMonitor(page);
    await page.goto('/dashboard');
    await expect(page.locator('body')).toBeVisible();
    expect(monitor.pageErrors).toEqual([]);
    monitor.detach();
  });

  test('authenticated session persists across reload (preview only)', async ({ page }, testInfo) => {
    if (IS_READ_ONLY) {
      markBlocked(test, testInfo, 'Read-only production mode skips interactive login.');
    }
    const email = process.env.E2E_MEMBER_EMAIL;
    const password = process.env.E2E_MEMBER_PASSWORD;
    if (!email || !password) {
      markBlocked(test, testInfo, 'Set E2E_MEMBER_EMAIL and E2E_MEMBER_PASSWORD to verify login session persistence.');
    }
    const monitor = attachRuntimeMonitor(page);
    await loginWithCredentials(page, email!, password!);
    await page.reload();
    await expect(page.locator('body')).toBeVisible();
    const meStatus = await page.evaluate(async () => {
      const res = await fetch('/api/auth/me', { credentials: 'include' });
      const data = await res.json().catch(() => ({}));
      return { status: res.status, hasUser: Boolean(data?.user) };
    });
    expect(meStatus.status).toBe(200);
    expect(meStatus.hasUser).toBe(true);
    expect(monitor.pageErrors).toEqual([]);
    monitor.detach();
  });

  test('landing signposts enter physical room without auto-opening workspace, and Academy uses focused-workspace presentation', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const monitor = attachRuntimeMonitor(page);

    await page.goto('/');
    const signpost = page.locator('[data-testid="district-signpost-the-academy"]');
    await expect(signpost).toBeVisible();
    await signpost.click();

    await expect(page).toHaveURL(/\/academy$/);
    const appShell = page.locator('[data-canonical-room]');
    await expect(appShell).toHaveAttribute('data-workspace-mode', 'explore');
    await expect(appShell).toHaveAttribute('data-district', 'academy');
    await expect(appShell).toHaveAttribute('data-canonical-room', 'ac-entrance');
    await expect(appShell).toHaveAttribute('data-destination-mapped', 'true');

    // Workspace must remain hidden before display/workspace activation
    const host = page.locator('[data-testid="adaptive-workspace-host"]');
    await expect(host).toHaveAttribute('data-workspace-hidden', 'true');
    await expect(page.locator('[data-testid="workspace-reopen-button"]')).toBeVisible();

    // Verify physical room entry when WebGL world is active (non-fallback)
    const isWebGL = await page.locator('[data-testid="draftwork-world-root"]').count();
    if (isWebGL > 0) {
      await expect(page.locator('[data-testid="spatial-world-overlay"]')).toHaveAttribute('data-inside', 'true');
    }

    // Activate room workspace and verify Academy's intended focused-workspace presentation
    await page.locator('[data-testid="workspace-reopen-button"]').click();
    await expect(appShell).toHaveAttribute('data-workspace-mode', 'destination');
    await expect(host).toHaveAttribute('data-workspace-hidden', 'false');
    await expect(host).toHaveAttribute('data-masterplan-district', 'the-academy');
    await expect(host).toHaveAttribute('data-spatial-presentation', 'focused-workspace');

    expect(monitor.pageErrors).toEqual([]);
    expect(monitor.apiServerErrors).toEqual([]);
    monitor.detach();
  });

  test('top-bar search navigates to Observatory, excludes dynamic template rooms, and location switcher enters chosen room', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const monitor = attachRuntimeMonitor(page);

    await page.goto('/discover');
    const appShell = page.locator('[data-canonical-room]');
    const header = page.locator('[data-testid="unified-top-bar"]');

    // Direct URL load must not fabricate previous-context Back button
    await expect(header.locator('button[aria-label^="Return to "]')).toHaveCount(0);

    // Top-bar search for roadmap -> Observatory / Horizon Progress Hall
    const searchInput = page.locator('[data-testid="global-search-input"]');
    await searchInput.click();
    await searchInput.fill('roadmap');
    const obsResult = page.locator('[data-testid="search-result-loc-observatory"]');
    await expect(obsResult).toBeVisible();
    await expect(obsResult).toHaveAttribute('data-district-id', 'observatory');
    await obsResult.click();

    await expect(page).toHaveURL(/\/roadmap$/);
    await expect(appShell).toHaveAttribute('data-canonical-room', 'ob-horizon-overview');
    await expect(appShell).toHaveAttribute('data-workspace-mode', 'explore');
    await expect(page.locator('[data-testid="adaptive-workspace-host"]')).toHaveAttribute('data-workspace-hidden', 'true');

    // Context-less dynamic template rooms (e.g. "project tasks") must not leak into search results
    await searchInput.click();
    await searchInput.fill('project tasks');
    await expect(page.locator('[data-testid^="search-result-"]')).toHaveCount(0);
    await page.keyboard.press('Escape');

    // Select a destination from the location switcher
    await page.locator('[data-testid="location-switcher-button"]').click();
    const drawer = page.locator('[data-testid="location-switcher-drawer"]');
    await expect(drawer).toBeVisible();
    await drawer.locator('button[data-district-id="exchange"]').click();

    await expect(page).toHaveURL(/\/wallet$/);
    await expect(appShell).toHaveAttribute('data-canonical-room', 'ex-wallet-overview');
    await expect(appShell).toHaveAttribute('data-workspace-mode', 'explore');
    await expect(page.locator('[data-testid="adaptive-workspace-host"]')).toHaveAttribute('data-workspace-hidden', 'true');

    expect(monitor.pageErrors).toEqual([]);
    expect(monitor.apiServerErrors).toEqual([]);
    monitor.detach();
  });

  test('pinned workstations switch directly with one click or keyboard shortcut', async ({ page }) => {
    const pinCurrentWorkstation = async (roomName: string) => {
      const topBarPin = page.locator('[data-testid="unified-top-bar"] button[aria-label^="Save "]');
      if (await topBarPin.isVisible()) {
        await topBarPin.click();
        return;
      }

      // The compact top bar hides its current-room star; pin from the location drawer instead.
      const switcherButton = page.locator('[data-testid="location-switcher-button"]');
      const drawer = page.locator('[data-testid="location-switcher-drawer"]');
      if (!(await drawer.isVisible())) await switcherButton.click();
      await page.locator('input[aria-label="Filter districts or rooms"]').fill(roomName);
      await drawer.getByRole('button', { name: `Pin ${roomName} workstation for quick switching` }).click();
      if (await drawer.isVisible()) await switcherButton.click();
    };

    await page.emulateMedia({ reducedMotion: 'reduce' });
    const monitor = attachRuntimeMonitor(page);
    const appShell = page.locator('[data-canonical-room]');
    const quickSwitch = page.locator('[data-testid="quick-workstation-switch"]');

    await page.goto('/discover');
    await expect(appShell).toHaveAttribute('data-canonical-room', 'pd-discovery-gallery');

    // Pin the current workstation using the control visible at this viewport.
    await pinCurrentWorkstation('Project Discovery Gallery');

    // Physically enter a second workstation, then pin it too.
    await page.locator('[data-testid="location-switcher-button"]').click();
    await page.locator('input[aria-label="Filter districts or rooms"]').fill('Extensions Atelier');
    await page.locator('[data-testid="location-switcher-drawer"] [data-room-id="pd-extensions-atelier"]').click();
    await expect(page).toHaveURL(/\/extensions$/);
    await expect(appShell).toHaveAttribute('data-canonical-room', 'pd-extensions-atelier');
    await pinCurrentWorkstation('Extensions Atelier');

    // One click jumps to the next pinned physical workstation, not its workspace.
    await expect(quickSwitch).toBeEnabled();
    await quickSwitch.click();
    await expect(page).toHaveURL(/\/discover$/);
    await expect(appShell).toHaveAttribute('data-canonical-room', 'pd-discovery-gallery');
    await expect(appShell).toHaveAttribute('data-workspace-mode', 'explore');
    await expect(page.locator('[data-testid="adaptive-workspace-host"]')).toHaveAttribute('data-workspace-hidden', 'true');

    // Ctrl/Command + Shift + Right performs the same direct switch.
    await page.keyboard.press('Control+Shift+ArrowRight');
    await expect(page).toHaveURL(/\/extensions$/);
    await expect(appShell).toHaveAttribute('data-canonical-room', 'pd-extensions-atelier');
    await expect(appShell).toHaveAttribute('data-workspace-mode', 'explore');
    await expect(page.locator('[data-testid="adaptive-workspace-host"]')).toHaveAttribute('data-workspace-hidden', 'true');

    expect(monitor.pageErrors).toEqual([]);
    expect(monitor.apiServerErrors).toEqual([]);
    monitor.detach();
  });

  test('same-building room switching, portal close, Browser Back/Forward, and custom Back stay synchronized', async ({ page }) => {
    const monitor = attachRuntimeMonitor(page);
    await page.goto('/discover');

    const appShell = page.locator('[data-canonical-room]');
    const host = page.locator('[data-testid="adaptive-workspace-host"]');
    const customBack = page.locator('[data-testid="unified-top-bar"] button[aria-label^="Return to "]');

    await expect(appShell).toHaveAttribute('data-canonical-room', 'pd-discovery-gallery');
    await expect(appShell).toHaveAttribute('data-workspace-mode', 'destination');
    await expect(customBack).toHaveCount(0);

    // Switch rooms within Titanium Pavilion (Project District)
    await page.locator('a[href="/extensions"]').click();
    await expect(page).toHaveURL(/\/extensions$/);
    await expect(appShell).toHaveAttribute('data-canonical-room', 'pd-extensions-atelier');
    await expect(customBack).toHaveAttribute('aria-label', 'Return to Projects');

    await page.locator('a[href="/organizations"]').click();
    await expect(page).toHaveURL(/\/organizations$/);
    await expect(appShell).toHaveAttribute('data-canonical-room', 'pd-orgs-hall');
    await expect(customBack).toHaveAttribute('aria-label', 'Return to Extensions');

    // Close workspace/portal -> MUST stay on /organizations in explore mode (not navigate away)
    await page.locator('[data-testid="portal-return-button"]').click();
    await expect(page).toHaveURL(/\/organizations$/);
    await expect(appShell).toHaveAttribute('data-workspace-mode', 'explore');
    await expect(host).toHaveAttribute('data-workspace-hidden', 'true');
    await expect(customBack).toHaveAttribute('aria-label', 'Return to Extensions');

    // Browser Back restores /extensions in destination mode (never pushes /organizations)
    await page.goBack();
    await expect(page).toHaveURL(/\/extensions$/);
    await expect(appShell).toHaveAttribute('data-canonical-room', 'pd-extensions-atelier');
    await expect(appShell).toHaveAttribute('data-workspace-mode', 'destination');
    await expect(host).toHaveAttribute('data-workspace-hidden', 'false');
    await expect(customBack).toHaveAttribute('aria-label', 'Return to Projects');

    // Browser Back restores direct /discover with zero fabricated history
    await page.goBack();
    await expect(page).toHaveURL(/\/discover$/);
    await expect(customBack).toHaveCount(0);

    // Browser Forward restores /extensions (destination) then /organizations (explore)
    await page.goForward();
    await expect(page).toHaveURL(/\/extensions$/);
    await expect(appShell).toHaveAttribute('data-workspace-mode', 'destination');

    await page.goForward();
    await expect(page).toHaveURL(/\/organizations$/);
    await expect(appShell).toHaveAttribute('data-workspace-mode', 'explore');
    await expect(host).toHaveAttribute('data-workspace-hidden', 'true');

    // Custom Back navigates via history delta (no duplicate entry -> Forward immediately returns)
    const idxBefore = await page.evaluate(() => window.history.state?.idx ?? -1);
    await customBack.click();
    await expect(page).toHaveURL(/\/extensions$/);
    const idxAfter = await page.evaluate(() => window.history.state?.idx ?? -1);
    expect(idxAfter).toBe(idxBefore - 1);

    await page.goForward();
    await expect(page).toHaveURL(/\/organizations$/);
    await expect(appShell).toHaveAttribute('data-workspace-mode', 'explore');

    expect(monitor.pageErrors).toEqual([]);
    expect(monitor.apiServerErrors).toEqual([]);
    monitor.detach();
  });

  test('spatial history restores the previous context and workspace mode after reload', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const monitor = attachRuntimeMonitor(page);
    await page.goto('/discover');

    const appShell = page.locator('[data-canonical-room]');
    const host = page.locator('[data-testid="adaptive-workspace-host"]');
    const customBack = page.locator('[data-testid="unified-top-bar"] button[aria-label^="Return to "]');

    await page.locator('a[href="/extensions"]').click();
    await expect(page).toHaveURL(/\/extensions$/);
    await page.locator('a[href="/organizations"]').click();
    await expect(page).toHaveURL(/\/organizations$/);

    // Save an explore-mode current slot while preserving the browser's prior room.
    await page.locator('[data-testid="portal-return-button"]').click();
    await expect(appShell).toHaveAttribute('data-workspace-mode', 'explore');
    await expect(host).toHaveAttribute('data-workspace-hidden', 'true');

    await page.reload();
    await expect(page).toHaveURL(/\/organizations$/);
    await expect(appShell).toHaveAttribute('data-canonical-room', 'pd-orgs-hall');
    await expect(appShell).toHaveAttribute('data-workspace-mode', 'explore');
    await expect(host).toHaveAttribute('data-workspace-hidden', 'true');
    await expect(customBack).toHaveAttribute('aria-label', 'Return to Extensions');

    // Reload must not erase the prior slot or its destination-mode state.
    await page.goBack();
    await expect(page).toHaveURL(/\/extensions$/);
    await expect(appShell).toHaveAttribute('data-canonical-room', 'pd-extensions-atelier');
    await expect(appShell).toHaveAttribute('data-workspace-mode', 'destination');
    await expect(host).toHaveAttribute('data-workspace-hidden', 'false');

    await page.goForward();
    await expect(page).toHaveURL(/\/organizations$/);
    await expect(appShell).toHaveAttribute('data-workspace-mode', 'explore');
    await expect(host).toHaveAttribute('data-workspace-hidden', 'true');

    expect(monitor.pageErrors).toEqual([]);
    expect(monitor.apiServerErrors).toEqual([]);
    monitor.detach();
  });

  test('Observatory query destination, valid dynamic routes, and invalid path prefixes resolve strictly', async ({ page }) => {
    // This test deliberately performs six complete navigations on both viewport projects.
    test.setTimeout(60_000);
    const monitor = attachRuntimeMonitor(page);
    const appShell = page.locator('[data-canonical-room]');
    const locBtn = page.locator('[data-testid="location-switcher-button"]');

    // Observatory query route must show Roadmaps / Horizon Progress Hall
    await page.goto('/discover?view=roadmap');
    await expect(appShell).toHaveAttribute('data-canonical-room', 'ob-horizon-overview');
    await expect(appShell).toHaveAttribute('data-destination-mapped', 'true');
    await expect(page.locator('[data-testid="adaptive-workspace-host"]')).toHaveAttribute('data-masterplan-district', 'observatory');
    await expect(locBtn).toHaveAttribute('aria-label', /Current location: Roadmaps, Horizon Progress Hall/);

    // Valid dynamic routes
    await page.goto('/academy/labs');
    await expect(appShell).toHaveAttribute('data-canonical-room', 'ac-labs');
    await expect(appShell).toHaveAttribute('data-destination-mapped', 'true');
    await expect(page.locator('[data-testid="adaptive-workspace-host"]')).toHaveAttribute('data-spatial-presentation', 'focused-workspace');

    await page.goto('/u/elena-vance');
    await expect(appShell).toHaveAttribute('data-canonical-room', 'cm-profile-studio');
    await expect(appShell).toHaveAttribute('data-destination-mapped', 'true');

    // Invalid path prefixes and multi-segment unknowns must render 404 unmapped state
    for (const badRoute of [
      '/communityx',
      '/academyx',
      '/discover2',
      '/walletfoo',
      '/academy/nonexistent-chamber',
      '/projects/demo/extra',
    ]) {
      await page.goto(badRoute);
      await expect(appShell, `${badRoute} must be unmapped`).toHaveAttribute('data-destination-mapped', 'false');
      await expect(locBtn, `${badRoute} header must say Not found`).toHaveAttribute('aria-label', /Not found/);
    }

    expect(monitor.pageErrors).toEqual([]);
    expect(monitor.apiServerErrors).toEqual([]);
    monitor.detach();
  });
});

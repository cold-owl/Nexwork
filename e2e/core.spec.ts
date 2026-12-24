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
});

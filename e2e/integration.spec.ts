import { expect, test } from '@playwright/test';
import {
  IS_READ_ONLY,
  assertNoHorizontalOverflow,
  attachRuntimeMonitor,
  markBlocked,
} from './helpers/readiness';

test.describe('Integrated Express runtime, security boundaries, spatial navigation, and accessibility', () => {
  test('integrated backend serves real JSON for health, realtime status, and academy status', async ({ request }) => {
    for (const endpoint of ['/api/health', '/api/realtime/status', '/api/academy/status']) {
      const res = await request.get(endpoint);
      const ct = res.headers()['content-type'] ?? '';
      expect(ct, `${endpoint} must return JSON from a real backend (got ${ct})`).toContain('application/json');
      expect(res.status(), `${endpoint} unexpected status`).toBe(200);
    }
  });

  test('unauthenticated requests are denied on protected API boundaries', async ({ request }) => {
    const meRes = await request.get('/api/auth/me');
    expect(meRes.status()).toBe(200);
    const meBody = await meRes.json();
    expect(meBody.user).toBeNull();

    for (const endpoint of [
      '/api/wallet',
      '/api/admin/overview',
      '/api/notifications',
    ]) {
      const res = await request.get(endpoint);
      expect([401, 403], `${endpoint} must deny unauthenticated access`).toContain(res.status());
    }
  });

  test('register, session persistence, admin denial, direct routes, and logout work end-to-end without mocks', async ({ page }, testInfo) => {
    if (IS_READ_ONLY) {
      markBlocked(test, testInfo, 'Read-only mode skips mutating registration flow.');
    }
    const monitor = attachRuntimeMonitor(page);
    const stamp = `${Date.now()}-${Math.floor(Math.random() * 10000)}`;
    const email = `e2e-${stamp}@example.com`;
    const username = `e2euser${stamp.replace(/\D/g, '').slice(-8)}`;
    const password = `QaPass!${stamp}`;

    const regRes = await page.request.post('/api/auth/register', {
      data: {
        username,
        displayName: 'E2E Verification User',
        email,
        password,
      },
    });
    expect([200, 201], `Registration failed with status ${regRes.status()}`).toContain(regRes.status());

    await page.goto('/dashboard');
    await expect(page.locator('body')).toBeVisible();
    await assertNoHorizontalOverflow(page);

    const meBefore = await page.evaluate(async () => {
      const res = await fetch('/api/auth/me', { credentials: 'include' });
      const data = await res.json();
      return { status: res.status, username: data?.user?.username ?? null };
    });
    expect(meBefore.status).toBe(200);
    expect(meBefore.username).toBe(username);

    // Non-admin member must be denied from admin endpoints
    const adminCheck = await page.evaluate(async () => {
      const res = await fetch('/api/admin/overview', { credentials: 'include' });
      return res.status;
    });
    expect([401, 403]).toContain(adminCheck);

    // Direct URL navigation + browser history
    for (const route of ['/discover', '/academy', '/wallet', '/network']) {
      await page.goto(route);
      await expect(page.locator('body')).toBeVisible();
      await assertNoHorizontalOverflow(page);
    }
    await page.goBack();
    await expect(page).toHaveURL(/\/wallet/);
    await page.goForward();
    await expect(page).toHaveURL(/\/network/);

    // Logout must revoke session immediately (with required same-origin CSRF header)
    const logoutStatus = await page.evaluate(async () => {
      const res = await fetch('/api/auth/logout', {
        method: 'POST',
        credentials: 'include',
        headers: { 'X-Requested-With': 'Draftwork' },
      });
      return res.status;
    });
    expect([200, 204]).toContain(logoutStatus);
    const afterLogout = await page.evaluate(async () => {
      const me = await fetch('/api/auth/me', { credentials: 'include' });
      const meJson = await me.json();
      const wallet = await fetch('/api/wallet', { credentials: 'include' });
      return { meStatus: me.status, user: meJson?.user ?? null, walletStatus: wallet.status };
    });
    expect(afterLogout.meStatus).toBe(200);
    expect(afterLogout.user).toBeNull();
    expect([401, 403]).toContain(afterLogout.walletStatus);

    expect(monitor.pageErrors, `Uncaught page errors: ${monitor.pageErrors.join('; ')}`).toEqual([]);
    expect(monitor.apiServerErrors, `Unexpected 5xx: ${monitor.apiServerErrors.join('; ')}`).toEqual([]);
    monitor.detach();
  });

  test('keyboard skip link, accessible landmarks, world mount/fallback, and reduced motion work cleanly', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const monitor = attachRuntimeMonitor(page);
    await page.goto('/');

    const worldPresent = await page.locator('[data-testid="draftwork-world-root"], [data-testid="draftwork-world-fallback"]').first().isVisible();
    expect(worldPresent).toBe(true);

    // First Tab should reach the accessible skip link
    await page.keyboard.press('Tab');
    const skipLink = page.getByRole('link', { name: /skip to main content/i });
    await expect(skipLink).toBeVisible();

    await expect(page.getByRole('banner')).toBeVisible();
    await expect(page.getByRole('main')).toBeVisible();
    await assertNoHorizontalOverflow(page);

    expect(monitor.pageErrors).toEqual([]);
    expect(monitor.apiServerErrors).toEqual([]);
    monitor.detach();
  });
});

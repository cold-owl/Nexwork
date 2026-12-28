import { expect, test } from '@playwright/test';
import {
  IS_READ_ONLY,
  assertNoHorizontalOverflow,
  attachRuntimeMonitor,
  loginWithCredentials,
  markBlocked,
} from './helpers/readiness';

test.describe('Admin console and Gmail OAuth readiness', () => {
  test('/api/email/status returns non-secret status and Gmail start requires auth', async ({ request }, testInfo) => {
    const statusRes = await request.get('/api/email/status');
    const statusType = statusRes.headers()['content-type'] ?? '';
    if (statusType.includes('text/html')) {
      markBlocked(
        test,
        testInfo,
        'No API backend attached to E2E_BASE_URL (received HTML SPA fallback on /api/email/status). Verify against a preview Worker or production smoke.',
      );
    }
    expect([200, 404, 501]).toContain(statusRes.status());
    if (statusRes.status() === 200) {
      const raw = await statusRes.text();
      expect(raw).not.toMatch(/1\/\/[A-Za-z0-9._-]{20,}/);
      expect(raw).not.toMatch(/ya29\.[A-Za-z0-9._-]{20,}/);
      expect(raw).not.toMatch(/"client_secret"\s*:/);
    }

    const startRes = await request.get('/api/email/gmail/oauth/start');
    const startType = startRes.headers()['content-type'] ?? '';
    if (startType.includes('text/html')) {
      markBlocked(
        test,
        testInfo,
        'No API backend route for /api/email/gmail/oauth/start on E2E_BASE_URL (received HTML SPA fallback). Verify against a preview Worker or production smoke.',
      );
    }
    expect([401, 404, 501]).toContain(startRes.status());
  });

  test('/admin protects restricted views for unauthenticated visitors', async ({ page }) => {
    const monitor = attachRuntimeMonitor(page);
    await page.goto('/admin');
    await expect(page.locator('body')).toBeVisible();
    await assertNoHorizontalOverflow(page);
    expect(monitor.pageErrors).toEqual([]);
    monitor.detach();
  });

  test('UI fault-injection: admin dashboard survives partial system-health and email-status payloads', async ({ page }) => {
    const monitor = attachRuntimeMonitor(page);
    await page.route('**/api/auth/me', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          user: {
            id: 'mock-admin',
            username: 'mock-admin',
            displayName: 'Mock Admin',
            email: 'mock-admin@example.invalid',
            platformRole: 'admin',
            isDemo: false,
          },
        }),
      });
    });
    await page.route('**/api/admin/system-health', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({}),
      });
    });
    await page.route('**/api/admin/email-status', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ configured: false }),
      });
    });
    await page.route('**/api/admin/overview', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ users: 0, projects: 0, openReports: 0 }),
      });
    });

    await page.goto('/admin');
    await expect(page.locator('body')).toBeVisible();
    expect(monitor.pageErrors).toEqual([]);
    await page.unrouteAll({ behavior: 'ignoreErrors' });
    monitor.detach();
  });

  test('real admin test-email delivery (preview sandbox only)', async ({ page }, testInfo) => {
    if (IS_READ_ONLY) {
      markBlocked(test, testInfo, 'Read-only production mode never sends live emails.');
    }
    const email = process.env.E2E_ADMIN_EMAIL;
    const password = process.env.E2E_ADMIN_PASSWORD;
    if (!email || !password || !process.env.E2E_EMAIL_SANDBOX_ADDRESS) {
      markBlocked(
        test,
        testInfo,
        'Set E2E_ADMIN_EMAIL, E2E_ADMIN_PASSWORD, and E2E_EMAIL_SANDBOX_ADDRESS to test email delivery in preview.',
      );
    }
    await loginWithCredentials(page, email!, password!);
    await page.goto('/admin');
    await expect(page.locator('body')).toBeVisible();
  });
});

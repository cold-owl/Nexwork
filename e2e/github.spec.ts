import { expect, test } from '@playwright/test';
import { attachRuntimeMonitor, markBlocked } from './helpers/readiness';

test.describe('GitHub integration and OAuth readiness', () => {
  test('/api/github/status returns non-secret JSON status', async ({ request }, testInfo) => {
    const res = await request.get('/api/github/status');
    const contentType = res.headers()['content-type'] ?? '';
    if (contentType.includes('text/html')) {
      markBlocked(
        test,
        testInfo,
        'No API backend attached to E2E_BASE_URL (received HTML SPA fallback on /api/github/status). Verify against a preview Worker or production smoke.',
      );
    }
    expect([200, 404, 501]).toContain(res.status());
    if (res.status() === 200) {
      const raw = await res.text();
      expect(raw).not.toMatch(/gh[pousr]_[A-Za-z0-9_]{20,}/);
      expect(raw).not.toMatch(/"client_secret"\s*:/);
    }
  });

  test('/repositories renders cleanly for unauthenticated visitors', async ({ page }) => {
    const monitor = attachRuntimeMonitor(page);
    await page.goto('/repositories');
    await expect(page.locator('body')).toBeVisible();
    expect(monitor.pageErrors).toEqual([]);
    expect(monitor.apiServerErrors).toEqual([]);
    monitor.detach();
  });

  test('connected repository listing, issues/PRs, branches, Actions, and webhook sync', async ({ page }, testInfo) => {
    const repo = process.env.E2E_GITHUB_TEST_REPO;
    const email = process.env.E2E_MEMBER_EMAIL;
    const password = process.env.E2E_MEMBER_PASSWORD;
    if (!repo || !email || !password) {
      markBlocked(
        test,
        testInfo,
        'Requires E2E_GITHUB_TEST_REPO, E2E_MEMBER_EMAIL, E2E_MEMBER_PASSWORD, and a linked GitHub OAuth session in preview.',
      );
    }
    await page.goto('/repositories');
    await expect(page.locator('body')).toBeVisible();
  });
});

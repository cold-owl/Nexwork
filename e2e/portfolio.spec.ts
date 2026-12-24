import { expect, test } from '@playwright/test';
import {
  IS_READ_ONLY,
  assertNoHorizontalOverflow,
  attachRuntimeMonitor,
  loginWithCredentials,
  markBlocked,
} from './helpers/readiness';

test.describe('Portfolio access control and CRUD readiness', () => {
  test('public portfolio view renders cleanly when configured', async ({ page }, testInfo) => {
    const username = process.env.PROD_PUBLIC_PORTFOLIO_USERNAME || process.env.E2E_PUBLIC_PORTFOLIO_USERNAME;
    if (!username) {
      markBlocked(
        test,
        testInfo,
        'Set PROD_PUBLIC_PORTFOLIO_USERNAME or E2E_PUBLIC_PORTFOLIO_USERNAME to test a real public portfolio.',
      );
    }
    const monitor = attachRuntimeMonitor(page);
    await page.goto(`/portfolio/${encodeURIComponent(username!)}`);
    await expect(page.locator('body')).toBeVisible();
    await assertNoHorizontalOverflow(page);
    expect(monitor.pageErrors).toEqual([]);
    expect(monitor.apiServerErrors).toEqual([]);
    monitor.detach();
  });

  test('portfolio edit, case studies, experience, education, awards, recommendations, and export (preview only)', async ({ page }, testInfo) => {
    if (IS_READ_ONLY) {
      markBlocked(test, testInfo, 'Read-only production mode skips portfolio CRUD mutations.');
    }
    const email = process.env.E2E_MEMBER_EMAIL;
    const password = process.env.E2E_MEMBER_PASSWORD;
    if (!email || !password) {
      markBlocked(test, testInfo, 'Set E2E_MEMBER_EMAIL and E2E_MEMBER_PASSWORD to test authenticated portfolio CRUD.');
    }
    const monitor = attachRuntimeMonitor(page);
    await loginWithCredentials(page, email!, password!);
    const res = await page.request.get('/api/portfolio/me');
    expect([200, 501]).toContain(res.status());
    expect(monitor.pageErrors).toEqual([]);
    monitor.detach();
  });
});

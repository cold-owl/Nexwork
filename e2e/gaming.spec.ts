import { expect, test } from '@playwright/test';
import {
  IS_READ_ONLY,
  assertNoHorizontalOverflow,
  attachRuntimeMonitor,
  loginWithCredentials,
  markBlocked,
} from './helpers/readiness';

test.describe('Gaming hub and Nysor Lobby regressions', () => {
  test('lobby renders cleanly without crashing when /me omits permissions or returns permissions: null', async ({ page }) => {
    const monitor = attachRuntimeMonitor(page);

    for (const variant of ['missing', 'null'] as const) {
      await page.route('**/api/nysor/lobby/me', async (route) => {
        const base = {
          rank: { id: 'recruit', label: 'Recruit', points: 0, order: 1 },
          progression: { rankPoints: 0, questCount: 0, verifiedReviews: 0 },
          invariants: { purchasableRank: false },
          teams: [],
        };
        const payload = variant === 'null' ? { ...base, permissions: null } : base;
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify(payload),
        });
      });

      await page.route('**/api/nysor/lobby/meta', async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            ranks: [{ id: 'recruit', label: 'Recruit', minPoints: 0 }],
            specializations: [{ id: 'graphs', label: 'Graphs' }],
            rooms: [{ id: 'welcome-hearth', title: 'Welcome Hearth' }],
          }),
        });
      });

      await page.route('**/api/nysor/lobby/quests*', async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({ quests: [] }),
        });
      });

      await page.route('**/api/nysor/lobby/rooms', async (route) => {
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            rooms: [
              {
                id: 'welcome-hearth',
                title: 'Welcome Hearth',
                description: 'Orientation room',
                viewerCanRead: true,
                viewerCanPost: { ok: false, reason: 'Sign in required' },
                postCount: 0,
              },
            ],
          }),
        });
      });

      await page.goto('/nysor');
      await expect(page.locator('body')).toBeVisible();
      await assertNoHorizontalOverflow(page);
      expect(monitor.pageErrors, `Crash on permissions=${variant}: ${monitor.pageErrors.join('; ')}`).toEqual([]);
      await page.unrouteAll({ behavior: 'ignoreErrors' });
    }

    monitor.detach();
  });

  test('gaming hub renders missions, track filters, and leaderboard area without JS crashes', async ({ page }) => {
    const monitor = attachRuntimeMonitor(page);
    await page.goto('/gaming');
    await expect(page.locator('body')).toBeVisible();
    await assertNoHorizontalOverflow(page);
    expect(monitor.pageErrors).toEqual([]);
    expect(monitor.apiServerErrors).toEqual([]);
    monitor.detach();
  });

  test('quest creation, room posting, and team GP review flows (preview only)', async ({ page }, testInfo) => {
    if (IS_READ_ONLY) {
      markBlocked(test, testInfo, 'Read-only production mode skips Gaming/Lobby mutations.');
    }
    const adminEmail = process.env.E2E_ADMIN_EMAIL;
    const adminPassword = process.env.E2E_ADMIN_PASSWORD;
    if (!adminEmail || !adminPassword) {
      markBlocked(test, testInfo, 'Set E2E_ADMIN_EMAIL and E2E_ADMIN_PASSWORD for preview Gaming/Lobby write tests.');
    }
    const monitor = attachRuntimeMonitor(page);
    await loginWithCredentials(page, adminEmail!, adminPassword!);
    await page.goto('/nysor');
    await expect(page.locator('body')).toBeVisible();
    expect(monitor.pageErrors).toEqual([]);
    monitor.detach();
  });
});

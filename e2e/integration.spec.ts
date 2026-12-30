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
    // The flow intentionally performs multiple full SPA reloads and authenticated requests.
    test.setTimeout(90_000);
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
    const logoutRes = await page.request.post('/api/auth/logout', {
      headers: {
        'X-Requested-With': 'Draftwork',
        Origin: new URL(page.url()).origin,
      },
    });
    expect([200, 204]).toContain(logoutRes.status());
    const [meAfterLogout, walletAfterLogout] = await Promise.all([
      page.request.get('/api/auth/me'),
      page.request.get('/api/wallet'),
    ]);
    const meAfterLogoutBody = await meAfterLogout.json();
    const afterLogout = {
      meStatus: meAfterLogout.status(),
      user: meAfterLogoutBody?.user ?? null,
      walletStatus: walletAfterLogout.status(),
    };
    expect(afterLogout.meStatus).toBe(200);
    expect(afterLogout.user).toBeNull();
    expect([401, 403]).toContain(afterLogout.walletStatus);

    expect(monitor.pageErrors, `Uncaught page errors: ${monitor.pageErrors.join('; ')}`).toEqual([]);
    expect(monitor.apiServerErrors, `Unexpected 5xx: ${monitor.apiServerErrors.join('; ')}`).toEqual([]);
    monitor.detach();
  });

  test('keyboard skip link, accessible landmarks, world mount/fallback, and reduced motion work cleanly', async ({ page }, testInfo) => {
    const isMobile = testInfo.project.name === 'mobile';
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const monitor = attachRuntimeMonitor(page);
    await page.goto('/');

    const worldPresent = await page.locator('[data-testid="draftwork-world-root"], [data-testid="draftwork-world-fallback"]').first().isVisible();
    expect(worldPresent).toBe(true);
    if (isMobile) {
      await expect(page.locator('[data-world-eligible]')).toHaveAttribute('data-world-eligible', 'false');
      await expect(page.locator('[data-world-mode]')).toHaveAttribute('data-world-mode', 'lite-2d');
      await expect(page.getByTestId('mobile-world-home')).toBeVisible();
      await expect(page.getByTestId('draftwork-world-fallback')).toBeVisible();
      await expect(page.locator('canvas')).toHaveCount(0);
    }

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

  test('query-distinct wallet rooms maintain independent history slots and portal-safe explore/open state', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'reduce' });
    const monitor = attachRuntimeMonitor(page);

    await page.goto('/wallet');
    const appShell = page.locator('[data-canonical-room]');
    const host = page.locator('[data-testid="adaptive-workspace-host"]');
    const portalLayer = page.locator('[data-testid="portal-transition-layer"]');
    const customBack = page.locator('[data-testid="unified-top-bar"] button[aria-label^="Return to "]');

    await expect(appShell).toHaveAttribute('data-canonical-room', 'ex-wallet-overview');
    await expect(portalLayer).toHaveAttribute('data-portal-state', 'idle');
    await expect(customBack).toHaveCount(0);

    // Navigate to query-distinct wallet rooms using real links
    await page.locator('a[href*="/wallet?section=dp"]').first().click();
    await expect(page).toHaveURL(/\/wallet\?section=dp/);
    await expect(appShell).toHaveAttribute('data-canonical-room', 'ex-dp-ledger');
    await expect(customBack).toHaveAttribute('aria-label', /Return to Wallet/i);

    await page.locator('a[href*="/wallet?section=gaming"]').first().click();
    await expect(page).toHaveURL(/\/wallet\?section=gaming/);
    await expect(appShell).toHaveAttribute('data-canonical-room', 'ex-gaming-ledger');
    await expect(customBack).toHaveAttribute('aria-label', /Return to DP Wallet/i);

    // Close to physical room: stays on ?section=gaming with workspace hidden and portal idle on ALL viewports
    await page.locator('[data-testid="portal-return-button"]').click();
    await expect(page).toHaveURL(/\/wallet\?section=gaming/);
    await expect(portalLayer).toHaveAttribute('data-portal-state', 'idle');
    await expect(appShell).toHaveAttribute('data-workspace-mode', 'explore');
    await expect(host).toHaveAttribute('data-workspace-hidden', 'true');

    // Browser Back restores ?section=dp room & destination mode
    await page.goBack();
    await expect(page).toHaveURL(/\/wallet\?section=dp/);
    await expect(appShell).toHaveAttribute('data-canonical-room', 'ex-dp-ledger');
    await expect(appShell).toHaveAttribute('data-workspace-mode', 'destination');
    await expect(host).toHaveAttribute('data-workspace-hidden', 'false');

    // Browser Forward restores ?section=gaming in explore mode
    await page.goForward();
    await expect(page).toHaveURL(/\/wallet\?section=gaming/);
    await expect(appShell).toHaveAttribute('data-canonical-room', 'ex-gaming-ledger');
    await expect(appShell).toHaveAttribute('data-workspace-mode', 'explore');
    await expect(host).toHaveAttribute('data-workspace-hidden', 'true');

    // Custom Back button restores ?section=dp via real history delta
    const beforeIdx = await page.evaluate(() => window.history.state?.idx ?? -1);
    await customBack.click();
    await expect(page).toHaveURL(/\/wallet\?section=dp/);
    const afterIdx = await page.evaluate(() => window.history.state?.idx ?? -1);
    expect(afterIdx).toBe(beforeIdx - 1);

    expect(monitor.pageErrors).toEqual([]);
    expect(monitor.apiServerErrors).toEqual([]);
    monitor.detach();
  });
  test('Academy JavaScript runs in an opaque-origin Worker without app-origin APIs', async ({ page }) => {
    await page.goto('/');
    const result = await page.evaluate(async () => {
      const frame = document.createElement('iframe');
      frame.setAttribute('sandbox', 'allow-scripts');
      frame.title = 'Opaque-origin Academy sandbox test';
      return await new Promise<{ eventOrigin: string; payload: Record<string, unknown> }>((resolve, reject) => {
        const timeout = window.setTimeout(() => {
          window.removeEventListener('message', onMessage);
          frame.remove();
          reject(new Error('Opaque-origin Academy sandbox did not return a result.'));
        }, 6000);

        const onMessage = (event: MessageEvent) => {
          if (event.source !== frame.contentWindow || event.origin !== 'null') return;
          const payload = event.data as Record<string, unknown> | null;
          if (!payload || payload.type !== 'academy-sandbox-result') return;
          window.clearTimeout(timeout);
          window.removeEventListener('message', onMessage);
          frame.remove();
          resolve({ eventOrigin: event.origin, payload });
        };

        window.addEventListener('message', onMessage);
        frame.addEventListener('load', () => {
          frame.contentWindow?.postMessage({
            type: 'academy-sandbox-run',
            runId: 'e2e-opaque-origin-boundary',
            code: [
              'function solve() {',
              "  const realm = ({}).constructor.constructor('return this')();",
              '  return JSON.stringify({',
              '    origin: realm.location.origin,',
              '    fetch: typeof realm.fetch,',
              '    worker: typeof realm.Worker,',
              '    postMessage: typeof realm.postMessage',
              '  });',
              '}',
            ].join('\n'),
            tests: [{
              name: 'Guest code cannot recover app-origin browser APIs',
              expression: 'solve()',
              expected: '{"origin":"null","fetch":"undefined","worker":"undefined","postMessage":"undefined"}',
            }],
          }, '*');
        }, { once: true });
        frame.src = '/academy-sandbox.html';
        document.body.appendChild(frame);
      });
    });

    expect(result.eventOrigin).toBe('null');
    expect(result.payload.opaqueOrigin).toBe(true);
    expect(result.payload.ok).toBe(true);
    const tests = result.payload.tests as Array<{ name: string; passed: boolean }>;
    expect(tests).toHaveLength(1);
    expect(tests[0].passed).toBe(true);
  });

});

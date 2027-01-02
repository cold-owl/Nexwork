import { expect, test, type APIRequestContext, type Page } from '@playwright/test';
import {
  assertNoHorizontalOverflow,
  attachRuntimeMonitor,
} from './helpers/readiness';

/**
 * Full connected Academy curriculum generation browser integration spec.
 *
 * Designed to run against `scripts/qa/academy-e2e-server.ts`, which wires:
 *   Browser -> Real Cloudflare Pages `/api/*` proxy -> Real Worker -> SQLite D1
 *   with a deterministic mocked AI provider (zero external API calls).
 *
 * Run locally:
 *   npx tsx scripts/qa/academy-e2e-server.ts 3100 &
 *   cd e2e && E2E_BASE_URL=http://127.0.0.1:3100 E2E_NO_WEBSERVER=true npx playwright test academy-generation.spec.ts
 */

const E2E_CONTROL_PATH = '/__e2e/control';

async function isHarnessAvailable(request: APIRequestContext): Promise<boolean> {
  try {
    const res = await request.get(E2E_CONTROL_PATH);
    return res.ok();
  } catch {
    return false;
  }
}

async function setMockAiMode(
  request: APIRequestContext,
  payload: {
    aiMode?: 'ok' | 'slow' | 'error_429' | 'error_502' | 'error_503_unconfigured' | 'error_504' | 'invalid_json';
    aiDelayMs?: number;
    resetRateLimits?: boolean;
    resetAiCalls?: boolean;
  },
): Promise<void> {
  const res = await request.post(E2E_CONTROL_PATH, { data: payload });
  expect(res.ok(), `Failed to configure E2E mock AI control plane (${res.status()})`).toBeTruthy();
}

async function registerTestAccount(
  page: Page,
  prefix: string,
): Promise<{ email: string; username: string; password: string }> {
  const origin = new URL(page.url()).origin;
  const stamp = `${Date.now()}-${Math.floor(Math.random() * 100000)}`;
  const safePrefix = prefix.replace(/[^a-z0-9-]/gi, '-').toLowerCase();
  const username = `${safePrefix}-${stamp.replace(/\D/g, '').slice(-8)}`;
  const email = `${safePrefix}-${stamp}@example.test`;
  const password = `QaAcademy!${stamp}`;

  const regRes = await page.request.post('/api/auth/register', {
    headers: {
      Origin: origin,
      'X-Requested-With': 'Draftwork',
      'X-Draftwork-Cookie-Only': '1',
    },
    data: {
      username,
      email,
      password,
      displayName: `Academy ${prefix}`,
      skills: ['Python'],
    },
  });
  expect(regRes.status(), `Registration failed (${regRes.status()})`).toBe(201);
  return { email, username, password };
}

function assertNoPrivateAnswerKeys(rawJson: string): void {
  expect(rawJson).not.toMatch(/"answerIndex"\s*:/);
  expect(rawJson).not.toContain('PRIVATE_ANSWER_KEY_EXPLANATION_');
  expect(rawJson).not.toContain('PRIVATE_EXERCISE_EXPLANATION_');
}

test.describe('Academy connected generation journey (Pages proxy -> Worker -> D1)', () => {
  test.beforeEach(async ({ request }) => {
    const available = await isHarnessAvailable(request);
    test.skip(
      !available,
      'Requires scripts/qa/academy-e2e-server.ts (E2E_BASE_URL pointing at deterministic Pages proxy -> Worker -> D1 harness).',
    );
    await setMockAiMode(request, {
      aiMode: 'ok',
      aiDelayMs: 600,
      resetRateLimits: true,
      resetAiCalls: true,
    });
  });

  test('full journey: register, onboard, save profile, generate with loading state, open lesson, reload D1 state, and isolate accounts', async ({ page, request, context }) => {
    test.setTimeout(90_000);
    const monitor = attachRuntimeMonitor(page);
    const failedNetwork: string[] = [];
    page.on('requestfailed', (req) => {
      if (!req.url().includes('/api/academy/plan/generate')) {
        failedNetwork.push(`${req.method()} ${req.url()} -> ${req.failure()?.errorText}`);
      }
    });

    await page.goto('/');
    await registerTestAccount(page, 'acad_a');

    // Enter Academy
    await page.goto('/academy');
    await expect(page.getByTestId('academy-onboarding-form')).toBeVisible();
    await assertNoHorizontalOverflow(page);

    // Complete onboarding fields
    const form = page.getByTestId('academy-onboarding-form');
    await form.getByLabel(/experience/i).selectOption('intermediate');
    await form.getByLabel(/pace/i).selectOption('intensive');
    await form.getByLabel(/teaching style/i).selectOption('code_first');
    await form.getByLabel(/daily minutes/i).fill('60');
    await form.getByLabel(/already know/i).fill('HTML, SQL');
    await form.getByLabel(/to learn/i).fill('Python');
    await form.getByPlaceholder(/optional custom focus/i).fill('Build a tested CLI task manager');

    // Save learner profile first
    await page.getByTestId('academy-save-profile-button').click();
    await expect(form.getByRole('status')).toContainText(/Preferences saved/i);

    // Switch mock AI to slow mode so we deterministically verify loading state & duplicate-click protection
    await setMockAiMode(request, { aiMode: 'slow', aiDelayMs: 1_200, resetAiCalls: true });

    let generateResponseRaw = '';
    const generatePromise = page.waitForResponse((res) =>
      res.url().includes('/api/academy/plan/generate') && res.request().method() === 'POST',
    );
    await page.getByTestId('academy-generate-button').click();

    // Loading state + disabled button prevent duplicate submissions
    const loadingStatus = page.getByTestId('academy-generation-status');
    await expect(loadingStatus).toBeVisible();
    await expect(loadingStatus).toContainText(/Designing your AI curriculum/i);
    await expect(page.getByTestId('academy-generate-button')).toBeDisabled();

    // Attempt a rapid duplicate click via JS dispatch; must NOT trigger a second AI call
    await page.getByTestId('academy-generate-button').evaluate((el) => {
      el.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });

    const generateRes = await generatePromise;
    expect(generateRes.status()).toBe(201);
    generateResponseRaw = await generateRes.text();
    assertNoPrivateAnswerKeys(generateResponseRaw);

    const parsedGen = JSON.parse(generateResponseRaw) as {
      plan: {
        id: string;
        schemaVersion: number;
        title: string;
        tracks: Array<{ id: string; name: string; lessons: Array<{ id: string; title: string }> }>;
      };
    };
    expect(parsedGen.plan.schemaVersion).toBe(3);
    expect(parsedGen.plan.tracks.length).toBeGreaterThan(0);
    const firstTrack = parsedGen.plan.tracks[0];
    const firstLesson = firstTrack.lessons[0];

    const statsAfterGen = await (await request.get(E2E_CONTROL_PATH)).json() as { aiCalls: number };
    expect(statsAfterGen.aiCalls).toBe(1);

    // Generated curriculum & first lesson open immediately
    await expect(page).toHaveURL(new RegExp(`track=${encodeURIComponent(firstTrack.id)}`));
    await expect(page).toHaveURL(new RegExp(`lesson=${encodeURIComponent(firstLesson.id)}`));
    await expect(page.getByText(firstLesson.title).first()).toBeVisible();
    await assertNoHorizontalOverflow(page);

    // Reload page and confirm same curriculum, profile, selected track, and lesson are restored from D1
    const planAfterReloadPromise = page.waitForResponse((res) =>
      res.url().includes('/api/academy/plan') && res.request().method() === 'GET' && !res.url().includes('history'),
    );
    await page.reload();
    const planAfterReloadRes = await planAfterReloadPromise;
    expect(planAfterReloadRes.status()).toBe(200);
    const planAfterReloadRaw = await planAfterReloadRes.text();
    assertNoPrivateAnswerKeys(planAfterReloadRaw);
    const planAfterReload = JSON.parse(planAfterReloadRaw) as { plan: { id: string; title: string } | null };
    expect(planAfterReload.plan?.id).toBe(parsedGen.plan.id);

    await expect(page).toHaveURL(new RegExp(`track=${encodeURIComponent(firstTrack.id)}`));
    await expect(page).toHaveURL(new RegExp(`lesson=${encodeURIComponent(firstLesson.id)}`));
    await expect(page.getByText(firstLesson.title).first()).toBeVisible();

    // Return to onboarding and confirm saved profile values persisted
    await page.goto('/academy');
    await expect(page.getByTestId('academy-onboarding-form')).toBeVisible({ timeout: 20_000 });
    await expect(page.getByTestId('academy-onboarding-form').getByLabel(/experience/i)).toHaveValue('intermediate');
    await expect(page.getByTestId('academy-onboarding-form').getByLabel(/pace/i)).toHaveValue('intensive');
    await expect(page.getByTestId('academy-onboarding-form').getByLabel(/daily minutes/i)).toHaveValue('60');

    // Verify Account B in an isolated context cannot access Account A's curriculum
    const browser = context.browser();
    expect(browser).not.toBeNull();
    const ctxB = await browser!.newContext({ viewport: page.viewportSize() ?? undefined });
    try {
      const pageB = await ctxB.newPage();
      await pageB.goto(new URL(page.url()).origin);
      await registerTestAccount(pageB, 'acad_b');
      const planBRes = await pageB.request.get('/api/academy/plan');
      expect(planBRes.status()).toBe(200);
      const planBJson = await planBRes.json() as { plan: unknown };
      expect(planBJson.plan).toBeNull();

      const stealRes = await pageB.request.post(`/api/academy/plan/${encodeURIComponent(parsedGen.plan.id)}/restore`, {
        headers: {
          Origin: new URL(pageB.url()).origin,
          'X-Requested-With': 'Draftwork',
        },
      });
      expect(stealRes.status()).toBe(404);
    } finally {
      await ctxB.close();
    }

    expect(monitor.pageErrors, `Uncaught page errors: ${monitor.pageErrors.join('; ')}`).toEqual([]);
    expect(monitor.consoleErrors, `Console errors: ${monitor.consoleErrors.join('; ')}`).toEqual([]);
    expect(monitor.apiServerErrors, `Unexpected 5xx: ${monitor.apiServerErrors.join('; ')}`).toEqual([]);
    expect(failedNetwork, `Unexpected failed requests: ${failedNetwork.join('; ')}`).toEqual([]);
    monitor.detach();
  });

  test('cancellation, concurrent requests, and error statuses (401, 403, 409, 429, 502, 503, 504) surface exact safe messages', async ({ page, request }) => {
    test.setTimeout(90_000);
    await page.goto('/');
    const origin = new URL(page.url()).origin;

    // 401 unauthenticated
    const r401 = await request.post('/api/academy/plan/generate', {
      headers: { Origin: origin, 'X-Requested-With': 'Draftwork' },
      data: { focus: 'unauth check' },
    });
    expect(r401.status()).toBe(401);

    // 403 cross-origin at Pages proxy
    const r403 = await request.post('/api/academy/plan/generate', {
      headers: { Origin: 'https://evil.example', 'X-Requested-With': 'Draftwork' },
      data: { focus: 'cross-origin check' },
    });
    expect(r403.status()).toBe(403);
    const b403 = await r403.json() as { code?: string; layer?: string };
    expect(b403.code).toBe('CROSS_ORIGIN_REQUEST_BLOCKED');
    expect(b403.layer).toBe('pages_proxy');

    // Register user & verify 409 before profile save
    await registerTestAccount(page, 'acad_err');
    const r409 = await page.request.post('/api/academy/plan/generate', {
      headers: { Origin: origin, 'X-Requested-With': 'Draftwork' },
      data: { focus: 'no profile yet' },
    });
    expect(r409.status()).toBe(409);

    // Enter Academy and verify user-facing cancel control during slow generation
    await page.goto('/academy');
    await expect(page.getByTestId('academy-onboarding-form')).toBeVisible({ timeout: 20_000 });
    await page.getByTestId('academy-onboarding-form').getByPlaceholder(/optional custom focus/i).fill('Cancelable CLI');
    await page.getByTestId('academy-save-profile-button').click();
    await expect(page.getByTestId('academy-onboarding-form').getByRole('status')).toContainText(/Preferences saved/i);

    await setMockAiMode(request, { aiMode: 'slow', aiDelayMs: 5_000, resetRateLimits: true });
    await page.getByTestId('academy-generate-button').click();
    await expect(page.getByTestId('academy-cancel-generation')).toBeVisible();
    await page.getByTestId('academy-cancel-generation').click();
    await expect(page.getByTestId('academy-generation-status')).toBeHidden();
    await expect(page.getByTestId('academy-generate-button')).toBeEnabled();

    // Verify 429, 502, 503, 504 surface clear non-cross-origin errors in the UI
    for (const [mode, expectedStatus, expectedText] of [
      ['error_429', 429, /rate limit|quota/i],
      ['error_502', 502, /HTTP 500|returned|provider/i],
      ['error_503_unconfigured', 503, /AI provider not configured/i],
      ['error_504', 504, /timed out/i],
    ] as const) {
      await setMockAiMode(request, { aiMode: mode, resetRateLimits: true });
      const respPromise = page.waitForResponse((res) =>
        res.url().includes('/api/academy/plan/generate') && res.request().method() === 'POST',
      );
      await page.getByTestId('academy-generate-button').click();
      const resp = await respPromise;
      expect(resp.status()).toBe(expectedStatus);
      const alert = page.getByTestId('academy-onboarding-form').getByRole('alert');
      await expect(alert).toBeVisible();
      await expect(alert).toContainText(expectedText);
      await expect(alert).not.toContainText(/Cross-origin request blocked/i);
    }

    // Verify concurrent POST /api/academy/plan/generate requests stay consistent
    await setMockAiMode(request, { aiMode: 'slow', aiDelayMs: 150, resetRateLimits: true });
    const [conc1, conc2] = await Promise.all([
      page.request.post('/api/academy/plan/generate', {
        headers: { Origin: origin, 'X-Requested-With': 'Draftwork' },
        data: { focus: 'Concurrent plan 1' },
      }),
      page.request.post('/api/academy/plan/generate', {
        headers: { Origin: origin, 'X-Requested-With': 'Draftwork' },
        data: { focus: 'Concurrent plan 2' },
      }),
    ]);
    for (const res of [conc1, conc2]) {
      expect([201, 409]).toContain(res.status());
      assertNoPrivateAnswerKeys(await res.text());
    }
    expect(conc1.status() === 201 || conc2.status() === 201).toBeTruthy();

    const histRes = await page.request.get('/api/academy/plan/history');
    expect(histRes.status()).toBe(200);
    const histRaw = await histRes.text();
    assertNoPrivateAnswerKeys(histRaw);
    const hist = JSON.parse(histRaw) as { plans: Array<{ status: string; version: number }> };
    expect(hist.plans.filter((p) => p.status === 'active').length).toBe(1);
    expect(new Set(hist.plans.map((p) => p.version)).size).toBe(hist.plans.length);
  });
});

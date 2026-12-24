import type { Page, TestInfo } from '@playwright/test';

export const IS_READ_ONLY = process.env.E2E_READ_ONLY === 'true';

/**
 * Mark a test explicitly as BLOCKED (never silently skipped or falsely passed).
 * Parsed by scripts/qa/report.mjs into the unified BLOCKED bucket.
 */
export function markBlocked(testInstance: { skip: (cond: boolean, desc?: string) => void }, testInfo: TestInfo, reason: string): never {
  testInfo.annotations.push({ type: 'blocked', description: reason });
  testInstance.skip(true, `[BLOCKED] ${reason}`);
  throw new Error(`[BLOCKED] ${reason}`);
}

export interface RuntimeMonitor {
  pageErrors: string[];
  consoleErrors: string[];
  apiServerErrors: string[];
  detach: () => void;
}

/**
 * Attach listeners for uncaught JS exceptions, severe console errors, and unexpected 5xx API failures.
 * Deliberately ignores expected 401/403 unauthenticated checks and harmless favicon/offline asset misses.
 */
export function attachRuntimeMonitor(page: Page): RuntimeMonitor {
  const pageErrors: string[] = [];
  const consoleErrors: string[] = [];
  const apiServerErrors: string[] = [];

  const onPageError = (err: Error) => {
    pageErrors.push(err.message || String(err));
  };
  const onConsole = (msg: { type: () => string; text: () => string }) => {
    if (msg.type() !== 'error') return;
    const text = msg.text();
    if (/favicon\.ico|ResizeObserver loop|Failed to load resource: the server responded with a status of (401|403|404)/i.test(text)) {
      return;
    }
    consoleErrors.push(text);
  };
  const onResponse = (res: { url: () => string; status: () => number }) => {
    const url = res.url();
    if (url.includes('/api/') && res.status() >= 500 && res.status() !== 501) {
      apiServerErrors.push(`${res.status()} ${url}`);
    }
  };

  page.on('pageerror', onPageError);
  page.on('console', onConsole);
  page.on('response', onResponse);

  return {
    pageErrors,
    consoleErrors,
    apiServerErrors,
    detach: () => {
      page.off('pageerror', onPageError);
      page.off('console', onConsole);
      page.off('response', onResponse);
    },
  };
}

/**
 * Sign in via the real login form using preview test credentials from environment variables.
 * Never embeds credentials in source code.
 */
export async function loginWithCredentials(page: Page, email: string, password: string): Promise<void> {
  await page.goto('/login');
  await page.getByLabel(/email/i).fill(email);
  await page.getByLabel(/password/i).fill(password);
  await page.getByRole('button', { name: /sign in|log in/i }).click();
  await page.waitForURL((url) => !url.pathname.startsWith('/login'), { timeout: 10_000 });
}

export async function assertNoHorizontalOverflow(page: Page): Promise<void> {
  const overflow = await page.evaluate(() => {
    return document.documentElement.scrollWidth > window.innerWidth + 2;
  });
  if (overflow) {
    throw new Error('Detected horizontal overflow beyond viewport width.');
  }
}

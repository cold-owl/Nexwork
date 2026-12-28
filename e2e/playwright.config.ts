import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig, devices } from '@playwright/test';

const E2E_DIR = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(E2E_DIR, '..');
const baseURL = process.env.E2E_BASE_URL || 'http://localhost:3000';
const isLocal = /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?/.test(baseURL);
const startLocalServer = isLocal && process.env.E2E_NO_WEBSERVER !== 'true';

export default defineConfig({
  testDir: E2E_DIR,
  outputDir: path.join(ROOT_DIR, 'test-results'),
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  workers: 1,
  timeout: 30_000,
  expect: {
    timeout: 8_000,
  },
  reporter: [
    ['list'],
    ['html', { outputFolder: path.join(ROOT_DIR, 'playwright-report'), open: 'never' }],
    ['json', { outputFile: path.join(ROOT_DIR, 'artifacts', 'playwright-results.json') }],
  ],
  use: {
    baseURL,
    browserName: 'chromium',
    headless: true,
    screenshot: 'only-on-failure',
    trace: 'retain-on-failure',
    video: process.env.E2E_VIDEO_MODE === 'off' ? 'off' : 'retain-on-failure',
    actionTimeout: 10_000,
    navigationTimeout: 15_000,
    launchOptions: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH
      ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH }
      : undefined,
  },
  projects: [
    {
      name: 'desktop',
      use: {
        ...devices['Desktop Chrome'],
        viewport: { width: 1440, height: 900 },
      },
    },
    {
      name: 'mobile',
      use: {
        ...devices['Pixel 7'],
        viewport: { width: 390, height: 844 },
      },
    },
  ],
  webServer: startLocalServer
    ? {
        command: 'NODE_ENV=production PORT=3000 node server.js',
        cwd: ROOT_DIR,
        url: `${baseURL.replace(/\/$/, '')}/api/health`,
        reuseExistingServer: !process.env.CI,
        timeout: 60_000,
      }
    : undefined,
});

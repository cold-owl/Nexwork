import { expect, test } from '@playwright/test';
import {
  IS_READ_ONLY,
  attachRuntimeMonitor,
  markBlocked,
} from './helpers/readiness';

test.describe('Draftwork Network UI-to-API flows', () => {
  test('member creates a Space, posts in a channel, hosts an event, RSVPs, and saves privacy preferences', async ({ page }, testInfo) => {
    test.setTimeout(90_000);
    if (IS_READ_ONLY) {
      markBlocked(test, testInfo, 'Read-only mode skips the mutating Network workflow.');
    }

    const monitor = attachRuntimeMonitor(page);
    const stamp = `${Date.now()}-${Math.floor(Math.random() * 10_000)}`;
    const suffix = stamp.replace(/\\D/g, '').slice(-10);
    const username = `netqa${suffix}`;
    const email = `network-e2e-${stamp}@example.com`;
    const password = `NetworkQa!${suffix}`;
    const spaceName = `E2E Network Space ${suffix}`;
    const channelName = `qa-${suffix.slice(-6)}`;
    const message = `Network channel UI verification ${suffix}`;
    const eventTitle = `E2E Network Event ${suffix}`;

    try {
      const registration = await page.request.post('/api/auth/register', {
        data: {
          username,
          displayName: 'Network E2E Member',
          email,
          password,
        },
      });
      expect([200, 201], `Network test registration failed: ${registration.status()}`).toContain(registration.status());

      await page.goto('/network?tab=spaces');
      await expect(page.getByRole('heading', { name: /find your people & communities/i })).toBeVisible();

      await page.getByRole('button', { name: /create space/i }).click();
      await page.getByPlaceholder('Space name').fill(spaceName);
      await page.getByPlaceholder('Description').fill('Automated browser verification for Network collaboration.');
      await page.getByPlaceholder('Topic tags (comma-separated)').fill('e2e, collaboration');
      await page.getByRole('button', { name: 'Create', exact: true }).click();
      await expect(page.getByRole('status')).toContainText(/created space/i);

      const spaceButton = page.getByRole('button', { name: spaceName, exact: true });
      await expect(spaceButton).toBeVisible();
      await spaceButton.click();

      const channelInput = page.getByPlaceholder('New channel name');
      await expect(channelInput).toBeVisible();
      await channelInput.fill(channelName);
      await page.getByRole('button', { name: 'Add', exact: true }).click();
      await expect(page.getByRole('heading', { name: `#${channelName}`, exact: true })).toBeVisible();

      const channelComposer = page.getByPlaceholder(`Message #${channelName}…`);
      await expect(channelComposer).toBeEnabled();
      await channelComposer.fill(message);
      await page.getByRole('button', { name: 'Post', exact: true }).click();
      await expect(page.getByText(message, { exact: true })).toBeVisible();

      await page.getByRole('button', { name: 'Events', exact: true }).click();
      await page.getByRole('button', { name: /host event/i }).click();
      await page.getByPlaceholder('Event title').fill(eventTitle);
      await page.getByPlaceholder('What will people build or discuss?').fill('Verify Network event creation and registration from the browser.');
      const future = new Date(Date.now() + 48 * 60 * 60 * 1000);
      const localDateTime = [
        future.getFullYear(),
        String(future.getMonth() + 1).padStart(2, '0'),
        String(future.getDate()).padStart(2, '0'),
      ].join('-') + 'T' + [
        String(future.getHours()).padStart(2, '0'),
        String(future.getMinutes()).padStart(2, '0'),
      ].join(':');
      await page.locator('input[type="datetime-local"]').fill(localDateTime);
      await page.getByRole('button', { name: 'Create event', exact: true }).click();
      await expect(page.getByRole('status')).toContainText(/event created/i);

      const eventCard = page.locator('article').filter({ has: page.getByRole('heading', { name: eventTitle, exact: true }) });
      await expect(eventCard).toBeVisible();
      await eventCard.getByRole('button', { name: 'Register', exact: true }).click();
      await expect(page.getByRole('status')).toContainText(/rsvp updated: going/i);
      await expect(eventCard.getByRole('button', { name: 'Going', exact: true })).toBeVisible();

      await page.getByRole('button', { name: 'Preferences', exact: true }).click();
      const discoverable = page.getByLabel('Appear in People Discovery');
      await expect(discoverable).toBeVisible();
      const initialDiscoverable = await discoverable.isChecked();
      if (initialDiscoverable) {
        await discoverable.uncheck();
      } else {
        await discoverable.check();
      }
      await page.getByRole('button', { name: /save networking preferences/i }).click();
      await expect(page.getByRole('status')).toContainText(/networking preferences saved/i);
      await expect(discoverable).toBeChecked({ checked: !initialDiscoverable });

      const persisted = await page.request.get('/api/network/profile/me');
      expect(persisted.status()).toBe(200);
      const persistedBody = await persisted.json() as { profile?: { discoverable?: boolean } };
      expect(persistedBody.profile?.discoverable).toBe(!initialDiscoverable);

      expect(monitor.pageErrors, `Uncaught page errors: ${monitor.pageErrors.join('; ')}`).toEqual([]);
      expect(monitor.apiServerErrors, `Unexpected API 5xx responses: ${monitor.apiServerErrors.join('; ')}`).toEqual([]);
    } finally {
      monitor.detach();
    }
  });
});

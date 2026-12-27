import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  API_ENDPOINT_CAPABILITY_KEYS,
  API_ENDPOINT_REGISTRY,
  buildEndpointRegistrySummary,
} from './apiEndpointRegistry.ts';

test('API endpoint registry has zero duplicate (method, path) entries', () => {
  const seen = new Set<string>();
  const duplicates: string[] = [];
  for (const entry of API_ENDPOINT_REGISTRY) {
    const key = `${entry.method} ${entry.path}`;
    if (seen.has(key)) duplicates.push(key);
    seen.add(key);
  }
  assert.deepEqual(duplicates, [], `Duplicate registry entries: ${duplicates.join(', ')}`);
});

test('API endpoint registry capability keys are all valid', () => {
  const valid = new Set<string>(API_ENDPOINT_CAPABILITY_KEYS);
  for (const entry of API_ENDPOINT_REGISTRY) {
    if (entry.capabilityKey) {
      assert.ok(
        valid.has(entry.capabilityKey),
        `Unknown capabilityKey "${entry.capabilityKey}" on ${entry.method} ${entry.path}`,
      );
    }
  }
});

test('API endpoint registry covers critical Express and Worker route prefixes', () => {
  const paths = API_ENDPOINT_REGISTRY.map((e) => e.path);
  const required = [
    '/api/health',
    '/api/capabilities',
    '/api/auth/login',
    '/api/auth/register',
    '/api/projects',
    '/api/challenges',
    '/api/guilds',
    '/api/collaboration/roles',
    '/api/ecosystem/achievements',
    '/api/economy/overview',
    '/api/wallet',
    '/api/wallet/spend',
    '/api/admin/economy/overview',
    '/api/github/capabilities',
    '/api/github/repositories',
    '/api/email/gmail/oauth/start',
    '/api/admin/email/test',
    '/api/academy/status',
  ];
  for (const reqPath of required) {
    assert.ok(paths.includes(reqPath), `Missing required route ${reqPath} in API_ENDPOINT_REGISTRY`);
  }
});

test('server.ts does not retain blanket 501 middleware for challenges, guilds, collaboration, ecosystem, economy, or wallet', () => {
  const serverSource = fs.readFileSync(path.resolve(process.cwd(), 'server.ts'), 'utf8');
  assert.ok(!serverSource.includes("'/api/challenges', '/api/guilds'"), 'Blanket 501 middleware for ecosystem should be removed');
  assert.ok(!serverSource.includes("'/api/economy', '/api/wallet'"), 'Blanket 501 middleware for economy should be removed');
  const summary = buildEndpointRegistrySummary();
  assert.ok(summary.expressPreviewAdapter >= 25, 'Expected Express preview adapters for ecosystem & economy');
  assert.equal(summary.deprecated501, 1, 'Only legacy /api/github/callback should remain deprecated-501');
});

import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  API_ENDPOINT_CAPABILITY_KEYS,
  API_ENDPOINT_REGISTRY,
  buildEndpointRegistrySummary,
} from './apiEndpointRegistry.ts';
import {
  discoverExpressRoutes,
  discoverWorkerRoutes,
  normalizeRoutePath,
  registryEntryMatchesRoute,
} from '../../scripts/apiRouteDiscovery.ts';
import { PRIVATE_NO_STORE_PREFIXES } from '../../functions/api/[[path]].ts';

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

test('API endpoint registry capability keys are all valid and capability-gated entries declare one', () => {
  const valid = new Set<string>(API_ENDPOINT_CAPABILITY_KEYS);
  const missingKey: string[] = [];
  for (const entry of API_ENDPOINT_REGISTRY) {
    if (entry.capabilityKey) {
      assert.ok(
        valid.has(entry.capabilityKey),
        `Unknown capabilityKey "${entry.capabilityKey}" on ${entry.method} ${entry.path}`,
      );
    }
    if ((entry.express === 'capability-gated' || entry.worker === 'capability-gated') && !entry.capabilityKey) {
      missingKey.push(`${entry.method} ${entry.path}`);
    }
  }
  assert.deepEqual(missingKey, [], `capability-gated routes missing capabilityKey: ${missingKey.join(', ')}`);
});

test('Every discovered Express route is registered with Express support in API_ENDPOINT_REGISTRY', () => {
  const expressRoutes = discoverExpressRoutes();
  assert.ok(expressRoutes.length >= 300, `Expected comprehensive Express discovery, found ${expressRoutes.length}`);

  const missing = expressRoutes.filter(
    (route) =>
      !API_ENDPOINT_REGISTRY.some(
        (entry) =>
          entry.express !== 'missing' &&
          entry.express !== 'worker-only' &&
          registryEntryMatchesRoute(entry, route),
      ),
  );
  assert.deepEqual(
    missing.map((r) => `${r.method} ${r.path} (${r.source})`),
    [],
    'Express routes missing from API_ENDPOINT_REGISTRY',
  );
});

test('Every discovered Worker route is registered with Worker support in API_ENDPOINT_REGISTRY', () => {
  const workerRoutes = discoverWorkerRoutes();
  assert.ok(workerRoutes.length >= 300, `Expected comprehensive Worker discovery, found ${workerRoutes.length}`);

  const missing = workerRoutes.filter(
    (route) =>
      !API_ENDPOINT_REGISTRY.some(
        (entry) =>
          entry.worker !== 'missing' &&
          registryEntryMatchesRoute(entry, route),
      ),
  );
  assert.deepEqual(
    missing.map((r) => `${r.method} ${r.path} (${r.source})`),
    [],
    'Worker routes missing from API_ENDPOINT_REGISTRY',
  );
});

test('No stale exact registry entries claim Express or Worker handlers that do not exist', () => {
  const expressRoutes = discoverExpressRoutes();
  const workerRoutes = discoverWorkerRoutes();

  const staleExpress = API_ENDPOINT_REGISTRY.filter(
    (entry) =>
      !entry.path.endsWith('/*') &&
      entry.express !== 'missing' &&
      entry.express !== 'worker-only' &&
      !expressRoutes.some((route) => registryEntryMatchesRoute(entry, route)),
  );
  const staleWorker = API_ENDPOINT_REGISTRY.filter(
    (entry) =>
      !entry.path.endsWith('/*') &&
      entry.worker !== 'missing' &&
      entry.worker !== 'not-implemented-501' &&
      !workerRoutes.some((route) => registryEntryMatchesRoute(entry, route)),
  );

  // Confirm not-implemented-501 routes genuinely match Worker pendingV3Migration guards
  const v3Src = fs.readFileSync(path.resolve(process.cwd(), 'workers/src/v3.ts'), 'utf8');
  const m0008 = /^\/api\/(community\/(topics\/subscriptions|bookmarks|accepted-answers|reputation\/|[^/]+\/(bookmark|accept-answer|revisions|related))|mentorship(\/|$))/;
  const m0010 = /^\/api\/(projects\/[^/]+\/automations|api-keys|admin\/webhooks)(\/|$)/;
  const uncovered501 = API_ENDPOINT_REGISTRY.filter(
    (e) =>
      e.worker === 'not-implemented-501' &&
      !m0008.test(e.path.replace(/:[^/]+/g, 'sample')) &&
      !m0010.test(e.path.replace(/:[^/]+/g, 'sample')),
  );

  assert.deepEqual(
    staleExpress.map((e) => `${e.method} ${e.path}`),
    [],
    'Registry entries falsely claiming Express support',
  );
  assert.deepEqual(
    staleWorker.map((e) => `${e.method} ${e.path}`),
    [],
    'Registry entries falsely claiming Worker support',
  );
  assert.deepEqual(
    uncovered501.map((e) => `${e.method} ${e.path}`),
    [],
    'not-implemented-501 routes not covered by Worker pendingV3Migration guards',
  );
  assert.ok(v3Src.includes('pendingV3Migration'), 'Expected pendingV3Migration helper in workers/src/v3.ts');
});

test('Runtime parity, proxy direct-only invariants, and no shadowed Worker duplicates', () => {
  // OAuth launch/callback endpoints must remain direct-only on Pages proxy and worker-only on Express
  const directOnly = API_ENDPOINT_REGISTRY.filter((e) => e.proxy === 'direct-only');
  assert.ok(directOnly.length >= 4, 'Expected direct-only OAuth launch/callback entries');
  for (const e of directOnly) {
    assert.equal(e.express, 'worker-only', `${e.path} should be worker-only on Express`);
  }

  // Sensitive and readiness route prefixes must carry no-store in Pages proxy
  for (const requiredPrefix of [
    '/api/auth/',
    '/api/wallet',
    '/api/admin/',
    '/api/realtime/',
    '/api/economy/',
    '/api/ai/',
    '/api/hiring/',
    '/api/freelance/',
    '/api/disputes',
    '/api/attribution-disputes',
    '/api/email/',
    '/api/health',
    '/api/notices/active',
  ]) {
    assert.ok(
      PRIVATE_NO_STORE_PREFIXES.includes(requiredPrefix),
      `Pages proxy PRIVATE_NO_STORE_PREFIXES missing ${requiredPrefix}`,
    );
  }

  // Worker v3 must not contain a dead shadowed /api/integrations/health duplicate
  const v3Src = fs.readFileSync(path.resolve(process.cwd(), 'workers/src/v3.ts'), 'utf8');
  assert.ok(!v3Src.includes("pathname === '/api/integrations/health'"), 'Dead shadowed /api/integrations/health should not exist in workers/src/v3.ts');

  // Express must report realtimeDurableObjects as unconfigured (not planned) and drop blanket 501 middleware
  const serverSrc = fs.readFileSync(path.resolve(process.cwd(), 'server.ts'), 'utf8');
  assert.ok(!serverSrc.includes("'/api/challenges', '/api/guilds'"), 'Blanket 501 middleware for ecosystem should be removed');
  assert.ok(!serverSrc.includes("'/api/economy', '/api/wallet'"), 'Blanket 501 middleware for economy should be removed');
  assert.ok(!serverSrc.includes("realtimeDurableObjects: 'planned'"), 'realtimeDurableObjects must not be reported as planned');

  // Summary counts remain truthful
  const summary = buildEndpointRegistrySummary();
  assert.ok(summary.expressPreviewAdapter >= 25, 'Expected Express preview adapters for ecosystem & economy');
  assert.equal(summary.expressMissing, 0, 'Every registered endpoint must have an explicit Express support state');
  assert.equal(summary.deprecated501, 1, 'Only legacy /api/github/callback should remain deprecated-501');
  assert.equal(summary.notImplemented501, 0, 'All explicitly registered Worker routes must have an implemented handler');
  assert.deepEqual(
    API_ENDPOINT_REGISTRY.filter((entry) => entry.worker === 'missing').map((entry) => `${entry.method} ${entry.path}`),
    [],
    'Every registered API endpoint must have an explicit Worker implementation or capability state',
  );
});


test('every statically referenced page API path is covered by the endpoint registry', () => {
  const pagesDir = path.resolve(process.cwd(), 'src/pages');
  const pageFiles = fs.readdirSync(pagesDir).filter((file) => file.endsWith('.tsx')).sort();
  const missing: string[] = [];

  for (const file of pageFiles) {
    const source = fs.readFileSync(path.join(pagesDir, file), 'utf8');
    for (const match of source.matchAll(/['"`](\/api\/[^'"`]+)['"`]/g)) {
      const raw = match[1]
        .replace(/\$\{qs\}/g, '')
        .replace(/\$\{[^}]+\}/g, ':param')
        .split('?')[0];
      const route = normalizeRoutePath(raw);
      const covered = API_ENDPOINT_REGISTRY.some((entry) =>
        registryEntryMatchesRoute(entry, { method: 'ANY', path: route }),
      );
      if (!covered) missing.push(`${file}: ${raw}`);
    }
  }

  assert.deepEqual(missing, [], 'Page API calls missing from API_ENDPOINT_REGISTRY');
});


test('broad route groups with public reads and authenticated actions are marked mixed-auth', () => {
  const mixedGroups = [
    '/api/mentorship/*',
    '/api/organizations/*',
    '/api/opportunities/*',
    '/api/portfolio/*',
    '/api/freelance/*',
    '/api/hiring/*',
    '/api/contracts/*',
    '/api/achievements/*',
    '/api/extensions/*',
    '/api/network/*',
    '/api/gaming/*',
    '/api/nysor/*',
    '/api/ai/*',
  ];

  for (const route of mixedGroups) {
    const entry = API_ENDPOINT_REGISTRY.find((item) => item.path === route);
    assert.ok(entry, `Missing broad route group ${route}`);
    assert.equal(entry.auth, 'mixed', `${route} must not overstate one auth level for mixed public/private handlers`);
    assert.match(entry.notes ?? '', /each concrete handler must enforce its own route\/resource authorization/i);
  }
});

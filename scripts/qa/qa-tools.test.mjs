import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import {
  STATUS,
  buildReadinessReport,
  detectSecretLeaks,
  parsePlaywrightJsonReport,
  redactData,
  redactText,
  renderMarkdownReport,
} from './report.mjs';
import { runProductionSmokeChecks } from './production-smoke.mjs';
import {
  applyMigrationsToSqlite,
  assertSafePreviewTarget,
  cleanupLocalDatabase,
  seedLocalDatabase,
} from './seed-preview.mjs';

test('report redacts sensitive headers/tokens and detects credential leaks', () => {
  const dirty = 'Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.supersecretvalue123 ghp_1234567890abcdefghij1234';
  const clean = redactText(dirty);
  assert.doesNotMatch(clean, /supersecretvalue123/);
  assert.doesNotMatch(clean, /ghp_123456/);
  assert.match(clean, /\[REDACTED\]/);

  const obj = redactData({
    ok: true,
    authorization: 'Bearer secret1234567890',
    nested: { refresh_token: '1//abcdefghij1234567890', safe: 'visible' },
  });
  assert.equal(obj.authorization, '[REDACTED]');
  assert.equal(obj.nested.refresh_token, '[REDACTED]');
  assert.equal(obj.nested.safe, 'visible');

  assert.deepEqual(detectSecretLeaks('{"status":"ok"}'), []);
  assert.ok(detectSecretLeaks('{"refresh_token":"1//secret"}').includes('raw_refresh_token_field'));
  assert.ok(detectSecretLeaks('token=ghp_1234567890abcdefghij1234').includes('github_token'));
});

test('report renders PASS, FAIL, BLOCKED, NOT TESTED and parses Playwright JSON', () => {
  const report = buildReadinessReport({
    suite: 'Sample Suite',
    target: 'http://localhost:3000',
    readOnly: true,
    checks: [
      { id: 'c1', area: 'Core', name: 'Home loads', status: STATUS.PASS },
      { id: 'c2', area: 'Gaming', name: 'Missions', status: STATUS.BLOCKED, reason: '501 migration_pending' },
      { id: 'c3', area: 'Safety', name: 'Mutations', status: STATUS.NOT_TESTED, reason: 'Read-only mode' },
    ],
  });
  assert.equal(report.overallStatus, 'PASS_WITH_BLOCKERS');
  const md = renderMarkdownReport(report);
  assert.match(md, /1 PASS \| 0 FAIL \| 1 BLOCKED \| 1 NOT TESTED/);
  assert.match(md, /501 migration_pending/);

  const parsed = parsePlaywrightJsonReport({
    suites: [
      {
        title: 'gaming.spec.ts',
        specs: [
          {
            title: 'missing permissions does not crash',
            tests: [{ projectName: 'desktop', results: [{ status: 'passed', duration: 120 }] }],
          },
          {
            title: 'live github repo test',
            annotations: [{ type: 'blocked', description: 'Missing E2E_GITHUB_TEST_REPO' }],
            tests: [{ projectName: 'desktop', results: [{ status: 'skipped', duration: 0 }] }],
          },
        ],
      },
    ],
  });
  assert.equal(parsed.length, 2);
  assert.equal(parsed[0].status, STATUS.PASS);
  assert.equal(parsed[1].status, STATUS.BLOCKED);
  assert.match(parsed[1].reason, /E2E_GITHUB_TEST_REPO/);
});

test('production smoke checker enforces read-only GET, reports 501 honestly as BLOCKED, and catches leaks', async () => {
  const methodsSeen = new Set();
  const makeResp = (status, body, headers = {}) =>
    new Response(typeof body === 'string' ? body : JSON.stringify(body), {
      status,
      headers: { 'content-type': typeof body === 'string' ? 'text/html' : 'application/json', ...headers },
    });

  const fakeFetch = async (url, init) => {
    methodsSeen.add(init?.method ?? 'GET');
    const u = String(url);
    if (u.endsWith('pages.example/')) {
      return makeResp(200, '<!doctype html><html><body>Draftwork</body></html>', {
        'x-content-type-options': 'nosniff',
        'x-frame-options': 'DENY',
        'referrer-policy': 'strict-origin-when-cross-origin',
        'strict-transport-security': 'max-age=31536000; includeSubDomains',
        'content-security-policy': "default-src 'self'; script-src 'self'",
        'permissions-policy': 'camera=(), microphone=(), geolocation=()',
      });
    }
    if (u.endsWith('/academy-sandbox.html')) {
      return makeResp(200, "<script>const parentWindow = window.parent; const isOpaqueSandbox = parentWindow !== window && self.origin === 'null';</script>", {
        'x-frame-options': 'SAMEORIGIN',
        'content-security-policy': "default-src 'none'; script-src 'unsafe-inline' 'unsafe-eval'; worker-src blob:; connect-src 'none'; frame-ancestors 'self'; sandbox allow-scripts",
      });
    }
    if (u.endsWith('/api/health')) {
      return makeResp(200, { status: 'ok', runtime: 'cloudflare-workers', integrations: {}, bindings: {}, sessionTransport: 'dual' });
    }
    if (u.endsWith('/api/health/ready')) return makeResp(200, { status: 'ready', db: true, runtime: 'cloudflare-workers' });
    if (u.endsWith('/api/integrations/health')) return makeResp(200, { githubOAuth: 'unconfigured' });
    if (u.endsWith('/api/notices/active')) return makeResp(200, { notices: [] });
    if (u.endsWith('/api/projects')) return makeResp(200, { projects: [] });
    if (u.endsWith('/api/github/status')) return makeResp(200, { configured: false, oauthReady: false });
    if (u.endsWith('/api/email/status')) return makeResp(200, { configured: false, provider: 'none' });
    if (u.endsWith('/api/gaming/meta')) return makeResp(200, { tracks: {}, difficulties: {}, invariants: {} });
    if (u.includes('/api/gaming/missions')) return makeResp(501, { status: 'migration_pending', requiredMigration: '0014_v7_draftwork_gaming.sql' });
    if (u.includes('/api/gaming/leaderboards')) return makeResp(501, { status: 'migration_pending', requiredMigration: '0014_v7_draftwork_gaming.sql' });
    if (u.endsWith('/api/nysor/lobby/meta')) return makeResp(200, { ranks: [], rooms: [] });
    if (u.endsWith('/api/nysor/lobby/quests')) return makeResp(200, { quests: [] });
    if (u.endsWith('/api/nysor/lobby/rooms')) return makeResp(200, { rooms: [] });
    if (u.endsWith('/api/admin/overview') || u.endsWith('/api/nysor/lobby/me') || u.endsWith('/api/email/gmail/oauth/start')) {
      return makeResp(401, { error: 'Unauthorized' });
    }
    return makeResp(404, { error: 'Not found' });
  };

  const report = await runProductionSmokeChecks({
    frontendUrl: 'https://pages.example',
    apiUrl: 'https://api.example',
    fetchImpl: fakeFetch,
  });

  assert.deepEqual([...methodsSeen], ['GET']);
  assert.equal(report.counts.fail, 0);
  assert.ok(report.counts.pass >= 15);
  assert.ok(report.blockers.some((b) => b.id === 'gaming:missions'));
  assert.ok(report.blockers.some((b) => b.id === 'portfolio:public'));
  assert.ok(report.notTested.some((n) => n.id === 'prod:mutating-flows'));

  const degradedFetch = async (url, init) => {
    if (String(url).endsWith('/api/health/ready')) {
      methodsSeen.add(init?.method ?? 'GET');
      return makeResp(503, { status: 'degraded', db: false, runtime: 'cloudflare-workers' });
    }
    return fakeFetch(url, init);
  };
  const degradedReport = await runProductionSmokeChecks({
    frontendUrl: 'https://pages.example',
    apiUrl: 'https://api.example',
    fetchImpl: degradedFetch,
  });
  assert.ok(
    degradedReport.checks.some((check) => check.id === 'api:health:ready' && check.status === 'FAIL'),
    'D1 readiness HTTP 503 must fail the production smoke report',
  );
});

test('seed-preview refuses production targets and seeds/cleans isolated qa-* records idempotently', () => {
  assert.throws(() => assertSafePreviewTarget({ qaEnv: 'production' }), /Refusing/);
  assert.throws(() => assertSafePreviewTarget({ qaEnv: 'preview', targetUrl: 'https://draftwork-ewr.pages.dev' }), /production host/);
  assert.throws(() => assertSafePreviewTarget({ qaEnv: 'preview', targetUrl: 'https://draftwork-api.saikiadhrishit.workers.dev' }), /production host/);
  assert.throws(() => assertSafePreviewTarget({ qaEnv: 'preview', databaseId: '9cc4c558-81e7-4e24-bd7c-67262d55850f' }), /production D1/);
  assert.equal(assertSafePreviewTarget({ qaEnv: 'preview', targetUrl: 'https://preview.example.dev' }), true);

  const db = new DatabaseSync(':memory:');
  try {
    applyMigrationsToSqlite(db);
    // Insert a simulated real user that cleanup MUST preserve
    db.prepare(`
      INSERT INTO users (id, username, email, password_hash, display_name, platform_role, is_demo, created_at, updated_at)
      VALUES ('real-u1', 'realuser', 'real@example.com', 'hash', 'Real User', 'user', 0, '2026-01-01T00:00:00Z', '2026-01-01T00:00:00Z')
    `).run();

    const first = seedLocalDatabase(db, { qaEnv: 'local' });
    const second = seedLocalDatabase(db, { qaEnv: 'local' });
    assert.equal(first.seededUsers, 4);
    assert.equal(second.seededUsers, 4);

    const cleaned = cleanupLocalDatabase(db, { qaEnv: 'local' });
    assert.equal(cleaned.users, 4);
    assert.equal(cleaned.missions, 1);
    assert.equal(cleaned.quests, 1);

    const realRow = db.prepare(`SELECT id FROM users WHERE id = 'real-u1'`).get();
    assert.equal(realRow.id, 'real-u1');
  } finally {
    db.close();
  }
});

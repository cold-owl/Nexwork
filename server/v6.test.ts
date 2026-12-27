import assert from 'node:assert/strict';
import express from 'express';
import test from 'node:test';
import { PreviewStore } from './store.ts';
import { registerV6Routes } from './v6Store.ts';

function createTestServer() {
  const store = new PreviewStore();
  const app = express();
  app.use(express.json());
  const requireAuth = (req: express.Request, res: express.Response) => {
    const token = req.header('authorization')?.match(/^Bearer\s+(.+)$/i)?.[1]?.trim();
    const user = store.resolveSession(token);
    if (!user) {
      res.status(401).json({ error: 'Sign in required.' });
      return null;
    }
    return user;
  };
  registerV6Routes(app, store, requireAuth);
  return { app, store };
}

test('v6 Extensions Registry, honest Cloud endpoints, and removal of legacy /api/credits/* routes', async () => {
  const { app, store } = createTestServer();
  const server = app.listen(0);
  const addr = server.address();
  const baseUrl = `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}`;

  try {
    const regAlice = await store.registerUser({
      username: 'alice-v6',
      displayName: 'Alice Builder',
      email: 'alice-v6@example.com',
      password: 'Password123!',
      skills: ['TypeScript'],
    });
    const regBob = await store.registerUser({
      username: 'bob-v6',
      displayName: 'Bob Tester',
      email: 'bob-v6@example.com',
      password: 'Password123!',
      skills: ['TypeScript', 'Testing'],
    });
    assert.ok('token' in regAlice && 'token' in regBob);
    const aliceToken = regAlice.token;
    const bobToken = regBob.token;

    const reqJson = async (path: string, opts: RequestInit = {}, token?: string) => {
      const headers: Record<string, string> = { 'content-type': 'application/json' };
      if (token) headers.authorization = `Bearer ${token}`;
      const r = await fetch(`${baseUrl}${path}`, { ...opts, headers });
      const text = await r.text();
      let body: Record<string, unknown> = {};
      try {
        body = text ? (JSON.parse(text) as Record<string, unknown>) : {};
      } catch {
        body = { raw: text };
      }
      return { status: r.status, body };
    };

    // Retired /api/credits/* endpoints return 404
    assert.equal((await reqJson('/api/credits/ledger', {}, aliceToken)).status, 404);
    assert.equal((await reqJson('/api/credits/policy')).status, 404);

    // Unauthenticated users cannot publish extensions
    assert.equal((await reqJson('/api/extensions', { method: 'POST', body: '{}' })).status, 401);

    // Public metadata & honest unconfigured cloud providers
    const cloudRes = await reqJson('/api/cloud/providers');
    assert.equal(cloudRes.status, 200);
    assert.equal(cloudRes.body.controlPlaneOnly, true);
    const wsRes = await reqJson('/api/cloud/workspaces', { method: 'POST', body: JSON.stringify({}) }, aliceToken);
    assert.equal(wsRes.status, 501);

    // Alice publishes a declarative workflow template
    const pub = await reqJson(
      '/api/extensions',
      {
        method: 'POST',
        body: JSON.stringify({
          slug: 'release-checklists',
          name: 'Release Checklists',
          kind: 'workflow_template',
          version: '1.0.0',
          summary: 'Simple release verification checklist for small dev teams.',
          description: 'Pure declarative release steps covering tests, rollbacks, and changelogs.',
          license: 'MIT',
          permissions: ['read:public_projects'],
          dependencies: [],
        }),
      },
      aliceToken,
    );
    assert.equal(pub.status, 201);

    // Alice cannot self-verify directly to verified
    const selfVerify = await reqJson(
      '/api/extensions/release-checklists/qualify',
      { method: 'POST', body: JSON.stringify({ status: 'verified', note: 'Trust me' }) },
      aliceToken,
    );
    assert.equal(selfVerify.status, 403);

    // Alice moves her own draft submitted -> listed (unverified)
    const listRes = await reqJson(
      '/api/extensions/release-checklists/qualify',
      { method: 'POST', body: JSON.stringify({ status: 'listed', note: 'Ready for public listing' }) },
      aliceToken,
    );
    assert.equal(listRes.status, 200);

    // Bob cannot rate before installing
    const uninstRate = await reqJson(
      '/api/extensions/release-checklists/rate',
      { method: 'POST', body: JSON.stringify({ quality: 5, maintenance: 5, compatibility: 5, security: 5 }) },
      bobToken,
    );
    assert.equal(uninstRate.status, 403);

    // Bob installs and rates; Alice cannot self-rate
    assert.equal(
      (await reqJson('/api/extensions/release-checklists/install', { method: 'POST', body: '{}' }, bobToken)).status,
      200,
    );
    assert.equal(
      (
        await reqJson(
          '/api/extensions/release-checklists/rate',
          { method: 'POST', body: JSON.stringify({ quality: 5, maintenance: 4, compatibility: 5, security: 5, comment: 'Clear and useful.' }) },
          bobToken,
        )
      ).status,
      201,
    );
    assert.equal(
      (await reqJson('/api/extensions/release-checklists/install', { method: 'POST', body: '{}' }, aliceToken)).status,
      200,
    );
    assert.equal(
      (
        await reqJson(
          '/api/extensions/release-checklists/rate',
          { method: 'POST', body: JSON.stringify({ quality: 5, maintenance: 5, compatibility: 5, security: 5 }) },
          aliceToken,
        )
      ).status,
      403,
    );
  } finally {
    server.close();
  }
});

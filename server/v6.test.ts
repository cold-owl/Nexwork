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

test('v6 Extensions Registry, append-only Credits ledger, and honest Cloud endpoints end-to-end', async () => {
  const { app, store } = createTestServer();
  const server = app.listen(0);
  const addr = server.address();
  const baseUrl = `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}`;

  try {
    const regAlice = store.registerUser({
      username: 'alice-v6',
      displayName: 'Alice Builder',
      email: 'alice-v6@example.com',
      password: 'Password123!',
      skills: ['TypeScript'],
    });
    const regBob = store.registerUser({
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
      return { status: r.status, body: (await r.json()) as Record<string, unknown> };
    };

    // Unauthenticated users cannot read credits or publish extensions
    assert.equal((await reqJson('/api/credits/ledger')).status, 401);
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

    // Credits: create a project + submit + approve a contribution for Bob, then claim once
    const proj = store.createProject(regBob.user.id, {
      name: 'Ledger Test Project',
      shortDescription: 'Testing real verified contribution credit claims safely.',
      fullDescription: 'Project created inside the v6 integration test suite.',
      category: 'Developer tools',
      projectType: 'new_idea',
      difficulty: 'beginner',
      technologies: ['TypeScript'],
      requiredRoles: ['Maintainer'],
      collaboratorsSought: 1,
      beginnersWelcome: true,
      acceptingContributors: true,
      goals: ['Verify credit claims'],
      gettingStarted: 'Run the test suite.',
      visibility: 'public',
      license: 'MIT',
      contributionGuidelines: 'Open a reviewed pull request.',
      codeOfConduct: 'Be respectful and evidence-based.',
      isDraft: false,
    });
    assert.ok(proj && 'id' in proj);
    const contrib = store.submitContribution(proj.id, regBob.user.id, {
      contributionType: 'pull_request',
      description: 'Implemented strict ledger invariant verification.',
      evidenceUrl: 'https://github.com/example/repo/pull/1',
    });
    assert.ok(contrib && 'id' in contrib);

    // Pending contribution cannot claim credits
    const earlyClaim = await reqJson(
      '/api/credits/claim-contribution',
      { method: 'POST', body: JSON.stringify({ contributionId: contrib.id }) },
      bobToken,
    );
    assert.equal(earlyClaim.status, 403);

    // Approve contribution -> claim succeeds -> duplicate claim returns 409
    store.approveContribution(contrib.id, regBob.user.id);
    const claimOk = await reqJson(
      '/api/credits/claim-contribution',
      { method: 'POST', body: JSON.stringify({ contributionId: contrib.id }) },
      bobToken,
    );
    assert.equal(claimOk.status, 201);
    const claimDup = await reqJson(
      '/api/credits/claim-contribution',
      { method: 'POST', body: JSON.stringify({ contributionId: contrib.id }) },
      bobToken,
    );
    assert.equal(claimDup.status, 409);

    // Spend on cloud reservation is honestly blocked with 501
    const cloudSpend = await reqJson(
      '/api/credits/spend',
      { method: 'POST', body: JSON.stringify({ itemId: 'cloud_dev_credit_pack' }) },
      bobToken,
    );
    assert.equal(cloudSpend.status, 501);

    // Spend on local tool bundle succeeds (40 - 30 = 10) and overspend fails (409)
    const toolSpend = await reqJson(
      '/api/credits/spend',
      { method: 'POST', body: JSON.stringify({ itemId: 'tool_access_monthly', idempotencyKey: 'spend:test-1' }) },
      bobToken,
    );
    assert.equal(toolSpend.status, 201);
    const overspend = await reqJson(
      '/api/credits/spend',
      { method: 'POST', body: JSON.stringify({ itemId: 'tool_access_monthly', idempotencyKey: 'spend:test-2' }) },
      bobToken,
    );
    assert.equal(overspend.status, 409);

    const verify = await reqJson('/api/credits/verify', {}, bobToken);
    assert.equal(verify.status, 200);
    assert.equal(verify.body.invariantOk, true);
    assert.equal(verify.body.available, 10);
  } finally {
    server.close();
  }
});

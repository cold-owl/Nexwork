import assert from 'node:assert/strict';
import express from 'express';
import test from 'node:test';
import { PreviewStore } from './store.ts';
import { registerV6Routes } from './v6Store.ts';
import { registerV8NysorLobbyRoutes } from './v8NysorLobbyStore.ts';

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
  registerV8NysorLobbyRoutes(app, store, requireAuth, {
    githubVerifyImpl: async (url) => ({
      status: 'verified_open',
      verifiedAt: '2026-12-22T00:00:00.000Z',
      parsed: {
        kind: 'issue',
        owner: 'cold-owl',
        repo: 'project-nysor',
        number: 24,
        sha: null,
        branch: null,
        matchesNysorRepo: url.includes('cold-owl/project-nysor'),
      },
      summary: 'Verified open issue #24 on cold-owl/project-nysor (test stub).',
      githubState: 'open',
      githubTitle: 'Implement graph validation',
      githubAuthor: 'cold-owl',
      source: 'github_public_api',
    }),
  });
  return { app, store };
}

test('Nysor Ranked Contributor Lobby end-to-end: quest hierarchy, rank gates, domain-scoped reviews, transparent rooms, claims, revisions, audit trail, and Credits isolation', async () => {
  const { app, store } = createTestServer();
  const server = app.listen(0);
  const addr = server.address();
  const baseUrl = `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}`;

  try {
    const regRecruit = await store.registerUser({
      username: 'new-recruit',
      displayName: 'New Recruit',
      email: 'recruit@example.com',
      password: 'Password123!',
      skills: ['Testing'],
    });
    const regMod = await store.registerUser({
      username: 'nysor-mod',
      displayName: 'Nysor Maintainer',
      email: 'nysormod@example.com',
      password: 'Password123!',
      skills: ['C++'],
    });
    assert.ok('token' in regRecruit && 'token' in regMod);
    const modRecord = store.findUserById(regMod.user.id);
    assert.ok(modRecord);
    modRecord.platformRole = 'moderator';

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

    // Real repo snapshot metadata works without login
    const meta = await reqJson('/api/nysor/lobby/meta');
    assert.equal(meta.status, 200);
    assert.equal((meta.body.invariants as Record<string, unknown>).purchasableRank, false);
    assert.equal((meta.body.repoSnapshot as Record<string, unknown>).repo, 'cold-owl/project-nysor');

    const parentDetail = await reqJson('/api/nysor/lobby/quests/harden-dependency-cycle-analysis');
    assert.equal(parentDetail.status, 200);
    assert.equal((parentDetail.body.children as unknown[]).length, 3);

    // Moderator CANNOT close parent objective while child quests remain unaccepted (409)
    assert.equal(
      (await reqJson('/api/nysor/lobby/quests/harden-dependency-cycle-analysis/close', { method: 'POST' }, regMod.token)).status,
      409,
    );

    // Recruit claims beginner quest & sees duplicate claim rejected (409)
    assert.equal(
      (
        await reqJson(
          '/api/nysor/lobby/quests/run-cycle-fixtures-record-output/claim',
          { method: 'POST', body: JSON.stringify({ note: 'Running headless build' }) },
          regRecruit.token,
        )
      ).status,
      201,
    );
    assert.equal(
      (
        await reqJson(
          '/api/nysor/lobby/quests/run-cycle-fixtures-record-output/claim',
          { method: 'POST', body: JSON.stringify({ note: 'Duplicate claim' }) },
          regRecruit.token,
        )
      ).status,
      409,
    );

    // Recruit starts at 'recruit' rank with 0 NP
    const me = await reqJson('/api/nysor/lobby/me', {}, regRecruit.token);
    assert.equal(me.status, 200);
    assert.equal(((me.body.rank as Record<string, unknown>).rank as Record<string, unknown>).id, 'recruit');

    // Recruit CANNOT author quests (403)
    const deniedQuest = await reqJson(
      '/api/nysor/lobby/quests',
      {
        method: 'POST',
        body: JSON.stringify({
          title: 'Unauthorized beginner quest attempt',
          specialization: 'docs_qa',
          difficulty: 'beginner',
          objective: 'Should be rejected because caller is Recruit rank.',
          expectedOutcome: 'Rejected with 403.',
          acceptanceCriteria: ['Blocked by rank gate'],
          rewardPoints: 30,
        }),
      },
      regRecruit.token,
    );
    assert.equal(deniedQuest.status, 403);

    // Transparency: Recruit CAN read Architecture Council, CANNOT post (403), and CANNOT read Steward Coordination (403)
    assert.equal((await reqJson('/api/nysor/lobby/rooms/architecture-council/posts', {}, regRecruit.token)).status, 200);
    assert.equal(
      (
        await reqJson(
          '/api/nysor/lobby/rooms/architecture-council/posts',
          { method: 'POST', body: JSON.stringify({ title: 'Attempt post', body: 'Should be blocked for Recruit rank.' }) },
          regRecruit.token,
        )
      ).status,
      403,
    );
    assert.equal((await reqJson('/api/nysor/lobby/rooms/steward-notes/posts', {}, regRecruit.token)).status, 403);

    // Recruit CAN post linked help request & reply in Newcomer Hearth
    const createdPost = await reqJson(
      '/api/nysor/lobby/rooms/welcome-hearth/posts',
      {
        method: 'POST',
        body: JSON.stringify({
          title: 'Hello from a new Recruit',
          body: 'Excited to start on the fixture documentation quest!',
          postKind: 'help_request',
          linkedQuestId: 'nq-dep-child-docs',
        }),
      },
      regRecruit.token,
    );
    assert.equal(createdPost.status, 201);
    const postId = (createdPost.body.post as { id: string }).id;
    assert.equal(
      (
        await reqJson(
          `/api/nysor/lobby/posts/${postId}/replies`,
          { method: 'POST', body: JSON.stringify({ body: 'Welcome! Pass -DNYSOR_BUILD_EDITOR=OFF to start fast.' }) },
          regMod.token,
        )
      ).status,
      201,
    );

    // Reject javascript: evidence URL (400)
    assert.equal(
      (
        await reqJson(
          '/api/nysor/lobby/quests/run-cycle-fixtures-record-output/submissions',
          { method: 'POST', body: JSON.stringify({ summary: 'Attempted unsafe URL evidence submission.', evidenceUrl: 'javascript:alert(1)' }) },
          regRecruit.token,
        )
      ).status,
      400,
    );

    // First submission -> changes_requested -> revision submission -> accepted!
    const sub1 = await reqJson(
      '/api/nysor/lobby/quests/run-cycle-fixtures-record-output/submissions',
      {
        method: 'POST',
        body: JSON.stringify({
          summary: 'Initial run output before adding CMake version details.',
          evidenceUrl: 'https://github.com/cold-owl/project-nysor/issues/24',
        }),
      },
      regRecruit.token,
    );
    assert.equal(sub1.status, 201);
    const sub1Id = (sub1.body.submission as { id: string }).id;
    assert.equal(((sub1.body.submission as { githubVerification: { status: string } }).githubVerification).status, 'verified_open');

    const reqChanges = await reqJson(
      `/api/nysor/lobby/submissions/${sub1Id}/review`,
      { method: 'POST', body: JSON.stringify({ decision: 'changes_requested', reviewNote: 'Please add compiler version.' }) },
      regMod.token,
    );
    assert.equal(reqChanges.status, 200);

    const sub2 = await reqJson(
      '/api/nysor/lobby/quests/run-cycle-fixtures-record-output/submissions',
      {
        method: 'POST',
        body: JSON.stringify({
          revisionOfSubmissionId: sub1Id,
          summary: 'Added GCC 13, CMake 3.28, commit SHA, and full nysor_core_test console output.',
          evidenceUrl: 'https://github.com/cold-owl/project-nysor/issues/24',
        }),
      },
      regRecruit.token,
    );
    assert.equal(sub2.status, 201);
    const sub2Id = (sub2.body.submission as { id: string }).id;

    // Re-verify GitHub works
    assert.equal(
      (await reqJson(`/api/nysor/lobby/submissions/${sub2Id}/verify-github`, { method: 'POST' }, regMod.token)).status,
      200,
    );

    // Self-review blocked (403)
    assert.equal(
      (
        await reqJson(
          `/api/nysor/lobby/submissions/${sub2Id}/review`,
          { method: 'POST', body: JSON.stringify({ decision: 'accepted' }) },
          regRecruit.token,
        )
      ).status,
      403,
    );

    const accepted = await reqJson(
      `/api/nysor/lobby/submissions/${sub2Id}/review`,
      { method: 'POST', body: JSON.stringify({ decision: 'accepted', reviewNote: 'Clear repro notes.' }) },
      regMod.token,
    );
    assert.equal(accepted.status, 200);
    assert.equal(accepted.body.pointsAwarded, 35);
    assert.equal(((accepted.body.parentRollup as { childrenCompletedCount: number }).childrenCompletedCount), 1);

    // Double accept blocked (403)
    assert.equal(
      (
        await reqJson(
          `/api/nysor/lobby/submissions/${sub2Id}/review`,
          { method: 'POST', body: JSON.stringify({ decision: 'accepted' }) },
          regMod.token,
        )
      ).status,
      403,
    );

    // Verify audit trail captured activity
    const audit = await reqJson('/api/nysor/lobby/audit');
    assert.equal(audit.status, 200);
    assert.ok((audit.body.events as unknown[]).length >= 6);

    // Verify docs_qa specialization leveled to Lv. 1 (Apprentice), graphs stays Lv. 0
    const updatedMe = await reqJson('/api/nysor/lobby/me', {}, regRecruit.token);
    const specs = (updatedMe.body.rank as { specializations: Array<{ id: string; level: number }> }).specializations;
    assert.equal(specs.find((s) => s.id === 'docs_qa')?.level, 1);
    assert.equal(specs.find((s) => s.id === 'graphs')?.level, 0);

    // Legacy /api/credits/* routes are permanently removed
    const credits = await reqJson('/api/credits/ledger', {}, regRecruit.token);
    assert.equal(credits.status, 404);
  } finally {
    server.close();
  }
});

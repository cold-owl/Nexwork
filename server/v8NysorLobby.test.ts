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
  registerV8NysorLobbyRoutes(app, store, requireAuth);
  return { app, store };
}

test('Nysor Ranked Contributor Lobby end-to-end: quest hierarchy, rank gates, domain-scoped reviews, transparent rooms, and Credits isolation', async () => {
  const { app, store } = createTestServer();
  const server = app.listen(0);
  const addr = server.address();
  const baseUrl = `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}`;

  try {
    const regRecruit = store.registerUser({
      username: 'new-recruit',
      displayName: 'New Recruit',
      email: 'recruit@example.com',
      password: 'Password123!',
      skills: ['Testing'],
    });
    const regMod = store.registerUser({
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
      return { status: r.status, body: (await r.json()) as Record<string, unknown> };
    };

    // Public metadata & quest hierarchy work without login
    const meta = await reqJson('/api/nysor/lobby/meta');
    assert.equal(meta.status, 200);
    assert.equal((meta.body.invariants as Record<string, unknown>).purchasableRank, false);

    const parentDetail = await reqJson('/api/nysor/lobby/quests/harden-dependency-cycle-analysis');
    assert.equal(parentDetail.status, 200);
    assert.equal((parentDetail.body.children as unknown[]).length, 3);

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

    // Recruit CAN post in Newcomer Hearth
    assert.equal(
      (
        await reqJson(
          '/api/nysor/lobby/rooms/welcome-hearth/posts',
          { method: 'POST', body: JSON.stringify({ title: 'Hello from a new Recruit', body: 'Excited to start on the fixture documentation quest!' }) },
          regRecruit.token,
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

    // Recruit submits child beginner quest; cannot self-review (403); moderator accepts -> awards 35 NP & Apprentice in docs_qa
    const sub = await reqJson(
      '/api/nysor/lobby/quests/run-cycle-fixtures-record-output/submissions',
      {
        method: 'POST',
        body: JSON.stringify({
          summary: 'Ran dependency fixtures across Linux debug and release builds and captured output.',
          evidenceUrl: 'https://github.com/cold-owl/project-nysor',
        }),
      },
      regRecruit.token,
    );
    assert.equal(sub.status, 201);
    const subId = (sub.body.submission as { id: string }).id;

    assert.equal(
      (
        await reqJson(
          `/api/nysor/lobby/submissions/${subId}/review`,
          { method: 'POST', body: JSON.stringify({ decision: 'accepted' }) },
          regRecruit.token,
        )
      ).status,
      403,
    );

    const accepted = await reqJson(
      `/api/nysor/lobby/submissions/${subId}/review`,
      { method: 'POST', body: JSON.stringify({ decision: 'accepted', reviewNote: 'Clear repro notes.' }) },
      regMod.token,
    );
    assert.equal(accepted.status, 200);
    assert.equal(accepted.body.pointsAwarded, 35);

    // Double accept blocked (403)
    assert.equal(
      (
        await reqJson(
          `/api/nysor/lobby/submissions/${subId}/review`,
          { method: 'POST', body: JSON.stringify({ decision: 'accepted' }) },
          regMod.token,
        )
      ).status,
      403,
    );

    // Verify docs_qa specialization leveled to Lv. 1 (Apprentice), graphs stays Lv. 0
    const updatedMe = await reqJson('/api/nysor/lobby/me', {}, regRecruit.token);
    const specs = (updatedMe.body.rank as { specializations: Array<{ id: string; level: number }> }).specializations;
    assert.equal(specs.find((s) => s.id === 'docs_qa')?.level, 1);
    assert.equal(specs.find((s) => s.id === 'graphs')?.level, 0);

    // Moderator decomposes parent objective into a new child quest
    const decomposed = await reqJson(
      '/api/nysor/lobby/quests',
      {
        method: 'POST',
        body: JSON.stringify({
          parentQuestId: 'nq-dep-analysis-parent',
          title: 'Verify cycle error format on empty graph edge case',
          specialization: 'graphs',
          difficulty: 'beginner',
          targetMinRank: 'recruit',
          targetMaxRank: 'initiate',
          objective: 'Ensure empty graphs return clean success without panicking.',
          expectedOutcome: 'One fixture plus verified pass output.',
          acceptanceCriteria: ['Empty graph passes validation cleanly'],
          rewardPoints: 25,
          docUrl: 'https://github.com/cold-owl/project-nysor',
        }),
      },
      regMod.token,
    );
    assert.equal(decomposed.status, 201);

    // Strict separation: Draftwork Credits balance remains 0
    const credits = await reqJson('/api/credits/ledger', {}, regRecruit.token);
    assert.equal(credits.status, 200);
    assert.equal((credits.body.balance as { available: number }).available, 0);
  } finally {
    server.close();
  }
});

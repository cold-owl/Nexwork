import assert from 'node:assert/strict';
import express from 'express';
import test from 'node:test';
import { PreviewStore } from './store.ts';
import { registerV6Routes } from './v6Store.ts';
import { registerV7GamingRoutes } from './v7GamingStore.ts';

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
  registerV7GamingRoutes(app, store, requireAuth);
  return { app, store };
}

test('Draftwork Gaming lifecycle: teams, evidence review, anti-farming, contextual leaderboards, and strict Credits separation', async () => {
  const { app, store } = createTestServer();
  const server = app.listen(0);
  const addr = server.address();
  const baseUrl = `http://127.0.0.1:${typeof addr === 'object' && addr ? addr.port : 0}`;

  try {
    const regAlice = store.registerUser({
      username: 'alice-gm',
      displayName: 'Alice Explorer',
      email: 'alice-gm@example.com',
      password: 'Password123!',
      skills: ['C++'],
    });
    const regBob = store.registerUser({
      username: 'bob-gm',
      displayName: 'Bob Collaborator',
      email: 'bob-gm@example.com',
      password: 'Password123!',
      skills: ['Testing'],
    });
    const regMod = store.registerUser({
      username: 'mod-gm',
      displayName: 'Morgan Reviewer',
      email: 'mod-gm@example.com',
      password: 'Password123!',
      skills: ['Architecture'],
    });
    assert.ok('token' in regAlice && 'token' in regBob && 'token' in regMod);

    // Promote moderator through store reference for review test
    const modRecord = store.findUserById(regMod.user.id);
    assert.ok(modRecord);
    modRecord.platformRole = 'moderator';

    const reqJson = async (path: string, opts: RequestInit = {}, token?: string) => {
      const headers: Record<string, string> = { 'content-type': 'application/json' };
      if (token) headers.authorization = `Bearer ${token}`;
      const r = await fetch(`${baseUrl}${path}`, { ...opts, headers });
      return { status: r.status, body: (await r.json()) as Record<string, unknown> };
    };

    // Public metadata & missions catalog work unauthenticated
    const meta = await reqJson('/api/gaming/meta');
    assert.equal(meta.status, 200);
    assert.equal((meta.body.invariants as Record<string, unknown>).convertsToCredits, false);
    assert.equal((meta.body.invariants as Record<string, unknown>).affectsProfessionalReputation, false);

    const nysorList = await reqJson('/api/gaming/missions?track=nysor');
    assert.equal(nysorList.status, 200);
    const nysorMissions = nysorList.body.missions as Array<Record<string, unknown>>;
    assert.ok(nysorMissions.length >= 3);

    // Protected routes require auth
    assert.equal((await reqJson('/api/gaming/me')).status, 401);
    assert.equal(
      (await reqJson('/api/gaming/missions/nysor-graph-cycle-tests/submissions', { method: 'POST', body: '{}' })).status,
      401,
    );

    // Reject unsafe javascript: evidence URL
    const badUrl = await reqJson(
      '/api/gaming/missions/nysor-graph-cycle-tests/submissions',
      {
        method: 'POST',
        body: JSON.stringify({
          summary: 'Attempted unsafe URL submission with enough characters.',
          evidenceUrl: 'javascript:alert(1)',
        }),
      },
      regAlice.token,
    );
    assert.equal(badUrl.status, 400);

    // Team mission: Alice creates team, Bob joins with responsibility
    const teamRes = await reqJson(
      '/api/gaming/missions/nysor-dissolver-port-spec/teams',
      {
        method: 'POST',
        body: JSON.stringify({
          name: 'Dissolver Lab',
          goalNote: 'Document safe unit conversion contracts',
          responsibility: 'Port schema design',
        }),
      },
      regAlice.token,
    );
    assert.equal(teamRes.status, 201);
    const teamId = (teamRes.body.team as { id: string }).id;

    const joinRes = await reqJson(
      `/api/gaming/missions/nysor-dissolver-port-spec/teams/${teamId}/join`,
      { method: 'POST', body: JSON.stringify({ responsibility: 'Edge-case tests' }) },
      regBob.token,
    );
    assert.equal(joinRes.status, 200);

    // Alice submits team evidence -> enters 'submitted' status (no self-award)
    const subRes = await reqJson(
      '/api/gaming/missions/nysor-dissolver-port-spec/submissions',
      {
        method: 'POST',
        body: JSON.stringify({
          teamId,
          summary: 'Added typed Dissolver port specification and edge-case test table.',
          evidenceUrl: 'https://github.com/cold-owl/project-nysor',
        }),
      },
      regAlice.token,
    );
    assert.equal(subRes.status, 201);
    const submissionId = (subRes.body.submission as { id: string }).id;
    assert.equal((subRes.body.submission as { status: string }).status, 'submitted');

    // Non-moderator review blocked (403)
    const bobReview = await reqJson(
      `/api/gaming/submissions/${submissionId}/review`,
      { method: 'POST', body: JSON.stringify({ decision: 'accepted' }) },
      regBob.token,
    );
    assert.equal(bobReview.status, 403);

    // Moderator self-review blocked (403)
    const modSub = await reqJson(
      '/api/gaming/missions/nysor-graph-cycle-tests/submissions',
      {
        method: 'POST',
        body: JSON.stringify({
          summary: 'Cycle test fixtures contributed directly by moderator.',
          evidenceUrl: 'https://github.com/cold-owl/project-nysor',
        }),
      },
      regMod.token,
    );
    assert.equal(modSub.status, 201);
    const modSubId = (modSub.body.submission as { id: string }).id;
    const selfReview = await reqJson(
      `/api/gaming/submissions/${modSubId}/review`,
      { method: 'POST', body: JSON.stringify({ decision: 'accepted' }) },
      regMod.token,
    );
    assert.equal(selfReview.status, 403);

    // Moderator accepts Alice & Bob's team submission -> awards exact 110 GP to EACH member once
    const acceptRes = await reqJson(
      `/api/gaming/submissions/${submissionId}/review`,
      { method: 'POST', body: JSON.stringify({ decision: 'accepted', reviewNote: 'Verified contract and examples.' }) },
      regMod.token,
    );
    assert.equal(acceptRes.status, 200);
    assert.equal(acceptRes.body.pointsAwardedPerMember, 110);
    assert.equal(acceptRes.body.pointsAwardedTotal, 220);

    // Double-accept blocked (403)
    const doubleAccept = await reqJson(
      `/api/gaming/submissions/${submissionId}/review`,
      { method: 'POST', body: JSON.stringify({ decision: 'accepted' }) },
      regMod.token,
    );
    assert.equal(doubleAccept.status, 403);

    // Progression & Nysor leaderboard updated
    const aliceMe = await reqJson('/api/gaming/me', {}, regAlice.token);
    assert.equal(aliceMe.status, 200);
    assert.equal((aliceMe.body.progression as { totalPoints: number }).totalPoints, 110);
    assert.equal((aliceMe.body.progression as { level: number }).level, 2);

    const nysorLb = await reqJson('/api/gaming/leaderboards?scope=nysor');
    assert.equal(nysorLb.status, 200);
    const lbEntries = nysorLb.body.entries as Array<{ username: string; scopedPoints: number }>;
    assert.ok(lbEntries.some((r) => r.username === 'alice-gm' && r.scopedPoints === 110));
    assert.ok(lbEntries.some((r) => r.username === 'bob-gm' && r.scopedPoints === 110));

    // Strict separation: Draftwork Credits balance remains 0
    const creditsRes = await reqJson('/api/credits/ledger', {}, regAlice.token);
    assert.equal(creditsRes.status, 200);
    const creditsBalance = creditsRes.body.balance as { available: number; totalEarned: number };
    assert.equal(creditsBalance.available, 0);
    assert.equal(creditsBalance.totalEarned, 0);
  } finally {
    server.close();
  }
});

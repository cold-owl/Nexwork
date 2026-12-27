import assert from 'node:assert/strict';
import test from 'node:test';
import http from 'node:http';
import express from 'express';
import { PreviewStore } from './store.ts';
import { registerV3Routes } from './v3Store.ts';
import type { PublicUser } from '../src/types/domain.ts';

async function startTestApp() {
  const store = new PreviewStore();
  const app = express();
  app.use(express.json());

  const usersByToken = new Map<string, PublicUser>();
  const regMember = await store.registerUser({
    username: 'member_one',
    email: 'member1@example.com',
    password: 'Password123!',
    displayName: 'Member One',
    skills: ['TypeScript'],
  });
  if ('error' in regMember) throw new Error(regMember.error);
  usersByToken.set('tok-member', regMember.user);

  const regOther = await store.registerUser({
    username: 'member_two',
    email: 'member2@example.com',
    password: 'Password123!',
    displayName: 'Member Two',
    skills: ['Design'],
  });
  if ('error' in regOther) throw new Error(regOther.error);
  usersByToken.set('tok-other', regOther.user);

  const adminUser: PublicUser = {
    ...regMember.user,
    id: 'test-admin-id',
    username: 'platform_admin',
    displayName: 'Platform Admin',
    platformRole: 'admin',
  };
  usersByToken.set('tok-admin', adminUser);

  // Create a real post owned by member_one for Q&A accepted answer check
  const createdPost = store.createCommunityPost(regMember.user.id, {
    title: 'How do we index D1 queries safely?',
    content: 'Looking for practical indexing guidance on SQLite / D1.',
    category: 'technical',
    projectId: null,
  });
  if ('error' in createdPost) throw new Error(createdPost.error);
  const updatedWithComment = store.addCommunityComment(
    createdPost.id,
    regOther.user.id,
    'Use composite indexes matching your WHERE and ORDER BY clauses.'
  );
  const realCommentId = updatedWithComment?.comments[0]?.id ?? '';
  if (!realCommentId) throw new Error('Expected community comment ID.');

  const requireAuth = (req: express.Request, res: express.Response): PublicUser | null => {
    const raw = req.header('authorization')?.match(/^Bearer\s+(.+)$/i)?.[1]?.trim();
    const user = raw ? usersByToken.get(raw) ?? null : null;
    if (!user) {
      res.status(401).json({ error: 'Authentication required.' });
      return null;
    }
    return user;
  };

  registerV3Routes(app, store, requireAuth);

  const server = http.createServer(app);
  return {
    server,
    member: regMember.user,
    other: regOther.user,
    admin: adminUser,
    postId: createdPost.id,
    realCommentId,
  };
}

async function reqJson(
  baseUrl: string,
  path: string,
  options: { method?: string; token?: string; body?: unknown } = {},
) {
  const headers: Record<string, string> = {};
  if (options.token) headers.Authorization = `Bearer ${options.token}`;
  if (options.body !== undefined) headers['Content-Type'] = 'application/json';
  const res = await fetch(`${baseUrl}${path}`, {
    method: options.method ?? 'GET',
    headers,
    body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
  });
  const data = (await res.json()) as Record<string, unknown>;
  return { status: res.status, data };
}

test('Draftwork 3.0 Express API authorization & core invariants', async () => {
  const savedProvider = process.env.AI_PROVIDER;
  const savedKey = process.env.AI_API_KEY;
  const savedGeminiKey = process.env.GEMINI_API_KEY;
  delete process.env.AI_PROVIDER;
  delete process.env.AI_API_KEY;
  delete process.env.GEMINI_API_KEY;

  const { server, member, other, postId, realCommentId } = await startTestApp();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const baseUrl = `http://127.0.0.1:${address.port}`;

  try {
    // 1. Unauthenticated endpoints return 401
    assert.equal((await reqJson(baseUrl, '/api/admin/overview')).status, 401);
    assert.equal((await reqJson(baseUrl, '/api/api-keys')).status, 401);
    assert.equal(
      (await reqJson(baseUrl, '/api/ai/execute', { method: 'POST', body: { taskId: 'idea_refinement' } })).status,
      401,
    );
    assert.equal(
      (await reqJson(baseUrl, '/api/organizations', { method: 'POST', body: { name: 'Test Org' } })).status,
      401,
    );

    // 2. Admin RBAC
    assert.equal((await reqJson(baseUrl, '/api/admin/overview', { token: 'tok-member' })).status, 403);
    assert.equal(
      (await reqJson(baseUrl, '/api/admin/notices', {
        method: 'POST',
        token: 'tok-member',
        body: { title: 'Notice', body: 'Should be blocked' },
      })).status,
      403,
    );
    const adminOverview = await reqJson(baseUrl, '/api/admin/overview', { token: 'tok-admin' });
    assert.equal(adminOverview.status, 200);
    assert.ok(adminOverview.data.totals);

    // 3. Honest AI unconfigured state (501) + privacy auth check (403)
    const aiStatus = await reqJson(baseUrl, '/api/ai/status');
    assert.equal(aiStatus.status, 200);
    assert.equal(aiStatus.data.configured, false);

    const aiPrivateUnauth = await reqJson(baseUrl, '/api/ai/execute', {
      method: 'POST',
      token: 'tok-member',
      body: { taskId: 'architecture_explain', includePrivateContext: true, authorizedByUser: false },
    });
    assert.equal(aiPrivateUnauth.status, 403);

    const aiContextRequired = await reqJson(baseUrl, '/api/ai/execute', {
      method: 'POST',
      token: 'tok-member',
      body: { taskId: 'architecture_explain', includePrivateContext: false },
    });
    assert.equal(aiContextRequired.status, 400);
    assert.equal(aiContextRequired.data.code, 'PROJECT_CONTEXT_REQUIRED');

    const aiProjectRequired = await reqJson(baseUrl, '/api/ai/execute', {
      method: 'POST',
      token: 'tok-member',
      body: { taskId: 'architecture_explain', includePrivateContext: true, authorizedByUser: true },
    });
    assert.equal(aiProjectRequired.status, 400);
    assert.equal(aiProjectRequired.data.code, 'PROJECT_SLUG_REQUIRED');

    const aiUnconfigured = await reqJson(baseUrl, '/api/ai/execute', {
      method: 'POST',
      token: 'tok-member',
      body: { taskId: 'idea_refinement', includePrivateContext: false },
    });
    assert.equal(aiUnconfigured.status, 501);
    assert.equal(aiUnconfigured.data.status, 'unconfigured');

    // 4. Scoped API key creation returns plaintext once, stores hash only, revokes cleanly
    const createdKey = await reqJson(baseUrl, '/api/api-keys', {
      method: 'POST',
      token: 'tok-member',
      body: { label: 'CI Check', scopes: ['read:projects'] },
    });
    assert.equal(createdKey.status, 201);
    assert.equal(typeof createdKey.data.plaintextKeyOnce, 'string');
    const createdKeyRecord = createdKey.data.key as { id: string; keyHash?: string };
    assert.equal(createdKeyRecord.keyHash, undefined);

    const listKeys = await reqJson(baseUrl, '/api/api-keys', { token: 'tok-member' });
    assert.equal(listKeys.status, 200);
    const listedKeys = listKeys.data.keys as Array<{ id: string; keyHash?: string; plaintextKey?: string }>;
    assert.equal(listedKeys.length, 1);
    assert.equal(listedKeys[0].keyHash, undefined);
    assert.equal(listedKeys[0].plaintextKey, undefined);

    const revokeRes = await reqJson(baseUrl, `/api/api-keys/${createdKeyRecord.id}`, {
      method: 'DELETE',
      token: 'tok-member',
    });
    assert.equal(revokeRes.status, 200);
    assert.ok(revokeRes.data.revokedAt);

    // 5. Organization RBAC (private org & team creation)
    const createOrg = await reqJson(baseUrl, '/api/organizations', {
      method: 'POST',
      token: 'tok-member',
      body: { name: 'Private Lab', orgType: 'research_group', visibility: 'private' },
    });
    assert.equal(createOrg.status, 201);
    const orgSlug = (createOrg.data.organization as { slug: string }).slug;

    assert.equal((await reqJson(baseUrl, `/api/organizations/${orgSlug}`)).status, 403);
    assert.equal(
      (await reqJson(baseUrl, `/api/organizations/${orgSlug}/teams`, {
        method: 'POST',
        token: 'tok-other',
        body: { name: 'Unauthorized Team' },
      })).status,
      403,
    );
    assert.equal(
      (await reqJson(baseUrl, `/api/organizations/${orgSlug}/teams`, {
        method: 'POST',
        token: 'tok-member',
        body: { name: 'Systems Team' },
      })).status,
      201,
    );

    // 6. Consent-based talent discovery
    await reqJson(baseUrl, '/api/talent/preferences', {
      method: 'PUT',
      token: 'tok-member',
      body: { discoverable: true, desiredRoles: ['Backend Engineer'] },
    });
    await reqJson(baseUrl, '/api/talent/preferences', {
      method: 'PUT',
      token: 'tok-other',
      body: { discoverable: false, desiredRoles: ['Designer'] },
    });
    const talentRes = await reqJson(baseUrl, '/api/talent/discover?skill=TypeScript', { token: 'tok-other' });
    assert.equal(talentRes.status, 200);
    const developers = talentRes.data.developers as Array<{ username: string; matchExplanation: string }>;
    assert.ok(developers.some((d) => d.username === member.username));
    assert.ok(!developers.some((d) => d.username === other.username));

    // 7. Community Q&A accepted answer ownership & reply integrity
    assert.equal(
      (await reqJson(baseUrl, `/api/community/${postId}/accept-answer`, {
        method: 'POST',
        token: 'tok-other',
        body: { commentId: realCommentId },
      })).status,
      403,
    );
    assert.equal(
      (await reqJson(baseUrl, `/api/community/${postId}/accept-answer`, {
        method: 'POST',
        token: 'tok-member',
        body: { commentId: 'c-nonexistent' },
      })).status,
      400,
    );
    assert.equal(
      (await reqJson(baseUrl, `/api/community/${postId}/accept-answer`, {
        method: 'POST',
        token: 'tok-member',
        body: { commentId: realCommentId },
      })).status,
      200,
    );
  } finally {
    server.close();
    if (savedProvider !== undefined) process.env.AI_PROVIDER = savedProvider;
    if (savedKey !== undefined) process.env.AI_API_KEY = savedKey;
    if (savedGeminiKey !== undefined) process.env.GEMINI_API_KEY = savedGeminiKey;
  }
});

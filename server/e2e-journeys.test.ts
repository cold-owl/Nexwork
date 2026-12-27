import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import http from 'node:http';
import test from 'node:test';
import express from 'express';
import { PreviewStore } from './store.ts';
import { registerPhase26Routes } from './phase26Store.ts';
import { registerV3Routes, type V3Handle } from './v3Store.ts';
import type { PublicUser } from '../src/types/domain.ts';

async function buildFullExpressTestApp() {
  const store = new PreviewStore();
  const app = express();
  app.use(
    express.json({
      limit: '1mb',
      verify: (req, _res, buf) => {
        (req as express.Request & { rawBody?: string }).rawBody = buf.toString('utf8');
      },
    })
  );

  let v3Handle: V3Handle | null = null;

  const requireAuth = (req: express.Request, res: express.Response): PublicUser | null => {
    const raw = req.header('authorization')?.match(/^Bearer\s+(.+)$/i)?.[1]?.trim();
    const user = store.resolveSession(raw);
    if (!user) {
      res.status(401).json({ error: 'Authentication required.' });
      return null;
    }
    return user;
  };

  // Expose minimal community edit route matching server.ts revision hook
  app.patch('/api/community/:id', (req, res) => {
    const user = requireAuth(req, res);
    if (!user) return;
    const existing = store.findCommunityPost(req.params.id);
    if (!existing) {
      res.status(404).json({ error: 'Post not found.' });
      return;
    }
    v3Handle?.recordPostRevision(existing.id, existing.title, existing.content, user.username);
    const updated = store.updateCommunityPost(existing.id, user.id, {
      title: req.body?.title,
      content: req.body?.content,
    });
    res.json({ post: updated });
  });

  const phase26 = registerPhase26Routes(app, store, requireAuth);
  v3Handle = registerV3Routes(app, store, requireAuth, { logAudit: phase26.logAudit });

  // Register isolated users using PreviewStore sessions
  const register = async (username: string, email: string, skills: string[]) => {
    const res = await store.registerUser({
      username,
      email,
      password: 'StrongPassword123!',
      displayName: username.replace('_', ' '),
      skills,
    });
    if ('error' in res) throw new Error(res.error);
    return res;
  };

  const founder = await register('e2e_founder', 'founder@example.com', ['TypeScript', 'Architecture']);
  const developer = await register('e2e_dev', 'dev@example.com', ['TypeScript', 'SQL']);
  const mentor = await register('e2e_mentor', 'mentor@example.com', ['Cloudflare', 'Security']);
  const adminReg = await register('e2e_admin', 'admin@example.com', ['Operations']);

  // Promote isolated admin inside the test store
  const adminRaw = store.findUserById(adminReg.user.id);
  if (adminRaw) {
    (adminRaw as { platformRole: string }).platformRole = 'admin';
  }

  return {
    server: http.createServer(app),
    store,
    founder,
    developer,
    mentor,
    admin: adminReg,
  };
}

async function req(
  baseUrl: string,
  path: string,
  opts: { method?: string; token?: string; rawBody?: string; body?: unknown; headers?: Record<string, string> } = {}
) {
  const headers: Record<string, string> = { ...(opts.headers ?? {}) };
  if (opts.token) headers.Authorization = `Bearer ${opts.token}`;
  let payload: string | undefined;
  if (opts.rawBody !== undefined) {
    payload = opts.rawBody;
    headers['Content-Type'] ??= 'application/json';
  } else if (opts.body !== undefined) {
    payload = JSON.stringify(opts.body);
    headers['Content-Type'] ??= 'application/json';
  }
  const res = await fetch(`${baseUrl}${path}`, {
    method: opts.method ?? 'GET',
    headers,
    body: payload,
  });
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  return { status: res.status, data };
}

test('End-to-end Journeys A–F and security regressions', async () => {
  const savedWebhookSecret = process.env.GITHUB_WEBHOOK_SECRET;
  process.env.GITHUB_WEBHOOK_SECRET = 'test-webhook-secret-xyz';

  const { server, store, founder, developer, mentor, admin } = await buildFullExpressTestApp();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  assert.ok(address && typeof address === 'object');
  const baseUrl = `http://127.0.0.1:${address.port}`;

  try {
    // --- Journey A: Founder creates project, links doc/task, automation RBAC ---
    const project = store.createProject(founder.user.id, {
      name: 'Edge Ledger',
      shortDescription: 'Minimal collaborative edge ledger toolkit.',
      fullDescription: 'Built for distributed teams shipping reliable edge software.',
      category: 'Developer tools',
      projectType: 'existing_repo',
      difficulty: 'intermediate',
      technologies: ['TypeScript', 'SQL'],
      requiredRoles: ['Maintainer', 'Contributor'],
      collaboratorsSought: 3,
      beginnersWelcome: true,
      acceptingContributors: true,
      goals: ['Ship D1 query verification tooling'],
      gettingStarted: 'Read the README and run tests.',
      visibility: 'public',
      license: 'MIT',
      contributionGuidelines: 'Open a scoped pull request with tests.',
      codeOfConduct: 'Be respectful and evidence-driven.',
      isDraft: false,
    });
    const autoCreated = await req(baseUrl, `/api/projects/${project.slug}/automations`, {
      method: 'POST',
      token: founder.token,
      body: { name: 'Notify on PR link', triggerEvent: 'contribution_submitted', actionType: 'notify_maintainers', isEnabled: true },
    });
    assert.equal(autoCreated.status, 201);
    const autoId = (autoCreated.data.automation as { id: string }).id;

    // Security regression: outsider cannot view, dry-run, or delete project automations
    assert.equal((await req(baseUrl, `/api/projects/${project.slug}/automations`, { token: developer.token })).status, 403);
    assert.equal(
      (await req(baseUrl, `/api/projects/${project.slug}/automations/${autoId}/dry-run`, { method: 'POST', token: developer.token })).status,
      403
    );
    assert.equal(
      (await req(baseUrl, `/api/projects/${project.slug}/automations/${autoId}`, { method: 'DELETE', token: developer.token })).status,
      403
    );

    // Owner dry-run succeeds
    const dryRun = await req(baseUrl, `/api/projects/${project.slug}/automations/${autoId}/dry-run`, {
      method: 'POST',
      token: founder.token,
    });
    assert.equal(dryRun.status, 200);

    // --- Journey B & C: Organization links project, posts opportunity, dev applies, accepted applicant joins project ---
    const orgRes = await req(baseUrl, '/api/organizations', {
      method: 'POST',
      token: founder.token,
      body: { name: 'Ledger Collective', orgType: 'open_source', visibility: 'public', description: 'Edge systems group.' },
    });
    assert.equal(orgRes.status, 201);
    const org = orgRes.data.organization as { id: string; slug: string };

    // Non-member cannot link a project to the org
    assert.equal(
      (await req(baseUrl, `/api/organizations/${org.slug}/projects`, {
        method: 'POST',
        token: developer.token,
        body: { projectSlug: project.slug },
      })).status,
      403
    );

    const linkProj = await req(baseUrl, `/api/organizations/${org.slug}/projects`, {
      method: 'POST',
      token: founder.token,
      body: { projectSlug: project.slug },
    });
    assert.equal(linkProj.status, 201);

    // Security regression: non-maintainer cannot post opportunity linked to founder's project
    assert.equal(
      (await req(baseUrl, '/api/opportunities', {
        method: 'POST',
        token: developer.token,
        body: {
          title: 'Unauthorized Role',
          roleTitle: 'Dev',
          compensationType: 'unpaid_open_source',
          description: 'Trying to impersonate a project maintainer posting.',
          projectSlug: project.slug,
        },
      })).status,
      403
    );

    const oppRes = await req(baseUrl, '/api/opportunities', {
      method: 'POST',
      token: founder.token,
      body: {
        title: 'Edge SQL Maintainer',
        roleTitle: 'Contributor',
        compensationType: 'unpaid_open_source',
        description: 'Help review SQL migration safety and query performance.',
        requiredSkills: ['TypeScript', 'SQL'],
        projectSlug: project.slug,
        organizationId: org.id,
        status: 'published',
      },
    });
    assert.equal(oppRes.status, 201);
    const oppId = (oppRes.data.opportunity as { id: string }).id;

    // Developer applies
    const applyRes = await req(baseUrl, `/api/opportunities/${oppId}/apply`, {
      method: 'POST',
      token: developer.token,
      body: { coverNote: 'I have shipped SQLite/D1 migrations and TypeScript tests.' },
    });
    assert.equal(applyRes.status, 201);
    const appId = (applyRes.data.application as { id: string }).id;

    // Developer views application in applicant inbox before review
    const devAppsRes = await req(baseUrl, '/api/opportunities/applications/mine', { token: developer.token });
    assert.equal(devAppsRes.status, 200);
    assert.equal((devAppsRes.data.applications as Array<{ id: string }>).length, 1);
    assert.equal((devAppsRes.data.applications as Array<{ id: string }>)[0].id, appId);

    // Non-applicant cannot withdraw developer's application
    assert.equal(
      (await req(baseUrl, `/api/opportunities/${oppId}/applications/${appId}`, {
        method: 'DELETE',
        token: mentor.token,
      })).status,
      403
    );

    // Second applicant applies and cleanly withdraws
    const tempApplyRes = await req(baseUrl, `/api/opportunities/${oppId}/apply`, {
      method: 'POST',
      token: mentor.token,
      body: { coverNote: 'Applying briefly before testing clean withdrawal.' },
    });
    assert.equal(tempApplyRes.status, 201);
    const tempAppId = (tempApplyRes.data.application as { id: string }).id;
    assert.equal(
      (await req(baseUrl, `/api/opportunities/${oppId}/applications/${tempAppId}`, {
        method: 'DELETE',
        token: mentor.token,
      })).status,
      200
    );

    // Founder reviews via /mine & accepts -> dev joins project safely as contributor
    const mineRes = await req(baseUrl, '/api/opportunities/mine', { token: founder.token });
    assert.equal(mineRes.status, 200);
    assert.equal((mineRes.data.opportunities as unknown[]).length, 1);

    const reviewRes = await req(baseUrl, `/api/opportunities/${oppId}/applications/${appId}/review`, {
      method: 'POST',
      token: founder.token,
      body: { status: 'accepted', reviewerFeedback: 'Welcome aboard!' },
    });
    assert.equal(reviewRes.status, 200);
    assert.equal(reviewRes.data.joinedProjectSlug, project.slug);
    assert.equal(store.getUserRoleInProject(project.id, developer.user.id), 'contributor');

    // Accepted application cannot be withdrawn
    assert.equal(
      (await req(baseUrl, `/api/opportunities/${oppId}/applications/${appId}`, {
        method: 'DELETE',
        token: developer.token,
      })).status,
      409
    );

    // Developer notification recorded
    const devNotifs = store.listNotifications(developer.user.id);
    assert.ok(devNotifs.some((n) => n.content.includes('accepted')));

    // Closed opportunity rejects new applications
    assert.equal(
      (await req(baseUrl, `/api/opportunities/${oppId}/status`, {
        method: 'PATCH',
        token: founder.token,
        body: { status: 'closed' },
      })).status,
      200
    );
    assert.equal(
      (await req(baseUrl, `/api/opportunities/${oppId}/apply`, {
        method: 'POST',
        token: mentor.token,
        body: { coverNote: 'Applying after close should be blocked.' },
      })).status,
      404
    );

    // Org detail returns enriched project portfolio & real analytics
    const orgDetail = await req(baseUrl, `/api/organizations/${org.slug}`, { token: founder.token });
    assert.equal(orgDetail.status, 200);
    assert.equal((orgDetail.data.projects as unknown[]).length, 1);
    assert.equal((orgDetail.data.analytics as { projectCount: number }).projectCount, 1);

    // Community post revision history + related posts + accepted answer cross-post block
    const postA = store.createCommunityPost(founder.user.id, {
      title: 'D1 query planning checklist',
      content: 'First version of our checklist.',
      category: 'technical',
      projectId: project.id,
    });
    const postB = store.createCommunityPost(developer.user.id, {
      title: 'D1 migration tips for teams',
      content: 'Companion migration note.',
      category: 'technical',
      projectId: project.id,
    });
    assert.ok(!('error' in postA) && !('error' in postB));
    const postBWithComment = store.addCommunityComment(postB.id, mentor.user.id, 'Reply on post B.');
    const commentOnPostB = postBWithComment?.comments[0]?.id ?? '';

    assert.equal(
      (await req(baseUrl, `/api/community/${postA.id}/accept-answer`, {
        method: 'POST',
        token: founder.token,
        body: { commentId: commentOnPostB },
      })).status,
      400
    );

    await req(baseUrl, `/api/community/${postA.id}`, {
      method: 'PATCH',
      token: founder.token,
      body: { title: 'D1 query planning checklist v2', content: 'Updated checklist.' },
    });
    const revisionsRes = await req(baseUrl, `/api/community/${postA.id}/revisions`);
    assert.equal(revisionsRes.status, 200);
    assert.equal((revisionsRes.data.revisions as unknown[]).length, 1);

    const relatedRes = await req(baseUrl, `/api/community/${postA.id}/related`);
    assert.equal(relatedRes.status, 200);
    assert.ok((relatedRes.data.related as Array<{ id: string }>).some((p) => p.id === postB.id));

    // --- Journey D: Mentorship ---
    await req(baseUrl, '/api/mentorship/profile', {
      method: 'PUT',
      token: mentor.token,
      body: { roleMode: 'mentor', declaredExpertise: ['Security'], availabilityStatus: 'open', maxMentees: 2, allowContactRequests: true },
    });
    const mReq = await req(baseUrl, '/api/mentorship/requests', {
      method: 'POST',
      token: developer.token,
      body: { mentorId: mentor.user.id, topic: 'Edge security review' },
    });
    assert.equal(mReq.status, 201);
    const mReqId = (mReq.data.request as { id: string }).id;
    assert.equal(
      (await req(baseUrl, `/api/mentorship/requests/${mReqId}/respond`, {
        method: 'POST',
        token: mentor.token,
        body: { status: 'accepted' },
      })).status,
      200
    );

    // --- Journey E: GitHub webhook HMAC raw-body verification & dedupe ---
    // Intentionally irregular whitespace to prove rawBody (not re-serialized JSON) is verified
    const rawWebhookBody = '{  "repository": { "full_name": "cold-owl/Nexwork" }, "action": "opened" }';
    const validSig =
      'sha256=' +
      crypto.createHmac('sha256', 'test-webhook-secret-xyz').update(rawWebhookBody).digest('hex');

    const badSigRes = await req(baseUrl, '/api/webhooks/github', {
      method: 'POST',
      rawBody: rawWebhookBody,
      headers: {
        'x-github-event': 'pull_request',
        'x-github-delivery': 'deliv-bad-1',
        'x-hub-signature-256': 'sha256=deadbeef',
      },
    });
    assert.equal(badSigRes.status, 401);

    const goodSigRes = await req(baseUrl, '/api/webhooks/github', {
      method: 'POST',
      rawBody: rawWebhookBody,
      headers: {
        'x-github-event': 'pull_request',
        'x-github-delivery': 'deliv-good-1',
        'x-hub-signature-256': validSig,
      },
    });
    assert.equal(goodSigRes.status, 202);

    // Duplicate delivery ID rejected/deduplicated cleanly
    const dupRes = await req(baseUrl, '/api/webhooks/github', {
      method: 'POST',
      rawBody: rawWebhookBody,
      headers: {
        'x-github-event': 'pull_request',
        'x-github-delivery': 'deliv-good-1',
        'x-hub-signature-256': validSig,
      },
    });
    assert.equal(dupRes.status, 200);
    assert.equal(dupRes.data.deduplicated, true);

    // --- Journey F: Admin restriction validation, webhook history & unified audit trail ---
    assert.equal(
      (await req(baseUrl, `/api/admin/users/${admin.user.id}/restrict`, {
        method: 'POST',
        token: admin.token,
        body: { reason: 'Self restriction attempt' },
      })).status,
      400
    );
    assert.equal(
      (await req(baseUrl, '/api/admin/users/nonexistent-user/restrict', {
        method: 'POST',
        token: admin.token,
        body: { reason: 'Missing target user test' },
      })).status,
      404
    );
    const restrictRes = await req(baseUrl, `/api/admin/users/${developer.user.id}/restrict`, {
      method: 'POST',
      token: admin.token,
      body: { reason: 'Temporary review hold for testing', restrictionType: 'posting_paused' },
    });
    assert.equal(restrictRes.status, 201);

    // Webhook history restricted to admin/mod
    assert.equal((await req(baseUrl, '/api/admin/webhooks/history', { token: developer.token })).status, 403);
    const whHistory = await req(baseUrl, '/api/admin/webhooks/history', { token: admin.token });
    assert.equal(whHistory.status, 200);
    assert.ok((whHistory.data.deliveries as unknown[]).length >= 2);

    // Audit trail captures org, opportunity, automation, webhook, and admin actions
    const auditRes = await req(baseUrl, '/api/admin/audit-logs', { token: admin.token });
    assert.equal(auditRes.status, 200);
    const actions = (auditRes.data.logs as Array<{ action: string }>).map((l) => l.action);
    assert.ok(actions.includes('organization.created'));
    assert.ok(actions.includes('opportunity.application_accepted'));
    assert.ok(actions.includes('automation.created'));
    assert.ok(actions.includes('admin.user_posting_paused'));

    // Cleanup automation rule
    assert.equal(
      (await req(baseUrl, `/api/projects/${project.slug}/automations/${autoId}`, {
        method: 'DELETE',
        token: founder.token,
      })).status,
      200
    );
  } finally {
    server.close();
    if (savedWebhookSecret === undefined) delete process.env.GITHUB_WEBHOOK_SECRET;
    else process.env.GITHUB_WEBHOOK_SECRET = savedWebhookSecret;
  }
});

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import worker from './index.ts';
import { SESSION_COOKIE_NAME } from './http.ts';
import { resetRateLimiterForTests } from './rateLimit.ts';
import type { D1Database, D1PreparedStatement, D1Result, Env } from './types.ts';
import { detectSecretLeaks } from '../../scripts/qa/report.mjs';

const MIGRATIONS_DIR = path.resolve(process.cwd(), 'database', 'migrations');
const ALL_MIGRATIONS = fs
  .readdirSync(MIGRATIONS_DIR)
  .filter((f) => /^\d{4}_.+\.sql$/.test(f))
  .sort();

function createFullMigratedD1(): { db: DatabaseSync; d1: D1Database } {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON;');
  for (const file of ALL_MIGRATIONS) {
    db.exec(fs.readFileSync(path.join(MIGRATIONS_DIR, file), 'utf8'));
  }

  const makeStmt = (sql: string, bound: unknown[] = []): D1PreparedStatement => ({
    bind(...values: unknown[]) {
      return makeStmt(sql, values);
    },
    async all<T = unknown>() {
      return { results: db.prepare(sql).all(...(bound as never[])) as T[] };
    },
    async first<T = unknown>() {
      return (db.prepare(sql).get(...(bound as never[])) as T | undefined) ?? null;
    },
    async run() {
      const info = db.prepare(sql).run(...(bound as never[]));
      return { success: true, meta: { changes: Number(info.changes ?? 0) } };
    },
  });

  const d1: D1Database = {
    prepare(query: string) {
      return makeStmt(query);
    },
    async batch<T = unknown>(statements: D1PreparedStatement[]): Promise<D1Result<T>[]> {
      const out: D1Result<T>[] = [];
      db.exec('BEGIN IMMEDIATE;');
      try {
        for (const statement of statements) {
          const result = await statement.run();
          if (!result.success) {
            throw new Error('SQLite D1 batch statement failed.');
          }
          out.push({ results: [], success: result.success, meta: result.meta });
        }
        db.exec('COMMIT;');
        return out;
      } catch (error) {
        try {
          db.exec('ROLLBACK;');
        } catch {
          // Preserve the original statement failure.
        }
        throw error;
      }
    },
  };

  return { db, d1 };
}

test('SQLite D1 batch adapter rolls back every statement when one statement fails', async () => {
  const { db, d1 } = createFullMigratedD1();
  try {
    db.exec('CREATE TABLE d1_batch_atomicity_probe (id INTEGER PRIMARY KEY, unique_value TEXT NOT NULL UNIQUE);');
    await assert.rejects(
      d1.batch([
        d1.prepare('INSERT INTO d1_batch_atomicity_probe (id, unique_value) VALUES (?, ?)').bind(1, 'duplicate'),
        d1.prepare('INSERT INTO d1_batch_atomicity_probe (id, unique_value) VALUES (?, ?)').bind(2, 'duplicate'),
      ]),
    );
    const row = db.prepare('SELECT COUNT(*) AS count FROM d1_batch_atomicity_probe').get() as { count: number };
    assert.equal(row.count, 0, 'the first statement must be rolled back with the failed second statement');
  } finally {
    db.close();
  }
});

function makeEnv(d1: D1Database, overrides: Partial<Env> = {}): Env {
  return {
    DB: d1,
    APP_NAME: 'Draftwork',
    ENVIRONMENT: 'test',
    SESSION_TRANSPORT: 'dual',
    COOKIE_SAME_SITE: 'none',
    ALLOWED_ORIGINS: 'https://preview.draftwork.example,http://localhost:3000',
    GITHUB_WEBHOOK_SECRET: 'test-only-webhook-secret-value',
    GITHUB_CLIENT_ID: 'gh-client-id-test',
    GITHUB_CLIENT_SECRET: 'gh-client-secret-never-leak-123456',
    GMAIL_CLIENT_ID: 'gmail-client-id-test',
    GMAIL_CLIENT_SECRET: 'gmail-client-secret-never-leak-123456',
    GMAIL_REFRESH_TOKEN: '1//very-secret-refresh-token-never-leak-123456',
    ...overrides,
  };
}

async function registerUser(
  env: Env,
  username: string,
  email: string,
  displayName: string,
): Promise<{ userId: string; token: string; cookie: string }> {
  const res = await worker.fetch(
    new Request('https://api.preview.example/api/auth/register', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-requested-with': 'Draftwork',
        origin: 'http://localhost:3000',
      },
      body: JSON.stringify({
        username,
        email,
        displayName,
        password: 'StrongTestPassword!99',
      }),
    }),
    env,
  );
  if (res.status !== 201) {
    assert.fail(`register ${username} failed with ${res.status}: ${await res.text()}`);
  }
  const setCookie = res.headers.get('set-cookie') ?? '';
  const cookieMatch = setCookie.match(new RegExp(`${SESSION_COOKIE_NAME}=[^;]+`));
  const body = (await res.json()) as { user: { id: string }; token: string };
  return {
    userId: body.user.id,
    token: body.token,
    cookie: cookieMatch ? cookieMatch[0] : '',
  };
}

async function signWebhookBody(secret: string, body: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    enc.encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(body)));
  return 'sha256=' + Array.from(sig).map((b) => b.toString(16).padStart(2, '0')).join('');
}

test('Worker readiness endpoint matches production smoke contract and fails closed when D1 is unavailable', async () => {
  const { db, d1 } = createFullMigratedD1();
  try {
    const readyResponse = await worker.fetch(
      new Request('https://api.preview.example/api/health/ready'),
      makeEnv(d1),
    );
    assert.equal(readyResponse.status, 200);
    assert.equal(readyResponse.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await readyResponse.json(), {
      status: 'ready',
      db: true,
      runtime: 'cloudflare-workers',
    });

    const unavailableD1 = {
      prepare() {
        throw new Error('D1 unavailable');
      },
    } as unknown as D1Database;
    const degradedResponse = await worker.fetch(
      new Request('https://api.preview.example/api/health/ready'),
      makeEnv(unavailableD1),
    );
    assert.equal(degradedResponse.status, 503);
    assert.deepEqual(await degradedResponse.json(), {
      status: 'degraded',
      db: false,
      runtime: 'cloudflare-workers',
    });
  } finally {
    db.close();
  }
});

test('Worker enforces identity spoofing protection, unauthorized guards, and D1 persistence', async () => {
  resetRateLimiterForTests();
  const { db, d1 } = createFullMigratedD1();
  try {
    const env = makeEnv(d1);
    const alice = await registerUser(env, 'qa-alice', 'qa-alice@example.com', 'QA Alice');
    const bob = await registerUser(env, 'qa-bob', 'qa-bob@example.com', 'QA Bob');
    const admin = await registerUser(env, 'qa-admin', 'qa-admin@example.com', 'QA Admin');
    db.prepare('UPDATE users SET platform_role = ? WHERE id = ?').run('admin', admin.userId);

    // 1. Client-supplied platformRole on registration MUST NOT escalate privilege
    const aliceRow = db.prepare('SELECT platform_role FROM users WHERE id = ?').get(alice.userId) as { platform_role: string };
    assert.equal(aliceRow.platform_role, 'user');

    const spoofReg = await worker.fetch(
      new Request('https://api.preview.example/api/auth/register', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-requested-with': 'Draftwork' },
        body: JSON.stringify({
          username: 'qa-spoofer',
          email: 'qa-spoofer@example.com',
          displayName: 'Spoofer',
          password: 'StrongTestPassword!99',
          platformRole: 'admin',
          platform_role: 'admin',
        }),
      }),
      env,
    );
    assert.equal(spoofReg.status, 201);
    const spoofBody = (await spoofReg.json()) as { user: { id: string; platformRole: string } };
    assert.equal(spoofBody.user.platformRole, 'user');
    const dbSpoof = db.prepare('SELECT platform_role FROM users WHERE id = ?').get(spoofBody.user.id) as { platform_role: string };
    assert.equal(dbSpoof.platform_role, 'user');

    // Attachment metadata must follow project and attachment visibility, not merely a known slug.
    const projectNow = new Date().toISOString();
    const insertAttachmentProject = db.prepare(
      `INSERT INTO projects (
        id, slug, owner_id, name, short_description, full_description, category,
        project_type, maturity_level, difficulty, visibility, license,
        accepting_contributors, beginners_welcome, collaborators_sought,
        repository_url, getting_started, goals_json, contribution_guidelines,
        code_of_conduct, banner_url, is_draft, is_demo, last_activity_at, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 'new_idea', 'idea', 'beginner', ?, 'MIT', 1, 1, 3,
                NULL, '', '[]', '', '', NULL, ?, 0, ?, ?, ?)`,
    );
    insertAttachmentProject.run(
      'attachment-public-project',
      'attachment-public-project',
      alice.userId,
      'Public Attachment Project',
      'Public attachment test',
      'Project fixture for attachment access checks.',
      'engineering',
      'public',
      0,
      projectNow,
      projectNow,
      projectNow,
    );
    const insertAttachment = db.prepare(
      `INSERT INTO project_attachments
        (id, project_id, uploader_id, original_name, object_key, mime_type, size_bytes, visibility, storage_backend, created_at)
       VALUES (?, ?, ?, ?, ?, 'text/plain', 16, ?, 'r2_pending', ?)`,
    );
    insertAttachment.run(
      'attachment-public',
      'attachment-public-project',
      alice.userId,
      'public.txt',
      'projects/attachment-public-project/public.txt',
      'public',
      projectNow,
    );
    insertAttachment.run(
      'attachment-project',
      'attachment-public-project',
      alice.userId,
      'project.txt',
      'projects/attachment-public-project/project.txt',
      'project',
      projectNow,
    );
    insertAttachment.run(
      'attachment-maintainer',
      'attachment-public-project',
      alice.userId,
      'maintainer.txt',
      'projects/attachment-public-project/maintainer.txt',
      'maintainer',
      projectNow,
    );

    const anonymousAttachmentList = await worker.fetch(
      new Request('https://api.preview.example/api/projects/attachment-public-project/attachments'),
      env,
    );
    assert.equal(anonymousAttachmentList.status, 401);

    const bobAttachmentList = await worker.fetch(
      new Request('https://api.preview.example/api/projects/attachment-public-project/attachments', {
        headers: { authorization: `Bearer ${bob.token}` },
      }),
      env,
    );
    assert.equal(bobAttachmentList.status, 200);
    const bobAttachments = (await bobAttachmentList.json()) as {
      attachments: Array<{ id: string; visibility: string }>;
    };
    assert.deepEqual(
      bobAttachments.attachments.map((attachment) => [attachment.id, attachment.visibility]),
      [['attachment-public', 'public']],
    );

    const aliceAttachmentList = await worker.fetch(
      new Request('https://api.preview.example/api/projects/attachment-public-project/attachments', {
        headers: { authorization: `Bearer ${alice.token}` },
      }),
      env,
    );
    assert.equal(aliceAttachmentList.status, 200);
    const aliceAttachments = (await aliceAttachmentList.json()) as {
      attachments: Array<{ id: string; visibility: string }>;
    };
    assert.deepEqual(
      aliceAttachments.attachments.map((attachment) => [attachment.id, attachment.visibility]).sort(),
      [
        ['attachment-maintainer', 'maintainer'],
        ['attachment-project', 'project'],
        ['attachment-public', 'public'],
      ],
    );

    insertAttachmentProject.run(
      'attachment-draft-project',
      'attachment-draft-project',
      alice.userId,
      'Draft Attachment Project',
      'Private attachment test',
      'Draft project fixture for attachment access checks.',
      'engineering',
      'unlisted',
      1,
      projectNow,
      projectNow,
      projectNow,
    );
    insertAttachment.run(
      'attachment-draft-private',
      'attachment-draft-project',
      alice.userId,
      'draft-private.txt',
      'projects/attachment-draft-project/draft-private.txt',
      'maintainer',
      projectNow,
    );
    const bobDraftAttachments = await worker.fetch(
      new Request('https://api.preview.example/api/projects/attachment-draft-project/attachments', {
        headers: { authorization: `Bearer ${bob.token}` },
      }),
      env,
    );
    assert.equal(bobDraftAttachments.status, 404);
    const aliceDraftAttachments = await worker.fetch(
      new Request('https://api.preview.example/api/projects/attachment-draft-project/attachments', {
        headers: { authorization: `Bearer ${alice.token}` },
      }),
      env,
    );
    assert.equal(aliceDraftAttachments.status, 200);
    const aliceDraftBody = (await aliceDraftAttachments.json()) as {
      attachments: Array<{ id: string }>;
    };
    assert.deepEqual(aliceDraftBody.attachments.map((attachment) => attachment.id), ['attachment-draft-private']);

    // Signed-in non-members must not mutate draft-project onboarding, reactions, or watchers.
    const draftMutationRoutes = [
      '/api/projects/attachment-draft-project/onboarding/nonexistent-item/toggle',
      '/api/projects/attachment-draft-project/discussions/nonexistent-discussion/react',
      '/api/projects/attachment-draft-project/tasks/nonexistent-task/watch',
    ];
    for (const route of draftMutationRoutes) {
      const response = await worker.fetch(
        new Request(`https://api.preview.example${route}`, {
          method: 'POST',
          headers: {
            authorization: `Bearer ${bob.token}`,
            'content-type': 'application/json',
            'x-requested-with': 'Draftwork',
          },
          body: JSON.stringify({ reaction: 'helpful' }),
        }),
        env,
      );
      assert.equal(response.status, 404, route);
    }

    // Public organization feeds must not reveal linked draft projects.
    db.prepare(
      `INSERT INTO organizations
        (id, slug, name, org_type, description, visibility, created_by_user_id, created_at, updated_at)
       VALUES (?, ?, ?, 'engineering_team', '', 'public', ?, ?, ?)`,
    ).run(
      'attachment-org',
      'attachment-org',
      'Attachment Test Organization',
      alice.userId,
      projectNow,
      projectNow,
    );
    db.prepare(
      `INSERT INTO organization_members
        (id, organization_id, user_id, role, status, joined_at)
       VALUES (?, ?, ?, 'owner', 'active', ?)`,
    ).run('attachment-org-owner', 'attachment-org', alice.userId, projectNow);
    db.prepare(
      `INSERT INTO organization_projects
        (organization_id, project_id, assigned_by_user_id, assigned_at)
       VALUES (?, ?, ?, ?)`,
    ).run('attachment-org', 'attachment-public-project', alice.userId, projectNow);
    db.prepare(
      `INSERT INTO organization_projects
        (organization_id, project_id, assigned_by_user_id, assigned_at)
       VALUES (?, ?, ?, ?)`,
    ).run('attachment-org', 'attachment-draft-project', alice.userId, projectNow);

    const publicOrganizationDetail = await worker.fetch(
      new Request('https://api.preview.example/api/organizations/attachment-org'),
      env,
    );
    assert.equal(publicOrganizationDetail.status, 200);
    const publicOrganizationBody = (await publicOrganizationDetail.json()) as {
      projects: Array<{ slug: string }>;
    };
    assert.deepEqual(
      publicOrganizationBody.projects.map((project) => project.slug),
      ['attachment-public-project'],
      'public organization details must not disclose linked draft project metadata',
    );

    // Public project details must not leak pending join-request messages or requested skills.
    db.prepare(
      `INSERT INTO project_members
        (id, project_id, user_id, role, membership_status, request_message, request_skills, joined_at)
       VALUES (?, ?, ?, 'contributor', 'pending', ?, ?, ?)`,
    ).run(
      'pending-public-project-member',
      'attachment-public-project',
      bob.userId,
      'I want to contribute to this private roadmap.',
      'Confidential skills request',
      projectNow,
    );
    const anonymousProjectDetail = await worker.fetch(
      new Request('https://api.preview.example/api/projects/attachment-public-project'),
      env,
    );
    assert.equal(anonymousProjectDetail.status, 200);
    const publicProjectBody = (await anonymousProjectDetail.json()) as {
      project: { members: Array<{ userId: string; requestMessage: string; requestSkills: string }> };
    };
    assert.equal(
      publicProjectBody.project.members.some((member) => member.userId === bob.userId),
      false,
      'public visitors must not see other users pending membership requests',
    );
    const ownerProjectDetail = await worker.fetch(
      new Request('https://api.preview.example/api/projects/attachment-public-project', {
        headers: { authorization: `Bearer ${alice.token}` },
      }),
      env,
    );
    assert.equal(ownerProjectDetail.status, 200);
    const ownerProjectBody = (await ownerProjectDetail.json()) as {
      project: { members: Array<{ userId: string; requestMessage: string; requestSkills: string }> };
    };
    const pendingRequest = ownerProjectBody.project.members.find((member) => member.userId === bob.userId);
    assert.equal(pendingRequest?.requestMessage, 'I want to contribute to this private roadmap.');
    assert.equal(pendingRequest?.requestSkills, 'Confidential skills request');

    // Project knowledge reads require authentication and respect draft-project membership.
    db.prepare(
      `INSERT INTO project_documents
        (id, project_id, section, title, slug, content_markdown, sort_order, author_id, created_at, updated_at)
       VALUES (?, ?, 'Architecture', ?, ?, ?, 0, ?, ?, ?)`,
    ).run(
      'public-project-doc',
      'attachment-public-project',
      'Public project documentation',
      'public-project-documentation',
      'Document content visible to signed-in project viewers.',
      alice.userId,
      projectNow,
      projectNow,
    );
    db.prepare(
      `INSERT INTO project_documents
        (id, project_id, section, title, slug, content_markdown, sort_order, author_id, created_at, updated_at)
       VALUES (?, ?, 'Private', ?, ?, ?, 0, ?, ?, ?)`,
    ).run(
      'draft-project-doc',
      'attachment-draft-project',
      'Draft project documentation',
      'draft-project-documentation',
      'Private draft content.',
      alice.userId,
      projectNow,
      projectNow,
    );
    db.prepare(
      `INSERT INTO project_rfcs
        (id, project_id, title, summary, body_markdown, status, author_id, created_at, updated_at)
       VALUES (?, ?, ?, '', ?, ?, ?, ?, ?)`,
    ).run(
      'public-project-rfc-draft',
      'attachment-public-project',
      'Unpublished project proposal',
      'Private draft text.',
      'draft',
      alice.userId,
      projectNow,
      projectNow,
    );
    db.prepare(
      `INSERT INTO project_rfcs
        (id, project_id, title, summary, body_markdown, status, author_id, created_at, updated_at)
       VALUES (?, ?, ?, '', ?, ?, ?, ?, ?)`,
    ).run(
      'public-project-rfc-open',
      'attachment-public-project',
      'Published project proposal',
      'Public proposal text.',
      'open',
      alice.userId,
      projectNow,
      projectNow,
    );

    const anonymousDocs = await worker.fetch(
      new Request('https://api.preview.example/api/projects/attachment-public-project/docs'),
      env,
    );
    assert.equal(anonymousDocs.status, 401);
    const bobPublicDocs = await worker.fetch(
      new Request('https://api.preview.example/api/projects/attachment-public-project/docs', {
        headers: { authorization: `Bearer ${bob.token}` },
      }),
      env,
    );
    assert.equal(bobPublicDocs.status, 200);
    assert.equal(((await bobPublicDocs.json()) as { docs: Array<{ id: string }> }).docs[0]?.id, 'public-project-doc');

    const bobDraftDocs = await worker.fetch(
      new Request('https://api.preview.example/api/projects/attachment-draft-project/docs', {
        headers: { authorization: `Bearer ${bob.token}` },
      }),
      env,
    );
    assert.equal(bobDraftDocs.status, 404);
    const aliceDraftDocs = await worker.fetch(
      new Request('https://api.preview.example/api/projects/attachment-draft-project/docs', {
        headers: { authorization: `Bearer ${alice.token}` },
      }),
      env,
    );
    assert.equal(aliceDraftDocs.status, 200);
    assert.equal(((await aliceDraftDocs.json()) as { docs: Array<{ id: string }> }).docs[0]?.id, 'draft-project-doc');

    const anonymousRfcList = await worker.fetch(
      new Request('https://api.preview.example/api/projects/attachment-public-project/rfcs'),
      env,
    );
    assert.equal(anonymousRfcList.status, 401);
    const bobRfcList = await worker.fetch(
      new Request('https://api.preview.example/api/projects/attachment-public-project/rfcs', {
        headers: { authorization: `Bearer ${bob.token}` },
      }),
      env,
    );
    assert.equal(bobRfcList.status, 200);
    assert.deepEqual(
      ((await bobRfcList.json()) as { rfcs: Array<{ id: string }> }).rfcs.map((rfc) => rfc.id),
      ['public-project-rfc-open'],
    );
    const aliceRfcList = await worker.fetch(
      new Request('https://api.preview.example/api/projects/attachment-public-project/rfcs', {
        headers: { authorization: `Bearer ${alice.token}` },
      }),
      env,
    );
    assert.equal(aliceRfcList.status, 200);
    assert.equal(((await aliceRfcList.json()) as { rfcs: Array<{ id: string }> }).rfcs.length, 2);

    const bobAsyncUpdates = await worker.fetch(
      new Request('https://api.preview.example/api/projects/attachment-public-project/updates', {
        headers: { authorization: `Bearer ${bob.token}` },
      }),
      env,
    );
    assert.equal(bobAsyncUpdates.status, 403);

    const protectedProjectReadPaths = [
      '/api/projects/attachment-public-project/discussions/reactions',
      '/api/projects/attachment-public-project/onboarding',
      '/api/projects/attachment-public-project/github/link',
      '/api/projects/attachment-public-project/tasks/dependencies',
    ];
    for (const projectReadPath of protectedProjectReadPaths) {
      const anonymousRead = await worker.fetch(
        new Request(`https://api.preview.example${projectReadPath}`),
        env,
      );
      assert.equal(anonymousRead.status, 401, projectReadPath);

      const draftRead = await worker.fetch(
        new Request(projectReadPath.replace('attachment-public-project', 'attachment-draft-project').replace(/^/, 'https://api.preview.example'), {
          headers: { authorization: `Bearer ${bob.token}` },
        }),
        env,
      );
      assert.equal(draftRead.status, 404, projectReadPath);
    }

    const bobAttachmentValidation = await worker.fetch(
      new Request('https://api.preview.example/api/projects/attachment-public-project/attachments/validate', {
        method: 'POST',
        headers: {
          authorization: `Bearer ${bob.token}`,
          'content-type': 'application/json',
          'x-requested-with': 'Draftwork',
          origin: 'https://preview.draftwork.example',
        },
        body: JSON.stringify({
          fileName: 'attempted-upload.txt',
          mimeType: 'text/plain',
          sizeBytes: 100,
        }),
      }),
      env,
    );
    assert.equal(bobAttachmentValidation.status, 403);

    for (const publicKnowledgePath of [
      '/api/projects/attachment-public-project/adrs',
      '/api/projects/attachment-public-project/changelog',
      '/api/projects/attachment-public-project/task-templates',
    ]) {
      const anonymousRead = await worker.fetch(
        new Request(`https://api.preview.example${publicKnowledgePath}`),
        env,
      );
      assert.equal(anonymousRead.status, 401, publicKnowledgePath);
    }

    // 2. Unauthorized admin, OAuth, and steward room boundaries (401 anon, 403 member)
    const restrictedGets = [
      '/api/admin/overview',
      '/api/admin/users',
      '/api/admin/email-status',
      '/api/admin/system-health',
      '/api/email/gmail/oauth/start',
      '/api/nysor/lobby/rooms/steward-notes/posts',
    ];
    for (const p of restrictedGets) {
      const anonRes = await worker.fetch(new Request(`https://api.preview.example${p}`), env);
      assert.equal(anonRes.status, 401, `expected 401 anon on ${p}`);
      const memberRes = await worker.fetch(
        new Request(`https://api.preview.example${p}`, {
          headers: { authorization: `Bearer ${alice.token}` },
        }),
        env,
      );
      assert.equal(memberRes.status, 403, `expected 403 member on ${p}`);
    }

    // 3. Client-supplied userId spoofing in Nysor Lobby post MUST NOT impersonate another user
    const postRes = await worker.fetch(
      new Request('https://api.preview.example/api/nysor/lobby/rooms/welcome-hearth/posts', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${alice.token}`,
          'x-requested-with': 'Draftwork',
        },
        body: JSON.stringify({
          title: 'Identity check post',
          body: 'Verifying author_user_id always comes from the verified session.',
          userId: bob.userId,
          authorUserId: bob.userId,
          author_user_id: bob.userId,
        }),
      }),
      env,
    );
    assert.equal(postRes.status, 201);
    const postId = ((await postRes.json()) as { id: string }).id;
    const savedPost = db
      .prepare('SELECT author_user_id, post_kind FROM nysor_discussion_posts WHERE id = ?')
      .get(postId) as { author_user_id: string; post_kind: string };
    assert.equal(savedPost.author_user_id, alice.userId);
    assert.notEqual(savedPost.post_kind, 'undefined');

    // 4. Cross-user portfolio IDOR & private portfolio protection
    const privRes = await worker.fetch(
      new Request('https://api.preview.example/api/portfolio/me', {
        method: 'PATCH',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${bob.token}`,
          'x-requested-with': 'Draftwork',
        },
        body: JSON.stringify({ isPublic: false, headline: 'Bob Private Vault' }),
      }),
      env,
    );
    assert.equal(privRes.status, 200);
    const bobProfile = db.prepare('SELECT is_public, headline FROM portfolio_profiles WHERE user_id = ?').get(bob.userId) as {
      is_public: number;
      headline: string;
    };
    assert.equal(bobProfile.is_public, 0);
    assert.equal(bobProfile.headline, 'Bob Private Vault');

    for (const p of ['/api/portfolio/qa-bob', '/api/portfolio/qa-bob/export']) {
      const aliceView = await worker.fetch(
        new Request(`https://api.preview.example${p}`, {
          headers: { authorization: `Bearer ${alice.token}` },
        }),
        env,
      );
      assert.equal(aliceView.status, 403, `expected 403 reading private ${p}`);
      const anonView = await worker.fetch(new Request(`https://api.preview.example${p}`), env);
      assert.equal(anonView.status, 403, `expected 403 anon reading private ${p}`);
    }

    // Owner CAN still read own private portfolio
    const bobOwn = await worker.fetch(
      new Request('https://api.preview.example/api/portfolio/qa-bob', {
        headers: { authorization: `Bearer ${bob.token}` },
      }),
      env,
    );
    assert.equal(bobOwn.status, 200);

    // 5. Cross-user case study deletion MUST fail (IDOR)
    const csCreate = await worker.fetch(
      new Request('https://api.preview.example/api/portfolio/case-studies', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${bob.token}`,
          'x-requested-with': 'Draftwork',
        },
        body: JSON.stringify({
          title: 'Bob Confidential Architecture',
          problemStatement: 'Problem statement detailing scope and constraints.',
          technicalApproach: 'Solution approach detailing verification steps.',
          evidenceUrls: ['https://example.com/bob-case-study'],
        }),
      }),
      env,
    );
    assert.equal(csCreate.status, 201);
    const csBody = (await csCreate.json()) as { id?: string; caseStudy?: { id: string } };
    const csId = csBody.id ?? csBody.caseStudy?.id;
    assert.ok(csId);

    const idorDel = await worker.fetch(
      new Request(`https://api.preview.example/api/portfolio/case-studies/${csId}`, {
        method: 'DELETE',
        headers: {
          authorization: `Bearer ${alice.token}`,
          'x-requested-with': 'Draftwork',
        },
      }),
      env,
    );
    assert.ok(idorDel.status === 403 || idorDel.status === 404);
    const stillExists = db.prepare('SELECT id FROM portfolio_case_studies WHERE id = ?').get(csId);
    assert.ok(stillExists);

    // 6. SQL injection payload & javascript: URL rejected safely
    const sqliPayload = "' OR '1'='1; DROP TABLE users; --";
    const sqliQuest = await worker.fetch(
      new Request(`https://api.preview.example/api/nysor/lobby/quests/${encodeURIComponent(sqliPayload)}`),
      env,
    );
    assert.equal(sqliQuest.status, 404);
    const userCount = (db.prepare('SELECT COUNT(*) AS cnt FROM users').get() as { cnt: number }).cnt;
    assert.ok(userCount >= 4);

    const jsUrlRes = await worker.fetch(
      new Request('https://api.preview.example/api/portfolio/case-studies', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${alice.token}`,
          'x-requested-with': 'Draftwork',
        },
        body: JSON.stringify({
          title: 'XSS URL probe',
          problemStatement: 'Testing unsafe scheme rejection in portfolio.',
          technicalApproach: 'Should fail validation cleanly.',
          evidenceUrls: ['javascript:alert(document.domain)'],
        }),
      }),
      env,
    );
    assert.equal(jsUrlRes.status, 400);
  } finally {
    db.close();
  }
});

test('Worker enforces CSRF Origin checks, GitHub webhook HMAC + dedupe, and zero secret leaks', async () => {
  resetRateLimiterForTests();
  const { db, d1 } = createFullMigratedD1();
  try {
    const env = makeEnv(d1);
    const admin = await registerUser(env, 'qa-sec-admin', 'qa-sec-admin@example.com', 'Sec Admin');
    db.prepare('UPDATE users SET platform_role = ? WHERE id = ?').run('admin', admin.userId);

    // 1. CSRF: cookie-authenticated mutating request from untrusted Origin MUST return 403
    const csrfRes = await worker.fetch(
      new Request('https://api.preview.example/api/portfolio/me', {
        method: 'PATCH',
        headers: {
          'content-type': 'application/json',
          cookie: admin.cookie,
          origin: 'https://evil-attacker.example',
        },
        body: JSON.stringify({ headline: 'CSRF hijacked' }),
      }),
      env,
    );
    assert.equal(csrfRes.status, 403);

    // 2. GitHub webhook HMAC signature validation & delivery deduplication
    const webhookBody = JSON.stringify({ action: 'opened', repository: { full_name: 'cold-owl/Nexwork' } });
    const missingSig = await worker.fetch(
      new Request('https://api.preview.example/api/webhooks/github', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-github-event': 'issues', 'x-github-delivery': 'deliv-1' },
        body: webhookBody,
      }),
      env,
    );
    assert.equal(missingSig.status, 401);

    const badSig = await worker.fetch(
      new Request('https://api.preview.example/api/webhooks/github', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-github-event': 'issues',
          'x-github-delivery': 'deliv-1',
          'x-hub-signature-256': 'sha256=0000000000000000000000000000000000000000000000000000000000000000',
        },
        body: webhookBody,
      }),
      env,
    );
    assert.equal(badSig.status, 401);

    const goodSig = await signWebhookBody(env.GITHUB_WEBHOOK_SECRET!, webhookBody);
    const okHook = await worker.fetch(
      new Request('https://api.preview.example/api/webhooks/github', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-github-event': 'issues',
          'x-github-delivery': 'deliv-qa-1',
          'x-hub-signature-256': goodSig,
        },
        body: webhookBody,
      }),
      env,
    );
    assert.equal(okHook.status, 200);
    const okHookBody = (await okHook.json()) as { accepted: boolean; deliveryId: string };
    assert.equal(okHookBody.accepted, true);
    assert.equal(okHookBody.deliveryId, 'deliv-qa-1');

    // Duplicate delivery is deduplicated cleanly
    const dupHook = await worker.fetch(
      new Request('https://api.preview.example/api/webhooks/github', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-github-event': 'issues',
          'x-github-delivery': 'deliv-qa-1',
          'x-hub-signature-256': goodSig,
        },
        body: webhookBody,
      }),
      env,
    );
    assert.equal(dupHook.status, 200);
    const dupBody = (await dupHook.json()) as { deduplicated: boolean };
    assert.equal(dupBody.deduplicated, true);

    const hookCount = (
      db.prepare('SELECT COUNT(*) AS cnt FROM github_webhook_deliveries WHERE delivery_id = ?').get('deliv-qa-1') as { cnt: number }
    ).cnt;
    assert.equal(hookCount, 1);
    // Simultaneous duplicate deliveries must have one winner, not a UNIQUE-constraint 500.
    const concurrentDelivery = async () => worker.fetch(
      new Request('https://api.preview.example/api/webhooks/github', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-github-event': 'issues',
          'x-github-delivery': 'deliv-qa-concurrent',
          'x-hub-signature-256': goodSig,
        },
        body: webhookBody,
      }),
      env,
    );
    const concurrentHooks = await Promise.all([concurrentDelivery(), concurrentDelivery()]);
    assert.deepEqual(concurrentHooks.map((response) => response.status), [200, 200]);
    const concurrentBodies = await Promise.all(concurrentHooks.map((response) => response.json())) as Array<{
      accepted?: boolean;
      deduplicated?: boolean;
    }>;
    assert.equal(concurrentBodies.filter((body) => body.accepted === true).length, 1);
    assert.equal(concurrentBodies.filter((body) => body.deduplicated === true).length, 1);


    // 3. Secret leak audit across public & admin status/health endpoints
    const inspectPaths = [
      '/api/health',
      '/api/config/integrations',
      '/api/integrations/health',
      '/api/github/status',
      '/api/email/status',
      '/api/auth/me',
      '/api/admin/email-status',
      '/api/admin/system-health',
    ];
    for (const p of inspectPaths) {
      const res = await worker.fetch(
        new Request(`https://api.preview.example${p}`, {
          headers: { authorization: `Bearer ${admin.token}` },
        }),
        env,
      );
      assert.equal(res.status, 200, `expected 200 on ${p}`);
      const raw = await res.text();
      assert.deepEqual(detectSecretLeaks(raw), [], `secret leak detected on ${p}`);
      assert.equal(raw.includes('never-leak'), false, `configured secret value leaked on ${p}`);
    }
  } finally {
    db.close();
  }
});

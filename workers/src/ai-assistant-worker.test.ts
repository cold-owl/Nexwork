import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { resetRateLimiterForTests } from './rateLimit.ts';
import { getAiAssistantProviderStatus, handleAiAssistantWorkerRoute } from './aiAssistant.ts';
import type { UserRow } from './mappers.ts';
import type { D1Database, D1PreparedStatement, D1Result, Env } from './types.ts';

function user(): UserRow {
  return {
    id: 'ai-user-1',
    username: 'aiuser',
    email: 'aiuser@example.test',
    password_hash: null,
    display_name: 'AI User',
    bio: '',
    location: '',
    avatar_url: null,
    github_username: null,
    github_url: null,
    availability: 'open',
    platform_role: 'user',
    email_verified_at: null,
    skills_json: '[]',
    interests_json: '[]',
    is_demo: 0,
    deactivated_at: null,
    created_at: '2026-12-26T00:00:00.000Z',
    updated_at: '2026-12-26T00:00:00.000Z',
  };
}

function database(allowQuota = true): D1Database {
  return {
    prepare(sql: string): D1PreparedStatement {
      return {
        bind() { return this; },
        async all<T = unknown>() { return { results: [] as T[] }; },
        async first<T = unknown>() { return null; },
        async run() { return { success: true, meta: { changes: sql.startsWith('INSERT INTO ai_usage_logs') ? (allowQuota ? 1 : 0) : 1 } }; },
      };
    },
    async batch<T = unknown>(_statements: D1PreparedStatement[]): Promise<D1Result<T>[]> {
      return [];
    },
  };
}

const MIGRATIONS_DIR = path.resolve(process.cwd(), 'database', 'migrations');
const MIGRATIONS = fs.readdirSync(MIGRATIONS_DIR)
  .filter((file) => /^\d{4}_.+\.sql$/.test(file))
  .sort();

function sqliteDatabase(): { db: DatabaseSync; d1: D1Database } {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON;');
  for (const file of MIGRATIONS) {
    db.exec(fs.readFileSync(path.join(MIGRATIONS_DIR, file), 'utf8'));
  }
  const makeStatement = (sql: string, values: unknown[] = []): D1PreparedStatement => ({
    bind(...next: unknown[]) { return makeStatement(sql, next); },
    async all<T = unknown>() {
      return { results: db.prepare(sql).all(...(values as never[])) as T[] };
    },
    async first<T = unknown>() {
      return (db.prepare(sql).get(...(values as never[])) as T | undefined) ?? null;
    },
    async run() {
      const result = db.prepare(sql).run(...(values as never[]));
      return { success: true, meta: { changes: Number(result.changes ?? 0) } };
    },
  });
  const d1: D1Database = {
    prepare(sql: string) { return makeStatement(sql); },
    async batch<T = unknown>(statements: D1PreparedStatement[]): Promise<D1Result<T>[]> {
      db.exec('BEGIN');
      try {
        const results: D1Result<T>[] = [];
        for (const statement of statements) {
          const result = await statement.run();
          results.push({ results: [], success: result.success, meta: result.meta });
        }
        db.exec('COMMIT');
        return results;
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
    },
  };
  return { db, d1 };
}

function insertUser(db: DatabaseSync, value: UserRow): void {
  db.prepare(
    'INSERT INTO users (id,username,email,display_name,password_hash,bio,location,availability,platform_role,is_demo,skills_json,interests_json,created_at,updated_at) ' +
    'VALUES (?,?,?,?,NULL,?,?,?, ?,0,?,?,?,?)',
  ).run(
    value.id, value.username, value.email, value.display_name, value.bio, value.location,
    value.availability, value.platform_role, value.skills_json, value.interests_json,
    value.created_at, value.updated_at,
  );
}

function makeRequest(method = 'POST', body?: unknown): Request {
  return new Request('https://draftwork-api.example.test/api/ai/execute', {
    method,
    headers: {
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      'cf-connecting-ip': '192.0.2.42',
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

async function invoke(
  viewer: UserRow | null,
  method = 'POST',
  body?: unknown,
  overrides: Partial<Env> = {},
  d1: D1Database = database(),
): Promise<Response | null> {
  const request = makeRequest(method, body);
  const requireAuth = async () => viewer
    ? { user: viewer, response: null as null }
    : { user: null, response: new Response(JSON.stringify({ error: 'Unauthorized' }), { status: 401 }) };
  return handleAiAssistantWorkerRoute(
    request,
    { DB: d1, APP_NAME: 'Draftwork', ENVIRONMENT: 'test', ...overrides } as Env,
    new URL(request.url).pathname,
    method,
    requireAuth,
  );
}

test('AI readiness requires explicit provider, explicit model, and matching credential', () => {
  assert.deepEqual(getAiAssistantProviderStatus({ AI_PROVIDER: 'gemini', AI_MODEL: 'gemini-explicit', AI_API_KEY: 'gemini-key' } as Env), {
    configured: true, provider: 'gemini', model: 'gemini-explicit',
  });
  assert.deepEqual(getAiAssistantProviderStatus({ AI_PROVIDER: 'google', AI_MODEL: 'gemini-explicit', GEMINI_API_KEY: 'google-key' } as Env), {
    configured: true, provider: 'gemini', model: 'gemini-explicit',
  });
  assert.equal(getAiAssistantProviderStatus({ AI_API_KEY: 'implicit-gemini-key' } as Env).configured, false);
  assert.equal(getAiAssistantProviderStatus({ AI_API_KEY: 'implicit-gemini-key' } as Env).diagnosticCode, 'MISSING_PROVIDER');
  assert.equal(getAiAssistantProviderStatus({ AI_PROVIDER: 'gemini', AI_API_KEY: 'missing-model-key' } as Env).configured, false);
  assert.equal(getAiAssistantProviderStatus({ AI_PROVIDER: 'gemini', AI_API_KEY: 'missing-model-key' } as Env).diagnosticCode, 'MISSING_MODEL');
  assert.deepEqual(getAiAssistantProviderStatus({ AI_PROVIDER: 'openai', AI_MODEL: 'gpt-4o-mini-explicit', AI_API_KEY: 'openai-key' } as Env), {
    configured: true, provider: 'openai', model: 'gpt-4o-mini-explicit',
  });
  assert.equal(getAiAssistantProviderStatus({ AI_PROVIDER: 'openai', AI_MODEL: 'gpt-4o-mini-explicit', GEMINI_API_KEY: 'wrong-provider-key' } as Env).configured, false);
  assert.equal(getAiAssistantProviderStatus({ AI_PROVIDER: 'unlisted-provider', AI_MODEL: 'some-model', AI_API_KEY: 'unknown-key' } as Env).configured, false);
});

test('AI assistant handler ignores unrelated paths and requires POST for execution', async () => {
  const other = await handleAiAssistantWorkerRoute(
    new Request('https://draftwork-api.example.test/api/ai/status'),
    { DB: database(), APP_NAME: 'Draftwork', ENVIRONMENT: 'test' } as Env,
    '/api/ai/status',
    'GET',
    async () => ({ user: user(), response: null }),
  );
  assert.equal(other, null);

  const get = await invoke(user(), 'GET');
  assert.equal(get?.status, 405);
});

test('AI assistant enforces authentication, capability allowlist, prompt bounds and provider readiness', async () => {
  resetRateLimiterForTests();

  const unauthenticated = await invoke(null, 'POST', {
    taskId: 'idea_refinement',
    prompt: 'Improve this project concept.',
  });
  assert.equal(unauthenticated?.status, 401);

  const unknownCapability = await invoke(user(), 'POST', {
    taskId: 'run_arbitrary_shell_command',
    prompt: 'Do something.',
  });
  assert.equal(unknownCapability?.status, 400);

  const missingPrompt = await invoke(user(), 'POST', {
    taskId: 'idea_refinement',
    prompt: '  ',
  });
  assert.equal(missingPrompt?.status, 400);

  const unconfigured = await invoke(user(), 'POST', {
    taskId: 'idea_refinement',
    prompt: 'Improve this project concept.',
  });
  assert.equal(unconfigured?.status, 503);
  const unconfiguredBody = await unconfigured?.json() as { code: string };
  assert.equal(unconfiguredBody.code, 'ai_not_configured');
});

test('AI assistant requires project context for capabilities registered as context-dependent', async () => {
  resetRateLimiterForTests();
  const response = await invoke(user(), 'POST', {
    taskId: 'task_breakdown',
    prompt: 'Break the project into reviewable engineering tasks.',
  }, { AI_PROVIDER: 'gemini', AI_MODEL: 'gemini-test-model', AI_API_KEY: 'test-key' });
  assert.equal(response?.status, 400);
  const body = await response?.json() as { code: string };
  assert.equal(body.code, 'PROJECT_CONTEXT_REQUIRED');
});

test('AI assistant refuses to use a Gemini key for an explicitly different provider', async () => {
  resetRateLimiterForTests();
  const response = await invoke(user(), 'POST', {
    taskId: 'idea_refinement',
    prompt: 'Improve this project concept.',
  }, {
    AI_PROVIDER: 'openai',
    AI_MODEL: 'gpt-4o-mini-explicit',
    GEMINI_API_KEY: 'gemini-only-secret',
  });
  assert.equal(response?.status, 503);
  assert.equal((await response?.json() as { code: string }).code, 'ai_not_configured');
});

test('AI assistant enforces each capability hourly quota using D1 usage records', async () => {
  resetRateLimiterForTests();
  const response = await invoke(user(), 'POST', {
    taskId: 'idea_refinement',
    prompt: 'Improve this project concept.',
  }, {
    AI_PROVIDER: 'gemini',
    AI_MODEL: 'gemini-test-model',
    AI_API_KEY: 'test-key',
  }, database(false));
  assert.equal(response?.status, 429);
  const body = await response?.json() as { code: string; retryAfterSeconds: number };
  assert.equal(body.code, 'AI_CAPABILITY_RATE_LIMITED');
  assert.ok(body.retryAfterSeconds > 0);
});

test('AI assistant requires explicit private-context authorization before reading project records', async () => {
  resetRateLimiterForTests();

  const response = await invoke(user(), 'POST', {
    taskId: 'task_breakdown',
    prompt: 'Break this project into tasks.',
    includePrivateContext: true,
    projectSlug: 'private-project',
  }, { AI_PROVIDER: 'gemini', AI_MODEL: 'gemini-test-model', AI_API_KEY: 'test-key' });

  assert.equal(response?.status, 403);
  const body = await response?.json() as { error: string };
  assert.match(body.error, /explicit user authorization/i);
});

test('AI assistant uses the configured provider and returns a review-required draft', async () => {
  resetRateLimiterForTests();
  const originalFetch = globalThis.fetch;
  const calls: Array<{ url: string; body: string }> = [];
  try {
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      calls.push({
        url: String(input),
        body: String(init?.body ?? ''),
      });
      return new Response(JSON.stringify({
        candidates: [{ content: { parts: [{ text: 'A scoped, reviewable project outline.' }] } }],
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    }) as typeof fetch;

    const response = await invoke(user(), 'POST', {
      taskId: 'idea_refinement',
      prompt: 'Improve this project concept and list three risks.',
    }, {
      AI_PROVIDER: 'gemini',
      AI_API_KEY: 'test-only-secret',
      AI_MODEL: 'gemini-test-model',
    });

    assert.equal(response?.status, 200, await response?.clone().text());
    const body = await response?.json() as {
      configured: boolean;
      status: string;
      provider: string;
      model: string;
      taskId: string;
      output: string;
      reviewRequired: boolean;
    };
    assert.equal(body.configured, true);
    assert.equal(body.status, 'completed');
    assert.equal(body.provider, 'gemini');
    assert.equal(body.model, 'gemini-test-model');
    assert.equal(body.taskId, 'idea_refinement');
    assert.equal(body.output, 'A scoped, reviewable project outline.');
    assert.equal(body.reviewRequired, true);
    assert.equal(calls.length, 1);
    assert.match(calls[0].url, /generativelanguage\.googleapis\.com/);
    assert.match(calls[0].body, /Improve this project concept/);
    assert.doesNotMatch(JSON.stringify(body), /test-only-secret/);
  } finally {
    globalThis.fetch = originalFetch;
    resetRateLimiterForTests();
  }
});

test('AI assistant quota SQL reserves and records successful use in the real D1 schema', async () => {
  resetRateLimiterForTests();
  const { db, d1 } = sqliteDatabase();
  const viewer = user();
  const originalFetch = globalThis.fetch;
  try {
    insertUser(db, viewer);
    globalThis.fetch = (async () => new Response(JSON.stringify({
      candidates: [{ content: { parts: [{ text: 'D1-backed AI response.' }] } }],
    }), { status: 200, headers: { 'content-type': 'application/json' } })) as typeof fetch;

    const response = await invoke(viewer, 'POST', {
      taskId: 'idea_refinement',
      prompt: 'Improve this project concept.',
    }, {
      AI_PROVIDER: 'gemini',
      AI_MODEL: 'gemini-test-model',
      AI_API_KEY: 'd1-test-key',
    }, d1);
    assert.equal(response?.status, 200, await response?.clone().text());

    const rows = db.prepare(
      'SELECT user_id, task_id, provider_name, authorized_private_context, status FROM ai_usage_logs',
    ).all() as Array<Record<string, unknown>>;
    assert.equal(rows.length, 1);
    assert.equal(rows[0].user_id, viewer.id);
    assert.equal(rows[0].task_id, 'idea_refinement');
    assert.equal(rows[0].provider_name, 'gemini');
    assert.equal(rows[0].authorized_private_context, 0);
    assert.equal(rows[0].status, 'succeeded');
  } finally {
    globalThis.fetch = originalFetch;
    resetRateLimiterForTests();
    db.close();
  }
});

test('AI assistant hourly quota is enforced atomically against D1 usage history', async () => {
  resetRateLimiterForTests();
  const { db, d1 } = sqliteDatabase();
  const viewer = user();
  const originalFetch = globalThis.fetch;
  try {
    insertUser(db, viewer);
    const now = new Date().toISOString();
    const insert = db.prepare(
      "INSERT INTO ai_usage_logs (id,user_id,project_id,task_id,provider_name,authorized_private_context,status,created_at) " +
      "VALUES (?, ?, NULL, 'idea_refinement', 'gemini', 0, 'succeeded', ?)",
    );
    for (let index = 0; index < 12; index++) {
      insert.run('prior-ai-use-' + index, viewer.id, now);
    }
    globalThis.fetch = (async () => {
      throw new Error('Provider must not be called after the quota is exhausted.');
    }) as typeof fetch;

    const response = await invoke(viewer, 'POST', {
      taskId: 'idea_refinement',
      prompt: 'Improve this project concept.',
    }, {
      AI_PROVIDER: 'gemini',
      AI_MODEL: 'gemini-test-model',
      AI_API_KEY: 'quota-test-key',
    }, d1);
    assert.equal(response?.status, 429);
    const body = await response?.json() as { code: string; retryAfterSeconds: number };
    assert.equal(body.code, 'AI_CAPABILITY_RATE_LIMITED');
    assert.ok(body.retryAfterSeconds > 0);
    const count = db.prepare(
      "SELECT COUNT(*) AS count FROM ai_usage_logs WHERE user_id = ? AND task_id = 'idea_refinement'",
    ).get(viewer.id) as { count: number };
    assert.equal(Number(count.count), 12);
  } finally {
    globalThis.fetch = originalFetch;
    resetRateLimiterForTests();
    db.close();
  }
});

test('AI assistant returns a controlled upstream error without leaking provider details or secrets', async () => {
  resetRateLimiterForTests();
  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = (async () => new Response('provider secret failure', { status: 503 })) as typeof fetch;

    const response = await invoke(user(), 'POST', {
      taskId: 'idea_refinement',
      prompt: 'Improve this project concept.',
    }, {
      AI_PROVIDER: 'gemini',
      AI_MODEL: 'gemini-test-model',
      AI_API_KEY: 'do-not-leak-this',
    });

    assert.equal(response?.status, 502);
    const body = await response?.text() ?? '';
    assert.match(body, /failed or timed out/i);
    assert.doesNotMatch(body, /do-not-leak-this|provider secret failure/);
  } finally {
    globalThis.fetch = originalFetch;
    resetRateLimiterForTests();
  }
});

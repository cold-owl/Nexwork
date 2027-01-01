import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { handleAcademyWorkerRoute } from './academy.ts';
import type { UserRow } from './mappers.ts';
import type { D1Database, D1PreparedStatement, D1Result, Env } from './types.ts';

const MIGRATIONS_DIR = path.resolve(process.cwd(), 'database', 'migrations');
const MIGRATIONS = fs.readdirSync(MIGRATIONS_DIR).filter((file) => /^\d{4}_.+\.sql$/.test(file)).sort();

function createSqliteD1(migrations = MIGRATIONS): { db: DatabaseSync; d1: D1Database } {
  const db = new DatabaseSync(':memory:');
  db.exec('PRAGMA foreign_keys = ON;');
  for (const file of migrations) db.exec(fs.readFileSync(path.join(MIGRATIONS_DIR, file), 'utf8'));

  const makeStatement = (sql: string, values: unknown[] = []): D1PreparedStatement => ({
    bind(...nextValues: unknown[]) { return makeStatement(sql, nextValues); },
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

  let batchQueue: Promise<void> = Promise.resolve();
  const d1: D1Database = {
    prepare(sql: string) { return makeStatement(sql); },
    batch<T = unknown>(statements: D1PreparedStatement[]): Promise<D1Result<T>[]> {
      const run = async (): Promise<D1Result<T>[]> => {
        const results: D1Result<T>[] = [];
        db.exec('BEGIN');
        try {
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
      };
      const result = batchQueue.then(run, run);
      batchQueue = result.then(() => undefined, () => undefined);
      return result;
    },
  };
  return { db, d1 };
}

function makeUser(id = 'academy-user'): UserRow {
  return {
    id, username: 'academy-learner', email: 'academy-learner@example.test',
    password_hash: null, display_name: 'Academy Learner', bio: '', location: '',
    avatar_url: null, github_username: null, github_url: null, availability: 'open',
    platform_role: 'user', email_verified_at: null, skills_json: '[]', interests_json: '[]',
    is_demo: 0, deactivated_at: null, created_at: '2026-12-26T00:00:00.000Z',
    updated_at: '2026-12-26T00:00:00.000Z',
  };
}

function makeHandlers(user: UserRow | null) {
  const requireAuth = async () => user
    ? { user, response: null }
    : { user: null, response: new Response(JSON.stringify({ error: 'Sign in required.' }), { status: 401 }) };
  const resolveViewer = async () => user;
  return { requireAuth, resolveViewer };
}

function makeRequest(pathname: string, method = 'GET', body?: unknown): Request {
  return new Request('https://draftwork-api.example.test' + pathname, {
    method,
    headers: body === undefined ? {} : { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

async function invoke(
  d1: D1Database,
  user: UserRow | null,
  pathname: string,
  method = 'GET',
  body?: unknown,
  envOverrides: Partial<Env> = {},
): Promise<Response> {
  const env = { DB: d1, APP_NAME: 'Draftwork', ENVIRONMENT: 'test', ...envOverrides } as Env;
  const auth = makeHandlers(user);
  const req = makeRequest(pathname, method, body);
  const response = await handleAcademyWorkerRoute(
    req, env, new URL(req.url).pathname, method, auth.requireAuth, auth.resolveViewer,
  );
  assert.ok(response, 'Expected Academy handler to match ' + method + ' ' + pathname);
  return response;
}

async function readJson<T>(response: Response): Promise<T> {
  return response.json() as Promise<T>;
}

test('Academy refuses static sample curriculum as learner progress before an AI plan exists', async () => {
  const { db, d1 } = createSqliteD1();
  try {
    const user = makeUser();
    const profileResponse = await invoke(d1, user, '/api/academy/profile', 'PUT', {
      experienceLevel: 'intermediate',
      knownLanguages: ['python'],
      targetLanguages: ['typescript'],
      goalId: 'complete-web-app',
      customGoal: 'Build and ship a tested product',
      pace: 'steady',
      dailyMinutes: 60,
      explanationStyle: 'code_first',
    });
    assert.equal(profileResponse.status, 200, await profileResponse.clone().text());

    const anonymousPlan = await invoke(d1, null, '/api/academy/plan');
    assert.equal(anonymousPlan.status, 200);
    const anonymousBody = await readJson<{ plan: null }>(anonymousPlan);
    assert.equal(anonymousBody.plan, null);

    // Hard-coded seed lessons are not available as a learner's curriculum or grading source.
    const progress = await invoke(d1, user, '/api/academy/lessons/python-01/progress', 'POST', {
      status: 'in_progress',
      timeSpentSeconds: 30,
    });
    assert.equal(progress.status, 409);
    assert.equal((await readJson<{ code: string }>(progress)).code, 'PLAN_REQUIRED');

    const submission = await invoke(d1, user, '/api/academy/submissions', 'POST', {
      lessonId: 'python-01',
      codeOrAnswer: 'function learnerSolution(input) { return input; }',
      workerTestResults: [{ name: 'client-claimed-pass', passed: true }],
      hintsUsed: 0,
    });
    assert.equal(submission.status, 409);
    assert.equal((await readJson<{ code: string }>(submission)).code, 'PLAN_REQUIRED');

    const overview = await invoke(d1, user, '/api/academy/overview');
    assert.equal(overview.status, 200);
    const state = await readJson<{
      signedIn: boolean;
      profile: { targetLanguages: string[]; explanationStyle: string };
      progress: Record<string, unknown>;
      submissions: unknown[];
      recommendations: { nextLessonId: string | null; totalPlanLessons: number };
    }>(overview);
    assert.equal(state.signedIn, true);
    assert.deepEqual(state.profile.targetLanguages, ['typescript']);
    assert.equal(state.profile.explanationStyle, 'code_first');
    assert.deepEqual(state.progress, {});
    assert.deepEqual(state.submissions, []);
    assert.equal(state.recommendations.nextLessonId, null);
    assert.equal(state.recommendations.totalPlanLessons, 0);
  } finally {
    db.close();
  }
});

test('Academy mentor, forum, replies, accepted answers, and reports persist with authorization checks', async () => {
  const { db, d1 } = createSqliteD1();
  try {
    const author = makeUser('academy-author');
    const other = makeUser('academy-other');

    const unauthenticatedPost = await invoke(d1, null, '/api/academy/forum', 'POST', {
      title: 'A real question',
      body: 'How should I structure this program?',
    });
    assert.equal(unauthenticatedPost.status, 401);

    const created = await invoke(d1, author, '/api/academy/forum', 'POST', {
      title: 'How should I structure this program?',
      body: 'I am separating input parsing from domain logic and want feedback.',
      tags: ['architecture', 'clean-code'],
    });
    assert.equal(created.status, 201);
    const createdBody = await readJson<{ post: { id: string; authorUserId: string; replies: unknown[] } }>(created);
    assert.equal(createdBody.post.authorUserId, author.id);
    assert.deepEqual(createdBody.post.replies, []);

    const reply = await invoke(d1, other, '/api/academy/forum/' + createdBody.post.id + '/replies', 'POST', {
      body: 'Keep the domain layer independent from HTTP and storage details.',
    });
    assert.equal(reply.status, 201);
    const replyBody = await readJson<{ reply: { id: string } }>(reply);

    const forbiddenAccept = await invoke(d1, other, '/api/academy/forum/' + createdBody.post.id + '/accept', 'POST', {
      replyId: replyBody.reply.id,
    });
    assert.equal(forbiddenAccept.status, 403);

    const accepted = await invoke(d1, author, '/api/academy/forum/' + createdBody.post.id + '/accept', 'POST', {
      replyId: replyBody.reply.id,
    });
    assert.equal(accepted.status, 200);

    const reportPath = '/api/academy/forum/' + createdBody.post.id + '/report';
    const report = await invoke(d1, other, reportPath, 'POST', {
      reason: 'Potentially harmful or misleading content.',
    });
    assert.equal(report.status, 201);
    const duplicateReport = await invoke(d1, other, reportPath, 'POST', {
      reason: 'Duplicate report should not count.',
    });
    assert.equal(duplicateReport.status, 409);

    const forum = await invoke(d1, null, '/api/academy/forum?q=structure');
    assert.equal(forum.status, 200);
    const forumBody = await readJson<{
      posts: Array<{ id: string; acceptedReplyId: string | null; reportsCount: number; replies: Array<{ id: string }> }>;
    }>(forum);
    assert.equal(forumBody.posts.length, 1);
    assert.equal(forumBody.posts[0].acceptedReplyId, replyBody.reply.id);
    assert.equal(forumBody.posts[0].reportsCount, 1);
    assert.equal(forumBody.posts[0].replies.length, 1);

    const mentorReply = await invoke(d1, author, '/api/academy/mentor/ask', 'POST', {
      mode: 'step_by_step',
      prompt: 'Explain how to separate domain logic from transport logic.',
    });
    assert.equal(mentorReply.status, 201);
    const mentorBody = await readJson<{
      userMessage: { role: string };
      assistantMessage: { role: string; isLiveAi: boolean };
    }>(mentorReply);
    assert.equal(mentorBody.userMessage.role, 'user');
    assert.equal(mentorBody.assistantMessage.role, 'assistant');
    assert.equal(mentorBody.assistantMessage.isLiveAi, false);

    const messages = await invoke(d1, author, '/api/academy/mentor/messages');
    const messagesBody = await readJson<{ messages: Array<{ role: string }> }>(messages);
    assert.equal(messagesBody.messages.length, 2);
    assert.deepEqual(messagesBody.messages.map((message) => message.role), ['user', 'assistant']);
  } finally {
    db.close();
  }
});

test('Academy video discovery degrades honestly and migration errors identify 0026, 0027, and 0028', async () => {
  const { db, d1 } = createSqliteD1();
  const legacy = createSqliteD1(MIGRATIONS.filter((f) => f < '0026_'));
  const withoutPlans = createSqliteD1(MIGRATIONS.filter((f) => f < '0027_'));
  const withoutIntegrity = createSqliteD1(MIGRATIONS.filter((f) => f < '0028_'));
  try {
    const videos = await invoke(d1, null, '/api/academy/videos?q=database%20indexes');
    assert.equal(videos.status, 200);
    const data = await readJson<{ configured: boolean; videos: unknown[]; searchUrl: string }>(videos);
    assert.equal(data.configured, false);
    assert.deepEqual(data.videos, []);
    assert.match(data.searchUrl, /database%20indexes/);

    const pending = await invoke(legacy.d1, makeUser(), '/api/academy/overview');
    assert.equal(pending.status, 501);
    const pendingBody = await readJson<{ status: string; requiredMigration: string }>(pending);
    assert.equal(pendingBody.status, 'migration_pending');
    assert.equal(pendingBody.requiredMigration, '0026_the_academy.sql');

    const planPending = await invoke(withoutPlans.d1, makeUser(), '/api/academy/plan');
    assert.equal(planPending.status, 501);
    const planPendingBody = await readJson<{ status: string; requiredMigration: string }>(planPending);
    assert.equal(planPendingBody.status, 'migration_pending');
    assert.equal(planPendingBody.requiredMigration, '0027_ai_authored_academy_plans.sql');

    const integrityPending = await invoke(withoutIntegrity.d1, makeUser(), '/api/academy/plan/history');
    assert.equal(integrityPending.status, 501);
    const integrityBody = await readJson<{ status: string; requiredMigration: string }>(integrityPending);
    assert.equal(integrityBody.status, 'migration_pending');
    assert.equal(integrityBody.requiredMigration, '0028_academy_integrity_and_quotas.sql');
  } finally {
    db.close();
    legacy.db.close();
    withoutPlans.db.close();
    withoutIntegrity.db.close();
  }
});


test('AI-authored Academy plans are generated from profile, persisted, safely projected, and server-graded', async () => {
  const { db, d1 } = createSqliteD1();
  const originalFetch = globalThis.fetch;
  try {
    const user = makeUser('academy-ai-plan-user');
    db.prepare(
      'INSERT INTO users (id,username,email,display_name,created_at,updated_at) VALUES (?,?,?,?,?,?)',
    ).run(user.id, user.username, user.email, user.display_name, user.created_at, user.updated_at);
    const profile = await invoke(d1, user, '/api/academy/profile', 'PUT', {
      experienceLevel: 'beginner',
      knownLanguages: [],
      targetLanguages: ['python'],
      goalId: 'python-zero',
      customGoal: 'Build a tested command-line task manager',
      pace: 'steady',
      dailyMinutes: 40,
      explanationStyle: 'step_by_step',
    });
    assert.equal(profile.status, 200);

    const makePlanCp = (key: string) => ({
      title: `Verify ${key}`,
      instructions: `Answer both questions to complete ${key}.`,
      passingThresholdPct: 75,
      maxAttemptsPerWindow: 3,
      retryCooldownMinutes: 10,
      questions: [
        { id: `${key}-q1`, prompt: `Core principle for ${key}?`, options: ['Accurate Python behavior', 'Random side effects', 'Undefined state', 'Ignored inputs'], answerIndex: 0, explanation: `Verified ${key} concept.` },
        { id: `${key}-q2`, prompt: `Best verification practice for ${key}?`, options: ['Guess silently', 'Check with explicit assertions', 'Skip boundary cases', 'Ignore errors'], answerIndex: 1, explanation: `Verified ${key} practice.` },
      ],
    });
    const modelPlan = {
      schemaVersion: 3,
      title: 'Build a Reliable Python Task Manager',
      summary: 'A practical path from Python fundamentals to a tested command-line application.',
      targetOutcome: 'Design, implement, test and package a small maintainable task manager.',
      estimatedWeeks: 4,
      tracks: [{
        name: 'Python Application Engineering',
        paradigm: 'Procedural to modular programming',
        difficulty: 'beginner',
        summary: 'Learn Python by incrementally building a real task manager.',
        ecosystem: 'Python 3 and the standard library',
        lessons: [
          {
            key: 'values-and-output', title: 'Values and Program Output', stage: 'foundation', difficulty: 'beginner',
            estimatedMinutes: 25, prerequisiteKeys: [],
            objectives: ['Represent task names as strings', 'Print readable task summaries'],
            explanation: 'Python programs transform values into useful results. A string is a sequence of characters, and print writes a readable representation to standard output. Start with a small task title and trace how the value moves from assignment to output.',
            codeLanguage: 'python', codeTitle: 'A first task label', code: 'task = "Read a chapter"\\nprint(task)',
            walkthrough: ['Assign a string to task.', 'Pass that value to print.', 'Observe the exact output.'],
            concepts: ['strings', 'output'], videoSearchQuery: 'Python strings and print beginner tutorial',
            exercise: {
              kind: 'mcq',
              question: 'What does print(task) display when task contains the string "Read a chapter"?',
              options: ['The variable name task', 'Read a chapter', 'The number of characters only', 'An empty line'],
              answerIndex: 1,
              explanation: 'print evaluates the variable and displays the string value stored in it.',
              hints: ['Trace the assignment before the print call.'],
            },
            checkpoint: makePlanCp('values-and-output'),
          },
          {
            key: 'collections', title: 'Store Multiple Tasks', stage: 'understanding', difficulty: 'beginner',
            estimatedMinutes: 30, prerequisiteKeys: ['values-and-output'],
            objectives: ['Store multiple tasks in a list', 'Access an item by its zero-based index'],
            explanation: 'A list keeps an ordered sequence of values. Indexing starts at zero, so the first item is at index 0 and the second item is at index 1. Lists are useful when the application must preserve the order in which tasks were added.',
            codeLanguage: 'python', codeTitle: 'A small task list', code: 'tasks = ["Read", "Build", "Review"]\\nprint(tasks[1])',
            walkthrough: ['Create the ordered list.', 'Select index 1.', 'Print the selected value.'],
            concepts: ['lists', 'indexing'], videoSearchQuery: 'Python lists and indexing tutorial',
            exercise: {
              kind: 'mcq',
              question: 'Which value is selected by tasks[1] in ["Read", "Build", "Review"]?',
              options: ['Read', 'Build', 'Review', 'The list length'],
              answerIndex: 1,
              explanation: 'List indexing is zero-based: index 0 is Read and index 1 is Build.',
              hints: ['Count indexes starting at zero.'],
            },
            checkpoint: makePlanCp('collections'),
          },
          {
            key: 'functions', title: 'Extract Reusable Operations', stage: 'guided_practice', difficulty: 'beginner',
            estimatedMinutes: 35, prerequisiteKeys: ['collections'],
            objectives: ['Define a function with def', 'Return a value for another part of the program'],
            explanation: 'Functions give a name to a reusable operation. Parameters provide inputs and return sends a result back to the caller. A function that returns a value is easier to test and compose than one that only prints a message.',
            codeLanguage: 'python', codeTitle: 'A task label helper', code: 'def format_task(name):\\n    return f"[ ] {name}"',
            walkthrough: ['Define format_task.', 'Accept the task name.', 'Return the formatted label.'],
            concepts: ['functions', 'return-values'], videoSearchQuery: 'Python functions parameters return tutorial',
            exercise: {
              kind: 'mcq',
              question: 'What does return do inside a Python function?',
              options: ['Always prints to the terminal', 'Sends a result back to the caller', 'Restarts the Python interpreter', 'Creates a new module'],
              answerIndex: 1,
              explanation: 'return ends the current function call and provides the specified value to the caller.',
              hints: ['Think about the value assigned by result = format_task("Read").'],
            },
            checkpoint: makePlanCp('functions'),
          },
          {
            key: 'testing', title: 'Test the Task Logic', stage: 'assessment', difficulty: 'beginner',
            estimatedMinutes: 40, prerequisiteKeys: ['functions'],
            objectives: ['Check a function against expected values', 'Include at least one boundary case'],
            explanation: 'Tests turn assumptions into executable checks. A useful unit test gives the function a known input and compares its result with the exact expected output. Boundary cases such as empty strings reveal behavior that ordinary examples can miss.',
            codeLanguage: 'python', codeTitle: 'An exact assertion', code: 'assert format_task("Read") == "[ ] Read"',
            walkthrough: ['Call the helper with known input.', 'Compare actual and expected values.', 'Let the assertion fail when they differ.'],
            concepts: ['unit-testing', 'assertions'], videoSearchQuery: 'Python unit testing assert beginner',
            exercise: {
              kind: 'mcq',
              question: 'What happens when a Python assert condition evaluates to False?',
              options: ['The test is silently marked as passed', 'An AssertionError is raised', 'The function returns None automatically', 'The program repeats the assertion forever'],
              answerIndex: 1,
              explanation: 'A failed assert raises AssertionError, making the unexpected behavior visible.',
              hints: ['Recall the exception raised by a failed assertion.'],
            },
            checkpoint: makePlanCp('testing'),
          },
        ],
      }],
    };

    globalThis.fetch = async () => new Response(JSON.stringify({
      candidates: [{ content: { parts: [{ text: JSON.stringify(modelPlan) }] } }],
    }), { status: 200, headers: { 'content-type': 'application/json' } });

    const generated = await invoke(d1, user, '/api/academy/plan/generate', 'POST', {
      focus: 'Build a tested command-line task manager',
    }, {
      ACADEMY_AI_PROVIDER: 'gemini',
      ACADEMY_AI_MODEL: 'gemini-test-model',
      ACADEMY_AI_API_KEY: 'test-only-key',
    });
    assert.equal(generated.status, 201, await generated.clone().text());
    const body = await readJson<{ plan: {
      id: string;
      version: number;
      title: string;
      tracks: Array<{ id: string; lessons: Array<{ id: string; exercise: { mcqOptions?: string[]; mcqAnswerIndex?: number; expectedOutputHint?: string } }> }>;
    } }>(generated);
    assert.equal(body.plan.title, modelPlan.title);
    assert.equal(body.plan.version, 1);
    assert.equal(body.plan.tracks.length, 1);
    assert.equal(body.plan.tracks[0].lessons.length, 4);
    const firstLesson = body.plan.tracks[0].lessons[0];
    assert.equal(firstLesson.exercise.mcqOptions?.length, 4);
    assert.equal(Object.hasOwn(firstLesson.exercise, 'mcqAnswerIndex'), false);
    assert.equal(firstLesson.exercise.expectedOutputHint, 'Use the lesson explanation and your own reasoning; submit to receive feedback.');

    const reloaded = await invoke(d1, user, '/api/academy/plan');
    assert.equal(reloaded.status, 200);
    const reloadedBody = await readJson<{ plan: { id: string; title: string; tracks: Array<{ lessons: Array<{ id: string }> }> } }>(reloaded);
    assert.equal(reloadedBody.plan.id, body.plan.id);
    assert.equal(reloadedBody.plan.tracks[0].lessons[0].id, firstLesson.id);

    const secondLesson = body.plan.tracks[0].lessons[1];
    const blockedProgress = await invoke(d1, user, `/api/academy/lessons/${encodeURIComponent(secondLesson.id)}/progress`, 'POST', {
      status: 'in_progress',
    });
    assert.equal(blockedProgress.status, 409);
    const blockedProgressBody = await readJson<{ code: string; prerequisiteLessonIds: string[] }>(blockedProgress);
    assert.equal(blockedProgressBody.code, 'PREREQUISITES_REQUIRED');
    assert.deepEqual(blockedProgressBody.prerequisiteLessonIds, [firstLesson.id]);

    const blockedSubmission = await invoke(d1, user, '/api/academy/submissions', 'POST', {
      lessonId: secondLesson.id,
      codeOrAnswer: 'The learner must complete the first lesson before this assessment.',
      mcqSelectedIndex: 1,
      hintsUsed: 0,
    });
    assert.equal(blockedSubmission.status, 409);
    assert.equal((await readJson<{ code: string }>(blockedSubmission)).code, 'PREREQUISITES_REQUIRED');

    const submission = await invoke(d1, user, '/api/academy/submissions', 'POST', {
      lessonId: firstLesson.id,
      submissionKind: 'checkpoint',
      codeOrAnswer: '',
      checkpointAnswers: [
        { questionId: 'values-and-output-q1', selectedIndex: 0 },
        { questionId: 'values-and-output-q2', selectedIndex: 1 },
      ],
      hintsUsed: 0,
    });
    assert.equal(submission.status, 201, await submission.clone().text());
    const submissionBody = await readJson<{ submission: { passed: boolean; score: number; feedback: string }; progress: { status: string } }>(submission);
    assert.equal(submissionBody.submission.passed, true);
    assert.equal(submissionBody.submission.score, 100);
    assert.match(submissionBody.submission.feedback, /checkpoint passed/i);
    assert.equal(submissionBody.progress.status, 'completed');

    const unlockedProgress = await invoke(d1, user, `/api/academy/lessons/${encodeURIComponent(secondLesson.id)}/progress`, 'POST', {
      status: 'in_progress',
    });
    assert.equal(unlockedProgress.status, 200);

    const overview = await invoke(d1, user, '/api/academy/overview');
    const overviewBody = await readJson<{ recommendations: { nextLessonId: string | null; totalPlanLessons: number; completedLessons: number } }>(overview);
    assert.equal(overviewBody.recommendations.totalPlanLessons, 4);
    assert.equal(overviewBody.recommendations.completedLessons, 1);
    assert.ok(overviewBody.recommendations.nextLessonId);

    const regenerated = await invoke(d1, user, '/api/academy/plan/generate', 'POST', {
      focus: 'Add a small REST API to the existing task manager',
    }, {
      ACADEMY_AI_PROVIDER: 'gemini',
      ACADEMY_AI_MODEL: 'gemini-test-model',
      ACADEMY_AI_API_KEY: 'test-only-key',
    });
    assert.equal(regenerated.status, 201, await regenerated.clone().text());
    const regeneratedBody = await readJson<{ plan: { id: string; version: number } }>(regenerated);
    assert.equal(regeneratedBody.plan.version, 2);
    assert.notEqual(regeneratedBody.plan.id, body.plan.id);
    const planRows = await d1.prepare(
      'SELECT version, status FROM academy_generated_plans WHERE user_id = ? ORDER BY version',
    ).bind(user.id).all<{ version: number; status: string }>();
    assert.deepEqual(planRows.results.map((row) => ({
      version: Number(row.version),
      status: String(row.status),
    })), [
      { version: 1, status: 'archived' },
      { version: 2, status: 'active' },
    ]);
  } finally {
    globalThis.fetch = originalFetch;
    db.close();
  }
});


test('Academy never uses Gemini-only credentials with a different configured provider', async () => {
  const { db, d1 } = createSqliteD1();
  const user = makeUser('academy-provider-isolation-user');
  const originalFetch = globalThis.fetch;
  try {
    const profileResponse = await invoke(d1, user, '/api/academy/profile', 'PUT', {
      experienceLevel: 'beginner',
      knownLanguages: [],
      targetLanguages: ['python'],
      goalId: 'python-zero',
      customGoal: 'Build a small CLI',
      pace: 'steady',
      dailyMinutes: 30,
      explanationStyle: 'step_by_step',
    });
    assert.equal(profileResponse.status, 200);

    let providerCalled = false;
    globalThis.fetch = (async () => {
      providerCalled = true;
      throw new Error('Gemini-only credentials must not be sent to OpenAI.');
    }) as typeof fetch;

    const response = await invoke(d1, user, '/api/academy/plan/generate', 'POST', {
      focus: 'Create a small tested command-line tool',
    }, {
      AI_PROVIDER: 'openai',
      AI_MODEL: 'gpt-4o-mini-explicit',
      GEMINI_API_KEY: 'gemini-only-secret',
    });
    assert.equal(response.status, 503);
    const body = await readJson<{ code: string }>(response);
    assert.equal(body.code, 'ai_not_configured');
    assert.equal(providerCalled, false);
  } finally {
    globalThis.fetch = originalFetch;
    db.close();
  }
});

test('Academy AI plan generation enforces atomic hourly quota reservations with stale TTL recovery', async () => {
  const { db, d1 } = createSqliteD1();
  const user = makeUser('academy-quota-user');
  const originalFetch = globalThis.fetch;
  try {
    db.prepare(
      'INSERT INTO users (id,username,email,display_name,created_at,updated_at) VALUES (?,?,?,?,?,?)',
    ).run(user.id, user.username, user.email, user.display_name, user.created_at, user.updated_at);
    const profileResponse = await invoke(d1, user, '/api/academy/profile', 'PUT', {
      experienceLevel: 'beginner',
      knownLanguages: [],
      targetLanguages: ['python'],
      goalId: 'python-zero',
      customGoal: 'Build a tested application',
      pace: 'steady',
      dailyMinutes: 30,
      explanationStyle: 'step_by_step',
    });
    assert.equal(profileResponse.status, 200);

    const now = new Date().toISOString();
    const futureExpiry = new Date(Date.now() + 120_000).toISOString();
    const insertRes = db.prepare(
      "INSERT INTO academy_ai_usage_reservations (id,user_id,operation,provider,model,status,estimated_tokens,actual_tokens,expires_at,created_at,finalized_at) " +
      "VALUES (?, ?, 'plan_generation', 'gemini', 'gemini-test-model', 'succeeded', 4000, 3500, ?, ?, ?)",
    );
    for (let index = 0; index < 5; index++) {
      insertRes.run('academy-plan-usage-' + index, user.id, futureExpiry, now, now);
    }

    let providerCalled = false;
    globalThis.fetch = (async () => {
      providerCalled = true;
      throw new Error('Provider must not run once the Academy quota is exhausted.');
    }) as typeof fetch;

    const response = await invoke(d1, user, '/api/academy/plan/generate', 'POST', {
      focus: 'Create a small tested command-line tool',
    }, {
      ACADEMY_AI_PROVIDER: 'gemini',
      ACADEMY_AI_MODEL: 'gemini-test-model',
      ACADEMY_AI_API_KEY: 'quota-test-key',
    });
    assert.equal(response.status, 429);
    const body = await readJson<{ code: string; retryAfterSeconds: number }>(response);
    assert.equal(body.code, 'AI_CAPABILITY_RATE_LIMITED');
    assert.ok(body.retryAfterSeconds > 0);
    assert.equal(providerCalled, false);

    // Replace one succeeded row with an expired 'reserved' row — recovery frees a slot and marks it 'expired'.
    db.prepare(
      "UPDATE academy_ai_usage_reservations SET status = 'reserved', expires_at = ? WHERE id = 'academy-plan-usage-0'",
    ).run(new Date(Date.now() - 60_000).toISOString());

    globalThis.fetch = (async () => new Response('upstream boom', { status: 502 })) as typeof fetch;
    const retried = await invoke(d1, user, '/api/academy/plan/generate', 'POST', {
      focus: 'Create a small tested command-line tool',
    }, {
      ACADEMY_AI_PROVIDER: 'gemini',
      ACADEMY_AI_MODEL: 'gemini-test-model',
      ACADEMY_AI_API_KEY: 'quota-test-key',
    });
    assert.equal(retried.status, 502);

    const expiredRow = db.prepare(
      "SELECT status FROM academy_ai_usage_reservations WHERE id = 'academy-plan-usage-0'",
    ).get() as { status: string };
    assert.equal(expiredRow.status, 'expired');

    const succeededCount = db.prepare(
      "SELECT COUNT(*) AS count FROM academy_ai_usage_reservations WHERE user_id = ? AND status = 'succeeded'",
    ).get(user.id) as { count: number };
    assert.equal(Number(succeededCount.count), 4);

    const failedCount = db.prepare(
      "SELECT COUNT(*) AS count FROM academy_ai_usage_reservations WHERE user_id = ? AND status = 'failed'",
    ).get(user.id) as { count: number };
    assert.equal(Number(failedCount.count), 1);
  } finally {
    globalThis.fetch = originalFetch;
    db.close();
  }
});

test('Academy Phase 2 enforces strict plan JSON, secret-free endpoints, study session caps, advisory coding reviews, and version history', async () => {
  const { db, d1 } = createSqliteD1();
  const user = makeUser('academy-phase2-user');
  const originalFetch = globalThis.fetch;
  try {
    db.prepare(
      'INSERT INTO users (id,username,email,display_name,created_at,updated_at) VALUES (?,?,?,?,?,?)',
    ).run(user.id, user.username, user.email, user.display_name, user.created_at, user.updated_at);
    await invoke(d1, user, '/api/academy/profile', 'PUT', {
      experienceLevel: 'beginner',
      knownLanguages: [],
      targetLanguages: ['javascript'],
      goalId: 'python-zero',
      customGoal: 'Build a clean CLI scheduler',
      pace: 'steady',
      dailyMinutes: 40,
      explanationStyle: 'step_by_step',
    });

    // 1. Unconfigured health returns 503 and missing explicit model returns 503 with diagnosticCode MISSING_MODEL
    const health = await invoke(d1, null, '/api/academy/health');
    assert.equal(health.status, 503);
    const configuredHealth = await invoke(d1, null, '/api/academy/health', 'GET', undefined, {
      ACADEMY_AI_PROVIDER: 'gemini',
      ACADEMY_AI_MODEL: 'gemini-test-model',
      ACADEMY_AI_API_KEY: 'key-for-health',
    });
    assert.equal(configuredHealth.status, 200);
    const missingModel = await invoke(d1, user, '/api/academy/plan/generate', 'POST', {
      focus: 'Build a clean CLI scheduler',
    }, {
      ACADEMY_AI_PROVIDER: 'gemini',
      ACADEMY_AI_API_KEY: 'key-without-model',
    });
    assert.equal(missingModel.status, 503);
    assert.equal((await readJson<{ diagnosticCode: string }>(missingModel)).diagnosticCode, 'MISSING_MODEL');

    // 2. Surrounding prose in model JSON is rejected (no indexOf('{') slicing)
    globalThis.fetch = async () => new Response(JSON.stringify({
      candidates: [{ content: { parts: [{ text: 'Sure! Here is your plan: {"title":"x"} Hope it helps!' }] } }],
    }), { status: 200, headers: { 'content-type': 'application/json' } });
    const proseRejected = await invoke(d1, user, '/api/academy/plan/generate', 'POST', {
      focus: 'Build a clean CLI scheduler',
    }, {
      ACADEMY_AI_PROVIDER: 'gemini',
      ACADEMY_AI_MODEL: 'gemini-test-model',
      ACADEMY_AI_API_KEY: 'test-key',
    });
    assert.equal(proseRejected.status, 502);

    // 3. Valid schema v3 plan with mixed MCQ + coding lessons and checkpoints
    const makeCp = (key: string) => ({
      title: `Checkpoint: ${key}`,
      instructions: `Answer both questions to complete ${key}.`,
      passingThresholdPct: 75,
      maxAttemptsPerWindow: 3,
      retryCooldownMinutes: 10,
      questions: [
        {
          id: `${key}-q1`,
          prompt: `Core rule for ${key}?`,
          options: ['Deterministic behavior', 'Mutate globals', 'Skip validation', 'Trust browser'],
          answerIndex: 0,
          explanation: `UNIQUE_SECRET_CP_EXP_${key}_1`,
        },
        {
          id: `${key}-q2`,
          prompt: `Verification rule for ${key}?`,
          options: ['Trust browser', 'Verify server-side', 'Skip checks', 'Ignore errors'],
          answerIndex: 1,
          explanation: `UNIQUE_SECRET_CP_EXP_${key}_2`,
        },
      ],
    });
    const planPayload = {
      schemaVersion: 3,
      title: 'JavaScript Scheduler Engineering',
      summary: 'A focused path through JavaScript fundamentals and clean task scheduling logic.',
      targetOutcome: 'Build a predictable scheduling library with clear tests.',
      estimatedWeeks: 3,
      tracks: [{
        name: 'JavaScript Scheduling',
        paradigm: 'Functional and modular JavaScript',
        difficulty: 'beginner',
        summary: 'Learn JavaScript by building a deterministic scheduler.',
        ecosystem: 'Node.js and ES modules',
        lessons: [
          {
            key: 'pure-helpers', title: 'Pure Helper Functions', stage: 'foundation', difficulty: 'beginner',
            estimatedMinutes: 25, prerequisiteKeys: [],
            objectives: ['Write deterministic pure helpers', 'Avoid mutating shared state'],
            explanation: 'Pure functions depend only on their input arguments and return consistent results without mutating external state. That property makes scheduling logic easier to test and debug.',
            codeLanguage: 'javascript', codeTitle: 'Pure formatter', code: 'export const label = (name) => name.trim();',
            walkthrough: ['Trim whitespace from the input name.', 'Return the trimmed result without side effects.'],
            concepts: ['pure-functions'], videoSearchQuery: 'javascript pure functions tutorial',
            exercise: {
              kind: 'mcq',
              question: 'Which statement accurately describes a pure function?',
              options: ['It mutates global state', 'It depends only on inputs', 'It reads system clock', 'It throws on valid input'],
              answerIndex: 1,
              explanation: 'UNIQUE_SECRET_EXPLANATION_TOKEN_101',
              hints: ['Consider how inputs relate to outputs.'],
            },
            checkpoint: makeCp('pure-helpers'),
          },
          {
            key: 'queue-logic', title: 'Implement Task Queue', stage: 'guided_practice', difficulty: 'beginner',
            estimatedMinutes: 35, prerequisiteKeys: ['pure-helpers'],
            objectives: ['Implement enqueue and dequeue logic', 'Preserve FIFO ordering'],
            explanation: 'A FIFO queue returns the earliest added element first. Modeling queue behavior cleanly prevents subtle ordering bugs when scheduling jobs.',
            codeLanguage: 'javascript', codeTitle: 'Simple queue', code: 'const next = queue.shift();',
            walkthrough: ['Push new tasks onto the tail.', 'Shift the oldest task from the head.'],
            concepts: ['queues'], videoSearchQuery: 'javascript queue data structure',
            exercise: {
              kind: 'coding',
              prompt: 'Implement solve(items) returning the oldest item in FIFO order.',
              language: 'javascript',
              starterCode: 'function solve(items) { return items[0]; }',
              tests: [{ name: 'FIFO head', expression: 'solve(["a","b"])', expected: '"a"', visibility: 'public' }],
              expectedBehavior: 'Returns the earliest item added.',
              solution: 'UNIQUE_SECRET_OUTPUT_HINT_202',
              hints: ['Think of a line at a ticket counter.'],
              rubric: ['Maintains FIFO ordering'],
            },
            checkpoint: makeCp('queue-logic'),
          },
          {
            key: 'retry-policy', title: 'Retry Policies', stage: 'understanding', difficulty: 'beginner',
            estimatedMinutes: 30, prerequisiteKeys: ['queue-logic'],
            objectives: ['Bound retry attempts', 'Apply exponential backoff caps'],
            explanation: 'Retries should be capped and spaced out with backoff so temporary failures recover without overwhelming downstream services.',
            codeLanguage: 'javascript', codeTitle: 'Backoff math', code: 'const delay = base * 2 ** attempt;',
            walkthrough: ['Multiply base delay by exponential factor.', 'Cap at a safe maximum delay.'],
            concepts: ['retries'], videoSearchQuery: 'exponential backoff retry policy',
            exercise: {
              kind: 'mcq',
              question: 'Why should exponential backoff include a maximum cap?',
              options: ['To delete logs automatically', 'To avoid excessively long waits', 'To disable error handling', 'To double CPU usage'],
              answerIndex: 1,
              explanation: 'A cap prevents wait durations from growing without bound.',
              hints: ['Think about what happens after many consecutive failures.'],
            },
            checkpoint: makeCp('retry-policy'),
          },
          {
            key: 'queue-tests', title: 'Verify Queue Behavior', stage: 'assessment', difficulty: 'beginner',
            estimatedMinutes: 35, prerequisiteKeys: ['retry-policy'],
            objectives: ['Verify edge cases', 'Protect empty queues from crashes'],
            explanation: 'Testing empty queues and single-item queues ensures your scheduler handles boundary states safely without crashing.',
            codeLanguage: 'javascript', codeTitle: 'Edge assertion', code: 'assert.equal(dequeue([]), undefined);',
            walkthrough: ['Call dequeue with an empty array.', 'Verify undefined is returned safely.'],
            concepts: ['testing'], videoSearchQuery: 'javascript unit testing boundary cases',
            exercise: {
              kind: 'mcq',
              question: 'Which boundary case should every queue test cover?',
              options: ['Only a 5-item queue', 'An empty queue', 'Unrelated CSS rules', 'Server DNS records'],
              answerIndex: 1,
              explanation: 'Empty queues catch null/undefined handling bugs.',
              hints: ['Consider the smallest possible queue size.'],
            },
            checkpoint: makeCp('queue-tests'),
          },
        ],
      }],
    };
    globalThis.fetch = async () => new Response(JSON.stringify({
      candidates: [{ content: { parts: [{ text: JSON.stringify(planPayload) }] } }],
    }), { status: 200, headers: { 'content-type': 'application/json' } });

    const created = await invoke(d1, user, '/api/academy/plan/generate', 'POST', {
      focus: 'Build a clean CLI scheduler',
    }, {
      ACADEMY_AI_PROVIDER: 'gemini',
      ACADEMY_AI_MODEL: 'gemini-test-model',
      ACADEMY_AI_API_KEY: 'test-key',
    });
    assert.equal(created.status, 201, await created.clone().text());
    const createdText = await created.clone().text();
    assert.doesNotMatch(createdText, /UNIQUE_SECRET_EXPLANATION_TOKEN_101|UNIQUE_SECRET_OUTPUT_HINT_202|mcqAnswerIndex/);
    const createdBody = await readJson<{ plan: { tracks: Array<{ lessons: Array<{ id: string }> }> } }>(created);
    const l1 = createdBody.plan.tracks[0].lessons[0].id;
    const l2 = createdBody.plan.tracks[0].lessons[1].id;

    // Secret-free check on lesson detail, overview, and history
    const l1Detail = await invoke(d1, user, `/api/academy/lessons/${encodeURIComponent(l1)}`);
    assert.equal(l1Detail.status, 200);
    assert.doesNotMatch(await l1Detail.text(), /UNIQUE_SECRET_EXPLANATION_TOKEN_101|UNIQUE_SECRET_OUTPUT_HINT_202|mcqAnswerIndex/);

    // Prerequisite check on locked lesson detail and session start
    const l2LockedDetail = await invoke(d1, user, `/api/academy/lessons/${encodeURIComponent(l2)}`);
    assert.equal(l2LockedDetail.status, 409);
    const l2LockedSession = await invoke(d1, user, `/api/academy/lessons/${encodeURIComponent(l2)}/session/start`, 'POST', {});
    assert.equal(l2LockedSession.status, 409);

    // Client cannot spoof timeSpentSeconds or videoCompleted on /progress
    const spoofedProgress = await invoke(d1, user, `/api/academy/lessons/${encodeURIComponent(l1)}/progress`, 'POST', {
      status: 'in_progress',
      timeSpentSeconds: 3600,
      videoCompleted: true,
    });
    assert.equal(spoofedProgress.status, 200);
    const spoofedBody = await readJson<{
      ignoredClientTime: boolean;
      ignoredClientVideoFlag: boolean;
      progress: { timeSpentSeconds: number; videoCompleted: boolean };
    }>(spoofedProgress);
    assert.equal(spoofedBody.ignoredClientTime, true);
    assert.equal(spoofedBody.ignoredClientVideoFlag, true);
    assert.equal(spoofedBody.progress.timeSpentSeconds, 0);
    assert.equal(spoofedBody.progress.videoCompleted, false);

    // Validated study session with heartbeat cap + authoritative video metadata + idempotency key
    db.prepare(
      'INSERT INTO academy_video_metadata (video_id, source, duration_seconds, title, fetched_at) VALUES (?, ?, ?, ?, ?)',
    ).run('validVid123', 'youtube_api', 100, 'Trusted lesson video', new Date().toISOString());
    const sessionStart = await invoke(d1, user, `/api/academy/lessons/${encodeURIComponent(l1)}/session/start`, 'POST', {
      videoId: 'validVid123',
    });
    assert.equal(sessionStart.status, 201);
    const { sessionId } = await readJson<{ sessionId: string }>(sessionStart);
    db.prepare('UPDATE academy_lesson_sessions SET last_heartbeat_at = ? WHERE id = ?')
      .run(new Date(Date.now() - 200_000).toISOString(), sessionId);
    const hb1 = await invoke(d1, user, `/api/academy/lessons/${encodeURIComponent(l1)}/session/heartbeat`, 'POST', {
      sessionId,
      active: true,
      videoId: 'validVid123',
      videoWatchedSeconds: 90,
      videoDurationSeconds: 10, // fabricated shorter duration MUST be ignored
      idempotencyKey: 'idem-hb-1',
    });
    assert.equal(hb1.status, 200);
    const hb1Body = await readJson<{
      deltaSeconds: number;
      videoDurationVerified: boolean;
      ignoredClientVideoDuration: boolean;
      progress: { timeSpentSeconds: number; videoCompleted: boolean };
    }>(hb1);
    assert.equal(hb1Body.deltaSeconds, 90);
    assert.equal(hb1Body.videoDurationVerified, true);
    assert.equal(hb1Body.ignoredClientVideoDuration, true);
    assert.equal(hb1Body.progress.timeSpentSeconds, 90);
    assert.equal(hb1Body.progress.videoCompleted, true);

    const hbDup = await invoke(d1, user, `/api/academy/lessons/${encodeURIComponent(l1)}/session/heartbeat`, 'POST', {
      sessionId,
      active: true,
      idempotencyKey: 'idem-hb-1',
    });
    assert.equal(hbDup.status, 200);
    assert.equal((await readJson<{ deduplicated: boolean }>(hbDup)).deduplicated, true);

    // Out-of-range MCQ option rejected with 400 (only on legacy MCQ without separate checkpoint);
    // on v3 lessons with a checkpoint, main MCQ exercise is advisory practice and checkpoint is authoritative.
    const practiceMcq = await invoke(d1, user, '/api/academy/submissions', 'POST', {
      lessonId: l1,
      codeOrAnswer: 'It depends only on inputs',
      mcqSelectedIndex: 1,
      hintsUsed: 0,
    });
    assert.equal(practiceMcq.status, 201);
    const practiceMcqBody = await readJson<{ verificationStatus: string; progress: { status: string } }>(practiceMcq);
    assert.equal(practiceMcqBody.verificationStatus, 'advisory_feedback');
    assert.equal(practiceMcqBody.progress.status, 'in_progress');

    // Complete l1 with verified checkpoint
    const passCp1 = await invoke(d1, user, '/api/academy/submissions', 'POST', {
      lessonId: l1,
      submissionKind: 'checkpoint',
      codeOrAnswer: '',
      checkpointAnswers: [
        { questionId: 'pure-helpers-q1', selectedIndex: 0 },
        { questionId: 'pure-helpers-q2', selectedIndex: 1 },
      ],
      hintsUsed: 0,
    });
    assert.equal(passCp1.status, 201);
    const passCp1Body = await readJson<{ verificationStatus: string; submission: { passed: boolean }; progress: { status: string } }>(passCp1);
    assert.equal(passCp1Body.verificationStatus, 'verified_completion');
    assert.equal(passCp1Body.progress.status, 'completed');

    // Coding lesson submission returns advisory_feedback and does NOT mark lesson complete even with client-claimed passing tests
    const codingSub = await invoke(d1, user, '/api/academy/submissions', 'POST', {
      lessonId: l2,
      codeOrAnswer: 'function solve(items) { return items.shift(); }',
      workerTestResults: [{ name: 'spoofed', passed: true }],
      hintsUsed: 0,
    });
    assert.equal(codingSub.status, 201, await codingSub.clone().text());
    const codingBody = await readJson<{
      verificationStatus: string;
      submission: { passed: boolean };
      progress: { status: string };
    }>(codingSub);
    assert.equal(codingBody.verificationStatus, 'advisory_feedback');
    assert.equal(codingBody.submission.passed, false);
    assert.equal(codingBody.progress.status, 'in_progress');

    // Concurrent plan generation allocates distinct versions without collisions
    const [genA, genB] = await Promise.all([
      invoke(d1, user, '/api/academy/plan/generate', 'POST', { focus: 'Version A' }, {
        ACADEMY_AI_PROVIDER: 'gemini',
        ACADEMY_AI_MODEL: 'gemini-test-model',
        ACADEMY_AI_API_KEY: 'test-key',
      }),
      invoke(d1, user, '/api/academy/plan/generate', 'POST', { focus: 'Version B' }, {
        ACADEMY_AI_PROVIDER: 'gemini',
        ACADEMY_AI_MODEL: 'gemini-test-model',
        ACADEMY_AI_API_KEY: 'test-key',
      }),
    ]);
    assert.equal(genA.status, 201);
    assert.equal(genB.status, 201);

    // History returns all versions cleanly without answer keys
    const history = await invoke(d1, user, '/api/academy/plan/history');
    assert.equal(history.status, 200);
    const historyText = await history.clone().text();
    assert.doesNotMatch(historyText, /UNIQUE_SECRET_EXPLANATION_TOKEN_101|UNIQUE_SECRET_OUTPUT_HINT_202|mcqAnswerIndex/);
    const historyBody = await readJson<{ plans: Array<{ version: number; status: string }> }>(history);
    assert.equal(historyBody.plans.length, 3);
    assert.equal(historyBody.plans.filter((p) => p.status === 'active').length, 1);
    assert.equal(historyBody.plans.filter((p) => p.status === 'archived').length, 2);
  } finally {
    globalThis.fetch = originalFetch;
    db.close();
  }
});

test('Academy Worker stores schema v2 discriminated exercises, blocks MCQ bypass on non-MCQ lessons, and preserves v1 progress on regeneration', async () => {
  const { db, d1 } = createSqliteD1();
  const user = makeUser('academy-v2-worker-user');
  const originalFetch = globalThis.fetch;
  try {
    db.prepare(
      'INSERT INTO users (id,username,email,display_name,created_at,updated_at) VALUES (?,?,?,?,?,?)',
    ).run(user.id, user.username, user.email, user.display_name, user.created_at, user.updated_at);
    await invoke(d1, user, '/api/academy/profile', 'PUT', {
      experienceLevel: 'intermediate',
      knownLanguages: ['python'],
      targetLanguages: ['typescript'],
      goalId: 'complete-web-app',
      customGoal: 'Master resilient backend architecture',
      pace: 'steady',
      dailyMinutes: 45,
      explanationStyle: 'concise_technical',
    });

    const makeV3Cp = (key: string) => ({
      title: `Verify ${key}`,
      instructions: `Pass both questions to complete ${key}.`,
      passingThresholdPct: 75,
      maxAttemptsPerWindow: 3,
      retryCooldownMinutes: 10,
      questions: [
        {
          id: `${key}-q1`,
          prompt: `Primary principle of ${key}?`,
          options: ['Server-verified contract', 'Unbounded mutation', 'Silent failures', 'Client spoofing'],
          answerIndex: 0,
          explanation: `V3_WORKER_CP_SECRET_${key}_1`,
        },
        {
          id: `${key}-q2`,
          prompt: `Failure strategy for ${key}?`,
          options: ['Ignore errors', 'Handle explicitly', 'Hide exceptions', 'Disable retries'],
          answerIndex: 1,
          explanation: `V3_WORKER_CP_SECRET_${key}_2`,
        },
      ],
    });

    const v2Plan = {
      schemaVersion: 3,
      title: 'Resilient APIs Curriculum',
      summary: 'Covers MCQ, coding, conceptual, architecture design, and mini-project exercises.',
      targetOutcome: 'Build and reason about resilient APIs with tests.',
      estimatedWeeks: 4,
      tracks: [{
        name: 'Resilient Backend',
        paradigm: 'Modular TypeScript services',
        difficulty: 'intermediate',
        summary: 'Practical exercises across all five assessment types.',
        ecosystem: 'Node.js and Workers',
        lessons: [
          {
            key: 'http-mcq', title: 'HTTP Retry Safety', stage: 'foundation', difficulty: 'beginner',
            estimatedMinutes: 20, prerequisiteKeys: [],
            objectives: ['Distinguish safe and unsafe methods', 'Apply idempotency'],
            explanation: 'Safe HTTP methods like GET do not mutate server state, so clients can retry them freely. State-changing methods like POST require explicit idempotency keys to avoid duplicate side effects.',
            codeLanguage: 'typescript', codeTitle: 'Idempotency header', code: 'req.headers.get("Idempotency-Key")',
            walkthrough: ['Read the client key.', 'Deduplicate repeated requests.'],
            concepts: ['http-safety'], videoSearchQuery: 'http idempotency basics',
            exercise: {
              kind: 'mcq',
              question: 'Which HTTP method is defined as safe and idempotent for reads?',
              options: ['GET', 'POST', 'CONNECT', 'TRACE-MUTATE'],
              answerIndex: 0,
              explanation: 'V2_WORKER_SECRET_MCQ_EXP',
              hints: ['It only retrieves data without modifying resources.'],
            },
            checkpoint: makeV3Cp('http-mcq'),
          },
          {
            key: 'backoff-code', title: 'Bounded Backoff', stage: 'guided_practice', difficulty: 'intermediate',
            estimatedMinutes: 35, prerequisiteKeys: ['http-mcq'],
            objectives: ['Compute exponential delay', 'Cap maximum backoff'],
            explanation: 'Exponential backoff multiplies wait times after each failed attempt so recovering dependencies avoid synchronized retry storms.',
            codeLanguage: 'javascript', codeTitle: 'Backoff formula', code: 'Math.min(cap, base * 2 ** n)',
            walkthrough: ['Raise 2 to the attempt number.', 'Clamp at cap.'],
            concepts: ['backoff'], videoSearchQuery: 'exponential backoff code',
            exercise: {
              kind: 'coding',
              prompt: 'Implement solve(attempt, base, cap) returning capped exponential backoff.',
              language: 'javascript',
              starterCode: 'function solve(attempt, base, cap) { return 0; }',
              tests: [
                { name: 'Public zero', expression: 'solve(0, 100, 1000)', expected: '100', visibility: 'public' },
                { name: 'Private cap', expression: 'solve(8, 100, 400)', expected: 'V2_WORKER_PRIVATE_TEST_400', visibility: 'private' },
              ],
              expectedBehavior: 'Returns capped exponential backoff delay in ms.',
              solution: 'V2_WORKER_CODING_SOLUTION_SECRET',
              hints: ['Clamp your output with Math.min.'],
              rubric: ['Computes exponential delay', 'Respects max cap'],
            },
            checkpoint: makeV3Cp('backoff-code'),
          },
          {
            key: 'consistency-concept', title: 'Consistency Trade-offs', stage: 'understanding', difficulty: 'intermediate',
            estimatedMinutes: 30, prerequisiteKeys: ['backoff-code'],
            objectives: ['Compare strong and eventual consistency', 'Name real risks'],
            explanation: 'Strong consistency avoids stale reads at the cost of coordination latency, while eventual consistency favors availability and low latency when brief lag is tolerable.',
            codeLanguage: 'typescript', codeTitle: 'Read preference', code: 'const readMode = "strong";',
            walkthrough: ['Identify strict invariants.', 'Pick consistency level per operation.'],
            concepts: ['consistency'], videoSearchQuery: 'consistency models distributed systems',
            exercise: {
              kind: 'conceptual',
              question: 'Explain why inventory reservation needs strong consistency while view counts can be eventual.',
              expectedReasoning: 'V2_WORKER_EXPECTED_REASONING_SECRET',
              modelAnswer: 'V2_WORKER_MODEL_ANSWER_SECRET_TEXT',
              rubric: ['Distinguishes double-selling from approximate counters'],
              hints: ['Compare the user harm of a stale count vs overselling stock.'],
            },
            checkpoint: makeV3Cp('consistency-concept'),
          },
          {
            key: 'queue-design', title: 'Job Queue Architecture', stage: 'independent_practice', difficulty: 'advanced',
            estimatedMinutes: 45, prerequisiteKeys: ['consistency-concept'],
            objectives: ['Handle worker crashes', 'Bound retries with DLQ'],
            explanation: 'Reliable job queues persist tasks, track lease timeouts, and route poison messages to a dead-letter queue so transient failures never stall healthy jobs.',
            codeLanguage: 'typescript', codeTitle: 'Queue states', code: 'type State = "queued" | "leased" | "dead";',
            walkthrough: ['Lease jobs atomically.', 'Requeue expired leases safely.'],
            concepts: ['queues'], videoSearchQuery: 'job queue architecture design',
            exercise: {
              kind: 'architecture_design',
              prompt: 'Design a single-region durable job queue with lease recovery.',
              requirements: ['At-least-once delivery', 'Dead-letter queue after max retries'],
              constraints: ['SQLite/D1 backing store', 'Bounded polling latency'],
              expectedDesignElements: ['V2_WORKER_DESIGN_ELEMENT_SECRET'],
              solutionReference: 'V2_WORKER_ARCH_SOLUTION_REF_SECRET',
              rubric: ['Explains lease timeout recovery', 'Addresses idempotency'],
              hints: ['Consider a worker crashing immediately after dequeuing a job.'],
            },
            checkpoint: makeV3Cp('queue-design'),
          },
          {
            key: 'retry-capstone', title: 'Retry Scheduler Project', stage: 'applied_project', difficulty: 'advanced',
            estimatedMinutes: 60, prerequisiteKeys: ['queue-design'],
            objectives: ['Deliver tested module', 'Document failure modes'],
            explanation: 'Combining bounded backoff, state transitions, and unit tests into one small library proves each resilience concept works cohesively under failure.',
            codeLanguage: 'typescript', codeTitle: 'Scheduler interface', code: 'export type Job = { id: string; attempts: number };',
            walkthrough: ['Write pure state transitions.', 'Cover retry exhaustion in unit tests.'],
            concepts: ['capstone'], videoSearchQuery: 'retry scheduler typescript project',
            exercise: {
              kind: 'mini_project',
              prompt: 'Build and test a retry scheduler library with bounded backoff and DLQ handling.',
              deliverables: ['Pure scheduler module', 'Focused test suite'],
              milestones: ['Model state machine', 'Add capped backoff', 'Test dead-letter transition'],
              acceptanceCriteria: ['Max retries transitions to dead-letter', 'Backoff never exceeds cap'],
              referenceSolution: 'V2_WORKER_PROJECT_REF_SOLUTION_SECRET',
              rubric: ['Clean module separation', 'Clear edge-case test coverage'],
              hints: ['Test the boundary attempt right before and after max retries.'],
            },
            checkpoint: makeV3Cp('retry-capstone'),
          },
        ],
      }],
    };

    const env = {
      ACADEMY_AI_PROVIDER: 'gemini',
      ACADEMY_AI_MODEL: 'gemini-test-model',
      ACADEMY_AI_API_KEY: 'test-key',
    };

    globalThis.fetch = async () => new Response(JSON.stringify({
      candidates: [{ content: { parts: [{ text: JSON.stringify(v2Plan) }] } }],
    }), { status: 200, headers: { 'content-type': 'application/json' } });

    const created = await invoke(d1, user, '/api/academy/plan/generate', 'POST', {
      focus: 'Master resilient backend architecture',
    }, env);
    assert.equal(created.status, 201, await created.clone().text());
    const createdText = await created.clone().text();
    for (const secret of [
      'mcqAnswerIndex',
      'answerIndex',
      'V2_WORKER_SECRET_MCQ_EXP',
      'V2_WORKER_PRIVATE_TEST_400',
      'V2_WORKER_CODING_SOLUTION_SECRET',
      'V2_WORKER_EXPECTED_REASONING_SECRET',
      'V2_WORKER_MODEL_ANSWER_SECRET_TEXT',
      'V2_WORKER_DESIGN_ELEMENT_SECRET',
      'V2_WORKER_ARCH_SOLUTION_REF_SECRET',
      'V2_WORKER_PROJECT_REF_SOLUTION_SECRET',
      'V3_WORKER_CP_SECRET_http-mcq_1',
      'V3_WORKER_CP_SECRET_backoff-code_2',
    ]) {
      assert.equal(createdText.includes(secret), false, `API leaked ${secret}`);
    }

    const body = await readJson<{
      plan: {
        schemaVersion: number;
        tracks: Array<{ lessons: Array<{ id: string; completionCapability?: string; exercise: { kind: string; publicTestCount?: number; privateTestCount?: number; testCases: unknown[] } }> }>;
      };
    }>(created);
    assert.equal(body.plan.schemaVersion, 3);
    const lessons = body.plan.tracks[0].lessons;
    assert.deepEqual(lessons.map((l) => l.exercise.kind), ['mcq', 'coding', 'conceptual', 'architecture_design', 'mini_project']);
    assert.ok(lessons.every((l) => l.completionCapability === 'checkpoint'));
    assert.equal(lessons[1].exercise.publicTestCount, 1);
    assert.equal(lessons[1].exercise.privateTestCount, 1);
    assert.equal(lessons[1].exercise.testCases.length, 1);

    // Complete lesson 0 via checkpoint -> verified_completion & unlocks coding lesson 1
    const cp0Res = await invoke(d1, user, '/api/academy/submissions', 'POST', {
      lessonId: lessons[0].id,
      submissionKind: 'checkpoint',
      codeOrAnswer: '',
      checkpointAnswers: [
        { questionId: 'http-mcq-q1', selectedIndex: 0 },
        { questionId: 'http-mcq-q2', selectedIndex: 1 },
      ],
      hintsUsed: 0,
    });
    assert.equal(cp0Res.status, 201);
    const cp0Body = await readJson<{ verificationStatus: string; progress: { status: string } }>(cp0Res);
    assert.equal(cp0Body.verificationStatus, 'verified_completion');
    assert.equal(cp0Body.progress.status, 'completed');

    // Attempt MCQ bypass + spoofed workerTestResults on coding lesson -> MUST stay advisory_feedback!
    const codingRes = await invoke(d1, user, '/api/academy/submissions', 'POST', {
      lessonId: lessons[1].id,
      codeOrAnswer: 'function solve(attempt, base, cap) { return Math.min(cap, base * Math.pow(2, attempt)); }',
      mcqSelectedIndex: 0,
      workerTestResults: [{ name: 'spoofed', passed: true }],
      hintsUsed: 0,
    });
    assert.equal(codingRes.status, 201);
    const codingBody = await readJson<{ exerciseKind: string; verificationStatus: string; submission: { passed: boolean; feedback: string }; progress: { status: string } }>(codingRes);
    assert.equal(codingBody.exerciseKind, 'coding');
    assert.equal(codingBody.verificationStatus, 'advisory_feedback');
    assert.equal(codingBody.submission.passed, false);
    assert.equal(codingBody.progress.status, 'in_progress');
    assert.match(codingBody.submission.feedback, /not executed/i);

    // Verify stored schema_version is 3 in D1
    const stored = db.prepare('SELECT schema_version FROM academy_generated_plans WHERE user_id = ?').get(user.id) as { schema_version: number };
    assert.equal(Number(stored.schema_version), 3);

    // Regenerating a newer v3 plan archives the earlier version and preserves earned completion & mastery
    const regen = await invoke(d1, user, '/api/academy/plan/generate', 'POST', {
      focus: 'Refresh resilient APIs track',
    }, env);
    assert.equal(regen.status, 201);
    const historyRows = db.prepare('SELECT version, schema_version, status FROM academy_generated_plans WHERE user_id = ? ORDER BY version').all(user.id) as Array<{ version: number; schema_version: number; status: string }>;
    assert.deepEqual(
      historyRows.map((r) => ({ version: Number(r.version), schemaVersion: Number(r.schema_version), status: String(r.status) })),
      [
        { version: 1, schemaVersion: 3, status: 'archived' },
        { version: 2, schemaVersion: 3, status: 'active' },
      ],
    );
    const preservedProgress = db.prepare('SELECT status, last_score FROM academy_lesson_progress WHERE user_id = ? AND lesson_id = ?').get(user.id, lessons[0].id) as { status: string; last_score: number };
    assert.equal(preservedProgress.status, 'completed');
    assert.equal(Number(preservedProgress.last_score), 100);
  } finally {
    globalThis.fetch = originalFetch;
    db.close();
  }
});

test('Phase 3 study-session lifecycle resists replay, spoofed video duration, cross-user access, closure, timeout, and oversized submissions', async () => {
  const { db, d1 } = createSqliteD1();
  const withoutLifecycle = createSqliteD1(MIGRATIONS.filter((f) => f < '0030_'));
  const originalFetch = globalThis.fetch;
  try {
    const owner = makeUser('phase3-owner');
    const intruder = { ...makeUser('phase3-intruder'), username: 'intruder', email: 'intruder@example.test' };
    const insertUser = db.prepare(
      'INSERT INTO users (id, username, email, display_name, platform_role, is_demo, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 0, ?, ?)',
    );
    insertUser.run(owner.id, owner.username, owner.email, owner.display_name, 'user', owner.created_at, owner.updated_at);
    insertUser.run(intruder.id, intruder.username, intruder.email, 'Intruder', 'user', intruder.created_at, intruder.updated_at);

    await invoke(d1, owner, '/api/academy/profile', 'PUT', {
      experienceLevel: 'beginner',
      knownLanguages: [],
      targetLanguages: ['javascript'],
      goalId: 'python-zero',
      customGoal: 'Session integrity',
      pace: 'steady',
      dailyMinutes: 30,
      explanationStyle: 'step_by_step',
    });

    const makeP3Cp = (key: string) => ({
      title: `Verify ${key}`,
      instructions: `Answer both questions to complete ${key}.`,
      passingThresholdPct: 75,
      maxAttemptsPerWindow: 3,
      retryCooldownMinutes: 10,
      questions: [
        { id: `${key}-q1`, prompt: `Rule 1 for ${key}?`, options: ['Valid', 'Invalid', 'Unknown', 'Ignored'], answerIndex: 0, explanation: 'Rule 1 verified.' },
        { id: `${key}-q2`, prompt: `Rule 2 for ${key}?`, options: ['Wrong', 'Correct', 'Missing', 'Skipped'], answerIndex: 1, explanation: 'Rule 2 verified.' },
      ],
    });
    const planPayload = {
      schemaVersion: 3,
      title: 'Session Integrity Track',
      summary: 'Focused study plan for lifecycle tests.',
      targetOutcome: 'Verify session invariants.',
      estimatedWeeks: 1,
      tracks: [{
        name: 'Session Architecture',
        paradigm: 'Finite state machines',
        difficulty: 'beginner',
        summary: 'Practical state machine lifecycle exercises.',
        ecosystem: 'TypeScript',
        lessons: [
          {
            key: 'lesson-1', title: 'State Machines', stage: 'foundation', difficulty: 'beginner',
            estimatedMinutes: 15, prerequisiteKeys: [],
            objectives: ['Identify terminal states', 'Enforce transitions'],
            explanation: 'A study session moves through active, inactive, closed, and expired states. Terminal states such as closed and expired never accept further progress updates.',
            codeLanguage: 'typescript', codeTitle: 'State type', code: 'type Status = "active" | "inactive" | "closed" | "expired";',
            walkthrough: ['Start active.', 'Pause to inactive.', 'End closed or expired.'],
            concepts: ['state'], videoSearchQuery: 'finite state machines',
            exercise: {
              kind: 'mcq',
              question: 'Which state is terminal and cannot accept further heartbeats?',
              options: ['active', 'closed', 'inactive', 'resuming'],
              answerIndex: 1,
              explanation: 'Closed is a terminal state, so heartbeats must be rejected.',
              hints: ['Look for the state representing an ended session.'],
            },
            checkpoint: makeP3Cp('lesson-1'),
          },
          {
            key: 'lesson-2', title: 'Idle Pause', stage: 'understanding', difficulty: 'beginner',
            estimatedMinutes: 15, prerequisiteKeys: ['lesson-1'],
            objectives: ['Pause on hidden tab', 'Skip idle gaps'],
            explanation: 'When a learner hides their browser tab, the client sends an inactive heartbeat so idle gaps are never credited as active study time.',
            codeLanguage: 'typescript', codeTitle: 'Pause', code: 'const active = document.visibilityState === "visible";',
            walkthrough: ['Observe visibilitychange.', 'Send active: false.'],
            concepts: ['visibility'], videoSearchQuery: 'page visibility api',
            exercise: {
              kind: 'mcq',
              question: 'How much study time is credited while a tab is hidden?',
              options: ['Zero seconds', 'Full elapsed time', 'Half elapsed time', 'Double time'],
              answerIndex: 0,
              explanation: 'Hidden or inactive periods never credit study time.',
              hints: ['Think about preventing passive inflation.'],
            },
            checkpoint: makeP3Cp('lesson-2'),
          },
          {
            key: 'lesson-3', title: 'Replay Safety', stage: 'guided_practice', difficulty: 'intermediate',
            estimatedMinutes: 20, prerequisiteKeys: ['lesson-2'],
            objectives: ['Use idempotency keys', 'Block duplicate updates'],
            explanation: 'Storing every seen idempotency key per session guarantees replayed older heartbeat requests cannot double-count study time.',
            codeLanguage: 'sql', codeTitle: 'Heartbeat table', code: 'PRIMARY KEY (session_id, idempotency_key)',
            walkthrough: ['Insert key with OR IGNORE.', 'Skip update if 0 rows changed.'],
            concepts: ['idempotency'], videoSearchQuery: 'idempotency keys sql',
            exercise: {
              kind: 'mcq',
              question: 'Why must all heartbeat keys be stored instead of only the last key?',
              options: ['To allow older replays to be deduplicated', 'To slow down queries', 'To trust client clocks', 'To skip ownership checks'],
              answerIndex: 0,
              explanation: 'Older replayed keys bypass a single-column last_idempotency_key check.',
              hints: ['Consider an out-of-order replay.'],
            },
            checkpoint: makeP3Cp('lesson-3'),
          },
          {
            key: 'lesson-4', title: 'Video Verification', stage: 'assessment', difficulty: 'intermediate',
            estimatedMinutes: 20, prerequisiteKeys: ['lesson-3'],
            objectives: ['Verify video duration server-side', 'Clamp watched deltas'],
            explanation: 'Client-reported video duration can be forged, so the server must verify metadata via trusted APIs and clamp watched seconds to elapsed deltas.',
            codeLanguage: 'typescript', codeTitle: 'Clamp delta', code: 'Math.min(requestedAdvance, deltaSeconds);',
            walkthrough: ['Fetch authoritative duration.', 'Reject unverified completion claims.'],
            concepts: ['integrity'], videoSearchQuery: 'server side validation',
            exercise: {
              kind: 'mcq',
              question: 'Where should authoritative video duration come from?',
              options: ['Trusted server-side metadata', 'Browser query params', 'Client localStorage', 'Hardcoded fallback'],
              answerIndex: 0,
              explanation: 'Only server-verified metadata can establish authoritative video duration.',
              hints: ['Never trust browser-supplied duration.'],
            },
            checkpoint: makeP3Cp('lesson-4'),
          },
        ],
      }],
    };

    // Mock Gemini plan generation and YouTube search + contentDetails endpoints
    globalThis.fetch = async (input) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (url.includes('youtube/v3/search')) {
        return new Response(JSON.stringify({
          items: [{ id: { videoId: 'ytTrust1234' }, snippet: { title: 'FSM Tutorial', channelTitle: 'CS Lab' } }],
        }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      if (url.includes('youtube/v3/videos')) {
        return new Response(JSON.stringify({
          items: [{ id: 'ytTrust1234', contentDetails: { duration: 'PT3M20S' }, snippet: { title: 'FSM Tutorial' } }],
        }), { status: 200, headers: { 'content-type': 'application/json' } });
      }
      return new Response(JSON.stringify({
        candidates: [{ content: { parts: [{ text: JSON.stringify(planPayload) }] } }],
      }), { status: 200, headers: { 'content-type': 'application/json' } });
    };

    const planRes = await invoke(d1, owner, '/api/academy/plan/generate', 'POST', { focus: 'FSM' }, {
      ACADEMY_AI_PROVIDER: 'gemini',
      ACADEMY_AI_MODEL: 'gemini-test-model',
      ACADEMY_AI_API_KEY: 'test-key',
    });
    assert.equal(planRes.status, 201, await planRes.clone().text());
    const planBody = await readJson<{ plan: { tracks: Array<{ lessons: Array<{ id: string }> }> } }>(planRes);
    const lessonId = planBody.plan.tracks[0].lessons[0].id;

    // 1. Video discovery fetches authoritative duration (200s) and persists it server-side
    const ytRes = await invoke(d1, null, '/api/academy/videos?q=fsm', 'GET', undefined, {
      YOUTUBE_API_KEY: 'test-yt-key',
    });
    assert.equal(ytRes.status, 200);
    const ytBody = await readJson<{ videos: Array<{ videoId: string; durationSeconds: number; durationVerified: boolean }> }>(ytRes);
    assert.equal(ytBody.videos[0].videoId, 'ytTrust1234');
    assert.equal(ytBody.videos[0].durationSeconds, 200);
    assert.equal(ytBody.videos[0].durationVerified, true);

    // 2. Start session without videoId; fabricated client videoDurationSeconds is rejected
    const start1 = await invoke(d1, owner, `/api/academy/lessons/${encodeURIComponent(lessonId)}/session/start`, 'POST', {});
    assert.equal(start1.status, 201);
    const { sessionId: s1 } = await readJson<{ sessionId: string }>(start1);

    db.prepare('UPDATE academy_lesson_sessions SET last_heartbeat_at = ? WHERE id = ?')
      .run(new Date(Date.now() - 35_000).toISOString(), s1);
    const spoofHb = await invoke(d1, owner, `/api/academy/lessons/${encodeURIComponent(lessonId)}/session/heartbeat`, 'POST', {
      sessionId: s1,
      active: true,
      videoWatchedSeconds: 30,
      videoDurationSeconds: 15, // fabricated duration!
      idempotencyKey: 'replay-key-old',
    });
    assert.equal(spoofHb.status, 200);
    const spoofBody = await readJson<{
      deltaSeconds: number;
      videoDurationVerified: boolean;
      ignoredClientVideoDuration: boolean;
      progress: { timeSpentSeconds: number; videoCompleted: boolean };
    }>(spoofHb);
    assert.equal(spoofBody.videoDurationVerified, false);
    assert.equal(spoofBody.ignoredClientVideoDuration, true);
    assert.equal(spoofBody.progress.videoCompleted, false);
    const timeAfterHb1 = spoofBody.progress.timeSpentSeconds;
    assert.ok(timeAfterHb1 >= 34 && timeAfterHb1 <= 36);

    // 3. Second heartbeat with a new key advances time and attaches verified 200s video (clamped to delta)
    db.prepare('UPDATE academy_lesson_sessions SET last_heartbeat_at = ? WHERE id = ?')
      .run(new Date(Date.now() - 40_000).toISOString(), s1);
    const hb2 = await invoke(d1, owner, `/api/academy/lessons/${encodeURIComponent(lessonId)}/session/heartbeat`, 'POST', {
      sessionId: s1,
      active: true,
      videoId: 'ytTrust1234',
      videoWatchedSeconds: 199, // excessive claim!
      idempotencyKey: 'replay-key-new',
    });
    assert.equal(hb2.status, 200);
    const hb2Body = await readJson<{ progress: { timeSpentSeconds: number; videoCompleted: boolean } }>(hb2);
    assert.equal(hb2Body.progress.videoCompleted, false);
    const storedSession = db.prepare('SELECT video_watched_seconds, video_duration_seconds, video_duration_verified FROM academy_lesson_sessions WHERE id = ?').get(s1) as {
      video_watched_seconds: number;
      video_duration_seconds: number;
      video_duration_verified: number;
    };
    assert.equal(Number(storedSession.video_duration_seconds), 200);
    assert.equal(Number(storedSession.video_duration_verified), 1);
    assert.ok(Number(storedSession.video_watched_seconds) <= 41);

    // 4. Replaying the OLDER key ('replay-key-old') MUST be deduplicated (zero double-counting!)
    const replayedOld = await invoke(d1, owner, `/api/academy/lessons/${encodeURIComponent(lessonId)}/session/heartbeat`, 'POST', {
      sessionId: s1,
      active: true,
      idempotencyKey: 'replay-key-old',
    });
    assert.equal(replayedOld.status, 200);
    const replayedBody = await readJson<{ deduplicated: boolean; deltaSeconds: number; progress: { timeSpentSeconds: number } }>(replayedOld);
    assert.equal(replayedBody.deduplicated, true);
    assert.equal(replayedBody.deltaSeconds, 0);
    assert.equal(replayedBody.progress.timeSpentSeconds, hb2Body.progress.timeSpentSeconds);

    // 5. Cross-user & stale session access rejected with 404
    const crossHb = await invoke(d1, intruder, `/api/academy/lessons/${encodeURIComponent(lessonId)}/session/heartbeat`, 'POST', {
      sessionId: s1,
      active: true,
    });
    assert.ok(crossHb.status === 404 || crossHb.status === 409);
    const crossClose = await invoke(d1, intruder, `/api/academy/lessons/${encodeURIComponent(lessonId)}/session/close`, 'POST', {
      sessionId: s1,
    });
    assert.equal(crossClose.status, 404);
    const staleHb = await invoke(d1, owner, `/api/academy/lessons/${encodeURIComponent(lessonId)}/session/heartbeat`, 'POST', {
      sessionId: 'ls_does_not_exist',
      active: true,
    });
    assert.equal(staleHb.status, 404);

    // 6. Explicit close marks session closed; repeat close is idempotent; heartbeat after close returns 409 with zero progress added
    const close1 = await invoke(d1, owner, `/api/academy/lessons/${encodeURIComponent(lessonId)}/session/close`, 'POST', { sessionId: s1 });
    assert.equal(close1.status, 200);
    assert.equal((await readJson<{ status: string; alreadyClosed: boolean }>(close1)).alreadyClosed, false);

    const close2 = await invoke(d1, owner, `/api/academy/lessons/${encodeURIComponent(lessonId)}/session/close`, 'POST', { sessionId: s1 });
    assert.equal(close2.status, 200);
    assert.equal((await readJson<{ alreadyClosed: boolean }>(close2)).alreadyClosed, true);

    const afterCloseHb = await invoke(d1, owner, `/api/academy/lessons/${encodeURIComponent(lessonId)}/session/heartbeat`, 'POST', {
      sessionId: s1,
      active: true,
      idempotencyKey: 'after-close-key',
    });
    assert.equal(afterCloseHb.status, 409);
    assert.equal((await readJson<{ code: string }>(afterCloseHb)).code, 'SESSION_CLOSED');

    // 7. Inactivity expiration persists status = 'expired' and rejects further heartbeats with 409
    const start2 = await invoke(d1, owner, `/api/academy/lessons/${encodeURIComponent(lessonId)}/session/start`, 'POST', {});
    assert.equal(start2.status, 201);
    const { sessionId: s2 } = await readJson<{ sessionId: string }>(start2);
    db.prepare('UPDATE academy_lesson_sessions SET last_heartbeat_at = ? WHERE id = ?')
      .run(new Date(Date.now() - 360_000).toISOString(), s2);
    const expiredHb = await invoke(d1, owner, `/api/academy/lessons/${encodeURIComponent(lessonId)}/session/heartbeat`, 'POST', {
      sessionId: s2,
      active: true,
    });
    assert.equal(expiredHb.status, 409);
    assert.equal((await readJson<{ code: string }>(expiredHb)).code, 'SESSION_EXPIRED');
    const expiredRow = db.prepare('SELECT status, expired_at FROM academy_lesson_sessions WHERE id = ?').get(s2) as { status: string; expired_at: string | null };
    assert.equal(expiredRow.status, 'expired');
    assert.ok(expiredRow.expired_at);

    // 8. Oversized multibyte UTF-8 submission (>12,000 bytes, <12,000 chars) rejected with 400
    const oversized = await invoke(d1, owner, '/api/academy/submissions', 'POST', {
      lessonId,
      codeOrAnswer: '🚀'.repeat(4_000),
      mcqSelectedIndex: 1,
      hintsUsed: 0,
    });
    assert.equal(oversized.status, 400);

    // 9. Completing lesson via checkpoint never reverts to in_progress on new session start
    const passRes = await invoke(d1, owner, '/api/academy/submissions', 'POST', {
      lessonId,
      submissionKind: 'checkpoint',
      codeOrAnswer: '',
      checkpointAnswers: [
        { questionId: 'lesson-1-q1', selectedIndex: 0 },
        { questionId: 'lesson-1-q2', selectedIndex: 1 },
      ],
      hintsUsed: 0,
    });
    assert.equal(passRes.status, 201);
    const startAfterPass = await invoke(d1, owner, `/api/academy/lessons/${encodeURIComponent(lessonId)}/session/start`, 'POST', {});
    assert.equal(startAfterPass.status, 201);
    assert.equal((await readJson<{ progress: { status: string } }>(startAfterPass)).progress.status, 'completed');

    // 10. Missing 0030 migration reports 0030_academy_session_lifecycle.sql cleanly
    withoutLifecycle.db.prepare(
      'INSERT INTO users (id, username, email, display_name, platform_role, is_demo, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 0, ?, ?)',
    ).run(owner.id, owner.username, owner.email, owner.display_name, 'user', owner.created_at, owner.updated_at);
    withoutLifecycle.db.prepare(
      'INSERT INTO academy_generated_plans (id, user_id, version, schema_version, status, title, summary, target_outcome, estimated_weeks, plan_json, provider, model, created_at, updated_at) VALUES (?, ?, 1, 3, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?)',
    ).run('p-legacy', owner.id, 'active', 'Legacy', 'Sum', 'Out', JSON.stringify(planPayload), 'gemini', 'm', owner.created_at, owner.updated_at);
    const legacyPlanRes = await invoke(withoutLifecycle.d1, owner, '/api/academy/plan', 'GET');
    assert.equal(legacyPlanRes.status, 200);
    const legacyPlanBody = await readJson<{ plan: { tracks: Array<{ lessons: Array<{ id: string }> }> } }>(legacyPlanRes);
    const legacyLessonId = legacyPlanBody.plan.tracks[0].lessons[0].id;
    const migRes = await invoke(withoutLifecycle.d1, owner, `/api/academy/lessons/${encodeURIComponent(legacyLessonId)}/session/start`, 'POST', {});
    assert.equal(migRes.status, 501);
    const migBody = await readJson<{ requiredMigration: string }>(migRes);
    assert.equal(migBody.requiredMigration, '0030_academy_session_lifecycle.sql');
  } finally {
    globalThis.fetch = originalFetch;
    db.close();
    withoutLifecycle.db.close();
  }
});

test('Phase 1 Academy completion model: coding/conceptual checkpoints, prerequisite unlocks, retry cooldown, spoof blocking, and legacy v1/v2 read compatibility', async () => {
  const { db, d1 } = createSqliteD1();
  const user = makeUser('phase1-learner');
  const originalFetch = globalThis.fetch;
  try {
    db.prepare(
      'INSERT INTO users (id, username, email, display_name, platform_role, is_demo, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 0, ?, ?)',
    ).run(user.id, user.username, user.email, user.display_name, 'user', user.created_at, user.updated_at);

    await invoke(d1, user, '/api/academy/profile', 'PUT', {
      experienceLevel: 'intermediate',
      knownLanguages: ['javascript'],
      targetLanguages: ['typescript'],
      goalId: 'complete-web-app',
      customGoal: 'Phase 1 verified learning model',
      pace: 'steady',
      dailyMinutes: 45,
      explanationStyle: 'step_by_step',
    });

    const env = {
      ACADEMY_AI_PROVIDER: 'gemini',
      ACADEMY_AI_MODEL: 'gemini-test-model',
      ACADEMY_AI_API_KEY: 'test-key',
    };

    // 1. Existing legacy v2 saved plan (without checkpoints) inserted directly into D1 remains readable with honest capability
    const legacyV2Plan = {
      schemaVersion: 2,
      title: 'Legacy V2 Saved Plan',
      summary: 'Old plan saved prior to Phase 1 checkpoints.',
      targetOutcome: 'Verify backwards read compatibility.',
      estimatedWeeks: 2,
      tracks: [{
        name: 'Legacy Track',
        paradigm: 'Modular',
        difficulty: 'beginner',
        summary: 'Legacy lessons.',
        ecosystem: 'Node.js',
        lessons: [
          {
            key: 'leg-mcq', title: 'Legacy MCQ', stage: 'foundation', difficulty: 'beginner',
            estimatedMinutes: 15, prerequisiteKeys: [],
            objectives: ['Recall basic syntax', 'Identify simple expressions'],
            explanation: 'Legacy MCQ explanation text with sufficient length for schema validation checks.',
            codeLanguage: 'javascript', codeTitle: 'Example binding', code: 'const a = 1;', walkthrough: ['Bind a to 1.', 'Verify value.'],
            concepts: ['basics'], videoSearchQuery: 'js basics',
            exercise: { kind: 'mcq', question: 'What is the result of evaluating 1 + 1 in JavaScript?', options: ['2', '3', '4', '5'], answerIndex: 0, explanation: 'LEGACY_SECRET_1_EXPLANATION_VALUE', hints: ['Add one to one.'] },
          },
          {
            key: 'leg-coding', title: 'Legacy Coding', stage: 'guided_practice', difficulty: 'beginner',
            estimatedMinutes: 20, prerequisiteKeys: ['leg-mcq'],
            objectives: ['Write identity helper', 'Return input unchanged'],
            explanation: 'Legacy coding explanation text with sufficient length for schema validation checks.',
            codeLanguage: 'javascript', codeTitle: 'Identity function', code: 'const f = x => x;', walkthrough: ['Accept x.', 'Return x.'],
            concepts: ['functions'], videoSearchQuery: 'js functions',
            exercise: { kind: 'coding', prompt: 'Implement a pure function returning its input x.', language: 'javascript', starterCode: 'const f = x => 0;', tests: [{ name: 'identity', expression: 'f(2)', expected: '2', visibility: 'public' }], expectedBehavior: 'Returns the exact argument passed in.', solution: 'LEGACY_SECRET_2', hints: ['Identity mapping.'], rubric: ['Returns input'] },
          },
          {
            key: 'leg-concept', title: 'Legacy Concept', stage: 'understanding', difficulty: 'beginner',
            estimatedMinutes: 20, prerequisiteKeys: ['leg-coding'],
            objectives: ['Explain trade-offs', 'Compare defect costs'],
            explanation: 'Legacy conceptual explanation text with sufficient length for schema validation checks.',
            codeLanguage: 'javascript', codeTitle: 'Concept note', code: 'const c = 1;', walkthrough: ['Read invariant.', 'Check edge cases.'],
            concepts: ['tradeoffs'], videoSearchQuery: 'software tradeoffs',
            exercise: { kind: 'conceptual', question: 'Why should teams write automated tests before refactoring?', expectedReasoning: 'Catches regressions quickly and safely.', modelAnswer: 'LEGACY_SECRET_3_MODEL_ANSWER_TEXT', hints: ['Think of regressions.'], rubric: ['Clear reasoning'] },
          },
          {
            key: 'leg-next', title: 'Legacy Followup', stage: 'assessment', difficulty: 'beginner',
            estimatedMinutes: 20, prerequisiteKeys: ['leg-concept'],
            objectives: ['Verify behavior', 'Confirm safety'],
            explanation: 'Legacy follow-up explanation text with sufficient length for schema validation checks.',
            codeLanguage: 'javascript', codeTitle: 'Follow-up check', code: 'const d = 1;', walkthrough: ['Check output.', 'Confirm assertion.'],
            concepts: ['verify'], videoSearchQuery: 'testing basics',
            exercise: { kind: 'mcq', question: 'Should critical paths have automated verification tests?', options: ['Yes', 'No', 'Maybe', 'Never'], answerIndex: 0, explanation: 'LEGACY_SECRET_4_EXPLANATION_VALUE', hints: ['Always verify critical flows.'] },
          },
        ],
      }],
    };
    db.prepare(
      'INSERT INTO academy_generated_plans (id, user_id, version, schema_version, status, title, summary, target_outcome, estimated_weeks, plan_json, provider, model, created_at, updated_at) VALUES (?, ?, 1, 2, ?, ?, ?, ?, 2, ?, ?, ?, ?, ?)',
    ).run('p-legacy-v2', user.id, 'active', legacyV2Plan.title, legacyV2Plan.summary, legacyV2Plan.targetOutcome, JSON.stringify(legacyV2Plan), 'gemini', 'm', user.created_at, user.updated_at);

    const legacyRead = await invoke(d1, user, '/api/academy/plan');
    assert.equal(legacyRead.status, 200);
    const legacyReadText = await legacyRead.clone().text();
    assert.doesNotMatch(legacyReadText, /LEGACY_SECRET_1|LEGACY_SECRET_2|LEGACY_SECRET_3|LEGACY_SECRET_4|mcqAnswerIndex/);
    const legacyReadBody = await readJson<{
      plan: { schemaVersion: number; tracks: Array<{ lessons: Array<{ completionCapability: string }> }> };
    }>(legacyRead);
    assert.equal(legacyReadBody.plan.schemaVersion, 2);
    assert.deepEqual(
      legacyReadBody.plan.tracks[0].lessons.map((l) => l.completionCapability),
      ['legacy_mcq', 'uncompletable_legacy', 'uncompletable_legacy', 'legacy_mcq'],
    );

    const legacyOverview = await invoke(d1, user, '/api/academy/overview');
    assert.equal(legacyOverview.status, 200);
    const legacyOverviewBody = await readJson<{ recommendations: { completableLessons: number; uncompletableLegacyLessons: number } }>(legacyOverview);
    assert.equal(legacyOverviewBody.recommendations.completableLessons, 2);
    assert.equal(legacyOverviewBody.recommendations.uncompletableLegacyLessons, 2);

    // 2. Generating a new v2 plan with uncompletable prerequisite MUST be rejected (502)
    globalThis.fetch = async () => new Response(JSON.stringify({
      candidates: [{ content: { parts: [{ text: JSON.stringify(legacyV2Plan) }] } }],
    }), { status: 200, headers: { 'content-type': 'application/json' } });
    const rejectedV2Gen = await invoke(d1, user, '/api/academy/plan/generate', 'POST', { focus: 'Should reject v2' }, env);
    assert.equal(rejectedV2Gen.status, 502);

    // 3. Valid v3 plan with coding -> conceptual -> followup chain (all with checkpoints)
    const phase1Plan = {
      schemaVersion: 3,
      title: 'Verified Checkpoint Track',
      summary: 'Coding and conceptual lessons followed by dependent lessons unlocked strictly via checkpoints.',
      targetOutcome: 'Every prerequisite lesson can be completed via server-graded checkpoint.',
      estimatedWeeks: 2,
      tracks: [{
        name: 'Checkpoint Engineering',
        paradigm: 'Modular',
        difficulty: 'intermediate',
        summary: 'Demonstrates coding and conceptual checkpoints unlocking dependents.',
        ecosystem: 'TypeScript',
        lessons: [
          {
            key: 'coding-gate', title: 'Coding Gate Lesson', stage: 'foundation', difficulty: 'intermediate',
            estimatedMinutes: 30, prerequisiteKeys: [],
            objectives: ['Implement pure helper', 'Pass checkpoint'],
            explanation: 'Pure helpers produce deterministic outputs and are easy to verify with structured checkpoint questions while code execution stays advisory.',
            codeLanguage: 'javascript', codeTitle: 'Pure double helper', code: 'const double = n => n * 2;', walkthrough: ['Accept input n.', 'Multiply input by 2.'],
            concepts: ['pure-coding'], videoSearchQuery: 'javascript pure functions',
            exercise: {
              kind: 'coding', prompt: 'Write double(n) returning twice its input.', language: 'javascript', starterCode: 'function double(n) { return 0; }',
              tests: [{ name: 'sample', expression: 'double(2)', expected: '4', visibility: 'public' }],
              expectedBehavior: 'Doubles the input number.', solution: 'P1_SECRET_CODE_SOL', hints: ['Multiply by two.'], rubric: ['Handles integers'],
            },
            checkpoint: {
              title: 'Coding Gate Checkpoint', instructions: 'Pass both questions to unlock the conceptual lesson.',
              passingThresholdPct: 75, maxAttemptsPerWindow: 2, retryCooldownMinutes: 10,
              questions: [
                { id: 'cg-q1', prompt: 'Pure function property?', options: ['Deterministic for same input', 'Mutates DB', 'Uses Math.random', 'Writes localStorage'], answerIndex: 0, explanation: 'P1_SECRET_CG_1_EXP_VALUE' },
                { id: 'cg-q2', prompt: 'Advisory browser run?', options: ['Grants completion', 'Advisory only', 'Unlocks next lesson', 'Updates mastery'], answerIndex: 1, explanation: 'P1_SECRET_CG_2_EXP_VALUE' },
              ],
            },
          },
          {
            key: 'concept-gate', title: 'Conceptual Gate Lesson', stage: 'understanding', difficulty: 'intermediate',
            estimatedMinutes: 25, prerequisiteKeys: ['coding-gate'],
            objectives: ['Explain trade-offs', 'Pass checkpoint'],
            explanation: 'Architecture and conceptual decisions require weighing consistency against latency and documenting the trade-offs explicitly.',
            codeLanguage: 'typescript', codeTitle: 'Consistency mode type', code: 'type Mode = "strong" | "eventual";', walkthrough: ['Select mode.', 'Document trade-off.'],
            concepts: ['consistency-p1'], videoSearchQuery: 'consistency tradeoffs',
            exercise: {
              kind: 'conceptual', question: 'Explain when eventual consistency is unacceptable.',
              expectedReasoning: 'P1_SECRET_REASONING_DETAILS', modelAnswer: 'P1_SECRET_MODEL_ANSWER_DETAILS', hints: ['Think of billing balances.'], rubric: ['Gives invariant example'],
            },
            checkpoint: {
              title: 'Conceptual Gate Checkpoint', instructions: 'Verify core understanding to unlock the final lesson.',
              passingThresholdPct: 75, maxAttemptsPerWindow: 3, retryCooldownMinutes: 10,
              questions: [
                { id: 'con-q1', prompt: 'Billing ledger needs?', options: ['Strong consistency', 'Random drops', 'Stale cache only', 'Best-effort writes'], answerIndex: 0, explanation: 'P1_SECRET_CON_1_EXP_VALUE' },
                { id: 'con-q2', prompt: 'Does checkpoint auto-verify essays?', options: ['Yes', 'No', 'Always', 'On weekends'], answerIndex: 1, explanation: 'P1_SECRET_CON_2_EXP_VALUE' },
              ],
            },
          },
          {
            key: 'final-gate', title: 'Dependent Final Lesson', stage: 'assessment', difficulty: 'intermediate',
            estimatedMinutes: 20, prerequisiteKeys: ['concept-gate'],
            objectives: ['Confirm unlock', 'Complete final verification'],
            explanation: 'This lesson unlocks strictly after both the coding gate and conceptual gate checkpoints pass server verification.',
            codeLanguage: 'typescript', codeTitle: 'Final module export', code: 'export const ok = true;', walkthrough: ['Export final flag.', 'Verify import.'],
            concepts: ['final-p1'], videoSearchQuery: 'typescript modules',
            exercise: {
              kind: 'mcq', question: 'Ready to complete the final track check?', options: ['Yes', 'No', 'Later', 'Never'], answerIndex: 0, explanation: 'P1_SECRET_FINAL_EXPLANATION', hints: ['Confirm readiness.'],
            },
            checkpoint: {
              title: 'Final Checkpoint', instructions: 'Complete track.',
              passingThresholdPct: 75, maxAttemptsPerWindow: 3, retryCooldownMinutes: 10,
              questions: [
                { id: 'fin-q1', prompt: 'Which option passes Q1?', options: ['A', 'B', 'C', 'D'], answerIndex: 0, explanation: 'Final explanation one.' },
                { id: 'fin-q2', prompt: 'Which option passes Q2?', options: ['E', 'F', 'G', 'H'], answerIndex: 1, explanation: 'Final explanation two.' },
              ],
            },
          },
          {
            key: 'independent-branch', title: 'Independent Branch Lesson', stage: 'foundation', difficulty: 'beginner',
            estimatedMinutes: 15, prerequisiteKeys: ['coding-gate'],
            objectives: ['Verify exact unlock set', 'Test branch independence'],
            explanation: 'Depends only on coding-gate so passing coding-gate must unlock this lesson AND concept-gate, while final-gate stays locked.',
            codeLanguage: 'typescript', codeTitle: 'Branch export', code: 'export const branch = 1;', walkthrough: ['Inspect dependency.', 'Verify unlock.'],
            concepts: ['branch-p1'], videoSearchQuery: 'dag dependencies',
            exercise: {
              kind: 'mcq', question: 'Which branch value matches the example?', options: ['One', 'Two', 'Three', 'Four'], answerIndex: 0, explanation: 'Branch explanation text.', hints: ['Pick the matching digit.'],
            },
            checkpoint: {
              title: 'Branch Checkpoint', instructions: 'Complete branch.',
              passingThresholdPct: 75, maxAttemptsPerWindow: 3, retryCooldownMinutes: 10,
              questions: [
                { id: 'br-q1', prompt: 'Which option passes branch Q1?', options: ['X', 'Y', 'Z', 'W'], answerIndex: 0, explanation: 'Branch explanation one.' },
                { id: 'br-q2', prompt: 'Which option passes branch Q2?', options: ['M', 'N', 'O', 'P'], answerIndex: 1, explanation: 'Branch explanation two.' },
              ],
            },
          },
        ],
      }],
    };
    globalThis.fetch = async () => new Response(JSON.stringify({
      candidates: [{ content: { parts: [{ text: JSON.stringify(phase1Plan) }] } }],
    }), { status: 200, headers: { 'content-type': 'application/json' } });

    const genRes = await invoke(d1, user, '/api/academy/plan/generate', 'POST', { focus: 'Phase 1' }, env);
    assert.equal(genRes.status, 201, await genRes.clone().text());
    const genText = await genRes.clone().text();
    for (const s of ['P1_SECRET_CODE_SOL', 'P1_SECRET_CG_1', 'P1_SECRET_CG_2', 'P1_SECRET_REASONING', 'P1_SECRET_MODEL', 'P1_SECRET_CON_1', 'P1_SECRET_CON_2', 'P1_SECRET_FINAL', 'answerIndex']) {
      assert.equal(genText.includes(s), false, `plan/generate leaked ${s}`);
    }
    const genBody = await readJson<{ plan: { tracks: Array<{ lessons: Array<{ id: string }> }> } }>(genRes);
    const [codingId, conceptId, finalId, branchId] = genBody.plan.tracks[0].lessons.map((l) => l.id);

    // 4. Client cannot spoof status=completed on /progress
    const spoofStatus = await invoke(d1, user, `/api/academy/lessons/${encodeURIComponent(codingId)}/progress`, 'POST', {
      status: 'completed',
    });
    assert.equal(spoofStatus.status, 400);

    // 5. Advisory coding submission + spoofed workerTestResults does NOT complete coding lesson, does NOT update mastery, and leaves dependents locked
    const advCode = await invoke(d1, user, '/api/academy/submissions', 'POST', {
      lessonId: codingId,
      codeOrAnswer: 'function double(n) { return n * 2; }',
      workerTestResults: [{ name: 'sample', passed: true }],
      hintsUsed: 0,
    });
    assert.equal(advCode.status, 201);
    const advCodeBody = await readJson<{ verificationStatus: string; progress: { status: string }; mastery: Record<string, unknown> }>(advCode);
    assert.equal(advCodeBody.verificationStatus, 'advisory_feedback');
    assert.equal(advCodeBody.progress.status, 'in_progress');
    assert.equal(Object.keys(advCodeBody.mastery).length, 0);

    const lockedConcept = await invoke(d1, user, `/api/academy/lessons/${encodeURIComponent(conceptId)}`);
    assert.equal(lockedConcept.status, 409);
    assert.equal((await readJson<{ verificationStatus: string }>(lockedConcept)).verificationStatus, 'prerequisite_locked');

    // 6. Controlled retry cooldown: 2 consecutive failed attempts lock retries with 429
    const fail1 = await invoke(d1, user, '/api/academy/submissions', 'POST', {
      lessonId: codingId,
      submissionKind: 'checkpoint',
      codeOrAnswer: '',
      checkpointAnswers: [
        { questionId: 'cg-q1', selectedIndex: 1 },
        { questionId: 'cg-q2', selectedIndex: 0 },
      ],
      hintsUsed: 0,
    });
    assert.equal(fail1.status, 201);
    const fail1Body = await readJson<{ verificationStatus: string; checkpointRetry: { locked: boolean; attemptsRemaining: number }; mastery: Record<string, { attempts: number; passes: number }> }>(fail1);
    assert.equal(fail1Body.verificationStatus, 'failed_checkpoint');
    assert.equal(fail1Body.checkpointRetry.locked, false);
    assert.equal(fail1Body.checkpointRetry.attemptsRemaining, 1);
    assert.equal(fail1Body.mastery['pure-coding'].attempts, 1);
    assert.equal(fail1Body.mastery['pure-coding'].passes, 0);
    // Downstream still locked after failed checkpoint
    assert.equal((await invoke(d1, user, `/api/academy/lessons/${encodeURIComponent(conceptId)}`)).status, 409);

    const fail2 = await invoke(d1, user, '/api/academy/submissions', 'POST', {
      lessonId: codingId,
      submissionKind: 'checkpoint',
      codeOrAnswer: '',
      checkpointAnswers: [
        { questionId: 'cg-q1', selectedIndex: 0 },
        { questionId: 'cg-q2', selectedIndex: 0 },
      ],
      hintsUsed: 0,
    });
    assert.equal(fail2.status, 201);
    assert.equal((await readJson<{ checkpointRetry: { locked: boolean } }>(fail2)).checkpointRetry.locked, true);

    const blockedRetry = await invoke(d1, user, '/api/academy/submissions', 'POST', {
      lessonId: codingId,
      submissionKind: 'checkpoint',
      codeOrAnswer: '',
      checkpointAnswers: [
        { questionId: 'cg-q1', selectedIndex: 0 },
        { questionId: 'cg-q2', selectedIndex: 1 },
      ],
      hintsUsed: 0,
    });
    assert.equal(blockedRetry.status, 429);
    assert.equal((await readJson<{ code: string }>(blockedRetry)).code, 'CHECKPOINT_RETRY_COOLDOWN');

    // Backdate failed attempts past 10-minute cooldown window, then pass checkpoint
    const pastIso = new Date(Date.now() - 12 * 60_000).toISOString();
    db.prepare('UPDATE academy_submissions SET created_at = ? WHERE user_id = ? AND lesson_id = ?').run(pastIso, user.id, codingId);

    const passCodingCp = await invoke(d1, user, '/api/academy/submissions', 'POST', {
      lessonId: codingId,
      submissionKind: 'checkpoint',
      codeOrAnswer: '',
      checkpointAnswers: [
        { questionId: 'cg-q1', selectedIndex: 0 },
        { questionId: 'cg-q2', selectedIndex: 1 },
      ],
      hintsUsed: 0,
    });
    assert.equal(passCodingCp.status, 201);
    const passCodingCpBody = await readJson<{ verificationStatus: string; progress: { status: string } }>(passCodingCp);
    assert.equal(passCodingCpBody.verificationStatus, 'verified_completion');
    assert.equal(passCodingCpBody.progress.status, 'completed');

    // Exact unlock check: conceptId AND branchId unlock; finalId stays locked!
    assert.equal((await invoke(d1, user, `/api/academy/lessons/${encodeURIComponent(conceptId)}`)).status, 200);
    assert.equal((await invoke(d1, user, `/api/academy/lessons/${encodeURIComponent(branchId)}`)).status, 200);
    assert.equal((await invoke(d1, user, `/api/academy/lessons/${encodeURIComponent(finalId)}`)).status, 409);

    // 7. Conceptual checkpoint completes lesson WITHOUT claiming essay was automatically verified
    const passConceptCp = await invoke(d1, user, '/api/academy/submissions', 'POST', {
      lessonId: conceptId,
      submissionKind: 'checkpoint',
      codeOrAnswer: '',
      checkpointAnswers: [
        { questionId: 'con-q1', selectedIndex: 0 },
        { questionId: 'con-q2', selectedIndex: 1 },
      ],
      hintsUsed: 0,
    });
    assert.equal(passConceptCp.status, 201);
    const passConceptBody = await readJson<{ verificationStatus: string; submission: { feedback: string }; progress: { status: string } }>(passConceptCp);
    assert.equal(passConceptBody.verificationStatus, 'verified_completion');
    assert.equal(passConceptBody.progress.status, 'completed');
    assert.match(passConceptBody.submission.feedback, /remains advisory feedback rather than automatically verified/i);

    // Now finalId is unlocked!
    assert.equal((await invoke(d1, user, `/api/academy/lessons/${encodeURIComponent(finalId)}`)).status, 200);

    // Check overview & history contain zero private secrets
    const ovText = await (await invoke(d1, user, '/api/academy/overview')).text();
    const histText = await (await invoke(d1, user, '/api/academy/plan/history')).text();
    for (const s of ['P1_SECRET_CODE_SOL', 'P1_SECRET_CG_1', 'P1_SECRET_REASONING', 'P1_SECRET_MODEL', 'answerIndex']) {
      assert.equal(ovText.includes(s), false, `overview leaked ${s}`);
      assert.equal(histText.includes(s), false, `history leaked ${s}`);
    }
  } finally {
    globalThis.fetch = originalFetch;
    db.close();
  }
});

// Phase 2: Study-session CAS concurrency, replay safety, close/heartbeat races, expiry, and flush-on-close.
function seedActivePlanForSessionTests(db: DatabaseSync, userId: string): string {
  const now = '2026-12-30T00:00:00.000Z';
  const planId = `plan_${userId}`;
  db.prepare(
    'INSERT OR IGNORE INTO users (id, username, email, display_name, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)',
  ).run(userId, userId, `${userId}@example.test`, 'Phase 2 Learner', now, now);

  const makeLesson = (idx: number) => ({
    key: `p2-lesson-${idx}`,
    title: `Atomic Session Lesson ${idx}`,
    stage: 'foundation',
    difficulty: 'beginner',
    estimatedMinutes: 15,
    prerequisiteKeys: idx > 1 ? [`p2-lesson-${idx - 1}`] : [],
    objectives: [
      'Understand compare-and-swap guards on prior state.',
      'Verify idempotent heartbeat handling in D1.',
    ],
    explanation:
      'Use an atomic compare-and-swap transaction so concurrent heartbeats against the same prior timestamp cannot double-count study intervals or orphan idempotency records.',
    codeLanguage: 'sql',
    codeTitle: 'Atomic CAS update',
    code: 'UPDATE academy_lesson_sessions SET last_heartbeat_at = ? WHERE id = ? AND last_heartbeat_at = ?;',
    walkthrough: ['Read the prior snapshot.', 'Guard the update with prior status and timestamp.'],
    concepts: ['concurrency', 'cas'],
    videoSearchQuery: 'sqlite atomic transactions tutorial',
    exercise: {
      kind: 'mcq',
      title: 'CAS Guard Check',
      question: 'Which SQL pattern prevents double-counting concurrent heartbeats?',
      options: [
        'Blindly update the row without a WHERE guard',
        'Atomic compare-and-swap checking prior status, timestamp, and marker',
        'Delaying the second request with setTimeout',
        'Storing elapsed time only in browser memory',
      ],
      answerIndex: 1,
      explanation: 'Only one writer matches the prior snapshot inside the atomic transaction.',
      hints: ['Compare prior status and watermark inside the WHERE clause.'],
    },
    checkpoint: {
      title: `Session checkpoint ${idx}`,
      maxAttemptsPerWindow: 3,
      retryCooldownMinutes: 10,
      questions: [
        {
          id: `cp-${idx}-q1`,
          prompt: 'Which column mismatch should cause a heartbeat CAS to conflict?',
          options: [
            'Prior last_heartbeat_at or accumulated_seconds changed',
            'Browser viewport width changed',
            'Theme switched from light to dark',
            'User scrolled the lesson text',
          ],
          answerIndex: 0,
          explanation: 'A changed server watermark or accumulated total means another update won the snapshot.',
        },
        {
          id: `cp-${idx}-q2`,
          prompt: 'What should happen when a heartbeat idempotency key is replayed?',
          options: [
            'Credit the elapsed interval a second time',
            'Return deduplicated with zero additional time credited',
            'Reset the lesson progress back to zero',
            'Downgrade a completed lesson to in_progress',
          ],
          answerIndex: 1,
          explanation: 'Idempotent replay must return deduplicated with deltaSeconds = 0.',
        },
      ],
    },
  });

  const planJson = JSON.stringify({
    title: 'Phase 2 Reliability Plan',
    summary: 'Deterministic study session concurrency and lifecycle test plan stored in D1.',
    targetOutcome: 'Verify atomic D1 session updates and race safety.',
    estimatedWeeks: 1,
    tracks: [{
      id: 'p2-track',
      name: 'Reliability Engineering',
      paradigm: 'Systems',
      difficulty: 'beginner',
      summary: 'Atomic session state machines and concurrency control.',
      ecosystem: 'Cloudflare D1',
      executionSupport: 'guidance_only',
      executionNote: 'Guidance only for SQL architecture lessons.',
      lessons: [makeLesson(1), makeLesson(2), makeLesson(3), makeLesson(4)],
    }],
  });
  db.prepare(
    "INSERT INTO academy_generated_plans (id, user_id, version, schema_version, status, title, summary, target_outcome, estimated_weeks, plan_json, provider, model, created_at, updated_at) " +
    "VALUES (?, ?, 1, 3, 'active', 'Phase 2 Reliability Plan', 'Summary', 'Outcome', 1, ?, 'test', 'test-model', ?, ?)",
  ).run(planId, userId, planJson, now, now);
  return `${planId}-p2-track-p2-lesson-1`;
}

/**
 * Wrap a D1Database so a hook runs right before `batch()` executes, letting tests
 * deterministically inject a concurrent DB write between the Worker's SELECT and its CAS batch.
 */
function withBeforeBatchHook(base: D1Database, onBeforeBatch: (callIndex: number) => void): D1Database {
  let calls = 0;
  return {
    prepare: (sql) => base.prepare(sql),
    batch: (stmts) => {
      calls += 1;
      onBeforeBatch(calls);
      return base.batch(stmts);
    },
  };
}

async function seedAndGetLessonId(d1: D1Database, db: DatabaseSync, user: UserRow): Promise<string> {
  seedActivePlanForSessionTests(db, user.id);
  const planRes = await invoke(d1, user, '/api/academy/plan');
  assert.equal(planRes.status, 200, await planRes.clone().text());
  const planBody = await readJson<{ plan: { tracks: Array<{ lessons: Array<{ id: string }> }> } }>(planRes);
  const lessonId = planBody.plan.tracks[0].lessons[0].id;
  assert.ok(lessonId);
  return lessonId;
}

test('Phase 2: two overlapping heartbeats with different keys credit the interval only once (CAS conflict)', async () => {
  const { db, d1 } = createSqliteD1();
  try {
    const user = makeUser('p2-overlap');
    const lessonId = await seedAndGetLessonId(d1, db, user);

    const startRes = await invoke(d1, user, `/api/academy/lessons/${encodeURIComponent(lessonId)}/session/start`, 'POST', {});
    assert.equal(startRes.status, 201, await startRes.clone().text());
    const { sessionId, planId } = await readJson<{ sessionId: string; planId: string }>(startRes);
    assert.equal(planId, 'plan_p2-overlap');

    // Backdate last_heartbeat_at by 45s so elapsed active time is strictly server-observed.
    const fortyFiveSecondsAgo = new Date(Date.now() - 45_000).toISOString();
    db.prepare('UPDATE academy_lesson_sessions SET last_heartbeat_at = ? WHERE id = ?').run(fortyFiveSecondsAgo, sessionId);

    // Pause request A right before its D1 batch so request B reads the exact same stale T0 snapshot first.
    let releaseA!: () => void;
    let unblockA!: () => void;
    const aReachedBatch = new Promise<void>((res) => { releaseA = res; });
    const aMayProceed = new Promise<void>((res) => { unblockA = res; });
    const d1SlowA: D1Database = {
      prepare: (sql) => d1.prepare(sql),
      batch: async (stmts) => {
        releaseA();
        await aMayProceed;
        return d1.batch(stmts);
      },
    };

    const reqA = invoke(d1SlowA, user, `/api/academy/lessons/${encodeURIComponent(lessonId)}/session/heartbeat`, 'POST', {
      sessionId,
      active: true,
      idempotencyKey: 'hb-key-A-1111',
    });
    await aReachedBatch;

    // Request B reads the same T0 snapshot and commits first!
    const resB = await invoke(d1, user, `/api/academy/lessons/${encodeURIComponent(lessonId)}/session/heartbeat`, 'POST', {
      sessionId,
      active: true,
      idempotencyKey: 'hb-key-B-2222',
    });
    assert.equal(resB.status, 200);
    const bodyB = await readJson<{ deltaSeconds: number; progress: { timeSpentSeconds: number } }>(resB);
    assert.ok(bodyB.deltaSeconds >= 45 && bodyB.deltaSeconds <= 47);

    // Now release Request A against the stale T0 snapshot — CAS MUST reject with 409 SESSION_CONFLICT.
    unblockA();
    const resA = await reqA;
    assert.equal(resA.status, 409);
    const bodyA = await readJson<{ code: string; retryable: boolean; progress: { timeSpentSeconds: number } }>(resA);
    assert.equal(bodyA.code, 'SESSION_CONFLICT');
    assert.equal(bodyA.retryable, true);

    // Invariant: progress time equals B's single interval, NOT 2x B!
    const storedProgress = db.prepare('SELECT time_spent_seconds FROM academy_lesson_progress WHERE user_id = ? AND lesson_id = ?')
      .get(user.id, lessonId) as { time_spent_seconds: number };
    assert.equal(storedProgress.time_spent_seconds, bodyB.deltaSeconds);
    assert.equal(bodyA.progress.timeSpentSeconds, bodyB.deltaSeconds);

    // Zero orphaned heartbeat row for rejected request A!
    const hbRows = db.prepare('SELECT idempotency_key FROM academy_session_heartbeats WHERE session_id = ?').all(sessionId) as Array<{ idempotency_key: string }>;
    assert.deepEqual(hbRows.map((r) => r.idempotency_key), ['hb-key-B-2222']);
  } finally {
    db.close();
  }
});

test('Phase 2: replayed identical heartbeat returns deduplicated 200 with zero extra time', async () => {
  const { db, d1 } = createSqliteD1();
  try {
    const user = makeUser('p2-replay');
    const lessonId = await seedAndGetLessonId(d1, db, user);
    const startRes = await invoke(d1, user, `/api/academy/lessons/${encodeURIComponent(lessonId)}/session/start`, 'POST', {});
    assert.equal(startRes.status, 201);
    const { sessionId } = await readJson<{ sessionId: string }>(startRes);
    db.prepare('UPDATE academy_lesson_sessions SET last_heartbeat_at = ? WHERE id = ?')
      .run(new Date(Date.now() - 30_000).toISOString(), sessionId);

    const first = await invoke(d1, user, `/api/academy/lessons/${encodeURIComponent(lessonId)}/session/heartbeat`, 'POST', {
      sessionId,
      active: true,
      idempotencyKey: 'replay-key-0001',
    });
    assert.equal(first.status, 200);
    const firstBody = await readJson<{ deduplicated: boolean; deltaSeconds: number; progress: { timeSpentSeconds: number } }>(first);
    assert.equal(firstBody.deduplicated, false);
    assert.ok(firstBody.deltaSeconds >= 30 && firstBody.deltaSeconds <= 32);

    const replay = await invoke(d1, user, `/api/academy/lessons/${encodeURIComponent(lessonId)}/session/heartbeat`, 'POST', {
      sessionId,
      active: true,
      idempotencyKey: 'replay-key-0001',
    });
    assert.equal(replay.status, 200);
    const replayBody = await readJson<{ deduplicated: boolean; deltaSeconds: number; progress: { timeSpentSeconds: number } }>(replay);
    assert.equal(replayBody.deduplicated, true);
    assert.equal(replayBody.deltaSeconds, 0);
    assert.equal(replayBody.progress.timeSpentSeconds, firstBody.progress.timeSpentSeconds);
  } finally {
    db.close();
  }
});

test('Phase 2: concurrent heartbeat and close never double-count, resurrect closed sessions, or orphan keys', async () => {
  const { db, d1 } = createSqliteD1();
  try {
    const user = makeUser('p2-race-close');
    const lessonId = await seedAndGetLessonId(d1, db, user);
    const startRes = await invoke(d1, user, `/api/academy/lessons/${encodeURIComponent(lessonId)}/session/start`, 'POST', {});
    assert.equal(startRes.status, 201);
    const { sessionId } = await readJson<{ sessionId: string }>(startRes);
    db.prepare('UPDATE academy_lesson_sessions SET last_heartbeat_at = ? WHERE id = ?')
      .run(new Date(Date.now() - 25_000).toISOString(), sessionId);

    // Inject close RIGHT BEFORE heartbeat's CAS batch executes.
    const d1CloseWins = withBeforeBatchHook(d1, () => {
      db.prepare("UPDATE academy_lesson_sessions SET status = 'closed', closed_at = ?, last_idempotency_key = '_close_race' WHERE id = ?")
        .run(new Date().toISOString(), sessionId);
    });

    const hbRes = await invoke(d1CloseWins, user, `/api/academy/lessons/${encodeURIComponent(lessonId)}/session/heartbeat`, 'POST', {
      sessionId,
      active: true,
      idempotencyKey: 'hb-after-close-1',
    });
    assert.equal(hbRes.status, 409);
    const hbBody = await readJson<{ code: string; status: string }>(hbRes);
    assert.equal(hbBody.code, 'SESSION_CLOSED');
    assert.equal(hbBody.status, 'closed');

    // Session must remain closed, zero extra time credited, zero orphaned heartbeat key!
    const sessionRow = db.prepare('SELECT status, accumulated_seconds FROM academy_lesson_sessions WHERE id = ?')
      .get(sessionId) as { status: string; accumulated_seconds: number };
    assert.equal(sessionRow.status, 'closed');
    assert.equal(sessionRow.accumulated_seconds, 0);
    const hbCount = db.prepare('SELECT COUNT(*) AS n FROM academy_session_heartbeats WHERE session_id = ?')
      .get(sessionId) as { n: number };
    assert.equal(hbCount.n, 0);
    const progRow = db.prepare('SELECT time_spent_seconds FROM academy_lesson_progress WHERE user_id = ? AND lesson_id = ?')
      .get(user.id, lessonId) as { time_spent_seconds: number };
    assert.equal(progRow.time_spent_seconds, 0);

    // Calling close again is strictly idempotent
    const closeAgain = await invoke(d1, user, `/api/academy/lessons/${encodeURIComponent(lessonId)}/session/close`, 'POST', {
      sessionId,
      flushActive: true,
      idempotencyKey: 'close-replay-01',
    });
    assert.equal(closeAgain.status, 200);
    const closeAgainBody = await readJson<{ closed: boolean; alreadyClosed: boolean; deltaSeconds: number }>(closeAgain);
    assert.equal(closeAgainBody.closed, true);
    assert.equal(closeAgainBody.alreadyClosed, true);
    assert.equal(closeAgainBody.deltaSeconds, 0);
  } finally {
    db.close();
  }
});

test('Phase 2: close with flushActive credits short (<45s) active session once and preserves completed status', async () => {
  const { db, d1 } = createSqliteD1();
  try {
    const user = makeUser('p2-short-close');
    const lessonId = await seedAndGetLessonId(d1, db, user);
    // Mark lesson already completed to verify session start/heartbeat/close NEVER downgrades it.
    db.prepare(
      "INSERT INTO academy_lesson_progress (user_id, lesson_id, status, completed_at, time_spent_seconds, video_completed, last_score, attempts, updated_at) " +
      "VALUES (?, ?, 'completed', '2026-12-30T00:00:00.000Z', 100, 0, 100, 1, '2026-12-30T00:00:00.000Z')",
    ).run(user.id, lessonId);

    const startRes = await invoke(d1, user, `/api/academy/lessons/${encodeURIComponent(lessonId)}/session/start`, 'POST', {});
    assert.equal(startRes.status, 201);
    const { sessionId, progress: startProgress } = await readJson<{ sessionId: string; progress: { status: string } }>(startRes);
    assert.equal(startProgress.status, 'completed');

    db.prepare('UPDATE academy_lesson_sessions SET last_heartbeat_at = ? WHERE id = ?')
      .run(new Date(Date.now() - 19_000).toISOString(), sessionId);

    const closeRes = await invoke(d1, user, `/api/academy/lessons/${encodeURIComponent(lessonId)}/session/close`, 'POST', {
      sessionId,
      flushActive: true,
      idempotencyKey: 'close-flush-19s',
    });
    assert.equal(closeRes.status, 200);
    const closeBody = await readJson<{ closed: boolean; deltaSeconds: number; progress: { status: string; timeSpentSeconds: number } }>(closeRes);
    assert.equal(closeBody.closed, true);
    assert.ok(closeBody.deltaSeconds >= 19 && closeBody.deltaSeconds <= 21);
    assert.equal(closeBody.progress.status, 'completed');
    assert.equal(closeBody.progress.timeSpentSeconds, 100 + closeBody.deltaSeconds);

    // Replay of close with same idempotencyKey adds zero extra time
    const replayClose = await invoke(d1, user, `/api/academy/lessons/${encodeURIComponent(lessonId)}/session/close`, 'POST', {
      sessionId,
      flushActive: true,
      idempotencyKey: 'close-flush-19s',
    });
    assert.equal(replayClose.status, 200);
    const replayBody = await readJson<{ alreadyClosed: boolean; deltaSeconds: number; progress: { timeSpentSeconds: number } }>(replayClose);
    assert.equal(replayBody.alreadyClosed, true);
    assert.equal(replayBody.deltaSeconds, 0);
    assert.equal(replayBody.progress.timeSpentSeconds, closeBody.progress.timeSpentSeconds);
  } finally {
    db.close();
  }
});

test('Phase 2: inactive-session expiry, pauseAfterFlush, and D1 CAS conflict preserve active-time invariant', async () => {
  const { db, d1 } = createSqliteD1();
  try {
    const user = makeUser('p2-expiry');
    const lessonId = await seedAndGetLessonId(d1, db, user);

    // 1. pauseAfterFlush credits pre-hide time and marks inactive; resuming after gap adds 0s
    const s1 = await readJson<{ sessionId: string }>(
      await invoke(d1, user, `/api/academy/lessons/${encodeURIComponent(lessonId)}/session/start`, 'POST', {}),
    );
    db.prepare('UPDATE academy_lesson_sessions SET last_heartbeat_at = ? WHERE id = ?')
      .run(new Date(Date.now() - 20_000).toISOString(), s1.sessionId);

    const hideRes = await invoke(d1, user, `/api/academy/lessons/${encodeURIComponent(lessonId)}/session/heartbeat`, 'POST', {
      sessionId: s1.sessionId,
      active: true,
      pauseAfterFlush: true,
      idempotencyKey: 'hide-pause-0001',
    });
    assert.equal(hideRes.status, 200);
    const hideBody = await readJson<{ status: string; deltaSeconds: number; progress: { timeSpentSeconds: number } }>(hideRes);
    assert.equal(hideBody.status, 'inactive');
    assert.ok(hideBody.deltaSeconds >= 20 && hideBody.deltaSeconds <= 22);

    // Simulate 120s spent in hidden tab, then resume
    db.prepare('UPDATE academy_lesson_sessions SET last_heartbeat_at = ? WHERE id = ?')
      .run(new Date(Date.now() - 120_000).toISOString(), s1.sessionId);
    const resumeRes = await invoke(d1, user, `/api/academy/lessons/${encodeURIComponent(lessonId)}/session/heartbeat`, 'POST', {
      sessionId: s1.sessionId,
      active: true,
      idempotencyKey: 'resume-0001',
    });
    assert.equal(resumeRes.status, 200);
    const resumeBody = await readJson<{ status: string; deltaSeconds: number; progress: { timeSpentSeconds: number } }>(resumeRes);
    assert.equal(resumeBody.status, 'active');
    assert.equal(resumeBody.deltaSeconds, 0);
    assert.equal(resumeBody.progress.timeSpentSeconds, hideBody.progress.timeSpentSeconds);

    // 2. Inactive > 300s expires the session cleanly with 409 SESSION_EXPIRED
    db.prepare('UPDATE academy_lesson_sessions SET last_heartbeat_at = ? WHERE id = ?')
      .run(new Date(Date.now() - 360_000).toISOString(), s1.sessionId);
    const expiredRes = await invoke(d1, user, `/api/academy/lessons/${encodeURIComponent(lessonId)}/session/heartbeat`, 'POST', {
      sessionId: s1.sessionId,
      active: true,
      idempotencyKey: 'after-expiry-001',
    });
    assert.equal(expiredRes.status, 409);
    const expiredBody = await readJson<{ code: string; status: string }>(expiredRes);
    assert.equal(expiredBody.code, 'SESSION_EXPIRED');
    assert.equal(expiredBody.status, 'expired');

    // 3. Simulated D1 conflict (another worker updates last_idempotency_key before batch) -> 409 SESSION_CONFLICT, 0 extra time, 0 orphan key
    const s2 = await readJson<{ sessionId: string }>(
      await invoke(d1, user, `/api/academy/lessons/${encodeURIComponent(lessonId)}/session/start`, 'POST', {}),
    );
    const beforeConflict = db.prepare('SELECT time_spent_seconds FROM academy_lesson_progress WHERE user_id = ? AND lesson_id = ?')
      .get(user.id, lessonId) as { time_spent_seconds: number };
    db.prepare('UPDATE academy_lesson_sessions SET last_heartbeat_at = ? WHERE id = ?')
      .run(new Date(Date.now() - 15_000).toISOString(), s2.sessionId);

    const d1Conflict = withBeforeBatchHook(d1, () => {
      db.prepare("UPDATE academy_lesson_sessions SET last_idempotency_key = '_other_worker_token' WHERE id = ?")
        .run(s2.sessionId);
    });
    const conflictRes = await invoke(d1Conflict, user, `/api/academy/lessons/${encodeURIComponent(lessonId)}/session/heartbeat`, 'POST', {
      sessionId: s2.sessionId,
      active: true,
      idempotencyKey: 'conflict-key-999',
    });
    assert.equal(conflictRes.status, 409);
    assert.equal((await readJson<{ code: string }>(conflictRes)).code, 'SESSION_CONFLICT');
    const afterConflict = db.prepare('SELECT time_spent_seconds FROM academy_lesson_progress WHERE user_id = ? AND lesson_id = ?')
      .get(user.id, lessonId) as { time_spent_seconds: number };
    assert.equal(afterConflict.time_spent_seconds, beforeConflict.time_spent_seconds);
    const orphanRow = db.prepare('SELECT idempotency_key FROM academy_session_heartbeats WHERE session_id = ? AND idempotency_key = ?')
      .get(s2.sessionId, 'conflict-key-999');
    assert.equal(orphanRow, undefined);

    // 4. Cross-user access is strictly denied (404)
    const otherUser = makeUser('p2-other');
    const otherLessonId = await seedAndGetLessonId(d1, db, otherUser);
    const crossUserHb = await invoke(d1, otherUser, `/api/academy/lessons/${encodeURIComponent(otherLessonId)}/session/heartbeat`, 'POST', {
      sessionId: s2.sessionId,
      active: true,
      idempotencyKey: 'cross-user-key',
    });
    assert.equal(crossUserHb.status, 404);
  } finally {
    db.close();
  }
});

test('Phase 2: clock-skew backward never regresses last_heartbeat_at', async () => {
  const { db, d1 } = createSqliteD1();
  try {
    const user = makeUser('p2-skew');
    const lessonId = await seedAndGetLessonId(d1, db, user);
    const { sessionId } = await readJson<{ sessionId: string }>(
      await invoke(d1, user, `/api/academy/lessons/${encodeURIComponent(lessonId)}/session/start`, 'POST', {}),
    );
    const futureWatermark = new Date(Date.now() + 60_000).toISOString();
    db.prepare('UPDATE academy_lesson_sessions SET last_heartbeat_at = ? WHERE id = ?').run(futureWatermark, sessionId);

    const res = await invoke(d1, user, `/api/academy/lessons/${encodeURIComponent(lessonId)}/session/heartbeat`, 'POST', {
      sessionId,
      active: true,
      idempotencyKey: 'skew-key-0001',
    });
    assert.equal(res.status, 200);
    const body = await readJson<{ deltaSeconds: number }>(res);
    assert.equal(body.deltaSeconds, 0);

    const row = db.prepare('SELECT last_heartbeat_at FROM academy_lesson_sessions WHERE id = ?')
      .get(sessionId) as { last_heartbeat_at: string };
    assert.equal(row.last_heartbeat_at, futureWatermark);
  } finally {
    db.close();
  }
});

test('Phase 3: video metadata verification, switching verified->unverified reset, manipulated time clamping, and expired session rejection', async () => {
  const { db, d1 } = createSqliteD1();
  try {
    const user = makeUser('p3-video');
    const lessonId = await seedAndGetLessonId(d1, db, user);

    // 1. Missing YOUTUBE_API_KEY degrades honestly with zero fabricated videos
    const unconfigured = await invoke(d1, user, '/api/academy/videos?q=recursion');
    assert.equal(unconfigured.status, 200);
    const uncfgBody = await readJson<{ configured: boolean; videos: unknown[]; note: string | null }>(unconfigured);
    assert.equal(uncfgBody.configured, false);
    assert.deepEqual(uncfgBody.videos, []);
    assert.ok(uncfgBody.note && uncfgBody.note.length > 0);

    // Seed verified YouTube Data API metadata for Video A (duration 100s -> 80s required)
    db.prepare(
      'INSERT INTO academy_video_metadata (video_id, source, duration_seconds, title, fetched_at) VALUES (?, ?, ?, ?, ?)',
    ).run('vidVerA1234', 'youtube_api', 100, 'Verified Lesson Video A', new Date().toISOString());

    const startRes = await invoke(d1, user, `/api/academy/lessons/${encodeURIComponent(lessonId)}/session/start`, 'POST', {
      videoId: 'vidVerA1234',
    });
    assert.equal(startRes.status, 201);
    const startBody = await readJson<{
      sessionId: string;
      videoId: string;
      videoWatchedSeconds: number;
      videoDurationSeconds: number | null;
      videoDurationVerified: boolean;
      videoMetadataSource: string;
      videoEvidenceMet: boolean;
    }>(startRes);
    assert.equal(startBody.videoId, 'vidVerA1234');
    assert.equal(startBody.videoWatchedSeconds, 0);
    assert.equal(startBody.videoDurationSeconds, 100);
    assert.equal(startBody.videoDurationVerified, true);
    assert.equal(startBody.videoMetadataSource, 'youtube_api');
    assert.equal(startBody.videoEvidenceMet, false);

    // 2. Manipulated client videoWatchedSeconds (9999) + spoofed shorter duration (10) MUST be bounded by server delta
    db.prepare('UPDATE academy_lesson_sessions SET last_heartbeat_at = ? WHERE id = ?')
      .run(new Date(Date.now() - 25_000).toISOString(), startBody.sessionId);
    const manipulated = await invoke(d1, user, `/api/academy/lessons/${encodeURIComponent(lessonId)}/session/heartbeat`, 'POST', {
      sessionId: startBody.sessionId,
      active: true,
      videoId: 'vidVerA1234',
      videoWatchedSeconds: 9999,
      videoDurationSeconds: 10,
      idempotencyKey: 'p3-manip-1',
    });
    assert.equal(manipulated.status, 200);
    const manipBody = await readJson<{
      deltaSeconds: number;
      videoWatchedSeconds: number;
      videoDurationSeconds: number | null;
      videoDurationVerified: boolean;
      ignoredClientVideoDuration: boolean;
      videoEvidenceMet: boolean;
      progress: { videoCompleted: boolean };
    }>(manipulated);
    assert.equal(manipBody.ignoredClientVideoDuration, true);
    assert.equal(manipBody.videoDurationSeconds, 100);
    assert.equal(manipBody.videoDurationVerified, true);
    assert.ok(manipBody.videoWatchedSeconds <= manipBody.deltaSeconds);
    assert.equal(manipBody.videoEvidenceMet, false);
    assert.equal(manipBody.progress.videoCompleted, false);

    // 3. Switching from verified Video A to UNVERIFIED Video B MUST reset progress & clear verified duration
    db.prepare('UPDATE academy_lesson_sessions SET last_heartbeat_at = ? WHERE id = ?')
      .run(new Date(Date.now() - 15_000).toISOString(), startBody.sessionId);
    const switched = await invoke(d1, user, `/api/academy/lessons/${encodeURIComponent(lessonId)}/session/heartbeat`, 'POST', {
      sessionId: startBody.sessionId,
      active: true,
      videoId: 'vidUnverB56',
      videoWatchedSeconds: 95,
      idempotencyKey: 'p3-switch-b',
    });
    assert.equal(switched.status, 200);
    const switchBody = await readJson<{
      deltaSeconds: number;
      videoId: string;
      videoWatchedSeconds: number;
      videoDurationSeconds: number | null;
      videoDurationVerified: boolean;
      videoMetadataSource: string;
      videoEvidenceMet: boolean;
      progress: { videoCompleted: boolean };
    }>(switched);
    assert.equal(switchBody.videoId, 'vidUnverB56');
    assert.equal(switchBody.videoDurationSeconds, null);
    assert.equal(switchBody.videoDurationVerified, false);
    assert.equal(switchBody.videoMetadataSource, 'unverified');
    assert.equal(switchBody.videoEvidenceMet, false);
    assert.ok(switchBody.videoWatchedSeconds <= switchBody.deltaSeconds);
    assert.equal(switchBody.progress.videoCompleted, false);

    // 4. Switching back to verified Video A starts from 0 and only awards videoCompleted after >= 80% server-bounded watch
    db.prepare('UPDATE academy_lesson_sessions SET last_heartbeat_at = ? WHERE id = ?')
      .run(new Date(Date.now() - 95_000).toISOString(), startBody.sessionId);
    const verifiedComplete = await invoke(d1, user, `/api/academy/lessons/${encodeURIComponent(lessonId)}/session/heartbeat`, 'POST', {
      sessionId: startBody.sessionId,
      active: true,
      videoId: 'vidVerA1234',
      videoWatchedSeconds: 85,
      idempotencyKey: 'p3-complete-a',
    });
    assert.equal(verifiedComplete.status, 200);
    const completeBody = await readJson<{
      videoId: string;
      videoWatchedSeconds: number;
      videoDurationVerified: boolean;
      videoEvidenceMet: boolean;
      progress: { videoCompleted: boolean };
    }>(verifiedComplete);
    assert.equal(completeBody.videoId, 'vidVerA1234');
    assert.equal(completeBody.videoDurationVerified, true);
    assert.equal(completeBody.videoWatchedSeconds, 85);
    assert.equal(completeBody.videoEvidenceMet, true);
    assert.equal(completeBody.progress.videoCompleted, true);

    // 5. Expired session rejects video heartbeat with 409 SESSION_EXPIRED
    db.prepare('UPDATE academy_lesson_sessions SET last_heartbeat_at = ? WHERE id = ?')
      .run(new Date(Date.now() - 360_000).toISOString(), startBody.sessionId);
    const expiredHb = await invoke(d1, user, `/api/academy/lessons/${encodeURIComponent(lessonId)}/session/heartbeat`, 'POST', {
      sessionId: startBody.sessionId,
      active: true,
      videoId: 'vidVerA1234',
      videoWatchedSeconds: 99,
      idempotencyKey: 'p3-expired-hb',
    });
    assert.equal(expiredHb.status, 409);
    assert.equal((await readJson<{ code: string }>(expiredHb)).code, 'SESSION_EXPIRED');
  } finally {
    db.close();
  }
});

test('Phase 4: account A -> account B isolation and failed regeneration preserves old active plan while keeping saved profile', async () => {
  const { db, d1 } = createSqliteD1();
  const originalFetch = globalThis.fetch;
  try {
    const userA = makeUser('p4-account-a');
    const userB = makeUser('p4-account-b');
    userB.username = 'academy-b';
    userB.email = 'academy-b@example.test';
    db.prepare(
      'INSERT INTO users (id,username,email,display_name,created_at,updated_at) VALUES (?,?,?,?,?,?)',
    ).run(userB.id, userB.username, userB.email, 'Account B', userB.created_at, userB.updated_at);

    // Seed Account A with profile, active plan, progress, and mentor message
    const lessonA = await seedAndGetLessonId(d1, db, userA);
    await invoke(d1, userA, `/api/academy/lessons/${encodeURIComponent(lessonA)}/progress`, 'POST', {
      status: 'in_progress',
    });
    await invoke(d1, userA, '/api/academy/mentor/ask', 'POST', {
      mode: 'explain',
      prompt: 'Account A private question about loops',
    });

    // Account B has NO profile and NO plan -> overview & plan must return completely empty/isolated state
    const overviewB = await readJson<{
      profile: unknown;
      progress: Record<string, unknown>;
      mastery: Record<string, unknown>;
      recentMentor: unknown[];
      recommendations: { totalPlanLessons: number };
    }>(await invoke(d1, userB, '/api/academy/overview'));
    assert.equal(overviewB.profile, null);
    assert.deepEqual(overviewB.progress, {});
    assert.deepEqual(overviewB.mastery, {});
    assert.deepEqual(overviewB.recentMentor, []);
    assert.equal(overviewB.recommendations.totalPlanLessons, 0);

    const planB = await readJson<{ plan: null }>(await invoke(d1, userB, '/api/academy/plan'));
    assert.equal(planB.plan, null);

    // Update Account A's preferences via PUT /api/academy/profile (separate from generation)
    const beforePlan = await readJson<{ plan: { id: string; version: number; createdAt: string } }>(
      await invoke(d1, userA, '/api/academy/plan'),
    );
    const updatedProfileRes = await invoke(d1, userA, '/api/academy/profile', 'PUT', {
      experienceLevel: 'advanced',
      knownLanguages: ['python', 'sql'],
      targetLanguages: ['rust'],
      goalId: 'python-zero',
      customGoal: 'Systems programming in Rust',
      pace: 'intensive',
      dailyMinutes: 120,
      explanationStyle: 'concise_technical',
    });
    assert.equal(updatedProfileRes.status, 200);
    const updatedProfile = (await readJson<{ profile: { userId: string; customGoal: string; updatedAt: string } }>(updatedProfileRes)).profile;
    assert.equal(updatedProfile.userId, userA.id);
    assert.equal(updatedProfile.customGoal, 'Systems programming in Rust');

    // Simulate failed plan generation -> old active plan MUST stay intact, profile MUST stay saved
    globalThis.fetch = async () => new Response('upstream failure', { status: 502 });
    const failedGen = await invoke(d1, userA, '/api/academy/plan/generate', 'POST', {
      focus: 'Systems programming in Rust',
    }, {
      ACADEMY_AI_PROVIDER: 'gemini',
      ACADEMY_AI_MODEL: 'gemini-test-model',
      ACADEMY_AI_API_KEY: 'test-key',
    });
    assert.equal(failedGen.status, 502);

    const afterOverviewA = await readJson<{ profile: { customGoal: string; updatedAt: string } }>(
      await invoke(d1, userA, '/api/academy/overview'),
    );
    const afterPlanA = await readJson<{ plan: { id: string; version: number; createdAt: string } }>(
      await invoke(d1, userA, '/api/academy/plan'),
    );
    assert.equal(afterOverviewA.profile.customGoal, 'Systems programming in Rust');
    assert.equal(afterPlanA.plan.id, beforePlan.plan.id);
    assert.equal(afterPlanA.plan.version, beforePlan.plan.version);
    assert.ok(Date.parse(afterOverviewA.profile.updatedAt) >= Date.parse(afterPlanA.plan.createdAt));

    // Account B still sees zero data from Account A
    const planBAgain = await readJson<{ plan: null }>(await invoke(d1, userB, '/api/academy/plan'));
    assert.equal(planBAgain.plan, null);
  } finally {
    globalThis.fetch = originalFetch;
    db.close();
  }
});

// ---------------------------------------------------------------------------
// Phase 5: Complete AI Curriculum Version History
// ---------------------------------------------------------------------------

function makePhase5RawV3Plan(title: string, lessonTitlePrefix: string, secretMarker: string) {
  const makeLesson = (idx: number) => ({
    key: `p5-lesson-${idx}`,
    title: `${lessonTitlePrefix} ${idx}`,
    stage: 'foundation',
    difficulty: 'beginner',
    estimatedMinutes: 20,
    prerequisiteKeys: idx > 1 ? [`p5-lesson-${idx - 1}`] : [],
    objectives: [
      'Understand strict version isolation in generated plans.',
      'Verify server-authoritative completion checkpoints.',
    ],
    explanation:
      'Every generated plan stores its own version, private profile snapshot, and unique plan-scoped lesson IDs so progress never merges across versions by title.',
    codeLanguage: 'python',
    codeTitle: 'Lesson example',
    code: 'def greet(name):\n    return f"Hello, {name}"',
    walkthrough: ['Define the greeting function.', 'Return the formatted greeting string.'],
    concepts: ['functions', 'isolation'],
    videoSearchQuery: 'python functions tutorial',
    exercise: {
      kind: 'coding',
      title: `Coding Lab ${idx}`,
      prompt: 'Write a greet(name) function.',
      language: 'python',
      starterCode: 'def greet(name):\n    pass',
      expectedBehavior: 'Returns Hello, followed by the name.',
      solution: `def greet(name): return "${secretMarker}_SOLUTION_${idx}_" + name`,
      tests: [
        { name: 'public test', expression: 'greet("Ada")', expected: 'Hello, Ada', visibility: 'public' },
        { name: `${secretMarker}_PRIVATE_TEST_${idx}`, expression: 'greet("Grace")', expected: 'Hello, Grace', visibility: 'private' },
      ],
      hints: ['Use an f-string or string concatenation.'],
      rubric: ['Returns expected greeting format.'],
    },
    checkpoint: {
      title: `Checkpoint ${idx}`,
      maxAttemptsPerWindow: 3,
      retryCooldownMinutes: 10,
      questions: [
        {
          id: `q1`,
          prompt: 'Why are lesson IDs scoped to their plan version?',
          options: [
            'So progress is never merged across unrelated plans by title',
            'So CSS colors match each lesson title',
            'To bypass authentication checks',
            'To delete archived plans automatically',
          ],
          answerIndex: 0,
          explanation: `${secretMarker}_CP_EXPL_${idx}_A`,
        },
        {
          id: `q2`,
          prompt: 'What happens when an archived curriculum version is restored?',
          options: [
            'The server calls AI to regenerate all lessons',
            'The server atomically switches status flags without regenerating',
            'All older progress rows are wiped out',
            'Multiple plans become active simultaneously',
          ],
          answerIndex: 1,
          explanation: `${secretMarker}_CP_EXPL_${idx}_B`,
        },
      ],
    },
  });

  return {
    schemaVersion: 3,
    title,
    summary: `Complete curriculum summary for ${title} with strict version history.`,
    targetOutcome: 'Master version-isolated learning paths.',
    estimatedWeeks: 6,
    tracks: [
      {
        name: 'Python Foundations',
        paradigm: 'multi-paradigm',
        difficulty: 'beginner',
        summary: 'Core Python language track.',
        ecosystem: 'Python 3',
        lessons: [makeLesson(1), makeLesson(2), makeLesson(3), makeLesson(4)],
      },
    ],
  };
}

function makePhase5RawV2Plan(title: string, secretMarker: string) {
  const base = makePhase5RawV3Plan(title, 'Identical Title Lesson', secretMarker);
  return {
    ...base,
    schemaVersion: 2,
    tracks: base.tracks.map((track) => ({
      ...track,
      lessons: track.lessons.map(({ checkpoint: _cp, ...rest }) => rest),
    })),
  };
}

function makePhase5RawV1Plan(title: string, secretMarker: string) {
  const makeLesson = (idx: number) => ({
    key: `v1-lesson-${idx}`,
    title: `Identical Title Lesson ${idx}`,
    stage: 'foundation',
    difficulty: 'beginner',
    estimatedMinutes: 15,
    prerequisiteKeys: [],
    objectives: ['Understand legacy v1 plan storage.', 'Inspect safely without leaking answer keys.'],
    explanation:
      'Legacy schema v1 plans omitted the discriminated exercise wrapper and checkpoint object, yet must remain inspectable and restorable in read-compatible mode.',
    codeLanguage: 'python',
    codeTitle: 'Legacy example',
    code: 'print("v1")',
    walkthrough: ['Run the print call.', 'Inspect the output.'],
    concepts: ['legacy'],
    videoSearchQuery: 'python basics',
    exerciseKind: 'mcq',
    question: 'Which statement describes legacy schema v1 compatibility?',
    options: [
      'Archived v1 plans remain readable and restorable',
      'Archived v1 plans must be deleted on upgrade',
      'Answer keys are exposed in browser responses',
      'Titles merge progress from v2 automatically',
    ],
    answerIndex: 0,
    answerExplanation: `${secretMarker}_V1_PRIVATE_EXPLANATION_${idx}`,
    hints: ['Check how archived plans are parsed on restore.'],
    evaluationCriteria: ['Identifies v1 compatibility rule.'],
    expectedOutputHint: `${secretMarker}_V1_PRIVATE_HINT_${idx}`,
    starterCode: '',
  });
  return {
    schemaVersion: 1,
    title,
    summary: 'Legacy schema v1 curriculum stored before v2 and v3 checkpoints.',
    targetOutcome: 'Verify backwards compatibility for archived versions.',
    estimatedWeeks: 4,
    tracks: [
      {
        name: 'Legacy Python',
        paradigm: 'imperative',
        difficulty: 'beginner',
        summary: 'Legacy v1 track.',
        ecosystem: 'Python 3',
        lessons: [makeLesson(1), makeLesson(2), makeLesson(3), makeLesson(4)],
      },
    ],
  };
}

function mockGeminiPlanFetch(rawPlan: unknown) {
  return async () =>
    new Response(
      JSON.stringify({
        candidates: [{ content: { parts: [{ text: JSON.stringify(rawPlan) }] } }],
      }),
      { status: 200, headers: { 'content-type': 'application/json' } },
    );
}

const PHASE5_AI_ENV = {
  ACADEMY_AI_PROVIDER: 'gemini',
  ACADEMY_AI_MODEL: 'gemini-test-model',
  ACADEMY_AI_API_KEY: 'test-key',
};

test('Phase 5: Academy history and plan generation remain usable while optional migration 0034 profile snapshots are pending', async () => {
  const migrationsBefore0034 = MIGRATIONS.filter((f) => f !== '0034_academy_plan_profile_snapshot.sql');
  const { db, d1 } = createSqliteD1(migrationsBefore0034);
  const originalFetch = globalThis.fetch;
  try {
    const user = makeUser('p5-mig-pending');
    db.prepare('INSERT INTO users (id,username,email,display_name,created_at,updated_at) VALUES (?,?,?,?,?,?)')
      .run(user.id, user.username, user.email, user.display_name, user.created_at, user.updated_at);
    db.prepare(
      'INSERT INTO academy_generated_plans (id,user_id,version,status,title,summary,target_outcome,estimated_weeks,plan_json,provider,model,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?)',
    ).run(
      'plan_without_profile_snapshot',
      user.id,
      1,
      'active',
      'Legacy curriculum',
      'Saved before profile snapshot migration.',
      'Keep learning history accessible.',
      4,
      '{}',
      'test',
      null,
      '2026-12-26T00:00:00.000Z',
      '2026-12-26T00:00:00.000Z',
    );

    const res = await invoke(d1, user, '/api/academy/plan/history');
    assert.equal(res.status, 200, await res.clone().text());
    const body = await readJson<{ plans: Array<{ id: string; profileSnapshot: unknown }> }>(res);
    assert.equal(body.plans.length, 1);
    assert.equal(body.plans[0].id, 'plan_without_profile_snapshot');
    assert.equal(body.plans[0].profileSnapshot, null);

    const profileRes = await invoke(d1, user, '/api/academy/profile', 'PUT', {
      experienceLevel: 'beginner',
      knownLanguages: [],
      targetLanguages: ['python'],
      goalId: 'python-zero',
      customGoal: 'Build a complete Python project',
      pace: 'steady',
      dailyMinutes: 45,
      explanationStyle: 'step_by_step',
    });
    assert.equal(profileRes.status, 200, await profileRes.clone().text());

    // Generation must retry without the optional column instead of turning the
    // whole feature off while production D1 is awaiting migration 0034.
    globalThis.fetch = mockGeminiPlanFetch(
      makePhase5RawV3Plan('Generated without optional snapshot', 'Legacy-compatible lesson', 'NO_SNAPSHOT'),
    );
    const generated = await invoke(d1, user, '/api/academy/plan/generate', 'POST', {}, PHASE5_AI_ENV);
    assert.equal(generated.status, 201, await generated.clone().text());
    const generatedBody = await readJson<{ plan: { id: string; version: number } }>(generated);
    assert.equal(generatedBody.plan.version, 2);

    const reloaded = await invoke(d1, user, '/api/academy/plan/history');
    assert.equal(reloaded.status, 200, await reloaded.clone().text());
    const reloadedBody = await readJson<{ plans: Array<{ id: string; profileSnapshot: unknown }> }>(reloaded);
    const generatedVersion = reloadedBody.plans.find((plan) => plan.id === generatedBody.plan.id);
    assert.ok(generatedVersion, 'Generated version must remain in history without migration 0034');
    assert.equal(generatedVersion.profileSnapshot, null);
  } finally {
    globalThis.fetch = originalFetch;
    db.close();
  }
});

test('Phase 5: version history records private profile snapshots, preserves legacy null snapshots, sanitizes inspect, restores without AI, and isolates progress by exact lesson ID', async () => {
  const { db, d1 } = createSqliteD1();
  const originalFetch = globalThis.fetch;
  try {
    const user = makeUser('p5-lifecycle');
    db.prepare('INSERT INTO users (id,username,email,display_name,created_at,updated_at) VALUES (?,?,?,?,?,?)')
      .run(user.id, user.username, user.email, user.display_name, user.created_at, user.updated_at);

    // Save initial profile -> Generate Plan v1
    await invoke(d1, user, '/api/academy/profile', 'PUT', {
      experienceLevel: 'beginner',
      knownLanguages: ['html'],
      targetLanguages: ['python'],
      goalId: 'python-zero',
      customGoal: 'Initial Python path',
      pace: 'relaxed',
      dailyMinutes: 30,
      explanationStyle: 'step_by_step',
    });

    globalThis.fetch = mockGeminiPlanFetch(
      makePhase5RawV3Plan('Version One Plan', 'Identical Title Lesson', 'SECRET_V1'),
    );
    const gen1Res = await invoke(d1, user, '/api/academy/plan/generate', 'POST', {}, PHASE5_AI_ENV);
    assert.equal(gen1Res.status, 201, await gen1Res.clone().text());
    const gen1 = await readJson<{ plan: { id: string; version: number; tracks: Array<{ lessons: Array<{ id: string; title: string }> }> } }>(gen1Res);
    const v1Id = gen1.plan.id;
    const v1Lesson1Id = gen1.plan.tracks[0].lessons[0].id;

    // Study lesson 1 in v1 (record active progress + start an active study session)
    const p1Res = await invoke(d1, user, `/api/academy/lessons/${encodeURIComponent(v1Lesson1Id)}/progress`, 'POST', {
      status: 'in_progress',
    });
    assert.equal(p1Res.status, 200, await p1Res.clone().text());
    const sessionStartRes = await invoke(d1, user, `/api/academy/lessons/${encodeURIComponent(v1Lesson1Id)}/session/start`, 'POST', {});
    assert.equal(sessionStartRes.status, 201);
    const { sessionId: v1SessionId } = await readJson<{ sessionId: string }>(sessionStartRes);

    // Update profile -> Generate Plan v2 with IDENTICAL lesson titles
    await invoke(d1, user, '/api/academy/profile', 'PUT', {
      experienceLevel: 'advanced',
      knownLanguages: ['python', 'sql'],
      targetLanguages: ['rust', 'python'],
      goalId: 'python-zero',
      customGoal: 'Advanced architecture path',
      pace: 'intensive',
      dailyMinutes: 90,
      explanationStyle: 'concise_technical',
    });

    globalThis.fetch = mockGeminiPlanFetch(
      makePhase5RawV3Plan('Version Two Plan', 'Identical Title Lesson', 'SECRET_V2'),
    );
    const gen2Res = await invoke(d1, user, '/api/academy/plan/generate', 'POST', {}, PHASE5_AI_ENV);
    assert.equal(gen2Res.status, 201, await gen2Res.clone().text());
    const gen2 = await readJson<{ plan: { id: string; version: number; tracks: Array<{ lessons: Array<{ id: string; title: string }> }> } }>(gen2Res);
    const v2Id = gen2.plan.id;
    const v2Lesson1Id = gen2.plan.tracks[0].lessons[0].id;
    assert.notEqual(v1Lesson1Id, v2Lesson1Id);
    assert.equal(gen1.plan.tracks[0].lessons[0].title, gen2.plan.tracks[0].lessons[0].title);

    // Before studying v2, verify v2 starts with 0 progress even though titles match v1 identically
    const preInspectV2 = await readJson<{ progressSummary: { lessonsWithProgressCount: number } }>(
      await invoke(d1, user, `/api/academy/plan/${encodeURIComponent(v2Id)}`),
    );
    assert.equal(preInspectV2.progressSummary.lessonsWithProgressCount, 0);

    // Study lesson 1 in v2 (same title as v1's lesson 1, distinct plan-scoped ID!)
    const p2Res = await invoke(d1, user, `/api/academy/lessons/${encodeURIComponent(v2Lesson1Id)}/progress`, 'POST', {
      status: 'in_progress',
    });
    assert.equal(p2Res.status, 200, await p2Res.clone().text());

    // Insert a legacy historical row with NULL profile_snapshot_json to confirm honesty
    db.prepare(
      "INSERT INTO academy_generated_plans (id, user_id, version, schema_version, status, title, summary, target_outcome, estimated_weeks, plan_json, profile_snapshot_json, provider, model, created_at, updated_at) " +
      "VALUES (?, ?, 99, 1, 'archived', 'Legacy v0 Plan', 'Historical plan before snapshots.', 'Check compat.', 4, ?, NULL, 'legacy', NULL, '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z')",
    ).run('plan_legacy_v0', user.id, JSON.stringify(makePhase5RawV1Plan('Legacy v0 Plan', 'SECRET_LEGACY_V1')));

    // Check history endpoint metadata, snapshots, counts, and strict no-secret rule
    const historyRes = await invoke(d1, user, '/api/academy/plan/history');
    assert.equal(historyRes.status, 200, await historyRes.clone().text());
    const historyText = await historyRes.text();
    assert.equal(historyText.includes('SECRET_V1'), false);
    assert.equal(historyText.includes('SECRET_V2'), false);
    assert.equal(historyText.includes('SECRET_LEGACY_V1'), false);
    const historyBody = JSON.parse(historyText) as {
      plans: Array<{
        id: string;
        version: number;
        status: string;
        tracksCount: number;
        lessonsCount: number;
        lessonsWithProgressCount: number;
        profileSnapshot: { customGoal: string; pace: string; dailyMinutes: number; explanationStyle: string } | null;
      }>;
    };
    assert.equal(historyBody.plans.length, 3);
    const hV2 = historyBody.plans.find((p) => p.id === v2Id)!;
    const hV1 = historyBody.plans.find((p) => p.id === v1Id)!;
    const hV0 = historyBody.plans.find((p) => p.id === 'plan_legacy_v0')!;
    assert.equal(hV2.status, 'active');
    assert.equal(hV2.tracksCount, 1);
    assert.equal(hV2.lessonsCount, 4);
    assert.equal(hV2.lessonsWithProgressCount, 1);
    assert.equal(hV2.profileSnapshot?.customGoal, 'Advanced architecture path');
    assert.equal(hV2.profileSnapshot?.pace, 'intensive');
    assert.equal(hV2.profileSnapshot?.dailyMinutes, 90);
    assert.equal(hV1.status, 'archived');
    assert.equal(hV1.lessonsWithProgressCount, 1);
    assert.equal(hV1.profileSnapshot?.customGoal, 'Initial Python path');
    assert.equal(hV1.profileSnapshot?.pace, 'relaxed');
    assert.equal(hV0.profileSnapshot, null);

    // Inspect archived v1 WITHOUT activating it -> zero private secrets leaked!
    const inspectRes = await invoke(d1, user, `/api/academy/plan/${encodeURIComponent(v1Id)}`);
    assert.equal(inspectRes.status, 200, await inspectRes.clone().text());
    const inspectText = await inspectRes.text();
    assert.equal(inspectText.includes('SECRET_V1_SOLUTION'), false);
    assert.equal(inspectText.includes('SECRET_V1_PRIVATE_TEST'), false);
    assert.equal(inspectText.includes('SECRET_V1_CP_EXPL'), false);
    const inspectBody = JSON.parse(inspectText) as {
      status: string;
      plan: { id: string };
      progressSummary: { lessonsWithProgressCount: number };
      lessonProgress: Record<string, { status: string }>;
    };
    assert.equal(inspectBody.status, 'archived');
    assert.equal(inspectBody.plan.id, v1Id);
    assert.equal(inspectBody.progressSummary.lessonsWithProgressCount, 1);
    assert.ok(inspectBody.lessonProgress[v1Lesson1Id]);
    assert.equal(inspectBody.lessonProgress[v2Lesson1Id], undefined);

    // Confirm active plan is still v2 after read-only inspect
    const stillActive = await readJson<{ plan: { id: string } }>(await invoke(d1, user, '/api/academy/plan'));
    assert.equal(stillActive.plan.id, v2Id);

    // Restore archived v1 — AI fetch MUST NEVER be called!
    globalThis.fetch = async () => {
      throw new Error('AI fetch must NOT be called when restoring a plan version!');
    };
    const restoreV1Res = await invoke(d1, user, `/api/academy/plan/${encodeURIComponent(v1Id)}/restore`, 'POST');
    assert.equal(restoreV1Res.status, 200, await restoreV1Res.clone().text());
    const restoreV1 = await readJson<{
      restored: boolean;
      alreadyActive: boolean;
      plan: { id: string; version: number };
      restoredLessonProgress: { lessonsWithProgressCount: number };
      message: string;
    }>(restoreV1Res);
    assert.equal(restoreV1.restored, true);
    assert.equal(restoreV1.alreadyActive, false);
    assert.equal(restoreV1.plan.id, v1Id);
    assert.equal(restoreV1.restoredLessonProgress.lessonsWithProgressCount, 1);
    assert.match(restoreV1.message, /without regenerating it with AI/i);
    assert.match(restoreV1.message, /never merged by title/i);

    // Active session from before restore was atomically closed
    const sessAfter = db.prepare('SELECT status FROM academy_lesson_sessions WHERE id = ?').get(v1SessionId) as { status: string };
    assert.equal(sessAfter.status, 'closed');

    // Single-active-plan invariant holds in D1
    const activeRows = db.prepare("SELECT id FROM academy_generated_plans WHERE user_id = ? AND status = 'active'").all(user.id) as Array<{ id: string }>;
    assert.deepEqual(activeRows.map((r) => r.id), [v1Id]);

    // Idempotent restore of already-active v1 returns 200 with alreadyActive=true
    const restoreAgain = await readJson<{ restored: boolean; alreadyActive: boolean }>(
      await invoke(d1, user, `/api/academy/plan/${encodeURIComponent(v1Id)}/restore`, 'POST'),
    );
    assert.equal(restoreAgain.restored, false);
    assert.equal(restoreAgain.alreadyActive, true);

    // Progress in v2 was NEVER deleted or merged into v1 — restoring v2 brings v2 progress back cleanly!
    const restoreV2 = await readJson<{ restored: boolean; plan: { id: string }; restoredLessonProgress: { lessonsWithProgressCount: number } }>(
      await invoke(d1, user, `/api/academy/plan/${encodeURIComponent(v2Id)}/restore`, 'POST'),
    );
    assert.equal(restoreV2.restored, true);
    assert.equal(restoreV2.plan.id, v2Id);
    assert.equal(restoreV2.restoredLessonProgress.lessonsWithProgressCount, 1);
    const v1ProgRow = db.prepare('SELECT status FROM academy_lesson_progress WHERE user_id = ? AND lesson_id = ?').get(user.id, v1Lesson1Id) as { status: string } | undefined;
    const v2ProgRow = db.prepare('SELECT status FROM academy_lesson_progress WHERE user_id = ? AND lesson_id = ?').get(user.id, v2Lesson1Id) as { status: string } | undefined;
    assert.equal(v1ProgRow?.status, 'in_progress');
    assert.equal(v2ProgRow?.status, 'in_progress');
  } finally {
    globalThis.fetch = originalFetch;
    db.close();
  }
});

test('Phase 5: archived v1 and v2 plans remain inspectable and restorable without leaking secrets', async () => {
  const { db, d1 } = createSqliteD1();
  const originalFetch = globalThis.fetch;
  try {
    globalThis.fetch = async () => {
      throw new Error('AI must not be called for v1/v2 inspect or restore.');
    };
    const user = makeUser('p5-compat');
    db.prepare('INSERT INTO users (id,username,email,display_name,created_at,updated_at) VALUES (?,?,?,?,?,?)')
      .run(user.id, user.username, user.email, user.display_name, user.created_at, user.updated_at);

    db.prepare(
      "INSERT INTO academy_generated_plans (id, user_id, version, schema_version, status, title, summary, target_outcome, estimated_weeks, plan_json, profile_snapshot_json, provider, model, created_at, updated_at) " +
      "VALUES (?, ?, 1, 1, 'archived', 'V1 Plan', 'Legacy v1.', 'Compat.', 4, ?, NULL, 'legacy', NULL, '2026-12-01T00:00:00.000Z', '2026-12-01T00:00:00.000Z')",
    ).run('plan_v1_compat', user.id, JSON.stringify(makePhase5RawV1Plan('V1 Plan', 'V1_SECRET')));

    db.prepare(
      "INSERT INTO academy_generated_plans (id, user_id, version, schema_version, status, title, summary, target_outcome, estimated_weeks, plan_json, profile_snapshot_json, provider, model, created_at, updated_at) " +
      "VALUES (?, ?, 2, 2, 'active', 'V2 Plan', 'Legacy v2.', 'Compat.', 5, ?, NULL, 'gemini', 'gemini-old', '2026-12-02T00:00:00.000Z', '2026-12-02T00:00:00.000Z')",
    ).run('plan_v2_compat', user.id, JSON.stringify(makePhase5RawV2Plan('V2 Plan', 'V2_SECRET')));

    // Inspect v1: zero private answer keys or explanations leaked
    const inspectV1Res = await invoke(d1, user, '/api/academy/plan/plan_v1_compat');
    assert.equal(inspectV1Res.status, 200, await inspectV1Res.clone().text());
    const inspectV1Text = await inspectV1Res.text();
    assert.equal(inspectV1Text.includes('V1_SECRET_V1_PRIVATE_EXPLANATION'), false);
    assert.equal(inspectV1Text.includes('V1_SECRET_V1_PRIVATE_HINT'), false);
    assert.equal(inspectV1Text.includes('mcqAnswerIndex'), false);

    // Restore v1 -> succeeds cleanly with schemaVersion 1
    const restoreV1Res = await invoke(d1, user, '/api/academy/plan/plan_v1_compat/restore', 'POST');
    assert.equal(restoreV1Res.status, 200, await restoreV1Res.clone().text());
    const restoreV1Text = await restoreV1Res.text();
    assert.equal(restoreV1Text.includes('V1_SECRET_V1_PRIVATE_EXPLANATION'), false);
    assert.equal(JSON.parse(restoreV1Text).plan.schemaVersion, 1);

    // Restore v2 -> succeeds cleanly with schemaVersion 2 and zero leaked secrets
    const restoreV2Res = await invoke(d1, user, '/api/academy/plan/plan_v2_compat/restore', 'POST');
    assert.equal(restoreV2Res.status, 200, await restoreV2Res.clone().text());
    const restoreV2Text = await restoreV2Res.text();
    assert.equal(restoreV2Text.includes('V2_SECRET_SOLUTION'), false);
    assert.equal(restoreV2Text.includes('V2_SECRET_PRIVATE_TEST'), false);
    assert.equal(JSON.parse(restoreV2Text).plan.schemaVersion, 2);
  } finally {
    globalThis.fetch = originalFetch;
    db.close();
  }
});

test('Phase 5: concurrent generation, concurrent restore, corrupted restore failure, and cross-user authorization are strictly safe', async () => {
  const { db, d1 } = createSqliteD1();
  const originalFetch = globalThis.fetch;
  try {
    const userA = makeUser('p5-owner-a');
    const userB = makeUser('p5-other-b');
    userB.username = 'p5-other-b';
    userB.email = 'p5-other-b@example.test';
    db.prepare('INSERT INTO users (id,username,email,display_name,created_at,updated_at) VALUES (?,?,?,?,?,?)')
      .run(userA.id, userA.username, userA.email, 'Owner A', userA.created_at, userA.updated_at);
    db.prepare('INSERT INTO users (id,username,email,display_name,created_at,updated_at) VALUES (?,?,?,?,?,?)')
      .run(userB.id, userB.username, userB.email, 'Other B', userB.created_at, userB.updated_at);

    await invoke(d1, userA, '/api/academy/profile', 'PUT', {
      experienceLevel: 'beginner',
      knownLanguages: [],
      targetLanguages: ['python'],
      goalId: 'python-zero',
      customGoal: 'Concurrent test',
      pace: 'steady',
      dailyMinutes: 45,
      explanationStyle: 'step_by_step',
    });

    // 1. Concurrent generation: two simultaneous generates still leave strictly 1 active plan
    globalThis.fetch = mockGeminiPlanFetch(
      makePhase5RawV3Plan('Concurrent Plan', 'Concurrent Lesson', 'CONC_SECRET'),
    );
    const [g1, g2] = await Promise.all([
      invoke(d1, userA, '/api/academy/plan/generate', 'POST', {}, PHASE5_AI_ENV),
      invoke(d1, userA, '/api/academy/plan/generate', 'POST', {}, PHASE5_AI_ENV),
    ]);
    assert.ok([201, 409].includes(g1.status));
    assert.ok([201, 409].includes(g2.status));
    assert.equal(g1.status === 201 || g2.status === 201, true);
    const activeAfterGen = db.prepare("SELECT id, version FROM academy_generated_plans WHERE user_id = ? AND status = 'active'").all(userA.id) as Array<{ id: string; version: number }>;
    assert.equal(activeAfterGen.length, 1);

    const allPlans = db.prepare("SELECT id, status FROM academy_generated_plans WHERE user_id = ? ORDER BY version ASC").all(userA.id) as Array<{ id: string; status: string }>;
    const archivedPlanId = allPlans.find((p) => p.status === 'archived')?.id;
    const activePlanId = activeAfterGen[0].id;
    assert.ok(archivedPlanId);

    // 2. Concurrent restore race: another update archives/activates before batch executes
    const d1Race = withBeforeBatchHook(d1, () => {
      db.prepare("UPDATE academy_generated_plans SET status = 'archived' WHERE user_id = ? AND status = 'active'").run(userA.id);
      db.prepare("UPDATE academy_generated_plans SET status = 'active' WHERE id = ? AND user_id = ?").run(archivedPlanId, userA.id);
    });
    const raceRes = await invoke(d1Race, userA, `/api/academy/plan/${encodeURIComponent(archivedPlanId)}/restore`, 'POST');
    assert.equal(raceRes.status, 200);
    const raceBody = await readJson<{ alreadyActive: boolean; status: string }>(raceRes);
    assert.equal(raceBody.alreadyActive, true);
    assert.equal(raceBody.status, 'active');

    // Switch back cleanly and test corrupt plan restore leaves active plan untouched
    db.prepare(
      "INSERT INTO academy_generated_plans (id, user_id, version, schema_version, status, title, summary, target_outcome, estimated_weeks, plan_json, profile_snapshot_json, provider, model, created_at, updated_at) " +
      "VALUES ('plan_corrupt_p5', ?, 99, 3, 'archived', 'Corrupt Plan', 'Broken JSON.', 'Fail safely.', 2, '{broken-json', NULL, 'gemini', 'x', '2026-12-30T00:00:00.000Z', '2026-12-30T00:00:00.000Z')",
    ).run(userA.id);
    const corruptRes = await invoke(d1, userA, '/api/academy/plan/plan_corrupt_p5/restore', 'POST');
    assert.equal(corruptRes.status, 422);
    const corruptBody = await readJson<{ code: string }>(corruptRes);
    assert.equal(corruptBody.code, 'PLAN_UNRESTORABLE');
    const activeStill = db.prepare("SELECT id FROM academy_generated_plans WHERE user_id = ? AND status = 'active'").all(userA.id) as Array<{ id: string }>;
    assert.equal(activeStill.length, 1);

    // 3. Cross-user authorization: User B cannot list, inspect, or restore User A's plans
    const histB = await readJson<{ plans: unknown[] }>(await invoke(d1, userB, '/api/academy/plan/history'));
    assert.deepEqual(histB.plans, []);
    const inspectCross = await invoke(d1, userB, `/api/academy/plan/${encodeURIComponent(activePlanId)}`);
    assert.equal(inspectCross.status, 404);
    const restoreCross = await invoke(d1, userB, `/api/academy/plan/${encodeURIComponent(activePlanId)}/restore`, 'POST');
    assert.equal(restoreCross.status, 404);
    // Confirm User A's active plan was untouched by User B's restore attempt
    const activeAfterCross = db.prepare("SELECT id FROM academy_generated_plans WHERE user_id = ? AND status = 'active'").all(userA.id) as Array<{ id: string }>;
    assert.equal(activeAfterCross.length, 1);
  } finally {
    globalThis.fetch = originalFetch;
    db.close();
  }
});

test('Phase 6: Mentor history cursor pagination, tie-breaking, validation, and owner isolation', async () => {
  const { db, d1 } = createSqliteD1();
  const userA = makeUser('u_mentor_a');
  const userB = makeUser('u_mentor_b');
  userB.username = 'mentor-b';
  userB.email = 'mentor-b@example.test';
  try {
    db.prepare(
      'INSERT INTO users (id,username,email,display_name,created_at,updated_at) VALUES (?,?,?,?,?,?)',
    ).run(userB.id, userB.username, userB.email, 'Mentor B', userB.created_at, userB.updated_at);

    // Unauthenticated history request rejected with 401
    const unauth = await invoke(d1, null, '/api/academy/mentor/messages');
    assert.equal(unauth.status, 401);

    // Seed 35 messages for User A including an intentional same-timestamp pair across a page boundary
    const baseMs = Date.parse('2026-12-20T10:00:00.000Z');
    const seededIds: string[] = [];
    for (let i = 0; i < 35; i += 1) {
      const id = `msg_seed_${String(i).padStart(2, '0')}`;
      seededIds.push(id);
      const ts =
        i === 24 || i === 25
          ? new Date(baseMs + 24_000).toISOString()
          : new Date(baseMs + i * 1000).toISOString();
      db.prepare(
        'INSERT INTO academy_mentor_messages (id,user_id,role,content,lesson_id,provider,is_live_ai,tokens_estimated,created_at) VALUES (?,?,?,?,?,?,?,?,?)',
      ).run(
        id,
        userA.id,
        i % 2 === 0 ? 'user' : 'assistant',
        `Message #${i}`,
        null,
        i % 2 === 0 ? 'learner' : 'Local Socratic Teacher',
        0,
        12,
        ts,
      );
    }

    // Seed a private message for User B
    db.prepare(
      'INSERT INTO academy_mentor_messages (id,user_id,role,content,lesson_id,provider,is_live_ai,tokens_estimated,created_at) VALUES (?,?,?,?,?,?,?,?,?)',
    ).run('msg_b_only', userB.id, 'user', 'User B secret question', null, 'learner', 0, 8, new Date(baseMs + 50_000).toISOString());

    // Overview still returns only the latest 12 messages in chronological order
    const overviewA = await readJson<{ recentMentor: Array<{ id: string }> }>(
      await invoke(d1, userA, '/api/academy/overview'),
    );
    assert.equal(overviewA.recentMentor.length, 12);
    assert.equal(overviewA.recentMentor[11].id, 'msg_seed_34');

    // Walk all pages using cursor pagination (limit=10) and verify zero gaps & zero dupes
    const collected: Array<{ id: string; content: string; createdAt: string }> = [];
    let cursor: string | null = null;
    let firstPageCursor: string | null = null;
    let pages = 0;
    while (true) {
      const qs = cursor ? `?limit=10&before=${encodeURIComponent(cursor)}` : '?limit=10';
      const res = await invoke(d1, userA, `/api/academy/mentor/messages${qs}`);
      assert.equal(res.status, 200);
      assert.equal(res.headers.get('cache-control'), 'no-store');
      const body = await readJson<{
        messages: Array<{ id: string; content: string; createdAt: string }>;
        hasMore: boolean;
        nextCursor: string | null;
        limit: number;
      }>(res);
      assert.equal(body.limit, 10);
      pages += 1;
      if (pages === 1) {
        assert.equal(body.hasMore, true);
        assert.ok(body.nextCursor);
        firstPageCursor = body.nextCursor;
        // Page 1 returns newest 10 in chronological order
        assert.equal(body.messages.length, 10);
        assert.equal(body.messages[0].id, 'msg_seed_25');
        assert.equal(body.messages[9].id, 'msg_seed_34');
      }
      collected.push(...body.messages);
      if (!body.hasMore) {
        assert.equal(body.nextCursor, null);
        break;
      }
      cursor = body.nextCursor;
      assert.ok(pages <= 5, 'Pagination loop should terminate in 4 pages');
    }

    assert.equal(pages, 4);
    assert.equal(collected.length, 35);
    assert.equal(new Set(collected.map((m) => m.id)).size, 35);
    assert.deepEqual(new Set(collected.map((m) => m.id)), new Set(seededIds));
    assert.equal(collected.some((m) => m.id === 'msg_b_only'), false);

    // Owner isolation: User B supplying User A's cursor still sees only User B's own messages
    assert.ok(firstPageCursor);
    const crossRes = await invoke(
      d1,
      userB,
      `/api/academy/mentor/messages?limit=10&before=${encodeURIComponent(firstPageCursor)}`,
    );
    assert.equal(crossRes.status, 200);
    const crossBody = await readJson<{ messages: Array<{ id: string }> }>(crossRes);
    assert.deepEqual(crossBody.messages, []);

    // Invalid cursor and invalid limits return 400
    assert.equal((await invoke(d1, userA, '/api/academy/mentor/messages?before=not-a-cursor')).status, 400);
    assert.equal((await invoke(d1, userA, '/api/academy/mentor/messages?limit=0')).status, 400);
    assert.equal((await invoke(d1, userA, '/api/academy/mentor/messages?limit=99')).status, 400);
    assert.equal((await invoke(d1, userA, '/api/academy/mentor/messages?limit=abc')).status, 400);

    // Prompt and code size limits remain enforced identically
    assert.equal((await invoke(d1, userA, '/api/academy/mentor/ask', 'POST', { mode: 'explain', prompt: '   ' })).status, 400);
    assert.equal((await invoke(d1, userA, '/api/academy/mentor/ask', 'POST', { mode: 'explain', prompt: 'x'.repeat(2001) })).status, 400);
    assert.equal(
      (await invoke(d1, userA, '/api/academy/mentor/ask', 'POST', { mode: 'debug', prompt: 'Check this code', code: 'a'.repeat(8001) })).status,
      400,
    );

    // New ask guarantees strictly monotonic timestamps (assistant after user) even in fast local fallback
    const askRes = await invoke(d1, userA, '/api/academy/mentor/ask', 'POST', {
      mode: 'hint',
      prompt: 'How should I decompose a parser?',
    });
    assert.equal(askRes.status, 201);
    const askBody = await readJson<{
      userMessage: { id: string; createdAt: string };
      assistantMessage: { id: string; createdAt: string; isLiveAi: boolean };
    }>(askRes);
    assert.equal(Date.parse(askBody.assistantMessage.createdAt) > Date.parse(askBody.userMessage.createdAt), true);
    assert.equal(askBody.assistantMessage.isLiveAi, false);

    // Refresh reflects persisted new pair at the tail with zero loss of older history
    const afterRefresh = await readJson<{ messages: Array<{ id: string }>; hasMore: boolean }>(
      await invoke(d1, userA, '/api/academy/mentor/messages?limit=10'),
    );
    assert.equal(afterRefresh.hasMore, true);
    assert.equal(afterRefresh.messages[afterRefresh.messages.length - 2].id, askBody.userMessage.id);
    assert.equal(afterRefresh.messages[afterRefresh.messages.length - 1].id, askBody.assistantMessage.id);
  } finally {
    db.close();
  }
});

test('Phase 6: Mentor live AI context never leaks server-side answer keys or private tests', async () => {
  const { db, d1 } = createSqliteD1();
  const userA = makeUser('u_mentor_priv');
  const originalFetch = globalThis.fetch;
  let capturedRequestBody = '';
  try {
    const lessonId = await seedAndGetLessonId(d1, db, userA);
    // Inject sentinel secrets into the stored private plan_json row
    const secretAnswerKey = 'ULTRA_SECRET_ANSWER_KEY_918273';
    const secretReferenceSolution = 'def secret_solution(): return 42_SECRET';
    const secretPrivateTest = 'assert fn(9) == 81_PRIVATE_TEST';
    const planRow = db
      .prepare("SELECT id, plan_json FROM academy_generated_plans WHERE user_id = ? AND status = 'active'")
      .get(userA.id) as { id: string; plan_json: string };
    const parsedPlan = JSON.parse(planRow.plan_json) as {
      tracks: Array<{ lessons: Array<{ id: string; exercise: Record<string, unknown> }> }>;
    };
    for (const track of parsedPlan.tracks) {
      for (const lesson of track.lessons) {
        if (lesson.id === lessonId) {
          lesson.exercise.answerKey = secretAnswerKey;
          lesson.exercise.referenceSolution = secretReferenceSolution;
          lesson.exercise.privateTests = [secretPrivateTest];
          lesson.exercise.modelAnswer = secretAnswerKey;
        }
      }
    }
    db.prepare('UPDATE academy_generated_plans SET plan_json = ? WHERE id = ?').run(
      JSON.stringify(parsedPlan),
      planRow.id,
    );

    globalThis.fetch = (async (_url: RequestInfo | URL, init?: RequestInit) => {
      capturedRequestBody = typeof init?.body === 'string' ? init.body : '';
      return new Response(
        JSON.stringify({
          candidates: [{ content: { parts: [{ text: 'Think about breaking the loop condition into a clear invariant.' }] } }],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }) as typeof fetch;

    const askRes = await invoke(
      d1,
      userA,
      '/api/academy/mentor/ask',
      'POST',
      {
        mode: 'hint',
        prompt: 'Give me a hint for this exercise without spoiling it.',
        lessonId,
      },
      PHASE5_AI_ENV,
    );
    assert.equal(askRes.status, 201);
    const body = await readJson<{ assistantMessage: { isLiveAi: boolean; content: string } }>(askRes);
    assert.equal(body.assistantMessage.isLiveAi, true);
    assert.ok(capturedRequestBody.length > 0, 'Expected live AI request body to be captured');
    assert.equal(capturedRequestBody.includes(secretAnswerKey), false);
    assert.equal(capturedRequestBody.includes(secretReferenceSolution), false);
    assert.equal(capturedRequestBody.includes(secretPrivateTest), false);
  } finally {
    globalThis.fetch = originalFetch;
    db.close();
  }
});







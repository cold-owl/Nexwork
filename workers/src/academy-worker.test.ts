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

    const modelPlan = {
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
            question: 'What does print(task) display when task contains the string "Read a chapter"?',
            options: ['The variable name task', 'Read a chapter', 'The number of characters only', 'An empty line'],
            answerIndex: 1, answerExplanation: 'print evaluates the variable and displays the string value stored in it.',
            hints: ['Trace the assignment before the print call.'], evaluationCriteria: ['Understands variable lookup and output'],
            expectedOutputHint: 'Read a chapter', starterCode: 'task = "Read a chapter"\\n',
          },
          {
            key: 'collections', title: 'Store Multiple Tasks', stage: 'understanding', difficulty: 'beginner',
            estimatedMinutes: 30, prerequisiteKeys: ['values-and-output'],
            objectives: ['Store multiple tasks in a list', 'Access an item by its zero-based index'],
            explanation: 'A list keeps an ordered sequence of values. Indexing starts at zero, so the first item is at index 0 and the second item is at index 1. Lists are useful when the application must preserve the order in which tasks were added.',
            codeLanguage: 'python', codeTitle: 'A small task list', code: 'tasks = ["Read", "Build", "Review"]\\nprint(tasks[1])',
            walkthrough: ['Create the ordered list.', 'Select index 1.', 'Print the selected value.'],
            concepts: ['lists', 'indexing'], videoSearchQuery: 'Python lists and indexing tutorial',
            question: 'Which value is selected by tasks[1] in ["Read", "Build", "Review"]?',
            options: ['Read', 'Build', 'Review', 'The list length'],
            answerIndex: 1, answerExplanation: 'List indexing is zero-based: index 0 is Read and index 1 is Build.',
            hints: ['Count indexes starting at zero.'], evaluationCriteria: ['Applies zero-based indexing'],
            expectedOutputHint: 'Build', starterCode: '',
          },
          {
            key: 'functions', title: 'Extract Reusable Operations', stage: 'guided_practice', difficulty: 'beginner',
            estimatedMinutes: 35, prerequisiteKeys: ['collections'],
            objectives: ['Define a function with def', 'Return a value for another part of the program'],
            explanation: 'Functions give a name to a reusable operation. Parameters provide inputs and return sends a result back to the caller. A function that returns a value is easier to test and compose than one that only prints a message.',
            codeLanguage: 'python', codeTitle: 'A task label helper', code: 'def format_task(name):\\n    return f"[ ] {name}"',
            walkthrough: ['Define format_task.', 'Accept the task name.', 'Return the formatted label.'],
            concepts: ['functions', 'return-values'], videoSearchQuery: 'Python functions parameters return tutorial',
            question: 'What does return do inside a Python function?',
            options: ['Always prints to the terminal', 'Sends a result back to the caller', 'Restarts the Python interpreter', 'Creates a new module'],
            answerIndex: 1, answerExplanation: 'return ends the current function call and provides the specified value to the caller.',
            hints: ['Think about the value assigned by result = format_task("Read").'], evaluationCriteria: ['Explains function return semantics'],
            expectedOutputHint: 'It sends a result back to the caller.', starterCode: '',
          },
          {
            key: 'testing', title: 'Test the Task Logic', stage: 'assessment', difficulty: 'beginner',
            estimatedMinutes: 40, prerequisiteKeys: ['functions'],
            objectives: ['Check a function against expected values', 'Include at least one boundary case'],
            explanation: 'Tests turn assumptions into executable checks. A useful unit test gives the function a known input and compares its result with the exact expected output. Boundary cases such as empty strings reveal behavior that ordinary examples can miss.',
            codeLanguage: 'python', codeTitle: 'An exact assertion', code: 'assert format_task("Read") == "[ ] Read"',
            walkthrough: ['Call the helper with known input.', 'Compare actual and expected values.', 'Let the assertion fail when they differ.'],
            concepts: ['unit-testing', 'assertions'], videoSearchQuery: 'Python unit testing assert beginner',
            question: 'What happens when a Python assert condition evaluates to False?',
            options: ['The test is silently marked as passed', 'An AssertionError is raised', 'The function returns None automatically', 'The program repeats the assertion forever'],
            answerIndex: 1, answerExplanation: 'A failed assert raises AssertionError, making the unexpected behavior visible.',
            hints: ['Recall the exception raised by a failed assertion.'], evaluationCriteria: ['Recognizes assertion failure behavior'],
            expectedOutputHint: 'An AssertionError is raised.', starterCode: '',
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
      codeOrAnswer: 'Read a chapter',
      mcqSelectedIndex: 1,
      hintsUsed: 0,
    });
    assert.equal(submission.status, 201, await submission.clone().text());
    const submissionBody = await readJson<{ submission: { passed: boolean; score: number; feedback: string }; progress: { status: string } }>(submission);
    assert.equal(submissionBody.submission.passed, true);
    assert.equal(submissionBody.submission.score, 100);
    assert.match(submissionBody.submission.feedback, /print evaluates the variable/i);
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

    // 3. Valid plan with mixed MCQ + coding lessons
    const planPayload = {
      schemaVersion: 1,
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
            exerciseKind: 'mcq',
            question: 'Which statement accurately describes a pure function?',
            options: ['It mutates global state', 'It depends only on inputs', 'It reads system clock', 'It throws on valid input'],
            answerIndex: 1, answerExplanation: 'UNIQUE_SECRET_EXPLANATION_TOKEN_101',
            hints: ['Consider how inputs relate to outputs.'], evaluationCriteria: ['Identifies determinism'],
            expectedOutputHint: 'UNIQUE_SECRET_OUTPUT_HINT_202', starterCode: '',
          },
          {
            key: 'queue-logic', title: 'Implement Task Queue', stage: 'guided_practice', difficulty: 'beginner',
            estimatedMinutes: 35, prerequisiteKeys: ['pure-helpers'],
            objectives: ['Implement enqueue and dequeue logic', 'Preserve FIFO ordering'],
            explanation: 'A FIFO queue returns the earliest added element first. Modeling queue behavior cleanly prevents subtle ordering bugs when scheduling jobs.',
            codeLanguage: 'javascript', codeTitle: 'Simple queue', code: 'const next = queue.shift();',
            walkthrough: ['Push new tasks onto the tail.', 'Shift the oldest task from the head.'],
            concepts: ['queues'], videoSearchQuery: 'javascript queue data structure',
            exerciseKind: 'coding',
            question: 'Which behavior defines a FIFO queue?',
            options: ['Oldest item leaves first', 'Newest item leaves first', 'Random item leaves first', 'Largest item leaves first'],
            answerIndex: 0, answerExplanation: 'FIFO stands for first-in, first-out.',
            hints: ['Think of a line at a ticket counter.'], evaluationCriteria: ['Maintains FIFO ordering'],
            expectedOutputHint: 'Return the earliest item added.', starterCode: 'function solve(items) { return items[0]; }',
          },
          {
            key: 'retry-policy', title: 'Retry Policies', stage: 'understanding', difficulty: 'beginner',
            estimatedMinutes: 30, prerequisiteKeys: ['queue-logic'],
            objectives: ['Bound retry attempts', 'Apply exponential backoff caps'],
            explanation: 'Retries should be capped and spaced out with backoff so temporary failures recover without overwhelming downstream services.',
            codeLanguage: 'javascript', codeTitle: 'Backoff math', code: 'const delay = base * 2 ** attempt;',
            walkthrough: ['Multiply base delay by exponential factor.', 'Cap at a safe maximum delay.'],
            concepts: ['retries'], videoSearchQuery: 'exponential backoff retry policy',
            question: 'Why should exponential backoff include a maximum cap?',
            options: ['To delete logs automatically', 'To avoid excessively long waits', 'To disable error handling', 'To double CPU usage'],
            answerIndex: 1, answerExplanation: 'A cap prevents wait durations from growing without bound.',
            hints: ['Think about what happens after many consecutive failures.'], evaluationCriteria: ['Understands bounded backoff'],
            expectedOutputHint: 'Prevents unbounded delay growth.', starterCode: '',
          },
          {
            key: 'queue-tests', title: 'Verify Queue Behavior', stage: 'assessment', difficulty: 'beginner',
            estimatedMinutes: 35, prerequisiteKeys: ['retry-policy'],
            objectives: ['Verify edge cases', 'Protect empty queues from crashes'],
            explanation: 'Testing empty queues and single-item queues ensures your scheduler handles boundary states safely without crashing.',
            codeLanguage: 'javascript', codeTitle: 'Edge assertion', code: 'assert.equal(dequeue([]), undefined);',
            walkthrough: ['Call dequeue with an empty array.', 'Verify undefined is returned safely.'],
            concepts: ['testing'], videoSearchQuery: 'javascript unit testing boundary cases',
            question: 'Which boundary case should every queue test cover?',
            options: ['Only a 5-item queue', 'An empty queue', 'Unrelated CSS rules', 'Server DNS records'],
            answerIndex: 1, answerExplanation: 'Empty queues catch null/undefined handling bugs.',
            hints: ['Consider the smallest possible queue size.'], evaluationCriteria: ['Tests empty boundaries'],
            expectedOutputHint: 'An empty queue.', starterCode: '',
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

    // Out-of-range MCQ option rejected with 400
    const badMcq = await invoke(d1, user, '/api/academy/submissions', 'POST', {
      lessonId: l1,
      codeOrAnswer: 'bad',
      mcqSelectedIndex: 9,
      hintsUsed: 0,
    });
    assert.equal(badMcq.status, 400);

    // Complete l1 with verified MCQ
    const goodMcq = await invoke(d1, user, '/api/academy/submissions', 'POST', {
      lessonId: l1,
      codeOrAnswer: 'It depends only on inputs',
      mcqSelectedIndex: 1,
      hintsUsed: 0,
    });
    assert.equal(goodMcq.status, 201);
    const goodMcqBody = await readJson<{ verificationStatus: string; submission: { passed: boolean }; progress: { status: string } }>(goodMcq);
    assert.equal(goodMcqBody.verificationStatus, 'verified_completion');
    assert.equal(goodMcqBody.progress.status, 'completed');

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

    const v2Plan = {
      schemaVersion: 2,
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
      'V2_WORKER_SECRET_MCQ_EXP',
      'V2_WORKER_PRIVATE_TEST_400',
      'V2_WORKER_CODING_SOLUTION_SECRET',
      'V2_WORKER_EXPECTED_REASONING_SECRET',
      'V2_WORKER_MODEL_ANSWER_SECRET_TEXT',
      'V2_WORKER_DESIGN_ELEMENT_SECRET',
      'V2_WORKER_ARCH_SOLUTION_REF_SECRET',
      'V2_WORKER_PROJECT_REF_SOLUTION_SECRET',
    ]) {
      assert.equal(createdText.includes(secret), false, `API leaked ${secret}`);
    }

    const body = await readJson<{
      plan: {
        schemaVersion: number;
        tracks: Array<{ lessons: Array<{ id: string; exercise: { kind: string; publicTestCount?: number; privateTestCount?: number; testCases: unknown[] } }> }>;
      };
    }>(created);
    assert.equal(body.plan.schemaVersion, 2);
    const lessons = body.plan.tracks[0].lessons;
    assert.deepEqual(lessons.map((l) => l.exercise.kind), ['mcq', 'coding', 'conceptual', 'architecture_design', 'mini_project']);
    assert.equal(lessons[1].exercise.publicTestCount, 1);
    assert.equal(lessons[1].exercise.privateTestCount, 1);
    assert.equal(lessons[1].exercise.testCases.length, 1);

    // Complete MCQ lesson -> verified_completion
    const mcqRes = await invoke(d1, user, '/api/academy/submissions', 'POST', {
      lessonId: lessons[0].id,
      codeOrAnswer: 'GET',
      mcqSelectedIndex: 0,
      hintsUsed: 0,
    });
    assert.equal(mcqRes.status, 201);
    const mcqBody = await readJson<{ verificationStatus: string; progress: { status: string } }>(mcqRes);
    assert.equal(mcqBody.verificationStatus, 'verified_completion');
    assert.equal(mcqBody.progress.status, 'completed');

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

    // Verify stored schema_version is 2 in D1
    const stored = db.prepare('SELECT schema_version FROM academy_generated_plans WHERE user_id = ?').get(user.id) as { schema_version: number };
    assert.equal(Number(stored.schema_version), 2);

    // Regenerating a newer v2 plan archives the earlier version and preserves earned MCQ completion & mastery
    const regen = await invoke(d1, user, '/api/academy/plan/generate', 'POST', {
      focus: 'Refresh resilient APIs track',
    }, env);
    assert.equal(regen.status, 201);
    const historyRows = db.prepare('SELECT version, schema_version, status FROM academy_generated_plans WHERE user_id = ? ORDER BY version').all(user.id) as Array<{ version: number; schema_version: number; status: string }>;
    assert.deepEqual(
      historyRows.map((r) => ({ version: Number(r.version), schemaVersion: Number(r.schema_version), status: String(r.status) })),
      [
        { version: 1, schemaVersion: 2, status: 'archived' },
        { version: 2, schemaVersion: 2, status: 'active' },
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

    const planPayload = {
      schemaVersion: 2,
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

    // 9. Completing lesson never reverts to in_progress on new session start
    const passRes = await invoke(d1, owner, '/api/academy/submissions', 'POST', {
      lessonId,
      codeOrAnswer: 'closed',
      mcqSelectedIndex: 1,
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
      'INSERT INTO academy_generated_plans (id, user_id, version, schema_version, status, title, summary, target_outcome, estimated_weeks, plan_json, provider, model, created_at, updated_at) VALUES (?, ?, 1, 2, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?)',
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


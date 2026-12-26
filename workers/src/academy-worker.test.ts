import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { ACADEMY_LANGUAGE_TRACKS, type AcademyLanguageTrack } from '../../src/lib/academy.ts';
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

  const d1: D1Database = {
    prepare(sql: string) { return makeStatement(sql); },
    async batch<T = unknown>(statements: D1PreparedStatement[]): Promise<D1Result<T>[]> {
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

function firstLesson(
  predicate: (track: AcademyLanguageTrack, lesson: AcademyLanguageTrack['lessons'][number]) => boolean,
) {
  for (const track of ACADEMY_LANGUAGE_TRACKS) {
    const lesson = track.lessons.find((candidate) => predicate(track, candidate));
    if (lesson) return { track, lesson };
  }
  return null;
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

test('Academy video discovery degrades honestly and migration errors identify 0026 versus 0027', async () => {
  const { db, d1 } = createSqliteD1();
  const legacy = createSqliteD1(MIGRATIONS.slice(0, -2));
  const withoutPlans = createSqliteD1(MIGRATIONS.slice(0, -1));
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

    // The base Academy schema can exist while the generated-plan tables still require 0027.
    const planPending = await invoke(withoutPlans.d1, makeUser(), '/api/academy/plan');
    assert.equal(planPending.status, 501);
    const planPendingBody = await readJson<{ status: string; requiredMigration: string }>(planPending);
    assert.equal(planPendingBody.status, 'migration_pending');
    assert.equal(planPendingBody.requiredMigration, '0027_ai_authored_academy_plans.sql');
  } finally {
    db.close();
    legacy.db.close();
    withoutPlans.db.close();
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
      focus: 'Build a tested CLI',
    }, {
      AI_PROVIDER: 'openai',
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

test('Academy AI plan generation enforces the shared D1 hourly quota across isolates', async () => {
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
    const insertUsage = db.prepare(
      "INSERT INTO ai_usage_logs (id,user_id,project_id,task_id,provider_name,authorized_private_context,status,created_at) " +
      "VALUES (?, ?, NULL, 'academy_plan_generate', 'gemini', 0, 'succeeded', ?)",
    );
    for (let index = 0; index < 5; index++) {
      insertUsage.run('academy-plan-usage-' + index, user.id, now);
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
      ACADEMY_AI_API_KEY: 'quota-test-key',
    });
    assert.equal(response.status, 429);
    const body = await readJson<{ code: string; retryAfterSeconds: number }>(response);
    assert.equal(body.code, 'AI_CAPABILITY_RATE_LIMITED');
    assert.ok(body.retryAfterSeconds > 0);
    assert.equal(providerCalled, false);
    const count = db.prepare(
      "SELECT COUNT(*) AS count FROM ai_usage_logs WHERE user_id = ? AND task_id = 'academy_plan_generate'",
    ).get(user.id) as { count: number };
    assert.equal(Number(count.count), 5);
  } finally {
    globalThis.fetch = originalFetch;
    db.close();
  }
});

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
    ? { user, response: null as Response | null }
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

test('Academy D1 profile, progress, submissions, and mastery persist across handler invocations', async () => {
  const { db, d1 } = createSqliteD1();
  try {
    const user = makeUser();
    const coding = firstLesson((track, lesson) => !lesson.exercise.mcqOptions && track.executionSupport !== 'guidance_only');
    assert.ok(coding, 'curriculum must include a non-MCQ exercise');
    const mcq = firstLesson((_track, lesson) =>
      Boolean(lesson.exercise.mcqOptions?.length && typeof lesson.exercise.mcqAnswerIndex === 'number'));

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

    const progressPath = '/api/academy/lessons/' + encodeURIComponent(coding.lesson.id) + '/progress';
    const startResponse = await invoke(d1, user, progressPath, 'POST', {
      status: 'in_progress', timeSpentSeconds: 30,
    });
    assert.equal(startResponse.status, 200);

    // A client cannot award itself a completed lesson by calling the progress route.
    const forgedCompletion = await invoke(d1, user, progressPath, 'POST', {
      status: 'completed', timeSpentSeconds: 10,
    });
    assert.equal(forgedCompletion.status, 400);

    // Browser-supplied "all tests passed" is not authoritative grading evidence.
    const unverifiedSubmission = await invoke(d1, user, '/api/academy/submissions', 'POST', {
      lessonId: coding.lesson.id,
      codeOrAnswer: 'function learnerSolution(input) { return input; } // submitted work',
      workerTestResults: [{ name: coding.lesson.exercise.testCases[0]?.name ?? 'invented-test', passed: true }],
      hintsUsed: 0,
    });
    assert.equal(unverifiedSubmission.status, 201);
    const unverifiedBody = await readJson<{
      submission: { passed: boolean; score: number; evaluatedBy: string };
      progress: { status: string; attempts: number };
      mastery: Record<string, { passes: number; masteryScore: number }>;
    }>(unverifiedSubmission);
    assert.equal(unverifiedBody.submission.passed, false);
    assert.equal(unverifiedBody.submission.score, 0);
    assert.equal(unverifiedBody.progress.status, 'in_progress');
    assert.equal(unverifiedBody.progress.attempts, 1);
    for (const concept of coding.lesson.concepts) {
      assert.equal(unverifiedBody.mastery[concept]?.passes, 0);
      assert.equal(unverifiedBody.mastery[concept]?.masteryScore, 0);
    }

    if (mcq) {
      const correct = await invoke(d1, user, '/api/academy/submissions', 'POST', {
        lessonId: mcq.lesson.id,
        codeOrAnswer: 'Selected the verified curriculum answer.',
        mcqSelectedIndex: mcq.lesson.exercise.mcqAnswerIndex,
        hintsUsed: 0,
      });
      assert.equal(correct.status, 201);
      const correctBody = await readJson<{ submission: { passed: boolean }; progress: { status: string } }>(correct);
      assert.equal(correctBody.submission.passed, true);
      assert.equal(correctBody.progress.status, 'completed');
    }

    // A fresh request reads the same D1 state.
    const overview = await invoke(d1, user, '/api/academy/overview');
    assert.equal(overview.status, 200);
    const state = await readJson<{
      signedIn: boolean;
      profile: { targetLanguages: string[]; explanationStyle: string };
      progress: Record<string, { status: string; timeSpentSeconds: number; attempts: number }>;
      submissions: Array<{ passed: boolean }>;
      mastery: Record<string, { attempts: number }>;
    }>(overview);
    assert.equal(state.signedIn, true);
    assert.deepEqual(state.profile.targetLanguages, ['typescript']);
    assert.equal(state.profile.explanationStyle, 'code_first');
    assert.equal(state.progress[coding.lesson.id].status, 'in_progress');
    assert.equal(state.progress[coding.lesson.id].timeSpentSeconds, 30);
    assert.equal(state.progress[coding.lesson.id].attempts, 1);
    assert.equal(state.submissions.length, mcq ? 2 : 1);
    assert.ok(state.mastery[coding.lesson.concepts[0]].attempts >= 1);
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

test('Academy video discovery degrades honestly without a YouTube key and detects missing migration 0026', async () => {
  const { db, d1 } = createSqliteD1();
  const legacy = createSqliteD1(MIGRATIONS.slice(0, -1));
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
  } finally {
    db.close();
    legacy.db.close();
  }
});

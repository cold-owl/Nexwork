/**
 * Test-only local integration server wiring the real compiled SPA (`dist/`),
 * the real Cloudflare Pages `/api/*` proxy (`functions/api/[[path]].ts`),
 * the real Worker router (`workers/src/index.ts`), and an in-memory SQLite D1
 * database with all migrations applied plus a deterministic mocked AI provider.
 *
 * Security notes:
 * - Strictly test-only; never imported by production Worker, Pages, or Express.
 * - Uses an ephemeral random PROXY_IP_HMAC_SECRET per process (zero hardcoded secrets).
 * - Blocks all non-mocked outbound fetch requests so tests never hit live AI APIs.
 * - Refuses to start when ENVIRONMENT=production or CF_PAGES=1.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { createRequire } from 'node:module';
import { proxyApiRequest, type ProxyEnv } from '../../functions/api/[[path]].ts';
import worker from '../../workers/src/index.ts';
import type { D1Database, D1PreparedStatement, D1Result, Env } from '../../workers/src/types.ts';

if (process.env.ENVIRONMENT === 'production' || process.env.CF_PAGES === '1') {
  throw new Error('academy-e2e-server.ts is strictly test-only and cannot run in production.');
}

const require = createRequire(import.meta.url);
const { DatabaseSync } = require('node:sqlite') as {
  DatabaseSync: new (filename: string) => {
    exec(sql: string): void;
    prepare(sql: string): {
      all(...params: unknown[]): Record<string, unknown>[];
      get(...params: unknown[]): Record<string, unknown> | undefined;
      run(...params: unknown[]): { changes: number };
    };
    close(): void;
  };
};

export type MockAiMode =
  | 'ok'
  | 'slow'
  | 'error_429'
  | 'error_502'
  | 'error_503_unconfigured'
  | 'error_504'
  | 'invalid_json';

class SqliteD1Statement implements D1PreparedStatement {
  constructor(
    private readonly raw: InstanceType<typeof DatabaseSync>,
    private readonly query: string,
    private readonly params: unknown[],
  ) {}

  bind(...values: unknown[]): D1PreparedStatement {
    return new SqliteD1Statement(this.raw, this.query, values);
  }

  async all<T = unknown>(): Promise<{ results: T[] }> {
    return { results: this.raw.prepare(this.query).all(...this.params) as T[] };
  }

  async first<T = unknown>(): Promise<T | null> {
    return (this.raw.prepare(this.query).get(...this.params) ?? null) as T | null;
  }

  async run(): Promise<{ success: boolean; meta: Record<string, unknown> }> {
    const info = this.raw.prepare(this.query).run(...this.params);
    return { success: true, meta: { changes: info.changes } };
  }
}

class SqliteD1Database implements D1Database {
  public readonly raw: InstanceType<typeof DatabaseSync>;

  constructor(rootDir: string) {
    this.raw = new DatabaseSync(':memory:');
    const migrationsDir = path.join(rootDir, 'database', 'migrations');
    const files = fs
      .readdirSync(migrationsDir)
      .filter((f) => f.endsWith('.sql'))
      .sort();
    for (const file of files) {
      this.raw.exec(fs.readFileSync(path.join(migrationsDir, file), 'utf8'));
    }
    this.raw.exec(fs.readFileSync(path.join(rootDir, 'database', 'seed.sql'), 'utf8'));
  }

  prepare(query: string): D1PreparedStatement {
    return new SqliteD1Statement(this.raw, query, []);
  }

  async batch<T = unknown>(statements: D1PreparedStatement[]): Promise<D1Result<T>[]> {
    this.raw.exec('BEGIN');
    try {
      const results: D1Result<T>[] = [];
      for (const stmt of statements) {
        const res = await stmt.run();
        results.push({ results: [], success: res.success, meta: res.meta });
      }
      this.raw.exec('COMMIT');
      return results;
    } catch (err) {
      this.raw.exec('ROLLBACK');
      throw err;
    }
  }

  close(): void {
    this.raw.close();
  }
}

function makeCheckpoint(key: string) {
  return {
    title: `Verify ${key}`,
    instructions: `Answer both questions to complete ${key}.`,
    passingThresholdPct: 75,
    maxAttemptsPerWindow: 3,
    retryCooldownMinutes: 10,
    questions: [
      {
        id: `${key}-q1`,
        prompt: `What is the core principle behind ${key}?`,
        options: [
          'Deterministic, testable behavior',
          'Random hidden side effects',
          'Unchecked global state',
          'Ignored return values',
        ],
        answerIndex: 0,
        explanation: `PRIVATE_ANSWER_KEY_EXPLANATION_${key}_Q1`,
      },
      {
        id: `${key}-q2`,
        prompt: `Which verification habit is best for ${key}?`,
        options: [
          'Skip edge cases silently',
          'Write explicit assertions for normal and edge inputs',
          'Delete failing tests',
          'Disable error handling',
        ],
        answerIndex: 1,
        explanation: `PRIVATE_ANSWER_KEY_EXPLANATION_${key}_Q2`,
      },
    ],
  };
}

export function buildDeterministicCurriculumPlan(titleSuffix = '') {
  return {
    schemaVersion: 3,
    title: `E2E Verified Python Curriculum${titleSuffix ? ` ${titleSuffix}` : ''}`,
    summary: 'Deterministic curriculum generated through Pages proxy, Worker, and D1.',
    targetOutcome: 'Build, test, and package a small maintainable Python CLI.',
    estimatedWeeks: 4,
    tracks: [
      {
        name: 'Python Application Engineering',
        paradigm: 'Procedural to modular programming',
        difficulty: 'beginner',
        summary: 'Learn Python by building a real command-line task manager.',
        ecosystem: 'Python 3 and standard library',
        lessons: [
          {
            key: 'values-and-output',
            title: 'Values and Program Output',
            stage: 'foundation',
            difficulty: 'beginner',
            estimatedMinutes: 25,
            prerequisiteKeys: [],
            objectives: ['Represent task names as strings', 'Print readable task summaries'],
            explanation:
              'Python programs transform values into useful results. A string is a sequence of characters, and print writes a readable representation to standard output so you can verify output.',
            codeLanguage: 'python',
            codeTitle: 'A first task label',
            code: 'task = "Read a chapter"\nprint(task)',
            walkthrough: ['Assign a string to task.', 'Pass task to print.', 'Check stdout.'],
            concepts: ['strings', 'output'],
            videoSearchQuery: 'Python strings and print beginner tutorial',
            exercise: {
              kind: 'mcq',
              question: 'What does print(task) display when task equals "Read a chapter"?',
              options: ['The variable name task', 'Read a chapter', 'The length only', 'An empty line'],
              answerIndex: 1,
              explanation: 'PRIVATE_EXERCISE_EXPLANATION_VALUES',
              hints: ['Trace the assignment before the print call.'],
            },
            checkpoint: makeCheckpoint('values-and-output'),
          },
          {
            key: 'collections',
            title: 'Store Multiple Tasks',
            stage: 'understanding',
            difficulty: 'beginner',
            estimatedMinutes: 30,
            prerequisiteKeys: ['values-and-output'],
            objectives: ['Store multiple tasks in a list', 'Access items by zero-based index'],
            explanation:
              'A list stores an ordered sequence of items. Indexing starts at zero, so index 1 refers to the second element. Lists preserve insertion order for task queues.',
            codeLanguage: 'python',
            codeTitle: 'A small task list',
            code: 'tasks = ["Read", "Build", "Review"]\nprint(tasks[1])',
            walkthrough: ['Create the list.', 'Select index 1.', 'Print the result.'],
            concepts: ['lists', 'indexing'],
            videoSearchQuery: 'Python lists and indexing tutorial',
            exercise: {
              kind: 'mcq',
              question: 'Which item is returned by tasks[1] in ["Read", "Build", "Review"]?',
              options: ['Read', 'Build', 'Review', 'The list length'],
              answerIndex: 1,
              explanation: 'PRIVATE_EXERCISE_EXPLANATION_COLLECTIONS',
              hints: ['Count indexes starting at zero.'],
            },
            checkpoint: makeCheckpoint('collections'),
          },
          {
            key: 'functions',
            title: 'Extract Reusable Operations',
            stage: 'guided_practice',
            difficulty: 'beginner',
            estimatedMinutes: 35,
            prerequisiteKeys: ['collections'],
            objectives: ['Define a function with def', 'Return values to callers'],
            explanation:
              'Functions give names to reusable operations. Parameters accept inputs and return sends a computed value back to the caller so logic stays testable and modular.',
            codeLanguage: 'python',
            codeTitle: 'A task label helper',
            code: 'def format_task(name):\n    return f"[ ] {name}"',
            walkthrough: ['Define format_task.', 'Accept name.', 'Return formatted label.'],
            concepts: ['functions', 'return-values'],
            videoSearchQuery: 'Python functions parameters return tutorial',
            exercise: {
              kind: 'mcq',
              question: 'What does return do inside a Python function?',
              options: ['Always prints to stdout', 'Sends a value back to the caller', 'Restarts Python', 'Creates a module'],
              answerIndex: 1,
              explanation: 'PRIVATE_EXERCISE_EXPLANATION_FUNCTIONS',
              hints: ['Consider result = format_task("Read").'],
            },
            checkpoint: makeCheckpoint('functions'),
          },
          {
            key: 'testing',
            title: 'Test the Task Logic',
            stage: 'assessment',
            difficulty: 'beginner',
            estimatedMinutes: 40,
            prerequisiteKeys: ['functions'],
            objectives: ['Assert exact expected values', 'Test at least one edge case'],
            explanation:
              'Tests turn assumptions into executable checks. A good unit test passes known input to a helper and compares the result against the expected output, catching regressions quickly.',
            codeLanguage: 'python',
            codeTitle: 'An exact assertion',
            code: 'assert format_task("Read") == "[ ] Read"',
            walkthrough: ['Call helper.', 'Compare actual vs expected.', 'Fail loudly on mismatch.'],
            concepts: ['unit-testing', 'assertions'],
            videoSearchQuery: 'Python unit testing assert beginner',
            exercise: {
              kind: 'mcq',
              question: 'What happens when a Python assert condition evaluates to False?',
              options: ['Silently passes', 'Raises AssertionError', 'Returns None', 'Loops forever'],
              answerIndex: 1,
              explanation: 'PRIVATE_EXERCISE_EXPLANATION_TESTING',
              hints: ['Recall the built-in exception raised by assert.'],
            },
            checkpoint: makeCheckpoint('testing'),
          },
        ],
      },
    ],
  };
}

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.wasm': 'application/wasm',
  '.glb': 'model/gltf-binary',
  '.hdr': 'application/octet-stream',
};

export interface AcademyE2EServerHandle {
  origin: string;
  port: number;
  close: () => Promise<void>;
  setAiMode: (mode: MockAiMode, delayMs?: number) => void;
  getStats: () => { aiCalls: number; aiMode: MockAiMode; proxyCalls: number; activePlanCount: number };
  resetRateLimits: () => void;
}

export async function startAcademyE2EServer(options?: {
  port?: number;
  host?: string;
  rootDir?: string;
}): Promise<AcademyE2EServerHandle> {
  const rootDir = options?.rootDir ?? process.cwd();
  const distDir = path.join(rootDir, 'dist');
  const host = options?.host ?? '127.0.0.1';
  const requestedPort = options?.port ?? 0;

  if (!fs.existsSync(path.join(distDir, 'index.html'))) {
    throw new Error('dist/index.html is missing. Run `npm run build` before starting the E2E harness.');
  }

  const db = new SqliteD1Database(rootDir);
  const ephemeralHmacSecret = crypto.randomBytes(32).toString('hex');
  const ephemeralAiKey = `e2e-mock-only-${crypto.randomBytes(12).toString('hex')}`;

  let aiMode: MockAiMode = 'ok';
  let aiDelayMs = 1_500;
  let aiCalls = 0;
  let proxyCalls = 0;

  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (url.includes('generativelanguage.googleapis.com')) {
      aiCalls += 1;
      const callNumber = aiCalls;
      if (aiMode === 'slow') {
        await new Promise<void>((resolve, reject) => {
          const timer = setTimeout(resolve, aiDelayMs);
          init?.signal?.addEventListener('abort', () => {
            clearTimeout(timer);
            const abortErr = new Error('Aborted');
            abortErr.name = 'AbortError';
            reject(abortErr);
          });
        });
      }
      if (aiMode === 'error_429') {
        return new Response(JSON.stringify({ error: { message: 'Mock rate limit reached.' } }), {
          status: 429,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (aiMode === 'error_502') {
        return new Response(JSON.stringify({ error: { message: 'Mock upstream provider failure.' } }), {
          status: 500,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (aiMode === 'error_504') {
        return new Response(JSON.stringify({ error: { message: 'Mock upstream timeout.' } }), {
          status: 504,
          headers: { 'content-type': 'application/json' },
        });
      }
      if (aiMode === 'invalid_json') {
        return new Response(
          JSON.stringify({ candidates: [{ content: { parts: [{ text: 'NOT_VALID_JSON_OUTPUT' }] } }] }),
          { status: 200, headers: { 'content-type': 'application/json' } },
        );
      }
      const plan = buildDeterministicCurriculumPlan(callNumber > 1 ? `v${callNumber}` : '');
      return new Response(
        JSON.stringify({ candidates: [{ content: { parts: [{ text: JSON.stringify(plan) }] } }] }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }
    // Allow internal loopback calls if any; block external internet calls in deterministic E2E mode.
    if (/^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?/.test(url)) {
      return originalFetch(input, init);
    }
    throw new Error(`Blocked unexpected outbound request in deterministic E2E server: ${url}`);
  };

  let origin = '';
  const getWorkerEnv = (): Env => {
    const base: Env = {
      DB: db,
      APP_NAME: 'Draftwork',
      ENVIRONMENT: 'test',
      APP_PUBLIC_URL: origin,
      ALLOWED_ORIGINS: origin,
      PROXY_IP_HMAC_SECRET: ephemeralHmacSecret,
      SESSION_TRANSPORT: 'dual',
      COOKIE_SAME_SITE: 'lax',
    };
    if (aiMode === 'error_503_unconfigured') {
      return base;
    }
    return {
      ...base,
      ACADEMY_AI_PROVIDER: 'gemini',
      ACADEMY_AI_MODEL: 'gemini-e2e-deterministic',
      ACADEMY_AI_API_KEY: ephemeralAiKey,
    };
  };

  const getProxyEnv = (): ProxyEnv => ({
    DRAFTWORK_API_ORIGIN: 'https://e2e-worker.internal',
    ALLOWED_UPSTREAM_ORIGINS: 'https://e2e-worker.internal',
    ENVIRONMENT: 'test',
    PROXY_IP_HMAC_SECRET: ephemeralHmacSecret,
  });

  const server = http.createServer(async (req, res) => {
    try {
      const method = (req.method ?? 'GET').toUpperCase();
      const rawUrl = req.url ?? '/';
      const reqUrl = new URL(rawUrl, origin);

      // Test-only loopback control plane (never exists in production Worker/Pages).
      if (reqUrl.pathname === '/__e2e/control') {
        if (method === 'GET') {
          const planCount = (db.raw.prepare('SELECT COUNT(*) as c FROM academy_generated_plans').get() as { c: number } | undefined)?.c ?? 0;
          res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
          res.end(JSON.stringify({ aiMode, aiCalls, aiDelayMs, proxyCalls, activePlanCount: Number(planCount) }));
          return;
        }
        if (method === 'POST') {
          const chunks: Buffer[] = [];
          for await (const chunk of req) chunks.push(Buffer.from(chunk));
          const body = chunks.length > 0 ? JSON.parse(Buffer.concat(chunks).toString('utf8')) as {
            aiMode?: MockAiMode;
            aiDelayMs?: number;
            resetRateLimits?: boolean;
            resetAiCalls?: boolean;
          } : {};
          if (body.aiMode) aiMode = body.aiMode;
          if (typeof body.aiDelayMs === 'number' && Number.isFinite(body.aiDelayMs)) {
            aiDelayMs = Math.max(0, Math.min(15_000, Math.round(body.aiDelayMs)));
          }
          if (body.resetAiCalls) aiCalls = 0;
          if (body.resetRateLimits) {
            try {
              db.raw.exec('DELETE FROM rate_limit_events; DELETE FROM academy_ai_usage_log;');
            } catch {
              // Ignore if table is empty or absent
            }
          }
          res.writeHead(200, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
          res.end(JSON.stringify({ ok: true, aiMode, aiDelayMs, aiCalls }));
          return;
        }
      }

      // Route ALL /api/* traffic through the REAL Cloudflare Pages proxy -> Worker -> D1.
      if (reqUrl.pathname.startsWith('/api/')) {
        proxyCalls += 1;
        const headers = new Headers();
        for (const [key, val] of Object.entries(req.headers)) {
          if (val === undefined) continue;
          if (Array.isArray(val)) val.forEach((v) => headers.append(key, v));
          else headers.set(key, val);
        }
        headers.set('cf-connecting-ip', '127.0.0.1');

        const bodyChunks: Buffer[] = [];
        if (method !== 'GET' && method !== 'HEAD') {
          for await (const chunk of req) bodyChunks.push(Buffer.from(chunk));
        }
        const requestBody = bodyChunks.length > 0 ? Buffer.concat(bodyChunks) : undefined;
        const webReq = new Request(reqUrl.toString(), {
          method,
          headers,
          body: requestBody && requestBody.byteLength > 0 ? requestBody : undefined,
        });

        const proxyRes = await proxyApiRequest(
          { request: webReq, env: getProxyEnv() },
          async (input, init) => {
            const upstreamReq = new Request(
              typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url,
              init,
            );
            return worker.fetch(upstreamReq, getWorkerEnv());
          },
        );

        const outHeaders: Record<string, string | string[]> = {};
        const withSetCookie = proxyRes.headers as Headers & { getSetCookie?: () => string[] };
        const setCookies = typeof withSetCookie.getSetCookie === 'function' ? withSetCookie.getSetCookie() : [];
        proxyRes.headers.forEach((val, key) => {
          if (key.toLowerCase() === 'set-cookie') return;
          outHeaders[key] = val;
        });
        if (setCookies.length > 0) {
          outHeaders['set-cookie'] = setCookies;
        }
        res.writeHead(proxyRes.status, outHeaders);
        if (proxyRes.body) {
          const buf = Buffer.from(await proxyRes.arrayBuffer());
          res.end(buf);
        } else {
          res.end();
        }
        return;
      }

      // Static SPA assets from dist/ with path-traversal protection
      const safeRelPath = path.normalize(decodeURIComponent(reqUrl.pathname)).replace(/^(\.\.(\/|\\|$))+/, '');
      let filePath = path.join(distDir, safeRelPath);
      if (!filePath.startsWith(distDir)) {
        res.writeHead(403, { 'content-type': 'text/plain; charset=utf-8' });
        res.end('Forbidden');
        return;
      }
      if (!fs.existsSync(filePath) || fs.statSync(filePath).isDirectory()) {
        filePath = path.join(distDir, 'index.html');
      }
      const ext = path.extname(filePath).toLowerCase();
      res.writeHead(200, {
        'content-type': MIME_TYPES[ext] ?? 'application/octet-stream',
        'x-content-type-options': 'nosniff',
        'cache-control': ext === '.html' ? 'no-store' : 'public, max-age=300',
      });
      res.end(fs.readFileSync(filePath));
    } catch (err) {
      res.writeHead(500, { 'content-type': 'application/json; charset=utf-8' });
      res.end(JSON.stringify({ error: err instanceof Error ? err.message : 'E2E server error' }));
    }
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(requestedPort, host, () => resolve());
  });

  const addr = server.address();
  const actualPort = typeof addr === 'object' && addr ? addr.port : requestedPort;
  origin = `http://${host}:${actualPort}`;

  return {
    origin,
    port: actualPort,
    setAiMode: (mode: MockAiMode, delayMs?: number) => {
      aiMode = mode;
      if (typeof delayMs === 'number' && Number.isFinite(delayMs)) {
        aiDelayMs = Math.max(0, Math.min(15_000, Math.round(delayMs)));
      }
    },
    getStats: () => {
      const planCount = (db.raw.prepare('SELECT COUNT(*) as c FROM academy_generated_plans').get() as { c: number } | undefined)?.c ?? 0;
      return { aiCalls, aiMode, proxyCalls, activePlanCount: Number(planCount) };
    },
    resetRateLimits: () => {
      try {
        db.raw.exec('DELETE FROM rate_limit_events; DELETE FROM academy_ai_usage_log;');
      } catch {
        // Ignore if tables missing
      }
    },
    close: async () => {
      globalThis.fetch = originalFetch;
      await new Promise<void>((resolve) => server.close(() => resolve()));
      db.close();
    },
  };
}

// CLI entry point: `npx tsx scripts/qa/academy-e2e-server.ts [port]`
const invokedDirectly =
  typeof process.argv[1] === 'string' &&
  path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname);

if (invokedDirectly) {
  const portArg = Number(process.argv[2] ?? process.env.E2E_PORT ?? '3100');
  startAcademyE2EServer({ port: Number.isFinite(portArg) ? portArg : 3100 })
    .then((handle) => {
      process.stdout.write(`ACADEMY_E2E_SERVER_READY ${handle.origin}\n`);
      const shutdown = () => {
        void handle.close().then(() => process.exit(0));
      };
      process.on('SIGINT', shutdown);
      process.on('SIGTERM', shutdown);
    })
    .catch((err) => {
      console.error(err);
      process.exit(1);
    });
}

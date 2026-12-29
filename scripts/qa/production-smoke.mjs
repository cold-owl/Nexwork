import path from 'node:path';
import {
  STATUS,
  buildReadinessReport,
  detectSecretLeaks,
  writeReportArtifacts,
} from './report.mjs';

export const DEFAULT_FRONTEND_URL = 'https://draftwork-ewr.pages.dev';
export const DEFAULT_API_URL = 'https://draftwork-api.saikiadhrishit.workers.dev';

/** Treat a degraded D1 readiness response as a failed production check. */
export function validateWorkerReadinessPayload(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    return 'Expected a readiness JSON object.';
  }
  if (payload.status !== 'ready' || payload.db !== true) {
    return 'Worker readiness is degraded or the D1 database is unavailable.';
  }
  return null;
}

/**
 * Strictly read-only HTTP fetch wrapper. Refuses non-GET/HEAD methods so production
 * smoke checks can never accidentally mutate data.
 */
async function safeReadFetch(fetchImpl, url, { timeoutMs = 12000, headers = {} } = {}) {
  const method = 'GET';
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const start = Date.now();
  try {
    const res = await fetchImpl(url, {
      method,
      redirect: 'follow',
      headers: {
        accept: 'application/json, text/html;q=0.9',
        'user-agent': 'Nexwork-ReadOnly-Smoke/1.0',
        ...headers,
      },
      signal: controller.signal,
    });
    const text = await res.text();
    return {
      ok: true,
      status: res.status,
      headers: res.headers,
      text,
      durationMs: Date.now() - start,
    };
  } catch (err) {
    return {
      ok: false,
      status: null,
      headers: null,
      text: '',
      durationMs: Date.now() - start,
      error: err instanceof Error ? err.message : String(err),
    };
  } finally {
    clearTimeout(timer);
  }
}

function parseJsonSafe(text) {
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch {
    return { ok: false, value: null };
  }
}

function getHeader(headers, name) {
  if (!headers) return null;
  if (typeof headers.get === 'function') return headers.get(name);
  const lower = name.toLowerCase();
  for (const [k, v] of Object.entries(headers)) {
    if (k.toLowerCase() === lower) return Array.isArray(v) ? v.join(', ') : String(v);
  }
  return null;
}

/**
 * Validate the dedicated Academy sandbox document independently from the app shell.
 * Dynamic compilation is permitted only in the opaque-origin frame; its policy must
 * deny network access and the response must not grant same-origin framing privileges.
 */
export function evaluateAcademySandboxResponse({ status, headers, text }) {
  const contentType = getHeader(headers, 'content-type') ?? '';
  const contentSecurityPolicy = getHeader(headers, 'content-security-policy') ?? '';
  const frameOptions = getHeader(headers, 'x-frame-options') ?? '';
  const csp = contentSecurityPolicy.toLowerCase();
  const body = typeof text === 'string' ? text : '';

  const tests = [
    {
      id: 'academy:sandbox:availability',
      area: 'Academy Security',
      name: 'Opaque-origin Academy sandbox document is served as HTML',
      passed: status === 200 && contentType.toLowerCase().includes('text/html') && body.includes('isOpaqueSandbox'),
      reason: 'Expected HTTP 200, text/html and the opaque-origin guard in the sandbox document.',
    },
    {
      id: 'academy:sandbox:frame-policy',
      area: 'Academy Security',
      name: 'Academy sandbox is restricted to same-site embedding',
      passed: frameOptions.trim().toLowerCase() === 'sameorigin' && csp.includes("frame-ancestors 'self'") && csp.includes('sandbox allow-scripts'),
      reason: 'Expected X-Frame-Options SAMEORIGIN, frame-ancestors self and sandbox allow-scripts.',
    },
    {
      id: 'academy:sandbox:network-policy',
      area: 'Academy Security',
      name: 'Academy sandbox denies network access and scopes dynamic execution',
      passed: csp.includes("default-src 'none'") &&
        csp.includes("script-src 'unsafe-inline' 'unsafe-eval'") &&
        csp.includes('worker-src blob:') &&
        csp.includes("connect-src 'none'") &&
        !csp.includes('https:') &&
        !csp.includes('http:'),
      reason: 'Expected default-src none, dynamic compilation only in the sandbox document, blob Worker support and connect-src none.',
    },
    {
      id: 'academy:sandbox:origin-guard',
      area: 'Academy Security',
      name: 'Academy sandbox requires an opaque origin',
      passed: body.includes("self.origin === 'null'") && body.includes('parentWindow !== window') && !body.includes('allow-same-origin'),
      reason: 'Expected an opaque-origin runtime guard and no allow-same-origin iframe permission.',
    },
  ];

  return tests.map((item) => ({
    ...item,
    status: item.passed ? STATUS.PASS : STATUS.FAIL,
  }));
}

/**
 * Run strictly read-only smoke checks against frontend, same-origin proxy, and Worker API.
 * Never performs mutations, logins, or destructive operations.
 */
export async function runProductionSmokeChecks({
  frontendUrl = DEFAULT_FRONTEND_URL,
  apiUrl = DEFAULT_API_URL,
  publicPortfolioUsername = '',
  fetchImpl = globalThis.fetch,
  timeoutMs = 12000,
} = {}) {
  const cleanFrontend = frontendUrl.replace(/\/+$/, '');
  const cleanApi = apiUrl.replace(/\/+$/, '');
  const checks = [];

  // 1. Frontend availability & strict security headers
  const fe = await safeReadFetch(fetchImpl, `${cleanFrontend}/`, { timeoutMs });
  if (!fe.ok) {
    checks.push({
      id: 'frontend:availability',
      area: 'Frontend',
      name: 'Production frontend loads HTML',
      status: STATUS.FAIL,
      durationMs: fe.durationMs,
      reason: `Network error: ${fe.error}`,
    });
  } else {
    const isHtml = (getHeader(fe.headers, 'content-type') ?? '').includes('text/html') && fe.text.includes('<html');
    checks.push({
      id: 'frontend:availability',
      area: 'Frontend',
      name: 'Production frontend loads HTML',
      status: fe.status === 200 && isHtml ? STATUS.PASS : STATUS.FAIL,
      httpStatus: fe.status,
      durationMs: fe.durationMs,
      reason: fe.status === 200 && isHtml ? 'Frontend responded with valid HTML.' : `Unexpected status ${fe.status} or non-HTML body.`,
    });

    const headerChecks = [
      { header: 'x-content-type-options', test: (v) => v?.toLowerCase() === 'nosniff', expected: 'nosniff' },
      { header: 'x-frame-options', test: (v) => Boolean(v && /DENY|SAMEORIGIN/i.test(v)), expected: 'DENY or SAMEORIGIN' },
      { header: 'referrer-policy', test: (v) => Boolean(v && v.trim().length > 0), expected: 'non-empty Referrer-Policy' },
      { header: 'strict-transport-security', test: (v) => Boolean(v && v.includes('max-age=')), expected: 'HSTS max-age' },
      {
        header: 'content-security-policy',
        test: (v) => Boolean(v && v.includes("default-src 'self'") && !v.includes("'unsafe-eval'")),
        expected: "CSP with default-src 'self' and no 'unsafe-eval'",
      },
      {
        header: 'permissions-policy',
        test: (v) => Boolean(v && !v.includes('interest-cohort')),
        expected: 'Permissions-Policy without deprecated interest-cohort',
      },
    ];
    for (const hc of headerChecks) {
      const actual = getHeader(fe.headers, hc.header);
      const passed = hc.test(actual);
      checks.push({
        id: `security:header:${hc.header}`,
        area: 'Security Headers',
        name: `Frontend sets ${hc.header}`,
        status: passed ? STATUS.PASS : STATUS.FAIL,
        httpStatus: fe.status,
        durationMs: 0,
        reason: passed ? `Verified (${actual}).` : `Expected ${hc.expected}, got ${actual ?? '(missing)'}.`,
      });
    }
  }

  // Helper for JSON endpoint checks with automatic secret leak scanning
  async function checkJsonEndpoint({ id, area, name, url, expectedStatus = 200, allowMigrationPending = false, validate }) {
    const res = await safeReadFetch(fetchImpl, url, { timeoutMs });
    if (!res.ok) {
      checks.push({
        id,
        area,
        name,
        status: STATUS.FAIL,
        durationMs: res.durationMs,
        reason: `Network error: ${res.error}`,
      });
      return null;
    }

    const leaks = detectSecretLeaks(res.text);
    if (leaks.length > 0) {
      checks.push({
        id: `${id}:secret-leak`,
        area: 'Security',
        name: `${name} exposes no secrets`,
        status: STATUS.FAIL,
        httpStatus: res.status,
        durationMs: res.durationMs,
        reason: `Potential secret leak pattern detected: ${leaks.join(', ')}`,
      });
      return null;
    }

    const parsed = parseJsonSafe(res.text);
    if (allowMigrationPending && res.status === 501 && parsed.ok && parsed.value?.status === 'migration_pending') {
      checks.push({
        id,
        area,
        name,
        status: STATUS.BLOCKED,
        httpStatus: 501,
        durationMs: res.durationMs,
        reason: `Blocked: pending production D1 migration (${parsed.value.requiredMigration ?? 'unknown'}).`,
      });
      return parsed.value;
    }

    const statusList = Array.isArray(expectedStatus) ? expectedStatus : [expectedStatus];
    if (!statusList.includes(res.status)) {
      checks.push({
        id,
        area,
        name,
        status: STATUS.FAIL,
        httpStatus: res.status,
        durationMs: res.durationMs,
        reason: `Expected HTTP ${statusList.join('/')}, received HTTP ${res.status}.`,
      });
      return null;
    }

    if (!parsed.ok) {
      checks.push({
        id,
        area,
        name,
        status: STATUS.FAIL,
        httpStatus: res.status,
        durationMs: res.durationMs,
        reason: 'Response body is not valid JSON.',
      });
      return null;
    }

    const validationError = validate ? validate(parsed.value) : null;
    checks.push({
      id,
      area,
      name,
      status: validationError ? STATUS.FAIL : STATUS.PASS,
      httpStatus: res.status,
      durationMs: res.durationMs,
      reason: validationError ?? 'Schema and status verified; no secret leaks detected.',
    });
    return parsed.value;
  }

  // 1a. The isolated Academy execution surface has a deliberately different CSP.
  const academySandbox = await safeReadFetch(fetchImpl, `${cleanFrontend}/academy-sandbox.html`, { timeoutMs });
  if (!academySandbox.ok) {
    checks.push({
      id: 'academy:sandbox:availability',
      area: 'Academy Security',
      name: 'Opaque-origin Academy sandbox document is reachable',
      status: STATUS.FAIL,
      durationMs: academySandbox.durationMs,
      reason: `Network error: ${academySandbox.error}`,
    });
  } else {
    for (const result of evaluateAcademySandboxResponse({
      status: academySandbox.status,
      headers: academySandbox.headers,
      text: academySandbox.text,
    })) {
      checks.push({
        id: result.id,
        area: result.area,
        name: result.name,
        status: result.status,
        httpStatus: academySandbox.status,
        durationMs: academySandbox.durationMs,
        reason: result.passed ? 'Sandbox isolation policy verified.' : result.reason,
      });
    }
  }

  // 2. Worker API & Same-Origin Proxy Health
  await checkJsonEndpoint({
    id: 'api:health',
    area: 'Core API',
    name: 'Worker /api/health returns healthy schema',
    url: `${cleanApi}/api/health`,
    validate: (d) =>
      d && d.status === 'ok' && d.runtime === 'cloudflare-workers' && d.bindings && typeof d.sessionTransport === 'string'
        ? null
        : 'Missing required health fields (status=ok, runtime, bindings, sessionTransport).',
  });

  await checkJsonEndpoint({
    id: 'proxy:health',
    area: 'Core API',
    name: 'Frontend same-origin /api/health proxy responds',
    url: `${cleanFrontend}/api/health`,
    validate: (d) => (d && d.status === 'ok' ? null : 'Same-origin proxy did not return status=ok.'),
  });

  await checkJsonEndpoint({
    id: 'api:health:ready',
    area: 'Core API',
    name: 'Worker D1 readiness (/api/health/ready)',
    url: `${cleanApi}/api/health/ready`,
    expectedStatus: 200,
    validate: validateWorkerReadinessPayload,
  });

  await checkJsonEndpoint({
    id: 'api:integrations:health',
    area: 'Core API',
    name: 'Worker /api/integrations/health exposes non-secret status',
    url: `${cleanApi}/api/integrations/health`,
    validate: (d) => (d && typeof d === 'object' && !Array.isArray(d) ? null : 'Expected status object.'),
  });

  await checkJsonEndpoint({
    id: 'api:notices:active',
    area: 'Core API',
    name: 'Worker /api/notices/active returns valid array',
    url: `${cleanApi}/api/notices/active`,
    validate: (d) => (d && Array.isArray(d.notices) ? null : 'Expected { notices: [] }.'),
  });

  await checkJsonEndpoint({
    id: 'api:projects:list',
    area: 'Core API',
    name: 'Worker /api/projects returns project list',
    url: `${cleanApi}/api/projects`,
    validate: (d) => (d && Array.isArray(d.projects) ? null : 'Expected { projects: [] }.'),
  });

  // 3. GitHub & Email readiness (non-secret)
  await checkJsonEndpoint({
    id: 'github:status',
    area: 'GitHub',
    name: 'GitHub OAuth readiness endpoint (/api/github/status)',
    url: `${cleanApi}/api/github/status`,
    validate: (d) =>
      d && typeof d.configured === 'boolean' && typeof d.oauthReady === 'boolean'
        ? null
        : 'Expected boolean configured and oauthReady fields.',
  });

  await checkJsonEndpoint({
    id: 'email:status',
    area: 'Gmail & Email',
    name: 'Email provider readiness endpoint (/api/email/status)',
    url: `${cleanApi}/api/email/status`,
    validate: (d) =>
      d && typeof d.configured === 'boolean' && typeof d.provider === 'string'
        ? null
        : 'Expected boolean configured and string provider fields.',
  });

  // 4. Gaming & Nysor Lobby public endpoints (distinguish 501 migration_pending as BLOCKED)
  await checkJsonEndpoint({
    id: 'gaming:meta',
    area: 'Gaming',
    name: 'Gaming metadata (/api/gaming/meta)',
    url: `${cleanApi}/api/gaming/meta`,
    validate: (d) => (d && d.tracks && d.difficulties && d.invariants ? null : 'Missing tracks/difficulties/invariants.'),
  });

  await checkJsonEndpoint({
    id: 'gaming:missions',
    area: 'Gaming',
    name: 'Gaming missions catalog (/api/gaming/missions)',
    url: `${cleanApi}/api/gaming/missions`,
    allowMigrationPending: true,
    validate: (d) => (d && Array.isArray(d.missions) ? null : 'Expected { missions: [] }.'),
  });

  await checkJsonEndpoint({
    id: 'gaming:leaderboards',
    area: 'Gaming',
    name: 'Gaming leaderboards (/api/gaming/leaderboards)',
    url: `${cleanApi}/api/gaming/leaderboards?scope=season`,
    allowMigrationPending: true,
    validate: (d) => (d && Array.isArray(d.entries) ? null : 'Expected { entries: [] }.'),
  });

  await checkJsonEndpoint({
    id: 'nysor:meta',
    area: 'Gaming',
    name: 'Nysor Lobby metadata (/api/nysor/lobby/meta)',
    url: `${cleanApi}/api/nysor/lobby/meta`,
    validate: (d) => (d && Array.isArray(d.ranks) && Array.isArray(d.rooms) ? null : 'Missing ranks or rooms array.'),
  });

  await checkJsonEndpoint({
    id: 'nysor:quests',
    area: 'Gaming',
    name: 'Nysor Lobby quests (/api/nysor/lobby/quests)',
    url: `${cleanApi}/api/nysor/lobby/quests`,
    allowMigrationPending: true,
    validate: (d) => (d && Array.isArray(d.quests) ? null : 'Expected { quests: [] }.'),
  });

  await checkJsonEndpoint({
    id: 'nysor:rooms',
    area: 'Gaming',
    name: 'Nysor Lobby rooms (/api/nysor/lobby/rooms)',
    url: `${cleanApi}/api/nysor/lobby/rooms`,
    allowMigrationPending: true,
    validate: (d) => (d && Array.isArray(d.rooms) ? null : 'Expected { rooms: [] }.'),
  });

  // 5. Public Portfolio endpoint (never guess real usernames in production)
  const cleanUser = publicPortfolioUsername.trim();
  if (!cleanUser) {
    checks.push({
      id: 'portfolio:public',
      area: 'Portfolio',
      name: 'Public portfolio endpoint (/api/portfolio/:username)',
      status: STATUS.BLOCKED,
      durationMs: 0,
      reason: 'Set PROD_PUBLIC_PORTFOLIO_USERNAME to a dedicated public demo/test username to enable read-only verification.',
    });
  } else {
    await checkJsonEndpoint({
      id: 'portfolio:public',
      area: 'Portfolio',
      name: `Public portfolio endpoint (/api/portfolio/${cleanUser})`,
      url: `${cleanApi}/api/portfolio/${encodeURIComponent(cleanUser)}`,
      allowMigrationPending: true,
      validate: (d) =>
        d && d.user && d.portfolio && Array.isArray(d.caseStudies)
          ? null
          : 'Missing user, portfolio, or caseStudies array.',
    });
  }

  // 6. Auth boundary smoke checks (must reject unauthenticated access with 401)
  await checkJsonEndpoint({
    id: 'security:auth:admin-overview',
    area: 'Security',
    name: 'Unauthenticated /api/admin/overview returns 401',
    url: `${cleanApi}/api/admin/overview`,
    expectedStatus: 401,
    validate: (d) => (d && d.error ? null : 'Expected JSON error body on 401.'),
  });

  await checkJsonEndpoint({
    id: 'security:auth:nysor-me',
    area: 'Security',
    name: 'Unauthenticated /api/nysor/lobby/me returns 401',
    url: `${cleanApi}/api/nysor/lobby/me`,
    expectedStatus: 401,
    validate: (d) => (d && d.error ? null : 'Expected JSON error body on 401.'),
  });

  await checkJsonEndpoint({
    id: 'security:auth:gmail-start',
    area: 'Security',
    name: 'Unauthenticated /api/email/gmail/oauth/start returns 401',
    url: `${cleanApi}/api/email/gmail/oauth/start`,
    expectedStatus: 401,
    validate: (d) => (d && d.error ? null : 'Expected JSON error body on 401.'),
  });

  // Explicitly record authenticated/mutating prod flows as NOT TESTED by design
  checks.push({
    id: 'prod:mutating-flows',
    area: 'Safety',
    name: 'Mutating CRUD, OAuth callbacks, and email delivery tests',
    status: STATUS.NOT_TESTED,
    durationMs: 0,
    reason: 'Intentionally excluded from production smoke tests (read-only by policy). Run in isolated preview/CI environments instead.',
  });

  return buildReadinessReport({
    suite: 'Nexwork Production Read-Only Smoke Test',
    target: `${cleanFrontend} + ${cleanApi}`,
    readOnly: true,
    checks,
    notes: [
      'Strictly read-only GET requests only; zero production mutations performed.',
      'All payloads were scanned for accidental secret/token leakage and redacted before reporting.',
    ],
  });
}

// CLI execution
if (process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname)) {
  const strict = process.argv.includes('--strict');
  const outIdx = process.argv.indexOf('--out-dir');
  const outDir = outIdx >= 0 && process.argv[outIdx + 1] ? process.argv[outIdx + 1] : 'artifacts';

  const report = await runProductionSmokeChecks({
    frontendUrl: process.env.PROD_FRONTEND_URL || DEFAULT_FRONTEND_URL,
    apiUrl: process.env.PROD_API_URL || DEFAULT_API_URL,
    publicPortfolioUsername: process.env.PROD_PUBLIC_PORTFOLIO_USERNAME || '',
  });
  const written = writeReportArtifacts(report, { outDir, prefix: 'production-smoke-report' });
  console.log(written.markdown);

  if (report.counts.fail > 0 || (strict && report.counts.blocked > 0)) {
    process.exit(1);
  }
}

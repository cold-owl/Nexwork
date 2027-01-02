import assert from 'node:assert/strict';
import test from 'node:test';
import { startAcademyE2EServer } from '../../scripts/qa/academy-e2e-server.ts';

function getSessionCookie(res: Response): string {
  const withHelper = res.headers as Headers & { getSetCookie?: () => string[] };
  const cookies = typeof withHelper.getSetCookie === 'function'
    ? withHelper.getSetCookie()
    : [res.headers.get('set-cookie') ?? ''];
  const match = cookies.find((c) => c.startsWith('draftwork_session='));
  assert.ok(match, 'Expected draftwork_session Set-Cookie header');
  assert.match(match, /HttpOnly/i);
  assert.match(match, /SameSite=Lax/i);
  assert.match(match, /Path=\//i);
  return match.split(';')[0];
}

function assertNoPrivateAnswerKeyLeak(rawJsonText: string, label: string): void {
  assert.doesNotMatch(rawJsonText, /"answerIndex"\s*:/, `${label} must never expose answerIndex`);
  assert.doesNotMatch(rawJsonText, /PRIVATE_ANSWER_KEY_EXPLANATION_/, `${label} must never expose checkpoint explanations`);
  assert.doesNotMatch(rawJsonText, /PRIVATE_EXERCISE_EXPLANATION_/, `${label} must never expose exercise explanations`);
}

test('Academy E2E proxy->Worker->D1 harness enforces schema projection, isolation, concurrency, and 401/403/409/429/502/503/504 errors', async () => {
  const handle = await startAcademyE2EServer({ port: 0 });
  const base = handle.origin;

  try {
    // 1. 401 unauthenticated generation blocked
    const unauthRes = await fetch(`${base}/api/academy/plan/generate`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin: base,
        'x-requested-with': 'Draftwork',
      },
      body: JSON.stringify({ focus: 'test' }),
    });
    assert.equal(unauthRes.status, 401);
    const unauthJson = await unauthRes.json() as { code?: string; layer?: string };
    assert.equal(unauthJson.code, 'AUTH_REQUIRED');
    assert.equal(unauthJson.layer, 'worker_auth');

    // 2. 403 cross-origin blocked at Pages proxy
    const crossOriginRes = await fetch(`${base}/api/academy/plan/generate`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin: 'https://evil.example',
        'x-requested-with': 'Draftwork',
      },
      body: JSON.stringify({ focus: 'test' }),
    });
    assert.equal(crossOriginRes.status, 403);
    const crossOriginJson = await crossOriginRes.json() as { code?: string; layer?: string };
    assert.equal(crossOriginJson.code, 'CROSS_ORIGIN_REQUEST_BLOCKED');
    assert.equal(crossOriginJson.layer, 'pages_proxy');

    // 3. Register Account A & Account B via real Pages proxy
    const regA = await fetch(`${base}/api/auth/register`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin: base,
        'x-requested-with': 'Draftwork',
        'x-draftwork-cookie-only': '1',
      },
      body: JSON.stringify({
        username: 'academy-harness-a',
        email: 'harness-a@example.test',
        password: 'StrongPassword123!',
        displayName: 'Harness User A',
        skills: ['Python'],
      }),
    });
    assert.equal(regA.status, 201, await regA.clone().text());
    const cookieA = getSessionCookie(regA);

    const regB = await fetch(`${base}/api/auth/register`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin: base,
        'x-requested-with': 'Draftwork',
        'x-draftwork-cookie-only': '1',
      },
      body: JSON.stringify({
        username: 'academy-harness-b',
        email: 'harness-b@example.test',
        password: 'StrongPassword123!',
        displayName: 'Harness User B',
        skills: ['Rust'],
      }),
    });
    assert.equal(regB.status, 201, await regB.clone().text());
    const cookieB = getSessionCookie(regB);

    // 4. 409 generating before saving profile
    const noProfileRes = await fetch(`${base}/api/academy/plan/generate`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin: base,
        cookie: cookieA,
        'x-requested-with': 'Draftwork',
      },
      body: JSON.stringify({ focus: 'CLI tool' }),
    });
    assert.equal(noProfileRes.status, 409);
    assert.equal((await noProfileRes.json() as { code?: string }).code, 'profile_required');

    // 5. Save profile for Account A & verify missing CSRF header returns 403
    const missingCsrf = await fetch(`${base}/api/academy/profile`, {
      method: 'PUT',
      headers: { 'content-type': 'application/json', origin: base, cookie: cookieA },
      body: JSON.stringify({ experienceLevel: 'beginner' }),
    });
    assert.equal(missingCsrf.status, 403);
    assert.equal((await missingCsrf.json() as { code?: string }).code, 'WORKER_CSRF_HEADER_MISSING');

    const saveA = await fetch(`${base}/api/academy/profile`, {
      method: 'PUT',
      headers: {
        'content-type': 'application/json',
        origin: base,
        cookie: cookieA,
        'x-requested-with': 'Draftwork',
      },
      body: JSON.stringify({
        experienceLevel: 'beginner',
        knownLanguages: ['html'],
        targetLanguages: ['python'],
        goalId: 'python-zero',
        customGoal: 'Build a tested CLI',
        pace: 'steady',
        dailyMinutes: 45,
        explanationStyle: 'step_by_step',
      }),
    });
    assert.equal(saveA.status, 200);

    // 6. Generate valid curriculum for Account A & verify private answer-key projection
    handle.resetRateLimits();
    handle.setAiMode('ok');
    const genA = await fetch(`${base}/api/academy/plan/generate`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin: base,
        cookie: cookieA,
        'x-requested-with': 'Draftwork',
      },
      body: JSON.stringify({ focus: 'Build a tested CLI' }),
    });
    assert.equal(genA.status, 201);
    const genText = await genA.text();
    assertNoPrivateAnswerKeyLeak(genText, 'POST /api/academy/plan/generate');
    const genJson = JSON.parse(genText) as {
      plan: { id: string; schemaVersion: number; tracks: Array<{ lessons: Array<{ id: string }> }> };
    };
    assert.equal(genJson.plan.schemaVersion, 3);
    assert.equal(genJson.plan.tracks[0]?.lessons.length, 4);

    // 7. Verify GET /api/academy/plan restores same plan without leaking answer keys
    const getA = await fetch(`${base}/api/academy/plan`, { headers: { cookie: cookieA } });
    assert.equal(getA.status, 200);
    const getAText = await getA.text();
    assertNoPrivateAnswerKeyLeak(getAText, 'GET /api/academy/plan');
    const getAJson = JSON.parse(getAText) as { plan: { id: string } | null };
    assert.equal(getAJson.plan?.id, genJson.plan.id);

    // 8. Account B cannot read or restore Account A's curriculum
    const getB = await fetch(`${base}/api/academy/plan`, { headers: { cookie: cookieB } });
    assert.equal(getB.status, 200);
    assert.equal((await getB.json() as { plan: unknown }).plan, null);

    const restoreSteal = await fetch(`${base}/api/academy/plan/${encodeURIComponent(genJson.plan.id)}/restore`, {
      method: 'POST',
      headers: { origin: base, cookie: cookieB, 'x-requested-with': 'Draftwork' },
    });
    assert.equal(restoreSteal.status, 404);

    // 9. Verify 429, 502, 503, 504 error modes from mock AI provider
    for (const [mode, expectedStatus] of [
      ['error_429', 429],
      ['error_502', 502],
      ['error_503_unconfigured', 503],
      ['error_504', 504],
    ] as const) {
      handle.resetRateLimits();
      handle.setAiMode(mode);
      const errRes = await fetch(`${base}/api/academy/plan/generate`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: base,
          cookie: cookieA,
          'x-requested-with': 'Draftwork',
        },
        body: JSON.stringify({ focus: `Error check ${mode}` }),
      });
      assert.equal(errRes.status, expectedStatus, `Expected ${expectedStatus} for mode ${mode}`);
      const errBody = await errRes.json() as { error?: string; code?: string; layer?: string; requestId?: string };
      assert.ok(errBody.error && errBody.code && errBody.requestId);
      assert.equal(errBody.layer, 'academy_ai');
    }

    // 10. Verify concurrent POST /api/academy/plan/generate requests stay consistent
    handle.resetRateLimits();
    handle.setAiMode('slow', 150);
    const [conc1, conc2] = await Promise.all([
      fetch(`${base}/api/academy/plan/generate`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: base,
          cookie: cookieA,
          'x-requested-with': 'Draftwork',
        },
        body: JSON.stringify({ focus: 'Concurrent plan 1' }),
      }),
      fetch(`${base}/api/academy/plan/generate`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: base,
          cookie: cookieA,
          'x-requested-with': 'Draftwork',
        },
        body: JSON.stringify({ focus: 'Concurrent plan 2' }),
      }),
    ]);
    for (const res of [conc1, conc2]) {
      assert.ok(res.status === 201 || res.status === 409, `Expected 201 or 409 under concurrency, got ${res.status}`);
      assertNoPrivateAnswerKeyLeak(await res.text(), `Concurrent generate (${res.status})`);
    }
    assert.ok(conc1.status === 201 || conc2.status === 201, 'At least one concurrent generation must succeed');

    const histRes = await fetch(`${base}/api/academy/plan/history`, { headers: { cookie: cookieA } });
    assert.equal(histRes.status, 200);
    const histText = await histRes.text();
    assertNoPrivateAnswerKeyLeak(histText, 'GET /api/academy/plan/history');
    const histJson = JSON.parse(histText) as { plans: Array<{ id: string; version: number; status: string }> };
    const activePlans = histJson.plans.filter((p) => p.status === 'active');
    assert.equal(activePlans.length, 1, 'Exactly one active plan must remain after concurrent generations');
    const versionSet = new Set(histJson.plans.map((p) => p.version));
    assert.equal(versionSet.size, histJson.plans.length, 'Plan versions must be unique');

    // Also verify invalid_json from AI provider maps cleanly to 502
    handle.resetRateLimits();
    handle.setAiMode('invalid_json');
    const invalidJsonRes = await fetch(`${base}/api/academy/plan/generate`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        origin: base,
        cookie: cookieA,
        'x-requested-with': 'Draftwork',
      },
      body: JSON.stringify({ focus: 'Invalid JSON check' }),
    });
    assert.equal(invalidJsonRes.status, 502);
  } finally {
    await handle.close();
  }
});

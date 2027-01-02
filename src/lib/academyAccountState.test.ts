import assert from 'node:assert/strict';
import test from 'node:test';
import {
  EMPTY_ONBOARDING_VALUES,
  areOnboardingValuesEqual,
  buildAcademyDraftKeys,
  classifyAcademyApiError,
  evaluatePlanProfileSync,
  getLabContextKey,
  getOnboardingFormKey,
  isAbortError,
  onboardingValuesFromProfile,
  reconcilePlanSelection,
} from './academyAccountState.ts';
import type { LearnerProfile } from './academy.ts';

function makeProfile(overrides: Partial<LearnerProfile> = {}): LearnerProfile {
  return {
    userId: 'user-a',
    experienceLevel: 'intermediate',
    knownLanguages: ['python'],
    targetLanguages: ['rust'],
    goalId: 'python-zero',
    customGoal: 'Build a CLI parser',
    pace: 'intensive',
    dailyMinutes: 90,
    explanationStyle: 'code_first',
    weakAreas: [],
    strengths: [],
    updatedAt: '2026-12-31T01:00:00.000Z',
    ...overrides,
  };
}

test('classifyAcademyApiError distinguishes 401, 403 permission vs CSRF/CORS/origin, 409, 429, 5xx, 400, and network errors', () => {
  const err401 = classifyAcademyApiError({ status: 401, message: 'Sign in required.' });
  assert.equal(err401.kind, 'unauthorized');
  assert.equal(err401.viewState, 'unauthorized');

  const err403Perm = classifyAcademyApiError({ status: 403, message: 'Only the post author can accept a reply.' });
  assert.equal(err403Perm.kind, 'forbidden');
  assert.equal(err403Perm.viewState, 'unauthorized');

  const err403Csrf = classifyAcademyApiError({ status: 403, message: 'Missing CSRF protection header.' });
  assert.equal(err403Csrf.kind, 'security_config');
  assert.equal(err403Csrf.viewState, 'unavailable');
  assert.match(err403Csrf.message, /security\/configuration/i);

  const err403Origin = classifyAcademyApiError({ status: 403, message: 'Cross-origin request blocked.' });
  assert.equal(err403Origin.kind, 'security_config');
  assert.match(err403Origin.message, /official Draftwork origin/i);

  const err409 = classifyAcademyApiError({ status: 409, code: 'PREREQUISITES_REQUIRED', message: 'Complete prerequisites first.' });
  assert.equal(err409.kind, 'conflict');
  assert.equal(err409.viewState, 'validation_error');

  const err429 = classifyAcademyApiError({ status: 429, message: 'AI quota reached.' });
  assert.equal(err429.kind, 'rate_limited');
  assert.equal(err429.viewState, 'unavailable');

  const err502 = classifyAcademyApiError({ status: 502, message: 'AI provider failed.' });
  assert.equal(err502.kind, 'provider_error');
  assert.equal(err502.viewState, 'provider_error');

  const err500 = classifyAcademyApiError({ status: 500 });
  assert.equal(err500.kind, 'provider_error');
  assert.equal(err500.viewState, 'provider_error');

  const err400 = classifyAcademyApiError({ status: 400, message: 'Invalid goal.' });
  assert.equal(err400.kind, 'validation_error');

  const errNet = classifyAcademyApiError({ status: 0, message: 'Offline.' });
  assert.equal(errNet.kind, 'network_error');

  const abortErr = Object.assign(new Error('Aborted'), { name: 'AbortError' });
  assert.equal(isAbortError(abortErr), true);
  assert.equal(isAbortError(new Error('Other')), false);
});

test('classifyAcademyApiError distinguishes proxy, Worker CSRF, HMAC verification, auth, and AI config errors with request IDs', () => {
  const pagesRejected = classifyAcademyApiError({
    status: 403,
    code: 'CROSS_ORIGIN_REQUEST_BLOCKED',
    layer: 'pages_proxy',
    requestId: 'req-pages-001',
    message: 'Cross-origin request blocked.',
    remediation: 'Reload the page and submit the request from the same Draftwork origin.',
  });
  assert.equal(pagesRejected.kind, 'security_config');
  assert.equal(pagesRejected.layer, 'pages_proxy');
  assert.match(pagesRejected.message, /Pages proxy/i);
  assert.match(pagesRejected.message, /req-pages-001/);

  const workerRejected = classifyAcademyApiError({
    status: 403,
    code: 'WORKER_ORIGIN_CONFIG_MISSING',
    layer: 'worker_csrf',
    requestId: 'req-worker-002',
    message: 'Cross-origin request blocked.',
    remediation: 'Configure APP_PUBLIC_URL and ALLOWED_ORIGINS in the Worker environment settings.',
  });
  assert.equal(workerRejected.kind, 'security_config');
  assert.equal(workerRejected.layer, 'worker_csrf');
  assert.match(workerRejected.message, /Worker CSRF\/origin check/i);
  assert.match(workerRejected.message, /APP_PUBLIC_URL/);
  assert.match(workerRejected.message, /req-worker-002/);

  const proxyHmacMissing = classifyAcademyApiError({
    status: 503,
    code: 'PROXY_IP_VERIFICATION_UNAVAILABLE',
    diagnosticCode: 'proxy_signature_invalid',
    layer: 'worker_proxy_verification',
    requestId: 'req-hmac-003',
    message: 'The Pages proxy signature could not be verified.',
    remediation: 'Ensure PROXY_IP_HMAC_SECRET matches in both Cloudflare runtimes.',
  });
  assert.equal(proxyHmacMissing.kind, 'security_config');
  assert.equal(proxyHmacMissing.viewState, 'unavailable');
  assert.match(proxyHmacMissing.message, /Worker proxy verification/i);
  assert.match(proxyHmacMissing.message, /PROXY_IP_HMAC_SECRET/);
  assert.match(proxyHmacMissing.message, /req-hmac-003/);

  const aiUnconfigured = classifyAcademyApiError({
    status: 503,
    code: 'ai_not_configured',
    layer: 'academy_ai',
    requestId: 'req-ai-004',
    message: 'No AI provider is selected.',
  });
  assert.equal(aiUnconfigured.kind, 'provider_error');
  assert.equal(aiUnconfigured.viewState, 'provider_error');
  assert.match(aiUnconfigured.message, /AI provider not configured/i);
  assert.doesNotMatch(aiUnconfigured.message, /cross[- ]origin/i);
  assert.match(aiUnconfigured.message, /req-ai-004/);
});

test('buildAcademyDraftKeys and getLabContextKey strictly isolate drafts per user and never use legacy unscoped keys', () => {
  const userA = buildAcademyDraftKeys('user-a', 'lesson-01');
  const userB = buildAcademyDraftKeys('user-b', 'lesson-01');
  const anon = buildAcademyDraftKeys(null, 'lesson-01');

  assert.notEqual(userA.text, userB.text);
  assert.notEqual(userA.arch, userB.arch);
  assert.notEqual(userA.project, userB.project);
  assert.notEqual(userA.text, anon.text);
  assert.notEqual(userB.text, anon.text);

  // Never matches legacy unscoped `academy_draft:<lessonId>` key
  assert.notEqual(userA.text, 'academy_draft:lesson-01');
  assert.notEqual(anon.text, 'academy_draft:lesson-01');

  // Encodes unsafe delimiters cleanly
  const encoded = buildAcademyDraftKeys('user:a/b', 'lesson-01');
  assert.ok(encoded.text.includes('user%3Aa%2Fb'));

  assert.notEqual(getLabContextKey('user-a', 'lesson-01'), getLabContextKey('user-b', 'lesson-01'));
  assert.equal(getLabContextKey(null, 'lesson-01'), 'anon::lesson-01');
});

test('getOnboardingFormKey and onboardingValuesFromProfile reset cleanly when switching Account A -> Account B with no profile', () => {
  const profileA = makeProfile({ userId: 'user-a', updatedAt: '2026-12-31T01:00:00.000Z' });
  const keyA = getOnboardingFormKey('user-a', profileA);
  const keyAUpdated = getOnboardingFormKey('user-a', { ...profileA, updatedAt: '2026-12-31T02:00:00.000Z' });
  const keyBEmpty = getOnboardingFormKey('user-b', null);
  const keyBMismatch = getOnboardingFormKey('user-b', profileA);

  assert.notEqual(keyA, keyAUpdated);
  assert.notEqual(keyA, keyBEmpty);
  assert.equal(keyBEmpty, 'user-b::none');
  assert.equal(keyBMismatch, 'user-b::mismatch::none');

  // Switching to null profile resets every field back to clean defaults
  const valuesA = onboardingValuesFromProfile(profileA);
  assert.equal(valuesA.experienceLevel, 'intermediate');
  assert.equal(valuesA.customGoal, 'Build a CLI parser');

  const valuesB = onboardingValuesFromProfile(null);
  assert.deepEqual(valuesB, EMPTY_ONBOARDING_VALUES);
  assert.equal(areOnboardingValuesEqual(valuesA, valuesB), false);
  assert.equal(areOnboardingValuesEqual(valuesB, EMPTY_ONBOARDING_VALUES), true);
  assert.equal(
    areOnboardingValuesEqual(
      { ...valuesA, knownLanguageInput: 'python,  sql ' },
      { ...valuesA, knownLanguageInput: 'python, sql' },
    ),
    true,
  );
});

test('evaluatePlanProfileSync detects matching, outdated, missing profile, and missing plan accurately', () => {
  assert.equal(evaluatePlanProfileSync(null, null).state, 'no_profile');
  assert.equal(
    evaluatePlanProfileSync(makeProfile({ updatedAt: '2026-12-31T01:00:00.000Z' }), null).state,
    'no_plan',
  );

  const matching = evaluatePlanProfileSync(
    { updatedAt: '2026-12-31T01:00:00.000Z' },
    { version: 2, createdAt: '2026-12-31T01:00:05.000Z' },
  );
  assert.equal(matching.state, 'matches');
  assert.match(matching.label, /v2 matches/i);

  const outdated = evaluatePlanProfileSync(
    { updatedAt: '2026-12-31T02:00:00.000Z' },
    { version: 2, createdAt: '2026-12-31T01:00:05.000Z' },
  );
  assert.equal(outdated.state, 'outdated');
  assert.match(outdated.description, /remains active until you generate/i);
});

test('reconcilePlanSelection resets track/lesson when switching plans or when Account B has no plan', () => {
  const planA = [
    {
      id: 'track-a1',
      lessons: [{ id: 'lesson-a1' }, { id: 'lesson-a2' }] as never[],
    },
    {
      id: 'track-a2',
      lessons: [{ id: 'lesson-a3' }] as never[],
    },
  ];
  const planB = [
    {
      id: 'track-b1',
      lessons: [{ id: 'lesson-b1' }] as never[],
    },
  ];

  // Valid selection stays untouched
  assert.deepEqual(reconcilePlanSelection(planA, 'track-a1', 'lesson-a2'), {
    trackId: 'track-a1',
    lessonId: 'lesson-a2',
    changed: false,
  });

  // Missing lesson in existing track falls back to first lesson
  assert.deepEqual(reconcilePlanSelection(planA, 'track-a1', 'stale-lesson'), {
    trackId: 'track-a1',
    lessonId: 'lesson-a1',
    changed: true,
  });

  // Switching from plan A to plan B resets both track and lesson
  assert.deepEqual(reconcilePlanSelection(planB, 'track-a2', 'lesson-a3'), {
    trackId: 'track-b1',
    lessonId: 'lesson-b1',
    changed: true,
  });

  // Account B with no plan clears track and lesson completely
  assert.deepEqual(reconcilePlanSelection([], 'track-a2', 'lesson-a3'), {
    trackId: '',
    lessonId: '',
    changed: true,
  });

  // Empty selection on empty plan reports changed: false
  assert.deepEqual(reconcilePlanSelection([], '', ''), {
    trackId: '',
    lessonId: '',
    changed: false,
  });
});

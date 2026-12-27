import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ACADEMY_ARCHITECTURE_TOPICS,
  ACADEMY_CHAMBERS,
  ACADEMY_GOAL_TEMPLATES,
  ACADEMY_LANGUAGE_TRACKS,
  LESSON_SESSION_INACTIVITY_TIMEOUT_SECONDS,
  LESSON_SESSION_MAX_HEARTBEAT_DELTA_SECONDS,
  buildAdaptiveRecommendations,
  computeValidatedSessionDeltaSeconds,
  getChamberById,
  getLessonById,
  getTrackById,
  gradeMcqSubmission,
  updateConceptMastery,
  type LearnerProfile,
} from './academy';

test('defines all 10 unique Academy chambers with finite 3D offsets', () => {
  assert.equal(ACADEMY_CHAMBERS.length, 10);
  const ids = new Set(ACADEMY_CHAMBERS.map((c) => c.id));
  assert.equal(ids.size, 10);
  for (const c of ACADEMY_CHAMBERS) {
    assert.ok(Number.isFinite(c.localOffset.x) && Number.isFinite(c.localOffset.z));
    assert.ok(Number.isFinite(c.cameraPosOffset.y) && c.cameraPosOffset.y > 0);
  }
  assert.equal(getChamberById('mentor').id, 'mentor');
  assert.equal(getChamberById('nonexistent').id, 'entrance');
});

test('includes 14+ programming language tracks with a complete 14-lesson Python curriculum', () => {
  assert.ok(ACADEMY_LANGUAGE_TRACKS.length >= 14);
  const python = getTrackById('python');
  assert.ok(python);
  assert.equal(python.lessons.length, 14);
  assert.equal(python.lessons[0].title, 'Programming Fundamentals');
  assert.equal(python.lessons[13].title, 'Real-World Projects');

  const js = getTrackById('javascript');
  assert.ok(js);
  assert.equal(js.executionSupport, 'browser_worker');
  assert.ok(js.lessons[0].exercise.testCases.length >= 2);
});

test('includes 22 software architecture topics with valid SVG diagram references', () => {
  assert.equal(ACADEMY_ARCHITECTURE_TOPICS.length, 22);
  for (const topic of ACADEMY_ARCHITECTURE_TOPICS) {
    assert.ok(topic.whyItExists.length > 10);
    assert.ok(topic.whenToUse.length >= 1);
    assert.ok(topic.tradeOffs.pros.length >= 1 && topic.tradeOffs.cons.length >= 1);
    assert.ok(topic.implementationSteps.length >= 2);
    const nodeIds = new Set(topic.diagram.nodes.map((n) => n.id));
    assert.ok(nodeIds.size >= 2);
    for (const edge of topic.diagram.edges) {
      assert.ok(nodeIds.has(edge.from), `${topic.id} missing edge source ${edge.from}`);
      assert.ok(nodeIds.has(edge.to), `${topic.id} missing edge target ${edge.to}`);
    }
  }
});

test('includes 10 goal templates referencing valid tracks and architecture topics', () => {
  assert.equal(ACADEMY_GOAL_TEMPLATES.length, 10);
  const archIds = new Set(ACADEMY_ARCHITECTURE_TOPICS.map((a) => a.id));
  for (const g of ACADEMY_GOAL_TEMPLATES) {
    for (const tid of g.targetTrackIds) {
      assert.ok(getTrackById(tid), `${g.id} references unknown track ${tid}`);
    }
    for (const aid of g.architectureIds) {
      assert.ok(archIds.has(aid), `${g.id} references unknown architecture ${aid}`);
    }
  }
});

test('adaptive engine preserves prerequisites, skips redundant known basics, and tracks revision', () => {
  const profile: LearnerProfile = {
    userId: 'u1',
    experienceLevel: 'intermediate',
    knownLanguages: ['javascript'],
    targetLanguages: ['javascript', 'python'],
    goalId: 'python-zero',
    customGoal: '',
    pace: 'steady',
    dailyMinutes: 45,
    explanationStyle: 'step_by_step',
    weakAreas: [],
    strengths: [],
    updatedAt: '2026-12-25T00:00:00Z',
  };

  const initial = buildAdaptiveRecommendations({ profile, progress: {}, mastery: {} });
  assert.equal(initial.overallCompletionPct, 0);
  const js01 = initial.planLessons.find((p) => p.lesson.id === 'javascript-01');
  assert.equal(js01?.skippedAsKnown, true);
  assert.equal(initial.nextLesson?.lesson.id, 'python-01');

  let mastery = updateConceptMastery({}, ['conditionals'], false, 30, '2026-12-25T01:00:00Z');
  assert.equal(mastery.conditionals.masteryScore, 30);
  assert.equal(mastery.conditionals.needsRevision, true);

  const revising = buildAdaptiveRecommendations({
    profile,
    progress: {
      'python-01': { lessonId: 'python-01', status: 'completed', completedAt: '2026-12-25T00:30:00Z', timeSpentSeconds: 300, videoCompleted: false, lastScore: 100, attempts: 1 },
    },
    mastery,
  });
  assert.equal(revising.revisionConcepts[0]?.concept, 'conditionals');
  assert.equal(revising.nextLesson?.lesson.id, 'python-03');

  mastery = updateConceptMastery(mastery, ['conditionals'], true, 100, '2026-12-25T02:00:00Z');
  assert.ok(mastery.conditionals.masteryScore > 30);
  assert.ok(getLessonById('python-01'));
});

test('computeValidatedSessionDeltaSeconds caps deltas, rejects inactivity, and clamps clock skew', () => {
  const base = Date.parse('2026-12-27T10:00:00.000Z');
  assert.deepEqual(
    computeValidatedSessionDeltaSeconds({
      lastHeartbeatIso: new Date(base).toISOString(),
      nowIso: new Date(base + 30_000).toISOString(),
      active: true,
    }),
    { deltaSeconds: 30, inactiveExpired: false },
  );
  assert.deepEqual(
    computeValidatedSessionDeltaSeconds({
      lastHeartbeatIso: new Date(base).toISOString(),
      nowIso: new Date(base + 240_000).toISOString(),
      active: true,
    }),
    { deltaSeconds: LESSON_SESSION_MAX_HEARTBEAT_DELTA_SECONDS, inactiveExpired: false },
  );
  assert.deepEqual(
    computeValidatedSessionDeltaSeconds({
      lastHeartbeatIso: new Date(base).toISOString(),
      nowIso: new Date(base + (LESSON_SESSION_INACTIVITY_TIMEOUT_SECONDS + 30) * 1000).toISOString(),
      active: true,
    }),
    { deltaSeconds: 0, inactiveExpired: true },
  );
  assert.deepEqual(
    computeValidatedSessionDeltaSeconds({
      lastHeartbeatIso: new Date(base).toISOString(),
      nowIso: new Date(base + 20_000).toISOString(),
      active: false,
    }),
    { deltaSeconds: 0, inactiveExpired: false },
  );
  assert.deepEqual(
    computeValidatedSessionDeltaSeconds({
      lastHeartbeatIso: new Date(base + 60_000).toISOString(),
      nowIso: new Date(base).toISOString(),
      active: true,
    }),
    { deltaSeconds: 0, inactiveExpired: false },
  );
});

test('gradeMcqSubmission verifies answers server-side and updateConceptMastery clamps scores', () => {
  assert.deepEqual(
    gradeMcqSubmission({
      optionCount: 4,
      correctIndex: 2,
      selectedIndex: 2,
      hintsUsed: 1,
    }),
    { passed: true, score: 90 },
  );

  assert.deepEqual(
    gradeMcqSubmission({
      optionCount: 4,
      correctIndex: 2,
      selectedIndex: 0,
      hintsUsed: 0,
    }),
    { passed: false, score: 35 },
  );

  assert.equal(
    gradeMcqSubmission({
      optionCount: 4,
      correctIndex: 2,
      selectedIndex: 5,
      hintsUsed: 0,
    }),
    null,
  );

  const clamped = updateConceptMastery({}, ['loops'], true, 180, '2026-12-27T10:00:00Z');
  assert.equal(clamped.loops.masteryScore, 100);
  const clampedLow = updateConceptMastery({}, ['loops'], false, -20, '2026-12-27T10:00:00Z');
  assert.equal(clampedLow.loops.masteryScore, 0);
});

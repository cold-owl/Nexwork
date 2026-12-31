import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildLessonProgressSnapshotForPlan,
  buildPlanProfileSnapshot,
  buildRestoreExplanationMessage,
  parsePlanProfileSnapshot,
  summarizePlanLessonProgress,
} from './academyPlanHistory.ts';
import type { AcademyLanguageTrack, LessonProgressRecord } from './academy.ts';

function makeTrack(planTag: string, title = 'Shared Lesson Title', withCheckpoint = true): AcademyLanguageTrack {
  return {
    id: `ai-python-${planTag}`,
    name: 'Python',
    paradigm: 'imperative',
    difficulty: 'beginner',
    summary: 'Learn Python fundamentals carefully.',
    ecosystem: 'Python 3',
    executionSupport: 'guidance_only',
    executionNote: 'Advisory only.',
    lessons: [
      {
        id: `ap-${planTag}-python-intro`,
        slug: 'intro',
        order: 1,
        title,
        stage: 'foundation',
        difficulty: 'beginner',
        estimatedMinutes: 20,
        prerequisites: [],
        objectives: ['Obj 1', 'Obj 2'],
        explanation: 'A thorough explanation for testing strict ID-only progress matching.',
        codeExample: { language: 'python', title: 'Ex', code: 'print(1)', walkthrough: ['a', 'b'] },
        concepts: ['variables'],
        videoSearchQuery: 'python intro',
        exercise: {
          id: `ap-${planTag}-python-intro-assessment`,
          title: 'Check',
          kind: 'mcq',
          difficulty: 'beginner',
          prompt: 'Pick one option.',
          starterCode: '',
          expectedOutputHint: '',
          hints: ['Think carefully.'],
          evaluationCriteria: ['Correct'],
          testCases: [],
          mcqOptions: ['A', 'B', 'C', 'D'],
        },
        ...(withCheckpoint
          ? {
              checkpoint: {
                id: `ap-${planTag}-python-intro-checkpoint`,
                title: 'Checkpoint',
                instructions: 'Answer all questions.',
                passingThresholdPct: 70,
                maxAttemptsPerWindow: 3,
                retryCooldownMinutes: 10,
                questions: [
                  { id: 'q1', prompt: 'Q1 prompt?', options: ['A', 'B', 'C', 'D'] },
                  { id: 'q2', prompt: 'Q2 prompt?', options: ['A', 'B', 'C', 'D'] },
                ],
              },
            }
          : {}),
      },
    ],
  };
}

test('buildPlanProfileSnapshot strictly whitelists safe learner preferences and clamps dailyMinutes', () => {
  const input = {
    userId: 'secret-user-id',
    email: 'private@example.test',
    experienceLevel: 'intermediate' as const,
    knownLanguages: [' Python ', 'python', 'SQL', '', 'Rust'],
    targetLanguages: ['Go', 'Go', 'TypeScript'],
    goalId: 'backend-api',
    customGoal: '  Build clean APIs  ',
    pace: 'intensive' as const,
    dailyMinutes: 9999,
    explanationStyle: 'code_first' as const,
    internalPrompt: 'should-not-leak',
  };
  const snap = buildPlanProfileSnapshot(input, '2026-12-31T00:00:00.000Z');
  assert.deepEqual(snap, {
    experienceLevel: 'intermediate',
    knownLanguages: ['Python', 'SQL', 'Rust'],
    targetLanguages: ['Go', 'TypeScript'],
    goalId: 'backend-api',
    customGoal: 'Build clean APIs',
    pace: 'intensive',
    dailyMinutes: 480,
    explanationStyle: 'code_first',
    capturedAt: '2026-12-31T00:00:00.000Z',
  });
  assert.equal('userId' in snap, false);
  assert.equal('email' in snap, false);
  assert.equal('internalPrompt' in snap, false);
});

test('parsePlanProfileSnapshot returns null for missing, empty, or malformed historical snapshots', () => {
  assert.equal(parsePlanProfileSnapshot(null), null);
  assert.equal(parsePlanProfileSnapshot(undefined), null);
  assert.equal(parsePlanProfileSnapshot(''), null);
  assert.equal(parsePlanProfileSnapshot('{not-json'), null);
  assert.equal(parsePlanProfileSnapshot(JSON.stringify({ experienceLevel: 'wizard' })), null);

  const valid = parsePlanProfileSnapshot(
    JSON.stringify({
      experienceLevel: 'beginner',
      knownLanguages: ['js'],
      targetLanguages: ['python'],
      goalId: 'python-zero',
      customGoal: '',
      pace: 'steady',
      dailyMinutes: 45,
      explanationStyle: 'step_by_step',
      capturedAt: '2026-12-31T01:00:00.000Z',
      leakedExtra: 'dropped',
    }),
  );
  assert.ok(valid);
  assert.equal(valid.goalId, 'python-zero');
  assert.equal('leakedExtra' in valid, false);
});

test('summarizePlanLessonProgress and snapshot strictly match exact lesson IDs and never merge by title', () => {
  const trackV1 = makeTrack('plan0001', 'Variables and Types', true);
  const trackV2 = makeTrack('plan0002', 'Variables and Types', false);
  trackV2.lessons[0].exercise = {
    ...trackV2.lessons[0].exercise,
    kind: 'coding',
    language: 'python',
    expectedBehavior: 'Print hello.',
    mcqOptions: undefined,
  };

  const progress: Record<string, LessonProgressRecord> = {
    'ap-plan0001-python-intro': {
      lessonId: 'ap-plan0001-python-intro',
      status: 'completed',
      completedAt: '2026-12-31T02:00:00.000Z',
      timeSpentSeconds: 320,
      videoCompleted: false,
      lastScore: 100,
      attempts: 1,
    },
  };

  const summaryV1 = summarizePlanLessonProgress([trackV1], progress);
  assert.deepEqual(summaryV1, {
    totalLessons: 1,
    lessonsWithProgressCount: 1,
    completedLessonsCount: 1,
    inProgressLessonsCount: 0,
    legacyUncompletableCount: 0,
  });

  // Identical title in v2 MUST NOT inherit v1's completed progress!
  const summaryV2 = summarizePlanLessonProgress([trackV2], progress);
  assert.deepEqual(summaryV2, {
    totalLessons: 1,
    lessonsWithProgressCount: 0,
    completedLessonsCount: 0,
    inProgressLessonsCount: 0,
    legacyUncompletableCount: 1,
  });

  const snapV2 = buildLessonProgressSnapshotForPlan([trackV2], progress);
  assert.deepEqual(snapV2, {});

  const msg = buildRestoreExplanationMessage(1, summaryV1, false);
  assert.match(msg, /without regenerating it with AI/i);
  assert.match(msg, /1 of 1 lesson/i);
  assert.match(msg, /never merged by title/i);

  const alreadyMsg = buildRestoreExplanationMessage(1, summaryV1, true);
  assert.match(alreadyMsg, /already your active plan/i);
});

import assert from 'node:assert/strict';
import test from 'node:test';
import {
  GENERATED_PLAN_SCHEMA_VERSION,
  buildPublicExportPlanSummary,
  detectPrerequisiteCycle,
  hintDisclosesAnswer,
  mapGeneratedAcademyPlan,
  parseStrictPlanJson,
  projectPublicAcademyTracks,
  sanitizeLessonForPromptContext,
} from './academyGeneratedPlan';

function makeValidRawPlan() {
  return {
    schemaVersion: GENERATED_PLAN_SCHEMA_VERSION,
    title: 'Maintainable Python CLI Course',
    summary: 'Learn Python fundamentals by building and testing a real command-line tool.',
    targetOutcome: 'Deliver a clean, unit-tested command-line application.',
    estimatedWeeks: 3,
    tracks: [
      {
        name: 'Python Foundations',
        paradigm: 'Procedural and modular',
        difficulty: 'beginner',
        summary: 'Core syntax, functions, collections, and unit tests.',
        ecosystem: 'Python 3 standard library',
        lessons: [
          {
            key: 'variables', title: 'Variables and Types', stage: 'foundation', difficulty: 'beginner',
            estimatedMinutes: 25, prerequisiteKeys: [],
            objectives: ['Bind values to names', 'Predict variable lookups'],
            explanation: 'Variables associate readable names with runtime values so programs remain clear and maintainable as complexity grows.',
            codeLanguage: 'python', codeTitle: 'Assign task title', code: 'title = "Write tests"',
            walkthrough: ['Assign a string value to title.', 'Inspect the bound value with a print call.'],
            concepts: ['variables'], videoSearchQuery: 'python variables beginner',
            question: 'What does a variable store in Python?',
            options: ['A reference to a value', 'A compiled binary file', 'A hardware port number', 'A remote server URL'],
            answerIndex: 0, answerExplanation: 'SECRET_EXPLANATION_ALPHA',
            hints: ['Think about how names bind to objects.'], evaluationCriteria: ['Explains variable binding'],
            expectedOutputHint: 'SECRET_OUTPUT_BETA', starterCode: '',
          },
          {
            key: 'lists', title: 'Ordered Lists', stage: 'understanding', difficulty: 'beginner',
            estimatedMinutes: 30, prerequisiteKeys: ['variables'],
            objectives: ['Index ordered sequences', 'Keep insertion order'],
            explanation: 'Lists store ordered sequences of items accessible via zero-based indexes for predictable traversal and updates.',
            codeLanguage: 'python', codeTitle: 'Task list', code: 'tasks = ["a", "b"]',
            walkthrough: ['Create a two-item list.', 'Read element zero using bracket notation.'],
            concepts: ['lists'], videoSearchQuery: 'python lists indexing',
            question: 'Which index targets the first element in a Python list?',
            options: ['Index 0', 'Index 1', 'Index 2', 'Index -2'],
            answerIndex: 0, answerExplanation: 'Python lists are zero-indexed.',
            hints: ['Count starting below one.'], evaluationCriteria: ['Applies zero-based indexing'],
            expectedOutputHint: 'SECRET_OUTPUT_GAMMA', starterCode: '',
          },
          {
            key: 'functions', title: 'Reusable Functions', stage: 'guided_practice', difficulty: 'beginner',
            estimatedMinutes: 35, prerequisiteKeys: ['lists'],
            objectives: ['Return computed values', 'Separate reusable helpers'],
            explanation: 'Functions package reusable logic behind named parameters and return values so each responsibility stays isolated.',
            codeLanguage: 'python', codeTitle: 'Helper', code: 'def add(a, b): return a + b',
            walkthrough: ['Define parameters and return their sum.', 'Call the helper from tests.'],
            concepts: ['functions'], videoSearchQuery: 'python functions return',
            question: 'Why return a value instead of only printing it?',
            options: ['So callers can reuse it', 'So Python skips syntax checks', 'So memory is never used', 'So loops run backward'],
            answerIndex: 0, answerExplanation: 'Returned values compose cleanly in callers and tests.',
            hints: ['Consider how unit tests inspect results.'], evaluationCriteria: ['Prefers return values'],
            expectedOutputHint: 'SECRET_OUTPUT_DELTA', starterCode: '',
          },
          {
            key: 'testing', title: 'Assert Expectations', stage: 'assessment', difficulty: 'beginner',
            estimatedMinutes: 35, prerequisiteKeys: ['functions'],
            objectives: ['Write exact assertions', 'Spot boundary bugs early'],
            explanation: 'Unit tests compare actual return values against expected outputs and raise AssertionError immediately on mismatch.',
            codeLanguage: 'python', codeTitle: 'Assertion', code: 'assert add(1, 2) == 3',
            walkthrough: ['Invoke add with known inputs.', 'Compare the returned result with 3.'],
            concepts: ['testing'], videoSearchQuery: 'python assert unit test',
            question: 'When does assert x == y raise an AssertionError?',
            options: ['When x differs from y', 'When x equals y', 'When Python exits normally', 'When a file is saved'],
            answerIndex: 0, answerExplanation: 'A false assertion condition raises AssertionError.',
            hints: ['Check what happens when the expression is false.'], evaluationCriteria: ['Knows assertion failure'],
            expectedOutputHint: 'SECRET_OUTPUT_EPSILON', starterCode: '',
          },
        ],
      },
    ],
  };
}

test('parseStrictPlanJson rejects surrounding prose, malformed fences, and accepts clean JSON', () => {
  const valid = parseStrictPlanJson(JSON.stringify(makeValidRawPlan()));
  assert.equal(valid.ok, true);

  assert.equal(parseStrictPlanJson('Here is your plan: {"title":"x"}').ok, false);
  assert.equal(parseStrictPlanJson('```json\n{"title":"x"}\n``` trailing').ok, false);
  assert.equal(parseStrictPlanJson('[1,2,3]').ok, false);
  assert.equal(parseStrictPlanJson('x'.repeat(200_000)).ok, false);
});

test('detectPrerequisiteCycle finds cycles and accepts DAGs', () => {
  const dag = new Map<string, string[]>([['a', []], ['b', ['a']], ['c', ['b']]]);
  assert.equal(detectPrerequisiteCycle(dag), null);

  const cyclic = new Map<string, string[]>([['a', ['c']], ['b', ['a']], ['c', ['b']]]);
  const cycle = detectPrerequisiteCycle(cyclic);
  assert.ok(Array.isArray(cycle) && cycle.length >= 2);
});

test('mapGeneratedAcademyPlan validates structure, rejects leaking hints, and strips secrets in public projections', () => {
  const mapped = mapGeneratedAcademyPlan(makeValidRawPlan(), 'plan_test_1');
  assert.equal(mapped.tracks.length, 1);
  assert.equal(mapped.tracks[0].lessons.length, 4);

  const publicTracks = projectPublicAcademyTracks(mapped.tracks);
  const publicJson = JSON.stringify(publicTracks);
  assert.doesNotMatch(publicJson, /mcqAnswerIndex|SECRET_EXPLANATION_ALPHA|SECRET_OUTPUT_BETA/);

  const promptCtx = sanitizeLessonForPromptContext(mapped.tracks[0], mapped.tracks[0].lessons[0]);
  assert.doesNotMatch(promptCtx, /mcqAnswerIndex|SECRET_EXPLANATION_ALPHA|SECRET_OUTPUT_BETA/);

  const exportSummary = buildPublicExportPlanSummary({
    id: 'p1',
    version: 1,
    status: 'active',
    title: 'Maintainable Python CLI Course',
    summary: 'Learn Python fundamentals by building and testing a real command-line tool.',
    target_outcome: 'Deliver a clean, unit-tested command-line application.',
    estimated_weeks: 3,
    provider: 'gemini',
    model: 'gemini-test-model',
    plan_json: JSON.stringify(makeValidRawPlan()),
    created_at: '2026-12-27T00:00:00Z',
    updated_at: '2026-12-27T00:00:00Z',
  });
  assert.equal(Object.hasOwn(exportSummary, 'plan_json'), false);
  assert.doesNotMatch(JSON.stringify(exportSummary), /mcqAnswerIndex|SECRET_EXPLANATION_ALPHA|SECRET_OUTPUT_BETA/);

  assert.equal(
    hintDisclosesAnswer('The answer is A reference to a value', ['A reference to a value', 'B', 'C', 'D'], 0),
    true,
  );
  assert.equal(
    hintDisclosesAnswer('Think about how names bind to objects.', ['A reference to a value', 'B', 'C', 'D'], 0),
    false,
  );

  // Reject duplicate track names
  const dupTrack = makeValidRawPlan();
  dupTrack.tracks.push({ ...dupTrack.tracks[0] });
  assert.throws(() => mapGeneratedAcademyPlan(dupTrack, 'plan_dup_track'));

  // Reject forward/unknown prerequisite
  const badPrereq = makeValidRawPlan();
  badPrereq.tracks[0].lessons[0].prerequisiteKeys = ['testing'];
  assert.throws(() => mapGeneratedAcademyPlan(badPrereq, 'plan_bad_prereq'));

  // Reject duplicate MCQ options
  const dupOpts = makeValidRawPlan();
  dupOpts.tracks[0].lessons[0].options = ['Same', 'same', 'Other', 'Third'];
  assert.throws(() => mapGeneratedAcademyPlan(dupOpts, 'plan_dup_opts'));

  // Reject leaking hint
  const leakHint = makeValidRawPlan();
  leakHint.tracks[0].lessons[0].hints = ['Pick A reference to a value'];
  assert.throws(() => mapGeneratedAcademyPlan(leakHint, 'plan_leak_hint'));
});

import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  GENERATED_PLAN_SCHEMA_VERSION,
  buildCurriculumAuthoringPrompt,
  buildPublicExportPlanSummary,
  detectPrerequisiteCycle,
  hintDisclosesAnswer,
  hintDisclosesSolution,
  mapGeneratedAcademyPlan,
  parseStrictPlanJson,
  projectPublicAcademyTracks,
  sanitizeLessonForPromptContext,
} from './academyGeneratedPlan.ts';

function makeValidV1RawPlan() {
  return {
    schemaVersion: 1,
    title: 'Legacy Python CLI Course',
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
            exerciseKind: 'mcq',
            question: 'What does a variable store in Python?',
            options: ['A reference to a value', 'A compiled binary file', 'A hardware port number', 'A remote server URL'],
            answerIndex: 0, answerExplanation: 'SECRET_EXPLANATION_ALPHA',
            hints: ['Think about how names bind to objects.'], evaluationCriteria: ['Explains variable binding'],
            expectedOutputHint: 'SECRET_OUTPUT_BETA', starterCode: '',
          },
          {
            key: 'coding-legacy', title: 'Implement Helper', stage: 'guided_practice', difficulty: 'beginner',
            estimatedMinutes: 30, prerequisiteKeys: ['variables'],
            objectives: ['Write a pure helper', 'Return deterministic values'],
            explanation: 'Pure helpers isolate computation so every caller and unit test gets consistent results without shared mutation.',
            codeLanguage: 'python', codeTitle: 'Task helper', code: 'def label(t): return t.strip()',
            walkthrough: ['Accept input string.', 'Return trimmed result.'],
            concepts: ['functions'], videoSearchQuery: 'python functions helper',
            exerciseKind: 'coding',
            question: 'Implement a function that trims whitespace from a task title.',
            options: ['Strip whitespace', 'Delete the file', 'Print nothing', 'Loop forever'],
            answerIndex: 0, answerExplanation: 'SECRET_LEGACY_CODING_EXPLANATION',
            hints: ['Use the string strip method.'], evaluationCriteria: ['Returns trimmed string'],
            expectedOutputHint: 'SECRET_OUTPUT_GAMMA', starterCode: 'def solve(s): return s',
          },
          {
            key: 'lists', title: 'Ordered Lists', stage: 'understanding', difficulty: 'beginner',
            estimatedMinutes: 30, prerequisiteKeys: ['coding-legacy'],
            objectives: ['Index ordered sequences', 'Keep insertion order'],
            explanation: 'Lists store ordered sequences of items accessible via zero-based indexes for predictable traversal and updates.',
            codeLanguage: 'python', codeTitle: 'Task list', code: 'tasks = ["a", "b"]',
            walkthrough: ['Create a two-item list.', 'Read element zero using bracket notation.'],
            concepts: ['lists'], videoSearchQuery: 'python lists indexing',
            question: 'Which index targets the first element in a Python list?',
            options: ['Index 0', 'Index 1', 'Index 2', 'Index -2'],
            answerIndex: 0, answerExplanation: 'Python lists are zero-indexed.',
            hints: ['Count starting below one.'], evaluationCriteria: ['Applies zero-based indexing'],
            expectedOutputHint: 'SECRET_OUTPUT_DELTA', starterCode: '',
          },
          {
            key: 'testing', title: 'Assert Expectations', stage: 'assessment', difficulty: 'beginner',
            estimatedMinutes: 35, prerequisiteKeys: ['lists'],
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

function makeValidV2RawPlan() {
  return {
    schemaVersion: GENERATED_PLAN_SCHEMA_VERSION,
    title: 'Full-Stack Systems Engineering Track',
    summary: 'Progress through fundamentals, coding, conceptual trade-offs, system design, and a capstone mini-project.',
    targetOutcome: 'Design, implement, and reason about resilient full-stack systems.',
    estimatedWeeks: 5,
    tracks: [
      {
        name: 'Systems Engineering',
        paradigm: 'Multi-paradigm engineering',
        difficulty: 'intermediate',
        summary: 'Discriminated exercises covering all five assessment types without requiring MCQ options on non-MCQs.',
        ecosystem: 'TypeScript and HTTP services',
        lessons: [
          {
            key: 'idempotency-mcq',
            title: 'Idempotency Basics',
            stage: 'foundation',
            difficulty: 'beginner',
            estimatedMinutes: 20,
            prerequisiteKeys: [],
            objectives: ['Define idempotent requests', 'Recognize retry safety'],
            explanation: 'An idempotent operation produces the same server state when executed multiple times with the same key or parameters, which protects APIs from duplicate network retries.',
            codeLanguage: 'typescript',
            codeTitle: 'Idempotency key header',
            code: 'headers.set("Idempotency-Key", key);',
            walkthrough: ['Attach a stable client-generated key.', 'Deduplicate repeated requests on the server.'],
            concepts: ['idempotency'],
            videoSearchQuery: 'idempotency api design',
            exercise: {
              kind: 'mcq',
              question: 'Why do payment APIs require idempotency keys on retries?',
              options: [
                'To prevent charging the customer twice',
                'To compress JSON payloads',
                'To disable TLS verification',
                'To increase DNS cache TTL',
              ],
              answerIndex: 0,
              explanation: 'SECRET_V2_MCQ_EXPLANATION',
              hints: ['Think about what happens when a response drops after the charge succeeds.'],
            },
          },
          {
            key: 'retry-coding',
            title: 'Implement Backoff Calculator',
            stage: 'guided_practice',
            difficulty: 'intermediate',
            estimatedMinutes: 35,
            prerequisiteKeys: ['idempotency-mcq'],
            objectives: ['Compute exponential backoff', 'Apply an explicit max delay cap'],
            explanation: 'Exponential backoff spaces out retry attempts so overloaded services have time to recover. Capping the delay prevents retry storms or indefinite waits.',
            codeLanguage: 'javascript',
            codeTitle: 'Bounded exponential backoff',
            code: 'const delay = Math.min(maxMs, baseMs * 2 ** attempt);',
            walkthrough: ['Double the delay per retry attempt.', 'Clamp the result to maxMs.'],
            concepts: ['backoff', 'resilience'],
            videoSearchQuery: 'exponential backoff javascript',
            exercise: {
              kind: 'coding',
              prompt: 'Implement solve(attempt, baseMs, maxMs) returning the capped exponential backoff delay.',
              language: 'javascript',
              starterCode: 'function solve(attempt, baseMs, maxMs) {\n  return 0;\n}',
              tests: [
                { name: 'First retry', expression: 'solve(0, 100, 1000)', expected: '100', visibility: 'public' },
                { name: 'Hidden cap check', expression: 'solve(10, 100, 500)', expected: 'SECRET_PRIVATE_TEST_EXPECTED_500', visibility: 'private' },
              ],
              expectedBehavior: 'Returns baseMs * 2**attempt clamped at maxMs.',
              solution: 'SECRET_V2_CODING_SOLUTION_FUNCTION_SOLVE',
              hints: ['Use Math.min to enforce the upper bound.'],
              rubric: ['Computes exponential growth accurately', 'Enforces maxMs cap'],
            },
          },
          {
            key: 'consistency-conceptual',
            title: 'Eventual vs Strong Consistency',
            stage: 'understanding',
            difficulty: 'intermediate',
            estimatedMinutes: 30,
            prerequisiteKeys: ['retry-coding'],
            objectives: ['Contrast strong and eventual consistency', 'Pick based on user impact'],
            explanation: 'Strong consistency guarantees every read observes the most recent committed write, while eventual consistency allows brief divergence in exchange for lower latency or higher availability during partitions.',
            codeLanguage: 'typescript',
            codeTitle: 'Consistency policy tag',
            code: 'type ReadMode = "linearizable" | "eventual";',
            walkthrough: ['Identify operations requiring atomic invariants.', 'Relax guarantees only where stale reads are acceptable.'],
            concepts: ['consistency', 'distributed-systems'],
            videoSearchQuery: 'strong vs eventual consistency explained',
            exercise: {
              kind: 'conceptual',
              question: 'Explain when you would require strong consistency instead of eventual consistency for a collaborative app.',
              expectedReasoning: 'SECRET_V2_EXPECTED_REASONING',
              modelAnswer: 'SECRET_V2_MODEL_ANSWER_LONGER_TEXT_VALUE',
              rubric: ['Identifies stale-read risk', 'Gives a concrete invariant example'],
              hints: ['Consider billing balances or unique username claims.'],
            },
          },
          {
            key: 'queue-arch',
            title: 'Design a Job Queue Service',
            stage: 'independent_practice',
            difficulty: 'advanced',
            estimatedMinutes: 45,
            prerequisiteKeys: ['consistency-conceptual'],
            objectives: ['Model durable job states', 'Handle worker crashes safely'],
            explanation: 'Background job queues decouple slow work from request latency. Visibility timeouts, dead-letter queues, and idempotent handlers keep processing reliable even when workers crash mid-task.',
            codeLanguage: 'typescript',
            codeTitle: 'Job state union',
            code: 'type JobState = "queued" | "leased" | "done" | "dead";',
            walkthrough: ['Lease jobs with an expiry timestamp.', 'Move repeatedly failing jobs to a dead-letter queue.'],
            concepts: ['queues', 'architecture'],
            videoSearchQuery: 'distributed job queue system design',
            exercise: {
              kind: 'architecture_design',
              prompt: 'Design a resilient background job queue supporting at-least-once delivery and crash recovery.',
              requirements: ['Persist queued jobs durably', 'Reclaim stalled leases automatically'],
              constraints: ['Single region SQLite/D1 backing store', 'Bounded retry budget per job'],
              expectedDesignElements: ['SECRET_V2_EXPECTED_DESIGN_ELEMENT'],
              solutionReference: 'SECRET_V2_ARCH_SOLUTION_REFERENCE_TEXT',
              rubric: ['Covers lease expiry and retries', 'Addresses duplicate execution'],
              hints: ['Think about what happens if a worker dies after reading a job.'],
            },
          },
          {
            key: 'scheduler-project',
            title: 'Capstone: Retry Scheduler Module',
            stage: 'applied_project',
            difficulty: 'advanced',
            estimatedMinutes: 60,
            prerequisiteKeys: ['queue-arch'],
            objectives: ['Combine backoff, state machine, and tests', 'Document failure modes'],
            explanation: 'Bringing idempotency, bounded backoff, and durable state transitions together into one small tested module verifies that each concept integrates cleanly under realistic failure conditions.',
            codeLanguage: 'typescript',
            codeTitle: 'Scheduler contract',
            code: 'export interface RetryScheduler { schedule(jobId: string): void; }',
            walkthrough: ['Implement the pure scheduler core.', 'Write unit tests for retries and dead-letter transitions.'],
            concepts: ['capstone', 'reliability'],
            videoSearchQuery: 'typescript retry scheduler project',
            exercise: {
              kind: 'mini_project',
              prompt: 'Build and document a small tested retry scheduler library enforcing bounded backoff and dead-letter handling.',
              deliverables: ['Pure scheduler module', 'Unit test suite covering edge cases'],
              milestones: ['Model job states', 'Implement backoff cap', 'Verify crash recovery test'],
              acceptanceCriteria: ['Dead-letter after max attempts', 'Zero unbounded wait delays'],
              referenceSolution: 'SECRET_V2_MINI_PROJECT_REFERENCE_SOLUTION',
              rubric: ['Delivers clean module boundaries', 'Documents tested failure modes'],
              hints: ['Start by writing the state transition table before coding.'],
            },
          },
        ],
      },
    ],
  };
}

test('parseStrictPlanJson rejects surrounding prose, malformed fences, and accepts clean JSON', () => {
  const valid = parseStrictPlanJson(JSON.stringify(makeValidV2RawPlan()));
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

test('schema v2 validates all 5 discriminated exercise types and strips every private field from public outputs', () => {
  assert.equal(GENERATED_PLAN_SCHEMA_VERSION, 2);
  const raw = makeValidV2RawPlan();
  const mapped = mapGeneratedAcademyPlan(raw, 'plan_v2_test');
  assert.equal(mapped.schemaVersion, 2);
  assert.equal(mapped.tracks[0].lessons.length, 5);

  const kinds = mapped.tracks[0].lessons.map((l) => l.exercise.kind);
  assert.deepEqual(kinds, ['mcq', 'coding', 'conceptual', 'architecture_design', 'mini_project']);

  // Non-MCQ exercises never carry mcqOptions or mcqAnswerIndex
  for (const lesson of mapped.tracks[0].lessons.slice(1)) {
    assert.equal(lesson.exercise.mcqOptions, undefined);
    assert.equal(lesson.exercise.mcqAnswerIndex, undefined);
  }

  const publicTracks = projectPublicAcademyTracks(mapped.tracks);
  const publicJson = JSON.stringify(publicTracks);
  const forbiddenSecrets = [
    'mcqAnswerIndex',
    'answerExplanation',
    'SECRET_V2_MCQ_EXPLANATION',
    'SECRET_PRIVATE_TEST_EXPECTED_500',
    'SECRET_V2_CODING_SOLUTION_FUNCTION_SOLVE',
    'SECRET_V2_EXPECTED_REASONING',
    'SECRET_V2_MODEL_ANSWER_LONGER_TEXT_VALUE',
    'SECRET_V2_EXPECTED_DESIGN_ELEMENT',
    'SECRET_V2_ARCH_SOLUTION_REFERENCE_TEXT',
    'SECRET_V2_MINI_PROJECT_REFERENCE_SOLUTION',
  ];
  for (const secret of forbiddenSecrets) {
    assert.equal(publicJson.includes(secret), false, `Public projection leaked ${secret}`);
  }

  // Coding public sample test is preserved, private test is stripped and counted
  const codingPublic = publicTracks[0].lessons[1].exercise;
  assert.equal(codingPublic.testCases.length, 1);
  assert.equal(codingPublic.testCases[0].name, 'First retry');
  assert.equal(codingPublic.publicTestCount, 1);
  assert.equal(codingPublic.privateTestCount, 1);

  // Prompt context sanitizer leaks zero private keys across all 5 lessons
  for (const lesson of mapped.tracks[0].lessons) {
    const promptCtx = sanitizeLessonForPromptContext(mapped.tracks[0], lesson);
    for (const secret of forbiddenSecrets) {
      assert.equal(promptCtx.includes(secret), false, `Prompt context leaked ${secret} for ${lesson.exercise.kind}`);
    }
  }

  // Export summary leaks zero private keys
  const exportSummary = buildPublicExportPlanSummary({
    id: 'p_v2',
    version: 2,
    status: 'active',
    title: raw.title,
    summary: raw.summary,
    target_outcome: raw.targetOutcome,
    estimated_weeks: raw.estimatedWeeks,
    provider: 'gemini',
    model: 'gemini-test-model',
    plan_json: JSON.stringify(raw),
    created_at: '2026-12-27T00:00:00Z',
    updated_at: '2026-12-27T00:00:00Z',
  });
  assert.equal(exportSummary.schemaVersion, 2);
  assert.equal(Object.hasOwn(exportSummary, 'plan_json'), false);
  const exportJson = JSON.stringify(exportSummary);
  for (const secret of forbiddenSecrets) {
    assert.equal(exportJson.includes(secret), false, `Export summary leaked ${secret}`);
  }
});

test('schema v2 rejects invalid per-type exercise shapes and leaking hints', () => {
  // Coding missing solution
  const noSol = makeValidV2RawPlan();
  delete (noSol.tracks[0].lessons[1].exercise as { solution?: string }).solution;
  assert.throws(() => mapGeneratedAcademyPlan(noSol, 'plan_no_sol'));

  // Conceptual missing modelAnswer
  const noModel = makeValidV2RawPlan();
  delete (noModel.tracks[0].lessons[2].exercise as { modelAnswer?: string }).modelAnswer;
  assert.throws(() => mapGeneratedAcademyPlan(noModel, 'plan_no_model'));

  // Architecture missing requirements
  const noReq = makeValidV2RawPlan();
  delete (noReq.tracks[0].lessons[3].exercise as { requirements?: string[] }).requirements;
  assert.throws(() => mapGeneratedAcademyPlan(noReq, 'plan_no_req'));

  // Mini-project missing deliverables
  const noDeliv = makeValidV2RawPlan();
  delete (noDeliv.tracks[0].lessons[4].exercise as { deliverables?: string[] }).deliverables;
  assert.throws(() => mapGeneratedAcademyPlan(noDeliv, 'plan_no_deliv'));

  // Leaking hint on coding exercise
  const leakCodeHint = makeValidV2RawPlan();
  leakCodeHint.tracks[0].lessons[1].exercise.hints = ['Paste SECRET_V2_CODING_SOLUTION_FUNCTION_SOLVE directly'];
  assert.throws(() => mapGeneratedAcademyPlan(leakCodeHint, 'plan_leak_code'));

  // Unsupported future schemaVersion rejected
  const futureVer = { ...makeValidV2RawPlan(), schemaVersion: 99 };
  assert.throws(() => mapGeneratedAcademyPlan(futureVer, 'plan_future'));

  // Duplicate MCQ options rejected
  const dupOpts = makeValidV2RawPlan();
  (dupOpts.tracks[0].lessons[0].exercise as { options: string[] }).options = ['Same', 'same', 'Other', 'Third'];
  assert.throws(() => mapGeneratedAcademyPlan(dupOpts, 'plan_dup_opts'));

  assert.equal(
    hintDisclosesAnswer('The answer is A reference to a value', ['A reference to a value', 'B', 'C', 'D'], 0),
    true,
  );
  assert.equal(
    hintDisclosesSolution('Try this exact answer: const result = Math.min(maxMs, baseMs * 2 ** attempt);', 'const result = Math.min(maxMs, baseMs * 2 ** attempt);'),
    true,
  );
});

test('legacy schema v1 plans stay readable while stripping stray MCQ options from non-MCQ lessons', () => {
  const mapped = mapGeneratedAcademyPlan(makeValidV1RawPlan(), 'plan_v1_compat');
  assert.equal(mapped.schemaVersion, 1);

  const mcqLesson = mapped.tracks[0].lessons[0];
  assert.equal(mcqLesson.exercise.kind, 'mcq');
  assert.equal(mcqLesson.exercise.mcqOptions?.length, 4);
  assert.equal(mcqLesson.exercise.mcqAnswerIndex, 0);

  // CRITICAL INVARIANT: Legacy coding lesson MUST NOT inherit mcqOptions or mcqAnswerIndex
  const codingLesson = mapped.tracks[0].lessons[1];
  assert.equal(codingLesson.exercise.kind, 'coding');
  assert.equal(codingLesson.exercise.mcqOptions, undefined);
  assert.equal(codingLesson.exercise.mcqAnswerIndex, undefined);

  const publicTracks = projectPublicAcademyTracks(mapped.tracks);
  const publicJson = JSON.stringify(publicTracks);
  assert.doesNotMatch(publicJson, /mcqAnswerIndex|SECRET_EXPLANATION_ALPHA|SECRET_OUTPUT_BETA|SECRET_LEGACY_CODING_EXPLANATION/);

  // Curriculum authoring prompt requests schemaVersion: 2 and all 5 kinds
  const prompt = buildCurriculumAuthoringPrompt({
    profileJson: '{}',
    focus: 'Build resilient APIs',
    targetWeeks: 4,
  });
  assert.match(prompt, /schemaVersion:2/);
  for (const kind of ['mcq', 'coding', 'conceptual', 'architecture_design', 'mini_project']) {
    assert.ok(prompt.includes(`"kind":"${kind}"`), `Prompt missing ${kind}`);
  }
});

test('AcademyLab branches strictly on exercise.kind and never on mcqOptions presence', () => {
  const source = fs.readFileSync(path.resolve(process.cwd(), 'src/components/academy/AcademyLab.tsx'), 'utf8');
  assert.doesNotMatch(source, /const\s+hasMcq\s*=\s*Boolean\([^)]*mcqOptions/);
  assert.match(source, /const isMcq = exerciseKind === 'mcq';/);
  assert.match(source, /data-exercise-kind=\{exerciseKind\}/);
});

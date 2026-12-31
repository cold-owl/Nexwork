import assert from 'node:assert/strict';
import test from 'node:test';
import type { AcademyLanguageTrack, AcademyLesson } from './academy.ts';
import {
  evaluateAcademySubmissionPlan,
  isAdvisoryCodingSandboxSupported,
} from './academyEvaluation.ts';

function makeTrack(executionSupport: AcademyLanguageTrack['executionSupport'] = 'guidance_only'): AcademyLanguageTrack {
  return {
    id: 'test-track',
    name: 'Test Track',
    paradigm: 'Modular',
    difficulty: 'intermediate',
    summary: 'Track for unit tests.',
    ecosystem: 'Node.js',
    executionSupport,
    executionNote: 'Advisory only.',
    lessons: [],
  };
}

function makeLesson(exercise: AcademyLesson['exercise']): AcademyLesson {
  return {
    id: 'lesson-1',
    slug: 'lesson-1',
    order: 1,
    title: 'Sample Lesson',
    stage: 'guided_practice',
    difficulty: 'intermediate',
    estimatedMinutes: 30,
    prerequisites: [],
    objectives: ['Practice concepts'],
    explanation: 'Lesson explanation for testing the shared evaluation dispatcher.',
    codeExample: { language: 'javascript', title: 'Ex', code: 'const x = 1;', walkthrough: ['Set x.'] },
    concepts: ['testing'],
    videoSearchQuery: 'testing tutorial',
    exercise,
  };
}

test('non-MCQ exercise with stray mcqOptions and mcqAnswerIndex NEVER grades as MCQ or awards verified_completion', () => {
  const track = makeTrack('browser_worker');
  for (const kind of ['coding', 'conceptual', 'architecture_design', 'mini_project', 'debugging'] as const) {
    const lesson = makeLesson({
      id: `${kind}-ex`,
      title: `${kind} with stray options`,
      kind,
      difficulty: 'intermediate',
      prompt: 'Solve the task cleanly.',
      starterCode: 'function solve() {}',
      expectedOutputHint: 'Private rationale',
      hints: ['Think carefully.'],
      evaluationCriteria: ['Handles edge cases'],
      rubric: ['Handles edge cases'],
      testCases: [],
      language: 'javascript',
      // Intentionally poisoned stray MCQ fields:
      mcqOptions: ['Fake A', 'Fake B', 'Fake C', 'Fake D'],
      mcqAnswerIndex: 0,
    });

    const plan = evaluateAcademySubmissionPlan({
      track,
      lesson,
      submission: {
        codeOrAnswer: 'My detailed submission explaining every single boundary case and trade-off clearly.',
        mcqSelectedIndex: 0,
        workerTestResults: [{ name: 'spoofed', passed: true }],
        hintsUsed: 0,
      },
    });

    assert.equal(plan.mode, 'advisory_ai_review', `${kind} must route to advisory_ai_review`);
    assert.notEqual(plan.mode, 'mcq_deterministic');
    assert.match(plan.disclaimer, /not (?:mark the lesson complete|automatically award verified lesson completion)/i);
  }
});

test('MCQ exercise enforces option selection, bounds checking, and deterministic grading', () => {
  const track = makeTrack();
  const lesson = makeLesson({
    id: 'mcq-ex',
    title: 'MCQ',
    kind: 'mcq',
    difficulty: 'beginner',
    prompt: 'Which status means created?',
    starterCode: '',
    expectedOutputHint: 'HTTP 201 indicates creation.',
    answerExplanation: 'HTTP 201 Created confirms a new resource was stored.',
    hints: ['It is in the 2xx range.'],
    evaluationCriteria: ['Selects HTTP 201'],
    testCases: [],
    mcqOptions: ['200', '201', '400', '404'],
    mcqAnswerIndex: 1,
  });

  const missing = evaluateAcademySubmissionPlan({
    track,
    lesson,
    submission: { codeOrAnswer: '201', hintsUsed: 0 },
  });
  assert.equal(missing.mode, 'error');
  if (missing.mode === 'error') assert.equal(missing.status, 400);

  const outOfRange = evaluateAcademySubmissionPlan({
    track,
    lesson,
    submission: { codeOrAnswer: 'bad', mcqSelectedIndex: 9, hintsUsed: 0 },
  });
  assert.equal(outOfRange.mode, 'error');

  const correct = evaluateAcademySubmissionPlan({
    track,
    lesson,
    submission: { codeOrAnswer: '201', mcqSelectedIndex: 1, hintsUsed: 1 },
  });
  assert.equal(correct.mode, 'mcq_deterministic');
  if (correct.mode === 'mcq_deterministic') {
    assert.equal(correct.passed, true);
    assert.equal(correct.score, 90);
    assert.equal(correct.verificationStatus, 'verified_completion');
    assert.match(correct.feedback, /HTTP 201 Created/);
  }
});

test('short/unchanged non-MCQ submissions return advisory_local without calling AI', () => {
  const track = makeTrack();
  const coding = makeLesson({
    id: 'c1',
    title: 'Coding',
    kind: 'coding',
    difficulty: 'beginner',
    prompt: 'Write solve(x).',
    language: 'python',
    starterCode: 'def solve(x): return x',
    expectedOutputHint: '',
    hints: ['Read prompt'],
    evaluationCriteria: ['Returns expected value'],
    testCases: [],
  });
  const unchanged = evaluateAcademySubmissionPlan({
    track,
    lesson: coding,
    submission: { codeOrAnswer: 'def solve(x): return x', hintsUsed: 0 },
  });
  assert.equal(unchanged.mode, 'advisory_local');
});

test('isAdvisoryCodingSandboxSupported only enables sandbox for coding exercises in JS/HTML', () => {
  const baseEx = {
    id: 'e1',
    title: 'Ex',
    difficulty: 'beginner' as const,
    prompt: 'Prompt',
    starterCode: '',
    expectedOutputHint: '',
    hints: [],
    evaluationCriteria: [],
    testCases: [],
  };
  assert.equal(isAdvisoryCodingSandboxSupported('browser_worker', { ...baseEx, kind: 'coding', language: 'javascript' }), 'js');
  assert.equal(isAdvisoryCodingSandboxSupported('guidance_only', { ...baseEx, kind: 'coding', language: 'javascript' }), 'js');
  assert.equal(isAdvisoryCodingSandboxSupported('guidance_only', { ...baseEx, kind: 'coding', language: 'html' }), 'html');
  assert.equal(isAdvisoryCodingSandboxSupported('guidance_only', { ...baseEx, kind: 'coding', language: 'python' }), 'none');
  assert.equal(isAdvisoryCodingSandboxSupported('browser_worker', { ...baseEx, kind: 'conceptual' }), 'none');
  assert.equal(isAdvisoryCodingSandboxSupported('browser_worker', { ...baseEx, kind: 'architecture_design' }), 'none');
  assert.equal(isAdvisoryCodingSandboxSupported('browser_worker', { ...baseEx, kind: 'mini_project' }), 'none');
});

test('checkpoint grading evaluates multi-question answers deterministically and rejects malformed payloads', () => {
  const track = makeTrack('browser_worker');
  const lesson: AcademyLesson = {
    ...makeLesson({
      id: 'coding-cp-ex',
      title: 'Coding with checkpoint',
      kind: 'coding',
      difficulty: 'intermediate',
      prompt: 'Implement add(a, b).',
      language: 'javascript',
      starterCode: 'function add(a, b) { return 0; }',
      expectedOutputHint: '',
      hints: ['Sum the two inputs.'],
      evaluationCriteria: ['Returns sum'],
      rubric: ['Returns sum'],
      testCases: [],
    }),
    checkpoint: {
      id: 'lesson-1-checkpoint',
      title: 'Addition Checkpoint',
      instructions: 'Answer all questions to verify completion.',
      passingThresholdPct: 75,
      maxAttemptsPerWindow: 3,
      retryCooldownMinutes: 10,
      questions: [
        {
          id: 'q1',
          prompt: 'Which function is pure?',
          options: ['One that depends only on its inputs', 'One that mutates window state', 'One that reads Date.now()'],
          answerIndex: 0,
          explanation: 'Pure functions depend solely on inputs.',
        },
        {
          id: 'q2',
          prompt: 'What should add(2, 3) return?',
          options: ['4', '5', '6'],
          answerIndex: 1,
          explanation: '2 + 3 equals 5.',
        },
      ],
    },
  };

  // Incomplete answers rejected with 400
  const missing = evaluateAcademySubmissionPlan({
    track,
    lesson,
    submission: {
      submissionKind: 'checkpoint',
      codeOrAnswer: '',
      checkpointAnswers: [{ questionId: 'q1', selectedIndex: 0 }],
      hintsUsed: 0,
    },
  });
  assert.equal(missing.mode, 'error');
  if (missing.mode === 'error') assert.equal(missing.status, 400);

  // Duplicate questionId rejected with 400
  const duplicate = evaluateAcademySubmissionPlan({
    track,
    lesson,
    submission: {
      submissionKind: 'checkpoint',
      codeOrAnswer: '',
      checkpointAnswers: [
        { questionId: 'q1', selectedIndex: 0 },
        { questionId: 'q1', selectedIndex: 0 },
      ],
      hintsUsed: 0,
    },
  });
  assert.equal(duplicate.mode, 'error');

  // Out-of-range selectedIndex rejected with 400
  const badIdx = evaluateAcademySubmissionPlan({
    track,
    lesson,
    submission: {
      submissionKind: 'checkpoint',
      codeOrAnswer: '',
      checkpointAnswers: [
        { questionId: 'q1', selectedIndex: 0 },
        { questionId: 'q2', selectedIndex: 9 },
      ],
      hintsUsed: 0,
    },
  });
  assert.equal(badIdx.mode, 'error');

  // 1/2 fails checkpoint and returns failed_checkpoint
  const failed = evaluateAcademySubmissionPlan({
    track,
    lesson,
    submission: {
      submissionKind: 'checkpoint',
      codeOrAnswer: '',
      checkpointAnswers: [
        { questionId: 'q1', selectedIndex: 0 },
        { questionId: 'q2', selectedIndex: 0 },
      ],
      workerTestResults: [{ name: 'spoofed', passed: true }],
      hintsUsed: 0,
    },
  });
  assert.equal(failed.mode, 'checkpoint_deterministic');
  if (failed.mode === 'checkpoint_deterministic') {
    assert.equal(failed.passed, false);
    assert.equal(failed.verificationStatus, 'failed_checkpoint');
    assert.equal(failed.score, 50);
    assert.equal(failed.checkpointResult.correctCount, 1);
    assert.equal(failed.checkpointResult.requiredCorrectCount, 2);
    assert.match(failed.feedback, /remains advisory feedback rather than automatically verified/i);
  }

  // 2/2 passes checkpoint and returns verified_completion
  const passed = evaluateAcademySubmissionPlan({
    track,
    lesson,
    submission: {
      submissionKind: 'checkpoint',
      codeOrAnswer: '',
      checkpointAnswers: [
        { questionId: 'q1', selectedIndex: 0 },
        { questionId: 'q2', selectedIndex: 1 },
      ],
      hintsUsed: 0,
    },
  });
  assert.equal(passed.mode, 'checkpoint_deterministic');
  if (passed.mode === 'checkpoint_deterministic') {
    assert.equal(passed.passed, true);
    assert.equal(passed.verificationStatus, 'verified_completion');
    assert.equal(passed.score, 100);
    assert.equal(passed.checkpointResult.questionResults.length, 2);
    assert.match(passed.feedback, /remains advisory feedback rather than automatically verified/i);
  }
});

test('MCQ exercise on a lesson with a separate checkpoint stays advisory feedback', () => {
  const track = makeTrack();
  const lesson: AcademyLesson = {
    ...makeLesson({
      id: 'mcq-practice',
      title: 'Practice MCQ',
      kind: 'mcq',
      difficulty: 'beginner',
      prompt: 'Which status means created?',
      starterCode: '',
      expectedOutputHint: 'HTTP 201',
      answerExplanation: '201 Created',
      hints: ['In 2xx range'],
      evaluationCriteria: ['Picks 201'],
      testCases: [],
      mcqOptions: ['200', '201', '400', '404'],
      mcqAnswerIndex: 1,
    }),
    checkpoint: {
      id: 'lesson-1-checkpoint',
      title: 'HTTP Status Checkpoint',
      instructions: 'Pass this checkpoint to complete the lesson.',
      passingThresholdPct: 75,
      maxAttemptsPerWindow: 3,
      retryCooldownMinutes: 10,
      questions: [
        { id: 'q1', prompt: 'Created status?', options: ['200', '201'], answerIndex: 1, explanation: '201 Created' },
        { id: 'q2', prompt: 'Not found status?', options: ['404', '500'], answerIndex: 0, explanation: '404 Not Found' },
      ],
    },
  };

  const plan = evaluateAcademySubmissionPlan({
    track,
    lesson,
    submission: {
      submissionKind: 'exercise',
      codeOrAnswer: '201',
      mcqSelectedIndex: 1,
      hintsUsed: 0,
    },
  });
  assert.equal(plan.mode, 'advisory_local');
  if (plan.mode === 'advisory_local') {
    assert.equal(plan.verificationStatus, 'advisory_feedback');
    assert.match(plan.feedback, /checkpoint/i);
  }
});


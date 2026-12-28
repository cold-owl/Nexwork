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

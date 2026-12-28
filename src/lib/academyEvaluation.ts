import {
  gradeMcqSubmission,
  type AcademyExercise,
  type AcademyLanguageTrack,
  type AcademyLesson,
  type AssignmentKind,
} from './academy.ts';

export type VerificationStatus = 'verified_completion' | 'advisory_feedback';

export interface AcademySubmissionInput {
  codeOrAnswer: string;
  mcqSelectedIndex?: number;
  hintsUsed: number;
  /** Explicitly accepted for request shape compatibility, NEVER trusted for grading. */
  workerTestResults?: Array<{ name: string; passed: boolean }>;
}

export type AcademyEvaluationPlan =
  | {
      mode: 'error';
      status: 400;
      error: string;
    }
  | {
      mode: 'mcq_deterministic';
      exerciseKind: 'mcq';
      passed: boolean;
      score: number;
      evaluatedBy: 'test_runner';
      verificationStatus: 'verified_completion';
      feedback: string;
    }
  | {
      mode: 'advisory_local';
      exerciseKind: AssignmentKind;
      passed: false;
      score: 0;
      evaluatedBy: 'local_rubric';
      verificationStatus: 'advisory_feedback';
      feedback: string;
    }
  | {
      mode: 'advisory_ai_review';
      exerciseKind: AssignmentKind;
      reviewPrompt: string;
      fallbackFeedback: string;
      disclaimer: string;
      learnerResponse: string;
    };

export function buildAdvisoryDisclaimer(kind: AssignmentKind): string {
  switch (kind) {
    case 'coding':
      return 'Advisory review only: code was not executed in an isolated server sandbox, client-side test output is not trusted as server grading evidence, and this submission does not mark the lesson complete.';
    case 'conceptual':
      return 'Advisory rubric review only: conceptual responses receive structured feedback rather than automated binary pass/fail, and this submission does not mark the lesson complete.';
    case 'architecture_design':
      return 'Advisory architecture review only: design feedback evaluates trade-offs and coverage against requirements and constraints without claiming verified runtime performance, and does not mark the lesson complete.';
    case 'mini_project':
      return 'Advisory project review only: deliverables and milestones are reviewed against the rubric as guidance and do not automatically award verified lesson completion.';
    default:
      return 'Advisory review only: client-side results are not trusted as server grading evidence, and this submission does not mark the lesson complete.';
  }
}

function minSubstanceLength(kind: AssignmentKind): number {
  switch (kind) {
    case 'architecture_design':
    case 'mini_project':
      return 32;
    case 'conceptual':
      return 24;
    case 'coding':
      return 16;
    default:
      return 24;
  }
}

function rubricList(exercise: AcademyExercise): string[] {
  const list = exercise.rubric && exercise.rubric.length > 0
    ? exercise.rubric
    : exercise.evaluationCriteria;
  return list.length > 0 ? list : ['Addresses the prompt accurately and clearly'];
}

function buildTypeSpecificReviewPrompt(exercise: AcademyExercise): string {
  const rubric = rubricList(exercise).join('; ');
  switch (exercise.kind) {
    case 'coding':
      return [
        `Review this learner ${exercise.language || 'code'} submission for correctness, clarity, and edge cases.`,
        exercise.expectedBehavior ? `Expected behavior: ${exercise.expectedBehavior}.` : '',
        `Rubric criteria: ${rubric}.`,
        'CRITICAL: Code was NOT executed. Do NOT claim tests passed or failed at runtime. Give specific, actionable feedback without revealing any private reference solution.',
      ].filter(Boolean).join(' ');
    case 'conceptual':
      return [
        'Review this learner conceptual explanation against the lesson concepts and reasoning rubric.',
        `Rubric criteria: ${rubric}.`,
        'Highlight accurate reasoning, missing distinctions, and misconceptions. Do NOT reveal any private model answer verbatim.',
      ].join(' ');
    case 'architecture_design':
      return [
        'Review this learner system architecture design proposal.',
        exercise.requirements?.length ? `Requirements: ${exercise.requirements.join('; ')}.` : '',
        exercise.constraints?.length ? `Constraints: ${exercise.constraints.join('; ')}.` : '',
        `Rubric criteria: ${rubric}.`,
        'Evaluate component boundaries, data flow, trade-offs, and failure modes. Do NOT claim verified runtime benchmarks or throughput, and do NOT reveal the private reference architecture.',
      ].filter(Boolean).join(' ');
    case 'mini_project':
      return [
        'Review this learner mini-project submission notes, deliverables, and milestone progress.',
        exercise.deliverables?.length ? `Deliverables: ${exercise.deliverables.join('; ')}.` : '',
        exercise.milestones?.length ? `Milestones: ${exercise.milestones.join('; ')}.` : '',
        exercise.acceptanceCriteria?.length ? `Acceptance criteria: ${exercise.acceptanceCriteria.join('; ')}.` : '',
        `Rubric criteria: ${rubric}.`,
        'Give structured, constructive feedback on completeness and next steps. Do NOT reveal the private reference solution or claim verified completion.',
      ].filter(Boolean).join(' ');
    default:
      return `Review this learner submission against these criteria: ${rubric}. Give specific feedback. Do not reveal any answer key and do not claim code was executed.`;
  }
}

function buildLocalRubricFallback(exercise: AcademyExercise): string {
  const rubric = rubricList(exercise).join(' · ');
  const disclaimer = buildAdvisoryDisclaimer(exercise.kind);
  switch (exercise.kind) {
    case 'coding':
      return `Code submission recorded for self-check against: ${rubric}. ${disclaimer}`;
    case 'conceptual':
      return `Conceptual response recorded for rubric self-check against: ${rubric}. ${disclaimer}`;
    case 'architecture_design':
      return `Architecture design recorded for rubric self-check against: ${rubric}. ${disclaimer}`;
    case 'mini_project':
      return `Mini-project submission recorded for milestone and acceptance review against: ${rubric}. ${disclaimer}`;
    default:
      return `Submission recorded for rubric self-check against: ${rubric}. ${disclaimer}`;
  }
}

/**
 * Pure, deterministic evaluation dispatcher shared by Express preview and Cloudflare Worker.
 *
 * CRITICAL SECURITY & CORRECTNESS INVARIANT:
 * Routing is strictly determined by `lesson.exercise.kind` — NEVER by the presence of
 * `mcqOptions`, `mcqAnswerIndex`, or a client-supplied `mcqSelectedIndex`.
 * A non-MCQ exercise can never be graded as an MCQ or earn verified_completion via MCQ bypass.
 */
export function evaluateAcademySubmissionPlan(params: {
  track: AcademyLanguageTrack;
  lesson: AcademyLesson;
  submission: AcademySubmissionInput;
}): AcademyEvaluationPlan {
  const ex = params.lesson.exercise;

  if (ex.kind === 'mcq') {
    if (!ex.mcqOptions?.length || typeof ex.mcqAnswerIndex !== 'number') {
      return {
        mode: 'error',
        status: 400,
        error: 'This multiple-choice assessment is missing its server-side answer key.',
      };
    }
    if (typeof params.submission.mcqSelectedIndex !== 'number') {
      return {
        mode: 'error',
        status: 400,
        error: 'Select an answer option before submitting.',
      };
    }
    const graded = gradeMcqSubmission({
      selectedIndex: params.submission.mcqSelectedIndex,
      correctIndex: ex.mcqAnswerIndex,
      optionCount: ex.mcqOptions.length,
      hintsUsed: params.submission.hintsUsed,
    });
    if (!graded) {
      return {
        mode: 'error',
        status: 400,
        error: 'Selected option index is out of range.',
      };
    }
    const explanation = ex.answerExplanation || ex.expectedOutputHint;
    return {
      mode: 'mcq_deterministic',
      exerciseKind: 'mcq',
      passed: graded.passed,
      score: graded.score,
      evaluatedBy: 'test_runner',
      verificationStatus: 'verified_completion',
      feedback: (graded.passed ? 'Correct. ' : 'Not quite. Review this explanation: ') + explanation,
    };
  }

  // Non-MCQ path: strictly ignore mcqSelectedIndex and workerTestResults.
  const trimmed = params.submission.codeOrAnswer.trim();
  const starterTrimmed = ex.starterCode.trim();
  const hasSubstance =
    trimmed.length >= minSubstanceLength(ex.kind) &&
    (starterTrimmed.length === 0 || trimmed !== starterTrimmed);

  if (!hasSubstance) {
    const promptHint =
      ex.kind === 'coding'
        ? 'Add more of your own implementation before requesting review.'
        : ex.kind === 'architecture_design'
          ? 'Describe your components, data flow, trade-offs, and failure handling before submitting.'
          : ex.kind === 'mini_project'
            ? 'Include your deliverable summary, milestone progress, and implementation notes before submitting.'
            : 'Add more of your own reasoning before requesting review.';
    return {
      mode: 'advisory_local',
      exerciseKind: ex.kind,
      passed: false,
      score: 0,
      evaluatedBy: 'local_rubric',
      verificationStatus: 'advisory_feedback',
      feedback: promptHint,
    };
  }

  return {
    mode: 'advisory_ai_review',
    exerciseKind: ex.kind,
    reviewPrompt: buildTypeSpecificReviewPrompt(ex),
    fallbackFeedback: buildLocalRubricFallback(ex),
    disclaimer: buildAdvisoryDisclaimer(ex.kind),
    learnerResponse: trimmed,
  };
}

/**
 * Helper to tell whether a coding exercise is runnable in the advisory browser sandbox.
 */
export function isAdvisoryCodingSandboxSupported(
  trackExecutionSupport: AcademyLanguageTrack['executionSupport'],
  exercise: AcademyExercise,
): 'js' | 'html' | 'none' {
  if (exercise.kind !== 'coding') return 'none';
  const lang = (exercise.language ?? '').trim().toLowerCase();
  if (
    trackExecutionSupport === 'browser_worker' ||
    lang === 'javascript' ||
    lang === 'js'
  ) {
    return 'js';
  }
  if (
    trackExecutionSupport === 'html_preview' ||
    lang === 'html'
  ) {
    return 'html';
  }
  return 'none';
}

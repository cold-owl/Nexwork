import { z } from 'zod';
import {
  DEFAULT_CHECKPOINT_COOLDOWN_MINUTES,
  DEFAULT_CHECKPOINT_MAX_ATTEMPTS,
  DEFAULT_CHECKPOINT_PASSING_PCT,
  getCheckpointRequiredCorrectCount,
  lessonHasServerVerifiableCompletion,
  resolveLessonCompletionCapability,
  type AcademyCompletionCheckpoint,
  type AcademyExercise,
  type AcademyExerciseKind,
  type AcademyExerciseTestCase,
  type AcademyLanguageTrack,
  type AcademyLesson,
} from './academy.ts';

z.config({ jitless: true });

export const GENERATED_PLAN_SCHEMA_VERSION = 3 as const;
export const SUPPORTED_PLAN_SCHEMA_VERSIONS = [1, 2, 3] as const;
export const MAX_GENERATED_PLAN_JSON_BYTES = 180_000;
export const MAX_GENERATED_TOTAL_LESSONS = 16;
export const MIN_GENERATED_TOTAL_LESSONS = 4;
export const MAX_GENERATED_TOTAL_MINUTES = 24 * 60 * 6; // 144 hours max across a single plan version

const lessonStageSchema = z.enum([
  'foundation',
  'understanding',
  'guided_practice',
  'independent_practice',
  'assessment',
  'applied_project',
  'mastery',
]);

const difficultySchema = z.enum(['beginner', 'intermediate', 'advanced']);
const lessonExerciseKindSchema = z.enum([
  'mcq',
  'coding',
  'conceptual',
  'architecture_design',
  'mini_project',
]);

const hintsSchema = z.array(z.string().trim().min(5).max(400)).min(1).max(4);
const rubricSchema = z.array(z.string().trim().min(4).max(240)).min(1).max(6);
const shortStringListSchema = (min: number, max: number, minLen = 4, maxLen = 280) =>
  z.array(z.string().trim().min(minLen).max(maxLen)).min(min).max(max);

const distinctOptionsSchema = z.array(z.string().trim().min(1).max(400)).length(4).refine(
  (options) =>
    new Set(options.map((option) => option.toLowerCase().replace(/\s+/g, ' ').trim())).size ===
    options.length,
  'Assessment options must be distinct.',
);

const codingTestCaseSchema = z.object({
  name: z.string().trim().min(2).max(120),
  expression: z.string().trim().min(1).max(400),
  expected: z.string().trim().min(1).max(400),
  visibility: z.enum(['public', 'private']).default('private'),
});

// ---------------------------------------------------------------------------
// Schema v2 — Strictly discriminated per-exercise schemas
// ---------------------------------------------------------------------------

export const mcqExerciseSchema = z.object({
  kind: z.literal('mcq'),
  title: z.string().trim().min(3).max(140).optional(),
  question: z.string().trim().min(10).max(1200),
  options: distinctOptionsSchema,
  answerIndex: z.number().int().min(0).max(3),
  explanation: z.string().trim().min(20).max(1200),
  hints: hintsSchema,
  rubric: rubricSchema.optional(),
});

export const codingExerciseSchema = z.object({
  kind: z.literal('coding'),
  title: z.string().trim().min(3).max(140).optional(),
  prompt: z.string().trim().min(10).max(1500),
  language: z.string().trim().min(1).max(40),
  starterCode: z.string().max(6000).default(''),
  tests: z.array(codingTestCaseSchema).min(1).max(12),
  expectedBehavior: z.string().trim().min(10).max(1200),
  /** Strictly private reference implementation. */
  solution: z.string().trim().min(4).max(6000),
  hints: hintsSchema,
  rubric: rubricSchema,
});

export const conceptualExerciseSchema = z.object({
  kind: z.literal('conceptual'),
  title: z.string().trim().min(3).max(140).optional(),
  question: z.string().trim().min(10).max(1200),
  /** Strictly private reasoning checklist. */
  expectedReasoning: z.string().trim().min(15).max(1500),
  /** Strictly private model answer. */
  modelAnswer: z.string().trim().min(20).max(2500),
  rubric: rubricSchema,
  hints: hintsSchema,
});

export const architectureDesignExerciseSchema = z.object({
  kind: z.literal('architecture_design'),
  title: z.string().trim().min(3).max(140).optional(),
  prompt: z.string().trim().min(10).max(1500),
  requirements: shortStringListSchema(1, 8),
  constraints: shortStringListSchema(1, 8),
  /** Strictly private expected design elements. */
  expectedDesignElements: shortStringListSchema(1, 10),
  /** Strictly private reference architecture. */
  solutionReference: z.string().trim().min(20).max(3000),
  rubric: rubricSchema,
  hints: hintsSchema,
});

export const miniProjectExerciseSchema = z.object({
  kind: z.literal('mini_project'),
  title: z.string().trim().min(3).max(140).optional(),
  prompt: z.string().trim().min(10).max(1500),
  deliverables: shortStringListSchema(1, 8),
  milestones: shortStringListSchema(1, 8),
  acceptanceCriteria: shortStringListSchema(1, 8),
  /** Strictly private reference project solution. */
  referenceSolution: z.string().trim().min(20).max(3500),
  rubric: rubricSchema,
  hints: hintsSchema,
});

export const discriminatedExerciseSchema = z.discriminatedUnion('kind', [
  mcqExerciseSchema,
  codingExerciseSchema,
  conceptualExerciseSchema,
  architectureDesignExerciseSchema,
  miniProjectExerciseSchema,
]);

export type DiscriminatedExerciseInput = z.infer<typeof discriminatedExerciseSchema>;

const lessonBaseFields = {
  key: z.string().trim().min(2).max(48).regex(
    /^[a-zA-Z0-9][a-zA-Z0-9_-]*$/,
    'Lesson key must be a slug of letters, numbers, dashes, or underscores.',
  ),
  title: z.string().trim().min(4).max(120),
  stage: lessonStageSchema,
  difficulty: difficultySchema,
  estimatedMinutes: z.number().int().min(5).max(240),
  prerequisiteKeys: z.array(z.string().trim().min(2).max(48)).max(12).default([]).refine(
    (keys) => new Set(keys).size === keys.length,
    'Prerequisite keys must be unique.',
  ),
  objectives: z.array(z.string().trim().min(4).max(180)).min(2).max(6),
  explanation: z.string().trim().min(80).max(5000),
  codeLanguage: z.string().trim().min(2).max(40),
  codeTitle: z.string().trim().min(3).max(120),
  code: z.string().max(6000),
  walkthrough: z.array(z.string().trim().min(4).max(260)).min(2).max(8),
  concepts: z.array(z.string().trim().min(2).max(64)).min(1).max(10),
  videoSearchQuery: z.string().trim().min(3).max(140),
};

// ---------------------------------------------------------------------------
// Server-verifiable multi-question completion checkpoint (required in Schema v3)
// ---------------------------------------------------------------------------

export const checkpointQuestionSchema = z.object({
  id: z.string().trim().min(1).max(48).regex(
    /^[a-zA-Z0-9][a-zA-Z0-9_-]*$/,
    'Checkpoint question id must be a slug.',
  ),
  prompt: z.string().trim().min(10).max(1200),
  options: distinctOptionsSchema,
  /** Strictly private answer key index. */
  answerIndex: z.number().int().min(0).max(3),
  /** Strictly private post-attempt explanation. */
  explanation: z.string().trim().min(15).max(1200),
});

export const completionCheckpointSchema = z.object({
  title: z.string().trim().min(3).max(140).optional(),
  instructions: z.string().trim().min(5).max(500).optional(),
  passingThresholdPct: z.number().int().min(66).max(100).default(DEFAULT_CHECKPOINT_PASSING_PCT),
  maxAttemptsPerWindow: z.number().int().min(1).max(10).default(DEFAULT_CHECKPOINT_MAX_ATTEMPTS),
  retryCooldownMinutes: z.number().int().min(1).max(120).default(DEFAULT_CHECKPOINT_COOLDOWN_MINUTES),
  questions: z.array(checkpointQuestionSchema).min(2).max(5).refine(
    (questions) => new Set(questions.map((q) => q.id)).size === questions.length,
    'Checkpoint question ids must be unique within a lesson.',
  ),
});

export type CompletionCheckpointInput = z.infer<typeof completionCheckpointSchema>;

const generatedLessonV3Schema = z.object({
  ...lessonBaseFields,
  exercise: discriminatedExerciseSchema,
  checkpoint: completionCheckpointSchema,
});

export const generatedAcademyPlanV3Schema = z.object({
  schemaVersion: z.literal(3),
  title: z.string().trim().min(4).max(140),
  summary: z.string().trim().min(20).max(900),
  targetOutcome: z.string().trim().min(10).max(500),
  estimatedWeeks: z.number().int().min(1).max(104),
  tracks: z.array(z.object({
    name: z.string().trim().min(2).max(80),
    paradigm: z.string().trim().min(2).max(100),
    difficulty: difficultySchema,
    summary: z.string().trim().min(10).max(500),
    ecosystem: z.string().trim().min(2).max(100),
    lessons: z.array(generatedLessonV3Schema).min(4).max(8),
  })).min(1).max(2),
});

// ---------------------------------------------------------------------------
// Schema v2 — Read compatibility for previously persisted plans (optional checkpoint)
// ---------------------------------------------------------------------------

const generatedLessonV2Schema = z.object({
  ...lessonBaseFields,
  exercise: discriminatedExerciseSchema,
  checkpoint: completionCheckpointSchema.optional(),
});

export const generatedAcademyPlanV2Schema = z.object({
  schemaVersion: z.literal(2),
  title: z.string().trim().min(4).max(140),
  summary: z.string().trim().min(20).max(900),
  targetOutcome: z.string().trim().min(10).max(500),
  estimatedWeeks: z.number().int().min(1).max(104),
  tracks: z.array(z.object({
    name: z.string().trim().min(2).max(80),
    paradigm: z.string().trim().min(2).max(100),
    difficulty: difficultySchema,
    summary: z.string().trim().min(10).max(500),
    ecosystem: z.string().trim().min(2).max(100),
    lessons: z.array(generatedLessonV2Schema).min(4).max(8),
  })).min(1).max(2),
});

// ---------------------------------------------------------------------------
// Schema v1 — Legacy read-only compatibility for previously persisted plans
// ---------------------------------------------------------------------------

const legacyGeneratedLessonV1Schema = z.object({
  ...lessonBaseFields,
  exerciseKind: lessonExerciseKindSchema.optional(),
  question: z.string().trim().min(10).max(1200),
  options: distinctOptionsSchema,
  answerIndex: z.number().int().min(0).max(3),
  answerExplanation: z.string().trim().min(20).max(1200),
  hints: hintsSchema,
  evaluationCriteria: rubricSchema,
  expectedOutputHint: z.string().trim().max(500).default(''),
  starterCode: z.string().max(6000).default(''),
});

export const generatedAcademyPlanV1Schema = z.object({
  schemaVersion: z.literal(1).default(1),
  title: z.string().trim().min(4).max(140),
  summary: z.string().trim().min(20).max(900),
  targetOutcome: z.string().trim().min(10).max(500),
  estimatedWeeks: z.number().int().min(1).max(104),
  tracks: z.array(z.object({
    name: z.string().trim().min(2).max(80),
    paradigm: z.string().trim().min(2).max(100),
    difficulty: difficultySchema,
    summary: z.string().trim().min(10).max(500),
    ecosystem: z.string().trim().min(2).max(100),
    lessons: z.array(legacyGeneratedLessonV1Schema).min(4).max(8),
  })).min(1).max(2),
});

/** Alias pointing to the latest v3 schema. */
export const generatedAcademyPlanSchema = generatedAcademyPlanV3Schema;

export type GeneratedAcademyPlanInput = z.infer<typeof generatedAcademyPlanV3Schema>;

export interface MapGeneratedPlanOptions {
  /** Reject any prerequisite lesson that lacks a valid server-verifiable completion checkpoint. */
  enforceCompletablePrerequisites?: boolean;
  /** Require schemaVersion === GENERATED_PLAN_SCHEMA_VERSION (used for new plan generation). */
  requireLatestSchema?: boolean;
}

export interface GeneratedAcademyPlanData {
  schemaVersion: number;
  title: string;
  summary: string;
  targetOutcome: string;
  estimatedWeeks: number;
  tracks: AcademyLanguageTrack[];
}

function slugPart(value: string): string {
  return value.toLowerCase().normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 36) || 'lesson';
}

function normalizeForLeakCheck(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, ' ').replace(/\s+/g, ' ').trim();
}

/**
 * Detect hints that directly disclose the correct answer option or option letter.
 * Rejects obvious answer leaks before a plan is ever saved.
 */
export function hintDisclosesAnswer(
  hint: string,
  options: readonly string[],
  answerIndex: number,
): boolean {
  const normHint = normalizeForLeakCheck(hint);
  if (!normHint) return false;
  const answerLetter = String.fromCharCode(65 + answerIndex).toLowerCase();
  const explicitLetterPatterns = [
    new RegExp(`\\b(?:the\\s+)?(?:correct\\s+)?(?:answer|option|choice)\\s+(?:is\\s+)?(?:letter\\s+)?${answerLetter}\\b`),
    new RegExp(`\\b(?:pick|select|choose)\\s+(?:option\\s+|choice\\s+)?${answerLetter}\\b`),
    new RegExp(`\\b(?:answer\\s*(?:is|:)\\s*)${answerIndex + 1}\\b`),
  ];
  if (explicitLetterPatterns.some((re) => re.test(normHint))) return true;

  const correctOptionNorm = normalizeForLeakCheck(options[answerIndex] ?? '');
  if (correctOptionNorm.length >= 12 && normHint.includes(correctOptionNorm)) {
    return true;
  }
  if (
    correctOptionNorm.length >= 4 &&
    new RegExp(`\\b(?:the\\s+)?(?:answer|correct\\s+option|solution)\\s+is\\s+["'\`]?${correctOptionNorm.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}["'\`]?\\b`).test(normHint)
  ) {
    return true;
  }
  return false;
}

/**
 * Detect hints on non-MCQ exercises that verbatim embed the private solution or model answer.
 */
export function hintDisclosesSolution(hint: string, secretText: string): boolean {
  const normHint = normalizeForLeakCheck(hint);
  const normSecret = normalizeForLeakCheck(secretText);
  if (!normHint || normSecret.length < 24) return false;
  return normHint.includes(normSecret);
}

/**
 * Strict structured JSON parser for AI-authored plans.
 * Does NOT slice arbitrary prose with indexOf('{') / lastIndexOf('}').
 * Accepts either a raw JSON object string or a single clean fenced ```json ... ``` block
 * with zero extraneous prose outside the fence.
 */
export function parseStrictPlanJson(rawText: string): { ok: true; value: Record<string, unknown> } | { ok: false; reason: string } {
  if (typeof rawText !== 'string') {
    return { ok: false, reason: 'Plan output must be a string.' };
  }
  const byteLength = new TextEncoder().encode(rawText).byteLength;
  if (byteLength === 0) {
    return { ok: false, reason: 'Plan output was empty.' };
  }
  if (byteLength > MAX_GENERATED_PLAN_JSON_BYTES) {
    return { ok: false, reason: 'Plan output exceeds the maximum allowed byte size.' };
  }
  const trimmed = rawText.trim();
  let jsonCandidate = trimmed;

  if (trimmed.startsWith('```')) {
    const fencedMatch = trimmed.match(/^```(?:json)?\s*\r?\n([\s\S]*?)\r?\n```$/i);
    if (!fencedMatch) {
      return { ok: false, reason: 'Fenced AI output contained unexpected prose or malformed fences.' };
    }
    jsonCandidate = fencedMatch[1].trim();
  }

  if (!jsonCandidate.startsWith('{') || !jsonCandidate.endsWith('}')) {
    return { ok: false, reason: 'AI output must be a single standalone JSON object without surrounding commentary.' };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonCandidate);
  } catch {
    return { ok: false, reason: 'AI output is not valid JSON.' };
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    return { ok: false, reason: 'Parsed AI plan must be a JSON object.' };
  }

  return { ok: true, value: parsed as Record<string, unknown> };
}

/** Explicit DFS cycle check for prerequisite graphs. */
export function detectPrerequisiteCycle(adjacency: ReadonlyMap<string, readonly string[]>): string[] | null {
  const WHITE = 0;
  const GRAY = 1;
  const BLACK = 2;
  const state = new Map<string, number>();
  const stack: string[] = [];

  const dfs = (node: string): string[] | null => {
    state.set(node, GRAY);
    stack.push(node);
    const deps = adjacency.get(node) ?? [];
    for (const dep of deps) {
      const nextState = state.get(dep) ?? WHITE;
      if (nextState === GRAY) {
        const start = stack.indexOf(dep);
        return [...stack.slice(start), dep];
      }
      if (nextState === WHITE) {
        const cycle = dfs(dep);
        if (cycle) return cycle;
      }
    }
    stack.pop();
    state.set(node, BLACK);
    return null;
  };

  for (const node of adjacency.keys()) {
    if ((state.get(node) ?? WHITE) === WHITE) {
      const cycle = dfs(node);
      if (cycle) return cycle;
    }
  }
  return null;
}

function defaultExerciseTitle(lessonTitle: string, kind: AcademyExerciseKind): string {
  switch (kind) {
    case 'mcq':
      return `${lessonTitle} knowledge check`;
    case 'coding':
      return `${lessonTitle} coding lab`;
    case 'conceptual':
      return `${lessonTitle} conceptual check`;
    case 'architecture_design':
      return `${lessonTitle} architecture design`;
    case 'mini_project':
      return `${lessonTitle} mini-project`;
  }
}

function validateAndBuildV2Exercise(
  id: string,
  lessonTitle: string,
  lessonKey: string,
  difficulty: 'beginner' | 'intermediate' | 'advanced',
  ex: DiscriminatedExerciseInput,
): AcademyExercise {
  switch (ex.kind) {
    case 'mcq': {
      if (ex.answerIndex < 0 || ex.answerIndex >= ex.options.length) {
        throw new Error(`Generated answerIndex is out of range for lesson "${lessonKey}".`);
      }
      if (normalizeForLeakCheck(ex.explanation).length < 15) {
        throw new Error(`Answer explanation is too short for lesson "${lessonKey}".`);
      }
      for (const hint of ex.hints) {
        if (hintDisclosesAnswer(hint, ex.options, ex.answerIndex)) {
          throw new Error(`Generated hint for lesson "${lessonKey}" discloses the answer.`);
        }
      }
      const rubric = ex.rubric && ex.rubric.length > 0
        ? ex.rubric
        : ['Selects the single defensible correct option grounded in the lesson'];
      return {
        id: id + '-assessment',
        title: ex.title ?? defaultExerciseTitle(lessonTitle, 'mcq'),
        kind: 'mcq',
        difficulty,
        prompt: ex.question,
        starterCode: '',
        expectedOutputHint: ex.explanation,
        answerExplanation: ex.explanation,
        hints: ex.hints,
        evaluationCriteria: rubric,
        rubric,
        testCases: [],
        mcqOptions: ex.options,
        mcqAnswerIndex: ex.answerIndex,
      };
    }
    case 'coding': {
      for (const hint of ex.hints) {
        if (hintDisclosesSolution(hint, ex.solution)) {
          throw new Error(`Generated hint for lesson "${lessonKey}" discloses the coding solution.`);
        }
      }
      const publicTests: AcademyExerciseTestCase[] = ex.tests.filter((t) => t.visibility === 'public');
      const privateCount = ex.tests.length - publicTests.length;
      return {
        id: id + '-assessment',
        title: ex.title ?? defaultExerciseTitle(lessonTitle, 'coding'),
        kind: 'coding',
        difficulty,
        prompt: ex.prompt,
        language: ex.language,
        starterCode: ex.starterCode,
        expectedBehavior: ex.expectedBehavior,
        expectedOutputHint: ex.expectedBehavior,
        solution: ex.solution,
        hints: ex.hints,
        evaluationCriteria: ex.rubric,
        rubric: ex.rubric,
        testCases: ex.tests,
        publicTestCount: publicTests.length,
        privateTestCount: privateCount,
        executionMode: 'advisory_local_only',
      };
    }
    case 'conceptual': {
      for (const hint of ex.hints) {
        if (hintDisclosesSolution(hint, ex.modelAnswer)) {
          throw new Error(`Generated hint for lesson "${lessonKey}" discloses the model answer.`);
        }
      }
      return {
        id: id + '-assessment',
        title: ex.title ?? defaultExerciseTitle(lessonTitle, 'conceptual'),
        kind: 'conceptual',
        difficulty,
        prompt: ex.question,
        starterCode: '',
        expectedOutputHint: ex.expectedReasoning,
        expectedReasoning: ex.expectedReasoning,
        modelAnswer: ex.modelAnswer,
        hints: ex.hints,
        evaluationCriteria: ex.rubric,
        rubric: ex.rubric,
        testCases: [],
      };
    }
    case 'architecture_design': {
      for (const hint of ex.hints) {
        if (hintDisclosesSolution(hint, ex.solutionReference)) {
          throw new Error(`Generated hint for lesson "${lessonKey}" discloses the reference architecture.`);
        }
      }
      return {
        id: id + '-assessment',
        title: ex.title ?? defaultExerciseTitle(lessonTitle, 'architecture_design'),
        kind: 'architecture_design',
        difficulty,
        prompt: ex.prompt,
        starterCode: '',
        expectedOutputHint: ex.expectedDesignElements.join('; '),
        requirements: ex.requirements,
        constraints: ex.constraints,
        expectedDesignElements: ex.expectedDesignElements,
        solutionReference: ex.solutionReference,
        hints: ex.hints,
        evaluationCriteria: ex.rubric,
        rubric: ex.rubric,
        testCases: [],
      };
    }
    case 'mini_project': {
      for (const hint of ex.hints) {
        if (hintDisclosesSolution(hint, ex.referenceSolution)) {
          throw new Error(`Generated hint for lesson "${lessonKey}" discloses the reference solution.`);
        }
      }
      return {
        id: id + '-assessment',
        title: ex.title ?? defaultExerciseTitle(lessonTitle, 'mini_project'),
        kind: 'mini_project',
        difficulty,
        prompt: ex.prompt,
        starterCode: '',
        expectedOutputHint: ex.acceptanceCriteria.join('; '),
        deliverables: ex.deliverables,
        milestones: ex.milestones,
        acceptanceCriteria: ex.acceptanceCriteria,
        referenceSolution: ex.referenceSolution,
        hints: ex.hints,
        evaluationCriteria: ex.rubric,
        rubric: ex.rubric,
        testCases: [],
      };
    }
  }
}

function buildLegacyV1Exercise(
  id: string,
  lesson: z.infer<typeof legacyGeneratedLessonV1Schema>,
): AcademyExercise {
  const kind: AcademyExerciseKind = lesson.exerciseKind ?? 'mcq';
  if (kind === 'mcq') {
    if (lesson.answerIndex < 0 || lesson.answerIndex >= lesson.options.length) {
      throw new Error(`Generated answerIndex is out of range for lesson "${lesson.key}".`);
    }
    if (normalizeForLeakCheck(lesson.answerExplanation).length < 15) {
      throw new Error(`Answer explanation is too short for lesson "${lesson.key}".`);
    }
    for (const hint of lesson.hints) {
      if (hintDisclosesAnswer(hint, lesson.options, lesson.answerIndex)) {
        throw new Error(`Generated hint for lesson "${lesson.key}" discloses the answer.`);
      }
    }
    return {
      id: id + '-assessment',
      title: defaultExerciseTitle(lesson.title, 'mcq'),
      kind: 'mcq',
      difficulty: lesson.difficulty,
      prompt: lesson.question,
      starterCode: '',
      expectedOutputHint: lesson.answerExplanation,
      answerExplanation: lesson.answerExplanation,
      hints: lesson.hints,
      evaluationCriteria: lesson.evaluationCriteria,
      rubric: lesson.evaluationCriteria,
      testCases: [],
      mcqOptions: lesson.options,
      mcqAnswerIndex: lesson.answerIndex,
    };
  }

  // CRITICAL INVARIANT: Legacy v1 non-MCQ lessons MUST NOT attach mcqOptions or mcqAnswerIndex,
  // preventing them from ever rendering or grading as MCQs!
  const privateRationale = lesson.expectedOutputHint || lesson.answerExplanation;
  return {
    id: id + '-assessment',
    title: defaultExerciseTitle(lesson.title, kind),
    kind,
    difficulty: lesson.difficulty,
    prompt: lesson.question,
    starterCode: lesson.starterCode,
    expectedOutputHint: privateRationale,
    hints: lesson.hints,
    evaluationCriteria: lesson.evaluationCriteria,
    rubric: lesson.evaluationCriteria,
    testCases: [],
    ...(kind === 'coding'
      ? {
          language: lesson.codeLanguage,
          expectedBehavior: lesson.expectedOutputHint || 'Implement a clean solution satisfying the lesson objectives and evaluation criteria.',
          publicTestCount: 0,
          privateTestCount: 0,
          executionMode: 'advisory_local_only' as const,
        }
      : {}),
    ...(kind === 'conceptual'
      ? {
          expectedReasoning: privateRationale,
        }
      : {}),
    ...(kind === 'architecture_design'
      ? {
          requirements: lesson.objectives,
          constraints: lesson.evaluationCriteria,
        }
      : {}),
    ...(kind === 'mini_project'
      ? {
          deliverables: lesson.objectives,
          milestones: lesson.walkthrough,
          acceptanceCriteria: lesson.evaluationCriteria,
        }
      : {}),
  };
}

function validateAndBuildCheckpoint(
  lessonId: string,
  lessonTitle: string,
  lessonKey: string,
  rawCheckpoint: CompletionCheckpointInput | undefined,
): AcademyCompletionCheckpoint | undefined {
  if (!rawCheckpoint) return undefined;
  const required = getCheckpointRequiredCorrectCount(
    rawCheckpoint.questions.length,
    rawCheckpoint.passingThresholdPct,
  );
  if (rawCheckpoint.questions.length < 2 || required < 2) {
    throw new Error(
      `Lesson "${lessonKey}" checkpoint must have at least 2 questions and require at least 2 correct answers to pass.`,
    );
  }
  const seenIds = new Set<string>();
  const questions = rawCheckpoint.questions.map((q) => {
    const cleanId = slugPart(q.id);
    if (seenIds.has(cleanId)) {
      throw new Error(`Checkpoint question IDs collide after normalization in lesson "${lessonKey}".`);
    }
    seenIds.add(cleanId);
    if (q.answerIndex < 0 || q.answerIndex >= q.options.length) {
      throw new Error(`Checkpoint answerIndex is out of range for lesson "${lessonKey}" question "${q.id}".`);
    }
    if (normalizeForLeakCheck(q.explanation).length < 10) {
      throw new Error(`Checkpoint explanation is too short for lesson "${lessonKey}" question "${q.id}".`);
    }
    return {
      id: cleanId,
      prompt: q.prompt,
      options: q.options,
      answerIndex: q.answerIndex,
      explanation: q.explanation,
    };
  });

  return {
    id: lessonId + '-checkpoint',
    title: rawCheckpoint.title ?? `${lessonTitle} verification checkpoint`,
    instructions:
      rawCheckpoint.instructions ??
      `Answer all ${questions.length} checkpoint questions. Score at least ${rawCheckpoint.passingThresholdPct}% (${required}/${questions.length}) to verify completion and unlock dependent lessons.`,
    questions,
    passingThresholdPct: rawCheckpoint.passingThresholdPct,
    maxAttemptsPerWindow: rawCheckpoint.maxAttemptsPerWindow,
    retryCooldownMinutes: rawCheckpoint.retryCooldownMinutes,
  };
}

function finalizeCurriculumGraph<
  TLesson extends
    | z.infer<typeof generatedLessonV3Schema>
    | z.infer<typeof generatedLessonV2Schema>
    | z.infer<typeof legacyGeneratedLessonV1Schema>,
>(params: {
  schemaVersion: number;
  title: string;
  summary: string;
  targetOutcome: string;
  estimatedWeeks: number;
  tracks: Array<{
    name: string;
    paradigm: string;
    difficulty: 'beginner' | 'intermediate' | 'advanced';
    summary: string;
    ecosystem: string;
    lessons: TLesson[];
  }>;
  planId: string;
  buildExercise: (id: string, lesson: TLesson) => AcademyExercise;
  buildCheckpoint?: (id: string, lesson: TLesson) => AcademyCompletionCheckpoint | undefined;
  enforceCompletablePrerequisites?: boolean;
}): GeneratedAcademyPlanData {
  const trackIdsSeen = new Set<string>();
  const trackNamesSeen = new Set<string>();
  const allLessons = new Map<
    string,
    {
      id: string;
      order: number;
      prerequisiteKeys: string[];
      completable: boolean;
      exerciseKind: string;
    }
  >();
  const generatedIds = new Set<string>();
  let curriculumOrder = 0;
  let totalMinutes = 0;

  const trackSeeds = params.tracks.map((track, trackIndex) => {
    const normalizedTrackName = slugPart(track.name);
    if (trackNamesSeen.has(normalizedTrackName)) {
      throw new Error(`Generated track names collide after normalization: ${track.name}`);
    }
    trackNamesSeen.add(normalizedTrackName);
    const trackId = 'ai-' + normalizedTrackName + '-' + (trackIndex + 1);
    if (trackIdsSeen.has(trackId)) {
      throw new Error(`Generated track identifier collided: ${trackId}`);
    }
    trackIdsSeen.add(trackId);

    const lessons = track.lessons.map((lesson, lessonIndex) => {
      const id = (
        'ap-' +
        params.planId.slice(-8) +
        '-' +
        normalizedTrackName.slice(0, 12) +
        '-' +
        slugPart(lesson.key)
      ).slice(0, 80);
      if (allLessons.has(lesson.key)) {
        throw new Error('Generated lesson keys must be unique across all tracks.');
      }
      if (generatedIds.has(id)) {
        throw new Error('Generated lesson identifiers collide after normalization. Please regenerate the curriculum.');
      }

      const exercise = params.buildExercise(id, lesson);
      const checkpoint = params.buildCheckpoint ? params.buildCheckpoint(id, lesson) : undefined;
      const probeLesson = {
        id,
        slug: slugPart(lesson.key),
        order: lessonIndex + 1,
        title: lesson.title,
        stage: lesson.stage,
        difficulty: lesson.difficulty,
        estimatedMinutes: lesson.estimatedMinutes,
        prerequisites: [],
        objectives: lesson.objectives,
        explanation: lesson.explanation,
        codeExample: {
          language: lesson.codeLanguage,
          title: lesson.codeTitle,
          code: lesson.code,
          walkthrough: lesson.walkthrough,
        },
        concepts: [],
        videoSearchQuery: lesson.videoSearchQuery,
        exercise,
        checkpoint,
      } satisfies AcademyLesson;
      const completionCapability = resolveLessonCompletionCapability(probeLesson);
      const completable = lessonHasServerVerifiableCompletion(probeLesson);

      // Schema v3 guarantees every lesson (not only prerequisites) has a valid checkpoint.
      if (params.schemaVersion >= 3 && !checkpoint) {
        throw new Error(`Lesson "${lesson.key}" must include a server-verifiable completion checkpoint.`);
      }

      generatedIds.add(id);
      totalMinutes += lesson.estimatedMinutes;
      allLessons.set(lesson.key, {
        id,
        order: curriculumOrder++,
        prerequisiteKeys: lesson.prerequisiteKeys,
        completable,
        exerciseKind: exercise.kind,
      });
      return { id, lesson, lessonIndex, exercise, checkpoint, completionCapability };
    });
    return { track, trackId, lessons };
  });

  const totalLessons = allLessons.size;
  if (totalLessons < MIN_GENERATED_TOTAL_LESSONS || totalLessons > MAX_GENERATED_TOTAL_LESSONS) {
    throw new Error(
      `Generated plan must contain between ${MIN_GENERATED_TOTAL_LESSONS} and ${MAX_GENERATED_TOTAL_LESSONS} total lessons.`,
    );
  }
  if (totalMinutes > MAX_GENERATED_TOTAL_MINUTES) {
    throw new Error('Generated plan total estimated workload exceeds maximum bounds.');
  }

  // Validate all prerequisite references exist before cycle, order, and completability checks
  const adjacency = new Map<string, string[]>();
  for (const [key, meta] of allLessons.entries()) {
    for (const dep of meta.prerequisiteKeys) {
      if (!allLessons.has(dep)) {
        throw new Error('Generated plan references an unknown prerequisite: ' + dep);
      }
      if (dep === key) {
        throw new Error('A lesson cannot depend on itself: ' + key);
      }
    }
    adjacency.set(key, meta.prerequisiteKeys);
  }

  const cycle = detectPrerequisiteCycle(adjacency);
  if (cycle) {
    throw new Error('Generated prerequisite graph contains a cycle: ' + cycle.join(' -> '));
  }

  for (const [key, meta] of allLessons.entries()) {
    for (const dep of meta.prerequisiteKeys) {
      const depMeta = allLessons.get(dep)!;
      if (depMeta.order >= meta.order) {
        throw new Error('Every prerequisite must appear before the lesson that depends on it: ' + dep + ' -> ' + key);
      }
      if (params.enforceCompletablePrerequisites && !depMeta.completable) {
        throw new Error(
          `Prerequisite lesson "${dep}" (kind: ${depMeta.exerciseKind}) cannot block "${key}" because it lacks a server-verifiable completion checkpoint.`,
        );
      }
    }
  }

  const tracks: AcademyLanguageTrack[] = trackSeeds.map(({ track, trackId, lessons }) => ({
    id: trackId,
    name: track.name,
    paradigm: track.paradigm,
    difficulty: track.difficulty,
    summary: track.summary,
    ecosystem: track.ecosystem,
    executionSupport: 'guidance_only',
    executionNote:
      'This AI-authored lesson is evaluated by the Academy server. Client-side code output is advisory only until an isolated server-side execution sandbox is attached.',
    lessons: lessons.map(({ id, lesson, lessonIndex, exercise, checkpoint, completionCapability }) => ({
      id,
      slug: slugPart(lesson.key),
      order: lessonIndex + 1,
      title: lesson.title,
      stage: lesson.stage,
      difficulty: lesson.difficulty,
      estimatedMinutes: lesson.estimatedMinutes,
      prerequisites: lesson.prerequisiteKeys.map((key) => allLessons.get(key)!.id),
      objectives: lesson.objectives,
      explanation: lesson.explanation,
      codeExample: {
        language: lesson.codeLanguage,
        title: lesson.codeTitle,
        code: lesson.code,
        walkthrough: lesson.walkthrough,
      },
      concepts: [...new Set(lesson.concepts.map(slugPart))],
      videoSearchQuery: lesson.videoSearchQuery,
      exercise,
      ...(checkpoint ? { checkpoint } : {}),
      completionCapability,
    })),
  }));

  return {
    schemaVersion: params.schemaVersion,
    title: params.title,
    summary: params.summary,
    targetOutcome: params.targetOutcome,
    estimatedWeeks: params.estimatedWeeks,
    tracks,
  };
}

function detectSchemaVersion(raw: unknown): 1 | 2 | 3 {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return GENERATED_PLAN_SCHEMA_VERSION;
  }
  const obj = raw as { schemaVersion?: unknown; tracks?: unknown };
  if (typeof obj.schemaVersion === 'number') {
    if (obj.schemaVersion > GENERATED_PLAN_SCHEMA_VERSION || obj.schemaVersion < 1) {
      throw new Error(`Unsupported generated plan schemaVersion: ${obj.schemaVersion}.`);
    }
    if (!Number.isInteger(obj.schemaVersion)) {
      throw new Error(`Invalid generated plan schemaVersion: ${obj.schemaVersion}.`);
    }
    return obj.schemaVersion as 1 | 2 | 3;
  }
  // Legacy plans omitted schemaVersion and used flat lesson fields without `exercise`
  if (Array.isArray(obj.tracks) && obj.tracks.length > 0) {
    const firstTrack = obj.tracks[0] as { lessons?: unknown };
    if (Array.isArray(firstTrack?.lessons) && firstTrack.lessons.length > 0) {
      const firstLesson = firstTrack.lessons[0] as Record<string, unknown>;
      if (firstLesson && typeof firstLesson === 'object' && 'checkpoint' in firstLesson) {
        return 3;
      }
      if (firstLesson && typeof firstLesson === 'object' && 'exercise' in firstLesson) {
        return 2;
      }
      return 1;
    }
  }
  return 3;
}

export function mapGeneratedAcademyPlan(
  raw: unknown,
  planId: string,
  options: MapGeneratedPlanOptions = {},
): GeneratedAcademyPlanData {
  const serializedSize = (() => {
    try {
      return new TextEncoder().encode(JSON.stringify(raw)).byteLength;
    } catch {
      return MAX_GENERATED_PLAN_JSON_BYTES + 1;
    }
  })();
  if (serializedSize > MAX_GENERATED_PLAN_JSON_BYTES) {
    throw new Error('Generated plan exceeds maximum allowed size.');
  }

  const version = detectSchemaVersion(raw);
  if (options.requireLatestSchema && version !== GENERATED_PLAN_SCHEMA_VERSION) {
    throw new Error(
      `New generated plans must use schemaVersion ${GENERATED_PLAN_SCHEMA_VERSION} with server-verifiable checkpoints.`,
    );
  }
  const enforceCompletablePrerequisites = Boolean(options.enforceCompletablePrerequisites || version >= 3);

  if (version === 1) {
    const parsed = generatedAcademyPlanV1Schema.parse(raw);
    return finalizeCurriculumGraph({
      schemaVersion: 1,
      title: parsed.title,
      summary: parsed.summary,
      targetOutcome: parsed.targetOutcome,
      estimatedWeeks: parsed.estimatedWeeks,
      tracks: parsed.tracks,
      planId,
      buildExercise: (id, lesson) => buildLegacyV1Exercise(id, lesson),
      enforceCompletablePrerequisites,
    });
  }

  if (version === 2) {
    const normalizedV2 =
      raw && typeof raw === 'object' && !Array.isArray(raw) && !('schemaVersion' in raw)
        ? { ...(raw as Record<string, unknown>), schemaVersion: 2 }
        : raw;
    const parsed = generatedAcademyPlanV2Schema.parse(normalizedV2);
    return finalizeCurriculumGraph({
      schemaVersion: 2,
      title: parsed.title,
      summary: parsed.summary,
      targetOutcome: parsed.targetOutcome,
      estimatedWeeks: parsed.estimatedWeeks,
      tracks: parsed.tracks,
      planId,
      buildExercise: (id, lesson) =>
        validateAndBuildV2Exercise(id, lesson.title, lesson.key, lesson.difficulty, lesson.exercise),
      buildCheckpoint: (id, lesson) =>
        validateAndBuildCheckpoint(id, lesson.title, lesson.key, lesson.checkpoint),
      enforceCompletablePrerequisites,
    });
  }

  const normalizedV3 =
    raw && typeof raw === 'object' && !Array.isArray(raw) && !('schemaVersion' in raw)
      ? { ...(raw as Record<string, unknown>), schemaVersion: 3 }
      : raw;
  const parsed = generatedAcademyPlanV3Schema.parse(normalizedV3);
  return finalizeCurriculumGraph({
    schemaVersion: 3,
    title: parsed.title,
    summary: parsed.summary,
    targetOutcome: parsed.targetOutcome,
    estimatedWeeks: parsed.estimatedWeeks,
    tracks: parsed.tracks,
    planId,
    buildExercise: (id, lesson) =>
      validateAndBuildV2Exercise(id, lesson.title, lesson.key, lesson.difficulty, lesson.exercise),
    buildCheckpoint: (id, lesson) =>
      validateAndBuildCheckpoint(id, lesson.title, lesson.key, lesson.checkpoint),
    enforceCompletablePrerequisites: true,
  });
}

const SAFE_EXPECTED_HINT = 'Use the lesson explanation and your own reasoning; submit to receive feedback.';

/**
 * Browser-safe whitelisted projection for a single exercise.
 * Strictly strips all private keys, explanations, model answers, reference solutions,
 * expected design elements, and private test cases across every exercise kind.
 */
function projectPublicExercise(exercise: AcademyExercise): AcademyExercise {
  const base = {
    id: exercise.id,
    title: exercise.title,
    difficulty: exercise.difficulty,
    prompt: exercise.prompt,
    starterCode: exercise.starterCode,
    expectedOutputHint: SAFE_EXPECTED_HINT,
    hints: exercise.hints,
    evaluationCriteria: exercise.evaluationCriteria,
    rubric: exercise.rubric ?? exercise.evaluationCriteria,
  };

  switch (exercise.kind) {
    case 'mcq':
      return {
        ...base,
        kind: 'mcq',
        testCases: [],
        mcqOptions: exercise.mcqOptions ? [...exercise.mcqOptions] : [],
      };
    case 'coding': {
      const publicTests = exercise.testCases
        .filter((t) => t.visibility === 'public')
        .map((t) => ({
          name: t.name,
          expression: t.expression,
          expected: t.expected,
          visibility: 'public' as const,
        }));
      const privateCount = Math.max(
        exercise.privateTestCount ?? 0,
        exercise.testCases.filter((t) => t.visibility !== 'public').length,
      );
      return {
        ...base,
        kind: 'coding',
        language: exercise.language ?? '',
        expectedBehavior: exercise.expectedBehavior ?? '',
        testCases: publicTests,
        publicTestCount: publicTests.length,
        privateTestCount: privateCount,
        executionMode: exercise.executionMode ?? 'advisory_local_only',
      };
    }
    case 'conceptual':
      return {
        ...base,
        kind: 'conceptual',
        starterCode: '',
        testCases: [],
      };
    case 'architecture_design':
      return {
        ...base,
        kind: 'architecture_design',
        starterCode: '',
        requirements: exercise.requirements ? [...exercise.requirements] : [],
        constraints: exercise.constraints ? [...exercise.constraints] : [],
        testCases: [],
      };
    case 'mini_project':
      return {
        ...base,
        kind: 'mini_project',
        starterCode: '',
        deliverables: exercise.deliverables ? [...exercise.deliverables] : [],
        milestones: exercise.milestones ? [...exercise.milestones] : [],
        acceptanceCriteria: exercise.acceptanceCriteria ? [...exercise.acceptanceCriteria] : [],
        testCases: [],
      };
    default:
      // Legacy non-MCQ kinds never project mcqOptions or mcqAnswerIndex
      return {
        ...base,
        kind: exercise.kind,
        testCases: exercise.testCases
          .filter((t) => t.visibility !== 'private')
          .map((t) => ({ name: t.name, expression: t.expression, expected: t.expected })),
      };
  }
}

function projectPublicCheckpoint(
  checkpoint: AcademyCompletionCheckpoint | undefined,
): AcademyCompletionCheckpoint | undefined {
  if (!checkpoint) return undefined;
  return {
    id: checkpoint.id,
    title: checkpoint.title,
    instructions: checkpoint.instructions,
    passingThresholdPct: checkpoint.passingThresholdPct,
    maxAttemptsPerWindow: checkpoint.maxAttemptsPerWindow,
    retryCooldownMinutes: checkpoint.retryCooldownMinutes,
    questions: checkpoint.questions.map((q) => ({
      id: q.id,
      prompt: q.prompt,
      options: [...q.options],
    })),
  };
}

/** Browser-safe projection: strictly omits private answer keys, checkpoint answers, and grading rationale. */
export function projectPublicAcademyTracks(tracks: AcademyLanguageTrack[]): AcademyLanguageTrack[] {
  return tracks.map((track) => ({
    ...track,
    lessons: track.lessons.map((lesson) => {
      const publicCheckpoint = projectPublicCheckpoint(lesson.checkpoint);
      return {
        ...lesson,
        exercise: projectPublicExercise(lesson.exercise),
        ...(publicCheckpoint ? { checkpoint: publicCheckpoint } : {}),
        completionCapability: resolveLessonCompletionCapability(lesson),
      };
    }),
  }));
}

/**
 * Strip private answer keys, model answers, reference solutions, expected design elements,
 * private test cases, and internal grading explanations before passing lesson metadata
 * into AI Mentor, Forum, or Assessment Review prompt contexts.
 */
export function sanitizeLessonForPromptContext(track: AcademyLanguageTrack, lesson: AcademyLesson): string {
  const ex = lesson.exercise;
  const lines = [
    `${track.name} — ${lesson.title}`,
    `Stage: ${lesson.stage} · Difficulty: ${lesson.difficulty}`,
    `Objectives: ${lesson.objectives.join('; ')}`,
    `Explanation: ${lesson.explanation}`,
    `Exercise type: ${ex.kind}`,
    `Exercise prompt (do not reveal any answer key, model answer, or reference solution): ${ex.prompt}`,
  ];
  if (ex.kind === 'coding' && ex.language) {
    lines.push(`Language: ${ex.language}`);
  }
  if (ex.kind === 'coding' && ex.expectedBehavior) {
    lines.push(`Expected behavior: ${ex.expectedBehavior}`);
  }
  if (ex.kind === 'architecture_design') {
    if (ex.requirements?.length) lines.push(`Requirements: ${ex.requirements.join('; ')}`);
    if (ex.constraints?.length) lines.push(`Constraints: ${ex.constraints.join('; ')}`);
  }
  if (ex.kind === 'mini_project') {
    if (ex.deliverables?.length) lines.push(`Deliverables: ${ex.deliverables.join('; ')}`);
    if (ex.milestones?.length) lines.push(`Milestones: ${ex.milestones.join('; ')}`);
    if (ex.acceptanceCriteria?.length) lines.push(`Acceptance criteria: ${ex.acceptanceCriteria.join('; ')}`);
  }
  const rubric = ex.rubric ?? ex.evaluationCriteria;
  if (rubric?.length) {
    lines.push(`Evaluation rubric: ${rubric.join('; ')}`);
  }
  return lines.join('\n');
}

/**
 * Safe summary for user data exports (never exports raw plan_json containing answer keys).
 */
export function buildPublicExportPlanSummary(row: {
  id: string;
  version: number;
  status: string;
  title: string;
  summary: string;
  target_outcome: string;
  estimated_weeks: number;
  provider: string;
  model?: string | null;
  created_at: string;
  updated_at: string;
  plan_json?: string;
}) {
  let publicTracks: AcademyLanguageTrack[] = [];
  let schemaVersion: number | undefined;
  if (typeof row.plan_json === 'string' && row.plan_json.length > 0) {
    try {
      const mapped = mapGeneratedAcademyPlan(JSON.parse(row.plan_json), row.id);
      schemaVersion = mapped.schemaVersion;
      publicTracks = projectPublicAcademyTracks(mapped.tracks);
    } catch {
      publicTracks = [];
    }
  }
  return {
    id: row.id,
    version: Number(row.version),
    ...(schemaVersion !== undefined ? { schemaVersion } : {}),
    status: row.status,
    title: row.title,
    summary: row.summary,
    targetOutcome: row.target_outcome,
    estimatedWeeks: Number(row.estimated_weeks),
    provider: row.provider,
    model: row.model ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    tracks: publicTracks,
  };
}

/**
 * Shared curriculum-authoring prompt requesting Schema v3 discriminated exercises
 * plus a separate server-verifiable multi-question completion checkpoint on every lesson.
 * Used identically by Express preview and Cloudflare Worker production runtimes.
 */
export function buildCurriculumAuthoringPrompt(params: {
  profileJson: string;
  goalContextJson?: string;
  focus: string;
  targetWeeks: number;
}): string {
  return [
    'Generate a complete, personalized learning curriculum. You are the curriculum author, not merely a tutor.',
    'Design the sequence from the learner profile and prior assessment evidence; do not simply expand a fixed catalogue.',
    'Return ONLY one valid JSON object. No Markdown fences, commentary, or trailing commas.',
    'Top-level shape: {schemaVersion:3, title, summary, targetOutcome, estimatedWeeks, tracks:[{name, paradigm, difficulty, summary, ecosystem, lessons:[{key,title,stage,difficulty,estimatedMinutes,prerequisiteKeys,objectives,explanation,codeLanguage,codeTitle,code,walkthrough,concepts,videoSearchQuery,exercise,checkpoint}]}]}.',
    'Every lesson MUST include a discriminated `exercise` object with a `kind` field using ONLY one of these 5 exact shapes (never include MCQ options on non-MCQ exercises):',
    '1. {"kind":"mcq","question":"...","options":["A","B","C","D"],"answerIndex":0,"explanation":"...","hints":["..."],"rubric":["..."]}',
    '2. {"kind":"coding","prompt":"...","language":"...","starterCode":"...","tests":[{"name":"...","expression":"...","expected":"...","visibility":"public|private"}],"expectedBehavior":"...","solution":"...","hints":["..."],"rubric":["..."]}',
    '3. {"kind":"conceptual","question":"...","expectedReasoning":"...","modelAnswer":"...","rubric":["..."],"hints":["..."]}',
    '4. {"kind":"architecture_design","prompt":"...","requirements":["..."],"constraints":["..."],"expectedDesignElements":["..."],"solutionReference":"...","rubric":["..."],"hints":["..."]}',
    '5. {"kind":"mini_project","prompt":"...","deliverables":["..."],"milestones":["..."],"acceptanceCriteria":["..."],"referenceSolution":"...","rubric":["..."],"hints":["..."]}',
    'Every lesson MUST ALSO include a separate server-verifiable `checkpoint` object with 2 to 5 distinct conceptual/applied mastery questions (never rely on a single guessable question):',
    '{"title":"...","instructions":"...","passingThresholdPct":75,"maxAttemptsPerWindow":3,"retryCooldownMinutes":10,"questions":[{"id":"q1","prompt":"...","options":["A","B","C","D"],"answerIndex":0,"explanation":"..."},{"id":"q2","prompt":"...","options":["A","B","C","D"],"answerIndex":1,"explanation":"..."}]}',
    'No lesson may appear in prerequisiteKeys unless it has a valid server-verifiable checkpoint. Keep coding, conceptual, architecture_design, and mini_project exercises rich and authentic — their advisory review stays separate from checkpoint verification.',
    'Create 1–2 tracks, each with 4–8 lessons (total 4–16). Match each lesson stage with an appropriate exercise kind (include a thoughtful mix such as mcq for fundamentals/checks, coding for practice, conceptual for understanding, architecture_design for system decisions, and mini_project for applied outcomes).',
    'Ensure MCQ and checkpoint options are distinct, answerIndex agrees with explanation, MCQ hints do NOT disclose the correct option text or letter, and non-MCQ hints do NOT paste the full solution/modelAnswer/referenceSolution.',
    'Lesson keys must be unique slug strings. prerequisiteKeys must form an acyclic DAG referencing only earlier lesson keys. Use stages: foundation, understanding, guided_practice, independent_practice, assessment, applied_project, mastery.',
    'Teach with depth: concrete explanations, examples, walkthroughs, increasing difficulty, retrieval practice, and a coherent applied outcome. Do not claim code was executed or invent citations, URLs, or video IDs.',
    'Learner profile: ' + params.profileJson,
    ...(params.goalContextJson ? ['Selected goal context: ' + params.goalContextJson] : []),
    'Additional focus: ' + params.focus,
    'Target duration: ' + params.targetWeeks + ' weeks. Fit the workload to the daily time budget and experience level.',
  ].join('\n\n');
}

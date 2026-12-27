import { z } from 'zod';
import type { AcademyLanguageTrack, AcademyLesson, AssignmentKind } from './academy.ts';

z.config({ jitless: true });

export const GENERATED_PLAN_SCHEMA_VERSION = 1 as const;
export const MAX_GENERATED_PLAN_JSON_BYTES = 180_000;
export const MAX_GENERATED_TOTAL_LESSONS = 16;
export const MIN_GENERATED_TOTAL_LESSONS = 4;
export const MAX_GENERATED_TOTAL_MINUTES = 24 * 60 * 6; // 144 hours max across a single plan version

const lessonExerciseKindSchema = z.enum(['mcq', 'coding', 'conceptual', 'architecture_design', 'mini_project']);

const generatedLessonSchema = z.object({
  key: z.string().trim().min(2).max(48).regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]*$/, 'Lesson key must be a slug of letters, numbers, dashes, or underscores.'),
  title: z.string().trim().min(4).max(120),
  stage: z.enum(['foundation', 'understanding', 'guided_practice', 'independent_practice', 'assessment', 'applied_project', 'mastery']),
  difficulty: z.enum(['beginner', 'intermediate', 'advanced']),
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
  exerciseKind: lessonExerciseKindSchema.optional(),
  question: z.string().trim().min(10).max(1200),
  options: z.array(z.string().trim().min(1).max(400)).length(4).refine(
    (options) => new Set(options.map((option) => option.toLowerCase().replace(/\s+/g, ' ').trim())).size === options.length,
    'Assessment options must be distinct.',
  ),
  answerIndex: z.number().int().min(0).max(3),
  answerExplanation: z.string().trim().min(20).max(1200),
  hints: z.array(z.string().trim().min(5).max(400)).min(1).max(4),
  evaluationCriteria: z.array(z.string().trim().min(4).max(240)).min(1).max(6),
  expectedOutputHint: z.string().trim().max(500).default(''),
  starterCode: z.string().max(6000).default(''),
});

export const generatedAcademyPlanSchema = z.object({
  schemaVersion: z.number().int().min(1).max(GENERATED_PLAN_SCHEMA_VERSION).default(GENERATED_PLAN_SCHEMA_VERSION),
  title: z.string().trim().min(4).max(140),
  summary: z.string().trim().min(20).max(900),
  targetOutcome: z.string().trim().min(10).max(500),
  estimatedWeeks: z.number().int().min(1).max(104),
  tracks: z.array(z.object({
    name: z.string().trim().min(2).max(80),
    paradigm: z.string().trim().min(2).max(100),
    difficulty: z.enum(['beginner', 'intermediate', 'advanced']),
    summary: z.string().trim().min(10).max(500),
    ecosystem: z.string().trim().min(2).max(100),
    lessons: z.array(generatedLessonSchema).min(4).max(8),
  })).min(1).max(2),
});

export type GeneratedAcademyPlanInput = z.infer<typeof generatedAcademyPlanSchema>;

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

export function mapGeneratedAcademyPlan(raw: unknown, planId: string): GeneratedAcademyPlanData {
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

  if (raw && typeof raw === 'object' && 'schemaVersion' in raw) {
    const version = (raw as { schemaVersion?: unknown }).schemaVersion;
    if (typeof version === 'number' && version > GENERATED_PLAN_SCHEMA_VERSION) {
      throw new Error(`Unsupported generated plan schemaVersion: ${version}.`);
    }
  }

  const parsed = generatedAcademyPlanSchema.parse(raw);

  const trackIdsSeen = new Set<string>();
  const trackNamesSeen = new Set<string>();
  const allLessons = new Map<string, { id: string; order: number; prerequisiteKeys: string[] }>();
  const generatedIds = new Set<string>();
  let curriculumOrder = 0;
  let totalMinutes = 0;

  const trackSeeds = parsed.tracks.map((track, trackIndex) => {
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
      const id = ('ap-' + planId.slice(-8) + '-' + normalizedTrackName.slice(0, 12) + '-' + slugPart(lesson.key)).slice(0, 80);
      if (allLessons.has(lesson.key)) throw new Error('Generated lesson keys must be unique across all tracks.');
      if (generatedIds.has(id)) throw new Error('Generated lesson identifiers collide after normalization. Please regenerate the curriculum.');

      if (lesson.answerIndex < 0 || lesson.answerIndex >= lesson.options.length) {
        throw new Error(`Generated answerIndex is out of range for lesson "${lesson.key}".`);
      }

      const normExplanation = normalizeForLeakCheck(lesson.answerExplanation);
      if (normExplanation.length < 15) {
        throw new Error(`Answer explanation is too short for lesson "${lesson.key}".`);
      }

      for (const hint of lesson.hints) {
        if (hintDisclosesAnswer(hint, lesson.options, lesson.answerIndex)) {
          throw new Error(`Generated hint for lesson "${lesson.key}" discloses the answer.`);
        }
      }

      generatedIds.add(id);
      totalMinutes += lesson.estimatedMinutes;
      allLessons.set(lesson.key, { id, order: curriculumOrder++, prerequisiteKeys: lesson.prerequisiteKeys });
      return { id, lesson, lessonIndex };
    });
    return { track, trackId, lessons };
  });

  const totalLessons = allLessons.size;
  if (totalLessons < MIN_GENERATED_TOTAL_LESSONS || totalLessons > MAX_GENERATED_TOTAL_LESSONS) {
    throw new Error(`Generated plan must contain between ${MIN_GENERATED_TOTAL_LESSONS} and ${MAX_GENERATED_TOTAL_LESSONS} total lessons.`);
  }
  if (totalMinutes > MAX_GENERATED_TOTAL_MINUTES) {
    throw new Error('Generated plan total estimated workload exceeds maximum bounds.');
  }

  // Validate all prerequisite references exist before cycle & order checks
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

  // Verify topological order (prerequisites appear strictly earlier in curriculum sequence)
  for (const [key, meta] of allLessons.entries()) {
    for (const dep of meta.prerequisiteKeys) {
      const depMeta = allLessons.get(dep)!;
      if (depMeta.order >= meta.order) {
        throw new Error('Every prerequisite must appear before the lesson that depends on it: ' + dep + ' -> ' + key);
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
    executionNote: 'This AI-authored lesson is evaluated by the Academy server. Client-side code output is advisory only until a server-side execution sandbox is attached.',
    lessons: lessons.map(({ id, lesson, lessonIndex }) => {
      const prerequisites = lesson.prerequisiteKeys.map((key) => allLessons.get(key)!.id);
      const kind: AssignmentKind = lesson.exerciseKind ?? 'mcq';
      return {
        id,
        slug: slugPart(lesson.key),
        order: lessonIndex + 1,
        title: lesson.title,
        stage: lesson.stage,
        difficulty: lesson.difficulty,
        estimatedMinutes: lesson.estimatedMinutes,
        prerequisites,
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
        exercise: {
          id: id + '-assessment',
          title: lesson.title + ' knowledge check',
          kind,
          difficulty: lesson.difficulty,
          prompt: lesson.question,
          starterCode: lesson.starterCode,
          // Stored strictly server-side; stripped by projectPublicAcademyTracks()
          expectedOutputHint: lesson.answerExplanation,
          hints: lesson.hints,
          evaluationCriteria: lesson.evaluationCriteria,
          testCases: [],
          mcqOptions: lesson.options,
          mcqAnswerIndex: lesson.answerIndex,
        },
      };
    }),
  }));

  return {
    schemaVersion: parsed.schemaVersion,
    title: parsed.title,
    summary: parsed.summary,
    targetOutcome: parsed.targetOutcome,
    estimatedWeeks: parsed.estimatedWeeks,
    tracks,
  };
}

/** Browser-safe projection: strictly omits private answer keys and grading rationale. */
export function projectPublicAcademyTracks(tracks: AcademyLanguageTrack[]): AcademyLanguageTrack[] {
  return tracks.map((track) => ({
    ...track,
    lessons: track.lessons.map((lesson) => {
      const { mcqAnswerIndex: _privateKey, expectedOutputHint: _privateHint, ...publicExercise } = lesson.exercise;
      void _privateKey;
      void _privateHint;
      return {
        ...lesson,
        exercise: {
          ...publicExercise,
          expectedOutputHint: 'Use the lesson explanation and your own reasoning; submit to receive feedback.',
        },
      };
    }),
  }));
}

/**
 * Strip private answer keys, options index, and internal grading explanations before
 * passing lesson metadata into AI Mentor or Forum prompt contexts.
 */
export function sanitizeLessonForPromptContext(track: AcademyLanguageTrack, lesson: AcademyLesson): string {
  return [
    `${track.name} — ${lesson.title}`,
    `Stage: ${lesson.stage} · Difficulty: ${lesson.difficulty}`,
    `Objectives: ${lesson.objectives.join('; ')}`,
    `Explanation: ${lesson.explanation}`,
    `Exercise prompt (do not reveal any answer key or solution): ${lesson.exercise.prompt}`,
  ].join('\n');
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
  if (typeof row.plan_json === 'string' && row.plan_json.length > 0) {
    try {
      const mapped = mapGeneratedAcademyPlan(JSON.parse(row.plan_json), row.id);
      publicTracks = projectPublicAcademyTracks(mapped.tracks);
    } catch {
      publicTracks = [];
    }
  }
  return {
    id: row.id,
    version: Number(row.version),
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

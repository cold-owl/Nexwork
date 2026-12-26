import { z } from 'zod';
import type { AcademyLanguageTrack } from './academy.ts';

export const generatedAcademyPlanSchema = z.object({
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
    lessons: z.array(z.object({
      key: z.string().trim().min(2).max(48),
      title: z.string().trim().min(4).max(120),
      stage: z.enum(['foundation', 'understanding', 'guided_practice', 'independent_practice', 'assessment', 'applied_project', 'mastery']),
      difficulty: z.enum(['beginner', 'intermediate', 'advanced']),
      estimatedMinutes: z.number().int().min(5).max(240),
      prerequisiteKeys: z.array(z.string().trim().min(2).max(48)).max(12).default([]).refine((keys) => new Set(keys).size === keys.length, 'Prerequisite keys must be unique.'),
      objectives: z.array(z.string().trim().min(4).max(180)).min(2).max(6),
      explanation: z.string().trim().min(80).max(5000),
      codeLanguage: z.string().trim().min(2).max(40),
      codeTitle: z.string().trim().min(3).max(120),
      code: z.string().max(6000),
      walkthrough: z.array(z.string().trim().min(4).max(260)).min(2).max(8),
      concepts: z.array(z.string().trim().min(2).max(64)).min(1).max(10),
      videoSearchQuery: z.string().trim().min(3).max(140),
      question: z.string().trim().min(10).max(1200),
      options: z.array(z.string().trim().min(1).max(400)).length(4).refine(
        (options) => new Set(options.map((option) => option.toLowerCase().trim())).size === options.length,
        'Assessment options must be distinct.',
      ),
      answerIndex: z.number().int().min(0).max(3),
      answerExplanation: z.string().trim().min(20).max(1200),
      hints: z.array(z.string().trim().min(5).max(400)).min(1).max(4),
      evaluationCriteria: z.array(z.string().trim().min(4).max(240)).min(1).max(6),
      expectedOutputHint: z.string().trim().max(500).default(''),
      starterCode: z.string().max(6000).default(''),
    })).min(4).max(8),
  })).min(1).max(2),
});

export type GeneratedAcademyPlanInput = z.infer<typeof generatedAcademyPlanSchema>;

export interface GeneratedAcademyPlanData {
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

export function mapGeneratedAcademyPlan(raw: unknown, planId: string): GeneratedAcademyPlanData {
  const parsed = generatedAcademyPlanSchema.parse(raw);
  const allLessons = new Map<string, { id: string; order: number }>();
  const generatedIds = new Set<string>();
  let curriculumOrder = 0;

  const trackSeeds = parsed.tracks.map((track, trackIndex) => {
    const trackId = 'ai-' + slugPart(track.name) + '-' + (trackIndex + 1);
    const lessons = track.lessons.map((lesson, lessonIndex) => {
      const id = ('ap-' + planId.slice(-8) + '-' + slugPart(track.name).slice(0, 12) + '-' + slugPart(lesson.key)).slice(0, 80);
      if (allLessons.has(lesson.key)) throw new Error('Generated lesson keys must be unique across all tracks.');
      if (generatedIds.has(id)) throw new Error('Generated lesson identifiers collide after normalization. Please regenerate the curriculum.');
      generatedIds.add(id);
      allLessons.set(lesson.key, { id, order: curriculumOrder++ });
      return { id, lesson, lessonIndex };
    });
    return { track, trackId, lessons };
  });

  const tracks: AcademyLanguageTrack[] = trackSeeds.map(({ track, trackId, lessons }) => ({
    id: trackId,
    name: track.name,
    paradigm: track.paradigm,
    difficulty: track.difficulty,
    summary: track.summary,
    ecosystem: track.ecosystem,
    executionSupport: 'guidance_only',
    executionNote: 'This AI-authored lesson is evaluated by the Academy teacher. Browser-only test output is not trusted as grading evidence.',
    lessons: lessons.map(({ id, lesson, lessonIndex }) => {
      const thisLessonOrder = allLessons.get(lesson.key)?.order ?? -1;
      const prerequisites = lesson.prerequisiteKeys.map((key) => {
        const found = allLessons.get(key);
        if (!found) throw new Error('Generated plan references an unknown prerequisite: ' + key);
        if (found.order >= thisLessonOrder) {
          throw new Error('Every prerequisite must appear before the lesson that depends on it: ' + key + ' -> ' + lesson.key);
        }
        return found.id;
      });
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
          kind: 'mcq',
          difficulty: lesson.difficulty,
          prompt: lesson.question,
          starterCode: lesson.starterCode,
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
    title: parsed.title,
    summary: parsed.summary,
    targetOutcome: parsed.targetOutcome,
    estimatedWeeks: parsed.estimatedWeeks,
    tracks,
  };
}

/** Browser-safe projection: keep the private key and rationale on the server. */
export function projectPublicAcademyTracks(tracks: AcademyLanguageTrack[]): AcademyLanguageTrack[] {
  return tracks.map((track) => ({
    ...track,
    lessons: track.lessons.map((lesson) => ({
      ...lesson,
      exercise: {
        ...lesson.exercise,
        mcqAnswerIndex: undefined,
        expectedOutputHint: 'Use the lesson explanation and your own reasoning; submit to receive feedback.',
      },
    })),
  }));
}

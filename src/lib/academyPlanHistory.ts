import {
  lessonHasServerVerifiableCompletion,
  type AcademyGeneratedPlan,
  type AcademyLanguageTrack,
  type ExplanationStyle,
  type LearnerProfile,
  type LessonProgressRecord,
} from './academy.ts';

export interface AcademyPlanProfileSnapshot {
  experienceLevel: LearnerProfile['experienceLevel'];
  knownLanguages: string[];
  targetLanguages: string[];
  goalId: string;
  customGoal: string;
  pace: LearnerProfile['pace'];
  dailyMinutes: number;
  explanationStyle: ExplanationStyle;
  capturedAt: string;
}

export interface AcademyPlanProgressSummary {
  totalLessons: number;
  lessonsWithProgressCount: number;
  completedLessonsCount: number;
  inProgressLessonsCount: number;
  legacyUncompletableCount: number;
}

export interface AcademyPlanHistoryItem {
  id: string;
  version: number;
  schemaVersion: number;
  status: 'active' | 'archived';
  title: string;
  summary: string;
  targetOutcome: string;
  estimatedWeeks: number;
  provider: string;
  model: string | null;
  createdAt: string;
  updatedAt: string;
  tracksCount: number;
  lessonsCount: number;
  legacyUncompletableCount: number;
  completedLessonsCount: number;
  lessonsWithProgressCount: number;
  profileSnapshot: AcademyPlanProfileSnapshot | null;
  parseError?: string | null;
}

export interface AcademyLessonProgressSnapshot {
  status: LessonProgressRecord['status'];
  timeSpentSeconds: number;
  completedAt: string | null;
  lastScore: number | null;
  attempts: number;
}

export interface AcademyPublicPlanWithModel extends AcademyGeneratedPlan {
  model: string | null;
}

export interface AcademyInspectedPlan {
  plan: AcademyPublicPlanWithModel;
  status: 'active' | 'archived';
  profileSnapshot: AcademyPlanProfileSnapshot | null;
  progressSummary: AcademyPlanProgressSummary;
  lessonProgress: Record<string, AcademyLessonProgressSnapshot>;
}

export interface AcademyPlanRestoreResponse {
  restored: boolean;
  alreadyActive: boolean;
  status: 'active';
  plan: AcademyPublicPlanWithModel;
  profileSnapshot: AcademyPlanProfileSnapshot | null;
  restoredLessonProgress: AcademyPlanProgressSummary;
  message: string;
}

const EXPERIENCE_LEVELS = new Set<LearnerProfile['experienceLevel']>(['beginner', 'intermediate', 'advanced']);
const PACES = new Set<LearnerProfile['pace']>(['relaxed', 'steady', 'intensive']);
const EXPLANATION_STYLES = new Set<ExplanationStyle>([
  'step_by_step',
  'visual_analogies',
  'concise_technical',
  'code_first',
]);

function sanitizeStringList(value: unknown, maxItems = 20, maxLen = 32): string[] {
  if (!Array.isArray(value)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of value) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim().slice(0, maxLen);
    if (!trimmed) continue;
    const key = trimmed.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(trimmed);
    if (out.length >= maxItems) break;
  }
  return out;
}

/**
 * Strictly whitelist learner preference fields stored with a generated plan version.
 * Never persists account IDs, emails, prompts, API keys, or internal runtime metadata.
 */
export function buildPlanProfileSnapshot(
  profile: Pick<
    LearnerProfile,
    | 'experienceLevel'
    | 'knownLanguages'
    | 'targetLanguages'
    | 'goalId'
    | 'customGoal'
    | 'pace'
    | 'dailyMinutes'
    | 'explanationStyle'
  >,
  capturedAt: string,
): AcademyPlanProfileSnapshot {
  const experienceLevel = EXPERIENCE_LEVELS.has(profile.experienceLevel)
    ? profile.experienceLevel
    : 'beginner';
  const pace = PACES.has(profile.pace) ? profile.pace : 'steady';
  const explanationStyle = EXPLANATION_STYLES.has(profile.explanationStyle)
    ? profile.explanationStyle
    : 'step_by_step';
  const rawMinutes = Number(profile.dailyMinutes);
  const dailyMinutes = Number.isFinite(rawMinutes)
    ? Math.max(10, Math.min(480, Math.round(rawMinutes)))
    : 45;

  return {
    experienceLevel,
    knownLanguages: sanitizeStringList(profile.knownLanguages),
    targetLanguages: sanitizeStringList(profile.targetLanguages),
    goalId: typeof profile.goalId === 'string' && profile.goalId.trim()
      ? profile.goalId.trim().slice(0, 64)
      : 'python-zero',
    customGoal: typeof profile.customGoal === 'string'
      ? profile.customGoal.trim().slice(0, 240)
      : '',
    pace,
    dailyMinutes,
    explanationStyle,
    capturedAt,
  };
}

/**
 * Parse a persisted profile snapshot JSON column strictly.
 * Returns null for historical rows without a snapshot or malformed payloads (never fabricates data).
 */
export function parsePlanProfileSnapshot(raw: unknown): AcademyPlanProfileSnapshot | null {
  if (raw === null || raw === undefined) return null;
  let candidate: unknown = raw;
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    try {
      candidate = JSON.parse(trimmed);
    } catch {
      return null;
    }
  }
  if (!candidate || typeof candidate !== 'object' || Array.isArray(candidate)) {
    return null;
  }
  const obj = candidate as Record<string, unknown>;
  if (
    typeof obj.experienceLevel !== 'string' ||
    !EXPERIENCE_LEVELS.has(obj.experienceLevel as LearnerProfile['experienceLevel'])
  ) {
    return null;
  }
  if (typeof obj.pace !== 'string' || !PACES.has(obj.pace as LearnerProfile['pace'])) {
    return null;
  }
  if (
    typeof obj.explanationStyle !== 'string' ||
    !EXPLANATION_STYLES.has(obj.explanationStyle as ExplanationStyle)
  ) {
    return null;
  }
  const rawMinutes = Number(obj.dailyMinutes);
  if (!Number.isFinite(rawMinutes) || rawMinutes < 1 || rawMinutes > 1440) {
    return null;
  }
  const goalId = typeof obj.goalId === 'string' ? obj.goalId.trim().slice(0, 64) : '';
  if (!goalId) return null;

  return {
    experienceLevel: obj.experienceLevel as LearnerProfile['experienceLevel'],
    knownLanguages: sanitizeStringList(obj.knownLanguages),
    targetLanguages: sanitizeStringList(obj.targetLanguages),
    goalId,
    customGoal: typeof obj.customGoal === 'string' ? obj.customGoal.trim().slice(0, 240) : '',
    pace: obj.pace as LearnerProfile['pace'],
    dailyMinutes: Math.round(rawMinutes),
    explanationStyle: obj.explanationStyle as ExplanationStyle,
    capturedAt: typeof obj.capturedAt === 'string' ? obj.capturedAt : '',
  };
}

/**
 * Summarize saved learner progress strictly against exact lesson IDs in the given plan tracks.
 * NEVER matches or merges progress by lesson title, slug, or position.
 */
export function summarizePlanLessonProgress(
  tracks: readonly AcademyLanguageTrack[],
  progressByLessonId: Readonly<Record<string, Pick<LessonProgressRecord, 'status' | 'timeSpentSeconds' | 'attempts'>>>,
): AcademyPlanProgressSummary {
  let totalLessons = 0;
  let lessonsWithProgressCount = 0;
  let completedLessonsCount = 0;
  let inProgressLessonsCount = 0;
  let legacyUncompletableCount = 0;

  for (const track of tracks) {
    for (const lesson of track.lessons) {
      totalLessons += 1;
      if (!lessonHasServerVerifiableCompletion(lesson)) {
        legacyUncompletableCount += 1;
      }
      const record = Object.prototype.hasOwnProperty.call(progressByLessonId, lesson.id)
        ? progressByLessonId[lesson.id]
        : undefined;
      if (!record) continue;
      if (record.status === 'completed') {
        completedLessonsCount += 1;
        lessonsWithProgressCount += 1;
      } else if (
        record.status === 'in_progress' ||
        Number(record.timeSpentSeconds ?? 0) > 0 ||
        Number(record.attempts ?? 0) > 0
      ) {
        if (record.status === 'in_progress') {
          inProgressLessonsCount += 1;
        }
        lessonsWithProgressCount += 1;
      }
    }
  }

  return {
    totalLessons,
    lessonsWithProgressCount,
    completedLessonsCount,
    inProgressLessonsCount,
    legacyUncompletableCount,
  };
}

/**
 * Build a safe per-lesson progress map strictly scoped to exact lesson IDs in the inspected plan.
 */
export function buildLessonProgressSnapshotForPlan(
  tracks: readonly AcademyLanguageTrack[],
  progressByLessonId: Readonly<Record<string, LessonProgressRecord>>,
): Record<string, AcademyLessonProgressSnapshot> {
  const out: Record<string, AcademyLessonProgressSnapshot> = {};
  for (const track of tracks) {
    for (const lesson of track.lessons) {
      const record = Object.prototype.hasOwnProperty.call(progressByLessonId, lesson.id)
        ? progressByLessonId[lesson.id]
        : undefined;
      if (!record) continue;
      out[lesson.id] = {
        status: record.status,
        timeSpentSeconds: Number(record.timeSpentSeconds ?? 0),
        completedAt: record.completedAt ?? null,
        lastScore: record.lastScore ?? null,
        attempts: Number(record.attempts ?? 0),
      };
    }
  }
  return out;
}

export function buildRestoreExplanationMessage(
  version: number,
  summary: AcademyPlanProgressSummary,
  alreadyActive: boolean,
): string {
  if (alreadyActive) {
    return `Curriculum v${version} is already your active plan. No changes were made.`;
  }
  if (summary.lessonsWithProgressCount > 0) {
    return (
      `Restored curriculum v${version} without regenerating it with AI. ` +
      `${summary.lessonsWithProgressCount} of ${summary.totalLessons} lesson` +
      `${summary.totalLessons === 1 ? '' : 's'} in v${version} already ` +
      `${summary.lessonsWithProgressCount === 1 ? 'has' : 'have'} saved progress ` +
      `(${summary.completedLessonsCount} completed) from earlier study. ` +
      'Progress from other versions remains stored under its own lesson IDs and is never merged by title.'
    );
  }
  return (
    `Restored curriculum v${version} without regenerating it with AI. ` +
    'This version has no saved lesson progress yet. Progress from your other plan versions remains preserved separately under their own lesson IDs and is never merged by title.'
  );
}

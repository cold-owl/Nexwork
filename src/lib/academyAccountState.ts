import type {
  AcademyGeneratedPlan,
  AcademyLanguageTrack,
  ExperienceLevel,
  ExplanationStyle,
  LearnerProfile,
  StudyPace,
} from './academy.ts';

export type AcademyApiErrorKind =
  | 'unauthorized'
  | 'forbidden'
  | 'security_config'
  | 'conflict'
  | 'rate_limited'
  | 'provider_error'
  | 'validation_error'
  | 'network_error'
  | 'unavailable';

export interface ClassifiedAcademyApiError {
  kind: AcademyApiErrorKind;
  viewState: 'unauthorized' | 'validation_error' | 'provider_error' | 'unavailable';
  message: string;
  status?: number;
  code?: string;
  layer?: string;
  diagnosticCode?: string;
  requestId?: string;
}

const SECURITY_CONFIG_RE = /\b(csrf|cors|cross[- ]origin|origin|same[- ]origin|protection header|proxy_ip_verification_unavailable)\b/i;

function readErrorFields(error: unknown): {
  status?: number;
  code?: string;
  layer?: string;
  remediation?: string;
  diagnosticCode?: string;
  requestId?: string;
  message: string;
  name?: string;
} {
  if (error && typeof error === 'object') {
    const e = error as {
      status?: unknown;
      code?: unknown;
      layer?: unknown;
      remediation?: unknown;
      diagnosticCode?: unknown;
      requestId?: unknown;
      message?: unknown;
      name?: unknown;
    };
    const str = (v: unknown): string | undefined =>
      typeof v === 'string' && v.trim() ? v.trim() : undefined;
    return {
      status: typeof e.status === 'number' ? e.status : undefined,
      code: str(e.code),
      layer: str(e.layer),
      remediation: str(e.remediation),
      diagnosticCode: str(e.diagnosticCode),
      requestId: str(e.requestId),
      message: str(e.message) ?? '',
      name: typeof e.name === 'string' ? e.name : undefined,
    };
  }
  return { message: '' };
}

function appendRequestId(message: string, requestId?: string): string {
  if (!requestId || message.includes(requestId)) return message;
  return `${message} (Request ID: ${requestId})`;
}

function formatLayerLabel(layer?: string): string | null {
  switch (layer) {
    case 'pages_proxy':
      return 'Pages proxy';
    case 'worker_proxy_verification':
      return 'Worker proxy verification';
    case 'worker_csrf':
      return 'Worker CSRF/origin check';
    case 'worker_auth':
      return 'Worker authentication';
    case 'academy_ai':
      return 'Academy AI provider';
    default:
      return null;
  }
}

export function isAbortError(error: unknown): boolean {
  return readErrorFields(error).name === 'AbortError';
}

/**
 * Deterministically classifies Academy API errors so users see accurate causes:
 * - 401 -> authentication required
 * - 403 -> Pages proxy vs Worker CSRF/origin rejection (security configuration) vs permission denied
 * - 503 PROXY_IP_VERIFICATION_UNAVAILABLE -> signed proxy configuration failure (not AI failure)
 * - 503 UPSTREAM_* -> Pages proxy upstream configuration error
 * - 503 ai_not_configured -> explicit AI provider configuration error
 * - 409 -> state conflict or prerequisite issue
 * - 429 -> rate or usage limit
 * - 5xx -> service or provider failure
 * - 400 / 422 -> validation error
 * - 0 / network -> connection error
 */
export function classifyAcademyApiError(error: unknown): ClassifiedAcademyApiError {
  const { status, code, layer, remediation, diagnosticCode, requestId, message } = readErrorFields(error);
  const combined = `${code ?? ''} ${message}`;
  const layerLabel = formatLayerLabel(layer);

  if (status === 401) {
    const base = message || 'Authentication is required. Sign in to continue using the Academy.';
    return {
      kind: 'unauthorized',
      viewState: 'unauthorized',
      status,
      code,
      layer,
      diagnosticCode,
      requestId,
      message: appendRequestId(base, requestId),
    };
  }

  if (status === 403) {
    if (SECURITY_CONFIG_RE.test(combined) || layer === 'pages_proxy' || layer === 'worker_csrf') {
      const prefix = layerLabel ? `Request security/configuration error (${layerLabel})` : 'Request security/configuration error';
      const detail = message || 'Request blocked by security configuration (CSRF/CORS/origin check).';
      const guidance =
        remediation || 'Reload the page and ensure you are using the official Draftwork origin.';
      return {
        kind: 'security_config',
        viewState: 'unavailable',
        status,
        code,
        layer,
        diagnosticCode,
        requestId,
        message: appendRequestId(`${prefix}: ${detail} ${guidance}`, requestId),
      };
    }
    return {
      kind: 'forbidden',
      viewState: 'unauthorized',
      status,
      code,
      layer,
      diagnosticCode,
      requestId,
      message: appendRequestId(
        message || 'Access denied. You do not have permission to perform this action.',
        requestId,
      ),
    };
  }

  if (
    status === 503 &&
    (code === 'PROXY_IP_VERIFICATION_UNAVAILABLE' ||
      code === 'UPSTREAM_NOT_CONFIGURED' ||
      code === 'UPSTREAM_NOT_ALLOWLISTED' ||
      code === 'UPSTREAM_INVALID' ||
      layer === 'worker_proxy_verification')
  ) {
    const prefix = layerLabel ? `Proxy security/configuration error (${layerLabel})` : 'Proxy security/configuration error';
    const detail = message || 'The Pages-to-Worker proxy could not be verified or reached.';
    const guidance = remediation || 'Check Pages and Worker proxy environment settings.';
    return {
      kind: 'security_config',
      viewState: 'unavailable',
      status,
      code,
      layer,
      diagnosticCode,
      requestId,
      message: appendRequestId(`${prefix}: ${detail} ${guidance}`, requestId),
    };
  }

  if (status === 409) {
    return {
      kind: 'conflict',
      viewState: 'validation_error',
      status,
      code,
      layer,
      diagnosticCode,
      requestId,
      message: appendRequestId(
        message || 'This action conflicts with your current lesson or session state. Refresh and try again.',
        requestId,
      ),
    };
  }

  if (status === 429) {
    return {
      kind: 'rate_limited',
      viewState: 'unavailable',
      status,
      code,
      layer,
      diagnosticCode,
      requestId,
      message: appendRequestId(
        message || 'Rate or usage limit reached. Please wait before trying again.',
        requestId,
      ),
    };
  }

  if (typeof status === 'number' && status >= 500 && status <= 599) {
    if (code === 'ai_not_configured' || code === 'AI_NOT_CONFIGURED') {
      const detail = message || 'The Academy AI provider is not configured.';
      const guidance = remediation
        ? ` ${remediation}`
        : ' Configure ACADEMY_AI_PROVIDER, ACADEMY_AI_MODEL, and the matching API key secret.';
      return {
        kind: 'provider_error',
        viewState: 'provider_error',
        status,
        code,
        layer,
        diagnosticCode,
        requestId,
        message: appendRequestId(`AI provider not configured: ${detail}${guidance}`, requestId),
      };
    }
    return {
      kind: 'provider_error',
      viewState: 'provider_error',
      status,
      code,
      layer,
      diagnosticCode,
      requestId,
      message: appendRequestId(
        message || 'The Academy service or AI provider is temporarily unavailable. Please retry.',
        requestId,
      ),
    };
  }

  if (status === 400 || status === 422) {
    return {
      kind: 'validation_error',
      viewState: 'validation_error',
      status,
      code,
      layer,
      diagnosticCode,
      requestId,
      message: appendRequestId(message || 'Please check your input and try again.', requestId),
    };
  }

  if (status === 0) {
    return {
      kind: 'network_error',
      viewState: 'unavailable',
      status,
      code,
      layer,
      diagnosticCode,
      requestId,
      message: appendRequestId(
        message || 'Could not reach the Draftwork API. Check your connection and retry.',
        requestId,
      ),
    };
  }

  return {
    kind: 'unavailable',
    viewState: 'unavailable',
    status,
    code,
    layer,
    diagnosticCode,
    requestId,
    message: appendRequestId(message || 'Could not refresh Academy data right now.', requestId),
  };
}

export interface AcademyDraftKeys {
  text: string;
  arch: string;
  project: string;
}

/**
 * Strictly scopes browser exercise drafts to the authenticated user ID (or 'anon' when signed out).
 * Never reuses legacy unscoped `academy_draft:<lessonId>` keys so drafts cannot leak across accounts.
 */
export function buildAcademyDraftKeys(userId: string | null | undefined, lessonId: string): AcademyDraftKeys {
  const normalizedUser = typeof userId === 'string' && userId.trim() ? userId.trim() : null;
  const scope = normalizedUser ? `user:${encodeURIComponent(normalizedUser)}` : 'anon';
  const base = `academy_draft:${scope}:${lessonId}`;
  return {
    text: base,
    arch: `${base}:arch`,
    project: `${base}:project`,
  };
}

export function getLabContextKey(userId: string | null | undefined, lessonId: string): string {
  const normalizedUser = typeof userId === 'string' && userId.trim() ? userId.trim() : 'anon';
  return `${normalizedUser}::${lessonId}`;
}

export function getOnboardingFormKey(
  userId: string | null | undefined,
  profile: Pick<LearnerProfile, 'userId' | 'updatedAt'> | null | undefined,
): string {
  const normalizedUser = typeof userId === 'string' && userId.trim() ? userId.trim() : 'anon';
  const profileOwner = profile?.userId ? profile.userId : 'no-profile';
  const profileVersion = profile?.updatedAt ? profile.updatedAt : 'none';
  // Never bind another user's profile version into the current user's form key.
  if (profile && normalizedUser !== 'anon' && profileOwner !== normalizedUser) {
    return `${normalizedUser}::mismatch::none`;
  }
  return `${normalizedUser}::${profile ? profileVersion : 'none'}`;
}

export interface OnboardingFormValues {
  experienceLevel: ExperienceLevel;
  knownLanguageInput: string;
  targetLanguageInput: string;
  goalId: string;
  customGoal: string;
  pace: StudyPace;
  dailyMinutes: number;
  explanationStyle: ExplanationStyle;
}

export const EMPTY_ONBOARDING_VALUES: OnboardingFormValues = {
  experienceLevel: 'beginner',
  knownLanguageInput: '',
  targetLanguageInput: '',
  goalId: 'python-zero',
  customGoal: '',
  pace: 'steady',
  dailyMinutes: 45,
  explanationStyle: 'step_by_step',
};

export function onboardingValuesFromProfile(profile: LearnerProfile | null | undefined): OnboardingFormValues {
  if (!profile) return { ...EMPTY_ONBOARDING_VALUES };
  return {
    experienceLevel: profile.experienceLevel,
    knownLanguageInput: profile.knownLanguages.join(', '),
    targetLanguageInput: profile.targetLanguages.join(', '),
    goalId: profile.goalId,
    customGoal: profile.customGoal,
    pace: profile.pace,
    dailyMinutes: profile.dailyMinutes,
    explanationStyle: profile.explanationStyle,
  };
}

function normalizeTagList(value: string): string {
  return [...new Set(value.split(',').map((item) => item.trim()).filter(Boolean).map((item) => item.slice(0, 32)))]
    .slice(0, 20)
    .join(', ');
}

export function areOnboardingValuesEqual(a: OnboardingFormValues, b: OnboardingFormValues): boolean {
  return (
    a.experienceLevel === b.experienceLevel &&
    normalizeTagList(a.knownLanguageInput) === normalizeTagList(b.knownLanguageInput) &&
    normalizeTagList(a.targetLanguageInput) === normalizeTagList(b.targetLanguageInput) &&
    a.goalId === b.goalId &&
    a.customGoal.trim() === b.customGoal.trim() &&
    a.pace === b.pace &&
    a.dailyMinutes === b.dailyMinutes &&
    a.explanationStyle === b.explanationStyle
  );
}

export type PlanProfileSyncState = 'no_profile' | 'no_plan' | 'matches' | 'outdated';

export interface PlanProfileSyncStatus {
  state: PlanProfileSyncState;
  label: string;
  description: string;
}

/**
 * Compares the saved profile timestamp against the active generated plan timestamp
 * without requiring any new D1 migration.
 */
export function evaluatePlanProfileSync(
  profile: Pick<LearnerProfile, 'updatedAt'> | null,
  plan: Pick<AcademyGeneratedPlan, 'version' | 'createdAt'> | null,
): PlanProfileSyncStatus {
  if (!profile) {
    return plan
      ? {
          state: 'no_profile',
          label: `Active plan v${plan.version} · No saved preferences`,
          description: 'Save your learner preferences before generating a new version of your curriculum.',
        }
      : {
          state: 'no_profile',
          label: 'No saved preferences yet',
          description: 'Set your goals, pace, and style below, then save preferences or generate your curriculum.',
        };
  }
  if (!plan) {
    return {
      state: 'no_plan',
      label: 'Preferences saved · No curriculum yet',
      description: 'Generate your AI learning plan to create lessons, practice exercises, and checkpoints from these saved settings.',
    };
  }
  const profileMs = Date.parse(profile.updatedAt);
  const planMs = Date.parse(plan.createdAt);
  if (Number.isFinite(profileMs) && Number.isFinite(planMs) && profileMs > planMs) {
    return {
      state: 'outdated',
      label: `Plan v${plan.version} predates saved preferences`,
      description: `Your saved preferences were updated after plan v${plan.version} was generated. Plan v${plan.version} remains active until you generate a new plan.`,
    };
  }
  return {
    state: 'matches',
    label: `Plan v${plan.version} matches saved preferences`,
    description: `Active curriculum v${plan.version} was generated from your current saved learner profile.`,
  };
}

/**
 * Reconciles selected track/lesson IDs strictly against the newly loaded plan tracks.
 * Resets both to empty strings when the plan has no tracks/lessons.
 */
export function reconcilePlanSelection(
  tracks: Pick<AcademyLanguageTrack, 'id' | 'lessons'>[],
  selectedTrackId: string,
  selectedLessonId: string,
): { trackId: string; lessonId: string; changed: boolean } {
  const tracksWithLessons = tracks.filter((track) => track.lessons.length > 0);
  if (tracksWithLessons.length === 0) {
    return {
      trackId: '',
      lessonId: '',
      changed: Boolean(selectedTrackId || selectedLessonId),
    };
  }
  const matchedTrack = tracksWithLessons.find((track) => track.id === selectedTrackId);
  if (!matchedTrack) {
    const nextTrack = tracksWithLessons[0];
    const nextLesson = nextTrack.lessons[0];
    return {
      trackId: nextTrack.id,
      lessonId: nextLesson.id,
      changed: selectedTrackId !== nextTrack.id || selectedLessonId !== nextLesson.id,
    };
  }
  const hasLesson = matchedTrack.lessons.some((lesson) => lesson.id === selectedLessonId);
  if (!hasLesson) {
    const nextLesson = matchedTrack.lessons[0];
    return {
      trackId: matchedTrack.id,
      lessonId: nextLesson.id,
      changed: selectedLessonId !== nextLesson.id,
    };
  }
  return {
    trackId: matchedTrack.id,
    lessonId: selectedLessonId,
    changed: false,
  };
}

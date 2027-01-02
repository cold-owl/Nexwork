import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Code2,
  Compass,
  ExternalLink,
  Layers,
  PlayCircle,
} from 'lucide-react';
import { useAuth } from '../app/AuthContext';
import { apiRequest } from '../services/api';
import { sanitizeExternalUrl } from '../lib/security/safeExternalUrl';
import {
  classifyAcademyApiError,
  getOnboardingFormKey,
  isAbortError,
  reconcilePlanSelection,
} from '../lib/academyAccountState';
import {
  ACADEMY_ARCHITECTURE_TOPICS,
  ACADEMY_CHAMBERS,
  LEARNING_STAGE_LABEL,
  computeCurriculumProgressSummary,
  getChamberById,
  getGoalById,
  getUnmetPrerequisites,
  isLessonUnlockedByPrerequisites,
  resolveLessonCompletionCapability,
  type AcademyChamberId,
  type AcademyCheckpointGradeResult,
  type AcademyCheckpointRetryState,
  type AcademyForumPostRecord,
  type AcademyGeneratedPlan,
  type AcademyLanguageTrack,
  type AcademyLesson,
  type AssessmentFeedbackState,
  type ConceptMasteryRecord,
  type LearnerProfile,
  type LessonProgressRecord,
  type MentorMessageRecord,
} from '../lib/academy';
import type { AcademyLabSubmitOutcome, AcademySubmissionFeedback } from '../components/academy/AcademyLab';
import type { AcademyMentorAskResult, MentorHistoryLoadState } from '../components/academy/AcademyMentor';
import {
  MENTOR_HISTORY_DEFAULT_LIMIT,
  mergeMentorMessages,
  type MentorHistoryPage,
} from '../lib/academyMentorHistory';
import type {
  OnboardingGenerationState,
  OnboardingProfilePayload,
  OnboardingSaveState,
} from '../components/academy/AcademyOnboarding';
import { AcademyVideoPlayer } from '../components/academy/AcademyVideoPlayer';
import {
  AcademyPlanHistory,
  type PlanHistoryViewState,
} from '../components/academy/AcademyPlanHistory';
import type {
  AcademyInspectedPlan,
  AcademyPlanHistoryItem,
  AcademyPlanRestoreResponse,
} from '../lib/academyPlanHistory';
import {
  AcademyVideoPlaybackTracker,
  formatDurationSeconds,
  type ParsedYoutubeMessage,
  type VideoTrackerSnapshot,
} from '../lib/academyVideoTracker';
import {
  AcademyStudySessionController,
  type ServerVideoEvidenceSnapshot,
  type SessionCloseResponse,
  type SessionHeartbeatResponse,
  type SessionStartResponse,
  type SessionTrackingSnapshot,
  type StudySessionContext,
} from '../lib/academySessionController';
const AcademyDiagram = lazy(() =>
  import('../components/academy/AcademyDiagram').then((m) => ({ default: m.AcademyDiagram })),
);
const AcademyLab = lazy(() =>
  import('../components/academy/AcademyLab').then((m) => ({ default: m.AcademyLab })),
);
const AcademyMentor = lazy(() =>
  import('../components/academy/AcademyMentor').then((m) => ({ default: m.AcademyMentor })),
);
const AcademyForum = lazy(() =>
  import('../components/academy/AcademyForum').then((m) => ({ default: m.AcademyForum })),
);
const AcademySkillMap = lazy(() =>
  import('../components/academy/AcademySkillMap').then((m) => ({ default: m.AcademySkillMap })),
);
const AcademyOnboarding = lazy(() =>
  import('../components/academy/AcademyOnboarding').then((m) => ({ default: m.AcademyOnboarding })),
);
import { LazyIllustratedArtifactViewport } from '../components/world/LazyIllustratedArtifactViewport';
import { IllustratedSketchEmblem } from '../components/world/IllustratedSketchEmblem';
import {
  getChamberArtifactSpec,
  resolveIllustratedLayout,
} from '../lib/illustratedSpatialSystem';

const EMPTY_ACADEMY_LESSON: AcademyLesson = {
  id: 'no-generated-plan',
  slug: 'no-generated-plan',
  order: 0,
  title: 'No AI curriculum generated',
  stage: 'foundation',
  difficulty: 'beginner',
  estimatedMinutes: 0,
  prerequisites: [],
  objectives: [],
  explanation: 'Generate a personalized AI learning plan in the Grand Entrance to begin.',
  codeExample: { language: '', title: '', code: '', walkthrough: [] },
  concepts: [],
  videoSearchQuery: '',
  exercise: {
    id: 'no-generated-plan-assessment',
    title: 'No assessment available',
    kind: 'mcq',
    difficulty: 'beginner',
    prompt: 'Generate your personalized AI learning plan to receive lesson questions.',
    starterCode: '',
    expectedOutputHint: '',
    hints: [],
    evaluationCriteria: [],
    testCases: [],
    mcqOptions: [],
  },
};
const EMPTY_ACADEMY_TRACK: AcademyLanguageTrack = {
  id: 'no-generated-plan',
  name: 'No AI curriculum',
  paradigm: '',
  difficulty: 'beginner',
  summary: 'Your personalized lessons will appear here after generation.',
  ecosystem: '',
  executionSupport: 'guidance_only',
  executionNote: 'Generate your plan to unlock lessons and assessments.',
  lessons: [EMPTY_ACADEMY_LESSON],
};

interface AcademyAiDiagnostics {
  configured: boolean;
  provider: string | null;
  model: string | null;
  diagnosticCode?: string | null;
  diagnosticMessage?: string | null;
}

interface AcademyStatus {
  aiConfigured: boolean;
  aiProviderLabel: string;
  aiModel: string | null;
  aiEndpointWarning: string | null;
  aiDiagnostics?: AcademyAiDiagnostics | null;
  youtubeConfigured: boolean;
}

type AcademyViewState =
  | 'loading'
  | 'empty'
  | 'unavailable'
  | 'unauthorized'
  | 'validation_error'
  | 'provider_error'
  | 'success';

interface YoutubeVideoItem {
  videoId: string;
  title: string;
  channelTitle: string;
  description: string;
  publishedAt: string;
  url: string;
  embedUrl: string;
  durationSeconds?: number | null;
  durationVerified?: boolean;
}

interface AcademyOverviewResponse {
  signedIn: boolean;
  status: AcademyStatus;
  profile: LearnerProfile | null;
  progress: Record<string, LessonProgressRecord>;
  mastery: Record<string, ConceptMasteryRecord>;
  checkpointRetries?: Record<string, AcademyCheckpointRetryState>;
  recentMentor: MentorMessageRecord[];
  recommendations: {
    nextLessonId: string | null;
    nextLessonReason: string | null;
    revisionConcepts: ConceptMasteryRecord[];
    overallCompletionPct: number;
    totalPlanLessons: number;
    completedLessons: number;
    completableLessons?: number;
    uncompletableLegacyLessons?: number;
  };
}

export default function AcademyPage() {
  const { chamber: chamberParam } = useParams<{ chamber?: string }>();
  const [searchParams, setSearchParams] = useSearchParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const signedIn = Boolean(user);

  const activeChamberMeta = useMemo(() => getChamberById(chamberParam), [chamberParam]);
  const activeChamber: AcademyChamberId = activeChamberMeta.id;

  const [selectedTrackId, setSelectedTrackId] = useState<string>(() => searchParams.get('track') ?? '');
  const [selectedLessonId, setSelectedLessonId] = useState<string>(() => searchParams.get('lesson') ?? '');
  const [selectedArchId, setSelectedArchId] = useState<string>(() => {
    const topicParam = searchParams.get('topic');
    return topicParam && ACADEMY_ARCHITECTURE_TOPICS.some((t) => t.id === topicParam)
      ? topicParam
      : 'clean-arch';
  });
  const [archCategory, setArchCategory] = useState<string>('all');

  const [artifactSize, setArtifactSize] = useState<number>(() =>
    typeof window === 'undefined' ? 196 : resolveIllustratedLayout(window.innerWidth, window.innerHeight).artifactSizePx,
  );

  useEffect(() => {
    const topicParam = searchParams.get('topic');
    if (topicParam && ACADEMY_ARCHITECTURE_TOPICS.some((t) => t.id === topicParam)) {
      setSelectedArchId(topicParam);
    }
    const trackParam = searchParams.get('track');
    const lessonParam = searchParams.get('lesson');
    if (trackParam) setSelectedTrackId(trackParam);
    if (lessonParam) setSelectedLessonId(lessonParam);
  }, [searchParams]);

  useEffect(() => {
    const onResize = () => {
      setArtifactSize(resolveIllustratedLayout(window.innerWidth, window.innerHeight).artifactSizePx);
    };
    window.addEventListener('resize', onResize);
    return () => window.removeEventListener('resize', onResize);
  }, []);

  const [status, setStatus] = useState<AcademyStatus>({
    aiConfigured: false,
    aiProviderLabel: 'AI not configured',
    aiModel: null,
    aiEndpointWarning: null,
    aiDiagnostics: null,
    youtubeConfigured: false,
  });
  const [overviewViewState, setOverviewViewState] = useState<AcademyViewState>('loading');
  const [profile, setProfile] = useState<LearnerProfile | null>(null);
  const [generatedPlan, setGeneratedPlan] = useState<AcademyGeneratedPlan | null>(null);
  const [planTracks, setPlanTracks] = useState<AcademyLanguageTrack[]>([]);
  const [profileSaveState, setProfileSaveState] = useState<OnboardingSaveState>('idle');
  const [profileSaveMessage, setProfileSaveMessage] = useState<string | null>(null);
  const [profileSaveError, setProfileSaveError] = useState<string | null>(null);
  const [generationState, setGenerationState] = useState<OnboardingGenerationState>('idle');
  const [generationError, setGenerationError] = useState<string | null>(null);
  const [planHistory, setPlanHistory] = useState<AcademyPlanHistoryItem[]>([]);
  const [historyState, setHistoryState] = useState<PlanHistoryViewState>('idle');
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [inspectingPlanId, setInspectingPlanId] = useState<string | null>(null);
  const [inspectedPlan, setInspectedPlan] = useState<AcademyInspectedPlan | null>(null);
  const [inspectError, setInspectError] = useState<string | null>(null);
  const [restoringPlanId, setRestoringPlanId] = useState<string | null>(null);
  const [restoreMessage, setRestoreMessage] = useState<string | null>(null);
  const [restoreError, setRestoreError] = useState<string | null>(null);
  const [progress, setProgress] = useState<Record<string, LessonProgressRecord>>({});
  const [mastery, setMastery] = useState<Record<string, ConceptMasteryRecord>>({});
  const [checkpointRetries, setCheckpointRetries] = useState<Record<string, AcademyCheckpointRetryState>>({});
  const [recs, setRecs] = useState<AcademyOverviewResponse['recommendations']>({
    nextLessonId: null,
    nextLessonReason: null,
    revisionConcepts: [],
    overallCompletionPct: 0,
    totalPlanLessons: 0,
    completedLessons: 0,
    completableLessons: 0,
    uncompletableLegacyLessons: 0,
  });
  const [mentorMessages, setMentorMessages] = useState<MentorMessageRecord[]>([]);
  const [mentorLoadState, setMentorLoadState] = useState<MentorHistoryLoadState>('idle');
  const [mentorError, setMentorError] = useState<string | null>(null);
  const [mentorHasMore, setMentorHasMore] = useState(false);
  const [mentorNextCursor, setMentorNextCursor] = useState<string | null>(null);
  const [mentorLoadingOlder, setMentorLoadingOlder] = useState(false);
  const [mentorOlderError, setMentorOlderError] = useState<string | null>(null);
  const [mentorLiveConfirmed, setMentorLiveConfirmed] = useState(false);
  const [mentorLastReplyFallback, setMentorLastReplyFallback] = useState(false);
  const [mentorLastStatusNote, setMentorLastStatusNote] = useState<string | null>(null);
  const [forumPosts, setForumPosts] = useState<AcademyForumPostRecord[]>([]);
  const [forumLoading, setForumLoading] = useState(false);
  const [forumError, setForumError] = useState<string | null>(null);
  const [videoState, setVideoState] = useState<{
    loading: boolean;
    error: string | null;
    configured: boolean;
    query: string;
    videos: YoutubeVideoItem[];
    searchUrl: string;
    note: string | null;
  }>({
    loading: false,
    error: null,
    configured: false,
    query: '',
    videos: [],
    searchUrl: '',
    note: null,
  });
  const [videoQueryInput, setVideoQueryInput] = useState('programming fundamentals tutorial');
  const [libraryFilter, setLibraryFilter] = useState('');
  const [errorBanner, setErrorBanner] = useState<string | null>(null);

  const activeTrack = useMemo(
    () => planTracks.find((track) => track.id === selectedTrackId) ?? planTracks[0] ?? EMPTY_ACADEMY_TRACK,
    [planTracks, selectedTrackId],
  );
  const activeLesson = useMemo(
    () => activeTrack.lessons.find((l) => l.id === selectedLessonId) ?? activeTrack.lessons[0] ?? EMPTY_ACADEMY_LESSON,
    [activeTrack, selectedLessonId],
  );
  const activeArch = useMemo(
    () => ACADEMY_ARCHITECTURE_TOPICS.find((a) => a.id === selectedArchId) ?? ACADEMY_ARCHITECTURE_TOPICS[0],
    [selectedArchId],
  );

  // Notify the persistent 3D world canvas to smoothly glide to the active chamber wing
  useEffect(() => {
    window.dispatchEvent(new CustomEvent('academy:chamber-change', { detail: { chamber: activeChamber } }));
  }, [activeChamber]);

  const overviewReqIdRef = useRef(0);
  const overviewAbortRef = useRef<AbortController | null>(null);
  const forumReqIdRef = useRef(0);
  const forumAbortRef = useRef<AbortController | null>(null);
  const videoReqIdRef = useRef(0);
  const videoAbortRef = useRef<AbortController | null>(null);
  const historyReqIdRef = useRef(0);
  const historyAbortRef = useRef<AbortController | null>(null);
  const inspectReqIdRef = useRef(0);
  const inspectAbortRef = useRef<AbortController | null>(null);
  const mentorReqIdRef = useRef(0);
  const mentorAbortRef = useRef<AbortController | null>(null);
  const mentorOlderReqIdRef = useRef(0);
  const mentorOlderAbortRef = useRef<AbortController | null>(null);
  const mentorCursorRef = useRef<string | null>(null);
  const mentorHistoryInitializedRef = useRef(false);
  const mutationAbortControllersRef = useRef<Set<AbortController>>(new Set());
  const saveProfileInFlightRef = useRef(false);
  const generatePlanInFlightRef = useRef(false);
  const generatePlanAbortRef = useRef<AbortController | null>(null);
  const sessionControllerRef = useRef<AcademyStudySessionController | null>(null);
  const currentUserId = signedIn && user?.id ? user.id : null;
  const signedInUserIdRef = useRef<string | null>(currentUserId);
  const accountEpochRef = useRef(0);
  const prevUserIdRef = useRef<string | null>(currentUserId);
  const selectedTrackIdRef = useRef(selectedTrackId);
  const selectedLessonIdRef = useRef(selectedLessonId);
  const videoTrackerRef = useRef<AcademyVideoPlaybackTracker>(new AcademyVideoPlaybackTracker());
  const activeChamberRef = useRef<AcademyChamberId>(activeChamber);
  const [selectedVideo, setSelectedVideo] = useState<YoutubeVideoItem | null>(null);
  const selectedVideoRef = useRef<YoutubeVideoItem | null>(null);
  const [videoTrackerSnapshot, setVideoTrackerSnapshot] = useState<VideoTrackerSnapshot>(() =>
    videoTrackerRef.current.getSnapshot(),
  );
  const [serverVideoSnapshot, setServerVideoSnapshot] = useState<ServerVideoEvidenceSnapshot | null>(null);
  const [trackingSnapshot, setTrackingSnapshot] = useState<SessionTrackingSnapshot>({
    state: 'idle',
    sessionId: null,
    context: null,
    errorCode: null,
    message: null,
    retryable: false,
  });

  activeChamberRef.current = activeChamber;
  selectedVideoRef.current = selectedVideo;
  selectedTrackIdRef.current = selectedTrackId;
  selectedLessonIdRef.current = selectedLessonId;
  signedInUserIdRef.current = currentUserId;

  const trackMutationAbort = useCallback(() => {
    const controller = new AbortController();
    mutationAbortControllersRef.current.add(controller);
    const done = () => {
      mutationAbortControllersRef.current.delete(controller);
    };
    return { controller, done };
  }, []);

  const abortAllRequests = useCallback(() => {
    overviewAbortRef.current?.abort();
    overviewAbortRef.current = null;
    forumAbortRef.current?.abort();
    forumAbortRef.current = null;
    videoAbortRef.current?.abort();
    videoAbortRef.current = null;
    historyAbortRef.current?.abort();
    historyAbortRef.current = null;
    inspectAbortRef.current?.abort();
    inspectAbortRef.current = null;
    mentorAbortRef.current?.abort();
    mentorAbortRef.current = null;
    mentorOlderAbortRef.current?.abort();
    mentorOlderAbortRef.current = null;
    for (const ctrl of mutationAbortControllersRef.current) {
      ctrl.abort();
    }
    mutationAbortControllersRef.current.clear();
    generatePlanAbortRef.current = null;
    generatePlanInFlightRef.current = false;
    saveProfileInFlightRef.current = false;
  }, []);

  const syncSelectionParams = useCallback((trackId: string, lessonId: string) => {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      if (trackId) next.set('track', trackId);
      else next.delete('track');
      if (lessonId) next.set('lesson', lessonId);
      else next.delete('lesson');
      return next;
    }, { replace: true });
  }, [setSearchParams]);

  const loadOverview = useCallback(async (opts: { background?: boolean } = {}) => {
    overviewAbortRef.current?.abort();
    const controller = new AbortController();
    overviewAbortRef.current = controller;
    const reqId = ++overviewReqIdRef.current;
    const reqEpoch = accountEpochRef.current;
    const reqUserId = signedInUserIdRef.current;
    if (!opts.background) {
      setOverviewViewState((prev) => (prev === 'success' || prev === 'empty' ? prev : 'loading'));
    }
    try {
      const [data, planData] = await Promise.all([
        apiRequest<AcademyOverviewResponse>('/api/academy/overview', { signal: controller.signal }),
        apiRequest<{ plan: AcademyGeneratedPlan | null }>('/api/academy/plan', { signal: controller.signal }),
      ]);
      if (
        reqId !== overviewReqIdRef.current ||
        reqEpoch !== accountEpochRef.current ||
        signedInUserIdRef.current !== reqUserId ||
        controller.signal.aborted
      ) {
        return;
      }
      // Defense-in-depth: refuse any overview payload whose profile belongs to another user.
      if (data.profile && reqUserId && data.profile.userId && data.profile.userId !== reqUserId) {
        return;
      }
      setStatus(data.status);
      setProfile(reqUserId ? data.profile : null);
      setProgress(reqUserId ? data.progress : {});
      setMastery(reqUserId ? data.mastery : {});
      setCheckpointRetries(reqUserId ? data.checkpointRetries ?? {} : {});
      setRecs(data.recommendations);
      if (reqUserId) {
        setMentorMessages((prev) => mergeMentorMessages(prev, data.recentMentor));
        if (data.recentMentor.some((m) => m.role === 'assistant' && m.isLiveAi)) {
          setMentorLiveConfirmed(true);
        }
      } else {
        setMentorMessages([]);
      }
      const nextPlan = reqUserId ? planData.plan : null;
      const tracks = nextPlan?.tracks ?? [];
      setGeneratedPlan(nextPlan);
      setPlanTracks(tracks);
      const reconciled = reconcilePlanSelection(tracks, selectedTrackIdRef.current, selectedLessonIdRef.current);
      if (reconciled.changed) {
        setSelectedTrackId(reconciled.trackId);
        setSelectedLessonId(reconciled.lessonId);
        syncSelectionParams(reconciled.trackId, reconciled.lessonId);
      }
      setOverviewViewState(tracks.length > 0 ? 'success' : 'empty');
      if (!opts.background) {
        setErrorBanner(null);
      }
    } catch (error) {
      if (
        reqId !== overviewReqIdRef.current ||
        reqEpoch !== accountEpochRef.current ||
        signedInUserIdRef.current !== reqUserId ||
        controller.signal.aborted ||
        isAbortError(error)
      ) {
        return;
      }
      const classified = classifyAcademyApiError(error);
      if (!opts.background) {
        setOverviewViewState(classified.viewState);
        setErrorBanner(classified.message);
      }
    }
  }, [syncSelectionParams]);

  const loadForum = useCallback(async (q = '') => {
    forumAbortRef.current?.abort();
    const controller = new AbortController();
    forumAbortRef.current = controller;
    const reqId = ++forumReqIdRef.current;
    const reqEpoch = accountEpochRef.current;
    const reqUserId = signedInUserIdRef.current;
    setForumLoading(true);
    setForumError(null);
    try {
      const qs = q.trim() ? `?q=${encodeURIComponent(q.trim())}` : '';
      const data = await apiRequest<{ posts: AcademyForumPostRecord[] }>(`/api/academy/forum${qs}`, {
        signal: controller.signal,
      });
      if (
        reqId !== forumReqIdRef.current ||
        reqEpoch !== accountEpochRef.current ||
        signedInUserIdRef.current !== reqUserId ||
        controller.signal.aborted
      ) {
        return;
      }
      setForumPosts(data.posts);
      setForumLoading(false);
    } catch (error) {
      if (
        reqId !== forumReqIdRef.current ||
        reqEpoch !== accountEpochRef.current ||
        signedInUserIdRef.current !== reqUserId ||
        controller.signal.aborted ||
        isAbortError(error)
      ) {
        return;
      }
      setForumLoading(false);
      setForumError(classifyAcademyApiError(error).message);
    }
  }, []);

  const loadMentorHistory = useCallback(async (opts: { mode?: 'initial' | 'older' } = {}) => {
    const mode = opts.mode ?? 'initial';
    const reqUserId = signedInUserIdRef.current;
    if (!reqUserId) {
      mentorAbortRef.current?.abort();
      mentorAbortRef.current = null;
      mentorOlderAbortRef.current?.abort();
      mentorOlderAbortRef.current = null;
      setMentorMessages([]);
      setMentorHasMore(false);
      setMentorNextCursor(null);
      mentorCursorRef.current = null;
      mentorHistoryInitializedRef.current = false;
      setMentorLoadState('unauthorized');
      setMentorError(null);
      setMentorLoadingOlder(false);
      setMentorOlderError(null);
      return;
    }

    if (mode === 'older') {
      const cursor = mentorCursorRef.current;
      if (!cursor || mentorOlderAbortRef.current) return;
      const controller = new AbortController();
      mentorOlderAbortRef.current = controller;
      const reqId = ++mentorOlderReqIdRef.current;
      const reqEpoch = accountEpochRef.current;
      setMentorLoadingOlder(true);
      setMentorOlderError(null);
      try {
        const qs = new URLSearchParams({
          limit: String(MENTOR_HISTORY_DEFAULT_LIMIT),
          before: cursor,
        });
        const data = await apiRequest<MentorHistoryPage & { status?: AcademyStatus }>(
          `/api/academy/mentor/messages?${qs.toString()}`,
          { signal: controller.signal },
        );
        if (
          reqId !== mentorOlderReqIdRef.current ||
          reqEpoch !== accountEpochRef.current ||
          signedInUserIdRef.current !== reqUserId ||
          controller.signal.aborted
        ) {
          return;
        }
        const incoming = Array.isArray(data.messages) ? data.messages : [];
        if (data.status) setStatus(data.status);
        setMentorMessages((prev) => mergeMentorMessages(prev, incoming));
        if (incoming.some((m) => m.role === 'assistant' && m.isLiveAi)) {
          setMentorLiveConfirmed(true);
        }
        setMentorHasMore(Boolean(data.hasMore && data.nextCursor));
        setMentorNextCursor(data.hasMore ? data.nextCursor ?? null : null);
        mentorCursorRef.current = data.hasMore ? data.nextCursor ?? null : null;
        setMentorLoadingOlder(false);
      } catch (error) {
        if (
          reqId !== mentorOlderReqIdRef.current ||
          reqEpoch !== accountEpochRef.current ||
          signedInUserIdRef.current !== reqUserId ||
          controller.signal.aborted ||
          isAbortError(error)
        ) {
          return;
        }
        setMentorLoadingOlder(false);
        setMentorOlderError(classifyAcademyApiError(error).message);
      } finally {
        if (mentorOlderAbortRef.current === controller) {
          mentorOlderAbortRef.current = null;
        }
      }
      return;
    }

    mentorAbortRef.current?.abort();
    const controller = new AbortController();
    mentorAbortRef.current = controller;
    const reqId = ++mentorReqIdRef.current;
    const reqEpoch = accountEpochRef.current;
    setMentorLoadState('loading');
    setMentorError(null);
    try {
      const qs = new URLSearchParams({ limit: String(MENTOR_HISTORY_DEFAULT_LIMIT) });
      const data = await apiRequest<MentorHistoryPage & { status?: AcademyStatus }>(
        `/api/academy/mentor/messages?${qs.toString()}`,
        { signal: controller.signal },
      );
      if (
        reqId !== mentorReqIdRef.current ||
        reqEpoch !== accountEpochRef.current ||
        signedInUserIdRef.current !== reqUserId ||
        controller.signal.aborted
      ) {
        return;
      }
      const incoming = Array.isArray(data.messages) ? data.messages : [];
      if (data.status) setStatus(data.status);
      setMentorMessages((prev) => mergeMentorMessages(prev, incoming));
      if (incoming.some((m) => m.role === 'assistant' && m.isLiveAi)) {
        setMentorLiveConfirmed(true);
      }
      if (!mentorHistoryInitializedRef.current) {
        mentorHistoryInitializedRef.current = true;
        setMentorHasMore(Boolean(data.hasMore && data.nextCursor));
        setMentorNextCursor(data.hasMore ? data.nextCursor ?? null : null);
        mentorCursorRef.current = data.hasMore ? data.nextCursor ?? null : null;
      }
      setMentorLoadState('loaded');
    } catch (error) {
      if (
        reqId !== mentorReqIdRef.current ||
        reqEpoch !== accountEpochRef.current ||
        signedInUserIdRef.current !== reqUserId ||
        controller.signal.aborted ||
        isAbortError(error)
      ) {
        return;
      }
      const classified = classifyAcademyApiError(error);
      if (classified.viewState === 'unauthorized') {
        setMentorMessages([]);
        setMentorHasMore(false);
        setMentorNextCursor(null);
        mentorCursorRef.current = null;
        mentorHistoryInitializedRef.current = false;
        setMentorLoadState('unauthorized');
        setMentorError(null);
        return;
      }
      setMentorLoadState('error');
      setMentorError(classified.message);
    } finally {
      if (mentorAbortRef.current === controller) {
        mentorAbortRef.current = null;
      }
    }
  }, []);

  const loadPlanHistory = useCallback(async () => {
    const reqUserId = signedInUserIdRef.current;
    if (!reqUserId) {
      historyAbortRef.current?.abort();
      historyAbortRef.current = null;
      setPlanHistory([]);
      setHistoryState('unauthorized');
      setHistoryError(null);
      return;
    }
    historyAbortRef.current?.abort();
    const controller = new AbortController();
    historyAbortRef.current = controller;
    const reqId = ++historyReqIdRef.current;
    const reqEpoch = accountEpochRef.current;
    setHistoryState('loading');
    setHistoryError(null);
    try {
      const data = await apiRequest<{ plans: AcademyPlanHistoryItem[] }>('/api/academy/plan/history', {
        signal: controller.signal,
      });
      if (
        reqId !== historyReqIdRef.current ||
        reqEpoch !== accountEpochRef.current ||
        signedInUserIdRef.current !== reqUserId ||
        controller.signal.aborted
      ) {
        return;
      }
      setPlanHistory(Array.isArray(data.plans) ? data.plans : []);
      setHistoryState('loaded');
    } catch (error) {
      if (
        reqId !== historyReqIdRef.current ||
        reqEpoch !== accountEpochRef.current ||
        signedInUserIdRef.current !== reqUserId ||
        controller.signal.aborted ||
        isAbortError(error)
      ) {
        return;
      }
      const classified = classifyAcademyApiError(error);
      if (classified.viewState === 'unauthorized') {
        setPlanHistory([]);
        setHistoryState('unauthorized');
        setHistoryError(null);
        return;
      }
      setHistoryState('error');
      setHistoryError(classified.message);
    }
  }, []);

  const handleInspectPlan = useCallback(async (planId: string) => {
    const reqUserId = signedInUserIdRef.current;
    if (!reqUserId) return;
    inspectAbortRef.current?.abort();
    const controller = new AbortController();
    inspectAbortRef.current = controller;
    const reqId = ++inspectReqIdRef.current;
    const reqEpoch = accountEpochRef.current;
    setInspectingPlanId(planId);
    setInspectError(null);
    try {
      const data = await apiRequest<AcademyInspectedPlan>(
        `/api/academy/plan/${encodeURIComponent(planId)}`,
        { signal: controller.signal },
      );
      if (
        reqId !== inspectReqIdRef.current ||
        reqEpoch !== accountEpochRef.current ||
        signedInUserIdRef.current !== reqUserId ||
        controller.signal.aborted
      ) {
        return;
      }
      setInspectedPlan(data);
    } catch (error) {
      if (
        reqId !== inspectReqIdRef.current ||
        reqEpoch !== accountEpochRef.current ||
        signedInUserIdRef.current !== reqUserId ||
        controller.signal.aborted ||
        isAbortError(error)
      ) {
        return;
      }
      setInspectError(classifyAcademyApiError(error).message);
    } finally {
      if (
        reqId === inspectReqIdRef.current &&
        reqEpoch === accountEpochRef.current &&
        signedInUserIdRef.current === reqUserId
      ) {
        setInspectingPlanId(null);
      }
    }
  }, []);

  const handleCloseInspectPlan = useCallback(() => {
    inspectAbortRef.current?.abort();
    inspectAbortRef.current = null;
    setInspectingPlanId(null);
    setInspectedPlan(null);
    setInspectError(null);
  }, []);

  const loadVideos = useCallback(async (query: string) => {
    videoAbortRef.current?.abort();
    const controller = new AbortController();
    videoAbortRef.current = controller;
    const reqId = ++videoReqIdRef.current;
    const reqEpoch = accountEpochRef.current;
    setVideoState((prev) => ({ ...prev, loading: true, error: null }));
    try {
      const data = await apiRequest<{
        configured: boolean;
        query: string;
        videos: YoutubeVideoItem[];
        searchUrl: string;
        note: string | null;
      }>(`/api/academy/videos?q=${encodeURIComponent(query)}`, { signal: controller.signal });
      if (
        reqId !== videoReqIdRef.current ||
        reqEpoch !== accountEpochRef.current ||
        controller.signal.aborted
      ) {
        return;
      }
      setVideoState({ loading: false, error: null, ...data });
    } catch (error) {
      if (
        reqId !== videoReqIdRef.current ||
        reqEpoch !== accountEpochRef.current ||
        controller.signal.aborted ||
        isAbortError(error)
      ) {
        return;
      }
      setVideoState({
        loading: false,
        error: classifyAcademyApiError(error).message,
        configured: false,
        query,
        videos: [],
        searchUrl: `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`,
        note: 'Video search is currently unavailable. Use the direct YouTube search link.',
      });
    }
  }, []);

  // Account-switch & reload lifecycle keyed strictly on authenticated user ID (not merely signedIn boolean).
  useEffect(() => {
    const userChanged = prevUserIdRef.current !== currentUserId;
    if (userChanged) {
      prevUserIdRef.current = currentUserId;
      accountEpochRef.current += 1;
      abortAllRequests();
      void sessionControllerRef.current?.setContext(null, { keepalive: true });
      // Synchronously wipe every previous-account record before fetching the next account.
      setOverviewViewState('loading');
      setProfile(null);
      setGeneratedPlan(null);
      setPlanTracks([]);
      setProgress({});
      setMastery({});
      setCheckpointRetries({});
      setRecs({
        nextLessonId: null,
        nextLessonReason: null,
        revisionConcepts: [],
        overallCompletionPct: 0,
        totalPlanLessons: 0,
        completedLessons: 0,
        completableLessons: 0,
        uncompletableLegacyLessons: 0,
      });
      setMentorMessages([]);
      setMentorLoadState(currentUserId ? 'idle' : 'unauthorized');
      setMentorError(null);
      setMentorHasMore(false);
      setMentorNextCursor(null);
      mentorCursorRef.current = null;
      mentorHistoryInitializedRef.current = false;
      setMentorLoadingOlder(false);
      setMentorOlderError(null);
      setMentorLiveConfirmed(false);
      setMentorLastReplyFallback(false);
      setMentorLastStatusNote(null);
      setForumPosts([]);
      setForumError(null);
      setForumLoading(false);
      setSelectedTrackId('');
      setSelectedLessonId('');
      selectedTrackIdRef.current = '';
      selectedLessonIdRef.current = '';
      syncSelectionParams('', '');
      setErrorBanner(null);
      setLibraryFilter('');
      setProfileSaveState('idle');
      setProfileSaveMessage(null);
      setProfileSaveError(null);
      setGenerationState('idle');
      setGenerationError(null);
      setPlanHistory([]);
      setHistoryState(currentUserId ? 'loading' : 'unauthorized');
      setHistoryError(null);
      setInspectingPlanId(null);
      setInspectedPlan(null);
      setInspectError(null);
      setRestoringPlanId(null);
      setRestoreMessage(null);
      setRestoreError(null);
      videoTrackerRef.current.selectVideo(null);
      selectedVideoRef.current = null;
      setSelectedVideo(null);
      setVideoTrackerSnapshot(videoTrackerRef.current.getSnapshot());
      setServerVideoSnapshot(null);
    }

    void loadOverview();
    void loadForum();
    void loadPlanHistory();
    return () => {
      abortAllRequests();
    };
  }, [abortAllRequests, currentUserId, loadForum, loadOverview, loadPlanHistory, syncSelectionParams]);

  useEffect(() => {
    if (activeChamber === 'mentor') {
      void loadMentorHistory({ mode: 'initial' });
    }
  }, [activeChamber, currentUserId, loadMentorHistory]);

  const unmetPrerequisiteIds = useCallback(
    (lesson: AcademyLesson) => getUnmetPrerequisites(lesson, progress),
    [progress],
  );
  const lessonIsUnlocked = useCallback(
    (lesson: AcademyLesson) => isLessonUnlockedByPrerequisites(lesson, progress),
    [progress],
  );
  const curriculumSummary = useMemo(
    () => (planTracks.length > 0 ? computeCurriculumProgressSummary(planTracks, progress) : null),
    [planTracks, progress],
  );
  const displayedCompletion = {
    completedLessons: curriculumSummary?.completedLessons ?? recs.completedLessons,
    totalPlanLessons: curriculumSummary?.totalPlanLessons ?? recs.totalPlanLessons,
    overallCompletionPct: curriculumSummary?.overallCompletionPct ?? recs.overallCompletionPct,
    nextLessonId: curriculumSummary?.nextLesson?.id ?? recs.nextLessonId,
    nextLessonReason: curriculumSummary?.nextLessonReason ?? recs.nextLessonReason,
    completableLessons: curriculumSummary?.completableLessons ?? recs.completableLessons ?? 0,
    uncompletableLegacyLessons: curriculumSummary?.uncompletableLegacyLessons ?? recs.uncompletableLegacyLessons ?? 0,
  };
  const prerequisiteTitles = useCallback(
    (ids: string[]) =>
      ids.map((id) => planTracks.flatMap((track) => track.lessons).find((lesson) => lesson.id === id)?.title ?? id),
    [planTracks],
  );

  // Server-validated study-session lifecycle owned by a single deterministic controller.
  // Theatre counts toward lesson study ONLY when a video is explicitly selected for playback.
  const isStudyChamber = activeChamber === 'languages' || activeChamber === 'labs' || activeChamber === 'assignments';
  const isTheatreStudying = activeChamber === 'theatre' && Boolean(selectedVideo);
  const isStudyContext = isStudyChamber || isTheatreStudying;
  const activeLessonUnlocked = planTracks.length > 0 && unmetPrerequisiteIds(activeLesson).length === 0;
  const activePlanId = generatedPlan?.id ?? '';

  const resetVideoTracking = useCallback(() => {
    videoTrackerRef.current.selectVideo(null);
    selectedVideoRef.current = null;
    setSelectedVideo(null);
    setVideoTrackerSnapshot(videoTrackerRef.current.getSnapshot());
    setServerVideoSnapshot(null);
  }, []);

  // Reset selected video whenever the signed-in user or active lesson changes so progress never leaks across lessons/accounts.
  useEffect(() => {
    resetVideoTracking();
  }, [activeLesson.id, resetVideoTracking, user?.id]);

  useEffect(() => {
    const controller = new AcademyStudySessionController(
      {
        start: (ctx, options) =>
          apiRequest<SessionStartResponse>(
            `/api/academy/lessons/${encodeURIComponent(ctx.lessonId)}/session/start`,
            {
              method: 'POST',
              body: JSON.stringify({
                ...(ctx.planId ? { planId: ctx.planId } : {}),
                ...(options?.videoId ? { videoId: options.videoId } : {}),
              }),
            },
          ),
        heartbeat: (ctx, req) =>
          apiRequest<SessionHeartbeatResponse>(
            `/api/academy/lessons/${encodeURIComponent(ctx.lessonId)}/session/heartbeat`,
            {
              method: 'POST',
              keepalive: Boolean(req.keepalive),
              body: JSON.stringify({
                sessionId: req.sessionId,
                active: req.active,
                ...(req.pauseAfterFlush ? { pauseAfterFlush: true } : {}),
                ...(req.videoId
                  ? {
                      videoId: req.videoId,
                      videoWatchedSeconds: req.videoWatchedSeconds ?? 0,
                    }
                  : {}),
                idempotencyKey: req.idempotencyKey,
              }),
            },
          ),
        close: (ctx, req) =>
          apiRequest<SessionCloseResponse>(
            `/api/academy/lessons/${encodeURIComponent(ctx.lessonId)}/session/close`,
            {
              method: 'POST',
              keepalive: Boolean(req.keepalive),
              body: JSON.stringify({
                sessionId: req.sessionId,
                ...(req.flushActive ? { flushActive: true } : {}),
                ...(req.videoId
                  ? {
                      videoId: req.videoId,
                      videoWatchedSeconds: req.videoWatchedSeconds ?? 0,
                    }
                  : {}),
                ...(req.idempotencyKey ? { idempotencyKey: req.idempotencyKey } : {}),
              }),
            },
          ),
      },
      {
        isDocumentVisible: () => document.visibilityState === 'visible',
        getVideoEvidence: () => {
          if (activeChamberRef.current !== 'theatre' || !selectedVideoRef.current) return null;
          return videoTrackerRef.current.getEvidence();
        },
        onProgress: (progressUserId, progressLessonId, updatedProgress) => {
          if (signedInUserIdRef.current !== progressUserId) return;
          setProgress((prev) => ({ ...prev, [progressLessonId]: updatedProgress }));
        },
        onVideoSnapshot: (snapshotUserId, _snapshotLessonId, snapshot) => {
          if (signedInUserIdRef.current !== snapshotUserId) return;
          if (!selectedVideoRef.current || snapshot.videoId !== selectedVideoRef.current.videoId) return;
          setServerVideoSnapshot(snapshot);
        },
        onTrackingChange: (snapshot) => {
          setTrackingSnapshot(snapshot);
        },
      },
    );
    sessionControllerRef.current = controller;

    const handleVisibilityChange = () => {
      const visible = document.visibilityState === 'visible';
      videoTrackerRef.current.setDocumentVisible(visible, Date.now());
      setVideoTrackerSnapshot(videoTrackerRef.current.getSnapshot());
      void controller.handleVisibilityChange(visible);
    };
    const handlePageHide = () => {
      void controller.flushAndClose({ keepalive: true });
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('pagehide', handlePageHide);

    const interval = window.setInterval(() => {
      void controller.tick();
    }, 45_000);

    return () => {
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('pagehide', handlePageHide);
      void controller.flushAndClose({ keepalive: true });
      if (sessionControllerRef.current === controller) {
        sessionControllerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    const controller = sessionControllerRef.current;
    if (!controller) return;
    const nextContext: StudySessionContext | null =
      signedIn && user?.id && isStudyContext && activeLessonUnlocked && activeLesson.id !== EMPTY_ACADEMY_LESSON.id
        ? { userId: user.id, planId: activePlanId, lessonId: activeLesson.id }
        : null;
    void controller.setContext(nextContext);
  }, [activeLesson.id, activeLessonUnlocked, activePlanId, isStudyContext, signedIn, user?.id]);

  const handleSelectVideo = useCallback((video: YoutubeVideoItem) => {
    if (selectedVideoRef.current?.videoId === video.videoId) return;
    videoTrackerRef.current.selectVideo(video.videoId);
    selectedVideoRef.current = video;
    setSelectedVideo(video);
    setServerVideoSnapshot(null);
    setVideoTrackerSnapshot(videoTrackerRef.current.getSnapshot());
    // Reset server-side video progress immediately when switching videos within an existing session.
    void sessionControllerRef.current?.flushVideoEvidence({ videoId: video.videoId, videoWatchedSeconds: 0 });
  }, []);

  const handleCloseVideo = useCallback(() => {
    // Flush earned active time for the closing video before clearing selectedVideoRef.
    if (activeChamberRef.current === 'theatre' && selectedVideoRef.current) {
      void sessionControllerRef.current?.flushAndClose({ keepalive: true });
    }
    resetVideoTracking();
  }, [resetVideoTracking]);

  const handlePlayerMessage = useCallback((msg: ParsedYoutubeMessage) => {
    const tracker = videoTrackerRef.current;
    const prevSnap = tracker.getSnapshot();
    const { shouldFlush, stateChanged } = tracker.applyMessage(msg, Date.now());
    const nextSnap = tracker.getSnapshot();
    if (
      stateChanged ||
      nextSnap.uniqueWatchedSeconds !== prevSnap.uniqueWatchedSeconds ||
      nextSnap.seekDetected !== prevSnap.seekDetected ||
      nextSnap.errorCode !== prevSnap.errorCode
    ) {
      setVideoTrackerSnapshot(nextSnap);
    }
    if (shouldFlush) {
      void sessionControllerRef.current?.flushVideoEvidence();
    }
  }, []);

  // Reconcile selectedTrackId and selectedLessonId strictly against the active plan.
  useEffect(() => {
    const reconciled = reconcilePlanSelection(planTracks, selectedTrackId, selectedLessonId);
    if (reconciled.changed) {
      setSelectedTrackId(reconciled.trackId);
      setSelectedLessonId(reconciled.lessonId);
      syncSelectionParams(reconciled.trackId, reconciled.lessonId);
    }
  }, [planTracks, selectedLessonId, selectedTrackId, syncSelectionParams]);

  useEffect(() => {
    if (activeChamber === 'theatre') {
      const q = activeLesson.videoSearchQuery || videoQueryInput;
      setVideoQueryInput(q);
      void loadVideos(q);
    }
    // Intentionally scoped to chamber switch so typing doesn't spam API
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeChamber]);

  // Step lessons with Alt+ArrowLeft / Alt+ArrowRight
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.altKey && (e.key === 'ArrowRight' || e.key === 'ArrowLeft')) {
        const idx = activeTrack.lessons.findIndex((l) => l.id === activeLesson.id);
        if (idx === -1) return;
        e.preventDefault();
        const nextIdx = e.key === 'ArrowRight' ? idx + 1 : idx - 1;
        if (nextIdx >= 0 && nextIdx < activeTrack.lessons.length) {
          const nextLesson = activeTrack.lessons[nextIdx];
          const blockedBy = getUnmetPrerequisites(nextLesson, progress);
          if (blockedBy.length === 0) {
            setSelectedLessonId(nextLesson.id);
            setErrorBanner(null);
          } else {
            const titles = blockedBy.map((id) =>
              planTracks.flatMap((track) => track.lessons).find((lesson) => lesson.id === id)?.title ?? id,
            );
            setErrorBanner('Complete these prerequisite lessons first: ' + titles.join(', '));
          }
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeLesson.id, activeTrack.lessons, planTracks, progress]);

  const goChamber = (id: AcademyChamberId, trackIdOverride?: string, lessonIdOverride?: string) => {
    const nextParams = new URLSearchParams();
    const tId = trackIdOverride ?? selectedTrackId;
    const lId = lessonIdOverride ?? selectedLessonId;
    if (tId) nextParams.set('track', tId);
    if (lId) nextParams.set('lesson', lId);
    const qs = nextParams.toString();
    const base = id === 'entrance' ? '/academy' : `/academy/${id}`;
    navigate(qs ? `${base}?${qs}` : base);
  };

  const openLesson = (lessonId: string, chamberTarget: AcademyChamberId = 'languages') => {
    const generatedTrack = planTracks.find((track) => track.lessons.some((lesson) => lesson.id === lessonId));
    const lesson = generatedTrack?.lessons.find((item) => item.id === lessonId);
    if (!generatedTrack || !lesson) return;
    const blockedBy = unmetPrerequisiteIds(lesson);
    if (blockedBy.length > 0) {
      setErrorBanner('Complete these prerequisite lessons first: ' + prerequisiteTitles(blockedBy).join(', '));
      return;
    }
    setSelectedTrackId(generatedTrack.id);
    setSelectedLessonId(lesson.id);
    setErrorBanner(null);
    goChamber(chamberTarget, generatedTrack.id, lesson.id);
  };

  const handleSavePreferences = async (payload: OnboardingProfilePayload): Promise<boolean> => {
    const reqEpoch = accountEpochRef.current;
    const reqUserId = signedInUserIdRef.current;
    if (!reqUserId || saveProfileInFlightRef.current || generatePlanInFlightRef.current) return false;
    saveProfileInFlightRef.current = true;
    const { controller, done } = trackMutationAbort();
    setProfileSaveState('saving');
    setProfileSaveMessage(null);
    setProfileSaveError(null);
    setGenerationError(null);
    setErrorBanner(null);
    try {
      const res = await apiRequest<{ profile: LearnerProfile }>('/api/academy/profile', {
        method: 'PUT',
        signal: controller.signal,
        body: JSON.stringify(payload),
      });
      if (
        reqEpoch !== accountEpochRef.current ||
        signedInUserIdRef.current !== reqUserId ||
        controller.signal.aborted
      ) {
        return false;
      }
      if (res.profile && (!res.profile.userId || res.profile.userId === reqUserId)) {
        setProfile(res.profile);
      }
      setProfileSaveState('saved');
      setProfileSaveMessage(
        generatedPlan
          ? `Preferences saved. Active plan v${generatedPlan.version} was kept unchanged; generate a new plan when you want to apply these settings.`
          : 'Preferences saved. Generate your AI learning plan when you are ready.',
      );
      return true;
    } catch (error) {
      if (
        reqEpoch !== accountEpochRef.current ||
        signedInUserIdRef.current !== reqUserId ||
        controller.signal.aborted ||
        isAbortError(error)
      ) {
        return false;
      }
      const classified = classifyAcademyApiError(error);
      setProfileSaveState('error');
      setProfileSaveError(classified.message);
      setErrorBanner(classified.message);
      return false;
    } finally {
      done();
      if (reqEpoch === accountEpochRef.current) {
        saveProfileInFlightRef.current = false;
      }
    }
  };

  const handleCancelGeneratePlan = (): void => {
    if (!generatePlanAbortRef.current) return;
    generatePlanAbortRef.current.abort();
    generatePlanAbortRef.current = null;
    generatePlanInFlightRef.current = false;
    setGenerationState('idle');
    setGenerationError(null);
  };

  const handleGeneratePlan = async (options: {
    saveFirst: boolean;
    profilePayload: OnboardingProfilePayload;
    focus: string;
  }): Promise<void> => {
    const reqEpoch = accountEpochRef.current;
    const reqUserId = signedInUserIdRef.current;
    if (!reqUserId || generatePlanInFlightRef.current || saveProfileInFlightRef.current) return;
    generatePlanInFlightRef.current = true;
    const { controller, done } = trackMutationAbort();
    generatePlanAbortRef.current = controller;
    setProfileSaveError(null);
    setGenerationError(null);
    setErrorBanner(null);
    try {
      if (options.saveFirst) {
        setGenerationState('saving_profile');
        const profileRes = await apiRequest<{ profile: LearnerProfile }>('/api/academy/profile', {
          method: 'PUT',
          signal: controller.signal,
          body: JSON.stringify(options.profilePayload),
        });
        if (
          reqEpoch !== accountEpochRef.current ||
          signedInUserIdRef.current !== reqUserId ||
          controller.signal.aborted
        ) {
          return;
        }
        if (profileRes.profile && (!profileRes.profile.userId || profileRes.profile.userId === reqUserId)) {
          setProfile(profileRes.profile);
        }
        setProfileSaveState('saved');
        setProfileSaveMessage('Preferences saved.');
      }

      setGenerationState('generating_plan');
      const result = await apiRequest<{ plan: AcademyGeneratedPlan; statusNote: string | null }>('/api/academy/plan/generate', {
        method: 'POST',
        signal: controller.signal,
        body: JSON.stringify({ focus: options.focus }),
      });
      if (
        reqEpoch !== accountEpochRef.current ||
        signedInUserIdRef.current !== reqUserId ||
        controller.signal.aborted
      ) {
        return;
      }

      void sessionControllerRef.current?.flushAndClose();
      setGeneratedPlan(result.plan);
      setPlanTracks(result.plan.tracks);
      setOverviewViewState(result.plan.tracks.length > 0 ? 'success' : 'empty');
      setGenerationState('succeeded');
      setProfileSaveMessage(null);
      const firstTrack = result.plan.tracks[0];
      if (firstTrack && firstTrack.lessons[0]) {
        setSelectedTrackId(firstTrack.id);
        setSelectedLessonId(firstTrack.lessons[0].id);
        selectedTrackIdRef.current = firstTrack.id;
        selectedLessonIdRef.current = firstTrack.lessons[0].id;
        // Navigate immediately without blocking on secondary overview refresh.
        goChamber('languages', firstTrack.id, firstTrack.lessons[0].id);
      } else {
        setSelectedTrackId('');
        setSelectedLessonId('');
        selectedTrackIdRef.current = '';
        selectedLessonIdRef.current = '';
        goChamber('languages');
      }
      // Refresh secondary overview stats/recommendations and version history in the background.
      void loadOverview({ background: true });
      void loadPlanHistory();
    } catch (error) {
      if (
        reqEpoch !== accountEpochRef.current ||
        signedInUserIdRef.current !== reqUserId ||
        controller.signal.aborted ||
        isAbortError(error)
      ) {
        return;
      }
      const classified = classifyAcademyApiError(error);
      setGenerationState('failed');
      setGenerationError(classified.message);
      setErrorBanner(classified.message);
    } finally {
      done();
      if (generatePlanAbortRef.current === controller) {
        generatePlanAbortRef.current = null;
        generatePlanInFlightRef.current = false;
      }
    }
  };

  const handleRestorePlan = async (planId: string): Promise<void> => {
    const reqEpoch = accountEpochRef.current;
    const reqUserId = signedInUserIdRef.current;
    if (!reqUserId) return;
    const { controller, done } = trackMutationAbort();
    setRestoringPlanId(planId);
    setRestoreError(null);
    setRestoreMessage(null);
    setErrorBanner(null);
    try {
      const result = await apiRequest<AcademyPlanRestoreResponse>(
        `/api/academy/plan/${encodeURIComponent(planId)}/restore`,
        {
          method: 'POST',
          signal: controller.signal,
        },
      );
      if (
        reqEpoch !== accountEpochRef.current ||
        signedInUserIdRef.current !== reqUserId ||
        controller.signal.aborted
      ) {
        return;
      }
      void sessionControllerRef.current?.flushAndClose();
      resetVideoTracking();
      setGeneratedPlan(result.plan);
      setPlanTracks(result.plan.tracks);
      setOverviewViewState(result.plan.tracks.length > 0 ? 'success' : 'empty');
      handleCloseInspectPlan();
      const reconciled = reconcilePlanSelection(result.plan.tracks, '', '');
      setSelectedTrackId(reconciled.trackId);
      setSelectedLessonId(reconciled.lessonId);
      selectedTrackIdRef.current = reconciled.trackId;
      selectedLessonIdRef.current = reconciled.lessonId;
      syncSelectionParams(reconciled.trackId, reconciled.lessonId);
      setRestoreMessage(result.message);
      void loadOverview({ background: true });
      void loadPlanHistory();
    } catch (error) {
      if (
        reqEpoch !== accountEpochRef.current ||
        signedInUserIdRef.current !== reqUserId ||
        controller.signal.aborted ||
        isAbortError(error)
      ) {
        return;
      }
      const classified = classifyAcademyApiError(error);
      setRestoreError(classified.message);
      setErrorBanner(classified.message);
    } finally {
      done();
      if (reqEpoch === accountEpochRef.current && signedInUserIdRef.current === reqUserId) {
        setRestoringPlanId(null);
      }
    }
  };

  const handleSubmitSolution = async (payload: {
    lessonId: string;
    submissionKind?: 'exercise' | 'checkpoint';
    codeOrAnswer: string;
    mcqSelectedIndex?: number;
    checkpointAnswers?: Array<{ questionId: string; selectedIndex: number }>;
    hintsUsed: number;
  }): Promise<AcademyLabSubmitOutcome> => {
    const reqEpoch = accountEpochRef.current;
    const reqUserId = signedInUserIdRef.current;
    if (!reqUserId) {
      return { error: 'Authentication is required. Sign in to submit your work.' };
    }
    const { controller, done } = trackMutationAbort();
    try {
      const isCheckpoint = payload.submissionKind === 'checkpoint';
      const sanitizedPayload = isCheckpoint
        ? {
            lessonId: payload.lessonId,
            submissionKind: 'checkpoint' as const,
            codeOrAnswer: '',
            checkpointAnswers: payload.checkpointAnswers ?? [],
            hintsUsed: payload.hintsUsed,
          }
        : activeLesson.exercise.kind === 'mcq'
          ? {
              lessonId: payload.lessonId,
              submissionKind: 'exercise' as const,
              codeOrAnswer: payload.codeOrAnswer,
              mcqSelectedIndex: payload.mcqSelectedIndex,
              hintsUsed: payload.hintsUsed,
            }
          : {
              lessonId: payload.lessonId,
              submissionKind: 'exercise' as const,
              codeOrAnswer: payload.codeOrAnswer,
              hintsUsed: payload.hintsUsed,
            };
      const res = await apiRequest<{
        submission: AcademySubmissionFeedback;
        submissionKind?: 'exercise' | 'checkpoint';
        verificationStatus?: AssessmentFeedbackState;
        checkpointResult?: AcademyCheckpointGradeResult;
        checkpointRetry?: AcademyCheckpointRetryState | null;
        progress: LessonProgressRecord;
        mastery: Record<string, ConceptMasteryRecord>;
      }>('/api/academy/submissions', {
        method: 'POST',
        signal: controller.signal,
        body: JSON.stringify(sanitizedPayload),
      });
      if (
        reqEpoch !== accountEpochRef.current ||
        signedInUserIdRef.current !== reqUserId ||
        controller.signal.aborted
      ) {
        return { ignored: true };
      }
      setProgress((prev) => ({ ...prev, [payload.lessonId]: res.progress }));
      setMastery(res.mastery);
      if (res.checkpointRetry) {
        setCheckpointRetries((prev) => ({ ...prev, [payload.lessonId]: res.checkpointRetry! }));
      }
      void loadOverview({ background: true });
      return {
        submission: {
          ...res.submission,
          submissionKind: res.submissionKind ?? res.submission.submissionKind,
          verificationStatus: res.verificationStatus ?? res.submission.verificationStatus,
          checkpointResult: res.checkpointResult ?? res.submission.checkpointResult,
          checkpointRetry: res.checkpointRetry ?? res.submission.checkpointRetry,
        },
        submissionKind: res.submissionKind,
        verificationStatus: res.verificationStatus,
        checkpointResult: res.checkpointResult,
        checkpointRetry: res.checkpointRetry,
      };
    } catch (error) {
      if (
        reqEpoch !== accountEpochRef.current ||
        signedInUserIdRef.current !== reqUserId ||
        controller.signal.aborted ||
        isAbortError(error)
      ) {
        return { ignored: true };
      }
      const classified = classifyAcademyApiError(error);
      if (classified.kind === 'rate_limited') {
        void loadOverview({ background: true });
      }
      return { error: classified.message };
    } finally {
      done();
    }
  };

  const handleAskMentor = async (payload: {
    mode: 'explain' | 'step_by_step' | 'debug' | 'line_by_line' | 'hint' | 'review';
    prompt: string;
    code?: string;
    lessonId?: string | null;
  }): Promise<AcademyMentorAskResult> => {
    const reqEpoch = accountEpochRef.current;
    const reqUserId = signedInUserIdRef.current;
    if (!reqUserId) {
      return { ok: false, error: 'Authentication is required. Sign in to ask the AI Mentor.' };
    }
    const { controller, done } = trackMutationAbort();
    try {
      const res = await apiRequest<{
        userMessage: MentorMessageRecord;
        assistantMessage: MentorMessageRecord;
        statusNote: string | null;
      }>('/api/academy/mentor/ask', {
        method: 'POST',
        signal: controller.signal,
        body: JSON.stringify(payload),
      });
      if (
        reqEpoch !== accountEpochRef.current ||
        signedInUserIdRef.current !== reqUserId ||
        controller.signal.aborted
      ) {
        return { ok: false, ignored: true };
      }
      setMentorMessages((prev) => mergeMentorMessages(prev, [res.userMessage, res.assistantMessage]));
      if (res.assistantMessage.isLiveAi) {
        setMentorLiveConfirmed(true);
        setMentorLastReplyFallback(false);
      } else if (status.aiConfigured) {
        setMentorLastReplyFallback(true);
      }
      setMentorLastStatusNote(res.statusNote ?? null);
      return { ok: true, statusNote: res.statusNote };
    } catch (error) {
      if (
        reqEpoch !== accountEpochRef.current ||
        signedInUserIdRef.current !== reqUserId ||
        controller.signal.aborted ||
        isAbortError(error)
      ) {
        return { ok: false, ignored: true };
      }
      return { ok: false, error: classifyAcademyApiError(error).message };
    } finally {
      done();
    }
  };

  const currentIdx = activeTrack.lessons.findIndex((l) => l.id === activeLesson.id);
  const filteredArchTopics = useMemo(
    () =>
      archCategory === 'all'
        ? ACADEMY_ARCHITECTURE_TOPICS
        : ACADEMY_ARCHITECTURE_TOPICS.filter((a) => a.category === archCategory),
    [archCategory],
  );

  const libraryItems = useMemo(() => {
    const q = libraryFilter.trim().toLowerCase();
    const items = [
      ...planTracks.flatMap((t) =>
        t.lessons.map((l) => ({
          id: l.id,
          kind: 'Lesson',
          label: `${t.name}: ${l.title}`,
          summary: l.explanation,
          action: () => openLesson(l.id, 'languages'),
        })),
      ),
      ...ACADEMY_ARCHITECTURE_TOPICS.map((a) => ({
        id: a.id,
        kind: 'Architecture',
        label: a.title,
        summary: a.whyItExists,
        action: () => {
          setSelectedArchId(a.id);
          goChamber('architecture');
        },
      })),
    ];
    if (!q) return items.slice(0, 18);
    return items.filter((it) => `${it.label} ${it.summary}`.toLowerCase().includes(q)).slice(0, 24);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [libraryFilter, planTracks, progress]);

  const activeGoal = getGoalById(profile?.goalId ?? 'python-zero');
  const displayTracks = planTracks;
  const activeArtifact = useMemo(() => getChamberArtifactSpec(activeChamber), [activeChamber]);

  return (
    <div
      className="mx-auto w-full max-w-[1280px] px-4 sm:px-7 pt-6 sm:pt-8 pb-12 space-y-6"
      data-testid="academy-illustrated-stage"
      data-active-chamber={activeChamber}
    >
      {/* Carved Wall Frieze Signage & Recessed Arched Artifact Alcove */}
      <header className="relative pb-6 border-b-2 border-[var(--sketch-outline)]/22">
        <div className="flex flex-col-reverse sm:flex-row sm:items-end justify-between gap-6">
          <div className="min-w-0 flex-1 space-y-2.5">
            <div className="inline-flex flex-wrap items-center gap-2.5 pb-1 border-b border-[var(--sketch-outline)]/25 font-mono text-[10px] font-bold uppercase tracking-[0.14em]">
              <span
                aria-hidden="true"
                className="w-1.5 h-1.5 rounded-full border border-[var(--sketch-outline)]/50"
                style={{ backgroundColor: '#c9834b' }}
              />
              <span style={{ color: activeArtifact.primaryColorHex }}>
                Wing {activeChamberMeta.index}
              </span>
              <span className="text-ink-muted">/</span>
              <span className="text-ink-muted">The Academy</span>
              <span className="text-ink-muted">·</span>
              <span className="text-ink-muted">{activeGoal.title}</span>
            </div>

            <h1 className="font-display text-3xl sm:text-[38px] font-bold tracking-[-0.03em] text-ink leading-[1.06]">
              {activeChamberMeta.label}
            </h1>
            <p className="text-[13.5px] leading-relaxed text-ink-secondary max-w-[60ch]">
              {activeChamberMeta.architecturalIdentity}
            </p>
          </div>

          {/* Arched Architectural Wall Niche with Grounded Timber Pedestal holding the live 3D artifact */}
          <div className="relative self-center sm:self-auto shrink-0 flex flex-col items-center">
            <div className="relative px-3 pt-3 pb-1 rounded-t-[96px] border-t-2 border-x-2 border-[var(--sketch-outline)]/28 bg-[var(--bg-secondary)]/55 flex flex-col items-center">
              <LazyIllustratedArtifactViewport
                spec={activeArtifact}
                size={Math.min(168, artifactSize)}
                label={`${activeArtifact.title} — drag to rotate`}
              />
            </div>
            <div className="w-[calc(100%+18px)] h-[10px] bg-[#b88d63]/75 dark:bg-[#6e523a] border-y-2 border-[var(--sketch-outline)]/40" />
            <span className="mt-1.5 font-mono text-[9.5px] font-semibold uppercase tracking-[0.12em] text-ink-muted text-center">
              {activeArtifact.title}
            </span>
          </div>
        </div>
      </header>

      {/* 10 Recessed Arched Architectural Doorways — Chambers built directly into the room wall */}
      <nav
        aria-label="Academy chamber doorways"
        className="flex items-end gap-1 overflow-x-auto no-scrollbar lg:grid lg:grid-cols-10 lg:overflow-visible border-b-2 border-[var(--sketch-outline)]/32 pt-2"
      >
        {ACADEMY_CHAMBERS.map((ch) => {
          const active = ch.id === activeChamber;
          const art = getChamberArtifactSpec(ch.id);
          return (
            <button
              key={ch.id}
              type="button"
              onClick={() => goChamber(ch.id)}
              aria-current={active ? 'page' : undefined}
              title={ch.label}
              className={`group shrink-0 lg:min-w-0 min-h-[54px] px-2.5 lg:px-1 pt-2.5 pb-2 rounded-t-[16px] border-t-2 border-x-2 flex flex-col items-center justify-end gap-1 cursor-pointer transition-all focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent ${
                active
                  ? 'bg-canvas border-[var(--sketch-outline)]/50 -mb-[2px] pb-[10px] text-ink font-bold z-10'
                  : 'bg-[var(--bg-secondary)]/45 border-[var(--sketch-outline)]/18 hover:border-[var(--sketch-outline)]/40 hover:bg-[var(--bg-secondary)]/80 text-ink-secondary hover:text-ink'
              }`}
            >
              <span
                aria-hidden="true"
                className="font-mono text-[8.5px] font-bold tracking-[0.08em]"
                style={{ color: active ? art.primaryColorHex : undefined }}
              >
                {ch.index}
              </span>
              <span className="inline-flex flex-col lg:items-center sm:flex-row lg:flex-col items-center gap-0.5 lg:gap-0.5 max-w-full">
                <IllustratedSketchEmblem
                  kind={art.artifactKind}
                  color={art.primaryColorHex}
                  secondary={art.secondaryColorHex}
                  className="h-3.5 w-3.5 shrink-0"
                />
                <span className="text-[10.5px] lg:text-[9.5px] leading-tight whitespace-nowrap truncate max-w-full">{ch.shortLabel}</span>
              </span>
            </button>
          );
        })}
      </nav>

      {errorBanner && (
        <p role="alert" className="border-b border-amber pb-2.5 text-xs font-medium text-amber">
          {errorBanner}
        </p>
      )}

      {isStudyContext &&
        activeLessonUnlocked &&
        (trackingSnapshot.state === 'error' || trackingSnapshot.state === 'expired') &&
        trackingSnapshot.message && (
          <div
            role="status"
            aria-live="polite"
            className="flex flex-wrap items-center justify-between gap-2 border-b border-line py-2 text-xs text-ink-secondary"
          >
            <span>{trackingSnapshot.message}</span>
            {trackingSnapshot.retryable && (
              <button
                type="button"
                onClick={() => void sessionControllerRef.current?.retry()}
                className="min-h-[30px] shrink-0 border-b border-accent text-xs font-bold text-accent hover:text-ink cursor-pointer"
              >
                Retry tracking
              </button>
            )}
          </div>
        )}

      {/* 01 — Grand Entrance */}
      {activeChamber === 'entrance' && (
        <div className="space-y-6">
          {/* Environmental Progress Bookshelf & Brass Graduated Barometer */}
          <div className="space-y-2.5 pt-1 pb-5 border-b border-line">
            <div className="flex flex-wrap items-end justify-between gap-3">
              <div className="space-y-0.5">
                <p className="font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-ink-muted">
                  Curriculum Shelf · {activeGoal.title}
                </p>
                <p className="font-display text-base font-bold text-ink tabular-nums">
                  {displayedCompletion.completedLessons} of {displayedCompletion.totalPlanLessons} volumes shelved ({displayedCompletion.overallCompletionPct}%)
                </p>
              </div>
              <span className="font-mono text-[10px] uppercase tracking-[0.1em] text-accent font-semibold">
                AI: {status.aiConfigured ? `${status.aiProviderLabel}${status.aiModel ? ` · ${status.aiModel}` : ''}` : 'Not configured'}
              </span>
            </div>

            {displayedCompletion.uncompletableLegacyLessons > 0 && (
              <p className="border-y border-amber/50 bg-amber/10 px-3 py-2 text-xs text-ink-secondary">
                {displayedCompletion.uncompletableLegacyLessons} lesson{displayedCompletion.uncompletableLegacyLessons === 1 ? '' : 's'} in your saved plan come from a legacy format without a server-verifiable checkpoint. Regenerate your plan below to add completion checkpoints to every lesson.
              </p>
            )}

            {/* Physical wooden shelf holding upright book volumes representing lessons */}
            <div className="pt-2">
              <div className="flex items-end gap-1 min-h-[44px] px-2 pb-0 overflow-x-auto no-scrollbar">
                {(() => {
                  const allLessons = planTracks.flatMap((t) => t.lessons);
                  const slots = allLessons.length > 0 ? allLessons.slice(0, 24) : Array.from({ length: 12 }, (_, i) => ({ id: `slot-${i}`, title: `Future volume ${i + 1}` }));
                  const bookPalette = ['#4f46b8', '#2d7d76', '#c76f2d', '#6ca875', '#8f74b8', '#5c6f91'];
                  return slots.map((slot, i) => {
                    const st = progress[slot.id]?.status;
                    const done = st === 'completed';
                    const active = st === 'in_progress';
                    const h = 24 + ((i * 7) % 14);
                    const color = done ? bookPalette[i % bookPalette.length] : active ? '#c9834b' : 'transparent';
                    return (
                      <div
                        key={slot.id}
                        title={`${slot.title}${done ? ' (Completed)' : active ? ' (Reading)' : ''}`}
                        className="shrink-0 w-[16px] rounded-t-[2px] border border-[var(--sketch-outline)]/45 dark:border-[#a7a0c2]/45 transition-all"
                        style={{
                          height: `${h}px`,
                          backgroundColor: color,
                          opacity: done ? 1 : active ? 0.85 : 0.42,
                        }}
                      />
                    );
                  });
                })()}
              </div>
              {/* Timber bookshelf plank with graduated brass vernier bar inlaid underneath */}
              <div className="relative h-[10px] bg-[#b88d63]/75 dark:bg-[#6e523a] border-y-2 border-[var(--sketch-outline)]/40 overflow-hidden">
                <div
                  className="h-full bg-accent transition-all duration-500"
                  style={{ width: `${Math.max(0, Math.min(100, displayedCompletion.overallCompletionPct))}%` }}
                />
              </div>
              <div className="mt-1 flex justify-between font-mono text-[9px] text-ink-muted tabular-nums">
                <span>0%</span>
                <span>25%</span>
                <span>50%</span>
                <span>75%</span>
                <span>100%</span>
              </div>
            </div>
          </div>

          {generatedPlan && (
            <div className="border-b border-line pb-5 text-xs">
              <p className="font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-accent">
                Your AI-authored curriculum · v{generatedPlan.version}
              </p>
              <h2 className="mt-1 font-display text-lg font-bold text-ink">{generatedPlan.title}</h2>
              <p className="mt-1.5 text-ink-secondary leading-relaxed max-w-[65ch]">{generatedPlan.summary}</p>
              <p className="mt-2 font-mono text-[11px] font-medium text-ink-muted">
                Outcome: {generatedPlan.targetOutcome} · {generatedPlan.estimatedWeeks} weeks · {planTracks.reduce((sum, track) => sum + track.lessons.length, 0)} lessons
              </p>
            </div>
          )}

          {generatedPlan && displayedCompletion.nextLessonId && (
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-line pb-5">
              <div>
                <p className="font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-accent">
                  Recommended Next Step
                </p>
                <p className="mt-0.5 font-display text-base font-bold text-ink">
                  {planTracks.flatMap((track) => track.lessons).find((lesson) => lesson.id === displayedCompletion.nextLessonId)?.title ?? displayedCompletion.nextLessonId}
                </p>
                <p className="text-xs text-ink-secondary mt-0.5">{displayedCompletion.nextLessonReason}</p>
              </div>
              <button
                type="button"
                onClick={() => openLesson(displayedCompletion.nextLessonId!, 'languages')}
                className="min-h-[40px] rounded shrink-0 bg-accent-solid hover:bg-accent-solid-hover px-4 text-xs font-bold text-white cursor-pointer"
              >
                Open Lesson
              </button>
            </div>
          )}

          <Suspense fallback={<p className="py-3 text-xs font-mono text-ink-muted">Loading onboarding…</p>}>
            <AcademyOnboarding
              key={getOnboardingFormKey(currentUserId, profile)}
              userId={currentUserId}
              profile={profile}
              activePlan={generatedPlan}
              signedIn={signedIn}
              saveState={profileSaveState}
              saveMessage={profileSaveMessage}
              saveError={profileSaveError}
              generationState={generationState}
              generationError={generationError}
              onSavePreferences={handleSavePreferences}
              onGeneratePlan={handleGeneratePlan}
              onCancelGenerate={handleCancelGeneratePlan}
            />
          </Suspense>

          <AcademyPlanHistory
            key={currentUserId ?? 'anon'}
            signedIn={signedIn}
            historyState={historyState}
            historyError={historyError}
            plans={planHistory}
            inspectingPlanId={inspectingPlanId}
            inspectedPlan={inspectedPlan}
            inspectError={inspectError}
            restoringPlanId={restoringPlanId}
            restoreMessage={restoreMessage}
            restoreError={restoreError}
            onRefresh={() => void loadPlanHistory()}
            onInspect={(planId) => void handleInspectPlan(planId)}
            onCloseInspect={handleCloseInspectPlan}
            onRestore={handleRestorePlan}
          />
        </div>
      )}

      {/* 02 — Language Atrium */}
      {activeChamber === 'languages' && (
        <div className="space-y-6">
          {overviewViewState === 'loading' ? (
            <p className="py-4 text-xs font-mono text-ink-muted">Loading your curriculum…</p>
          ) : overviewViewState === 'unauthorized' ? (
            <p className="py-4 text-xs text-ink-secondary">Sign in to load your personalized Academy curriculum.</p>
          ) : displayTracks.length === 0 ? (
            <p className="py-4 text-xs text-ink-secondary max-w-[60ch]">
              {overviewViewState === 'unavailable' || overviewViewState === 'provider_error'
                ? 'Curriculum service is currently unavailable. Refresh to try again.'
                : 'No AI-generated curriculum yet. Open the Grand Entrance and generate your personalized plan first.'}
            </p>
          ) : (
            <>
              <div className="flex flex-wrap gap-x-5 gap-y-1 border-b border-line pb-1">
                {displayTracks.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => {
                      setSelectedTrackId(t.id);
                      setSelectedLessonId(t.lessons[0].id);
                      syncSelectionParams(t.id, t.lessons[0].id);
                    }}
                    className={`min-h-[36px] pb-1 text-xs font-bold cursor-pointer border-b-2 transition-colors ${
                      t.id === activeTrack.id
                        ? 'border-accent text-accent'
                        : 'border-transparent text-ink-secondary hover:text-ink'
                    }`}
                  >
                    {t.name}
                  </button>
                ))}
              </div>

              <div className="space-y-3 border-b border-line pb-5">
                <div className="flex items-baseline justify-between gap-2">
                  <div>
                    <h2 className="font-display text-lg font-bold text-ink">{activeTrack.name}</h2>
                    <p className="text-[11px] font-medium text-ink-muted">{activeTrack.paradigm} · {activeTrack.ecosystem}</p>
                  </div>
                  <span className="font-mono text-[10px] font-bold uppercase text-accent">
                    {activeTrack.lessons.length} lessons
                  </span>
                </div>
                <p className="text-xs text-ink-secondary leading-relaxed max-w-[65ch]">{activeTrack.summary}</p>

                <div className="mt-2 max-h-48 overflow-y-auto divide-y divide-line border-t border-line">
                  {activeTrack.lessons.map((l) => {
                    const st = progress[l.id]?.status;
                    const active = l.id === activeLesson.id;
                    const blockedBy = unmetPrerequisiteIds(l);
                    const locked = blockedBy.length > 0;
                    const capability = resolveLessonCompletionCapability(l);
                    const isLegacyUncompletable = capability === 'uncompletable_legacy';
                    return (
                      <button
                        key={l.id}
                        type="button"
                        disabled={locked}
                        onClick={() => {
                          setSelectedLessonId(l.id);
                          syncSelectionParams(activeTrack.id, l.id);
                          setErrorBanner(null);
                        }}
                        title={
                          locked
                            ? 'Complete first: ' + prerequisiteTitles(blockedBy).join(', ')
                            : isLegacyUncompletable
                              ? `${l.title} (legacy format without completion checkpoint)`
                              : l.title
                        }
                        className={`flex w-full items-center justify-between gap-2 py-2.5 px-1 text-left text-xs disabled:cursor-not-allowed disabled:opacity-45 cursor-pointer transition-colors ${
                          active
                            ? 'text-accent font-bold'
                            : 'text-ink-secondary hover:text-ink'
                        }`}
                      >
                        <span className="truncate">
                          {String(l.order).padStart(2, '0')} · {l.title}
                        </span>
                        <span className={`shrink-0 font-mono text-[10px] font-semibold ${isLegacyUncompletable && !locked && st !== 'completed' ? 'text-amber' : 'text-ink-muted'}`}>
                          {locked
                            ? 'Locked'
                            : st === 'completed'
                              ? 'Done'
                              : isLegacyUncompletable
                                ? 'Legacy'
                                : st === 'in_progress'
                                  ? 'Active'
                                  : LEARNING_STAGE_LABEL[l.stage]}
                        </span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Open editorial lesson reader */}
              <article className="space-y-4 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-accent">
                    {LEARNING_STAGE_LABEL[activeLesson.stage]} · {activeLesson.estimatedMinutes} min
                  </span>
                  <div className="flex items-center gap-3">
                    <button
                      type="button"
                      disabled={currentIdx <= 0 || !lessonIsUnlocked(activeTrack.lessons[currentIdx - 1] ?? EMPTY_ACADEMY_LESSON)}
                      onClick={() => openLesson(activeTrack.lessons[currentIdx - 1].id, 'languages')}
                      className="inline-flex items-center gap-1 text-ink-secondary hover:text-ink disabled:opacity-35 cursor-pointer font-semibold"
                      aria-label="Previous lesson"
                    >
                      <ArrowLeft className="h-3.5 w-3.5" /> Prev
                    </button>
                    <button
                      type="button"
                      disabled={currentIdx >= activeTrack.lessons.length - 1 || !lessonIsUnlocked(activeTrack.lessons[currentIdx + 1] ?? EMPTY_ACADEMY_LESSON)}
                      onClick={() => openLesson(activeTrack.lessons[currentIdx + 1].id, 'languages')}
                      className="inline-flex items-center gap-1 text-ink-secondary hover:text-ink disabled:opacity-35 cursor-pointer font-semibold"
                      aria-label="Next lesson"
                    >
                      Next <ArrowRight className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>

                <h3 className="font-display text-xl font-bold tracking-[-0.02em] text-ink">{activeLesson.title}</h3>
                <p className="text-[13px] leading-relaxed text-ink-secondary max-w-[68ch]">{activeLesson.explanation}</p>

                <ul className="list-disc space-y-1.5 pl-4 text-ink-secondary max-w-[65ch]">
                  {activeLesson.objectives.map((o) => (
                    <li key={o}>{o}</li>
                  ))}
                </ul>

                {/* Classroom Chalkboard Slate framed in warm timber molding with chalk tray */}
                <div className="border-[6px] border-[#8c6745] dark:border-[#5e442c] bg-[#243d39] text-[#f5efe0] shadow-inner">
                  <div className="px-4 py-2 border-b border-[#f5efe0]/15 flex items-center justify-between gap-2">
                    <p className="font-mono text-[10px] font-semibold uppercase tracking-[0.1em] text-[#e8d9b5]">
                      {activeLesson.codeExample.title || 'Chalkboard Example'}
                    </p>
                    <span className="font-mono text-[9.5px] uppercase text-[#a8c4be]">
                      {activeLesson.codeExample.language || activeTrack.name}
                    </span>
                  </div>
                  <pre className="p-4 overflow-x-auto font-mono text-[11.5px] leading-relaxed text-[#f7f2e6]">
                    {activeLesson.codeExample.code}
                  </pre>
                  {/* Timber chalk ledge */}
                  <div className="h-[6px] bg-[#b88d63]/80 dark:bg-[#7a5a3c] border-t border-[#221c33]/40 flex items-center justify-end pr-6 gap-2">
                    <span className="w-6 h-[3px] bg-[#f5efe0]/85 rounded-full" aria-hidden="true" />
                    <span className="w-4 h-[3px] bg-[#f2d08f]/85 rounded-full" aria-hidden="true" />
                  </div>
                </div>

                <ol className="list-decimal space-y-1.5 pl-4 text-[12px] text-ink-secondary max-w-[65ch]">
                  {activeLesson.codeExample.walkthrough.map((w) => (
                    <li key={w}>{w}</li>
                  ))}
                </ol>

                <div className="flex flex-wrap items-center gap-x-5 gap-y-2 pt-2 border-t border-line">
                  <button
                    type="button"
                    onClick={() => goChamber('labs')}
                    className="min-h-[40px] rounded inline-flex items-center gap-1.5 bg-accent-solid hover:bg-accent-solid-hover px-4 text-xs font-bold text-white cursor-pointer"
                  >
                    <Code2 className="h-3.5 w-3.5" />
                    Practice in Lab
                  </button>
                  <button
                    type="button"
                    onClick={() => goChamber('mentor')}
                    className="min-h-[40px] border-b border-transparent hover:border-accent inline-flex items-center gap-1.5 text-xs font-bold text-ink hover:text-accent cursor-pointer"
                  >
                    <Compass className="h-3.5 w-3.5 text-accent" />
                    Ask AI Teacher
                  </button>
                  <button
                    type="button"
                    onClick={() => goChamber('theatre')}
                    className="min-h-[40px] border-b border-transparent hover:border-accent inline-flex items-center gap-1.5 text-xs font-bold text-ink hover:text-accent cursor-pointer"
                  >
                    <PlayCircle className="h-3.5 w-3.5 text-accent" />
                    Watch Video Lessons
                  </button>
                </div>
              </article>
            </>
          )}
        </div>
      )}

      {/* 03 — Architecture Hall */}
      {activeChamber === 'architecture' && (
        <div className="space-y-5">
          <div className="flex flex-wrap gap-x-5 gap-y-1 border-b border-line pb-1">
            {['all', 'paradigms', 'patterns', 'distributed', 'data_apis', 'systems', 'platform'].map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setArchCategory(cat)}
                className={`min-h-[34px] pb-1 font-mono text-[10.5px] font-bold uppercase cursor-pointer border-b-2 transition-colors ${
                  archCategory === cat
                    ? 'border-accent text-accent'
                    : 'border-transparent text-ink-secondary hover:text-ink'
                }`}
              >
                {cat.replace('_', ' ')}
              </button>
            ))}
          </div>

          <div className="grid max-h-44 grid-cols-1 sm:grid-cols-2 gap-x-6 divide-y sm:divide-y-0 overflow-y-auto">
            {filteredArchTopics.map((topic) => (
              <button
                key={topic.id}
                type="button"
                onClick={() => setSelectedArchId(topic.id)}
                className={`py-2 text-left text-xs border-b border-line cursor-pointer transition-colors ${
                  topic.id === activeArch.id
                    ? 'text-accent font-bold border-accent'
                    : 'text-ink-secondary hover:text-ink'
                }`}
              >
                {topic.title}
              </button>
            ))}
          </div>

          <Suspense fallback={<p className="py-3 text-xs font-mono text-ink-muted">Loading diagram…</p>}>
            <AcademyDiagram topic={activeArch} />
          </Suspense>

          <div className="space-y-4 text-xs">
            <div className="flex items-center gap-2">
              <Layers className="h-4 w-4 text-accent" />
              <h3 className="font-display text-lg font-bold text-ink">{activeArch.title}</h3>
            </div>
            <p className="text-[12.5px] leading-relaxed text-ink-secondary max-w-[68ch]">{activeArch.summary}</p>
            <div className="border-t border-line pt-3">
              <p className="font-mono text-[10px] font-bold uppercase text-accent">Why It Exists</p>
              <p className="mt-1 text-ink-secondary leading-relaxed max-w-[68ch]">{activeArch.whyItExists}</p>
            </div>
            <div className="grid grid-cols-1 gap-6 sm:grid-cols-2 sm:divide-x sm:divide-line border-t border-b border-line py-4">
              <div className="sm:pr-5">
                <p className="font-mono text-[10px] font-bold uppercase text-ok">Strengths</p>
                <ul className="mt-1.5 list-disc space-y-1 pl-4 text-ink-secondary">
                  {activeArch.tradeOffs.pros.map((p) => (
                    <li key={p}>{p}</li>
                  ))}
                </ul>
              </div>
              <div className="sm:pl-5">
                <p className="font-mono text-[10px] font-bold uppercase text-danger">Trade-offs</p>
                <ul className="mt-1.5 list-disc space-y-1 pl-4 text-ink-secondary">
                  {activeArch.tradeOffs.cons.map((c) => (
                    <li key={c}>{c}</li>
                  ))}
                </ul>
              </div>
            </div>
            <div>
              <p className="font-mono text-[10px] font-bold uppercase text-accent">Implementation Steps</p>
              <ol className="mt-1.5 list-decimal space-y-1 pl-4 text-ink-secondary max-w-[68ch]">
                {activeArch.implementationSteps.map((s) => (
                  <li key={s}>{s}</li>
                ))}
              </ol>
            </div>
            <p className="border-t border-line pt-3 font-semibold text-amber">
              Practical Project: {activeArch.practicalProject}
            </p>
          </div>
        </div>
      )}

      {/* 04 — Development Laboratories & 07 — Assignment Chambers */}
      {(activeChamber === 'labs' || activeChamber === 'assignments') && (
        <div className="space-y-4">
          <div className="flex flex-wrap items-center gap-4">
            <select
              aria-label="Select track"
              value={activeTrack.id}
              onChange={(e) => {
                const next = displayTracks.find((track) => track.id === e.target.value);
                if (next) {
                  setSelectedTrackId(next.id);
                  openLesson(next.lessons[0].id, 'labs');
                }
              }}
              className="nocturne-field py-2 text-xs font-semibold text-ink"
            >
              {displayTracks.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
            <select
              aria-label="Select lesson exercise"
              value={activeLesson.id}
              onChange={(e) => openLesson(e.target.value, 'labs')}
              className="nocturne-field min-w-0 flex-1 py-2 text-xs font-semibold text-ink"
            >
              {activeTrack.lessons.map((l) => {
                const blockedBy = unmetPrerequisiteIds(l);
                return (
                  <option key={l.id} value={l.id} disabled={blockedBy.length > 0}>
                    {String(l.order).padStart(2, '0')} · {l.title}{blockedBy.length > 0 ? ' · Locked' : ''}
                  </option>
                );
              })}
            </select>
          </div>

          {overviewViewState === 'loading' ? (
            <p className="py-4 text-xs font-mono text-ink-muted">Loading assignment workbench…</p>
          ) : displayTracks.length > 0 ? (
            <Suspense fallback={<p className="py-4 text-xs font-mono text-ink-muted">Loading lab workbench…</p>}>
              <AcademyLab
                key={`${currentUserId ?? 'anon'}::${activeLesson.id}`}
                userId={currentUserId}
                track={activeTrack}
                lesson={activeLesson}
                signedIn={signedIn}
                lessonProgress={progress[activeLesson.id] ?? null}
                checkpointRetry={checkpointRetries[activeLesson.id] ?? null}
                prerequisitesLocked={!activeLessonUnlocked}
                unmetPrerequisiteTitles={prerequisiteTitles(unmetPrerequisiteIds(activeLesson))}
                onSubmitSolution={handleSubmitSolution}
              />
            </Suspense>
          ) : (
            <p className="py-4 text-xs text-ink-secondary">
              {overviewViewState === 'unavailable' || overviewViewState === 'provider_error'
                ? 'Assignment service is currently unavailable. Refresh to try again.'
                : 'Generate your AI learning plan in the Grand Entrance before starting assignments.'}
            </p>
          )}
        </div>
      )}

      {/* 05 — Knowledge Library */}
      {activeChamber === 'library' && (
        <section className="space-y-4 border-t border-line pt-5">
          <div className="flex items-center gap-2">
            <BookOpen className="h-4 w-4 text-accent" />
            <h3 className="font-display text-lg font-bold text-ink">Knowledge Library</h3>
          </div>
          <input
            type="text"
            value={libraryFilter}
            onChange={(e) => setLibraryFilter(e.target.value)}
            placeholder="Filter lessons, patterns, concepts, or references…"
            className="nocturne-field w-full py-2 text-xs text-ink placeholder:text-ink-muted"
          />
          <div className="max-h-[460px] divide-y divide-line overflow-y-auto">
            {libraryItems.map((it) => (
              <button
                key={`${it.kind}-${it.id}`}
                type="button"
                onClick={it.action}
                className="block w-full py-3 text-left hover:text-accent cursor-pointer transition-colors"
              >
                <p className="font-mono text-[10px] font-bold uppercase text-accent">{it.kind}</p>
                <p className="mt-0.5 text-[13px] font-bold text-ink">{it.label}</p>
                <p className="mt-0.5 line-clamp-2 text-[11.5px] text-ink-secondary max-w-[68ch]">{it.summary}</p>
              </button>
            ))}
          </div>
        </section>
      )}

      {/* 06 — Lecture Theatre (Real YouTube API when configured; zero fabricated videos) */}
      {activeChamber === 'theatre' && (
        <section className="space-y-4 border-t border-line pt-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <PlayCircle className="h-4 w-4 text-accent" />
              <h3 className="font-display text-lg font-bold text-ink">Lecture Theatre</h3>
            </div>
            <p className="text-[11px] text-ink-muted">
              {selectedVideo
                ? signedIn && activeLessonUnlocked && activeLesson.id !== EMPTY_ACADEMY_LESSON.id
                  ? `Linked to lesson: ${activeLesson.title}`
                  : 'Sign in with an unlocked lesson selected to record server-verified video progress.'
                : 'Browsing and searching videos does not count as lesson study.'}
            </p>
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              void loadVideos(videoQueryInput);
            }}
            className="flex gap-3 items-center"
          >
            <input
              type="text"
              value={videoQueryInput}
              onChange={(e) => setVideoQueryInput(e.target.value)}
              placeholder="Search programming or architecture tutorials…"
              className="nocturne-field min-w-0 flex-1 py-2 text-xs text-ink placeholder:text-ink-muted"
            />
            <button
              type="submit"
              className="min-h-[38px] rounded bg-accent-solid hover:bg-accent-solid-hover px-4 text-xs font-bold text-white cursor-pointer"
            >
              Search
            </button>
          </form>

          {selectedVideo && (
            <AcademyVideoPlayer
              video={selectedVideo}
              trackerSnapshot={videoTrackerSnapshot}
              serverSnapshot={serverVideoSnapshot}
              lessonVideoCompleted={Boolean(progress[activeLesson.id]?.videoCompleted)}
              signedIn={signedIn}
              lessonSelected={activeLessonUnlocked && activeLesson.id !== EMPTY_ACADEMY_LESSON.id}
              onPlayerMessage={handlePlayerMessage}
              onClose={handleCloseVideo}
            />
          )}

          {videoState.loading && <p className="text-xs font-medium text-ink-muted">Querying YouTube Data API…</p>}

          {!videoState.loading && videoState.error && (
            <p role="alert" className="border-l-[3px] border-danger bg-danger/10 px-3 py-2 text-xs text-ink">
              {videoState.error}
            </p>
          )}

          {!videoState.loading && videoState.note && (
            <div className="space-y-2.5 border-t border-b border-line py-4 text-xs text-ink-secondary">
              <p>{videoState.note}</p>
              {!videoState.configured && (
                <p className="text-[11px] text-ink-muted">
                  Verified video progress requires server-side YouTube metadata. No sample videos or completion evidence are fabricated while unconfigured.
                </p>
              )}
              {(() => {
                const safeSearchUrl = sanitizeExternalUrl(videoState.searchUrl);
                return safeSearchUrl ? (
                  <a
                    href={safeSearchUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 font-bold text-accent hover:underline"
                  >
                    <ExternalLink className="h-3.5 w-3.5" />
                    Search directly on YouTube
                  </a>
                ) : null;
              })()}
            </div>
          )}

          {videoState.videos.length > 0 && (
            <div className="divide-y divide-line">
              {videoState.videos.map((v) => {
                const safeVideoUrl = sanitizeExternalUrl(v.url);
                const isSelected = selectedVideo?.videoId === v.videoId;
                const hasVerifiedDuration = Boolean(v.durationVerified && v.durationSeconds && v.durationSeconds > 0);
                return (
                  <div key={v.videoId} className="flex flex-wrap items-start justify-between gap-3 py-3.5 text-xs">
                    <div className="min-w-0 flex-1 space-y-1">
                      <p className="font-semibold text-ink">{v.title}</p>
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-ink-muted">
                        <span>{v.channelTitle}</span>
                        <span className={hasVerifiedDuration ? 'font-mono text-ok' : 'font-mono text-amber'}>
                          {hasVerifiedDuration
                            ? `${formatDurationSeconds(v.durationSeconds!)} · verified duration`
                            : 'Unverified duration'}
                        </span>
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-3">
                      <button
                        type="button"
                        aria-pressed={isSelected}
                        onClick={() => handleSelectVideo(v)}
                        className={`min-h-[32px] border-b text-xs font-bold cursor-pointer transition-colors ${
                          isSelected
                            ? 'border-ok text-ok'
                            : 'border-accent text-accent hover:text-ink hover:border-ink'
                        }`}
                      >
                        {isSelected ? 'Now tracking' : 'Watch & Track'}
                      </button>
                      {safeVideoUrl && (
                        <a
                          href={safeVideoUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="min-h-[32px] inline-flex items-center gap-1 font-semibold text-ink-secondary hover:text-accent hover:underline"
                        >
                          <ExternalLink className="h-3 w-3" />
                          Open
                        </a>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      )}

      {/* 08 — Discussion Forum */}
      {activeChamber === 'forum' && (
        <Suspense fallback={<p className="py-4 text-xs font-mono text-ink-muted">Loading forum…</p>}>
          <AcademyForum
            key={currentUserId ?? 'anon'}
            posts={forumPosts}
            loading={forumLoading}
            loadError={forumError}
            onRetryLoad={() => void loadForum()}
            signedIn={signedIn}
            currentUserId={currentUserId}
            onSearch={(q) => void loadForum(q)}
            onCreatePost={async (payload) => {
              await apiRequest('/api/academy/forum', {
                method: 'POST',
                body: JSON.stringify({ ...payload, lessonId: activeLesson.id !== EMPTY_ACADEMY_LESSON.id ? activeLesson.id : undefined }),
              });
              await loadForum();
            }}
            onReply={async (postId, body) => {
              await apiRequest(`/api/academy/forum/${encodeURIComponent(postId)}/replies`, {
                method: 'POST',
                body: JSON.stringify({ body }),
              });
              await loadForum();
            }}
            onAiAssist={async (postId) => {
              const res = await apiRequest<{ statusNote?: string | null }>(`/api/academy/forum/${encodeURIComponent(postId)}/ai-assist`, {
                method: 'POST',
              });
              await loadForum();
              return res;
            }}
            onAcceptReply={async (postId, replyId) => {
              await apiRequest(`/api/academy/forum/${encodeURIComponent(postId)}/accept`, {
                method: 'POST',
                body: JSON.stringify({ replyId }),
              });
              await loadForum();
            }}
            onReportPost={async (postId, reason) => {
              await apiRequest(`/api/academy/forum/${encodeURIComponent(postId)}/report`, {
                method: 'POST',
                body: JSON.stringify({ reason }),
              });
              await loadForum();
            }}
          />
        </Suspense>
      )}

      {/* 09 — AI Mentor Chamber */}
      {activeChamber === 'mentor' && (
        <Suspense fallback={<p className="py-4 text-xs font-mono text-ink-muted">Loading mentor chamber…</p>}>
          <AcademyMentor
            key={currentUserId ?? 'anon'}
            messages={mentorMessages}
            loadState={mentorLoadState}
            loadError={mentorError}
            hasMore={mentorHasMore && Boolean(mentorNextCursor)}
            loadingOlder={mentorLoadingOlder}
            olderError={mentorOlderError}
            liveConfirmed={mentorLiveConfirmed}
            lastReplyFallback={mentorLastReplyFallback}
            lastStatusNote={mentorLastStatusNote}
            aiConfigured={status.aiConfigured}
            aiProviderLabel={status.aiProviderLabel}
            aiModel={status.aiModel}
            aiEndpointWarning={status.aiEndpointWarning}
            aiDiagnosticMessage={status.aiDiagnostics?.diagnosticMessage ?? null}
            signedIn={signedIn}
            activeLessonId={activeLesson.id !== EMPTY_ACADEMY_LESSON.id ? activeLesson.id : null}
            activeLessonTitle={activeLesson.id !== EMPTY_ACADEMY_LESSON.id ? activeLesson.title : null}
            onAsk={handleAskMentor}
            onLoadOlder={() => loadMentorHistory({ mode: 'older' })}
            onRetryLoad={() => loadMentorHistory({ mode: 'initial' })}
          />
        </Suspense>
      )}

      {/* 10 — Achievement Gallery */}
      {activeChamber === 'achievements' && (
        <Suspense fallback={<p className="py-4 text-xs font-mono text-ink-muted">Loading mastery gallery…</p>}>
          <AcademySkillMap
            mastery={mastery}
            progress={progress}
            completedCount={displayedCompletion.completedLessons}
            totalPlanLessons={displayedCompletion.totalPlanLessons}
            overallCompletionPct={displayedCompletion.overallCompletionPct}
            completableLessons={displayedCompletion.completableLessons}
            uncompletableLegacyLessons={displayedCompletion.uncompletableLegacyLessons}
          />
        </Suspense>
      )}
    </div>
  );
}

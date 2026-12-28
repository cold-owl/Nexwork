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
import { ApiError, apiRequest } from '../services/api';
import { sanitizeExternalUrl, sanitizeMediaEmbedUrl } from '../lib/security/safeExternalUrl';
import {
  ACADEMY_ARCHITECTURE_TOPICS,
  ACADEMY_CHAMBERS,
  LEARNING_STAGE_LABEL,
  getChamberById,
  getGoalById,
  type AcademyChamberId,
  type AcademyForumPostRecord,
  type AcademyGeneratedPlan,
  type AcademyLanguageTrack,
  type AcademyLesson,
  type ConceptMasteryRecord,
  type ExperienceLevel,
  type ExplanationStyle,
  type LearnerProfile,
  type LessonProgressRecord,
  type MentorMessageRecord,
  type StudyPace,
} from '../lib/academy';
import type { AcademyLabSubmitOutcome, AcademySubmissionFeedback } from '../components/academy/AcademyLab';
import type { AcademyMentorAskResult } from '../components/academy/AcademyMentor';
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
}

interface AcademyOverviewResponse {
  signedIn: boolean;
  status: AcademyStatus;
  profile: LearnerProfile | null;
  progress: Record<string, LessonProgressRecord>;
  mastery: Record<string, ConceptMasteryRecord>;
  recentMentor: MentorMessageRecord[];
  recommendations: {
    nextLessonId: string | null;
    nextLessonReason: string | null;
    revisionConcepts: ConceptMasteryRecord[];
    overallCompletionPct: number;
    totalPlanLessons: number;
    completedLessons: number;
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
  const [, setGeneratingPlan] = useState(false);
  const [progress, setProgress] = useState<Record<string, LessonProgressRecord>>({});
  const [mastery, setMastery] = useState<Record<string, ConceptMasteryRecord>>({});
  const [recs, setRecs] = useState<AcademyOverviewResponse['recommendations']>({
    nextLessonId: null,
    nextLessonReason: null,
    revisionConcepts: [],
    overallCompletionPct: 0,
    totalPlanLessons: 0,
    completedLessons: 0,
  });
  const [mentorMessages, setMentorMessages] = useState<MentorMessageRecord[]>([]);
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
  const activeSessionRef = useRef<{ sessionId: string; lessonId: string; userId: string } | null>(null);
  const sessionSeqRef = useRef(0);

  const classifyApiError = (error: unknown): { viewState: AcademyViewState; message: string } => {
    if (error instanceof ApiError) {
      if (error.status === 401 || error.status === 403) {
        return { viewState: 'unauthorized', message: error.message || 'Sign in to access your Academy progress.' };
      }
      if (error.status === 400 || error.status === 409 || error.status === 422) {
        return { viewState: 'validation_error', message: error.message };
      }
      if (error.status === 502 || error.status === 503) {
        return { viewState: 'provider_error', message: error.message };
      }
      if (error.status === 429) {
        return { viewState: 'unavailable', message: error.message || 'Rate limit reached. Please try again later.' };
      }
      return { viewState: 'unavailable', message: error.message || 'Could not reach the Academy service.' };
    }
    return {
      viewState: 'unavailable',
      message: error instanceof Error && error.message ? error.message : 'Could not refresh Academy progress right now.',
    };
  };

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

  const loadOverview = useCallback(async () => {
    overviewAbortRef.current?.abort();
    const controller = new AbortController();
    overviewAbortRef.current = controller;
    const reqId = ++overviewReqIdRef.current;
    setOverviewViewState((prev) => (prev === 'success' || prev === 'empty' ? prev : 'loading'));
    try {
      const [data, planData] = await Promise.all([
        apiRequest<AcademyOverviewResponse>('/api/academy/overview', { signal: controller.signal }),
        apiRequest<{ plan: AcademyGeneratedPlan | null }>('/api/academy/plan', { signal: controller.signal }),
      ]);
      if (reqId !== overviewReqIdRef.current || controller.signal.aborted) return;
      setStatus(data.status);
      setProfile(data.profile);
      setProgress(data.progress);
      setMastery(data.mastery);
      setRecs(data.recommendations);
      setMentorMessages(data.recentMentor);
      setGeneratedPlan(planData.plan);
      const tracks = planData.plan?.tracks ?? [];
      setPlanTracks(tracks);
      setOverviewViewState(tracks.length > 0 ? 'success' : 'empty');
      setErrorBanner(null);
    } catch (error) {
      if (reqId !== overviewReqIdRef.current || controller.signal.aborted) return;
      if ((error as { name?: string })?.name === 'AbortError') return;
      const classified = classifyApiError(error);
      setOverviewViewState(classified.viewState);
      setErrorBanner(classified.message);
    }
  }, []);

  const loadForum = useCallback(async (q = '') => {
    forumAbortRef.current?.abort();
    const controller = new AbortController();
    forumAbortRef.current = controller;
    const reqId = ++forumReqIdRef.current;
    setForumLoading(true);
    setForumError(null);
    try {
      const qs = q.trim() ? `?q=${encodeURIComponent(q.trim())}` : '';
      const data = await apiRequest<{ posts: AcademyForumPostRecord[] }>(`/api/academy/forum${qs}`, {
        signal: controller.signal,
      });
      if (reqId !== forumReqIdRef.current || controller.signal.aborted) return;
      setForumPosts(data.posts);
      setForumLoading(false);
    } catch (error) {
      if (reqId !== forumReqIdRef.current || controller.signal.aborted) return;
      if ((error as { name?: string })?.name === 'AbortError') return;
      setForumLoading(false);
      setForumError(classifyApiError(error).message);
    }
  }, []);

  const loadVideos = useCallback(async (query: string) => {
    videoAbortRef.current?.abort();
    const controller = new AbortController();
    videoAbortRef.current = controller;
    const reqId = ++videoReqIdRef.current;
    setVideoState((prev) => ({ ...prev, loading: true, error: null }));
    try {
      const data = await apiRequest<{
        configured: boolean;
        query: string;
        videos: YoutubeVideoItem[];
        searchUrl: string;
        note: string | null;
      }>(`/api/academy/videos?q=${encodeURIComponent(query)}`, { signal: controller.signal });
      if (reqId !== videoReqIdRef.current || controller.signal.aborted) return;
      setVideoState({ loading: false, error: null, ...data });
    } catch (error) {
      if (reqId !== videoReqIdRef.current || controller.signal.aborted) return;
      if ((error as { name?: string })?.name === 'AbortError') return;
      setVideoState({
        loading: false,
        error: classifyApiError(error).message,
        configured: false,
        query,
        videos: [],
        searchUrl: `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`,
        note: 'Video search is currently unavailable. Use the direct YouTube search link.',
      });
    }
  }, []);

  useEffect(() => {
    activeSessionRef.current = null;
    void loadOverview();
    void loadForum();
    return () => {
      overviewAbortRef.current?.abort();
      forumAbortRef.current?.abort();
      videoAbortRef.current?.abort();
    };
  }, [loadForum, loadOverview, signedIn]);

  const unmetPrerequisiteIds = useCallback(
    (lesson: AcademyLesson) =>
      lesson.prerequisites.filter((prerequisiteId) => progress[prerequisiteId]?.status !== 'completed'),
    [progress],
  );
  const lessonIsUnlocked = useCallback(
    (lesson: AcademyLesson) => unmetPrerequisiteIds(lesson).length === 0,
    [unmetPrerequisiteIds],
  );
  const prerequisiteTitles = useCallback(
    (ids: string[]) =>
      ids.map((id) => planTracks.flatMap((track) => track.lessons).find((lesson) => lesson.id === id)?.title ?? id),
    [planTracks],
  );

  // Start and heartbeat server-validated study sessions only while studying an unlocked lesson in an active tab.
  const isStudyChamber = activeChamber === 'languages' || activeChamber === 'labs' || activeChamber === 'assignments';
  const activeLessonUnlocked = planTracks.length > 0 && unmetPrerequisiteIds(activeLesson).length === 0;
  useEffect(() => {
    const closeActiveSession = (
      session: { sessionId: string; lessonId: string; userId: string } | null,
      keepalive = false,
    ) => {
      if (!session) return;
      if (activeSessionRef.current?.sessionId === session.sessionId) {
        activeSessionRef.current = null;
      }
      void apiRequest<{ closed: boolean; status: string; progress?: LessonProgressRecord | null }>(
        `/api/academy/lessons/${encodeURIComponent(session.lessonId)}/session/close`,
        {
          method: 'POST',
          keepalive,
          body: JSON.stringify({ sessionId: session.sessionId }),
        },
      ).catch(() => {
        // Best-effort close; server-side inactivity timeout also expires abandoned sessions.
      });
    };

    if (!signedIn || !user?.id || !isStudyChamber || !activeLessonUnlocked || activeLesson.id === EMPTY_ACADEMY_LESSON.id) {
      if (activeSessionRef.current) {
        closeActiveSession(activeSessionRef.current, false);
      }
      return;
    }
    const lessonId = activeLesson.id;
    const userId = user.id;
    let cancelled = false;

    const sendHeartbeat = (activeFlag: boolean, keepalive = false) => {
      const current = activeSessionRef.current;
      if (!current || current.lessonId !== lessonId || current.userId !== userId) return;
      const seq = ++sessionSeqRef.current;
      void apiRequest<{ progress?: LessonProgressRecord | null; status?: string }>(
        `/api/academy/lessons/${encodeURIComponent(lessonId)}/session/heartbeat`,
        {
          method: 'POST',
          keepalive,
          body: JSON.stringify({
            sessionId: current.sessionId,
            active: activeFlag,
            idempotencyKey: `${current.sessionId}:${seq}`,
          }),
        },
      )
        .then((res) => {
          if (!cancelled && res.progress) {
            setProgress((prev) => ({ ...prev, [lessonId]: res.progress! }));
          }
        })
        .catch((err) => {
          if (err instanceof ApiError && (err.status === 404 || err.status === 409)) {
            if (activeSessionRef.current?.sessionId === current.sessionId) {
              activeSessionRef.current = null;
            }
          }
        });
    };

    const startSession = async () => {
      if (
        activeSessionRef.current &&
        activeSessionRef.current.lessonId === lessonId &&
        activeSessionRef.current.userId === userId
      ) {
        return;
      }
      if (activeSessionRef.current) {
        closeActiveSession(activeSessionRef.current, false);
      }
      try {
        const res = await apiRequest<{ sessionId: string; progress?: LessonProgressRecord | null }>(
          `/api/academy/lessons/${encodeURIComponent(lessonId)}/session/start`,
          { method: 'POST', body: JSON.stringify({}) },
        );
        if (cancelled) {
          closeActiveSession({ sessionId: res.sessionId, lessonId, userId }, true);
          return;
        }
        activeSessionRef.current = { sessionId: res.sessionId, lessonId, userId };
        if (res.progress) {
          setProgress((prev) => ({ ...prev, [lessonId]: res.progress! }));
        }
      } catch (err) {
        if (cancelled) return;
        if (err instanceof ApiError && err.status === 409) {
          setErrorBanner(err.message);
        }
      }
    };

    void startSession();

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        sendHeartbeat(false, true);
      } else if (document.visibilityState === 'visible') {
        if (activeSessionRef.current?.lessonId === lessonId && activeSessionRef.current?.userId === userId) {
          sendHeartbeat(true, false);
        } else {
          void startSession();
        }
      }
    };

    const handlePageHide = () => {
      if (activeSessionRef.current) {
        closeActiveSession(activeSessionRef.current, true);
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('pagehide', handlePageHide);

    const interval = window.setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      if (!activeSessionRef.current || activeSessionRef.current.lessonId !== lessonId || activeSessionRef.current.userId !== userId) {
        void startSession();
        return;
      }
      sendHeartbeat(true, false);
    }, 45_000);

    return () => {
      cancelled = true;
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('pagehide', handlePageHide);
      if (
        activeSessionRef.current &&
        activeSessionRef.current.lessonId === lessonId &&
        activeSessionRef.current.userId === userId
      ) {
        closeActiveSession(activeSessionRef.current, true);
      }
    };
  }, [activeLesson.id, activeLessonUnlocked, isStudyChamber, signedIn, user?.id]);

  // Reconcile selectedTrackId and selectedLessonId strictly against the active plan.
  useEffect(() => {
    if (!planTracks.length) {
      if (selectedTrackId || selectedLessonId) {
        setSelectedTrackId('');
        setSelectedLessonId('');
      }
      return;
    }
    const selectedTrack = planTracks.find((track) => track.id === selectedTrackId);
    if (!selectedTrack) {
      const nextTrack = planTracks[0];
      const nextLesson = nextTrack.lessons[0];
      setSelectedTrackId(nextTrack.id);
      setSelectedLessonId(nextLesson.id);
      syncSelectionParams(nextTrack.id, nextLesson.id);
      return;
    }
    if (!selectedTrack.lessons.some((lesson) => lesson.id === selectedLessonId)) {
      const nextLesson = selectedTrack.lessons[0];
      setSelectedLessonId(nextLesson.id);
      syncSelectionParams(selectedTrack.id, nextLesson.id);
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
          const blockedBy = nextLesson.prerequisites.filter(
            (prerequisiteId) => progress[prerequisiteId]?.status !== 'completed',
          );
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

  const handleSaveProfile = async (payload: {
    experienceLevel: ExperienceLevel;
    knownLanguages: string[];
    targetLanguages: string[];
    goalId: string;
    customGoal: string;
    pace: StudyPace;
    dailyMinutes: number;
    explanationStyle: ExplanationStyle;
  }) => {
    setGeneratingPlan(true);
    setErrorBanner(null);
    try {
      await apiRequest('/api/academy/profile', {
        method: 'PUT',
        body: JSON.stringify(payload),
      });
      const result = await apiRequest<{ plan: AcademyGeneratedPlan; statusNote: string | null }>('/api/academy/plan/generate', {
        method: 'POST',
        body: JSON.stringify({ focus: payload.customGoal }),
      });
      activeSessionRef.current = null;
      setGeneratedPlan(result.plan);
      setPlanTracks(result.plan.tracks);
      setOverviewViewState(result.plan.tracks.length > 0 ? 'success' : 'empty');
      const firstTrack = result.plan.tracks[0];
      if (firstTrack) {
        setSelectedTrackId(firstTrack.id);
        setSelectedLessonId(firstTrack.lessons[0].id);
        await loadOverview();
        goChamber('languages', firstTrack.id, firstTrack.lessons[0].id);
      } else {
        await loadOverview();
        goChamber('languages');
      }
    } catch (error) {
      const classified = classifyApiError(error);
      setErrorBanner(classified.message);
      throw error;
    } finally {
      setGeneratingPlan(false);
    }
  };

  const handleSubmitSolution = async (payload: {
    lessonId: string;
    codeOrAnswer: string;
    mcqSelectedIndex?: number;
    hintsUsed: number;
  }): Promise<AcademyLabSubmitOutcome> => {
    try {
      const sanitizedPayload = activeLesson.exercise.kind === 'mcq'
        ? payload
        : {
            lessonId: payload.lessonId,
            codeOrAnswer: payload.codeOrAnswer,
            hintsUsed: payload.hintsUsed,
          };
      const res = await apiRequest<{
        submission: AcademySubmissionFeedback;
        verificationStatus?: 'verified_completion' | 'advisory_feedback';
        progress: LessonProgressRecord;
        mastery: Record<string, ConceptMasteryRecord>;
      }>('/api/academy/submissions', {
        method: 'POST',
        body: JSON.stringify(sanitizedPayload),
      });
      setProgress((prev) => ({ ...prev, [payload.lessonId]: res.progress }));
      setMastery(res.mastery);
      void loadOverview();
      return {
        submission: {
          ...res.submission,
          verificationStatus: res.verificationStatus ?? res.submission.verificationStatus,
        },
        verificationStatus: res.verificationStatus,
      };
    } catch (error) {
      return { error: classifyApiError(error).message };
    }
  };

  const handleAskMentor = async (payload: {
    mode: 'explain' | 'step_by_step' | 'debug' | 'line_by_line' | 'hint' | 'review';
    prompt: string;
    code?: string;
    lessonId?: string | null;
  }): Promise<AcademyMentorAskResult> => {
    try {
      const res = await apiRequest<{
        userMessage: MentorMessageRecord;
        assistantMessage: MentorMessageRecord;
        statusNote: string | null;
      }>('/api/academy/mentor/ask', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      setMentorMessages((prev) => [...prev, res.userMessage, res.assistantMessage]);
      return { ok: true, statusNote: res.statusNote };
    } catch (error) {
      return { ok: false, error: classifyApiError(error).message };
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
                  {recs.completedLessons} of {recs.totalPlanLessons} volumes shelved ({recs.overallCompletionPct}%)
                </p>
              </div>
              <span className="font-mono text-[10px] uppercase tracking-[0.1em] text-accent font-semibold">
                AI: {status.aiConfigured ? `${status.aiProviderLabel}${status.aiModel ? ` · ${status.aiModel}` : ''}` : 'Not configured'}
              </span>
            </div>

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
                  style={{ width: `${Math.max(0, Math.min(100, recs.overallCompletionPct))}%` }}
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

          {generatedPlan && recs.nextLessonId && (
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-line pb-5">
              <div>
                <p className="font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-accent">
                  Recommended Next Step
                </p>
                <p className="mt-0.5 font-display text-base font-bold text-ink">
                  {planTracks.flatMap((track) => track.lessons).find((lesson) => lesson.id === recs.nextLessonId)?.title ?? recs.nextLessonId}
                </p>
                <p className="text-xs text-ink-secondary mt-0.5">{recs.nextLessonReason}</p>
              </div>
              <button
                type="button"
                onClick={() => openLesson(recs.nextLessonId!, 'languages')}
                className="min-h-[40px] rounded shrink-0 bg-accent-solid hover:bg-accent-solid-hover px-4 text-xs font-bold text-white cursor-pointer"
              >
                Open Lesson
              </button>
            </div>
          )}

          <Suspense fallback={<p className="py-3 text-xs font-mono text-ink-muted">Loading onboarding…</p>}>
            <AcademyOnboarding
              profile={profile}
              signedIn={signedIn}
              onSave={handleSaveProfile}
            />
          </Suspense>

          <div className="border-t border-line pt-4 space-y-1">
            <p className="font-mono text-[10px] font-bold uppercase tracking-[0.14em] text-ink-muted">
              AI-authored Learning Plan
            </p>
            <p className="text-xs text-ink-secondary leading-relaxed max-w-[65ch]">
              {generatedPlan
                ? `The current plan was written by ${generatedPlan.provider}. Generate a new version after changing your goal or profile; earlier versions remain archived in D1.`
                : 'Set your goal, experience, time budget and teaching style. The configured AI teacher will create the sequence, lessons, questions, answer keys and feedback.'}
            </p>
          </div>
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
                        title={locked ? 'Complete first: ' + prerequisiteTitles(blockedBy).join(', ') : l.title}
                        className={`flex w-full items-center justify-between gap-2 py-2.5 px-1 text-left text-xs disabled:cursor-not-allowed disabled:opacity-45 cursor-pointer transition-colors ${
                          active
                            ? 'text-accent font-bold'
                            : 'text-ink-secondary hover:text-ink'
                        }`}
                      >
                        <span className="truncate">
                          {String(l.order).padStart(2, '0')} · {l.title}
                        </span>
                        <span className="shrink-0 font-mono text-[10px] font-semibold text-ink-muted">
                          {locked ? 'Locked' : st === 'completed' ? 'Done' : st === 'in_progress' ? 'Active' : LEARNING_STAGE_LABEL[l.stage]}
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
                track={activeTrack}
                lesson={activeLesson}
                signedIn={signedIn}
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
          <div className="flex items-center gap-2">
            <PlayCircle className="h-4 w-4 text-accent" />
            <h3 className="font-display text-lg font-bold text-ink">Lecture Theatre</h3>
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

          {videoState.loading && <p className="text-xs font-medium text-ink-muted">Querying YouTube Data API…</p>}

          {!videoState.loading && videoState.error && (
            <p role="alert" className="border-l-[3px] border-danger bg-danger/10 px-3 py-2 text-xs text-ink">
              {videoState.error}
            </p>
          )}

          {!videoState.loading && videoState.note && (
            <div className="space-y-2.5 border-t border-b border-line py-4 text-xs text-ink-secondary">
              <p>{videoState.note}</p>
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
                const safeEmbedUrl = sanitizeMediaEmbedUrl(v.embedUrl);
                const safeVideoUrl = sanitizeExternalUrl(v.url);
                return (
                  <div key={v.videoId} className="space-y-2.5 py-4">
                    {/* Recessed Proscenium Screening Aperture */}
                    {safeEmbedUrl && (
                      <div className="p-2 bg-[#2a2335] border-y-4 border-x-8 border-[#8c6745]/75">
                        <div className="aspect-video w-full overflow-hidden bg-black">
                          <iframe
                            title={v.title}
                            src={safeEmbedUrl}
                            allow="accelerometer; encrypted-media; gyroscope; picture-in-picture"
                            allowFullScreen
                            className="h-full w-full"
                          />
                        </div>
                      </div>
                    )}
                    <div className="flex items-start justify-between gap-2 text-xs">
                      <div>
                        <p className="font-semibold text-ink">{v.title}</p>
                        <p className="text-[11px] text-ink-muted">{v.channelTitle}</p>
                      </div>
                      {safeVideoUrl && (
                        <a
                          href={safeVideoUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="shrink-0 font-semibold text-accent hover:underline"
                        >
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
            posts={forumPosts}
            loading={forumLoading}
            loadError={forumError}
            onRetryLoad={() => void loadForum()}
            signedIn={signedIn}
            currentUserId={user?.id ?? null}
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
            messages={mentorMessages}
            aiConfigured={status.aiConfigured}
            aiProviderLabel={status.aiProviderLabel}
            aiModel={status.aiModel}
            aiEndpointWarning={status.aiEndpointWarning}
            aiDiagnosticMessage={status.aiDiagnostics?.diagnosticMessage ?? null}
            signedIn={signedIn}
            activeLessonId={activeLesson.id !== EMPTY_ACADEMY_LESSON.id ? activeLesson.id : null}
            activeLessonTitle={activeLesson.id !== EMPTY_ACADEMY_LESSON.id ? activeLesson.title : null}
            onAsk={handleAskMentor}
          />
        </Suspense>
      )}

      {/* 10 — Achievement Gallery */}
      {activeChamber === 'achievements' && (
        <Suspense fallback={<p className="py-4 text-xs font-mono text-ink-muted">Loading mastery gallery…</p>}>
          <AcademySkillMap
            mastery={mastery}
            progress={progress}
            completedCount={recs.completedLessons}
            totalPlanLessons={recs.totalPlanLessons}
            overallCompletionPct={recs.overallCompletionPct}
          />
        </Suspense>
      )}
    </div>
  );
}

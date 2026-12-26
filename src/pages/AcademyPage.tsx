import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router-dom';
import {
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Code2,
  Compass,
  ExternalLink,
  Layers,
  Maximize2,
  Minimize2,
  PlayCircle,
  Search,
} from 'lucide-react';
import { useAuth } from '../app/AuthContext';
import { apiRequest } from '../services/api';
import {
  ACADEMY_ARCHITECTURE_TOPICS,
  ACADEMY_CHAMBERS,
  ACADEMY_GOAL_TEMPLATES,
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
import { AcademyDiagram } from '../components/academy/AcademyDiagram';
import { AcademyLab } from '../components/academy/AcademyLab';
import { AcademyMentor } from '../components/academy/AcademyMentor';
import { AcademyForum } from '../components/academy/AcademyForum';
import { AcademySkillMap } from '../components/academy/AcademySkillMap';
import { AcademyOnboarding } from '../components/academy/AcademyOnboarding';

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

interface AcademyStatus {
  aiConfigured: boolean;
  aiProviderLabel: string;
  aiModel: string | null;
  aiEndpointWarning: string | null;
  youtubeConfigured: boolean;
}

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
  const navigate = useNavigate();
  const { user } = useAuth();
  const signedIn = Boolean(user);

  const activeChamberMeta = useMemo(() => getChamberById(chamberParam), [chamberParam]);
  const activeChamber: AcademyChamberId = activeChamberMeta.id;

  const [selectedTrackId, setSelectedTrackId] = useState<string>('python');
  const [selectedLessonId, setSelectedLessonId] = useState<string>('python-01');
  const [selectedArchId, setSelectedArchId] = useState<string>('clean-arch');
  const [archCategory, setArchCategory] = useState<string>('all');
  const [focusedWide, setFocusedWide] = useState(false);

  const [quickOpen, setQuickOpen] = useState(false);
  const [quickQuery, setQuickQuery] = useState('');

  const [status, setStatus] = useState<AcademyStatus>({
    aiConfigured: false,
    aiProviderLabel: 'Local Socratic Guide',
    aiModel: null,
    aiEndpointWarning: null,
    youtubeConfigured: false,
  });
  const [profile, setProfile] = useState<LearnerProfile | null>(null);
  const [generatedPlan, setGeneratedPlan] = useState<AcademyGeneratedPlan | null>(null);
  const [planTracks, setPlanTracks] = useState<AcademyLanguageTrack[]>([]);
  const [generatingPlan, setGeneratingPlan] = useState(false);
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
  const [videoState, setVideoState] = useState<{
    loading: boolean;
    configured: boolean;
    query: string;
    videos: YoutubeVideoItem[];
    searchUrl: string;
    note: string | null;
  }>({
    loading: false,
    configured: false,
    query: '',
    videos: [],
    searchUrl: '',
    note: null,
  });
  const [videoQueryInput, setVideoQueryInput] = useState('python programming fundamentals tutorial');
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

  const loadOverview = useCallback(async () => {
    try {
      const [data, planData] = await Promise.all([
        apiRequest<AcademyOverviewResponse>('/api/academy/overview'),
        apiRequest<{ plan: AcademyGeneratedPlan | null }>('/api/academy/plan'),
      ]);
      setStatus(data.status);
      setProfile(data.profile);
      setProgress(data.progress);
      setMastery(data.mastery);
      setRecs(data.recommendations);
      setMentorMessages(data.recentMentor);
      setGeneratedPlan(planData.plan);
      setPlanTracks(planData.plan?.tracks ?? []);
      setErrorBanner(null);
    } catch {
      setErrorBanner('Could not refresh Academy progress right now.');
    }
  }, []);

  const loadForum = useCallback(async (q = '') => {
    try {
      const qs = q.trim() ? `?q=${encodeURIComponent(q.trim())}` : '';
      const data = await apiRequest<{ posts: AcademyForumPostRecord[] }>(`/api/academy/forum${qs}`);
      setForumPosts(data.posts);
    } catch {
      setForumPosts([]);
    }
  }, []);

  const loadVideos = useCallback(async (query: string) => {
    setVideoState((prev) => ({ ...prev, loading: true }));
    try {
      const data = await apiRequest<{
        configured: boolean;
        query: string;
        videos: YoutubeVideoItem[];
        searchUrl: string;
        note: string | null;
      }>(`/api/academy/videos?q=${encodeURIComponent(query)}`);
      setVideoState({ loading: false, ...data });
    } catch {
      setVideoState({
        loading: false,
        configured: false,
        query,
        videos: [],
        searchUrl: `https://www.youtube.com/results?search_query=${encodeURIComponent(query)}`,
        note: 'Video search is currently unavailable. Use the direct YouTube search link.',
      });
    }
  }, []);

  useEffect(() => {
    void loadOverview();
    void loadForum();
  }, [loadForum, loadOverview, signedIn]);

  const trackedLessonVisits = useRef<Set<string>>(new Set());
  useEffect(() => {
    if (!signedIn || planTracks.length === 0 || unmetPrerequisiteIds(activeLesson).length > 0) return;
    const visitKey = `${user?.id ?? 'anonymous'}:${activeLesson.id}`;
    if (trackedLessonVisits.current.has(visitKey)) return;
    trackedLessonVisits.current.add(visitKey);
    void apiRequest<{ progress?: LessonProgressRecord }>(`/api/academy/lessons/${encodeURIComponent(activeLesson.id)}/progress`, {
      method: 'POST',
      body: JSON.stringify({ status: 'in_progress' }),
    }).then((result) => {
      if (result?.progress) {
        setProgress((previous) => ({ ...previous, [activeLesson.id]: result.progress! }));
      }
    }).catch(() => {
      trackedLessonVisits.current.delete(visitKey);
      // The lesson reader remains usable offline; the server rejects locked lessons.
    });
  }, [activeLesson.id, planTracks.length, progress, signedIn, user?.id]);

  useEffect(() => {
    if (!planTracks.length) return;
    const selectedTrack = planTracks.find((track) => track.id === selectedTrackId);
    if (!selectedTrack) {
      setSelectedTrackId(planTracks[0].id);
      setSelectedLessonId(planTracks[0].lessons[0].id);
      return;
    }
    if (!selectedTrack.lessons.some((lesson) => lesson.id === selectedLessonId)) {
      setSelectedLessonId(selectedTrack.lessons[0].id);
    }
  }, [planTracks, selectedLessonId, selectedTrackId]);

  useEffect(() => {
    if (activeChamber === 'theatre') {
      const q = activeLesson.videoSearchQuery || videoQueryInput;
      setVideoQueryInput(q);
      void loadVideos(q);
    }
    // Intentionally scoped to chamber switch so typing doesn't spam API
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeChamber]);

  // Step lessons with Alt+ArrowLeft / Alt+ArrowRight and open quick filter with Ctrl/Cmd+K
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setQuickOpen((v) => !v);
        return;
      }
      if (e.key === 'Escape' && quickOpen) {
        setQuickOpen(false);
        return;
      }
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
  }, [activeLesson.id, activeTrack.lessons, planTracks, progress, quickOpen]);

  const goChamber = (id: AcademyChamberId) => {
    navigate(id === 'entrance' ? '/academy' : `/academy/${id}`);
  };

  const unmetPrerequisiteIds = (lesson: AcademyLesson) =>
    lesson.prerequisites.filter((prerequisiteId) => progress[prerequisiteId]?.status !== 'completed');
  const lessonIsUnlocked = (lesson: AcademyLesson) => unmetPrerequisiteIds(lesson).length === 0;
  const prerequisiteTitles = (ids: string[]) => ids.map((id) =>
    planTracks.flatMap((track) => track.lessons).find((lesson) => lesson.id === id)?.title ?? id,
  );

  const openLesson = (lessonId: string, chamberTarget: AcademyChamberId = 'languages') => {
    const generatedTrack = planTracks.find((track) => track.lessons.some((lesson) => lesson.id === lessonId));
    const lesson = generatedTrack?.lessons.find((item) => item.id === lessonId);
    if (!generatedTrack || !lesson) return;
    const blockedBy = unmetPrerequisiteIds(lesson);
    if (blockedBy.length > 0) {
      setErrorBanner('Complete these prerequisite lessons first: ' + prerequisiteTitles(blockedBy).join(', '));
      return;
    }
    const trackId = generatedTrack.id;
    setSelectedTrackId(trackId);
    setSelectedLessonId(lesson.id);
    goChamber(chamberTarget);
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
      setGeneratedPlan(result.plan);
      setPlanTracks(result.plan.tracks);
      const firstTrack = result.plan.tracks[0];
      if (firstTrack) {
        setSelectedTrackId(firstTrack.id);
        setSelectedLessonId(firstTrack.lessons[0].id);
      }
      await loadOverview();
      goChamber('languages');
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Academy could not generate a plan.';
      setErrorBanner(message);
      throw error;
    } finally {
      setGeneratingPlan(false);
    }
  };

  const handleSubmitSolution = async (payload: {
    lessonId: string;
    codeOrAnswer: string;
    mcqSelectedIndex?: number;
    workerTestResults?: Array<{ name: string; passed: boolean }>;
    hintsUsed: number;
  }) => {
    try {
      const res = await apiRequest<{
        submission: { feedback: string; passed: boolean; score: number; evaluatedBy: string };
        progress: LessonProgressRecord;
        mastery: Record<string, ConceptMasteryRecord>;
      }>('/api/academy/submissions', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      setProgress((prev) => ({ ...prev, [payload.lessonId]: res.progress }));
      setMastery(res.mastery);
      void loadOverview();
      return res.submission;
    } catch {
      return {
        feedback: 'Submission failed. Make sure you are signed in and try again.',
        passed: false,
        score: 0,
        evaluatedBy: 'local_rubric',
      };
    }
  };

  const handleAskMentor = async (payload: {
    mode: 'explain' | 'step_by_step' | 'debug' | 'line_by_line' | 'hint' | 'review';
    prompt: string;
    code?: string;
    lessonId?: string | null;
  }) => {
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
      return res.statusNote;
    } catch {
      return 'Unable to reach AI Mentor endpoint right now.';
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

  const quickResults = useMemo(() => {
    const q = quickQuery.trim().toLowerCase();
    const chambers = ACADEMY_CHAMBERS.map((c) => ({
      id: `ch-${c.id}`,
      group: 'Chamber',
      label: c.label,
      run: () => {
        goChamber(c.id);
        setQuickOpen(false);
      },
    }));
    const lessons = planTracks.flatMap((t) =>
      t.lessons.filter(lessonIsUnlocked).map((l) => ({
        id: `ls-${l.id}`,
        group: t.name,
        label: l.title,
        run: () => {
          openLesson(l.id, 'labs');
          setQuickOpen(false);
        },
      })),
    );
    const all = [...chambers, ...lessons];
    return q ? all.filter((r) => `${r.group} ${r.label}`.toLowerCase().includes(q)).slice(0, 12) : chambers;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [planTracks, progress, quickQuery]);

  const activeGoal = getGoalById(profile?.goalId ?? 'python-zero');
  const displayTracks = planTracks;

  return (
    <div className={focusedWide ? 'mx-auto w-full max-w-[920px] px-5 sm:px-7 pt-5 pb-8 space-y-3.5' : 'px-5 sm:px-7 pt-5 pb-8 space-y-3.5'}>
      {/* Header */}
      <div className="flex items-start justify-between gap-3 border-b border-white/12 pb-3">
        <div>
          <p className="font-mono text-[10px] uppercase tracking-[0.18em] text-[#a78bfa]">
            The Academy · Wing {activeChamberMeta.index}
          </p>
          <h1 className="mt-1 text-xl font-semibold tracking-tight text-[#f1f0f7]">
            {activeChamberMeta.label}
          </h1>
          <p className="mt-0.5 text-xs text-[#9da7cb]">{activeChamberMeta.architecturalIdentity}</p>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            onClick={() => setQuickOpen((v) => !v)}
            title="Quick jump (Ctrl+K)"
            className="border border-white/12 bg-[#121526] p-1.5 text-[#b9c1e0] hover:border-[#a78bfa]"
          >
            <Search className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setFocusedWide((v) => !v)}
            title={focusedWide ? 'Compact spatial wing' : 'Expand study width'}
            className="border border-white/12 bg-[#121526] p-1.5 text-[#b9c1e0] hover:border-[#a78bfa]"
          >
            {focusedWide ? <Minimize2 className="h-3.5 w-3.5" /> : <Maximize2 className="h-3.5 w-3.5" />}
          </button>
        </div>
      </div>

      {quickOpen && (
        <div className="space-y-2 border border-[#a78bfa]/60 bg-[#101324] p-2.5">
          <input
            type="text"
            autoFocus
            value={quickQuery}
            onChange={(e) => setQuickQuery(e.target.value)}
            placeholder="Jump to chamber or lesson (Ctrl+K)…"
            className="w-full border border-white/12 bg-[#0b0e1b] px-2.5 py-1.5 text-xs text-[#f1f0f7] focus:border-[#a78bfa] focus:outline-none"
          />
          <div className="max-h-48 overflow-y-auto divide-y divide-white/8">
            {quickResults.map((r) => (
              <button
                key={r.id}
                type="button"
                onClick={r.run}
                className="flex w-full items-center justify-between px-2 py-1.5 text-left text-xs text-[#d5daf0] hover:bg-[#1c213d]"
              >
                <span>{r.label}</span>
                <span className="font-mono text-[10px] text-[#8f99bd]">{r.group}</span>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* 10 Physical Wing Navigation */}
      <nav aria-label="Academy chambers" className="grid grid-cols-2 gap-1.5 sm:grid-cols-5">
        {ACADEMY_CHAMBERS.map((ch) => {
          const active = ch.id === activeChamber;
          return (
            <button
              key={ch.id}
              type="button"
              onClick={() => goChamber(ch.id)}
              className={`border px-2 py-1.5 text-left transition-colors ${
                active
                  ? 'border-[#a78bfa] bg-[#262047] text-[#f1f0f7]'
                  : 'border-white/10 bg-[#111426]/85 text-[#a7b0cf] hover:border-white/25 hover:text-[#f1f0f7]'
              }`}
            >
              <span className="block font-mono text-[9px] text-[#8f99bd]">{ch.index}</span>
              <span className="block truncate text-[11px] font-medium">{ch.shortLabel}</span>
            </button>
          );
        })}
      </nav>

      {errorBanner && (
        <p className="border border-[#fbbf24]/40 bg-[#272010] px-3 py-2 text-xs text-[#fef3c7]">{errorBanner}</p>
      )}

      {/* 01 — Grand Entrance */}
      {activeChamber === 'entrance' && (
        <div className="space-y-3">
          <div className="grid grid-cols-3 gap-2">
            <div className="border border-white/10 bg-[#121526]/92 p-2.5">
              <p className="font-mono text-[10px] uppercase text-[#8f99bd]">Goal</p>
              <p className="mt-1 truncate text-xs font-medium text-[#f1f0f7]">{activeGoal.title}</p>
            </div>
            <div className="border border-white/10 bg-[#121526]/92 p-2.5">
              <p className="font-mono text-[10px] uppercase text-[#8f99bd]">Progress</p>
              <p className="mt-1 text-xs font-medium text-[#f1f0f7]">
                {recs.overallCompletionPct}% ({recs.completedLessons}/{recs.totalPlanLessons})
              </p>
            </div>
            <div className="border border-white/10 bg-[#121526]/92 p-2.5">
              <p className="font-mono text-[10px] uppercase text-[#8f99bd]">AI Teacher</p>
              <p className="mt-1 truncate text-xs font-medium text-[#c4b5fd]">
                {status.aiConfigured ? status.aiProviderLabel : 'Local Socratic'}
              </p>
            </div>
          </div>

          {generatedPlan && <div className="border border-white/10 bg-[#121526]/92 p-3 text-xs"><p className="font-mono text-[10px] uppercase tracking-[0.14em] text-[#a78bfa]">Your AI-authored curriculum · v{generatedPlan.version}</p><h2 className="mt-1 text-sm font-semibold text-[#f1f0f7]">{generatedPlan.title}</h2><p className="mt-1 text-[#c6cde4]">{generatedPlan.summary}</p><p className="mt-1 text-[11px] text-[#9da7cb]">Outcome: {generatedPlan.targetOutcome} · {generatedPlan.estimatedWeeks} weeks · {planTracks.reduce((sum, track) => sum + track.lessons.length, 0)} lessons</p></div>}

          {generatedPlan && recs.nextLessonId && (
            <div className="flex items-center justify-between gap-3 border border-[#a78bfa]/45 bg-[#1b1836] p-3">
              <div>
                <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-[#c4b5fd]">
                  Recommended Next Step
                </p>
                <p className="mt-0.5 text-sm font-medium text-[#f1f0f7]">
                  {planTracks.flatMap((track) => track.lessons).find((lesson) => lesson.id === recs.nextLessonId)?.title ?? recs.nextLessonId}
                </p>
                <p className="text-[11px] text-[#a7b0cf]">{recs.nextLessonReason}</p>
              </div>
              <button
                type="button"
                onClick={() => openLesson(recs.nextLessonId!, 'languages')}
                className="shrink-0 border border-[#c4b5fd]/70 bg-[#3a2f6e] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#493b88]"
              >
                Open Lesson
              </button>
            </div>
          )}

          <AcademyOnboarding
            profile={profile}
            signedIn={signedIn}
            onSave={handleSaveProfile}
          />

          <div className="space-y-1.5 border border-white/10 bg-[#121526]/92 p-3">
            <p className="font-mono text-[10px] uppercase tracking-[0.14em] text-[#8f99bd]">
              AI-authored Learning Plan
            </p>
            <p className="text-xs text-[#9da7cb]">
              {generatedPlan
                ? `The current plan was written by ${generatedPlan.provider}. Generate a new version after changing your goal or profile; earlier versions remain archived in D1.`
                : 'Set your goal, experience, time budget and teaching style. The configured AI teacher will create the sequence, lessons, questions, answer keys and feedback.'}
            </p>
          </div>
        </div>
      )}

      {/* 02 — Language Atrium */}
      {activeChamber === 'languages' && (
        <div className="space-y-3">
          {displayTracks.length === 0 ? (
            <div className="border border-white/10 bg-[#121526]/92 p-4 text-xs text-[#a7b0cf]">
              No AI-generated curriculum yet. Open the Grand Entrance and generate your personalized plan first.
            </div>
          ) : (
            <>
          <div className="flex flex-wrap gap-1.5">
            {displayTracks.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => {
                  setSelectedTrackId(t.id);
                  setSelectedLessonId(t.lessons[0].id);
                }}
                className={`border px-2.5 py-1 text-[11px] ${
                  t.id === activeTrack.id
                    ? 'border-[#a78bfa] bg-[#2a2350] text-[#f1f0f7]'
                    : 'border-white/10 bg-[#111426] text-[#a7b0cf] hover:border-white/25'
                }`}
              >
                {t.name}
              </button>
            ))}
          </div>

          <div className="border border-white/10 bg-[#121526]/92 p-3">
            <div className="flex items-start justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold text-[#f1f0f7]">{activeTrack.name}</h2>
                <p className="text-[11px] text-[#9da7cb]">{activeTrack.paradigm} · {activeTrack.ecosystem}</p>
              </div>
              <span className="font-mono text-[10px] uppercase text-[#a78bfa]">
                {activeTrack.lessons.length} lessons
              </span>
            </div>
            <p className="mt-1.5 text-xs text-[#c6cde4]">{activeTrack.summary}</p>

            <div className="mt-3 max-h-40 space-y-1 overflow-y-auto border-t border-white/10 pt-2">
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
                      setErrorBanner(null);
                    }}
                    title={locked ? 'Complete first: ' + prerequisiteTitles(blockedBy).join(', ') : l.title}
                    className={`flex w-full items-center justify-between gap-2 border px-2.5 py-1.5 text-left text-xs disabled:cursor-not-allowed disabled:opacity-50 ${
                      active
                        ? 'border-[#a78bfa] bg-[#241f44] text-[#f1f0f7]'
                        : 'border-white/6 bg-[#0d101f] text-[#b9c1e0] hover:border-white/20'
                    }`}
                  >
                    <span className="truncate">
                      {String(l.order).padStart(2, '0')} · {l.title}
                    </span>
                    <span className="shrink-0 font-mono text-[10px] text-[#8f99bd]">
                      {locked ? 'Locked' : st === 'completed' ? 'Done' : st === 'in_progress' ? 'Active' : LEARNING_STAGE_LABEL[l.stage]}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Active lesson reader */}
          <article className="space-y-2.5 border border-white/10 bg-[#121526]/92 p-3.5 text-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="font-mono text-[10px] uppercase tracking-[0.14em] text-[#a78bfa]">
                {LEARNING_STAGE_LABEL[activeLesson.stage]} · {activeLesson.estimatedMinutes} min
              </span>
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  disabled={currentIdx <= 0 || !lessonIsUnlocked(activeTrack.lessons[currentIdx - 1] ?? EMPTY_ACADEMY_LESSON)}
                  onClick={() => openLesson(activeTrack.lessons[currentIdx - 1].id, 'languages')}
                  className="border border-white/12 p-1 text-[#b9c1e0] disabled:opacity-35"
                  aria-label="Previous lesson"
                >
                  <ArrowLeft className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  disabled={currentIdx >= activeTrack.lessons.length - 1 || !lessonIsUnlocked(activeTrack.lessons[currentIdx + 1] ?? EMPTY_ACADEMY_LESSON)}
                  onClick={() => openLesson(activeTrack.lessons[currentIdx + 1].id, 'languages')}
                  className="border border-white/12 p-1 text-[#b9c1e0] disabled:opacity-35"
                  aria-label="Next lesson"
                >
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            <h3 className="text-base font-semibold text-[#f1f0f7]">{activeLesson.title}</h3>
            <p className="leading-relaxed text-[#c6cde4]">{activeLesson.explanation}</p>

            <ul className="list-disc space-y-0.5 pl-4 text-[#b9c1e0]">
              {activeLesson.objectives.map((o) => (
                <li key={o}>{o}</li>
              ))}
            </ul>

            <div className="border border-white/10 bg-[#0b0e1b] p-2.5">
              <p className="mb-1.5 font-mono text-[10px] uppercase text-[#8f99bd]">
                {activeLesson.codeExample.title}
              </p>
              <pre className="overflow-x-auto font-mono text-[11px] leading-relaxed text-[#eef0fb]">
                {activeLesson.codeExample.code}
              </pre>
            </div>

            <ol className="list-decimal space-y-0.5 pl-4 text-[11px] text-[#a7b0cf]">
              {activeLesson.codeExample.walkthrough.map((w) => (
                <li key={w}>{w}</li>
              ))}
            </ol>

            <div className="flex flex-wrap gap-2 pt-1">
              <button
                type="button"
                onClick={() => goChamber('labs')}
                className="inline-flex items-center gap-1.5 border border-[#a78bfa]/65 bg-[#2a2350] px-3 py-1.5 text-xs font-medium text-[#f1f0f7]"
              >
                <Code2 className="h-3.5 w-3.5" />
                Practice in Lab
              </button>
              <button
                type="button"
                onClick={() => goChamber('mentor')}
                className="inline-flex items-center gap-1.5 border border-white/15 bg-[#161a30] px-3 py-1.5 text-xs text-[#d5daf0]"
              >
                <Compass className="h-3.5 w-3.5" />
                Ask AI Teacher
              </button>
              <button
                type="button"
                onClick={() => goChamber('theatre')}
                className="inline-flex items-center gap-1.5 border border-white/15 bg-[#161a30] px-3 py-1.5 text-xs text-[#d5daf0]"
              >
                <PlayCircle className="h-3.5 w-3.5" />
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
        <div className="space-y-3">
          <div className="flex flex-wrap gap-1.5">
            {['all', 'paradigms', 'patterns', 'distributed', 'data_apis', 'systems', 'platform'].map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setArchCategory(cat)}
                className={`border px-2.5 py-1 font-mono text-[10px] uppercase ${
                  archCategory === cat
                    ? 'border-[#a78bfa] bg-[#2a2350] text-[#f1f0f7]'
                    : 'border-white/10 bg-[#111426] text-[#a7b0cf]'
                }`}
              >
                {cat.replace('_', ' ')}
              </button>
            ))}
          </div>

          <div className="grid max-h-40 grid-cols-2 gap-1.5 overflow-y-auto">
            {filteredArchTopics.map((topic) => (
              <button
                key={topic.id}
                type="button"
                onClick={() => setSelectedArchId(topic.id)}
                className={`border px-2.5 py-1.5 text-left text-xs ${
                  topic.id === activeArch.id
                    ? 'border-[#a78bfa] bg-[#241f44] text-[#f1f0f7]'
                    : 'border-white/10 bg-[#0d101f] text-[#b9c1e0] hover:border-white/25'
                }`}
              >
                {topic.title}
              </button>
            ))}
          </div>

          <AcademyDiagram topic={activeArch} />

          <div className="space-y-2.5 border border-white/10 bg-[#121526]/92 p-3.5 text-xs">
            <div className="flex items-center gap-2">
              <Layers className="h-4 w-4 text-[#c4b5fd]" />
              <h3 className="text-sm font-semibold text-[#f1f0f7]">{activeArch.title}</h3>
            </div>
            <p className="leading-relaxed text-[#c6cde4]">{activeArch.summary}</p>
            <div className="border-t border-white/10 pt-2">
              <p className="font-mono text-[10px] uppercase text-[#a78bfa]">Why It Exists</p>
              <p className="mt-0.5 text-[#c6cde4]">{activeArch.whyItExists}</p>
            </div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
              <div className="border border-white/8 bg-[#0d101f] p-2.5">
                <p className="font-mono text-[10px] uppercase text-[#86efac]">Strengths</p>
                <ul className="mt-1 list-disc space-y-0.5 pl-4 text-[#d5daf0]">
                  {activeArch.tradeOffs.pros.map((p) => (
                    <li key={p}>{p}</li>
                  ))}
                </ul>
              </div>
              <div className="border border-white/8 bg-[#0d101f] p-2.5">
                <p className="font-mono text-[10px] uppercase text-[#fca5a5]">Trade-offs</p>
                <ul className="mt-1 list-disc space-y-0.5 pl-4 text-[#d5daf0]">
                  {activeArch.tradeOffs.cons.map((c) => (
                    <li key={c}>{c}</li>
                  ))}
                </ul>
              </div>
            </div>
            <div>
              <p className="font-mono text-[10px] uppercase text-[#a78bfa]">Implementation Steps</p>
              <ol className="mt-1 list-decimal space-y-0.5 pl-4 text-[#c6cde4]">
                {activeArch.implementationSteps.map((s) => (
                  <li key={s}>{s}</li>
                ))}
              </ol>
            </div>
            <p className="border-t border-white/10 pt-2 text-[#e8d5a8]">
              Practical Project: {activeArch.practicalProject}
            </p>
          </div>
        </div>
      )}

      {/* 04 — Development Laboratories & 07 — Assignment Chambers */}
      {(activeChamber === 'labs' || activeChamber === 'assignments') && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2">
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
              className="border border-white/12 bg-[#0d101f] px-2.5 py-1.5 text-xs text-[#f1f0f7]"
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
              className="min-w-0 flex-1 border border-white/12 bg-[#0d101f] px-2.5 py-1.5 text-xs text-[#f1f0f7]"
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

          {displayTracks.length > 0 ? (
            <AcademyLab
              track={activeTrack}
              lesson={activeLesson}
              signedIn={signedIn}
              onSubmitSolution={handleSubmitSolution}
            />
          ) : (
            <p className="border border-white/10 bg-[#121526]/92 p-4 text-xs text-[#a7b0cf]">Generate your AI learning plan in the Grand Entrance before starting assignments.</p>
          )}
        </div>
      )}

      {/* 05 — Knowledge Library */}
      {activeChamber === 'library' && (
        <div className="space-y-3 border border-white/10 bg-[#121526]/92 p-3.5">
          <div className="flex items-center gap-2">
            <BookOpen className="h-4 w-4 text-[#c4b5fd]" />
            <h3 className="text-sm font-medium text-[#f1f0f7]">Knowledge Library</h3>
          </div>
          <input
            type="text"
            value={libraryFilter}
            onChange={(e) => setLibraryFilter(e.target.value)}
            placeholder="Filter lessons, patterns, concepts, or references…"
            className="w-full border border-white/12 bg-[#0b0e1b] px-3 py-1.5 text-xs text-[#f1f0f7] focus:border-[#a78bfa] focus:outline-none"
          />
          <div className="max-h-[420px] space-y-2 overflow-y-auto">
            {libraryItems.map((it) => (
              <button
                key={`${it.kind}-${it.id}`}
                type="button"
                onClick={it.action}
                className="block w-full border border-white/10 bg-[#0d101f] p-2.5 text-left hover:border-[#a78bfa]/65"
              >
                <p className="font-mono text-[10px] uppercase text-[#a78bfa]">{it.kind}</p>
                <p className="mt-0.5 text-xs font-medium text-[#f1f0f7]">{it.label}</p>
                <p className="mt-0.5 line-clamp-2 text-[11px] text-[#9da7cb]">{it.summary}</p>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* 06 — Lecture Theatre (Real YouTube API when configured; zero fabricated videos) */}
      {activeChamber === 'theatre' && (
        <div className="space-y-3 border border-white/10 bg-[#121526]/92 p-3.5">
          <div className="flex items-center gap-2">
            <PlayCircle className="h-4 w-4 text-[#c4b5fd]" />
            <h3 className="text-sm font-medium text-[#f1f0f7]">Lecture Theatre</h3>
          </div>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              void loadVideos(videoQueryInput);
            }}
            className="flex gap-2"
          >
            <input
              type="text"
              value={videoQueryInput}
              onChange={(e) => setVideoQueryInput(e.target.value)}
              placeholder="Search programming or architecture tutorials…"
              className="min-w-0 flex-1 border border-white/12 bg-[#0b0e1b] px-3 py-1.5 text-xs text-[#f1f0f7] focus:border-[#a78bfa] focus:outline-none"
            />
            <button
              type="submit"
              className="border border-[#c4b5fd]/60 bg-[#3a2f6e] px-3 py-1.5 text-xs font-medium text-white"
            >
              Search
            </button>
          </form>

          {videoState.loading && <p className="text-xs text-[#9da7cb]">Querying YouTube Data API…</p>}

          {!videoState.loading && videoState.note && (
            <div className="space-y-2 border border-white/10 bg-[#0d101f] p-3 text-xs text-[#c6cde4]">
              <p>{videoState.note}</p>
              {videoState.searchUrl && (
                <a
                  href={videoState.searchUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1.5 border border-[#a78bfa]/60 px-2.5 py-1 text-[#c4b5fd] hover:bg-[#1f1b3c]"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  Search directly on YouTube
                </a>
              )}
            </div>
          )}

          {videoState.videos.length > 0 && (
            <div className="space-y-3">
              {videoState.videos.map((v) => (
                <div key={v.videoId} className="space-y-2 border border-white/10 bg-[#0d101f] p-2.5">
                  <div className="aspect-video w-full bg-black">
                    <iframe
                      title={v.title}
                      src={v.embedUrl}
                      allow="accelerometer; encrypted-media; gyroscope; picture-in-picture"
                      allowFullScreen
                      className="h-full w-full"
                    />
                  </div>
                  <div className="flex items-start justify-between gap-2 text-xs">
                    <div>
                      <p className="font-medium text-[#f1f0f7]">{v.title}</p>
                      <p className="text-[11px] text-[#9da7cb]">{v.channelTitle}</p>
                    </div>
                    <a
                      href={v.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="shrink-0 text-[#c4b5fd] hover:underline"
                    >
                      Open
                    </a>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* 08 — Discussion Forum */}
      {activeChamber === 'forum' && (
        <AcademyForum
          posts={forumPosts}
          signedIn={signedIn}
          currentUserId={user?.id ?? null}
          onSearch={(q) => void loadForum(q)}
          onCreatePost={async (payload) => {
            await apiRequest('/api/academy/forum', {
              method: 'POST',
              body: JSON.stringify({ ...payload, lessonId: activeLesson.id }),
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
            await apiRequest(`/api/academy/forum/${encodeURIComponent(postId)}/ai-assist`, {
              method: 'POST',
            });
            await loadForum();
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
      )}

      {/* 09 — AI Mentor Chamber */}
      {activeChamber === 'mentor' && (
        <AcademyMentor
          messages={mentorMessages}
          aiConfigured={status.aiConfigured}
          aiProviderLabel={status.aiProviderLabel}
          aiModel={status.aiModel}
          aiEndpointWarning={status.aiEndpointWarning}
          signedIn={signedIn}
          activeLessonId={activeLesson.id}
          activeLessonTitle={activeLesson.title}
          onAsk={handleAskMentor}
        />
      )}

      {/* 10 — Achievement Gallery */}
      {activeChamber === 'achievements' && (
        <AcademySkillMap
          mastery={mastery}
          progress={progress}
          completedCount={recs.completedLessons}
          totalPlanLessons={recs.totalPlanLessons}
          overallCompletionPct={recs.overallCompletionPct}
        />
      )}
    </div>
  );
}

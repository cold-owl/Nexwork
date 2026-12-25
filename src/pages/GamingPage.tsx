import { useCallback, useEffect, useMemo, useState, type FormEvent } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import {
  ArrowRight,
  Check,
  ExternalLink,
  Search,
  ShieldCheck,
  Trophy,
  Users,
} from 'lucide-react';
import { apiRequest, ApiError } from '../services/api';
import { useAuth } from '../app/AuthContext';
import { updatePageSeo } from '../lib/seo';
import { isSafeHttpUrl } from '../lib/validation';
import {
  GAMING_SEPARATION_INVARIANTS,
  MISSION_DIFFICULTY_META,
  MISSION_TRACK_META,
  type GamingAchievement,
  type GamingPointEntry,
  type MissionDifficulty,
  type MissionTrack,
  type PlayerProgression,
  type SubmissionStatus,
} from '../lib/ecoGaming';
import { Button, LinkButton } from '../components/ui/Button';
import { SkeletonRow } from '../components/ui/StateViews';
import { NysorLobbyPanel } from '../components/gaming/NysorLobbyPanel';
import { SpatialStage } from '../components/spatial/SpatialStage';

type HubTab = 'missions' | 'lobby' | 'nysor' | 'leaderboards' | 'progress';
type LeaderboardScope = 'season' | 'nysor' | 'engineering' | 'team' | 'community' | 'seasonal' | 'overall';

interface MissionListItem {
  id: string;
  slug: string;
  title: string;
  track: MissionTrack;
  difficulty: MissionDifficulty;
  summary: string;
  description: string;
  deliverables: string[];
  pointsReward: number;
  seasonId: string;
  isTeamMission: boolean;
  maxTeamSize: number;
  externalRepoUrl: string | null;
  externalIssueRef: string | null;
  nysorComponent: string | null;
  status: 'open' | 'closed';
  isSample: boolean;
  createdAt: string;
  teamCount: number;
  submissionCount: number;
  viewerTeam: { id: string; name: string; memberCount: number } | null;
  viewerSubmissionStatus: SubmissionStatus | null;
  pendingReviewCount: number;
}

interface TeamMember {
  userId: string;
  username: string;
  displayName: string;
  responsibility: string;
  joinedAt: string;
}

interface MissionTeam {
  id: string;
  missionId: string;
  name: string;
  goalNote: string;
  createdByUserId: string;
  members: TeamMember[];
  createdAt: string;
}

interface MissionSubmission {
  id: string;
  missionId: string;
  missionSlug?: string | null;
  missionTitle?: string;
  missionTrack?: MissionTrack;
  userId: string;
  username: string;
  displayName: string;
  teamId: string | null;
  teamName: string | null;
  summary: string;
  evidenceUrl: string;
  status: SubmissionStatus;
  reviewerUsername: string | null;
  reviewNote: string;
  reviewedAt: string | null;
  createdAt: string;
  isSample: boolean;
}

interface MissionDetailPayload {
  mission: MissionListItem;
  teams: MissionTeam[];
  submissions: MissionSubmission[];
  canReview: boolean;
}

interface LeaderboardRow {
  rank: number;
  userId: string;
  username: string;
  displayName: string;
  scopedPoints: number;
  totalPoints: number;
  level: number;
  levelTitle: string;
  isSample: boolean;
}

interface MyGamingPayload {
  progression: PlayerProgression;
  achievements: GamingAchievement[];
  submissions: MissionSubmission[];
  teams: Array<MissionTeam & { missionSlug: string | null; missionTitle: string }>;
  ledger: Array<GamingPointEntry & { isSample?: boolean }>;
}

const TRACK_OPTIONS: Array<{ value: 'all' | MissionTrack; label: string }> = [
  { value: 'all', label: 'All tracks' },
  { value: 'nysor', label: 'Nysor missions' },
  { value: 'engineering', label: 'Engineering' },
  { value: 'team', label: 'Team' },
  { value: 'community', label: 'Community' },
  { value: 'seasonal', label: 'Seasonal' },
];

const DIFFICULTY_OPTIONS: Array<{ value: 'all' | MissionDifficulty; label: string }> = [
  { value: 'all', label: 'All levels' },
  { value: 'starter', label: 'Starter' },
  { value: 'intermediate', label: 'Intermediate' },
  { value: 'advanced', label: 'Advanced' },
  { value: 'research', label: 'Research' },
];

const LEADERBOARD_SCOPES: Array<{ value: LeaderboardScope; label: string }> = [
  { value: 'season', label: 'This season' },
  { value: 'nysor', label: 'Nysor' },
  { value: 'engineering', label: 'Engineering' },
  { value: 'team', label: 'Team' },
  { value: 'community', label: 'Community' },
  { value: 'seasonal', label: 'Seasonal events' },
  { value: 'overall', label: 'All-time' },
];

const SUBMISSION_STATUS_LABEL: Record<SubmissionStatus, { text: string; cls: string }> = {
  submitted: { text: 'Pending review', cls: 'text-warn' },
  accepted: { text: 'Accepted', cls: 'text-ok' },
  changes_requested: { text: 'Changes requested', cls: 'text-warn' },
  rejected: { text: 'Not accepted', cls: 'text-danger' },
};

function parseInitialTab(params: URLSearchParams): HubTab {
  const tab = params.get('tab');
  if (tab === 'missions' || tab === 'lobby' || tab === 'nysor' || tab === 'leaderboards' || tab === 'progress') return tab;
  if (params.get('track') === 'nysor') return 'nysor';
  return 'missions';
}

export default function GamingPage() {
  const { user } = useAuth();
  const [searchParams, setSearchParams] = useSearchParams();

  const [tab, setTab] = useState<HubTab>(() => parseInitialTab(searchParams));
  const [trackFilter, setTrackFilter] = useState<'all' | MissionTrack>(() => {
    const t = searchParams.get('track');
    if (t === 'engineering' || t === 'nysor' || t === 'team' || t === 'community' || t === 'seasonal') return t;
    return 'all';
  });
  const [difficultyFilter, setDifficultyFilter] = useState<'all' | MissionDifficulty>('all');
  const [query, setQuery] = useState('');

  const [missions, setMissions] = useState<MissionListItem[]>([]);
  const [missionsLoading, setMissionsLoading] = useState(true);
  const [missionsError, setMissionsError] = useState<string | null>(null);

  const [selectedSlug, setSelectedSlug] = useState<string | null>(null);
  const [detail, setDetail] = useState<MissionDetailPayload | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  const [lbScope, setLbScope] = useState<LeaderboardScope>('season');
  const [lbRows, setLbRows] = useState<LeaderboardRow[]>([]);
  const [lbLoading, setLbLoading] = useState(false);

  const [myData, setMyData] = useState<MyGamingPayload | null>(null);
  const [myLoading, setMyLoading] = useState(false);

  // Forms inside Mission Inspector
  const [teamName, setTeamName] = useState('');
  const [teamGoal, setTeamGoal] = useState('');
  const [teamRole, setTeamRole] = useState('');
  const [joinRoleByTeam, setJoinRoleByTeam] = useState<Record<string, string>>({});
  const [subSummary, setSubSummary] = useState('');
  const [subUrl, setSubUrl] = useState('');
  const [subTeamId, setSubTeamId] = useState('');
  const [reviewNotes, setReviewNotes] = useState<Record<string, string>>({});
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'error'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    updatePageSeo({
      title: 'Draftwork Gaming — Missions & Nysor Challenges',
      description:
        'Explore engineering challenges, independent Nysor contribution missions, collaborative team quests, seasonal events, progression, and contextual leaderboards.',
      path: '/gaming',
    });
  }, []);

  // Sync URL query params if navigated externally (e.g. Command Palette -> /gaming?track=nysor)
  useEffect(() => {
    const paramTab = searchParams.get('tab');
    const paramTrack = searchParams.get('track');
    if (paramTab === 'missions' || paramTab === 'lobby' || paramTab === 'nysor' || paramTab === 'leaderboards' || paramTab === 'progress') {
      setTab(paramTab);
    } else if (paramTrack === 'nysor') {
      setTab('nysor');
      setTrackFilter('nysor');
    }
    if (
      paramTrack === 'all' ||
      paramTrack === 'engineering' ||
      paramTrack === 'nysor' ||
      paramTrack === 'team' ||
      paramTrack === 'community' ||
      paramTrack === 'seasonal'
    ) {
      setTrackFilter(paramTrack);
    }
  }, [searchParams]);

  const loadMissions = useCallback(async () => {
    setMissionsLoading(true);
    setMissionsError(null);
    try {
      const data = await apiRequest<{ missions?: MissionListItem[] }>('/api/gaming/missions');
      setMissions(Array.isArray(data?.missions) ? data.missions : []);
    } catch (err) {
      setMissions([]);
      setMissionsError(err instanceof ApiError ? err.message : 'Unable to load missions right now.');
    } finally {
      setMissionsLoading(false);
    }
  }, []);

  const loadDetail = useCallback(async (slug: string) => {
    setDetailLoading(true);
    setFeedback(null);
    try {
      const data = await apiRequest<MissionDetailPayload>(`/api/gaming/missions/${encodeURIComponent(slug)}`);
      const safeTeams = Array.isArray(data?.teams)
        ? data.teams.map((t) => ({ ...t, members: Array.isArray(t.members) ? t.members : [] }))
        : [];
      const safeSubmissions = Array.isArray(data?.submissions) ? data.submissions : [];
      const safeMission = data?.mission
        ? {
            ...data.mission,
            deliverables: Array.isArray(data.mission.deliverables) ? data.mission.deliverables : [],
          }
        : data?.mission;
      setDetail(
        safeMission
          ? {
              mission: safeMission,
              teams: safeTeams,
              submissions: safeSubmissions,
              canReview: data?.canReview === true,
            }
          : null,
      );
      const viewerTeam = user
        ? safeTeams.find((t) => t.members.some((m) => m.userId === user.id))
        : undefined;
      setSubTeamId(viewerTeam?.id ?? '');
    } catch (err) {
      setFeedback({
        kind: 'error',
        text: err instanceof ApiError ? err.message : 'Unable to load mission details.',
      });
    } finally {
      setDetailLoading(false);
    }
  }, [user]);

  const loadLeaderboards = useCallback(async (scope: LeaderboardScope) => {
    setLbLoading(true);
    try {
      const data = await apiRequest<{ entries?: Array<Partial<LeaderboardRow> & { points?: number }> }>(
        `/api/gaming/leaderboards?scope=${encodeURIComponent(scope)}`,
      );
      const rawEntries = Array.isArray(data?.entries) ? data.entries : [];
      setLbRows(
        rawEntries.map((row, idx) => ({
          rank: Number.isFinite(row.rank) ? Number(row.rank) : idx + 1,
          userId: row.userId ?? `${row.username ?? 'member'}-${idx}`,
          username: row.username ?? '',
          displayName: row.displayName ?? row.username ?? 'Member',
          scopedPoints: Number(row.scopedPoints ?? row.points ?? 0),
          totalPoints: Number(row.totalPoints ?? row.scopedPoints ?? row.points ?? 0),
          level: Number.isFinite(row.level) ? Number(row.level) : 1,
          levelTitle: row.levelTitle ?? 'Newcomer',
          isSample: Boolean(row.isSample),
        })),
      );
    } catch {
      setLbRows([]);
    } finally {
      setLbLoading(false);
    }
  }, []);

  const loadMyProgress = useCallback(async () => {
    if (!user) {
      setMyData(null);
      return;
    }
    setMyLoading(true);
    try {
      const data = await apiRequest<Partial<MyGamingPayload>>('/api/gaming/me');
      if (data?.progression) {
        setMyData({
          progression: data.progression,
          achievements: Array.isArray(data.achievements) ? data.achievements : [],
          submissions: Array.isArray(data.submissions) ? data.submissions : [],
          teams: Array.isArray(data.teams) ? data.teams : [],
          ledger: Array.isArray(data.ledger) ? data.ledger : [],
        });
      } else {
        setMyData(null);
      }
    } catch {
      setMyData(null);
    } finally {
      setMyLoading(false);
    }
  }, [user]);

  useEffect(() => {
    void loadMissions();
  }, [loadMissions, user]);

  useEffect(() => {
    if (tab === 'leaderboards') {
      void loadLeaderboards(lbScope);
    } else if (tab === 'progress') {
      void loadMyProgress();
    }
  }, [tab, lbScope, loadLeaderboards, loadMyProgress]);

  useEffect(() => {
    if (user) {
      void loadMyProgress();
    } else {
      setMyData(null);
    }
  }, [user, loadMyProgress]);

  const filteredMissions = useMemo(() => {
    const q = query.trim().toLowerCase();
    return missions.filter((m) => {
      if (tab === 'nysor' && m.track !== 'nysor') return false;
      if (tab === 'missions' && trackFilter !== 'all' && m.track !== trackFilter) return false;
      if (difficultyFilter !== 'all' && m.difficulty !== difficultyFilter) return false;
      if (q) {
        const hay = `${m.title} ${m.summary} ${m.nysorComponent ?? ''} ${m.track}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [missions, tab, trackFilter, difficultyFilter, query]);

  // Select the first visible mission automatically on wide screens when switching filters
  useEffect(() => {
    if (tab !== 'missions' && tab !== 'nysor') return;
    if (filteredMissions.length === 0) {
      setSelectedSlug(null);
      setDetail(null);
      return;
    }
    const stillVisible = selectedSlug && filteredMissions.some((m) => m.slug === selectedSlug);
    if (!stillVisible) {
      const next = filteredMissions[0].slug;
      setSelectedSlug(next);
      void loadDetail(next);
    }
  }, [tab, filteredMissions, selectedSlug, loadDetail]);

  const switchTab = (next: HubTab) => {
    setTab(next);
    setFeedback(null);
    const nextParams = new URLSearchParams(searchParams);
    nextParams.set('tab', next);
    if (next === 'nysor') {
      nextParams.set('track', 'nysor');
    } else if (nextParams.get('track') === 'nysor' && next === 'missions' && trackFilter !== 'nysor') {
      nextParams.delete('track');
    }
    setSearchParams(nextParams, { replace: true });
  };

  const handleOpenMission = (slug: string) => {
    setSelectedSlug(slug);
    void loadDetail(slug);
  };

  const handleCreateTeam = async (e: FormEvent) => {
    e.preventDefault();
    if (!detail) return;
    setBusy(true);
    setFeedback(null);
    try {
      await apiRequest(`/api/gaming/missions/${encodeURIComponent(detail.mission.slug)}/teams`, {
        method: 'POST',
        body: JSON.stringify({ name: teamName, goalNote: teamGoal, responsibility: teamRole || 'Coordinator' }),
      });
      setTeamName('');
      setTeamGoal('');
      setTeamRole('');
      setFeedback({ kind: 'ok', text: 'Team created. Teammates can now join and declare their role.' });
      await Promise.all([loadDetail(detail.mission.slug), loadMissions(), loadMyProgress()]);
    } catch (err) {
      setFeedback({ kind: 'error', text: err instanceof ApiError ? err.message : 'Unable to create team.' });
    } finally {
      setBusy(false);
    }
  };

  const handleJoinTeam = async (teamId: string) => {
    if (!detail) return;
    const responsibility = (joinRoleByTeam[teamId] ?? '').trim();
    if (responsibility.length < 3) {
      setFeedback({ kind: 'error', text: 'Enter your role or responsibility (at least 3 characters) before joining.' });
      return;
    }
    setBusy(true);
    setFeedback(null);
    try {
      await apiRequest(
        `/api/gaming/missions/${encodeURIComponent(detail.mission.slug)}/teams/${encodeURIComponent(teamId)}/join`,
        { method: 'POST', body: JSON.stringify({ responsibility }) },
      );
      setJoinRoleByTeam((prev) => ({ ...prev, [teamId]: '' }));
      setFeedback({ kind: 'ok', text: 'Joined team. Any accepted team submission awards Gaming XP and eligible DP to each member once.' });
      await Promise.all([loadDetail(detail.mission.slug), loadMissions(), loadMyProgress()]);
    } catch (err) {
      setFeedback({ kind: 'error', text: err instanceof ApiError ? err.message : 'Unable to join team.' });
    } finally {
      setBusy(false);
    }
  };

  const handleSubmitEvidence = async (e: FormEvent) => {
    e.preventDefault();
    if (!detail) return;
    setBusy(true);
    setFeedback(null);
    try {
      await apiRequest(`/api/gaming/missions/${encodeURIComponent(detail.mission.slug)}/submissions`, {
        method: 'POST',
        body: JSON.stringify({
          summary: subSummary,
          evidenceUrl: subUrl,
          teamId: subTeamId || undefined,
        }),
      });
      setSubSummary('');
      setSubUrl('');
      setFeedback({
        kind: 'ok',
        text: 'Submission sent for moderator review. Gaming XP and eligible DP are awarded only after verification.',
      });
      await Promise.all([loadDetail(detail.mission.slug), loadMissions(), loadMyProgress()]);
    } catch (err) {
      setFeedback({ kind: 'error', text: err instanceof ApiError ? err.message : 'Unable to submit mission evidence.' });
    } finally {
      setBusy(false);
    }
  };

  const handleReviewSubmission = async (
    submissionId: string,
    decision: 'accepted' | 'changes_requested' | 'rejected',
  ) => {
    if (!detail) return;
    setBusy(true);
    setFeedback(null);
    try {
      const res = await apiRequest<{
        pointsAwardedTotal?: number;
        awardedPoints?: number;
        awardedUserIds?: string[];
      }>(
        `/api/gaming/submissions/${encodeURIComponent(submissionId)}/review`,
        {
          method: 'POST',
          body: JSON.stringify({ decision, reviewNote: reviewNotes[submissionId] ?? '' }),
        },
      );
      const totalAwarded = Number(res?.pointsAwardedTotal ?? res?.awardedPoints ?? 0);
      const memberCount = Array.isArray(res?.awardedUserIds) ? res.awardedUserIds.length : totalAwarded > 0 ? 1 : 0;
      const decisionLabel = SUBMISSION_STATUS_LABEL[decision]?.text ?? decision;
      setFeedback({
        kind: 'ok',
        text:
          decision === 'accepted'
            ? `Accepted. Awarded ${totalAwarded} Gaming XP across ${memberCount} member(s).`
            : `Marked as ${decisionLabel.toLowerCase()}.`,
      });
      await Promise.all([
        loadDetail(detail.mission.slug),
        loadMissions(),
        loadMyProgress(),
        loadLeaderboards(lbScope),
      ]);
    } catch (err) {
      setFeedback({ kind: 'error', text: err instanceof ApiError ? err.message : 'Review action failed.' });
    } finally {
      setBusy(false);
    }
  };

  const viewerIsInAnyTeamOnSelected = Boolean(
    user && detail?.teams.some((t) => t.members.some((m) => m.userId === user.id)),
  );
  const myViewerTeamOnSelected = user
    ? detail?.teams.find((t) => t.members.some((m) => m.userId === user.id)) ?? null
    : null;

  const isCatalogView = tab === 'missions' || tab === 'nysor';

  return (
    <div className="min-h-full">
      {/* Full-bleed obsidian Gaming Arena masthead */}
      <header className="relative bg-canvas-subtle border-b border-line overflow-hidden">
        <div className="relative h-[300px] sm:h-[340px] lg:h-[370px] w-full">
          <div className="absolute inset-0 lg:left-[26%]">
            <SpatialStage
              kind="gaming"
              frameless
              data={{
                seed: user?.username ?? 'draftwork-gaming',
                primaryCount: myData?.progression.level ?? 3,
                secondaryCount: myData?.progression.totalPoints ?? 0,
              }}
              heightClass="h-full"
            />
          </div>
          <div className="pointer-events-none absolute inset-0 bg-gradient-to-r from-canvas via-canvas/70 via-35% to-transparent" />
          <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-canvas via-transparent to-canvas/20" />

          <div className="absolute inset-0 max-w-[1360px] mx-auto px-5 md:px-10 py-8 lg:py-10 flex flex-col justify-between">
            <div className="flex flex-wrap items-center justify-between gap-4">
              <p className="font-mono text-[11px] uppercase tracking-[0.16em] text-accent">
                03 / Arena · {GAMING_SEPARATION_INVARIANTS.currentSeasonLabel}
              </p>
              <Link
                to="/wallet"
                className="text-[11px] font-mono text-ink-secondary hover:text-accent transition-colors"
              >
                DP Wallet &rarr;
              </Link>
            </div>

            <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-6">
              <div className="max-w-xl">
                <h1 className="font-display text-4xl sm:text-5xl font-semibold tracking-[-0.03em] leading-[0.98] text-ink">
                  Draftwork arena
                </h1>
                <p className="mt-3 text-sm leading-relaxed text-ink-secondary max-w-lg">
                  Structured missions, team quests, and independent{' '}
                  <span className="text-ink font-medium">cold-owl/project-nysor</span> challenges. Gaming XP tracks progression; accepted work earns universal DP.
                </p>
              </div>

              {user && myData?.progression ? (
                <div className="lg:min-w-[260px] border-l border-line-strong pl-5">
                  <div className="flex items-baseline justify-between gap-4">
                    <div>
                      <p className="font-mono text-[11px] text-ink-muted uppercase tracking-[0.12em]">
                        Level {myData.progression.level}
                      </p>
                      <p className="font-display text-lg font-medium text-ink">
                        {myData.progression.levelTitle}
                      </p>
                    </div>
                    <p className="font-mono text-sm font-semibold text-ink tabular-nums">
                      {myData.progression.seasonPoints} <span className="text-[11px] font-normal text-ink-muted">XP</span>
                    </p>
                  </div>
                  <div
                    className="mt-2.5 h-[2px] w-full bg-line overflow-hidden"
                    role="progressbar"
                    aria-valuenow={myData.progression.progressPercent}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    aria-label="Level progression"
                  >
                    <div
                      className="h-full bg-accent transition-all duration-300"
                      style={{ width: `${myData.progression.progressPercent}%` }}
                    />
                  </div>
                  <div className="mt-1.5 flex items-center justify-between text-[11px] text-ink-muted font-mono tabular-nums">
                    <span>{myData.progression.totalPoints} total</span>
                    <span>Next: {myData.progression.nextLevelPoints}</span>
                  </div>
                </div>
              ) : !user ? (
                <div className="flex flex-wrap items-center gap-3 shrink-0">
                  <LinkButton to="/login" variant="primary" size="md">
                    Sign in to track XP
                  </LinkButton>
                  <Link
                    to="/achievements"
                    className="text-xs font-mono text-ink-secondary hover:text-ink transition-colors"
                  >
                    Achievements
                  </Link>
                </div>
              ) : null}
            </div>
          </div>
        </div>

        {/* Bottom-anchored ruled tab strip */}
        <div className="border-t border-line bg-canvas/95 overflow-x-auto">
          <div className="max-w-[1360px] mx-auto px-5 md:px-10 flex flex-wrap items-center justify-between gap-4">
            <div
              role="tablist"
              aria-label="Draftwork Gaming sections"
              className="flex items-center gap-7 min-w-max"
            >
              {(
                [
                  { id: 'missions', label: 'All missions' },
                  { id: 'lobby', label: 'Nysor lobby' },
                  { id: 'nysor', label: 'Nysor challenges' },
                  { id: 'leaderboards', label: 'Leaderboards' },
                  { id: 'progress', label: 'My progress' },
                ] as const
              ).map((item) => {
                const active = tab === item.id;
                return (
                  <button
                    key={item.id}
                    role="tab"
                    type="button"
                    aria-selected={active}
                    onClick={() => switchTab(item.id)}
                    className={`relative py-3.5 text-xs font-mono uppercase tracking-[0.12em] transition-colors cursor-pointer whitespace-nowrap ${
                      active ? 'text-ink' : 'text-ink-muted hover:text-ink-secondary'
                    }`}
                  >
                    {item.label}
                    {active ? (
                      <span className="absolute left-0 right-0 bottom-0 h-[2px] bg-accent" />
                    ) : null}
                  </button>
                );
              })}
            </div>

            <span className="hidden xl:inline-flex items-center gap-1.5 text-[11px] font-mono text-ink-muted">
              <ShieldCheck className="w-3.5 h-3.5 text-ink-secondary" aria-hidden="true" />
              Separate from real money &amp; PR
            </span>
          </div>
        </div>
      </header>

      <div className="max-w-[1360px] mx-auto px-5 md:px-10 py-8 lg:py-10">

      {/* NYSOR RANKED CONTRIBUTOR LOBBY */}
      {tab === 'lobby' ? (
        <section role="tabpanel" aria-label="Nysor Ranked Contributor Lobby" className="mt-8">
          <NysorLobbyPanel />
        </section>
      ) : null}

      {/* MISSIONS & NYSOR CATALOG */}
      {isCatalogView ? (
        <section
          role="tabpanel"
          aria-label={tab === 'nysor' ? 'Nysor contribution missions' : 'All gaming missions'}
          className="mt-8"
        >
          {tab === 'nysor' ? (
            <div className="mb-6 rounded-xl border border-line bg-canvas-subtle p-5 flex flex-col md:flex-row md:items-center justify-between gap-4">
              <div className="max-w-2xl">
                <p className="text-xs font-medium text-ink-muted">Independent repository</p>
                <h2 className="mt-1 text-base font-semibold text-ink">
                  Contributing to cold-owl/project-nysor
                </h2>
                <p className="mt-1.5 text-sm text-ink-secondary leading-relaxed">
                  Nysor stays standalone with its own C++ block-graph runtime, Dissolver contracts,
                  and Taskflow parallel execution. These starter and advanced missions guide real
                  contributions — Draftwork links externally and does not execute Nysor runtimes or
                  sync GitHub automatically in this preview.
                </p>
              </div>
              <a
                href="https://github.com/cold-owl/project-nysor"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 text-sm font-medium text-accent hover:underline whitespace-nowrap shrink-0"
              >
                Open project-nysor on GitHub
                <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
              </a>
            </div>
          ) : null}

          {/* Filters */}
          <div className="flex flex-col md:flex-row md:items-center gap-3 mb-6">
            <div className="relative flex-1 max-w-sm">
              <Search className="w-4 h-4 text-ink-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Search missions, components, or tracks..."
                aria-label="Search missions"
                className="w-full h-9 pl-9 pr-3 rounded-md border border-line bg-surface text-sm text-ink placeholder:text-ink-muted focus:outline-none focus:ring-2 focus:ring-accent/30"
              />
            </div>

            {tab === 'missions' ? (
              <label className="flex items-center gap-2 text-xs text-ink-secondary">
                <span>Track</span>
                <select
                  value={trackFilter}
                  onChange={(e) => setTrackFilter(e.target.value as 'all' | MissionTrack)}
                  className="h-9 px-2.5 rounded-md border border-line bg-surface text-sm text-ink focus:outline-none focus:ring-2 focus:ring-accent/30"
                >
                  {TRACK_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </label>
            ) : null}

            <label className="flex items-center gap-2 text-xs text-ink-secondary">
              <span>Difficulty</span>
              <select
                value={difficultyFilter}
                onChange={(e) => setDifficultyFilter(e.target.value as 'all' | MissionDifficulty)}
                className="h-9 px-2.5 rounded-md border border-line bg-surface text-sm text-ink focus:outline-none focus:ring-2 focus:ring-accent/30"
              >
                {DIFFICULTY_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </label>
          </div>

          {missionsLoading ? (
            <div className="space-y-3">
              <SkeletonRow />
              <SkeletonRow />
              <SkeletonRow />
            </div>
          ) : missionsError ? (
            <div className="rounded-xl border border-line bg-surface p-6 text-sm text-danger">
              {missionsError}
            </div>
          ) : filteredMissions.length === 0 ? (
            <div className="rounded-xl border border-line bg-surface p-8 text-center">
              <p className="text-sm text-ink-secondary">No missions match your current filters.</p>
              <button
                type="button"
                onClick={() => {
                  setQuery('');
                  setTrackFilter('all');
                  setDifficultyFilter('all');
                }}
                className="mt-3 text-sm font-medium text-accent hover:underline cursor-pointer"
              >
                Reset filters
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
              {/* Left: Mission List */}
              <div className="lg:col-span-5 divide-y divide-line rounded-xl border border-line bg-surface overflow-hidden">
                {filteredMissions.map((m) => {
                  const selected = selectedSlug === m.slug;
                  return (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => handleOpenMission(m.slug)}
                      aria-pressed={selected}
                      className={`w-full text-left p-4 md:p-5 transition-colors cursor-pointer ${
                        selected ? 'bg-accent-soft/60' : 'hover:bg-surface-hover'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-3">
                        <span className="font-mono text-[11px] text-ink-muted">
                          {MISSION_TRACK_META[m.track]?.label ?? m.track} · {MISSION_DIFFICULTY_META[m.difficulty]?.label ?? m.difficulty}
                        </span>
                        <span className="font-mono text-xs font-semibold text-ink tabular-nums shrink-0">
                          {m.pointsReward} XP
                        </span>
                      </div>

                      <h3 className="mt-1.5 text-[15px] font-semibold text-ink leading-snug">
                        {m.title}
                      </h3>

                      <p className="mt-1.5 text-sm text-ink-secondary line-clamp-2 leading-relaxed">
                        {m.summary}
                      </p>

                      <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-ink-muted">
                        <span>{m.isTeamMission ? `Team (up to ${m.maxTeamSize})` : 'Solo'}</span>
                        {m.nysorComponent ? <span>· {m.nysorComponent}</span> : null}
                        {m.isSample ? <span>· Sample</span> : null}
                        {m.viewerSubmissionStatus && SUBMISSION_STATUS_LABEL[m.viewerSubmissionStatus] ? (
                          <span className={`font-medium ${SUBMISSION_STATUS_LABEL[m.viewerSubmissionStatus].cls}`}>
                            · {SUBMISSION_STATUS_LABEL[m.viewerSubmissionStatus].text}
                          </span>
                        ) : null}
                        {m.pendingReviewCount > 0 ? (
                          <span className="text-warn font-medium">
                            · {m.pendingReviewCount} awaiting review
                          </span>
                        ) : null}
                      </div>
                    </button>
                  );
                })}
              </div>

              {/* Right: Mission Inspector */}
              <div className="lg:col-span-7 rounded-xl border border-line bg-surface p-5 md:p-7 lg:sticky lg:top-[76px]">
                {detailLoading && !detail ? (
                  <SkeletonRow />
                ) : detail ? (
                  <div>
                    <div className="flex flex-wrap items-start justify-between gap-4 pb-5 border-b border-line">
                      <div className="min-w-0 flex-1">
                        <p className="font-mono text-xs text-ink-muted">
                          {MISSION_TRACK_META[detail.mission.track]?.label ?? detail.mission.track} ·{' '}
                          {MISSION_DIFFICULTY_META[detail.mission.difficulty]?.label ?? detail.mission.difficulty}
                          {detail.mission.isSample ? ' · Sample mission' : ''}
                        </p>
                        <h2 className="mt-1.5 text-xl md:text-2xl font-semibold tracking-tight text-ink">
                          {detail.mission.title}
                        </h2>
                        {detail.mission.nysorComponent ? (
                          <p className="mt-1 text-xs text-ink-secondary">
                            Nysor focus: {detail.mission.nysorComponent}
                          </p>
                        ) : null}
                      </div>
                      <div className="text-right shrink-0">
                        <p className="font-mono text-2xl font-semibold text-ink tabular-nums">
                          {detail.mission.pointsReward}
                        </p>
                        <p className="text-xs text-ink-muted">Gaming XP</p>
                      </div>
                    </div>

                    <p className="mt-5 text-sm leading-relaxed text-ink-secondary max-w-[65ch]">
                      {detail.mission.description}
                    </p>

                    {detail.mission.externalRepoUrl && isSafeHttpUrl(detail.mission.externalRepoUrl) ? (
                      <div className="mt-4">
                        <a
                          href={detail.mission.externalRepoUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1.5 text-sm font-medium text-accent hover:underline"
                        >
                          View external repository ({detail.mission.externalIssueRef ?? 'reference'})
                          <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                        </a>
                      </div>
                    ) : null}

                    {/* Deliverables */}
                    <div className="mt-6">
                      <h3 className="text-xs font-semibold text-ink uppercase tracking-wide">
                        Expected deliverables
                      </h3>
                      <ul className="mt-2.5 space-y-2">
                        {detail.mission.deliverables.map((item) => (
                          <li key={item} className="flex items-start gap-2.5 text-sm text-ink-secondary">
                            <Check className="w-4 h-4 text-accent shrink-0 mt-0.5" aria-hidden="true" />
                            <span>{item}</span>
                          </li>
                        ))}
                      </ul>
                    </div>

                    {feedback ? (
                      <div
                        role="status"
                        className={`mt-6 rounded-lg border px-4 py-3 text-sm ${
                          feedback.kind === 'ok'
                            ? 'border-line bg-canvas-subtle text-ok'
                            : 'border-line bg-canvas-subtle text-danger'
                        }`}
                      >
                        {feedback.text}
                      </div>
                    ) : null}

                    {/* Collaborative Teams */}
                    {detail.mission.isTeamMission ? (
                      <div className="mt-7 pt-6 border-t border-line">
                        <div className="flex items-center justify-between gap-2">
                          <h3 className="text-sm font-semibold text-ink flex items-center gap-2">
                            <Users className="w-4 h-4 text-ink-secondary" aria-hidden="true" />
                            Collaborative teams ({detail.teams.length})
                          </h3>
                          <span className="text-xs text-ink-muted font-mono tabular-nums">
                            Max {detail.mission.maxTeamSize} members/team
                          </span>
                        </div>

                        {detail.teams.length > 0 ? (
                          <div className="mt-3 space-y-3">
                            {detail.teams.map((t) => {
                              const alreadyMember = Boolean(user && t.members.some((m) => m.userId === user.id));
                              const full = t.members.length >= detail.mission.maxTeamSize;
                              return (
                                <div key={t.id} className="rounded-lg border border-line bg-canvas-subtle p-4">
                                  <div className="flex items-baseline justify-between gap-3">
                                    <p className="text-sm font-semibold text-ink">{t.name}</p>
                                    <span className="font-mono text-xs text-ink-muted tabular-nums">
                                      {t.members.length}/{detail.mission.maxTeamSize}
                                    </span>
                                  </div>
                                  {t.goalNote ? (
                                    <p className="mt-1 text-xs text-ink-secondary">{t.goalNote}</p>
                                  ) : null}
                                  <ul className="mt-2.5 space-y-1 text-xs text-ink-secondary">
                                    {t.members.map((mem) => (
                                      <li key={mem.userId}>
                                        <span className="font-medium text-ink">{mem.displayName}</span> —{' '}
                                        {mem.responsibility}
                                      </li>
                                    ))}
                                  </ul>

                                  {user && !viewerIsInAnyTeamOnSelected && !full ? (
                                    <div className="mt-3 flex flex-col sm:flex-row gap-2">
                                      <input
                                        type="text"
                                        value={joinRoleByTeam[t.id] ?? ''}
                                        onChange={(e) =>
                                          setJoinRoleByTeam((prev) => ({ ...prev, [t.id]: e.target.value }))
                                        }
                                        placeholder="Your role (e.g., unit tests, docs)"
                                        aria-label={`Your role in ${t.name}`}
                                        className="flex-1 h-8 px-2.5 rounded-md border border-line bg-surface text-xs text-ink placeholder:text-ink-muted focus:outline-none focus:ring-2 focus:ring-accent/30"
                                      />
                                      <Button
                                        type="button"
                                        size="sm"
                                        variant="secondary"
                                        disabled={busy}
                                        onClick={() => void handleJoinTeam(t.id)}
                                      >
                                        Join team
                                      </Button>
                                    </div>
                                  ) : alreadyMember ? (
                                    <p className="mt-2.5 text-xs font-medium text-ok">You are on this team</p>
                                  ) : null}
                                </div>
                              );
                            })}
                          </div>
                        ) : (
                          <p className="mt-2 text-xs text-ink-muted">No teams formed yet for this mission.</p>
                        )}

                        {user && !viewerIsInAnyTeamOnSelected ? (
                          <form onSubmit={handleCreateTeam} className="mt-4 rounded-lg border border-line p-4 space-y-3">
                            <p className="text-xs font-semibold text-ink">Start a new team</p>
                            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                              <input
                                type="text"
                                required
                                minLength={3}
                                value={teamName}
                                onChange={(e) => setTeamName(e.target.value)}
                                placeholder="Team name"
                                aria-label="Team name"
                                className="h-9 px-3 rounded-md border border-line bg-canvas text-sm text-ink placeholder:text-ink-muted focus:outline-none focus:ring-2 focus:ring-accent/30"
                              />
                              <input
                                type="text"
                                required
                                minLength={3}
                                value={teamRole}
                                onChange={(e) => setTeamRole(e.target.value)}
                                placeholder="Your responsibility"
                                aria-label="Your responsibility"
                                className="h-9 px-3 rounded-md border border-line bg-canvas text-sm text-ink placeholder:text-ink-muted focus:outline-none focus:ring-2 focus:ring-accent/30"
                              />
                            </div>
                            <input
                              type="text"
                              value={teamGoal}
                              onChange={(e) => setTeamGoal(e.target.value)}
                              placeholder="Short goal or coordination note (optional)"
                              aria-label="Team goal note"
                              className="w-full h-9 px-3 rounded-md border border-line bg-canvas text-sm text-ink placeholder:text-ink-muted focus:outline-none focus:ring-2 focus:ring-accent/30"
                            />
                            <Button type="submit" size="sm" variant="secondary" disabled={busy}>
                              Create team
                            </Button>
                          </form>
                        ) : null}
                      </div>
                    ) : null}

                    {/* Submit completion evidence */}
                    <div className="mt-7 pt-6 border-t border-line">
                      <h3 className="text-sm font-semibold text-ink">Submit mission evidence</h3>
                      <p className="mt-1 text-xs text-ink-secondary">
                        Submissions enter <span className="font-medium text-ink">Pending review</span>. Only a
                        moderator or admin (never the submitter) can verify evidence and award Gaming XP and eligible DP.
                      </p>

                      {user ? (
                        <form onSubmit={handleSubmitEvidence} className="mt-4 space-y-3">
                          <input
                            type="url"
                            required
                            value={subUrl}
                            onChange={(e) => setSubUrl(e.target.value)}
                            placeholder="https://github.com/owner/repo/pull/..."
                            aria-label="Evidence URL"
                            className="w-full h-9 px-3 rounded-md border border-line bg-canvas text-sm text-ink placeholder:text-ink-muted focus:outline-none focus:ring-2 focus:ring-accent/30"
                          />
                          <textarea
                            required
                            minLength={15}
                            rows={3}
                            value={subSummary}
                            onChange={(e) => setSubSummary(e.target.value)}
                            placeholder="Summarize what you built, tested, or documented and any known limitations..."
                            aria-label="Completion summary"
                            className="w-full px-3 py-2 rounded-md border border-line bg-canvas text-sm text-ink placeholder:text-ink-muted focus:outline-none focus:ring-2 focus:ring-accent/30"
                          />
                          {myViewerTeamOnSelected ? (
                            <label className="flex items-center gap-2 text-xs text-ink-secondary">
                              <input
                                type="checkbox"
                                checked={subTeamId === myViewerTeamOnSelected.id}
                                onChange={(e) =>
                                  setSubTeamId(e.target.checked ? myViewerTeamOnSelected.id : '')
                                }
                              />
                              Submit on behalf of team <span className="font-medium text-ink">{myViewerTeamOnSelected.name}</span>
                            </label>
                          ) : null}
                          <Button type="submit" size="sm" variant="primary" disabled={busy}>
                            Submit for review
                          </Button>
                        </form>
                      ) : (
                        <div className="mt-3">
                          <LinkButton to="/login" variant="secondary" size="sm">
                            Sign in to submit evidence
                          </LinkButton>
                        </div>
                      )}
                    </div>

                    {/* Submissions list (viewer's own, or all if mod/admin) */}
                    {detail.submissions.length > 0 ? (
                      <div className="mt-7 pt-6 border-t border-line">
                        <h3 className="text-sm font-semibold text-ink">
                          {detail.canReview ? 'Submissions (moderator view)' : 'Your submissions'}
                        </h3>
                        <div className="mt-3 divide-y divide-line">
                          {detail.submissions.map((sub) => (
                            <div key={sub.id} className="py-4 first:pt-2 last:pb-0 space-y-2">
                              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                                <span className="font-medium text-ink">
                                  {sub.displayName}
                                  {sub.teamName ? ` · Team ${sub.teamName}` : ''}
                                  {sub.isSample ? ' · Sample' : ''}
                                </span>
                                <span className={`font-medium ${SUBMISSION_STATUS_LABEL[sub.status]?.cls ?? 'text-ink-muted'}`}>
                                  {SUBMISSION_STATUS_LABEL[sub.status]?.text ?? sub.status}
                                </span>
                              </div>
                              <p className="text-sm text-ink-secondary leading-relaxed">{sub.summary}</p>
                              {isSafeHttpUrl(sub.evidenceUrl) ? (
                                <a
                                  href={sub.evidenceUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1 text-xs text-accent hover:underline break-all"
                                >
                                  {sub.evidenceUrl}
                                  <ExternalLink className="w-3 h-3 shrink-0" aria-hidden="true" />
                                </a>
                              ) : null}
                              {sub.reviewNote ? (
                                <p className="text-xs text-ink-muted">
                                  Reviewer note ({sub.reviewerUsername ?? 'reviewer'}): {sub.reviewNote}
                                </p>
                              ) : null}

                              {detail.canReview &&
                              user &&
                              sub.userId !== user.id &&
                              sub.status !== 'accepted' ? (
                                <div className="pt-2 space-y-2">
                                  <input
                                    type="text"
                                    value={reviewNotes[sub.id] ?? ''}
                                    onChange={(e) =>
                                      setReviewNotes((prev) => ({ ...prev, [sub.id]: e.target.value }))
                                    }
                                    placeholder="Optional review note"
                                    aria-label={`Review note for ${sub.displayName}`}
                                    className="w-full h-8 px-2.5 rounded-md border border-line bg-canvas text-xs text-ink placeholder:text-ink-muted"
                                  />
                                  <div className="flex flex-wrap gap-2">
                                    <Button
                                      type="button"
                                      size="sm"
                                      variant="primary"
                                      disabled={busy}
                                      onClick={() => void handleReviewSubmission(sub.id, 'accepted')}
                                    >
                                      Accept &amp; award {detail.mission.pointsReward} XP
                                    </Button>
                                    <Button
                                      type="button"
                                      size="sm"
                                      variant="secondary"
                                      disabled={busy}
                                      onClick={() => void handleReviewSubmission(sub.id, 'changes_requested')}
                                    >
                                      Request changes
                                    </Button>
                                    <Button
                                      type="button"
                                      size="sm"
                                      variant="ghost"
                                      disabled={busy}
                                      onClick={() => void handleReviewSubmission(sub.id, 'rejected')}
                                    >
                                      Reject
                                    </Button>
                                  </div>
                                </div>
                              ) : null}
                            </div>
                          ))}
                        </div>
                      </div>
                    ) : null}
                  </div>
                ) : (
                  <p className="text-sm text-ink-muted">Select a mission to view deliverables and teams.</p>
                )}
              </div>
            </div>
          )}
        </section>
      ) : null}

      {/* CONTEXTUAL LEADERBOARDS */}
      {tab === 'leaderboards' ? (
        <section role="tabpanel" aria-label="Contextual leaderboards" className="mt-8">
          <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 mb-6">
            <div>
              <h2 className="text-lg font-semibold text-ink flex items-center gap-2">
                <Trophy className="w-4 h-4 text-ink-secondary" aria-hidden="true" />
                Contextual leaderboards
              </h2>
              <p className="mt-1 text-sm text-ink-secondary">
                Ranked strictly by reviewed Gaming XP — newcomer-friendly seasonal scopes keep
                participation open without rewarding popularity or spending.
              </p>
            </div>
            <label className="flex items-center gap-2 text-xs text-ink-secondary shrink-0">
              <span>Scope</span>
              <select
                value={lbScope}
                onChange={(e) => setLbScope(e.target.value as LeaderboardScope)}
                className="h-9 px-2.5 rounded-md border border-line bg-surface text-sm text-ink focus:outline-none focus:ring-2 focus:ring-accent/30"
              >
                {LEADERBOARD_SCOPES.map((s) => (
                  <option key={s.value} value={s.value}>
                    {s.label}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="rounded-xl border border-line bg-surface overflow-x-auto">
            {lbLoading ? (
              <div className="p-6">
                <SkeletonRow />
              </div>
            ) : lbRows.length === 0 ? (
              <p className="p-8 text-sm text-ink-secondary text-center">
                No verified Gaming XP recorded for this scope yet. Complete a mission to appear here.
              </p>
            ) : (
              <table className="w-full text-left text-sm">
                <thead className="border-b border-line bg-canvas-subtle text-xs text-ink-muted">
                  <tr>
                    <th className="py-3 px-4 font-medium">Rank</th>
                    <th className="py-3 px-4 font-medium">Participant</th>
                    <th className="py-3 px-4 font-medium">Level</th>
                    <th className="py-3 px-4 font-medium text-right">
                      {LEADERBOARD_SCOPES.find((s) => s.value === lbScope)?.label ?? 'Points'} XP
                    </th>
                    <th className="py-3 px-4 font-medium text-right">All-time XP</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {lbRows.map((row) => (
                    <tr key={row.userId} className="hover:bg-surface-hover transition-colors">
                      <td className="py-3.5 px-4 font-mono text-xs text-ink-muted tabular-nums">
                        #{row.rank}
                      </td>
                      <td className="py-3.5 px-4">
                        <Link
                          to={`/u/${encodeURIComponent(row.username)}`}
                          className="font-medium text-ink hover:text-accent transition-colors"
                        >
                          {row.displayName}
                        </Link>
                        {row.isSample ? (
                          <span className="ml-2 text-[11px] text-ink-muted">Sample</span>
                        ) : null}
                      </td>
                      <td className="py-3.5 px-4 text-ink-secondary">
                        Lv. {row.level} · {row.levelTitle}
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono font-semibold text-ink tabular-nums">
                        {row.scopedPoints}
                      </td>
                      <td className="py-3.5 px-4 text-right font-mono text-ink-muted tabular-nums">
                        {row.totalPoints}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
          <p className="mt-3 text-xs text-ink-muted">
            Preview entries marked <span className="text-ink-secondary">Sample</span> demonstrate how
            reviewed Gaming XP populates contextual leaderboards locally.
          </p>
        </section>
      ) : null}

      {/* MY PROGRESS */}
      {tab === 'progress' ? (
        <section role="tabpanel" aria-label="My gaming progression" className="mt-8 space-y-8">
          {!user ? (
            <div className="rounded-xl border border-line bg-surface p-10 text-center">
              <h2 className="text-lg font-semibold text-ink">Sign in to track your mission progress</h2>
              <p className="mt-2 text-sm text-ink-secondary max-w-md mx-auto">
                Your Gaming XP history, level progression, team memberships, and gaming
                achievements stay tied to your existing Draftwork account.
              </p>
              <div className="mt-5 flex items-center justify-center gap-3">
                <LinkButton to="/login" variant="primary" size="sm">
                  Sign in
                </LinkButton>
                <LinkButton to="/register" variant="secondary" size="sm">
                  Create account
                </LinkButton>
              </div>
            </div>
          ) : myLoading || !myData ? (
            <SkeletonRow />
          ) : (
            <>
              {/* Track Breakdown */}
              <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
                {(Object.keys(MISSION_TRACK_META) as MissionTrack[]).map((track) => (
                  <div key={track} className="rounded-xl border border-line bg-surface p-4">
                    <p className="text-xs text-ink-muted">{MISSION_TRACK_META[track]?.label ?? track}</p>
                    <p className="mt-1.5 font-mono text-2xl font-semibold text-ink tabular-nums">
                      {myData.progression?.pointsByTrack?.[track] ?? 0}
                    </p>
                    <p className="text-[11px] text-ink-muted">XP</p>
                  </div>
                ))}
              </div>

              {/* Gaming Achievements */}
              <div>
                <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                  <h2 className="text-base font-semibold text-ink">Gaming achievements</h2>
                  <Link
                    to="/achievements"
                    className="inline-flex items-center gap-1 text-xs font-medium text-accent hover:underline"
                  >
                    View platform-wide achievements
                    <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
                  </Link>
                </div>
                <div className="divide-y divide-line rounded-xl border border-line bg-surface">
                  {myData.achievements.map((ach) => (
                    <div key={ach.id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                      <div>
                        <p className={`text-sm font-medium ${ach.earned ? 'text-ink' : 'text-ink-secondary'}`}>
                          {ach.title}
                        </p>
                        <p className="text-xs text-ink-muted mt-0.5">{ach.requirement}</p>
                      </div>
                      <span
                        className={`font-mono text-xs tabular-nums shrink-0 ${
                          ach.earned ? 'text-ok font-semibold' : 'text-ink-muted'
                        }`}
                      >
                        {ach.earned ? 'Earned' : ach.progress}
                      </span>
                    </div>
                  ))}
                </div>
              </div>

              {/* Submission History */}
              <div>
                <h2 className="text-base font-semibold text-ink mb-3">Submission history</h2>
                {myData.submissions.length === 0 ? (
                  <p className="rounded-xl border border-line bg-surface p-6 text-sm text-ink-secondary">
                    No mission submissions yet. Pick a Starter mission or a Nysor challenge to begin.
                  </p>
                ) : (
                  <div className="divide-y divide-line rounded-xl border border-line bg-surface">
                    {myData.submissions.map((sub) => (
                      <div key={sub.id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-sm font-medium text-ink truncate">
                            {sub.missionTitle}
                            {sub.teamName ? ` · Team ${sub.teamName}` : ''}
                          </p>
                          <p className="text-xs text-ink-muted mt-0.5">{sub.summary}</p>
                        </div>
                        <span className={`text-xs font-medium shrink-0 ${SUBMISSION_STATUS_LABEL[sub.status]?.cls ?? 'text-ink-muted'}`}>
                          {SUBMISSION_STATUS_LABEL[sub.status]?.text ?? sub.status}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Derived Gaming XP History */}
              <div>
                <h2 className="text-base font-semibold text-ink mb-3">Gaming XP history</h2>
                {myData.ledger.length === 0 ? (
                  <p className="rounded-xl border border-line bg-surface p-6 text-sm text-ink-secondary">
                    No Gaming XP recorded yet. XP appears here once a moderator verifies a mission submission.
                  </p>
                ) : (
                  <div className="divide-y divide-line rounded-xl border border-line bg-surface">
                    {myData.ledger.map((entry) => (
                      <div key={entry.id} className="p-4 flex items-center justify-between gap-4 text-sm">
                        <div className="min-w-0">
                          <p className="text-ink truncate">
                            {entry.reason}
                            {entry.isSample ? (
                              <span className="ml-2 text-xs text-ink-muted">Sample</span>
                            ) : null}
                          </p>
                          <p className="text-xs text-ink-muted font-mono mt-0.5">
                            {entry.track} · {entry.seasonId}
                          </p>
                        </div>
                        <span className="font-mono font-semibold text-ok tabular-nums shrink-0">
                          +{entry.delta} XP
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </>
          )}
        </section>
      ) : null}
      </div>
    </div>
  );
}

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { ArrowRight, Bookmark } from 'lucide-react';
import { apiRequest } from '../services/api';
import { useAuth } from '../app/AuthContext';
import { updatePageSeo } from '../lib/seo';
import {
  EXPERIENCE_PROFILE_STORAGE_KEY,
  readSavedExperiencePreference,
  resolveExperienceProfile,
} from '../lib/ecosystem';
import type { ContributionRecord, NotificationItem, ProjectSummary, PublicUser } from '../types/domain';
import {
  classifyProjectActivity,
  computeContributorDemand,
  recommendProjectsForUser,
} from '../lib/filters';
import {
  formatMaturityLabel,
  formatRelativeDate,
  formatShortDate,
  formatVerificationLabel,
} from '../lib/format';
import { Button, LinkButton } from '../components/ui/Button';
import { EmptyState, SkeletonRow } from '../components/ui/StateViews';
import { PendingInvitationsCard } from '../components/settings/Phase26AppPanels';
import { DashboardEcosystemPanel } from '../components/ecosystem/DashboardEcosystemPanel';
import { SpatialStage } from '../components/spatial/SpatialStage';

interface DashboardResponse {
  user: PublicUser;
  createdProjects: ProjectSummary[];
  joinedProjects: ProjectSummary[];
  assignedTasks: Array<{ id: string; title: string; status: string; projectName: string; projectSlug: string }>;
  bookmarkedProjects: ProjectSummary[];
  notifications: NotificationItem[];
  contributions: ContributionRecord[];
  pendingRequests: Array<{
    id: string;
    projectId: string;
    projectName: string;
    projectSlug: string;
    userId: string;
    displayName: string;
    username: string;
    skills: string[];
    requestMessage?: string | null;
    requestSkills?: string | null;
  }>;
  upcomingMilestones?: Array<{
    id: string;
    title: string;
    status: string;
    dueDate: string | null;
    projectName: string;
    projectSlug: string;
  }>;
}

interface NetworkDashboardSummary {
  counts: {
    connections: number;
    incomingRequests: number;
    unreadConversations: number;
    joinedSpaces: number;
  };
  recentConnections: Array<{
    id: string;
    username: string;
    displayName: string;
  }>;
  recommendedSpaces: Array<{
    id: string;
    slug: string;
    name: string;
    description: string;
    memberCount: number;
  }>;
  upcomingEvents: Array<{
    id: string;
    slug: string;
    title: string;
    startsAt: string;
    timezone: string;
  }>;
}

interface LearningPlanSummary {
  id: string;
  title: string;
  focusArea: string;
  milestones: Array<{ id: string; title: string; completed: boolean }>;
  progressPercent: number;
}

type InboxStatusFilter = 'all' | 'open' | 'in_progress' | 'in_review' | 'completed';
type DashboardFocus = 'overview' | 'building' | 'exploring' | 'connecting' | 'learning';

interface AsyncSectionState<T> {
  status: 'idle' | 'loading' | 'loaded' | 'error';
  data: T | null;
  error: string | null;
}

const FOCUS_STORAGE_KEY = 'draftwork_dashboard_focus';

const FOCUS_TABS: Array<{ id: DashboardFocus; label: string; hint: string }> = [
  { id: 'overview', label: 'Overview', hint: 'Calm snapshot of what matters right now.' },
  { id: 'building', label: 'Building', hint: 'Projects you maintain or joined, assigned tasks, and milestones.' },
  { id: 'exploring', label: 'Exploring', hint: 'Saved projects, open services, opportunities, and profile matches.' },
  { id: 'connecting', label: 'Connecting', hint: 'Invitations, connections, Spaces, and upcoming events.' },
  { id: 'learning', label: 'Learning', hint: 'Learning plans, mentorship links, and contribution history.' },
];

function readSavedFocus(): DashboardFocus {
  try {
    const raw = window.localStorage.getItem(FOCUS_STORAGE_KEY);
    if (
      raw === 'overview' ||
      raw === 'building' ||
      raw === 'exploring' ||
      raw === 'connecting' ||
      raw === 'learning'
    ) {
      return raw;
    }
    if (window.localStorage.getItem(EXPERIENCE_PROFILE_STORAGE_KEY)) {
      return resolveExperienceProfile(readSavedExperiencePreference()).defaultDashboardFocus;
    }
  } catch {
    // Ignore storage access errors in restricted browsers.
  }
  return 'overview';
}

export default function DashboardPage() {
  const { user, logout } = useAuth();
  const [focus, setFocus] = useState<DashboardFocus>(() => readSavedFocus());
  const [data, setData] = useState<DashboardResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const [discoverState, setDiscoverState] = useState<AsyncSectionState<ProjectSummary[]>>({
    status: 'idle',
    data: null,
    error: null,
  });
  const [networkState, setNetworkState] = useState<AsyncSectionState<NetworkDashboardSummary>>({
    status: 'idle',
    data: null,
    error: null,
  });
  const [learningState, setLearningState] = useState<AsyncSectionState<LearningPlanSummary[]>>({
    status: 'idle',
    data: null,
    error: null,
  });

  const [searchParams, setSearchParams] = useSearchParams();
  const urlStatus = searchParams.get('status');
  const initialStatusFilter: InboxStatusFilter =
    urlStatus === 'open' || urlStatus === 'in_progress' || urlStatus === 'in_review' || urlStatus === 'completed'
      ? urlStatus
      : 'all';

  const [taskStatusFilter, setTaskStatusFilter] = useState<InboxStatusFilter>(initialStatusFilter);
  const [taskProjectFilter, setTaskProjectFilter] = useState<string>('all');

  useEffect(() => {
    const param = searchParams.get('status');
    const next: InboxStatusFilter =
      param === 'open' || param === 'in_progress' || param === 'in_review' || param === 'completed'
        ? param
        : 'all';
    setTaskStatusFilter(next);
    if (next !== 'all') {
      setFocus('building');
    }
  }, [searchParams]);

  // Sequence guards so stale async responses never overwrite newer state or another signed-in user.
  const dashboardReqRef = useRef(0);
  const discoverReqRef = useRef(0);
  const networkReqRef = useRef(0);
  const learningReqRef = useRef(0);
  const userIdRef = useRef<string | null>(user?.id ?? null);

  useEffect(() => {
    updatePageSeo({
      title: 'Workspace',
      description: 'Personal Draftwork workspace for projects, assigned tasks, connections, and learning.',
      robots: 'noindex,nofollow',
    });
  }, []);

  // Reset cached tab slices whenever the active user changes.
  useEffect(() => {
    const nextUserId = user?.id ?? null;
    if (userIdRef.current !== nextUserId) {
      userIdRef.current = nextUserId;
      discoverReqRef.current += 1;
      networkReqRef.current += 1;
      learningReqRef.current += 1;
      setDiscoverState({ status: 'idle', data: null, error: null });
      setNetworkState({ status: 'idle', data: null, error: null });
      setLearningState({ status: 'idle', data: null, error: null });
    }
  }, [user?.id]);

  const selectFocus = (next: DashboardFocus) => {
    setFocus(next);
    try {
      window.localStorage.setItem(FOCUS_STORAGE_KEY, next);
    } catch {
      // Ignore storage access errors.
    }
  };

  const loadCoreDashboard = useCallback(async () => {
    if (!user) return;
    const reqId = ++dashboardReqRef.current;
    setLoading(true);
    setError(null);
    try {
      const dashboardRes = await apiRequest<DashboardResponse>('/api/dashboard');
      if (dashboardReqRef.current !== reqId) return;
      setData(dashboardRes);
    } catch (err) {
      if (dashboardReqRef.current !== reqId) return;
      setError(err instanceof Error ? err.message : 'Unable to load your workspace right now.');
    } finally {
      if (dashboardReqRef.current === reqId) {
        setLoading(false);
      }
    }
  }, [user]);

  const loadDiscoverPool = useCallback(async (force = false) => {
    if (!user) return;
    if (!force && (discoverState.status === 'loading' || discoverState.status === 'loaded')) return;
    const reqId = ++discoverReqRef.current;
    setDiscoverState((prev) => ({ status: 'loading', data: prev.data, error: null }));
    try {
      const res = await apiRequest<{ projects: ProjectSummary[] }>('/api/projects');
      if (discoverReqRef.current !== reqId) return;
      setDiscoverState({ status: 'loaded', data: res.projects, error: null });
    } catch (err) {
      if (discoverReqRef.current !== reqId) return;
      setDiscoverState({
        status: 'error',
        data: null,
        error: err instanceof Error ? err.message : 'Could not load project suggestions right now.',
      });
    }
  }, [user, discoverState.status]);

  const loadNetworkSummary = useCallback(async (force = false) => {
    if (!user) return;
    if (!force && (networkState.status === 'loading' || networkState.status === 'loaded')) return;
    const reqId = ++networkReqRef.current;
    setNetworkState((prev) => ({ status: 'loading', data: prev.data, error: null }));
    try {
      const res = await apiRequest<NetworkDashboardSummary>('/api/network/dashboard');
      if (networkReqRef.current !== reqId) return;
      setNetworkState({ status: 'loaded', data: res, error: null });
    } catch (err) {
      if (networkReqRef.current !== reqId) return;
      setNetworkState({
        status: 'error',
        data: null,
        error: err instanceof Error ? err.message : 'Network summary is currently unavailable.',
      });
    }
  }, [user, networkState.status]);

  const loadLearningPlans = useCallback(async (force = false) => {
    if (!user) return;
    if (!force && (learningState.status === 'loading' || learningState.status === 'loaded')) return;
    const reqId = ++learningReqRef.current;
    setLearningState((prev) => ({ status: 'loading', data: prev.data, error: null }));
    try {
      const res = await apiRequest<{ plans: LearningPlanSummary[] }>('/api/mentorship/plans');
      if (learningReqRef.current !== reqId) return;
      setLearningState({
        status: 'loaded',
        data: Array.isArray(res.plans) ? res.plans : [],
        error: null,
      });
    } catch (err) {
      if (learningReqRef.current !== reqId) return;
      setLearningState({
        status: 'error',
        data: null,
        error: err instanceof Error ? err.message : 'Learning plans are currently unavailable.',
      });
    }
  }, [user, learningState.status]);

  useEffect(() => {
    loadCoreDashboard();
  }, [loadCoreDashboard]);

  // Strict per-tab lazy loading: only fetch optional sections when the user activates that tab.
  useEffect(() => {
    if (!user || !data) return;
    if (focus === 'exploring' && discoverState.status === 'idle') {
      loadDiscoverPool();
    } else if (focus === 'connecting' && networkState.status === 'idle') {
      loadNetworkSummary();
    } else if (focus === 'learning' && learningState.status === 'idle') {
      loadLearningPlans();
    }
  }, [
    user,
    data,
    focus,
    discoverState.status,
    networkState.status,
    learningState.status,
    loadDiscoverPool,
    loadNetworkSummary,
    loadLearningPlans,
  ]);

  const handleDecision = async (projectSlug: string, memberUserId: string, status: 'active' | 'declined') => {
    setActionError(null);
    try {
      await apiRequest(`/api/projects/${projectSlug}/contributors/${memberUserId}`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      });
      await loadCoreDashboard();
    } catch (err) {
      setActionError(err instanceof Error ? err.message : 'Could not update team request.');
    }
  };

  const handleRemoveBookmark = async (slug: string) => {
    if (!data) return;
    setActionError(null);
    const previous = data.bookmarkedProjects;
    setData((prev) =>
      prev ? { ...prev, bookmarkedProjects: prev.bookmarkedProjects.filter((p) => p.slug !== slug) } : prev,
    );
    try {
      await apiRequest<{ bookmarked: boolean }>(`/api/projects/${slug}/bookmark`, {
        method: 'POST',
      });
    } catch (err) {
      setData((prev) => (prev ? { ...prev, bookmarkedProjects: previous } : prev));
      setActionError(err instanceof Error ? err.message : 'Could not update saved project.');
    }
  };

  const taskProjects = useMemo(() => {
    if (!data) return [];
    const map = new Map<string, string>();
    for (const t of data.assignedTasks) {
      map.set(t.projectSlug, t.projectName);
    }
    return [...map.entries()].sort((a, b) => a[1].localeCompare(b[1]));
  }, [data]);

  const filteredTasks = useMemo(() => {
    if (!data) return [];
    return data.assignedTasks.filter((t) => {
      if (taskStatusFilter !== 'all' && t.status !== taskStatusFilter) return false;
      if (taskProjectFilter !== 'all' && t.projectSlug !== taskProjectFilter) return false;
      return true;
    });
  }, [data, taskStatusFilter, taskProjectFilter]);

  const recommendations = useMemo(() => {
    if (!data || !discoverState.data) return [];
    const memberSlugs = new Set([
      ...data.createdProjects.map((p) => p.slug),
      ...data.joinedProjects.map((p) => p.slug),
    ]);
    return recommendProjectsForUser(
      discoverState.data.filter((p) => !memberSlugs.has(p.slug)),
      data.user,
      4,
    );
  }, [data, discoverState.data]);

  if (!user) {
    return (
      <section className="relative min-h-[72vh] overflow-hidden flex items-end lg:items-center bg-[radial-gradient(ellipse_90%_85%_at_18%_0%,rgba(118,41,217,0.14)_0%,transparent_72%)]">
        <div className="pointer-events-none absolute inset-0 lg:left-[28%] opacity-35">
          <SpatialStage
            kind="dashboard"
            frameless
            data={{ seed: 'workspace-chamber', primaryCount: 5, secondaryCount: 3, tertiaryCount: 4 }}
            heightClass="h-full"
          />
        </div>

        <div className="relative max-w-[1360px] w-full mx-auto px-5 md:px-10 py-10 sm:py-16 lg:py-24">
          <div className="max-w-xl space-y-5">
            <p className="text-[11px] font-mono uppercase tracking-[0.16em] text-accent">
              Dashboard · Task Court
            </p>
            <h1 className="font-display text-4xl sm:text-5xl lg:text-6xl font-semibold tracking-[-0.03em] leading-[0.98] text-ink">
              Your workspace awaits.
            </h1>
            <p className="text-sm sm:text-base text-ink-secondary leading-relaxed max-w-lg">
              Track created projects, joined teams, assigned tasks, verified contribution records, and saved repositories in one focused view.
            </p>
            <div className="pt-2 flex flex-wrap items-center gap-3">
              <LinkButton to="/login" variant="primary" size="lg">
                Sign in to workspace
              </LinkButton>
              <LinkButton to="/discover" variant="secondary" size="lg">
                Browse projects
              </LinkButton>
            </div>
          </div>
        </div>
      </section>
    );
  }

  if (error) {
    return (
      <div className="max-w-[720px] mx-auto px-5 md:px-8 py-16">
        <EmptyState
          title="Could not load workspace"
          description={error}
          action={<Button variant="secondary" onClick={loadCoreDashboard}>Retry</Button>}
        />
      </div>
    );
  }

  if (loading || !data) {
    return (
      <div className="max-w-[1240px] mx-auto px-5 md:px-8 py-12 space-y-4">
        <SkeletonRow className="h-10 w-1/3" />
        <SkeletonRow className="h-24 w-full" />
        <SkeletonRow className="h-48 w-full" />
      </div>
    );
  }

  const profileChecks = [
    Boolean(data.user.bio),
    Boolean(data.user.location),
    data.user.skills.length > 0,
    data.user.interests.length > 0,
  ];
  const completionCount = profileChecks.filter(Boolean).length;
  const unreadNotifications = data.notifications.filter((n) => !n.readAt).length;
  const maintainerApproved = data.contributions.filter(
    (c) => c.verificationStatus === 'maintainer_approved',
  ).length;
  const autoVerified = data.contributions.filter(
    (c) => c.verificationStatus === 'automatically_verified',
  ).length;
  const selfReportedContributions = data.contributions.filter(
    (c) => c.verificationStatus === 'self_reported',
  ).length;
  const openTasks = data.assignedTasks.filter((t) => t.status !== 'completed');
  const activeAssignedTasks = openTasks.length;
  const activeProjects = [...data.createdProjects, ...data.joinedProjects];
  const activeFocusMeta = FOCUS_TABS.find((t) => t.id === focus) ?? FOCUS_TABS[0];
  const networkSummary = networkState.data;
  const learningPlans = learningState.data ?? [];

  return (
    <div className="min-h-full">
      {/* Open NOCTURNE workspace command masthead */}
      <section className="relative overflow-hidden border-b border-line bg-[radial-gradient(ellipse_90%_85%_at_18%_0%,rgba(118,41,217,0.14)_0%,transparent_72%)]">
        <div className="pointer-events-none absolute inset-0 lg:left-[28%] opacity-35">
          <SpatialStage
            kind="dashboard"
            frameless
            data={{
              seed: data.user.username,
              focusTarget: focus,
              primaryCount: activeProjects.length,
              secondaryCount: activeAssignedTasks,
              tertiaryCount: maintainerApproved + autoVerified,
            }}
            heightClass="h-full"
          />
        </div>

        <div className="relative max-w-[1360px] w-full mx-auto px-5 md:px-10 py-8 lg:py-10 flex flex-col lg:flex-row lg:items-end justify-between gap-6">
            <div>
              <p className="text-[11px] font-mono uppercase tracking-[0.16em] text-accent">
                Workspace · {activeFocusMeta.label}
              </p>
              <h1 className="mt-2 font-display text-4xl sm:text-5xl font-semibold tracking-[-0.03em] leading-[0.98] text-ink">
                {data.user.displayName}
              </h1>
              <p className="mt-3 text-sm text-ink-secondary max-w-xl">
                {activeFocusMeta.hint}{' '}
                &middot;{' '}
                <Link to={`/u/${data.user.username}`} className="text-ink-secondary hover:text-accent">
                  Profile
                </Link>
                {' '}&middot;{' '}
                <Link to={`/u/${data.user.username}/portfolio`} className="text-ink-secondary hover:text-accent">
                  Portfolio
                </Link>
                {completionCount < 4 ? (
                  <>
                    {' '}&middot;{' '}
                    <Link to={`/u/${data.user.username}`} className="text-accent hover:underline">
                      Complete ({completionCount}/4)
                    </Link>
                  </>
                ) : null}
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <LinkButton to="/projects/create" variant="primary" size="sm">
                Start a project
              </LinkButton>
              <LinkButton to="/settings" variant="secondary" size="sm">
                Settings
              </LinkButton>
              <Button variant="ghost" size="sm" onClick={() => logout()}>
                Sign out
              </Button>
            </div>
        </div>
      </section>

      <div className="max-w-[1360px] mx-auto px-5 md:px-10 py-8 lg:py-10 space-y-8">
      {/* Hairline-ruled architectural workspace metrics */}
      <dl className="grid grid-cols-2 md:grid-cols-4 border-y border-line divide-y md:divide-y-0 md:divide-x divide-line tabular-nums">
        <div className="px-5 py-5">
          <dt className="text-[11px] font-mono uppercase tracking-[0.14em] text-ink-muted">01 · Projects</dt>
          <dd className="mt-2 font-display text-3xl font-semibold text-ink">{activeProjects.length}</dd>
          <p className="text-[11px] font-mono text-ink-muted mt-1">
            {data.createdProjects.length} created &middot; {data.joinedProjects.length} joined
          </p>
        </div>
        <div className="px-5 py-5">
          <dt className="text-[11px] font-mono uppercase tracking-[0.14em] text-ink-muted">02 · Active tasks</dt>
          <dd className="mt-2 font-display text-3xl font-semibold text-ink">{activeAssignedTasks}</dd>
          <p className="text-[11px] font-mono text-ink-muted mt-1">
            {data.assignedTasks.length} total assigned
          </p>
        </div>
        <div className="px-5 py-5">
          <dt className="text-[11px] font-mono uppercase tracking-[0.14em] text-ink-muted">03 · Verified work</dt>
          <dd className="mt-2 font-display text-3xl font-semibold text-ink">{maintainerApproved + autoVerified}</dd>
          <p className="text-[11px] font-mono text-ink-muted mt-1">
            {maintainerApproved} approved &middot; {autoVerified} verified
          </p>
        </div>
        <div className="px-5 py-5">
          <dt className="text-[11px] font-mono uppercase tracking-[0.14em] text-ink-muted">04 · Attention</dt>
          <dd className="mt-2 font-display text-3xl font-semibold text-ink">
            {data.pendingRequests.length + unreadNotifications}
          </dd>
          <p className="text-[11px] font-mono text-ink-muted mt-1">
            {data.pendingRequests.length} requests &middot; {unreadNotifications} unread
          </p>
        </div>
      </dl>

      <nav
        aria-label="Quick ecosystem access"
        className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 text-xs text-ink-secondary"
      >
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <span className="text-ink-muted">Connected:</span>
          <Link to="/repositories" className="hover:text-ink transition-colors font-medium text-ink">GitHub Hub</Link>
          <span className="text-ink-muted" aria-hidden="true">·</span>
          <Link to="/extensions" className="hover:text-ink transition-colors">Extensions</Link>
          <span className="text-ink-muted" aria-hidden="true">·</span>
          <Link to="/wallet" className="hover:text-ink transition-colors">DP Wallet</Link>
          <span className="text-ink-muted" aria-hidden="true">·</span>
          <Link to="/achievements" className="hover:text-ink transition-colors">Achievements</Link>
          <span className="text-ink-muted" aria-hidden="true">·</span>
          <Link to="/gaming" className="hover:text-ink transition-colors">Gaming</Link>
          <span className="text-ink-muted" aria-hidden="true">·</span>
          <Link to="/services" className="hover:text-ink transition-colors">Services</Link>
          <span className="text-ink-muted" aria-hidden="true">·</span>
          <Link to="/opportunities" className="hover:text-ink transition-colors">Opportunities</Link>
          <span className="text-ink-muted" aria-hidden="true">·</span>
          <Link to="/ecosystem" className="hover:text-ink transition-colors">Customize workspace</Link>
        </div>
        <button
          type="button"
          onClick={() => window.dispatchEvent(new CustomEvent('draftwork:open-palette'))}
          className="text-ink-muted hover:text-ink transition-colors cursor-pointer whitespace-nowrap"
        >
          Quick jump <span className="font-mono">(Ctrl/⌘K)</span>
        </button>
      </nav>

      {/* Intent-driven contextual focus tabs */}
      <div className="border-b border-line overflow-x-auto">
        <div role="tablist" aria-label="Workspace focus" className="flex items-center gap-6 min-w-max">
          {FOCUS_TABS.map((tab) => {
            const active = focus === tab.id;
            const count =
              tab.id === 'building'
                ? activeProjects.length
                : tab.id === 'exploring'
                  ? data.bookmarkedProjects.length
                  : tab.id === 'connecting' && networkSummary
                    ? networkSummary.counts.incomingRequests + networkSummary.counts.unreadConversations
                    : tab.id === 'learning' && learningState.status === 'loaded'
                      ? learningPlans.length
                      : 0;
            return (
              <button
                key={tab.id}
                id={`dashboard-tab-${tab.id}`}
                role="tab"
                type="button"
                aria-selected={active}
                aria-controls={`dashboard-panel-${tab.id}`}
                tabIndex={active ? 0 : -1}
                onClick={() => selectFocus(tab.id)}
                className={`relative py-3 text-sm font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                  active ? 'text-ink' : 'text-ink-secondary hover:text-ink'
                }`}
              >
                {tab.label}
                {count > 0 ? (
                  <span className="ml-1.5 font-mono text-xs text-ink-muted tabular-nums">
                    {count}
                  </span>
                ) : null}
                {active ? (
                  <span className="absolute left-0 right-0 bottom-0 h-[2px] bg-accent" aria-hidden="true" />
                ) : null}
              </button>
            );
          })}
        </div>
      </div>

      {actionError ? (
        <div role="alert" className="pl-4 py-1.5 border-l-2 border-danger text-sm text-danger">
          {actionError}
        </div>
      ) : null}

      {/* OVERVIEW — core /api/dashboard only, zero optional requests */}
      {focus === 'overview' ? (
        <div
          id="dashboard-panel-overview"
          role="tabpanel"
          aria-labelledby="dashboard-tab-overview"
          className="space-y-8"
        >
          {data.pendingRequests.length > 0 ? (
            <section className="border-l-2 border-accent pl-5 py-1">
              <h2 className="font-display text-base font-semibold text-ink">Needs attention — pending join requests</h2>
              <div className="mt-3 divide-y divide-line">
                {data.pendingRequests.map((req) => (
                  <div key={req.id} className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="text-sm">
                      <Link to={`/u/${req.username}`} className="font-semibold text-ink hover:text-accent">
                        {req.displayName}
                      </Link>{' '}
                      <span className="text-ink-secondary">wants to join</span>{' '}
                      <Link to={`/projects/${req.projectSlug}?tab=team`} className="font-medium text-ink hover:text-accent">
                        {req.projectName}
                      </Link>
                      {req.requestMessage ? (
                        <p className="mt-1 text-xs text-ink-secondary leading-relaxed max-w-xl">
                          “{req.requestMessage}”
                        </p>
                      ) : null}
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <Button size="sm" onClick={() => handleDecision(req.projectSlug, req.userId, 'active')}>
                        Approve
                      </Button>
                      <Button
                        size="sm"
                        variant="secondary"
                        onClick={() => handleDecision(req.projectSlug, req.userId, 'declined')}
                      >
                        Decline
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          ) : null}

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-10">
            <div className="lg:col-span-7 space-y-8">
              <section>
                <div className="flex items-baseline justify-between gap-3 pb-3 border-b border-line">
                  <h2 className="text-base font-semibold text-ink">Active work</h2>
                  <button
                    type="button"
                    onClick={() => selectFocus('building')}
                    className="text-xs text-accent hover:underline inline-flex items-center gap-1 cursor-pointer"
                  >
                    Open Building
                    <ArrowRight className="w-3 h-3" aria-hidden="true" />
                  </button>
                </div>

                {openTasks.length === 0 && activeProjects.length === 0 ? (
                  <p className="py-6 text-sm text-ink-muted">
                    Nothing active yet.{' '}
                    <Link to="/discover?open=1" className="text-accent hover:underline">
                      Explore open projects
                    </Link>{' '}
                    or{' '}
                    <Link to="/projects/create" className="text-accent hover:underline">
                      start one from an idea
                    </Link>.
                  </p>
                ) : (
                  <div className="divide-y divide-line">
                    {openTasks.slice(0, 4).map((t) => (
                      <div key={t.id} className="py-3.5 flex items-center justify-between gap-4">
                        <div className="min-w-0">
                          <Link
                            to={`/projects/${t.projectSlug}?tab=tasks`}
                            className="text-sm font-medium text-ink hover:text-accent transition-colors"
                          >
                            {t.title}
                          </Link>
                          <div className="text-xs text-ink-muted mt-0.5">{t.projectName}</div>
                        </div>
                        <span className="font-mono text-xs text-ink-secondary shrink-0">
                          {t.status.replace('_', ' ')}
                        </span>
                      </div>
                    ))}
                    {openTasks.length === 0
                      ? activeProjects.slice(0, 4).map((p) => (
                          <div key={p.id} className="py-3.5 flex items-center justify-between gap-4">
                            <div className="min-w-0">
                              <Link to={`/projects/${p.slug}`} className="text-sm font-semibold text-ink hover:text-accent">
                                {p.name}
                              </Link>
                              <p className="text-xs text-ink-muted mt-0.5">
                                {formatMaturityLabel(p.maturityLevel)} &middot; {classifyProjectActivity(p.lastActivityAt).label}
                              </p>
                            </div>
                            <span className="font-mono text-xs text-ink-muted tabular-nums shrink-0">
                              {p.openTaskCount} open tasks
                            </span>
                          </div>
                        ))
                      : null}
                  </div>
                )}
              </section>

              {activeProjects.length > 0 && openTasks.length > 0 ? (
                <section>
                  <div className="flex items-baseline justify-between gap-3 pb-3 border-b border-line">
                    <h2 className="text-base font-semibold text-ink">Your projects</h2>
                    <span className="font-mono text-xs text-ink-muted tabular-nums">{activeProjects.length} total</span>
                  </div>
                  <div className="divide-y divide-line">
                    {activeProjects.slice(0, 4).map((p) => (
                      <div key={p.id} className="py-3.5 flex items-center justify-between gap-4">
                        <div className="min-w-0">
                          <Link to={`/projects/${p.slug}`} className="text-sm font-semibold text-ink hover:text-accent">
                            {p.name}
                          </Link>
                          <p className="text-xs text-ink-muted mt-0.5 line-clamp-1">
                            {p.isDraft ? 'Draft · ' : ''}
                            {formatMaturityLabel(p.maturityLevel)} &middot; {classifyProjectActivity(p.lastActivityAt).label}
                          </p>
                        </div>
                        <span className="font-mono text-xs text-ink-muted tabular-nums shrink-0">
                          {p.contributorCount} members
                        </span>
                      </div>
                    ))}
                  </div>
                </section>
              ) : null}
            </div>

            <aside className="lg:col-span-5 space-y-8">
              <section className="border-t border-line pt-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-sm font-semibold text-ink">GitHub account</h2>
                  <Link to="/repositories" className="text-xs font-mono text-accent hover:underline">
                    Open hub &rarr;
                  </Link>
                </div>
                {data.user.githubConnected || data.user.githubUsername ? (
                  <div className="flex items-center gap-3">
                    {data.user.githubAvatarUrl ? (
                      <img
                        src={data.user.githubAvatarUrl}
                        alt={data.user.githubUsername ? `${data.user.githubUsername} GitHub avatar` : 'GitHub avatar'}
                        className="w-9 h-9 rounded-full border border-line object-cover shrink-0"
                      />
                    ) : null}
                    <div className="min-w-0 text-xs">
                      <p className="font-mono font-semibold text-ink truncate">
                        @{data.user.githubUsername ?? 'connected'}
                      </p>
                      <p className="text-ink-muted tabular-nums">
                        {activeProjects.filter((p) => Boolean(p.githubRepo || p.repositoryUrl)).length} linked &middot;{' '}
                        {activeProjects.filter((p) => !p.githubRepo && !p.repositoryUrl).length} unlinked projects
                      </p>
                    </div>
                  </div>
                ) : (
                  <p className="text-xs text-ink-secondary">
                    Connect GitHub in{' '}
                    <Link to="/settings#github" className="text-accent hover:underline">
                      Settings
                    </Link>{' '}
                    to browse repositories, import projects, and sync PRs and Actions.
                  </p>
                )}
              </section>

              <PendingInvitationsCard onChanged={loadCoreDashboard} />

              <section className="border-t border-line pt-4">
                <div className="flex items-center justify-between">
                  <h2 className="text-sm font-semibold text-ink">
                    Updates {unreadNotifications > 0 ? `(${unreadNotifications} unread)` : ''}
                  </h2>
                  <Link to="/notifications" className="text-xs text-accent hover:underline">
                    View all
                  </Link>
                </div>
                {data.notifications.length === 0 ? (
                  <p className="mt-2.5 text-xs text-ink-muted">All caught up.</p>
                ) : (
                  <ul className="mt-3 space-y-2.5 text-xs text-ink-secondary">
                    {data.notifications.slice(0, 3).map((n) => (
                      <li key={n.id}>
                        <p className={!n.readAt ? 'text-ink font-medium' : ''}>{n.content}</p>
                        <span className="font-mono text-ink-muted">{formatRelativeDate(n.createdAt)}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </section>

              <section className="border-t border-line pt-4 space-y-2 text-xs">
                <h2 className="text-sm font-semibold text-ink">Continue in ecosystem</h2>
                <ul className="space-y-1.5">
                  <li>
                    <button
                      type="button"
                      onClick={() => selectFocus('exploring')}
                      className="text-ink-secondary hover:text-accent cursor-pointer"
                    >
                      Saved projects &amp; profile matches
                    </button>
                  </li>
                  <li>
                    <button
                      type="button"
                      onClick={() => selectFocus('connecting')}
                      className="text-ink-secondary hover:text-accent cursor-pointer"
                    >
                      People, Spaces &amp; events
                    </button>
                  </li>
                  <li>
                    <Link to="/services" className="text-ink-secondary hover:text-accent">
                      Freelance services &amp; orders
                    </Link>
                  </li>
                  <li>
                    <Link to="/opportunities" className="text-ink-secondary hover:text-accent">
                      Open roles &amp; opportunities
                    </Link>
                  </li>
                </ul>
              </section>
            </aside>
          </div>
        </div>
      ) : null}

      {/* BUILDING — projects, full filterable task inbox, milestones */}
      {focus === 'building' ? (
        <div
          id="dashboard-panel-building"
          role="tabpanel"
          aria-labelledby="dashboard-tab-building"
          className="grid grid-cols-1 lg:grid-cols-12 gap-10"
        >
          <div className="lg:col-span-8 space-y-10">
            <section>
              <div className="flex flex-wrap items-baseline justify-between gap-3 pb-3 border-b border-line">
                <h2 className="text-lg font-semibold text-ink">Task inbox</h2>
                {data.assignedTasks.length > 0 ? (
                  <div className="flex flex-wrap items-center gap-4">
                    <select
                      aria-label="Filter tasks by status"
                      value={taskStatusFilter}
                      onChange={(e) => {
                        const val = e.target.value as InboxStatusFilter;
                        setTaskStatusFilter(val);
                        const next = new URLSearchParams(searchParams);
                        if (val === 'all') next.delete('status');
                        else next.set('status', val);
                        setSearchParams(next, { replace: true });
                      }}
                      className="h-8 text-xs nocturne-field"
                    >
                      <option value="all" className="bg-canvas text-ink">All statuses</option>
                      <option value="open" className="bg-canvas text-ink">Open</option>
                      <option value="in_progress" className="bg-canvas text-ink">In progress</option>
                      <option value="in_review" className="bg-canvas text-ink">In review</option>
                      <option value="completed" className="bg-canvas text-ink">Completed</option>
                    </select>
                    {taskProjects.length > 1 ? (
                      <select
                        aria-label="Filter tasks by project"
                        value={taskProjectFilter}
                        onChange={(e) => setTaskProjectFilter(e.target.value)}
                        className="h-8 text-xs nocturne-field"
                      >
                        <option value="all" className="bg-canvas text-ink">All projects</option>
                        {taskProjects.map(([slug, name]) => (
                          <option key={slug} value={slug} className="bg-canvas text-ink">
                            {name}
                          </option>
                        ))}
                      </select>
                    ) : null}
                  </div>
                ) : null}
              </div>
              {data.assignedTasks.length === 0 ? (
                <p className="py-6 text-sm text-ink-muted">
                  No tasks currently assigned to you.{' '}
                  <Link to="/discover?open=1" className="text-accent hover:underline">
                    Browse open projects
                  </Link>.
                </p>
              ) : filteredTasks.length === 0 ? (
                <p className="py-6 text-sm text-ink-muted">
                  No tasks match the selected status or project filter.
                </p>
              ) : (
                <div className="divide-y divide-line">
                  {filteredTasks.map((t) => (
                    <div key={t.id} className="py-4 flex items-center justify-between gap-4">
                      <div className="min-w-0">
                        <Link
                          to={`/projects/${t.projectSlug}?tab=tasks`}
                          className="text-sm font-medium text-ink hover:text-accent transition-colors"
                        >
                          {t.title}
                        </Link>
                        <div className="text-xs text-ink-muted mt-0.5">{t.projectName}</div>
                      </div>
                      <span className="font-mono text-xs text-ink-secondary shrink-0">
                        {t.status.replace('_', ' ')}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </section>

            <section>
              <h2 className="text-lg font-semibold text-ink pb-3 border-b border-line">Created projects</h2>
              {data.createdProjects.length === 0 ? (
                <p className="py-6 text-sm text-ink-muted">
                  No projects created yet.{' '}
                  <Link to="/projects/create" className="text-accent hover:underline">
                    Start one from an idea
                  </Link>.
                </p>
              ) : (
                <div className="divide-y divide-line">
                  {data.createdProjects.map((p) => {
                    const activity = classifyProjectActivity(p.lastActivityAt);
                    return (
                      <div key={p.id} className="py-4 flex items-center justify-between gap-4">
                        <div className="min-w-0">
                          <Link to={`/projects/${p.slug}`} className="text-sm font-semibold text-ink hover:text-accent">
                            {p.name}
                          </Link>
                          <p className="text-xs text-ink-secondary mt-0.5 line-clamp-1">
                            {p.isDraft ? 'Draft · ' : ''}
                            {formatMaturityLabel(p.maturityLevel)} &middot; {activity.label} &middot; {p.shortDescription}
                          </p>
                        </div>
                        <span className="font-mono text-xs text-ink-muted shrink-0 tabular-nums">
                          {p.contributorCount} members
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            <section>
              <h2 className="text-lg font-semibold text-ink pb-3 border-b border-line">Joined projects</h2>
              {data.joinedProjects.length === 0 ? (
                <p className="py-6 text-sm text-ink-muted">
                  You have not joined another team yet.{' '}
                  <Link to="/discover" className="text-accent hover:underline">
                    Explore open projects
                  </Link>.
                </p>
              ) : (
                <div className="divide-y divide-line">
                  {data.joinedProjects.map((p) => (
                    <div key={p.id} className="py-4 flex items-center justify-between gap-4">
                      <div className="min-w-0">
                        <Link to={`/projects/${p.slug}`} className="text-sm font-semibold text-ink hover:text-accent">
                          {p.name}
                        </Link>
                        <p className="text-xs text-ink-muted mt-0.5">
                          {formatMaturityLabel(p.maturityLevel)} &middot; {classifyProjectActivity(p.lastActivityAt).label}
                        </p>
                      </div>
                      <span className="font-mono text-xs text-ink-muted tabular-nums shrink-0">
                        {p.openTaskCount} open tasks
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>

          <aside className="lg:col-span-4 space-y-8">
            <section className="border-t border-line pt-4">
              <h3 className="text-xs font-semibold text-ink">Upcoming milestones</h3>
              {data.upcomingMilestones && data.upcomingMilestones.length > 0 ? (
                <ul className="mt-3 space-y-3 text-xs">
                  {data.upcomingMilestones.slice(0, 6).map((ms) => (
                    <li key={ms.id}>
                      <Link to={`/projects/${ms.projectSlug}?tab=roadmap`} className="font-medium text-ink hover:text-accent">
                        {ms.title}
                      </Link>
                      <div className="text-ink-muted font-mono mt-0.5">
                        {ms.projectName}
                        {ms.dueDate ? ` · Due ${formatShortDate(ms.dueDate)}` : ''}
                      </div>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="mt-2.5 text-xs text-ink-muted">No upcoming milestones scheduled.</p>
              )}
            </section>

            <section className="border-t border-line pt-4 space-y-2 text-xs">
              <h3 className="font-semibold text-ink">Build &amp; publish</h3>
              <ul className="space-y-1.5">
                <li><Link to="/projects/create" className="text-ink-secondary hover:text-accent">Start a new project</Link></li>
                <li><Link to={`/u/${data.user.username}/portfolio`} className="text-ink-secondary hover:text-accent">Manage developer portfolio</Link></li>
                <li><Link to="/services" className="text-ink-secondary hover:text-accent">Services &amp; orders</Link></li>
                <li><Link to="/organizations" className="text-ink-secondary hover:text-accent">Organizations &amp; teams</Link></li>
                <li><Link to="/assistant" className="text-ink-secondary hover:text-accent">AI Assistant (optional)</Link></li>
              </ul>
            </section>
          </aside>
        </div>
      ) : null}

      {/* EXPLORING — lazy-loads /api/projects on tab activation */}
      {focus === 'exploring' ? (
        <div
          id="dashboard-panel-exploring"
          role="tabpanel"
          aria-labelledby="dashboard-tab-exploring"
          className="grid grid-cols-1 lg:grid-cols-12 gap-10"
        >
          <div className="lg:col-span-8 space-y-10">
            <section>
              <div className="flex items-baseline justify-between gap-3 pb-3 border-b border-line">
                <h2 className="text-lg font-semibold text-ink">Saved projects</h2>
                <Link to="/discover" className="text-xs text-accent hover:underline inline-flex items-center gap-1">
                  Explore all projects
                  <ArrowRight className="w-3 h-3" aria-hidden="true" />
                </Link>
              </div>
              {data.bookmarkedProjects.length === 0 ? (
                <p className="py-6 text-sm text-ink-muted">
                  Save projects in Explore to track their progress here.
                </p>
              ) : (
                <div className="divide-y divide-line">
                  {data.bookmarkedProjects.map((p) => {
                    const demand = computeContributorDemand(p);
                    return (
                      <div key={p.id} className="py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div className="min-w-0">
                          <Link to={`/projects/${p.slug}`} className="text-sm font-semibold text-ink hover:text-accent">
                            {p.name}
                          </Link>
                          <p className="text-xs text-ink-muted mt-0.5 tabular-nums">
                            {formatMaturityLabel(p.maturityLevel)} &middot; {classifyProjectActivity(p.lastActivityAt).label} &middot; {p.openTaskCount} open tasks &middot; {demand.label}
                          </p>
                        </div>
                        <button
                          type="button"
                          onClick={() => handleRemoveBookmark(p.slug)}
                          className="inline-flex items-center gap-1.5 text-xs text-ink-muted hover:text-ink cursor-pointer shrink-0 self-start sm:self-center"
                          aria-label={`Remove ${p.name} from saved projects`}
                        >
                          <Bookmark className="w-3.5 h-3.5 text-accent" fill="currentColor" aria-hidden="true" />
                          Remove
                        </button>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            <section>
              <div className="flex items-baseline justify-between gap-3 pb-3 border-b border-line">
                <div>
                  <h2 className="text-lg font-semibold text-ink">Matches your profile</h2>
                  <p className="mt-1 text-xs text-ink-muted">
                    Matched transparently from your declared skills and interests only.
                  </p>
                </div>
                {discoverState.status === 'error' ? (
                  <Button size="sm" variant="secondary" onClick={() => loadDiscoverPool(true)}>
                    Retry
                  </Button>
                ) : null}
              </div>

              {discoverState.status === 'loading' || discoverState.status === 'idle' ? (
                <div className="py-6 space-y-3">
                  <SkeletonRow className="h-5 w-1/3" />
                  <SkeletonRow className="h-4 w-2/3" />
                  <SkeletonRow className="h-5 w-1/4" />
                </div>
              ) : discoverState.status === 'error' ? (
                <p className="py-6 text-sm text-ink-secondary">{discoverState.error}</p>
              ) : recommendations.length === 0 ? (
                <p className="py-6 text-sm text-ink-muted">
                  Add skills or interests to your{' '}
                  <Link to={`/u/${data.user.username}`} className="text-accent hover:underline">
                    profile
                  </Link>{' '}
                  to see matching projects.
                </p>
              ) : (
                <div className="divide-y divide-line">
                  {recommendations.map((rec) => (
                    <div key={rec.project.id} className="py-4">
                      <Link to={`/projects/${rec.project.slug}`} className="text-sm font-semibold text-ink hover:text-accent">
                        {rec.project.name}
                      </Link>
                      <p className="mt-1 text-xs text-ink-secondary line-clamp-2">{rec.project.shortDescription}</p>
                      <p className="mt-1 font-mono text-[11px] text-ink-muted">{rec.reasons.join(' · ')}</p>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>

          <aside className="lg:col-span-4 space-y-6">
            <section className="border-t border-line pt-4 space-y-2 text-xs">
              <h3 className="font-semibold text-ink">Explore the ecosystem</h3>
              <ul className="space-y-1.5">
                <li><Link to="/discover?norepo=1" className="text-ink-secondary hover:text-accent">Early ideas (no repo yet)</Link></li>
                <li><Link to="/discover?beginner=1" className="text-ink-secondary hover:text-accent">Beginner-friendly projects</Link></li>
                <li><Link to="/network?tab=discover" className="text-ink-secondary hover:text-accent">Discover people</Link></li>
                <li><Link to="/services" className="text-ink-secondary hover:text-accent">Freelance services</Link></li>
                <li><Link to="/opportunities" className="text-ink-secondary hover:text-accent">Open roles &amp; opportunities</Link></li>
                <li><Link to="/organizations" className="text-ink-secondary hover:text-accent">Organizations</Link></li>
              </ul>
            </section>
          </aside>
        </div>
      ) : null}

      {/* CONNECTING — lazy-loads /api/network/dashboard on tab activation */}
      {focus === 'connecting' ? (
        <div
          id="dashboard-panel-connecting"
          role="tabpanel"
          aria-labelledby="dashboard-tab-connecting"
          className="grid grid-cols-1 lg:grid-cols-12 gap-10"
        >
          <div className="lg:col-span-8 space-y-8">
            <PendingInvitationsCard onChanged={loadCoreDashboard} />

            {networkState.status === 'loading' || networkState.status === 'idle' ? (
              <div className="space-y-3 py-2">
                <SkeletonRow className="h-16 w-full" />
                <SkeletonRow className="h-24 w-full" />
              </div>
            ) : networkState.status === 'error' || !networkSummary ? (
              <div className="border-l-2 border-warn pl-4 py-2 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <p className="text-sm text-ink-secondary">
                  {networkState.error ?? 'Network summary is unavailable right now.'}{' '}
                  <Link to="/network" className="text-accent hover:underline">
                    Open Draftwork Network
                  </Link>
                </p>
                <Button size="sm" variant="secondary" onClick={() => loadNetworkSummary(true)}>
                  Retry
                </Button>
              </div>
            ) : (
              <>
                <dl className="grid grid-cols-2 sm:grid-cols-4 gap-5 pb-6 border-b border-line tabular-nums">
                  <div>
                    <dt className="text-xs text-ink-muted">Connections</dt>
                    <dd className="mt-1 text-xl font-semibold text-ink">{networkSummary.counts.connections}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-ink-muted">Incoming</dt>
                    <dd className="mt-1 text-xl font-semibold text-ink">{networkSummary.counts.incomingRequests}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-ink-muted">Unread DMs</dt>
                    <dd className="mt-1 text-xl font-semibold text-ink">{networkSummary.counts.unreadConversations}</dd>
                  </div>
                  <div>
                    <dt className="text-xs text-ink-muted">Joined Spaces</dt>
                    <dd className="mt-1 text-xl font-semibold text-ink">{networkSummary.counts.joinedSpaces}</dd>
                  </div>
                </dl>

                {networkSummary.recommendedSpaces.length > 0 ? (
                  <section>
                    <div className="flex items-baseline justify-between gap-3 pb-3 border-b border-line">
                      <h2 className="text-base font-semibold text-ink">Spaces to join</h2>
                      <Link to="/network?tab=spaces" className="text-xs text-accent hover:underline">
                        All Spaces
                      </Link>
                    </div>
                    <div className="divide-y divide-line">
                      {networkSummary.recommendedSpaces.slice(0, 4).map((s) => (
                        <div key={s.id} className="py-3.5 flex items-start justify-between gap-4">
                          <div className="min-w-0">
                            <Link to="/network?tab=spaces" className="text-sm font-medium text-ink hover:text-accent">
                              {s.name}
                            </Link>
                            <p className="text-xs text-ink-secondary mt-0.5 line-clamp-1">{s.description}</p>
                          </div>
                          <span className="font-mono text-xs text-ink-muted tabular-nums shrink-0">
                            {s.memberCount} members
                          </span>
                        </div>
                      ))}
                    </div>
                  </section>
                ) : null}

                {networkSummary.upcomingEvents.length > 0 ? (
                  <section>
                    <div className="flex items-baseline justify-between gap-3 pb-3 border-b border-line">
                      <h2 className="text-base font-semibold text-ink">Upcoming events</h2>
                      <Link to="/network?tab=events" className="text-xs text-accent hover:underline">
                        All events
                      </Link>
                    </div>
                    <div className="divide-y divide-line">
                      {networkSummary.upcomingEvents.slice(0, 4).map((ev) => (
                        <div key={ev.id} className="py-3.5">
                          <Link to="/network?tab=events" className="text-sm font-medium text-ink hover:text-accent">
                            {ev.title}
                          </Link>
                          <p className="text-xs font-mono text-ink-muted mt-0.5">
                            {formatShortDate(ev.startsAt)} &middot; {ev.timezone}
                          </p>
                        </div>
                      ))}
                    </div>
                  </section>
                ) : null}
              </>
            )}
          </div>

          <aside className="lg:col-span-4 space-y-6">
            <section className="border-t border-line pt-4 space-y-2 text-xs">
              <h3 className="font-semibold text-ink">Draftwork Network</h3>
              <ul className="space-y-1.5">
                <li><Link to="/network?tab=discover" className="text-ink-secondary hover:text-accent">Find compatible people</Link></li>
                <li><Link to="/network?tab=messages" className="text-ink-secondary hover:text-accent">Direct &amp; group messages</Link></li>
                <li><Link to="/network?tab=spaces" className="text-ink-secondary hover:text-accent">Spaces &amp; channels</Link></li>
                <li><Link to="/network?tab=events" className="text-ink-secondary hover:text-accent">Community events</Link></li>
                <li><Link to="/community" className="text-ink-secondary hover:text-accent">Community feed</Link></li>
                <li><Link to="/opportunities" className="text-ink-secondary hover:text-accent">Opportunities</Link></li>
              </ul>
            </section>
          </aside>
        </div>
      ) : null}

      {/* LEARNING — lazy-loads /api/mentorship/plans on tab activation */}
      {focus === 'learning' ? (
        <div
          id="dashboard-panel-learning"
          role="tabpanel"
          aria-labelledby="dashboard-tab-learning"
          className="grid grid-cols-1 lg:grid-cols-12 gap-10"
        >
          <div className="lg:col-span-8 space-y-10">
            <section>
              <div className="flex items-baseline justify-between gap-3 pb-3 border-b border-line">
                <h2 className="text-lg font-semibold text-ink">Learning plans</h2>
                <Link to="/mentorship" className="text-xs text-accent hover:underline inline-flex items-center gap-1">
                  Open Mentorship &amp; learning
                  <ArrowRight className="w-3 h-3" aria-hidden="true" />
                </Link>
              </div>
              {learningState.status === 'loading' || learningState.status === 'idle' ? (
                <div className="py-6 space-y-3">
                  <SkeletonRow className="h-5 w-1/3" />
                  <SkeletonRow className="h-4 w-1/2" />
                </div>
              ) : learningState.status === 'error' ? (
                <div className="py-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                  <p className="text-sm text-ink-secondary">{learningState.error}</p>
                  <Button size="sm" variant="secondary" onClick={() => loadLearningPlans(true)}>
                    Retry
                  </Button>
                </div>
              ) : learningPlans.length === 0 ? (
                <p className="py-6 text-sm text-ink-muted">
                  No active learning plans yet. Create one or browse shared resources in{' '}
                  <Link to="/mentorship" className="text-accent hover:underline">
                    Learn
                  </Link>.
                </p>
              ) : (
                <div className="divide-y divide-line">
                  {learningPlans.map((plan) => (
                    <div key={plan.id} className="py-4 flex items-center justify-between gap-4">
                      <div className="min-w-0">
                        <Link to="/mentorship" className="text-sm font-semibold text-ink hover:text-accent">
                          {plan.title}
                        </Link>
                        <p className="text-xs text-ink-muted mt-0.5">
                          {plan.focusArea} &middot; {plan.milestones.filter((m) => m.completed).length}/{plan.milestones.length} milestones
                        </p>
                      </div>
                      <span className="font-mono text-xs text-ink-secondary tabular-nums shrink-0">
                        {plan.progressPercent}%
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </section>

            <section>
              <div className="flex flex-wrap items-baseline justify-between gap-3 pb-3 border-b border-line">
                <h2 className="text-lg font-semibold text-ink">Contribution record</h2>
                <span className="font-mono text-xs text-ink-muted tabular-nums">
                  {maintainerApproved} approved &middot; {autoVerified} verified &middot; {selfReportedContributions} self-reported
                </span>
              </div>
              {data.contributions.length === 0 ? (
                <p className="py-6 text-sm text-ink-muted">
                  Contributions you log on projects appear here with transparent verification status.
                </p>
              ) : (
                <div className="divide-y divide-line">
                  {data.contributions.slice(0, 8).map((c) => (
                    <div key={c.id} className="py-3.5 flex items-center justify-between gap-4">
                      <Link to={`/projects/${c.projectSlug}?tab=team`} className="text-sm font-medium text-ink hover:text-accent">
                        {c.projectName}
                      </Link>
                      <span className="font-mono text-xs text-ink-muted shrink-0">
                        {formatVerificationLabel(c.verificationStatus)}
                      </span>
                    </div>
                  ))}
                </div>
              )}
            </section>
          </div>

          <aside className="lg:col-span-4 space-y-6">
            <section className="border-t border-line pt-4 space-y-2 text-xs">
              <h3 className="font-semibold text-ink">Grow your craft</h3>
              <ul className="space-y-1.5">
                <li><Link to="/mentorship" className="text-ink-secondary hover:text-accent">Find mentors &amp; helpers</Link></li>
                <li><Link to="/discover?beginner=1" className="text-ink-secondary hover:text-accent">Beginner-welcome projects</Link></li>
                <li><Link to={`/u/${data.user.username}/portfolio`} className="text-ink-secondary hover:text-accent">Showcase work in portfolio</Link></li>
                <li><Link to={`/u/${data.user.username}`} className="text-ink-secondary hover:text-accent">Update skills &amp; profile</Link></li>
              </ul>
            </section>
          </aside>
        </div>
      ) : null}
      <div className="mt-10">
        <DashboardEcosystemPanel />
      </div>
      </div>
    </div>
  );
}

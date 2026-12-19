import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Bookmark } from 'lucide-react';
import { apiRequest } from '../services/api';
import { useAuth } from '../app/AuthContext';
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

type InboxStatusFilter = 'all' | 'open' | 'in_progress' | 'in_review' | 'completed';

export default function DashboardPage() {
  const { user, logout } = useAuth();
  const [data, setData] = useState<DashboardResponse | null>(null);
  const [discoverPool, setDiscoverPool] = useState<ProjectSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const [taskStatusFilter, setTaskStatusFilter] = useState<InboxStatusFilter>('all');
  const [taskProjectFilter, setTaskProjectFilter] = useState<string>('all');

  const load = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    setError(null);
    try {
      const [dashboardRes, projectsRes] = await Promise.all([
        apiRequest<DashboardResponse>('/api/dashboard'),
        apiRequest<{ projects: ProjectSummary[] }>('/api/projects').catch(() => ({ projects: [] })),
      ]);
      setData(dashboardRes);
      setDiscoverPool(projectsRes.projects);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load your workspace right now.');
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    load();
  }, [load]);

  const handleDecision = async (projectSlug: string, memberUserId: string, status: 'active' | 'declined') => {
    setActionError(null);
    try {
      await apiRequest(`/api/projects/${projectSlug}/contributors/${memberUserId}`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      });
      await load();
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
      setActionError(err instanceof Error ? err.message : 'Could not update followed project.');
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
    if (!data) return [];
    const memberSlugs = new Set([
      ...data.createdProjects.map((p) => p.slug),
      ...data.joinedProjects.map((p) => p.slug),
    ]);
    return recommendProjectsForUser(
      discoverPool.filter((p) => !memberSlugs.has(p.slug)),
      data.user,
      3,
    );
  }, [data, discoverPool]);

  if (!user) {
    return (
      <div className="max-w-[720px] mx-auto px-5 md:px-8 py-20 text-center">
        <EmptyState
          title="Sign in to open your workspace"
          description="Track your created projects, joined teams, assigned tasks, followed projects, and contribution records."
          action={<LinkButton to="/login">Sign in</LinkButton>}
        />
      </div>
    );
  }

  if (error) {
    return (
      <div className="max-w-[720px] mx-auto px-5 md:px-8 py-16">
        <EmptyState
          title="Could not load workspace"
          description={error}
          action={<Button variant="secondary" onClick={load}>Retry</Button>}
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
  const activeAssignedTasks = data.assignedTasks.filter((t) => t.status !== 'completed').length;

  return (
    <div className="max-w-[1240px] mx-auto px-5 md:px-8 py-12 lg:py-16 space-y-10">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 pb-8 border-b border-line">
        <div>
          <p className="text-xs font-mono text-ink-muted">Workspace</p>
          <h1 className="mt-1 text-3xl font-semibold tracking-tight text-ink">
            {data.user.displayName}
          </h1>
          <p className="mt-1.5 text-sm text-ink-secondary">
            Profile completeness: {completionCount}/4 fields &middot;{' '}
            <Link to={`/u/${data.user.username}`} className="text-accent hover:underline">
              View public profile
            </Link>
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <LinkButton to="/settings" variant="secondary" size="sm">
            Settings
          </LinkButton>
          <LinkButton to="/discover" variant="secondary" size="sm">
            Find a project
          </LinkButton>
          <LinkButton to="/projects/create" variant="primary" size="sm">
            Start a project
          </LinkButton>
          <Button variant="ghost" size="sm" onClick={() => logout()}>
            Sign out
          </Button>
        </div>
      </div>

      {/* Real workspace summary strip */}
      <dl className="grid grid-cols-2 md:grid-cols-4 gap-6 border-b border-line pb-8 tabular-nums">
        <div>
          <dt className="text-xs text-ink-muted">Projects</dt>
          <dd className="mt-1 text-2xl font-semibold text-ink">
            {data.createdProjects.length + data.joinedProjects.length}
          </dd>
          <p className="text-[11px] font-mono text-ink-muted mt-0.5">
            {data.createdProjects.length} created &middot; {data.joinedProjects.length} joined
          </p>
        </div>
        <div>
          <dt className="text-xs text-ink-muted">Active tasks</dt>
          <dd className="mt-1 text-2xl font-semibold text-ink">{activeAssignedTasks}</dd>
          <p className="text-[11px] font-mono text-ink-muted mt-0.5">
            {data.assignedTasks.length} total assigned
          </p>
        </div>
        <div>
          <dt className="text-xs text-ink-muted">Contribution record</dt>
          <dd className="mt-1 text-2xl font-semibold text-ink">{maintainerApproved + autoVerified}</dd>
          <p className="text-[11px] font-mono text-ink-muted mt-0.5">
            {maintainerApproved} approved &middot; {autoVerified} verified &middot; {selfReportedContributions} self-reported
          </p>
        </div>
        <div>
          <dt className="text-xs text-ink-muted">Needs attention</dt>
          <dd className="mt-1 text-2xl font-semibold text-ink">
            {data.pendingRequests.length + unreadNotifications}
          </dd>
          <p className="text-[11px] font-mono text-ink-muted mt-0.5">
            {data.pendingRequests.length} requests &middot; {unreadNotifications} unread
          </p>
        </div>
      </dl>

      {actionError ? (
        <div role="alert" className="px-4 py-2.5 border border-danger/50 bg-surface rounded-md text-sm text-danger">
          {actionError}
        </div>
      ) : null}

      {/* Pending requests for owned projects */}
      {data.pendingRequests.length > 0 ? (
        <section className="border border-line bg-surface rounded-lg p-6">
          <h2 className="text-base font-semibold text-ink">Pending team requests</h2>
          <div className="mt-4 divide-y divide-line">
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
                  {(req.requestSkills || req.skills.length > 0) ? (
                    <span className="block font-mono text-xs text-ink-muted mt-0.5">
                      {req.requestSkills || req.skills.slice(0, 4).join(' / ')}
                    </span>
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
        <div className="lg:col-span-8 space-y-10">
          {/* Unified task inbox */}
          <section>
            <div className="flex flex-wrap items-baseline justify-between gap-3 pb-3 border-b border-line">
              <h2 className="text-lg font-semibold text-ink">Task inbox</h2>
              {data.assignedTasks.length > 0 ? (
                <div className="flex flex-wrap items-center gap-2">
                  <select
                    aria-label="Filter tasks by status"
                    value={taskStatusFilter}
                    onChange={(e) => setTaskStatusFilter(e.target.value as InboxStatusFilter)}
                    className="h-8 px-2.5 text-xs bg-surface border border-line rounded-md text-ink"
                  >
                    <option value="all">All statuses</option>
                    <option value="open">Open</option>
                    <option value="in_progress">In progress</option>
                    <option value="in_review">In review</option>
                    <option value="completed">Completed</option>
                  </select>
                  {taskProjects.length > 1 ? (
                    <select
                      aria-label="Filter tasks by project"
                      value={taskProjectFilter}
                      onChange={(e) => setTaskProjectFilter(e.target.value)}
                      className="h-8 px-2.5 text-xs bg-surface border border-line rounded-md text-ink"
                    >
                      <option value="all">All projects</option>
                      {taskProjects.map(([slug, name]) => (
                        <option key={slug} value={slug}>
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
              <div className="py-6 text-sm text-ink-muted">
                No projects created yet.{' '}
                <Link to="/projects/create" className="text-accent hover:underline">
                  Start one from an idea
                </Link>.
              </div>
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
                  Browse open projects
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

          {/* Followed / Bookmarked projects */}
          <section>
            <h2 className="text-lg font-semibold text-ink pb-3 border-b border-line">Followed projects</h2>
            {data.bookmarkedProjects.length === 0 ? (
              <p className="py-6 text-sm text-ink-muted">
                Bookmark projects in Discover to keep track of their progress here.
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
                        aria-label={`Remove ${p.name} from followed projects`}
                      >
                        <Bookmark className="w-3.5 h-3.5 text-accent" fill="currentColor" aria-hidden="true" />
                        Unfollow
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>

        <aside className="lg:col-span-4 space-y-8">
          {recommendations.length > 0 ? (
            <section className="border-t border-line pt-4">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-xs font-semibold text-ink">Matches your profile</h3>
                <Link to="/discover" className="text-xs text-accent hover:underline inline-flex items-center gap-0.5">
                  All
                  <ArrowRight className="w-3 h-3" aria-hidden="true" />
                </Link>
              </div>
              <p className="mt-1 text-[11px] text-ink-muted">
                Based on declared skills and interests.
              </p>
              <ul className="mt-3 space-y-3.5 text-xs">
                {recommendations.map((rec) => (
                  <li key={rec.project.id}>
                    <Link to={`/projects/${rec.project.slug}`} className="font-medium text-ink hover:text-accent">
                      {rec.project.name}
                    </Link>
                    <p className="text-ink-muted mt-0.5 leading-snug">{rec.reasons.join(' · ')}</p>
                  </li>
                ))}
              </ul>
            </section>
          ) : completionCount < 4 ? (
            <section className="border-t border-line pt-4">
              <h3 className="text-xs font-semibold text-ink">Complete your profile</h3>
              <p className="mt-1.5 text-xs text-ink-secondary leading-relaxed">
                Add skills and interests to unlock personalized project suggestions and help maintainers evaluate join requests.
              </p>
              <Link to={`/u/${data.user.username}`} className="mt-2 inline-block text-xs text-accent hover:underline">
                Update profile
              </Link>
            </section>
          ) : null}

          {data.upcomingMilestones && data.upcomingMilestones.length > 0 ? (
            <section className="border-t border-line pt-4">
              <h3 className="text-xs font-semibold text-ink">Upcoming milestones</h3>
              <ul className="mt-3 space-y-2.5 text-xs">
                {data.upcomingMilestones.slice(0, 5).map((ms) => (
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
            </section>
          ) : null}

          <PendingInvitationsCard onChanged={load} />

          <section className="border-t border-line pt-4 space-y-2">
            <h3 className="text-xs font-semibold text-ink">Draftwork Network</h3>
            <ul className="space-y-1.5 text-xs">
              <li><Link to="/network?tab=discover" className="text-ink-secondary hover:text-accent">Discover compatible developers</Link></li>
              <li><Link to="/network?tab=messages" className="text-ink-secondary hover:text-accent">Direct &amp; group messages</Link></li>
              <li><Link to="/network?tab=spaces" className="text-ink-secondary hover:text-accent">Community Spaces &amp; channels</Link></li>
              <li><Link to="/network?tab=events" className="text-ink-secondary hover:text-accent">Upcoming networking events</Link></li>
              <li><Link to="/opportunities" className="text-ink-secondary hover:text-accent">Opportunities &amp; open roles</Link></li>
            </ul>
          </section>

          <section className="border-t border-line pt-4">
            <h3 className="text-xs font-semibold text-ink">Recent contributions</h3>
            {data.contributions.length === 0 ? (
              <p className="mt-2.5 text-xs text-ink-muted">Contributions you log on projects appear here.</p>
            ) : (
              <ul className="mt-3 space-y-3 text-xs">
                {data.contributions.slice(0, 4).map((c) => (
                  <li key={c.id}>
                    <Link to={`/projects/${c.projectSlug}?tab=team`} className="text-ink font-medium hover:text-accent">
                      {c.projectName}
                    </Link>
                    <div className="text-ink-muted font-mono mt-0.5">
                      {formatVerificationLabel(c.verificationStatus)}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="border-t border-line pt-4">
            <div className="flex items-center justify-between">
              <h3 className="text-xs font-semibold text-ink">
                Notifications {unreadNotifications > 0 ? `(${unreadNotifications})` : ''}
              </h3>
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
        </aside>
      </div>
    </div>
  );
}

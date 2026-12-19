import { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { apiRequest } from '../services/api';
import { useAuth } from '../app/AuthContext';
import type { ContributionRecord, NotificationItem, ProjectSummary, PublicUser } from '../types/domain';
import { formatRelativeDate, formatVerificationLabel } from '../lib/format';
import { Button, LinkButton } from '../components/ui/Button';
import { EmptyState, SkeletonRow } from '../components/ui/StateViews';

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
  }>;
}

export default function DashboardPage() {
  const { user, logout } = useAuth();
  const [data, setData] = useState<DashboardResponse | null>(null);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    if (!user) return;
    setLoading(true);
    try {
      const res = await apiRequest<DashboardResponse>('/api/dashboard');
      setData(res);
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    load();
  }, [load]);

  const handleDecision = async (projectSlug: string, memberUserId: string, status: 'active' | 'declined') => {
    await apiRequest(`/api/projects/${projectSlug}/contributors/${memberUserId}`, {
      method: 'PATCH',
      body: JSON.stringify({ status }),
    });
    await load();
  };

  if (!user) {
    return (
      <div className="max-w-[720px] mx-auto px-5 md:px-8 py-20 text-center">
        <EmptyState
          title="Sign in to open your workspace"
          description="Track your created projects, joined teams, assigned tasks, bookmarks, and contribution records."
          action={<LinkButton to="/login">Sign in</LinkButton>}
        />
      </div>
    );
  }

  if (loading || !data) {
    return (
      <div className="max-w-[1240px] mx-auto px-5 md:px-8 py-12 space-y-4">
        <SkeletonRow className="h-10 w-1/3" />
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

  return (
    <div className="max-w-[1240px] mx-auto px-5 md:px-8 py-12 lg:py-16 space-y-12">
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
                  <Link to={`/projects/${req.projectSlug}`} className="font-medium text-ink hover:text-accent">
                    {req.projectName}
                  </Link>
                </div>
                <div className="flex items-center gap-2">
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
                {data.createdProjects.map((p) => (
                  <div key={p.id} className="py-4 flex items-center justify-between gap-4">
                    <div>
                      <Link to={`/projects/${p.slug}`} className="text-sm font-semibold text-ink hover:text-accent">
                        {p.name}
                      </Link>
                      <p className="text-xs text-ink-secondary mt-0.5">
                        {p.isDraft ? 'Draft · ' : ''}
                        {p.shortDescription}
                      </p>
                    </div>
                    <span className="font-mono text-xs text-ink-muted shrink-0">
                      {p.contributorCount} members
                    </span>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section>
            <h2 className="text-lg font-semibold text-ink pb-3 border-b border-line">Joined projects</h2>
            {data.joinedProjects.length === 0 ? (
              <p className="py-6 text-sm text-ink-muted">You have not joined another team yet.</p>
            ) : (
              <div className="divide-y divide-line">
                {data.joinedProjects.map((p) => (
                  <div key={p.id} className="py-4 flex items-center justify-between gap-4">
                    <Link to={`/projects/${p.slug}`} className="text-sm font-semibold text-ink hover:text-accent">
                      {p.name}
                    </Link>
                    <span className="font-mono text-xs text-ink-muted">{p.openTaskCount} open tasks</span>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section>
            <h2 className="text-lg font-semibold text-ink pb-3 border-b border-line">Assigned tasks</h2>
            {data.assignedTasks.length === 0 ? (
              <p className="py-6 text-sm text-ink-muted">No tasks currently assigned to you.</p>
            ) : (
              <div className="divide-y divide-line">
                {data.assignedTasks.map((t) => (
                  <div key={t.id} className="py-4 flex items-center justify-between gap-4">
                    <div>
                      <div className="text-sm font-medium text-ink">{t.title}</div>
                      <Link to={`/projects/${t.projectSlug}`} className="text-xs text-ink-muted hover:text-ink">
                        {t.projectName}
                      </Link>
                    </div>
                    <span className="font-mono text-xs text-ink-secondary">{t.status.replace('_', ' ')}</span>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>

        <aside className="lg:col-span-4 space-y-8">
          <section className="border-t border-line pt-4">
            <h3 className="text-xs font-semibold text-ink">Bookmarked projects</h3>
            {data.bookmarkedProjects.length === 0 ? (
              <p className="mt-2.5 text-xs text-ink-muted">No bookmarks yet.</p>
            ) : (
              <ul className="mt-3 space-y-2 text-sm">
                {data.bookmarkedProjects.map((p) => (
                  <li key={p.id}>
                    <Link to={`/projects/${p.slug}`} className="text-ink-secondary hover:text-ink">
                      {p.name}
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <section className="border-t border-line pt-4">
            <h3 className="text-xs font-semibold text-ink">Recent contributions</h3>
            {data.contributions.length === 0 ? (
              <p className="mt-2.5 text-xs text-ink-muted">Contributions you log on projects appear here.</p>
            ) : (
              <ul className="mt-3 space-y-3 text-xs">
                {data.contributions.slice(0, 4).map((c) => (
                  <li key={c.id}>
                    <div className="text-ink font-medium">{c.projectName}</div>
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
              <h3 className="text-xs font-semibold text-ink">Notifications</h3>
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
                    <p>{n.content}</p>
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

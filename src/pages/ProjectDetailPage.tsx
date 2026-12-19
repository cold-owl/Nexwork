import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  Bookmark,
  CheckCircle2,
  ExternalLink,
  FileCheck2,
  GitBranch,
  Share2,
  ShieldCheck,
  UserPlus,
} from 'lucide-react';
import { apiRequest } from '../services/api';
import { useAuth } from '../app/AuthContext';
import type {
  ContributionType,
  DifficultyLevel,
  DiscussionKind,
  ProjectDetail,
  TaskPriority,
  TaskStatus,
} from '../types/domain';
import {
  formatDifficultyLabel,
  formatMaturityLabel,
  formatProjectTypeLabel,
  formatRelativeDate,
  formatShortDate,
  formatVerificationLabel,
} from '../lib/format';
import { canApproveContribution, canEditTask, canManageMembers, formatRoleLabel } from '../lib/permissions';
import { isSafeHttpUrl } from '../lib/validation';
import { Button, LinkButton } from '../components/ui/Button';
import { EmptyState, SkeletonRow } from '../components/ui/StateViews';
import { ProjectArtwork } from '../components/ui/ProjectArtwork';

type TabId = 'overview' | 'tasks' | 'discussions' | 'contributors' | 'roadmap' | 'activity';

const TABS: Array<{ id: TabId; label: string }> = [
  { id: 'overview', label: 'Overview' },
  { id: 'tasks', label: 'Tasks' },
  { id: 'discussions', label: 'Discussions' },
  { id: 'contributors', label: 'Contributors' },
  { id: 'roadmap', label: 'Roadmap' },
  { id: 'activity', label: 'Activity' },
];

const TASK_FILTERS: Array<{ id: TaskStatus | 'all'; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'open', label: 'Open' },
  { id: 'in_progress', label: 'In progress' },
  { id: 'in_review', label: 'In review' },
  { id: 'completed', label: 'Completed' },
];

function VerificationIcon({ status }: { status: string }) {
  if (status === 'automatically_verified') {
    return <ShieldCheck className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />;
  }
  if (status === 'maintainer_approved') {
    return <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />;
  }
  return <FileCheck2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />;
}

export default function ProjectDetailPage() {
  const { slug } = useParams<{ slug: string }>();
  const { user } = useAuth();
  const navigate = useNavigate();

  const [project, setProject] = useState<ProjectDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [activeTab, setActiveTab] = useState<TabId>('overview');
  const [notice, setNotice] = useState<{ kind: 'status' | 'error'; text: string } | null>(null);

  // Task state
  const [taskFilter, setTaskFilter] = useState<TaskStatus | 'all'>('all');
  const [taskTitle, setTaskTitle] = useState('');
  const [taskDescription, setTaskDescription] = useState('');
  const [taskPriority, setTaskPriority] = useState<TaskPriority>('medium');
  const [taskDifficulty, setTaskDifficulty] = useState<DifficultyLevel>('intermediate');

  // Discussion creation state
  const [discTitle, setDiscTitle] = useState('');
  const [discContent, setDiscContent] = useState('');
  const [discKind, setDiscKind] = useState<DiscussionKind>('discussion');
  const [replyDrafts, setReplyDrafts] = useState<Record<string, string>>({});

  // Contribution submission state
  const [contribType, setContribType] = useState<ContributionType>('task_completion');
  const [contribDesc, setContribDesc] = useState('');
  const [contribEvidence, setContribEvidence] = useState('');

  const loadProject = useCallback(async () => {
    if (!slug) return;
    try {
      const res = await apiRequest<{ project: ProjectDetail }>(`/api/projects/${slug}`);
      setProject(res.project);
      setError(null);
      setTaskDifficulty(res.project.beginnersWelcome ? 'beginner' : 'intermediate');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Project could not be loaded.');
    } finally {
      setLoading(false);
    }
  }, [slug]);

  useEffect(() => {
    setLoading(true);
    loadProject();
  }, [loadProject, user]);

  const showNotice = (text: string, kind: 'status' | 'error' = 'status') => {
    setNotice({ kind, text });
    window.setTimeout(() => setNotice((cur) => (cur?.text === text ? null : cur)), 4500);
  };

  const handleBookmark = async () => {
    if (!project) return;
    if (!user) {
      navigate('/login');
      return;
    }
    try {
      const res = await apiRequest<{ bookmarked: boolean }>(`/api/projects/${project.slug}/bookmark`, {
        method: 'POST',
      });
      setProject((prev) => (prev ? { ...prev, isBookmarked: res.bookmarked } : prev));
    } catch (err) {
      showNotice(err instanceof Error ? err.message : 'Could not update bookmark.', 'error');
    }
  };

  const handleJoin = async () => {
    if (!project) return;
    if (!user) {
      navigate('/login');
      return;
    }
    try {
      const res = await apiRequest<{ status: string }>(`/api/projects/${project.slug}/join`, {
        method: 'POST',
      });
      showNotice(
        res.status === 'active'
          ? 'You are already an active team member.'
          : 'Join request sent to project maintainers.',
      );
      await loadProject();
    } catch (err) {
      showNotice(err instanceof Error ? err.message : 'Could not send join request.', 'error');
    }
  };

  const handleShare = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      showNotice('Project link copied to clipboard.');
    } catch {
      showNotice('Copy the page URL from your browser address bar.');
    }
  };

  const handleMemberDecision = async (memberUserId: string, status: 'active' | 'declined') => {
    if (!project) return;
    try {
      await apiRequest(`/api/projects/${project.slug}/contributors/${memberUserId}`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      });
      showNotice(status === 'active' ? 'Collaborator approved.' : 'Request declined.');
      await loadProject();
    } catch (err) {
      showNotice(err instanceof Error ? err.message : 'Could not update membership.', 'error');
    }
  };

  const handleCreateTask = async (e: FormEvent) => {
    e.preventDefault();
    if (!project || !user) return;
    try {
      await apiRequest(`/api/projects/${project.slug}/tasks`, {
        method: 'POST',
        body: JSON.stringify({
          title: taskTitle,
          description: taskDescription,
          difficulty: taskDifficulty,
          priority: taskPriority,
          labels: [],
        }),
      });
      setTaskTitle('');
      setTaskDescription('');
      showNotice('Task created.');
      await loadProject();
    } catch (err) {
      showNotice(err instanceof Error ? err.message : 'Failed to create task.', 'error');
    }
  };

  const handleTaskUpdate = async (taskId: string, status: TaskStatus, assignedUserId?: string | null) => {
    if (!project || !user) return;
    try {
      const payload: { status: TaskStatus; assignedUserId?: string | null } = { status };
      if (assignedUserId !== undefined) payload.assignedUserId = assignedUserId;
      await apiRequest(`/api/projects/${project.slug}/tasks/${taskId}`, {
        method: 'PATCH',
        body: JSON.stringify(payload),
      });
      await loadProject();
    } catch (err) {
      showNotice(err instanceof Error ? err.message : 'Could not update task.', 'error');
    }
  };

  const handleCreateDiscussion = async (e: FormEvent) => {
    e.preventDefault();
    if (!project || !user) return;
    try {
      await apiRequest(`/api/projects/${project.slug}/discussions`, {
        method: 'POST',
        body: JSON.stringify({ title: discTitle, content: discContent, kind: discKind }),
      });
      setDiscTitle('');
      setDiscContent('');
      showNotice('Discussion posted.');
      await loadProject();
    } catch (err) {
      showNotice(err instanceof Error ? err.message : 'Could not post discussion.', 'error');
    }
  };

  const handleReply = async (discussionId: string) => {
    if (!project || !user) return;
    const content = (replyDrafts[discussionId] ?? '').trim();
    if (content.length < 2) {
      showNotice('Enter at least 2 characters before replying.', 'error');
      return;
    }
    try {
      await apiRequest(`/api/projects/${project.slug}/discussions/${discussionId}/comments`, {
        method: 'POST',
        body: JSON.stringify({ content }),
      });
      setReplyDrafts((prev) => ({ ...prev, [discussionId]: '' }));
      await loadProject();
    } catch (err) {
      showNotice(err instanceof Error ? err.message : 'Could not post reply.', 'error');
    }
  };

  const handleSubmitContribution = async (e: FormEvent) => {
    e.preventDefault();
    if (!project || !user) return;
    if (contribEvidence.trim() && !isSafeHttpUrl(contribEvidence)) {
      showNotice('Evidence URL must start with http:// or https://.', 'error');
      return;
    }
    try {
      await apiRequest(`/api/projects/${project.slug}/contributions`, {
        method: 'POST',
        body: JSON.stringify({
          contributionType: contribType,
          description: contribDesc,
          evidenceUrl: contribEvidence.trim() || undefined,
        }),
      });
      setContribDesc('');
      setContribEvidence('');
      showNotice('Contribution logged as self-reported pending maintainer review.');
      await loadProject();
    } catch (err) {
      showNotice(err instanceof Error ? err.message : 'Could not log contribution.', 'error');
    }
  };

  const handleApproveContribution = async (contributionId: string) => {
    if (!project || !user) return;
    try {
      await apiRequest(`/api/contributions/${contributionId}/approve`, {
        method: 'POST',
        body: JSON.stringify({ projectSlug: project.slug }),
      });
      showNotice('Contribution marked as maintainer-approved.');
      await loadProject();
    } catch (err) {
      showNotice(err instanceof Error ? err.message : 'Could not approve contribution.', 'error');
    }
  };

  if (loading) {
    return (
      <div className="max-w-[1240px] mx-auto px-5 md:px-8 py-12 space-y-4">
        <SkeletonRow className="h-8 w-1/3" />
        <SkeletonRow className="h-4 w-2/3" />
        <SkeletonRow className="h-64 w-full" />
      </div>
    );
  }

  if (error || !project) {
    return (
      <div className="max-w-[1240px] mx-auto px-5 md:px-8 py-16">
        <EmptyState
          title="Project not found"
          description={error ?? 'This project may have been moved or is private.'}
          action={<LinkButton to="/discover">Back to Discover</LinkButton>}
        />
      </div>
    );
  }

  const isMaintainer = canManageMembers(project.viewerMembership, user?.platformRole ?? 'user');
  const isActiveMember = project.viewerMembership?.membershipStatus === 'active';
  const activeMembers = project.members.filter((m) => m.membershipStatus === 'active');
  const visibleTasks =
    taskFilter === 'all' ? project.tasks : project.tasks.filter((t) => t.status === taskFilter);
  const joinLabel =
    project.viewerMembership?.membershipStatus === 'active'
      ? `Member (${formatRoleLabel(project.viewerMembership.role)})`
      : project.viewerMembership?.membershipStatus === 'pending'
        ? 'Request pending'
        : 'Join project';

  return (
    <div className="max-w-[1240px] mx-auto px-5 md:px-8 py-10 lg:py-12">
      {/* Breadcrumb */}
      <div className="text-xs text-ink-muted mb-5">
        <Link to="/discover" className="hover:text-ink transition-colors">
          Discover
        </Link>
        <span className="mx-2">/</span>
        <span className="text-ink-secondary">{project.name}</span>
      </div>

      {/* Header */}
      <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-6 pb-8 border-b border-line">
        <div className="max-w-3xl">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-ink-muted mb-2.5">
            <span>{project.category}</span>
            <span aria-hidden="true">&middot;</span>
            <span>{formatMaturityLabel(project.maturityLevel)} stage</span>
            <span aria-hidden="true">&middot;</span>
            <span>{formatProjectTypeLabel(project.projectType)}</span>
            <span aria-hidden="true">&middot;</span>
            <span>{project.license}</span>
            {project.isDemo ? (
              <>
                <span aria-hidden="true">&middot;</span>
                <span>Sample data</span>
              </>
            ) : null}
          </div>

          <h1 className="text-3xl md:text-4xl font-semibold tracking-tight text-ink">
            {project.name}
          </h1>
          <p className="mt-3 text-base text-ink-secondary leading-relaxed">
            {project.shortDescription}
          </p>
          <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-2 text-xs text-ink-muted">
            <span>
              Led by{' '}
              <Link to={`/u/${project.ownerUsername}`} className="text-ink hover:text-accent font-medium">
                {project.ownerName}
              </Link>
            </span>
            <span className="font-mono tabular-nums">{project.contributorCount}/{project.collaboratorsSought} team</span>
            <span className="font-mono tabular-nums">{project.openTaskCount} open tasks</span>
            <span className="font-mono">Updated {formatRelativeDate(project.lastActivityAt)}</span>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {project.repositoryUrl && isSafeHttpUrl(project.repositoryUrl) ? (
            <a
              href={project.repositoryUrl}
              target="_blank"
              rel="noreferrer"
              className="inline-flex items-center gap-1.5 px-3 py-2 text-sm font-medium border border-line-strong rounded-md text-ink hover:bg-surface-hover transition-colors"
            >
              <GitBranch className="w-4 h-4" aria-hidden="true" />
              Repository
              <ExternalLink className="w-3.5 h-3.5 text-ink-muted" aria-hidden="true" />
            </a>
          ) : null}
          <Button variant="secondary" onClick={handleBookmark} aria-pressed={Boolean(project.isBookmarked)}>
            <Bookmark className="w-4 h-4" fill={project.isBookmarked ? 'currentColor' : 'none'} />
            {project.isBookmarked ? 'Bookmarked' : 'Bookmark'}
          </Button>
          <Button variant="secondary" onClick={handleShare}>
            <Share2 className="w-4 h-4" />
            Share
          </Button>
          <Button
            variant={isActiveMember ? 'secondary' : 'primary'}
            onClick={handleJoin}
            disabled={isActiveMember || project.viewerMembership?.membershipStatus === 'pending'}
          >
            <UserPlus className="w-4 h-4" />
            {joinLabel}
          </Button>
        </div>
      </div>

      {notice ? (
        <div
          role={notice.kind === 'error' ? 'alert' : 'status'}
          className={`mt-4 px-4 py-2.5 border bg-surface rounded-md text-sm ${
            notice.kind === 'error' ? 'border-danger/50 text-danger' : 'border-line-strong text-ink'
          }`}
        >
          {notice.text}
        </div>
      ) : null}

      {/* Tabs */}
      <div className="border-b border-line mt-4 overflow-x-auto">
        <div role="tablist" aria-label="Project sections" className="flex items-center gap-6 min-w-max">
          {TABS.map((tab) => {
            const count =
              tab.id === 'tasks'
                ? project.tasks.length
                : tab.id === 'discussions'
                  ? project.discussions.length
                  : tab.id === 'contributors'
                    ? activeMembers.length
                    : null;
            const selected = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                role="tab"
                type="button"
                aria-selected={selected}
                onClick={() => setActiveTab(tab.id)}
                className={`relative py-3.5 text-sm font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                  selected ? 'text-ink' : 'text-ink-secondary hover:text-ink'
                }`}
              >
                {tab.label}
                {count !== null ? (
                  <span className="ml-1.5 font-mono text-xs text-ink-muted tabular-nums">
                    {count}
                  </span>
                ) : null}
                {selected ? <span className="absolute left-0 right-0 bottom-0 h-[2px] bg-accent" /> : null}
              </button>
            );
          })}
        </div>
      </div>

      {/* Tab Content */}
      <div className="py-10">
        {activeTab === 'overview' ? (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-10">
            <div className="lg:col-span-8 space-y-10">
              {project.bannerUrl ? (
                <div className="border border-line rounded-lg overflow-hidden">
                  <ProjectArtwork
                    bannerUrl={project.bannerUrl}
                    name={project.name}
                    category={project.category}
                    className="aspect-[16/9]"
                  />
                </div>
              ) : null}

              <div>
                <h2 className="text-lg font-semibold text-ink">About this project</h2>
                <p className="mt-3 text-[15px] leading-relaxed text-ink-secondary whitespace-pre-line">
                  {project.fullDescription}
                </p>
              </div>

              {project.goals.length > 0 ? (
                <div>
                  <h2 className="text-lg font-semibold text-ink">Current goals</h2>
                  <ul className="mt-3 space-y-2.5 border-t border-line pt-3">
                    {project.goals.map((goal) => (
                      <li key={goal} className="text-sm text-ink-secondary flex items-start gap-2.5">
                        <span className="font-mono text-xs text-accent mt-0.5">+</span>
                        <span>{goal}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}

              {project.gettingStarted ? (
                <div>
                  <h2 className="text-lg font-semibold text-ink">Getting started</h2>
                  <p className="mt-2.5 text-sm leading-relaxed text-ink-secondary whitespace-pre-line">
                    {project.gettingStarted}
                  </p>
                </div>
              ) : null}

              <div className="border border-line bg-canvas-subtle rounded-lg p-5 space-y-2">
                <h3 className="text-sm font-semibold text-ink">Repository &amp; GitHub integration</h3>
                {project.repositoryUrl && isSafeHttpUrl(project.repositoryUrl) ? (
                  <p className="text-sm text-ink-secondary">
                    Source code is hosted at{' '}
                    <a
                      href={project.repositoryUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="text-accent hover:underline break-all"
                    >
                      {project.repositoryUrl}
                    </a>
                    . Automatic commit and pull-request verification activates once GitHub OAuth credentials are configured on the backend.
                  </p>
                ) : (
                  <p className="text-sm text-ink-secondary">
                    No GitHub repository is linked yet. Teams can coordinate specifications, discussions, tasks, and milestones here before connecting external source control.
                  </p>
                )}
              </div>
            </div>

            <aside className="lg:col-span-4 space-y-8">
              <div className="border-t border-line pt-4">
                <h3 className="text-xs font-semibold text-ink">Technologies</h3>
                <p className="mt-2.5 font-mono text-xs text-ink-secondary leading-relaxed">
                  {project.technologies.join(' / ')}
                </p>
              </div>

              <div className="border-t border-line pt-4">
                <h3 className="text-xs font-semibold text-ink">Roles needed</h3>
                <p className="mt-2.5 text-sm text-ink-secondary leading-relaxed">
                  {project.requiredRoles.length > 0 ? project.requiredRoles.join(', ') : 'Open to general contributors'}
                </p>
                <p className="mt-2 text-xs text-ink-muted">
                  Seeking {project.collaboratorsSought} collaborators &middot;{' '}
                  {project.beginnersWelcome ? 'Beginners welcome' : 'Prior domain experience recommended'}
                </p>
              </div>

              <div className="border-t border-line pt-4 space-y-2">
                <h3 className="text-xs font-semibold text-ink">Difficulty &amp; maturity</h3>
                <p className="text-sm text-ink-secondary">
                  {formatDifficultyLabel(project.difficulty)} &middot; {formatMaturityLabel(project.maturityLevel)}
                </p>
                <ul className="space-y-1 text-xs text-ink-muted">
                  <li className={project.maturityLevel === 'idea' ? 'text-ink font-medium' : ''}>
                    Level 1 (Idea): Concept open, no repo required
                  </li>
                  <li className={project.maturityLevel === 'active' ? 'text-ink font-medium' : ''}>
                    Level 2 (Active): Multiple contributors &amp; active tasks
                  </li>
                  <li className={project.maturityLevel === 'established' ? 'text-ink font-medium' : ''}>
                    Level 3 (Established): Governance, guidelines &amp; history
                  </li>
                </ul>
              </div>

              {project.contributionGuidelines ? (
                <div className="border-t border-line pt-4">
                  <h3 className="text-xs font-semibold text-ink">Contribution guidelines</h3>
                  <p className="mt-2 text-xs leading-relaxed text-ink-secondary whitespace-pre-line">
                    {project.contributionGuidelines}
                  </p>
                </div>
              ) : null}

              {project.codeOfConduct ? (
                <div className="border-t border-line pt-4">
                  <h3 className="text-xs font-semibold text-ink">Code of conduct</h3>
                  <p className="mt-2 text-xs leading-relaxed text-ink-secondary whitespace-pre-line">
                    {project.codeOfConduct}
                  </p>
                </div>
              ) : null}

              <div className="border-t border-line pt-4">
                <h3 className="text-xs font-semibold text-ink">Governance</h3>
                <dl className="mt-2 space-y-1.5 text-xs">
                  <div className="flex justify-between gap-2">
                    <dt className="text-ink-muted">Visibility</dt>
                    <dd className="font-mono text-ink-secondary">{project.visibility}</dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt className="text-ink-muted">License</dt>
                    <dd className="font-mono text-ink-secondary">{project.license}</dd>
                  </div>
                  <div className="flex justify-between gap-2">
                    <dt className="text-ink-muted">Accepting team</dt>
                    <dd className="font-mono text-ink-secondary">
                      {project.acceptingContributors ? 'Yes' : 'Paused'}
                    </dd>
                  </div>
                </dl>
              </div>
            </aside>
          </div>
        ) : null}

        {activeTab === 'tasks' ? (
          <div className="space-y-8">
            {isActiveMember ? (
              <form onSubmit={handleCreateTask} className="border border-line bg-surface rounded-lg p-5 space-y-3">
                <h2 className="text-sm font-semibold text-ink">Add task</h2>
                <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
                  <input
                    required
                    value={taskTitle}
                    onChange={(e) => setTaskTitle(e.target.value)}
                    placeholder="Concise task title..."
                    aria-label="Task title"
                    className="md:col-span-5 h-10 px-3 text-sm bg-canvas border border-line rounded-md text-ink"
                  />
                  <select
                    value={taskDifficulty}
                    onChange={(e) => setTaskDifficulty(e.target.value as DifficultyLevel)}
                    aria-label="Task difficulty"
                    className="md:col-span-2 h-10 px-3 text-sm bg-canvas border border-line rounded-md text-ink"
                  >
                    <option value="beginner">Beginner</option>
                    <option value="intermediate">Intermediate</option>
                    <option value="advanced">Advanced</option>
                  </select>
                  <select
                    value={taskPriority}
                    onChange={(e) => setTaskPriority(e.target.value as TaskPriority)}
                    aria-label="Task priority"
                    className="md:col-span-2 h-10 px-3 text-sm bg-canvas border border-line rounded-md text-ink"
                  >
                    <option value="low">Low</option>
                    <option value="medium">Medium</option>
                    <option value="high">High</option>
                  </select>
                  <Button type="submit" className="md:col-span-3 h-10">
                    Create task
                  </Button>
                </div>
                <textarea
                  value={taskDescription}
                  onChange={(e) => setTaskDescription(e.target.value)}
                  placeholder="Optional scope, acceptance notes, or links..."
                  aria-label="Task description"
                  rows={2}
                  className="w-full px-3 py-2 text-sm bg-canvas border border-line rounded-md text-ink"
                />
              </form>
            ) : (
              <p className="text-xs text-ink-muted">
                Active project members can create and update tasks.{' '}
                {user ? 'Use "Join project" above to request membership.' : 'Sign in to participate.'}
              </p>
            )}

            {/* Task status filters */}
            {project.tasks.length > 0 ? (
              <div className="flex flex-wrap items-center gap-1.5 border-b border-line pb-3">
                {TASK_FILTERS.map((f) => {
                  const count =
                    f.id === 'all'
                      ? project.tasks.length
                      : project.tasks.filter((t) => t.status === f.id).length;
                  const active = taskFilter === f.id;
                  return (
                    <button
                      key={f.id}
                      type="button"
                      onClick={() => setTaskFilter(f.id)}
                      className={`px-3 py-1.5 text-xs font-medium rounded-md cursor-pointer transition-colors tabular-nums ${
                        active
                          ? 'bg-surface text-ink border border-line'
                          : 'text-ink-secondary hover:text-ink border border-transparent'
                      }`}
                    >
                      {f.label} <span className="font-mono text-ink-muted ml-1">{count}</span>
                    </button>
                  );
                })}
              </div>
            ) : null}

            {project.tasks.length === 0 ? (
              <EmptyState title="No tasks yet" description="Create the first task to outline concrete work." />
            ) : visibleTasks.length === 0 ? (
              <EmptyState
                title="No tasks in this status"
                description="Switch to another status filter to see remaining work."
                action={
                  <Button variant="secondary" size="sm" onClick={() => setTaskFilter('all')}>
                    Show all tasks
                  </Button>
                }
              />
            ) : (
              <div className="border-t border-line">
                {visibleTasks.map((task) => {
                  const editable = user
                    ? canEditTask(project.viewerMembership, user.id, task.assignedUserId, user.platformRole)
                    : false;
                  return (
                    <div
                      key={task.id}
                      className="py-5 border-b border-line flex flex-col md:flex-row md:items-center justify-between gap-4"
                    >
                      <div className="min-w-0">
                        <h3 className="text-sm font-semibold text-ink">{task.title}</h3>
                        {task.description ? (
                          <p className="mt-1 text-sm text-ink-secondary max-w-2xl">{task.description}</p>
                        ) : null}
                        <div className="mt-2 flex flex-wrap items-center gap-x-2 text-xs text-ink-muted font-mono">
                          <span>{formatDifficultyLabel(task.difficulty)}</span>
                          <span>&middot;</span>
                          <span>{task.priority} priority</span>
                          {task.assignedUserName ? (
                            <>
                              <span>&middot;</span>
                              <span>Assigned: {task.assignedUserName}</span>
                            </>
                          ) : null}
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 shrink-0">
                        {isMaintainer && activeMembers.length > 0 ? (
                          <select
                            aria-label={`Assignee for ${task.title}`}
                            value={task.assignedUserId ?? ''}
                            onChange={(e) =>
                              handleTaskUpdate(task.id, task.status, e.target.value || null)
                            }
                            className="h-9 px-2.5 text-xs bg-surface border border-line rounded-md text-ink-secondary"
                          >
                            <option value="">Unassigned</option>
                            {activeMembers.map((m) => (
                              <option key={m.userId} value={m.userId}>
                                {m.displayName}
                              </option>
                            ))}
                          </select>
                        ) : null}
                        {editable ? (
                          <select
                            aria-label={`Status for ${task.title}`}
                            value={task.status}
                            onChange={(e) => handleTaskUpdate(task.id, e.target.value as TaskStatus)}
                            className="h-9 px-3 text-xs font-medium bg-surface border border-line rounded-md text-ink"
                          >
                            <option value="open">Open</option>
                            <option value="in_progress">In progress</option>
                            <option value="in_review">In review</option>
                            <option value="completed">Completed</option>
                          </select>
                        ) : (
                          <span className="font-mono text-xs text-ink-secondary">
                            {task.status.replace('_', ' ')}
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        ) : null}

        {activeTab === 'discussions' ? (
          <div className="space-y-8">
            {user ? (
              <form onSubmit={handleCreateDiscussion} className="border border-line bg-surface rounded-lg p-5 space-y-3">
                <h2 className="text-sm font-semibold text-ink">Start a discussion</h2>
                <div className="grid grid-cols-1 md:grid-cols-12 gap-3">
                  <input
                    required
                    value={discTitle}
                    onChange={(e) => setDiscTitle(e.target.value)}
                    placeholder="Question, technical trade-off, or update..."
                    aria-label="Discussion title"
                    className="md:col-span-9 h-10 px-3 text-sm bg-canvas border border-line rounded-md text-ink"
                  />
                  <select
                    value={discKind}
                    onChange={(e) => setDiscKind(e.target.value as DiscussionKind)}
                    aria-label="Discussion type"
                    className="md:col-span-3 h-10 px-3 text-sm bg-canvas border border-line rounded-md text-ink"
                  >
                    <option value="discussion">Discussion</option>
                    <option value="question">Question</option>
                    <option value="decision">Technical decision</option>
                    <option value="announcement">Announcement</option>
                  </select>
                </div>
                <textarea
                  required
                  value={discContent}
                  onChange={(e) => setDiscContent(e.target.value)}
                  placeholder="Share context, trade-offs, and what feedback would help most..."
                  aria-label="Discussion message"
                  rows={3}
                  className="w-full px-3 py-2 text-sm bg-canvas border border-line rounded-md text-ink"
                />
                <Button type="submit">Post discussion</Button>
              </form>
            ) : (
              <p className="text-xs text-ink-muted">
                <Link to="/login" className="text-accent hover:underline">Sign in</Link> to start or reply to project discussions.
              </p>
            )}

            <div className="space-y-6">
              {project.discussions.length === 0 ? (
                <EmptyState title="No discussions yet" description="Open the first thread to ask a question or propose a direction." />
              ) : (
                project.discussions.map((disc) => (
                  <article key={disc.id} className="border border-line bg-surface rounded-lg p-6">
                    <div className="text-xs font-mono text-ink-muted">
                      {disc.kind} &middot; {formatRelativeDate(disc.createdAt)} &middot;{' '}
                      <Link to={`/u/${disc.username}`} className="text-ink-secondary hover:text-ink">
                        {disc.displayName}
                      </Link>
                    </div>
                    <h3 className="mt-2 text-base font-semibold text-ink">{disc.title}</h3>
                    <p className="mt-2 text-sm leading-relaxed text-ink-secondary whitespace-pre-line">
                      {disc.content}
                    </p>

                    <div className="mt-5 pt-4 border-t border-line space-y-3">
                      {disc.comments.map((comment) => (
                        <div key={comment.id} className="text-sm">
                          <Link to={`/u/${comment.username}`} className="font-medium text-ink hover:text-accent">
                            {comment.displayName}
                          </Link>
                          <span className="mx-2 text-xs font-mono text-ink-muted">
                            {formatRelativeDate(comment.createdAt)}
                          </span>
                          <p className="mt-0.5 text-ink-secondary">{comment.content}</p>
                        </div>
                      ))}

                      {user ? (
                        <form
                          onSubmit={(e) => {
                            e.preventDefault();
                            handleReply(disc.id);
                          }}
                          className="flex gap-2 pt-2"
                        >
                          <input
                            value={replyDrafts[disc.id] ?? ''}
                            onChange={(e) =>
                              setReplyDrafts((prev) => ({ ...prev, [disc.id]: e.target.value }))
                            }
                            placeholder="Write a reply..."
                            aria-label={`Reply to ${disc.title}`}
                            className="flex-1 h-9 px-3 text-sm bg-canvas border border-line rounded-md text-ink"
                          />
                          <Button type="submit" variant="secondary" size="sm">
                            Reply
                          </Button>
                        </form>
                      ) : null}
                    </div>
                  </article>
                ))
              )}
            </div>
          </div>
        ) : null}

        {activeTab === 'contributors' ? (
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-10">
            <div className="lg:col-span-7 space-y-8">
              <div>
                <h2 className="text-lg font-semibold text-ink">Active team</h2>
                <div className="mt-4 border-t border-line">
                  {activeMembers.map((member) => (
                    <div key={member.id} className="py-4 border-b border-line flex items-center justify-between gap-4">
                      <div>
                        <Link to={`/u/${member.username}`} className="text-sm font-semibold text-ink hover:text-accent">
                          {member.displayName}
                        </Link>
                        <p className="text-xs font-mono text-ink-muted mt-0.5">
                          {member.skills.slice(0, 4).join(' / ') || 'General contributor'}
                        </p>
                      </div>
                      <span className="font-mono text-xs text-ink-secondary">
                        {formatRoleLabel(member.role)}
                      </span>
                    </div>
                  ))}
                </div>
              </div>

              {isMaintainer ? (
                <div>
                  <h2 className="text-lg font-semibold text-ink">Pending requests</h2>
                  {project.members.filter((m) => m.membershipStatus === 'pending').length === 0 ? (
                    <p className="mt-2 text-sm text-ink-muted">No pending membership requests.</p>
                  ) : (
                    <div className="mt-4 border-t border-line">
                      {project.members
                        .filter((m) => m.membershipStatus === 'pending')
                        .map((member) => (
                          <div key={member.id} className="py-4 border-b border-line flex items-center justify-between gap-4">
                            <div>
                              <Link to={`/u/${member.username}`} className="text-sm font-semibold text-ink hover:text-accent">
                                {member.displayName}
                              </Link>
                              <p className="text-xs font-mono text-ink-muted mt-0.5">
                                {member.skills.join(' / ') || 'No skills listed'}
                              </p>
                            </div>
                            <div className="flex items-center gap-2">
                              <Button size="sm" onClick={() => handleMemberDecision(member.userId, 'active')}>
                                Approve
                              </Button>
                              <Button
                                size="sm"
                                variant="secondary"
                                onClick={() => handleMemberDecision(member.userId, 'declined')}
                              >
                                Decline
                              </Button>
                            </div>
                          </div>
                        ))}
                    </div>
                  )}
                </div>
              ) : null}
            </div>

            <div className="lg:col-span-5 space-y-6">
              <div>
                <h2 className="text-lg font-semibold text-ink">Contribution log</h2>
                <p className="mt-1 text-xs text-ink-muted leading-relaxed">
                  Entries clearly distinguish self-reported notes from maintainer-approved and future GitHub-verified work.
                </p>
              </div>

              {user ? (
                <form onSubmit={handleSubmitContribution} className="border border-line bg-surface rounded-lg p-5 space-y-3">
                  <h3 className="text-xs font-semibold text-ink">Log a contribution</h3>
                  <select
                    value={contribType}
                    onChange={(e) => setContribType(e.target.value as ContributionType)}
                    aria-label="Contribution type"
                    className="w-full h-9 px-3 text-xs bg-canvas border border-line rounded-md text-ink"
                  >
                    <option value="task_completion">Task completion</option>
                    <option value="pull_request">Pull request</option>
                    <option value="documentation">Documentation</option>
                    <option value="testing">Testing</option>
                    <option value="code_review">Code review</option>
                    <option value="design">Design</option>
                    <option value="research">Research</option>
                  </select>
                  <textarea
                    required
                    value={contribDesc}
                    onChange={(e) => setContribDesc(e.target.value)}
                    placeholder="What did you build, review, or document?"
                    aria-label="Contribution description"
                    rows={2}
                    className="w-full px-3 py-2 text-sm bg-canvas border border-line rounded-md text-ink"
                  />
                  <input
                    value={contribEvidence}
                    onChange={(e) => setContribEvidence(e.target.value)}
                    placeholder="Optional https:// evidence link"
                    aria-label="Evidence URL"
                    className="w-full h-9 px-3 text-xs bg-canvas border border-line rounded-md text-ink"
                  />
                  <Button type="submit" size="sm">
                    Submit as self-reported
                  </Button>
                </form>
              ) : null}

              <div className="border-t border-line">
                {project.contributions.length === 0 ? (
                  <p className="py-4 text-sm text-ink-muted">No contribution records yet.</p>
                ) : (
                  project.contributions.map((record) => {
                    const canApprove =
                      user &&
                      record.verificationStatus === 'self_reported' &&
                      canApproveContribution(project.viewerMembership, user.id, record.userId, user.platformRole);
                    return (
                      <div key={record.id} className="py-4 border-b border-line space-y-1.5">
                        <div className="flex items-center justify-between gap-2 text-xs">
                          <Link to={`/u/${record.username}`} className="font-semibold text-ink hover:text-accent">
                            {record.displayName}
                          </Link>
                          <span
                            className={`inline-flex items-center gap-1 font-mono ${
                              record.verificationStatus === 'maintainer_approved'
                                ? 'text-ok'
                                : record.verificationStatus === 'automatically_verified'
                                  ? 'text-accent'
                                  : 'text-ink-muted'
                            }`}
                          >
                            <VerificationIcon status={record.verificationStatus} />
                            {formatVerificationLabel(record.verificationStatus)}
                          </span>
                        </div>
                        <p className="text-sm text-ink-secondary">{record.description}</p>
                        {record.evidenceUrl && isSafeHttpUrl(record.evidenceUrl) ? (
                          <a
                            href={record.evidenceUrl}
                            target="_blank"
                            rel="noreferrer"
                            className="inline-flex items-center gap-1 text-xs text-accent hover:underline"
                          >
                            View evidence
                            <ExternalLink className="w-3 h-3" aria-hidden="true" />
                          </a>
                        ) : null}
                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-ink-muted font-mono">
                          <span>
                            {record.contributionType.replace('_', ' ')}
                            {record.reviewedByName ? ` · Reviewed by ${record.reviewedByName}` : ''}
                            {record.isDemo ? ' · Sample' : ''}
                          </span>
                          {canApprove ? (
                            <button
                              type="button"
                              onClick={() => handleApproveContribution(record.id)}
                              className="inline-flex items-center gap-1 text-accent hover:text-accent-hover cursor-pointer"
                            >
                              <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                              Approve
                            </button>
                          ) : null}
                        </div>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          </div>
        ) : null}

        {activeTab === 'roadmap' ? (
          <div className="max-w-3xl">
            <h2 className="text-lg font-semibold text-ink">Milestones</h2>
            {project.milestones.length === 0 ? (
              <div className="mt-4">
                <EmptyState title="No milestones defined" description="Add initial goals and milestones as the team aligns on scope." />
              </div>
            ) : (
              <div className="mt-4 border-t border-line">
                {project.milestones.map((ms) => (
                  <div key={ms.id} className="py-5 border-b border-line flex flex-col sm:flex-row sm:items-start justify-between gap-3">
                    <div>
                      <h3 className="text-base font-semibold text-ink">{ms.title}</h3>
                      <p className="mt-1 text-sm text-ink-secondary">{ms.description}</p>
                    </div>
                    <div className="text-xs font-mono text-ink-muted shrink-0 sm:text-right">
                      <div className={ms.status === 'completed' ? 'text-ok' : 'text-ink-secondary'}>
                        {ms.status.replace('_', ' ')}
                      </div>
                      <div className="mt-0.5">{formatShortDate(ms.dueDate)}</div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        ) : null}

        {activeTab === 'activity' ? (
          <div className="max-w-3xl">
            {project.activity.length === 0 ? (
              <EmptyState title="No activity yet" description="Task updates, new discussions, and contributor actions will appear here." />
            ) : (
              <div className="border-t border-line">
                {project.activity.map((item) => (
                  <div key={item.id} className="py-4 border-b border-line flex items-baseline justify-between gap-4 text-sm">
                    <p className="text-ink-secondary">
                      <Link to={`/u/${item.actorUsername}`} className="font-medium text-ink hover:text-accent">
                        {item.actorName}
                      </Link>{' '}
                      {item.summary}
                    </p>
                    <span className="font-mono text-xs text-ink-muted shrink-0">
                      {formatRelativeDate(item.createdAt)}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        ) : null}
      </div>
    </div>
  );
}

import { type FormEvent, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Check, Circle, ExternalLink, Flag } from 'lucide-react';
import type { ProjectDetail, ProjectMember } from '../../types/domain';
import {
  formatDifficultyLabel,
  formatMaturityLabel,
  formatRelativeDate,
  formatShortDate,
} from '../../lib/format';
import { formatRoleLabel } from '../../lib/permissions';
import { evaluateProjectReadiness } from '../../lib/readiness';
import { isSafeHttpUrl } from '../../lib/validation';
import { Button } from '../ui/Button';
import { ProjectArtwork } from '../ui/ProjectArtwork';
import {
  MemberAvatar,
  formatActivityActionLabel,
  formatMilestoneStatusLabel,
  formatPriorityLabel,
  formatTaskStatusLabel,
  type TaskQuickFilter,
  type WorkspaceTabId,
} from './workspaceTypes';

interface WorkspaceOverviewTabProps {
  project: ProjectDetail;
  activeMembers: ProjectMember[];
  isSignedIn: boolean;
  isOwner: boolean;
  canEdit: boolean;
  busyAction: string | null;
  onSelectTab: (tab: WorkspaceTabId, opts?: { taskFilter?: TaskQuickFilter }) => void;
  onReportProject: (e: FormEvent, reason: string, onDone: () => void) => void;
  onOpenJoin: () => void;
}

const MATURITY_LEVELS: Array<{
  id: 'idea' | 'active' | 'established';
  title: string;
  description: string;
}> = [
  {
    id: 'idea',
    title: 'Level 1 — Idea',
    description: 'Concept, goals, open questions, and founding roles. No repository required.',
  },
  {
    id: 'active',
    title: 'Level 2 — Active',
    description: 'Shared tasks, active contributors, discussions, and evolving milestones.',
  },
  {
    id: 'established',
    title: 'Level 3 — Established',
    description: 'Multiple maintainers, contribution guidelines, code of conduct, and milestone history.',
  },
];

export function WorkspaceOverviewTab({
  project,
  activeMembers,
  isSignedIn,
  isOwner,
  canEdit,
  busyAction,
  onSelectTab,
  onReportProject,
  onOpenJoin,
}: WorkspaceOverviewTabProps) {
  const [reportOpen, setReportOpen] = useState(false);
  const [reportReason, setReportReason] = useState('');

  const availableTasks = project.tasks.filter((t) => t.status === 'open' && !t.assignedUserId);
  const priorityTasks = project.tasks
    .filter((t) => t.status !== 'completed')
    .sort((a, b) => {
      const rank = { high: 0, medium: 1, low: 2 };
      return rank[a.priority] - rank[b.priority];
    })
    .slice(0, 4);

  const upcomingMilestones = project.milestones
    .filter((m) => m.status !== 'completed')
    .slice(0, 3);
  const recentActivity = project.activity.slice(0, 4);
  const hasValidRepo = Boolean(project.repositoryUrl && isSafeHttpUrl(project.repositoryUrl));
  const isEarlyStage = project.maturityLevel === 'idea' || (!hasValidRepo && activeMembers.length <= 1);
  const readiness = evaluateProjectReadiness({
    name: project.name,
    shortDescription: project.shortDescription,
    fullDescription: project.fullDescription,
    technologies: project.technologies,
    requiredRoles: project.requiredRoles,
    goals: project.goals,
    gettingStarted: project.gettingStarted,
    contributionGuidelines: project.contributionGuidelines,
    codeOfConduct: project.codeOfConduct,
    hasRepository: hasValidRepo,
    hasInitialTask: project.tasks.length > 0,
    hasInitialMilestone: project.milestones.length > 0,
    maturityLevel: project.maturityLevel,
  });
  const missingReadiness = readiness.items.filter((item) => !item.passed && !item.optional);

  return (
    <div className="grid grid-cols-1 lg:grid-cols-12 gap-10 lg:gap-12">
      {/* Main narrative & previews */}
      <div className="lg:col-span-8 space-y-10 min-w-0">
        {project.bannerUrl ? (
          <div className="border border-line rounded-lg overflow-hidden bg-canvas-subtle">
            <ProjectArtwork
              bannerUrl={project.bannerUrl}
              name={project.name}
              category={project.category}
              className="aspect-[16/9]"
            />
          </div>
        ) : null}

        {/* Early-stage welcoming guidance when no repo or founding team yet */}
        {isEarlyStage ? (
          <section className="border border-line bg-canvas-subtle rounded-lg p-5 md:p-6">
            <h2 className="text-sm font-semibold text-ink">Early-stage project workspace</h2>
            <p className="mt-1.5 text-sm text-ink-secondary leading-relaxed max-w-2xl">
              {project.maturityLevel === 'idea'
                ? 'This project is forming its concept and founding team. You do not need an existing codebase to contribute—join the technical discussions, help shape the roadmap, or pick up an open planning task.'
                : 'No GitHub repository is linked yet. Specifications, discussions, tasks, and milestones live right here until the team connects a source repository.'}
            </p>
            <div className="mt-4 flex flex-wrap items-center gap-2.5">
              {project.acceptingContributors && !project.archivedAt && !project.viewerMembership ? (
                <Button size="sm" onClick={onOpenJoin}>
                  Request to join
                </Button>
              ) : null}
              <Button variant="secondary" size="sm" onClick={() => onSelectTab('discussions')}>
                Open discussions
              </Button>
              <Button
                variant="ghost"
                size="sm"
                onClick={() => onSelectTab('tasks', { taskFilter: 'available' })}
              >
                Browse open tasks
                <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
              </Button>
            </div>
          </section>
        ) : null}

        {/* Introduction */}
        <section>
          <h2 className="text-lg font-semibold tracking-tight text-ink">Overview</h2>
          <p className="mt-3 text-[15px] leading-relaxed text-ink-secondary whitespace-pre-line max-w-[70ch]">
            {project.fullDescription}
          </p>
        </section>

        {/* Goals & objectives */}
        {project.goals.length > 0 ? (
          <section className="border-t border-line pt-8">
            <h2 className="text-lg font-semibold tracking-tight text-ink">Goals &amp; objectives</h2>
            <ol className="mt-4 divide-y divide-line">
              {project.goals.map((goal, idx) => (
                <li key={goal} className="py-3 flex items-baseline gap-4 text-sm text-ink-secondary">
                  <span className="font-mono text-xs text-ink-muted tabular-nums w-5 shrink-0">
                    {String(idx + 1).padStart(2, '0')}
                  </span>
                  <span className="leading-relaxed">{goal}</span>
                </li>
              ))}
            </ol>
          </section>
        ) : null}

        {/* Current priorities & open tasks */}
        <section className="border-t border-line pt-8">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <div>
              <h2 className="text-lg font-semibold tracking-tight text-ink">Current priorities</h2>
              <p className="mt-1 text-xs text-ink-muted tabular-nums">
                {availableTasks.length} available to pick up &middot; {project.openTaskCount} open total
              </p>
            </div>
            <button
              type="button"
              onClick={() => onSelectTab('tasks', { taskFilter: 'all' })}
              className="inline-flex items-center gap-1 text-xs font-medium text-accent hover:text-accent-hover transition-colors cursor-pointer whitespace-nowrap"
            >
              View all tasks
              <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          </div>

          {priorityTasks.length === 0 ? (
            <p className="mt-4 text-sm text-ink-muted">
              No active tasks right now. Check back after the next planning milestone or start a discussion to suggest work.
            </p>
          ) : (
            <div className="mt-4 border-t border-line divide-y divide-line">
              {priorityTasks.map((task) => {
                const isAvailable = task.status === 'open' && !task.assignedUserId;
                return (
                  <div
                    key={task.id}
                    className="py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <button
                        type="button"
                        onClick={() => onSelectTab('tasks', { taskFilter: isAvailable ? 'available' : 'all' })}
                        className="text-left text-sm font-medium text-ink hover:text-accent transition-colors cursor-pointer"
                      >
                        {task.title}
                      </button>
                      <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-ink-muted font-mono">
                        <span className={task.priority === 'high' ? 'text-warn' : ''}>
                          {formatPriorityLabel(task.priority)}
                        </span>
                        <span aria-hidden="true">&middot;</span>
                        <span>{formatDifficultyLabel(task.difficulty)}</span>
                        {task.labels.length > 0 ? (
                          <>
                            <span aria-hidden="true">&middot;</span>
                            <span>{task.labels.join(' / ')}</span>
                          </>
                        ) : null}
                      </div>
                    </div>
                    <div className="text-xs font-mono text-ink-secondary shrink-0">
                      {isAvailable ? 'Available' : formatTaskStatusLabel(task.status)}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Getting started */}
        {project.gettingStarted ? (
          <section className="border-t border-line pt-8">
            <h2 className="text-lg font-semibold tracking-tight text-ink">Getting started</h2>
            <p className="mt-3 text-sm leading-relaxed text-ink-secondary whitespace-pre-line max-w-[70ch]">
              {project.gettingStarted}
            </p>
          </section>
        ) : null}

        {/* Upcoming milestones preview */}
        {upcomingMilestones.length > 0 ? (
          <section className="border-t border-line pt-8">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="text-lg font-semibold tracking-tight text-ink">Upcoming milestones</h2>
              <button
                type="button"
                onClick={() => onSelectTab('roadmap')}
                className="inline-flex items-center gap-1 text-xs font-medium text-accent hover:text-accent-hover transition-colors cursor-pointer whitespace-nowrap"
              >
                Open roadmap
                <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            </div>
            <div className="mt-4 border-t border-line divide-y divide-line">
              {upcomingMilestones.map((ms) => {
                const linked = project.tasks.filter((t) => t.milestoneId === ms.id);
                const done = linked.filter((t) => t.status === 'completed').length;
                return (
                  <div
                    key={ms.id}
                    className="py-3.5 flex flex-col sm:flex-row sm:items-start justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-ink">{ms.title}</p>
                      {ms.description ? (
                        <p className="mt-0.5 text-xs text-ink-secondary line-clamp-2 max-w-xl">
                          {ms.description}
                        </p>
                      ) : null}
                    </div>
                    <div className="text-xs font-mono text-ink-muted sm:text-right shrink-0 tabular-nums">
                      <div className="text-ink-secondary">{formatMilestoneStatusLabel(ms.status)}</div>
                      <div>{ms.dueDate ? formatShortDate(ms.dueDate) : 'No target date'}</div>
                      {linked.length > 0 ? <div>{done}/{linked.length} tasks done</div> : null}
                    </div>
                  </div>
                );
              })}
            </div>
          </section>
        ) : null}

        {/* Recent activity preview */}
        {recentActivity.length > 0 ? (
          <section className="border-t border-line pt-8">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="text-lg font-semibold tracking-tight text-ink">Recent activity</h2>
              <button
                type="button"
                onClick={() => onSelectTab('activity')}
                className="inline-flex items-center gap-1 text-xs font-medium text-accent hover:text-accent-hover transition-colors cursor-pointer whitespace-nowrap"
              >
                Full timeline
                <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
              </button>
            </div>
            <div className="mt-4 border-t border-line divide-y divide-line">
              {recentActivity.map((item) => (
                <div
                  key={item.id}
                  className="py-3 flex flex-col sm:flex-row sm:items-baseline justify-between gap-2 text-sm"
                >
                  <p className="text-ink-secondary min-w-0">
                    <Link
                      to={`/u/${item.actorUsername}`}
                      className="font-medium text-ink hover:text-accent transition-colors"
                    >
                      {item.actorName}
                    </Link>{' '}
                    {item.summary}
                  </p>
                  <span className="font-mono text-xs text-ink-muted shrink-0">
                    {formatActivityActionLabel(item.action)} &middot; {formatRelativeDate(item.createdAt)}
                  </span>
                </div>
              ))}
            </div>
          </section>
        ) : null}

        {/* Repository integration note */}
        <section className="border border-line bg-surface rounded-lg p-5 space-y-1.5">
          <h3 className="text-sm font-semibold text-ink">Repository connection</h3>
          {hasValidRepo ? (
            <p className="text-sm text-ink-secondary leading-relaxed">
              Source code is linked at{' '}
              <a
                href={project.repositoryUrl!}
                target="_blank"
                rel="noreferrer"
                className="inline-flex items-center gap-1 text-accent hover:underline break-all"
              >
                {project.repositoryUrl}
                <ExternalLink className="w-3 h-3 shrink-0" aria-hidden="true" />
              </a>
              . Automated commit and pull-request verification activates once GitHub OAuth credentials are configured on the backend.
            </p>
          ) : (
            <p className="text-sm text-ink-secondary leading-relaxed">
              No repository URL is attached yet. Teams can collaborate on goals, tasks, discussions, and milestones here
              {canEdit ? (
                <>
                  {' '}and connect a repository later in{' '}
                  <button
                    type="button"
                    onClick={() => onSelectTab('settings')}
                    className="text-accent hover:underline cursor-pointer"
                  >
                    Project settings
                  </button>
                  .
                </>
              ) : (
                ' until maintainers attach one.'
              )}
            </p>
          )}
        </section>
      </div>

      {/* Right contextual rail */}
      <aside className="lg:col-span-4 space-y-8 min-w-0">
        {/* Team preview */}
        <section className="border-t border-line pt-4">
          <div className="flex items-center justify-between gap-2">
            <h3 className="text-xs font-semibold text-ink">Team ({activeMembers.length})</h3>
            <button
              type="button"
              onClick={() => onSelectTab('team')}
              className="text-xs text-accent hover:underline cursor-pointer"
            >
              View team
            </button>
          </div>
          <div className="mt-3 space-y-2.5">
            {activeMembers.slice(0, 5).map((member) => (
              <div key={member.id} className="flex items-center justify-between gap-3">
                <Link
                  to={`/u/${member.username}`}
                  className="flex items-center gap-2.5 min-w-0 group"
                >
                  <MemberAvatar name={member.displayName} size="sm" />
                  <span className="min-w-0">
                    <span className="block text-sm font-medium text-ink group-hover:text-accent transition-colors truncate">
                      {member.displayName}
                    </span>
                    <span className="block text-xs text-ink-muted truncate">
                      {formatRoleLabel(member.role)}
                    </span>
                  </span>
                </Link>
              </div>
            ))}
          </div>
          {activeMembers.length > 5 ? (
            <button
              type="button"
              onClick={() => onSelectTab('team')}
              className="mt-3 text-xs text-ink-muted hover:text-ink cursor-pointer"
            >
              +{activeMembers.length - 5} more members
            </button>
          ) : null}
        </section>

        {/* Required skills & roles */}
        <section className="border-t border-line pt-4">
          <h3 className="text-xs font-semibold text-ink">Roles &amp; skills needed</h3>
          <p className="mt-2 text-sm text-ink-secondary leading-relaxed">
            {project.requiredRoles.length > 0
              ? project.requiredRoles.join(', ')
              : 'Open to general contributors'}
          </p>
          {project.technologies.length > 0 ? (
            <p className="mt-2.5 font-mono text-xs text-ink-muted leading-relaxed">
              {project.technologies.join(' / ')}
            </p>
          ) : null}
          <p className="mt-2.5 text-xs text-ink-muted tabular-nums">
            Seeking {project.collaboratorsSought} collaborators &middot;{' '}
            {project.beginnersWelcome ? 'Beginners welcome' : 'Prior experience recommended'}
          </p>
        </section>

        {/* Maturity indicator */}
        <section className="border-t border-line pt-4 space-y-2.5">
          <h3 className="text-xs font-semibold text-ink">Maturity &amp; difficulty</h3>
          <p className="text-sm text-ink-secondary">
            {formatMaturityLabel(project.maturityLevel)} &middot; {formatDifficultyLabel(project.difficulty)}
          </p>
          <p className="text-xs text-ink-muted leading-relaxed">
            Maturity reflects engineering practices and governance, not popularity.
          </p>
          <ol className="space-y-2 pt-1 text-xs">
            {MATURITY_LEVELS.map((lvl) => {
              const isCurrent = project.maturityLevel === lvl.id;
              return (
                <li
                  key={lvl.id}
                  className={isCurrent ? 'text-ink' : 'text-ink-muted'}
                >
                  <span className={isCurrent ? 'font-semibold' : 'font-medium'}>
                    {lvl.title}
                    {isCurrent ? ' (current)' : ''}
                  </span>
                  <span className="block text-ink-muted mt-0.5 leading-snug">
                    {lvl.description}
                  </span>
                </li>
              );
            })}
          </ol>
        </section>

        {/* Readiness checklist for maintainers */}
        {canEdit ? (
          <section className="border-t border-line pt-4 space-y-2.5">
            <div className="flex items-baseline justify-between gap-2">
              <h3 className="text-xs font-semibold text-ink">Collaborator readiness</h3>
              <span className="font-mono text-[11px] text-ink-muted tabular-nums">
                {readiness.recommendedPassed}/{readiness.recommendedTotal}
              </span>
            </div>
            {missingReadiness.length === 0 ? (
              <p className="text-xs text-ink-secondary flex items-center gap-1.5">
                <Check className="w-3.5 h-3.5 text-ok shrink-0" aria-hidden="true" />
                Core collaborator details are in place.
              </p>
            ) : (
              <ul className="space-y-2 text-xs">
                {missingReadiness.slice(0, 4).map((item) => (
                  <li key={item.id} className="flex items-start justify-between gap-2 text-ink-secondary">
                    <span className="inline-flex items-start gap-1.5">
                      <Circle className="w-3 h-3 mt-0.5 text-ink-muted shrink-0" aria-hidden="true" />
                      <span>{item.label}</span>
                    </span>
                    {item.targetTab ? (
                      <button
                        type="button"
                        onClick={() => onSelectTab(item.targetTab ?? 'settings')}
                        className="text-accent hover:underline shrink-0 cursor-pointer"
                      >
                        Add
                      </button>
                    ) : null}
                  </li>
                ))}
              </ul>
            )}
          </section>
        ) : null}

        {/* Guidelines & Code of Conduct */}
        {project.contributionGuidelines ? (
          <section className="border-t border-line pt-4">
            <h3 className="text-xs font-semibold text-ink">Contribution guidelines</h3>
            <p className="mt-2 text-xs leading-relaxed text-ink-secondary whitespace-pre-line">
              {project.contributionGuidelines}
            </p>
          </section>
        ) : null}

        {project.codeOfConduct ? (
          <section className="border-t border-line pt-4">
            <h3 className="text-xs font-semibold text-ink">Code of conduct</h3>
            <p className="mt-2 text-xs leading-relaxed text-ink-secondary whitespace-pre-line">
              {project.codeOfConduct}
            </p>
          </section>
        ) : null}

        {/* Governance details */}
        <section className="border-t border-line pt-4">
          <h3 className="text-xs font-semibold text-ink">Project details</h3>
          <dl className="mt-2.5 space-y-2 text-xs">
            <div className="flex justify-between gap-3">
              <dt className="text-ink-muted">Visibility</dt>
              <dd className="font-mono text-ink-secondary">{project.visibility}</dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-ink-muted">License</dt>
              <dd className="font-mono text-ink-secondary">{project.license}</dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-ink-muted">Collaboration</dt>
              <dd className="font-mono text-ink-secondary">
                {project.acceptingContributors ? 'Accepting' : 'Paused'}
              </dd>
            </div>
            <div className="flex justify-between gap-3">
              <dt className="text-ink-muted">Created</dt>
              <dd className="font-mono text-ink-secondary tabular-nums">
                {formatShortDate(project.createdAt)}
              </dd>
            </div>
          </dl>

          {isSignedIn && !isOwner ? (
            <div className="mt-4 pt-3 border-t border-line">
              {!reportOpen ? (
                <button
                  type="button"
                  onClick={() => setReportOpen(true)}
                  className="inline-flex items-center gap-1.5 text-xs text-ink-muted hover:text-ink transition-colors cursor-pointer"
                >
                  <Flag className="w-3 h-3" aria-hidden="true" />
                  Report project
                </button>
              ) : (
                <form
                  onSubmit={(e) =>
                    onReportProject(e, reportReason, () => {
                      setReportOpen(false);
                      setReportReason('');
                    })
                  }
                  className="space-y-2"
                >
                  <textarea
                    required
                    minLength={8}
                    rows={2}
                    value={reportReason}
                    onChange={(e) => setReportReason(e.target.value)}
                    placeholder="Describe the issue (min. 8 characters)"
                    aria-label="Project report reason"
                    className="w-full px-2.5 py-1.5 text-xs bg-surface border border-line rounded-md text-ink"
                  />
                  <div className="flex gap-2">
                    <Button type="submit" size="sm" disabled={busyAction === 'report-project'}>
                      {busyAction === 'report-project' ? 'Sending...' : 'Submit'}
                    </Button>
                    <Button variant="ghost" size="sm" onClick={() => setReportOpen(false)}>
                      Cancel
                    </Button>
                  </div>
                </form>
              )}
            </div>
          ) : null}
        </section>
      </aside>
    </div>
  );
}

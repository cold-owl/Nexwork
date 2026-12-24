import { type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import {
  ArrowRight,
  Bookmark,
  ExternalLink,
  GitBranch,
  RotateCcw,
  Settings2,
  Share2,
  UserPlus,
} from 'lucide-react';
import type { ProjectDetail } from '../../types/domain';
import {
  formatMaturityLabel,
  formatProjectTypeLabel,
  formatRelativeDate,
  formatShortDate,
} from '../../lib/format';
import { formatRoleLabel } from '../../lib/permissions';
import { isSafeHttpUrl } from '../../lib/validation';
import { Button } from '../ui/Button';
import { ProjectIdentityMark } from './workspaceTypes';

interface WorkspaceHeaderProps {
  project: ProjectDetail;
  isSignedIn: boolean;
  canEdit: boolean;
  canArchive: boolean;
  isActiveMember: boolean;
  isPendingMember: boolean;
  busyAction: string | null;
  joinOpen: boolean;
  joinMessage: string;
  joinSkills: string;
  confirmWithdraw: boolean;
  onToggleJoinOpen: () => void;
  onJoinMessageChange: (value: string) => void;
  onJoinSkillsChange: (value: string) => void;
  onJoinSubmit: (e: FormEvent) => void;
  onSetConfirmWithdraw: (value: boolean) => void;
  onWithdrawJoin: () => void;
  onBookmark: () => void;
  onShare: () => void;
  onContributeClick: () => void;
  onManageClick: () => void;
  onRestoreArchive: () => void;
  onRequireSignIn: () => void;
}

export function WorkspaceHeader({
  project,
  isSignedIn,
  canEdit,
  canArchive,
  isActiveMember,
  isPendingMember,
  busyAction,
  joinOpen,
  joinMessage,
  joinSkills,
  confirmWithdraw,
  onToggleJoinOpen,
  onJoinMessageChange,
  onJoinSkillsChange,
  onJoinSubmit,
  onSetConfirmWithdraw,
  onWithdrawJoin,
  onBookmark,
  onShare,
  onContributeClick,
  onManageClick,
  onRestoreArchive,
  onRequireSignIn,
}: WorkspaceHeaderProps) {
  const hasValidRepo = Boolean(project.repositoryUrl && isSafeHttpUrl(project.repositoryUrl));
  const collaborationLabel = project.archivedAt
    ? 'Archived'
    : project.acceptingContributors
      ? 'Open to contributors'
      : 'Team paused';

  return (
    <>
      <nav aria-label="Breadcrumb" className="text-xs text-ink-muted mb-5 flex items-center gap-2 min-w-0">
        <Link to="/discover" className="hover:text-ink transition-colors whitespace-nowrap shrink-0">
          Explore
        </Link>
        <span aria-hidden="true">/</span>
        <span className="text-ink-secondary truncate">{project.name}</span>
      </nav>

      {project.archivedAt ? (
        <div
          role="status"
          className="mb-6 border border-line-strong bg-surface rounded-lg px-4 py-3 text-sm text-ink-secondary flex flex-col sm:flex-row sm:items-center justify-between gap-3"
        >
          <span>This project is archived and hidden from public discovery.</span>
          {canArchive ? (
            <Button
              size="sm"
              variant="secondary"
              onClick={onRestoreArchive}
              disabled={busyAction === 'archive'}
            >
              <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
              {busyAction === 'archive' ? 'Restoring...' : 'Restore project'}
            </Button>
          ) : null}
        </div>
      ) : project.isDraft ? (
        <div
          role="status"
          className="mb-6 border border-line-strong bg-surface rounded-lg px-4 py-3 text-sm text-ink-secondary flex flex-col sm:flex-row sm:items-center justify-between gap-3"
        >
          <span>This project is a private draft visible only to its maintainers.</span>
          {canEdit ? (
            <Button size="sm" variant="secondary" onClick={onManageClick}>
              Publish in Settings
            </Button>
          ) : null}
        </div>
      ) : null}

      <header className="flex flex-col xl:flex-row xl:items-start justify-between gap-6 pb-8 border-b border-line">
        <div className="flex items-start gap-4 max-w-3xl min-w-0">
          <ProjectIdentityMark name={project.name} category={project.category} />

          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-ink-muted mb-2">
              <span className="text-ink-secondary font-medium">
                {formatMaturityLabel(project.maturityLevel)} stage
              </span>
              <span aria-hidden="true">&middot;</span>
              <span>{project.category}</span>
              <span aria-hidden="true">&middot;</span>
              <span>{formatProjectTypeLabel(project.projectType)}</span>
              <span aria-hidden="true">&middot;</span>
              <span>{project.visibility === 'public' ? 'Public' : 'Unlisted'}</span>
              <span aria-hidden="true">&middot;</span>
              <span>{collaborationLabel}</span>
              {project.isDemo ? (
                <>
                  <span aria-hidden="true">&middot;</span>
                  <span>Sample data</span>
                </>
              ) : null}
            </div>

            <h1 className="text-3xl md:text-[34px] font-semibold tracking-tight text-ink leading-tight [text-wrap:balance]">
              {project.name}
            </h1>
            <p className="mt-2.5 text-[15px] md:text-base text-ink-secondary leading-relaxed max-w-2xl">
              {project.shortDescription}
            </p>

            <div className="mt-4 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-ink-muted">
              <span>
                Maintained by{' '}
                <Link
                  to={`/u/${project.ownerUsername}`}
                  className="text-ink hover:text-accent font-medium transition-colors"
                >
                  {project.ownerName}
                </Link>
              </span>
              <span className="font-mono tabular-nums">
                {project.contributorCount}/{project.collaboratorsSought} team
              </span>
              <span className="font-mono tabular-nums">
                {project.openTaskCount} open {project.openTaskCount === 1 ? 'task' : 'tasks'}
              </span>
              <span className="font-mono">
                Created {formatShortDate(project.createdAt)}
              </span>
              <span className="font-mono">
                Updated {formatRelativeDate(project.lastActivityAt)}
              </span>
            </div>

            {project.technologies.length > 0 ? (
              <p className="mt-3 font-mono text-xs text-ink-muted">
                {project.technologies.join(' / ')}
              </p>
            ) : null}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5 shrink-0 xl:pt-1">
          {isActiveMember ? (
            <Button variant="primary" size="sm" onClick={onContributeClick}>
              <ArrowRight className="w-3.5 h-3.5" aria-hidden="true" />
              Contribute
            </Button>
          ) : isPendingMember ? (
            confirmWithdraw ? (
              <div className="flex items-center gap-1.5">
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={busyAction === 'withdraw'}
                  onClick={onWithdrawJoin}
                >
                  {busyAction === 'withdraw' ? 'Withdrawing...' : 'Confirm withdraw'}
                </Button>
                <Button variant="ghost" size="sm" onClick={() => onSetConfirmWithdraw(false)}>
                  Keep
                </Button>
              </div>
            ) : (
              <Button variant="secondary" size="sm" onClick={() => onSetConfirmWithdraw(true)}>
                Withdraw request
              </Button>
            )
          ) : (
            <Button
              variant="primary"
              size="sm"
              onClick={() => {
                if (!isSignedIn) {
                  onRequireSignIn();
                  return;
                }
                onToggleJoinOpen();
              }}
              disabled={!project.acceptingContributors || Boolean(project.archivedAt)}
            >
              <UserPlus className="w-3.5 h-3.5" aria-hidden="true" />
              {project.acceptingContributors ? 'Request to join' : 'Team paused'}
            </Button>
          )}

          {hasValidRepo || project.githubRepo ? (
            <a
              href={project.githubRepo?.htmlUrl ?? project.repositoryUrl!}
              target="_blank"
              rel="noreferrer"
              title={
                project.githubRepo
                  ? `${project.githubRepo.fullName} (${project.githubRepo.visibility} · ${project.githubRepo.defaultBranch})`
                  : 'Open repository'
              }
              className="inline-flex items-center gap-1.5 h-9 px-3 text-xs font-medium border border-line bg-surface rounded-md text-ink-secondary hover:text-ink hover:bg-surface-hover transition-colors whitespace-nowrap shrink-0"
            >
              <GitBranch className="w-3.5 h-3.5" aria-hidden="true" />
              <span>{project.githubRepo ? project.githubRepo.fullName : 'Repo'}</span>
              {project.githubRepo?.primaryLanguage ? (
                <span className="hidden sm:inline font-mono text-[11px] text-ink-muted">
                  · {project.githubRepo.primaryLanguage}
                </span>
              ) : null}
              <ExternalLink className="w-3 h-3 text-ink-muted" aria-hidden="true" />
            </a>
          ) : null}

          <button
            type="button"
            onClick={onBookmark}
            disabled={busyAction === 'bookmark'}
            aria-pressed={Boolean(project.isBookmarked)}
            aria-label={project.isBookmarked ? 'Remove saved project' : 'Save project'}
            title={project.isBookmarked ? 'Saved' : 'Save project'}
            className="w-9 h-9 rounded-md border border-line bg-surface flex items-center justify-center text-ink-secondary hover:text-ink hover:bg-surface-hover transition-colors cursor-pointer disabled:opacity-50 shrink-0"
          >
            <Bookmark
              className="w-4 h-4"
              fill={project.isBookmarked ? 'currentColor' : 'none'}
              aria-hidden="true"
            />
          </button>

          <button
            type="button"
            onClick={onShare}
            aria-label="Copy project link"
            title="Copy project link"
            className="w-9 h-9 rounded-md border border-line bg-surface flex items-center justify-center text-ink-secondary hover:text-ink hover:bg-surface-hover transition-colors cursor-pointer shrink-0"
          >
            <Share2 className="w-4 h-4" aria-hidden="true" />
          </button>

          {canEdit ? (
            <Button variant="secondary" size="sm" onClick={onManageClick}>
              <Settings2 className="w-3.5 h-3.5" aria-hidden="true" />
              Manage
            </Button>
          ) : null}
        </div>
      </header>

      {isActiveMember && project.viewerMembership ? (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 text-xs text-ink-muted">
          <span>
            You are an active{' '}
            <span className="text-ink font-medium">
              {formatRoleLabel(project.viewerMembership.role).toLowerCase()}
            </span>{' '}
            on this project.
          </span>
        </div>
      ) : null}

      {joinOpen && !isActiveMember && !isPendingMember ? (
        <form
          onSubmit={onJoinSubmit}
          className="mt-5 border border-line bg-surface rounded-lg p-5 space-y-3.5 max-w-2xl"
        >
          <div>
            <h2 className="text-sm font-semibold text-ink">Request to join {project.name}</h2>
            <p className="mt-1 text-xs text-ink-secondary leading-relaxed">
              Share what draws you to this project and how you would like to help. Maintainers review requests in the Team tab and Dashboard.
            </p>
          </div>
          <textarea
            value={joinMessage}
            onChange={(e) => onJoinMessageChange(e.target.value)}
            rows={2}
            maxLength={500}
            placeholder="What interests you about this project or what task would you like to help with? (optional)"
            aria-label="Join request message"
            className="w-full px-3 py-2 text-sm bg-canvas border border-line rounded-md text-ink placeholder:text-ink-muted"
          />
          <input
            value={joinSkills}
            onChange={(e) => onJoinSkillsChange(e.target.value)}
            maxLength={200}
            placeholder="Relevant skills (e.g., TypeScript, testing, documentation)"
            aria-label="Relevant skills"
            className="w-full h-10 px-3 text-xs bg-canvas border border-line rounded-md text-ink placeholder:text-ink-muted"
          />
          <div className="flex items-center gap-2">
            <Button type="submit" size="sm" disabled={busyAction === 'join'}>
              {busyAction === 'join' ? 'Sending...' : 'Send join request'}
            </Button>
            <Button variant="ghost" size="sm" onClick={onToggleJoinOpen}>
              Cancel
            </Button>
          </div>
        </form>
      ) : null}
    </>
  );
}

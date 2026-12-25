import { Link } from 'react-router-dom';
import { Bookmark, Users, CheckSquare } from 'lucide-react';
import type { ProjectSummary } from '../../types/domain';
import { classifyProjectActivity, computeContributorDemand } from '../../lib/filters';
import { formatMaturityLabel, formatRelativeDate } from '../../lib/format';
import { ProjectArtwork } from '../ui/ProjectArtwork';

interface ProjectCardProps {
  project: ProjectSummary;
  layout?: 'grid' | 'list';
  showArtwork?: boolean;
  matchReasons?: string[];
  onToggleBookmark?: (slug: string) => void;
}

function projectStatusSummary(project: ProjectSummary): string {
  const parts: string[] = [];
  const demand = computeContributorDemand(project);
  if (demand.seeking) parts.push(demand.label);
  if (project.beginnersWelcome) parts.push('Beginners welcome');
  if (!project.repositoryUrl && (project.projectType === 'new_idea' || project.maturityLevel === 'idea')) {
    parts.push('No repo yet');
  }
  return parts.join(' · ');
}

export function ProjectCard({
  project,
  layout = 'grid',
  showArtwork = true,
  matchReasons,
  onToggleBookmark,
}: ProjectCardProps) {
  const statusLine = projectStatusSummary(project);
  const activity = classifyProjectActivity(project.lastActivityAt);

  if (layout === 'list') {
    return (
      <article className="group arch-row py-6 grid grid-cols-1 md:grid-cols-12 gap-4 items-center px-3 -mx-3">
        <div className="md:col-span-7 min-w-0">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] font-mono text-ink-muted">
            <span>{project.category}</span>
            <span aria-hidden="true">&middot;</span>
            <span>{formatMaturityLabel(project.maturityLevel)}</span>
            <span aria-hidden="true">&middot;</span>
            <span title={activity.explanation}>{activity.label}</span>
            {project.isDemo ? (
              <>
                <span aria-hidden="true">&middot;</span>
                <span>Sample</span>
              </>
            ) : null}
          </div>
          <Link
            to={`/projects/${project.slug}`}
            className="mt-1.5 block font-display text-lg font-semibold tracking-tight text-ink group-hover:text-accent transition-colors truncate"
          >
            {project.name}
          </Link>
          <p className="mt-1 text-sm text-ink-secondary line-clamp-1 max-w-2xl">
            {project.shortDescription}
          </p>
        </div>

        <div className="md:col-span-2 hidden md:block font-mono text-[11px] text-ink-muted truncate">
          {project.technologies.slice(0, 3).join(' / ')}
        </div>

        <div className="md:col-span-3 flex items-center md:justify-end gap-4 shrink-0 text-xs text-ink-secondary tabular-nums">
          <span className="inline-flex items-center gap-1.5" title="Current team / sought">
            <Users className="w-3.5 h-3.5 text-ink-muted" aria-hidden="true" />
            {project.contributorCount}/{project.collaboratorsSought}
          </span>
          <span className="inline-flex items-center gap-1.5" title="Open tasks">
            <CheckSquare className="w-3.5 h-3.5 text-ink-muted" aria-hidden="true" />
            {project.openTaskCount}
          </span>
          <span className="text-ink-muted w-12 text-right font-mono" title={activity.explanation}>
            {formatRelativeDate(project.lastActivityAt)}
          </span>
          {onToggleBookmark ? (
            <button
              type="button"
              onClick={() => onToggleBookmark(project.slug)}
              aria-label={project.isBookmarked ? `Remove bookmark for ${project.name}` : `Bookmark ${project.name}`}
              aria-pressed={Boolean(project.isBookmarked)}
              className={`p-1.5 rounded-[2px] transition-colors cursor-pointer ${
                project.isBookmarked ? 'text-accent bg-accent-soft' : 'text-ink-muted hover:text-ink hover:bg-surface-hover'
              }`}
            >
              <Bookmark className="w-4 h-4" fill={project.isBookmarked ? 'currentColor' : 'none'} />
            </button>
          ) : null}
        </div>
      </article>
    );
  }

  return (
    <article className="group arch-surface arch-depth-card rounded-[2px] overflow-hidden flex flex-col hover:border-line-strong">
      {showArtwork ? (
        <Link to={`/projects/${project.slug}`} className="block border-b border-line">
          <ProjectArtwork
            bannerUrl={project.bannerUrl}
            name={project.name}
            category={project.category}
            className="aspect-[16/9]"
          />
        </Link>
      ) : null}

      <div className="p-5 flex-1 flex flex-col">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs text-ink-muted truncate">
            <span>{project.category}</span>
            <span aria-hidden="true">&middot;</span>
            <span>{formatMaturityLabel(project.maturityLevel)}</span>
            {project.isDemo ? (
              <>
                <span aria-hidden="true">&middot;</span>
                <span>Sample</span>
              </>
            ) : null}
          </div>
          {onToggleBookmark ? (
            <button
              type="button"
              onClick={() => onToggleBookmark(project.slug)}
              aria-label={project.isBookmarked ? `Remove bookmark for ${project.name}` : `Bookmark ${project.name}`}
              aria-pressed={Boolean(project.isBookmarked)}
              className={`p-1.5 -mr-1.5 rounded-md transition-colors cursor-pointer shrink-0 ${
                project.isBookmarked ? 'text-accent bg-accent-soft' : 'text-ink-muted hover:text-ink hover:bg-surface-hover'
              }`}
            >
              <Bookmark className="w-4 h-4" fill={project.isBookmarked ? 'currentColor' : 'none'} />
            </button>
          ) : null}
        </div>

        <Link
          to={`/projects/${project.slug}`}
          className="mt-2 text-[17px] font-semibold tracking-tight text-ink group-hover:text-accent transition-colors"
        >
          {project.name}
        </Link>

        <p className="mt-1.5 text-sm leading-relaxed text-ink-secondary line-clamp-2 flex-1">
          {project.shortDescription}
        </p>

        {matchReasons && matchReasons.length > 0 ? (
          <p className="mt-3 text-xs text-accent leading-relaxed">
            {matchReasons.join(' · ')}
          </p>
        ) : statusLine ? (
          <p className="mt-3 text-xs text-ink-secondary truncate">
            {statusLine}
          </p>
        ) : null}

        <div className="mt-2.5 flex flex-wrap items-center gap-x-2 gap-y-1 font-mono text-xs text-ink-muted">
          {project.technologies.slice(0, 3).map((tech, idx) => (
            <span key={tech}>
              {idx > 0 ? <span className="mr-2 opacity-40">/</span> : null}
              {tech}
            </span>
          ))}
        </div>

        {project.requiredRoles.length > 0 ? (
          <p className="mt-2 text-xs text-ink-secondary truncate">
            Roles: {project.requiredRoles.slice(0, 2).join(', ')}
            {project.requiredRoles.length > 2 ? ` +${project.requiredRoles.length - 2}` : ''}
          </p>
        ) : null}

        <div className="mt-4 pt-3.5 border-t border-line flex items-center justify-between gap-3 text-xs text-ink-muted tabular-nums">
          <Link to={`/u/${project.ownerUsername}`} className="text-ink-secondary hover:text-ink transition-colors truncate">
            {project.ownerName}
          </Link>
          <div className="flex items-center gap-2.5 shrink-0 font-mono" title={activity.explanation}>
            <span>{project.contributorCount}/{project.collaboratorsSought}</span>
            <span aria-hidden="true">&middot;</span>
            <span>{project.openTaskCount} open</span>
            <span aria-hidden="true">&middot;</span>
            <span>{formatRelativeDate(project.lastActivityAt)}</span>
          </div>
        </div>
      </div>
    </article>
  );
}

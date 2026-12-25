import { Link } from 'react-router-dom';
import { Bookmark, Users, CheckSquare } from 'lucide-react';
import type { ProjectSummary } from '../../types/domain';
import { classifyProjectActivity, computeContributorDemand } from '../../lib/filters';
import { formatMaturityLabel, formatRelativeDate } from '../../lib/format';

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
  matchReasons,
  onToggleBookmark,
}: ProjectCardProps) {
  const statusLine = projectStatusSummary(project);
  const activity = classifyProjectActivity(project.lastActivityAt);
  const hasMatch = Boolean(matchReasons && matchReasons.length > 0);

  return (
    <article
      data-nocturne-row
      className="group arch-row py-6 grid grid-cols-1 md:grid-cols-12 gap-x-5 gap-y-3 items-start px-3 -mx-3"
    >
      <div className="md:col-span-7 min-w-0">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] font-mono text-ink-muted">
          <span className="text-ink-secondary">{project.category}</span>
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
          className="mt-1.5 block font-display text-lg sm:text-[19px] font-semibold tracking-tight text-ink group-hover:text-accent transition-colors leading-snug"
        >
          {project.name}
        </Link>

        <p className="mt-1.5 text-sm leading-relaxed text-ink-secondary line-clamp-2 max-w-2xl">
          {project.shortDescription}
        </p>

        {hasMatch ? (
          <p className="mt-2 text-xs text-accent leading-relaxed font-mono">
            {matchReasons!.join(' · ')}
          </p>
        ) : statusLine ? (
          <p className="mt-2 text-xs text-ink-muted truncate">
            {statusLine}
          </p>
        ) : null}
      </div>

      <div className="md:col-span-2 min-w-0 md:pt-5">
        <div className="font-mono text-[11px] text-ink-muted truncate">
          {project.technologies.slice(0, 3).join(' / ') || '—'}
        </div>
        {project.requiredRoles.length > 0 ? (
          <p className="mt-1 text-[11px] text-ink-secondary truncate">
            {project.requiredRoles.slice(0, 2).join(', ')}
            {project.requiredRoles.length > 2 ? ` +${project.requiredRoles.length - 2}` : ''}
          </p>
        ) : null}
        <Link
          to={`/u/${project.ownerUsername}`}
          className="mt-1 inline-block text-[11px] text-ink-muted hover:text-ink transition-colors truncate max-w-full"
        >
          {project.ownerName}
        </Link>
      </div>

      <div className="md:col-span-3 flex items-center md:justify-end md:pt-5 gap-4 shrink-0 text-xs text-ink-secondary tabular-nums">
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
            className={`p-1.5 transition-colors cursor-pointer ${
              project.isBookmarked ? 'text-accent' : 'text-ink-muted hover:text-ink'
            }`}
          >
            <Bookmark className="w-4 h-4" fill={project.isBookmarked ? 'currentColor' : 'none'} />
          </button>
        ) : null}
      </div>
    </article>
  );
}

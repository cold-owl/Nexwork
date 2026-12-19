import { Link } from 'react-router-dom';
import { Bookmark, Users, CheckSquare } from 'lucide-react';
import type { ProjectSummary } from '../../types/domain';
import { formatMaturityLabel, formatRelativeDate } from '../../lib/format';
import { ProjectArtwork } from '../ui/ProjectArtwork';

interface ProjectCardProps {
  project: ProjectSummary;
  layout?: 'grid' | 'list';
  showArtwork?: boolean;
  onToggleBookmark?: (slug: string) => void;
}

export function ProjectCard({
  project,
  layout = 'grid',
  showArtwork = true,
  onToggleBookmark,
}: ProjectCardProps) {
  if (layout === 'list') {
    return (
      <article className="group border-b border-line py-5 flex flex-col md:flex-row md:items-center justify-between gap-4 hover:bg-canvas-subtle/60 px-3 -mx-3 rounded-md transition-colors">
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2 text-xs text-ink-muted">
            <span>{project.category}</span>
            <span aria-hidden="true">&middot;</span>
            <span>{formatMaturityLabel(project.maturityLevel)}</span>
            {project.isDemo ? (
              <>
                <span aria-hidden="true">&middot;</span>
                <span>Sample data</span>
              </>
            ) : null}
          </div>
          <Link
            to={`/projects/${project.slug}`}
            className="mt-1 block text-base font-semibold text-ink group-hover:text-accent transition-colors truncate"
          >
            {project.name}
          </Link>
          <p className="mt-1 text-sm text-ink-secondary line-clamp-1 max-w-2xl">
            {project.shortDescription}
          </p>
          <div className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 font-mono text-xs text-ink-muted">
            {project.technologies.slice(0, 4).map((tech, idx) => (
              <span key={tech}>
                {idx > 0 ? <span className="mr-2 opacity-50">/</span> : null}
                {tech}
              </span>
            ))}
          </div>
        </div>

        <div className="flex items-center gap-5 shrink-0 text-xs text-ink-secondary tabular-nums">
          <Link to={`/u/${project.ownerUsername}`} className="hover:text-ink transition-colors hidden sm:inline">
            {project.ownerName}
          </Link>
          <span className="inline-flex items-center gap-1.5" title="Contributors">
            <Users className="w-3.5 h-3.5 text-ink-muted" />
            {project.contributorCount}
          </span>
          <span className="inline-flex items-center gap-1.5" title="Open tasks">
            <CheckSquare className="w-3.5 h-3.5 text-ink-muted" />
            {project.openTaskCount}
          </span>
          <span className="text-ink-muted w-14 text-right font-mono">
            {formatRelativeDate(project.lastActivityAt)}
          </span>
          {onToggleBookmark ? (
            <button
              type="button"
              onClick={() => onToggleBookmark(project.slug)}
              aria-label={project.isBookmarked ? `Remove bookmark for ${project.name}` : `Bookmark ${project.name}`}
              aria-pressed={Boolean(project.isBookmarked)}
              className={`p-1.5 rounded-md transition-colors cursor-pointer ${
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
    <article className="group border border-line bg-surface rounded-lg overflow-hidden flex flex-col transition-colors hover:border-line-strong">
      {showArtwork ? (
        <Link to={`/projects/${project.slug}`} className="block">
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

        <div className="mt-4 flex flex-wrap items-center gap-x-2 gap-y-1 font-mono text-xs text-ink-muted">
          {project.technologies.slice(0, 3).map((tech, idx) => (
            <span key={tech}>
              {idx > 0 ? <span className="mr-2 opacity-40">/</span> : null}
              {tech}
            </span>
          ))}
        </div>

        <div className="mt-4 pt-3.5 border-t border-line flex items-center justify-between gap-3 text-xs text-ink-muted tabular-nums">
          <Link to={`/u/${project.ownerUsername}`} className="text-ink-secondary hover:text-ink transition-colors truncate">
            {project.ownerName}
          </Link>
          <div className="flex items-center gap-3 shrink-0 font-mono">
            <span>{project.contributorCount} {project.contributorCount === 1 ? 'contributor' : 'contributors'}</span>
            <span aria-hidden="true">&middot;</span>
            <span>{project.openTaskCount} open</span>
          </div>
        </div>
      </div>
    </article>
  );
}

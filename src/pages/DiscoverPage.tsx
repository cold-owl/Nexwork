import { useEffect, useMemo, useState } from 'react';
import { LayoutGrid, List, Search, X } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { apiRequest } from '../services/api';
import { useAuth } from '../app/AuthContext';
import {
  DEFAULT_PROJECT_FILTERS,
  extractAvailableTechnologies,
  filterAndSortProjects,
  type ProjectFilterCriteria,
  type ProjectSortOption,
} from '../lib/filters';
import { PROJECT_CATEGORIES, type DifficultyLevel, type MaturityLevel, type ProjectCategory, type ProjectSummary } from '../types/domain';
import { ProjectCard } from '../components/projects/ProjectCard';
import { Button, LinkButton } from '../components/ui/Button';
import { EmptyState, SkeletonRow } from '../components/ui/StateViews';

export default function DiscoverPage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [criteria, setCriteria] = useState<ProjectFilterCriteria>(DEFAULT_PROJECT_FILTERS);
  const [layout, setLayout] = useState<'grid' | 'list'>('grid');

  useEffect(() => {
    let active = true;
    setLoading(true);
    apiRequest<{ projects: ProjectSummary[] }>('/api/projects')
      .then((res) => {
        if (!active) return;
        setProjects(res.projects);
        setError(null);
      })
      .catch((err: Error) => {
        if (active) setError(err.message);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [user]);

  const technologies = useMemo(() => extractAvailableTechnologies(projects), [projects]);
  const filteredProjects = useMemo(
    () => filterAndSortProjects(projects, criteria),
    [projects, criteria],
  );

  const handleToggleBookmark = async (slug: string) => {
    if (!user) {
      navigate('/login');
      return;
    }
    try {
      const res = await apiRequest<{ bookmarked: boolean }>(`/api/projects/${slug}/bookmark`, {
        method: 'POST',
      });
      setProjects((prev) =>
        prev.map((p) => (p.slug === slug ? { ...p, isBookmarked: res.bookmarked } : p)),
      );
    } catch {
      // ignore transiently
    }
  };

  const hasActiveFilters =
    criteria.query !== '' ||
    criteria.category !== 'All' ||
    criteria.technology !== 'All' ||
    criteria.difficulty !== 'All' ||
    criteria.maturity !== 'All' ||
    criteria.needsContributorsOnly;

  return (
    <div className="max-w-[1240px] mx-auto px-5 md:px-8 py-12 lg:py-16">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 pb-8 border-b border-line">
        <div>
          <h1 className="text-3xl font-semibold tracking-tight text-ink">Discover projects</h1>
          <p className="mt-2 text-sm text-ink-secondary max-w-xl">
            Browse early ideas, active teams, and established open-source repositories looking for collaborators.
          </p>
        </div>
        <LinkButton to="/projects/create" variant="primary" size="md">
          Start a project
        </LinkButton>
      </div>

      {/* Filter & Search Toolbar */}
      <div className="py-6 border-b border-line space-y-4">
        <div className="flex flex-col lg:flex-row gap-3">
          <div className="relative flex-1">
            <label htmlFor="discover-search" className="sr-only">
              Search projects
            </label>
            <Search className="w-4 h-4 text-ink-muted absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              id="discover-search"
              type="search"
              value={criteria.query}
              onChange={(e) => setCriteria((prev) => ({ ...prev, query: e.target.value }))}
              placeholder="Search projects, technologies, roles, or owners..."
              className="w-full h-10 pl-10 pr-4 text-sm bg-surface border border-line rounded-md text-ink placeholder:text-ink-muted focus:border-accent"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Sort projects"
              value={criteria.sortBy}
              onChange={(e) =>
                setCriteria((prev) => ({ ...prev, sortBy: e.target.value as ProjectSortOption }))
              }
              className="h-10 px-3 text-sm bg-surface border border-line rounded-md text-ink"
            >
              <option value="activity">Sort: Recent activity</option>
              <option value="newest">Sort: Newest</option>
              <option value="updated">Sort: Recently updated</option>
              <option value="contributors">Sort: Most contributors</option>
            </select>

            <div className="flex items-center p-1 bg-canvas-subtle border border-line rounded-md" role="group" aria-label="View layout">
              <button
                type="button"
                onClick={() => setLayout('grid')}
                aria-pressed={layout === 'grid'}
                aria-label="Grid view"
                className={`p-1.5 rounded transition-colors cursor-pointer ${
                  layout === 'grid' ? 'bg-surface text-ink' : 'text-ink-muted hover:text-ink'
                }`}
              >
                <LayoutGrid className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => setLayout('list')}
                aria-pressed={layout === 'list'}
                aria-label="Compact list view"
                className={`p-1.5 rounded transition-colors cursor-pointer ${
                  layout === 'list' ? 'bg-surface text-ink' : 'text-ink-muted hover:text-ink'
                }`}
              >
                <List className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5">
          <select
            aria-label="Filter by category"
            value={criteria.category}
            onChange={(e) =>
              setCriteria((prev) => ({
                ...prev,
                category: e.target.value as ProjectCategory | 'All',
              }))
            }
            className="h-9 px-3 text-xs font-medium bg-surface border border-line rounded-md text-ink"
          >
            <option value="All">All categories</option>
            {PROJECT_CATEGORIES.map((cat) => (
              <option key={cat} value={cat}>
                {cat}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by technology"
            value={criteria.technology}
            onChange={(e) =>
              setCriteria((prev) => ({ ...prev, technology: e.target.value }))
            }
            className="h-9 px-3 text-xs font-medium bg-surface border border-line rounded-md text-ink"
          >
            <option value="All">All technologies</option>
            {technologies.map((tech) => (
              <option key={tech} value={tech}>
                {tech}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by difficulty"
            value={criteria.difficulty}
            onChange={(e) =>
              setCriteria((prev) => ({
                ...prev,
                difficulty: e.target.value as DifficultyLevel | 'All',
              }))
            }
            className="h-9 px-3 text-xs font-medium bg-surface border border-line rounded-md text-ink"
          >
            <option value="All">All levels</option>
            <option value="beginner">Beginner</option>
            <option value="intermediate">Intermediate</option>
            <option value="advanced">Advanced</option>
          </select>

          <select
            aria-label="Filter by project status"
            value={criteria.maturity}
            onChange={(e) =>
              setCriteria((prev) => ({
                ...prev,
                maturity: e.target.value as MaturityLevel | 'All',
              }))
            }
            className="h-9 px-3 text-xs font-medium bg-surface border border-line rounded-md text-ink"
          >
            <option value="All">All stages</option>
            <option value="idea">Idea</option>
            <option value="active">Active</option>
            <option value="established">Established</option>
          </select>

          <label className="inline-flex items-center gap-2 text-xs text-ink-secondary px-2 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={criteria.needsContributorsOnly}
              onChange={(e) =>
                setCriteria((prev) => ({
                  ...prev,
                  needsContributorsOnly: e.target.checked,
                }))
              }
              className="rounded border-line-strong accent-accent"
            />
            Needs contributors
          </label>

          {hasActiveFilters ? (
            <button
              type="button"
              onClick={() => setCriteria(DEFAULT_PROJECT_FILTERS)}
              className="inline-flex items-center gap-1 text-xs font-medium text-accent hover:text-accent-hover px-2 py-1 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
              Clear filters
            </button>
          ) : null}
        </div>
      </div>

      {/* Results count */}
      <div className="py-4 flex items-center justify-between text-xs text-ink-muted tabular-nums">
        <span>
          {loading ? 'Loading projects...' : `${filteredProjects.length} ${filteredProjects.length === 1 ? 'project' : 'projects'}`}
        </span>
        <span>Sample data labeled individually</span>
      </div>

      {error ? (
        <EmptyState
          title="Could not load projects"
          description={error}
          action={
            <Button variant="secondary" onClick={() => window.location.reload()}>
              Retry
            </Button>
          }
        />
      ) : loading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6 mt-2">
          {[1, 2, 3, 4, 5, 6].map((i) => (
            <div key={i} className="border border-line rounded-lg p-5 space-y-3">
              <SkeletonRow className="h-36 w-full" />
              <SkeletonRow className="h-5 w-2/3" />
              <SkeletonRow className="h-4 w-full" />
            </div>
          ))}
        </div>
      ) : filteredProjects.length === 0 ? (
        <EmptyState
          title="No matching projects"
          description="Try widening your filters or start a new project idea for others to join."
          action={
            <Button variant="secondary" onClick={() => setCriteria(DEFAULT_PROJECT_FILTERS)}>
              Reset filters
            </Button>
          }
        />
      ) : layout === 'grid' ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6 mt-2">
          {filteredProjects.map((project) => (
            <ProjectCard
              key={project.id}
              project={project}
              layout="grid"
              onToggleBookmark={handleToggleBookmark}
            />
          ))}
        </div>
      ) : (
        <div className="mt-2 border-t border-line">
          {filteredProjects.map((project) => (
            <ProjectCard
              key={project.id}
              project={project}
              layout="list"
              onToggleBookmark={handleToggleBookmark}
            />
          ))}
        </div>
      )}
    </div>
  );
}

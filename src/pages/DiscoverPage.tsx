import { useCallback, useEffect, useMemo, useState } from 'react';
import { LayoutGrid, List, Search, X } from 'lucide-react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { apiRequest } from '../services/api';
import { useAuth } from '../app/AuthContext';
import {
  DEFAULT_PROJECT_FILTERS,
  countActiveProjectFilters,
  extractAvailableRoles,
  extractAvailableTechnologies,
  filterAndSortProjects,
  type ProjectFilterCriteria,
  type ProjectSortOption,
} from '../lib/filters';
import { PROJECT_CATEGORIES, type DifficultyLevel, type MaturityLevel, type ProjectCategory, type ProjectSummary } from '../types/domain';
import { ProjectCard } from '../components/projects/ProjectCard';
import { Button, LinkButton } from '../components/ui/Button';
import { EmptyState, SkeletonRow } from '../components/ui/StateViews';

function readInitialCriteria(params: URLSearchParams): ProjectFilterCriteria {
  const category = params.get('category');
  const difficulty = params.get('difficulty');
  const maturity = params.get('maturity');
  const sort = params.get('sort');

  return {
    query: params.get('q') ?? '',
    category: (PROJECT_CATEGORIES as readonly string[]).includes(category ?? '')
      ? (category as ProjectCategory)
      : 'All',
    technology: params.get('tech') ?? 'All',
    role: params.get('role') ?? 'All',
    difficulty: difficulty === 'beginner' || difficulty === 'intermediate' || difficulty === 'advanced'
      ? difficulty
      : 'All',
    maturity: maturity === 'idea' || maturity === 'active' || maturity === 'established'
      ? maturity
      : 'All',
    needsContributorsOnly: params.get('open') === '1',
    beginnersWelcomeOnly: params.get('beginner') === '1',
    noRepoOnly: params.get('norepo') === '1',
    sortBy: sort === 'newest' || sort === 'updated' || sort === 'contributors' || sort === 'open_tasks'
      ? sort
      : 'activity',
  };
}

export default function DiscoverPage() {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [actionNotice, setActionNotice] = useState<string | null>(null);
  const [criteria, setCriteria] = useState<ProjectFilterCriteria>(() => readInitialCriteria(searchParams));
  const [layout, setLayout] = useState<'grid' | 'list'>('grid');
  const [page, setPage] = useState(1);
  const PAGE_SIZE = 12;

  const loadProjects = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiRequest<{ projects: ProjectSummary[] }>('/api/projects');
      setProjects(res.projects);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load projects right now.');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadProjects();
  }, [loadProjects, user]);

  useEffect(() => {
    const next = new URLSearchParams();
    if (criteria.query.trim()) next.set('q', criteria.query.trim());
    if (criteria.category !== 'All') next.set('category', criteria.category);
    if (criteria.technology !== 'All') next.set('tech', criteria.technology);
    if (criteria.role !== 'All') next.set('role', criteria.role);
    if (criteria.difficulty !== 'All') next.set('difficulty', criteria.difficulty);
    if (criteria.maturity !== 'All') next.set('maturity', criteria.maturity);
    if (criteria.needsContributorsOnly) next.set('open', '1');
    if (criteria.beginnersWelcomeOnly) next.set('beginner', '1');
    if (criteria.noRepoOnly) next.set('norepo', '1');
    if (criteria.sortBy !== 'activity') next.set('sort', criteria.sortBy);
    setSearchParams(next, { replace: true });
  }, [criteria, setSearchParams]);

  const technologies = useMemo(() => extractAvailableTechnologies(projects), [projects]);
  const roles = useMemo(() => extractAvailableRoles(projects), [projects]);
  const filteredProjects = useMemo(
    () => filterAndSortProjects(projects, criteria),
    [projects, criteria],
  );
  const activeFilterCount = countActiveProjectFilters(criteria);
  const totalPages = Math.max(1, Math.ceil(filteredProjects.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const paginatedProjects = useMemo(() => {
    const start = (safePage - 1) * PAGE_SIZE;
    return filteredProjects.slice(start, start + PAGE_SIZE);
  }, [filteredProjects, safePage]);

  useEffect(() => {
    setPage(1);
  }, [criteria]);

  const handleToggleBookmark = async (slug: string) => {
    if (!user) {
      navigate('/login');
      return;
    }
    setActionNotice(null);
    try {
      const res = await apiRequest<{ bookmarked: boolean }>(`/api/projects/${slug}/bookmark`, {
        method: 'POST',
      });
      setProjects((prev) =>
        prev.map((p) => (p.slug === slug ? { ...p, isBookmarked: res.bookmarked } : p)),
      );
    } catch (err) {
      setActionNotice(err instanceof Error ? err.message : 'Could not update bookmark. Please try again.');
    }
  };

  const activeChips: Array<{ label: string; clear: () => void }> = [];
  if (criteria.query.trim()) {
    activeChips.push({
      label: `Search: ${criteria.query.trim()}`,
      clear: () => setCriteria((prev) => ({ ...prev, query: '' })),
    });
  }
  if (criteria.category !== 'All') {
    activeChips.push({
      label: criteria.category,
      clear: () => setCriteria((prev) => ({ ...prev, category: 'All' })),
    });
  }
  if (criteria.technology !== 'All') {
    activeChips.push({
      label: `Tech: ${criteria.technology}`,
      clear: () => setCriteria((prev) => ({ ...prev, technology: 'All' })),
    });
  }
  if (criteria.role !== 'All') {
    activeChips.push({
      label: `Role: ${criteria.role}`,
      clear: () => setCriteria((prev) => ({ ...prev, role: 'All' })),
    });
  }
  if (criteria.difficulty !== 'All') {
    activeChips.push({
      label: `Level: ${criteria.difficulty}`,
      clear: () => setCriteria((prev) => ({ ...prev, difficulty: 'All' })),
    });
  }
  if (criteria.maturity !== 'All') {
    activeChips.push({
      label: `Stage: ${criteria.maturity}`,
      clear: () => setCriteria((prev) => ({ ...prev, maturity: 'All' })),
    });
  }
  if (criteria.needsContributorsOnly) {
    activeChips.push({
      label: 'Accepting contributors',
      clear: () => setCriteria((prev) => ({ ...prev, needsContributorsOnly: false })),
    });
  }
  if (criteria.beginnersWelcomeOnly) {
    activeChips.push({
      label: 'Beginners welcome',
      clear: () => setCriteria((prev) => ({ ...prev, beginnersWelcomeOnly: false })),
    });
  }
  if (criteria.noRepoOnly) {
    activeChips.push({
      label: 'No repo yet',
      clear: () => setCriteria((prev) => ({ ...prev, noRepoOnly: false })),
    });
  }

  return (
    <div className="max-w-[1240px] mx-auto px-5 md:px-8 py-12 lg:py-16">
      <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 pb-8 border-b border-line">
        <div>
          <h1 className="text-3xl font-semibold tracking-tight text-ink">Discover projects</h1>
          <p className="mt-2 text-sm text-ink-secondary max-w-xl">
            Browse early ideas without a repository yet, active teams, and established open-source projects looking for collaborators.
          </p>
        </div>
        <LinkButton to="/projects/create" variant="primary" size="md" className="self-start md:self-auto">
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
            <Search className="w-4 h-4 text-ink-muted absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" aria-hidden="true" />
            <input
              id="discover-search"
              type="search"
              value={criteria.query}
              onChange={(e) => setCriteria((prev) => ({ ...prev, query: e.target.value }))}
              placeholder="Search projects, stack, or roles..."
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
              <option value="open_tasks">Sort: Most open tasks</option>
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
            aria-label="Filter by role"
            value={criteria.role}
            onChange={(e) =>
              setCriteria((prev) => ({ ...prev, role: e.target.value }))
            }
            className="h-9 px-3 text-xs font-medium bg-surface border border-line rounded-md text-ink"
          >
            <option value="All">All roles needed</option>
            {roles.map((role) => (
              <option key={role} value={role}>
                {role}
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
            aria-label="Filter by project stage"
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
            <option value="idea">Level 1: Idea</option>
            <option value="active">Level 2: Active</option>
            <option value="established">Level 3: Established</option>
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-x-5 gap-y-2 pt-1">
          <label className="inline-flex items-center gap-2 text-xs text-ink-secondary cursor-pointer select-none">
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
            Accepting contributors
          </label>
          <label className="inline-flex items-center gap-2 text-xs text-ink-secondary cursor-pointer select-none">
            <input
              type="checkbox"
              checked={criteria.beginnersWelcomeOnly}
              onChange={(e) =>
                setCriteria((prev) => ({
                  ...prev,
                  beginnersWelcomeOnly: e.target.checked,
                }))
              }
              className="rounded border-line-strong accent-accent"
            />
            Beginners welcome
          </label>
          <label className="inline-flex items-center gap-2 text-xs text-ink-secondary cursor-pointer select-none">
            <input
              type="checkbox"
              checked={criteria.noRepoOnly}
              onChange={(e) =>
                setCriteria((prev) => ({
                  ...prev,
                  noRepoOnly: e.target.checked,
                }))
              }
              className="rounded border-line-strong accent-accent"
            />
            No repo yet (ideas)
          </label>
        </div>

        {activeChips.length > 0 ? (
          <div className="flex flex-wrap items-center gap-2 pt-2">
            {activeChips.map((chip) => (
              <button
                key={chip.label}
                type="button"
                onClick={chip.clear}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 text-xs bg-surface border border-line rounded-md text-ink-secondary hover:text-ink hover:border-line-strong cursor-pointer"
              >
                <span>{chip.label}</span>
                <X className="w-3 h-3" aria-hidden="true" />
              </button>
            ))}
            <button
              type="button"
              onClick={() => setCriteria(DEFAULT_PROJECT_FILTERS)}
              className="text-xs font-medium text-accent hover:text-accent-hover px-2 py-1 cursor-pointer"
            >
              Clear all ({activeFilterCount})
            </button>
          </div>
        ) : null}
      </div>

      {actionNotice ? (
        <div role="alert" className="mt-4 border border-danger/40 bg-surface rounded-md px-4 py-2.5 text-xs text-danger">
          {actionNotice}
        </div>
      ) : null}

      {/* Results count */}
      <div className="py-4 flex items-center justify-between text-xs text-ink-muted tabular-nums" aria-live="polite">
        <span>
          {loading
            ? 'Loading projects...'
            : `${filteredProjects.length} ${filteredProjects.length === 1 ? 'project' : 'projects'}${activeFilterCount > 0 ? ' matching filters' : ''}`}
        </span>
        {filteredProjects.some((p) => p.isDemo) ? <span>Sample entries labeled individually</span> : null}
      </div>

      {error ? (
        <EmptyState
          title="Could not load projects"
          description={error}
          action={
            <Button variant="secondary" onClick={loadProjects}>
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
          title={projects.length === 0 ? 'No published projects yet' : 'No matching projects'}
          description={
            projects.length === 0
              ? 'Be the first to publish an idea or open-source repository for collaborators to join.'
              : 'Try removing a filter or start a new project idea for others to join.'
          }
          action={
            projects.length === 0 ? (
              <LinkButton to="/projects/create">Start a project</LinkButton>
            ) : (
              <Button variant="secondary" onClick={() => setCriteria(DEFAULT_PROJECT_FILTERS)}>
                Reset filters
              </Button>
            )
          }
        />
      ) : layout === 'grid' ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6 mt-2">
          {paginatedProjects.map((project) => (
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
          {paginatedProjects.map((project) => (
            <ProjectCard
              key={project.id}
              project={project}
              layout="list"
              onToggleBookmark={handleToggleBookmark}
            />
          ))}
        </div>
      )}

      {!loading && !error && totalPages > 1 ? (
        <nav
          aria-label="Project list pagination"
          className="mt-10 pt-6 border-t border-line flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-ink-muted tabular-nums"
        >
          <span>
            Showing {(safePage - 1) * PAGE_SIZE + 1}–{Math.min(safePage * PAGE_SIZE, filteredProjects.length)} of{' '}
            {filteredProjects.length} projects
          </span>
          <div className="flex items-center gap-2">
            <Button
              variant="secondary"
              size="sm"
              disabled={safePage <= 1}
              onClick={() => {
                setPage((p) => Math.max(1, p - 1));
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }}
            >
              Previous
            </Button>
            <span className="font-mono text-ink-secondary px-2">
              Page {safePage} of {totalPages}
            </span>
            <Button
              variant="secondary"
              size="sm"
              disabled={safePage >= totalPages}
              onClick={() => {
                setPage((p) => Math.min(totalPages, p + 1));
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }}
            >
              Next
            </Button>
          </div>
        </nav>
      ) : null}
    </div>
  );
}

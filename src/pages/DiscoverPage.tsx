import { useCallback, useEffect, useMemo, useState } from 'react';
import { Check, LayoutGrid, Link2, List, Search, X } from 'lucide-react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { apiRequest } from '../services/api';
import { useAuth } from '../app/AuthContext';
import {
  DEFAULT_PROJECT_FILTERS,
  countActiveProjectFilters,
  extractAvailableRoles,
  extractAvailableTechnologies,
  filterAndSortProjects,
  recommendProjectsForUser,
  type ProjectActivityStatus,
  type ProjectFilterCriteria,
  type ProjectSortOption,
} from '../lib/filters';
import {
  PROJECT_CATEGORIES,
  type DifficultyLevel,
  type MaturityLevel,
  type ProjectCategory,
  type ProjectSummary,
  type ProjectType,
} from '../types/domain';
import { formatProjectTypeLabel } from '../lib/format';
import { ProjectCard } from '../components/projects/ProjectCard';
import { Button, LinkButton } from '../components/ui/Button';
import { EmptyState, SkeletonRow } from '../components/ui/StateViews';
import { SpatialStage } from '../components/spatial/SpatialStage';

const ACTIVITY_LABELS: Record<ProjectActivityStatus, string> = {
  recently_active: 'Recently active (7d)',
  active: 'Currently active (30d)',
  low: 'Low activity (31–90d)',
  dormant: 'Potentially dormant (90d+)',
};

const VALID_SORTS: readonly ProjectSortOption[] = [
  'relevance',
  'activity',
  'newest',
  'updated',
  'contributors',
  'open_tasks',
  'seeking',
];

function readInitialCriteria(params: URLSearchParams): ProjectFilterCriteria {
  const category = params.get('category');
  const projectType = params.get('type');
  const difficulty = params.get('difficulty');
  const maturity = params.get('maturity');
  const activity = params.get('activity');
  const sort = params.get('sort');

  return {
    query: params.get('q') ?? '',
    category: (PROJECT_CATEGORIES as readonly string[]).includes(category ?? '')
      ? (category as ProjectCategory)
      : 'All',
    projectType:
      projectType === 'new_idea' ||
      projectType === 'existing_repo' ||
      projectType === 'research' ||
      projectType === 'experimental'
        ? projectType
        : 'All',
    technology: params.get('tech') ?? 'All',
    role: params.get('role') ?? 'All',
    difficulty:
      difficulty === 'beginner' || difficulty === 'intermediate' || difficulty === 'advanced'
        ? difficulty
        : 'All',
    maturity:
      maturity === 'idea' || maturity === 'active' || maturity === 'established'
        ? maturity
        : 'All',
    activity:
      activity === 'recently_active' ||
      activity === 'active' ||
      activity === 'low' ||
      activity === 'dormant'
        ? activity
        : 'All',
    needsContributorsOnly: params.get('open') === '1',
    beginnersWelcomeOnly: params.get('beginner') === '1',
    noRepoOnly: params.get('norepo') === '1',
    sortBy: VALID_SORTS.includes(sort as ProjectSortOption)
      ? (sort as ProjectSortOption)
      : (params.get('q') ?? '').trim()
        ? 'relevance'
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
  const [copiedLink, setCopiedLink] = useState(false);
  const [showRecommendations, setShowRecommendations] = useState(true);
  const [criteria, setCriteria] = useState<ProjectFilterCriteria>(() => readInitialCriteria(searchParams));
  const [layout, setLayout] = useState<'grid' | 'list'>('list');
  const [selectedNodeIdx, setSelectedNodeIdx] = useState<number>(-1);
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
    if (criteria.projectType !== 'All') next.set('type', criteria.projectType);
    if (criteria.technology !== 'All') next.set('tech', criteria.technology);
    if (criteria.role !== 'All') next.set('role', criteria.role);
    if (criteria.difficulty !== 'All') next.set('difficulty', criteria.difficulty);
    if (criteria.maturity !== 'All') next.set('maturity', criteria.maturity);
    if (criteria.activity !== 'All') next.set('activity', criteria.activity);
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
  const recommendations = useMemo(
    () => recommendProjectsForUser(projects, user, 3),
    [projects, user],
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
    // Optimistic update with rollback on error
    const previous = projects;
    setProjects((prev) =>
      prev.map((p) => (p.slug === slug ? { ...p, isBookmarked: !p.isBookmarked } : p)),
    );
    try {
      const res = await apiRequest<{ bookmarked: boolean }>(`/api/projects/${slug}/bookmark`, {
        method: 'POST',
      });
      setProjects((prev) =>
        prev.map((p) => (p.slug === slug ? { ...p, isBookmarked: res.bookmarked } : p)),
      );
    } catch (err) {
      setProjects(previous);
      setActionNotice(err instanceof Error ? err.message : 'Could not update bookmark. Please try again.');
    }
  };

  const handleCopyFilterLink = async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      setCopiedLink(true);
      window.setTimeout(() => setCopiedLink(false), 2200);
    } catch {
      setActionNotice('Could not copy link automatically. Copy the URL from your browser address bar.');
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
  if (criteria.projectType !== 'All') {
    activeChips.push({
      label: `Type: ${formatProjectTypeLabel(criteria.projectType)}`,
      clear: () => setCriteria((prev) => ({ ...prev, projectType: 'All' })),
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
  if (criteria.activity !== 'All') {
    activeChips.push({
      label: ACTIVITY_LABELS[criteria.activity],
      clear: () => setCriteria((prev) => ({ ...prev, activity: 'All' })),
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

  const atlasNodes = filteredProjects.slice(0, 8);
  const activeAtlasIdx = atlasNodes.length > 0 ? Math.min(selectedNodeIdx, atlasNodes.length - 1) : 0;
  const activeAtlasProject = atlasNodes[activeAtlasIdx] ?? null;

  return (
    <div className="min-h-full">
      {/* Full-bleed obsidian Spatial Atlas masthead */}
      <section className="relative border-b border-line bg-canvas-subtle overflow-hidden">
        <div className="relative min-h-[300px] sm:min-h-[340px] lg:h-[370px] w-full flex flex-col justify-between">
          <div className="absolute inset-0 lg:left-[28%]">
            <SpatialStage
              kind="discover"
              frameless
              data={{
                seed: criteria.category + ':' + criteria.maturity,
                primaryCount: filteredProjects.length,
                selectedIndex: activeAtlasIdx,
                nodes: filteredProjects.slice(0, 20).map((p) => ({
                  id: p.id,
                  label: p.name,
                  group: p.category,
                  weight: p.maturityLevel === 'established' ? 0.95 : p.maturityLevel === 'active' ? 0.62 : 0.3,
                  highlighted: Boolean(p.isBookmarked) || p.openTaskCount > 0,
                })),
              }}
              heightClass="h-full"
            />
          </div>
          {/* Architectural typography scrims */}
          <div className="pointer-events-none absolute inset-0 bg-gradient-to-r from-canvas via-canvas/70 via-35% to-transparent" />
          <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-canvas via-transparent to-canvas/20" />

          <div className="relative z-10 max-w-[1360px] w-full mx-auto px-5 md:px-10 py-6 sm:py-8 lg:py-10 flex flex-1 flex-col justify-between gap-6">
            <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] font-mono uppercase tracking-[0.14em] text-ink-muted">
                <span className="text-accent whitespace-nowrap">01 / Atlas</span>
                <span aria-hidden="true" className="hidden sm:inline">·</span>
                <nav aria-label="Discovery sections" className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <span className="text-ink">Projects</span>
                  <Link to="/network?tab=discover" className="hover:text-accent transition-colors">
                    People
                  </Link>
                  <Link to="/opportunities" className="hover:text-accent transition-colors">
                    Opportunities
                  </Link>
                  <Link to="/services" className="hover:text-accent transition-colors">
                    Services
                  </Link>
                </nav>
              </div>
              <Link
                to="/settings#spatial"
                className="hidden sm:inline text-[11px] font-mono text-ink-muted hover:text-accent transition-colors whitespace-nowrap"
              >
                Display settings
              </Link>
            </div>

            <div className="flex flex-col lg:flex-row lg:items-end justify-between gap-6">
              <div className="max-w-xl">
                <h1 className="font-display text-4xl sm:text-5xl font-semibold tracking-[-0.03em] leading-[0.98] text-ink">
                  Project atlas
                </h1>
                <p className="mt-3 text-sm text-ink-secondary leading-relaxed max-w-lg">
                  Early ideas without a repository yet, active teams, and established open-source systems mapped spatially by maturity.
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-4 shrink-0">
                {activeAtlasProject ? (
                  <Link
                    to={`/projects/${activeAtlasProject.slug}`}
                    className="group text-right hidden sm:block pr-4 border-r border-line"
                  >
                    <p className="text-[10px] font-mono uppercase tracking-[0.14em] text-accent">
                      Focused node · 0{activeAtlasIdx + 1}
                    </p>
                    <p className="text-sm font-medium text-ink group-hover:text-accent transition-colors">
                      {activeAtlasProject.name}
                    </p>
                  </Link>
                ) : null}
                <LinkButton to="/projects/create" variant="primary" size="md">
                  Start a project
                </LinkButton>
              </div>
            </div>
          </div>
        </div>

        {/* Interactive node selector strip wired directly to 3D atlas focus */}
        {atlasNodes.length > 0 ? (
          <div className="border-t border-line bg-canvas/90 overflow-x-auto">
            <div
              role="group"
              aria-label="Focus project node in spatial atlas"
              className="max-w-[1360px] mx-auto px-5 md:px-10 flex items-stretch divide-x divide-line min-w-max"
            >
              {atlasNodes.map((proj, idx) => {
                const active = idx === activeAtlasIdx;
                return (
                  <button
                    key={proj.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setSelectedNodeIdx(idx)}
                    className={`relative px-4 py-3 text-left transition-colors cursor-pointer whitespace-nowrap ${
                      active ? 'text-ink bg-surface/60' : 'text-ink-muted hover:text-ink-secondary'
                    }`}
                  >
                    {active ? (
                      <span className="absolute inset-x-0 top-0 h-[2px] bg-accent" aria-hidden="true" />
                    ) : null}
                    <span className="block font-mono text-[10px] tracking-wider text-ink-muted">
                      0{idx + 1} · {proj.maturityLevel}
                    </span>
                    <span className="block text-xs font-medium mt-0.5 max-w-[160px] truncate">
                      {proj.name}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        ) : null}
      </section>

      <div className="max-w-[1360px] mx-auto px-5 md:px-10 py-8 lg:py-10">
      {/* Personalized recommendations (based strictly on declared profile skills & interests) */}
      {!loading && !error && activeFilterCount === 0 && recommendations.length > 0 ? (
        <section className="pb-8 mb-8 border-b border-line">
          <div className="flex flex-wrap items-baseline justify-between gap-3">
            <div>
              <h2 className="font-display text-lg font-medium tracking-tight text-ink">Recommended for your profile</h2>
              <p className="mt-1 text-xs text-ink-muted">
                Matched from your declared skills and interests only — not an assessment of ability.
              </p>
            </div>
            <button
              type="button"
              onClick={() => setShowRecommendations((v) => !v)}
              className="text-xs font-mono text-ink-secondary hover:text-ink cursor-pointer whitespace-nowrap"
            >
              {showRecommendations ? 'Hide' : 'Show'}
            </button>
          </div>
          {showRecommendations ? (
            <div className="mt-5 grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-6">
              {recommendations.map((rec) => (
                <ProjectCard
                  key={rec.project.id}
                  project={rec.project}
                  layout="grid"
                  showArtwork={false}
                  matchReasons={rec.reasons}
                  onToggleBookmark={handleToggleBookmark}
                />
              ))}
            </div>
          ) : null}
        </section>
      ) : null}

      {/* Borderless architectural search & filter rail */}
      <div className="pb-5 border-b border-line space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-end gap-4 pb-3 border-b border-line">
          <div className="relative flex-1">
            <label htmlFor="discover-search" className="sr-only">
              Search projects
            </label>
            <Search className="w-4 h-4 text-ink-muted absolute left-0 top-1/2 -translate-y-1/2 pointer-events-none" aria-hidden="true" />
            <input
              id="discover-search"
              type="search"
              value={criteria.query}
              onChange={(e) => {
                const value = e.target.value;
                setCriteria((prev) => ({
                  ...prev,
                  query: value,
                  sortBy: value.trim() && prev.sortBy === 'activity' ? 'relevance' : prev.sortBy,
                }));
              }}
              placeholder="Search projects, technologies, roles, or maintainers..."
              className="w-full h-10 pl-7 pr-3 text-sm bg-transparent border-0 text-ink placeholder:text-ink-muted focus:outline-none focus:ring-0"
            />
          </div>

          <div className="flex flex-wrap items-center gap-4">
            <select
              aria-label="Sort projects"
              value={criteria.sortBy}
              onChange={(e) =>
                setCriteria((prev) => ({ ...prev, sortBy: e.target.value as ProjectSortOption }))
              }
              className="h-9 px-1 text-xs font-mono bg-transparent border-0 border-b border-transparent hover:border-line-strong text-ink focus:outline-none cursor-pointer"
            >
              <option value="relevance" className="bg-canvas text-ink">Sort: Most relevant</option>
              <option value="activity" className="bg-canvas text-ink">Sort: Recent activity</option>
              <option value="seeking" className="bg-canvas text-ink">Sort: Seeking contributors</option>
              <option value="newest" className="bg-canvas text-ink">Sort: Newest</option>
              <option value="updated" className="bg-canvas text-ink">Sort: Recently updated</option>
              <option value="open_tasks" className="bg-canvas text-ink">Sort: Most open tasks</option>
              <option value="contributors" className="bg-canvas text-ink">Sort: Largest team</option>
            </select>

            <button
              type="button"
              onClick={handleCopyFilterLink}
              className="inline-flex items-center gap-1.5 text-xs font-mono text-ink-secondary hover:text-ink transition-colors cursor-pointer"
              title="Copy shareable link with these search filters"
            >
              {copiedLink ? <Check className="w-3.5 h-3.5 text-ok" aria-hidden="true" /> : <Link2 className="w-3.5 h-3.5" aria-hidden="true" />}
              <span className="whitespace-nowrap">{copiedLink ? 'Copied' : 'Share view'}</span>
            </button>

            <div className="flex items-center gap-1 border-l border-line pl-4" role="group" aria-label="View layout">
              <button
                type="button"
                onClick={() => setLayout('list')}
                aria-pressed={layout === 'list'}
                aria-label="Compact list view"
                className={`p-1.5 rounded-[2px] transition-colors cursor-pointer ${
                  layout === 'list' ? 'text-accent bg-accent-soft' : 'text-ink-muted hover:text-ink'
                }`}
              >
                <List className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => setLayout('grid')}
                aria-pressed={layout === 'grid'}
                aria-label="Grid view"
                className={`p-1.5 rounded-[2px] transition-colors cursor-pointer ${
                  layout === 'grid' ? 'text-accent bg-accent-soft' : 'text-ink-muted hover:text-ink'
                }`}
              >
                <LayoutGrid className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-x-5 gap-y-2.5 text-xs font-mono">
          <select
            aria-label="Filter by category"
            value={criteria.category}
            onChange={(e) =>
              setCriteria((prev) => ({
                ...prev,
                category: e.target.value as ProjectCategory | 'All',
              }))
            }
            className="h-8 pr-2 bg-transparent border-0 text-xs text-ink-secondary hover:text-ink focus:outline-none cursor-pointer"
          >
            <option value="All" className="bg-canvas text-ink">All categories</option>
            {PROJECT_CATEGORIES.map((cat) => (
              <option key={cat} value={cat} className="bg-canvas text-ink">
                {cat}
              </option>
            ))}
          </select>

          <select
            aria-label="Filter by project type"
            value={criteria.projectType}
            onChange={(e) =>
              setCriteria((prev) => ({
                ...prev,
                projectType: e.target.value as ProjectType | 'All',
              }))
            }
            className="h-8 pr-2 bg-transparent border-0 text-xs text-ink-secondary hover:text-ink focus:outline-none cursor-pointer"
          >
            <option value="All" className="bg-canvas text-ink">All types</option>
            <option value="new_idea" className="bg-canvas text-ink">New idea</option>
            <option value="existing_repo" className="bg-canvas text-ink">Existing repository</option>
            <option value="research" className="bg-canvas text-ink">Research project</option>
            <option value="experimental" className="bg-canvas text-ink">Experimental</option>
          </select>

          <select
            aria-label="Filter by technology"
            value={criteria.technology}
            onChange={(e) =>
              setCriteria((prev) => ({ ...prev, technology: e.target.value }))
            }
            className="h-8 pr-2 bg-transparent border-0 text-xs text-ink-secondary hover:text-ink focus:outline-none cursor-pointer"
          >
            <option value="All" className="bg-canvas text-ink">All technologies</option>
            {technologies.map((tech) => (
              <option key={tech} value={tech} className="bg-canvas text-ink">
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
            className="h-8 pr-2 bg-transparent border-0 text-xs text-ink-secondary hover:text-ink focus:outline-none cursor-pointer"
          >
            <option value="All" className="bg-canvas text-ink">All roles needed</option>
            {roles.map((role) => (
              <option key={role} value={role} className="bg-canvas text-ink">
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
            className="h-8 pr-2 bg-transparent border-0 text-xs text-ink-secondary hover:text-ink focus:outline-none cursor-pointer"
          >
            <option value="All" className="bg-canvas text-ink">All levels</option>
            <option value="beginner" className="bg-canvas text-ink">Beginner</option>
            <option value="intermediate" className="bg-canvas text-ink">Intermediate</option>
            <option value="advanced" className="bg-canvas text-ink">Advanced</option>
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
            className="h-8 pr-2 bg-transparent border-0 text-xs text-ink-secondary hover:text-ink focus:outline-none cursor-pointer"
          >
            <option value="All" className="bg-canvas text-ink">All stages</option>
            <option value="idea" className="bg-canvas text-ink">Level 1: Idea</option>
            <option value="active" className="bg-canvas text-ink">Level 2: Active</option>
            <option value="established" className="bg-canvas text-ink">Level 3: Established</option>
          </select>

          <select
            aria-label="Filter by activity status"
            value={criteria.activity}
            onChange={(e) =>
              setCriteria((prev) => ({
                ...prev,
                activity: e.target.value as ProjectActivityStatus | 'All',
              }))
            }
            className="h-8 pr-2 bg-transparent border-0 text-xs text-ink-secondary hover:text-ink focus:outline-none cursor-pointer"
          >
            <option value="All" className="bg-canvas text-ink">Any activity</option>
            <option value="recently_active" className="bg-canvas text-ink">Recently active (7d)</option>
            <option value="active" className="bg-canvas text-ink">Currently active (30d)</option>
            <option value="low" className="bg-canvas text-ink">Low activity (31–90d)</option>
            <option value="dormant" className="bg-canvas text-ink">Potentially dormant (90d+)</option>
          </select>
        </div>

        <div className="flex flex-wrap items-center gap-x-6 gap-y-2 pt-1">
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
              className="rounded-[2px] border-line-strong accent-accent"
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
              className="rounded-[2px] border-line-strong accent-accent"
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
              className="rounded-[2px] border-line-strong accent-accent"
            />
            No repo yet (ideas)
          </label>
        </div>

        {activeChips.length > 0 ? (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 pt-2">
            {activeChips.map((chip) => (
              <button
                key={chip.label}
                type="button"
                onClick={chip.clear}
                className="inline-flex items-center gap-1.5 py-0.5 text-xs font-mono text-ink-secondary hover:text-ink border-b border-line-strong cursor-pointer"
              >
                <span>{chip.label}</span>
                <X className="w-3 h-3" aria-hidden="true" />
              </button>
            ))}
            <button
              type="button"
              onClick={() => setCriteria(DEFAULT_PROJECT_FILTERS)}
              className="text-xs font-mono text-accent hover:text-accent-hover cursor-pointer"
            >
              Clear all ({activeFilterCount})
            </button>
          </div>
        ) : null}
      </div>

      {actionNotice ? (
        <div role="alert" className="mt-4 border-l-2 border-danger bg-surface/60 px-4 py-2.5 text-xs text-danger">
          {actionNotice}
        </div>
      ) : null}

      {/* Results count */}
      <div className="py-4 flex flex-wrap items-center justify-between gap-2 text-xs font-mono text-ink-muted tabular-nums" aria-live="polite">
        <span>
          {loading
            ? 'Loading dossier index...'
            : `${filteredProjects.length} ${filteredProjects.length === 1 ? 'project' : 'projects'}${activeFilterCount > 0 ? ' matching' : ''}`}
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
    </div>
  );
}

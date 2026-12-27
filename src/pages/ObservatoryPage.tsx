import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { Activity, ArrowUpRight, Compass, GitBranch, RefreshCw, Search } from 'lucide-react';
import { apiRequest } from '../services/api';
import { useAuth } from '../app/AuthContext';
import type { ProjectSummary } from '../types/domain';
import {
  computeObservatorySummary,
  getMaturityLabel,
  getMaturityProgressPercent,
  normalizeMaturityBucket,
  type ObservatoryMaturityBucket,
} from '../lib/nocturneRoomUx';

interface ObservatoryDashboardSnapshot {
  assignedTasks: Array<{ id: string; title: string; status: string; projectName: string; projectSlug: string }>;
}

type MaturityFilter = 'all' | ObservatoryMaturityBucket;
type SortMode = 'tasks' | 'contributors' | 'recent';

function formatShortDate(value: string | undefined): string {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

export default function ObservatoryPage() {
  const { user } = useAuth();
  const [projects, setProjects] = useState<ProjectSummary[]>([]);
  const [dashboard, setDashboard] = useState<ObservatoryDashboardSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [maturityFilter, setMaturityFilter] = useState<MaturityFilter>('all');
  const [sortMode, setSortMode] = useState<SortMode>('tasks');

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const projectsRes = await apiRequest<{ projects: ProjectSummary[] }>('/api/projects');
      setProjects(Array.isArray(projectsRes.projects) ? projectsRes.projects : []);
      if (user) {
        try {
          const dashRes = await apiRequest<ObservatoryDashboardSnapshot>('/api/dashboard');
          setDashboard(dashRes);
        } catch {
          setDashboard(null);
        }
      } else {
        setDashboard(null);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load Observatory data.');
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const summary = useMemo(() => computeObservatorySummary(projects), [projects]);

  const filteredProjects = useMemo(() => {
    const q = query.trim().toLowerCase();
    const list = projects.filter((p) => {
      if (maturityFilter !== 'all' && normalizeMaturityBucket(p.maturityLevel) !== maturityFilter) {
        return false;
      }
      if (!q) return true;
      return `${p.name} ${p.shortDescription || ''} ${p.category || ''} ${p.slug}`.toLowerCase().includes(q);
    });
    return list.sort((a, b) => {
      if (sortMode === 'contributors') return (b.contributorCount || 0) - (a.contributorCount || 0);
      if (sortMode === 'recent') {
        const ta = new Date(a.lastActivityAt || a.createdAt || 0).getTime();
        const tb = new Date(b.lastActivityAt || b.createdAt || 0).getTime();
        return tb - ta;
      }
      return (b.openTaskCount || 0) - (a.openTaskCount || 0);
    });
  }, [maturityFilter, projects, query, sortMode]);

  const assignedTasks = dashboard?.assignedTasks ?? [];
  const openAssignedCount = assignedTasks.filter((t) => t.status !== 'completed').length;
  const completedAssignedCount = assignedTasks.filter((t) => t.status === 'completed').length;

  return (
    <div className="px-5 sm:px-8 py-8 sm:py-10 text-ink">
      {/* Header */}
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-line pb-6">
        <div>
          <p className="font-mono text-[10.5px] uppercase tracking-[0.12em] text-accent">
            Observatory Horizon Complex · Global Roadmaps &amp; Progress
          </p>
          <h1 className="mt-2 font-display text-[clamp(1.75rem,3vw,2.4rem)] font-semibold tracking-[-0.03em] leading-[1.08]">
            Roadmaps &amp; live project progress
          </h1>
          <p className="mt-2 text-[13.5px] text-ink-secondary max-w-[60ch]">
            Every figure below is aggregated live from published projects and your active account records. Select any project to enter its roadmap or activity room.
          </p>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => void loadData()}
            className="h-9 px-3 border border-line hover:border-line-strong text-[12px] font-medium text-ink-secondary hover:text-ink inline-flex items-center gap-1.5 cursor-pointer"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Refresh
          </button>
          <Link
            to="/projects/create"
            className="h-9 px-3.5 bg-accent-solid hover:bg-accent-solid-hover text-white text-[12px] font-medium inline-flex items-center gap-1.5"
          >
            New project
          </Link>
        </div>
      </div>

      {/* Real Live Totals Strip (Zero Boxes, Hairline Editorial Grid) */}
      <dl className="grid grid-cols-2 sm:grid-cols-4 gap-x-6 gap-y-5 py-6 border-b border-line">
        <div>
          <dt className="font-mono text-[10px] uppercase tracking-[0.1em] text-ink-muted">Live projects</dt>
          <dd className="mt-1 font-display text-2xl font-semibold tabular-nums">{summary.totalProjects}</dd>
        </div>
        <div>
          <dt className="font-mono text-[10px] uppercase tracking-[0.1em] text-ink-muted">Open tasks</dt>
          <dd className="mt-1 font-display text-2xl font-semibold tabular-nums">{summary.totalOpenTasks}</dd>
        </div>
        <div>
          <dt className="font-mono text-[10px] uppercase tracking-[0.1em] text-ink-muted">Contributor seats</dt>
          <dd className="mt-1 font-display text-2xl font-semibold tabular-nums">{summary.totalContributors}</dd>
        </div>
        <div>
          <dt className="font-mono text-[10px] uppercase tracking-[0.1em] text-ink-muted">
            {user ? 'Your assigned tasks' : 'Personal task feed'}
          </dt>
          <dd className="mt-1 font-display text-2xl font-semibold tabular-nums">
            {user ? `${completedAssignedCount}/${assignedTasks.length}` : '—'}
          </dd>
          <p className="font-mono text-[10px] text-ink-muted mt-0.5">
            {user ? `${openAssignedCount} active` : (
              <Link to="/login" className="text-accent hover:underline">Sign in to track</Link>
            )}
          </p>
        </div>
      </dl>

      {/* Maturity Distribution & Category Breakdown */}
      <section className="grid gap-8 md:grid-cols-2 py-6 border-b border-line" aria-label="Portfolio stage breakdown">
        <div>
          <h2 className="font-mono text-[10.5px] uppercase tracking-[0.1em] text-ink-muted mb-4">
            Maturity distribution
          </h2>
          <div className="space-y-3">
            {(['established', 'active', 'idea', 'other'] as ObservatoryMaturityBucket[]).map((bucket) => {
              const count = summary.maturity[bucket];
              const pct = summary.totalProjects > 0 ? Math.round((count / summary.totalProjects) * 100) : 0;
              return (
                <div key={bucket}>
                  <div className="flex items-center justify-between text-[12px] mb-1">
                    <button
                      type="button"
                      onClick={() => setMaturityFilter(maturityFilter === bucket ? 'all' : bucket)}
                      className={`font-medium cursor-pointer hover:text-accent transition-colors ${
                        maturityFilter === bucket ? 'text-accent' : 'text-ink'
                      }`}
                    >
                      {getMaturityLabel(bucket)}
                    </button>
                    <span className="font-mono text-[11px] text-ink-muted tabular-nums">
                      {count} ({pct}%)
                    </span>
                  </div>
                  <div className="h-[3px] w-full bg-surface-hover">
                    <div
                      className="h-full bg-accent transition-[width] duration-300"
                      style={{ width: `${pct}%` }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        <div>
          <h2 className="font-mono text-[10.5px] uppercase tracking-[0.1em] text-ink-muted mb-4">
            Open work by category
          </h2>
          {summary.categories.length === 0 ? (
            <p className="text-[12.5px] text-ink-muted">No project categories loaded yet.</p>
          ) : (
            <div className="divide-y divide-line">
              {summary.categories.slice(0, 6).map((cat) => (
                <div key={cat.category} className="py-2 flex items-center justify-between gap-3 text-[12.5px]">
                  <span className="text-ink truncate">{cat.category}</span>
                  <span className="font-mono text-[11px] text-ink-muted shrink-0 tabular-nums">
                    {cat.projectCount} {cat.projectCount === 1 ? 'project' : 'projects'} · {cat.openTasks} open
                  </span>
                </div>
              ))}
            </div>
          )}
        </div>
      </section>

      {/* Filters */}
      <div className="py-5 flex flex-wrap items-center justify-between gap-3 border-b border-line">
        <div className="flex flex-wrap items-center gap-4 text-[12px]" role="tablist" aria-label="Filter projects by maturity">
          {(['all', 'established', 'active', 'idea'] as MaturityFilter[]).map((key) => {
            const active = maturityFilter === key;
            return (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setMaturityFilter(key)}
                className={`pb-1 border-b-2 cursor-pointer transition-colors ${
                  active ? 'border-accent text-ink font-medium' : 'border-transparent text-ink-muted hover:text-ink'
                }`}
              >
                {key === 'all' ? 'All stages' : getMaturityLabel(key)}
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-2 border border-line bg-surface px-2.5 h-8">
            <Search className="w-3.5 h-3.5 text-ink-muted" />
            <input
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter projects…"
              aria-label="Filter roadmap projects"
              className="bg-transparent text-[12px] text-ink placeholder:text-ink-muted focus:outline-none w-40 sm:w-48"
            />
          </div>
          <select
            value={sortMode}
            onChange={(e) => setSortMode(e.target.value as SortMode)}
            aria-label="Sort roadmap projects"
            className="h-8 px-2.5 border border-line bg-surface text-[12px] text-ink focus:outline-none focus:border-accent"
          >
            <option value="tasks">Most open tasks</option>
            <option value="contributors">Most contributors</option>
            <option value="recent">Recently updated</option>
          </select>
        </div>
      </div>

      {/* Live Project Roadmap Ledger */}
      {error ? (
        <div className="py-10 text-sm text-ink-secondary">
          <p>{error}</p>
          <button type="button" onClick={() => void loadData()} className="mt-3 text-accent hover:underline cursor-pointer">
            Try again
          </button>
        </div>
      ) : loading && projects.length === 0 ? (
        <div className="py-12 space-y-3" aria-busy="true">
          <div className="h-10 bg-surface-hover animate-pulse" />
          <div className="h-10 bg-surface-hover animate-pulse" />
          <div className="h-10 bg-surface-hover animate-pulse" />
        </div>
      ) : filteredProjects.length === 0 ? (
        <div className="py-12 text-[13px] text-ink-muted">
          No projects match the current filter.
        </div>
      ) : (
        <div className="divide-y divide-line">
          {filteredProjects.map((project) => {
            const bucket = normalizeMaturityBucket(project.maturityLevel);
            const stagePct = getMaturityProgressPercent(bucket);
            return (
              <article key={project.slug} className="py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
                    <Link
                      to={`/projects/${encodeURIComponent(project.slug)}`}
                      className="text-[14.5px] font-semibold text-ink hover:text-accent transition-colors truncate"
                    >
                      {project.name}
                    </Link>
                    <span className="font-mono text-[10px] uppercase tracking-[0.06em] text-ink-muted">
                      {getMaturityLabel(bucket)}
                    </span>
                    <span className="font-mono text-[10px] text-ink-muted">
                      · {project.category || 'Uncategorized'}
                    </span>
                  </div>
                  {project.shortDescription ? (
                    <p className="mt-1 text-[12.5px] text-ink-secondary line-clamp-1 max-w-[65ch]">
                      {project.shortDescription}
                    </p>
                  ) : null}
                  <div className="mt-2.5 flex items-center gap-3 max-w-[340px]">
                    <div className="h-[2px] flex-1 bg-surface-hover">
                      <div className="h-full bg-accent/85" style={{ width: `${stagePct}%` }} />
                    </div>
                    <span className="font-mono text-[10px] text-ink-muted tabular-nums shrink-0">
                      {project.openTaskCount || 0} open · {project.contributorCount || 0} members · {formatShortDate(project.lastActivityAt || project.createdAt)}
                    </span>
                  </div>
                </div>

                <div className="flex items-center gap-3 shrink-0 font-mono text-[11px]">
                  <Link
                    to={`/projects/${encodeURIComponent(project.slug)}?tab=roadmap`}
                    className="h-7 px-2.5 border border-line hover:border-accent hover:text-accent text-ink-secondary inline-flex items-center gap-1"
                  >
                    <GitBranch className="w-3 h-3" />
                    Roadmap
                  </Link>
                  <Link
                    to={`/projects/${encodeURIComponent(project.slug)}?tab=activity`}
                    className="h-7 px-2.5 border border-line hover:border-accent hover:text-accent text-ink-secondary inline-flex items-center gap-1"
                  >
                    <Activity className="w-3 h-3" />
                    Activity
                  </Link>
                  <Link
                    to={`/projects/${encodeURIComponent(project.slug)}`}
                    className="text-ink-muted hover:text-ink inline-flex items-center gap-0.5"
                    aria-label={`Open ${project.name}`}
                  >
                    <ArrowUpRight className="w-3.5 h-3.5" />
                  </Link>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Honest Data Boundary Notice */}
      <footer className="mt-8 pt-5 border-t border-line flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-[11.5px] text-ink-muted">
        <p className="inline-flex items-start gap-2 max-w-[68ch]">
          <Compass className="w-3.5 h-3.5 text-accent shrink-0 mt-0.5" />
          <span>
            Historical cross-project velocity and burndown charts are not rendered here because the current backend API does not yet persist time-series snapshots. Project counts, maturity stages, open tasks, and contributor seats above come directly from live API data.
          </span>
        </p>
        <Link to="/dashboard" className="font-mono text-[11px] text-accent hover:underline shrink-0">
          Open Task Court →
        </Link>
      </footer>
    </div>
  );
}

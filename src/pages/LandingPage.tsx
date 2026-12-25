import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, ArrowUpRight, Clock, Layers, Map as MapIcon, RefreshCw, X } from 'lucide-react';
import { useWorld } from '../app/WorldContext';
import { useTheme } from '../app/ThemeContext';
import { formatMaturityLabel } from '../lib/format';
import { WORLD_DISTRICTS, getDistrictById } from '../lib/spatialWorld';

export default function LandingPage() {
  const {
    projects,
    posts,
    worldDataStatus,
    retryWorldData,
    recentDistricts,
    recentProjects,
    flyToDistrict,
    enterOverview,
  } = useWorld();
  const { theme } = useTheme();
  const [dossierOpen, setDossierOpen] = useState(false);

  useEffect(() => {
    if (!dossierOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setDossierOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [dossierOpen]);

  const surfaceCls =
    theme === 'dark'
      ? 'bg-[#0b0f17] text-ink border-white/[0.13]'
      : 'bg-[#f4f7fb] text-ink border-[#0f172a]/[0.14]';

  const scrimBg =
    theme === 'dark'
      ? 'radial-gradient(ellipse 84% 78% at 0% 100%, rgba(7,12,22,0.92) 0%, rgba(10,16,28,0.68) 42%, rgba(14,22,38,0.22) 68%, rgba(14,22,38,0) 90%)'
      : 'radial-gradient(ellipse 84% 78% at 0% 100%, rgba(228,234,242,0.95) 0%, rgba(228,234,242,0.74) 44%, rgba(228,234,242,0.24) 70%, rgba(228,234,242,0) 90%)';

  const mobileScrimBg =
    theme === 'dark'
      ? 'linear-gradient(to top, rgba(7,12,22,0.95) 0%, rgba(9,15,26,0.82) 34%, rgba(12,19,34,0.28) 54%, rgba(12,19,34,0) 70%)'
      : 'linear-gradient(to top, rgba(232,237,244,0.96) 0%, rgba(232,237,244,0.84) 34%, rgba(232,237,244,0.26) 54%, rgba(232,237,244,0) 70%)';

  const latestProject = recentProjects[0] ?? null;
  const resumeDistricts = recentDistricts.slice(0, 2).map((id) => getDistrictById(id));

  return (
    <div className="relative h-full w-full pointer-events-none">
      {/* Seamless responsive atmospheric scrim aligned with sky horizon */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 hidden sm:block"
        style={{ background: scrimBg }}
      />
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 sm:hidden"
        style={{ background: mobileScrimBg }}
      />

      {/* Editorial World Entry Typography */}
      <section
        aria-label="Draftwork world entry"
        className="fixed left-5 right-5 sm:right-auto sm:left-9 bottom-[72px] sm:bottom-[92px] max-w-[430px] pointer-events-auto"
      >
        <p
          className={`text-[11px] font-medium tracking-[0.14em] uppercase mb-2 sm:mb-2.5 ${
            theme === 'dark' ? 'text-[#8db6ff]/90' : 'text-[#1e4eb5]'
          }`}
        >
          Draftwork
        </p>
        <h1 className="font-display text-[clamp(2.05rem,5vw,4.1rem)] font-semibold leading-[0.95] tracking-[-0.04em] text-ink [text-wrap:balance]">
          Build, collaborate, and track real work.
        </h1>
        <p className="mt-2.5 sm:mt-3.5 text-[13px] sm:text-[14.5px] leading-[1.55] text-ink-secondary max-w-[36ch]">
          Ten connected spaces for live projects, teams, Wallet balances, Gaming missions, and Nysor ranks.
        </p>

        <div className="mt-5 flex flex-wrap items-center gap-3">
          <button
            type="button"
            onClick={() => flyToDistrict('discover')}
            className="h-10 px-4.5 bg-accent-solid hover:bg-accent-solid-hover text-white text-[13px] font-medium tracking-[-0.01em] inline-flex items-center gap-2 transition-colors cursor-pointer"
          >
            Browse projects
            <ArrowRight className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={enterOverview}
            className={`h-10 px-3.5 border text-[13px] font-medium tracking-[-0.01em] inline-flex items-center gap-1.5 hover:border-accent transition-colors cursor-pointer ${surfaceCls}`}
          >
            <MapIcon className="w-3.5 h-3.5 opacity-80" />
            World atlas
          </button>

          <button
            type="button"
            onClick={() => setDossierOpen((v) => !v)}
            aria-expanded={dossierOpen}
            className={`h-10 px-2 text-[12.5px] font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer tabular-nums ${
              theme === 'dark'
                ? 'text-[#b6c2d6] hover:text-white'
                : 'text-[#334155] hover:text-[#0f172a]'
            }`}
          >
            <Layers className="w-3.5 h-3.5 opacity-75" />
            <span>
              {worldDataStatus === 'error'
                ? 'Offline'
                : projects.length > 0
                  ? `${projects.length} live`
                  : 'Index'}
            </span>
          </button>
        </div>

        {/* Real returning-user continuity: only appears when the user has visited items */}
        {(latestProject || resumeDistricts.length > 0) ? (
          <div className="mt-4 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[11.5px] font-medium text-ink-secondary">
            <span className="inline-flex items-center gap-1.5 text-ink-muted">
              <Clock className="w-3 h-3" />
              Resume
            </span>
            {latestProject ? (
              <Link
                to={`/projects/${encodeURIComponent(latestProject.slug)}`}
                className="text-ink hover:text-accent underline underline-offset-4 decoration-line-strong hover:decoration-accent transition-colors truncate max-w-[200px]"
              >
                {latestProject.name}
              </Link>
            ) : null}
            {resumeDistricts.map((d) => (
              <button
                key={d.id}
                type="button"
                onClick={() => flyToDistrict(d.id)}
                className="text-ink hover:text-accent underline underline-offset-4 decoration-line-strong hover:decoration-accent transition-colors cursor-pointer"
              >
                {d.shortLabel}
              </button>
            ))}
          </div>
        ) : null}
      </section>

      {/* Expandable Live Ecosystem Index Drawer */}
      {dossierOpen ? (
        <aside
          aria-label="Live Draftwork ecosystem index"
          className={`pointer-events-auto fixed right-2 sm:right-6 top-[62px] bottom-[70px] w-[min(420px,calc(100vw-16px))] border flex flex-col overflow-hidden ${surfaceCls}`}
        >
          <div className="h-12 px-4 border-b border-line flex items-center justify-between shrink-0">
            <span className="font-mono text-xs text-ink-secondary">
              Ecosystem index
            </span>
            <button
              type="button"
              onClick={() => setDossierOpen(false)}
              aria-label="Close ecosystem index"
              className="w-10 h-10 -mr-2 flex items-center justify-center text-ink-muted hover:text-ink cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="flex-1 overflow-y-auto divide-y divide-line">
            {worldDataStatus === 'error' ? (
              <div className="p-4 flex items-center justify-between gap-3 bg-canvas-subtle">
                <p className="text-xs text-ink-secondary">
                  Could not reach live project and community data.
                </p>
                <button
                  type="button"
                  onClick={retryWorldData}
                  className="h-9 px-3 border border-line-strong hover:border-accent text-xs font-mono text-ink inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
                >
                  <RefreshCw className="w-3 h-3" />
                  Retry
                </button>
              </div>
            ) : null}

            {/* Recently Visited Projects (real localStorage history) */}
            {recentProjects.length > 0 ? (
              <div className="p-4 space-y-2.5">
                <span className="font-mono text-[11px] text-accent block">
                  Recently viewed
                </span>
                <div className="divide-y divide-line">
                  {recentProjects.slice(0, 3).map((item) => (
                    <Link
                      key={item.slug}
                      to={`/projects/${encodeURIComponent(item.slug)}`}
                      className="group py-2.5 flex items-center justify-between gap-3"
                    >
                      <span className="text-sm font-medium text-ink group-hover:text-accent transition-colors truncate">
                        {item.name}
                      </span>
                      <ArrowUpRight className="w-3.5 h-3.5 text-ink-muted group-hover:text-accent shrink-0" />
                    </Link>
                  ))}
                </div>
              </div>
            ) : null}

            {/* Active Workspaces */}
            <div className="p-4 space-y-3">
              <div className="flex items-baseline justify-between gap-2">
                <span className="font-mono text-[11px] text-accent">
                  Active projects
                </span>
                <button
                  type="button"
                  onClick={() => flyToDistrict('discover')}
                  className="text-xs text-ink-muted hover:text-accent cursor-pointer"
                >
                  View all →
                </button>
              </div>
              {worldDataStatus === 'loading' && projects.length === 0 ? (
                <p className="text-xs text-ink-muted">Loading live project workspaces…</p>
              ) : projects.length === 0 ? (
                <p className="text-xs text-ink-muted">No live projects available right now.</p>
              ) : (
                <div className="divide-y divide-line">
                  {projects.slice(0, 5).map((p) => (
                    <Link
                      key={p.id}
                      to={`/projects/${encodeURIComponent(p.slug)}`}
                      className="group py-2.5 flex items-baseline justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-ink group-hover:text-accent transition-colors truncate">
                          {p.name}
                        </p>
                        <p className="text-[11px] font-mono text-ink-muted truncate">
                          {p.category} · {formatMaturityLabel(p.maturityLevel)}
                        </p>
                      </div>
                      <ArrowUpRight className="w-3.5 h-3.5 text-ink-muted group-hover:text-accent shrink-0" />
                    </Link>
                  ))}
                </div>
              )}
            </div>

            {/* Community Discussions */}
            <div className="p-4 space-y-3">
              <div className="flex items-baseline justify-between gap-2">
                <span className="font-mono text-[11px] text-accent">
                  Recent discussions
                </span>
                <button
                  type="button"
                  onClick={() => flyToDistrict('community')}
                  className="text-xs text-ink-muted hover:text-accent cursor-pointer"
                >
                  Community →
                </button>
              </div>
              {posts.length === 0 ? (
                <p className="text-xs text-ink-muted">
                  {worldDataStatus === 'loading' ? 'Loading discussions…' : 'No recent discussions loaded.'}
                </p>
              ) : (
                <div className="divide-y divide-line">
                  {posts.slice(0, 3).map((post) => (
                    <Link key={post.id} to="/community" className="group py-2.5 block">
                      <p className="text-sm font-medium text-ink group-hover:text-accent transition-colors line-clamp-1">
                        {post.title}
                      </p>
                      <p className="text-[11px] font-mono text-ink-muted mt-0.5">
                        {post.displayName} · {post.category.replaceAll('_', ' ')}
                      </p>
                    </Link>
                  ))}
                </div>
              )}
            </div>

            {/* Quick District Directory with Plain-Language Purpose */}
            <div className="p-4 space-y-2.5">
              <span className="font-mono text-[11px] text-accent block">
                All spaces
              </span>
              <div className="divide-y divide-line border-y border-line">
                {WORLD_DISTRICTS.filter((d) => d.id !== 'home').map((d) => {
                  const visited = recentDistricts.includes(d.id);
                  return (
                    <button
                      key={d.id}
                      type="button"
                      onClick={() => flyToDistrict(d.id)}
                      className="w-full py-2.5 px-1 flex items-center justify-between gap-3 text-left hover:bg-surface-hover/50 transition-colors cursor-pointer"
                    >
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <span className="text-sm font-medium text-ink">{d.shortLabel}</span>
                          {visited ? (
                            <span className="w-1.5 h-1.5 bg-accent rounded-full shrink-0" aria-hidden="true" />
                          ) : null}
                        </div>
                        <p className="text-xs text-ink-muted truncate">{d.purpose}</p>
                      </div>
                      <ArrowRight className="w-3.5 h-3.5 text-ink-muted shrink-0" />
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </aside>
      ) : null}
    </div>
  );
}

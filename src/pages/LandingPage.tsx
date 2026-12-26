import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, ArrowUpRight, Clock, Compass, Layers, Map as MapIcon, RefreshCw, X } from 'lucide-react';
import { useWorld } from '../app/WorldContext';
import { useTheme } from '../app/ThemeContext';
import { formatMaturityLabel } from '../lib/format';
import { WORLD_DISTRICTS, getDistrictById } from '../lib/spatialWorld';
import { NOCTURNE_POINTER_LOCK_EVENT } from '../components/world/SpatialWorldCanvas';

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

  const scrimBg =
    theme === 'dark'
      ? 'radial-gradient(ellipse 72% 68% at 0% 100%, rgba(22,22,42,0.88) 0%, rgba(26,23,46,0.52) 40%, rgba(59,51,92,0.12) 66%, rgba(22,22,42,0) 86%)'
      : 'radial-gradient(ellipse 76% 70% at 0% 100%, rgba(243,241,247,0.94) 0%, rgba(235,231,243,0.68) 44%, rgba(226,220,238,0.18) 70%, rgba(243,241,247,0) 88%)';

  const mobileScrimBg =
    theme === 'dark'
      ? 'linear-gradient(to top, rgba(22,22,42,0.92) 0%, rgba(26,23,46,0.7) 32%, rgba(59,51,92,0.18) 52%, rgba(22,22,42,0) 70%)'
      : 'linear-gradient(to top, rgba(243,241,247,0.95) 0%, rgba(235,231,243,0.82) 32%, rgba(226,220,238,0.22) 52%, rgba(243,241,247,0) 70%)';

  const dossierScrim =
    theme === 'dark'
      ? 'linear-gradient(90deg, rgba(22,22,42,0) 0%, rgba(22,20,38,0.84) 20%, rgba(18,16,32,0.95) 100%)'
      : 'linear-gradient(90deg, rgba(243,241,247,0) 0%, rgba(243,241,247,0.9) 20%, rgba(243,241,247,0.98) 100%)';

  const latestProject = recentProjects[0] ?? null;
  const resumeDistricts = recentDistricts.slice(0, 2).map((id) => getDistrictById(id));

  return (
    <div className="relative h-full w-full pointer-events-none">
      {/* Seamless responsive atmospheric scrim aligned with horizon */}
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

      {/* Open Editorial World Entry Typography (Zero Boxes) */}
      <section
        aria-label="Draftwork world entry"
        className="fixed left-5 right-5 sm:right-auto sm:left-10 bottom-[68px] sm:bottom-[86px] max-w-[460px] pointer-events-auto"
      >
        <p className="editorial-rise flex items-center gap-2 text-[12px] font-medium tracking-[0.06em] mb-2 sm:mb-2.5 text-teal">
          <span aria-hidden="true" className="w-5 h-[1px] bg-teal/70" />
          Nocturne · Central Nexus
        </p>
        <h1 className="editorial-rise-delay-1 font-display text-[clamp(2.2rem,5.4vw,4.35rem)] font-semibold leading-[0.94] tracking-[-0.04em] text-ink [text-wrap:balance]">
          Build, collaborate, and track real work.
        </h1>
        <p className="editorial-rise-delay-2 mt-2.5 sm:mt-3.5 text-[13px] sm:text-[14.5px] leading-[1.58] text-ink-secondary max-w-[40ch]">
          Ten monumental architectural spaces for live projects, teams, Wallet balances, Gaming missions, and Nysor ranks.
        </p>

        <div className="editorial-rise-delay-3 mt-6 flex flex-wrap items-center gap-5">
          <button
            type="button"
            onClick={() => flyToDistrict('discover')}
            className="h-10 px-5 bg-accent-solid hover:bg-accent-solid-hover text-[#f5f2fb] text-[13px] font-medium tracking-[-0.01em] inline-flex items-center gap-2 transition-colors cursor-pointer"
          >
            Browse projects
            <ArrowRight className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={enterOverview}
            className="h-10 px-0.5 text-[13px] font-medium tracking-[-0.01em] text-ink border-b border-line-strong hover:border-accent hover:text-accent inline-flex items-center gap-1.5 transition-colors cursor-pointer"
          >
            <MapIcon className="w-3.5 h-3.5 opacity-80" />
            World atlas
          </button>

          <button
            type="button"
            onClick={() => window.dispatchEvent(new CustomEvent(NOCTURNE_POINTER_LOCK_EVENT))}
            className="hidden sm:inline-flex h-10 px-0.5 text-[12.5px] font-medium items-center gap-1.5 text-ink-secondary hover:text-ink transition-colors cursor-pointer"
            title="Toggle mouse-look free roam (L)"
          >
            <Compass className="w-3.5 h-3.5 opacity-75" />
            <span>Free look</span>
          </button>

          <button
            type="button"
            onClick={() => setDossierOpen((v) => !v)}
            aria-expanded={dossierOpen}
            className={`h-10 px-0.5 text-[12.5px] font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer tabular-nums ${
              theme === 'dark'
                ? 'text-[#b9b0c9] hover:text-[#eae5f2]'
                : 'text-[#3b3349] hover:text-[#0f0a17]'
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

        {/* Direct inline landmark jumps + returning-user continuity */}
        <div className="editorial-rise-delay-3 mt-4 flex flex-wrap items-center gap-x-4 gap-y-1.5 text-[11.5px] font-medium text-ink-secondary">
          {(latestProject || resumeDistricts.length > 0) ? (
            <>
              <span className="inline-flex items-center gap-1.5 text-ink-muted">
                <Clock className="w-3 h-3 text-amber" />
                Resume
              </span>
              {latestProject ? (
                <Link
                  to={`/projects/${encodeURIComponent(latestProject.slug)}`}
                  className="text-ink hover:text-teal underline underline-offset-4 decoration-line-strong hover:decoration-teal transition-colors truncate max-w-[200px]"
                >
                  {latestProject.name}
                </Link>
              ) : null}
              {resumeDistricts.map((d) => (
                <button
                  key={d.id}
                  type="button"
                  onClick={() => flyToDistrict(d.id)}
                  className="text-ink hover:text-teal underline underline-offset-4 decoration-line-strong hover:decoration-teal transition-colors cursor-pointer"
                >
                  {d.shortLabel}
                </button>
              ))}
            </>
          ) : (
            <>
              {(['projects', 'discover', 'community', 'wallet', 'gaming'] as const).map((id) => {
                const label =
                  id === 'projects'
                    ? 'Task Court'
                    : id === 'discover'
                      ? 'Discover'
                      : id === 'community'
                        ? 'Commons'
                        : id === 'wallet'
                          ? 'Exchange'
                          : 'Frontier';
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => flyToDistrict(id)}
                    className="text-ink-secondary hover:text-ink underline underline-offset-4 decoration-line/80 hover:decoration-accent transition-colors cursor-pointer"
                  >
                    {label}
                  </button>
                );
              })}
            </>
          )}
        </div>
      </section>

      {/* Borderless Open Ecosystem Index Sheet */}
      {dossierOpen ? (
        <>
          <div
            aria-hidden="true"
            className="pointer-events-none fixed inset-y-0 right-0 w-[min(520px,100vw)] z-10"
            style={{ background: dossierScrim }}
          />
          <aside
            aria-label="Live Draftwork ecosystem index"
            className="panel-reveal pointer-events-auto fixed right-0 top-[56px] bottom-[52px] w-[min(410px,100vw)] px-6 flex flex-col overflow-hidden text-ink"
          >
            <div className="h-12 border-b border-line flex items-center justify-between shrink-0">
              <span className="font-mono text-xs text-ink-secondary">
                Ecosystem index
              </span>
              <button
                type="button"
                onClick={() => setDossierOpen(false)}
                aria-label="Close ecosystem index"
                className="w-8 h-8 -mr-2 flex items-center justify-center text-ink-muted hover:text-ink cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto divide-y divide-line no-scrollbar">
              {worldDataStatus === 'error' ? (
                <div className="py-4 flex items-center justify-between gap-3">
                  <p className="text-xs text-ink-secondary">
                    Could not reach live project and community data.
                  </p>
                  <button
                    type="button"
                    onClick={retryWorldData}
                    className="text-xs font-mono text-accent hover:underline inline-flex items-center gap-1.5 shrink-0 cursor-pointer"
                  >
                    <RefreshCw className="w-3 h-3" />
                    Retry
                  </button>
                </div>
              ) : null}

              {recentProjects.length > 0 ? (
                <div className="py-4 space-y-2.5">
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

              <div className="py-4 space-y-3">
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

              <div className="py-4 space-y-3">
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

              <div className="py-4 space-y-2.5">
                <span className="font-mono text-[11px] text-accent block">
                  All spaces
                </span>
                <div className="divide-y divide-line">
                  {WORLD_DISTRICTS.filter((d) => d.id !== 'home').map((d) => {
                    const visited = recentDistricts.includes(d.id);
                    return (
                      <button
                        key={d.id}
                        type="button"
                        onClick={() => flyToDistrict(d.id)}
                        className="group w-full py-2.5 flex items-center justify-between gap-3 text-left transition-colors cursor-pointer"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-2">
                            <span className="text-sm font-medium text-ink group-hover:text-accent transition-colors">{d.shortLabel}</span>
                            {visited ? (
                              <span className="font-mono text-[10px] text-accent/80 shrink-0">recent</span>
                            ) : null}
                          </div>
                          <p className="text-xs text-ink-muted truncate">{d.purpose}</p>
                        </div>
                        <ArrowRight className="w-3.5 h-3.5 text-ink-muted group-hover:text-accent group-hover:translate-x-0.5 transition-all shrink-0" />
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          </aside>
        </>
      ) : null}
    </div>
  );
}

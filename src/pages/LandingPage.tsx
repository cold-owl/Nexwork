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

  const scrimBg =
    theme === 'dark'
      ? 'radial-gradient(ellipse 84% 78% at 0% 100%, rgba(6,4,10,0.95) 0%, rgba(10,6,18,0.72) 42%, rgba(38,16,61,0.16) 68%, rgba(6,4,10,0) 90%)'
      : 'radial-gradient(ellipse 84% 78% at 0% 100%, rgba(243,241,247,0.96) 0%, rgba(235,231,243,0.74) 44%, rgba(226,220,238,0.22) 70%, rgba(243,241,247,0) 90%)';

  const mobileScrimBg =
    theme === 'dark'
      ? 'linear-gradient(to top, rgba(6,4,10,0.97) 0%, rgba(10,6,18,0.84) 34%, rgba(38,16,61,0.24) 54%, rgba(6,4,10,0) 72%)'
      : 'linear-gradient(to top, rgba(243,241,247,0.96) 0%, rgba(235,231,243,0.84) 34%, rgba(226,220,238,0.24) 54%, rgba(243,241,247,0) 72%)';

  const dossierScrim =
    theme === 'dark'
      ? 'linear-gradient(90deg, rgba(6,4,10,0) 0%, rgba(8,6,13,0.88) 20%, rgba(8,6,13,0.97) 100%)'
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
        <p className="editorial-rise flex items-center gap-2 text-[11px] font-medium tracking-[0.16em] uppercase mb-2 sm:mb-2.5 text-teal">
          <span aria-hidden="true" className="w-1.5 h-1.5 rounded-full bg-teal" />
          Atrium · Draftwork
        </p>
        <h1 className="editorial-rise-delay-1 font-display text-[clamp(2.15rem,5.2vw,4.2rem)] font-semibold leading-[0.94] tracking-[-0.04em] text-ink [text-wrap:balance]">
          Build, collaborate, and track real work.
        </h1>
        <p className="editorial-rise-delay-2 mt-2.5 sm:mt-3.5 text-[13px] sm:text-[14.5px] leading-[1.58] text-ink-secondary max-w-[38ch]">
          Ten connected spaces for live projects, teams, Wallet balances, Gaming missions, and Nysor ranks.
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

        {/* Real returning-user continuity */}
        {(latestProject || resumeDistricts.length > 0) ? (
          <div className="editorial-rise-delay-3 mt-4 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[11.5px] font-medium text-ink-secondary">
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
          </div>
        ) : null}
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
                              <span className="w-1.5 h-1.5 bg-accent rounded-full shrink-0" aria-hidden="true" />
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

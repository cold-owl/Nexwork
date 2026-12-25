import { useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, ArrowUpRight, Layers, Map as MapIcon, X } from 'lucide-react';
import { useWorld } from '../app/WorldContext';
import { useTheme } from '../app/ThemeContext';
import { formatMaturityLabel } from '../lib/format';
import { WORLD_DISTRICTS } from '../lib/spatialWorld';

export default function LandingPage() {
  const { projects, posts, flyToDistrict, enterOverview } = useWorld();
  const { theme } = useTheme();
  const [dossierOpen, setDossierOpen] = useState(false);

  const surfaceCls =
    theme === 'dark'
      ? 'bg-[#080a0e]/88 text-ink border-line'
      : 'bg-[#f0f4f9]/92 text-ink border-line-strong';

  return (
    <div className="relative h-full w-full pointer-events-none">
      {/* Unobstructed Bottom-Left World Entry Typography Floating Directly Over Live 3D Central Hub */}
      <section
        aria-label="Draftwork world entry"
        className="fixed left-4 sm:left-8 bottom-[78px] sm:bottom-[88px] max-w-[440px] pointer-events-auto"
      >
        <p className="font-mono text-[10px] sm:text-[11px] tracking-[0.14em] uppercase text-accent mb-2">
          Draftwork · Central Hub
        </p>
        <h1 className="font-display text-[clamp(2.25rem,5.2vw,4.15rem)] font-bold leading-[0.94] tracking-[-0.04em] text-ink [text-wrap:balance]">
          Enter a world of creation.
        </h1>
        <p className="mt-3 text-[13px] sm:text-[14px] leading-[1.55] text-ink-secondary max-w-[38ch]">
          Navigate ten connected architectural districts for projects, teams, economy, gaming, and Nysor progression.
        </p>

        <div className="mt-5 flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => flyToDistrict('discover')}
            className="h-10 px-4 bg-accent-solid hover:bg-accent-solid-hover text-white text-xs sm:text-sm font-medium inline-flex items-center gap-2 transition-colors cursor-pointer"
          >
            Enter Atlas
            <ArrowRight className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={enterOverview}
            className={`h-10 px-3.5 border text-xs sm:text-sm font-medium inline-flex items-center gap-2 hover:border-accent transition-colors cursor-pointer ${surfaceCls}`}
          >
            <MapIcon className="w-3.5 h-3.5" />
            World map
          </button>

          <button
            type="button"
            onClick={() => setDossierOpen((v) => !v)}
            className={`h-10 px-3.5 border text-xs font-mono inline-flex items-center gap-1.5 hover:border-accent transition-colors cursor-pointer ${surfaceCls}`}
          >
            <Layers className="w-3.5 h-3.5" />
            <span>{projects.length > 0 ? `${projects.length} live` : 'Index'}</span>
          </button>
        </div>
      </section>

      {/* Expandable Live Ecosystem Dossier Drawer (Desktop & Mobile — Never Blocks Central Spire by Default) */}
      {dossierOpen ? (
        <aside
          aria-label="Live Draftwork dossier index"
          className={`pointer-events-auto fixed right-3 sm:right-6 top-[62px] bottom-[70px] w-[min(420px,calc(100vw-24px))] border flex flex-col overflow-hidden ${surfaceCls}`}
        >
          <div className="h-11 px-4 border-b border-line flex items-center justify-between shrink-0">
            <span className="font-mono text-[11px] uppercase tracking-wider text-ink-secondary">
              Ecosystem Index · Live
            </span>
            <button
              type="button"
              onClick={() => setDossierOpen(false)}
              aria-label="Close ecosystem index"
              className="w-7 h-7 flex items-center justify-center text-ink-muted hover:text-ink cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          <div className="flex-1 overflow-y-auto divide-y divide-line">
            {/* Active Workspaces */}
            <div className="p-4 space-y-3">
              <div className="flex items-baseline justify-between">
                <span className="font-mono text-[10px] text-accent uppercase tracking-wider">
                  01 · Active projects
                </span>
                <button
                  type="button"
                  onClick={() => flyToDistrict('discover')}
                  className="text-[11px] font-mono text-ink-muted hover:text-accent cursor-pointer"
                >
                  Open field →
                </button>
              </div>
              {projects.length === 0 ? (
                <p className="text-xs text-ink-muted">Loading live project workspaces…</p>
              ) : (
                <div className="divide-y divide-line">
                  {projects.slice(0, 5).map((p) => (
                    <Link
                      key={p.id}
                      to={`/projects/${p.slug}`}
                      className="group py-2.5 flex items-baseline justify-between gap-3 block"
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

            {/* Community Dispatches */}
            <div className="p-4 space-y-3">
              <div className="flex items-baseline justify-between">
                <span className="font-mono text-[10px] text-accent uppercase tracking-wider">
                  02 · Recent dispatches
                </span>
                <button
                  type="button"
                  onClick={() => flyToDistrict('community')}
                  className="text-[11px] font-mono text-ink-muted hover:text-accent cursor-pointer"
                >
                  Network →
                </button>
              </div>
              {posts.length === 0 ? (
                <p className="text-xs text-ink-muted">No recent dispatches loaded.</p>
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

            {/* Quick District Directory */}
            <div className="p-4 space-y-2">
              <span className="font-mono text-[10px] text-accent uppercase tracking-wider block pb-1">
                03 · Districts
              </span>
              <div className="grid grid-cols-2 gap-1.5">
                {WORLD_DISTRICTS.filter((d) => d.id !== 'home').map((d) => (
                  <button
                    key={d.id}
                    type="button"
                    onClick={() => flyToDistrict(d.id)}
                    className="h-9 px-2.5 border border-line hover:border-accent flex items-center justify-between text-[11px] font-mono text-ink-secondary hover:text-ink transition-colors cursor-pointer"
                  >
                    <span className="truncate">{d.shortLabel}</span>
                    <span className="text-ink-muted">{d.index}</span>
                  </button>
                ))}
              </div>
            </div>
          </div>
        </aside>
      ) : null}
    </div>
  );
}

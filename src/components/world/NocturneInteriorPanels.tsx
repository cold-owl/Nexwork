import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Compass, DoorOpen, Maximize2, Search, X } from 'lucide-react';
import { useAuth } from '../../app/AuthContext';
import { useWorld } from '../../app/WorldContext';
import {
  DISTRICT_ARCHITECTURE_SPECS,
  type ChoreographyState,
  type InteriorAnchorSpec,
} from '../../lib/nocturneChoreography';
import {
  MASTERPLAN_DISTRICTS,
  getMasterplanDistrictById,
  type MasterplanDistrictId,
} from '../../lib/nocturneMasterplan';
import { DISTRICT_SPATIAL_THEMES } from '../../lib/spatialTransitionManager';

export interface NocturneInteriorPanelsProps {
  districtId: MasterplanDistrictId;
  choreographyState: ChoreographyState;
  activeAnchorId: string | null;
  onSelectAnchor: (anchor: InteriorAnchorSpec) => void;
  onExitPortal: () => void;
  onTravelDistrict: (districtId: MasterplanDistrictId, enterImmediately: boolean) => void;
  onOpenRoute: (route: string) => void;
}

/**
 * Hybrid architectural React/HTML interface suite displayed when the user traverses
 * through a megastructure's entrance portal into its hollow atrium interior.
 *
 * Strictly zero frosted glass blur, zero fabricated mock data, zero SaaS card soup:
 * uses real live application data framed as wall-integrated architectural bays.
 */
export function NocturneInteriorPanels({
  districtId,
  choreographyState,
  activeAnchorId,
  onSelectAnchor,
  onExitPortal,
  onTravelDistrict,
  onOpenRoute,
}: NocturneInteriorPanelsProps) {
  const { user } = useAuth();
  const { projects, posts, recentDistricts, flyToDistrict } = useWorld();
  const [archiveQuery, setArchiveQuery] = useState('');
  const [focusedExpanded, setFocusedExpanded] = useState(false);

  const district = getMasterplanDistrictById(districtId);
  const spec = DISTRICT_ARCHITECTURE_SPECS[districtId];
  const theme = DISTRICT_SPATIAL_THEMES[districtId];
  const activeAnchor =
    spec.anchors.find((a) => a.id === activeAnchorId) ?? spec.anchors[0] ?? null;

  const uniqueAuthors = useMemo(() => {
    const map = new Map<string, { username: string; displayName: string; count: number }>();
    for (const p of posts) {
      const existing = map.get(p.username);
      if (existing) existing.count += 1;
      else map.set(p.username, { username: p.username, displayName: p.displayName, count: 1 });
    }
    return Array.from(map.values()).slice(0, 8);
  }, [posts]);

  const totalOpenTasks = useMemo(
    () => projects.reduce((sum, p) => sum + (p.openTaskCount || 0), 0),
    [projects],
  );

  const filteredProjects = useMemo(() => {
    const q = archiveQuery.trim().toLowerCase();
    if (!q) return projects.slice(0, 6);
    return projects
      .filter(
        (p) =>
          p.name.toLowerCase().includes(q) ||
          (p.category || '').toLowerCase().includes(q) ||
          p.slug.toLowerCase().includes(q),
      )
      .slice(0, 6);
  }, [projects, archiveQuery]);

  if (
    choreographyState !== 'reveal' &&
    choreographyState !== 'engage' &&
    choreographyState !== 'focus'
  ) {
    return null;
  }

  const renderDistrictSurface = () => {
    switch (districtId) {
      /* 01 CENTRAL NEXUS — Identity, Activity & Spatial Navigation Ring */
      case 'central-nexus':
        return (
          <div className="grid gap-4 md:grid-cols-3">
            <div className="border-t border-accent/60 pt-3">
              <p className="font-mono text-[10px] tracking-[0.12em] uppercase text-accent">Identity</p>
              <p className="font-display text-sm font-semibold text-[#eae5f2] mt-1">
                {user ? user.displayName || user.username : 'Guest Explorer'}
              </p>
              <p className="text-[11px] text-[#b9b0c9] mt-1">
                {user ? `@${user.username}` : 'Sign in to sync projects, wallet, and mastery.'}
              </p>
              <button
                type="button"
                onClick={() => onOpenRoute(user ? `/u/${encodeURIComponent(user.username)}` : '/login')}
                className="mt-3 font-mono text-[10.5px] text-accent hover:underline cursor-pointer inline-flex items-center gap-1"
              >
                {user ? 'Open profile' : 'Sign in'} <ArrowRight className="w-3 h-3" />
              </button>
            </div>
            <div className="border-t border-[#d8d2e2]/25 pt-3">
              <p className="font-mono text-[10px] tracking-[0.12em] uppercase text-[#d8d2e2]/70">World Activity</p>
              <dl className="mt-2 space-y-1.5 text-[11px] font-mono">
                <div className="flex justify-between"><dt className="text-[#b9b0c9]">Loaded projects</dt><dd className="text-[#eae5f2]">{projects.length}</dd></div>
                <div className="flex justify-between"><dt className="text-[#b9b0c9]">Open tasks</dt><dd className="text-[#eae5f2]">{totalOpenTasks}</dd></div>
                <div className="flex justify-between"><dt className="text-[#b9b0c9]">Community posts</dt><dd className="text-[#eae5f2]">{posts.length}</dd></div>
                <div className="flex justify-between"><dt className="text-[#b9b0c9]">Recent stops</dt><dd className="text-[#eae5f2]">{recentDistricts.length}</dd></div>
              </dl>
            </div>
            <div className="border-t border-[#d8d2e2]/25 pt-3">
              <p className="font-mono text-[10px] tracking-[0.12em] uppercase text-[#d8d2e2]/70">Portal Dispatch</p>
              <div className="mt-2 grid grid-cols-2 gap-x-3 gap-y-1 text-[11px]">
                {MASTERPLAN_DISTRICTS.filter((d) => d.id !== 'central-nexus').map((d) => (
                  <button
                    key={d.id}
                    type="button"
                    onClick={() => onTravelDistrict(d.id, true)}
                    className="text-left font-mono text-[10px] text-[#d8d2e2] hover:text-accent truncate cursor-pointer"
                  >
                    {d.code} {d.name}
                  </button>
                ))}
              </div>
            </div>
          </div>
        );

      /* 02 PROJECT DISTRICT — Exhibition Wall, Milestones & Collaboration Console */
      case 'project-district':
        return (
          <div className="grid gap-4 md:grid-cols-3">
            <div className="md:col-span-2 border-t border-white/25 pt-3">
              <div className="flex items-center justify-between">
                <p className="font-mono text-[10px] tracking-[0.12em] uppercase text-[#d8e6f8]">
                  Project Exhibition Wall ({projects.length})
                </p>
                <button
                  type="button"
                  onClick={() => flyToDistrict('discover')}
                  className="font-mono text-[10px] text-accent hover:underline cursor-pointer"
                >
                  Open full directory
                </button>
              </div>
              {projects.length === 0 ? (
                <p className="text-[11.5px] text-[#b9b0c9] mt-2">
                  No projects loaded in current session yet. Open Discover to browse or create a project.
                </p>
              ) : (
                <div className="mt-2 divide-y divide-white/10 max-h-44 overflow-y-auto">
                  {projects.slice(0, 6).map((p) => (
                    <Link
                      key={p.slug}
                      to={`/projects/${p.slug}`}
                      className="py-2 flex items-center justify-between gap-3 text-[11.5px] hover:text-accent transition-colors"
                    >
                      <span className="truncate font-medium text-[#eae5f2]">{p.name}</span>
                      <span className="font-mono text-[10px] text-[#b9b0c9] shrink-0">
                        {p.openTaskCount} open · {p.contributorCount} contributors
                      </span>
                    </Link>
                  ))}
                </div>
              )}
            </div>
            <div className="border-t border-white/25 pt-3">
              <p className="font-mono text-[10px] tracking-[0.12em] uppercase text-[#d8e6f8]">Milestone Tower</p>
              <dl className="mt-2 space-y-1.5 font-mono text-[11px]">
                <div className="flex justify-between"><dt className="text-[#b9b0c9]">Active workspaces</dt><dd className="text-[#eae5f2]">{projects.length}</dd></div>
                <div className="flex justify-between"><dt className="text-[#b9b0c9]">Aggregate tasks</dt><dd className="text-[#eae5f2]">{totalOpenTasks}</dd></div>
              </dl>
              <button
                type="button"
                onClick={() => onOpenRoute('/discover')}
                className="mt-3 font-mono text-[10.5px] text-accent hover:underline cursor-pointer inline-flex items-center gap-1"
              >
                Enter project workspace <ArrowRight className="w-3 h-3" />
              </button>
            </div>
          </div>
        );

      /* 03 TASK COURT — Four Workflow Territories */
      case 'task-court':
        return (
          <div className="space-y-3">
            <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
              {[
                { label: 'Backlog', desc: 'Queued work items', tone: 'border-[#9fa3aa]/60' },
                { label: 'In Progress', desc: 'Active build lanes', tone: 'border-[#dce6f8]/70' },
                { label: 'In Review', desc: 'Verification checks', tone: 'border-[#f5dfb8]/70' },
                { label: 'Completed', desc: 'Delivered milestones', tone: 'border-accent/80' },
              ].map((t) => (
                <div key={t.label} className={`border-t-2 ${t.tone} pt-2`}>
                  <p className="font-mono text-[10.5px] text-[#eae5f2]">{t.label}</p>
                  <p className="text-[10.5px] text-[#b9b0c9] mt-0.5">{t.desc}</p>
                </div>
              ))}
            </div>
            <div className="pt-2 border-t border-white/10 flex flex-wrap items-center justify-between gap-3 text-[11px]">
              <span className="font-mono text-[#b9b0c9]">
                {totalOpenTasks} open tasks across {projects.length} active project{projects.length === 1 ? '' : 's'}
              </span>
              <button
                type="button"
                onClick={() => onOpenRoute('/dashboard')}
                className="font-mono text-[10.5px] text-accent hover:underline cursor-pointer inline-flex items-center gap-1"
              >
                Open task board &amp; spatial court <ArrowRight className="w-3 h-3" />
              </button>
            </div>
          </div>
        );

      /* 04 ARCHIVE — Knowledge Galleries & Document Search */
      case 'archive':
        return (
          <div className="space-y-3">
            <div className="flex items-center gap-2 border-b border-[#b08f60]/40 pb-2">
              <Search className="w-3.5 h-3.5 text-[#c4a168]" />
              <input
                type="text"
                value={archiveQuery}
                onChange={(e) => setArchiveQuery(e.target.value)}
                placeholder="Search archived repositories & project docs..."
                className="w-full bg-transparent text-xs text-[#eae5f2] placeholder-[#b9b0c9]/70 focus:outline-none"
                aria-label="Search Archive"
              />
            </div>
            <div className="divide-y divide-white/10 max-h-40 overflow-y-auto">
              {filteredProjects.length === 0 ? (
                <p className="py-2 text-[11px] text-[#b9b0c9]">No matching records in current session.</p>
              ) : (
                filteredProjects.map((p) => (
                  <Link
                    key={p.slug}
                    to={`/projects/${p.slug}`}
                    className="py-1.5 flex items-center justify-between text-[11px] hover:text-[#e6c896]"
                  >
                    <span className="text-[#eae5f2] truncate">{p.name}</span>
                    <span className="font-mono text-[10px] text-[#c4a168] shrink-0">{p.category || 'project'}</span>
                  </Link>
                ))
              )}
            </div>
            <div className="flex gap-4 text-[10.5px] font-mono">
              <button type="button" onClick={() => onOpenRoute('/repositories')} className="text-[#e6c896] hover:underline cursor-pointer">
                Open Repositories
              </button>
              <button type="button" onClick={() => onOpenRoute('/academy/library')} className="text-accent hover:underline cursor-pointer">
                Academy Library
              </button>
            </div>
          </div>
        );

      /* 05 OBSERVATORY — Monumental Timeline & Roadmap Wall */
      case 'observatory':
        return (
          <div className="space-y-3">
            <p className="font-mono text-[10px] tracking-[0.12em] uppercase text-[#dce8f8]">
              Project Maturity &amp; Roadmap Elevation
            </p>
            {projects.length === 0 ? (
              <p className="text-[11px] text-[#b9b0c9]">No live project timelines available yet.</p>
            ) : (
              <div className="space-y-2 max-h-40 overflow-y-auto">
                {projects.slice(0, 5).map((p) => {
                  const raw = String(p.maturityLevel ?? '').toLowerCase();
                  const pct =
                    raw === 'established'
                      ? 100
                      : raw === 'active'
                        ? 62
                        : raw === 'idea'
                          ? 26
                          : Number.isFinite(Number(raw)) && Number(raw) > 0
                            ? Math.min(100, Math.round(Number(raw) * 20))
                            : 20;
                  const stageLabel =
                    raw === 'established'
                      ? 'Established'
                      : raw === 'active'
                        ? 'Active'
                        : raw === 'idea'
                          ? 'Idea'
                          : String(p.maturityLevel || 'Unset');
                  return (
                    <div key={p.slug} className="space-y-1">
                      <div className="flex justify-between text-[11px]">
                        <span className="text-[#eae5f2] truncate">{p.name}</span>
                        <span className="font-mono text-[10px] text-[#b9b0c9]">{stageLabel}</span>
                      </div>
                      <div className="h-[3px] w-full bg-white/10">
                        <div className="h-full bg-[#dce8f8]" style={{ width: `${pct}%` }} />
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
            <button
              type="button"
              onClick={() => onOpenRoute('/dashboard')}
              className="font-mono text-[10.5px] text-accent hover:underline cursor-pointer inline-flex items-center gap-1"
            >
              Open planning workspace <ArrowRight className="w-3 h-3" />
            </button>
          </div>
        );

      /* 06 COMMONS — Community Activity Wall & Contributor Presence */
      case 'commons':
        return (
          <div className="grid gap-4 md:grid-cols-3">
            <div className="md:col-span-2 border-t border-[#8c6343]/60 pt-3">
              <p className="font-mono text-[10px] tracking-[0.12em] uppercase text-[#e6dac6]">
                Community Activity ({posts.length})
              </p>
              {posts.length === 0 ? (
                <p className="text-[11px] text-[#b9b0c9] mt-2">No community discussions loaded yet.</p>
              ) : (
                <div className="mt-2 divide-y divide-white/10 max-h-40 overflow-y-auto">
                  {posts.slice(0, 5).map((post) => (
                    <div key={post.id} className="py-1.5">
                      <p className="text-[11px] text-[#eae5f2] line-clamp-1">{post.content}</p>
                      <p className="font-mono text-[9.5px] text-[#b9b0c9]">@{post.username}</p>
                    </div>
                  ))}
                </div>
              )}
            </div>
            <div className="border-t border-[#8c6343]/60 pt-3">
              <p className="font-mono text-[10px] tracking-[0.12em] uppercase text-[#e6dac6]">Presence</p>
              <ul className="mt-2 space-y-1 font-mono text-[10.5px] text-[#d8d2e2]">
                {uniqueAuthors.length === 0 ? (
                  <li className="text-[#b9b0c9]">No active authors yet</li>
                ) : (
                  uniqueAuthors.map((a) => (
                    <li key={a.username} className="flex justify-between">
                      <span className="truncate">@{a.username}</span>
                      <span className="text-[#b9b0c9]">{a.count}</span>
                    </li>
                  ))
                )}
              </ul>
              <button
                type="button"
                onClick={() => onOpenRoute('/community')}
                className="mt-3 font-mono text-[10.5px] text-accent hover:underline cursor-pointer"
              >
                Open Commons
              </button>
            </div>
          </div>
        );

      /* 07 FRONTIER — Gaming Arena & Nysor Progression */
      case 'frontier':
        return (
          <div className="grid gap-4 md:grid-cols-2">
            <div className="border-t-2 border-accent pt-3">
              <p className="font-mono text-[10px] tracking-[0.12em] uppercase text-accent">
                Gaming Arena
              </p>
              <p className="text-[11.5px] text-[#d8d2e2] mt-1">
                Competitive Gaming XP and leaderboards operate strictly inside the Frontier arena and remain isolated from DP and Commerce.
              </p>
              <button
                type="button"
                onClick={() => onOpenRoute('/gaming')}
                className="mt-3 font-mono text-[10.5px] text-accent hover:underline cursor-pointer inline-flex items-center gap-1"
              >
                Enter Gaming Lobby <ArrowRight className="w-3 h-3" />
              </button>
            </div>
            <div className="border-t-2 border-[#aab4cf]/60 pt-3">
              <p className="font-mono text-[10px] tracking-[0.12em] uppercase text-[#d8e0f0]">
                Nysor Progression Tower
              </p>
              <p className="text-[11.5px] text-[#d8d2e2] mt-1">
                Dedicated progression lobby tracking engineering sync XP and Nysor milestones.
              </p>
              <button
                type="button"
                onClick={() => onOpenRoute('/nysor')}
                className="mt-3 font-mono text-[10.5px] text-[#d8e0f0] hover:underline cursor-pointer inline-flex items-center gap-1"
              >
                Open Nysor Tower <ArrowRight className="w-3 h-3" />
              </button>
            </div>
          </div>
        );

      /* 08 EXCHANGE — Strictly Separated DP Wallet vs Commerce Vault */
      case 'exchange':
        return (
          <div className="grid gap-4 md:grid-cols-2">
            <div className="border-t-2 border-[#c4a168] pt-3">
              <p className="font-mono text-[10px] tracking-[0.12em] uppercase text-[#c4a168]">
                DP Wallet Chamber · Non-Cash
              </p>
              <p className="text-[11.5px] text-[#d8d2e2] mt-1">
                Non-cash, non-transferable Draftwork Points ledger. Never converted to cash or mixed with ISO currencies.
              </p>
              <button
                type="button"
                onClick={() => onOpenRoute('/wallet?section=dp')}
                className="mt-3 font-mono text-[10.5px] text-[#c4a168] hover:underline cursor-pointer inline-flex items-center gap-1"
              >
                Inspect DP Ledger <ArrowRight className="w-3 h-3" />
              </button>
            </div>
            <div className="border-t-2 border-[#bac3cf] pt-3">
              <p className="font-mono text-[10px] tracking-[0.12em] uppercase text-[#dce6f2]">
                Commerce Pavilion · ISO Currency
              </p>
              <p className="text-[11.5px] text-[#d8d2e2] mt-1">
                Separate real-currency Commerce environment handling marketplace settlements independently of DP.
              </p>
              <button
                type="button"
                onClick={() => onOpenRoute('/wallet?section=commerce')}
                className="mt-3 font-mono text-[10.5px] text-[#dce6f2] hover:underline cursor-pointer inline-flex items-center gap-1"
              >
                Open Commerce View <ArrowRight className="w-3 h-3" />
              </button>
            </div>
          </div>
        );

      /* 09 THE ACADEMY — Multi-Wing Learning Complex */
      case 'the-academy':
        return (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            {[
              { label: 'Language Atrium', route: '/academy/languages', note: '14+ tracks' },
              { label: 'Architecture Hall', route: '/academy/architecture', note: '22 diagrams' },
              { label: 'Coding Labs', route: '/academy/labs', note: 'Sandboxed' },
              { label: 'AI Mentor Spire', route: '/academy/mentor', note: 'Socratic' },
              { label: 'Knowledge Library', route: '/academy/library', note: 'Docs' },
              { label: 'Lecture Theatre', route: '/academy/theatre', note: 'Videos' },
              { label: 'Assignments', route: '/academy/assignments', note: 'Practice' },
              { label: 'Forum', route: '/academy/forum', note: 'Q&A' },
            ].map((wing) => (
              <button
                key={wing.route}
                type="button"
                onClick={() => onOpenRoute(wing.route)}
                className="text-left border-t border-white/20 hover:border-accent pt-2 transition-colors cursor-pointer"
              >
                <p className="text-[11.5px] font-medium text-[#eae5f2] truncate">{wing.label}</p>
                <p className="font-mono text-[9.5px] text-[#b9b0c9]">{wing.note}</p>
              </button>
            ))}
          </div>
        );
    }
  };

  return (
    <section
      aria-label={`${district.name} architectural interior interface`}
      className={`fixed z-30 left-3 right-3 sm:left-6 sm:right-6 bottom-12 mx-auto rounded-t-sm border-x border-b border-white/10 bg-[#0d1018]/94 text-[#eae5f2] transition-all duration-300 ease-out motion-reduce:transition-none ${
        focusedExpanded ? 'max-w-5xl top-16 bottom-14 flex flex-col' : 'max-w-4xl'
      }`}
    >
      {/* Recessed district-keyed architectural fascia rail */}
      <div
        className="h-[2px] w-full"
        style={{ background: `linear-gradient(90deg, transparent 0%, ${theme.accentHex} 18%, ${theme.accentHex} 82%, transparent 100%)` }}
        aria-hidden="true"
      />
      {/* Header strip — state, title, anchor selectors & portal controls */}
      <div className="px-4 sm:px-6 py-3 border-b border-white/10 flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2 font-mono text-[10px] tracking-[0.14em] uppercase">
            <Compass className="w-3 h-3" style={{ color: theme.accentHex }} />
            <span style={{ color: theme.accentHex }}>{choreographyState}</span>
            <span className="text-[#8e86a0]">/</span>
            <span className="text-[#e2dced]">{district.code} {district.name}</span>
          </div>
          <p className="text-[11.5px] text-[#aea5bf] truncate mt-0.5">{spec.interiorTheme}</p>
        </div>

        <div className="flex items-center gap-4 shrink-0">
          <button
            type="button"
            onClick={() => setFocusedExpanded((v) => !v)}
            className="font-mono text-[10.5px] text-[#d8d2e2] hover:text-white inline-flex items-center gap-1 cursor-pointer transition-colors"
          >
            {focusedExpanded ? <X className="w-3.5 h-3.5" /> : <Maximize2 className="w-3 h-3" />}
            <span>{focusedExpanded ? 'Return' : 'Focus'}</span>
          </button>
          <button
            type="button"
            onClick={onExitPortal}
            className="font-mono text-[10.5px] hover:underline inline-flex items-center gap-1 cursor-pointer transition-opacity"
            style={{ color: theme.accentHex }}
          >
            <DoorOpen className="w-3.5 h-3.5" />
            <span>Exit Portal</span>
          </button>
        </div>
      </div>

      {/* Interior camera anchor stations */}
      <div className="px-4 sm:px-6 py-2 border-b border-white/8 flex flex-wrap items-center gap-5 bg-white/[0.015]">
        {spec.anchors.map((a) => {
          const isActive = activeAnchor?.id === a.id;
          return (
            <button
              key={a.id}
              type="button"
              onClick={() => onSelectAnchor(a)}
              className={`font-mono text-[10.5px] pb-0.5 border-b cursor-pointer transition-colors ${
                isActive
                  ? 'text-[#f2eef9]'
                  : 'text-[#9f96b0] border-transparent hover:text-[#eae5f2]'
              }`}
              style={isActive ? { borderColor: theme.accentHex } : undefined}
            >
              {a.label}
            </button>
          );
        })}
      </div>

      {/* District-specific functional interface bay */}
      <div className={`px-4 sm:px-6 py-4 ${focusedExpanded ? 'flex-1 overflow-y-auto' : 'max-h-[42vh] overflow-y-auto'}`}>
        {renderDistrictSurface()}
      </div>
    </section>
  );
}

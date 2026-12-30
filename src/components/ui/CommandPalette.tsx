import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ArrowRight,
  Bell,
  Compass,
  FolderPlus,
  LayoutDashboard,
  Moon,
  Search,
  Settings,
  Sun,
  Users,
  X,
} from 'lucide-react';
import { apiRequest } from '../../services/api';
import { useTheme } from '../../app/ThemeContext';
import { useOptionalWorld } from '../../app/WorldContext';
import { useWorldAvailability } from '../../hooks/useWorldAvailability';
import { useSpatial } from '../../app/SpatialContext';
import { escapeArbiter } from '../../lib/inputArbitration';
import { readSavedExperiencePreference, type CapabilityId } from '../../lib/ecosystem';
import { NOCTURNE_PLACES } from '../../lib/nocturneNavigation';
import {
  resolveDynamicRouteWithContext,
  searchEndpointRooms,
} from '../../lib/nocturneEndpointRegistry';
import {
  NOCTURNE_MASTERPLAN_TRAVEL_EVENT,
  NOCTURNE_POINTER_LOCK_EVENT,
  NOCTURNE_ROOM_TRAVEL_EVENT,
} from '../../lib/nocturneEvents';
import type { SearchResults } from '../../types/domain';

interface PaletteItem {
  id: string;
  label: string;
  subtitle: string;
  path?: string;
  action?: () => void;
  group: string;
  capabilityId?: CapabilityId;
}

interface ExtensionSearchHit {
  id: string;
  slug: string;
  name: string;
  summary: string;
  kind: string;
  latestVersion: string;
  qualificationStatus: string;
}

const STATIC_COMMANDS: PaletteItem[] = [
  { id: 'cmd-discover', label: 'Explore Projects', subtitle: 'Browse ideas, active builds, and established repos', path: '/discover', group: 'Navigate', capabilityId: 'projects' },
  { id: 'cmd-dashboard', label: 'Dashboard', subtitle: 'Tasks, invitations, saved projects, and daily focus', path: '/dashboard', group: 'Navigate', capabilityId: 'projects' },
  { id: 'cmd-create', label: 'Start a Project', subtitle: 'Launch a new idea or link an existing repository', path: '/projects/create', group: 'Actions', capabilityId: 'projects' },
  { id: 'cmd-extensions', label: 'Extensions & Creator Tools', subtitle: 'Browse declarative templates, widgets, themes, and Nysor packs', path: '/extensions', group: 'Ecosystem', capabilityId: 'extensions' },
  { id: 'cmd-credits', label: 'Draftwork Points Wallet', subtitle: 'Universal DP balance, reward policies, and spend catalog', path: '/wallet', group: 'Ecosystem', capabilityId: 'credits' },
  { id: 'cmd-cloud', label: 'Draftwork Cloud', subtitle: 'Linux-first dev container & remote desktop control plane with cost guardrails', path: '/cloud', group: 'Ecosystem', capabilityId: 'cloud' },
  { id: 'cmd-gaming', label: 'Draftwork Gaming Hub', subtitle: 'Missions, quests, team challenges, seasonal events, and contextual leaderboards', path: '/gaming', group: 'Ecosystem' },
  { id: 'cmd-nysor-lobby', label: 'Nysor Ranked Contributor Lobby', subtitle: 'Progress Recruit to Steward, specialize, decompose quests, and join rank rooms', path: '/nysor', group: 'Ecosystem' },
  { id: 'cmd-gaming-nysor', label: 'Nysor Contribution Missions', subtitle: 'Independent challenges for cold-owl/project-nysor graphs, Dissolvers, and docs', path: '/gaming?track=nysor', group: 'Ecosystem' },
  { id: 'cmd-achievements', label: 'Achievements & Progression', subtitle: 'Evidence-backed milestones across building, collaboration, and learning', path: '/achievements', group: 'Ecosystem' },
  { id: 'cmd-services', label: 'Services & Scoped Orders', subtitle: 'Find developer services, manage inquiries, and leave reviews', path: '/services', group: 'Ecosystem', capabilityId: 'services' },
  { id: 'cmd-opportunities', label: 'Opportunities & Talent', subtitle: 'Open engineering roles and opt-in talent discovery', path: '/opportunities', group: 'Ecosystem', capabilityId: 'opportunities' },
  { id: 'cmd-organizations', label: 'Organizations', subtitle: 'Teams, project portfolios, and announcements', path: '/organizations', group: 'Ecosystem', capabilityId: 'organizations' },
  { id: 'cmd-mentorship', label: 'Learn & Mentorship', subtitle: 'Find mentors, learning plans, and technical guides', path: '/mentorship', group: 'Ecosystem', capabilityId: 'mentorship' },
  { id: 'cmd-network', label: 'Draftwork Network', subtitle: 'Find your people, explainable matches, and communities', path: '/network', group: 'Network', capabilityId: 'network' },
  { id: 'cmd-network-people', label: 'Discover People', subtitle: 'Match by shared interests, goals, or complementary skills', path: '/network?tab=discover', group: 'Network', capabilityId: 'network' },
  { id: 'cmd-network-messages', label: 'Direct & Group Messages', subtitle: 'Private conversations with reactions, pins, and search', path: '/network?tab=messages', group: 'Network', capabilityId: 'network' },
  { id: 'cmd-network-spaces', label: 'Community Spaces', subtitle: 'Topic, research, project, and hobby channels', path: '/network?tab=spaces', group: 'Network', capabilityId: 'network' },
  { id: 'cmd-network-events', label: 'Networking Events', subtitle: 'Meetups, workshops, study groups, and hackathons', path: '/network?tab=events', group: 'Network', capabilityId: 'network' },
  { id: 'cmd-community', label: 'Community', subtitle: 'Discussions, questions, and topic channels', path: '/community', group: 'Navigate' },
  { id: 'cmd-ecosystem', label: 'Ecosystem & Modularity', subtitle: 'Customize your Experience Profile, optional modules, and AI mode', path: '/ecosystem', group: 'Preferences' },
  { id: 'cmd-assistant', label: 'AI Assistant (optional)', subtitle: 'User-controlled assistant and explicit authorization modes', path: '/assistant', group: 'Tools', capabilityId: 'ai_assistant' },
  { id: 'cmd-search', label: 'Full Search Page', subtitle: 'Search projects, people, discussions, and extensions', path: '/search', group: 'Navigate' },
  { id: 'cmd-notifications', label: 'Notifications', subtitle: 'Grouped updates and alert preferences', path: '/notifications', group: 'Navigate' },
  { id: 'cmd-settings', label: 'Account & Settings', subtitle: 'Security, privacy, API keys, and connected services', path: '/settings', group: 'Preferences' },
  { id: 'cmd-admin', label: 'Admin & Operations', subtitle: 'Aggregate platform metrics, restrictions, and notices', path: '/admin', group: 'Operations' },
];

function isEditableTarget(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false;
  const tag = target.tagName.toLowerCase();
  return tag === 'input' || tag === 'textarea' || tag === 'select' || target.isContentEditable;
}

export function CommandPalette() {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [remote, setRemote] = useState<SearchResults | null>(null);
  const [extHits, setExtHits] = useState<ExtensionSearchHit[]>([]);
  const [loading, setLoading] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const previousFocusRef = useRef<HTMLElement | null>(null);
  const navigate = useNavigate();
  const { theme, toggleTheme } = useTheme();
  const world = useOptionalWorld();
  const worldEligible = useWorldAvailability().eligible;
  const { cycleTimeOfDay, updateRenderSettings } = useSpatial();

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        if (!open && isEditableTarget(e.target)) return;
        e.preventDefault();
        setOpen((prev) => {
          if (!prev && document.activeElement instanceof HTMLElement) {
            previousFocusRef.current = document.activeElement;
          }
          return !prev;
        });
      } else if (!open && e.key === '/' && !e.shiftKey && !e.metaKey && !e.ctrlKey && !e.altKey && !isEditableTarget(e.target)) {
        e.preventDefault();
        if (document.activeElement instanceof HTMLElement) {
          previousFocusRef.current = document.activeElement;
        }
        setOpen(true);
      }
    };
    const onOpenEvent = () => {
      if (document.activeElement instanceof HTMLElement) {
        previousFocusRef.current = document.activeElement;
      }
      setOpen(true);
    };
    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('draftwork:open-palette', onOpenEvent);
    const unregisterEscape = open
      ? escapeArbiter.register({
          id: 'command-palette',
          priority: 'command-palette',
          allowInEditable: true,
          handle: () => {
            setOpen(false);
            return true;
          },
        })
      : null;
    return () => {
      unregisterEscape?.();
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('draftwork:open-palette', onOpenEvent);
    };
  }, [open]);

  useEffect(() => {
    if (open) {
      setActiveIndex(0);
      window.setTimeout(() => inputRef.current?.focus(), 0);
    } else {
      setQuery('');
      setRemote(null);
      setExtHits([]);
      if (previousFocusRef.current) {
        previousFocusRef.current.focus();
        previousFocusRef.current = null;
      }
    }
  }, [open]);

  useEffect(() => {
    if (!open || query.trim().length < 2) {
      setRemote(null);
      setExtHits([]);
      return;
    }
    let cancelled = false;
    const timer = window.setTimeout(async () => {
      setLoading(true);
      try {
        const q = encodeURIComponent(query.trim());
        const [searchRes, extRes] = await Promise.all([
          apiRequest<SearchResults>(`/api/search?q=${q}`).catch(() => null),
          apiRequest<{ extensions: ExtensionSearchHit[] }>(`/api/extensions?q=${q}`).catch(() => null),
        ]);
        if (!cancelled) {
          setRemote(searchRes);
          setExtHits(extRes?.extensions ?? []);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }, 180);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [open, query]);

  const items = useMemo<PaletteItem[]>(() => {
    const q = query.trim().toLowerCase();
    const pref = readSavedExperiencePreference();
    const enabled = new Set<CapabilityId>(pref.enabledCapabilities);

    const themeAction: PaletteItem = {
      id: 'act-theme',
      label: theme === 'dark' ? 'Switch to Light Theme' : 'Switch to Dark Theme',
      subtitle: 'Update visual appearance across Draftwork',
      action: () => toggleTheme(),
      group: 'Quick action',
    };

    const placeCommands: PaletteItem[] = NOCTURNE_PLACES.map((place) => ({
      id: `place-${place.id}`,
      label: place.label,
      subtitle: `${place.purpose} · ${place.worldName}`,
      path: place.route,
      group: 'Place',
    }));

    const roomMatches: PaletteItem[] = q
      ? searchEndpointRooms(q)
          .map((rm) => ({ room: rm, route: resolveDynamicRouteWithContext(rm) }))
          .filter((entry): entry is { room: typeof entry.room; route: string } => entry.route !== null)
          .slice(0, 12)
          .map(({ room: rm, route: targetRoute }) => ({
            id: `room-${rm.roomId}`,
            label: rm.roomName,
            subtitle: `${rm.buildingName} · ${rm.floorLabel} · ${rm.label}`,
            action: () => {
              if (worldEligible) {
                world?.setViewMode('district');
                world?.setWorkspaceMode('explore');
                updateRenderSettings({ cameraMode: 'first-person' });
                window.dispatchEvent(new CustomEvent(NOCTURNE_ROOM_TRAVEL_EVENT, { detail: { roomId: rm.roomId } }));
              } else {
                world?.beginInAppNavigation(targetRoute);
              }
              navigate(targetRoute);
            },
            group: 'Room',
          }))
      : [];

    const recentItems: PaletteItem[] = !q && world?.recentProjects.length
      ? world.recentProjects.slice(0, 3).map((proj) => ({
          id: `recent-${proj.slug}`,
          label: proj.name,
          subtitle: 'Recently opened project',
          path: `/projects/${proj.slug}`,
          group: 'Recent',
        }))
      : [];

    const viewpointActions: PaletteItem[] = worldEligible
      ? [
          ...(world && world.activeDistrict !== 'home'
            ? [
                {
                  id: 'act-focus',
                  label: world.workspaceMode === 'focused' ? 'Switch to Split View' : 'Enter Focus View (F)',
                  subtitle: 'Toggle between full-width workspace and side-by-side 3D view',
                  action: () => world.toggleFocusedWorkspace(),
                  group: 'View',
                },
                {
                  id: 'act-world-step',
                  label: 'Step Outside into 3D World',
                  subtitle: 'Hide the workspace panel and walk the current district plaza',
                  action: () => {
                    world.setViewMode('district');
                    world.setWorkspaceMode('explore');
                    updateRenderSettings({ cameraMode: 'first-person' });
                  },
                  group: 'View',
                },
              ]
            : []),
          {
            id: 'act-atlas',
            label: 'Open Aerial City Atlas',
            subtitle: 'View all 9 districts and transit lines from above',
            action: () => world?.enterOverview(),
            group: 'View',
          },
          {
            id: 'act-walk-cn',
            label: 'Walk Central Nexus Plaza',
            subtitle: 'Visit the central civic hall and maglev station',
            action: () => {
              world?.setViewMode('district');
              world?.setWorkspaceMode('explore');
              updateRenderSettings({ cameraMode: 'first-person' });
              window.dispatchEvent(
                new CustomEvent(NOCTURNE_MASTERPLAN_TRAVEL_EVENT, { detail: { districtId: 'central-nexus' } }),
              );
              navigate('/');
            },
            group: 'View',
          },
          {
            id: 'act-lighting',
            label: 'Cycle World Lighting',
            subtitle: 'Switch between Day, Evening, and Night atmosphere',
            action: () => cycleTimeOfDay(),
            group: 'View',
          },
        ]
      : [];

    const freeLookAction: PaletteItem | null = worldEligible
      ? {
          id: 'act-freelook',
          label: 'Toggle Free-Look Camera (L)',
          subtitle: 'Lock cursor to look around the 3D environment',
          action: () => window.dispatchEvent(new CustomEvent(NOCTURNE_POINTER_LOCK_EVENT)),
          group: 'View',
        }
      : null;

    const allStatic = [
      ...recentItems,
      ...placeCommands,
      ...STATIC_COMMANDS,
      ...viewpointActions,
      ...(freeLookAction ? [freeLookAction] : []),
      themeAction,
    ];
    const filteredStatic = allStatic
      .filter((c) => !q || `${c.label} ${c.subtitle} ${c.group}`.toLowerCase().includes(q))
      .sort((a, b) => {
        if (q) return 0;
        const aRank = a.group === 'Recent' ? 0 : a.group === 'Place' ? 1 : a.capabilityId && enabled.has(a.capabilityId) ? 2 : 3;
        const bRank = b.group === 'Recent' ? 0 : b.group === 'Place' ? 1 : b.capabilityId && enabled.has(b.capabilityId) ? 2 : 3;
        return aRank - bRank;
      });

    const dynamic: PaletteItem[] = [];
    if (remote) {
      for (const p of remote.projects.slice(0, 4)) {
        dynamic.push({
          id: `proj-${p.id}`,
          label: p.name,
          subtitle: p.shortDescription,
          path: `/projects/${p.slug}`,
          group: 'Project',
        });
      }
      for (const u of remote.users.slice(0, 3)) {
        dynamic.push({
          id: `usr-${u.id}`,
          label: `${u.displayName} (@${u.username})`,
          subtitle: u.bio || 'Developer profile',
          path: `/u/${u.username}`,
          group: 'Person',
        });
      }
      for (const d of remote.discussions.slice(0, 3)) {
        dynamic.push({
          id: `disc-${d.id}`,
          label: d.title,
          subtitle: `Discussion in ${d.projectName}`,
          path: `/projects/${d.projectSlug}?tab=discussions`,
          group: 'Discussion',
        });
      }
    }
    for (const ext of extHits.slice(0, 4)) {
      dynamic.push({
        id: `ext-${ext.id}`,
        label: ext.name,
        subtitle: `${ext.summary} (v${ext.latestVersion} · ${ext.qualificationStatus})`,
        path: '/extensions',
        group: 'Extension',
      });
    }
    return [...filteredStatic, ...roomMatches, ...dynamic];
  }, [query, remote, extHits, theme, toggleTheme, world, worldEligible, cycleTimeOfDay, updateRenderSettings, navigate]);

  const runItem = (item: PaletteItem | undefined) => {
    if (!item) return;
    setOpen(false);
    if (item.action) item.action();
    else if (item.path) navigate(item.path);
  };

  if (!open) return null;

  const activeItem = items[activeIndex];

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/50 px-4 pt-16 sm:pt-24"
      role="dialog"
      aria-modal="true"
      aria-label="Quick jump palette"
      onClick={() => setOpen(false)}
    >
      <div
        className="w-full max-w-xl border border-line-strong border-t-2 border-t-accent bg-surface shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2 border-b border-line px-3 py-2.5">
          <Search className="w-4 h-4 text-ink-muted shrink-0" aria-hidden="true" />
          <input
            ref={inputRef}
            type="text"
            role="combobox"
            aria-expanded="true"
            aria-controls="command-palette-listbox"
            aria-activedescendant={activeItem ? `cmd-opt-${activeItem.id}` : undefined}
            aria-autocomplete="list"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setActiveIndex(0);
            }}
            onKeyDown={(e) => {
              if (e.key === 'ArrowDown') {
                e.preventDefault();
                setActiveIndex((prev) => (items.length ? (prev + 1) % items.length : 0));
              } else if (e.key === 'ArrowUp') {
                e.preventDefault();
                setActiveIndex((prev) => (items.length ? (prev - 1 + items.length) % items.length : 0));
              } else if (e.key === 'Enter') {
                e.preventDefault();
                runItem(items[activeIndex]);
              }
            }}
            placeholder="Jump to a page, project, person, extension, or action…"
            className="flex-1 bg-transparent text-sm text-ink placeholder:text-ink-muted focus:outline-none"
            aria-label="Search commands, pages, projects, people, and extensions"
          />
          <button
            type="button"
            onClick={() => setOpen(false)}
            className="p-1 text-ink-muted hover:text-ink cursor-pointer"
            aria-label="Close quick jump palette"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div
          id="command-palette-listbox"
          role="listbox"
          aria-label="Quick jump results"
          className="max-h-80 overflow-y-auto divide-y divide-line"
        >
          {loading ? (
            <p className="px-4 py-3 text-xs text-ink-muted">Searching ecosystem…</p>
          ) : null}
          {!loading && items.length === 0 ? (
            <p className="px-4 py-6 text-sm text-ink-muted text-center">No matching commands or records.</p>
          ) : (
            items.map((item, idx) => (
              <button
                key={item.id}
                id={`cmd-opt-${item.id}`}
                role="option"
                aria-selected={idx === activeIndex}
                type="button"
                onMouseEnter={() => setActiveIndex(idx)}
                onClick={() => runItem(item)}
                className={`w-full flex items-center justify-between gap-3 px-4 py-2.5 text-left transition-colors cursor-pointer ${
                  idx === activeIndex ? 'bg-canvas-subtle' : 'bg-surface hover:bg-canvas-subtle'
                }`}
              >
                <div className="min-w-0 flex items-center gap-2.5">
                  <span className="text-ink-muted shrink-0" aria-hidden="true">
                    {item.id === 'act-theme' ? (theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />) :
                     item.path === '/discover' ? <Compass className="w-4 h-4" /> :
                     item.path === '/projects/create' ? <FolderPlus className="w-4 h-4" /> :
                     item.path === '/dashboard' ? <LayoutDashboard className="w-4 h-4" /> :
                     item.path === '/community' ? <Users className="w-4 h-4" /> :
                     item.path === '/notifications' ? <Bell className="w-4 h-4" /> :
                     item.path === '/settings' ? <Settings className="w-4 h-4" /> :
                     <ArrowRight className="w-4 h-4" />}
                  </span>
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-ink truncate">{item.label}</p>
                    <p className="text-xs text-ink-muted truncate">{item.subtitle}</p>
                  </div>
                </div>
                <span className="text-[11px] text-ink-muted shrink-0">
                  {item.group}
                </span>
              </button>
            ))
          )}
        </div>

        <div className="flex items-center justify-between border-t border-line bg-canvas-subtle px-3 py-1.5 text-[11px] text-ink-muted">
          <span>Use arrow keys and Enter to open</span>
          <span className="font-mono">Esc to close · Ctrl/⌘K or /</span>
        </div>
      </div>
    </div>
  );
}

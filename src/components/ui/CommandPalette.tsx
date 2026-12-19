import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowRight, Bell, Compass, FolderPlus, LayoutDashboard, Search, Settings, Users, X } from 'lucide-react';
import { apiRequest } from '../../services/api';
import type { SearchResults } from '../../types/domain';

interface PaletteItem {
  id: string;
  label: string;
  subtitle: string;
  path: string;
  group: string;
}

const STATIC_COMMANDS: PaletteItem[] = [
  { id: 'cmd-discover', label: 'Discover Projects', subtitle: 'Browse ideas, active builds, and established repos', path: '/discover', group: 'Navigate' },
  { id: 'cmd-network', label: 'Draftwork Network', subtitle: 'Find your people, explainable matches, and communities', path: '/network', group: 'Network' },
  { id: 'cmd-network-people', label: 'Discover People', subtitle: 'Match by shared interests, goals, or complementary skills', path: '/network?tab=discover', group: 'Network' },
  { id: 'cmd-network-messages', label: 'Direct & Group Messages', subtitle: 'Private conversations with reactions, pins, and search', path: '/network?tab=messages', group: 'Network' },
  { id: 'cmd-network-spaces', label: 'Community Spaces', subtitle: 'Topic, research, project, and hobby channels', path: '/network?tab=spaces', group: 'Network' },
  { id: 'cmd-network-events', label: 'Networking Events', subtitle: 'Meetups, workshops, study groups, and hackathons', path: '/network?tab=events', group: 'Network' },
  { id: 'cmd-create', label: 'Start a Project', subtitle: 'Launch a new idea or link an existing repository', path: '/projects/create', group: 'Actions' },
  { id: 'cmd-dashboard', label: 'Dashboard', subtitle: 'Pending invitations, tasks, and followed projects', path: '/dashboard', group: 'Navigate' },
  { id: 'cmd-community', label: 'Community', subtitle: 'Discussions, questions, and topic channels', path: '/community', group: 'Navigate' },
  { id: 'cmd-mentorship', label: 'Mentorship & Learning', subtitle: 'Find mentors, learning plans, and technical guides', path: '/mentorship', group: 'Ecosystem' },
  { id: 'cmd-organizations', label: 'Organizations', subtitle: 'Teams, project portfolios, and announcements', path: '/organizations', group: 'Ecosystem' },
  { id: 'cmd-opportunities', label: 'Opportunities & Talent', subtitle: 'Open engineering roles and consent-based talent discovery', path: '/opportunities', group: 'Ecosystem' },
  { id: 'cmd-assistant', label: 'AI Assistant', subtitle: 'Provider-independent engineering assistant and authorization', path: '/assistant', group: 'Tools' },
  { id: 'cmd-admin', label: 'Admin & Operations', subtitle: 'Aggregate platform metrics, restrictions, and notices', path: '/admin', group: 'Operations' },
  { id: 'cmd-notifications', label: 'Notifications', subtitle: 'Grouped updates and alert preferences', path: '/notifications', group: 'Navigate' },
  { id: 'cmd-search', label: 'Full Search Page', subtitle: 'Search projects, developers, and discussions', path: '/search', group: 'Navigate' },
  { id: 'cmd-settings', label: 'Account & Preferences', subtitle: 'Privacy, API keys, export, and moderation', path: '/settings', group: 'Actions' },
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
  const [loading, setLoading] = useState(false);
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const navigate = useNavigate();

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        // Avoid hijacking keyboard shortcut while user is actively editing a field unless palette is already open
        if (!open && isEditableTarget(e.target)) return;
        e.preventDefault();
        setOpen((prev) => !prev);
      } else if (e.key === 'Escape' && open) {
        e.preventDefault();
        setOpen(false);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open]);

  useEffect(() => {
    if (open) {
      setActiveIndex(0);
      window.setTimeout(() => inputRef.current?.focus(), 0);
    } else {
      setQuery('');
      setRemote(null);
    }
  }, [open]);

  useEffect(() => {
    if (!open || query.trim().length < 2) {
      setRemote(null);
      return;
    }
    const timer = window.setTimeout(async () => {
      setLoading(true);
      try {
        const res = await apiRequest<SearchResults>(`/api/search?q=${encodeURIComponent(query.trim())}`);
        setRemote(res);
      } catch {
        setRemote(null);
      } finally {
        setLoading(false);
      }
    }, 180);
    return () => window.clearTimeout(timer);
  }, [open, query]);

  const items = useMemo<PaletteItem[]>(() => {
    const q = query.trim().toLowerCase();
    const filteredStatic = STATIC_COMMANDS.filter(
      (c) => !q || `${c.label} ${c.subtitle}`.toLowerCase().includes(q)
    );
    const dynamic: PaletteItem[] = [];
    if (remote) {
      for (const p of remote.projects.slice(0, 4)) {
        dynamic.push({
          id: `proj-${p.id}`,
          label: p.name,
          subtitle: p.shortDescription,
          path: `/projects/${p.slug}`,
          group: 'Projects',
        });
      }
      for (const u of remote.users.slice(0, 3)) {
        dynamic.push({
          id: `usr-${u.id}`,
          label: `${u.displayName} (@${u.username})`,
          subtitle: u.bio || 'Developer profile',
          path: `/u/${u.username}`,
          group: 'Developers',
        });
      }
      for (const d of remote.discussions.slice(0, 3)) {
        dynamic.push({
          id: `disc-${d.id}`,
          label: d.title,
          subtitle: `Discussion in ${d.projectName}`,
          path: `/projects/${d.projectSlug}?tab=discussions`,
          group: 'Discussions',
        });
      }
    }
    return [...filteredStatic, ...dynamic];
  }, [query, remote]);

  const runItem = (item: PaletteItem | undefined) => {
    if (!item) return;
    setOpen(false);
    navigate(item.path);
  };

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/50 px-4 pt-16 sm:pt-24"
      role="dialog"
      aria-modal="true"
      aria-label="Command palette"
      onClick={() => setOpen(false)}
    >
      <div
        className="w-full max-w-xl rounded-lg border border-line-strong bg-surface shadow-xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2 border-b border-line px-3 py-2.5">
          <Search className="w-4 h-4 text-ink-muted shrink-0" aria-hidden="true" />
          <input
            ref={inputRef}
            type="text"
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
            placeholder="Jump to a page, project, developer, or action…"
            className="flex-1 bg-transparent text-sm text-ink placeholder:text-ink-muted focus:outline-none"
            aria-label="Command search"
          />
          <button
            type="button"
            onClick={() => setOpen(false)}
            className="p-1 text-ink-muted hover:text-ink"
            aria-label="Close command palette"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="max-h-80 overflow-y-auto divide-y divide-line">
          {loading ? (
            <p className="px-4 py-3 text-xs text-ink-muted">Searching workspace…</p>
          ) : null}
          {!loading && items.length === 0 ? (
            <p className="px-4 py-6 text-sm text-ink-muted text-center">No matching commands or records.</p>
          ) : (
            items.map((item, idx) => (
              <button
                key={item.id}
                type="button"
                onMouseEnter={() => setActiveIndex(idx)}
                onClick={() => runItem(item)}
                className={`w-full flex items-center justify-between gap-3 px-4 py-2.5 text-left transition-colors ${
                  idx === activeIndex ? 'bg-canvas-subtle' : 'bg-surface hover:bg-canvas-subtle'
                }`}
              >
                <div className="min-w-0 flex items-center gap-2.5">
                  <span className="text-ink-muted shrink-0" aria-hidden="true">
                    {item.path === '/discover' ? <Compass className="w-4 h-4" /> :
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
                <span className="text-[10px] font-mono uppercase tracking-wider text-ink-muted shrink-0">
                  {item.group}
                </span>
              </button>
            ))
          )}
        </div>

        <div className="flex items-center justify-between border-t border-line bg-canvas-subtle px-3 py-1.5 text-[11px] text-ink-muted">
          <span>Use ↑↓ and Enter to open</span>
          <span className="font-mono">Esc to close · ⌘K / Ctrl+K</span>
        </div>
      </div>
    </div>
  );
}

import { Suspense, lazy, memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  ArrowLeft,
  ArrowLeftRight,
  ArrowUpRight,
  ChevronDown,
  ChevronRight,
  Compass,
  DoorOpen,
  Moon,
  MoreHorizontal,
  Plus,
  Search,
  Settings,
  SlidersHorizontal,
  Star,
  Sun,
  User,
  Users,
  X,
} from 'lucide-react';
import { useAuthUser } from '../../app/AuthContext';
import { usePersonalizationTopBar } from '../../app/PersonalizationContext';
import { useRealtimeTopBar } from '../../app/RealtimeContext';
import { useSpatialSettingsActions } from '../../app/SpatialContext';
import { useTheme } from '../../app/ThemeContext';
import { escapeArbiter } from '../../lib/inputArbitration';
import { useWorldTopBar } from '../../app/WorldContext';
import { useWorldAvailability } from '../../hooks/useWorldAvailability';
import { apiRequest } from '../../services/api';
import type { SearchResults } from '../../types/domain';
import {
  DISTRICT_INK_ACCENTS,
  SPATIAL_DEPTH_LAYERS,
  resolveArtifactForRoute,
} from '../../lib/illustratedSpatialSystem';
import {
  ARCHIVE_DOCUMENT_LINKS,
  NOCTURNE_PLACES,
  resolveHeaderRouteLabel,
} from '../../lib/nocturneNavigation';
import {
  getEndpointRoomByRoomId,
  getEndpointRoomsByDistrict,
  resolveDynamicRouteWithContext,
  searchEndpointRooms,
  type DynamicRouteContext,
} from '../../lib/nocturneEndpointRegistry';
import type { MasterplanDistrictId } from '../../lib/nocturneMasterplan';
import {
  getNextPinnedWorkstation,
  type WorkstationSwitchDirection,
} from '../../lib/workstationSwitcher';
import { NOCTURNE_HOME_ROAM_EVENT } from '../../lib/nocturneEvents';
import {
  isPhysicalSearchResult,
  queryUnifiedWorld,
  type UnifiedSearchResult,
} from '../../lib/unifiedSearch';
import {
  getShortcutHint,
  isMacPlatform,
  matchShortcutEvent,
  readDisabledShortcutIds,
  readRecentLocationIds,
  recordRecentLocationId,
} from '../../lib/worldShortcutRegistry';
const SpatialSettingsPanel = lazy(() =>
  import('../settings/SpatialSettingsPanel').then((module) => ({ default: module.SpatialSettingsPanel })),
);
import { IllustratedSketchEmblem } from './IllustratedSketchEmblem';

interface ExtensionSearchHit {
  id: string;
  name: string;
  summary: string;
  latestVersion: string;
  qualificationStatus: string;
}

/**
 * UNIFIED SINGLE-BAR GLOBAL NAVIGATION
 *
 * Simplified daily-work chrome strictly organized into:
 *   1. Left: contextual Back + Brand + Current Location trigger (opens directory).
 *   2. Center: ONE universal search/location entry point (`⌘K` / `/`) that drives
 *      both the quick command dropdown and the full location directory filter.
 *   3. Right: Work/World mode switch, one-click pinned workstation switch,
 *      People, and progressive-disclosure Utilities menu (Pin, Theme, Display, Account).
 */
function UnifiedTopBarComponent() {
  const navigate = useNavigate();
  const { pathname, search } = useLocation();
  const user = useAuthUser();
  const { prefs, isFavorite, toggleFavorite } = usePersonalizationTopBar();
  const { onlineCount, status: realtimeStatus } = useRealtimeTopBar();
  const { theme, toggleTheme } = useTheme();
  const { updateRenderSettings } = useSpatialSettingsActions();
  const {
    location: spatialLocation,
    previousContext,
    returnToPreviousContext,
    recentProjects,
    beginInAppNavigation,
    beginWorldTravel,
    travelToPhysicalDestination,
    experienceMode,
    lastWorkRoute,
    enterWorld,
    openWork,
  } = useWorldTopBar();
  const worldEligible = useWorldAvailability().eligible;

  const [query, setQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [mobileSearchOpen, setMobileSearchOpen] = useState(false);
  const [activeResultIdx, setActiveResultIdx] = useState(0);
  const [remote, setRemote] = useState<SearchResults | null>(null);
  const [extHits, setExtHits] = useState<ExtensionSearchHit[]>([]);
  const [loadingRemote, setLoadingRemote] = useState(false);

  const [switcherOpen, setSwitcherOpen] = useState(false);
  const [expandedDistrictId, setExpandedDistrictId] = useState<MasterplanDistrictId | null>(null);
  const [moreOpen, setMoreOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [disabledShortcuts, setDisabledShortcuts] = useState<Set<string>>(() =>
    readDisabledShortcutIds(),
  );
  const [recentRoomIds, setRecentRoomIds] = useState<string[]>(() => readRecentLocationIds());
  const isMac = useMemo(() => isMacPlatform(), []);

  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const mobileSearchInputRef = useRef<HTMLInputElement | null>(null);
  const searchWrapRef = useRef<HTMLDivElement | null>(null);
  const moreWrapRef = useRef<HTMLDivElement | null>(null);
  const moreButtonRef = useRef<HTMLButtonElement | null>(null);
  const switcherButtonRef = useRef<HTMLButtonElement | null>(null);

  useEffect(() => {
    const onShortcutsChanged = () => setDisabledShortcuts(readDisabledShortcutIds());
    window.addEventListener('draftwork:shortcuts-changed', onShortcutsChanged);
    return () => window.removeEventListener('draftwork:shortcuts-changed', onShortcutsChanged);
  }, []);

  useEffect(() => {
    if (!worldEligible && settingsOpen) {
      setSettingsOpen(false);
    }
  }, [worldEligible, settingsOpen]);

  const isHomeRoute = spatialLocation.isHome;
  const currentPlace = spatialLocation.place;
  const currentRoom = spatialLocation.room;
  const routeLabel = resolveHeaderRouteLabel(pathname, search);
  const routeArtifact = useMemo(() => resolveArtifactForRoute(pathname), [pathname]);
  const accentColor =
    theme === 'dark'
      ? DISTRICT_INK_ACCENTS[currentPlace.id].dark
      : DISTRICT_INK_ACCENTS[currentPlace.id].light;

  const focusPrimarySearch = useCallback(() => {
    setSwitcherOpen(false);
    setSettingsOpen(false);
    setMoreOpen(false);
    if (typeof window !== 'undefined' && window.innerWidth < 640) {
      setMobileSearchOpen(true);
      setSearchOpen(true);
      window.requestAnimationFrame(() => {
        mobileSearchInputRef.current?.focus();
        mobileSearchInputRef.current?.select();
      });
    } else {
      setSearchOpen(true);
      searchInputRef.current?.focus();
      searchInputRef.current?.select();
    }
  }, []);

  // Global keyboard shortcuts (authoritative registry) + escape arbitration + outside click dismissal
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (matchShortcutEvent('global.search.palette', e, { disabledIds: disabledShortcuts })) {
        e.preventDefault();
        focusPrimarySearch();
      } else if (matchShortcutEvent('global.search.slash', e, { disabledIds: disabledShortcuts })) {
        e.preventDefault();
        focusPrimarySearch();
      }
    };

    const onOpenPalette = () => {
      focusPrimarySearch();
    };

    const onOpenLocations = () => {
      setSearchOpen(false);
      setMobileSearchOpen(false);
      setMoreOpen(false);
      setSettingsOpen(false);
      setSwitcherOpen(true);
    };

    const onClickOutside = (e: MouseEvent) => {
      const node = e.target as Node;
      if (searchWrapRef.current && !searchWrapRef.current.contains(node)) {
        setSearchOpen(false);
      }
      if (moreWrapRef.current && !moreWrapRef.current.contains(node)) {
        setMoreOpen(false);
      }
    };

    const cleanups: Array<() => void> = [];
    if (searchOpen || mobileSearchOpen) {
      cleanups.push(
        escapeArbiter.register({
          id: 'unified-topbar-search',
          priority: 'command-palette',
          allowInEditable: true,
          handle: () => {
            setSearchOpen(false);
            setMobileSearchOpen(false);
            searchInputRef.current?.blur();
            mobileSearchInputRef.current?.blur();
            return true;
          },
        }),
      );
    }
    if (moreOpen || switcherOpen || settingsOpen) {
      cleanups.push(
        escapeArbiter.register({
          id: 'unified-topbar-popover',
          priority: 'hud-control',
          handle: () => {
            if (moreOpen) {
              setMoreOpen(false);
              moreButtonRef.current?.focus();
              return true;
            }
            if (settingsOpen) {
              setSettingsOpen(false);
              moreButtonRef.current?.focus();
              return true;
            }
            if (switcherOpen) {
              setSwitcherOpen(false);
              switcherButtonRef.current?.focus();
              return true;
            }
            return false;
          },
        }),
      );
    }

    window.addEventListener('keydown', onKeyDown);
    window.addEventListener('draftwork:open-palette', onOpenPalette);
    window.addEventListener('draftwork:open-locations', onOpenLocations);
    document.addEventListener('mousedown', onClickOutside);
    return () => {
      for (const cleanup of cleanups) cleanup();
      window.removeEventListener('keydown', onKeyDown);
      window.removeEventListener('draftwork:open-palette', onOpenPalette);
      window.removeEventListener('draftwork:open-locations', onOpenLocations);
      document.removeEventListener('mousedown', onClickOutside);
    };
  }, [searchOpen, mobileSearchOpen, switcherOpen, settingsOpen, moreOpen, disabledShortcuts, focusPrimarySearch]);

  // Query live backend search only when user types 2+ chars
  useEffect(() => {
    const trimmed = query.trim();
    if ((!searchOpen && !switcherOpen) || trimmed.length < 2) {
      setRemote(null);
      setExtHits([]);
      setLoadingRemote(false);
      return;
    }
    let cancelled = false;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setLoadingRemote(true);
      try {
        const q = encodeURIComponent(trimmed);
        const requestOptions: RequestInit = { signal: controller.signal };
        const [searchRes, extRes] = await Promise.all([
          apiRequest<SearchResults>(`/api/search?q=${q}`, requestOptions).catch(() => null),
          apiRequest<{ extensions: ExtensionSearchHit[] }>(`/api/extensions?q=${q}`, requestOptions).catch(() => null),
        ]);
        if (!cancelled) {
          setRemote(searchRes);
          setExtHits(extRes?.extensions ?? []);
        }
      } finally {
        if (!cancelled) setLoadingRemote(false);
      }
    }, 180);
    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      controller.abort();
      setLoadingRemote(false);
    };
  }, [query, searchOpen, switcherOpen]);

  const searchResults = useMemo<UnifiedSearchResult[]>(() => {
    const localHits = queryUnifiedWorld(query, 14);
    const dynamicHits: UnifiedSearchResult[] = [];
    if (remote) {
      for (const p of remote.projects.slice(0, 4)) {
        dynamicHits.push({
          id: `proj-${p.id}`,
          label: p.name,
          subtitle: p.shortDescription,
          group: 'Project',
          route: `/projects/${p.slug}`,
          districtId: 'project-district',
        });
      }
      for (const u of remote.users.slice(0, 3)) {
        dynamicHits.push({
          id: `usr-${u.id}`,
          label: `${u.displayName} (@${u.username})`,
          subtitle: u.bio || 'Developer profile',
          group: 'Person',
          route: `/u/${u.username}`,
          districtId: 'commons',
        });
      }
      for (const d of remote.discussions.slice(0, 3)) {
        dynamicHits.push({
          id: `disc-${d.id}`,
          label: d.title,
          subtitle: `Discussion in ${d.projectName}`,
          group: 'Discussion',
          route: `/projects/${d.projectSlug}?tab=discussions`,
          districtId: 'project-district',
        });
      }
    }
    for (const ext of extHits.slice(0, 3)) {
      dynamicHits.push({
        id: `ext-${ext.id}`,
        label: ext.name,
        subtitle: `${ext.summary} (v${ext.latestVersion} · ${ext.qualificationStatus})`,
        group: 'Extension',
        route: '/extensions',
        districtId: 'project-district',
      });
    }
    return [...localHits, ...dynamicHits];
  }, [query, remote, extHits]);

  const closeMenusAndClearSearch = useCallback(() => {
    setSearchOpen(false);
    setMobileSearchOpen(false);
    setSwitcherOpen(false);
    setMoreOpen(false);
    setSettingsOpen(false);
    setQuery('');
    searchInputRef.current?.blur();
    mobileSearchInputRef.current?.blur();
  }, []);

  const openPhysicalDestination = useCallback(
    (target: {
      route?: string;
      districtId?: MasterplanDistrictId;
      buildingId?: string;
      roomId?: string;
      mode?: 'room' | 'plaza';
      syncRoute?: boolean;
    }) => {
      closeMenusAndClearSearch();
      if (target.route === '/') {
        window.dispatchEvent(new CustomEvent(NOCTURNE_HOME_ROAM_EVENT, { detail: { active: false } }));
      }
      travelToPhysicalDestination(target);
    },
    [closeMenusAndClearSearch, travelToPhysicalDestination],
  );

  const openAppRoute = useCallback(
    (route: string) => {
      closeMenusAndClearSearch();
      if (route === '/') {
        window.dispatchEvent(new CustomEvent(NOCTURNE_HOME_ROAM_EVENT, { detail: { active: false } }));
        beginWorldTravel('/');
        navigate('/');
        return;
      }
      beginInAppNavigation(route);
      navigate(route);
    },
    [beginInAppNavigation, beginWorldTravel, closeMenusAndClearSearch, navigate],
  );

  const walkDistrictPlaza = useCallback(
    (districtId: MasterplanDistrictId) => {
      closeMenusAndClearSearch();
      if (worldEligible) {
        updateRenderSettings({ cameraMode: 'third-person' });
        if (pathname === '/') {
          window.dispatchEvent(new CustomEvent(NOCTURNE_HOME_ROAM_EVENT, { detail: { active: true } }));
        }
      }
      travelToPhysicalDestination({
        districtId,
        mode: 'plaza',
        syncRoute: false,
      });
    },
    [closeMenusAndClearSearch, pathname, travelToPhysicalDestination, updateRenderSettings, worldEligible],
  );

  const runSearchResult = (item: UnifiedSearchResult | undefined) => {
    if (!item?.route && !item?.roomId) return;
    if (isPhysicalSearchResult(item)) {
      openPhysicalDestination({
        route: item.route,
        districtId: item.districtId,
        buildingId: item.buildingId,
        roomId: item.roomId,
        mode: 'room',
      });
      return;
    }
    if (item.route) {
      openAppRoute(item.route);
    }
  };

  const dynamicRouteContext = useMemo<DynamicRouteContext | undefined>(() => {
    const safeDecode = (raw: string) => {
      try {
        return decodeURIComponent(raw);
      } catch {
        return raw;
      }
    };
    const projectSlug = spatialLocation.projectSlug;
    const orgMatch = /^\/organizations\/([^/]+)\/?$/i.exec(pathname);
    const guildMatch = /^\/guilds\/([^/]+)\/?$/i.exec(pathname);
    const challengeMatch = /^\/challenges\/([^/]+)\/?$/i.exec(pathname);
    const userMatch =
      /^\/u\/([^/]+)(?:\/portfolio)?\/?$/i.exec(pathname) ??
      /^\/portfolio\/([^/]+)\/?$/i.exec(pathname);
    const ctx: DynamicRouteContext = {};
    if (projectSlug) ctx.projectSlug = projectSlug;
    if (orgMatch) ctx.orgSlug = safeDecode(orgMatch[1]);
    if (guildMatch) ctx.guildSlug = safeDecode(guildMatch[1]);
    if (challengeMatch) ctx.challengeSlug = safeDecode(challengeMatch[1]);
    if (userMatch) ctx.username = safeDecode(userMatch[1]);
    return Object.keys(ctx).length > 0 ? ctx : undefined;
  }, [pathname, spatialLocation.projectSlug]);

  // Unified query filters rooms inside the location drawer as well — zero duplicate search bar.
  const switcherRoomMatches = useMemo(() => {
    const q = query.trim();
    if (!q) return [];
    return searchEndpointRooms(q)
      .map((rm) => ({ room: rm, route: resolveDynamicRouteWithContext(rm, dynamicRouteContext) }))
      .filter((entry): entry is { room: typeof entry.room; route: string } => entry.route !== null);
  }, [query, dynamicRouteContext]);

  const favoriteWorkstations = useMemo(
    () =>
      prefs.favoriteRoomIds.flatMap((roomId) => {
        const room = getEndpointRoomByRoomId(roomId);
        if (!room) return [];
        const route = resolveDynamicRouteWithContext(room, dynamicRouteContext);
        return route ? [{ ...room, route }] : [];
      }),
    [prefs.favoriteRoomIds, dynamicRouteContext],
  );

  const switchPinnedWorkstation = useCallback(
    (direction: WorkstationSwitchDirection): boolean => {
      const target = getNextPinnedWorkstation(
        favoriteWorkstations,
        currentRoom.roomId,
        direction,
      );
      if (!target) return false;
      openPhysicalDestination({
        route: target.route,
        districtId: target.districtId,
        buildingId: target.buildingId,
        roomId: target.roomId,
        mode: 'room',
      });
      return true;
    },
    [favoriteWorkstations, currentRoom.roomId, openPhysicalDestination],
  );

  // Track recently visited physical rooms for fast 1-click return inside universal search.
  useEffect(() => {
    if (!currentRoom.roomId || isHomeRoute) return;
    setRecentRoomIds((prev) => {
      if (prev[0] === currentRoom.roomId) return prev;
      return recordRecentLocationId(currentRoom.roomId, prev);
    });
  }, [currentRoom.roomId, isHomeRoute]);

  const recentLocations = useMemo(
    () =>
      recentRoomIds.flatMap((roomId) => {
        if (roomId === currentRoom.roomId) return [];
        const room = getEndpointRoomByRoomId(roomId);
        if (!room) return [];
        const route = resolveDynamicRouteWithContext(room, dynamicRouteContext);
        return route ? [{ ...room, route }] : [];
      }),
    [recentRoomIds, currentRoom.roomId, dynamicRouteContext],
  );

  // Authoritative shortcut-registry binding for switching between pinned physical rooms.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (matchShortcutEvent('global.workstation.next', e, { disabledIds: disabledShortcuts })) {
        if (switchPinnedWorkstation('next')) e.preventDefault();
      } else if (matchShortcutEvent('global.workstation.prev', e, { disabledIds: disabledShortcuts })) {
        if (switchPinnedWorkstation('previous')) e.preventDefault();
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [switchPinnedWorkstation, disabledShortcuts]);

  const nextPinnedWorkstation = getNextPinnedWorkstation(
    favoriteWorkstations,
    currentRoom.roomId,
    'next',
  );
  const nextPinHint = getShortcutHint('global.workstation.next', isMac);
  const searchShortcutHint = getShortcutHint('global.search.palette', isMac);
  const switchWorkstationTitle = nextPinnedWorkstation
    ? `Next workstation: ${nextPinnedWorkstation.workstationLabel} · ${nextPinnedWorkstation.buildingName} (${nextPinHint})`
    : favoriteWorkstations.length > 0
      ? 'Pin another workstation to enable one-click switching'
      : 'Pin workstations from Locations to enable one-click switching';

  const currentPinned = !isHomeRoute && isFavorite(currentRoom.roomId);

  const renderSearchResultsList = () => (
    <div
      id="unified-search-listbox"
      role="listbox"
      aria-label="Search results"
      className="max-h-[65vh] overflow-y-auto bg-canvas border border-[var(--sketch-outline)]/35 shadow-lg divide-y divide-line"
    >
      {!query.trim() && favoriteWorkstations.length > 0 ? (
        <div className="px-3.5 py-2.5 bg-[var(--bg-secondary)]/55" data-testid="search-pinned-workstations">
          <p className="text-[11px] font-semibold text-ink-muted mb-1.5">
            Pinned workstations
          </p>
          <div className="flex flex-wrap gap-x-3 gap-y-1">
            {favoriteWorkstations.map((ws) => (
              <button
                key={ws.roomId}
                type="button"
                onClick={() =>
                  openPhysicalDestination({
                    route: ws.route,
                    districtId: ws.districtId,
                    buildingId: ws.buildingId,
                    roomId: ws.roomId,
                    mode: 'room',
                  })
                }
                className={`min-h-[32px] text-[12px] font-semibold cursor-pointer hover:text-accent ${
                  ws.roomId === currentRoom.roomId ? 'text-accent' : 'text-ink'
                }`}
              >
                {ws.workstationLabel}
              </button>
            ))}
          </div>
        </div>
      ) : null}

      {!query.trim() && recentLocations.length > 0 ? (
        <div className="px-3.5 py-2.5" data-testid="search-recent-locations">
          <p className="text-[11px] font-semibold text-ink-muted mb-1.5">
            Recent locations
          </p>
          <div className="flex flex-wrap gap-x-3 gap-y-1">
            {recentLocations.slice(0, 4).map((loc) => (
              <button
                key={loc.roomId}
                type="button"
                onClick={() =>
                  openPhysicalDestination({
                    route: loc.route,
                    districtId: loc.districtId,
                    buildingId: loc.buildingId,
                    roomId: loc.roomId,
                    mode: 'room',
                  })
                }
                className="min-h-[32px] text-[12px] font-medium text-ink hover:text-accent cursor-pointer"
              >
                {loc.roomName}
              </button>
            ))}
          </div>
        </div>
      ) : null}

      {loadingRemote ? (
        <p className="px-3.5 py-2 font-mono text-[10px] text-ink-muted">
          Searching live records…
        </p>
      ) : null}

      {searchResults.length === 0 ? (
        <p className="px-3.5 py-5 text-xs text-ink-muted text-center">
          No matching locations, rooms, or records.
        </p>
      ) : (
        searchResults.map((item, idx) => (
          <button
            key={item.id}
            type="button"
            role="option"
            aria-selected={idx === activeResultIdx}
            onMouseEnter={() => setActiveResultIdx(idx)}
            onClick={() => runSearchResult(item)}
            data-testid={`search-result-${item.id}`}
            data-room-id={item.roomId ?? undefined}
            data-district-id={item.districtId ?? undefined}
            className={`w-full px-3.5 py-2.5 text-left flex items-center justify-between gap-3 cursor-pointer transition-colors ${
              idx === activeResultIdx ? 'bg-[var(--bg-secondary)]' : 'bg-canvas hover:bg-[var(--bg-secondary)]'
            }`}
          >
            <div className="min-w-0">
              <p className="text-[12px] font-semibold text-ink truncate">{item.label}</p>
              <p className="text-[10.5px] text-ink-muted truncate">{item.subtitle}</p>
            </div>
            <span className="font-mono text-[9.5px] uppercase text-accent shrink-0">
              {item.group}
            </span>
          </button>
        ))
      )}

      <div className="px-3.5 py-2 bg-[var(--bg-secondary)]/40 flex items-center justify-between gap-2">
        <span className="font-mono text-[9.5px] text-ink-muted">
          9 districts · {NOCTURNE_PLACES.length} hubs
        </span>
        <button
          type="button"
          onClick={() => {
            setSearchOpen(false);
            setMobileSearchOpen(false);
            setMoreOpen(false);
            setSettingsOpen(false);
            setSwitcherOpen(true);
          }}
          className="font-mono text-[10px] font-semibold text-accent hover:underline cursor-pointer"
        >
          Browse all locations →
        </button>
      </div>
    </div>
  );

  return (
    <>
      <header
        data-testid="unified-top-bar"
        className="fixed top-0 inset-x-0 h-[44px] px-2.5 sm:px-4 flex items-center justify-between gap-2 sm:gap-3 bg-canvas border-b border-[var(--sketch-outline)]/25 select-none"
        style={{ zIndex: SPATIAL_DEPTH_LAYERS['hud-chrome'].zIndex }}
      >
        {/* Left: Contextual Back + Brand + Current Location trigger */}
        <div className="flex items-center gap-1 sm:gap-2 min-w-0 shrink">
          {previousContext && !isHomeRoute ? (
            <button
              type="button"
              onClick={returnToPreviousContext}
              className="h-9 w-9 sm:h-8 sm:w-8 shrink-0 text-ink-secondary hover:text-ink flex items-center justify-center cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent"
              aria-label={`Return to ${previousContext.label}`}
              title={`Back to ${previousContext.label}`}
            >
              <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          ) : null}

          <Link
            to="/"
            onClick={() => {
              closeMenusAndClearSearch();
              window.dispatchEvent(new CustomEvent(NOCTURNE_HOME_ROAM_EVENT, { detail: { active: false } }));
              beginWorldTravel('/');
            }}
            className="min-h-[36px] pr-1 shrink-0 text-ink inline-flex items-center gap-1.5 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent"
            aria-label="Draftwork — Arrival Courtyard"
          >
            <IllustratedSketchEmblem
              kind={routeArtifact.artifactKind}
              color={routeArtifact.primaryColorHex}
              secondary={routeArtifact.secondaryColorHex}
              className="w-4 h-4"
            />
            <span className="font-display text-[13.5px] font-bold tracking-tight hidden sm:inline">
              Draftwork
            </span>
          </Link>

          <span className="h-3.5 w-px bg-[var(--sketch-outline)]/25 shrink-0 hidden sm:inline-block" aria-hidden="true" />

          <button
            ref={switcherButtonRef}
            type="button"
            onClick={() => {
              setSearchOpen(false);
              setMobileSearchOpen(false);
              setMoreOpen(false);
              setSettingsOpen(false);
              setSwitcherOpen((v) => !v);
            }}
            aria-expanded={switcherOpen}
            aria-controls="location-switcher-drawer"
            aria-label={`Current location: ${isHomeRoute ? 'Central Nexus' : `${routeLabel}, ${currentRoom.roomName}`}. Open locations directory`}
            data-testid="location-switcher-button"
            className={`min-h-[36px] sm:min-h-[34px] px-1.5 min-w-0 inline-flex items-center gap-1.5 cursor-pointer border-b-2 transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent ${
              switcherOpen
                ? 'border-accent text-ink'
                : 'border-transparent text-ink hover:border-[var(--sketch-outline)]/40'
            }`}
          >
            <span
              className="w-1.5 h-1.5 rounded-full shrink-0"
              style={{ backgroundColor: accentColor }}
              aria-hidden="true"
            />
            <span className="text-[12px] font-bold truncate max-w-[132px] sm:max-w-[165px]">
              {isHomeRoute ? 'Central Nexus' : routeLabel}
            </span>
            {!isHomeRoute ? (
              <span className="hidden xl:inline font-mono text-[10px] text-ink-muted truncate max-w-[200px]">
                · {currentRoom.roomName}
              </span>
            ) : null}
            <ChevronDown className="w-3 h-3 text-ink-muted shrink-0" aria-hidden="true" />
          </button>
        </div>

        {/* Center: ONE Universal Search & Location Entry (desktop/tablet inline; mobile expands full-width) */}
        <div ref={searchWrapRef} className="relative hidden sm:block flex-1 max-w-[420px] min-w-[140px]">
          <div className="flex items-center gap-2 h-[30px] px-2.5 bg-[var(--bg-secondary)] border border-[var(--sketch-outline)]/28 focus-within:border-accent transition-colors">
            <Search className="w-3.5 h-3.5 text-ink-muted shrink-0" aria-hidden="true" />
            <input
              ref={searchInputRef}
              type="text"
              role="combobox"
              aria-expanded={searchOpen}
              aria-controls="unified-search-listbox"
              aria-autocomplete="list"
              aria-label="Search locations, rooms, projects, and lessons"
              data-testid="global-search-input"
              value={query}
              onFocus={() => {
                setSwitcherOpen(false);
                setSettingsOpen(false);
                setMoreOpen(false);
                setSearchOpen(true);
                setActiveResultIdx(0);
              }}
              onChange={(e) => {
                setQuery(e.target.value);
                setSearchOpen(true);
                setActiveResultIdx(0);
              }}
              onKeyDown={(e) => {
                if (e.key === 'ArrowDown') {
                  e.preventDefault();
                  setSearchOpen(true);
                  setActiveResultIdx((prev) =>
                    searchResults.length ? (prev + 1) % searchResults.length : 0,
                  );
                } else if (e.key === 'ArrowUp') {
                  e.preventDefault();
                  setActiveResultIdx((prev) =>
                    searchResults.length ? (prev - 1 + searchResults.length) % searchResults.length : 0,
                  );
                } else if (e.key === 'Enter') {
                  e.preventDefault();
                  runSearchResult(searchResults[activeResultIdx]);
                }
              }}
              placeholder="Search or jump to…"
              className="flex-1 min-w-0 bg-transparent text-[12px] text-ink placeholder:text-ink-muted focus:outline-none"
            />
            {query ? (
              <button
                type="button"
                onClick={() => {
                  setQuery('');
                  searchInputRef.current?.focus();
                }}
                aria-label="Clear search"
                className="text-ink-muted hover:text-ink cursor-pointer"
              >
                <X className="w-3 h-3" aria-hidden="true" />
              </button>
            ) : (
              <kbd className="hidden md:inline font-mono text-[10px] text-ink-muted shrink-0">
                {searchShortcutHint}
              </kbd>
            )}
          </div>

          {searchOpen && !mobileSearchOpen ? (
            <div
              className="absolute left-0 right-0 top-[35px]"
              style={{ zIndex: SPATIAL_DEPTH_LAYERS['hud-modal'].zIndex }}
            >
              {renderSearchResultsList()}
            </div>
          ) : null}
        </div>

        {/* Right: Focused Daily Controls (Work/World, Pinned Switch, People, Utilities Menu) */}
        <nav aria-label="Primary controls" className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={focusPrimarySearch}
            aria-label="Search locations and records"
            className="sm:hidden h-9 w-9 text-ink-secondary hover:text-ink flex items-center justify-center cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent"
          >
            <Search className="w-4 h-4" aria-hidden="true" />
          </button>

          <div
            role="group"
            aria-label="Experience mode"
            data-testid="experience-mode-switch"
            className="inline-flex items-center h-[30px] sm:h-[28px] border border-[var(--sketch-outline)]/30 bg-[var(--bg-secondary)] shrink-0"
          >
            <button
              type="button"
              data-testid="switch-to-work-button"
              aria-pressed={experienceMode === 'work'}
              onClick={() => {
                closeMenusAndClearSearch();
                openWork();
              }}
              title={
                experienceMode === 'work'
                  ? 'Work mode active'
                  : spatialLocation.isHome
                    ? `Open Work (${lastWorkRoute ?? '/discover'})`
                    : 'Return to Work'
              }
              className={`h-full px-2 sm:px-2.5 text-[10px] sm:text-[10.5px] font-mono font-bold uppercase tracking-[0.07em] inline-flex items-center whitespace-nowrap cursor-pointer transition-colors focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent ${
                experienceMode === 'work'
                  ? 'bg-ink text-canvas'
                  : 'text-ink-secondary hover:text-ink'
              }`}
            >
              Work
            </button>
            <button
              type="button"
              data-testid="switch-to-world-button"
              aria-pressed={experienceMode === 'world'}
              onClick={() => {
                closeMenusAndClearSearch();
                enterWorld();
              }}
              title={
                experienceMode === 'world'
                  ? 'World mode active'
                  : 'Enter Draftwork World without losing your current route'
              }
              className={`h-full px-2 sm:px-2.5 text-[10px] sm:text-[10.5px] font-mono font-bold uppercase tracking-[0.07em] border-l border-[var(--sketch-outline)]/25 inline-flex items-center gap-1 whitespace-nowrap cursor-pointer transition-colors focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent ${
                experienceMode === 'world'
                  ? 'bg-ink text-canvas'
                  : 'text-ink-secondary hover:text-ink'
              }`}
            >
              <Compass className="w-3 h-3 shrink-0 hidden sm:inline-block" aria-hidden="true" />
              <span>World</span>
            </button>
          </div>

          <button
            type="button"
            data-testid="quick-workstation-switch"
            onClick={() => switchPinnedWorkstation('next')}
            disabled={!nextPinnedWorkstation}
            aria-label={
              nextPinnedWorkstation
                ? `Switch to next pinned workstation: ${nextPinnedWorkstation.workstationLabel}`
                : switchWorkstationTitle
            }
            title={switchWorkstationTitle}
            className={`h-9 sm:h-8 px-1.5 text-ink-secondary hover:text-ink disabled:opacity-35 disabled:cursor-not-allowed items-center gap-1 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent ${
              favoriteWorkstations.length > 0 ? 'inline-flex' : 'hidden sm:inline-flex'
            }`}
          >
            <ArrowLeftRight className="w-3.5 h-3.5" aria-hidden="true" />
            {favoriteWorkstations.length > 0 ? (
              <span className="hidden md:inline font-mono text-[10px] font-bold tabular-nums text-ink-muted">
                {favoriteWorkstations.length}
              </span>
            ) : null}
          </button>

          <button
            type="button"
            onClick={() => {
              closeMenusAndClearSearch();
              window.dispatchEvent(new CustomEvent('nocturne:open-people'));
            }}
            data-testid="open-people-button"
            className="h-9 sm:h-8 px-1.5 text-ink-secondary hover:text-ink inline-flex items-center gap-1 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent"
            aria-label={
              user && realtimeStatus === 'connected'
                ? `People and live collaboration (${onlineCount} online)`
                : user && realtimeStatus === 'unavailable'
                  ? 'People and live collaboration (unavailable)'
                  : 'People and live collaboration'
            }
            title={realtimeStatus === 'unavailable' ? 'People (realtime unconfigured)' : 'People & live room'}
          >
            <Users className="w-3.5 h-3.5" aria-hidden="true" />
            {user && realtimeStatus === 'connected' && onlineCount > 0 ? (
              <span className="font-mono text-[10px] font-bold text-accent tabular-nums">
                {onlineCount}
              </span>
            ) : null}
          </button>

          {/* Progressive Disclosure Utilities Menu (Pin, Theme, Display, Settings, Account) */}
          <div ref={moreWrapRef} className="relative">
            <button
              ref={moreButtonRef}
              type="button"
              data-testid="topbar-more-button"
              onClick={() => {
                setSearchOpen(false);
                setMobileSearchOpen(false);
                setSwitcherOpen(false);
                setSettingsOpen(false);
                setMoreOpen((v) => !v);
              }}
              aria-expanded={moreOpen}
              aria-haspopup="menu"
              aria-label="More navigation and display options"
              title="More options"
              className={`h-9 w-9 sm:h-8 sm:w-8 flex items-center justify-center cursor-pointer transition-colors focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent ${
                moreOpen ? 'text-accent' : 'text-ink-secondary hover:text-ink'
              }`}
            >
              <MoreHorizontal className="w-4 h-4" aria-hidden="true" />
            </button>

            {moreOpen ? (
              <div
                role="menu"
                aria-label="Workspace utilities"
                data-testid="topbar-more-menu"
                className="fixed sm:absolute right-2 sm:right-0 top-[46px] sm:top-[36px] w-[min(240px,calc(100vw-16px))] bg-canvas border border-[var(--sketch-outline)]/35 shadow-lg py-1 text-ink"
                style={{ zIndex: SPATIAL_DEPTH_LAYERS['hud-modal'].zIndex }}
              >
                {!isHomeRoute ? (
                  <button
                    type="button"
                    role="menuitem"
                    aria-pressed={currentPinned}
                    onClick={() => {
                      toggleFavorite(currentRoom.roomId);
                      setMoreOpen(false);
                    }}
                    className="w-full min-h-[40px] px-3 flex items-center gap-2.5 text-[12px] font-medium hover:bg-[var(--bg-secondary)] cursor-pointer text-left"
                  >
                    <Star
                      className={`w-3.5 h-3.5 shrink-0 ${currentPinned ? 'fill-amber text-amber' : 'text-ink-muted'}`}
                      aria-hidden="true"
                    />
                    <span>{currentPinned ? 'Unpin workstation' : 'Pin workstation'}</span>
                  </button>
                ) : null}

                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    const nextTheme = theme === 'dark' ? 'light' : 'dark';
                    toggleTheme();
                    updateRenderSettings({ timeOfDay: nextTheme === 'dark' ? 'night' : 'day' });
                    setMoreOpen(false);
                  }}
                  className="w-full min-h-[40px] px-3 flex items-center gap-2.5 text-[12px] font-medium hover:bg-[var(--bg-secondary)] cursor-pointer text-left"
                >
                  {theme === 'dark' ? (
                    <Sun className="w-3.5 h-3.5 text-amber shrink-0" aria-hidden="true" />
                  ) : (
                    <Moon className="w-3.5 h-3.5 text-accent shrink-0" aria-hidden="true" />
                  )}
                  <span>{theme === 'dark' ? 'Daylight Paper' : 'Twilight Ink'}</span>
                </button>

                {worldEligible ? (
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setMoreOpen(false);
                      setSwitcherOpen(false);
                      setSettingsOpen(true);
                    }}
                    className="w-full min-h-[40px] px-3 flex items-center gap-2.5 text-[12px] font-medium hover:bg-[var(--bg-secondary)] cursor-pointer text-left"
                  >
                    <SlidersHorizontal className="w-3.5 h-3.5 text-ink-muted shrink-0" aria-hidden="true" />
                    <span>Display &amp; rendering</span>
                  </button>
                ) : null}

                <button
                  type="button"
                  role="menuitem"
                  onClick={() => openAppRoute('/settings')}
                  className="w-full min-h-[40px] px-3 flex items-center gap-2.5 text-[12px] font-medium hover:bg-[var(--bg-secondary)] cursor-pointer text-left"
                >
                  <Settings className="w-3.5 h-3.5 text-ink-muted shrink-0" aria-hidden="true" />
                  <span>Settings</span>
                </button>

                <div className="my-1 border-t border-line" />

                <Link
                  to={user ? `/u/${encodeURIComponent(user.username)}` : '/login'}
                  role="menuitem"
                  onClick={() => {
                    closeMenusAndClearSearch();
                    beginInAppNavigation(user ? `/u/${encodeURIComponent(user.username)}` : '/login');
                  }}
                  className="w-full min-h-[40px] px-3 flex items-center gap-2.5 text-[12px] font-semibold hover:bg-[var(--bg-secondary)]"
                >
                  <User className="w-3.5 h-3.5 text-ink-muted shrink-0" aria-hidden="true" />
                  <span className="truncate">{user ? user.username : 'Sign in'}</span>
                </Link>
              </div>
            ) : null}
          </div>

          <Link
            to={user ? `/u/${encodeURIComponent(user.username)}` : '/login'}
            onClick={() => {
              closeMenusAndClearSearch();
              beginInAppNavigation(user ? `/u/${encodeURIComponent(user.username)}` : '/login');
            }}
            className="hidden xl:inline-flex h-8 px-2 text-ink hover:text-accent items-center gap-1.5 text-[12px] font-semibold whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent"
            aria-label={user ? 'Open profile' : 'Sign in'}
          >
            <User className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            <span>{user ? user.username : 'Sign in'}</span>
          </Link>
        </nav>
      </header>

      {/* Mobile full-width expandable search bar sharing the same unified search state */}
      {mobileSearchOpen ? (
        <div
          className="sm:hidden fixed inset-x-0 top-0 bg-canvas border-b border-[var(--sketch-outline)]/35 px-2.5 py-1.5"
          style={{ zIndex: SPATIAL_DEPTH_LAYERS['hud-modal'].zIndex + 1 }}
        >
          <div className="flex items-center gap-2 h-[36px] px-2.5 bg-[var(--bg-secondary)] border border-accent">
            <Search className="w-4 h-4 text-ink-muted shrink-0" aria-hidden="true" />
            <input
              ref={mobileSearchInputRef}
              type="text"
              role="combobox"
              aria-expanded={true}
              aria-controls="unified-search-listbox"
              aria-label="Search locations, rooms, projects, and lessons"
              data-testid="mobile-search-input"
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setActiveResultIdx(0);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  runSearchResult(searchResults[activeResultIdx]);
                }
              }}
              placeholder="Search or jump to…"
              className="flex-1 min-w-0 bg-transparent text-[14px] text-ink placeholder:text-ink-muted focus:outline-none"
            />
            <button
              type="button"
              onClick={() => {
                setSearchOpen(false);
                setMobileSearchOpen(false);
              }}
              aria-label="Close search"
              className="w-8 h-8 flex items-center justify-center text-ink-secondary hover:text-ink cursor-pointer"
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>
          <div className="mt-1.5">{renderSearchResultsList()}</div>
        </div>
      ) : null}

      {/* Unified Locations Directory — reuses the global search query instead of duplicating a filter box */}
      {switcherOpen ? (
        <>
          <div
            aria-hidden="true"
            onClick={() => setSwitcherOpen(false)}
            className="fixed inset-0 top-[44px] bg-black/30"
            style={{ zIndex: SPATIAL_DEPTH_LAYERS['hud-drawer'].zIndex - 1 }}
          />
          <aside
            id="location-switcher-drawer"
            aria-label="Location switcher"
            data-testid="location-switcher-drawer"
            className="fixed top-[44px] left-0 bottom-0 w-[min(390px,100vw)] bg-canvas border-r border-[var(--sketch-outline)]/35 flex flex-col text-ink"
            style={{
              zIndex: SPATIAL_DEPTH_LAYERS['hud-drawer'].zIndex,
              paddingBottom: 'env(safe-area-inset-bottom, 0px)',
            }}
          >
            <div className="h-11 px-4 border-b border-line flex items-center justify-between gap-2 shrink-0">
              <span className="font-display text-sm font-bold tracking-tight">
                Locations
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => openAppRoute('/projects/create')}
                  className="min-h-[32px] px-2.5 bg-accent-solid text-white text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
                >
                  <Plus className="w-3 h-3" aria-hidden="true" />
                  New build
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setSwitcherOpen(false);
                    switcherButtonRef.current?.focus();
                  }}
                  className="w-9 h-9 text-ink-secondary hover:text-ink flex items-center justify-center cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent"
                  aria-label="Close location switcher"
                >
                  <X className="w-4 h-4" aria-hidden="true" />
                </button>
              </div>
            </div>

            {query.trim() ? (
              <div className="px-4 py-2 border-b border-line bg-[var(--bg-secondary)]/55 flex items-center justify-between gap-2 text-xs">
                <span className="text-ink-secondary truncate">
                  Filtered by <strong className="text-ink">“{query.trim()}”</strong>
                </span>
                <button
                  type="button"
                  onClick={() => setQuery('')}
                  className="font-mono text-[10px] font-bold text-accent hover:underline cursor-pointer shrink-0"
                >
                  Clear
                </button>
              </div>
            ) : null}

            <div className="flex-1 overflow-y-auto no-scrollbar px-4 py-2">
              {query.trim() ? (
                switcherRoomMatches.length === 0 ? (
                  <p className="py-8 text-xs text-ink-muted text-center">No matching rooms.</p>
                ) : (
                  <div className="divide-y divide-line">
                    {switcherRoomMatches.map(({ room: rm, route: targetRoute }) => (
                      <div key={rm.roomId} className="py-2 flex items-center justify-between gap-2">
                        <button
                          type="button"
                          data-room-id={rm.roomId}
                          data-district-id={rm.districtId}
                          onClick={() =>
                            openPhysicalDestination({
                              route: targetRoute,
                              districtId: rm.districtId,
                              buildingId: rm.buildingId,
                              roomId: rm.roomId,
                              mode: 'room',
                            })
                          }
                          className="min-w-0 flex-1 text-left cursor-pointer hover:text-accent"
                        >
                          <div className="text-xs font-bold text-ink truncate">{rm.roomName}</div>
                          <div className="font-mono text-[10px] text-ink-muted truncate">
                            {rm.buildingName} · {rm.floorLabel}
                          </div>
                        </button>
                        <div className="flex items-center gap-1 shrink-0">
                          <button
                            type="button"
                            onClick={() => toggleFavorite(rm.roomId)}
                            aria-pressed={isFavorite(rm.roomId)}
                            aria-label={
                              isFavorite(rm.roomId)
                                ? `Unpin ${rm.roomName} workstation`
                                : `Pin ${rm.roomName} workstation for quick switching`
                            }
                            title={isFavorite(rm.roomId) ? 'Remove pinned workstation' : 'Pin workstation'}
                            className="h-9 w-9 text-ink-muted hover:text-amber flex items-center justify-center cursor-pointer"
                          >
                            <Star
                              className={`w-3.5 h-3.5 ${isFavorite(rm.roomId) ? 'fill-amber text-amber' : ''}`}
                              aria-hidden="true"
                            />
                          </button>
                          <button
                            type="button"
                            onClick={() => openAppRoute(targetRoute)}
                            aria-label={`Open ${rm.roomName} workspace`}
                            data-testid={`switcher-open-app-${rm.roomId}`}
                            className="min-h-[34px] px-1.5 font-mono text-[10px] font-bold text-ink-muted hover:text-accent inline-flex items-center gap-0.5 cursor-pointer"
                          >
                            Work
                            <ArrowUpRight className="w-3 h-3" aria-hidden="true" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )
              ) : (
                <>
                  {favoriteWorkstations.length > 0 ? (
                    <div className="py-2.5 border-b border-line mb-1">
                      <p className="font-mono text-[9.5px] uppercase font-bold text-ink-muted mb-1.5">
                        Pinned workstations
                      </p>
                      <div className="space-y-1">
                        {favoriteWorkstations.map((ws) => (
                          <div key={ws.roomId} className="flex items-center justify-between gap-2">
                            <button
                              type="button"
                              onClick={() =>
                                openPhysicalDestination({
                                  route: ws.route,
                                  districtId: ws.districtId,
                                  buildingId: ws.buildingId,
                                  roomId: ws.roomId,
                                  mode: 'room',
                                })
                              }
                              className="flex-1 min-w-0 py-1.5 text-left text-xs font-semibold text-ink hover:text-accent truncate cursor-pointer"
                            >
                              {ws.workstationLabel}
                            </button>
                            <button
                              type="button"
                              onClick={() => toggleFavorite(ws.roomId)}
                              aria-label={`Unpin ${ws.workstationLabel}`}
                              className="h-7 w-7 flex items-center justify-center text-amber hover:text-ink-muted cursor-pointer shrink-0"
                            >
                              <Star className="w-3.5 h-3.5 fill-amber" aria-hidden="true" />
                            </button>
                          </div>
                        ))}
                      </div>
                    </div>
                  ) : null}

                  {recentProjects.length > 0 ? (
                    <div className="py-2.5 border-b border-line mb-1">
                      <p className="font-mono text-[9.5px] uppercase font-bold text-ink-muted mb-1.5">
                        Recent projects
                      </p>
                      <div className="space-y-1">
                        {recentProjects.slice(0, 3).map((item) => (
                          <Link
                            key={item.slug}
                            to={`/projects/${encodeURIComponent(item.slug)}`}
                            onClick={() => {
                              const target = `/projects/${encodeURIComponent(item.slug)}`;
                              closeMenusAndClearSearch();
                              beginInAppNavigation(target);
                            }}
                            className="flex items-center justify-between py-1.5 text-xs font-semibold text-ink hover:text-accent"
                          >
                            <span className="truncate">{item.name}</span>
                            <ArrowUpRight className="w-3 h-3 text-ink-muted shrink-0" aria-hidden="true" />
                          </Link>
                        ))}
                      </div>
                    </div>
                  ) : null}

                  <div className="divide-y divide-line">
                    {[...NOCTURNE_PLACES]
                      .sort((a, b) => a.code.localeCompare(b.code))
                      .map((place) => {
                        const isActive = currentPlace.id === place.id;
                        const rooms = getEndpointRoomsByDistrict(place.id)
                          .map((rm) => ({ room: rm, route: resolveDynamicRouteWithContext(rm, dynamicRouteContext) }))
                          .filter((entry): entry is { room: typeof entry.room; route: string } => entry.route !== null);
                        const isExpanded = expandedDistrictId === place.id;
                        const inkHex =
                          theme === 'dark'
                            ? DISTRICT_INK_ACCENTS[place.id].dark
                            : DISTRICT_INK_ACCENTS[place.id].light;
                        return (
                          <div key={place.id} className="py-2.5">
                            <div className="flex items-center justify-between gap-2">
                              <button
                                type="button"
                                data-district-id={place.id}
                                onClick={() =>
                                  openPhysicalDestination({
                                    route: place.route,
                                    districtId: place.id,
                                    mode: 'room',
                                  })
                                }
                                className="min-w-0 flex-1 text-left cursor-pointer group"
                              >
                                <div className="flex items-center gap-2">
                                  <span
                                    className="font-mono text-[10px] font-bold shrink-0"
                                    style={{ color: inkHex }}
                                  >
                                    {place.code}
                                  </span>
                                  <span
                                    className={`text-[12.5px] font-bold truncate group-hover:text-accent transition-colors ${
                                      isActive ? 'text-accent' : 'text-ink'
                                    }`}
                                  >
                                    {place.label}
                                  </span>
                                </div>
                                <p className="text-[11px] text-ink-secondary truncate mt-0.5 pl-6">
                                  {place.purpose}
                                </p>
                              </button>

                              <div className="flex items-center gap-2 shrink-0">
                                <button
                                  type="button"
                                  onClick={() => setExpandedDistrictId(isExpanded ? null : place.id)}
                                  className="min-h-[34px] px-1 font-mono text-[10px] font-bold text-ink-muted hover:text-ink inline-flex items-center gap-0.5 cursor-pointer"
                                  aria-expanded={isExpanded}
                                  aria-label={`Toggle ${place.label} rooms`}
                                >
                                  {rooms.length}r
                                  <ChevronRight
                                    className={`w-3 h-3 transition-transform ${isExpanded ? 'rotate-90' : ''}`}
                                    aria-hidden="true"
                                  />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => walkDistrictPlaza(place.id)}
                                  className="min-h-[34px] font-mono text-[10px] font-bold text-accent hover:underline inline-flex items-center gap-1 cursor-pointer"
                                  title={`Explore ${place.worldName} plaza`}
                                >
                                  <Compass className="w-3 h-3" aria-hidden="true" />
                                  {worldEligible ? 'Walk' : 'Explore'}
                                </button>
                              </div>
                            </div>

                            {isExpanded ? (
                              <div className="mt-1.5 pl-6 divide-y divide-line/60">
                                {rooms.map(({ room: rm, route: targetRoute }) => (
                                  <div key={rm.roomId} className="py-1.5 flex items-center justify-between gap-2">
                                    <button
                                      type="button"
                                      data-room-id={rm.roomId}
                                      data-district-id={rm.districtId}
                                      onClick={() =>
                                        openPhysicalDestination({
                                          route: targetRoute,
                                          districtId: rm.districtId,
                                          buildingId: rm.buildingId,
                                          roomId: rm.roomId,
                                          mode: 'room',
                                        })
                                      }
                                      className="min-w-0 flex-1 text-left cursor-pointer hover:text-accent flex items-center justify-between gap-2"
                                    >
                                      <span className="text-[11.5px] font-semibold text-ink truncate">
                                        {rm.roomName}
                                      </span>
                                      <span className="font-mono text-[9.5px] text-ink-muted shrink-0">
                                        {rm.floorLabel}
                                      </span>
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => toggleFavorite(rm.roomId)}
                                      aria-pressed={isFavorite(rm.roomId)}
                                      aria-label={
                                        isFavorite(rm.roomId)
                                          ? `Unpin ${rm.roomName} workstation`
                                          : `Pin ${rm.roomName} workstation for quick switching`
                                      }
                                      className="h-8 w-8 text-ink-muted hover:text-amber flex items-center justify-center cursor-pointer shrink-0"
                                    >
                                      <Star
                                        className={`w-3.5 h-3.5 ${isFavorite(rm.roomId) ? 'fill-amber text-amber' : ''}`}
                                        aria-hidden="true"
                                      />
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => openAppRoute(targetRoute)}
                                      aria-label={`Open ${rm.roomName} workspace`}
                                      data-testid={`switcher-open-app-${rm.roomId}`}
                                      className="px-1 font-mono text-[9.5px] font-bold text-ink-muted hover:text-accent inline-flex items-center gap-0.5 shrink-0 cursor-pointer"
                                    >
                                      <DoorOpen className="w-3 h-3" aria-hidden="true" />
                                    </button>
                                  </div>
                                ))}
                              </div>
                            ) : null}
                          </div>
                        );
                      })}
                  </div>
                </>
              )}
            </div>

            <div className="px-4 py-2.5 border-t border-line bg-[var(--bg-secondary)]/55 flex flex-wrap items-center gap-x-3 gap-y-1 text-[10.5px] font-mono">
              {ARCHIVE_DOCUMENT_LINKS.map((doc) => (
                <button
                  key={doc.route}
                  type="button"
                  onClick={() => openAppRoute(doc.route)}
                  className="text-ink-muted hover:text-accent cursor-pointer transition-colors"
                >
                  {doc.label}
                </button>
              ))}
              <button
                type="button"
                onClick={() => openAppRoute('/settings')}
                className="text-ink-muted hover:text-accent cursor-pointer transition-colors"
              >
                Settings
              </button>
            </div>
          </aside>
        </>
      ) : null}

      {/* Display & Rendering Drawer */}
      {worldEligible && settingsOpen ? (
        <>
          <div
            aria-hidden="true"
            onClick={() => setSettingsOpen(false)}
            className="fixed inset-0 top-[44px] bg-black/30"
            style={{ zIndex: SPATIAL_DEPTH_LAYERS['hud-drawer'].zIndex - 1 }}
          />
          <aside
            aria-label="Display settings"
            className="fixed top-[44px] right-0 bottom-0 w-[min(390px,100vw)] bg-canvas border-l border-[var(--sketch-outline)]/35 flex flex-col text-ink overflow-y-auto"
            style={{
              zIndex: SPATIAL_DEPTH_LAYERS['hud-drawer'].zIndex,
              paddingBottom: 'env(safe-area-inset-bottom, 0px)',
            }}
          >
            <div className="h-11 px-4 border-b border-line flex items-center justify-between shrink-0">
              <span className="font-display text-sm font-bold tracking-tight">Display &amp; Rendering</span>
              <button
                type="button"
                onClick={() => {
                  setSettingsOpen(false);
                  moreButtonRef.current?.focus();
                }}
                className="w-9 h-9 text-ink-secondary hover:text-ink flex items-center justify-center cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent"
                aria-label="Close display settings"
              >
                <X className="w-4 h-4" aria-hidden="true" />
              </button>
            </div>
            <div className="px-4 py-4">
              <Suspense fallback={<div className="h-48 rounded-xl bg-ink/5" aria-hidden="true" />}>
                <SpatialSettingsPanel />
              </Suspense>
            </div>
          </aside>
        </>
      ) : null}
    </>
  );
}
export const UnifiedTopBar = memo(UnifiedTopBarComponent);

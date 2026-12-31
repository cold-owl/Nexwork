import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  Compass,
  DoorOpen,
  Eye,
  Maximize2,
  Moon,
  Plus,
  Search,
  Sun,
  User,
  X,
} from 'lucide-react';
import { useAuth } from '../../app/AuthContext';
import { useSpatial } from '../../app/SpatialContext';
import { useTheme } from '../../app/ThemeContext';
import { escapeArbiter } from '../../lib/inputArbitration';
import { useWorld } from '../../app/WorldContext';
import { matchShortcutEvent, readDisabledShortcutIds } from '../../lib/worldShortcutRegistry';
import {
  DISTRICT_INK_ACCENTS,
  ILLUSTRATED_PALETTES,
  SPATIAL_DEPTH_LAYERS,
  WORLD_WAYSTONE_ARTIFACT,
  resolveArtifactForRoute,
} from '../../lib/illustratedSpatialSystem';
import { hexToRgb } from '../../lib/nocturneArtDirection';
import { IllustratedArtifactViewport } from './IllustratedArtifactViewport';
import {
  NOCTURNE_PLACES,
  resolveHeaderRouteLabel,
  resolvePlaceForRoute,
  shouldShowWorldExplorationChrome,
} from '../../lib/nocturneNavigation';
import {
  MASTERPLAN_DISTRICTS,
  getMasterplanDistrictById,
  type MasterplanDistrictId,
} from '../../lib/nocturneMasterplan';
import {
  DISTRICT_ARCHITECTURE_SPECS,
  type ChoreographyState,
  type InteriorAnchorSpec,
} from '../../lib/nocturneChoreography';
import {
  getEndpointRoomsByDistrict,
  resolveDynamicRouteWithContext,
  resolveEndpointRoomForUrl,
  searchEndpointRooms,
} from '../../lib/nocturneEndpointRegistry';
import { getAtlasBuildings, type AtlasCameraState } from '../../lib/nocturneAtlas';
import {
  NOCTURNE_ATLAS_COMMAND_EVENT,
  NOCTURNE_ATLAS_STATE_EVENT,
  NOCTURNE_CHOREOGRAPHY_EXIT_EVENT,
  NOCTURNE_CHOREOGRAPHY_STATE_EVENT,
  NOCTURNE_ELEVATOR_COMMAND_EVENT,
  NOCTURNE_HOME_ROAM_EVENT,
  NOCTURNE_INTERACTION_STATE_EVENT,
  NOCTURNE_INTERACT_EVENT,
  NOCTURNE_INTERIOR_ANCHOR_EVENT,
  NOCTURNE_MASTERPLAN_TRAVEL_EVENT,
  NOCTURNE_ORIENTATION_EVENT,
  NOCTURNE_ROOM_TRAVEL_EVENT,
  NOCTURNE_START_ROAM_EVENT,
  NOCTURNE_TRANSITION_EVENT,
  type StartWorldRoamEventDetail,
  NOCTURNE_TRANSIT_JOURNEY_EVENT,
  NOCTURNE_VIRTUAL_MOVE_EVENT,
  type AtlasCommandDetail,
  type AtlasStateSnapshot,
  type NocturneOrientationSnapshot,
  type SpatialInteractionStateSnapshot,
  type SpatialTransitionSnapshot,
  type TransitJourneySnapshot,
} from '../../lib/nocturneEvents';
import { SpatialSettingsPanel } from '../settings/SpatialSettingsPanel';
import NocturneTransitTerminal from './NocturneTransitTerminal';
import { IllustratedSketchEmblem } from './IllustratedSketchEmblem';

/**
 * UNIFIED 2.5D ILLUSTRATED SPATIAL HUD.
 *
 * Completely replaces the legacy HUD stack:
 * - NocturneSpatialShell
 * - NocturneAtlasInterface
 * - NocturneInteriorPanels
 * - SpatialInterfaceHost
 *
 * One coherent sketchbook/ink-outlined interface coordinating top navigation,
 * Places & 74-room directory, City Atlas building/floor/room controls,
 * interior atrium bays, transition ribbon, exploration controls, and transit
 * terminal — zero backdrop-blur, zero duplicate HUD overlays.
 */

const INITIAL_ORIENTATION: NocturneOrientationSnapshot = {
  cameraMode: 'first-person',
  districtId: 'central-nexus',
  districtName: 'Central Nexus',
  buildingName: null,
  floorIndex: 0,
  floorLabel: 'Street · Plaza',
  roomName: 'Central Nexus Plaza',
  insideBuilding: false,
  grounded: true,
  playerX: 0,
  playerY: 0,
  playerZ: -64,
  headingDeg: 0,
  nearbyInteractable: null,
  activeElevator: null,
  speedMps: 0,
  isRunning: false,
  pointerLocked: false,
};

const INITIAL_ATLAS_STATE: AtlasStateSnapshot = {
  state: 'CITY_ATLAS',
  uiMode: 'CITY_ATLAS',
  hoveredDistrictId: null,
  selectedDistrictId: null,
  selectedFloorIndex: 0,
  selectedRoomId: null,
  activeBuildingName: null,
  activeRoomName: null,
  progress: 1,
};

interface ChoreographyDetail {
  state: ChoreographyState;
  districtId: MasterplanDistrictId | null;
  anchorId: string | null;
}

function sendAtlasCommand(detail: AtlasCommandDetail) {
  window.dispatchEvent(new CustomEvent<AtlasCommandDetail>(NOCTURNE_ATLAS_COMMAND_EVENT, { detail }));
}

export function IllustratedSpatialHud() {
  const navigate = useNavigate();
  const { pathname, search } = useLocation();
  const { user } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const { renderSettings, updateRenderSettings, capabilities } = useSpatial();
  const {
    activeDistrict,
    viewMode,
    setViewMode,
    workspaceMode,
    setWorkspaceMode,
    hudHidden,
    setHudHidden,
    previousContext,
    returnToPreviousContext,
    isProjectSanctuary,
    recentProjects,
    recentDistricts,
    lastWorkRoute,
    beginInAppNavigation,
    projects,
    posts,
    flyToDistrict,
  } = useWorld();

  const [orientation, setOrientation] = useState<NocturneOrientationSnapshot>(INITIAL_ORIENTATION);
  const [atlasSnapshot, setAtlasSnapshot] = useState<AtlasStateSnapshot>(INITIAL_ATLAS_STATE);
  const [choreography, setChoreography] = useState<ChoreographyDetail>({
    state: 'explore',
    districtId: null,
    anchorId: null,
  });
  const [activeInteraction, setActiveInteraction] = useState<SpatialInteractionStateSnapshot | null>(null);

  const [directoryOpen, setDirectoryOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [directoryQuery, setDirectoryQuery] = useState('');
  const [archiveQuery, setArchiveQuery] = useState('');
  const [expandedDistrictId, setExpandedDistrictId] = useState<MasterplanDistrictId | null>(null);
  const [interiorExpanded, setInteriorExpanded] = useState(false);
  const [homeRoam, setHomeRoam] = useState(false);
  const [inTransit, setInTransit] = useState(false);

  const knobRef = useRef<HTMLDivElement | null>(null);
  const stickCenterRef = useRef<{ x: number; y: number } | null>(null);
  const stickActiveRef = useRef(false);

  useEffect(() => {
    if (pathname !== '/') setHomeRoam(false);
  }, [pathname]);

  useEffect(() => {
    const onOrientation = (e: Event) => {
      const detail = (e as CustomEvent<NocturneOrientationSnapshot>).detail;
      if (detail) setOrientation(detail);
    };
    const onNavigate = (e: Event) => {
      const route = (e as CustomEvent<string>).detail;
      if (typeof route === 'string' && route.startsWith('/')) navigate(route);
    };
    const onHomeRoam = (e: Event) => {
      setHomeRoam(Boolean((e as CustomEvent<{ active?: boolean }>).detail?.active));
    };
    const onJourney = (e: Event) => {
      const detail = (e as CustomEvent<TransitJourneySnapshot>).detail;
      setInTransit(Boolean(detail?.active));
    };
    const onAtlasState = (e: Event) => {
      const detail = (e as CustomEvent<AtlasStateSnapshot>).detail;
      if (detail) setAtlasSnapshot(detail);
    };
    const onChoreography = (e: Event) => {
      const detail = (e as CustomEvent<ChoreographyDetail>).detail;
      if (detail) {
        setChoreography({
          state: detail.state,
          districtId: detail.districtId ?? null,
          anchorId: detail.anchorId ?? null,
        });
      }
    };

    let interactionTimer: number | null = null;
    const onInteraction = (e: Event) => {
      const detail = (e as CustomEvent<SpatialInteractionStateSnapshot>).detail;
      if (!detail) return;
      if (interactionTimer !== null) {
        window.clearTimeout(interactionTimer);
        interactionTimer = null;
      }
      if (detail.state === 'idle') {
        setActiveInteraction(null);
        return;
      }
      setActiveInteraction(detail);
      if (detail.state === 'activated' || detail.state === 'completed') {
        interactionTimer = window.setTimeout(() => {
          setActiveInteraction(null);
          interactionTimer = null;
        }, 850);
      }
    };

    window.addEventListener(NOCTURNE_ORIENTATION_EVENT, onOrientation);
    window.addEventListener(NOCTURNE_ATLAS_STATE_EVENT, onAtlasState);
    window.addEventListener(NOCTURNE_CHOREOGRAPHY_STATE_EVENT, onChoreography);
    window.addEventListener(NOCTURNE_INTERACTION_STATE_EVENT, onInteraction);
    window.addEventListener('nocturne:navigate', onNavigate);
    window.addEventListener(NOCTURNE_HOME_ROAM_EVENT, onHomeRoam);
    window.addEventListener(NOCTURNE_TRANSIT_JOURNEY_EVENT, onJourney);
    const unregisterEscape =
      directoryOpen || settingsOpen
        ? escapeArbiter.register({
            id: 'illustrated-spatial-hud-popover',
            priority: 'command-palette',
            allowInEditable: directoryOpen,
            handle: () => {
              if (directoryOpen) {
                setDirectoryOpen(false);
                return true;
              }
              if (settingsOpen) {
                setSettingsOpen(false);
                return true;
              }
              return false;
            },
          })
        : null;
    return () => {
      if (interactionTimer !== null) window.clearTimeout(interactionTimer);
      unregisterEscape?.();
      window.removeEventListener(NOCTURNE_ORIENTATION_EVENT, onOrientation);
      window.removeEventListener(NOCTURNE_ATLAS_STATE_EVENT, onAtlasState);
      window.removeEventListener(NOCTURNE_CHOREOGRAPHY_STATE_EVENT, onChoreography);
      window.removeEventListener(NOCTURNE_INTERACTION_STATE_EVENT, onInteraction);
      window.removeEventListener('nocturne:navigate', onNavigate);
      window.removeEventListener(NOCTURNE_HOME_ROAM_EVENT, onHomeRoam);
      window.removeEventListener(NOCTURNE_TRANSIT_JOURNEY_EVENT, onJourney);
    };
  }, [
    atlasSnapshot.state,
    directoryOpen,
    homeRoam,
    navigate,
    orientation.insideBuilding,
    pathname,
    renderSettings.cameraMode,
    setViewMode,
    settingsOpen,
    updateRenderSettings,
    viewMode,
  ]);

  const isHomeRoute = activeDistrict === 'home' && pathname === '/';
  const workspaceVisible =
    !isHomeRoute &&
    !isProjectSanctuary &&
    viewMode === 'district' &&
    workspaceMode !== 'explore' &&
    !hudHidden;

  const isTransitDeck =
    orientation.floorLabel.includes('Platform') || orientation.floorLabel.includes('Subway');
  const atlasState: AtlasCameraState = atlasSnapshot.state;
  const spatialViewMode = atlasState === 'FIRST_PERSON_INTERIOR' ? 'district' : viewMode;
  const homeHeroVisible =
    isHomeRoute &&
    viewMode === 'district' &&
    !homeRoam &&
    !inTransit &&
    !isTransitDeck &&
    orientation.districtId === 'central-nexus';

  const currentPlace = resolvePlaceForRoute(pathname, search);
  const currentRoom = resolveEndpointRoomForUrl(pathname, search);
  const routeLabel = resolveHeaderRouteLabel(pathname);
  const routeArtifact = useMemo(() => resolveArtifactForRoute(pathname), [pathname]);

  const showExplorationChrome = shouldShowWorldExplorationChrome({
    cameraMode: renderSettings.cameraMode,
    viewMode: spatialViewMode,
    workspaceVisible,
    isProjectSanctuary,
    homeHeroVisible,
    overlayOpen: directoryOpen || settingsOpen,
    inTransit,
  });

  const showMobileControls = showExplorationChrome && capabilities.coarsePointer;
  const showInteriorPanel =
    !hudHidden &&
    !isProjectSanctuary &&
    workspaceMode === 'explore' &&
    choreography.districtId !== null &&
    (choreography.state === 'reveal' ||
      choreography.state === 'engage' ||
      choreography.state === 'focus');

  const showHoverCue =
    !hudHidden &&
    !isProjectSanctuary &&
    workspaceMode === 'explore' &&
    activeInteraction !== null &&
    (activeInteraction.state === 'hover' || activeInteraction.state === 'activated');

  const atlasBuildings = useMemo(() => getAtlasBuildings(), []);
  const atlasBuilding = useMemo(
    () => atlasBuildings.find((item) => item.districtId === atlasSnapshot.selectedDistrictId) ?? null,
    [atlasBuildings, atlasSnapshot.selectedDistrictId],
  );
  const hoveredAtlasBuilding = useMemo(
    () => atlasBuildings.find((item) => item.districtId === atlasSnapshot.hoveredDistrictId) ?? null,
    [atlasBuildings, atlasSnapshot.hoveredDistrictId],
  );
  const atlasFloor =
    atlasBuilding?.floors.find((f) => f.index === atlasSnapshot.selectedFloorIndex) ??
    atlasBuilding?.floors[0] ??
    null;
  const atlasSelectedRoom =
    atlasFloor?.rooms.find((r) => r.roomId === atlasSnapshot.selectedRoomId) ??
    atlasFloor?.rooms[0] ??
    null;
  const latestProject = recentProjects[0] ?? null;
  const resumeRoute = latestProject
    ? `/projects/${encodeURIComponent(latestProject.slug)}`
    : lastWorkRoute && lastWorkRoute !== '/'
      ? lastWorkRoute
      : null;
  const resumeLabel = latestProject ? `Resume: ${latestProject.name}` : 'Resume work';

  const uniqueAuthors = useMemo(() => {
    const map = new Map<string, { username: string; count: number }>();
    for (const p of posts) {
      const existing = map.get(p.username);
      if (existing) existing.count += 1;
      else map.set(p.username, { username: p.username, count: 1 });
    }
    return Array.from(map.values()).slice(0, 6);
  }, [posts]);

  const totalOpenTasks = useMemo(
    () => projects.reduce((sum, p) => sum + (p.openTaskCount || 0), 0),
    [projects],
  );

  const filteredArchiveProjects = useMemo(() => {
    const q = archiveQuery.trim().toLowerCase();
    if (!q) return projects.slice(0, 5);
    return projects
      .filter((p) => p.name.toLowerCase().includes(q) || (p.category || '').toLowerCase().includes(q))
      .slice(0, 5);
  }, [projects, archiveQuery]);

  const travelToPlaza = useCallback(
    (districtId: MasterplanDistrictId) => {
      setWorkspaceMode('explore');
      setViewMode('district');
      updateRenderSettings({ cameraMode: 'first-person' });
      const homeRoamActive = pathname === '/';
      setHomeRoam(homeRoamActive);
      window.dispatchEvent(new CustomEvent(NOCTURNE_HOME_ROAM_EVENT, { detail: { active: homeRoamActive } }));
      window.dispatchEvent(new CustomEvent(NOCTURNE_MASTERPLAN_TRAVEL_EVENT, {
        detail: { districtId, intentAlreadySet: true, forceWalk: true },
      }));
      setDirectoryOpen(false);
      setSettingsOpen(false);
    },
    [pathname, setViewMode, setWorkspaceMode, updateRenderSettings],
  );

  const enterRoomInWorld = useCallback(
    (roomId: string, route: string) => {
      setDirectoryOpen(false);
      setSettingsOpen(false);
      setWorkspaceMode('explore');
      setViewMode('district');
      updateRenderSettings({ cameraMode: 'first-person' });
      if (route === '/') {
        setHomeRoam(true);
        window.dispatchEvent(new CustomEvent(NOCTURNE_HOME_ROAM_EVENT, { detail: { active: true } }));
      }
      window.dispatchEvent(new CustomEvent(NOCTURNE_ROOM_TRAVEL_EVENT, { detail: { roomId } }));
      navigate(route);
    },
    [navigate, setViewMode, setWorkspaceMode, updateRenderSettings],
  );

  const openPlaceWorkspace = useCallback(
    (route: string, districtId: MasterplanDistrictId) => {
      setDirectoryOpen(false);
      setSettingsOpen(false);
      setViewMode('district');
      if (route === '/') {
        setHomeRoam(false);
        window.dispatchEvent(new CustomEvent(NOCTURNE_HOME_ROAM_EVENT, { detail: { active: false } }));
        setWorkspaceMode('explore');
      } else {
        setWorkspaceMode('destination');
      }
      window.dispatchEvent(new CustomEvent(NOCTURNE_MASTERPLAN_TRAVEL_EVENT, { detail: { districtId } }));
      navigate(route);
    },
    [navigate, setViewMode, setWorkspaceMode],
  );

  const walkCity = useCallback((
    districtId: MasterplanDistrictId = 'central-nexus',
    cameraMode: 'first-person' | 'third-person' = 'first-person',
  ) => {
    setDirectoryOpen(false);
    setSettingsOpen(false);
    setWorkspaceMode('explore');
    setViewMode('district');
    updateRenderSettings({ cameraMode });
    const homeRoamActive = pathname === '/';
    setHomeRoam(homeRoamActive);
    window.dispatchEvent(new CustomEvent(NOCTURNE_HOME_ROAM_EVENT, { detail: { active: homeRoamActive } }));
    window.dispatchEvent(
      new CustomEvent(NOCTURNE_MASTERPLAN_TRAVEL_EVENT, {
        detail: { districtId, intentAlreadySet: true, forceWalk: cameraMode === 'first-person' },
      }),
    );
  }, [pathname, setViewMode, setWorkspaceMode, updateRenderSettings]);

  useEffect(() => {
    const onStartRoam = (event: Event) => {
      const districtId = (event as CustomEvent<StartWorldRoamEventDetail>).detail?.districtId;
      walkCity(districtId ?? 'central-nexus');
    };
    window.addEventListener(NOCTURNE_START_ROAM_EVENT, onStartRoam);
    return () => window.removeEventListener(NOCTURNE_START_ROAM_EVENT, onStartRoam);
  }, [walkCity]);

  useEffect(() => {
    const bindings = [
      { id: 'world.camera.first-person', mode: 'first-person' as const },
      { id: 'world.camera.third-person', mode: 'third-person' as const },
      { id: 'world.camera.orbit', mode: 'orbit' as const },
    ];
    const onPerspectiveShortcut = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        directoryOpen ||
        settingsOpen ||
        hudHidden ||
        isProjectSanctuary ||
        (viewMode === 'district' && workspaceMode !== 'explore')
      ) {
        return;
      }
      const disabledIds = readDisabledShortcutIds();
      const binding = bindings.find(({ id }) =>
        matchShortcutEvent(id, event, { disabledIds }),
      );
      if (!binding) return;

      event.preventDefault();
      if (
        viewMode === 'overview' &&
        atlasSnapshot.state !== 'FIRST_PERSON_INTERIOR' &&
        binding.mode !== 'orbit'
      ) {
        walkCity(atlasSnapshot.selectedDistrictId ?? activeDistrict, binding.mode);
        return;
      }
      updateRenderSettings({ cameraMode: binding.mode });
    };

    window.addEventListener('keydown', onPerspectiveShortcut);
    return () => window.removeEventListener('keydown', onPerspectiveShortcut);
  }, [
    activeDistrict,
    atlasSnapshot.selectedDistrictId,
    atlasSnapshot.state,
    directoryOpen,
    hudHidden,
    isProjectSanctuary,
    settingsOpen,
    updateRenderSettings,
    viewMode,
    walkCity,
    workspaceMode,
  ]);

  const handleSelectAnchor = useCallback(
    (anchor: InteriorAnchorSpec) => {
      if (!choreography.districtId) return;
      window.dispatchEvent(
        new CustomEvent(NOCTURNE_INTERIOR_ANCHOR_EVENT, {
          detail: { districtId: choreography.districtId, anchorId: anchor.id },
        }),
      );
      window.dispatchEvent(
        new CustomEvent<SpatialTransitionSnapshot>(NOCTURNE_TRANSITION_EVENT, {
          detail: {
            type: 'display',
            phase: 'transitioning',
            label: anchor.label,
            toDistrictId: choreography.districtId,
            progress: 0.35,
          },
        }),
      );
    },
    [choreography.districtId],
  );

  const openCommandPalette = useCallback(() => {
    window.dispatchEvent(new CustomEvent('draftwork:open-palette'));
  }, []);

  const handleStickStart = (e: React.PointerEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    stickCenterRef.current = { x: rect.left + rect.width * 0.5, y: rect.top + rect.height * 0.5 };
    stickActiveRef.current = true;
    e.currentTarget.setPointerCapture(e.pointerId);
    handleStickMove(e);
  };

  const handleStickMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!stickActiveRef.current || !stickCenterRef.current) return;
    const maxR = 34;
    const rawX = e.clientX - stickCenterRef.current.x;
    const rawY = e.clientY - stickCenterRef.current.y;
    const mag = Math.hypot(rawX, rawY);
    const clamped = Math.min(maxR, mag);
    const nx = mag > 0.001 ? rawX / mag : 0;
    const ny = mag > 0.001 ? rawY / mag : 0;
    if (knobRef.current) {
      knobRef.current.style.transform = `translate3d(${(nx * clamped).toFixed(1)}px, ${(ny * clamped).toFixed(1)}px, 0)`;
    }
    window.dispatchEvent(
      new CustomEvent(NOCTURNE_VIRTUAL_MOVE_EVENT, { detail: { x: (nx * clamped) / maxR, z: -(ny * clamped) / maxR } }),
    );
  };

  const handleStickEnd = () => {
    stickActiveRef.current = false;
    stickCenterRef.current = null;
    if (knobRef.current) knobRef.current.style.transform = 'translate3d(0px, 0px, 0)';
    window.dispatchEvent(new CustomEvent(NOCTURNE_VIRTUAL_MOVE_EVENT, { detail: { x: 0, z: 0 } }));
  };

  const accentColor =
    theme === 'dark'
      ? DISTRICT_INK_ACCENTS[currentPlace.id].dark
      : DISTRICT_INK_ACCENTS[currentPlace.id].light;

  if (hudHidden) {
    return (
      <button
        type="button"
        onClick={() => setHudHidden(false)}
        className="fixed top-3 right-3 min-h-[40px] px-3 bg-canvas/85 border-b border-[var(--sketch-outline)]/40 text-ink text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        style={{ zIndex: SPATIAL_DEPTH_LAYERS['hud-chrome'].zIndex }}
        aria-label="Show navigation"
      >
        <Eye className="w-3.5 h-3.5" />
        Menu
      </button>
    );
  }

  const renderInteriorSurface = (dId: MasterplanDistrictId) => {
    switch (dId) {
      case 'central-nexus':
        return (
          <div className="grid gap-6 md:grid-cols-3 md:divide-x md:divide-line text-xs">
            <div className="md:pr-5">
              <p className="font-mono text-[10px] uppercase tracking-wider text-accent">Identity</p>
              <p className="font-display text-sm font-bold text-ink mt-1">
                {user ? user.displayName || user.username : 'Guest Explorer'}
              </p>
              <p className="text-[11px] text-ink-secondary mt-1">
                {user ? `@${user.username}` : 'Sign in to sync projects, wallet, and mastery.'}
              </p>
              <button
                type="button"
                onClick={() => openPlaceWorkspace(user ? `/u/${encodeURIComponent(user.username)}` : '/login', dId)}
                className="mt-2 font-mono text-[10.5px] font-semibold text-accent hover:underline inline-flex items-center gap-1 cursor-pointer"
              >
                {user ? 'Open profile' : 'Sign in'} <ArrowRight className="w-3 h-3" />
              </button>
            </div>
            <div className="md:px-5">
              <p className="font-mono text-[10px] uppercase tracking-wider text-ink-muted">Activity</p>
              <dl className="mt-1.5 space-y-1 font-mono text-[11px]">
                <div className="flex justify-between"><dt className="text-ink-muted">Projects</dt><dd className="text-ink font-semibold">{projects.length}</dd></div>
                <div className="flex justify-between"><dt className="text-ink-muted">Open tasks</dt><dd className="text-ink font-semibold">{totalOpenTasks}</dd></div>
                <div className="flex justify-between"><dt className="text-ink-muted">Posts</dt><dd className="text-ink font-semibold">{posts.length}</dd></div>
                <div className="flex justify-between"><dt className="text-ink-muted">Recent stops</dt><dd className="text-ink font-semibold">{recentDistricts.length}</dd></div>
              </dl>
            </div>
            <div className="md:pl-5">
              <p className="font-mono text-[10px] uppercase tracking-wider text-ink-muted">Dispatch</p>
              <div className="mt-1.5 grid grid-cols-2 gap-x-3 gap-y-1">
                {MASTERPLAN_DISTRICTS.filter((d) => d.id !== 'central-nexus').map((d) => (
                  <button
                    key={d.id}
                    type="button"
                    onClick={() =>
                      window.dispatchEvent(new CustomEvent(NOCTURNE_MASTERPLAN_TRAVEL_EVENT, { detail: { districtId: d.id, enterImmediately: true } }))
                    }
                    className="text-left font-mono text-[10px] text-ink-secondary hover:text-accent truncate cursor-pointer"
                  >
                    {d.code} {d.name}
                  </button>
                ))}
              </div>
            </div>
          </div>
        );
      case 'archive':
        return (
          <div className="space-y-3 text-xs">
            <div className="flex items-center gap-2 border-b border-[var(--sketch-outline)]/35 pb-2">
              <Search className="w-3.5 h-3.5 text-ink-muted shrink-0" />
              <input
                type="text"
                value={archiveQuery}
                onChange={(e) => setArchiveQuery(e.target.value)}
                placeholder="Search archived repositories & project docs..."
                className="w-full bg-transparent text-xs text-ink placeholder:text-ink-muted focus:outline-none"
                aria-label="Search Archive"
              />
            </div>
            <div className="divide-y divide-line max-h-36 overflow-y-auto">
              {filteredArchiveProjects.length === 0 ? (
                <p className="text-ink-muted py-1.5">No matching records loaded yet.</p>
              ) : (
                filteredArchiveProjects.map((p) => (
                  <Link
                    key={p.slug}
                    to={`/projects/${p.slug}`}
                    className="flex items-center justify-between py-2 hover:text-accent transition-colors"
                  >
                    <span className="text-ink font-medium truncate">{p.name}</span>
                    <span className="font-mono text-[10px] text-ink-muted">{p.category || 'project'}</span>
                  </Link>
                ))
              )}
            </div>
          </div>
        );
      case 'the-academy':
        return (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-x-5 gap-y-3 text-xs">
            {[
              { label: 'Language Atrium', route: '/academy/languages', note: 'Tracks' },
              { label: 'Architecture Hall', route: '/academy/architecture', note: 'Diagrams' },
              { label: 'Coding Labs', route: '/academy/labs', note: 'Sandboxed' },
              { label: 'AI Mentor Spire', route: '/academy/mentor', note: 'Socratic' },
              { label: 'Knowledge Library', route: '/academy/library', note: 'Reference' },
              { label: 'Lecture Theatre', route: '/academy/theatre', note: 'Videos' },
              { label: 'Assignments', route: '/academy/assignments', note: 'Practice' },
              { label: 'Forum', route: '/academy/forum', note: 'Q&A' },
            ].map((wing) => (
              <button
                key={wing.route}
                type="button"
                onClick={() => openPlaceWorkspace(wing.route, 'the-academy')}
                className="text-left pb-2 border-b border-line hover:border-accent transition-colors cursor-pointer"
              >
                <p className="text-[12px] font-bold text-ink truncate">{wing.label}</p>
                <p className="font-mono text-[9.5px] text-ink-muted mt-0.5">{wing.note}</p>
              </button>
            ))}
          </div>
        );
      case 'exchange':
        return (
          <div className="grid gap-6 md:grid-cols-2 md:divide-x md:divide-line text-xs">
            <div className="md:pr-5">
              <p className="font-mono text-[10px] uppercase text-amber font-semibold">DP Wallet · Non-Cash</p>
              <p className="text-ink-secondary mt-1">Non-transferable Draftwork Points ledger isolated from ISO currency.</p>
              <button
                type="button"
                onClick={() => openPlaceWorkspace('/wallet?section=dp', 'exchange')}
                className="mt-2 font-mono text-[10.5px] font-semibold text-accent hover:underline cursor-pointer"
              >
                Open DP Ledger →
              </button>
            </div>
            <div className="md:pl-5">
              <p className="font-mono text-[10px] uppercase text-teal font-semibold">Commerce · ISO Currency</p>
              <p className="text-ink-secondary mt-1">Independent marketplace settlements separate from DP and PR.</p>
              <button
                type="button"
                onClick={() => openPlaceWorkspace('/wallet?section=commerce', 'exchange')}
                className="mt-2 font-mono text-[10.5px] font-semibold text-accent hover:underline cursor-pointer"
              >
                Open Commerce →
              </button>
            </div>
          </div>
        );
      case 'commons':
        return (
          <div className="grid gap-6 md:grid-cols-3 md:divide-x md:divide-line text-xs">
            <div className="md:col-span-2 md:pr-5">
              <p className="font-mono text-[10px] uppercase text-ink-muted">Activity ({posts.length})</p>
              <div className="mt-1.5 space-y-1.5 max-h-28 overflow-y-auto">
                {posts.length === 0 ? (
                  <p className="text-ink-muted">No discussions loaded yet.</p>
                ) : (
                  posts.slice(0, 4).map((post) => (
                    <p key={post.id} className="truncate text-ink">
                      <span className="font-mono text-[10px] text-ink-muted mr-1.5">@{post.username}</span>
                      {post.content}
                    </p>
                  ))
                )}
              </div>
            </div>
            <div className="md:pl-5">
              <p className="font-mono text-[10px] uppercase text-ink-muted">Contributors</p>
              <ul className="mt-1.5 space-y-1 font-mono text-[10.5px]">
                {uniqueAuthors.length === 0 ? (
                  <li className="text-ink-muted">None loaded</li>
                ) : (
                  uniqueAuthors.map((a) => (
                    <li key={a.username} className="flex justify-between">
                      <span className="truncate">@{a.username}</span>
                      <span className="text-ink-muted">{a.count}</span>
                    </li>
                  ))
                )}
              </ul>
            </div>
          </div>
        );
      default: {
        const place = NOCTURNE_PLACES.find((p) => p.id === dId) ?? NOCTURNE_PLACES[0];
        return (
          <div className="flex flex-wrap items-center justify-between gap-4 text-xs">
            <div className="min-w-0">
              <p className="font-display text-sm font-bold text-ink">{place.label}</p>
              <p className="text-ink-secondary mt-0.5">{place.purpose}</p>
              {dId === 'project-district' ? (
                <p className="font-mono text-[10px] text-ink-muted mt-1">{projects.length} projects · {totalOpenTasks} open tasks</p>
              ) : null}
            </div>
            <button
              type="button"
              onClick={() => (dId === 'project-district' ? flyToDistrict('discover') : openPlaceWorkspace(place.route, dId))}
              className="h-9 px-3.5 rounded bg-accent-solid hover:bg-accent-solid-hover text-white text-xs font-semibold cursor-pointer inline-flex items-center gap-1.5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            >
              Open {place.label} <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>
        );
      }
    }
  };

  return (
    <div
      className="pointer-events-none fixed inset-0 select-none"
      style={{ zIndex: SPATIAL_DEPTH_LAYERS['hud-chrome'].zIndex }}
      data-testid="illustrated-spatial-hud"
      data-camera-mode={orientation.cameraMode}
      data-district={orientation.districtId}
      data-inside={String(orientation.insideBuilding)}
    >
      {/* ── MINIMAL GLOBAL UTILITY BAR (44px) — Location, Search, Theme, Account ── */}
      <header className="pointer-events-auto fixed top-0 inset-x-0 h-[44px] px-3 sm:px-5 flex items-center justify-between gap-3 bg-canvas/90 border-b border-[var(--sketch-outline)]/22">
        <div className="flex items-center gap-2 sm:gap-2.5 min-w-0">
          {previousContext && !isHomeRoute ? (
            <button
              type="button"
              onClick={returnToPreviousContext}
              className="h-9 w-9 shrink-0 text-ink-secondary hover:text-ink flex items-center justify-center cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
              aria-label={`Return to ${previousContext.label}`}
              title={`Return to ${previousContext.label}`}
            >
              <ArrowLeft className="w-3.5 h-3.5" />
            </button>
          ) : null}

          <Link
            to="/"
            onClick={() => {
              setDirectoryOpen(false);
              setSettingsOpen(false);
              setHomeRoam(false);
              window.dispatchEvent(new CustomEvent(NOCTURNE_HOME_ROAM_EVENT, { detail: { active: false } }));
            }}
            className="min-h-[36px] pr-1.5 shrink-0 text-ink inline-flex items-center gap-1.5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            aria-label="Draftwork Home"
          >
            <IllustratedSketchEmblem
              kind={routeArtifact.artifactKind}
              color={routeArtifact.primaryColorHex}
              secondary={routeArtifact.secondaryColorHex}
              className="w-4 h-4"
            />
            <span className="font-display text-[14px] font-bold tracking-tight hidden sm:inline">Draftwork</span>
          </Link>

          <span className="h-3.5 w-px bg-line shrink-0" aria-hidden="true" />

          <button
            type="button"
            onClick={() => {
              setSettingsOpen(false);
              setDirectoryOpen((v) => !v);
            }}
            aria-expanded={directoryOpen}
            data-testid="places-directory-button"
            className={`min-h-[36px] px-1 min-w-0 inline-flex items-center gap-1.5 cursor-pointer border-b-2 transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${
              directoryOpen ? 'border-accent text-ink' : 'border-transparent text-ink hover:border-[var(--sketch-outline)]/40'
            }`}
          >
            <span
              className="w-1.5 h-1.5 rounded-full shrink-0"
              style={{ backgroundColor: accentColor }}
              aria-hidden="true"
            />
            <span className="text-[12.5px] font-semibold truncate max-w-[140px] sm:max-w-[200px]">
              {isHomeRoute ? 'Locations' : routeLabel}
            </span>
            <span className="hidden md:inline font-mono text-[10px] text-ink-muted truncate max-w-[180px]">
              · {currentRoom.roomName}
            </span>
          </button>
        </div>

        <nav aria-label="Global utilities" className="flex items-center gap-1 sm:gap-1.5 shrink-0">
          <button
            type="button"
            onClick={openCommandPalette}
            className="min-h-[36px] px-2 text-ink-secondary hover:text-ink inline-flex items-center gap-1.5 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            aria-label="Search rooms and commands"
            title="Search (⌘K)"
          >
            <Search className="w-3.5 h-3.5" />
            <span className="hidden md:inline font-mono text-[10px] text-ink-muted">⌘K</span>
          </button>

          <button
            type="button"
            onClick={() => {
              const nextTheme = theme === 'dark' ? 'light' : 'dark';
              toggleTheme();
              updateRenderSettings({ timeOfDay: nextTheme === 'dark' ? 'night' : 'day' });
            }}
            className="min-h-[36px] w-8 text-ink-secondary hover:text-ink flex items-center justify-center cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            aria-label={`Switch to ${theme === 'dark' ? 'daylight paper' : 'twilight ink'} theme`}
            title={theme === 'dark' ? 'Sketchbook Daylight' : 'Twilight Ink'}
          >
            {theme === 'dark' ? <Sun className="w-3.5 h-3.5 text-amber" /> : <Moon className="w-3.5 h-3.5 text-accent" />}
          </button>

          <Link
            to={user ? `/u/${encodeURIComponent(user.username)}` : '/login'}
            className="min-h-[36px] px-2 text-ink hover:text-accent inline-flex items-center gap-1.5 text-[12px] font-semibold focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            aria-label={user ? 'Open profile' : 'Sign in'}
          >
            <User className="w-3.5 h-3.5" />
            <span className="hidden lg:inline">{user ? user.username : 'Sign in'}</span>
          </Link>
        </nav>
      </header>

      {/* ── UNBOXED WORLD-SPACE CITY ATLAS COMPOSITION WITH LIVE 3D WAYSTONE ── */}
      {viewMode === 'overview' && !homeRoam && (atlasState === 'CITY_ATLAS' || atlasState === 'BUILDING_HOVER') ? (() => {
        const isNightScene = renderSettings.timeOfDay === 'night';
        const heroPal = isNightScene ? ILLUSTRATED_PALETTES.dark : ILLUSTRATED_PALETTES.light;
        const [wr, wg, wb] = hexToRgb(heroPal.paper);
        const [rr, rg, rb] = hexToRgb(heroPal.ink);
        const heroWash = isNightScene
          ? `radial-gradient(ellipse 68% 62% at 0% 100%, rgba(${wr}, ${wg}, ${wb}, 0.88) 0%, rgba(${wr}, ${wg}, ${wb}, 0.50) 50%, rgba(${wr}, ${wg}, ${wb}, 0) 84%)`
          : `radial-gradient(ellipse 68% 62% at 0% 100%, rgba(${wr}, ${wg}, ${wb}, 0.90) 0%, rgba(${wr}, ${wg}, ${wb}, 0.56) 50%, rgba(${wr}, ${wg}, ${wb}, 0) 84%)`;
        return (
          <>
            <div
              aria-hidden="true"
              className="pointer-events-none fixed inset-0"
              style={{ background: heroWash }}
            />
            <div className="pointer-events-auto fixed left-5 bottom-5 sm:left-8 sm:bottom-8 max-w-[420px] w-[calc(100vw-2.5rem)]">
              <div className="relative flex flex-col gap-2" style={{ color: heroPal.ink }}>
                {/* Floating live cel-shaded 3D Waystone artifact with zero enclosing frame */}
                <div className="hidden sm:block pointer-events-auto mb-1 -ml-3">
                  <IllustratedArtifactViewport
                    spec={WORLD_WAYSTONE_ARTIFACT}
                    size={112}
                    label="Interactive 3D Draftwork Waystone"
                  />
                </div>

                <div
                  className="inline-flex items-center gap-2 font-mono text-[10.5px] uppercase tracking-[0.14em] font-bold"
                  style={{ color: heroPal.accent }}
                >
                  <Compass className="w-3.5 h-3.5" />
                  <span>City Atlas · Field Guide</span>
                </div>

                {hoveredAtlasBuilding ? (
                  <div
                    className="pb-2 border-b"
                    style={{ borderColor: `rgba(${rr}, ${rg}, ${rb}, 0.32)` }}
                  >
                    <p
                      className="font-display text-2xl sm:text-[28px] font-bold leading-tight tracking-[-0.03em]"
                      style={{ color: heroPal.ink }}
                    >
                      {hoveredAtlasBuilding.name}
                    </p>
                    <p
                      className="font-mono text-[11px] uppercase mt-1"
                      style={{ color: heroPal.inkSecondary }}
                    >
                      {hoveredAtlasBuilding.districtName} · {hoveredAtlasBuilding.totalRooms} rooms
                    </p>
                  </div>
                ) : (
                  <div
                    className="pb-2.5 border-b"
                    style={{ borderColor: `rgba(${rr}, ${rg}, ${rb}, 0.32)` }}
                  >
                    <h1
                      className="font-display text-2xl sm:text-[32px] font-bold leading-[1.08] tracking-[-0.03em]"
                      style={{ color: heroPal.ink }}
                    >
                      Enter a living illustrated world.
                    </h1>
                    <p
                      className="mt-1.5 text-[13px] leading-snug max-w-[36ch]"
                      style={{ color: heroPal.inkSecondary }}
                    >
                      Click any cel-shaded building to inspect its rooms, walk the streets, or step right into the Academy.
                    </p>
                  </div>
                )}

                <div className="pt-1.5 flex flex-wrap items-center gap-x-4 gap-y-2">
                  <Link
                    to="/academy"
                    className="min-h-[40px] px-4 rounded bg-accent-solid hover:bg-accent-solid-hover text-white text-xs font-bold inline-flex items-center gap-1.5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                  >
                    Open Academy
                    <ArrowRight className="w-3.5 h-3.5" />
                  </Link>
                  <button
                    type="button"
                    onClick={() => walkCity()}
                    className="min-h-[40px] border-b-2 hover:border-accent hover:text-accent text-xs font-bold cursor-pointer transition-colors"
                    style={{
                      color: heroPal.ink,
                      borderColor: `rgba(${rr}, ${rg}, ${rb}, 0.32)`,
                    }}
                  >
                    Walk city
                  </button>
                  <label className="sr-only" htmlFor="atlas-building-picker">Focus a building</label>
                  <select
                    id="atlas-building-picker"
                    data-testid="atlas-building-picker"
                    aria-label="Focus a building"
                    value={atlasSnapshot.selectedDistrictId ?? ''}
                    onChange={(event) => {
                      const districtId = event.target.value as MasterplanDistrictId;
                      if (districtId) sendAtlasCommand({ type: 'select-building', districtId });
                    }}
                    className="min-h-[38px] max-w-[220px] px-2 border border-[var(--sketch-outline)]/35 bg-canvas/85 text-ink text-xs font-semibold cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
                  >
                    <option value="">Focus a building…</option>
                    {atlasBuildings.map((building) => (
                      <option key={building.districtId} value={building.districtId}>
                        {building.name}
                      </option>
                    ))}
                  </select>
                  {resumeRoute ? (
                    <Link
                      to={resumeRoute}
                      onClick={() => {
                        beginInAppNavigation(resumeRoute);
                        navigate(resumeRoute);
                      }}
                      className="min-h-[40px] inline-flex items-center border-b border-transparent hover:border-accent hover:text-accent text-xs font-semibold transition-colors"
                      style={{ color: heroPal.inkSecondary }}
                    >
                      {resumeLabel}
                    </Link>
                  ) : null}
                  <Link
                    to="/dashboard"
                    className="min-h-[40px] inline-flex items-center border-b border-transparent hover:border-accent hover:text-accent text-xs font-semibold transition-colors"
                    style={{ color: heroPal.inkSecondary }}
                  >
                    Dashboard
                  </Link>
                </div>
              </div>
            </div>
          </>
        );
      })() : null}

      {/* ── OPEN BUILDING ARCHITECTURAL LEDGE (Zero card box) ── */}
      {viewMode === 'overview' &&
      atlasBuilding &&
      atlasFloor &&
      ['BUILDING_OVERVIEW', 'FLOOR_SELECTION', 'ROOM_SELECTION'].includes(atlasState) ? (
        <aside
          aria-label={`${atlasBuilding.name} building controls`}
          className="pointer-events-auto fixed right-0 top-[52px] md:top-[56px] bottom-0 w-[min(360px,100vw)] flex flex-col bg-canvas/94 border-l border-[var(--sketch-outline)]/30 text-ink overflow-hidden"
        >
          <div className="px-5 py-4 border-b border-line">
            <div className="flex items-center justify-between gap-2">
              <span className="font-mono text-[10px] font-bold uppercase tracking-wider text-accent">
                {atlasBuilding.code} · {atlasBuilding.districtName}
              </span>
              <div className="flex items-center gap-2">
                <label className="sr-only" htmlFor="atlas-building-picker-drawer">Switch building focus</label>
                <select
                  id="atlas-building-picker-drawer"
                  data-testid="atlas-building-picker-drawer"
                  aria-label="Switch building focus"
                  value={atlasBuilding.districtId}
                  onChange={(event) => {
                    const districtId = event.target.value as MasterplanDistrictId;
                    if (districtId && districtId !== atlasBuilding.districtId) {
                      sendAtlasCommand({ type: 'select-building', districtId });
                    }
                  }}
                  className="max-w-[142px] min-h-[32px] px-1.5 border border-[var(--sketch-outline)]/30 bg-canvas text-ink text-[10px] font-semibold cursor-pointer"
                >
                  {atlasBuildings.map((building) => (
                    <option key={building.districtId} value={building.districtId}>
                      {building.name}
                    </option>
                  ))}
                </select>
                <button
                  type="button"
                  onClick={() => sendAtlasCommand({ type: 'return-atlas', districtId: atlasBuilding.districtId })}
                  className="font-mono text-[10px] font-bold text-ink-secondary hover:text-accent cursor-pointer whitespace-nowrap"
                >
                  All buildings ↗
                </button>
              </div>
            </div>
            <h2 className="mt-1.5 font-display text-xl font-bold leading-tight tracking-[-0.02em]">
              {atlasBuilding.name}
            </h2>
            <p className="mt-1 text-xs text-ink-secondary leading-snug">{atlasBuilding.primaryFunction}</p>
          </div>

          <div className="px-5 py-3 border-b border-line">
            <p className="font-mono text-[10px] uppercase font-bold text-ink-muted mb-2">Floor level</p>
            <div className="flex flex-wrap gap-x-4 gap-y-1.5">
              {atlasBuilding.floors.map((fl) => (
                <button
                  key={fl.index}
                  type="button"
                  onClick={() => sendAtlasCommand({ type: 'set-floor', districtId: atlasBuilding.districtId, floorIndex: fl.index })}
                  aria-pressed={fl.index === atlasFloor.index}
                  className={`min-h-[36px] pb-0.5 font-mono text-[11px] font-bold cursor-pointer border-b-2 transition-colors ${
                    fl.index === atlasFloor.index
                      ? 'border-accent text-accent'
                      : 'border-transparent text-ink-secondary hover:text-ink'
                  }`}
                >
                  {fl.label}
                </button>
              ))}
            </div>
          </div>

          <div className="flex-1 overflow-y-auto px-5 py-3">
            <div className="flex justify-between font-mono text-[10px] uppercase font-bold text-ink-muted pb-2 border-b border-line">
              <span>Rooms · {atlasFloor.label}</span>
              <span>{atlasFloor.rooms.length}</span>
            </div>
            <div className="divide-y divide-line">
              {atlasFloor.rooms.map((rm) => (
                <button
                  key={rm.roomId}
                  type="button"
                  onClick={() => sendAtlasCommand({ type: 'set-room', districtId: atlasBuilding.districtId, roomId: rm.roomId })}
                  aria-pressed={rm.roomId === atlasSelectedRoom?.roomId}
                  className={`w-full text-left py-2.5 cursor-pointer transition-colors ${
                    rm.roomId === atlasSelectedRoom?.roomId ? 'text-accent' : 'text-ink hover:text-accent'
                  }`}
                >
                  <span className="block text-[12.5px] font-bold">{rm.name}</span>
                  <span className="block text-[11px] text-ink-secondary line-clamp-1 mt-0.5">{rm.purpose}</span>
                </button>
              ))}
            </div>
          </div>

          <div className="px-5 py-3.5 border-t border-line grid gap-2">
            <button
              type="button"
              data-testid="atlas-spawn-outside"
              onClick={() => travelToPlaza(atlasBuilding.districtId)}
              className="w-full min-h-[40px] rounded bg-accent-solid hover:bg-accent-solid-hover text-white text-xs font-bold cursor-pointer inline-flex items-center justify-center gap-1.5"
              title={`Spawn outside ${atlasBuilding.name} in the public plaza`}
            >
              <Compass className="w-3.5 h-3.5" aria-hidden="true" />
              Spawn outside · Walk
            </button>
            <div className="flex items-center gap-3">
              <button
                type="button"
                disabled={!atlasSelectedRoom}
                onClick={() =>
                  atlasSelectedRoom &&
                  sendAtlasCommand({ type: 'enter-room', districtId: atlasBuilding.districtId, roomId: atlasSelectedRoom.roomId })
                }
                className="flex-1 min-h-[40px] rounded border border-[var(--sketch-outline)]/35 hover:border-accent text-ink text-xs font-bold cursor-pointer disabled:opacity-45"
              >
                Enter room
              </button>
              <button
                type="button"
                disabled={!atlasSelectedRoom}
                onClick={() =>
                  atlasSelectedRoom &&
                  sendAtlasCommand({
                    type: 'open-workspace',
                    districtId: atlasBuilding.districtId,
                    roomId: atlasSelectedRoom.roomId,
                    route: atlasSelectedRoom.route,
                  })
                }
                className="min-h-[40px] px-2 border-b-2 border-[var(--sketch-outline)]/45 hover:border-accent text-ink hover:text-accent text-xs font-bold cursor-pointer disabled:opacity-45"
              >
                Open app
              </button>
            </div>
          </div>
        </aside>
      ) : null}

      {viewMode === 'overview' && atlasState === 'FIRST_PERSON_INTERIOR' ? (
        <button
          type="button"
          onClick={() => sendAtlasCommand({ type: 'return-building', districtId: atlasSnapshot.selectedDistrictId ?? undefined })}
          className="pointer-events-auto fixed left-4 top-[66px] min-h-[40px] px-2 bg-canvas/85 border-b border-[var(--sketch-outline)]/45 text-ink text-xs font-bold cursor-pointer"
        >
          ← Building exterior
        </button>
      ) : null}

      {/* ── INTERIOR ATRIUM LEDGE (Open bottom drafting bay) ── */}
      {showInteriorPanel && choreography.districtId ? (() => {
        const dId = choreography.districtId;
        const district = getMasterplanDistrictById(dId);
        const spec = DISTRICT_ARCHITECTURE_SPECS[dId];
        const activeAnchor = spec.anchors.find((a) => a.id === choreography.anchorId) ?? spec.anchors[0] ?? null;
        return (
          <section
            aria-label={`${district.name} interior interface`}
            className={`pointer-events-auto fixed inset-x-0 bottom-0 bg-canvas/94 border-t border-[var(--sketch-outline)]/35 text-ink overflow-hidden flex flex-col ${
              interiorExpanded ? 'top-[52px] md:top-[56px]' : 'max-h-[46vh]'
            }`}
          >
            <div className="px-5 py-3 border-b border-line flex flex-wrap items-center justify-between gap-2 max-w-6xl w-full mx-auto">
              <div className="min-w-0">
                <p className="font-mono text-[10px] font-bold uppercase tracking-wider text-accent">
                  {choreography.state} · {district.code} {district.name}
                </p>
                <p className="text-[11.5px] text-ink-secondary truncate">{spec.interiorTheme}</p>
              </div>
              <div className="flex items-center gap-4">
                <button
                  type="button"
                  onClick={() => setInteriorExpanded((v) => !v)}
                  className="min-h-[36px] text-ink-secondary hover:text-ink text-[11.5px] font-bold cursor-pointer inline-flex items-center gap-1"
                >
                  {interiorExpanded ? <X className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
                  {interiorExpanded ? 'Shrink' : 'Expand'}
                </button>
                <button
                  type="button"
                  onClick={() => window.dispatchEvent(new CustomEvent(NOCTURNE_CHOREOGRAPHY_EXIT_EVENT))}
                  className="min-h-[36px] text-ink hover:text-accent text-[11.5px] font-bold cursor-pointer inline-flex items-center gap-1"
                >
                  <DoorOpen className="w-3.5 h-3.5 text-accent" />
                  Exit
                </button>
              </div>
            </div>
            <div className="px-5 py-1.5 border-b border-line flex flex-wrap gap-x-5 gap-y-1 max-w-6xl w-full mx-auto">
              {spec.anchors.map((a) => (
                <button
                  key={a.id}
                  type="button"
                  onClick={() => handleSelectAnchor(a)}
                  className={`py-1.5 font-mono text-[10.5px] font-bold cursor-pointer border-b-2 transition-colors ${
                    activeAnchor?.id === a.id
                      ? 'border-accent text-accent'
                      : 'border-transparent text-ink-secondary hover:text-ink'
                  }`}
                >
                  {a.label}
                </button>
              ))}
            </div>
            <div className={`px-5 py-4 max-w-6xl w-full mx-auto ${interiorExpanded ? 'flex-1 overflow-y-auto' : 'overflow-y-auto'}`}>
              {renderInteriorSurface(dId)}
            </div>
          </section>
        );
      })() : null}

      {/* ── EXPLORATION CHROME (Strictly when walking in 3D world) ── */}
      {showExplorationChrome && !orientation.activeElevator ? (
        <>
          <div
            aria-hidden="true"
            className="pointer-events-none fixed left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-2 h-2 rounded-full border-2 border-[var(--sketch-outline)] bg-surface"
          />
          <div className="pointer-events-none fixed left-5 bottom-4 hidden sm:flex items-center gap-2.5 pb-1 border-b border-[var(--sketch-outline)]/35 font-mono text-[10px] font-bold text-ink">
            <span>WASD walk</span>
            <span className="text-ink-muted">·</span>
            <span>Shift run</span>
            <span className="text-ink-muted">·</span>
            <span>Drag look</span>
            <span className="text-ink-muted">·</span>
            <span>E interact</span>
          </div>
        </>
      ) : null}

      {showHoverCue && activeInteraction ? (
        <div
          aria-live="polite"
          className="pointer-events-none fixed left-1/2 -translate-x-1/2 bottom-[112px] px-2 pb-1 border-b border-[var(--sketch-outline)]/45 font-mono text-[10.5px] font-bold text-ink"
        >
          <span className="text-accent mr-1.5 uppercase">
            {activeInteraction.state === 'activated' ? 'Activating' : 'Interact'}
          </span>
          {activeInteraction.label}
        </div>
      ) : null}

      {showExplorationChrome && orientation.nearbyInteractable && !orientation.activeElevator ? (
        <div
          className="pointer-events-auto fixed left-1/2 -translate-x-1/2 bottom-[84px] sm:bottom-[44px] flex items-center gap-3.5 px-4 py-2 bg-canvas/90 border-t border-b border-[var(--sketch-outline)]/45 text-ink"
          data-testid="contextual-interact-prompt"
        >
          <span className="font-mono text-xs font-bold text-accent">[E]</span>
          <div className="min-w-0">
            <div className="text-xs font-bold leading-tight">{orientation.nearbyInteractable.actionLabel}</div>
            <div className="font-mono text-[10px] text-ink-muted leading-tight mt-0.5">
              {orientation.nearbyInteractable.label} · {orientation.nearbyInteractable.distanceM}m
            </div>
          </div>
          <button
            type="button"
            onClick={() => window.dispatchEvent(new CustomEvent(NOCTURNE_INTERACT_EVENT))}
            className="min-h-[36px] px-3 rounded bg-accent-solid text-white text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
          >
            <DoorOpen className="w-3.5 h-3.5" />
            Use
          </button>
        </div>
      ) : null}

      {orientation.activeElevator ? (
        <aside
          aria-label="Elevator floor selector"
          className="pointer-events-auto fixed right-5 bottom-24 sm:bottom-12 w-[212px] bg-canvas/92 border-t border-b border-[var(--sketch-outline)]/45 py-3 px-3.5 text-ink"
          data-testid="elevator-cabin-panel"
        >
          <div className="flex items-center justify-between border-b border-line pb-1.5 mb-2">
            <span className="font-mono text-[10px] font-bold uppercase text-ink-muted">
              {orientation.activeElevator.label}
            </span>
            <span className="font-mono text-xs font-bold text-accent">
              L{orientation.activeElevator.currentFloor + 1}
              {orientation.activeElevator.moving ? ' →' : ''}
            </span>
          </div>
          <div className="divide-y divide-line">
            {orientation.activeElevator.floors
              .slice()
              .reverse()
              .map((fl) => {
                const isCurrent =
                  orientation.activeElevator!.currentFloor === fl.index && !orientation.activeElevator!.moving;
                return (
                  <button
                    key={fl.index}
                    type="button"
                    onClick={() =>
                      window.dispatchEvent(
                        new CustomEvent(NOCTURNE_ELEVATOR_COMMAND_EVENT, {
                          detail: { elevatorId: orientation.activeElevator!.elevatorId, targetFloor: fl.index },
                        }),
                      )
                    }
                    className={`w-full min-h-[38px] px-1 flex items-center justify-between font-mono text-[11px] font-bold cursor-pointer ${
                      isCurrent ? 'text-accent' : 'text-ink hover:text-accent'
                    }`}
                  >
                    <span>{fl.label}</span>
                    <span className="text-ink-muted">{fl.elevationY.toFixed(0)}m</span>
                  </button>
                );
              })}
          </div>
        </aside>
      ) : null}

      {isHomeRoute && homeRoam && !directoryOpen && !settingsOpen && !inTransit ? (
        <button
          type="button"
          onClick={() => {
            setHomeRoam(false);
            window.dispatchEvent(new CustomEvent(NOCTURNE_HOME_ROAM_EVENT, { detail: { active: false } }));
          }}
          className="pointer-events-auto fixed right-5 bottom-4 min-h-[40px] px-2 bg-canvas/85 border-b border-[var(--sketch-outline)]/45 text-ink text-xs font-bold cursor-pointer"
        >
          Back to overview
        </button>
      ) : null}

      {showMobileControls ? (
        <>
          <div
            onPointerDown={handleStickStart}
            onPointerMove={handleStickMove}
            onPointerUp={handleStickEnd}
            onPointerCancel={handleStickEnd}
            aria-label="Movement joystick"
            className="pointer-events-auto fixed left-4 w-[88px] h-[88px] rounded-full border-2 border-[var(--sketch-outline)]/65 bg-canvas/75 flex items-center justify-center touch-none"
            style={{ bottom: 'max(18px, env(safe-area-inset-bottom))' }}
          >
            <div
              ref={knobRef}
              className="w-[34px] h-[34px] rounded-full bg-accent-solid border-2 border-[var(--sketch-outline)] pointer-events-none"
            />
          </div>
          {orientation.nearbyInteractable ? (
            <button
              type="button"
              onClick={() => window.dispatchEvent(new CustomEvent(NOCTURNE_INTERACT_EVENT))}
              className="pointer-events-auto fixed right-5 h-12 px-4 rounded bg-accent-solid text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
              style={{ bottom: 'max(28px, env(safe-area-inset-bottom))' }}
            >
              <DoorOpen className="w-4 h-4" />
              Use
            </button>
          ) : null}
        </>
      ) : null}

      {/* ── OPEN PLACES & 74-ROOM DRAFTING LEDGER DRAWER ── */}
      {directoryOpen ? (
        <>
          <div
            aria-hidden="true"
            onClick={() => setDirectoryOpen(false)}
            className="pointer-events-auto fixed inset-0 top-[52px] md:top-[56px] bg-black/30"
            style={{ zIndex: SPATIAL_DEPTH_LAYERS['hud-drawer'].zIndex - 1 }}
          />
          <aside
            aria-label="Places directory"
            className="pointer-events-auto fixed top-[52px] md:top-[56px] left-0 bottom-0 w-[min(390px,100vw)] bg-canvas border-r border-[var(--sketch-outline)]/35 flex flex-col text-ink"
            style={{ zIndex: SPATIAL_DEPTH_LAYERS['hud-drawer'].zIndex }}
          >
            <div className="h-12 px-5 border-b border-line flex items-center justify-between gap-2 shrink-0">
              <div className="font-display text-sm font-bold tracking-tight">World Atlas &amp; Places</div>
              <div className="flex items-center gap-3">
                <Link
                  to="/projects/create"
                  onClick={() => setDirectoryOpen(false)}
                  className="min-h-[34px] px-3 rounded bg-accent-solid text-white text-[11px] font-bold inline-flex items-center gap-1"
                >
                  <Plus className="w-3 h-3" />
                  New
                </Link>
                <button
                  type="button"
                  onClick={() => setDirectoryOpen(false)}
                  className="w-9 h-9 text-ink-secondary hover:text-ink flex items-center justify-center cursor-pointer"
                  aria-label="Close places directory"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="px-5 py-3 border-b border-line shrink-0">
              <div className="flex items-center gap-2 border-b border-[var(--sketch-outline)]/35 pb-1.5">
                <Search className="w-3.5 h-3.5 text-ink-muted shrink-0" />
                <input
                  type="text"
                  value={directoryQuery}
                  onChange={(e) => setDirectoryQuery(e.target.value)}
                  placeholder="Find districts, buildings, or rooms…"
                  aria-label="Filter places and rooms"
                  className="flex-1 bg-transparent text-xs text-ink placeholder:text-ink-muted focus:outline-none"
                />
                {directoryQuery ? (
                  <button
                    type="button"
                    onClick={() => setDirectoryQuery('')}
                    className="text-ink-muted hover:text-ink cursor-pointer"
                    aria-label="Clear filter"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                ) : null}
              </div>
            </div>

            <div className="flex-1 overflow-y-auto no-scrollbar px-5 py-2">
              {directoryQuery.trim() ? (
                (() => {
                  const matches = searchEndpointRooms(directoryQuery)
                    .map((rm) => ({ room: rm, route: resolveDynamicRouteWithContext(rm) }))
                    .filter((entry): entry is { room: typeof entry.room; route: string } => entry.route !== null);
                  return matches.length === 0 ? (
                    <p className="py-8 text-xs text-ink-muted text-center">No matching rooms.</p>
                  ) : (
                    <div className="divide-y divide-line">
                      {matches.map(({ room: rm, route: targetRoute }) => (
                        <div key={rm.roomId} className="py-2.5 flex items-center justify-between gap-2">
                          <button
                            type="button"
                            onClick={() => openPlaceWorkspace(targetRoute, rm.districtId)}
                            className="min-w-0 flex-1 text-left cursor-pointer hover:text-accent transition-colors"
                          >
                            <div className="text-xs font-bold text-ink truncate">{rm.roomName}</div>
                            <div className="font-mono text-[10px] text-ink-muted truncate">
                              {rm.buildingName} · {rm.floorLabel}
                            </div>
                          </button>
                          <button
                            type="button"
                            onClick={() => enterRoomInWorld(rm.roomId, targetRoute)}
                            className="min-h-[34px] text-[10.5px] font-mono font-bold text-accent hover:underline shrink-0 cursor-pointer inline-flex items-center gap-1"
                          >
                            <DoorOpen className="w-3 h-3" />
                            Enter
                          </button>
                        </div>
                      ))}
                    </div>
                  );
                })()
              ) : (
                <>
                  {recentProjects.length > 0 ? (
                    <div className="py-3 border-b border-line mb-1">
                      <p className="font-mono text-[10px] uppercase font-bold text-ink-muted mb-1.5">Recent projects</p>
                      <div className="space-y-1">
                        {recentProjects.slice(0, 3).map((item) => (
                          <Link
                            key={item.slug}
                            to={`/projects/${encodeURIComponent(item.slug)}`}
                            onClick={() => setDirectoryOpen(false)}
                            className="flex items-center justify-between py-1 text-xs font-semibold text-ink hover:text-accent"
                          >
                            <span className="truncate">{item.name}</span>
                            <ArrowUpRight className="w-3.5 h-3.5 text-ink-muted shrink-0" />
                          </Link>
                        ))}
                      </div>
                    </div>
                  ) : null}

                  <div className="divide-y divide-line">
                    {NOCTURNE_PLACES.map((place, idx) => {
                      const isActive = currentPlace.id === place.id;
                      const rooms = getEndpointRoomsByDistrict(place.id)
                        .map((rm) => ({ room: rm, route: resolveDynamicRouteWithContext(rm) }))
                        .filter((entry): entry is { room: typeof entry.room; route: string } => entry.route !== null);
                      const isExpanded = expandedDistrictId === place.id;
                      const inkHex = theme === 'dark' ? DISTRICT_INK_ACCENTS[place.id].dark : DISTRICT_INK_ACCENTS[place.id].light;
                      return (
                        <div key={place.id} className="py-3">
                          <div className="flex items-center justify-between gap-2">
                            <button
                              type="button"
                              onClick={() => openPlaceWorkspace(place.route, place.id)}
                              className="min-w-0 flex-1 text-left cursor-pointer group"
                            >
                              <div className="flex items-center gap-2.5">
                                <span
                                  className="font-mono text-[10.5px] font-bold shrink-0"
                                  style={{ color: inkHex }}
                                >
                                  0{idx + 1}
                                </span>
                                <span className={`text-[13px] font-bold truncate group-hover:text-accent transition-colors ${isActive ? 'text-accent' : 'text-ink'}`}>
                                  {place.label}
                                </span>
                              </div>
                              <p className="text-[11px] text-ink-secondary truncate mt-0.5 pl-6">{place.purpose}</p>
                            </button>

                            <div className="flex items-center gap-3 shrink-0">
                              <button
                                type="button"
                                onClick={() => setExpandedDistrictId(isExpanded ? null : place.id)}
                                className="min-h-[34px] font-mono text-[10px] font-bold text-ink-muted hover:text-ink cursor-pointer"
                                aria-expanded={isExpanded}
                              >
                                {rooms.length}r
                              </button>
                              <button
                                type="button"
                                onClick={() => travelToPlaza(place.id)}
                                className="min-h-[34px] text-[10px] font-mono font-bold text-accent hover:underline inline-flex items-center gap-1 cursor-pointer"
                                title={`Walk to ${place.worldName}`}
                              >
                                <Compass className="w-3 h-3" />
                                Walk
                              </button>
                            </div>
                          </div>

                          {isExpanded ? (
                            <div className="mt-2 pl-6 divide-y divide-line/60">
                              {rooms.map(({ room: rm, route: targetRoute }) => (
                                <div key={rm.roomId} className="py-2 flex items-center justify-between gap-2">
                                  <button
                                    type="button"
                                    onClick={() => openPlaceWorkspace(targetRoute, rm.districtId)}
                                    className="min-w-0 flex-1 text-left cursor-pointer hover:text-accent"
                                  >
                                    <div className="text-[11.5px] font-semibold text-ink truncate">{rm.roomName}</div>
                                    <div className="font-mono text-[9.5px] text-ink-muted truncate">{rm.floorLabel}</div>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => enterRoomInWorld(rm.roomId, targetRoute)}
                                    className="min-h-[32px] font-mono text-[10px] font-bold text-accent hover:underline shrink-0 cursor-pointer"
                                  >
                                    Enter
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
          </aside>
        </>
      ) : null}

      {/* ── OPEN DISPLAY CALIBRATION LEDGE ── */}
      {settingsOpen ? (
        <aside
          aria-label="Display settings"
          className="pointer-events-auto fixed top-[52px] md:top-[56px] right-0 bottom-0 w-[min(400px,100vw)] bg-canvas border-l border-[var(--sketch-outline)]/35 flex flex-col text-ink overflow-y-auto"
          style={{ zIndex: SPATIAL_DEPTH_LAYERS['hud-drawer'].zIndex }}
        >
          <div className="h-12 px-5 border-b border-line flex items-center justify-between shrink-0">
            <span className="font-display text-sm font-bold tracking-tight">Display &amp; Rendering</span>
            <button
              type="button"
              onClick={() => setSettingsOpen(false)}
              className="w-9 h-9 text-ink-secondary hover:text-ink flex items-center justify-center cursor-pointer"
              aria-label="Close display settings"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="px-5 py-4">
            <SpatialSettingsPanel />
          </div>
        </aside>
      ) : null}

      <NocturneTransitTerminal />
    </div>
  );
}

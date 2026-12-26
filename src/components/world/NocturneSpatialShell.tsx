import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import {
  ArrowLeft,
  ArrowUpRight,
  Compass,
  DoorOpen,
  Eye,
  EyeOff,
  Footprints,
  Map as MapIcon,
  Maximize2,
  Moon,
  Plus,
  Search,
  SlidersHorizontal,
  Sun,
  Sunset,
  User,
  X,
} from 'lucide-react';
import { useAuth } from '../../app/AuthContext';
import { useSpatial } from '../../app/SpatialContext';
import { useTheme } from '../../app/ThemeContext';
import { useWorld } from '../../app/WorldContext';
import type { MasterplanDistrictId } from '../../lib/nocturneMasterplan';
import {
  NOCTURNE_PLACES,
  resolveHeaderRouteLabel,
  resolvePlaceForRoute,
  shouldShowWorldExplorationChrome,
} from '../../lib/nocturneNavigation';
import {
  NOCTURNE_ELEVATOR_COMMAND_EVENT,
  NOCTURNE_HOME_ROAM_EVENT,
  NOCTURNE_INTERACT_EVENT,
  NOCTURNE_MASTERPLAN_TRAVEL_EVENT,
  NOCTURNE_ORIENTATION_EVENT,
  NOCTURNE_ROOM_TRAVEL_EVENT,
  NOCTURNE_TRANSIT_JOURNEY_EVENT,
  NOCTURNE_VIRTUAL_MOVE_EVENT,
  type NocturneOrientationSnapshot,
  type TransitJourneySnapshot,
} from '../../lib/nocturneEvents';
import {
  getConcreteNavigationRoute,
  getEndpointRoomsByDistrict,
  resolveEndpointRoomForUrl,
  searchEndpointRooms,
} from '../../lib/nocturneEndpointRegistry';
import { SpatialSettingsPanel } from '../settings/SpatialSettingsPanel';
import NocturneTransitTerminal from './NocturneTransitTerminal';

/**
 * NOCTURNE — Unified Spatial Computing Shell.
 *
 * Replaces the previous competing double headers with ONE calm, theme-aware
 * 48px navigation rail shared across both World Exploration and Focused Work:
 *  - Left:   Brand + Back + Unified Place Breadcrumb (clickable to switch places)
 *  - Center: World | Split | Focus viewpoint switch (on workspace routes)
 *  - Right:  Places · Search (⌘K) · Display · Profile
 *
 * Game exploration chrome (gaze crosshair, WASD legend, touch joystick, gaze
 * prompt) is strictly gated by `shouldShowWorldExplorationChrome()` so it NEVER
 * appears on top of dashboards, documents, wallets, forms, or mobile panels.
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

function formatHeadingCardinal(deg: number): string {
  const dirs = ['S', 'SW', 'W', 'NW', 'N', 'NE', 'E', 'SE'];
  return dirs[Math.round(deg / 45) % 8] ?? 'S';
}

export function NocturneSpatialShell() {
  const navigate = useNavigate();
  const { pathname, search } = useLocation();
  const { user } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const { renderSettings, updateRenderSettings, cycleTimeOfDay, capabilities } = useSpatial();
  const {
    activeDistrict,
    viewMode,
    setViewMode,
    workspaceMode,
    setWorkspaceMode,
    enterOverview,
    hudHidden,
    setHudHidden,
    previousContext,
    returnToPreviousContext,
    activeProjectTelemetry,
    isProjectSanctuary,
    recentProjects,
  } = useWorld();

  const [orientation, setOrientation] = useState<NocturneOrientationSnapshot>(INITIAL_ORIENTATION);
  const [directoryOpen, setDirectoryOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [displayMenuOpen, setDisplayMenuOpen] = useState(false);
  const [directoryQuery, setDirectoryQuery] = useState('');
  const [expandedDistrictId, setExpandedDistrictId] = useState<MasterplanDistrictId | null>(null);
  const [homeRoam, setHomeRoam] = useState(false);
  const [inTransit, setInTransit] = useState(false);

  const displayMenuRef = useRef<HTMLDivElement | null>(null);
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
      if (typeof route === 'string' && route.startsWith('/')) {
        navigate(route);
      }
    };
    const onHomeRoam = (e: Event) => {
      const active = Boolean((e as CustomEvent<{ active?: boolean }>).detail?.active);
      setHomeRoam(active);
    };
    const onJourney = (e: Event) => {
      const detail = (e as CustomEvent<TransitJourneySnapshot>).detail;
      setInTransit(Boolean(detail?.active));
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (directoryOpen) setDirectoryOpen(false);
        else if (settingsOpen) setSettingsOpen(false);
        else if (displayMenuOpen) setDisplayMenuOpen(false);
        else if (homeRoam && pathname === '/') {
          setHomeRoam(false);
          window.dispatchEvent(new CustomEvent(NOCTURNE_HOME_ROAM_EVENT, { detail: { active: false } }));
        }
      }
    };

    window.addEventListener(NOCTURNE_ORIENTATION_EVENT, onOrientation);
    window.addEventListener('nocturne:navigate', onNavigate);
    window.addEventListener(NOCTURNE_HOME_ROAM_EVENT, onHomeRoam);
    window.addEventListener(NOCTURNE_TRANSIT_JOURNEY_EVENT, onJourney);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener(NOCTURNE_ORIENTATION_EVENT, onOrientation);
      window.removeEventListener('nocturne:navigate', onNavigate);
      window.removeEventListener(NOCTURNE_HOME_ROAM_EVENT, onHomeRoam);
      window.removeEventListener(NOCTURNE_TRANSIT_JOURNEY_EVENT, onJourney);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [directoryOpen, displayMenuOpen, homeRoam, navigate, pathname, settingsOpen]);

  useEffect(() => {
    if (!displayMenuOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      if (displayMenuRef.current && !displayMenuRef.current.contains(e.target as Node)) {
        setDisplayMenuOpen(false);
      }
    };
    window.addEventListener('pointerdown', onPointerDown);
    return () => window.removeEventListener('pointerdown', onPointerDown);
  }, [displayMenuOpen]);

  const isHomeRoute = activeDistrict === 'home' && pathname === '/';
  const workspaceVisible =
    !isHomeRoute &&
    !isProjectSanctuary &&
    viewMode === 'district' &&
    workspaceMode !== 'explore' &&
    !hudHidden;

  const isTransitDeck =
    orientation.floorLabel.includes('Platform') || orientation.floorLabel.includes('Subway');
  const homeHeroVisible =
    isHomeRoute &&
    viewMode === 'district' &&
    !homeRoam &&
    !inTransit &&
    !isTransitDeck &&
    orientation.districtId === 'central-nexus';

  const currentPlace = resolvePlaceForRoute(pathname, search);
  const currentRoom = resolveEndpointRoomForUrl(pathname, search);
  const routeLabel = activeProjectTelemetry?.name || resolveHeaderRouteLabel(pathname);

  const showExplorationChrome = shouldShowWorldExplorationChrome({
    cameraMode: renderSettings.cameraMode,
    viewMode,
    workspaceVisible,
    isProjectSanctuary,
    homeHeroVisible,
    overlayOpen: directoryOpen || settingsOpen || displayMenuOpen,
    inTransit,
  });

  const showMobileControls = showExplorationChrome && capabilities.coarsePointer;

  const travelToPlaza = useCallback(
    (districtId: MasterplanDistrictId) => {
      setViewMode('district');
      setWorkspaceMode('explore');
      updateRenderSettings({ cameraMode: 'first-person' });
      if (pathname === '/') {
        setHomeRoam(true);
        window.dispatchEvent(new CustomEvent(NOCTURNE_HOME_ROAM_EVENT, { detail: { active: true } }));
      }
      window.dispatchEvent(new CustomEvent(NOCTURNE_MASTERPLAN_TRAVEL_EVENT, { detail: { districtId } }));
      setDirectoryOpen(false);
      setSettingsOpen(false);
      setDisplayMenuOpen(false);
    },
    [pathname, setViewMode, setWorkspaceMode, updateRenderSettings],
  );

  const enterRoomInWorld = useCallback(
    (roomId: string, route: string) => {
      setDirectoryOpen(false);
      setSettingsOpen(false);
      setDisplayMenuOpen(false);
      setViewMode('district');
      setWorkspaceMode('explore');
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
      setDisplayMenuOpen(false);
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

  const enterCurrentDistrictWorld = useCallback(() => {
    setViewMode('district');
    setWorkspaceMode('explore');
    updateRenderSettings({ cameraMode: 'first-person' });
    if (isHomeRoute) {
      setHomeRoam(true);
      window.dispatchEvent(new CustomEvent(NOCTURNE_HOME_ROAM_EVENT, { detail: { active: true } }));
    }
    setDirectoryOpen(false);
    setDisplayMenuOpen(false);
  }, [isHomeRoute, setViewMode, setWorkspaceMode, updateRenderSettings]);

  const toggleCameraMode = useCallback(() => {
    if (viewMode === 'overview') {
      setViewMode('district');
      updateRenderSettings({ cameraMode: 'first-person' });
      setDisplayMenuOpen(false);
      return;
    }
    updateRenderSettings({
      cameraMode: renderSettings.cameraMode === 'first-person' ? 'orbit' : 'first-person',
    });
    setDisplayMenuOpen(false);
  }, [renderSettings.cameraMode, setViewMode, updateRenderSettings, viewMode]);

  const triggerInteract = useCallback(() => {
    window.dispatchEvent(new CustomEvent(NOCTURNE_INTERACT_EVENT));
  }, []);

  const selectElevatorFloor = useCallback((elevatorId: string, targetFloor: number) => {
    window.dispatchEvent(
      new CustomEvent(NOCTURNE_ELEVATOR_COMMAND_EVENT, { detail: { elevatorId, targetFloor } }),
    );
  }, []);

  const openCommandPalette = useCallback(() => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', metaKey: true }));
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
    if (knobRef.current) {
      knobRef.current.style.transform = 'translate3d(0px, 0px, 0)';
    }
    window.dispatchEvent(new CustomEvent(NOCTURNE_VIRTUAL_MOVE_EVENT, { detail: { x: 0, z: 0 } }));
  };

  const TimeIcon =
    renderSettings.timeOfDay === 'day' ? Sun : renderSettings.timeOfDay === 'evening' ? Sunset : Moon;
  const isWalkingCamera = renderSettings.cameraMode === 'first-person' && viewMode !== 'overview';
  const showViewSwitch = !isHomeRoute && !isProjectSanctuary && viewMode === 'district';

  const activeTelemetryLabel = activeProjectTelemetry
    ? [
        activeProjectTelemetry.tasksTotal > 0
          ? `${activeProjectTelemetry.tasksCompleted}/${activeProjectTelemetry.tasksTotal} tasks`
          : null,
        `${activeProjectTelemetry.membersCount} ${activeProjectTelemetry.membersCount === 1 ? 'member' : 'members'}`,
      ]
        .filter(Boolean)
        .join(' · ')
    : null;

  if (hudHidden) {
    return (
      <button
        type="button"
        onClick={() => setHudHidden(false)}
        className="fixed top-3 right-3 z-40 h-8 px-2.5 bg-canvas/92 border border-line-strong text-ink text-[11px] font-mono inline-flex items-center gap-1.5 cursor-pointer hover:border-accent"
        aria-label="Show navigation"
      >
        <Eye className="w-3.5 h-3.5" />
        Menu
      </button>
    );
  }

  return (
    <div
      className="pointer-events-none fixed inset-0 z-30 select-none"
      data-testid="nocturne-spatial-shell"
      data-camera-mode={orientation.cameraMode}
      data-district={orientation.districtId}
      data-inside={String(orientation.insideBuilding)}
      data-floor={orientation.floorLabel}
      data-exploration-chrome={String(showExplorationChrome)}
    >
      {/* ── UNIFIED SINGLE TOP NAVIGATION BAR (Theme-Aware, 48px) ── */}
      <header
        aria-label="Nocturne unified navigation"
        className="pointer-events-auto fixed top-0 inset-x-0 h-[48px] px-3 sm:px-5 flex items-center justify-between gap-2 bg-canvas/92 border-b border-line text-ink"
        style={{ paddingTop: 'env(safe-area-inset-top)' }}
      >
        {/* Left: Brand + Back + Unified Context Breadcrumb */}
        <div className="flex items-center gap-2 min-w-0">
          <Link
            to="/"
            onClick={() => {
              setHomeRoam(false);
              window.dispatchEvent(new CustomEvent(NOCTURNE_HOME_ROAM_EVENT, { detail: { active: false } }));
            }}
            className="font-display text-[13.5px] font-semibold tracking-[-0.025em] text-ink shrink-0 hover:text-accent transition-colors"
          >
            Draftwork
          </Link>

          <span className="h-3.5 w-px bg-line shrink-0" aria-hidden="true" />

          {previousContext && !isHomeRoute ? (
            <button
              type="button"
              onClick={returnToPreviousContext}
              className="h-7 px-1 -ml-1 inline-flex items-center gap-1 text-[11.5px] text-ink-muted hover:text-ink transition-colors cursor-pointer shrink-0"
              aria-label={`Back to ${previousContext.label}`}
              title={`Back to ${previousContext.label}`}
            >
              <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
            </button>
          ) : null}

          <button
            type="button"
            onClick={() => setDirectoryOpen((v) => !v)}
            className="flex items-center gap-1.5 min-w-0 h-8 px-1.5 -mx-1 hover:bg-surface-hover transition-colors cursor-pointer text-left"
            aria-label="Switch place"
            aria-expanded={directoryOpen}
          >
            {workspaceVisible || isProjectSanctuary ? (
              <>
                <span className="text-[12.5px] font-medium text-ink truncate max-w-[140px] sm:max-w-[200px]">
                  {routeLabel}
                </span>
                <span className="hidden md:inline font-mono text-[10.5px] text-ink-muted shrink-0">
                  · {currentPlace.worldName}
                </span>
                <span className="hidden lg:inline font-mono text-[10.5px] text-ink-muted truncate max-w-[220px]">
                  · {currentRoom.floorLabel} · {currentRoom.roomName}
                </span>
                {activeTelemetryLabel ? (
                  <span className="hidden xl:inline font-mono text-[10.5px] text-ink-muted shrink-0 tabular-nums">
                    · {activeTelemetryLabel}
                  </span>
                ) : null}
              </>
            ) : (
              <>
                <span className="text-[12.5px] font-medium text-ink truncate max-w-[140px] sm:max-w-none">
                  {isHomeRoute && !homeRoam ? 'Home' : orientation.districtName}
                </span>
                {isHomeRoute && !homeRoam ? (
                  <span className="hidden sm:inline font-mono text-[10.5px] text-ink-muted truncate">
                    · {orientation.districtName}
                  </span>
                ) : orientation.roomName && showExplorationChrome ? (
                  <span className="hidden sm:inline font-mono text-[10.5px] text-ink-muted truncate">
                    · {orientation.roomName}
                  </span>
                ) : null}
                {isTransitDeck ? (
                  <span className="hidden md:inline font-mono text-[10.5px] text-accent shrink-0">
                    · {orientation.floorLabel}
                  </span>
                ) : showExplorationChrome ? (
                  <span className="hidden lg:inline font-mono text-[10.5px] text-ink-muted shrink-0 tabular-nums">
                    · {orientation.floorLabel} · {formatHeadingCardinal(orientation.headingDeg)}
                  </span>
                ) : null}
              </>
            )}
          </button>
        </div>

        {/* Center: Unified Viewpoint Switch (World | Split | Focus) on Desktop Workspace Routes */}
        {showViewSwitch ? (
          <div
            role="group"
            aria-label="Workspace viewpoint"
            className="hidden md:flex items-center border border-line bg-surface/80 p-0.5 shrink-0"
          >
            <button
              type="button"
              onClick={enterCurrentDistrictWorld}
              aria-pressed={!workspaceVisible}
              className={`h-7 px-3 text-[11.5px] font-medium transition-colors cursor-pointer ${
                !workspaceVisible ? 'bg-accent-solid text-white' : 'text-ink-secondary hover:text-ink'
              }`}
            >
              World
            </button>
            <button
              type="button"
              onClick={() => setWorkspaceMode('destination')}
              aria-pressed={workspaceVisible && workspaceMode === 'destination'}
              className={`h-7 px-3 text-[11.5px] font-medium transition-colors cursor-pointer ${
                workspaceVisible && workspaceMode === 'destination'
                  ? 'bg-accent-solid text-white'
                  : 'text-ink-secondary hover:text-ink'
              }`}
            >
              Split
            </button>
            <button
              type="button"
              onClick={() => setWorkspaceMode('focused')}
              aria-pressed={workspaceVisible && workspaceMode === 'focused'}
              className={`h-7 px-3 text-[11.5px] font-medium transition-colors cursor-pointer ${
                workspaceVisible && workspaceMode === 'focused'
                  ? 'bg-accent-solid text-white'
                  : 'text-ink-secondary hover:text-ink'
              }`}
              title="Expand to focused workspace (F)"
            >
              Focus
            </button>
          </div>
        ) : null}

        {/* Right: Minimal Consistent Controls */}
        <nav className="flex items-center gap-0.5 sm:gap-1 shrink-0" aria-label="Primary controls">
          <button
            type="button"
            onClick={() => {
              setSettingsOpen(false);
              setDisplayMenuOpen(false);
              setDirectoryOpen((v) => !v);
            }}
            className={`h-8 px-2 text-[12px] font-medium inline-flex items-center gap-1.5 transition-colors cursor-pointer ${
              directoryOpen ? 'text-accent bg-accent-soft' : 'text-ink-secondary hover:text-ink'
            }`}
            aria-expanded={directoryOpen}
            aria-label="Open places directory"
          >
            <Compass className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Places</span>
          </button>

          <button
            type="button"
            onClick={openCommandPalette}
            className="h-8 px-2 text-[12px] font-medium text-ink-secondary hover:text-ink inline-flex items-center gap-1.5 transition-colors cursor-pointer"
            aria-label="Search and quick jump"
            title="Search & jump (⌘K)"
          >
            <Search className="w-3.5 h-3.5" />
            <span className="hidden lg:inline font-mono text-[10.5px] text-ink-muted">⌘K</span>
          </button>

          {/* Compact Display & World Controls Popover */}
          <div className="relative" ref={displayMenuRef}>
            <button
              type="button"
              onClick={() => {
                setDirectoryOpen(false);
                setDisplayMenuOpen((v) => !v);
              }}
              className={`h-8 px-2 inline-flex items-center transition-colors cursor-pointer ${
                displayMenuOpen || settingsOpen ? 'text-accent bg-accent-soft' : 'text-ink-secondary hover:text-ink'
              }`}
              aria-label="Display and world options"
              aria-expanded={displayMenuOpen}
            >
              <SlidersHorizontal className="w-3.5 h-3.5" />
            </button>

            {displayMenuOpen ? (
              <div
                role="menu"
                aria-label="Display and world options"
                className="absolute right-0 top-[42px] w-[228px] bg-surface border border-line-strong shadow-xl py-1 text-[12px] text-ink z-50"
              >
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    viewMode === 'overview' ? setViewMode('district') : enterOverview();
                    setDisplayMenuOpen(false);
                  }}
                  className="w-full px-3 py-2 flex items-center justify-between hover:bg-surface-hover cursor-pointer"
                >
                  <span className="inline-flex items-center gap-2">
                    <MapIcon className="w-3.5 h-3.5 text-ink-muted" />
                    {viewMode === 'overview' ? 'Exit aerial atlas' : 'Aerial city atlas'}
                  </span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={toggleCameraMode}
                  className="w-full px-3 py-2 flex items-center justify-between hover:bg-surface-hover cursor-pointer"
                >
                  <span className="inline-flex items-center gap-2">
                    {isWalkingCamera ? <Eye className="w-3.5 h-3.5 text-ink-muted" /> : <Footprints className="w-3.5 h-3.5 text-ink-muted" />}
                    {isWalkingCamera ? 'Inspection camera' : 'Ground walk camera'}
                  </span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={cycleTimeOfDay}
                  className="w-full px-3 py-2 flex items-center justify-between hover:bg-surface-hover cursor-pointer"
                >
                  <span className="inline-flex items-center gap-2">
                    <TimeIcon className="w-3.5 h-3.5 text-ink-muted" />
                    World lighting
                  </span>
                  <span className="font-mono text-[10.5px] text-ink-muted capitalize">{renderSettings.timeOfDay}</span>
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    toggleTheme();
                    setDisplayMenuOpen(false);
                  }}
                  className="w-full px-3 py-2 flex items-center justify-between hover:bg-surface-hover cursor-pointer"
                >
                  <span className="inline-flex items-center gap-2">
                    {theme === 'dark' ? <Sun className="w-3.5 h-3.5 text-ink-muted" /> : <Moon className="w-3.5 h-3.5 text-ink-muted" />}
                    Interface theme
                  </span>
                  <span className="font-mono text-[10.5px] text-ink-muted capitalize">{theme}</span>
                </button>
                <div className="my-1 border-t border-line" />
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setDisplayMenuOpen(false);
                    setSettingsOpen(true);
                  }}
                  className="w-full px-3 py-2 flex items-center gap-2 hover:bg-surface-hover cursor-pointer"
                >
                  <Maximize2 className="w-3.5 h-3.5 text-ink-muted" />
                  Rendering calibration
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setDisplayMenuOpen(false);
                    navigate('/settings');
                  }}
                  className="w-full px-3 py-2 flex items-center gap-2 hover:bg-surface-hover cursor-pointer"
                >
                  <SlidersHorizontal className="w-3.5 h-3.5 text-ink-muted" />
                  Account &amp; settings
                </button>
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setDisplayMenuOpen(false);
                    setHudHidden(true);
                  }}
                  className="w-full px-3 py-2 flex items-center gap-2 hover:bg-surface-hover text-ink-muted hover:text-ink cursor-pointer"
                >
                  <EyeOff className="w-3.5 h-3.5" />
                  Hide interface
                </button>
              </div>
            ) : null}
          </div>

          <Link
            to={user ? `/u/${encodeURIComponent(user.username)}` : '/login'}
            className="h-8 px-2 inline-flex items-center gap-1.5 text-[12px] font-medium text-ink-secondary hover:text-ink transition-colors border-l border-line ml-0.5 pl-2.5"
            aria-label={user ? 'Open profile' : 'Sign in'}
          >
            <User className="w-3.5 h-3.5" />
            <span className="hidden xl:inline">{user ? user.displayName.split(' ')[0] : 'Sign in'}</span>
          </Link>
        </nav>
      </header>

      {/* Subtle center gaze reticle — strictly ONLY when actively walking in the 3D world */}
      {showExplorationChrome && !orientation.activeElevator ? (
        <div
          aria-hidden="true"
          className="pointer-events-none fixed left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-[5px] h-[5px] border border-white/60"
        />
      ) : null}

      {/* Minimal return-to-home affordance when user clicked "Walk city" from the Home screen */}
      {isHomeRoute && homeRoam && !directoryOpen && !settingsOpen && !inTransit ? (
        <button
          type="button"
          onClick={() => {
            setHomeRoam(false);
            window.dispatchEvent(new CustomEvent(NOCTURNE_HOME_ROAM_EVENT, { detail: { active: false } }));
          }}
          className="pointer-events-auto fixed right-4 bottom-3.5 h-8 px-3 bg-canvas/88 border border-line-strong text-[11.5px] font-medium text-ink hover:border-accent hover:text-accent transition-colors cursor-pointer"
        >
          Home overview
        </button>
      ) : null}

      {/* Contextual Interaction Prompt — strictly ONLY when walking near a physical interactable */}
      {showExplorationChrome && orientation.nearbyInteractable && !orientation.activeElevator ? (
        <div
          className="pointer-events-auto fixed left-1/2 -translate-x-1/2 bottom-[84px] sm:bottom-[42px] flex items-center gap-3 px-4 py-2 bg-canvas/94 border border-line-strong text-ink"
          data-testid="contextual-interact-prompt"
        >
          <span className="font-mono text-[10px] px-1.5 py-0.5 border border-accent/60 text-accent">
            E
          </span>
          <div className="min-w-0">
            <div className="text-[12px] font-medium leading-tight">{orientation.nearbyInteractable.actionLabel}</div>
            <div className="font-mono text-[10px] text-ink-muted leading-tight mt-0.5">
              {orientation.nearbyInteractable.label} · {orientation.nearbyInteractable.distanceM} m
            </div>
          </div>
          <button
            type="button"
            onClick={triggerInteract}
            className="ml-1 h-7 px-2.5 bg-accent-solid hover:bg-accent-solid-hover text-[11px] font-medium text-white inline-flex items-center gap-1 cursor-pointer"
          >
            <DoorOpen className="w-3 h-3" />
            Use
          </button>
        </div>
      ) : null}

      {/* Physical Elevator Floor Panel (shown ONLY inside elevator cab) */}
      {orientation.activeElevator ? (
        <aside
          aria-label="Elevator floor selector"
          className="pointer-events-auto fixed right-4 bottom-24 sm:bottom-12 w-[210px] bg-canvas/94 border border-line-strong p-3 text-ink"
          data-testid="elevator-cabin-panel"
        >
          <div className="flex items-center justify-between border-b border-line pb-2 mb-2">
            <span className="font-mono text-[10px] uppercase tracking-[0.08em] text-ink-muted">
              {orientation.activeElevator.label}
            </span>
            <span className="font-mono text-[11px] text-accent">
              L{orientation.activeElevator.currentFloor + 1}
              {orientation.activeElevator.moving ? ' →' : ''}
            </span>
          </div>
          <div className="grid grid-cols-1 gap-1">
            {orientation.activeElevator.floors
              .slice()
              .reverse()
              .map((fl) => {
                const isTarget = orientation.activeElevator!.targetFloor === fl.index;
                const isCurrent =
                  orientation.activeElevator!.currentFloor === fl.index && !orientation.activeElevator!.moving;
                return (
                  <button
                    key={fl.index}
                    type="button"
                    onClick={() => selectElevatorFloor(orientation.activeElevator!.elevatorId, fl.index)}
                    className={`h-8 px-2.5 flex items-center justify-between text-[11.5px] font-mono border transition-colors cursor-pointer ${
                      isCurrent
                        ? 'bg-accent-soft border-accent text-ink'
                        : isTarget
                          ? 'bg-surface border-accent/50 text-accent'
                          : 'bg-transparent border-line text-ink-secondary hover:border-line-strong hover:text-ink'
                    }`}
                  >
                    <span>{fl.label}</span>
                    <span>{fl.elevationY.toFixed(1)}m</span>
                  </button>
                );
              })}
          </div>
        </aside>
      ) : null}

      {/* Quiet bottom-left movement legend — strictly ONLY while actively walking on desktop */}
      {showExplorationChrome && !capabilities.coarsePointer ? (
        <div className="pointer-events-none fixed left-4 bottom-3 hidden sm:flex items-center gap-3 font-mono text-[10px] text-[#e8edf5]/78 drop-shadow">
          <span>WASD walk</span>
          <span>Shift run</span>
          <span>Drag look</span>
          <span>E interact</span>
        </div>
      ) : null}

      {/* Mobile Touch Controls — strictly ONLY while actively walking in open 3D world */}
      {showMobileControls ? (
        <>
          <div
            onPointerDown={handleStickStart}
            onPointerMove={handleStickMove}
            onPointerUp={handleStickEnd}
            onPointerCancel={handleStickEnd}
            aria-label="Movement joystick"
            className="pointer-events-auto fixed left-4 w-[92px] h-[92px] rounded-full border border-white/30 bg-[#0a0f18]/55 flex items-center justify-center touch-none"
            style={{ bottom: 'max(18px, env(safe-area-inset-bottom))' }}
          >
            <div
              ref={knobRef}
              className="w-[34px] h-[34px] rounded-full bg-white/35 border border-white/60 pointer-events-none"
            />
          </div>
          {orientation.nearbyInteractable ? (
            <button
              type="button"
              onClick={triggerInteract}
              className="pointer-events-auto fixed right-5 h-12 px-4 bg-canvas/92 border border-line-strong text-ink text-[12px] font-medium inline-flex items-center gap-1.5 cursor-pointer"
              style={{ bottom: 'max(28px, env(safe-area-inset-bottom))' }}
            >
              <DoorOpen className="w-4 h-4 text-accent" />
              Use
            </button>
          ) : null}
        </>
      ) : null}

      {/* ── UNIFIED PLACES DIRECTORY (Replaces both old Districts drawer & Landing Index sheet) ── */}
      {directoryOpen ? (
        <>
          <div
            aria-hidden="true"
            onClick={() => setDirectoryOpen(false)}
            className="pointer-events-auto fixed inset-0 top-[48px] bg-black/30"
          />
          <aside
            aria-label="Places directory"
            className="pointer-events-auto fixed top-[48px] right-0 bottom-0 w-[min(390px,100vw)] bg-surface border-l border-line-strong flex flex-col text-ink shadow-2xl"
          >
            <div className="h-12 px-4 border-b border-line flex items-center justify-between gap-2 shrink-0">
              <div>
                <span className="text-[12.5px] font-semibold text-ink">Places</span>
                <span className="ml-2 font-mono text-[10.5px] text-ink-muted">Workspace &amp; city</span>
              </div>
              <div className="flex items-center gap-1">
                <Link
                  to="/projects/create"
                  onClick={() => setDirectoryOpen(false)}
                  className="h-7 px-2.5 bg-accent-solid hover:bg-accent-solid-hover text-white text-[11px] font-medium inline-flex items-center gap-1"
                >
                  <Plus className="w-3 h-3" />
                  New project
                </Link>
                <button
                  type="button"
                  onClick={() => setDirectoryOpen(false)}
                  className="w-8 h-8 flex items-center justify-center text-ink-muted hover:text-ink cursor-pointer"
                  aria-label="Close places directory"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            <div className="px-4 py-2.5 border-b border-line shrink-0">
              <div className="flex items-center gap-2 border border-line bg-canvas px-2.5 h-8">
                <Search className="w-3.5 h-3.5 text-ink-muted shrink-0" />
                <input
                  type="text"
                  value={directoryQuery}
                  onChange={(e) => setDirectoryQuery(e.target.value)}
                  placeholder="Filter districts, buildings, floors, or rooms…"
                  aria-label="Filter places and rooms"
                  className="flex-1 bg-transparent text-[12px] text-ink placeholder:text-ink-muted focus:outline-none"
                />
                {directoryQuery ? (
                  <button
                    type="button"
                    onClick={() => setDirectoryQuery('')}
                    className="text-ink-muted hover:text-ink cursor-pointer"
                    aria-label="Clear room filter"
                  >
                    <X className="w-3 h-3" />
                  </button>
                ) : null}
              </div>
            </div>

            <div className="flex-1 overflow-y-auto no-scrollbar divide-y divide-line">
              {directoryQuery.trim() ? (
                <div>
                  {searchEndpointRooms(directoryQuery).map((rm) => {
                    const targetRoute = getConcreteNavigationRoute(rm);
                    return (
                      <div key={rm.roomId} className="px-4 py-2.5 flex items-center justify-between gap-2 hover:bg-surface-hover/60">
                        <button
                          type="button"
                          onClick={() => openPlaceWorkspace(targetRoute, rm.districtId)}
                          className="min-w-0 flex-1 text-left cursor-pointer"
                        >
                          <div className="text-[12.5px] font-medium text-ink truncate">{rm.roomName}</div>
                          <div className="font-mono text-[10px] text-ink-muted truncate mt-0.5">
                            {rm.buildingName} · {rm.floorLabel} · {rm.label}
                          </div>
                        </button>
                        <button
                          type="button"
                          onClick={() => enterRoomInWorld(rm.roomId, targetRoute)}
                          className="h-7 px-2 border border-line hover:border-accent hover:text-accent text-[10.5px] font-mono text-ink-muted inline-flex items-center gap-1 shrink-0 cursor-pointer"
                          title={`Step into ${rm.roomName}`}
                        >
                          <DoorOpen className="w-3 h-3" />
                          Room
                        </button>
                      </div>
                    );
                  })}
                  {searchEndpointRooms(directoryQuery).length === 0 ? (
                    <p className="px-4 py-6 text-xs text-ink-muted text-center">No matching rooms.</p>
                  ) : null}
                </div>
              ) : (
                <>
                  {recentProjects.length > 0 ? (
                    <div className="px-4 py-3">
                      <p className="font-mono text-[10px] uppercase tracking-[0.1em] text-ink-muted mb-2">
                        Recent projects
                      </p>
                      <div className="space-y-1">
                        {recentProjects.slice(0, 3).map((item) => (
                          <Link
                            key={item.slug}
                            to={`/projects/${encodeURIComponent(item.slug)}`}
                            onClick={() => setDirectoryOpen(false)}
                            className="flex items-center justify-between py-1.5 text-[12.5px] text-ink hover:text-accent transition-colors"
                          >
                            <span className="truncate font-medium">{item.name}</span>
                            <ArrowUpRight className="w-3.5 h-3.5 text-ink-muted shrink-0" />
                          </Link>
                        ))}
                      </div>
                    </div>
                  ) : null}

                  <div>
                    {NOCTURNE_PLACES.map((place, idx) => {
                      const isActiveRoute = currentPlace.id === place.id;
                      const districtRooms = getEndpointRoomsByDistrict(place.id);
                      const isExpanded = expandedDistrictId === place.id;
                      return (
                        <div key={place.id} className={isActiveRoute ? 'bg-accent-soft/45' : ''}>
                          <div className="px-4 py-3 flex items-center justify-between gap-2 hover:bg-surface-hover/60 transition-colors">
                            <button
                              type="button"
                              onClick={() => openPlaceWorkspace(place.route, place.id)}
                              className="min-w-0 flex-1 text-left cursor-pointer"
                            >
                              <div className="flex items-center gap-2">
                                <span className="font-mono text-[10px] text-accent/90 shrink-0">0{idx + 1}</span>
                                <span className="text-[13px] font-semibold text-ink truncate">{place.label}</span>
                                <span className="font-mono text-[10px] text-ink-muted truncate hidden sm:inline">
                                  {place.worldName}
                                </span>
                              </div>
                              <p className="text-[11.5px] text-ink-secondary truncate mt-0.5 pl-6">{place.purpose}</p>
                            </button>

                            <button
                              type="button"
                              onClick={() => setExpandedDistrictId(isExpanded ? null : place.id)}
                              className="h-8 px-2 border border-line hover:border-line-strong text-[10.5px] font-mono text-ink-muted shrink-0 cursor-pointer"
                              aria-expanded={isExpanded}
                              title={`Show ${districtRooms.length} rooms in ${place.worldName}`}
                            >
                              {districtRooms.length}r
                            </button>

                            <button
                              type="button"
                              onClick={() => travelToPlaza(place.id)}
                              className="h-8 px-2.5 border border-line hover:border-accent hover:text-accent text-[11px] font-mono text-ink-muted inline-flex items-center gap-1 shrink-0 cursor-pointer"
                              title={`Walk outside ${place.worldName} plaza`}
                              aria-label={`Walk to ${place.worldName} plaza`}
                            >
                              <Compass className="w-3 h-3" />
                              <span className="hidden sm:inline">Walk</span>
                            </button>
                          </div>

                          {isExpanded ? (
                            <div className="border-t border-line/70 bg-canvas/50 divide-y divide-line/50">
                              {districtRooms.map((rm) => {
                                const targetRoute = getConcreteNavigationRoute(rm);
                                const isCurrentRoom = currentRoom.roomId === rm.roomId;
                                return (
                                  <div
                                    key={rm.roomId}
                                    className={`pl-8 pr-4 py-2 flex items-center justify-between gap-2 ${
                                      isCurrentRoom ? 'bg-accent-soft/60' : 'hover:bg-surface-hover/50'
                                    }`}
                                  >
                                    <button
                                      type="button"
                                      onClick={() => openPlaceWorkspace(targetRoute, rm.districtId)}
                                      className="min-w-0 flex-1 text-left cursor-pointer"
                                    >
                                      <div className="text-[12px] font-medium text-ink truncate">{rm.roomName}</div>
                                      <div className="font-mono text-[9.5px] text-ink-muted truncate">
                                        {rm.floorLabel} · {rm.workstationLabel}
                                      </div>
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => enterRoomInWorld(rm.roomId, targetRoute)}
                                      className="h-6 px-2 border border-line hover:border-accent hover:text-accent text-[10px] font-mono text-ink-muted inline-flex items-center gap-1 shrink-0 cursor-pointer"
                                      title={`Step into ${rm.roomName}`}
                                    >
                                      <DoorOpen className="w-2.5 h-2.5" />
                                      Enter
                                    </button>
                                  </div>
                                );
                              })}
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

      {/* Rendering & Display Calibration Drawer */}
      {settingsOpen ? (
        <aside
          aria-label="Rendering calibration"
          className="pointer-events-auto fixed top-[48px] right-0 bottom-0 w-[min(420px,100vw)] bg-surface border-l border-line-strong flex flex-col text-ink overflow-y-auto shadow-2xl"
        >
          <div className="h-12 px-4 border-b border-line flex items-center justify-between shrink-0">
            <span className="text-[12.5px] font-semibold text-ink">Rendering calibration</span>
            <button
              type="button"
              onClick={() => setSettingsOpen(false)}
              className="w-8 h-8 flex items-center justify-center text-ink-muted hover:text-ink cursor-pointer"
              aria-label="Close rendering calibration"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="p-2">
            <SpatialSettingsPanel />
          </div>
        </aside>
      ) : null}

      {/* Focused Diegetic Station Terminal & Active Ride Strip */}
      <NocturneTransitTerminal />
    </div>
  );
}

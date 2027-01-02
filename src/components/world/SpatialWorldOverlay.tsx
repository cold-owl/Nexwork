import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { DoorOpen } from 'lucide-react';
import { useSpatialCapabilities, useSpatialPresentation } from '../../app/SpatialContext';
import { useTheme } from '../../app/ThemeContext';
import { useWorldShell } from '../../app/WorldContext';
import { useAdaptiveViewport } from '../../hooks/useAdaptiveViewport';
import { shouldShowWorldExplorationChrome } from '../../lib/nocturneNavigation';
import { getAtlasBuildings, type AtlasCameraState } from '../../lib/nocturneAtlas';
import type { MasterplanDistrictId } from '../../lib/nocturneMasterplan';
import { shouldSuspendWorldInput } from '../../lib/adaptiveWorkspace';
import { computeVirtualJoystickVector } from '../../lib/worldInputState';
import { escapeArbiter } from '../../lib/inputArbitration';
import { getShortcutHint, matchShortcutEvent, readDisabledShortcutIds } from '../../lib/worldShortcutRegistry';
import {
  portalTransitionController,
  type PortalTransitionState,
} from '../../lib/portalTransitionController';
import {
  SPATIAL_OVERLAY_Z,
  computeSpatialOverlayLayout,
  resolveOverlayOwnership,
} from '../../lib/spatialOverlayLayout';
import {
  NOCTURNE_ATLAS_COMMAND_EVENT,
  NOCTURNE_ATLAS_STATE_EVENT,
  NOCTURNE_MASTERPLAN_TRAVEL_EVENT,
  NOCTURNE_CHOREOGRAPHY_EXIT_EVENT,
  NOCTURNE_ELEVATOR_COMMAND_EVENT,
  NOCTURNE_HOME_ROAM_EVENT,
  NOCTURNE_INTERACTION_STATE_EVENT,
  NOCTURNE_INTERACT_EVENT,
  NOCTURNE_JUMP_EVENT,
  NOCTURNE_DASH_EVENT,
  NOCTURNE_TRANSFORM_EVENT,
  NOCTURNE_FORM_STATE_EVENT,
  NOCTURNE_VEHICLE_BOOST_EVENT,
  NOCTURNE_ORIENTATION_EVENT,
  NOCTURNE_ROOM_TRAVEL_EVENT,
  NOCTURNE_TRANSIT_JOURNEY_EVENT,
  NOCTURNE_VIRTUAL_MOVE_EVENT,
  type AtlasCommandDetail,
  type AtlasStateSnapshot,
  type NocturneOrientationSnapshot,
  type SpatialInteractionStateSnapshot,
  type TransitJourneySnapshot,
  type PlayerFormStateEventDetail,
} from '../../lib/nocturneEvents';
import NocturneMiniMap from './NocturneMiniMap';
import NocturneTransitTerminal from './NocturneTransitTerminal';

const INITIAL_ORIENTATION: NocturneOrientationSnapshot = {
  cameraMode: 'third-person',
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

function sendAtlasCommand(detail: AtlasCommandDetail) {
  window.dispatchEvent(
    new CustomEvent<AtlasCommandDetail>(NOCTURNE_ATLAS_COMMAND_EVENT, { detail }),
  );
}

/**
 * Lean diegetic spatial overlay strictly for active 3D world interactions:
 *   - Exterior building hover label + floor/room entry picker when clicking a 3D building.
 *   - Proximity interact prompt & elevator floor selector when walking inside the world.
 *   - Mobile virtual movement stick strictly during active first-person exploration.
 *   - Maglev transit terminal.
 *
 * ZERO duplicate top bar, ZERO floating City Atlas marketing card, ZERO duplicate
 * miniature interior surfaces (`renderInteriorSurface` removed), ZERO permanent HUD clutter.
 */
function SpatialWorldOverlayComponent() {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const { theme } = useTheme();
  const { renderSettings, updateRenderSettings } = useSpatialPresentation();
  const capabilities = useSpatialCapabilities();
  const {
    location: spatialLocation,
    viewMode,
    setViewMode,
    workspaceMode,
    setWorkspaceMode,
    isProjectSanctuary,
    hudHidden,
    worldFallback,
  } = useWorldShell();
  const viewport = useAdaptiveViewport();

  const [orientation, setOrientation] = useState<NocturneOrientationSnapshot>(INITIAL_ORIENTATION);
  const [atlasSnapshot, setAtlasSnapshot] = useState<AtlasStateSnapshot>(INITIAL_ATLAS_STATE);
  const [activeInteraction, setActiveInteraction] =
    useState<SpatialInteractionStateSnapshot | null>(null);
  const [portalState, setPortalState] = useState<PortalTransitionState>(
    () => portalTransitionController.getSnapshot().state,
  );
  const [homeRoam, setHomeRoam] = useState(false);
  const [inTransit, setInTransit] = useState(false);
  const [playerForm, setPlayerForm] = useState<'character' | 'vehicle'>('character');
  const [playerTransforming, setPlayerTransforming] = useState(false);

  const knobRef = useRef<HTMLDivElement | null>(null);
  const stickHostRef = useRef<HTMLDivElement | null>(null);
  const stickCenterRef = useRef<{ x: number; y: number } | null>(null);
  const stickActiveRef = useRef(false);
  const stickPointerIdRef = useRef<number | null>(null);
  const boostBtnRef = useRef<HTMLButtonElement | null>(null);
  const boostPointerIdRef = useRef<number | null>(null);
  const boostActiveRef = useRef(false);

  useEffect(() => {
    if (pathname !== '/') setHomeRoam(false);
  }, [pathname]);

  useEffect(() => {
    const onOrientation = (e: Event) => {
      const detail = (e as CustomEvent<NocturneOrientationSnapshot>).detail;
      if (detail) setOrientation(detail);
    };
    const onHomeRoam = (e: Event) => {
      setHomeRoam(Boolean((e as CustomEvent<{ active?: boolean }>).detail?.active));
    };
    const onJourney = (e: Event) => {
      const detail = (e as CustomEvent<TransitJourneySnapshot>).detail;
      setInTransit(Boolean(detail?.active));
    };
    const onPlayerFormState = (e: Event) => {
      const detail = (e as CustomEvent<PlayerFormStateEventDetail>).detail;
      if (!detail) return;
      setPlayerForm(detail.form);
      setPlayerTransforming(Boolean(detail.transitioning));
    };
    const clearTransientPrompts = () => {
      setOrientation((prev) =>
        prev.nearbyInteractable || prev.activeElevator
          ? { ...prev, nearbyInteractable: null, activeElevator: null }
          : prev,
      );
      setActiveInteraction(null);
    };
    const onAtlasState = (e: Event) => {
      const detail = (e as CustomEvent<AtlasStateSnapshot>).detail;
      if (!detail) return;
      if (
        detail.state === 'CITY_ATLAS' ||
        detail.state === 'RETURN_TO_ATLAS' ||
        detail.state === 'RETURN_TO_BUILDING'
      ) {
        clearTransientPrompts();
      }
      setAtlasSnapshot(detail);
    };
    const onRoomTravel = () => {
      clearTransientPrompts();
    };
    const unsubPortal = portalTransitionController.subscribe((snap) => {
      setPortalState(snap.state);
      if (snap.state === 'open' || snap.state === 'expanding') {
        clearTransientPrompts();
      }
    });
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
        }, 800);
      } else if (detail.state === 'error') {
        interactionTimer = window.setTimeout(() => {
          setActiveInteraction(null);
          interactionTimer = null;
        }, 2400);
      }
    };

    const isOverlayEscapeEligible = () => {
      const isWorkspaceCovering =
        !spatialLocation.isHome &&
        !isProjectSanctuary &&
        viewMode === 'district' &&
        workspaceMode !== 'explore' &&
        !hudHidden;
      return !shouldSuspendWorldInput({
        workspaceOpen: isWorkspaceCovering,
        portalActive: portalTransitionController.isBlockingWorldInput(),
        isFull3DScene: spatialLocation.isHome || isProjectSanctuary,
      });
    };

    const unregisterInterior = escapeArbiter.register({
      id: 'spatial-overlay-interior',
      priority: 'interior-navigation',
      handle: () => {
        if (!isOverlayEscapeEligible()) return false;
        if (viewMode === 'overview' && atlasSnapshot.state === 'FIRST_PERSON_INTERIOR') {
          sendAtlasCommand({ type: 'return-building' });
          return true;
        }
        if (orientation.insideBuilding) {
          window.dispatchEvent(new CustomEvent(NOCTURNE_CHOREOGRAPHY_EXIT_EVENT));
          return true;
        }
        return false;
      },
    });

    const unregisterBuilding = escapeArbiter.register({
      id: 'spatial-overlay-building',
      priority: 'building-navigation',
      handle: () => {
        if (!isOverlayEscapeEligible()) return false;
        if (
          viewMode === 'overview' &&
          atlasSnapshot.state !== 'CITY_ATLAS' &&
          atlasSnapshot.state !== 'BUILDING_HOVER' &&
          atlasSnapshot.state !== 'FIRST_PERSON_INTERIOR'
        ) {
          sendAtlasCommand({ type: 'cancel' });
          return true;
        }
        return false;
      },
    });

    const unregisterWorldExit = escapeArbiter.register({
      id: 'spatial-overlay-world-exit',
      priority: 'world-exit',
      handle: () => {
        if (!isOverlayEscapeEligible()) return false;
        if (homeRoam && pathname === '/') {
          setHomeRoam(false);
          window.dispatchEvent(new CustomEvent(NOCTURNE_HOME_ROAM_EVENT, { detail: { active: false } }));
          setViewMode('overview');
          updateRenderSettings({ cameraMode: 'orbit' });
          return true;
        }
        if (renderSettings.cameraMode === 'first-person' || renderSettings.cameraMode === 'third-person') {
          updateRenderSettings({ cameraMode: 'orbit' });
          return true;
        }
        return false;
      },
    });

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented) return;
      escapeArbiter.dispatchKeyboardEvent(e);
    };

    window.addEventListener(NOCTURNE_ORIENTATION_EVENT, onOrientation);
    window.addEventListener(NOCTURNE_ATLAS_STATE_EVENT, onAtlasState);
    window.addEventListener(NOCTURNE_INTERACTION_STATE_EVENT, onInteraction);
    window.addEventListener(NOCTURNE_HOME_ROAM_EVENT, onHomeRoam);
    window.addEventListener(NOCTURNE_TRANSIT_JOURNEY_EVENT, onJourney);
    window.addEventListener(NOCTURNE_FORM_STATE_EVENT, onPlayerFormState);
    window.addEventListener(NOCTURNE_ROOM_TRAVEL_EVENT, onRoomTravel);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      if (interactionTimer !== null) window.clearTimeout(interactionTimer);
      unregisterInterior();
      unregisterBuilding();
      unregisterWorldExit();
      unsubPortal();
      window.removeEventListener(NOCTURNE_ORIENTATION_EVENT, onOrientation);
      window.removeEventListener(NOCTURNE_ATLAS_STATE_EVENT, onAtlasState);
      window.removeEventListener(NOCTURNE_INTERACTION_STATE_EVENT, onInteraction);
      window.removeEventListener(NOCTURNE_HOME_ROAM_EVENT, onHomeRoam);
      window.removeEventListener(NOCTURNE_TRANSIT_JOURNEY_EVENT, onJourney);
      window.removeEventListener(NOCTURNE_FORM_STATE_EVENT, onPlayerFormState);
      window.removeEventListener(NOCTURNE_ROOM_TRAVEL_EVENT, onRoomTravel);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [
    atlasSnapshot.state,
    homeRoam,
    orientation.insideBuilding,
    pathname,
    renderSettings.cameraMode,
    setViewMode,
    updateRenderSettings,
    viewMode,
    workspaceMode,
    hudHidden,
    isProjectSanctuary,
    spatialLocation.isHome,
  ]);

  const isHomeRoute = spatialLocation.isHome;
  const workspaceVisible =
    !isHomeRoute &&
    !isProjectSanctuary &&
    viewMode === 'district' &&
    workspaceMode !== 'explore' &&
    !hudHidden;

  const atlasState: AtlasCameraState = atlasSnapshot.state;
  const spatialViewMode = atlasState === 'FIRST_PERSON_INTERIOR' ? 'district' : viewMode;
  const homeIdle = isHomeRoute && !homeRoam && !inTransit;

  const showExplorationChrome = shouldShowWorldExplorationChrome({
    cameraMode: renderSettings.cameraMode,
    viewMode: spatialViewMode,
    workspaceVisible,
    isProjectSanctuary,
    homeHeroVisible: homeIdle,
    overlayOpen: false,
    inTransit,
  });

  const currentPlace = spatialLocation.place;

  const ownership = resolveOverlayOwnership({
    activeRoomId:
      orientation.insideBuilding ||
      atlasState === 'FIRST_PERSON_INTERIOR' ||
      (!isHomeRoute && workspaceMode === 'explore') ||
      (isHomeRoute && homeRoam)
        ? spatialLocation.roomId
        : null,
    hudHidden,
    workspaceVisible,
    portalState,
    inTransit,
    showExplorationChrome,
    hasNearbyInteractable: Boolean(orientation.nearbyInteractable),
    hasActiveElevator: Boolean(orientation.activeElevator),
    hasActiveInteraction: Boolean(activeInteraction && activeInteraction.state !== 'idle'),
    isHomeRoute,
    homeRoam,
    isProjectSanctuary,
    workspaceMode,
    coarsePointer: capabilities.coarsePointer,
    worldFallback,
  });

  useEffect(() => {
    const bindings = [
      { id: 'world.camera.first-person', mode: 'first-person' as const },
      { id: 'world.camera.third-person', mode: 'third-person' as const },
      { id: 'world.camera.orbit', mode: 'orbit' as const },
    ];

    const onPerspectiveShortcut = (event: KeyboardEvent) => {
      if (
        event.defaultPrevented ||
        hudHidden ||
        isProjectSanctuary ||
        worldFallback ||
        workspaceVisible ||
        inTransit ||
        portalTransitionController.isBlockingWorldInput()
      ) return;

      const disabledIds = readDisabledShortcutIds();
      const binding = bindings.find(({ id }) => matchShortcutEvent(id, event, { disabledIds }));
      if (!binding) return;

      event.preventDefault();
      const isAtlasOverview = viewMode === 'overview' && atlasState !== 'FIRST_PERSON_INTERIOR';

      if (isAtlasOverview && binding.mode !== 'orbit') {
        const districtId = atlasSnapshot.selectedDistrictId ?? currentPlace.id;
        const roamingFromHome = pathname === '/';

        setWorkspaceMode('explore');
        setViewMode('district');
        setHomeRoam(roamingFromHome);
        window.dispatchEvent(
          new CustomEvent(NOCTURNE_HOME_ROAM_EVENT, { detail: { active: roamingFromHome } }),
        );
        updateRenderSettings({ cameraMode: binding.mode });
        window.dispatchEvent(
          new CustomEvent(NOCTURNE_MASTERPLAN_TRAVEL_EVENT, {
            detail: {
              districtId,
              intentAlreadySet: true,
              forceWalk: true,
              cameraMode: binding.mode,
            },
          }),
        );
        return;
      }

      updateRenderSettings({ cameraMode: binding.mode });
    };

    // Capture before Canvas movement handling; the handled digit never reaches gameplay input.
    window.addEventListener('keydown', onPerspectiveShortcut, true);
    return () => window.removeEventListener('keydown', onPerspectiveShortcut, true);
  }, [
    atlasState,
    atlasSnapshot.selectedDistrictId,
    currentPlace.id,
    hudHidden,
    inTransit,
    isProjectSanctuary,
    pathname,
    setViewMode,
    setWorkspaceMode,
    updateRenderSettings,
    viewMode,
    worldFallback,
    workspaceVisible,
  ]);

  const layout = useMemo(
    () =>
      computeSpatialOverlayLayout({
        viewportWidth: viewport.width,
        viewportHeight: viewport.height,
        coarsePointer: capabilities.coarsePointer,
        worldFallback,
        hudVisible: ownership.showHud,
        workspaceReopenVisible: ownership.showWorkspaceReopen,
        exitWalkVisible: ownership.showExitWalk,
        joystickVisible: ownership.showJoystick,
      }),
    [
      viewport.width,
      viewport.height,
      capabilities.coarsePointer,
      worldFallback,
      ownership.showHud,
      ownership.showWorkspaceReopen,
      ownership.showExitWalk,
      ownership.showJoystick,
    ],
  );

  const atlasBuildings = useMemo(() => getAtlasBuildings(), []);
  const hoveredBuilding = useMemo(
    () => atlasBuildings.find((item) => item.districtId === atlasSnapshot.hoveredDistrictId) ?? null,
    [atlasBuildings, atlasSnapshot.hoveredDistrictId],
  );
  const selectedBuilding = useMemo(
    () => atlasBuildings.find((item) => item.districtId === atlasSnapshot.selectedDistrictId) ?? null,
    [atlasBuildings, atlasSnapshot.selectedDistrictId],
  );
  const selectedFloor =
    selectedBuilding?.floors.find((floor) => floor.index === atlasSnapshot.selectedFloorIndex) ??
    selectedBuilding?.floors[0] ??
    null;
  const selectedRoom =
    selectedFloor?.rooms.find((room) => room.roomId === atlasSnapshot.selectedRoomId) ??
    selectedFloor?.rooms[0] ??
    null;

  const spawnAtSelectedPlaza = useCallback((districtId: MasterplanDistrictId) => {
    const roamingFromHome = pathname === '/';
    setWorkspaceMode('explore');
    setViewMode('district');
    setHomeRoam(roamingFromHome);
    window.dispatchEvent(
      new CustomEvent(NOCTURNE_HOME_ROAM_EVENT, { detail: { active: roamingFromHome } }),
    );
    updateRenderSettings({ cameraMode: 'first-person' });
    window.dispatchEvent(
      new CustomEvent(NOCTURNE_MASTERPLAN_TRAVEL_EVENT, {
        detail: {
          districtId,
          intentAlreadySet: true,
          forceWalk: true,
          cameraMode: 'first-person',
        },
      }),
    );
  }, [pathname, setViewMode, setWorkspaceMode, updateRenderSettings]);

  const enterRoomFromMiniMap = useCallback((roomId: string, route: string) => {
    setWorkspaceMode('explore');
    setViewMode('district');
    updateRenderSettings({ cameraMode: 'first-person' });
    if (route === '/') {
      setHomeRoam(true);
      window.dispatchEvent(new CustomEvent(NOCTURNE_HOME_ROAM_EVENT, { detail: { active: true } }));
    }
    window.dispatchEvent(new CustomEvent(NOCTURNE_ROOM_TRAVEL_EVENT, { detail: { roomId } }));
    navigate(route);
  }, [navigate, setViewMode, setWorkspaceMode, updateRenderSettings]);

  const resetStick = (forceEmit = false) => {
    const wasActive = stickActiveRef.current || stickPointerIdRef.current !== null;
    const activePointerId = stickPointerIdRef.current;
    stickActiveRef.current = false;
    stickCenterRef.current = null;
    stickPointerIdRef.current = null;
    if (activePointerId !== null && stickHostRef.current) {
      try {
        if (stickHostRef.current.hasPointerCapture?.(activePointerId)) {
          stickHostRef.current.releasePointerCapture(activePointerId);
        }
      } catch {
        // Ignore capture release errors on detached elements
      }
    }
    if (knobRef.current) knobRef.current.style.transform = 'translate3d(0px, 0px, 0)';
    if (wasActive || forceEmit) {
      window.dispatchEvent(new CustomEvent(NOCTURNE_VIRTUAL_MOVE_EVENT, { detail: { x: 0, z: 0 } }));
    }
  };

  const resetBoost = (forceEmit = false) => {
    const wasActive = boostActiveRef.current || boostPointerIdRef.current !== null;
    const activePointerId = boostPointerIdRef.current;
    boostActiveRef.current = false;
    boostPointerIdRef.current = null;
    if (activePointerId !== null && boostBtnRef.current) {
      try {
        if (boostBtnRef.current.hasPointerCapture?.(activePointerId)) {
          boostBtnRef.current.releasePointerCapture(activePointerId);
        }
      } catch {
        // Ignore capture release errors on detached elements
      }
    }
    if (wasActive || forceEmit) {
      window.dispatchEvent(new CustomEvent(NOCTURNE_VEHICLE_BOOST_EVENT, { detail: false }));
    }
  };

  useEffect(() => {
    if (!ownership.showJoystick || workspaceVisible || worldFallback) {
      resetStick(false);
      resetBoost(false);
    }
  }, [ownership.showJoystick, workspaceVisible, worldFallback]);

  useEffect(() => {
    resetStick(false);
    resetBoost(false);
  }, [renderSettings.cameraMode]);

  useEffect(() => {
    resetStick(false);
    resetBoost(false);
  }, [pathname, playerForm, playerTransforming]);

  useEffect(() => {
    if (portalState === 'approaching' || portalState === 'expanding' || portalState === 'open') {
      resetStick(false);
      resetBoost(false);
    }
  }, [portalState]);

  useEffect(() => {
    const onBlur = () => {
      resetStick(false);
      resetBoost(false);
    };
    const onVisibilityChange = () => {
      if (document.hidden) {
        resetStick(false);
        resetBoost(false);
      }
    };
    window.addEventListener('blur', onBlur);
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      window.removeEventListener('blur', onBlur);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      resetStick(false);
      resetBoost(false);
    };
  }, []);

  const handleStickStart = (e: React.PointerEvent<HTMLDivElement>) => {
    if (stickActiveRef.current && stickPointerIdRef.current !== null && stickPointerIdRef.current !== e.pointerId) {
      return;
    }
    const rect = e.currentTarget.getBoundingClientRect();
    stickCenterRef.current = { x: rect.left + rect.width * 0.5, y: rect.top + rect.height * 0.5 };
    stickActiveRef.current = true;
    stickPointerIdRef.current = e.pointerId;
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Capture may fail on synthetic or unsupported pointers
    }
    handleStickMove(e);
  };

  const handleStickMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!stickActiveRef.current || !stickCenterRef.current) return;
    if (stickPointerIdRef.current !== null && e.pointerId !== stickPointerIdRef.current) return;
    const vec = computeVirtualJoystickVector(
      e.clientX,
      e.clientY,
      stickCenterRef.current.x,
      stickCenterRef.current.y,
      34,
    );
    if (knobRef.current) {
      knobRef.current.style.transform = `translate3d(${vec.px.toFixed(1)}px, ${vec.py.toFixed(1)}px, 0)`;
    }
    window.dispatchEvent(
      new CustomEvent(NOCTURNE_VIRTUAL_MOVE_EVENT, {
        detail: { x: vec.x, z: vec.z },
      }),
    );
  };

  const handleStickEnd = (e: React.PointerEvent<HTMLDivElement>) => {
    if (stickPointerIdRef.current !== null && e.pointerId !== stickPointerIdRef.current) return;
    resetStick(false);
  };

  return (
    <div
      className="pointer-events-none fixed inset-0 select-none"
      data-testid="spatial-world-overlay"
      data-district={currentPlace.id}
      data-inside={String(orientation.insideBuilding)}
      data-viewport-class={layout.viewportClass}
    >
      {/* Subtle environmental signage strictly when hovering a 3D building in City Atlas */}
      {viewMode === 'overview' && atlasState === 'BUILDING_HOVER' && hoveredBuilding ? (
        <div
          aria-live="polite"
          className="fixed left-5 bottom-6 bg-canvas border-b-2 border-accent px-3 py-1.5 text-ink"
        >
          <p className="font-display text-sm font-bold leading-tight">{hoveredBuilding.name}</p>
          <p className="font-mono text-[10px] text-ink-muted uppercase mt-0.5">
            {hoveredBuilding.districtName} · {hoveredBuilding.totalRooms} rooms · Click to enter
          </p>
        </div>
      ) : null}

      {/* The mounted overlay owns the Atlas directory, camera shortcuts and world interactions. */}

      {/* Single Atlas building directory owned by the mounted world overlay. */}
      {viewMode === 'overview' &&
      selectedBuilding &&
      selectedFloor &&
      ['BUILDING_OVERVIEW', 'FLOOR_SELECTION', 'ROOM_SELECTION'].includes(atlasState) ? (
        <aside
          aria-label={`${selectedBuilding.name} directory`}
          data-testid="atlas-building-directory"
          data-district-id={selectedBuilding.districtId}
          data-room-id={selectedRoom?.roomId ?? undefined}
          className="pointer-events-auto fixed right-0 top-[44px] bottom-0 w-[min(360px,100vw)] flex flex-col bg-canvas border-l-2 border-[var(--sketch-outline)]/35 text-ink overflow-hidden"
          style={{ zIndex: SPATIAL_OVERLAY_Z.buildingDirectory }}
        >
          <div className="px-4 py-3.5 border-b border-line">
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <p className="font-mono text-[10px] font-bold uppercase tracking-wider text-accent">
                  {selectedBuilding.code} · {selectedBuilding.districtName}
                </p>
                <h2 className="mt-1 font-display text-lg font-bold leading-tight">
                  {selectedBuilding.name}
                </h2>
              </div>
              <button
                type="button"
                onClick={() => sendAtlasCommand({ type: 'return-atlas', districtId: selectedBuilding.districtId })}
                aria-label="Back to all buildings"
                className="min-h-[36px] px-2 border-b border-[var(--sketch-outline)]/35 text-ink-muted hover:text-accent text-[11px] font-semibold cursor-pointer"
              >
                All buildings
              </button>
            </div>
            <p className="mt-1 text-xs text-ink-secondary leading-snug">
              {selectedBuilding.primaryFunction}
            </p>
          </div>

          <div className="px-4 py-2.5 border-b border-line flex flex-wrap gap-x-4 gap-y-1">
            {selectedBuilding.floors.map((floor) => (
              <button
                key={floor.index}
                type="button"
                onClick={() => sendAtlasCommand({
                  type: 'set-floor',
                  districtId: selectedBuilding.districtId,
                  floorIndex: floor.index,
                })}
                aria-pressed={floor.index === selectedFloor.index}
                className={`min-h-[34px] font-mono text-[11px] font-bold cursor-pointer border-b-2 transition-colors ${
                  floor.index === selectedFloor.index
                    ? 'border-accent text-accent'
                    : 'border-transparent text-ink-secondary hover:text-ink'
                }`}
              >
                {floor.label}
              </button>
            ))}
          </div>

          <div className="flex-1 min-h-0 overflow-y-auto px-4 py-2 divide-y divide-line">
            {selectedFloor.rooms.map((room) => (
              <button
                key={room.roomId}
                type="button"
                onClick={() => sendAtlasCommand({
                  type: 'set-room',
                  districtId: selectedBuilding.districtId,
                  roomId: room.roomId,
                })}
                aria-pressed={room.roomId === selectedRoom?.roomId}
                className={`w-full text-left py-2.5 cursor-pointer transition-colors ${
                  room.roomId === selectedRoom?.roomId ? 'text-accent' : 'text-ink hover:text-accent'
                }`}
              >
                <span className="block text-[12px] font-bold">{room.name}</span>
                <span className="block text-[11px] text-ink-secondary line-clamp-1 mt-0.5">
                  {room.purpose}
                </span>
              </button>
            ))}
          </div>

          <div className="px-4 py-3 border-t border-line grid gap-2">
            <button
              type="button"
              data-testid="atlas-spawn-outside"
              onClick={() => spawnAtSelectedPlaza(selectedBuilding.districtId)}
              className="w-full min-h-[40px] bg-accent-solid hover:bg-accent-solid-hover text-white text-xs font-bold cursor-pointer"
            >
              Spawn outside · Walk
            </button>
            <button
              type="button"
              data-testid="atlas-enter-room-button"
              disabled={!selectedRoom}
              onClick={() => selectedRoom && sendAtlasCommand({
                type: 'enter-room',
                districtId: selectedBuilding.districtId,
                roomId: selectedRoom.roomId,
              })}
              className="w-full min-h-[38px] border border-[var(--sketch-outline)]/35 hover:border-accent text-ink text-xs font-bold cursor-pointer disabled:opacity-45"
            >
              Enter selected room
            </button>
          </div>
        </aside>
      ) : null}

      {viewMode === 'overview' && atlasState === 'FIRST_PERSON_INTERIOR' ? (
        <button
          type="button"
          onClick={() =>
            sendAtlasCommand({
              type: 'return-building',
              districtId: atlasSnapshot.selectedDistrictId ?? undefined,
            })
          }
          className="pointer-events-auto fixed left-4 top-[56px] min-h-[36px] px-2.5 bg-canvas border-b-2 border-[var(--sketch-outline)]/45 text-ink text-xs font-bold cursor-pointer"
        >
          ← Building exterior
        </button>
      ) : null}

      {/* Subtle center aim reticle strictly during active first-person exploration */}
      {showExplorationChrome && !hudHidden && !workspaceVisible && !ownership.portalBlocking && !orientation.activeElevator && !worldFallback ? (
        <div
          aria-hidden="true"
          data-testid="exploration-reticle"
          className="pointer-events-none fixed left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 w-2 h-2 rounded-full border-2 border-[var(--sketch-outline)]/75 bg-surface/80"
        />
      ) : null}

      {/* Single authoritative proximity activation prompt (owned exclusively by SpatialWorldOverlay) */}
      {ownership.showProximityPrompt && orientation.nearbyInteractable ? (
        <div
          className="pointer-events-auto fixed left-1/2 -translate-x-1/2 flex items-center gap-3 px-4 py-2 bg-canvas border-y-2 border-[var(--sketch-outline)]/45 text-ink shadow-md"
          style={{
            zIndex: SPATIAL_OVERLAY_Z.proximityPrompt,
            bottom: ownership.showHud
              ? `max(${layout.proximityPrompt.bottomPx}px, var(--spatial-hud-clearance, ${layout.proximityPrompt.bottomPx}px))`
              : `${layout.proximityPrompt.bottomPx}px`,
          }}
          data-testid="contextual-interact-prompt"
        >
          <span className="font-mono text-xs font-bold text-accent">
            [{getShortcutHint('world.action.interact')}]
          </span>
          <div className="min-w-0">
            <div className="text-xs font-bold leading-tight">
              {orientation.nearbyInteractable.actionLabel}
            </div>
            <div className="font-mono text-[10px] text-ink-muted leading-tight mt-0.5">
              {orientation.nearbyInteractable.label}
              {orientation.nearbyInteractable.distanceM > 0
                ? ` · ${orientation.nearbyInteractable.distanceM.toFixed(1)}m`
                : ''}
            </div>
          </div>
          <button
            type="button"
            onClick={() => window.dispatchEvent(new CustomEvent(NOCTURNE_INTERACT_EVENT))}
            className="min-h-[36px] px-3 bg-accent-solid text-white text-xs font-bold inline-flex items-center gap-1 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent"
          >
            <DoorOpen className="w-3.5 h-3.5" aria-hidden="true" />
            Use
          </button>
        </div>
      ) : null}

      {/* Single authoritative interaction feedback toast (never duplicated inside UniversalRoomHud) */}
      {ownership.showInteractionToast && activeInteraction ? (
        <div
          aria-live="polite"
          data-testid="spatial-interaction-toast"
          className={`fixed left-1/2 -translate-x-1/2 px-2.5 py-1 bg-canvas border-b-2 font-mono text-[10.5px] font-bold text-ink ${
            activeInteraction.state === 'error'
              ? 'border-danger text-danger'
              : 'border-[var(--sketch-outline)]/45'
          }`}
          style={{
            zIndex: SPATIAL_OVERLAY_Z.interactionToast,
            bottom: ownership.showHud
              ? `max(${layout.interactionToast.bottomPx}px, var(--spatial-hud-clearance, ${layout.interactionToast.bottomPx}px))`
              : `${layout.interactionToast.bottomPx}px`,
          }}
        >
          <span
            className={`mr-1.5 uppercase ${
              activeInteraction.state === 'error' ? 'text-danger' : 'text-accent'
            }`}
          >
            {activeInteraction.state === 'activated'
              ? 'Activating'
              : activeInteraction.state === 'error'
                ? 'Restricted'
                : 'Interact'}
          </span>
          {activeInteraction.label}
        </div>
      ) : null}

      {/* Single authoritative elevator floor selector (gated on ownership & cleared on workspace/exit) */}
      {ownership.showElevatorPanel && orientation.activeElevator ? (
        <aside
          aria-label="Elevator floor selector"
          className="pointer-events-auto fixed bg-canvas border-y-2 border-[var(--sketch-outline)]/45 py-2.5 px-3 text-ink shadow-md"
          style={{
            zIndex: SPATIAL_OVERLAY_Z.elevatorPanel,
            right: `${layout.elevatorPanel.rightPx}px`,
            width: `${layout.elevatorPanel.widthPx}px`,
            bottom:
              ownership.showHud && layout.elevatorPanel.bottomPx > layout.hud.bottomPx
                ? `max(${layout.elevatorPanel.bottomPx}px, var(--spatial-hud-clearance, ${layout.elevatorPanel.bottomPx}px))`
                : `${layout.elevatorPanel.bottomPx}px`,
          }}
          data-testid="elevator-cabin-panel"
        >
          <div className="flex items-center justify-between border-b border-line pb-1.5 mb-1.5">
            <span className="font-mono text-[10px] font-bold uppercase text-ink-muted">
              {orientation.activeElevator.label}
            </span>
            <span className="font-mono text-xs font-bold text-accent">
              L{orientation.activeElevator.currentFloor + 1}
              {orientation.activeElevator.moving ? ` → L${orientation.activeElevator.targetFloor + 1}` : ''}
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
                    aria-current={isCurrent ? 'location' : undefined}
                    onClick={() =>
                      window.dispatchEvent(
                        new CustomEvent(NOCTURNE_ELEVATOR_COMMAND_EVENT, {
                          detail: {
                            elevatorId: orientation.activeElevator!.elevatorId,
                            targetFloor: fl.index,
                          },
                        }),
                      )
                    }
                    className={`w-full min-h-[36px] px-1 flex items-center justify-between font-mono text-[11px] font-bold cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent ${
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

      {ownership.showExitWalk ? (
        <button
          type="button"
          onClick={() => {
            setHomeRoam(false);
            window.dispatchEvent(new CustomEvent(NOCTURNE_HOME_ROAM_EVENT, { detail: { active: false } }));
            setViewMode('overview');
            updateRenderSettings({ cameraMode: 'orbit' });
          }}
          className="pointer-events-auto fixed min-h-[40px] sm:min-h-[38px] px-3.5 bg-canvas/94 border border-[var(--sketch-outline)]/35 shadow-[0_6px_18px_rgba(24,20,30,0.12)] text-ink text-xs font-semibold hover:bg-accent-soft transition-colors cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
          style={{
            zIndex: SPATIAL_OVERLAY_Z.exitWalk,
            right: `${layout.exitWalk.rightPx}px`,
            bottom: `${layout.exitWalk.bottomPx}px`,
          }}
        >
          Exit walk
        </button>
      ) : null}

      {ownership.showJoystick ? (
        <>
          <div
            ref={stickHostRef}
            onPointerDown={handleStickStart}
            onPointerMove={handleStickMove}
            onPointerUp={handleStickEnd}
            onPointerCancel={handleStickEnd}
            onLostPointerCapture={handleStickEnd}
            aria-label="Movement joystick"
            className="pointer-events-auto fixed rounded-full border-2 border-[var(--sketch-outline)]/65 bg-canvas/80 flex items-center justify-center touch-none"
            style={{
              zIndex: SPATIAL_OVERLAY_Z.hudRail,
              left: `${layout.joystick.leftPx}px`,
              width: `${layout.joystick.sizePx}px`,
              height: `${layout.joystick.sizePx}px`,
              bottom: `max(${layout.joystick.bottomPx}px, env(safe-area-inset-bottom))`,
            }}
          >
            <div
              ref={knobRef}
              className="w-[32px] h-[32px] rounded-full bg-accent-solid border-2 border-[var(--sketch-outline)] pointer-events-none"
            />
          </div>
          <div
            className="pointer-events-none fixed right-3 flex flex-col items-end gap-2"
            style={{
              zIndex: SPATIAL_OVERLAY_Z.hudRail,
              bottom: `max(${Math.max(layout.joystick.bottomPx, ownership.showExitWalk ? layout.exitWalk.bottomPx + 48 : 12)}px, env(safe-area-inset-bottom))`,
            }}
          >
            {!playerTransforming && playerForm === 'character' ? (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  aria-label="Switch to hover vehicle"
                  title={`Drive (${getShortcutHint('world.action.transform')})`}
                  onClick={() => window.dispatchEvent(new CustomEvent(NOCTURNE_TRANSFORM_EVENT))}
                  className="pointer-events-auto min-w-[56px] min-h-[52px] px-2 rounded-full border border-accent/80 bg-accent-solid text-white font-mono text-[10px] font-semibold tracking-[0.06em] shadow-md touch-manipulation focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white/80"
                >
                  DRIVE
                </button>
                <button
                  type="button"
                  aria-label="Dash"
                  onClick={() => window.dispatchEvent(new CustomEvent(NOCTURNE_DASH_EVENT))}
                  className="pointer-events-auto min-w-[48px] min-h-[48px] px-2 rounded-full border border-white/25 bg-[#12202d]/90 text-white font-mono text-[10px] font-semibold tracking-[0.06em] shadow-md touch-manipulation focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white/80"
                >
                  DASH
                </button>
                <button
                  type="button"
                  aria-label="Jump"
                  onClick={() => window.dispatchEvent(new CustomEvent(NOCTURNE_JUMP_EVENT))}
                  className="pointer-events-auto min-w-[52px] min-h-[52px] px-2 rounded-full border border-white/22 bg-[#0d1016]/94 text-[#f2f5f9] font-mono text-[10px] font-semibold tracking-[0.06em] shadow-md touch-manipulation focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white/80"
                >
                  JUMP
                </button>
              </div>
            ) : null}
            {!playerTransforming && playerForm === 'vehicle' ? (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  aria-label="Return to character"
                  onClick={() => window.dispatchEvent(new CustomEvent(NOCTURNE_TRANSFORM_EVENT))}
                  className="pointer-events-auto min-w-[48px] min-h-[48px] px-2 rounded-full border border-white/20 bg-[#0d1016]/94 text-[#c8d0dc] font-mono text-[10px] font-semibold tracking-[0.06em] shadow-md touch-manipulation focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white/80"
                >
                  WALK
                </button>
                <button
                  ref={boostBtnRef}
                  type="button"
                  aria-label="Hold boost"
                  onPointerDown={(event) => {
                    if (boostPointerIdRef.current !== null && boostPointerIdRef.current !== event.pointerId) return;
                    boostPointerIdRef.current = event.pointerId;
                    boostActiveRef.current = true;
                    try {
                      event.currentTarget.setPointerCapture(event.pointerId);
                    } catch {
                      // Ignore capture errors on synthetic pointers
                    }
                    window.dispatchEvent(new CustomEvent(NOCTURNE_VEHICLE_BOOST_EVENT, { detail: true }));
                  }}
                  onPointerUp={(event) => {
                    if (boostPointerIdRef.current !== null && event.pointerId !== boostPointerIdRef.current) return;
                    resetBoost(false);
                  }}
                  onPointerCancel={(event) => {
                    if (boostPointerIdRef.current !== null && event.pointerId !== boostPointerIdRef.current) return;
                    resetBoost(false);
                  }}
                  onLostPointerCapture={(event) => {
                    if (boostPointerIdRef.current !== null && event.pointerId !== boostPointerIdRef.current) return;
                    resetBoost(false);
                  }}
                  className="pointer-events-auto min-w-[56px] min-h-[56px] px-2 rounded-full border border-accent/80 bg-accent-solid text-white font-mono text-[10px] font-semibold tracking-[0.06em] shadow-md touch-manipulation select-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white/80"
                  style={{ touchAction: 'none' }}
                >
                  BOOST
                </button>
              </div>
            ) : null}
          </div>
        </>
      ) : null}

      {(showExplorationChrome || orientation.insideBuilding || atlasState === 'FIRST_PERSON_INTERIOR') &&
      !hudHidden &&
      !workspaceVisible &&
      !ownership.portalBlocking &&
      !inTransit &&
      !worldFallback ? (
        <NocturneMiniMap
          orientation={orientation}
          theme={theme}
          onDistrictSelect={spawnAtSelectedPlaza}
          onRoomSelect={enterRoomFromMiniMap}
        />
      ) : null}

      <NocturneTransitTerminal />
    </div>
  );
}
export const SpatialWorldOverlay = memo(SpatialWorldOverlayComponent);

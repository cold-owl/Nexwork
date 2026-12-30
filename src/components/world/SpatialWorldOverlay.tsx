import { useEffect, useMemo, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { DoorOpen } from 'lucide-react';
import { useSpatial } from '../../app/SpatialContext';
import { useWorld } from '../../app/WorldContext';
import { useAdaptiveViewport } from '../../hooks/useAdaptiveViewport';
import { shouldShowWorldExplorationChrome } from '../../lib/nocturneNavigation';
import { getAtlasBuildings, type AtlasCameraState } from '../../lib/nocturneAtlas';
import { shouldSuspendWorldInput } from '../../lib/adaptiveWorkspace';
import { computeVirtualJoystickVector } from '../../lib/worldInputState';
import { escapeArbiter } from '../../lib/inputArbitration';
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
import NocturneTransitTerminal from './NocturneTransitTerminal';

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
export function SpatialWorldOverlay() {
  const { pathname } = useLocation();
  const { renderSettings, updateRenderSettings, capabilities } = useSpatial();
  const {
    location: spatialLocation,
    viewMode,
    setViewMode,
    workspaceMode,
    isProjectSanctuary,
    hudHidden,
    worldFallback,
  } = useWorld();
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
    selectedBuilding?.floors.find((f) => f.index === atlasSnapshot.selectedFloorIndex) ??
    selectedBuilding?.floors[0] ??
    null;
  const selectedRoom =
    selectedFloor?.rooms.find((r) => r.roomId === atlasSnapshot.selectedRoomId) ??
    selectedFloor?.rooms[0] ??
    null;

  const currentPlace = spatialLocation.place;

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

      {/* Focused building floor/room entry picker strictly after selecting a 3D building */}
      {viewMode === 'overview' &&
      selectedBuilding &&
      selectedFloor &&
      ['BUILDING_OVERVIEW', 'FLOOR_SELECTION', 'ROOM_SELECTION'].includes(atlasState) ? (
        <aside
          aria-label={`${selectedBuilding.name} directory`}
          data-district-id={selectedBuilding.districtId}
          data-room-id={selectedRoom?.roomId ?? undefined}
          className="pointer-events-auto fixed right-0 top-[44px] bottom-0 w-[min(340px,100vw)] flex flex-col bg-canvas border-l-2 border-[var(--sketch-outline)]/35 text-ink overflow-hidden"
          style={{ zIndex: SPATIAL_OVERLAY_Z.buildingDirectory }}
        >
          <div className="px-4 py-3.5 border-b border-line">
            <div className="flex items-center justify-between gap-2">
              <span className="font-mono text-[10px] font-bold uppercase tracking-wider text-accent">
                {selectedBuilding.code} · {selectedBuilding.districtName}
              </span>
              <button
                type="button"
                onClick={() =>
                  sendAtlasCommand({ type: 'return-atlas', districtId: selectedBuilding.districtId })
                }
                className="font-mono text-[10px] font-bold text-ink-secondary hover:text-accent cursor-pointer"
              >
                All buildings ↗
              </button>
            </div>
            <h2 className="mt-1 font-display text-lg font-bold leading-tight">
              {selectedBuilding.name}
            </h2>
            <p className="mt-1 text-xs text-ink-secondary leading-snug">
              {selectedBuilding.primaryFunction}
            </p>
          </div>

          <div className="px-4 py-2.5 border-b border-line flex flex-wrap gap-x-4 gap-y-1">
            {selectedBuilding.floors.map((fl) => (
              <button
                key={fl.index}
                type="button"
                onClick={() =>
                  sendAtlasCommand({
                    type: 'set-floor',
                    districtId: selectedBuilding.districtId,
                    floorIndex: fl.index,
                  })
                }
                aria-pressed={fl.index === selectedFloor.index}
                className={`min-h-[32px] font-mono text-[11px] font-bold cursor-pointer border-b-2 transition-colors ${
                  fl.index === selectedFloor.index
                    ? 'border-accent text-accent'
                    : 'border-transparent text-ink-secondary hover:text-ink'
                }`}
              >
                {fl.label}
              </button>
            ))}
          </div>

          <div className="flex-1 overflow-y-auto px-4 py-2 divide-y divide-line">
            {selectedFloor.rooms.map((rm) => (
              <button
                key={rm.roomId}
                type="button"
                onClick={() =>
                  sendAtlasCommand({
                    type: 'set-room',
                    districtId: selectedBuilding.districtId,
                    roomId: rm.roomId,
                  })
                }
                aria-pressed={rm.roomId === selectedRoom?.roomId}
                className={`w-full text-left py-2.5 cursor-pointer transition-colors ${
                  rm.roomId === selectedRoom?.roomId ? 'text-accent' : 'text-ink hover:text-accent'
                }`}
              >
                <span className="block text-[12px] font-bold">{rm.name}</span>
                <span className="block text-[11px] text-ink-secondary line-clamp-1 mt-0.5">
                  {rm.purpose}
                </span>
              </button>
            ))}
          </div>

          <div className="px-4 py-3 border-t border-line flex items-center gap-2.5">
            <button
              type="button"
              disabled={!selectedRoom}
              data-testid="atlas-enter-room-button"
              onClick={() =>
                selectedRoom &&
                sendAtlasCommand({
                  type: 'enter-room',
                  districtId: selectedBuilding.districtId,
                  roomId: selectedRoom.roomId,
                })
              }
              className="flex-1 min-h-[38px] bg-accent-solid hover:bg-accent-solid-hover text-white text-xs font-bold cursor-pointer disabled:opacity-45"
            >
              Enter room
            </button>
            <button
              type="button"
              onClick={() =>
                sendAtlasCommand({ type: 'return-atlas', districtId: selectedBuilding.districtId })
              }
              className="min-h-[38px] px-2.5 border-b-2 border-[var(--sketch-outline)]/45 hover:border-accent text-ink hover:text-accent text-xs font-bold cursor-pointer"
            >
              Atlas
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
          <span className="font-mono text-xs font-bold text-accent">[E]</span>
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
          className="pointer-events-auto fixed min-h-[36px] px-3 bg-canvas border-b-2 border-[var(--sketch-outline)]/45 text-ink text-xs font-bold cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-accent"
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
            className="pointer-events-none fixed right-4 flex flex-col gap-2"
            style={{
              zIndex: SPATIAL_OVERLAY_Z.hudRail,
              bottom: `max(${Math.max(layout.joystick.bottomPx, ownership.showExitWalk ? layout.exitWalk.bottomPx + 46 : 8)}px, env(safe-area-inset-bottom))`,
            }}
          >
            {!playerTransforming && playerForm === 'character' ? (
              <>
                <button
                  type="button"
                  aria-label="Jump"
                  onClick={() => window.dispatchEvent(new CustomEvent(NOCTURNE_JUMP_EVENT))}
                  className={`pointer-events-auto rounded-full border-2 border-[var(--sketch-outline)]/70 bg-canvas/90 text-ink font-mono text-[10px] font-bold tracking-[0.08em] shadow-md touch-manipulation focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${
                    layout.viewportClass === 'tablet' ? 'w-[64px] h-[56px]' : 'w-[58px] h-[52px]'
                  }`}
                >
                  JUMP
                </button>
                <button
                  type="button"
                  aria-label="Dash"
                  onClick={() => window.dispatchEvent(new CustomEvent(NOCTURNE_DASH_EVENT))}
                  className={`pointer-events-auto rounded-full border-2 border-accent/70 bg-accent-solid text-white font-mono text-[10px] font-bold tracking-[0.08em] shadow-md touch-manipulation focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${
                    layout.viewportClass === 'tablet' ? 'w-[64px] h-[56px]' : 'w-[58px] h-[52px]'
                  }`}
                >
                  DASH
                </button>
              </>
            ) : null}
            {!playerTransforming && playerForm === 'vehicle' ? (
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
                className={`pointer-events-auto rounded-full border-2 border-accent/80 bg-accent-solid text-white font-mono text-[10px] font-bold tracking-[0.08em] shadow-md touch-manipulation select-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${
                  layout.viewportClass === 'tablet' ? 'w-[64px] h-[56px]' : 'w-[58px] h-[52px]'
                }`}
                style={{ touchAction: 'none' }}
              >
                BOOST
              </button>
            ) : null}
            <button
              type="button"
              aria-label={
                renderSettings.cameraMode === 'third-person'
                  ? 'Switch to first-person camera'
                  : 'Switch to third-person camera'
              }
              title={
                renderSettings.cameraMode === 'third-person'
                  ? 'First-person camera'
                  : 'Third-person camera'
              }
              data-testid="touch-camera-toggle"
              onClick={() =>
                updateRenderSettings({
                  cameraMode: renderSettings.cameraMode === 'third-person' ? 'first-person' : 'third-person',
                })
              }
              className={`pointer-events-auto rounded-full border-2 border-[var(--sketch-outline)]/60 bg-canvas/90 text-ink font-mono text-[10px] font-bold tracking-[0.08em] shadow-md touch-manipulation focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent ${
                layout.viewportClass === 'tablet' ? 'w-[64px] h-[56px]' : 'w-[58px] h-[52px]'
              }`}
            >
              {renderSettings.cameraMode === 'third-person' ? '1P' : '3P'}
            </button>
            <button
              type="button"
              aria-label={
                playerTransforming
                  ? 'Transformation in progress'
                  : playerForm === 'vehicle'
                    ? 'Return to character'
                    : 'Transform into hover vehicle'
              }
              title={playerTransforming ? 'Transformation in progress' : playerForm === 'vehicle' ? 'Return to character' : 'Transform into hover vehicle'}
              disabled={playerTransforming}
              onClick={() => window.dispatchEvent(new CustomEvent(NOCTURNE_TRANSFORM_EVENT))}
              className={`pointer-events-auto rounded-full border-2 border-[#4e9eaa]/80 bg-[#142a35]/95 text-[#aeeaf2] font-mono text-[9px] font-bold tracking-[0.06em] shadow-md touch-manipulation focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent disabled:opacity-55 ${
                layout.viewportClass === 'tablet' ? 'w-[64px] h-[56px]' : 'w-[58px] h-[52px]'
              }`}
            >
              {playerTransforming ? 'SHIFT' : playerForm === 'vehicle' ? 'WALK' : 'VEH'}
            </button>
          </div>
        </>
      ) : null}

      <NocturneTransitTerminal />
    </div>
  );
}

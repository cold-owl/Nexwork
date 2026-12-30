import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { escapeArbiter } from '../../lib/inputArbitration';
import {
  Activity,
  ArrowLeft,
  ArrowRight,
  BookOpen,
  Briefcase,
  Calendar,
  CarFront,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Code2,
  Compass,
  DoorOpen,
  FileText,
  Folder,
  Layers,
  LogOut,
  Map as MapIcon,
  MessageSquare,
  Monitor,
  Radio,
  Scale,
  Search,
  Server,
  Shield,
  ShoppingBag,
  SlidersHorizontal,
  Sparkles,
  Target,
  Terminal,
  TrainFront,
  Trophy,
  Users,
  Wallet,
  WifiOff,
} from 'lucide-react';
import { useAuth } from '../../app/AuthContext';
import { useRealtime } from '../../app/RealtimeContext';
import { useSpatial } from '../../app/SpatialContext';
import { useAdaptiveViewport } from '../../hooks/useAdaptiveViewport';
import {
  NOCTURNE_ATLAS_COMMAND_EVENT,
  NOCTURNE_ATLAS_STATE_EVENT,
  NOCTURNE_CAMERA_PRESET_EVENT,
  NOCTURNE_CAMERA_STATE_EVENT,
  NOCTURNE_CHOREOGRAPHY_STATE_EVENT,
  NOCTURNE_HOME_ROAM_EVENT,
  NOCTURNE_INTERACTION_STATE_EVENT,
  NOCTURNE_FORM_STATE_EVENT,
  NOCTURNE_TRANSFORM_EVENT,
  NOCTURNE_INTERIOR_ANCHOR_EVENT,
  NOCTURNE_OPEN_TERMINAL_EVENT,
  NOCTURNE_ORIENTATION_EVENT,
  NOCTURNE_ROOM_TRAVEL_EVENT,
  NOCTURNE_TRANSIT_JOURNEY_EVENT,
  type AtlasCommandDetail,
  type AtlasStateSnapshot,
  type CameraPresetCommandAction,
  type CameraPresetCommandDetail,
  type CameraStateSnapshot,
  type NocturneOrientationSnapshot,
  type SpatialInteractionStateSnapshot,
  type PlayerFormStateEventDetail,
  type TransitJourneySnapshot,
} from '../../lib/nocturneEvents';
import {
  isSameChoreographyForHud,
  resolveInteriorAtriumSnapshot,
  type ChoreographySnapshot,
  type InteriorAtriumSnapshot,
} from '../../lib/interiorAtriumAnchors';
import type { InteriorAnchorSpec } from '../../lib/nocturneChoreography';
import {
  InteriorAtriumBaysMenu,
  InteriorAtriumBaysPanel,
} from './InteriorAtriumBaysMenu';
import { shouldShowWorldExplorationChrome } from '../../lib/nocturneNavigation';
import {
  SPATIAL_OVERLAY_Z,
  computeSpatialOverlayLayout,
} from '../../lib/spatialOverlayLayout';
import {
  buildRoomHudStateSnapshot,
  type RoomHudPresentationMode,
  type RoomHudState,
} from '../../lib/spatialRoomHud';
import {
  extractDynamicRouteContext,
  resolveContextualHudActions,
  type ContextualActionIcon,
  type ContextualActionResolution,
  type ResolvedContextualHudAction,
} from '../../lib/spatialRoomHudActions';
import {
  formatPortalStatusLabel,
  formatRealtimeStatusLabel,
  isSameAtlasStateForHud,
  isSameCameraStateForHud,
  isSameOrientationForHud,
  resolveActiveHudRoomId,
  resolveFirstRoomOnFloor,
  shouldShowUniversalRoomHud,
} from '../../lib/universalRoomHudRuntime';
import {
  worldDisplayController,
  type WorldDisplayInteractionState,
} from '../../lib/worldDisplayController';
import type { PortalTransitionState } from '../../lib/portalTransitionController';
import type { WorldViewMode } from '../../lib/spatialWorld';

const PRESENTATION_BADGES: Record<RoomHudPresentationMode, string> = {
  'concourse-hud': 'Concourse',
  'sanctuary-hud': 'Sanctuary',
  'academy-hud': 'Academy',
  'ops-hud': 'Operations',
  'enclosed-room-hud': 'Room',
};

function renderActionIcon(icon: ContextualActionIcon) {
  const cls = 'w-3 h-3 shrink-0';
  switch (icon) {
    case 'folder':
      return <Folder className={cls} aria-hidden="true" />;
    case 'book':
      return <BookOpen className={cls} aria-hidden="true" />;
    case 'activity':
      return <Activity className={cls} aria-hidden="true" />;
    case 'terminal':
      return <Terminal className={cls} aria-hidden="true" />;
    case 'users':
      return <Users className={cls} aria-hidden="true" />;
    case 'layers':
      return <Layers className={cls} aria-hidden="true" />;
    case 'shield':
      return <Shield className={cls} aria-hidden="true" />;
    case 'wallet':
      return <Wallet className={cls} aria-hidden="true" />;
    case 'shopping-bag':
      return <ShoppingBag className={cls} aria-hidden="true" />;
    case 'search':
      return <Search className={cls} aria-hidden="true" />;
    case 'compass':
      return <Compass className={cls} aria-hidden="true" />;
    case 'train':
      return <TrainFront className={cls} aria-hidden="true" />;
    case 'settings':
      return <SlidersHorizontal className={cls} aria-hidden="true" />;
    case 'sparkles':
      return <Sparkles className={cls} aria-hidden="true" />;
    case 'trophy':
      return <Trophy className={cls} aria-hidden="true" />;
    case 'calendar':
      return <Calendar className={cls} aria-hidden="true" />;
    case 'code':
      return <Code2 className={cls} aria-hidden="true" />;
    case 'server':
      return <Server className={cls} aria-hidden="true" />;
    case 'file-text':
      return <FileText className={cls} aria-hidden="true" />;
    case 'message-square':
      return <MessageSquare className={cls} aria-hidden="true" />;
    case 'monitor':
      return <Monitor className={cls} aria-hidden="true" />;
    case 'briefcase':
      return <Briefcase className={cls} aria-hidden="true" />;
    case 'scale':
      return <Scale className={cls} aria-hidden="true" />;
    case 'target':
      return <Target className={cls} aria-hidden="true" />;
    case 'arrow-right':
    default:
      return <ArrowRight className={cls} aria-hidden="true" />;
  }
}

export interface UniversalRoomHudViewProps {
  hudState: RoomHudState;
  contextualActions: ContextualActionResolution;
  interiorAtrium?: InteriorAtriumSnapshot | null;
  realtimeLabel: string;
  portalLabel: string;
  workspaceReopenVisible?: boolean;
  exitWalkVisible?: boolean;
  joystickVisible?: boolean;
  viewportWidth?: number;
  viewportHeight?: number;
  coarsePointer?: boolean;
  reducedMotion?: boolean;
  playerForm?: 'character' | 'vehicle';
  playerTransforming?: boolean;
  onCameraPreset: (preset: CameraPresetCommandAction) => void;
  onTravelRoom: (roomId: string) => void;
  onSwitchFloor: (floorIndex: number) => void;
  onReturnBuilding: () => void;
  onReturnAtlas: () => void;
  onExecuteContextualAction: (action: ResolvedContextualHudAction) => void;
  onSelectInteriorAnchor?: (anchor: InteriorAnchorSpec) => void;
  onOpenAnchorRoute?: (route: string) => void;
}

/**
 * Pure presentational architectural rail for all 79 registered rooms.
 * Ownership guarantee:
 *   - Displays read-only status badges for nearby interactables and active elevators.
 *   - NEVER renders a competing proximity activation button, elevator floor panel,
 *     or interaction feedback toast (those are owned exclusively by SpatialWorldOverlay).
 */
export function UniversalRoomHudView({
  hudState,
  contextualActions,
  interiorAtrium = null,
  realtimeLabel,
  portalLabel,
  workspaceReopenVisible = false,
  exitWalkVisible = false,
  joystickVisible = false,
  viewportWidth = 1440,
  viewportHeight = 900,
  coarsePointer = false,
  reducedMotion = false,
  playerForm = 'character',
  playerTransforming = false,
  onCameraPreset,
  onTravelRoom,
  onSwitchFloor,
  onReturnBuilding,
  onReturnAtlas,
  onExecuteContextualAction,
  onSelectInteriorAnchor,
  onOpenAnchorRoute,
}: UniversalRoomHudViewProps) {
  const isMobile =
    hudState.responsiveMode === 'mobile-sheet' || viewportWidth < 768;
  const isTablet = hudState.responsiveMode === 'tablet-compact';
  const isFallback = hudState.responsiveMode === 'webgl-fallback-bar';
  const isStaticMotion = hudState.responsiveMode === 'reduced-motion-static' || reducedMotion;
  const isConcourse = hudState.presentationMode === 'concourse-hud';

  const [detailsOpen, setDetailsOpen] = useState(false);
  const [floorMenuOpen, setFloorMenuOpen] = useState(false);
  const [toolsMenuOpen, setToolsMenuOpen] = useState(false);
  const [baysMenuOpen, setBaysMenuOpen] = useState(false);
  const [pendingConfirmAction, setPendingConfirmAction] =
    useState<ResolvedContextualHudAction | null>(null);

  const asideRef = useRef<HTMLElement | null>(null);
  const toolsToggleRef = useRef<HTMLButtonElement | null>(null);
  const floorToggleRef = useRef<HTMLButtonElement | null>(null);
  const baysToggleRef = useRef<HTMLButtonElement | null>(null);
  const detailsToggleRef = useRef<HTMLButtonElement | null>(null);

  // Clear stale popovers/confirmations whenever the active room changes.
  useEffect(() => {
    setFloorMenuOpen(false);
    setToolsMenuOpen(false);
    setBaysMenuOpen(false);
    setPendingConfirmAction(null);
  }, [hudState.identity.roomId]);

  const layout = useMemo(
    () =>
      computeSpatialOverlayLayout({
        viewportWidth,
        viewportHeight,
        coarsePointer,
        worldFallback: isFallback,
        hudVisible: true,
        workspaceReopenVisible,
        exitWalkVisible,
        joystickVisible,
        hudExpanded: detailsOpen,
      }),
    [
      viewportWidth,
      viewportHeight,
      coarsePointer,
      isFallback,
      workspaceReopenVisible,
      exitWalkVisible,
      joystickVisible,
      detailsOpen,
    ],
  );

  // Publish live measured HUD bottom clearance via CSS variable so SpatialWorldOverlay
  // lifts prompts/elevators smoothly without creating a global UI state store.
  useEffect(() => {
    if (typeof document === 'undefined') return;
    const root = document.documentElement;
    const applyClearance = () => {
      const h = asideRef.current?.getBoundingClientRect().height ?? layout.hud.estimatedHeightPx;
      root.style.setProperty('--spatial-hud-clearance', `${Math.round(layout.hud.bottomPx + h + 12)}px`);
    };
    applyClearance();
    const ro =
      typeof ResizeObserver !== 'undefined' && asideRef.current
        ? new ResizeObserver(applyClearance)
        : null;
    if (ro && asideRef.current) ro.observe(asideRef.current);
    return () => {
      ro?.disconnect();
      root.style.removeProperty('--spatial-hud-clearance');
    };
  }, [layout.hud.bottomPx, layout.hud.estimatedHeightPx, detailsOpen]);

  // Scoped Escape handling via authoritative arbiter: close open HUD confirmation/menus before Escape exits the 3D room.
  useEffect(() => {
    if (!pendingConfirmAction && !toolsMenuOpen && !baysMenuOpen && !floorMenuOpen && !detailsOpen) return;
    return escapeArbiter.register({
      id: 'universal-room-hud',
      priority: 'hud-control',
      handle: () => {
        if (pendingConfirmAction) {
          setPendingConfirmAction(null);
          return true;
        }
        if (toolsMenuOpen) {
          setToolsMenuOpen(false);
          toolsToggleRef.current?.focus();
          return true;
        }
        if (baysMenuOpen) {
          setBaysMenuOpen(false);
          baysToggleRef.current?.focus();
          return true;
        }
        if (floorMenuOpen) {
          setFloorMenuOpen(false);
          floorToggleRef.current?.focus();
          return true;
        }
        if (detailsOpen) {
          setDetailsOpen(false);
          detailsToggleRef.current?.focus();
          return true;
        }
        return false;
      },
    });
  }, [pendingConfirmAction, toolsMenuOpen, baysMenuOpen, floorMenuOpen, detailsOpen]);

  const motionClass = isStaticMotion ? 'transition-none' : 'transition-colors duration-150';
  const displayState = hudState.display;
  const displayIndicator = hudState.indicators.find((item) => item.id === 'display-state');
  const displaySummary = displayState.hasDisplay
    ? displayIndicator?.value ?? 'Display ready'
    : 'No wall display';

  const visiblePresets = hudState.camera.availablePresets.filter((p) => p.id !== 'exit');
  const secondaryIndicators = hudState.indicators.filter(
    (item) =>
      item.id === 'auth-boundary' ||
      item.id === 'economy-boundary' ||
      item.id === 'parameterized-context' ||
      item.id === 'lighting-mood',
  );

  const focusClass =
    'focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[#c9d0da]';

  const activePresetLabel = hudState.camera.transitioning ? 'Moving' : null;
  const elevator = hudState.activeElevator;
  const interactable = hudState.nearbyInteractable;

  const triggerAction = (action: ResolvedContextualHudAction) => {
    if (!action.available || !action.dispatch) return;
    if (action.requiresConfirmation) {
      setToolsMenuOpen(false);
      setBaysMenuOpen(false);
      setFloorMenuOpen(false);
      setPendingConfirmAction(action);
      return;
    }
    setToolsMenuOpen(false);
    setPendingConfirmAction(null);
    onExecuteContextualAction(action);
  };

  return (
    <aside
      ref={asideRef}
      aria-label={`${hudState.identity.roomName} spatial HUD`}
      data-testid="universal-room-hud"
      data-room-id={hudState.identity.roomId}
      data-district-id={hudState.identity.districtId}
      data-archetype={hudState.identity.roomArchetype}
      data-presentation-mode={hudState.presentationMode}
      data-responsive-mode={hudState.responsiveMode}
      data-viewport-class={layout.viewportClass}
      data-has-display={String(displayState.hasDisplay)}
      data-display-distinct={String(displayState.isDistinctFromHud)}
      data-hud-activation-suppressed="true"
      data-camera-mode={hudState.camera.cameraMode}
      className={`pointer-events-auto fixed bg-[#0e1014]/92 text-[#dfe3e8] border border-[#323843]/85 backdrop-blur-md select-none ${motionClass}`}
      style={{
        zIndex: SPATIAL_OVERLAY_Z.hudRail,
        left: `${layout.hud.leftPx}px`,
        right: layout.hud.rightPx !== null ? `${layout.hud.rightPx}px` : undefined,
        bottom: `${layout.hud.bottomPx}px`,
        maxWidth: `${layout.hud.maxWidthPx}px`,
      }}
    >
      {/* Subtle 2px structural accent edge anchored to room identity */}
      <div
        aria-hidden="true"
        className="absolute inset-y-0 left-0 w-[2px]"
        style={{ backgroundColor: hudState.identity.accentHex }}
      />

      {/* Active upward-opening popover slot (outside Row 2's overflow-x-auto so menus never clip) */}
      {(toolsMenuOpen && contextualActions.secondaryActions.length > 0) ||
      (baysMenuOpen && interiorAtrium && onSelectInteriorAnchor) ||
      (floorMenuOpen && hudState.navigation.totalFloors > 1) ? (
        <div
          className="absolute left-3 bottom-full mb-1.5 max-w-[calc(100vw-32px)]"
          style={{ zIndex: SPATIAL_OVERLAY_Z.hudRail + 5 }}
        >
          {toolsMenuOpen && contextualActions.secondaryActions.length > 0 ? (
            <div
              role="menu"
              aria-label="Room contextual tools"
              data-testid="hud-context-menu"
              className="min-w-[232px] max-w-[min(300px,calc(100vw-32px))] max-h-[min(320px,50vh)] overflow-y-auto bg-[#0e1014] border border-[#3a414e] py-1"
            >
              {contextualActions.secondaryActions.map((action) => (
                <button
                  key={action.id}
                  type="button"
                  role="menuitem"
                  disabled={!action.available}
                  onClick={() => triggerAction(action)}
                  data-testid={`hud-menu-action-${action.id}`}
                  className={`w-full px-2.5 py-2 text-left flex items-start gap-2 font-mono ${motionClass} ${focusClass} ${
                    action.available
                      ? 'text-[#d5dae2] hover:bg-[#191d24] cursor-pointer'
                      : 'text-[#6a7280] cursor-not-allowed'
                  }`}
                >
                  <span className="mt-0.5">{renderActionIcon(action.icon)}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-[10px] font-medium leading-tight">
                      {action.label}
                      {action.requiresConfirmation ? ' · Confirm' : ''}
                    </span>
                    <span className="block text-[8.5px] text-[#848d9b] leading-snug mt-0.5">
                      {action.available ? action.description : action.disabledReason ?? 'Unavailable'}
                    </span>
                  </span>
                </button>
              ))}
            </div>
          ) : null}

          {baysMenuOpen && interiorAtrium && onSelectInteriorAnchor ? (
            <InteriorAtriumBaysPanel
              snapshot={interiorAtrium}
              motionClass={motionClass}
              focusClass={focusClass}
              onSelectAnchor={(anchor) => {
                setBaysMenuOpen(false);
                onSelectInteriorAnchor(anchor);
              }}
              onOpenAnchorRoute={(route) => {
                setBaysMenuOpen(false);
                onOpenAnchorRoute?.(route);
              }}
            />
          ) : null}

          {floorMenuOpen && hudState.navigation.totalFloors > 1 ? (
            <div
              role="menu"
              aria-label="Building floors"
              data-testid="hud-floor-menu"
              className="min-w-[168px] max-h-[min(300px,45vh)] overflow-y-auto bg-[#0e1014] border border-[#3a414e] py-1"
            >
              {hudState.navigation.availableFloors.map((floor) => (
                <button
                  key={floor.index}
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    setFloorMenuOpen(false);
                    onSwitchFloor(floor.index);
                  }}
                  className={`w-full px-2.5 py-2 flex items-center justify-between gap-2 text-left font-mono text-[9.5px] cursor-pointer ${motionClass} ${focusClass} ${
                    floor.isCurrent
                      ? 'bg-[#222833] text-[#eef1f5]'
                      : 'text-[#aeb6c3] hover:bg-[#191d24] hover:text-[#eef1f5]'
                  }`}
                >
                  <span>{floor.label}</span>
                  <span className="text-[#7e8796]">{floor.roomCount} rm</span>
                </button>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}

      {/* Row 1: Room Identity & Read-Only Environment Status */}
      <div className="pl-3 pr-2 py-2 flex items-center justify-between gap-3 border-b border-[#252a33]">
        <div className="min-w-0 flex items-center gap-2.5">
          <div className="min-w-0">
            <div className="flex items-center gap-2 min-w-0">
              <span
                className="font-mono text-[9px] font-semibold uppercase tracking-[0.12em] px-1.5 py-0.5 bg-[#1a1e25] border border-[#343b47] text-[#c4cbd6] shrink-0"
                data-testid="hud-presentation-badge"
              >
                {PRESENTATION_BADGES[hudState.presentationMode]}
              </span>
              <span className="font-mono text-[9.5px] uppercase tracking-[0.09em] text-[#929aa8] truncate">
                {hudState.identity.districtCode} · {hudState.identity.districtName}
                {!isMobile ? ` · ${hudState.identity.buildingName}` : ''}
              </span>
              {contextualActions.entityLabel ? (
                <span
                  data-testid="hud-entity-context"
                  className="font-mono text-[9px] px-1.5 py-0.5 bg-[#1c222b] border border-[#3c4554] text-[#dce2ea] shrink-0 truncate max-w-[140px]"
                >
                  {contextualActions.entityLabel}
                </span>
              ) : null}
            </div>
            <div className="mt-0.5 flex items-baseline gap-2 min-w-0">
              <h2
                className="font-display text-[13px] font-semibold tracking-[0.01em] text-[#eef1f5] truncate"
                data-testid="hud-room-name"
              >
                {hudState.identity.roomName}
              </h2>
              <span
                className="font-mono text-[10px] text-[#9ea6b4] shrink-0"
                data-testid="hud-floor-label"
              >
                {hudState.navigation.floorLabel}
              </span>
              {!isMobile && !isTablet ? (
                <span className="font-mono text-[9.5px] text-[#7c8493] shrink-0">
                  {hudState.identity.archetypeLabel}
                </span>
              ) : null}
            </div>
          </div>
        </div>

        {/* Read-Only Compact Status Indicators + Expand Toggle */}
        <div className="flex items-center gap-2 shrink-0">
          {!isMobile ? (
            <div className="flex items-center gap-2 font-mono text-[9.5px] uppercase tracking-[0.07em]">
              {interactable && !elevator ? (
                <span
                  data-testid="hud-interactable-status"
                  title="Proximity action prompt is rendered above this rail"
                  className="inline-flex items-center gap-1 px-1.5 py-0.5 bg-[#171b22] border border-[#363d4a] text-[#dce2ea]"
                >
                  <DoorOpen className="w-3 h-3 text-[#9ea7b6]" aria-hidden="true" />
                  <span className="max-w-[110px] truncate">{interactable.label}</span>
                </span>
              ) : null}

              {elevator ? (
                <span
                  data-testid="hud-elevator-status"
                  title="Elevator floor controls are active in the right-side panel"
                  className="inline-flex items-center gap-1 px-1.5 py-0.5 bg-[#171b22] border border-[#363d4a] text-[#dce2ea]"
                >
                  <span>
                    Lift L{elevator.currentFloor + 1}
                    {elevator.moving ? `→L${elevator.targetFloor + 1}` : ''}
                  </span>
                </span>
              ) : null}

              <span
                data-testid="hud-display-status"
                title="Physical room display state (separate from this HUD layer)"
                className="inline-flex items-center gap-1 px-1.5 py-0.5 bg-[#15181e] border border-[#2b313c] text-[#b7bfc9]"
              >
                <Monitor className="w-3 h-3 text-[#8c95a4]" aria-hidden="true" />
                <span>{displaySummary}</span>
              </span>

              {portalLabel !== 'Idle' ? (
                <span
                  data-testid="hud-portal-status"
                  className="inline-flex items-center gap-1 px-1.5 py-0.5 bg-[#1b1f27] border border-[#3d4554] text-[#dfe3e8]"
                >
                  <span>Portal: {portalLabel}</span>
                </span>
              ) : null}

              <span
                data-testid="hud-realtime-status"
                className="inline-flex items-center gap-1 text-[#9aa3b1]"
              >
                {isFallback || realtimeLabel === 'Offline' ? (
                  <WifiOff className="w-3 h-3 text-[#929aa8]" aria-hidden="true" />
                ) : (
                  <Radio className="w-3 h-3 text-[#a6b0bf]" aria-hidden="true" />
                )}
                <span>{realtimeLabel}</span>
              </span>
            </div>
          ) : (
            <span
              data-testid="hud-realtime-status"
              className="font-mono text-[9px] uppercase tracking-[0.07em] text-[#9aa3b1]"
            >
              {elevator
                ? `Lift L${elevator.currentFloor + 1}`
                : isConcourse
                  ? 'Open'
                  : displaySummary}
            </span>
          )}

          <button
            ref={detailsToggleRef}
            type="button"
            onClick={() => {
              setDetailsOpen((prev) => !prev);
              setToolsMenuOpen(false);
              setBaysMenuOpen(false);
              setFloorMenuOpen(false);
            }}
            aria-expanded={detailsOpen}
            aria-label={detailsOpen ? 'Collapse room details' : 'Expand room details'}
            data-testid="hud-details-toggle"
            className={`min-h-[30px] px-1.5 inline-flex items-center gap-1 border border-[#2d333e] bg-[#15181e] hover:bg-[#1e232c] text-[#b9c1cc] font-mono text-[9px] uppercase tracking-[0.08em] cursor-pointer ${motionClass} ${focusClass}`}
          >
            {isMobile || isTablet ? <span>Info</span> : null}
            {detailsOpen ? (
              <ChevronDown className="w-3 h-3" aria-hidden="true" />
            ) : (
              <ChevronUp className="w-3 h-3" aria-hidden="true" />
            )}
          </button>
        </div>
      </div>

      {/* Inline Confirmation Strip for consequential actions */}
      {pendingConfirmAction ? (
        <div
          role="alertdialog"
          aria-label={`Confirm ${pendingConfirmAction.label}`}
          data-testid="hud-action-confirm"
          className="pl-3 pr-2 py-2 border-b border-[#4a3f2d] bg-[#1a1610]/95 flex flex-wrap items-center justify-between gap-2 font-mono text-[10px]"
        >
          <span className="text-[#e8cfa1]">
            Confirm: <strong className="font-semibold text-[#f3e3c3]">{pendingConfirmAction.label}</strong>
            {' — '}
            <span className="text-[#c9b389]">{pendingConfirmAction.description}</span>
          </span>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              data-testid="hud-action-confirm-proceed"
              onClick={() => {
                const action = pendingConfirmAction;
                setPendingConfirmAction(null);
                onExecuteContextualAction(action);
              }}
              className={`min-h-[28px] px-2.5 border border-[#8a7046] bg-[#362b1a] hover:bg-[#463822] text-[#f5ebd6] uppercase tracking-[0.08em] text-[9px] cursor-pointer ${motionClass} ${focusClass}`}
            >
              Proceed
            </button>
            <button
              type="button"
              data-testid="hud-action-confirm-cancel"
              onClick={() => setPendingConfirmAction(null)}
              className={`min-h-[28px] px-2 border border-[#3a404a] bg-[#15181e] hover:bg-[#1f242d] text-[#b9c1cc] uppercase tracking-[0.08em] text-[9px] cursor-pointer ${motionClass} ${focusClass}`}
            >
              Cancel
            </button>
          </div>
        </div>
      ) : null}

      {/* Expandable Secondary Status & Context Strip */}
      {detailsOpen ? (
        <div
          data-testid="hud-details-panel"
          className="pl-3 pr-3 py-2 border-b border-[#252a33] bg-[#0b0d10]/95 flex flex-wrap items-center gap-x-4 gap-y-1.5 font-mono text-[9.5px] text-[#9ea6b4]"
        >
          <span className="text-[#c8cfd9]">{hudState.identity.roomPurpose}</span>
          <span>
            Route: <span className="text-[#c5ccd6]">{hudState.config.route}</span>
          </span>
          <span>
            Camera:{' '}
            <span className="text-[#c5ccd6] uppercase">
              {hudState.camera.cameraMode}
              {activePresetLabel ? ` · ${activePresetLabel}` : ''}
            </span>
          </span>
          <span>
            Portal: <span className="text-[#c5ccd6]">{portalLabel}</span>
          </span>
          <span>
            Display layer: <span className="text-[#c5ccd6]">{displaySummary}</span>
          </span>
          {interactable ? (
            <span>
              Nearby: <span className="text-[#c5ccd6]">{interactable.label}</span>
            </span>
          ) : null}
          {elevator ? (
            <span>
              Elevator:{' '}
              <span className="text-[#c5ccd6]">
                {elevator.label} (L{elevator.currentFloor + 1})
              </span>
            </span>
          ) : null}
          {isMobile ? (
            <span>
              Sync: <span className="text-[#c5ccd6]">{realtimeLabel}</span>
            </span>
          ) : null}
          {!isFallback ? (
            <span>
              Controls:{' '}
              <span className="text-[#c5ccd6]">WASD / Arrows move · Shift run · Ctrl sprint/boost · Space jump · Q dash · V transform · E interact</span>
            </span>
          ) : null}
          {secondaryIndicators.map((indicator) => (
            <span key={indicator.id} className="uppercase tracking-[0.06em]">
              {indicator.label}:{' '}
              <span
                className={
                  indicator.tone === 'caution'
                    ? 'text-[#e2c28b]'
                    : indicator.tone === 'secure'
                      ? 'text-[#a8d1be]'
                      : 'text-[#c5ccd6]'
                }
              >
                {indicator.value}
              </span>
            </span>
          ))}
        </div>
      ) : null}

      {/* Row 2: Primary Archetype Actions, Spatial Navigation & Camera Controls */}
      <div className="pl-3 pr-2 py-1.5 flex items-center justify-between gap-2 overflow-x-auto">
        <div className="flex items-center gap-1 shrink-0">
          {/* Primary Contextual Archetype Actions */}
          <div
            role="group"
            aria-label={`${hudState.identity.archetypeLabel} actions`}
            data-testid="hud-primary-actions"
            className="flex items-center gap-1 shrink-0"
          >
            {contextualActions.primaryActions.map((action) => (
              <button
                key={action.id}
                type="button"
                disabled={!action.available}
                onClick={() => triggerAction(action)}
                title={action.available ? action.description : action.disabledReason ?? action.description}
                data-testid={`hud-action-${action.id}`}
                className={`min-h-[32px] px-2 inline-flex items-center gap-1 border font-mono text-[9.5px] uppercase tracking-[0.07em] shrink-0 ${motionClass} ${focusClass} ${
                  action.available
                    ? action.requiresConfirmation
                      ? 'border-[#615239] bg-[#1c1812] hover:bg-[#292218] text-[#e6cfa3] cursor-pointer'
                      : 'border-[#333a47] bg-[#171b22] hover:bg-[#222833] text-[#dfe4ec] cursor-pointer'
                    : 'border-[#252a33] bg-[#111318] text-[#6d7583] cursor-not-allowed'
                }`}
              >
                {renderActionIcon(action.icon)}
                <span>{action.shortLabel}</span>
              </button>
            ))}
          </div>

          {/* Secondary Actions Progressive Disclosure Menu */}
          {contextualActions.secondaryActions.length > 0 ? (
            <div className="relative shrink-0">
              <button
                ref={toolsToggleRef}
                type="button"
                onClick={() => {
                  setToolsMenuOpen((prev) => !prev);
                  setBaysMenuOpen(false);
                  setFloorMenuOpen(false);
                }}
                aria-expanded={toolsMenuOpen}
                aria-haspopup="menu"
                data-testid="hud-context-menu-toggle"
                className={`min-h-[32px] px-2 inline-flex items-center gap-1 border border-[#2b313c] bg-[#14171d] hover:bg-[#1e232c] text-[#b8c0cc] font-mono text-[9.5px] uppercase tracking-[0.07em] cursor-pointer ${motionClass} ${focusClass}`}
              >
                <span>Tools</span>
                {toolsMenuOpen ? (
                  <ChevronDown className="w-3 h-3" aria-hidden="true" />
                ) : (
                  <ChevronUp className="w-3 h-3" aria-hidden="true" />
                )}
              </button>
            </div>
          ) : null}

          {/* Interior Atrium Bays (sculpted DISTRICT_ARCHITECTURE_SPECS camera anchors) */}
          {interiorAtrium && onSelectInteriorAnchor ? (
            <InteriorAtriumBaysMenu
              snapshot={interiorAtrium}
              open={baysMenuOpen}
              showPanel={false}
              motionClass={motionClass}
              focusClass={focusClass}
              toggleRef={baysToggleRef}
              onToggle={() => {
                setBaysMenuOpen((prev) => !prev);
                setToolsMenuOpen(false);
                setFloorMenuOpen(false);
              }}
              onSelectAnchor={(anchor) => {
                setBaysMenuOpen(false);
                onSelectInteriorAnchor(anchor);
              }}
              onOpenAnchorRoute={(route) => {
                setBaysMenuOpen(false);
                onOpenAnchorRoute?.(route);
              }}
            />
          ) : null}

          <button
            type="button"
            disabled={playerTransforming}
            onClick={() => window.dispatchEvent(new CustomEvent(NOCTURNE_TRANSFORM_EVENT))}
            title={
              playerTransforming
                ? 'Transformation in progress'
                : playerForm === 'vehicle'
                  ? 'Restore character form (V)'
                  : 'Transform into hover vehicle (V)'
            }
            aria-label={
              playerTransforming
                ? 'Transformation in progress'
                : playerForm === 'vehicle'
                  ? 'Restore character form'
                  : 'Transform into hover vehicle'
            }
            aria-busy={playerTransforming}
            data-testid="hud-transform-player"
            className={`min-h-[32px] px-2 inline-flex items-center gap-1 border border-[#28616c] bg-[#12242c] hover:bg-[#1a3540] text-[#b7edf3] font-mono text-[9.5px] uppercase tracking-[0.07em] cursor-pointer shrink-0 disabled:opacity-55 disabled:cursor-wait ${motionClass} ${focusClass}`}
          >
            <CarFront className="w-3.5 h-3.5" aria-hidden="true" />
            <span>{playerTransforming ? 'Shift…' : playerForm === 'vehicle' ? 'Character' : 'Vehicle'}</span>
          </button>

          <div aria-hidden="true" className="h-5 w-px bg-[#2b313c] mx-0.5 shrink-0" />

          {/* Spatial Navigation */}
          <button
            type="button"
            disabled={!hudState.navigation.previousRoomId}
            onClick={() =>
              hudState.navigation.previousRoomId && onTravelRoom(hudState.navigation.previousRoomId)
            }
            aria-label="Previous sibling room"
            data-testid="hud-prev-room"
            className={`min-h-[32px] w-8 inline-flex items-center justify-center border border-[#2b313c] bg-[#15181e] hover:bg-[#20252e] text-[#cfd5de] disabled:opacity-35 cursor-pointer shrink-0 ${motionClass} ${focusClass}`}
          >
            <ChevronLeft className="w-3.5 h-3.5" aria-hidden="true" />
          </button>
          <button
            type="button"
            disabled={!hudState.navigation.nextRoomId}
            onClick={() =>
              hudState.navigation.nextRoomId && onTravelRoom(hudState.navigation.nextRoomId)
            }
            aria-label="Next sibling room"
            data-testid="hud-next-room"
            className={`min-h-[32px] w-8 inline-flex items-center justify-center border border-[#2b313c] bg-[#15181e] hover:bg-[#20252e] text-[#cfd5de] disabled:opacity-35 cursor-pointer shrink-0 ${motionClass} ${focusClass}`}
          >
            <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
          </button>

          {hudState.navigation.totalFloors > 1 ? (
            <div className="relative shrink-0">
              <button
                ref={floorToggleRef}
                type="button"
                onClick={() => {
                  setFloorMenuOpen((prev) => !prev);
                  setToolsMenuOpen(false);
                  setBaysMenuOpen(false);
                }}
                aria-expanded={floorMenuOpen}
                aria-haspopup="menu"
                data-testid="hud-floor-switcher"
                className={`min-h-[32px] px-2 inline-flex items-center gap-1 border border-[#2b313c] bg-[#15181e] hover:bg-[#20252e] text-[#c8cfd9] font-mono text-[9.5px] uppercase tracking-[0.07em] cursor-pointer ${motionClass} ${focusClass}`}
              >
                <Layers className="w-3 h-3 text-[#8c95a4]" aria-hidden="true" />
                <span>L{hudState.navigation.floorIndex + 1}</span>
              </button>
            </div>
          ) : null}

          <button
            type="button"
            onClick={onReturnAtlas}
            aria-label="Return to City Atlas"
            data-testid="hud-return-atlas"
            className={`min-h-[32px] px-2 inline-flex items-center gap-1 border border-[#2b313c] bg-[#15181e] hover:bg-[#20252e] text-[#aeb6c3] hover:text-[#eef1f5] font-mono text-[9.5px] uppercase tracking-[0.07em] cursor-pointer shrink-0 ${motionClass} ${focusClass}`}
          >
            <MapIcon className="w-3 h-3" aria-hidden="true" />
            {!isMobile ? <span>Atlas</span> : null}
          </button>
        </div>

        {/* Hairline Divider */}
        <div aria-hidden="true" className="h-5 w-px bg-[#2b313c] shrink-0" />

        {/* Camera Controls (reusing existing NOCTURNE_CAMERA_PRESET_EVENT commands) */}
        <div
          role="toolbar"
          aria-label="Room camera views"
          data-testid="spatial-camera-preset-bar"
          className="flex items-center border border-[#2d333e] divide-x divide-[#262b33] shrink-0"
        >
          {visiblePresets.map((preset) => {
            const active = hudState.camera.activePreset === preset.id;
            return (
              <button
                key={preset.id}
                type="button"
                onClick={() => onCameraPreset(preset.id)}
                aria-pressed={active}
                data-testid={`camera-preset-${preset.id}`}
                title={
                  preset.id === 'inspection' && hudState.camera.inspectionLabel
                    ? hudState.camera.inspectionLabel
                    : undefined
                }
                className={`min-h-[32px] px-2 font-mono text-[9.5px] uppercase tracking-[0.07em] cursor-pointer shrink-0 ${motionClass} ${focusClass} ${
                  active
                    ? 'bg-[#2b3340] text-[#f3f5f8] font-semibold'
                    : 'bg-[#12151a] text-[#9aa3b1] hover:text-[#eef1f5] hover:bg-[#1c212a]'
                }`}
              >
                {preset.label}
              </button>
            );
          })}

          {hudState.camera.canReturn ? (
            <button
              type="button"
              onClick={() => onCameraPreset('return')}
              data-testid="camera-preset-return"
              className={`min-h-[32px] px-2 inline-flex items-center gap-1 bg-[#12151a] text-[#cfd5de] hover:bg-[#1c212a] font-mono text-[9.5px] uppercase tracking-[0.07em] cursor-pointer shrink-0 ${motionClass} ${focusClass}`}
            >
              <ArrowLeft className="w-3 h-3" aria-hidden="true" />
              {!isMobile ? <span>Return</span> : null}
            </button>
          ) : null}

          <button
            type="button"
            onClick={() => (isConcourse && !hudState.camera.inBuilding ? onReturnBuilding() : onCameraPreset('exit-building'))}
            data-testid="camera-preset-exit-building"
            className={`min-h-[32px] px-2 inline-flex items-center gap-1 bg-[#12151a] text-[#9aa3b1] hover:text-[#eef1f5] hover:bg-[#1c212a] font-mono text-[9.5px] uppercase tracking-[0.07em] cursor-pointer shrink-0 ${motionClass} ${focusClass}`}
          >
            <LogOut className="w-3 h-3" aria-hidden="true" />
            {!isMobile ? <span>Exit</span> : null}
          </button>
        </div>
      </div>
    </aside>
  );
}

export interface UniversalRoomHudProps {
  hudHidden: boolean;
  showRoomStage: boolean;
  portalState: PortalTransitionState;
  workspaceReopenVisible?: boolean;
  isHomeHub: boolean;
  isProjectSanctuary: boolean;
  viewMode: WorldViewMode;
  workspaceMode: 'explore' | 'destination' | 'focused';
  routeRoomId: string;
  currentRoute?: string;
  hasConcreteRouteParam?: boolean;
  worldFallback?: boolean;
  onOpenWorkspaceFallback?: () => void;
}

/**
 * Connected Universal Room HUD mounted once inside the persistent single-world shell (`AppLayout`).
 * Coordinates cleanly with SpatialWorldOverlay via shared layout math and ownership boundaries.
 */
export function UniversalRoomHud({
  hudHidden,
  showRoomStage,
  portalState,
  workspaceReopenVisible = false,
  isHomeHub,
  isProjectSanctuary,
  viewMode,
  workspaceMode,
  routeRoomId,
  currentRoute = '',
  hasConcreteRouteParam = false,
  worldFallback = false,
  onOpenWorkspaceFallback,
}: UniversalRoomHudProps) {
  const { user } = useAuth();
  const { status: realtimeStatus, onlineCount, currentRoomScope } = useRealtime();
  const { renderSettings, capabilities } = useSpatial();
  const viewport = useAdaptiveViewport();

  const [cameraState, setCameraState] = useState<CameraStateSnapshot | null>(null);
  const [orientation, setOrientation] = useState<NocturneOrientationSnapshot | null>(null);
  const [atlasState, setAtlasState] = useState<AtlasStateSnapshot | null>(null);
  const [choreography, setChoreography] = useState<ChoreographySnapshot>({
    state: 'explore',
    districtId: null,
    anchorId: null,
  });
  const [travelRoomId, setTravelRoomId] = useState<string | null>(null);
  const [exitedToExterior, setExitedToExterior] = useState(false);
  const [homeRoam, setHomeRoam] = useState(false);
  const [inTransit, setInTransit] = useState(false);
  const [activeInteraction, setActiveInteraction] =
    useState<SpatialInteractionStateSnapshot | null>(null);
  const [displayVisualVersion, setDisplayVisualVersion] = useState(0);
  const [playerForm, setPlayerForm] = useState<'character' | 'vehicle'>('character');
  const [playerTransforming, setPlayerTransforming] = useState(false);

  const interactionTimerRef = useRef<number | null>(null);

  useEffect(() => {
    const onCameraState = (e: Event) => {
      const detail = (e as CustomEvent<CameraStateSnapshot>).detail;
      if (!detail) return;
      if (detail.inBuilding && detail.roomId) {
        setExitedToExterior(false);
        setTravelRoomId(detail.roomId);
      }
      setCameraState((prev) => (isSameCameraStateForHud(prev, detail) ? prev : detail));
    };

    const onOrientation = (e: Event) => {
      const detail = (e as CustomEvent<NocturneOrientationSnapshot>).detail;
      if (!detail) return;
      setOrientation((prev) => (isSameOrientationForHud(prev, detail) ? prev : detail));
    };

    const onAtlasState = (e: Event) => {
      const detail = (e as CustomEvent<AtlasStateSnapshot>).detail;
      if (!detail) return;
      if (detail.state === 'ROOM_ENTRY' || detail.state === 'FIRST_PERSON_INTERIOR') {
        setExitedToExterior(false);
        if (detail.selectedRoomId) setTravelRoomId(detail.selectedRoomId);
      } else if (
        detail.state === 'RETURN_TO_BUILDING' ||
        detail.state === 'RETURN_TO_ATLAS' ||
        detail.state === 'CITY_ATLAS'
      ) {
        setExitedToExterior(true);
        setTravelRoomId(null);
      }
      setAtlasState((prev) => (isSameAtlasStateForHud(prev, detail) ? prev : detail));
    };

    const onAtlasCommand = (e: Event) => {
      const detail = (e as CustomEvent<AtlasCommandDetail>).detail;
      if (!detail) return;
      if (detail.type === 'enter-room' && detail.roomId) {
        setExitedToExterior(false);
        setTravelRoomId(detail.roomId);
      } else if (detail.type === 'return-building' || detail.type === 'return-atlas') {
        setExitedToExterior(true);
        setTravelRoomId(null);
      }
    };

    const onRoomTravel = (e: Event) => {
      const detail = (e as CustomEvent<{ roomId?: string }>).detail;
      if (!detail?.roomId) return;
      setExitedToExterior(false);
      setTravelRoomId(detail.roomId);
    };

    const onHomeRoam = (e: Event) => {
      const active = Boolean((e as CustomEvent<{ active?: boolean }>).detail?.active);
      setHomeRoam(active);
      if (active) setExitedToExterior(false);
    };

    const onJourney = (e: Event) => {
      const detail = (e as CustomEvent<TransitJourneySnapshot>).detail;
      setInTransit(Boolean(detail?.active));
    };

    const onPlayerForm = (e: Event) => {
      const detail = (e as CustomEvent<PlayerFormStateEventDetail>).detail;
      if (!detail) return;
      setPlayerForm(detail.form);
      setPlayerTransforming(detail.transitioning);
    };

    const onInteraction = (e: Event) => {
      const detail = (e as CustomEvent<SpatialInteractionStateSnapshot>).detail;
      if (!detail) return;
      if (interactionTimerRef.current !== null) {
        window.clearTimeout(interactionTimerRef.current);
        interactionTimerRef.current = null;
      }
      if (detail.state === 'idle') {
        setActiveInteraction(null);
        return;
      }
      setActiveInteraction(detail);
      if (detail.state === 'activated' || detail.state === 'completed' || detail.state === 'error') {
        interactionTimerRef.current = window.setTimeout(
          () => {
            setActiveInteraction(null);
            interactionTimerRef.current = null;
          },
          detail.state === 'error' ? 2400 : 1000,
        );
      }
    };

    const onChoreographyState = (e: Event) => {
      const detail = (e as CustomEvent<Partial<ChoreographySnapshot>>).detail;
      if (!detail?.state) return;
      const next: ChoreographySnapshot = {
        state: detail.state,
        districtId: detail.districtId ?? null,
        anchorId: detail.anchorId ?? null,
      };
      setChoreography((prev) => (isSameChoreographyForHud(prev, next) ? prev : next));
    };

    const unsubDisplayState = worldDisplayController.onStateChange(() => {
      setDisplayVisualVersion((v) => v + 1);
    });
    const unsubDisplayVisual = worldDisplayController.onVisualStateChange(() => {
      setDisplayVisualVersion((v) => v + 1);
    });

    window.addEventListener(NOCTURNE_CAMERA_STATE_EVENT, onCameraState);
    window.addEventListener(NOCTURNE_ORIENTATION_EVENT, onOrientation);
    window.addEventListener(NOCTURNE_ATLAS_STATE_EVENT, onAtlasState);
    window.addEventListener(NOCTURNE_ATLAS_COMMAND_EVENT, onAtlasCommand);
    window.addEventListener(NOCTURNE_ROOM_TRAVEL_EVENT, onRoomTravel);
    window.addEventListener(NOCTURNE_HOME_ROAM_EVENT, onHomeRoam);
    window.addEventListener(NOCTURNE_TRANSIT_JOURNEY_EVENT, onJourney);
    window.addEventListener(NOCTURNE_FORM_STATE_EVENT, onPlayerForm);
    window.addEventListener(NOCTURNE_INTERACTION_STATE_EVENT, onInteraction);
    window.addEventListener(NOCTURNE_CHOREOGRAPHY_STATE_EVENT, onChoreographyState);

    return () => {
      if (interactionTimerRef.current !== null) {
        window.clearTimeout(interactionTimerRef.current);
        interactionTimerRef.current = null;
      }
      unsubDisplayState();
      unsubDisplayVisual();
      window.removeEventListener(NOCTURNE_CAMERA_STATE_EVENT, onCameraState);
      window.removeEventListener(NOCTURNE_ORIENTATION_EVENT, onOrientation);
      window.removeEventListener(NOCTURNE_ATLAS_STATE_EVENT, onAtlasState);
      window.removeEventListener(NOCTURNE_ATLAS_COMMAND_EVENT, onAtlasCommand);
      window.removeEventListener(NOCTURNE_ROOM_TRAVEL_EVENT, onRoomTravel);
      window.removeEventListener(NOCTURNE_HOME_ROAM_EVENT, onHomeRoam);
      window.removeEventListener(NOCTURNE_TRANSIT_JOURNEY_EVENT, onJourney);
      window.removeEventListener(NOCTURNE_FORM_STATE_EVENT, onPlayerForm);
      window.removeEventListener(NOCTURNE_INTERACTION_STATE_EVENT, onInteraction);
      window.removeEventListener(NOCTURNE_CHOREOGRAPHY_STATE_EVENT, onChoreographyState);
    };
  }, []);

  useEffect(() => {
    setExitedToExterior(false);
    setTravelRoomId(null);
  }, [routeRoomId]);

  const activeRoomId = resolveActiveHudRoomId({
    cameraState,
    atlasState,
    travelRoomId,
    exitedToExterior,
    homeRoam,
    isHomeHub,
    isProjectSanctuary,
    routeRoomId,
    viewMode,
    workspaceMode,
    insideBuilding: Boolean(orientation?.insideBuilding),
  });

  const isVisible = shouldShowUniversalRoomHud({
    activeRoomId,
    hudHidden,
    showRoomStage,
    portalState,
    inTransit,
  });

  const dynamicContext = useMemo(
    () => extractDynamicRouteContext(currentRoute),
    [currentRoute],
  );

  const hudState = useMemo(() => {
    if (!activeRoomId || !isVisible) return null;
    const probe = buildRoomHudStateSnapshot({ roomId: activeRoomId });
    const displayInteractionState: WorldDisplayInteractionState | 'none' =
      probe?.display.displayId
        ? worldDisplayController.getVisualState(probe.display.displayId)
        : 'none';
    return buildRoomHudStateSnapshot({
      roomId: activeRoomId,
      hudHidden,
      cameraState,
      orientation,
      displayInteractionState,
      portalState,
      isWorkspaceVisible: showRoomStage,
      activeInteraction,
      isAuthenticated: Boolean(user),
      realtimeConnected: realtimeStatus === 'connected',
      presenceCount: onlineCount,
      realtimeScope: currentRoomScope,
      viewportWidth: viewport.width,
      coarsePointer: viewport.coarsePointer,
      reducedMotion: capabilities.reducedMotion,
      worldFallback,
      hasConcreteRouteParam,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    activeRoomId,
    isVisible,
    hudHidden,
    cameraState,
    orientation,
    portalState,
    showRoomStage,
    activeInteraction,
    user,
    realtimeStatus,
    onlineCount,
    currentRoomScope,
    viewport.width,
    viewport.coarsePointer,
    capabilities.reducedMotion,
    worldFallback,
    hasConcreteRouteParam,
    displayVisualVersion,
  ]);

  const contextualActions = useMemo(() => {
    if (!activeRoomId || !isVisible) return null;
    return resolveContextualHudActions({
      roomId: activeRoomId,
      currentRoute,
      isAuthenticated: Boolean(user),
      platformRole: user?.platformRole,
      dynamicContext,
      inBuilding: Boolean(cameraState?.inBuilding || orientation?.insideBuilding),
      worldFallback,
      realtimeConnected: realtimeStatus === 'connected',
    });
  }, [
    activeRoomId,
    isVisible,
    currentRoute,
    user,
    dynamicContext,
    cameraState?.inBuilding,
    orientation?.insideBuilding,
    worldFallback,
    realtimeStatus,
  ]);

  const handleCameraPreset = useCallback(
    (preset: CameraPresetCommandAction) => {
      window.dispatchEvent(
        new CustomEvent<CameraPresetCommandDetail>(NOCTURNE_CAMERA_PRESET_EVENT, {
          detail: { preset, roomId: activeRoomId ?? undefined },
        }),
      );
    },
    [activeRoomId],
  );

  const handleTravelRoom = useCallback((nextRoomId: string) => {
    window.dispatchEvent(
      new CustomEvent(NOCTURNE_ROOM_TRAVEL_EVENT, {
        detail: { roomId: nextRoomId, sameBuilding: true, preserveWorkspace: false },
      }),
    );
  }, []);

  const handleSwitchFloor = useCallback(
    (floorIndex: number) => {
      if (!hudState) return;
      const targetRoomId = resolveFirstRoomOnFloor(hudState.identity.districtId, floorIndex);
      if (targetRoomId) handleTravelRoom(targetRoomId);
    },
    [hudState, handleTravelRoom],
  );

  const handleReturnBuilding = useCallback(() => {
    window.dispatchEvent(
      new CustomEvent<AtlasCommandDetail>(NOCTURNE_ATLAS_COMMAND_EVENT, {
        detail: {
          type: 'return-building',
          districtId: hudState?.identity.districtId,
        },
      }),
    );
  }, [hudState]);

  const handleReturnAtlas = useCallback(() => {
    window.dispatchEvent(
      new CustomEvent<AtlasCommandDetail>(NOCTURNE_ATLAS_COMMAND_EVENT, {
        detail: {
          type: 'return-atlas',
          districtId: hudState?.identity.districtId,
        },
      }),
    );
  }, [hudState]);

  const handleExecuteContextualAction = useCallback(
    (action: ResolvedContextualHudAction) => {
      const cmd = action.dispatch;
      if (!action.available || !cmd) return;
      switch (cmd.kind) {
        case 'route': {
          const cleanCurrent = currentRoute.replace(/\/+$/, '') || '/';
          const cleanTarget = cmd.route.replace(/\/+$/, '') || '/';
          if (cleanCurrent === cleanTarget) return;
          window.dispatchEvent(
            new CustomEvent<{ route: string; intent: 'in-app' | 'world-travel' }>('nocturne:navigate', {
              detail: { route: cmd.route, intent: cmd.intent },
            }),
          );
          break;
        }
        case 'event':
          if (cmd.event === 'nocturne:open-transit-terminal') {
            window.dispatchEvent(new CustomEvent(NOCTURNE_OPEN_TERMINAL_EVENT));
          } else {
            window.dispatchEvent(new CustomEvent(cmd.event));
          }
          break;
        case 'atlas':
          window.dispatchEvent(
            new CustomEvent<AtlasCommandDetail>(NOCTURNE_ATLAS_COMMAND_EVENT, {
              detail: { type: cmd.command, districtId: cmd.districtId },
            }),
          );
          break;
        case 'camera':
          handleCameraPreset(cmd.preset);
          break;
        case 'room-travel':
          window.dispatchEvent(
            new CustomEvent(NOCTURNE_ROOM_TRAVEL_EVENT, {
              detail: { roomId: cmd.roomId, sameBuilding: cmd.sameBuilding, preserveWorkspace: false },
            }),
          );
          break;
        case 'display':
          if (worldFallback && onOpenWorkspaceFallback) {
            onOpenWorkspaceFallback();
          } else {
            const pathParams: Record<string, string> = {};
            if (dynamicContext.projectSlug) pathParams.slug = dynamicContext.projectSlug;
            else if (dynamicContext.orgSlug) pathParams.slug = dynamicContext.orgSlug;
            else if (dynamicContext.guildSlug) pathParams.slug = dynamicContext.guildSlug;
            else if (dynamicContext.challengeSlug) pathParams.slug = dynamicContext.challengeSlug;
            if (dynamicContext.username) pathParams.username = dynamicContext.username;
            worldDisplayController.selectDisplay(cmd.displayId, {
              source: 'pointer',
              requestCamera: false,
              pathParams: Object.keys(pathParams).length > 0 ? pathParams : undefined,
            });
          }
          break;
      }
    },
    [currentRoute, worldFallback, onOpenWorkspaceFallback, dynamicContext, handleCameraPreset],
  );

  const interiorAtrium = useMemo(() => {
    if (!hudState || !isVisible) return null;
    return resolveInteriorAtriumSnapshot({
      roomDistrictId: hudState.identity.districtId,
      inBuilding: Boolean(cameraState?.inBuilding || orientation?.insideBuilding),
      worldFallback,
      choreography,
    });
  }, [hudState, isVisible, cameraState?.inBuilding, orientation?.insideBuilding, worldFallback, choreography]);

  const handleSelectInteriorAnchor = useCallback(
    (anchor: InteriorAnchorSpec) => {
      const targetDistrictId = interiorAtrium?.districtId ?? hudState?.identity.districtId;
      if (!targetDistrictId) return;
      window.dispatchEvent(
        new CustomEvent(NOCTURNE_INTERIOR_ANCHOR_EVENT, {
          detail: { districtId: targetDistrictId, anchorId: anchor.id },
        }),
      );
    },
    [interiorAtrium?.districtId, hudState?.identity.districtId],
  );

  const handleOpenAnchorRoute = useCallback(
    (route: string) => {
      if (!route.startsWith('/') || route.startsWith('//') || route.includes(':')) return;
      window.dispatchEvent(
        new CustomEvent<{ route: string; intent: 'in-app' }>('nocturne:navigate', {
          detail: { route, intent: 'in-app' },
        }),
      );
    },
    [],
  );

  if (!isVisible || !hudState || !contextualActions) return null;

  const realtimeLabel = formatRealtimeStatusLabel(
    realtimeStatus,
    onlineCount,
    worldFallback,
  );
  const portalLabel = formatPortalStatusLabel(portalState, showRoomStage);
  const exitWalkVisible = isHomeHub && homeRoam && !inTransit;
  const spatialViewMode = atlasState?.state === 'FIRST_PERSON_INTERIOR' ? 'district' : viewMode;
  const showExplorationChrome = shouldShowWorldExplorationChrome({
    cameraMode: renderSettings.cameraMode,
    viewMode: spatialViewMode,
    workspaceVisible: showRoomStage,
    isProjectSanctuary,
    homeHeroVisible: isHomeHub && !homeRoam && !inTransit,
    overlayOpen: false,
    inTransit,
  });
  const joystickVisible = showExplorationChrome && capabilities.coarsePointer && !worldFallback;

  return (
    <UniversalRoomHudView
      hudState={hudState}
      contextualActions={contextualActions}
      interiorAtrium={interiorAtrium}
      realtimeLabel={realtimeLabel}
      portalLabel={portalLabel}
      workspaceReopenVisible={workspaceReopenVisible}
      exitWalkVisible={exitWalkVisible}
      joystickVisible={joystickVisible}
      viewportWidth={viewport.width}
      viewportHeight={viewport.height}
      coarsePointer={capabilities.coarsePointer}
      reducedMotion={capabilities.reducedMotion}
      playerForm={playerForm}
      playerTransforming={playerTransforming}
      onCameraPreset={handleCameraPreset}
      onTravelRoom={handleTravelRoom}
      onSwitchFloor={handleSwitchFloor}
      onReturnBuilding={handleReturnBuilding}
      onReturnAtlas={handleReturnAtlas}
      onExecuteContextualAction={handleExecuteContextualAction}
      onSelectInteriorAnchor={handleSelectInteriorAnchor}
      onOpenAnchorRoute={handleOpenAnchorRoute}
    />
  );
}

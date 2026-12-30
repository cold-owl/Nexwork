import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { escapeArbiter } from '../../lib/inputArbitration';
import {
  Activity,
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  BookOpen,
  Briefcase,
  Calendar,
  Camera,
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
} from 'lucide-react';
import { useAuth } from '../../app/AuthContext';
import { useRealtime } from '../../app/RealtimeContext';
import { useSpatial } from '../../app/SpatialContext';
import { useAdaptiveViewport } from '../../hooks/useAdaptiveViewport';
import { createLatestValueThrottle } from '../../lib/latestValueThrottle';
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
  formatArchitecturalKindLabel,
  isSameChoreographyForHud,
  isValidAnchorFocusRoute,
  resolveInteriorAtriumSnapshot,
  type ChoreographySnapshot,
  type InteriorAtriumSnapshot,
} from '../../lib/interiorAtriumAnchors';
import type { InteriorAnchorSpec } from '../../lib/nocturneChoreography';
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

const PRESENTATION_LABELS: Record<RoomHudPresentationMode, string> = {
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

export interface RoomFeaturedActivity {
  label: string;
  testId: string;
  onClick: () => void;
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
  featuredActivity?: RoomFeaturedActivity | null;
  cameraMode?: 'orbit' | 'first-person' | 'third-person';
  defaultMenuOpen?: boolean;
  onToggleCameraMode?: () => void;
  onCameraPreset: (preset: CameraPresetCommandAction) => void;
  onTravelRoom: (roomId: string) => void;
  onSwitchFloor: (floorIndex: number) => void;
  onReturnBuilding: () => void;
  onReturnAtlas: () => void;
  onExecuteContextualAction: (action: ResolvedContextualHudAction) => void;
  onSelectInteriorAnchor?: (anchor: InteriorAnchorSpec) => void;
  onOpenAnchorRoute?: (route: string) => void;
}

const HudIdentityHeader = memo(function HudIdentityHeader({
  hudState,
  entityLabel,
  realtimeLabel,
  displaySummary,
  isMobile,
  isFallback,
  isConcourse,
  menuOpen,
  detailsOpen,
  motionClass,
  focusClass,
  menuToggleRef,
  detailsToggleRef,
  onToggleMenu,
  onToggleDetails,
}: {
  hudState: RoomHudState;
  entityLabel: string | null;
  realtimeLabel: string;
  displaySummary: string;
  isMobile: boolean;
  isFallback: boolean;
  isConcourse: boolean;
  menuOpen: boolean;
  detailsOpen: boolean;
  motionClass: string;
  focusClass: string;
  menuToggleRef: React.RefObject<HTMLButtonElement | null>;
  detailsToggleRef: React.RefObject<HTMLButtonElement | null>;
  onToggleMenu: () => void;
  onToggleDetails: () => void;
}) {
  const elevator = hudState.activeElevator;
  const interactable = hudState.nearbyInteractable;

  return (
    <div className="px-3 pt-2 pb-1.5 flex items-center justify-between gap-4">
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5 min-w-0 font-mono text-[9.5px] uppercase tracking-[0.08em] text-[#9ea8b6]">
          <span className="truncate">
            {hudState.identity.districtCode} · {hudState.identity.districtName}
          </span>
          <span aria-hidden="true" className="text-[#626b7a]">·</span>
          <span data-testid="hud-presentation-badge" className="shrink-0 text-[#c8d0dc]">
            {PRESENTATION_LABELS[hudState.presentationMode]}
          </span>
          {!isMobile && entityLabel ? (
            <>
              <span aria-hidden="true" className="text-[#626b7a]">·</span>
              <span
                data-testid="hud-entity-context"
                className="truncate max-w-[140px] text-[#e6ecf4]"
              >
                {entityLabel}
              </span>
            </>
          ) : null}
        </div>
        <div className="mt-0.5 flex items-baseline gap-2 min-w-0">
          <h2
            className="font-display text-[13px] font-semibold tracking-[0.005em] text-[#f2f5f9] truncate"
            data-testid="hud-room-name"
          >
            {hudState.identity.roomName}
          </h2>
          <span
            className="font-mono text-[10px] text-[#a7b0be] shrink-0"
            data-testid="hud-floor-label"
          >
            {hudState.navigation.floorLabel}
          </span>
          {!isMobile && elevator ? (
            <span
              data-testid="hud-elevator-status"
              className="font-mono text-[9.5px] text-[#dce4f0] shrink-0"
            >
              · Lift L{elevator.currentFloor + 1}
              {elevator.moving ? `→L${elevator.targetFloor + 1}` : ''}
            </span>
          ) : !isMobile && interactable ? (
            <span
              data-testid="hud-interactable-status"
              className="font-mono text-[9.5px] text-[#dce4f0] truncate inline-flex items-center gap-1"
            >
              · <DoorOpen className="w-2.5 h-2.5 shrink-0" aria-hidden="true" />
              <span className="truncate max-w-[120px]">{interactable.label}</span>
            </span>
          ) : null}
        </div>
      </div>

      <div className="flex items-center gap-1.5 shrink-0">
        {!isMobile && !interactable && !elevator ? (
          <span
            data-testid="hud-realtime-status"
            className="hidden sm:inline font-mono text-[9.5px] text-[#9aa4b3] pr-1 whitespace-nowrap"
            title={isFallback ? '2D fallback view active' : `Display: ${displaySummary}`}
          >
            {isFallback ? '2D Fallback' : realtimeLabel !== 'Local' ? realtimeLabel : isConcourse ? 'Open' : displaySummary}
          </span>
        ) : null}

        <button
          ref={menuToggleRef}
          type="button"
          onClick={onToggleMenu}
          aria-expanded={menuOpen}
          aria-haspopup="menu"
          data-testid="hud-context-menu-toggle"
          aria-label={menuOpen ? 'Close room controls' : 'Open room controls and camera views'}
          className={`min-h-[36px] sm:min-h-[30px] px-2.5 inline-flex items-center gap-1 border font-mono text-[10px] font-semibold uppercase tracking-[0.07em] whitespace-nowrap cursor-pointer ${motionClass} ${focusClass} ${
            menuOpen
              ? 'border-white/30 bg-white/14 text-white'
              : 'border-white/14 bg-white/6 hover:bg-white/12 text-[#dde3ec]'
          }`}
        >
          <SlidersHorizontal className="w-3 h-3 shrink-0" aria-hidden="true" />
          <span>Controls</span>
          {menuOpen ? (
            <ChevronDown className="w-3 h-3 shrink-0" aria-hidden="true" />
          ) : (
            <ChevronUp className="w-3 h-3 shrink-0" aria-hidden="true" />
          )}
        </button>

        <button
          ref={detailsToggleRef}
          type="button"
          onClick={onToggleDetails}
          aria-expanded={detailsOpen}
          aria-label={detailsOpen ? 'Hide room details' : 'Show room details'}
          data-testid="hud-details-toggle"
          className={`min-h-[36px] min-w-[36px] sm:min-h-[30px] sm:min-w-[30px] inline-flex items-center justify-center border border-transparent hover:border-white/14 text-[#b3bcc9] hover:text-white cursor-pointer ${motionClass} ${focusClass}`}
        >
          {detailsOpen ? (
            <ChevronDown className="w-3.5 h-3.5" aria-hidden="true" />
          ) : (
            <ChevronUp className="w-3.5 h-3.5" aria-hidden="true" />
          )}
        </button>
      </div>
    </div>
  );
});

const HudConfirmStrip = memo(function HudConfirmStrip({
  action,
  motionClass,
  focusClass,
  onProceed,
  onCancel,
}: {
  action: ResolvedContextualHudAction;
  motionClass: string;
  focusClass: string;
  onProceed: () => void;
  onCancel: () => void;
}) {
  return (
    <div
      role="alertdialog"
      aria-label={`Confirm ${action.label}`}
      data-testid="hud-action-confirm"
      className="px-3 py-2 border-t border-white/10 bg-[#1a1610]/95 flex flex-wrap items-center justify-between gap-2 font-mono text-[10px]"
    >
      <span className="text-[#e8cfa1]">
        Confirm: <strong className="font-semibold text-[#f5ebd6]">{action.label}</strong>
        {' — '}
        <span className="text-[#cbb58b]">{action.description}</span>
      </span>
      <div className="flex items-center gap-1.5 shrink-0">
        <button
          type="button"
          data-testid="hud-action-confirm-proceed"
          onClick={onProceed}
          className={`min-h-[32px] px-2.5 border border-[#8a7046] bg-[#362b1a] hover:bg-[#463822] text-[#f5ebd6] uppercase tracking-[0.07em] text-[9.5px] cursor-pointer ${motionClass} ${focusClass}`}
        >
          Proceed
        </button>
        <button
          type="button"
          data-testid="hud-action-confirm-cancel"
          onClick={onCancel}
          className={`min-h-[32px] px-2.5 border border-white/15 bg-white/6 hover:bg-white/12 text-[#c8d0dc] uppercase tracking-[0.07em] text-[9.5px] cursor-pointer ${motionClass} ${focusClass}`}
        >
          Cancel
        </button>
      </div>
    </div>
  );
});

const HudDetailsPanel = memo(function HudDetailsPanel({
  hudState,
  portalLabel,
  realtimeLabel,
  displaySummary,
  isFallback,
  secondaryIndicators,
}: {
  hudState: RoomHudState;
  portalLabel: string;
  realtimeLabel: string;
  displaySummary: string;
  isFallback: boolean;
  secondaryIndicators: RoomHudState['indicators'];
}) {
  return (
    <div
      data-testid="hud-details-panel"
      className="px-3 py-2 border-t border-white/10 bg-[#090c11]/92 flex flex-wrap items-center gap-x-4 gap-y-1 font-mono text-[9.5px] text-[#a6b0bf]"
    >
      <span className="text-[#d6dce6]">{hudState.identity.roomPurpose}</span>
      <span>
        Route: <span className="text-[#d2d8e2]">{hudState.config.route}</span>
      </span>
      <span>
        Camera:{' '}
        <span className="text-[#d2d8e2] uppercase">
          {hudState.camera.cameraMode}
          {hudState.camera.transitioning ? ' · Moving' : ''}
        </span>
      </span>
      <span>
        Display: <span className="text-[#d2d8e2]">{displaySummary}</span>
      </span>
      <span>
        Sync: <span className="text-[#d2d8e2]">{realtimeLabel}</span>
      </span>
      {portalLabel !== 'Idle' ? (
        <span>
          Portal: <span className="text-[#d2d8e2]">{portalLabel}</span>
        </span>
      ) : null}
      {!isFallback ? (
        <span>
          Keys:{' '}
          <span className="text-[#d2d8e2]">WASD move · Shift run · Ctrl sprint/boost · Space jump · Q dash · V transform · E interact</span>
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
                  : 'text-[#d2d8e2]'
            }
          >
            {indicator.value}
          </span>
        </span>
      ))}
    </div>
  );
});

/**
 * Pure presentational contextual HUD for all 79 registered rooms.
 *
 * Simplified interaction model:
 *   - Row 1: unboxed typographic room identity, live quiet status, single `Controls` trigger, `Info` toggle.
 *   - Row 2: 2–3 highest-priority contextual actions ONLY (NO horizontal scrolling toolbar).
 *   - Progressive disclosure `Controls` drawer: camera views, room/floor navigation, Atlas,
 *     form transform, atrium bays, and secondary room tools organized in clean sections.
 *
 * Ownership guarantee: NEVER renders a competing proximity [E] prompt, elevator panel, or toast.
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
  featuredActivity = null,
  cameraMode = 'third-person',
  defaultMenuOpen = false,
  onToggleCameraMode,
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
  const isFallback = hudState.responsiveMode === 'webgl-fallback-bar';
  const isStaticMotion = hudState.responsiveMode === 'reduced-motion-static' || reducedMotion;
  const isConcourse = hudState.presentationMode === 'concourse-hud';

  const [menuOpen, setMenuOpen] = useState(defaultMenuOpen);
  const [floorExpanded, setFloorExpanded] = useState(false);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [pendingConfirmAction, setPendingConfirmAction] =
    useState<ResolvedContextualHudAction | null>(null);

  const asideRef = useRef<HTMLElement | null>(null);
  const menuToggleRef = useRef<HTMLButtonElement | null>(null);
  const detailsToggleRef = useRef<HTMLButtonElement | null>(null);

  // Close transient menus/confirmations whenever active room changes.
  useEffect(() => {
    setMenuOpen(false);
    setFloorExpanded(false);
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

  // Publish live measured HUD height so SpatialWorldOverlay lifts prompts/elevators smoothly.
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
  }, [layout.hud.bottomPx, layout.hud.estimatedHeightPx, detailsOpen, pendingConfirmAction]);

  // Scoped Escape via authoritative arbiter: close open HUD confirmation/drawer/details before leaving the room.
  useEffect(() => {
    if (!pendingConfirmAction && !menuOpen && !detailsOpen) return;
    return escapeArbiter.register({
      id: 'universal-room-hud',
      priority: 'hud-control',
      handle: () => {
        if (pendingConfirmAction) {
          setPendingConfirmAction(null);
          return true;
        }
        if (menuOpen) {
          setMenuOpen(false);
          setFloorExpanded(false);
          menuToggleRef.current?.focus();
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
  }, [pendingConfirmAction, menuOpen, detailsOpen]);

  const motionClass = isStaticMotion ? 'transition-none' : 'transition-colors duration-150';
  const focusClass =
    'focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-white/80';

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

  // Keep Row 2 strictly single-line: cap at 2 on mobile (1 when a featured room launcher is present) and 3 on desktop.
  // Overflow primary actions move cleanly into the Controls drawer alongside secondary tools.
  const primaryCap = isMobile ? (featuredActivity ? 1 : 2) : 3;
  const inlinePrimaryActions = contextualActions.primaryActions.slice(0, primaryCap);
  const overflowPrimaryActions = contextualActions.primaryActions.slice(primaryCap);
  const menuActions = [...overflowPrimaryActions, ...contextualActions.secondaryActions];

  const triggerAction = useCallback(
    (action: ResolvedContextualHudAction) => {
      if (!action.available || !action.dispatch) return;
      if (action.requiresConfirmation) {
        setMenuOpen(false);
        setFloorExpanded(false);
        setPendingConfirmAction(action);
        return;
      }
      setMenuOpen(false);
      setFloorExpanded(false);
      setPendingConfirmAction(null);
      onExecuteContextualAction(action);
    },
    [onExecuteContextualAction],
  );

  const handleToggleMenu = useCallback(() => {
    setMenuOpen((prev) => !prev);
    setFloorExpanded(false);
  }, []);

  const handleToggleDetails = useCallback(() => {
    setDetailsOpen((prev) => !prev);
    setMenuOpen(false);
    setFloorExpanded(false);
  }, []);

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
      className={`pointer-events-auto fixed bg-[#0d1016]/88 text-[#e6ecf4] border border-white/12 backdrop-blur-md shadow-[0_12px_36px_rgba(0,0,0,0.38)] select-none ${motionClass}`}
      style={{
        zIndex: SPATIAL_OVERLAY_Z.hudRail,
        left: `${layout.hud.leftPx}px`,
        right: layout.hud.rightPx !== null ? `${layout.hud.rightPx}px` : undefined,
        bottom: `${layout.hud.bottomPx}px`,
        maxWidth: `${layout.hud.maxWidthPx}px`,
      }}
    >
      {/* Thin 2px top structural accent datum tied to district identity */}
      <div
        aria-hidden="true"
        className="h-[2px] w-full"
        style={{ backgroundColor: hudState.identity.accentHex }}
      />

      {/* Single Progressive-Disclosure Controls Drawer (anchored left to clear centered proximity prompt) */}
      {menuOpen ? (
        <div
          role="menu"
          aria-label="Room controls and camera views"
          data-testid="hud-context-menu"
          className="absolute left-0 bottom-full mb-2 w-[min(340px,calc(100vw-24px))] max-h-[min(68vh,460px)] overflow-y-auto bg-[#0d1016] border border-white/18 shadow-[0_16px_42px_rgba(0,0,0,0.58)] divide-y divide-white/10"
          style={{ zIndex: SPATIAL_OVERLAY_Z.buildingDirectory + 1 }}
        >
          {/* Section 1: Camera Views */}
          <div className="p-3">
            <p className="font-mono text-[9.5px] uppercase tracking-[0.09em] text-[#9aa4b3] mb-2 inline-flex items-center gap-1.5">
              <Camera className="w-3 h-3" aria-hidden="true" />
              Camera views
            </p>
            <div
              role="toolbar"
              aria-label="Room camera views"
              data-testid="spatial-camera-preset-bar"
              className="grid grid-cols-3 sm:grid-cols-4 gap-1"
            >
              {visiblePresets.map((preset) => {
                const active = hudState.camera.activePreset === preset.id;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => {
                      onCameraPreset(preset.id);
                      setMenuOpen(false);
                    }}
                    aria-pressed={active}
                    data-testid={`camera-preset-${preset.id}`}
                    title={
                      preset.id === 'inspection' && hudState.camera.inspectionLabel
                        ? hudState.camera.inspectionLabel
                        : undefined
                    }
                    className={`min-h-[38px] sm:min-h-[32px] px-2 font-mono text-[10px] uppercase tracking-[0.06em] border cursor-pointer whitespace-nowrap ${motionClass} ${focusClass} ${
                      active
                        ? 'border-white/35 bg-white/18 text-white font-semibold'
                        : 'border-white/10 bg-white/4 text-[#b8c2d0] hover:text-white hover:bg-white/10'
                    }`}
                  >
                    {preset.label}
                  </button>
                );
              })}
              {hudState.camera.canReturn ? (
                <button
                  type="button"
                  onClick={() => {
                    onCameraPreset('return');
                    setMenuOpen(false);
                  }}
                  data-testid="camera-preset-return"
                  className={`min-h-[38px] sm:min-h-[32px] px-2 inline-flex items-center justify-center gap-1 border border-white/10 bg-white/4 text-[#d8e0eb] hover:bg-white/10 font-mono text-[10px] uppercase tracking-[0.06em] cursor-pointer ${motionClass} ${focusClass}`}
                >
                  <ArrowLeft className="w-3 h-3" aria-hidden="true" />
                  <span>Return</span>
                </button>
              ) : null}
              <button
                type="button"
                onClick={() => {
                  if (isConcourse && !hudState.camera.inBuilding) onReturnBuilding();
                  else onCameraPreset('exit-building');
                  setMenuOpen(false);
                }}
                data-testid="camera-preset-exit-building"
                className={`min-h-[38px] sm:min-h-[32px] px-2 inline-flex items-center justify-center gap-1 border border-white/10 bg-white/4 text-[#b8c2d0] hover:text-white hover:bg-white/10 font-mono text-[10px] uppercase tracking-[0.06em] cursor-pointer ${motionClass} ${focusClass}`}
              >
                <LogOut className="w-3 h-3" aria-hidden="true" />
                <span>Exit</span>
              </button>
            </div>
          </div>

          {/* Section 2: Building & Room Navigation */}
          <div className="p-3">
            <p className="font-mono text-[9.5px] uppercase tracking-[0.09em] text-[#9aa4b3] mb-2">
              Move around
            </p>
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                disabled={!hudState.navigation.previousRoomId}
                onClick={() => {
                  if (hudState.navigation.previousRoomId) {
                    onTravelRoom(hudState.navigation.previousRoomId);
                    setMenuOpen(false);
                  }
                }}
                aria-label="Previous sibling room"
                data-testid="hud-prev-room"
                className={`min-h-[38px] sm:min-h-[32px] px-2.5 inline-flex items-center gap-1 border border-white/12 bg-white/4 hover:bg-white/10 text-[#dce3ed] disabled:opacity-35 font-mono text-[10px] uppercase cursor-pointer ${motionClass} ${focusClass}`}
              >
                <ChevronLeft className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Prev</span>
              </button>
              <button
                type="button"
                disabled={!hudState.navigation.nextRoomId}
                onClick={() => {
                  if (hudState.navigation.nextRoomId) {
                    onTravelRoom(hudState.navigation.nextRoomId);
                    setMenuOpen(false);
                  }
                }}
                aria-label="Next sibling room"
                data-testid="hud-next-room"
                className={`min-h-[38px] sm:min-h-[32px] px-2.5 inline-flex items-center gap-1 border border-white/12 bg-white/4 hover:bg-white/10 text-[#dce3ed] disabled:opacity-35 font-mono text-[10px] uppercase cursor-pointer ${motionClass} ${focusClass}`}
              >
                <span>Next</span>
                <ChevronRight className="w-3.5 h-3.5" aria-hidden="true" />
              </button>

              {hudState.navigation.totalFloors > 1 ? (
                <button
                  type="button"
                  onClick={() => setFloorExpanded((v) => !v)}
                  aria-expanded={floorExpanded}
                  data-testid="hud-floor-switcher"
                  className={`min-h-[38px] sm:min-h-[32px] px-2.5 inline-flex items-center gap-1 border border-white/12 bg-white/4 hover:bg-white/10 text-[#dce3ed] font-mono text-[10px] uppercase cursor-pointer ${motionClass} ${focusClass}`}
                >
                  <Layers className="w-3 h-3 text-[#9aa4b3]" aria-hidden="true" />
                  <span>L{hudState.navigation.floorIndex + 1}</span>
                  <ChevronDown
                    className={`w-3 h-3 transition-transform ${floorExpanded ? 'rotate-180' : ''}`}
                    aria-hidden="true"
                  />
                </button>
              ) : null}

              <button
                type="button"
                onClick={() => {
                  onReturnAtlas();
                  setMenuOpen(false);
                }}
                aria-label="Return to City Atlas"
                data-testid="hud-return-atlas"
                className={`min-h-[38px] sm:min-h-[32px] px-2.5 inline-flex items-center gap-1 border border-white/12 bg-white/4 hover:bg-white/10 text-[#c4cdd9] hover:text-white font-mono text-[10px] uppercase cursor-pointer ${motionClass} ${focusClass}`}
              >
                <MapIcon className="w-3 h-3" aria-hidden="true" />
                <span>Atlas</span>
              </button>
            </div>

            {floorExpanded && hudState.navigation.totalFloors > 1 ? (
              <div
                role="menu"
                aria-label="Building floors"
                data-testid="hud-floor-menu"
                className="mt-2 border border-white/12 bg-black/35 divide-y divide-white/8"
              >
                {hudState.navigation.availableFloors.map((floor) => (
                  <button
                    key={floor.index}
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setFloorExpanded(false);
                      setMenuOpen(false);
                      onSwitchFloor(floor.index);
                    }}
                    className={`w-full min-h-[38px] sm:min-h-[32px] px-2.5 flex items-center justify-between gap-2 text-left font-mono text-[10px] cursor-pointer ${motionClass} ${focusClass} ${
                      floor.isCurrent
                        ? 'bg-white/14 text-white font-semibold'
                        : 'text-[#b8c2d0] hover:bg-white/8 hover:text-white'
                    }`}
                  >
                    <span>{floor.label}</span>
                    <span className="text-[#8e98a8]">{floor.roomCount} rm</span>
                  </button>
                ))}
              </div>
            ) : null}
          </div>

          {/* Section 3: Movement Form & Camera Mode */}
          {!isFallback ? (
            <div className="p-3 flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                role="menuitem"
                disabled={playerTransforming}
                onClick={() => {
                  window.dispatchEvent(new CustomEvent(NOCTURNE_TRANSFORM_EVENT));
                  setMenuOpen(false);
                }}
                aria-busy={playerTransforming}
                data-testid="hud-transform-player"
                className={`min-h-[38px] sm:min-h-[32px] px-2.5 inline-flex items-center gap-1.5 border border-[#3d7c88]/70 bg-[#12262e] hover:bg-[#19343e] text-[#c3eef3] font-mono text-[10px] uppercase tracking-[0.06em] cursor-pointer disabled:opacity-55 ${motionClass} ${focusClass}`}
              >
                <CarFront className="w-3.5 h-3.5" aria-hidden="true" />
                <span>
                  {playerTransforming
                    ? 'Shifting…'
                    : playerForm === 'vehicle'
                      ? 'Character mode'
                      : 'Hover vehicle'}
                </span>
              </button>

              {onToggleCameraMode ? (
                <button
                  type="button"
                  role="menuitem"
                  onClick={() => {
                    onToggleCameraMode();
                    setMenuOpen(false);
                  }}
                  data-testid="hud-camera-mode-toggle"
                  className={`min-h-[38px] sm:min-h-[32px] px-2.5 inline-flex items-center gap-1.5 border border-white/12 bg-white/4 hover:bg-white/10 text-[#dce3ed] font-mono text-[10px] uppercase tracking-[0.06em] cursor-pointer ${motionClass} ${focusClass}`}
                >
                  <span>{cameraMode === 'third-person' ? 'First-person' : 'Third-person'}</span>
                </button>
              ) : null}
            </div>
          ) : null}

          {/* Section 4: Interior Atrium Bays */}
          {interiorAtrium && onSelectInteriorAnchor ? (
            <div className="p-3" data-testid="hud-atrium-bays-menu">
              <p className="font-mono text-[9.5px] uppercase tracking-[0.09em] text-[#9aa4b3] mb-1.5">
                Atrium bays · {interiorAtrium.anchors.length}
              </p>
              <div className="divide-y divide-white/8">
                {interiorAtrium.anchors.map((anchor) => {
                  const isActive = interiorAtrium.activeAnchorId === anchor.id;
                  const focusRoute = isValidAnchorFocusRoute(anchor.focusRoute)
                    ? anchor.focusRoute
                    : null;
                  return (
                    <div
                      key={anchor.id}
                      className={`flex items-stretch ${isActive ? 'bg-white/10' : ''}`}
                    >
                      <button
                        type="button"
                        role="menuitem"
                        aria-current={isActive ? 'location' : undefined}
                        data-testid={`hud-atrium-anchor-${anchor.id}`}
                        onClick={() => {
                          setMenuOpen(false);
                          onSelectInteriorAnchor(anchor);
                        }}
                        className={`min-w-0 flex-1 py-2 pr-2 text-left cursor-pointer ${motionClass} ${focusClass} ${
                          isActive ? 'text-white' : 'text-[#d2d9e4] hover:text-white'
                        }`}
                      >
                        <span className="flex items-center justify-between gap-2">
                          <span className="text-[11px] font-semibold truncate">{anchor.label}</span>
                          <span className="font-mono text-[9px] uppercase text-[#8f99a8] shrink-0">
                            {formatArchitecturalKindLabel(anchor.kind)}
                          </span>
                        </span>
                      </button>
                      {focusRoute && onOpenAnchorRoute ? (
                        <button
                          type="button"
                          onClick={() => {
                            setMenuOpen(false);
                            onOpenAnchorRoute(focusRoute);
                          }}
                          aria-label={`Open ${anchor.label} workspace`}
                          data-testid={`hud-atrium-anchor-open-${anchor.id}`}
                          className={`px-2 text-[#9aa4b3] hover:text-white flex items-center justify-center cursor-pointer shrink-0 ${motionClass} ${focusClass}`}
                        >
                          <ArrowUpRight className="w-3.5 h-3.5" aria-hidden="true" />
                        </button>
                      ) : null}
                    </div>
                  );
                })}
              </div>
            </div>
          ) : null}

          {/* Section 5: Secondary Room Actions */}
          {menuActions.length > 0 ? (
            <div className="p-3">
              <p className="font-mono text-[9.5px] uppercase tracking-[0.09em] text-[#9aa4b3] mb-1.5">
                Room actions
              </p>
              <div className="divide-y divide-white/8">
                {menuActions.map((action) => (
                  <button
                    key={action.id}
                    type="button"
                    role="menuitem"
                    disabled={!action.available}
                    onClick={() => triggerAction(action)}
                    data-testid={`hud-menu-action-${action.id}`}
                    className={`w-full py-2 text-left flex items-start gap-2 ${motionClass} ${focusClass} ${
                      action.available
                        ? 'text-[#dce3ed] hover:text-white cursor-pointer'
                        : 'text-[#6c7584] cursor-not-allowed'
                    }`}
                  >
                    <span className="mt-0.5">{renderActionIcon(action.icon)}</span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-[11px] font-semibold leading-tight">
                        {action.label}
                        {action.requiresConfirmation ? ' · Confirm' : ''}
                      </span>
                      <span className="block text-[10px] text-[#939dad] leading-snug mt-0.5">
                        {action.available ? action.description : action.disabledReason ?? 'Unavailable'}
                      </span>
                    </span>
                  </button>
                ))}
              </div>
            </div>
          ) : null}
        </div>
      ) : null}

      {/* Row 1: Calm Typographic Identity + Controls Trigger */}
      <HudIdentityHeader
        hudState={hudState}
        entityLabel={contextualActions.entityLabel}
        realtimeLabel={realtimeLabel}
        displaySummary={displaySummary}
        isMobile={isMobile}
        isFallback={isFallback}
        isConcourse={isConcourse}
        menuOpen={menuOpen}
        detailsOpen={detailsOpen}
        motionClass={motionClass}
        focusClass={focusClass}
        menuToggleRef={menuToggleRef}
        detailsToggleRef={detailsToggleRef}
        onToggleMenu={handleToggleMenu}
        onToggleDetails={handleToggleDetails}
      />

      {/* Inline Confirmation Strip */}
      {pendingConfirmAction ? (
        <HudConfirmStrip
          action={pendingConfirmAction}
          motionClass={motionClass}
          focusClass={focusClass}
          onProceed={() => {
            const action = pendingConfirmAction;
            setPendingConfirmAction(null);
            onExecuteContextualAction(action);
          }}
          onCancel={() => setPendingConfirmAction(null)}
        />
      ) : null}

      {/* Expandable Secondary Details */}
      {detailsOpen ? (
        <HudDetailsPanel
          hudState={hudState}
          portalLabel={portalLabel}
          realtimeLabel={realtimeLabel}
          displaySummary={displaySummary}
          isFallback={isFallback}
          secondaryIndicators={secondaryIndicators}
        />
      ) : null}

      {/* Row 2: Focused Contextual Primary Actions (single crisp row, NO horizontal scrolling toolbar) */}
      {(inlinePrimaryActions.length > 0 || featuredActivity) ? (
        <div
          role="group"
          aria-label={`${hudState.identity.archetypeLabel} actions`}
          data-testid="hud-primary-actions"
          className="px-3 pb-2 flex items-center gap-1.5"
        >
          {featuredActivity ? (
            <button
              type="button"
              data-testid={featuredActivity.testId}
              onClick={featuredActivity.onClick}
              title={featuredActivity.label}
              className={`min-h-[38px] sm:min-h-[30px] px-2.5 min-w-0 truncate inline-flex items-center gap-1 border border-amber-400/55 bg-amber-500/15 hover:bg-amber-500/24 text-[#f8e4b8] font-mono text-[10px] font-semibold uppercase tracking-[0.06em] whitespace-nowrap cursor-pointer ${motionClass} ${focusClass}`}
            >
              <span className="truncate">{featuredActivity.label}</span>
            </button>
          ) : null}
          {inlinePrimaryActions.map((action) => (
            <button
              key={action.id}
              type="button"
              disabled={!action.available}
              onClick={() => triggerAction(action)}
              title={action.available ? action.description : action.disabledReason ?? action.description}
              data-testid={`hud-action-${action.id}`}
              className={`min-h-[38px] sm:min-h-[30px] px-2.5 shrink-0 inline-flex items-center gap-1 border font-mono text-[10px] uppercase tracking-[0.06em] whitespace-nowrap ${motionClass} ${focusClass} ${
                action.available
                  ? action.requiresConfirmation
                    ? 'border-[#7a6441] bg-[#1f1a12] hover:bg-[#2b2317] text-[#eed7aa] cursor-pointer'
                    : 'border-white/14 bg-white/6 hover:bg-white/14 text-[#e4eaf3] cursor-pointer'
                  : 'border-white/8 bg-white/2 text-[#6e7787] cursor-not-allowed'
              }`}
            >
              {renderActionIcon(action.icon)}
              <span>{action.shortLabel}</span>
            </button>
          ))}
        </div>
      ) : null}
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
  featuredActivity?: RoomFeaturedActivity | null;
  onOpenWorkspaceFallback?: () => void;
}

/**
 * Connected Universal Room HUD mounted once inside the persistent single-world shell (`AppLayout`).
 * Throttles high-frequency movement telemetry and isolates display updates to the active room's displayId.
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
  featuredActivity = null,
  onOpenWorkspaceFallback,
}: UniversalRoomHudProps) {
  const { user } = useAuth();
  const { status: realtimeStatus, onlineCount, currentRoomScope } = useRealtime();
  const { renderSettings, updateRenderSettings, capabilities } = useSpatial();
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
  const activeDisplayIdRef = useRef<string | null>(null);
  const lastDisplayVisualRef = useRef<string>('none');

  useEffect(() => {
    const orientationThrottle = createLatestValueThrottle<NocturneOrientationSnapshot>(
      120,
      (detail) => {
        setOrientation((prev) => (isSameOrientationForHud(prev, detail) ? prev : detail));
      },
    );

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
      orientationThrottle.enqueue(detail);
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

    const checkDisplayVisualChange = () => {
      const displayId = activeDisplayIdRef.current;
      if (!displayId) return;
      const nextState = worldDisplayController.getVisualState(displayId);
      if (nextState !== lastDisplayVisualRef.current) {
        lastDisplayVisualRef.current = nextState;
        setDisplayVisualVersion((v) => v + 1);
      }
    };

    const unsubDisplayState = worldDisplayController.onStateChange(checkDisplayVisualChange);
    const unsubDisplayVisual = worldDisplayController.onVisualStateChange(checkDisplayVisualChange);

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
      orientationThrottle.dispose();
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
    if (!activeRoomId || !isVisible) {
      activeDisplayIdRef.current = null;
      lastDisplayVisualRef.current = 'none';
      return null;
    }
    const probe = buildRoomHudStateSnapshot({ roomId: activeRoomId });
    const displayId = probe?.display.displayId ?? null;
    const displayInteractionState: WorldDisplayInteractionState | 'none' =
      displayId ? worldDisplayController.getVisualState(displayId) : 'none';
    activeDisplayIdRef.current = displayId;
    lastDisplayVisualRef.current = displayInteractionState;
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

  const handleToggleCameraMode = useCallback(() => {
    updateRenderSettings({
      cameraMode: renderSettings.cameraMode === 'third-person' ? 'first-person' : 'third-person',
    });
  }, [renderSettings.cameraMode, updateRenderSettings]);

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

  const handleOpenAnchorRoute = useCallback((route: string) => {
    if (!route.startsWith('/') || route.startsWith('//') || route.includes(':')) return;
    window.dispatchEvent(
      new CustomEvent<{ route: string; intent: 'in-app' }>('nocturne:navigate', {
        detail: { route, intent: 'in-app' },
      }),
    );
  }, []);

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
      featuredActivity={featuredActivity}
      cameraMode={renderSettings.cameraMode}
      onToggleCameraMode={handleToggleCameraMode}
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

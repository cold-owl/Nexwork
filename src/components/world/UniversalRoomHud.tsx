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
  Eye,
  FileText,
  Folder,
  Footprints,
  Keyboard,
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
  X,
} from 'lucide-react';
import { useAuthUser } from '../../app/AuthContext';
import { useRealtimeHud } from '../../app/RealtimeContext';
import { useSpatialCapabilities, useSpatialPresentation } from '../../app/SpatialContext';
import { useAdaptiveViewport } from '../../hooks/useAdaptiveViewport';
import { createLatestValueThrottle } from '../../lib/latestValueThrottle';
import {
  NOCTURNE_ATLAS_COMMAND_EVENT,
  NOCTURNE_ATLAS_STATE_EVENT,
  NOCTURNE_CAMERA_PRESET_EVENT,
  NOCTURNE_CAMERA_STATE_EVENT,
  NOCTURNE_CHOREOGRAPHY_STATE_EVENT,
  NOCTURNE_FORM_STATE_EVENT,
  NOCTURNE_HOME_ROAM_EVENT,
  NOCTURNE_INTERACTION_STATE_EVENT,
  NOCTURNE_INTERIOR_ANCHOR_EVENT,
  NOCTURNE_OPEN_COLLAB_EVENT,
  NOCTURNE_OPEN_TERMINAL_EVENT,
  NOCTURNE_ORIENTATION_EVENT,
  NOCTURNE_ROOM_TRAVEL_EVENT,
  NOCTURNE_TRANSFORM_EVENT,
  NOCTURNE_TRANSIT_JOURNEY_EVENT,
  type AtlasCommandDetail,
  type AtlasStateSnapshot,
  type CameraPresetCommandAction,
  type CameraPresetCommandDetail,
  type CameraStateSnapshot,
  type NocturneOrientationSnapshot,
  type PlayerFormStateEventDetail,
  type SpatialInteractionStateSnapshot,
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
import {
  getShortcutHint,
  getShortcutLegend,
  isMacPlatform,
  readDisabledShortcutIds,
  toggleDisabledShortcutId,
} from '../../lib/worldShortcutRegistry';
import type { PortalTransitionState } from '../../lib/portalTransitionController';
import type { WorldViewMode } from '../../lib/spatialWorld';

/** Maximum primary contextual action buttons visible at once on Row 2 (Phase 6 rule). */
export const MAX_INLINE_PRIMARY_ACTIONS = 2;

function renderActionIcon(icon: ContextualActionIcon) {
  const cls = 'w-3.5 h-3.5 shrink-0';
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
  onOpenPeople?: () => void;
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
  isMobile,
  isFallback,
  menuOpen,
  playerForm,
  playerTransforming,
  cameraMode,
  motionClass,
  focusClass,
  menuToggleRef,
  onToggleMenu,
  onToggleCameraMode,
  onToggleForm,
  onOpenPeople,
}: {
  hudState: RoomHudState;
  entityLabel: string | null;
  realtimeLabel: string;
  isMobile: boolean;
  isFallback: boolean;
  menuOpen: boolean;
  playerForm: 'character' | 'vehicle';
  playerTransforming: boolean;
  cameraMode: 'orbit' | 'first-person' | 'third-person';
  motionClass: string;
  focusClass: string;
  menuToggleRef: React.RefObject<HTMLButtonElement | null>;
  onToggleMenu: () => void;
  onToggleCameraMode?: () => void;
  onToggleForm: () => void;
  onOpenPeople?: () => void;
}) {
  const elevator = hudState.activeElevator;
  const interactable = hudState.nearbyInteractable;
  const showAlertStatus = isFallback || realtimeLabel === 'Offline';
  const transformHint = getShortcutHint('world.action.transform');

  return (
    <div className="px-3.5 pt-2.5 pb-2 flex items-center justify-between gap-3">
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-1.5 min-w-0 text-[11px] font-medium text-ink-muted">
          <span
            className="inline-block w-1.5 h-3 shrink-0"
            style={{ backgroundColor: hudState.identity.accentHex }}
            aria-hidden="true"
          />
          <span className="truncate">{hudState.identity.districtName}</span>
          {!isMobile && entityLabel ? (
            <>
              <span aria-hidden="true" className="text-ink-muted/50">/</span>
              <span
                data-testid="hud-entity-context"
                className="truncate max-w-[140px] text-ink font-semibold"
              >
                {entityLabel}
              </span>
            </>
          ) : null}
          {showAlertStatus ? (
            <span
              data-testid="hud-realtime-status"
              className="shrink-0 ml-1 px-1.5 py-0.5 text-[10px] font-mono font-semibold text-amber-800 bg-amber-100/90 border border-amber-400/50 dark:text-amber-200 dark:bg-amber-950/60"
            >
              {isFallback ? '2D Fallback' : 'Offline'}
            </span>
          ) : null}
        </div>
        <div className="mt-0.5 flex items-baseline gap-2 min-w-0">
          <h2
            className="font-display text-[14px] font-semibold tracking-[-0.01em] text-ink truncate leading-tight"
            data-testid="hud-room-name"
          >
            {hudState.identity.roomName}
          </h2>
          <span
            className="font-mono text-[11px] text-ink-muted shrink-0"
            data-testid="hud-floor-label"
          >
            {hudState.navigation.floorLabel}
          </span>
          {!isMobile && elevator ? (
            <span
              data-testid="hud-elevator-status"
              className="font-mono text-[10.5px] text-accent font-medium shrink-0"
            >
              · Lift L{elevator.currentFloor + 1}
              {elevator.moving ? `→L${elevator.targetFloor + 1}` : ''}
            </span>
          ) : !isMobile && interactable ? (
            <span
              data-testid="hud-interactable-status"
              className="text-[11px] text-accent font-medium truncate inline-flex items-center gap-1"
            >
              · <DoorOpen className="w-3 h-3 shrink-0" aria-hidden="true" />
              <span className="truncate max-w-[130px]">{interactable.label}</span>
            </span>
          ) : null}
        </div>
      </div>

      {/* Compact, consistent inline utilities */}
      <div className="flex items-center gap-1 shrink-0">
        {!isFallback && !isMobile ? (
          <button
            type="button"
            disabled={playerTransforming}
            onClick={onToggleForm}
            data-testid="hud-inline-form-toggle"
            aria-label={
              playerForm === 'vehicle'
                ? `Switch to walking form (${transformHint})`
                : `Switch to hover vehicle (${transformHint})`
            }
            aria-pressed={playerForm === 'vehicle'}
            title={
              playerForm === 'vehicle'
                ? `Walk (${transformHint})`
                : `Drive (${transformHint})`
            }
            className={`min-h-[36px] min-w-[36px] px-2 inline-flex items-center gap-1.5 border text-[12px] font-medium whitespace-nowrap cursor-pointer disabled:opacity-50 ${motionClass} ${focusClass} ${
              playerForm === 'vehicle'
                ? 'border-accent/45 bg-accent/12 text-accent'
                : 'border-[var(--sketch-outline)]/22 bg-transparent hover:bg-accent-soft text-ink'
            }`}
          >
            {playerForm === 'vehicle' ? (
              <Footprints className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            ) : (
              <CarFront className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
            )}
            <span>{playerTransforming ? '…' : playerForm === 'vehicle' ? 'Walk' : 'Drive'}</span>
          </button>
        ) : null}

        {!isFallback && !isMobile && onToggleCameraMode ? (
          <button
            type="button"
            onClick={onToggleCameraMode}
            data-testid="hud-inline-camera-toggle"
            aria-label={
              cameraMode === 'third-person'
                ? 'Switch to first-person camera'
                : 'Switch to third-person camera'
            }
            aria-pressed={cameraMode === 'first-person'}
            title={cameraMode === 'third-person' ? 'First-person view' : 'Third-person view'}
            className={`min-h-[36px] min-w-[36px] px-2 inline-flex items-center gap-1 border border-[var(--sketch-outline)]/22 hover:bg-accent-soft text-[11.5px] font-mono font-medium text-ink whitespace-nowrap cursor-pointer ${motionClass} ${focusClass}`}
          >
            <Eye className="w-3.5 h-3.5 shrink-0 text-ink-muted" aria-hidden="true" />
            <span>{cameraMode === 'third-person' ? '3P' : '1P'}</span>
          </button>
        ) : null}

        {onOpenPeople ? (
          <button
            type="button"
            onClick={onOpenPeople}
            data-testid="hud-people-button"
            aria-label="Open people and nearby participants"
            title="People"
            className={`min-h-[40px] min-w-[40px] sm:min-h-[36px] sm:min-w-[36px] inline-flex items-center justify-center border border-[var(--sketch-outline)]/22 hover:bg-accent-soft text-ink cursor-pointer ${motionClass} ${focusClass}`}
          >
            <Users className="w-4 h-4 sm:w-3.5 sm:h-3.5 shrink-0" aria-hidden="true" />
          </button>
        ) : null}

        <button
          ref={menuToggleRef}
          type="button"
          onClick={onToggleMenu}
          aria-expanded={menuOpen}
          aria-haspopup="dialog"
          aria-controls="hud-context-menu"
          data-testid="hud-context-menu-toggle"
          aria-label={menuOpen ? 'Close room controls' : 'Open room controls and shortcuts'}
          className={`min-h-[40px] sm:min-h-[36px] px-2.5 inline-flex items-center gap-1.5 border text-[12px] font-semibold whitespace-nowrap cursor-pointer ${motionClass} ${focusClass} ${
            menuOpen
              ? 'border-ink bg-ink text-canvas'
              : 'border-[var(--sketch-outline)]/30 bg-canvas hover:bg-accent-soft text-ink'
          }`}
        >
          <SlidersHorizontal className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          <span className="hidden sm:inline">Controls</span>
          {menuOpen ? (
            <ChevronDown className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
          ) : (
            <ChevronUp className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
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
      className="px-3.5 py-2.5 border-t border-amber-400/45 bg-amber-50/95 dark:bg-amber-950/60 flex flex-wrap items-center justify-between gap-2 text-[12px]"
    >
      <span className="text-ink">
        Confirm <strong className="font-semibold">{action.label}</strong>
        {' — '}
        <span className="text-ink-muted">{action.description}</span>
      </span>
      <div className="flex items-center gap-1.5 shrink-0">
        <button
          type="button"
          data-testid="hud-action-confirm-proceed"
          onClick={onProceed}
          className={`min-h-[36px] px-3 border border-amber-600/60 bg-amber-600 hover:bg-amber-700 text-white font-semibold text-[11.5px] cursor-pointer ${motionClass} ${focusClass}`}
        >
          Proceed
        </button>
        <button
          type="button"
          data-testid="hud-action-confirm-cancel"
          onClick={onCancel}
          className={`min-h-[36px] px-3 border border-[var(--sketch-outline)]/30 bg-canvas hover:bg-accent-soft text-ink font-medium text-[11.5px] cursor-pointer ${motionClass} ${focusClass}`}
        >
          Cancel
        </button>
      </div>
    </div>
  );
});

/**
 * Pure presentational contextual HUD for all 79 registered rooms.
 *
 * Phase 6 design contract:
 *   - Theme-harmonized architectural surface (opaque matte in light & dark modes).
 *   - Row 1: compact location identity + inline Form / Camera / People / Controls triggers.
 *   - Row 2: AT MOST TWO primary contextual actions at once (overflow moves to Controls).
 *   - Single organized `Controls` panel: camera presets, room/floor navigation, room actions,
 *     live registry-backed keyboard shortcuts (with optional toggles), and clean room summary.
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
  onOpenPeople,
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
  const [shortcutsExpanded, setShortcutsExpanded] = useState(false);
  const [disabledShortcuts, setDisabledShortcuts] = useState<Set<string>>(() =>
    readDisabledShortcutIds(),
  );
  const [pendingConfirmAction, setPendingConfirmAction] =
    useState<ResolvedContextualHudAction | null>(null);

  const asideRef = useRef<HTMLElement | null>(null);
  const menuToggleRef = useRef<HTMLButtonElement | null>(null);
  const closeMenuButtonRef = useRef<HTMLButtonElement | null>(null);
  const isMac = useMemo(() => isMacPlatform(), []);

  useEffect(() => {
    const onShortcutsChanged = () => setDisabledShortcuts(readDisabledShortcutIds());
    window.addEventListener('draftwork:shortcuts-changed', onShortcutsChanged);
    return () => window.removeEventListener('draftwork:shortcuts-changed', onShortcutsChanged);
  }, []);

  // Close transient menus/confirmations whenever active room changes.
  useEffect(() => {
    setMenuOpen(false);
    setFloorExpanded(false);
    setPendingConfirmAction(null);
  }, [hudState.identity.roomId]);

  const closeControls = useCallback((restoreFocus = true) => {
    setMenuOpen(false);
    setFloorExpanded(false);
    if (restoreFocus) {
      menuToggleRef.current?.focus();
    }
  }, []);

  // Click-outside dismissal for the Controls panel with focus restoration.
  useEffect(() => {
    if (!menuOpen) return;
    const onPointerDown = (e: PointerEvent) => {
      if (asideRef.current && !asideRef.current.contains(e.target as Node)) {
        closeControls(false);
      }
    };
    window.addEventListener('pointerdown', onPointerDown);
    return () => window.removeEventListener('pointerdown', onPointerDown);
  }, [menuOpen, closeControls]);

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
        hudExpanded: menuOpen,
      }),
    [
      viewportWidth,
      viewportHeight,
      coarsePointer,
      isFallback,
      workspaceReopenVisible,
      exitWalkVisible,
      joystickVisible,
      menuOpen,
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
  }, [layout.hud.bottomPx, layout.hud.estimatedHeightPx, menuOpen, pendingConfirmAction]);

  // Scoped Escape via authoritative arbiter: close confirmation or Controls drawer before leaving the room.
  useEffect(() => {
    if (!pendingConfirmAction && !menuOpen) return;
    return escapeArbiter.register({
      id: 'universal-room-hud',
      priority: 'hud-control',
      handle: () => {
        if (pendingConfirmAction) {
          setPendingConfirmAction(null);
          return true;
        }
        if (menuOpen) {
          closeControls(true);
          return true;
        }
        return false;
      },
    });
  }, [pendingConfirmAction, menuOpen, closeControls]);

  const motionClass = isStaticMotion ? 'transition-none' : 'transition-colors duration-150';
  const focusClass =
    'focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-accent';

  const displayState = hudState.display;
  const displayIndicator = hudState.indicators.find((item) => item.id === 'display-state');
  const displaySummary = displayState.hasDisplay
    ? displayIndicator?.value ?? 'Display ready'
    : 'No wall display';

  const visiblePresets = hudState.camera.availablePresets.filter((p) => p.id !== 'exit');

  // Strict Phase 6 rule: NEVER show more than two primary contextual actions at once.
  const primaryCap = Math.max(0, MAX_INLINE_PRIMARY_ACTIONS - (featuredActivity ? 1 : 0));
  const inlinePrimaryActions = contextualActions.primaryActions.slice(0, primaryCap);
  const overflowPrimaryActions = contextualActions.primaryActions.slice(primaryCap);
  const menuActions = [...overflowPrimaryActions, ...contextualActions.secondaryActions];

  const shortcutLegend = useMemo(
    () =>
      getShortcutLegend(isFallback ? ['global', 'system'] : ['world', 'global', 'system'], {
        disabledIds: disabledShortcuts,
        platformIsMac: isMac,
      }),
    [isFallback, disabledShortcuts, isMac],
  );

  const triggerAction = useCallback(
    (action: ResolvedContextualHudAction) => {
      if (!action.available || !action.dispatch) return;
      if (action.requiresConfirmation) {
        closeControls(false);
        setPendingConfirmAction(action);
        return;
      }
      closeControls(false);
      setPendingConfirmAction(null);
      onExecuteContextualAction(action);
    },
    [onExecuteContextualAction, closeControls],
  );

  const handleToggleMenu = useCallback(() => {
    setMenuOpen((prev) => {
      const next = !prev;
      if (!next) setFloorExpanded(false);
      return next;
    });
  }, []);

  const handleToggleForm = useCallback(() => {
    window.dispatchEvent(new CustomEvent(NOCTURNE_TRANSFORM_EVENT));
  }, []);

  const handleToggleShortcut = useCallback((id: string) => {
    setDisabledShortcuts(toggleDisabledShortcutId(id));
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
      className={`pointer-events-auto fixed bg-canvas/95 text-ink border border-[var(--sketch-outline)]/30 shadow-[0_8px_24px_rgba(24,20,30,0.12)] select-none ${motionClass}`}
      style={{
        zIndex: SPATIAL_OVERLAY_Z.hudRail,
        left: `${layout.hud.leftPx}px`,
        right: layout.hud.rightPx !== null ? `${layout.hud.rightPx}px` : undefined,
        bottom: `${layout.hud.bottomPx}px`,
        maxWidth: `${layout.hud.maxWidthPx}px`,
      }}
    >
      {/* Single Organized Controls Panel */}
      {menuOpen ? (
        <div
          id="hud-context-menu"
          role="dialog"
          aria-modal="false"
          aria-label="Room controls"
          data-testid="hud-context-menu"
          className="absolute left-0 bottom-full mb-2 w-[min(352px,calc(100vw-24px))] max-h-[min(70vh,500px)] overflow-y-auto bg-canvas text-ink border border-[var(--sketch-outline)]/35 shadow-[0_14px_36px_rgba(24,20,30,0.18)] divide-y divide-line"
          style={{ zIndex: SPATIAL_OVERLAY_Z.buildingDirectory + 1 }}
        >
          {/* Panel Header */}
          <div className="px-3.5 py-2.5 flex items-center justify-between gap-2 bg-[var(--bg-secondary)]/50">
            <div className="min-w-0">
              <p className="text-[12.5px] font-semibold text-ink truncate">
                Controls
              </p>
              <p className="text-[11px] text-ink-muted truncate">
                {hudState.identity.roomPurpose}
              </p>
            </div>
            <button
              ref={closeMenuButtonRef}
              type="button"
              onClick={() => closeControls(true)}
              aria-label="Close controls"
              data-testid="hud-context-menu-close"
              className={`min-h-[36px] min-w-[36px] sm:min-h-[32px] sm:min-w-[32px] inline-flex items-center justify-center text-ink-muted hover:text-ink hover:bg-accent-soft cursor-pointer ${motionClass} ${focusClass}`}
            >
              <X className="w-4 h-4" aria-hidden="true" />
            </button>
          </div>

          {/* Section 1: Camera Views */}
          <div className="p-3.5">
            <p className="text-[11px] font-semibold text-ink-muted mb-2 inline-flex items-center gap-1.5">
              <Camera className="w-3.5 h-3.5" aria-hidden="true" />
              Camera views
            </p>
            <div
              role="toolbar"
              aria-label="Room camera views"
              data-testid="spatial-camera-preset-bar"
              className="grid grid-cols-3 sm:grid-cols-4 gap-1.5"
            >
              {visiblePresets.map((preset) => {
                const active = hudState.camera.activePreset === preset.id;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => {
                      onCameraPreset(preset.id);
                      closeControls(true);
                    }}
                    aria-pressed={active}
                    data-testid={`camera-preset-${preset.id}`}
                    title={
                      preset.id === 'inspection' && hudState.camera.inspectionLabel
                        ? hudState.camera.inspectionLabel
                        : undefined
                    }
                    className={`min-h-[40px] sm:min-h-[34px] px-2 text-[11.5px] font-medium border cursor-pointer whitespace-nowrap ${motionClass} ${focusClass} ${
                      active
                        ? 'border-ink bg-ink text-canvas font-semibold'
                        : 'border-[var(--sketch-outline)]/22 bg-canvas text-ink hover:bg-accent-soft'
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
                    closeControls(true);
                  }}
                  data-testid="camera-preset-return"
                  className={`min-h-[40px] sm:min-h-[34px] px-2 inline-flex items-center justify-center gap-1 border border-[var(--sketch-outline)]/22 bg-canvas text-ink hover:bg-accent-soft text-[11.5px] font-medium cursor-pointer ${motionClass} ${focusClass}`}
                >
                  <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
                  <span>Return</span>
                </button>
              ) : null}
              <button
                type="button"
                onClick={() => {
                  if (isConcourse && !hudState.camera.inBuilding) onReturnBuilding();
                  else onCameraPreset('exit-building');
                  closeControls(true);
                }}
                data-testid="camera-preset-exit-building"
                className={`min-h-[40px] sm:min-h-[34px] px-2 inline-flex items-center justify-center gap-1 border border-[var(--sketch-outline)]/22 bg-canvas text-ink-muted hover:text-ink hover:bg-accent-soft text-[11.5px] font-medium cursor-pointer ${motionClass} ${focusClass}`}
              >
                <LogOut className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Exit</span>
              </button>
            </div>
          </div>

          {/* Section 2: Move Around */}
          <div className="p-3.5">
            <p className="text-[11px] font-semibold text-ink-muted mb-2">
              Move around
            </p>
            <div className="flex flex-wrap items-center gap-1.5">
              <button
                type="button"
                disabled={!hudState.navigation.previousRoomId}
                onClick={() => {
                  if (hudState.navigation.previousRoomId) {
                    onTravelRoom(hudState.navigation.previousRoomId);
                    closeControls(true);
                  }
                }}
                aria-label="Previous room"
                data-testid="hud-prev-room"
                className={`min-h-[40px] sm:min-h-[34px] px-2.5 inline-flex items-center gap-1 border border-[var(--sketch-outline)]/22 bg-canvas hover:bg-accent-soft text-ink disabled:opacity-35 text-[11.5px] font-medium cursor-pointer ${motionClass} ${focusClass}`}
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
                    closeControls(true);
                  }
                }}
                aria-label="Next room"
                data-testid="hud-next-room"
                className={`min-h-[40px] sm:min-h-[34px] px-2.5 inline-flex items-center gap-1 border border-[var(--sketch-outline)]/22 bg-canvas hover:bg-accent-soft text-ink disabled:opacity-35 text-[11.5px] font-medium cursor-pointer ${motionClass} ${focusClass}`}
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
                  className={`min-h-[40px] sm:min-h-[34px] px-2.5 inline-flex items-center gap-1 border border-[var(--sketch-outline)]/22 bg-canvas hover:bg-accent-soft text-ink text-[11.5px] font-medium cursor-pointer ${motionClass} ${focusClass}`}
                >
                  <Layers className="w-3.5 h-3.5 text-ink-muted" aria-hidden="true" />
                  <span>Level {hudState.navigation.floorIndex + 1}</span>
                  <ChevronDown
                    className={`w-3.5 h-3.5 transition-transform ${floorExpanded ? 'rotate-180' : ''}`}
                    aria-hidden="true"
                  />
                </button>
              ) : null}

              <button
                type="button"
                onClick={() => {
                  onReturnAtlas();
                  closeControls(true);
                }}
                aria-label="Return to City Atlas"
                data-testid="hud-return-atlas"
                className={`min-h-[40px] sm:min-h-[34px] px-2.5 inline-flex items-center gap-1 border border-[var(--sketch-outline)]/22 bg-canvas hover:bg-accent-soft text-ink text-[11.5px] font-medium cursor-pointer ${motionClass} ${focusClass}`}
              >
                <MapIcon className="w-3.5 h-3.5 text-ink-muted" aria-hidden="true" />
                <span>Atlas</span>
              </button>
            </div>

            {floorExpanded && hudState.navigation.totalFloors > 1 ? (
              <div
                role="menu"
                aria-label="Building floors"
                data-testid="hud-floor-menu"
                className="mt-2 border border-[var(--sketch-outline)]/22 bg-[var(--bg-secondary)]/35 divide-y divide-line"
              >
                {hudState.navigation.availableFloors.map((floor) => (
                  <button
                    key={floor.index}
                    type="button"
                    role="menuitem"
                    onClick={() => {
                      setFloorExpanded(false);
                      closeControls(true);
                      onSwitchFloor(floor.index);
                    }}
                    className={`w-full min-h-[40px] sm:min-h-[34px] px-3 flex items-center justify-between gap-2 text-left text-[12px] cursor-pointer ${motionClass} ${focusClass} ${
                      floor.isCurrent
                        ? 'bg-accent/12 text-accent font-semibold'
                        : 'text-ink hover:bg-accent-soft'
                    }`}
                  >
                    <span>{floor.label}</span>
                    <span className="font-mono text-[10.5px] text-ink-muted">{floor.roomCount} rooms</span>
                  </button>
                ))}
              </div>
            ) : null}
          </div>

          {/* Section 3: Mode & Form (always present inside Controls for mobile & full keyboard access) */}
          {!isFallback ? (
            <div className="p-3.5">
              <p className="text-[11px] font-semibold text-ink-muted mb-2">
                Movement &amp; view
              </p>
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  disabled={playerTransforming}
                  onClick={() => {
                    handleToggleForm();
                    closeControls(true);
                  }}
                  aria-busy={playerTransforming}
                  data-testid="hud-transform-player"
                  className={`min-h-[40px] sm:min-h-[34px] px-3 inline-flex items-center gap-1.5 border text-[11.5px] font-medium cursor-pointer disabled:opacity-55 ${motionClass} ${focusClass} ${
                    playerForm === 'vehicle'
                      ? 'border-accent/45 bg-accent/12 text-accent'
                      : 'border-[var(--sketch-outline)]/22 bg-canvas hover:bg-accent-soft text-ink'
                  }`}
                >
                  {playerForm === 'vehicle' ? (
                    <Footprints className="w-3.5 h-3.5" aria-hidden="true" />
                  ) : (
                    <CarFront className="w-3.5 h-3.5" aria-hidden="true" />
                  )}
                  <span>
                    {playerTransforming
                      ? 'Switching…'
                      : playerForm === 'vehicle'
                        ? 'Walk on foot'
                        : 'Hover vehicle'}
                  </span>
                </button>

                {onToggleCameraMode ? (
                  <button
                    type="button"
                    onClick={() => {
                      onToggleCameraMode();
                      closeControls(true);
                    }}
                    data-testid="hud-camera-mode-toggle"
                    className={`min-h-[40px] sm:min-h-[34px] px-3 inline-flex items-center gap-1.5 border border-[var(--sketch-outline)]/22 bg-canvas hover:bg-accent-soft text-ink text-[11.5px] font-medium cursor-pointer ${motionClass} ${focusClass}`}
                  >
                    <Eye className="w-3.5 h-3.5 text-ink-muted" aria-hidden="true" />
                    <span>{cameraMode === 'third-person' ? 'First-person' : 'Third-person'}</span>
                  </button>
                ) : null}
              </div>
            </div>
          ) : null}

          {/* Section 4: Interior Atrium Bays */}
          {interiorAtrium && onSelectInteriorAnchor ? (
            <div className="p-3.5" data-testid="hud-atrium-bays-menu">
              <p className="text-[11px] font-semibold text-ink-muted mb-1.5">
                Atrium bays ({interiorAtrium.anchors.length})
              </p>
              <div className="divide-y divide-line">
                {interiorAtrium.anchors.map((anchor) => {
                  const isActive = interiorAtrium.activeAnchorId === anchor.id;
                  const focusRoute = isValidAnchorFocusRoute(anchor.focusRoute)
                    ? anchor.focusRoute
                    : null;
                  return (
                    <div
                      key={anchor.id}
                      className={`flex items-stretch ${isActive ? 'bg-accent/10' : ''}`}
                    >
                      <button
                        type="button"
                        aria-current={isActive ? 'location' : undefined}
                        data-testid={`hud-atrium-anchor-${anchor.id}`}
                        onClick={() => {
                          closeControls(true);
                          onSelectInteriorAnchor(anchor);
                        }}
                        className={`min-w-0 flex-1 py-2 pr-2 text-left cursor-pointer ${motionClass} ${focusClass} ${
                          isActive ? 'text-accent' : 'text-ink hover:text-accent'
                        }`}
                      >
                        <span className="flex items-center justify-between gap-2">
                          <span className="text-[12px] font-medium truncate">{anchor.label}</span>
                          <span className="font-mono text-[10px] text-ink-muted shrink-0">
                            {formatArchitecturalKindLabel(anchor.kind)}
                          </span>
                        </span>
                      </button>
                      {focusRoute && onOpenAnchorRoute ? (
                        <button
                          type="button"
                          onClick={() => {
                            closeControls(true);
                            onOpenAnchorRoute(focusRoute);
                          }}
                          aria-label={`Open ${anchor.label} workspace`}
                          data-testid={`hud-atrium-anchor-open-${anchor.id}`}
                          className={`px-2 text-ink-muted hover:text-ink flex items-center justify-center cursor-pointer shrink-0 ${motionClass} ${focusClass}`}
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

          {/* Section 5: Room Actions (includes overflow from Row 2 + secondary tools) */}
          {menuActions.length > 0 ? (
            <div className="p-3.5">
              <p className="text-[11px] font-semibold text-ink-muted mb-1.5">
                Room actions
              </p>
              <div className="divide-y divide-line">
                {menuActions.map((action) => (
                  <button
                    key={action.id}
                    type="button"
                    disabled={!action.available}
                    onClick={() => triggerAction(action)}
                    data-testid={`hud-menu-action-${action.id}`}
                    className={`w-full py-2.5 text-left flex items-start gap-2.5 ${motionClass} ${focusClass} ${
                      action.available
                        ? 'text-ink hover:text-accent cursor-pointer'
                        : 'text-ink-muted/60 cursor-not-allowed'
                    }`}
                  >
                    <span className="mt-0.5 text-ink-muted">{renderActionIcon(action.icon)}</span>
                    <span className="min-w-0 flex-1">
                      <span className="block text-[12px] font-medium leading-tight">
                        {action.label}
                        {action.requiresConfirmation ? ' · Confirm' : ''}
                      </span>
                      <span className="block text-[11px] text-ink-muted leading-snug mt-0.5">
                        {action.available ? action.description : action.disabledReason ?? 'Unavailable'}
                      </span>
                    </span>
                  </button>
                ))}
              </div>
            </div>
          ) : null}

          {/* Section 6: Authoritative Keyboard Shortcuts Legend (with optional binding toggles) */}
          <div className="p-3.5" data-testid="hud-shortcuts-section">
            <button
              type="button"
              onClick={() => setShortcutsExpanded((v) => !v)}
              aria-expanded={shortcutsExpanded}
              data-testid="hud-shortcuts-toggle"
              className={`w-full min-h-[32px] flex items-center justify-between gap-2 text-left text-[11px] font-semibold text-ink-muted hover:text-ink cursor-pointer ${motionClass} ${focusClass}`}
            >
              <span className="inline-flex items-center gap-1.5">
                <Keyboard className="w-3.5 h-3.5" aria-hidden="true" />
                Keyboard shortcuts
              </span>
              <ChevronDown
                className={`w-3.5 h-3.5 transition-transform ${shortcutsExpanded ? 'rotate-180' : ''}`}
                aria-hidden="true"
              />
            </button>
            {shortcutsExpanded ? (
              <div className="mt-2 space-y-1.5" data-testid="hud-shortcut-legend">
                {shortcutLegend.map((item) => (
                  <div
                    key={item.id}
                    className="flex items-center justify-between gap-3 py-1 text-[11.5px]"
                  >
                    <div className="min-w-0 flex-1">
                      <span className={`font-medium ${item.enabled ? 'text-ink' : 'text-ink-muted line-through'}`}>
                        {item.label}
                      </span>
                      <span className="block text-[10.5px] text-ink-muted leading-tight">
                        {item.purpose}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <kbd className="px-1.5 py-0.5 font-mono text-[10px] border border-[var(--sketch-outline)]/25 bg-[var(--bg-secondary)]/60 text-ink">
                        {item.hint}
                      </kbd>
                      {item.configurable ? (
                        <button
                          type="button"
                          onClick={() => handleToggleShortcut(item.id)}
                          aria-pressed={item.enabled}
                          aria-label={`${item.enabled ? 'Disable' : 'Enable'} ${item.label} shortcut`}
                          data-testid={`shortcut-toggle-${item.id}`}
                          className={`min-h-[26px] px-1.5 text-[10px] font-medium border cursor-pointer ${focusClass} ${
                            item.enabled
                              ? 'border-accent/40 text-accent bg-accent/10'
                              : 'border-[var(--sketch-outline)]/25 text-ink-muted bg-transparent'
                          }`}
                        >
                          {item.enabled ? 'On' : 'Off'}
                        </button>
                      ) : null}
                    </div>
                  </div>
                ))}
              </div>
            ) : null}
          </div>

          {/* Section 7: Clean Room Summary (no raw debug fields) */}
          <div className="px-3.5 py-2.5 bg-[var(--bg-secondary)]/35 text-[11px] text-ink-muted flex flex-wrap items-center gap-x-3 gap-y-1">
            <span>{hudState.identity.buildingName}</span>
            <span>·</span>
            <span>{displaySummary}</span>
            {realtimeLabel !== 'Local' ? (
              <>
                <span>·</span>
                <span>{realtimeLabel}</span>
              </>
            ) : null}
            {portalLabel !== 'Idle' ? (
              <>
                <span>·</span>
                <span>Portal {portalLabel.toLowerCase()}</span>
              </>
            ) : null}
          </div>
        </div>
      ) : null}

      {/* Row 1: Compact Location Identity + Quick Controls */}
      <HudIdentityHeader
        hudState={hudState}
        entityLabel={contextualActions.entityLabel}
        realtimeLabel={realtimeLabel}
        isMobile={isMobile}
        isFallback={isFallback}
        menuOpen={menuOpen}
        playerForm={playerForm}
        playerTransforming={playerTransforming}
        cameraMode={cameraMode}
        motionClass={motionClass}
        focusClass={focusClass}
        menuToggleRef={menuToggleRef}
        onToggleMenu={handleToggleMenu}
        onToggleCameraMode={onToggleCameraMode}
        onToggleForm={handleToggleForm}
        onOpenPeople={onOpenPeople}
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

      {/* Row 2: At most TWO primary contextual actions */}
      {(inlinePrimaryActions.length > 0 || featuredActivity) ? (
        <div
          role="group"
          aria-label={`${hudState.identity.archetypeLabel} actions`}
          data-testid="hud-primary-actions"
          className="px-3.5 pb-2.5 flex items-center gap-1.5"
        >
          {featuredActivity ? (
            <button
              type="button"
              data-testid={featuredActivity.testId}
              onClick={featuredActivity.onClick}
              title={featuredActivity.label}
              className={`min-h-[40px] sm:min-h-[34px] px-3 min-w-0 truncate inline-flex items-center gap-1.5 border border-amber-500/50 bg-amber-500/12 hover:bg-amber-500/20 text-ink text-[12px] font-semibold whitespace-nowrap cursor-pointer ${motionClass} ${focusClass}`}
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
              className={`min-h-[40px] sm:min-h-[34px] px-3 shrink-0 inline-flex items-center gap-1.5 border text-[12px] font-medium whitespace-nowrap ${motionClass} ${focusClass} ${
                action.available
                  ? action.requiresConfirmation
                    ? 'border-amber-500/45 bg-amber-50 hover:bg-amber-100 text-amber-900 dark:bg-amber-950/50 dark:text-amber-100 cursor-pointer'
                    : 'border-[var(--sketch-outline)]/25 bg-[var(--bg-secondary)]/55 hover:bg-accent-soft text-ink cursor-pointer'
                  : 'border-line bg-transparent text-ink-muted/60 cursor-not-allowed'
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
function UniversalRoomHudComponent({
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
  const user = useAuthUser();
  const { status: realtimeStatus, onlineCount, currentRoomScope } = useRealtimeHud();
  const { renderSettings, updateRenderSettings } = useSpatialPresentation();
  const capabilities = useSpatialCapabilities();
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

  const handleOpenPeople = useCallback(() => {
    window.dispatchEvent(new CustomEvent(NOCTURNE_OPEN_COLLAB_EVENT));
  }, []);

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
      onOpenPeople={handleOpenPeople}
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

export const UniversalRoomHud = memo(UniversalRoomHudComponent);

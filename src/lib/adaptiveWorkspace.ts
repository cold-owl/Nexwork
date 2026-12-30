/**
 * NOCTURNE / NEXWORK — Adaptive Workspace Presentation Model (Diegetic Workspace Phase 3).
 *
 * Pure deterministic TypeScript module (zero React / Three.js / DOM imports).
 *
 * Resolves which presentation mode wraps the single authoritative React route tree:
 *   - `immersive` (Desktop >= 1024px wide, >= 560px tall, WebGL available):
 *       Architectural surface framed inside the live 3D world with meaningful surrounding context.
 *   - `adaptive` (Tablet 640–1023px wide, or short landscape viewports >= 1024px with height < 560px):
 *       Expanded application footprint with reduced world margin and touch-friendly controls.
 *   - `focused` (Mobile < 640px wide, or WebGL unavailable):
 *       Full-screen workspace honoring dynamic visual viewport & safe areas, suppressing 3D overhead.
 */

import type { MasterplanDistrictId } from './nocturneMasterplan';
import type { PortalTransitionState } from './portalTransitionController';

export type AdaptiveWorkspacePresentation = 'immersive' | 'adaptive' | 'focused';

export type AdaptiveWorkspaceSource = 'portal' | 'direct' | 'workspace';

export interface AdaptiveViewportMetrics {
  /** Usable layout viewport width in CSS px. */
  width: number;
  /** Usable layout viewport height in CSS px (accounts for mobile chrome when available). */
  height: number;
  /** Current visualViewport height in CSS px (shrinks when mobile virtual keyboard opens). */
  visualHeight: number;
  /** Vertical offset of visualViewport inside layout viewport (iOS pinch/keyboard scroll). */
  visualOffsetTop: number;
  /** True when the device viewport is taller than wide. */
  portrait: boolean;
  /** Approximate virtual keyboard open state based on visual vs layout viewport height delta. */
  keyboardOpen: boolean;
  /** True when a coarse touch pointer is detected. */
  coarsePointer: boolean;
}

export interface AdaptiveWorkspacePolicyInput {
  viewport: AdaptiveViewportMetrics;
  webglAvailable: boolean;
  /** True when physical World navigation (3D or lite 2D map) is available to return to. Defaults to `webglAvailable`. */
  worldNavigationAvailable?: boolean;
  reducedMotion: boolean;
  /** User-requested explicit fullscreen focus mode override (desktop/tablet). */
  explicitFocus?: boolean;
  /** True when the current route is an open 3D scene (`/` Courtyard or `/projects/:slug`). */
  isFull3DScene?: boolean;
  /** True when the workspace is currently open and presenting a destination route. */
  workspaceOpen: boolean;
  /** True when a Phase 2 portal transition animation is running. */
  portalActive: boolean;
  /** Origin of the open workspace session. */
  source: AdaptiveWorkspaceSource;
}

export interface AdaptiveWorkspaceLayoutSpec {
  mode: AdaptiveWorkspacePresentation;
  /** Show the live 3D world around the workspace frame (never hides canvas when mounted for desktop/tablet). */
  showSurroundingWorld: boolean;
  /** Suppress rendering expensive 3D world loops on narrow mobile focused views to save CPU/battery. */
  suppressWorldRendering: boolean;
  /** True when the workspace fills 100% of the available area below the 44px top bar. */
  fullBleed: boolean;
  /** Horizontal outer frame inset in CSS px (0 for focused full-screen). */
  gutterX: number;
  /** Vertical top outer frame inset below top bar in CSS px. */
  gutterTop: number;
  /** Vertical bottom outer frame inset in CSS px. */
  gutterBottom: number;
  /** Maximum workspace frame width in CSS px (null = unrestricted full width). */
  maxWidthPx: number | null;
  /** Touch-friendly control bar height in CSS px. */
  controlBarHeightPx: number;
  /** True when surrounding world pointer/key gestures must remain suspended. */
  suspendWorldInput: boolean;
  /** True when reduced-motion animation suppression applies. */
  reducedMotion: boolean;
  /** True when a clear "Return to world / room" action should be presented. */
  showReturnControl: boolean;
}

export interface WorkspaceControlIdentity {
  title: string;
  roomName: string;
  sectorCode: string | null;
  districtId: MasterplanDistrictId;
  bayLabel: string;
  accentHex: string;
  displayId: string | null;
  source: AdaptiveWorkspaceSource;
}

export const TOP_BAR_HEIGHT_PX = 44;

export const ADAPTIVE_BREAKPOINTS = {
  mobileMaxWidth: 639,
  tabletMaxWidth: 1023,
  desktopWideMinWidth: 1280,
  shortViewportMaxHeight: 559,
  keyboardDeltaThresholdPx: 140,
} as const;

export function createViewportMetrics(
  width: number,
  height: number,
  options: {
    visualHeight?: number;
    visualOffsetTop?: number;
    coarsePointer?: boolean;
  } = {},
): AdaptiveViewportMetrics {
  const safeW = Math.max(1, Math.round(Number.isFinite(width) ? width : 1440));
  const safeH = Math.max(1, Math.round(Number.isFinite(height) ? height : 900));
  const rawVisualH = options.visualHeight ?? safeH;
  const safeVisualH = Math.max(1, Math.min(safeH, Math.round(Number.isFinite(rawVisualH) ? rawVisualH : safeH)));
  const rawOffsetTop = options.visualOffsetTop ?? 0;
  const safeOffsetTop = Math.max(0, Math.round(Number.isFinite(rawOffsetTop) ? rawOffsetTop : 0));
  const keyboardOpen = safeH - safeVisualH >= ADAPTIVE_BREAKPOINTS.keyboardDeltaThresholdPx;

  return {
    width: safeW,
    height: safeH,
    visualHeight: safeVisualH,
    visualOffsetTop: safeOffsetTop,
    portrait: safeH > safeW,
    keyboardOpen,
    coarsePointer: Boolean(options.coarsePointer),
  };
}

/**
 * Pure presentation mode resolver driven solely by usable viewport dimensions and capability state
 * (never relies on user-agent sniffing).
 */
export function resolveAdaptiveWorkspacePresentation(input: {
  viewport: AdaptiveViewportMetrics;
  webglAvailable: boolean;
  explicitFocus?: boolean;
}): AdaptiveWorkspacePresentation {
  if (input.explicitFocus) return 'focused';
  if (!input.webglAvailable) return 'focused';
  if (input.viewport.width <= ADAPTIVE_BREAKPOINTS.mobileMaxWidth) return 'focused';
  if (input.viewport.width <= ADAPTIVE_BREAKPOINTS.tabletMaxWidth) return 'adaptive';
  if (input.viewport.height <= ADAPTIVE_BREAKPOINTS.shortViewportMaxHeight) return 'adaptive';
  return 'immersive';
}

/**
 * Centralized guard deciding whether the 3D world canvas / overlay must suspend pointer,
 * wheel, touch, and keyboard interaction (movement, camera gestures, Escape exits).
 */
export function shouldSuspendWorldInput(input: {
  workspaceOpen: boolean;
  portalActive: boolean;
  isFull3DScene?: boolean;
}): boolean {
  if (input.portalActive) return true;
  if (input.workspaceOpen && !input.isFull3DScene) return true;
  return false;
}

/**
 * Compute full layout geometry and interaction flags for the Adaptive Workspace Host.
 */
export function resolveAdaptiveWorkspaceLayout(
  input: AdaptiveWorkspacePolicyInput,
): AdaptiveWorkspaceLayoutSpec {
  const mode = resolveAdaptiveWorkspacePresentation({
    viewport: input.viewport,
    webglAvailable: input.webglAvailable,
    explicitFocus: input.explicitFocus,
  });
  const suspendWorldInput = shouldSuspendWorldInput({
    workspaceOpen: input.workspaceOpen,
    portalActive: input.portalActive,
    isFull3DScene: input.isFull3DScene,
  });
  const canReturnToWorld = input.worldNavigationAvailable ?? input.webglAvailable;

  if (mode === 'focused') {
    return {
      mode: 'focused',
      showSurroundingWorld: false,
      suppressWorldRendering:
        input.workspaceOpen &&
        !input.isFull3DScene &&
        !input.portalActive &&
        (input.viewport.width <= ADAPTIVE_BREAKPOINTS.mobileMaxWidth || !input.webglAvailable),
      fullBleed: true,
      gutterX: 0,
      gutterTop: 0,
      gutterBottom: 0,
      maxWidthPx: null,
      controlBarHeightPx: input.viewport.coarsePointer || input.viewport.width <= ADAPTIVE_BREAKPOINTS.mobileMaxWidth ? 44 : 40,
      suspendWorldInput,
      reducedMotion: input.reducedMotion,
      showReturnControl: canReturnToWorld,
    };
  }

  if (mode === 'adaptive') {
    const compact = input.viewport.height <= ADAPTIVE_BREAKPOINTS.shortViewportMaxHeight;
    const ultraShort = input.viewport.height <= 430;
    return {
      mode: 'adaptive',
      showSurroundingWorld: input.webglAvailable,
      suppressWorldRendering: false,
      fullBleed: false,
      gutterX: compact ? 8 : input.viewport.portrait ? 12 : 16,
      gutterTop: ultraShort ? 4 : compact ? 8 : 12,
      gutterBottom: ultraShort ? 4 : compact ? 8 : 12,
      maxWidthPx: 1120,
      controlBarHeightPx: ultraShort ? 38 : 42,
      suspendWorldInput,
      reducedMotion: input.reducedMotion,
      showReturnControl: canReturnToWorld,
    };
  }

  // Desktop — Immersive: architectural surface framed within the live 3D room
  const wide = input.viewport.width >= ADAPTIVE_BREAKPOINTS.desktopWideMinWidth;
  return {
    mode: 'immersive',
    showSurroundingWorld: true,
    suppressWorldRendering: false,
    fullBleed: false,
    gutterX: wide ? 40 : 28,
    gutterTop: wide ? 24 : 18,
    gutterBottom: wide ? 22 : 16,
    maxWidthPx: wide ? 1320 : 1220,
    controlBarHeightPx: 40,
    suspendWorldInput,
    reducedMotion: input.reducedMotion,
    showReturnControl: true,
  };
}

/**
 * Determine how the workspace was opened based on current Phase 2 portal state.
 */
export function resolveWorkspaceSource(
  portalState: PortalTransitionState,
  portalDisplayId: string | null,
): AdaptiveWorkspaceSource {
  if (
    portalDisplayId &&
    (portalState === 'open' ||
      portalState === 'expanding' ||
      portalState === 'approaching' ||
      portalState === 'preparing')
  ) {
    return 'portal';
  }
  return 'direct';
}

/**
 * Resolve effective workspace room & display identity, favoring active Phase 2 portal origin
 * when the workspace was opened via an in-world display and falling back cleanly to the
 * authoritative route's canonical spatial room.
 */
export function resolveWorkspaceIdentity(input: {
  routeTitle: string;
  routeRoomName: string;
  routeDistrictId: MasterplanDistrictId;
  routeBayLabel: string;
  routeAccentHex: string;
  portalState: PortalTransitionState;
  portalDisplayId: string | null;
  portalRoomId: string | null;
  portalDistrictId: MasterplanDistrictId | null;
  portalTitle: string;
  portalSectorCode: string;
  portalAccentHex: string;
}): WorkspaceControlIdentity {
  const fromPortal =
    Boolean(input.portalDisplayId) &&
    (input.portalState === 'open' ||
      input.portalState === 'expanding' ||
      input.portalState === 'approaching' ||
      input.portalState === 'preparing');

  if (fromPortal) {
    return {
      title: input.routeTitle || input.portalTitle,
      roomName: input.routeRoomName,
      sectorCode: input.portalSectorCode || null,
      districtId: input.portalDistrictId ?? input.routeDistrictId,
      bayLabel: input.routeBayLabel,
      accentHex: input.portalAccentHex || input.routeAccentHex,
      displayId: input.portalDisplayId,
      source: 'portal',
    };
  }

  return {
    title: input.routeTitle,
    roomName: input.routeRoomName,
    sectorCode: null,
    districtId: input.routeDistrictId,
    bayLabel: input.routeBayLabel,
    accentHex: input.routeAccentHex,
    displayId: null,
    source: 'direct',
  };
}

/**
 * Compute dynamic available workspace height below the 44px persistent top bar,
 * respecting mobile browser chrome & virtual keyboard changes via visualViewport.
 */
export function computeWorkspaceContainerHeightPx(
  viewport: AdaptiveViewportMetrics,
  topBarHeightPx = TOP_BAR_HEIGHT_PX,
): number {
  const effectiveHeight = viewport.keyboardOpen ? viewport.visualHeight : Math.min(viewport.height, viewport.visualHeight);
  return Math.max(120, effectiveHeight - topBarHeightPx);
}

/**
 * Helper deciding whether a target element is an interactive text/form control
 * where Escape / WASD / workspace hotkeys should not hijack typing.
 */
export function isEditableEventTarget(
  target: { tagName?: string; isContentEditable?: boolean } | null | undefined,
): boolean {
  if (!target) return false;
  const tag = (target.tagName ?? '').toUpperCase();
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return true;
  return Boolean(target.isContentEditable);
}

/**
 * Pure keydown policy for the open workspace host: returns `'close'` strictly when Escape
 * is pressed outside editable controls, dialogs, or active top-bar overlays.
 */
export function resolveWorkspaceEscapeAction(input: {
  key: string;
  code?: string;
  workspaceOpen: boolean;
  portalActive: boolean;
  isEditable: boolean;
  hasOpenDialog: boolean;
  defaultPrevented?: boolean;
}): 'none' | 'cancel-portal' | 'close-workspace' {
  if (input.defaultPrevented) return 'none';
  const isEsc = input.key === 'Escape' || input.code === 'Escape';
  if (!isEsc) return 'none';
  if (input.isEditable || input.hasOpenDialog) return 'none';
  if (input.portalActive) return 'cancel-portal';
  if (input.workspaceOpen) return 'close-workspace';
  return 'none';
}

/**
 * Count how many authoritative route containers are mounted (used for tests & invariants).
 */
export function getActivePresentationSlot(input: {
  isHomeHub: boolean;
  isProjectSanctuary: boolean;
  viewMode: 'overview' | 'district' | 'explore';
  workspaceMode: 'explore' | 'destination' | 'focused';
  hudHidden: boolean;
}): 'none' | 'courtyard-overlay' | 'sanctuary-overlay' | 'adaptive-workspace' {
  if (input.isHomeHub && !input.hudHidden) return 'courtyard-overlay';
  if (input.isProjectSanctuary && input.viewMode === 'district' && input.workspaceMode !== 'explore' && !input.hudHidden) {
    return 'sanctuary-overlay';
  }
  if (!input.isHomeHub && !input.isProjectSanctuary && input.viewMode === 'district' && input.workspaceMode !== 'explore' && !input.hudHidden) {
    return 'adaptive-workspace';
  }
  return 'none';
}

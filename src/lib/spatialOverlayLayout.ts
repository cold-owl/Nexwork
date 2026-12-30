/**
 * NOCTURNE / NEXWORK — Shared Spatial Overlay Layout & Ownership Coordinator (Phase 4).
 *
 * Pure TypeScript module (zero React / Three.js / DOM imports).
 *
 * Single source of truth coordinating screen space, z-index priority, and
 * ownership between:
 *   - UniversalRoomHud (room identity, navigation, camera presets, contextual actions, read-only status)
 *   - SpatialWorldOverlay (proximity [E] activation prompt, elevator panel, interaction toast, building picker, mobile joystick, exit walk)
 *   - AppLayout workspace-reopen-button
 */

import type { PortalTransitionState } from './portalTransitionController';
import { SPATIAL_DEPTH_LAYERS } from './illustratedSpatialSystem';

export type OverlayViewportClass =
  | 'desktop'
  | 'tablet'
  | 'mobile-portrait'
  | 'mobile-landscape';

export interface SpatialOverlayZIndex {
  hudRail: number;
  workspaceReopen: number;
  exitWalk: number;
  interactionToast: number;
  proximityPrompt: number;
  elevatorPanel: number;
  buildingDirectory: number;
}

export const SPATIAL_OVERLAY_Z: SpatialOverlayZIndex = {
  hudRail: SPATIAL_DEPTH_LAYERS['hud-chrome'].zIndex - 1, // 34
  workspaceReopen: SPATIAL_DEPTH_LAYERS['hud-chrome'].zIndex - 1, // 34
  exitWalk: SPATIAL_DEPTH_LAYERS['hud-chrome'].zIndex - 1, // 34
  interactionToast: SPATIAL_DEPTH_LAYERS['hud-chrome'].zIndex, // 35
  proximityPrompt: SPATIAL_DEPTH_LAYERS['hud-chrome'].zIndex + 1, // 36
  elevatorPanel: SPATIAL_DEPTH_LAYERS['hud-chrome'].zIndex + 2, // 37
  buildingDirectory: SPATIAL_DEPTH_LAYERS['hud-chrome'].zIndex + 3, // 38
};

export interface LayoutRect {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

export interface SpatialOverlayLayoutInput {
  viewportWidth: number;
  viewportHeight: number;
  coarsePointer?: boolean;
  worldFallback?: boolean;
  hudVisible?: boolean;
  workspaceReopenVisible?: boolean;
  exitWalkVisible?: boolean;
  joystickVisible?: boolean;
  hudExpanded?: boolean;
}

export interface SpatialOverlayLayout {
  viewportClass: OverlayViewportClass;
  hud: {
    leftPx: number;
    rightPx: number | null;
    bottomPx: number;
    maxWidthPx: number;
    estimatedHeightPx: number;
  };
  joystick: {
    visible: boolean;
    leftPx: number;
    bottomPx: number;
    sizePx: number;
  };
  workspaceReopen: {
    rightPx: number;
    bottomPx: number;
    widthPx: number;
    heightPx: number;
  };
  exitWalk: {
    rightPx: number;
    bottomPx: number;
    widthPx: number;
    heightPx: number;
  };
  proximityPrompt: {
    bottomPx: number;
    minWidthPx: number;
    estimatedHeightPx: number;
  };
  interactionToast: {
    bottomPx: number;
    estimatedHeightPx: number;
  };
  elevatorPanel: {
    rightPx: number;
    bottomPx: number;
    widthPx: number;
    estimatedHeightPx: number;
  };
}

export function classifyOverlayViewport(
  width: number,
  height: number,
  coarsePointer = false,
): OverlayViewportClass {
  const safeW = Math.max(320, width);
  const safeH = Math.max(240, height);
  if (safeW < 768) {
    return safeW > safeH ? 'mobile-landscape' : 'mobile-portrait';
  }
  if (safeH < 520 && coarsePointer) {
    return 'mobile-landscape';
  }
  if (safeW < 1120 || coarsePointer) {
    return 'tablet';
  }
  return 'desktop';
}

/**
 * Deterministic spatial UI slot calculation guaranteeing zero overlap between
 * UniversalRoomHud, proximity [E] prompt, elevator panel, joystick, exit-walk,
 * and workspace-reopen-button across desktop, tablet, mobile portrait, and
 * mobile landscape viewports.
 */
export function computeSpatialOverlayLayout(
  input: SpatialOverlayLayoutInput,
): SpatialOverlayLayout {
  const w = Math.max(320, input.viewportWidth);
  const h = Math.max(240, input.viewportHeight);
  const coarse = Boolean(input.coarsePointer);
  const vp = classifyOverlayViewport(w, h, coarse);
  const gap = 12;

  const hudVisible = Boolean(input.hudVisible);
  const reopenVisible = Boolean(input.workspaceReopenVisible);
  const exitWalkVisible = Boolean(input.exitWalkVisible);
  const joystickVisible = Boolean(input.joystickVisible) && !input.worldFallback;
  const hudExpanded = Boolean(input.hudExpanded);

  const edge = vp === 'desktop' ? 16 : 12;
  const joystickSize = vp === 'tablet' ? 96 : vp === 'mobile-landscape' ? 72 : 84;
  const joystickBottom = 16;
  const joystickTop = joystickVisible ? joystickBottom + joystickSize : 0;

  const reopenWidth = 152;
  const reopenHeight = 36;
  const exitWalkWidth = 104;
  const exitWalkHeight = 36;

  // Reserve bottom-right corner strictly for workspace-reopen or exit-walk control.
  const rightCornerVisible = reopenVisible || exitWalkVisible;
  const rightReserveHeight = rightCornerVisible ? edge + reopenHeight : 0;
  const rightReserveWidth = reopenVisible ? reopenWidth + gap : exitWalkVisible ? exitWalkWidth + gap : 0;

  // Position HUD rail cleanly so it never collides with joystick OR bottom-right controls.
  let hudLeft = edge;
  let hudRight: number | null = null;
  let hudBottom = edge;
  let hudMaxWidth = Math.max(260, w - edge * 2);
  let hudHeight = vp === 'desktop' ? 72 : vp === 'tablet' ? 72 : 76;
  if (hudExpanded) {
    hudHeight += vp === 'mobile-portrait' ? 56 : 36;
  }

  if (vp === 'mobile-portrait') {
    hudRight = edge;
    const minBottomForJoystick = joystickVisible ? joystickTop + gap : edge;
    const minBottomForRightCorner = rightCornerVisible ? rightReserveHeight + gap : edge;
    hudBottom = Math.max(edge, minBottomForJoystick, minBottomForRightCorner);
    hudMaxWidth = w - edge * 2;
  } else if (vp === 'mobile-landscape') {
    // Sit beside joystick on landscape phones to preserve precious vertical viewport height.
    hudLeft = joystickVisible ? edge + joystickSize + gap : edge;
    hudRight = rightCornerVisible ? edge + rightReserveWidth : edge;
    hudBottom = edge;
    hudMaxWidth = Math.max(240, w - hudLeft - hudRight);
    hudHeight = hudExpanded ? 104 : 64;
  } else if (vp === 'tablet') {
    hudLeft = joystickVisible ? edge + joystickSize + gap : edge;
    hudRight = rightCornerVisible ? edge + rightReserveWidth : edge;
    hudBottom = edge;
    hudMaxWidth = Math.max(300, Math.min(680, w - hudLeft - hudRight));
  } else {
    // Desktop: compact bottom-left dock clearing right-side workspace-reopen button horizontally.
    hudLeft = edge;
    hudBottom = edge;
    hudMaxWidth = Math.min(640, Math.max(340, w - edge * 2 - rightReserveWidth));
    hudRight = null;
  }

  const hudTop = hudVisible ? hudBottom + hudHeight : 0;

  // Proximity prompt always sits cleanly ABOVE the HUD rail and joystick.
  const promptHeight = 52;
  const promptBottom = Math.max(
    edge + 12,
    hudVisible ? hudTop + gap : edge + 12,
    joystickVisible && vp === 'mobile-portrait' ? joystickTop + gap : 0,
  );

  const toastHeight = 32;
  const toastBottom = Math.max(
    edge + 12,
    hudVisible ? hudTop + gap : edge + 12,
    joystickVisible && vp === 'mobile-portrait' ? joystickTop + gap : 0,
  );

  // Elevator panel sits cleanly on the right edge, strictly ABOVE right-corner buttons
  // and above the HUD rail whenever they share horizontal space (tablet, mobile, narrow desktop).
  const elevatorWidth = vp === 'mobile-landscape' ? 184 : 204;
  const elevatorHeight = 168;
  const hudRightEdge = hudRight !== null ? w - hudRight : hudLeft + hudMaxWidth;
  const elevatorLeftEdge = w - edge - elevatorWidth;
  const hudSharesElevatorColumn = hudVisible && hudRightEdge + gap > elevatorLeftEdge;
  const elevatorBottom = Math.max(
    edge,
    rightCornerVisible ? rightReserveHeight + gap : edge,
    hudSharesElevatorColumn ? hudTop + gap : edge,
  );

  return {
    viewportClass: vp,
    hud: {
      leftPx: hudLeft,
      rightPx: hudRight,
      bottomPx: hudBottom,
      maxWidthPx: hudMaxWidth,
      estimatedHeightPx: hudHeight,
    },
    joystick: {
      visible: joystickVisible,
      leftPx: edge,
      bottomPx: joystickBottom,
      sizePx: joystickSize,
    },
    workspaceReopen: {
      rightPx: edge,
      bottomPx: edge,
      widthPx: reopenWidth,
      heightPx: reopenHeight,
    },
    exitWalk: {
      rightPx: edge,
      bottomPx: edge,
      widthPx: exitWalkWidth,
      heightPx: exitWalkHeight,
    },
    proximityPrompt: {
      bottomPx: promptBottom,
      minWidthPx: 230,
      estimatedHeightPx: promptHeight,
    },
    interactionToast: {
      bottomPx: toastBottom,
      estimatedHeightPx: toastHeight,
    },
    elevatorPanel: {
      rightPx: edge,
      bottomPx: elevatorBottom,
      widthPx: elevatorWidth,
      estimatedHeightPx: elevatorHeight,
    },
  };
}

/** Check whether two bottom-anchored bounding boxes overlap in screen coordinates. */
export function rectsOverlap(a: LayoutRect, b: LayoutRect): boolean {
  return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top;
}

export interface OverlayOwnershipInput {
  activeRoomId: string | null;
  hudHidden: boolean;
  workspaceVisible: boolean;
  portalState: PortalTransitionState;
  inTransit: boolean;
  showExplorationChrome: boolean;
  hasNearbyInteractable: boolean;
  hasActiveElevator: boolean;
  hasActiveInteraction: boolean;
  isHomeRoute: boolean;
  homeRoam: boolean;
  isProjectSanctuary: boolean;
  workspaceMode: 'explore' | 'destination' | 'focused';
  coarsePointer: boolean;
  worldFallback: boolean;
}

export interface OverlayOwnershipState {
  portalBlocking: boolean;
  showHud: boolean;
  /** Exclusively owned by SpatialWorldOverlay (zero duplicate button in HUD). */
  showProximityPrompt: boolean;
  /** Exclusively owned by SpatialWorldOverlay (zero duplicate panel in HUD). */
  showElevatorPanel: boolean;
  /** Exclusively owned by SpatialWorldOverlay (zero duplicate toast in HUD). */
  showInteractionToast: boolean;
  /** Exclusively owned by SpatialWorldOverlay. */
  showJoystick: boolean;
  /** Exclusively owned by SpatialWorldOverlay. */
  showExitWalk: boolean;
  /** Exclusively owned by AppLayout. */
  showWorkspaceReopen: boolean;
  /** Read-only status badges permitted inside UniversalRoomHud. */
  showHudInteractableStatus: boolean;
  showHudElevatorStatus: boolean;
  /** Always true: UniversalRoomHud never mounts a competing activation button/panel. */
  hudActivationSuppressed: true;
}

/**
 * Authoritative ownership matrix across all 13 lifecycle states.
 * Guarantees strictly one actionable proximity prompt, one elevator panel,
 * one interaction toast, and clean suppression during workspace/portal states.
 */
export function resolveOverlayOwnership(input: OverlayOwnershipInput): OverlayOwnershipState {
  const portalBlocking =
    input.portalState === 'preparing' ||
    input.portalState === 'approaching' ||
    input.portalState === 'expanding' ||
    input.portalState === 'open';

  const blocked = input.hudHidden || input.workspaceVisible || portalBlocking || input.inTransit;
  const allowWorldOverlays = !blocked && input.showExplorationChrome;

  const showElevatorPanel = !blocked && input.hasActiveElevator;
  const showProximityPrompt = allowWorldOverlays && input.hasNearbyInteractable && !input.hasActiveElevator;
  const showInteractionToast = allowWorldOverlays && input.hasActiveInteraction && !input.hasNearbyInteractable;
  const showJoystick = allowWorldOverlays && input.coarsePointer && !input.worldFallback;
  const showExitWalk = !blocked && input.isHomeRoute && input.homeRoam;
  const showWorkspaceReopen =
    !input.hudHidden &&
    !portalBlocking &&
    input.portalState !== 'collapsing' &&
    input.portalState !== 'returning' &&
    !input.isHomeRoute &&
    !input.isProjectSanctuary &&
    input.workspaceMode === 'explore';

  const showHud = !blocked && Boolean(input.activeRoomId);

  return {
    portalBlocking,
    showHud,
    showProximityPrompt,
    showElevatorPanel,
    showInteractionToast,
    showJoystick,
    showExitWalk,
    showWorkspaceReopen,
    showHudInteractableStatus: showHud && input.hasNearbyInteractable,
    showHudElevatorStatus: showHud && input.hasActiveElevator,
    hudActivationSuppressed: true,
  };
}

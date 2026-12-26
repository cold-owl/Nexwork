/**
 * NOCTURNE — Unified Spatial Transition Manager & Interface Presentation Engine.
 *
 * Pure deterministic TypeScript module (zero React / Three.js / DOM imports)
 * coordinating the 5 semantic transition types across the single persistent 3D world:
 *
 *  Type 1: `environmental` — district / building / major space transitions
 *          respecting real entrances, plazas, and portals (no wall/floor phasing).
 *  Type 2: `unfold`        — workstation / architectural bay unfolds in-room.
 *  Type 3: `display`       — architectural display transforms to reveal live data.
 *  Type 4: `focused`       — focused workspace transition (code/doc/course/task editors).
 *  Type 5: `micro`         — contextual micro-transitions (terminals, floors, ripples).
 */

import type { MasterplanDistrictId } from './nocturneMasterplan';
import type { RoomInterfaceMode } from './nocturneEndpointRegistry';

export type SemanticTransitionType =
  | 'environmental'
  | 'unfold'
  | 'display'
  | 'focused'
  | 'micro';

export type TransitionPhase = 'idle' | 'transitioning' | 'settling' | 'complete';

export type SurfacePresentationMode =
  | 'spatial-3d'
  | 'architectural-display'
  | 'hybrid'
  | 'focused-workspace';

export interface SpatialTransitionPlan {
  id: number;
  type: SemanticTransitionType;
  label: string;
  fromDistrictId: MasterplanDistrictId;
  toDistrictId: MasterplanDistrictId;
  roomId: string | null;
  route: string | null;
  durationMs: number;
  easing: 'architectural' | 'crisp' | 'linear';
  interruptible: boolean;
  respectsPortalGeometry: boolean;
  surfacePresentation: SurfacePresentationMode;
}

export interface SpatialTransitionState {
  phase: TransitionPhase;
  plan: SpatialTransitionPlan | null;
  elapsedMs: number;
  progress: number;
  interrupted: boolean;
}

export interface TransitionPlanRequest {
  id: number;
  type: SemanticTransitionType;
  label: string;
  fromDistrictId: MasterplanDistrictId;
  toDistrictId: MasterplanDistrictId;
  roomId?: string | null;
  route?: string | null;
  reducedMotion?: boolean;
  surfacePresentation?: SurfacePresentationMode;
}

export interface DistrictSpatialTheme {
  districtId: MasterplanDistrictId;
  /** Architectural bay framing identity */
  bayLabel: string;
  /** Spatial presentation hint used by the renderer */
  defaultPresentation: SurfacePresentationMode;
  /** Accent hex matching the physical megabuilding lighting */
  accentHex: string;
  /** Architectural material tone for integrated wall bays */
  surfaceTintDark: string;
  surfaceTintLight: string;
  /** Compact architectural border/hairline descriptor */
  panelPlacement: 'right-bay' | 'wide-pavilion' | 'horizon-deck' | 'split-vault';
}

export const DISTRICT_SPATIAL_THEMES: Record<MasterplanDistrictId, DistrictSpatialTheme> = {
  'central-nexus': {
    districtId: 'central-nexus',
    bayLabel: 'Civic Rotunda',
    defaultPresentation: 'spatial-3d',
    accentHex: '#a855f7',
    surfaceTintDark: 'rgba(13, 12, 24, 0.97)',
    surfaceTintLight: 'rgba(246, 244, 250, 0.98)',
    panelPlacement: 'right-bay',
  },
  'project-district': {
    districtId: 'project-district',
    bayLabel: 'Titanium Pavilion',
    defaultPresentation: 'hybrid',
    accentHex: '#22d3ee',
    surfaceTintDark: 'rgba(10, 17, 26, 0.97)',
    surfaceTintLight: 'rgba(242, 247, 250, 0.98)',
    panelPlacement: 'wide-pavilion',
  },
  'task-court': {
    districtId: 'task-court',
    bayLabel: 'Workflow Citadel',
    defaultPresentation: 'hybrid',
    accentHex: '#8b5cf6',
    surfaceTintDark: 'rgba(14, 12, 25, 0.97)',
    surfaceTintLight: 'rgba(244, 243, 250, 0.98)',
    panelPlacement: 'horizon-deck',
  },
  archive: {
    districtId: 'archive',
    bayLabel: 'Knowledge Library',
    defaultPresentation: 'architectural-display',
    accentHex: '#d97706',
    surfaceTintDark: 'rgba(20, 16, 12, 0.97)',
    surfaceTintLight: 'rgba(249, 246, 240, 0.98)',
    panelPlacement: 'wide-pavilion',
  },
  observatory: {
    districtId: 'observatory',
    bayLabel: 'Horizon Spire',
    defaultPresentation: 'architectural-display',
    accentHex: '#3b82f6',
    surfaceTintDark: 'rgba(11, 15, 26, 0.97)',
    surfaceTintLight: 'rgba(242, 246, 252, 0.98)',
    panelPlacement: 'horizon-deck',
  },
  commons: {
    districtId: 'commons',
    bayLabel: 'Civic Commons',
    defaultPresentation: 'hybrid',
    accentHex: '#f59e0b',
    surfaceTintDark: 'rgba(18, 15, 13, 0.97)',
    surfaceTintLight: 'rgba(248, 245, 241, 0.98)',
    panelPlacement: 'right-bay',
  },
  frontier: {
    districtId: 'frontier',
    bayLabel: 'Competition Arena',
    defaultPresentation: 'hybrid',
    accentHex: '#a855f7',
    surfaceTintDark: 'rgba(12, 11, 24, 0.97)',
    surfaceTintLight: 'rgba(245, 243, 251, 0.98)',
    panelPlacement: 'wide-pavilion',
  },
  exchange: {
    districtId: 'exchange',
    bayLabel: 'Reserve Vault',
    defaultPresentation: 'architectural-display',
    accentHex: '#c4a168',
    surfaceTintDark: 'rgba(16, 15, 15, 0.98)',
    surfaceTintLight: 'rgba(247, 245, 242, 0.98)',
    panelPlacement: 'split-vault',
  },
  'the-academy': {
    districtId: 'the-academy',
    bayLabel: 'University Complex',
    defaultPresentation: 'focused-workspace',
    accentHex: '#8b5cf6',
    surfaceTintDark: 'rgba(13, 13, 24, 0.97)',
    surfaceTintLight: 'rgba(246, 245, 252, 0.98)',
    panelPlacement: 'wide-pavilion',
  },
};

const DEFAULT_DURATIONS_MS: Record<SemanticTransitionType, number> = {
  environmental: 1150,
  unfold: 520,
  display: 420,
  focused: 360,
  micro: 200,
};

export function createInitialTransitionState(): SpatialTransitionState {
  return {
    phase: 'idle',
    plan: null,
    elapsedMs: 0,
    progress: 0,
    interrupted: false,
  };
}

export function resolveSurfacePresentation(params: {
  districtId: MasterplanDistrictId;
  workspaceMode: 'explore' | 'destination' | 'focused';
  isProjectSanctuary: boolean;
  roomInterfaceMode?: RoomInterfaceMode;
  worldFallback?: boolean;
}): SurfacePresentationMode {
  if (params.worldFallback) return 'focused-workspace';
  if (params.workspaceMode === 'explore') return 'spatial-3d';
  if (params.isProjectSanctuary) return 'spatial-3d';
  if (params.workspaceMode === 'focused' || params.roomInterfaceMode === 'focus') {
    return 'focused-workspace';
  }
  return DISTRICT_SPATIAL_THEMES[params.districtId].defaultPresentation;
}

export function classifyTransitionType(params: {
  fromDistrictId: MasterplanDistrictId;
  toDistrictId: MasterplanDistrictId;
  fromWorkspaceMode: 'explore' | 'destination' | 'focused';
  toWorkspaceMode: 'explore' | 'destination' | 'focused';
  sameRoomEntityChange?: boolean;
}): SemanticTransitionType {
  if (params.fromDistrictId !== params.toDistrictId) {
    return 'environmental';
  }
  if (params.toWorkspaceMode === 'focused' && params.fromWorkspaceMode !== 'focused') {
    return 'focused';
  }
  if (params.fromWorkspaceMode === 'explore' && params.toWorkspaceMode === 'destination') {
    return 'unfold';
  }
  if (params.sameRoomEntityChange) {
    return 'display';
  }
  return 'micro';
}

export function planSpatialTransition(req: TransitionPlanRequest): SpatialTransitionState {
  const durationMs = req.reducedMotion ? 0 : DEFAULT_DURATIONS_MS[req.type];
  const easing: SpatialTransitionPlan['easing'] = req.reducedMotion
    ? 'linear'
    : req.type === 'environmental' || req.type === 'unfold'
      ? 'architectural'
      : 'crisp';

  const surfacePresentation =
    req.surfacePresentation ??
    (req.type === 'focused'
      ? 'focused-workspace'
      : DISTRICT_SPATIAL_THEMES[req.toDistrictId].defaultPresentation);

  const plan: SpatialTransitionPlan = {
    id: req.id,
    type: req.type,
    label: req.label,
    fromDistrictId: req.fromDistrictId,
    toDistrictId: req.toDistrictId,
    roomId: req.roomId ?? null,
    route: req.route ?? null,
    durationMs,
    easing,
    interruptible: true,
    respectsPortalGeometry: req.type === 'environmental',
    surfacePresentation,
  };

  if (durationMs === 0) {
    return {
      phase: 'complete',
      plan,
      elapsedMs: 0,
      progress: 1,
      interrupted: false,
    };
  }

  return {
    phase: 'transitioning',
    plan,
    elapsedMs: 0,
    progress: 0,
    interrupted: false,
  };
}

export function stepTransitionState(
  state: SpatialTransitionState,
  dtMs: number,
): SpatialTransitionState {
  if (!state.plan || state.phase === 'idle' || state.phase === 'complete') {
    return state;
  }
  const safeDt = Math.max(0, dtMs);
  const nextElapsed = Math.min(state.plan.durationMs, state.elapsedMs + safeDt);
  const progress = state.plan.durationMs > 0 ? nextElapsed / state.plan.durationMs : 1;
  const phase: TransitionPhase =
    progress >= 1 ? 'complete' : progress >= 0.82 ? 'settling' : 'transitioning';
  return {
    ...state,
    elapsedMs: nextElapsed,
    progress,
    phase,
  };
}

export function interruptTransition(state: SpatialTransitionState): SpatialTransitionState {
  if (!state.plan || state.phase === 'idle' || state.phase === 'complete') {
    return state;
  }
  return {
    ...state,
    phase: 'complete',
    progress: 1,
    elapsedMs: state.plan.durationMs,
    interrupted: true,
  };
}

export function getTransitionTypeLabel(type: SemanticTransitionType): string {
  switch (type) {
    case 'environmental':
      return 'Transit';
    case 'unfold':
      return 'Unfolding';
    case 'display':
      return 'Display';
    case 'focused':
      return 'Focus';
    case 'micro':
      return 'Shift';
  }
}

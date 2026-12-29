/**
 * Draftwork — Explicit Desktop Work <-> World Experience Switch Contract.
 *
 * Pure deterministic module (zero React / DOM / Three.js imports) shared by
 * WorldContext, UnifiedTopBar, AppLayout, and unit tests.
 *
 * Keeps exactly one authoritative route tree and one SpatialWorldCanvas while
 * letting desktop users switch deliberately between Work and World in a single
 * action without losing their current route or work destination.
 */

import { normalizeRouteKey } from './spatialHistory';
import type { WorldViewMode, WorkspaceCompositionMode } from './spatialWorld';

export type ExperienceMode = 'work' | 'world';

export const DEFAULT_WORK_ROUTE = '/discover';
export const LAST_WORK_ROUTE_STORAGE_KEY = 'draftwork.last-work-route.v1';

export interface ExperienceStateInput {
  isHome: boolean;
  viewMode: WorldViewMode;
  workspaceMode: WorkspaceCompositionMode;
  hudHidden?: boolean;
}

/**
 * Determine whether the user is currently viewing the World experience or Work surface.
 */
export function resolveExperienceMode(input: ExperienceStateInput): ExperienceMode {
  if (input.isHome || input.viewMode === 'overview' || input.workspaceMode === 'explore' || input.hudHidden) {
    return 'world';
  }
  return 'work';
}

/**
 * Normalize and validate a candidate Work route (never returns `/`, empty, or external URLs).
 */
export function sanitizeWorkRoute(route: string | null | undefined): string | null {
  if (!route || typeof route !== 'string') return null;
  const trimmed = route.trim();
  if (!trimmed.startsWith('/') || trimmed.startsWith('//')) return null;
  const normalized = normalizeRouteKey(trimmed);
  if (normalized === '/' || !normalized.startsWith('/')) return null;
  return normalized;
}

export interface EnterWorldAction {
  kind: 'already-world' | 'close-portal' | 'cancel-portal' | 'explore-current-route';
  nextViewMode: WorldViewMode;
  nextWorkspaceMode: 'explore';
  /** Saved Work route so returning to Work from `/` restores the user's destination. */
  preservedWorkRoute: string | null;
  /** Saved framed/focused Work composition so returning to Work restores layout preference. */
  preservedWorkspaceMode: Exclude<WorkspaceCompositionMode, 'explore'> | null;
}

export function resolveEnterWorldAction(input: {
  isHome: boolean;
  currentRouteKey: string;
  viewMode: WorldViewMode;
  workspaceMode: WorkspaceCompositionMode;
  portalState: string;
  hudHidden?: boolean;
}): EnterWorldAction {
  const currentWorkRoute = input.isHome ? null : sanitizeWorkRoute(input.currentRouteKey);
  const currentWorkMode: Exclude<WorkspaceCompositionMode, 'explore'> | null =
    !input.isHome && input.workspaceMode !== 'explore' ? input.workspaceMode : null;

  if (input.portalState === 'open') {
    return {
      kind: 'close-portal',
      nextViewMode: input.isHome ? 'overview' : 'district',
      nextWorkspaceMode: 'explore',
      preservedWorkRoute: currentWorkRoute,
      preservedWorkspaceMode: currentWorkMode,
    };
  }

  if (
    input.portalState === 'preparing' ||
    input.portalState === 'approaching' ||
    input.portalState === 'expanding' ||
    input.portalState === 'collapsing' ||
    input.portalState === 'returning'
  ) {
    return {
      kind: 'cancel-portal',
      nextViewMode: input.isHome ? 'overview' : 'district',
      nextWorkspaceMode: 'explore',
      preservedWorkRoute: currentWorkRoute,
      preservedWorkspaceMode: currentWorkMode,
    };
  }

  if (resolveExperienceMode(input) === 'world') {
    return {
      kind: 'already-world',
      nextViewMode: input.isHome ? 'overview' : input.viewMode === 'overview' ? 'overview' : 'district',
      nextWorkspaceMode: 'explore',
      preservedWorkRoute: currentWorkRoute,
      preservedWorkspaceMode: currentWorkMode,
    };
  }

  return {
    kind: 'explore-current-route',
    nextViewMode: input.isHome ? 'overview' : 'district',
    nextWorkspaceMode: 'explore',
    preservedWorkRoute: currentWorkRoute,
    preservedWorkspaceMode: currentWorkMode,
  };
}

export interface OpenWorkAction {
  kind: 'already-work' | 'reveal-current-route' | 'navigate-work-route';
  /** Route to navigate to (only set for `navigate-work-route`). */
  targetRoute: string | null;
  nextViewMode: 'district';
  nextWorkspaceMode: Exclude<WorkspaceCompositionMode, 'explore'>;
}

export function resolveOpenWorkAction(input: {
  isHome: boolean;
  currentRouteKey: string;
  viewMode: WorldViewMode;
  workspaceMode: WorkspaceCompositionMode;
  hudHidden?: boolean;
  lastWorkRoute: string | null;
  lastWorkWorkspaceMode: Exclude<WorkspaceCompositionMode, 'explore'>;
}): OpenWorkAction {
  const preferredMode: Exclude<WorkspaceCompositionMode, 'explore'> =
    input.workspaceMode === 'focused' || input.lastWorkWorkspaceMode === 'focused'
      ? 'focused'
      : 'destination';

  if (input.isHome) {
    const targetRoute = sanitizeWorkRoute(input.lastWorkRoute) ?? DEFAULT_WORK_ROUTE;
    return {
      kind: 'navigate-work-route',
      targetRoute,
      nextViewMode: 'district',
      nextWorkspaceMode: preferredMode,
    };
  }

  if (resolveExperienceMode(input) === 'work') {
    return {
      kind: 'already-work',
      targetRoute: null,
      nextViewMode: 'district',
      nextWorkspaceMode: input.workspaceMode === 'focused' ? 'focused' : 'destination',
    };
  }

  return {
    kind: 'reveal-current-route',
    targetRoute: null,
    nextViewMode: 'district',
    nextWorkspaceMode: preferredMode,
  };
}

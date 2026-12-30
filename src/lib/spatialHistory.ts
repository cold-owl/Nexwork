/**
 * NOCTURNE — Browser-History-Aligned Spatial History & Context Restoration (Phase 5).
 *
 * Pure deterministic module (zero React / DOM / Three.js imports) so history
 * synchronization, query-distinct destinations, POP/PUSH/REPLACE semantics,
 * and previous-context delta resolution are unit-tested via `node:test`.
 *
 * Single source of truth invariant:
 *   Browser history (`window.history.state.idx` + React Router `useNavigationType()`)
 *   owns the ordered stack. This ledger only annotates real visited browser history
 *   slots with their spatial metadata (`roomId`, `districtId`, `workspaceMode`,
 *   `viewMode`, `intent`) — it NEVER maintains a competing return stack and NEVER
 *   pushes an exited route onto history during browser Back/Forward (`POP`).
 */

import type { MasterplanDistrictId } from './nocturneMasterplan';
import { resolveEndpointRoomForUrl } from './nocturneEndpointRegistry';
import type { NavigationIntent, SpatialLocation } from './spatialLocation';
import type { WorldDistrictId, WorldViewMode, WorkspaceCompositionMode } from './spatialWorld';

export type RouterNavigationType = 'POP' | 'PUSH' | 'REPLACE';

export interface SpatialHistoryEntry {
  idx: number;
  /** React Router's stable key for this browser-history slot (when available). */
  historyKey?: string;
  route: string;
  pathname: string;
  search: string;
  districtId: WorldDistrictId;
  masterplanDistrictId: MasterplanDistrictId;
  buildingId: string;
  roomId: string;
  label: string;
  workspaceMode: WorkspaceCompositionMode;
  viewMode: WorldViewMode;
  intent: NavigationIntent;
}

export interface SpatialHistoryState {
  entries: SpatialHistoryEntry[];
  currentIdx: number;
}

/** Tab-scoped cache for restoring spatial metadata across a document reload. */
export const SPATIAL_HISTORY_STORAGE_KEY = 'nexwork.spatial-history.v1';

export interface PreviousSpatialContext extends SpatialHistoryEntry {
  /** Negative relative offset passed directly to React Router `navigate(delta)`. */
  delta: number;
}

export function readBrowserHistoryIdx(historyState: unknown): number | null {
  if (!historyState || typeof historyState !== 'object') return null;
  const idx = (historyState as { idx?: unknown }).idx;
  return typeof idx === 'number' && Number.isInteger(idx) && idx >= 0 ? idx : null;
}

export function readBrowserHistoryKey(historyState: unknown): string | null {
  if (!historyState || typeof historyState !== 'object') return null;
  const key = (historyState as { key?: unknown }).key;
  return typeof key === 'string' && key.length > 0 ? key : null;
}

export function normalizeRouteKey(route: string): string {
  const raw = (route || '/').trim();
  const hashIdx = raw.indexOf('#');
  const noHash = hashIdx >= 0 ? raw.slice(0, hashIdx) : raw;
  const qIdx = noHash.indexOf('?');
  const rawPath = qIdx >= 0 ? noHash.slice(0, qIdx) : noHash;
  const rawSearch = qIdx >= 0 ? noHash.slice(qIdx + 1) : '';
  const prefixed = rawPath.startsWith('/') ? rawPath : `/${rawPath}`;
  const pathname = prefixed.length > 1 ? prefixed.replace(/\/+$/, '') : '/';
  if (!rawSearch) return pathname;
  const params = new URLSearchParams(rawSearch);
  const sorted = new URLSearchParams();
  for (const key of [...new Set(params.keys())].sort()) {
    for (const val of params.getAll(key)) {
      sorted.append(key, val);
    }
  }
  const qs = sorted.toString();
  return qs ? `${pathname}?${qs}` : pathname;
}

export function isDistinctHistoryDestination(
  a: Pick<SpatialHistoryEntry, 'pathname' | 'roomId'>,
  b: Pick<SpatialHistoryEntry, 'pathname' | 'roomId'>,
): boolean {
  return a.pathname.toLowerCase() !== b.pathname.toLowerCase() || a.roomId !== b.roomId;
}

export function buildSpatialHistoryLabel(
  location: SpatialLocation,
  projectName?: string | null,
): string {
  if (location.isHome) return 'Home';
  if (location.isProjectSanctuary && location.projectSlug) {
    let decoded = location.projectSlug;
    try {
      decoded = decodeURIComponent(location.projectSlug);
    } catch {
      decoded = location.projectSlug;
    }
    const baseName = projectName?.trim() || decoded.replaceAll('-', ' ');
    if (location.projectTab && location.projectTab !== 'overview') {
      return `${baseName} · ${location.room.label}`;
    }
    return baseName;
  }
  return location.room.label || location.place.label;
}

export function createInitialSpatialHistory(entry: SpatialHistoryEntry): SpatialHistoryState {
  return {
    entries: [{ ...entry }],
    currentIdx: entry.idx,
  };
}

function isStoredSpatialHistoryEntry(value: unknown): value is SpatialHistoryEntry {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const entry = value as Record<string, unknown>;
  return (
    typeof entry.idx === 'number' && Number.isInteger(entry.idx) && entry.idx >= 0 &&
    (entry.historyKey === undefined || typeof entry.historyKey === 'string') &&
    typeof entry.route === 'string' &&
    typeof entry.pathname === 'string' &&
    typeof entry.search === 'string' &&
    typeof entry.districtId === 'string' &&
    typeof entry.masterplanDistrictId === 'string' &&
    typeof entry.buildingId === 'string' &&
    typeof entry.roomId === 'string' &&
    typeof entry.label === 'string' &&
    (entry.workspaceMode === 'explore' || entry.workspaceMode === 'destination' || entry.workspaceMode === 'focused') &&
    (entry.viewMode === 'overview' || entry.viewMode === 'district') &&
    (entry.intent === 'direct' || entry.intent === 'in-app' || entry.intent === 'world-travel' || entry.intent === 'portal')
  );
}

/**
 * Restore the tab's spatial ledger only when its active slot matches the current
 * browser history index and route. If both sides expose a React Router key, it
 * must match too; this prevents a stale tab cache from hijacking a new entry.
 * The current slot and its nearest predecessors are retained when trimming.
 */
export function restoreSpatialHistory(
  serialized: string | null,
  currentEntry: SpatialHistoryEntry,
  maxEntries = 60,
): SpatialHistoryState {
  const fallback = () => createInitialSpatialHistory(currentEntry);
  if (!serialized) return fallback();

  let parsed: unknown;
  try {
    parsed = JSON.parse(serialized);
  } catch {
    return fallback();
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return fallback();
  const rawEntries = (parsed as { entries?: unknown }).entries;
  if (!Array.isArray(rawEntries)) return fallback();

  const byIndex = new Map<number, SpatialHistoryEntry>();
  for (const candidate of rawEntries) {
    if (isStoredSpatialHistoryEntry(candidate)) byIndex.set(candidate.idx, { ...candidate });
  }
  const entries = [...byIndex.values()].sort((a, b) => a.idx - b.idx);
  const currentPosition = entries.findIndex(
    (entry) =>
      entry.idx === currentEntry.idx &&
      normalizeRouteKey(entry.route) === normalizeRouteKey(currentEntry.route) &&
      !(entry.historyKey && currentEntry.historyKey && entry.historyKey !== currentEntry.historyKey),
  );
  if (currentPosition < 0) return fallback();

  const limit = Math.max(1, Math.floor(maxEntries) || 60);
  const start = Math.max(0, currentPosition - limit + 1);
  const retained = entries.slice(start, start + limit).map((entry) =>
    entry.idx === currentEntry.idx
      ? { ...entry, historyKey: currentEntry.historyKey ?? entry.historyKey }
      : entry,
  );
  return { entries: retained, currentIdx: currentEntry.idx };
}

function upsertSortedEntry(
  entries: readonly SpatialHistoryEntry[],
  nextEntry: SpatialHistoryEntry,
): SpatialHistoryEntry[] {
  const filtered = entries.filter((e) => e.idx !== nextEntry.idx);
  filtered.push({ ...nextEntry });
  filtered.sort((a, b) => a.idx - b.idx);
  return filtered;
}

/**
 * Synchronize the browser-history-indexed spatial ledger on every React Router location commit.
 * - `PUSH`: drops forward branch (`e.idx >= entry.idx`) and appends the new entry.
 * - `REPLACE`: overwrites the entry at `entry.idx` while preserving forward history.
 * - `POP` (browser Back/Forward): never pushes the exited route; restores saved spatial state
 *   when returning to a previously recorded matching URL slot.
 */
export function applyNavigationToHistory(
  state: SpatialHistoryState,
  entry: SpatialHistoryEntry,
  navigationType: RouterNavigationType,
  maxEntries = 60,
): { state: SpatialHistoryState; restoredEntry: SpatialHistoryEntry | null } {
  if (navigationType === 'PUSH') {
    const truncated = state.entries.filter((e) => e.idx < entry.idx);
    const merged = [...truncated, { ...entry }];
    const bounded = merged.length > maxEntries ? merged.slice(merged.length - maxEntries) : merged;
    return {
      state: {
        entries: bounded,
        currentIdx: entry.idx,
      },
      restoredEntry: null,
    };
  }

  if (navigationType === 'REPLACE') {
    const merged = upsertSortedEntry(state.entries, entry);
    const bounded = merged.length > maxEntries ? merged.slice(merged.length - maxEntries) : merged;
    return {
      state: {
        entries: bounded,
        currentIdx: entry.idx,
      },
      restoredEntry: null,
    };
  }

  // POP (browser Back / Forward)
  const existing = state.entries.find((e) => e.idx === entry.idx) ?? null;
  if (existing && normalizeRouteKey(existing.route) === normalizeRouteKey(entry.route)) {
    return {
      state: {
        entries: state.entries,
        currentIdx: entry.idx,
      },
      restoredEntry: { ...existing },
    };
  }

  // Returning into a pre-reload / unrecorded slot: annotate without discarding forward entries.
  const merged = upsertSortedEntry(state.entries, entry);
  const bounded = merged.length > maxEntries ? merged.slice(merged.length - maxEntries) : merged;
  return {
    state: {
      entries: bounded,
      currentIdx: entry.idx,
    },
    restoredEntry: null,
  };
}

/**
 * Update the current history slot's spatial metadata in place (e.g. when closing a portal,
 * opening a workspace, toggling Focus mode, or loading a project's real display name).
 */
export function updateCurrentHistoryEntryState(
  state: SpatialHistoryState,
  patch: Partial<
    Pick<
      SpatialHistoryEntry,
      'workspaceMode' | 'viewMode' | 'intent' | 'label' | 'roomId' | 'buildingId' | 'masterplanDistrictId'
    >
  >,
): SpatialHistoryState {
  const idx = state.entries.findIndex((e) => e.idx === state.currentIdx);
  if (idx === -1) return state;
  const current = state.entries[idx];
  const updated: SpatialHistoryEntry = {
    ...current,
    ...patch,
  };
  if (
    updated.workspaceMode === current.workspaceMode &&
    updated.viewMode === current.viewMode &&
    updated.intent === current.intent &&
    updated.label === current.label &&
    updated.roomId === current.roomId &&
    updated.buildingId === current.buildingId &&
    updated.masterplanDistrictId === current.masterplanDistrictId
  ) {
    return state;
  }
  const entries = state.entries.slice();
  entries[idx] = updated;
  return {
    ...state,
    entries,
  };
}

/**
 * Resolve the nearest preceding distinct destination in the browser history stack,
 * returning its exact negative step `delta` for `navigate(delta)`.
 * Returns `null` on direct URL loads or when no distinct prior history entry exists.
 */
export function getPreviousSpatialContext(
  state: SpatialHistoryState,
): PreviousSpatialContext | null {
  const current = state.entries.find((e) => e.idx === state.currentIdx);
  if (!current) return null;

  for (let i = state.entries.length - 1; i >= 0; i--) {
    const candidate = state.entries[i];
    if (candidate.idx >= state.currentIdx) continue;
    if (isDistinctHistoryDestination(candidate, current)) {
      return {
        ...candidate,
        delta: candidate.idx - state.currentIdx,
      };
    }
  }
  return null;
}

/**
 * Determine whether a newly committed route matches a pending navigation intent,
 * honoring query parameters when the target route includes them.
 */
export function matchesPendingIntentTarget(
  pendingTargetRoute: string | undefined,
  actualRouteKey: string,
  actualPathname: string,
): boolean {
  if (!pendingTargetRoute) return true;
  const normalizedTarget = normalizeRouteKey(pendingTargetRoute);
  const normalizedActual = normalizeRouteKey(actualRouteKey);
  if (normalizedTarget.includes('?')) {
    return normalizedTarget === normalizedActual;
  }
  const actualPathNorm = normalizeRouteKey(actualPathname);
  if (normalizedTarget !== actualPathNorm) return false;
  if (!normalizedActual.includes('?')) return true;

  // Bare pathname intent matches content-only queries (e.g. /discover?q=rust),
  // but must NOT hijack room-selecting query variants (e.g. /wallet?section=gaming
  // or /discover?view=roadmap) that target a different canonical room.
  const actualQuery = normalizedActual.slice(normalizedActual.indexOf('?'));
  const targetRoom = resolveEndpointRoomForUrl(normalizedTarget, '');
  const actualRoom = resolveEndpointRoomForUrl(actualPathNorm, actualQuery);
  return targetRoom.roomId === actualRoom.roomId;
}

/**
 * NOCTURNE Phase 2 — Pure Unified Room UX & Real Observatory Aggregations.
 *
 * Pure TypeScript module (zero React / DOM / Three.js imports) so all state
 * rules, sibling room stepping, recent-room history, and Observatory summary
 * calculations are deterministically unit-testable via `node:test`.
 */

import {
  NOCTURNE_ENDPOINT_ROOMS,
  getEndpointRoomByRoomId,
  getEndpointRoomsByDistrict,
  type SpatialEndpointRoom,
} from './nocturneEndpointRegistry';
import type { ProjectSummary } from '../types/domain';

export const RECENT_ROOMS_STORAGE_KEY = 'nocturne:recent-rooms:v1';
export const MAX_RECENT_ROOMS = 6;

export function parseRecentRoomIds(raw: string | null | undefined): string[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const seen = new Set<string>();
    const out: string[] = [];
    for (const item of parsed) {
      if (typeof item !== 'string') continue;
      if (seen.has(item)) continue;
      if (!getEndpointRoomByRoomId(item)) continue;
      seen.add(item);
      out.push(item);
      if (out.length >= MAX_RECENT_ROOMS) break;
    }
    return out;
  } catch {
    return [];
  }
}

export function recordRecentRoomId(current: readonly string[], roomId: string): string[] {
  if (!getEndpointRoomByRoomId(roomId)) return [...current];
  return [roomId, ...current.filter((id) => id !== roomId)].slice(0, MAX_RECENT_ROOMS);
}

export function resolveRecentRooms(ids: readonly string[]): SpatialEndpointRoom[] {
  const out: SpatialEndpointRoom[] = [];
  for (const id of ids) {
    const room = getEndpointRoomByRoomId(id);
    if (room) out.push(room);
  }
  return out;
}

/**
 * Returns all dedicated rooms inside the same megabuilding ordered by floor
 * then room declaration order, powering seamless in-building room switching.
 */
export function getSiblingRoomsInBuilding(roomId: string): SpatialEndpointRoom[] {
  const room = getEndpointRoomByRoomId(roomId);
  if (!room) return [];
  return getEndpointRoomsByDistrict(room.districtId)
    .slice()
    .sort((a, b) => a.floorIndex - b.floorIndex);
}

/**
 * Steps forward (+1) or backward (-1) across sibling rooms inside the same building,
 * wrapping cleanly around the ends.
 */
export function resolveAdjacentSiblingRoom(
  roomId: string,
  direction: 1 | -1,
): SpatialEndpointRoom | null {
  const siblings = getSiblingRoomsInBuilding(roomId);
  if (siblings.length <= 1) return null;
  const idx = siblings.findIndex((r) => r.roomId === roomId);
  if (idx === -1) return siblings[0] ?? null;
  const nextIdx = (idx + direction + siblings.length) % siblings.length;
  return siblings[nextIdx] ?? null;
}

/**
 * Computes the next layered step for Escape inside Nocturne's unified shell:
 * overlay -> close overlay; focused workspace -> split; split -> world; home roam -> overview.
 */
export function resolveEscapeAction(state: {
  overlayOpen: boolean;
  workspaceVisible: boolean;
  workspaceMode: 'explore' | 'destination' | 'focused';
  homeRoam: boolean;
  isHomeRoute: boolean;
}): 'close-overlay' | 'to-split' | 'to-world' | 'to-home-overview' | 'none' {
  if (state.overlayOpen) return 'close-overlay';
  if (state.workspaceVisible && state.workspaceMode === 'focused') return 'to-split';
  if (state.workspaceVisible && state.workspaceMode === 'destination') return 'to-world';
  if (state.isHomeRoute && state.homeRoam) return 'to-home-overview';
  return 'none';
}

export type ObservatoryMaturityBucket = 'idea' | 'active' | 'established' | 'other';

export interface ObservatoryCategoryRow {
  category: string;
  projectCount: number;
  openTasks: number;
}

export interface ObservatorySummary {
  totalProjects: number;
  totalOpenTasks: number;
  totalContributors: number;
  maturity: Record<ObservatoryMaturityBucket, number>;
  categories: ObservatoryCategoryRow[];
  /** Explicit honesty flag: backend does not yet persist historical velocity snapshots */
  historicalVelocityAvailable: false;
}

export function normalizeMaturityBucket(value: unknown): ObservatoryMaturityBucket {
  const s = String(value ?? '').trim().toLowerCase();
  if (s === 'idea' || s === 'concept' || s === '1') return 'idea';
  if (s === 'active' || s === 'building' || s === '2' || s === '3') return 'active';
  if (s === 'established' || s === 'mature' || s === 'production' || s === '4' || s === '5') return 'established';
  return 'other';
}

/**
 * Computes 100% real cross-project Observatory totals from live `/api/projects`
 * records without inventing synthetic velocity curves or placeholder progress.
 */
export function computeObservatorySummary(projects: readonly ProjectSummary[]): ObservatorySummary {
  const maturity: Record<ObservatoryMaturityBucket, number> = {
    idea: 0,
    active: 0,
    established: 0,
    other: 0,
  };
  let totalOpenTasks = 0;
  let totalContributors = 0;
  const catMap = new Map<string, ObservatoryCategoryRow>();

  for (const p of projects) {
    const bucket = normalizeMaturityBucket(p.maturityLevel);
    maturity[bucket] += 1;

    const open = Number.isFinite(Number(p.openTaskCount)) ? Math.max(0, Math.round(Number(p.openTaskCount))) : 0;
    const contributors = Number.isFinite(Number(p.contributorCount))
      ? Math.max(0, Math.round(Number(p.contributorCount)))
      : 0;
    totalOpenTasks += open;
    totalContributors += contributors;

    const cat = (p.category || 'Uncategorized').trim() || 'Uncategorized';
    const existing = catMap.get(cat);
    if (existing) {
      existing.projectCount += 1;
      existing.openTasks += open;
    } else {
      catMap.set(cat, { category: cat, projectCount: 1, openTasks: open });
    }
  }

  const categories = Array.from(catMap.values()).sort(
    (a, b) => b.openTasks - a.openTasks || b.projectCount - a.projectCount || a.category.localeCompare(b.category),
  );

  return {
    totalProjects: projects.length,
    totalOpenTasks,
    totalContributors,
    maturity,
    categories,
    historicalVelocityAvailable: false,
  };
}

export function getMaturityLabel(bucket: ObservatoryMaturityBucket): string {
  switch (bucket) {
    case 'idea':
      return 'Idea';
    case 'active':
      return 'Active';
    case 'established':
      return 'Established';
    default:
      return 'Unspecified';
  }
}

export function getMaturityProgressPercent(bucket: ObservatoryMaturityBucket): number {
  switch (bucket) {
    case 'established':
      return 100;
    case 'active':
      return 62;
    case 'idea':
      return 28;
    default:
      return 15;
  }
}

export function getAllEndpointRoomCount(): number {
  return NOCTURNE_ENDPOINT_ROOMS.length;
}

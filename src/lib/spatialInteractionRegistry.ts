/**
 * NOCTURNE — Unified Spatial Interaction Registry.
 *
 * Pure TypeScript single source of truth (zero React / Three.js / DOM imports)
 * registering every REAL interactive object in the 3D world:
 * - Dedicated room workstations (all 78 endpoint rooms)
 * - Physical building doors, elevator call panels & transit station terminals
 * - Maglev & PRT pod boarding zones
 * - Project Sanctuary architectural zones
 *
 * Zero decorative fake interactables: every registered record links to a real
 * route, mechanical door/elevator/transit control, or live domain entity.
 */

import type { MasterplanDistrictId } from './nocturneMasterplan';
import {
  DISTRICT_BUILDING_INFO,
  NOCTURNE_ENDPOINT_ROOMS,
  computeRoomBoundsInBuilding,
  getConcreteNavigationRoute,
  type SpatialEndpointRoom,
} from './nocturneEndpointRegistry';
import { MEGABUILDING_SPECS } from './nocturneBuildingSpecs';
import { MAGLEV_STATIONS, PRT_POD_STOPS } from './nocturneTransit';

export type InteractionVisualState =
  | 'idle'
  | 'hover'
  | 'focus'
  | 'selected'
  | 'activated'
  | 'loading'
  | 'completed'
  | 'disabled'
  | 'error';

export type SpatialInteractableType =
  | 'portal'
  | 'workstation'
  | 'display'
  | 'door'
  | 'elevator-call'
  | 'transit-terminal'
  | 'maglev-board'
  | 'pod-board'
  | 'sanctuary-zone';

export type SpatialActivationMode = 'click-or-interact' | 'proximity-e' | 'direct-click' | 'command';

export interface SpatialRegistryEntry {
  id: string;
  type: SpatialInteractableType;
  label: string;
  subtitle: string;
  actionLabel: string;
  districtId: MasterplanDistrictId;
  buildingId: string | null;
  roomId: string | null;
  floorIndex: number;
  /** Canonical world position in metres (when placed physically inside the 3D world) */
  worldPos: { x: number; y: number; z: number } | null;
  /** Real application route activated by this object, if any */
  route: string | null;
  /** Mechanical control identifiers when applicable */
  doorId?: string;
  elevatorId?: string;
  targetFloor?: number;
  stationId?: string;
  /** Permissions & domain isolation metadata */
  requiresAuth: boolean;
  economyBoundary: SpatialEndpointRoom['economyBoundary'] | null;
  /** Activation rules & ergonomic reach */
  activationMode: SpatialActivationMode;
  reachM: number;
  /** Screen-reader & keyboard accessible description */
  accessibilityLabel: string;
  /** Default visual feedback state */
  defaultState: InteractionVisualState;
}

export interface InteractionPermissionContext {
  isAuthenticated: boolean;
  platformRole?: 'user' | 'moderator' | 'admin';
  isActiveProjectMember?: boolean;
}

export interface InteractionActivationResult {
  allowed: boolean;
  reason?: string;
  visualState: InteractionVisualState;
}

let cachedRegistry: readonly SpatialRegistryEntry[] | null = null;
let cachedById: Map<string, SpatialRegistryEntry> | null = null;

function buildAllEntries(): SpatialRegistryEntry[] {
  const entries: SpatialRegistryEntry[] = [];
  const seenIds = new Set<string>();

  const pushUnique = (entry: SpatialRegistryEntry) => {
    if (seenIds.has(entry.id)) return;
    seenIds.add(entry.id);
    entries.push(entry);
  };

  // 1. All 78 dedicated endpoint room workstations
  for (const room of NOCTURNE_ENDPOINT_ROOMS) {
    const spec = MEGABUILDING_SPECS.find((b) => b.districtId === room.districtId);
    let worldPos: { x: number; y: number; z: number } | null = null;
    if (spec) {
      const bounds = computeRoomBoundsInBuilding(
        room,
        spec.widthM,
        spec.depthM,
        spec.atriumWidthM,
        spec.atriumDepthM,
        spec.wallThicknessM,
      );
      const floorY = spec.floors[room.floorIndex]?.elevationY ?? 0;
      worldPos = {
        x: spec.worldCenterX + bounds.workstationX,
        y: floorY + 1.25,
        z: spec.worldCenterZ + bounds.workstationZ,
      };
    }
    const route = getConcreteNavigationRoute(room);
    pushUnique({
      id: `ws:${room.roomId}`,
      type: 'workstation',
      label: room.workstationLabel,
      subtitle: `${room.roomName} · ${room.floorLabel}`,
      actionLabel: room.workstationActionLabel,
      districtId: room.districtId,
      buildingId: room.buildingId,
      roomId: room.roomId,
      floorIndex: room.floorIndex,
      worldPos,
      route,
      requiresAuth: Boolean(room.requiresAuth),
      economyBoundary: room.economyBoundary ?? null,
      activationMode: 'click-or-interact',
      reachM: 5.2,
      accessibilityLabel: `${room.workstationLabel} in ${room.roomName} (${room.buildingName}, ${room.floorLabel}). Action: ${room.workstationActionLabel}.`,
      defaultState: 'idle',
    });
  }

  // 2. All physical building interactables (doors, elevators, signage displays)
  for (const spec of MEGABUILDING_SPECS) {
    const info = DISTRICT_BUILDING_INFO[spec.districtId];
    for (const item of spec.interactables) {
      const mappedType: SpatialInteractableType =
        item.kind === 'door'
          ? 'door'
          : item.kind === 'elevator-call'
            ? 'elevator-call'
            : item.kind === 'display'
              ? 'display'
              : item.kind === 'route-portal'
                ? 'portal'
                : 'workstation';

      pushUnique({
        id: item.id,
        type: mappedType,
        label: item.label,
        subtitle: item.subtitle ?? `${spec.name} · L${item.floorIndex + 1}`,
        actionLabel: item.actionLabel,
        districtId: spec.districtId,
        buildingId: info.buildingId,
        roomId: item.roomId ?? null,
        floorIndex: item.floorIndex,
        worldPos: {
          x: spec.worldCenterX + item.localX,
          y: item.localY,
          z: spec.worldCenterZ + item.localZ,
        },
        route: item.route ?? null,
        doorId: item.doorId,
        elevatorId: item.elevatorId,
        targetFloor: item.targetFloor,
        requiresAuth: false,
        economyBoundary: null,
        activationMode: mappedType === 'door' ? 'proximity-e' : 'click-or-interact',
        reachM: mappedType === 'door' ? 7.5 : 4.8,
        accessibilityLabel: `${item.label}. ${item.actionLabel}.`,
        defaultState: 'idle',
      });
    }
  }

  // 3. Physical transit stations (terminals + boarding platforms)
  for (const st of MAGLEV_STATIONS) {
    pushUnique({
      id: `transit-terminal:${st.id}`,
      type: 'transit-terminal',
      label: `${st.shortName} Terminal`,
      subtitle: `${st.name} · Maglev Platform L2`,
      actionLabel: 'Open departures board',
      districtId: st.districtId,
      buildingId: null,
      roomId: null,
      floorIndex: 2,
      worldPos: { x: st.platformSpawn.x, y: st.platformSpawn.y + 1.4, z: st.platformSpawn.z },
      route: null,
      stationId: st.id,
      requiresAuth: false,
      economyBoundary: null,
      activationMode: 'click-or-interact',
      reachM: 5.5,
      accessibilityLabel: `${st.name} transit terminal. Open live departures board.`,
      defaultState: 'idle',
    });
  }

  for (const pod of PRT_POD_STOPS) {
    const st = MAGLEV_STATIONS.find((s) => s.id === pod.stationId);
    if (!st) continue;
    pushUnique({
      id: `pod-stop:${pod.id}`,
      type: 'pod-board',
      label: `${st.shortName} PRT Pod Dock`,
      subtitle: 'Plaza-level direct rapid transit pod',
      actionLabel: 'Board rapid transit pod',
      districtId: st.districtId,
      buildingId: null,
      roomId: null,
      floorIndex: 0,
      worldPos: { x: pod.x, y: 1.4, z: pod.z },
      route: null,
      stationId: st.id,
      requiresAuth: false,
      economyBoundary: null,
      activationMode: 'click-or-interact',
      reachM: 5.0,
      accessibilityLabel: `${st.shortName} rapid transit pod dock. Board direct pod.`,
      defaultState: 'idle',
    });
  }

  // 4. Project Sanctuary spatial zone anchors
  const sanctuaryZones: Array<{ id: string; label: string; subtitle: string; route: string }> = [
    { id: 'sanctuary:core', label: 'Project Core', subtitle: 'Central project sanctuary & status', route: '/projects/:slug' },
    { id: 'sanctuary:tasks', label: 'Task Court', subtitle: 'Interactive 4-region task amphitheater', route: '/projects/:slug?tab=tasks' },
    { id: 'sanctuary:roadmap', label: 'Roadmap Archway', subtitle: 'Milestones & linked deliverables', route: '/projects/:slug?tab=roadmap' },
    { id: 'sanctuary:knowledge', label: 'Knowledge Gallery', subtitle: 'Markdown docs & technical specs', route: '/projects/:slug?tab=knowledge' },
    { id: 'sanctuary:team', label: 'Team Pylons', subtitle: 'Active contributors & roles', route: '/projects/:slug?tab=team' },
  ];
  for (const z of sanctuaryZones) {
    pushUnique({
      id: z.id,
      type: 'sanctuary-zone',
      label: z.label,
      subtitle: z.subtitle,
      actionLabel: `Focus ${z.label}`,
      districtId: 'project-district',
      buildingId: 'bldg-project-district',
      roomId: null,
      floorIndex: 1,
      worldPos: null,
      route: z.route,
      requiresAuth: false,
      economyBoundary: null,
      activationMode: 'direct-click',
      reachM: 120,
      accessibilityLabel: `${z.label} sanctuary sector. ${z.subtitle}.`,
      defaultState: 'idle',
    });
  }

  return entries;
}

export function getSpatialInteractionRegistry(): readonly SpatialRegistryEntry[] {
  if (!cachedRegistry) {
    cachedRegistry = buildAllEntries();
    cachedById = new Map(cachedRegistry.map((e) => [e.id, e]));
  }
  return cachedRegistry;
}

export function getRegistryEntryById(id: string): SpatialRegistryEntry | undefined {
  if (!cachedById) {
    getSpatialInteractionRegistry();
  }
  return cachedById?.get(id);
}

export function getInteractablesByDistrict(districtId: MasterplanDistrictId): SpatialRegistryEntry[] {
  return getSpatialInteractionRegistry().filter((e) => e.districtId === districtId);
}

export function getInteractablesByRoom(roomId: string): SpatialRegistryEntry[] {
  return getSpatialInteractionRegistry().filter((e) => e.roomId === roomId);
}

export function canActivateRegistryEntry(
  entry: SpatialRegistryEntry,
  ctx: InteractionPermissionContext,
): InteractionActivationResult {
  if (entry.requiresAuth && !ctx.isAuthenticated) {
    return {
      allowed: false,
      reason: 'Sign in required to access this workspace.',
      visualState: 'disabled',
    };
  }
  if (entry.route === '/admin' && ctx.platformRole !== 'admin' && ctx.platformRole !== 'moderator') {
    return {
      allowed: false,
      reason: 'Moderator or administrator permissions required.',
      visualState: 'disabled',
    };
  }
  return {
    allowed: true,
    visualState: 'idle',
  };
}

export function resolveInteractionVisualState(params: {
  hovered: boolean;
  selected: boolean;
  focused: boolean;
  loading?: boolean;
  completed?: boolean;
  error?: boolean;
  disabled?: boolean;
}): InteractionVisualState {
  if (params.error) return 'error';
  if (params.disabled) return 'disabled';
  if (params.loading) return 'loading';
  if (params.completed) return 'completed';
  if (params.selected) return 'selected';
  if (params.focused) return 'focus';
  if (params.hovered) return 'hover';
  return 'idle';
}

export function formatEconomyBoundaryLabel(
  boundary: SpatialEndpointRoom['economyBoundary'] | null,
): string | null {
  switch (boundary) {
    case 'dp-spendable':
      return 'DP Ledger · Non-Cash Points';
    case 'pr-non-spendable':
      return 'Reputation · Non-Spendable PR';
    case 'gaming-xp':
      return 'Gaming XP · Arena Isolated';
    case 'nysor-rank':
      return 'Nysor Rank · Progression Only';
    case 'commerce-real-money':
      return 'Commerce · Separate Currency';
    default:
      return null;
  }
}

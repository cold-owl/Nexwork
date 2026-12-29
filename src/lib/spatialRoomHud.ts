/**
 * NOCTURNE / NEXWORK — Universal Spatial Room HUD Contract (Phase 1).
 *
 * Pure TypeScript contract & registry module (zero React / Three.js / DOM imports).
 *
 * Architectural boundaries:
 * - Single source of truth for room HUD metadata is derived 1:1 from
 *   `NOCTURNE_ENDPOINT_ROOMS` (ALL 79 registered rooms, including open concourse rooms).
 * - Physical wall display anchors remain owned by `WORLD_DISPLAY_REGISTRY` (78 rooms)
 *   and are referenced strictly by `displayId | null` without duplication.
 * - Zero hardcoded per-room-ID configurations: every presentation mode, contextual
 *   action set, and indicator set derives strictly from shared room metadata
 *   (`roomArchetype`, `interfaceMode`, `lightingMood`, `districtId`, `requiresAuth`,
 *   `economyBoundary`, route parameterization, and display presence).
 * - The HUD layer is strictly distinct from both the physical wall display and the
 *   React workspace portal surface.
 */

import {
  DISTRICT_BUILDING_INFO,
  NOCTURNE_ENDPOINT_ROOMS,
  getConcreteNavigationRoute,
  type RoomArchetype,
  type RoomInterfaceMode,
  type RoomLightingMood,
  type SpatialEndpointRoom,
} from './nocturneEndpointRegistry';
import type { MasterplanDistrictId } from './nocturneMasterplan';
import {
  WORLD_DISPLAY_REGISTRY,
  getWorldDisplayForRoom,
  type WorldDisplayType,
} from './worldDisplayRegistry';
import {
  ROOM_CAMERA_PRESET_ORDER,
  ROOM_CAMERA_PRESET_SHORT_LABELS,
  type RoomCameraPresetId,
} from './nocturneCameraPresets';
import { MEGABUILDING_SPECS } from './nocturneBuildingSpecs';
import type {
  CameraStateSnapshot,
  ElevatorHudState,
  NearbyInteractableSnapshot,
  NocturneOrientationSnapshot,
  SpatialInteractionStateSnapshot,
} from './nocturneEvents';
import type { PortalTransitionState } from './portalTransitionController';
import type { WorldDisplayInteractionState } from './worldDisplayController';

/**
 * Architectural HUD classification derived strictly from shared room metadata.
 * Open concourse spaces (no wall display anchor / explore mode) receive a
 * dedicated `'concourse-hud'` rather than an enclosed-room HUD or omission.
 */
export type RoomHudPresentationMode =
  | 'concourse-hud'
  | 'sanctuary-hud'
  | 'academy-hud'
  | 'ops-hud'
  | 'enclosed-room-hud';

/** Responsive & accessibility layout mode for the universal room HUD. */
export type RoomHudResponsiveMode =
  | 'desktop-rail'
  | 'tablet-compact'
  | 'mobile-sheet'
  | 'reduced-motion-static'
  | 'webgl-fallback-bar';

/** Contextual action identifiers surfaced in the room HUD rail. */
export type RoomHudActionId =
  | 'focus-display'
  | 'open-workspace'
  | 'switch-floor'
  | 'previous-room'
  | 'next-room'
  | 'return-camera'
  | 'exit-building'
  | 'inspect-detail'
  | 'frame-desk'
  | 'open-directory'
  | 'open-transit'
  | 'open-collaboration'
  | 'open-search'
  | 'open-settings';

export type RoomHudActionGroup = 'navigation' | 'camera' | 'context' | 'world';

export interface RoomHudActionDescriptor {
  id: RoomHudActionId;
  label: string;
  shortLabel: string;
  group: RoomHudActionGroup;
  /** Whether the action is disabled when no physical wall display exists in this room. */
  requiresDisplay?: boolean;
  /** Whether the action requires an authenticated session before activating. */
  requiresAuth?: boolean;
  /** Whether the action belongs exclusively to interior enclosed navigation. */
  interiorOnly?: boolean;
}

/** Context-specific architectural indicators surfaced in the room HUD. */
export type RoomHudIndicatorId =
  | 'floor-level'
  | 'display-state'
  | 'lighting-mood'
  | 'interface-mode'
  | 'auth-boundary'
  | 'economy-boundary'
  | 'parameterized-context'
  | 'realtime-presence'
  | 'connectivity'
  | 'room-archetype';

export type RoomHudIndicatorTone = 'neutral' | 'accent' | 'caution' | 'secure';

export interface RoomHudIndicatorDescriptor {
  id: RoomHudIndicatorId;
  label: string;
  value: string;
  tone: RoomHudIndicatorTone;
}

/** Static, archetype-derived HUD definition for a registered endpoint room. */
export interface RoomHudConfig {
  /** Authoritative room key from `NOCTURNE_ENDPOINT_ROOMS`. */
  roomId: string;
  endpointId: string;
  roomName: string;
  roomPurpose: string;
  roomArchetype: RoomArchetype;
  districtId: MasterplanDistrictId;
  districtName: string;
  districtCode: string;
  buildingId: string;
  buildingName: string;
  floorIndex: number;
  floorLabel: string;
  route: string;
  concreteRoute: string;
  isParameterized: boolean;
  interfaceMode: RoomInterfaceMode;
  lightingMood: RoomLightingMood;
  accentHex: string;
  requiresAuth: boolean;
  economyBoundary: NonNullable<SpatialEndpointRoom['economyBoundary']> | null;

  /** HUD architectural presentation classification (never missing). */
  presentationMode: RoomHudPresentationMode;
  /** Domain label derived strictly from `roomArchetype`. */
  archetypeLabel: string;
  /** Concise contextual role description derived from `roomArchetype`. */
  archetypeFocus: string;

  /** Authoritative display anchor reference from `WORLD_DISPLAY_REGISTRY` (null for open concourses). */
  hasDisplay: boolean;
  displayId: string | null;
  displayType: WorldDisplayType | null;

  /** Camera preset IDs available for this room's framing controls. */
  availableCameraPresets: readonly RoomCameraPresetId[];
  /** Contextual actions derived strictly from archetype + display + room flags. */
  contextualActions: readonly RoomHudActionDescriptor[];
  /** Indicator IDs relevant to this room's archetype and boundaries. */
  indicatorIds: readonly RoomHudIndicatorId[];

  /** Explicit architectural guarantee separating HUD from wall display & portal. */
  hudLayerRole: 'spatial-room-hud';
  supportedResponsiveModes: readonly RoomHudResponsiveMode[];
}

export interface RoomHudFloorOption {
  index: number;
  label: string;
  roomCount: number;
  isCurrent: boolean;
}

export interface RoomHudNavigationState {
  floorIndex: number;
  floorLabel: string;
  totalFloors: number;
  availableFloors: readonly RoomHudFloorOption[];
  sameFloorRoomCount: number;
  totalBuildingRooms: number;
  previousRoomId: string | null;
  nextRoomId: string | null;
}

export interface RoomHudCameraState {
  inBuilding: boolean;
  cameraMode: 'orbit' | 'first-person' | 'third-person';
  activePreset: CameraStateSnapshot['activePreset'];
  canReturn: boolean;
  transitioning: boolean;
  inspectionLabel: string | null;
  availablePresets: ReadonlyArray<{ id: RoomCameraPresetId; label: string }>;
}

export interface RoomHudDisplayState {
  hasDisplay: boolean;
  displayId: string | null;
  displayType: WorldDisplayType | null;
  interactionState: WorldDisplayInteractionState | 'none';
  portalState: PortalTransitionState;
  canActivateDisplay: boolean;
  isWorkspaceVisible: boolean;
  /** Always true: the HUD layer never conflates itself with the physical wall display or portal. */
  isDistinctFromHud: true;
}

export interface RoomHudRealtimeState {
  connected: boolean;
  presenceCount: number;
  scope: string;
}

export interface RoomHudActionState extends RoomHudActionDescriptor {
  available: boolean;
  disabledReason: string | null;
}

/** Complete live runtime state snapshot consumed by universal room HUD surfaces. */
export interface RoomHudState {
  config: RoomHudConfig;
  presentationMode: RoomHudPresentationMode;
  responsiveMode: RoomHudResponsiveMode;
  visible: boolean;

  identity: {
    roomId: string;
    roomName: string;
    roomPurpose: string;
    roomArchetype: RoomArchetype;
    archetypeLabel: string;
    districtId: MasterplanDistrictId;
    districtName: string;
    districtCode: string;
    buildingId: string;
    buildingName: string;
    accentHex: string;
  };

  navigation: RoomHudNavigationState;
  camera: RoomHudCameraState;
  display: RoomHudDisplayState;
  realtime: RoomHudRealtimeState;

  nearbyInteractable: NearbyInteractableSnapshot | null;
  activeElevator: ElevatorHudState | null;
  activeInteraction: SpatialInteractionStateSnapshot | null;

  actions: readonly RoomHudActionState[];
  indicators: readonly RoomHudIndicatorDescriptor[];
}

export interface RoomHudCoverageRow {
  roomId: string;
  endpointId: string;
  districtId: MasterplanDistrictId;
  buildingName: string;
  floorIndex: number;
  floorLabel: string;
  roomArchetype: RoomArchetype;
  interfaceMode: RoomInterfaceMode;
  lightingMood: RoomLightingMood;
  route: string;
  isParameterized: boolean;
  requiresAuth: boolean;
  economyBoundary: string | null;
  hasDisplay: boolean;
  displayId: string | null;
  displayType: WorldDisplayType | null;
  presentationMode: RoomHudPresentationMode;
  cameraPresetCount: number;
  actionIds: readonly RoomHudActionId[];
  indicatorIds: readonly RoomHudIndicatorId[];
  hasFallbackModes: boolean;
}

export interface RoomHudCoverageReport {
  valid: boolean;
  totalRooms: number;
  coveredCount: number;
  displayBackedCount: number;
  concourseCount: number;
  missingRoomIds: string[];
  duplicateRoomIds: string[];
  orphanDisplayIds: string[];
  unclassifiedArchetypes: string[];
  presentationCounts: Record<RoomHudPresentationMode, number>;
  errors: string[];
}

interface ArchetypeHudProfile {
  label: string;
  focus: string;
  preferredPresentation?: RoomHudPresentationMode;
  extraActions: readonly RoomHudActionId[];
  extraIndicators: readonly RoomHudIndicatorId[];
}

const SUPPORTED_RESPONSIVE_MODES: readonly RoomHudResponsiveMode[] = [
  'desktop-rail',
  'tablet-compact',
  'mobile-sheet',
  'reduced-motion-static',
  'webgl-fallback-bar',
] as const;

const ECONOMY_LABELS: Record<NonNullable<SpatialEndpointRoom['economyBoundary']>, string> = {
  'dp-spendable': 'DP · Spendable',
  'pr-non-spendable': 'PR · Non-spendable',
  'gaming-xp': 'Gaming XP',
  'nysor-rank': 'Nysor Rank',
  'commerce-real-money': 'Commerce · Real currency',
};

const LIGHTING_MOOD_LABELS: Record<RoomLightingMood, string> = {
  'civic-neutral': 'Civic neutral',
  'warm-library': 'Warm library',
  'studio-crisp': 'Studio crisp',
  'focused-amber': 'Focused amber',
  'observatory-cool': 'Observatory cool',
  'arena-electric': 'Arena electric',
  'vault-quiet': 'Vault quiet',
};

const INTERFACE_MODE_LABELS: Record<RoomInterfaceMode, string> = {
  explore: 'Open roam',
  split: 'Docked display',
  focus: 'Focused ops',
  sanctuary: 'Project sanctuary',
};

const ACTION_CATALOG: Record<RoomHudActionId, RoomHudActionDescriptor> = {
  'focus-display': {
    id: 'focus-display',
    label: 'Frame wall display',
    shortLabel: 'Display',
    group: 'camera',
    requiresDisplay: true,
    interiorOnly: true,
  },
  'open-workspace': {
    id: 'open-workspace',
    label: 'Activate room display',
    shortLabel: 'Open',
    group: 'context',
    requiresDisplay: true,
  },
  'switch-floor': {
    id: 'switch-floor',
    label: 'Switch building floor',
    shortLabel: 'Floor',
    group: 'navigation',
  },
  'previous-room': {
    id: 'previous-room',
    label: 'Previous room',
    shortLabel: 'Prev',
    group: 'navigation',
  },
  'next-room': {
    id: 'next-room',
    label: 'Next room',
    shortLabel: 'Next',
    group: 'navigation',
  },
  'return-camera': {
    id: 'return-camera',
    label: 'Previous camera angle',
    shortLabel: 'Return',
    group: 'camera',
    interiorOnly: true,
  },
  'exit-building': {
    id: 'exit-building',
    label: 'Exit to building exterior',
    shortLabel: 'Exit',
    group: 'navigation',
    interiorOnly: true,
  },
  'inspect-detail': {
    id: 'inspect-detail',
    label: 'Inspect focal detail',
    shortLabel: 'Detail',
    group: 'camera',
    interiorOnly: true,
  },
  'frame-desk': {
    id: 'frame-desk',
    label: 'Frame workstation',
    shortLabel: 'Desk',
    group: 'camera',
    interiorOnly: true,
  },
  'open-directory': {
    id: 'open-directory',
    label: 'Open building directory',
    shortLabel: 'Directory',
    group: 'world',
  },
  'open-transit': {
    id: 'open-transit',
    label: 'Open transit terminal',
    shortLabel: 'Transit',
    group: 'world',
  },
  'open-collaboration': {
    id: 'open-collaboration',
    label: 'Open room presence',
    shortLabel: 'People',
    group: 'context',
  },
  'open-search': {
    id: 'open-search',
    label: 'Search rooms & archive',
    shortLabel: 'Search',
    group: 'context',
  },
  'open-settings': {
    id: 'open-settings',
    label: 'Open controls & prefs',
    shortLabel: 'Controls',
    group: 'context',
  },
};

/**
 * Exhaustive archetype-to-HUD profile mapping covering all 29 `RoomArchetype` values.
 * Zero individual `roomId` checks are permitted anywhere in this registry.
 */
export const ROOM_ARCHETYPE_HUD_PROFILES: Record<RoomArchetype, ArchetypeHudProfile> = {
  'command-atrium': {
    label: 'Command Atrium',
    focus: 'Civic orientation, district portals, and arrival choreography',
    extraActions: ['open-directory', 'open-transit', 'open-search'],
    extraIndicators: ['realtime-presence', 'connectivity'],
  },
  'auth-kiosk': {
    label: 'Access Kiosk',
    focus: 'Account verification, sign-in, and identity onboarding',
    extraActions: ['open-directory'],
    extraIndicators: ['auth-boundary'],
  },
  'settings-control': {
    label: 'Control Suite',
    focus: 'Configuration, preferences, and system switches',
    extraActions: ['open-settings', 'frame-desk'],
    extraIndicators: ['auth-boundary'],
  },
  'reception-desk': {
    label: 'Concierge Desk',
    focus: 'Visitor guidance, support routing, and building directory',
    extraActions: ['open-directory', 'open-collaboration'],
    extraIndicators: ['realtime-presence'],
  },
  'admin-ops': {
    label: 'Admin Operations',
    focus: 'Restricted moderation, audit, and platform operations',
    preferredPresentation: 'ops-hud',
    extraActions: ['frame-desk', 'inspect-detail', 'open-settings'],
    extraIndicators: ['auth-boundary', 'connectivity'],
  },
  'exhibition-gallery': {
    label: 'Exhibition Gallery',
    focus: 'Curated showcase inspection and browsing',
    extraActions: ['inspect-detail', 'open-search'],
    extraIndicators: ['realtime-presence'],
  },
  'planning-table': {
    label: 'Planning Table',
    focus: 'Structured scoping, reviews, and collaborative blueprints',
    extraActions: ['frame-desk', 'open-collaboration'],
    extraIndicators: ['realtime-presence'],
  },
  'tool-workshop': {
    label: 'Tool Workshop',
    focus: 'Extensions, integrations, and utility assembly',
    extraActions: ['frame-desk', 'inspect-detail'],
    extraIndicators: ['connectivity'],
  },
  'project-studio': {
    label: 'Project Studio',
    focus: 'Project command overview and live context',
    extraActions: ['frame-desk', 'open-collaboration', 'inspect-detail'],
    extraIndicators: ['parameterized-context', 'realtime-presence'],
  },
  'kanban-court': {
    label: 'Kanban Court',
    focus: 'Active task lanes, statuses, and execution queues',
    preferredPresentation: 'ops-hud',
    extraActions: ['frame-desk', 'open-collaboration'],
    extraIndicators: ['realtime-presence'],
  },
  'timeline-gallery': {
    label: 'Timeline Gallery',
    focus: 'Chronological milestones, roadmaps, and activity logs',
    extraActions: ['inspect-detail', 'open-search'],
    extraIndicators: ['parameterized-context'],
  },
  'reading-room': {
    label: 'Reading Room',
    focus: 'Quiet reference study, documentation, and guidelines',
    extraActions: ['frame-desk', 'open-search'],
    extraIndicators: ['lighting-mood'],
  },
  'forum-lounge': {
    label: 'Forum Lounge',
    focus: 'Community discussion threads and shared presence',
    extraActions: ['open-collaboration', 'open-search'],
    extraIndicators: ['realtime-presence'],
  },
  'meeting-room': {
    label: 'Meeting Suite',
    focus: 'Small-group coordination, teams, and mentorship sessions',
    extraActions: ['open-collaboration', 'frame-desk'],
    extraIndicators: ['realtime-presence'],
  },
  'coding-lab': {
    label: 'Coding Lab',
    focus: 'Hands-on implementation, repositories, and lab challenges',
    preferredPresentation: 'ops-hud',
    extraActions: ['frame-desk', 'inspect-detail'],
    extraIndicators: ['connectivity'],
  },
  'server-bay': {
    label: 'Server Bay',
    focus: 'Infrastructure, runtime state, and cloud telemetry',
    preferredPresentation: 'ops-hud',
    extraActions: ['frame-desk', 'inspect-detail'],
    extraIndicators: ['connectivity'],
  },
  'mentor-study': {
    label: 'Mentor Study',
    focus: 'Guided feedback, review assistance, and learning notes',
    extraActions: ['frame-desk', 'open-collaboration'],
    extraIndicators: ['lighting-mood'],
  },
  'archive-stacks': {
    label: 'Archive Stacks',
    focus: 'Repository catalog, stored records, and historical lookup',
    extraActions: ['open-search', 'inspect-detail'],
    extraIndicators: ['lighting-mood'],
  },
  'catalog-desk': {
    label: 'Catalog Desk',
    focus: 'Cross-district indexing and unified search',
    extraActions: ['open-search', 'open-directory'],
    extraIndicators: ['connectivity'],
  },
  'vault-room': {
    label: 'Vault Room',
    focus: 'Protected policies, legal records, and compliance docs',
    extraActions: ['inspect-detail'],
    extraIndicators: ['auth-boundary', 'lighting-mood'],
  },
  'analytics-observatory': {
    label: 'Analytics Observatory',
    focus: 'Signals, leaderboards, activity metrics, and horizons',
    preferredPresentation: 'ops-hud',
    extraActions: ['inspect-detail', 'frame-desk'],
    extraIndicators: ['connectivity'],
  },
  'private-booth': {
    label: 'Private Booth',
    focus: 'Direct conversations and private account channels',
    extraActions: ['open-collaboration'],
    extraIndicators: ['auth-boundary', 'realtime-presence'],
  },
  'lecture-hall': {
    label: 'Lecture Hall',
    focus: 'Scheduled events, sessions, and live audience framing',
    extraActions: ['inspect-detail', 'open-collaboration'],
    extraIndicators: ['realtime-presence'],
  },
  'profile-gallery': {
    label: 'Profile Gallery',
    focus: 'Contributor dossiers, talent showcases, and portfolios',
    extraActions: ['inspect-detail', 'open-search'],
    extraIndicators: ['parameterized-context'],
  },
  'arena-bay': {
    label: 'Arena Bay',
    focus: 'Competitive challenges, missions, and active matches',
    extraActions: ['frame-desk', 'open-collaboration'],
    extraIndicators: ['realtime-presence', 'connectivity'],
  },
  'ranked-lobby': {
    label: 'Ranked Lobby',
    focus: 'Ranked matchmaking, ladder status, and standings',
    extraActions: ['open-collaboration', 'inspect-detail'],
    extraIndicators: ['realtime-presence'],
  },
  'trophy-gallery': {
    label: 'Trophy Gallery',
    focus: 'Completed milestones, achievements, and earned honors',
    extraActions: ['inspect-detail'],
    extraIndicators: ['lighting-mood'],
  },
  'wallet-vault': {
    label: 'Wallet Vault',
    focus: 'Isolated balance ledger and spendable credit oversight',
    extraActions: ['frame-desk', 'open-settings'],
    extraIndicators: ['auth-boundary', 'economy-boundary'],
  },
  'commerce-exchange': {
    label: 'Commerce Exchange',
    focus: 'Services, orders, and real-currency transaction boundary',
    extraActions: ['frame-desk', 'inspect-detail'],
    extraIndicators: ['economy-boundary', 'auth-boundary'],
  },
};

/**
 * Classify a room's HUD presentation mode strictly from shared metadata.
 * Never branches on individual room IDs.
 */
export function classifyRoomHudPresentation(
  room: SpatialEndpointRoom,
  hasDisplay: boolean = getWorldDisplayForRoom(room.roomId) !== null,
): RoomHudPresentationMode {
  if (!hasDisplay || room.interfaceMode === 'explore') {
    return 'concourse-hud';
  }
  if (room.interfaceMode === 'sanctuary') {
    return 'sanctuary-hud';
  }
  if (room.districtId === 'the-academy') {
    return 'academy-hud';
  }
  const archetypeProfile = ROOM_ARCHETYPE_HUD_PROFILES[room.roomArchetype];
  if (room.interfaceMode === 'focus' || archetypeProfile.preferredPresentation === 'ops-hud') {
    return 'ops-hud';
  }
  return 'enclosed-room-hud';
}

/** Resolve the responsive & accessibility layout mode for the HUD surface. */
export function resolveRoomHudResponsiveMode(input: {
  viewportWidth: number;
  coarsePointer?: boolean;
  reducedMotion?: boolean;
  worldFallback?: boolean;
}): RoomHudResponsiveMode {
  if (input.worldFallback) return 'webgl-fallback-bar';
  if (input.reducedMotion) return 'reduced-motion-static';
  if (input.viewportWidth < 768) return 'mobile-sheet';
  if (input.viewportWidth < 1120 || input.coarsePointer) return 'tablet-compact';
  return 'desktop-rail';
}

function buildActionDescriptors(
  room: SpatialEndpointRoom,
  presentationMode: RoomHudPresentationMode,
  hasDisplay: boolean,
): RoomHudActionDescriptor[] {
  const orderedIds: RoomHudActionId[] = [];
  const pushUnique = (id: RoomHudActionId) => {
    if (!orderedIds.includes(id)) orderedIds.push(id);
  };

  if (presentationMode === 'concourse-hud') {
    pushUnique('open-directory');
    pushUnique('open-transit');
    pushUnique('open-search');
    pushUnique('next-room');
    pushUnique('switch-floor');
  } else {
    if (hasDisplay) {
      pushUnique('focus-display');
      pushUnique('open-workspace');
    }
    pushUnique('switch-floor');
    pushUnique('previous-room');
    pushUnique('next-room');
    pushUnique('return-camera');
    pushUnique('exit-building');
  }

  for (const extraId of ROOM_ARCHETYPE_HUD_PROFILES[room.roomArchetype].extraActions) {
    pushUnique(extraId);
  }

  return orderedIds.map((id) => {
    const base = ACTION_CATALOG[id];
    if (id === 'open-workspace' && room.requiresAuth) {
      return { ...base, requiresAuth: true };
    }
    return base;
  });
}

function buildIndicatorIds(
  room: SpatialEndpointRoom,
  hasDisplay: boolean,
): RoomHudIndicatorId[] {
  const ids: RoomHudIndicatorId[] = ['floor-level', 'room-archetype', 'interface-mode'];
  const pushUnique = (id: RoomHudIndicatorId) => {
    if (!ids.includes(id)) ids.push(id);
  };

  if (hasDisplay) pushUnique('display-state');
  if (room.requiresAuth) pushUnique('auth-boundary');
  if (room.economyBoundary) pushUnique('economy-boundary');
  if (room.route.includes(':')) pushUnique('parameterized-context');

  for (const extra of ROOM_ARCHETYPE_HUD_PROFILES[room.roomArchetype].extraIndicators) {
    pushUnique(extra);
  }

  return ids;
}

/** Build the universal typed HUD config for a single endpoint room. */
export function buildRoomHudConfig(room: SpatialEndpointRoom): RoomHudConfig {
  const info = DISTRICT_BUILDING_INFO[room.districtId];
  const display = getWorldDisplayForRoom(room.roomId);
  const hasDisplay = display !== null;
  const presentationMode = classifyRoomHudPresentation(room, hasDisplay);
  const profile = ROOM_ARCHETYPE_HUD_PROFILES[room.roomArchetype];
  const isParameterized = room.route.includes(':');
  const availableCameraPresets: readonly RoomCameraPresetId[] = hasDisplay
    ? ROOM_CAMERA_PRESET_ORDER
    : ROOM_CAMERA_PRESET_ORDER.filter((preset) => preset !== 'hud');

  return {
    roomId: room.roomId,
    endpointId: room.endpointId,
    roomName: room.roomName,
    roomPurpose: room.roomPurpose,
    roomArchetype: room.roomArchetype,
    districtId: room.districtId,
    districtName: info.districtName,
    districtCode: info.code,
    buildingId: room.buildingId,
    buildingName: room.buildingName,
    floorIndex: room.floorIndex,
    floorLabel: room.floorLabel,
    route: room.route,
    concreteRoute: getConcreteNavigationRoute(room),
    isParameterized,
    interfaceMode: room.interfaceMode,
    lightingMood: room.lightingMood,
    accentHex: room.accentHex,
    requiresAuth: Boolean(room.requiresAuth),
    economyBoundary: room.economyBoundary ?? null,
    presentationMode,
    archetypeLabel: profile.label,
    archetypeFocus: profile.focus,
    hasDisplay,
    displayId: display?.id ?? null,
    displayType: display?.appearance.displayType ?? null,
    availableCameraPresets,
    contextualActions: buildActionDescriptors(room, presentationMode, hasDisplay),
    indicatorIds: buildIndicatorIds(room, hasDisplay),
    hudLayerRole: 'spatial-room-hud',
    supportedResponsiveModes: SUPPORTED_RESPONSIVE_MODES,
  };
}

/**
 * Authoritative universal room HUD registry derived 1:1 from ALL 79 entries
 * in `NOCTURNE_ENDPOINT_ROOMS` (including open concourse rooms without wall displays).
 */
export const UNIVERSAL_ROOM_HUD_REGISTRY: readonly RoomHudConfig[] = NOCTURNE_ENDPOINT_ROOMS.map(
  (room) => buildRoomHudConfig(room),
);

const HUD_CONFIG_BY_ROOM_ID = new Map<string, RoomHudConfig>(
  UNIVERSAL_ROOM_HUD_REGISTRY.map((cfg) => [cfg.roomId, cfg]),
);

const BUILDING_ROOMS_CACHE = new Map<MasterplanDistrictId, readonly SpatialEndpointRoom[]>();
for (const room of NOCTURNE_ENDPOINT_ROOMS) {
  const existing = BUILDING_ROOMS_CACHE.get(room.districtId);
  if (existing) {
    (existing as SpatialEndpointRoom[]).push(room);
  } else {
    BUILDING_ROOMS_CACHE.set(room.districtId, [room]);
  }
}

export function getRoomHudConfigByRoomId(roomId: string): RoomHudConfig | null {
  return HUD_CONFIG_BY_ROOM_ID.get(roomId) ?? null;
}

export function getRoomHudConfigsByDistrict(districtId: MasterplanDistrictId): RoomHudConfig[] {
  return UNIVERSAL_ROOM_HUD_REGISTRY.filter((cfg) => cfg.districtId === districtId);
}

/** Resolve floor and sibling room navigation derived directly from building specs and registry. */
export function buildRoomHudNavigationState(roomId: string): RoomHudNavigationState | null {
  const config = getRoomHudConfigByRoomId(roomId);
  if (!config) return null;
  const buildingRooms = BUILDING_ROOMS_CACHE.get(config.districtId) ?? [];
  const idx = buildingRooms.findIndex((r) => r.roomId === roomId);
  const prevRoom =
    buildingRooms.length > 1
      ? buildingRooms[(idx - 1 + buildingRooms.length) % buildingRooms.length] ?? null
      : null;
  const nextRoom =
    buildingRooms.length > 1
      ? buildingRooms[(idx + 1) % buildingRooms.length] ?? null
      : null;

  const spec = MEGABUILDING_SPECS.find((b) => b.districtId === config.districtId);
  const floorCounts = new Map<number, { label: string; count: number }>();
  for (const r of buildingRooms) {
    const entry = floorCounts.get(r.floorIndex);
    if (entry) entry.count += 1;
    else floorCounts.set(r.floorIndex, { label: r.floorLabel, count: 1 });
  }
  const availableFloors: RoomHudFloorOption[] = (spec?.floors ?? [])
    .map((fl) => ({
      index: fl.index,
      label: floorCounts.get(fl.index)?.label ?? fl.label,
      roomCount: floorCounts.get(fl.index)?.count ?? 0,
      isCurrent: fl.index === config.floorIndex,
    }))
    .filter((fl) => fl.roomCount > 0);

  if (availableFloors.length === 0) {
    for (const [fIdx, meta] of [...floorCounts.entries()].sort((a, b) => a[0] - b[0])) {
      availableFloors.push({
        index: fIdx,
        label: meta.label,
        roomCount: meta.count,
        isCurrent: fIdx === config.floorIndex,
      });
    }
  }

  return {
    floorIndex: config.floorIndex,
    floorLabel: config.floorLabel,
    totalFloors: availableFloors.length,
    availableFloors,
    sameFloorRoomCount: floorCounts.get(config.floorIndex)?.count ?? 1,
    totalBuildingRooms: buildingRooms.length,
    previousRoomId: prevRoom?.roomId ?? null,
    nextRoomId: nextRoom?.roomId ?? null,
  };
}

export interface BuildRoomHudStateInput {
  roomId: string;
  hudHidden?: boolean;
  cameraState?: CameraStateSnapshot | null;
  orientation?: NocturneOrientationSnapshot | null;
  displayInteractionState?: WorldDisplayInteractionState | 'none';
  portalState?: PortalTransitionState;
  isWorkspaceVisible?: boolean;
  activeInteraction?: SpatialInteractionStateSnapshot | null;
  isAuthenticated?: boolean;
  realtimeConnected?: boolean;
  presenceCount?: number;
  realtimeScope?: string;
  viewportWidth?: number;
  coarsePointer?: boolean;
  reducedMotion?: boolean;
  worldFallback?: boolean;
  hasConcreteRouteParam?: boolean;
}

function resolveDisplayStatusLabel(display: RoomHudDisplayState): string {
  if (!display.hasDisplay) return 'No wall display';
  if (display.isWorkspaceVisible) return 'Workspace open';
  if (display.portalState !== 'idle' && display.portalState !== 'cancelled') {
    return `Portal · ${display.portalState}`;
  }
  if (display.interactionState === 'hover') return 'Display hovered';
  if (display.interactionState === 'focus') return 'Display focused';
  if (display.interactionState === 'activating' || display.interactionState === 'selected') {
    return 'Display active';
  }
  return 'Display ready';
}

/**
 * Pure projection combining static `RoomHudConfig` with live world/camera/display/
 * portal/realtime/viewport state. Keeps HUD state strictly separate from both the
 * physical wall display anchor and the React workspace portal.
 */
export function buildRoomHudStateSnapshot(input: BuildRoomHudStateInput): RoomHudState | null {
  const config = getRoomHudConfigByRoomId(input.roomId);
  if (!config) return null;

  const navigation = buildRoomHudNavigationState(config.roomId);
  if (!navigation) return null;

  const inBuilding = Boolean(input.cameraState?.inBuilding || input.orientation?.insideBuilding);
  const cameraMode = input.orientation?.cameraMode ?? (inBuilding ? 'first-person' : 'orbit');
  const portalState: PortalTransitionState = input.portalState ?? 'idle';
  const isWorkspaceVisible = Boolean(input.isWorkspaceVisible);
  const displayInteractionState: WorldDisplayInteractionState | 'none' = config.hasDisplay
    ? (input.displayInteractionState ?? 'idle')
    : 'none';

  const display: RoomHudDisplayState = {
    hasDisplay: config.hasDisplay,
    displayId: config.displayId,
    displayType: config.displayType,
    interactionState: displayInteractionState,
    portalState,
    canActivateDisplay:
      config.hasDisplay &&
      !isWorkspaceVisible &&
      (portalState === 'idle' || portalState === 'cancelled') &&
      (!config.requiresAuth || Boolean(input.isAuthenticated)),
    isWorkspaceVisible,
    isDistinctFromHud: true,
  };

  const realtime: RoomHudRealtimeState = {
    connected: Boolean(input.realtimeConnected),
    presenceCount: Math.max(0, input.presenceCount ?? 0),
    scope: input.realtimeScope ?? `public:${config.roomId}`,
  };

  const camera: RoomHudCameraState = {
    inBuilding,
    cameraMode,
    activePreset: input.cameraState?.activePreset ?? 'free',
    canReturn: Boolean(input.cameraState?.canReturn),
    transitioning: Boolean(input.cameraState?.transitioning),
    inspectionLabel: input.cameraState?.inspectionLabel ?? null,
    availablePresets: config.availableCameraPresets.map((id) => ({
      id,
      label: ROOM_CAMERA_PRESET_SHORT_LABELS[id],
    })),
  };

  const responsiveMode = resolveRoomHudResponsiveMode({
    viewportWidth: input.viewportWidth ?? 1280,
    coarsePointer: input.coarsePointer,
    reducedMotion: input.reducedMotion,
    worldFallback: input.worldFallback,
  });

  const actions: RoomHudActionState[] = config.contextualActions.map((action) => {
    if (action.requiresDisplay && !config.hasDisplay) {
      return { ...action, available: false, disabledReason: 'No wall display in this space.' };
    }
    if (action.requiresAuth && !input.isAuthenticated) {
      return { ...action, available: false, disabledReason: 'Sign in required.' };
    }
    if (action.interiorOnly && !inBuilding) {
      return { ...action, available: false, disabledReason: 'Enter room first.' };
    }
    if (action.id === 'return-camera' && !camera.canReturn) {
      return { ...action, available: false, disabledReason: 'No previous camera angle.' };
    }
    if (action.id === 'switch-floor' && navigation.totalFloors <= 1) {
      return { ...action, available: false, disabledReason: 'Single-floor building.' };
    }
    return { ...action, available: true, disabledReason: null };
  });

  const indicators: RoomHudIndicatorDescriptor[] = config.indicatorIds.map((id) => {
    switch (id) {
      case 'floor-level':
        return { id, label: 'Floor', value: config.floorLabel, tone: 'neutral' };
      case 'display-state':
        return {
          id,
          label: 'Display',
          value: resolveDisplayStatusLabel(display),
          tone: display.canActivateDisplay ? 'accent' : 'neutral',
        };
      case 'lighting-mood':
        return { id, label: 'Lighting', value: LIGHTING_MOOD_LABELS[config.lightingMood], tone: 'neutral' };
      case 'interface-mode':
        return { id, label: 'Mode', value: INTERFACE_MODE_LABELS[config.interfaceMode], tone: 'neutral' };
      case 'auth-boundary':
        return {
          id,
          label: 'Access',
          value: input.isAuthenticated ? 'Signed in' : 'Sign in required',
          tone: input.isAuthenticated ? 'secure' : 'caution',
        };
      case 'economy-boundary':
        return {
          id,
          label: 'Ledger',
          value: config.economyBoundary ? ECONOMY_LABELS[config.economyBoundary] : 'Isolated ledger',
          tone: 'caution',
        };
      case 'parameterized-context':
        return {
          id,
          label: 'Context',
          value: input.hasConcreteRouteParam ? 'Bound record' : 'Select record',
          tone: input.hasConcreteRouteParam ? 'accent' : 'caution',
        };
      case 'realtime-presence':
        return {
          id,
          label: 'Presence',
          value: realtime.connected ? `${realtime.presenceCount} here` : 'Offline',
          tone: realtime.connected ? 'accent' : 'neutral',
        };
      case 'connectivity':
        return {
          id,
          label: 'Sync',
          value: realtime.connected ? 'Live' : 'Local',
          tone: realtime.connected ? 'accent' : 'neutral',
        };
      case 'room-archetype':
        return { id, label: 'Space', value: config.archetypeLabel, tone: 'neutral' };
    }
  });

  const visible = !input.hudHidden && !isWorkspaceVisible;

  return {
    config,
    presentationMode: config.presentationMode,
    responsiveMode,
    visible,
    identity: {
      roomId: config.roomId,
      roomName: config.roomName,
      roomPurpose: config.roomPurpose,
      roomArchetype: config.roomArchetype,
      archetypeLabel: config.archetypeLabel,
      districtId: config.districtId,
      districtName: config.districtName,
      districtCode: config.districtCode,
      buildingId: config.buildingId,
      buildingName: config.buildingName,
      accentHex: config.accentHex,
    },
    navigation,
    camera,
    display,
    realtime,
    nearbyInteractable: input.orientation?.nearbyInteractable ?? null,
    activeElevator: input.orientation?.activeElevator ?? null,
    activeInteraction: input.activeInteraction ?? null,
    actions,
    indicators,
  };
}

/** Serializable full coverage matrix across ALL 79 registered rooms. */
export function buildRoomHudCoverageMatrix(): RoomHudCoverageRow[] {
  return UNIVERSAL_ROOM_HUD_REGISTRY.map((cfg) => ({
    roomId: cfg.roomId,
    endpointId: cfg.endpointId,
    districtId: cfg.districtId,
    buildingName: cfg.buildingName,
    floorIndex: cfg.floorIndex,
    floorLabel: cfg.floorLabel,
    roomArchetype: cfg.roomArchetype,
    interfaceMode: cfg.interfaceMode,
    lightingMood: cfg.lightingMood,
    route: cfg.route,
    isParameterized: cfg.isParameterized,
    requiresAuth: cfg.requiresAuth,
    economyBoundary: cfg.economyBoundary,
    hasDisplay: cfg.hasDisplay,
    displayId: cfg.displayId,
    displayType: cfg.displayType,
    presentationMode: cfg.presentationMode,
    cameraPresetCount: cfg.availableCameraPresets.length,
    actionIds: cfg.contextualActions.map((a) => a.id),
    indicatorIds: cfg.indicatorIds,
    hasFallbackModes:
      cfg.supportedResponsiveModes.includes('tablet-compact') &&
      cfg.supportedResponsiveModes.includes('mobile-sheet') &&
      cfg.supportedResponsiveModes.includes('reduced-motion-static') &&
      cfg.supportedResponsiveModes.includes('webgl-fallback-bar'),
  }));
}

/** Self-validate universal HUD coverage across ALL 79 rooms and cross-ref displays. */
export function validateUniversalRoomHudCoverage(): RoomHudCoverageReport {
  const errors: string[] = [];
  const seen = new Set<string>();
  const duplicateRoomIds: string[] = [];
  const presentationCounts: Record<RoomHudPresentationMode, number> = {
    'concourse-hud': 0,
    'sanctuary-hud': 0,
    'academy-hud': 0,
    'ops-hud': 0,
    'enclosed-room-hud': 0,
  };
  const unclassifiedArchetypes: string[] = [];

  for (const cfg of UNIVERSAL_ROOM_HUD_REGISTRY) {
    if (seen.has(cfg.roomId)) {
      duplicateRoomIds.push(cfg.roomId);
      errors.push(`Duplicate HUD config for roomId: ${cfg.roomId}`);
    }
    seen.add(cfg.roomId);
    presentationCounts[cfg.presentationMode] += 1;

    if (!ROOM_ARCHETYPE_HUD_PROFILES[cfg.roomArchetype]) {
      unclassifiedArchetypes.push(cfg.roomArchetype);
      errors.push(`Missing archetype HUD profile: ${cfg.roomArchetype}`);
    }
    if (cfg.contextualActions.length === 0) {
      errors.push(`Room ${cfg.roomId} has zero contextual actions.`);
    }
    if (cfg.indicatorIds.length === 0) {
      errors.push(`Room ${cfg.roomId} has zero indicators.`);
    }
    if (cfg.hasDisplay && !cfg.displayId) {
      errors.push(`Room ${cfg.roomId} claims hasDisplay without displayId.`);
    }
    if (!cfg.hasDisplay && cfg.presentationMode !== 'concourse-hud') {
      errors.push(
        `Display-less room ${cfg.roomId} must classify as concourse-hud (got ${cfg.presentationMode}).`,
      );
    }
    if (cfg.availableCameraPresets.length === 0) {
      errors.push(`Room ${cfg.roomId} has zero camera presets.`);
    }
    if (cfg.supportedResponsiveModes.length !== SUPPORTED_RESPONSIVE_MODES.length) {
      errors.push(`Room ${cfg.roomId} is missing required responsive fallback modes.`);
    }
  }

  const missingRoomIds = NOCTURNE_ENDPOINT_ROOMS
    .filter((room) => !seen.has(room.roomId))
    .map((room) => room.roomId);
  for (const id of missingRoomIds) {
    errors.push(`Registered room missing from UNIVERSAL_ROOM_HUD_REGISTRY: ${id}`);
  }

  const hudDisplayIds = new Set(
    UNIVERSAL_ROOM_HUD_REGISTRY.filter((c) => c.displayId).map((c) => c.displayId!),
  );
  const orphanDisplayIds = WORLD_DISPLAY_REGISTRY
    .filter((d) => !hudDisplayIds.has(d.id))
    .map((d) => d.id);
  for (const id of orphanDisplayIds) {
    errors.push(`World display anchor has no universal HUD reference: ${id}`);
  }

  const displayBackedCount = UNIVERSAL_ROOM_HUD_REGISTRY.filter((c) => c.hasDisplay).length;
  const concourseCount = UNIVERSAL_ROOM_HUD_REGISTRY.filter(
    (c) => c.presentationMode === 'concourse-hud',
  ).length;

  return {
    valid: errors.length === 0,
    totalRooms: NOCTURNE_ENDPOINT_ROOMS.length,
    coveredCount: UNIVERSAL_ROOM_HUD_REGISTRY.length,
    displayBackedCount,
    concourseCount,
    missingRoomIds,
    duplicateRoomIds,
    orphanDisplayIds,
    unclassifiedArchetypes,
    presentationCounts,
    errors,
  };
}

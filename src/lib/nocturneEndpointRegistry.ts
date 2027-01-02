/**
 * NOCTURNE — Centralized Spatial Architecture & Endpoint-to-Room Registry.
 *
 * Pure TypeScript single source of truth (zero React / Three.js / DOM imports)
 * enforcing the strict hierarchy:
 *
 *   CITY → DISTRICT → BUILDING / COMPLEX → FLOOR → DEDICATED ROOM
 *        → WORKSTATION / INTERACTION POINT → APPLICATION ENDPOINT
 *
 * Guarantees:
 * - Every active route, nested route, Academy chamber, Wallet section,
 *   Network tab, and Project Sanctuary tab resolves to a UNIQUE dedicated roomId.
 * - Only explicit route aliases (e.g. /credits -> /wallet, /orders -> /services,
 *   /portfolio/:username -> /u/:username/portfolio) share their canonical room.
 * - Zero legacy sculpture IDs are referenced as endpoint destinations.
 * - DP Wallet, Platform Reputation (PR), Gaming XP, Nysor Rank, and Commerce
 *   occupy physically distinct rooms inside Exchange Reserve Hall.
 */

import type { MasterplanDistrictId } from './nocturneMasterplan';

export type RoomArchetype =
  | 'command-atrium'
  | 'auth-kiosk'
  | 'settings-control'
  | 'reception-desk'
  | 'admin-ops'
  | 'exhibition-gallery'
  | 'planning-table'
  | 'tool-workshop'
  | 'project-studio'
  | 'kanban-court'
  | 'timeline-gallery'
  | 'reading-room'
  | 'forum-lounge'
  | 'meeting-room'
  | 'coding-lab'
  | 'server-bay'
  | 'mentor-study'
  | 'archive-stacks'
  | 'catalog-desk'
  | 'vault-room'
  | 'analytics-observatory'
  | 'private-booth'
  | 'lecture-hall'
  | 'profile-gallery'
  | 'arena-bay'
  | 'ranked-lobby'
  | 'trophy-gallery'
  | 'wallet-vault'
  | 'commerce-exchange';

export type RoomLightingMood =
  | 'civic-neutral'
  | 'warm-library'
  | 'studio-crisp'
  | 'focused-amber'
  | 'observatory-cool'
  | 'arena-electric'
  | 'vault-quiet';

export type RoomInterfaceMode = 'split' | 'focus' | 'sanctuary' | 'explore';

export interface SpatialRoomCameraPose {
  /** Building-local camera position placed inside the room without clipping walls */
  localCamOffset: { x: number; y: number; z: number };
  /** Building-local look-at target aimed at the room's primary workstation */
  localLookOffset: { x: number; y: number; z: number };
  fov?: number;
}

export interface SpatialEndpointRoom {
  endpointId: string;
  /** Canonical route path (may include :slug/:username or ?tab=/?section=/?track=) */
  route: string;
  /** Explicit route aliases sharing this exact canonical room */
  aliases: readonly string[];
  parentSection: string;
  label: string;
  districtId: MasterplanDistrictId;
  buildingId: string;
  buildingName: string;
  floorIndex: number;
  floorLabel: string;
  /** Globally UNIQUE room identifier (no two non-alias endpoints share a roomId) */
  roomId: string;
  roomName: string;
  roomPurpose: string;
  roomArchetype: RoomArchetype;
  /** Normalized slot inside the building wing/floor grid (derived into physical coordinates) */
  slot: { col: number; row: number; totalCols: number; totalRows: number };
  workstationLabel: string;
  workstationActionLabel: string;
  entryDoorLabel: string;
  navigationPath: string;
  lightingMood: RoomLightingMood;
  accentHex: string;
  interfaceMode: RoomInterfaceMode;
  /** Whether the endpoint requires explicit auth before editing/private data */
  requiresAuth?: boolean;
  /** Economy isolation tag for Exchange Reserve Hall transparency */
  economyBoundary?: 'dp-spendable' | 'pr-non-spendable' | 'gaming-xp' | 'nysor-rank' | 'commerce-real-money';
}

/**
 * Building metadata indexed by district ID. Each building is physically realized
 * in `nocturneBuildingSpecs.ts` & `nocturneArchitectureBuilder.ts`.
 */
export const DISTRICT_BUILDING_INFO: Record<
  MasterplanDistrictId,
  { buildingId: string; buildingName: string; districtName: string; code: string }
> = {
  'central-nexus': {
    buildingId: 'bldg-central-nexus',
    buildingName: 'Central Nexus Civic Hall',
    districtName: 'Central Nexus',
    code: '01',
  },
  'project-district': {
    buildingId: 'bldg-project-district',
    buildingName: 'Project District Pavilion',
    districtName: 'Project District',
    code: '02',
  },
  'task-court': {
    buildingId: 'bldg-task-court',
    buildingName: 'Task Court Operations Hall',
    districtName: 'Task Court',
    code: '03',
  },
  archive: {
    buildingId: 'bldg-archive',
    buildingName: 'Archive Knowledge Library',
    districtName: 'Archive',
    code: '04',
  },
  observatory: {
    buildingId: 'bldg-observatory',
    buildingName: 'Observatory Horizon Complex',
    districtName: 'Observatory',
    code: '05',
  },
  commons: {
    buildingId: 'bldg-commons',
    buildingName: 'Commons Civic House',
    districtName: 'Commons',
    code: '06',
  },
  frontier: {
    buildingId: 'bldg-frontier',
    buildingName: 'Frontier Competition Arena',
    districtName: 'Frontier',
    code: '07',
  },
  exchange: {
    buildingId: 'bldg-exchange',
    buildingName: 'Exchange Reserve Hall',
    districtName: 'Exchange',
    code: '08',
  },
  'the-academy': {
    buildingId: 'bldg-the-academy',
    buildingName: 'Academy University Complex',
    districtName: 'The Academy',
    code: '09',
  },
};

function makeRoom(
  partial: Omit<SpatialEndpointRoom, 'buildingId' | 'buildingName' | 'floorLabel' | 'aliases'> & {
    aliases?: readonly string[];
  },
): SpatialEndpointRoom {
  const info = DISTRICT_BUILDING_INFO[partial.districtId];
  return {
    ...partial,
    aliases: partial.aliases ?? [],
    buildingId: info.buildingId,
    buildingName: info.buildingName,
    floorLabel: partial.floorIndex === 0 ? 'Ground · L1' : `Level ${partial.floorIndex + 1} · L${partial.floorIndex + 1}`,
  };
}

/**
 * Exhaustive registry covering 100% of application routes, aliases, nested tabs,
 * Wallet sections, Network tabs, Project Sanctuary zones, and Academy chambers.
 */
export const NOCTURNE_ENDPOINT_ROOMS: readonly SpatialEndpointRoom[] = [
  // ═══════════════════════════════════════════════════════════════════════
  // 1. CENTRAL NEXUS — Central Nexus Civic Hall (L1–L3)
  // ═══════════════════════════════════════════════════════════════════════
  makeRoom({
    endpointId: 'home',
    route: '/',
    parentSection: 'Core',
    label: 'Home',
    districtId: 'central-nexus',
    floorIndex: 0,
    roomId: 'cn-arrival-atrium',
    roomName: 'Grand Arrival Atrium',
    roomPurpose: 'Orientation, recent work, and city entry concourse',
    roomArchetype: 'command-atrium',
    slot: { col: 0, row: 0, totalCols: 3, totalRows: 2 },
    workstationLabel: 'Orientation Desk',
    workstationActionLabel: 'Open home overview',
    entryDoorLabel: 'North Civic Portal',
    navigationPath: 'Plaza → North Civic Portal → L1 Grand Arrival Atrium',
    lightingMood: 'civic-neutral',
    accentHex: '#a855f7',
    interfaceMode: 'explore',
  }),
  makeRoom({
    endpointId: 'auth-login',
    route: '/login',
    parentSection: 'Account',
    label: 'Sign in',
    districtId: 'central-nexus',
    floorIndex: 0,
    roomId: 'cn-signin-booth',
    roomName: 'Access Sign-In Chamber',
    roomPurpose: 'Secure account sign-in and session start',
    roomArchetype: 'auth-kiosk',
    slot: { col: 1, row: 0, totalCols: 3, totalRows: 2 },
    workstationLabel: 'Sign-In Terminal',
    workstationActionLabel: 'Open sign in',
    entryDoorLabel: 'L1 West Access Arch',
    navigationPath: 'L1 Atrium → West Access Corridor → Sign-In Chamber',
    lightingMood: 'civic-neutral',
    accentHex: '#8b5cf6',
    interfaceMode: 'split',
  }),
  makeRoom({
    endpointId: 'auth-register',
    route: '/register',
    parentSection: 'Account',
    label: 'Create account',
    districtId: 'central-nexus',
    floorIndex: 0,
    roomId: 'cn-onboarding-desk',
    roomName: 'Resident Registration Desk',
    roomPurpose: 'New member onboarding and credential enrollment',
    roomArchetype: 'auth-kiosk',
    slot: { col: 2, row: 0, totalCols: 3, totalRows: 2 },
    workstationLabel: 'Registration Desk',
    workstationActionLabel: 'Create account',
    entryDoorLabel: 'L1 East Access Arch',
    navigationPath: 'L1 Atrium → East Access Corridor → Registration Desk',
    lightingMood: 'civic-neutral',
    accentHex: '#a855f7',
    interfaceMode: 'split',
  }),
  makeRoom({
    endpointId: 'auth-verify',
    route: '/verify-email',
    parentSection: 'Account',
    label: 'Verify email',
    districtId: 'central-nexus',
    floorIndex: 0,
    roomId: 'cn-verification-alcove',
    roomName: 'Email Verification Alcove',
    roomPurpose: 'Confirm ownership of registered email address',
    roomArchetype: 'auth-kiosk',
    slot: { col: 0, row: 1, totalCols: 4, totalRows: 2 },
    workstationLabel: 'Verification Console',
    workstationActionLabel: 'Verify email',
    entryDoorLabel: 'L1 South Access Door',
    navigationPath: 'L1 Atrium → South Wing → Email Verification Alcove',
    lightingMood: 'vault-quiet',
    accentHex: '#8b5cf6',
    interfaceMode: 'split',
  }),
  makeRoom({
    endpointId: 'auth-forgot',
    route: '/forgot-password',
    parentSection: 'Account',
    label: 'Forgot password',
    districtId: 'central-nexus',
    floorIndex: 0,
    roomId: 'cn-recovery-bay',
    roomName: 'Credential Recovery Bay',
    roomPurpose: 'Initiate password recovery safely',
    roomArchetype: 'auth-kiosk',
    slot: { col: 1, row: 1, totalCols: 4, totalRows: 2 },
    workstationLabel: 'Recovery Terminal',
    workstationActionLabel: 'Recover password',
    entryDoorLabel: 'L1 South-Center Door',
    navigationPath: 'L1 Atrium → South Wing → Credential Recovery Bay',
    lightingMood: 'vault-quiet',
    accentHex: '#6366f1',
    interfaceMode: 'split',
  }),
  makeRoom({
    endpointId: 'auth-reset',
    route: '/reset-password',
    parentSection: 'Account',
    label: 'Reset password',
    districtId: 'central-nexus',
    floorIndex: 0,
    roomId: 'cn-reset-vault',
    roomName: 'Password Reset Vault',
    roomPurpose: 'Apply a new account password with verification token',
    roomArchetype: 'auth-kiosk',
    slot: { col: 2, row: 1, totalCols: 4, totalRows: 2 },
    workstationLabel: 'Reset Terminal',
    workstationActionLabel: 'Reset password',
    entryDoorLabel: 'L1 South-East Door',
    navigationPath: 'L1 Atrium → South Wing → Password Reset Vault',
    lightingMood: 'vault-quiet',
    accentHex: '#6366f1',
    interfaceMode: 'split',
  }),
  makeRoom({
    endpointId: 'notifications',
    route: '/notifications',
    parentSection: 'Signals',
    label: 'Notifications',
    districtId: 'central-nexus',
    floorIndex: 0,
    roomId: 'cn-notifications-desk',
    roomName: 'Notifications & Dispatch Desk',
    roomPurpose: 'Grouped updates, invites, mentions, and alert preferences',
    roomArchetype: 'analytics-observatory',
    slot: { col: 3, row: 1, totalCols: 4, totalRows: 2 },
    workstationLabel: 'Notification Console',
    workstationActionLabel: 'Open notifications',
    entryDoorLabel: 'L1 East Signal Arch',
    navigationPath: 'Plaza → North Civic Portal → L1 Notifications & Dispatch Desk',
    lightingMood: 'observatory-cool',
    accentHex: '#a855f7',
    interfaceMode: 'split',
  }),
  makeRoom({
    endpointId: 'settings',
    route: '/settings',
    parentSection: 'Preferences',
    label: 'Settings',
    districtId: 'central-nexus',
    floorIndex: 1,
    roomId: 'cn-settings-suite',
    roomName: 'System Preferences Suite',
    roomPurpose: 'Security, privacy, API keys, and connected services',
    roomArchetype: 'settings-control',
    slot: { col: 0, row: 0, totalCols: 3, totalRows: 1 },
    workstationLabel: 'Preferences Console',
    workstationActionLabel: 'Open settings',
    entryDoorLabel: 'L2 West Suite Door',
    navigationPath: 'Lift / Stair to L2 → West Suite → System Preferences',
    lightingMood: 'studio-crisp',
    accentHex: '#a855f7',
    interfaceMode: 'split',
    requiresAuth: true,
  }),
  makeRoom({
    endpointId: 'ecosystem',
    route: '/ecosystem',
    parentSection: 'Preferences',
    label: 'Ecosystem',
    districtId: 'central-nexus',
    floorIndex: 1,
    roomId: 'cn-ecosystem-switchboard',
    roomName: 'Ecosystem Switchboard',
    roomPurpose: 'Customize experience profile, optional modules, and capabilities',
    roomArchetype: 'settings-control',
    slot: { col: 1, row: 0, totalCols: 3, totalRows: 1 },
    workstationLabel: 'Capability Switchboard',
    workstationActionLabel: 'Configure ecosystem',
    entryDoorLabel: 'L2 Center Gallery Door',
    navigationPath: 'Lift / Stair to L2 → Center Gallery → Ecosystem Switchboard',
    lightingMood: 'studio-crisp',
    accentHex: '#8b5cf6',
    interfaceMode: 'split',
  }),
  makeRoom({
    endpointId: 'contact',
    route: '/contact',
    parentSection: 'Info',
    label: 'Contact',
    districtId: 'central-nexus',
    floorIndex: 1,
    roomId: 'cn-concierge-desk',
    roomName: 'Civic Concierge Office',
    roomPurpose: 'Governance inquiries, security disclosures, and deployment contacts',
    roomArchetype: 'reception-desk',
    slot: { col: 2, row: 0, totalCols: 3, totalRows: 1 },
    workstationLabel: 'Concierge Counter',
    workstationActionLabel: 'View contact info',
    entryDoorLabel: 'L2 East Office Door',
    navigationPath: 'Lift / Stair to L2 → East Wing → Civic Concierge Office',
    lightingMood: 'warm-library',
    accentHex: '#a855f7',
    interfaceMode: 'split',
  }),
  makeRoom({
    endpointId: 'admin',
    route: '/admin',
    parentSection: 'Operations',
    label: 'Admin & Operations',
    districtId: 'central-nexus',
    floorIndex: 2,
    roomId: 'cn-admin-ops',
    roomName: 'Operations Control Deck',
    roomPurpose: 'Aggregate platform metrics, restrictions, and notices',
    roomArchetype: 'admin-ops',
    slot: { col: 0, row: 0, totalCols: 1, totalRows: 1 },
    workstationLabel: 'Operations Desk',
    workstationActionLabel: 'Open admin ops',
    entryDoorLabel: 'L3 Restricted Operations Door',
    navigationPath: 'Lift to L3 → Restricted Operations Deck',
    lightingMood: 'observatory-cool',
    accentHex: '#6366f1',
    interfaceMode: 'focus',
    requiresAuth: true,
  }),

  // ═══════════════════════════════════════════════════════════════════════
  // 2. PROJECT DISTRICT — Project District Pavilion (L1–L3)
  // ═══════════════════════════════════════════════════════════════════════
  makeRoom({
    endpointId: 'discover',
    route: '/discover',
    parentSection: 'Projects',
    label: 'Projects',
    districtId: 'project-district',
    floorIndex: 0,
    roomId: 'pd-discovery-gallery',
    roomName: 'Project Discovery Gallery',
    roomPurpose: 'Browse ideas, active builds, and established repositories',
    roomArchetype: 'exhibition-gallery',
    slot: { col: 0, row: 0, totalCols: 3, totalRows: 1 },
    workstationLabel: 'Discovery Kiosk',
    workstationActionLabel: 'Browse projects',
    entryDoorLabel: 'West Pavilion Portal',
    navigationPath: 'Plaza → West Pavilion Portal → L1 Discovery Gallery',
    lightingMood: 'studio-crisp',
    accentHex: '#22d3ee',
    interfaceMode: 'split',
  }),
  makeRoom({
    endpointId: 'project-create',
    route: '/projects/create',
    parentSection: 'Projects',
    label: 'New project',
    districtId: 'project-district',
    floorIndex: 0,
    roomId: 'pd-creation-studio',
    roomName: 'Project Creation Studio',
    roomPurpose: 'Draft a new project brief or link a repository',
    roomArchetype: 'planning-table',
    slot: { col: 1, row: 0, totalCols: 3, totalRows: 1 },
    workstationLabel: 'Studio Drafting Table',
    workstationActionLabel: 'Start new project',
    entryDoorLabel: 'L1 North Studio Arch',
    navigationPath: 'L1 Gallery → North Studio Arch → Project Creation Studio',
    lightingMood: 'studio-crisp',
    accentHex: '#06b6d4',
    interfaceMode: 'split',
  }),
  makeRoom({
    endpointId: 'extensions',
    route: '/extensions',
    parentSection: 'Projects',
    label: 'Extensions',
    districtId: 'project-district',
    floorIndex: 0,
    roomId: 'pd-extensions-atelier',
    roomName: 'Extensions Atelier',
    roomPurpose: 'Browse declarative templates, widgets, themes, and creator packs',
    roomArchetype: 'tool-workshop',
    slot: { col: 2, row: 0, totalCols: 3, totalRows: 1 },
    workstationLabel: 'Atelier Workbench',
    workstationActionLabel: 'Explore extensions',
    entryDoorLabel: 'L1 South Workshop Door',
    navigationPath: 'L1 Gallery → South Wing → Extensions Atelier',
    lightingMood: 'studio-crisp',
    accentHex: '#22d3ee',
    interfaceMode: 'split',
  }),
  makeRoom({
    endpointId: 'project-overview',
    route: '/projects/:slug',
    parentSection: 'Project Workspace',
    label: 'Project Overview',
    districtId: 'project-district',
    floorIndex: 1,
    roomId: 'pd-project-command',
    roomName: 'Project Command Room',
    roomPurpose: 'Active project sanctuary overview, goals, and quick controls',
    roomArchetype: 'project-studio',
    slot: { col: 0, row: 0, totalCols: 4, totalRows: 2 },
    workstationLabel: 'Project Core Console',
    workstationActionLabel: 'Open project overview',
    entryDoorLabel: 'L2 Command Door',
    navigationPath: 'Lift / Stair to L2 → Project Command Room',
    lightingMood: 'studio-crisp',
    accentHex: '#22d3ee',
    interfaceMode: 'sanctuary',
  }),
  makeRoom({
    endpointId: 'project-tasks',
    route: '/projects/:slug?tab=tasks',
    parentSection: 'Project Workspace',
    label: 'Project Tasks',
    districtId: 'project-district',
    floorIndex: 1,
    roomId: 'pd-project-tasks',
    roomName: 'Project Task Bay',
    roomPurpose: 'Kanban status lanes and task assignments for this project',
    roomArchetype: 'kanban-court',
    slot: { col: 1, row: 0, totalCols: 4, totalRows: 2 },
    workstationLabel: 'Task Board Wall',
    workstationActionLabel: 'Open task bay',
    entryDoorLabel: 'L2 Task Bay Arch',
    navigationPath: 'L2 Corridor → Task Bay',
    lightingMood: 'studio-crisp',
    accentHex: '#38bdf8',
    interfaceMode: 'sanctuary',
  }),
  makeRoom({
    endpointId: 'project-discussions',
    route: '/projects/:slug?tab=discussions',
    parentSection: 'Project Workspace',
    label: 'Project Discussions',
    districtId: 'project-district',
    floorIndex: 1,
    roomId: 'pd-project-discussions',
    roomName: 'Project Discussion Room',
    roomPurpose: 'Threaded project critiques, RFCs, and team debates',
    roomArchetype: 'forum-lounge',
    slot: { col: 0, row: 1, totalCols: 4, totalRows: 2 },
    workstationLabel: 'Discussion Table',
    workstationActionLabel: 'Open discussions',
    entryDoorLabel: 'L2 Lounge Door',
    navigationPath: 'L2 South Corridor → Project Discussion Room',
    lightingMood: 'warm-library',
    accentHex: '#22d3ee',
    interfaceMode: 'sanctuary',
  }),
  makeRoom({
    endpointId: 'project-team',
    route: '/projects/:slug?tab=team',
    parentSection: 'Project Workspace',
    label: 'Project Team',
    districtId: 'project-district',
    floorIndex: 1,
    roomId: 'pd-project-team',
    roomName: 'Project Team Commons',
    roomPurpose: 'Active contributors, ownership, and invitations',
    roomArchetype: 'meeting-room',
    slot: { col: 1, row: 1, totalCols: 4, totalRows: 2 },
    workstationLabel: 'Team Roster Table',
    workstationActionLabel: 'View team',
    entryDoorLabel: 'L2 Team Suite Door',
    navigationPath: 'L2 South Corridor → Team Commons',
    lightingMood: 'civic-neutral',
    accentHex: '#06b6d4',
    interfaceMode: 'sanctuary',
  }),
  makeRoom({
    endpointId: 'project-github',
    route: '/projects/:slug?tab=github',
    parentSection: 'Project Workspace',
    label: 'Repository Sync',
    districtId: 'project-district',
    floorIndex: 1,
    roomId: 'pd-project-github',
    roomName: 'Repository Sync Bay',
    roomPurpose: 'Linked repository metadata and branch synchronization',
    roomArchetype: 'coding-lab',
    slot: { col: 2, row: 1, totalCols: 4, totalRows: 2 },
    workstationLabel: 'Sync Console',
    workstationActionLabel: 'Open repository sync',
    entryDoorLabel: 'L2 Sync Bay Door',
    navigationPath: 'L2 South Corridor → Repository Sync Bay',
    lightingMood: 'studio-crisp',
    accentHex: '#22d3ee',
    interfaceMode: 'sanctuary',
  }),
  makeRoom({
    endpointId: 'project-settings',
    route: '/projects/:slug?tab=settings',
    parentSection: 'Project Workspace',
    label: 'Project Settings',
    districtId: 'project-district',
    floorIndex: 1,
    roomId: 'pd-project-settings',
    roomName: 'Project Control Office',
    roomPurpose: 'Visibility, license, metadata, and archival controls',
    roomArchetype: 'settings-control',
    slot: { col: 3, row: 1, totalCols: 4, totalRows: 2 },
    workstationLabel: 'Control Console',
    workstationActionLabel: 'Open project settings',
    entryDoorLabel: 'L2 Control Office Door',
    navigationPath: 'L2 South Corridor → Project Control Office',
    lightingMood: 'vault-quiet',
    accentHex: '#0891b2',
    interfaceMode: 'sanctuary',
  }),
  makeRoom({
    endpointId: 'organizations',
    route: '/organizations',
    parentSection: 'Organizations',
    label: 'Organizations',
    districtId: 'project-district',
    floorIndex: 2,
    roomId: 'pd-orgs-hall',
    roomName: 'Organizations Directory Hall',
    roomPurpose: 'Teams, project portfolios, and organization announcements',
    roomArchetype: 'exhibition-gallery',
    slot: { col: 0, row: 0, totalCols: 2, totalRows: 1 },
    workstationLabel: 'Organizations Directory',
    workstationActionLabel: 'Browse organizations',
    entryDoorLabel: 'L3 West Hall Door',
    navigationPath: 'Lift to L3 → Organizations Directory Hall',
    lightingMood: 'civic-neutral',
    accentHex: '#22d3ee',
    interfaceMode: 'split',
  }),
  makeRoom({
    endpointId: 'organization-detail',
    route: '/organizations/:slug',
    parentSection: 'Organizations',
    label: 'Organization Suite',
    districtId: 'project-district',
    floorIndex: 2,
    roomId: 'pd-org-suite',
    roomName: 'Organization Executive Suite',
    roomPurpose: 'Dedicated workspace for a specific organization and its repos',
    roomArchetype: 'meeting-room',
    slot: { col: 1, row: 0, totalCols: 2, totalRows: 1 },
    workstationLabel: 'Organization Table',
    workstationActionLabel: 'Open organization',
    entryDoorLabel: 'L3 East Suite Door',
    navigationPath: 'Lift to L3 → Organization Executive Suite',
    lightingMood: 'studio-crisp',
    accentHex: '#06b6d4',
    interfaceMode: 'split',
  }),

  // ═══════════════════════════════════════════════════════════════════════
  // 3. TASK COURT — Task Court Operations Hall (L1–L3)
  // ═══════════════════════════════════════════════════════════════════════
  makeRoom({
    endpointId: 'dashboard',
    route: '/dashboard',
    parentSection: 'Work',
    label: 'Dashboard',
    districtId: 'task-court',
    floorIndex: 0,
    roomId: 'tc-workflow-court',
    roomName: 'Personal Workflow Court',
    roomPurpose: 'Assigned tasks, daily focus, saved projects, and invitations',
    roomArchetype: 'kanban-court',
    slot: { col: 0, row: 0, totalCols: 3, totalRows: 1 },
    workstationLabel: 'Focus Command Desk',
    workstationActionLabel: 'Open dashboard',
    entryDoorLabel: 'North Operations Portal',
    navigationPath: 'Plaza → North Portal → L1 Personal Workflow Court',
    lightingMood: 'studio-crisp',
    accentHex: '#a855f7',
    interfaceMode: 'split',
  }),
  makeRoom({
    endpointId: 'dashboard-backlog',
    route: '/dashboard?status=open',
    parentSection: 'Task Territories',
    label: 'Backlog Tasks',
    districtId: 'task-court',
    floorIndex: 0,
    roomId: 'tc-backlog-territory',
    roomName: 'Backlog Territory',
    roomPurpose: 'Open and queued tasks awaiting active execution',
    roomArchetype: 'kanban-court',
    slot: { col: 1, row: 0, totalCols: 3, totalRows: 1 },
    workstationLabel: 'Backlog Intake Desk',
    workstationActionLabel: 'View open tasks',
    entryDoorLabel: 'L1 Backlog Arch',
    navigationPath: 'L1 Workflow Court → Backlog Territory',
    lightingMood: 'studio-crisp',
    accentHex: '#94a3b8',
    interfaceMode: 'split',
  }),
  makeRoom({
    endpointId: 'dashboard-in-progress',
    route: '/dashboard?status=in_progress',
    parentSection: 'Task Territories',
    label: 'In Progress Tasks',
    districtId: 'task-court',
    floorIndex: 0,
    roomId: 'tc-progress-territory',
    roomName: 'In Progress Territory',
    roomPurpose: 'Actively worked tasks and live build lanes',
    roomArchetype: 'kanban-court',
    slot: { col: 2, row: 0, totalCols: 3, totalRows: 1 },
    workstationLabel: 'Active Build Console',
    workstationActionLabel: 'View in-progress tasks',
    entryDoorLabel: 'L1 Active Lane Arch',
    navigationPath: 'L1 Workflow Court → In Progress Territory',
    lightingMood: 'studio-crisp',
    accentHex: '#60a5fa',
    interfaceMode: 'split',
  }),
  makeRoom({
    endpointId: 'dashboard-in-review',
    route: '/dashboard?status=in_review',
    parentSection: 'Task Territories',
    label: 'In Review Tasks',
    districtId: 'task-court',
    floorIndex: 1,
    roomId: 'tc-review-territory',
    roomName: 'In Review Territory',
    roomPurpose: 'Verification checks, peer review, and sign-off queue',
    roomArchetype: 'planning-table',
    slot: { col: 0, row: 0, totalCols: 2, totalRows: 1 },
    workstationLabel: 'Review Inspection Table',
    workstationActionLabel: 'View tasks in review',
    entryDoorLabel: 'L2 Review Wing Door',
    navigationPath: 'Stair / Lift to L2 → In Review Territory',
    lightingMood: 'focused-amber',
    accentHex: '#f59e0b',
    interfaceMode: 'split',
  }),
  makeRoom({
    endpointId: 'dashboard-completed',
    route: '/dashboard?status=completed',
    parentSection: 'Task Territories',
    label: 'Completed Tasks',
    districtId: 'task-court',
    floorIndex: 1,
    roomId: 'tc-completed-territory',
    roomName: 'Completed Territory',
    roomPurpose: 'Delivered work items and verified completions',
    roomArchetype: 'trophy-gallery',
    slot: { col: 1, row: 0, totalCols: 2, totalRows: 1 },
    workstationLabel: 'Completion Ledger Desk',
    workstationActionLabel: 'View completed tasks',
    entryDoorLabel: 'L2 Completion Wing Door',
    navigationPath: 'Stair / Lift to L2 → Completed Territory',
    lightingMood: 'civic-neutral',
    accentHex: '#34d399',
    interfaceMode: 'split',
  }),
  makeRoom({
    endpointId: 'cloud',
    route: '/cloud',
    parentSection: 'Work',
    label: 'Cloud',
    districtId: 'task-court',
    floorIndex: 2,
    roomId: 'tc-cloud-bay',
    roomName: 'Cloud Compute Control Bay',
    roomPurpose: 'Linux dev container and remote desktop control plane',
    roomArchetype: 'server-bay',
    slot: { col: 0, row: 0, totalCols: 2, totalRows: 1 },
    workstationLabel: 'Compute Rack Console',
    workstationActionLabel: 'Open cloud control',
    entryDoorLabel: 'L3 East Compute Door',
    navigationPath: 'Lift / Stair to L3 → Cloud Compute Control Bay',
    lightingMood: 'observatory-cool',
    accentHex: '#8b5cf6',
    interfaceMode: 'split',
  }),
  makeRoom({
    endpointId: 'assistant',
    route: '/assistant',
    parentSection: 'Tools',
    label: 'Assistant',
    districtId: 'task-court',
    floorIndex: 2,
    roomId: 'tc-assistant-study',
    roomName: 'Authorized Assistant Studio',
    roomPurpose: 'Optional user-controlled assistant with explicit authorization modes',
    roomArchetype: 'mentor-study',
    slot: { col: 1, row: 0, totalCols: 2, totalRows: 1 },
    workstationLabel: 'Authorization Desk',
    workstationActionLabel: 'Open assistant studio',
    entryDoorLabel: 'L3 Assistant Studio Door',
    navigationPath: 'Lift / Stair to L3 → Authorized Assistant Studio',
    lightingMood: 'vault-quiet',
    accentHex: '#a855f7',
    interfaceMode: 'split',
  }),

  // ═══════════════════════════════════════════════════════════════════════
  // 4. ARCHIVE — Archive Knowledge Library (L1–L3)
  // ═══════════════════════════════════════════════════════════════════════
  makeRoom({
    endpointId: 'repositories',
    route: '/repositories',
    parentSection: 'Knowledge',
    label: 'Repositories',
    districtId: 'archive',
    floorIndex: 0,
    roomId: 'ar-repo-stacks',
    roomName: 'Repository Stacks Hall',
    roomPurpose: 'Index of source repositories, languages, and build artifacts',
    roomArchetype: 'archive-stacks',
    slot: { col: 0, row: 0, totalCols: 2, totalRows: 1 },
    workstationLabel: 'Stacks Index Desk',
    workstationActionLabel: 'Open repositories',
    entryDoorLabel: 'East Library Portal',
    navigationPath: 'Plaza → East Library Portal → L1 Repository Stacks',
    lightingMood: 'warm-library',
    accentHex: '#f59e0b',
    interfaceMode: 'split',
  }),
  makeRoom({
    endpointId: 'search',
    route: '/search',
    parentSection: 'Knowledge',
    label: 'Search',
    districtId: 'archive',
    floorIndex: 0,
    roomId: 'ar-catalog-desk',
    roomName: 'Index Search Atrium',
    roomPurpose: 'Search across projects, people, discussions, and extensions',
    roomArchetype: 'catalog-desk',
    slot: { col: 1, row: 0, totalCols: 2, totalRows: 1 },
    workstationLabel: 'Master Catalog Terminal',
    workstationActionLabel: 'Open search',
    entryDoorLabel: 'L1 Catalog Arch',
    navigationPath: 'L1 Stacks → Catalog Arch → Index Search Atrium',
    lightingMood: 'warm-library',
    accentHex: '#fbbf24',
    interfaceMode: 'split',
  }),
  makeRoom({
    endpointId: 'about',
    route: '/about',
    parentSection: 'Info',
    label: 'About',
    districtId: 'archive',
    floorIndex: 1,
    roomId: 'ar-about-gallery',
    roomName: 'Platform Chronicle Gallery',
    roomPurpose: 'Mission, engineering principles, and platform overview',
    roomArchetype: 'exhibition-gallery',
    slot: { col: 0, row: 0, totalCols: 2, totalRows: 1 },
    workstationLabel: 'Chronicle Reading Desk',
    workstationActionLabel: 'Read about Draftwork',
    entryDoorLabel: 'L2 West Gallery Door',
    navigationPath: 'Lift / Stair to L2 → Platform Chronicle Gallery',
    lightingMood: 'warm-library',
    accentHex: '#f59e0b',
    interfaceMode: 'split',
  }),
  makeRoom({
    endpointId: 'guidelines',
    route: '/guidelines',
    parentSection: 'Info',
    label: 'Community guidelines',
    districtId: 'archive',
    floorIndex: 1,
    roomId: 'ar-guidelines-room',
    roomName: 'Community Guidelines Chamber',
    roomPurpose: 'Technical review norms, honesty standards, and onboarding etiquette',
    roomArchetype: 'reading-room',
    slot: { col: 1, row: 0, totalCols: 2, totalRows: 1 },
    workstationLabel: 'Standards Lectern',
    workstationActionLabel: 'Read guidelines',
    entryDoorLabel: 'L2 East Chamber Door',
    navigationPath: 'Lift / Stair to L2 → Community Guidelines Chamber',
    lightingMood: 'warm-library',
    accentHex: '#d97706',
    interfaceMode: 'split',
  }),
  makeRoom({
    endpointId: 'privacy',
    route: '/privacy',
    parentSection: 'Legal',
    label: 'Privacy policy',
    districtId: 'archive',
    floorIndex: 2,
    roomId: 'ar-privacy-vault',
    roomName: 'Privacy Charter Vault',
    roomPurpose: 'Credential storage, session security, and data retention charter',
    roomArchetype: 'vault-room',
    slot: { col: 0, row: 0, totalCols: 2, totalRows: 1 },
    workstationLabel: 'Charter Reading Table',
    workstationActionLabel: 'Read privacy policy',
    entryDoorLabel: 'L3 West Vault Door',
    navigationPath: 'Lift to L3 → Privacy Charter Vault',
    lightingMood: 'vault-quiet',
    accentHex: '#f59e0b',
    interfaceMode: 'split',
  }),
  makeRoom({
    endpointId: 'terms',
    route: '/terms',
    parentSection: 'Legal',
    label: 'Terms of use',
    districtId: 'archive',
    floorIndex: 2,
    roomId: 'ar-terms-chamber',
    roomName: 'Terms & License Chamber',
    roomPurpose: 'Open licensing obligations and acceptable use rules',
    roomArchetype: 'vault-room',
    slot: { col: 1, row: 0, totalCols: 2, totalRows: 1 },
    workstationLabel: 'License Desk',
    workstationActionLabel: 'Read terms of use',
    entryDoorLabel: 'L3 East Vault Door',
    navigationPath: 'Lift to L3 → Terms & License Chamber',
    lightingMood: 'vault-quiet',
    accentHex: '#d97706',
    interfaceMode: 'split',
  }),

  makeRoom({
    endpointId: 'project-docs',
    route: '/projects/:slug?tab=knowledge',
    parentSection: 'Knowledge',
    label: 'Project Docs',
    districtId: 'archive',
    floorIndex: 0,
    roomId: 'ar-project-docs',
    roomName: 'Project Docs Reading Room',
    roomPurpose: 'Project specifications, guides, research notes, and decision logs',
    roomArchetype: 'reading-room',
    slot: { col: 2, row: 0, totalCols: 3, totalRows: 1 },
    workstationLabel: 'Documentation Desk',
    workstationActionLabel: 'Open project docs',
    entryDoorLabel: 'L1 Docs Reading Room Door',
    navigationPath: 'Plaza → East Archive Portal → L1 Project Docs Reading Room',
    lightingMood: 'warm-library',
    accentHex: '#d97706',
    interfaceMode: 'sanctuary',
  }),

  // ═══════════════════════════════════════════════════════════════════════
  // 5. OBSERVATORY — Observatory Horizon Complex (L1–L2)
  // ═══════════════════════════════════════════════════════════════════════
  makeRoom({
    endpointId: 'observatory-roadmap',
    route: '/roadmap',
    aliases: ['/analytics'],
    parentSection: 'Milestones & Roadmaps',
    label: 'Global Roadmaps',
    districtId: 'observatory',
    floorIndex: 0,
    roomId: 'ob-horizon-overview',
    roomName: 'Horizon Progress Hall',
    roomPurpose: 'Cross-project maturity stages, open tasks, categories, and roadmap index',
    roomArchetype: 'analytics-observatory',
    slot: { col: 0, row: 0, totalCols: 2, totalRows: 1 },
    workstationLabel: 'Horizon Progress Console',
    workstationActionLabel: 'Open global roadmaps',
    entryDoorLabel: 'South Observatory Portal',
    navigationPath: 'Plaza → South Portal → L1 Horizon Progress Hall',
    lightingMood: 'observatory-cool',
    accentHex: '#3b82f6',
    interfaceMode: 'split',
  }),
  makeRoom({
    endpointId: 'project-roadmap',
    route: '/projects/:slug?tab=roadmap',
    parentSection: 'Milestones & Roadmaps',
    label: 'Project Roadmap',
    districtId: 'observatory',
    floorIndex: 0,
    roomId: 'ob-roadmap-hall',
    roomName: 'Roadmap & Milestones Hall',
    roomPurpose: 'Milestones, release horizons, timelines, and sequencing wall',
    roomArchetype: 'timeline-gallery',
    slot: { col: 1, row: 0, totalCols: 2, totalRows: 1 },
    workstationLabel: 'Milestone Timeline Table',
    workstationActionLabel: 'Open roadmap studio',
    entryDoorLabel: 'South Observatory Portal',
    navigationPath: 'Plaza → South Portal → L1 Roadmap & Milestones Hall',
    lightingMood: 'observatory-cool',
    accentHex: '#3b82f6',
    interfaceMode: 'sanctuary',
  }),
  makeRoom({
    endpointId: 'project-activity',
    route: '/projects/:slug?tab=activity',
    parentSection: 'Signals',
    label: 'Project Activity',
    districtId: 'observatory',
    floorIndex: 1,
    roomId: 'ob-project-activity',
    roomName: 'Project Activity Observatory',
    roomPurpose: 'Chronological stream of project commits, reviews, and progress',
    roomArchetype: 'analytics-observatory',
    slot: { col: 0, row: 0, totalCols: 1, totalRows: 1 },
    workstationLabel: 'Activity & Progress Wall',
    workstationActionLabel: 'Inspect activity feed',
    entryDoorLabel: 'L2 Horizon Deck Door',
    navigationPath: 'Lift / Stair to L2 → Project Activity Observatory',
    lightingMood: 'observatory-cool',
    accentHex: '#60a5fa',
    interfaceMode: 'sanctuary',
  }),

  // ═══════════════════════════════════════════════════════════════════════
  // 6. COMMONS — Commons Civic House (L1–L3)
  // ═══════════════════════════════════════════════════════════════════════
  makeRoom({
    endpointId: 'community',
    route: '/community',
    parentSection: 'Community',
    label: 'Community',
    districtId: 'commons',
    floorIndex: 0,
    roomId: 'cm-community-hall',
    roomName: 'Community Discussion Hall',
    roomPurpose: 'Open technical discussions, questions, and topic channels',
    roomArchetype: 'forum-lounge',
    slot: { col: 0, row: 0, totalCols: 4, totalRows: 2 },
    workstationLabel: 'Town Hall Desk',
    workstationActionLabel: 'Open community hall',
    entryDoorLabel: 'East Commons Portal',
    navigationPath: 'Plaza → East Portal → L1 Community Discussion Hall',
    lightingMood: 'warm-library',
    accentHex: '#f59e0b',
    interfaceMode: 'split',
  }),
  makeRoom({
    endpointId: 'network-discover',
    route: '/network',
    aliases: ['/network?tab=discover'],
    parentSection: 'Network',
    label: 'Network',
    districtId: 'commons',
    floorIndex: 0,
    roomId: 'cm-network-lobby',
    roomName: 'Network Discovery Lounge',
    roomPurpose: 'Match with developers by shared goals and complementary skills',
    roomArchetype: 'forum-lounge',
    slot: { col: 1, row: 0, totalCols: 4, totalRows: 2 },
    workstationLabel: 'Matching Lounge Desk',
    workstationActionLabel: 'Discover people',
    entryDoorLabel: 'L1 Lounge Arch',
    navigationPath: 'L1 Hall → Network Discovery Lounge',
    lightingMood: 'warm-library',
    accentHex: '#fbbf24',
    interfaceMode: 'split',
  }),
  makeRoom({
    endpointId: 'network-messages',
    route: '/network?tab=messages',
    parentSection: 'Network',
    label: 'Messages',
    districtId: 'commons',
    floorIndex: 0,
    roomId: 'cm-messages-booth',
    roomName: 'Private Messaging Suites',
    roomPurpose: 'Direct and group conversations with pins, reactions, and search',
    roomArchetype: 'private-booth',
    slot: { col: 2, row: 0, totalCols: 4, totalRows: 2 },
    workstationLabel: 'Message Suite Terminal',
    workstationActionLabel: 'Open messages',
    entryDoorLabel: 'L1 Acoustic Suite Door',
    navigationPath: 'L1 Hall → Acoustic Corridor → Private Messaging Suites',
    lightingMood: 'vault-quiet',
    accentHex: '#f59e0b',
    interfaceMode: 'split',
    requiresAuth: true,
  }),
  makeRoom({
    endpointId: 'network-spaces',
    route: '/network?tab=spaces',
    parentSection: 'Network',
    label: 'Spaces',
    districtId: 'commons',
    floorIndex: 0,
    roomId: 'cm-spaces-cloister',
    roomName: 'Topic Spaces Cloister',
    roomPurpose: 'Topic, research, project, and hobby channel rooms',
    roomArchetype: 'meeting-room',
    slot: { col: 3, row: 0, totalCols: 4, totalRows: 2 },
    workstationLabel: 'Channel Console',
    workstationActionLabel: 'Open spaces',
    entryDoorLabel: 'L1 Cloister Arch',
    navigationPath: 'L1 Hall → Topic Spaces Cloister',
    lightingMood: 'warm-library',
    accentHex: '#d97706',
    interfaceMode: 'split',
  }),
  makeRoom({
    endpointId: 'network-events',
    route: '/network?tab=events',
    parentSection: 'Network',
    label: 'Events',
    districtId: 'commons',
    floorIndex: 0,
    roomId: 'cm-events-pavilion',
    roomName: 'Events & Meetup Pavilion',
    roomPurpose: 'Workshops, study groups, meetups, and community hackathons',
    roomArchetype: 'lecture-hall',
    slot: { col: 0, row: 1, totalCols: 4, totalRows: 2 },
    workstationLabel: 'Events Podium',
    workstationActionLabel: 'Browse events',
    entryDoorLabel: 'L1 South Pavilion Door',
    navigationPath: 'L1 South Wing → Events & Meetup Pavilion',
    lightingMood: 'warm-library',
    accentHex: '#f59e0b',
    interfaceMode: 'split',
  }),
  makeRoom({
    endpointId: 'network-connections',
    route: '/network?tab=connections',
    parentSection: 'Network',
    label: 'Connections',
    districtId: 'commons',
    floorIndex: 0,
    roomId: 'cm-connections-parlor',
    roomName: 'Connections Parlor',
    roomPurpose: 'Accepted contacts and pending network requests',
    roomArchetype: 'meeting-room',
    slot: { col: 1, row: 1, totalCols: 4, totalRows: 2 },
    workstationLabel: 'Contacts Table',
    workstationActionLabel: 'Manage connections',
    entryDoorLabel: 'L1 Parlor Door',
    navigationPath: 'L1 South Wing → Connections Parlor',
    lightingMood: 'warm-library',
    accentHex: '#fbbf24',
    interfaceMode: 'split',
    requiresAuth: true,
  }),
  makeRoom({
    endpointId: 'network-preferences',
    route: '/network?tab=preferences',
    parentSection: 'Network',
    label: 'Network Preferences',
    districtId: 'commons',
    floorIndex: 0,
    roomId: 'cm-network-prefs',
    roomName: 'Matching Preferences Study',
    roomPurpose: 'Transparent editable interest tags for matching',
    roomArchetype: 'settings-control',
    slot: { col: 2, row: 1, totalCols: 4, totalRows: 2 },
    workstationLabel: 'Tag Editor Desk',
    workstationActionLabel: 'Edit preferences',
    entryDoorLabel: 'L1 Study Door',
    navigationPath: 'L1 South Wing → Matching Preferences Study',
    lightingMood: 'studio-crisp',
    accentHex: '#d97706',
    interfaceMode: 'split',
    requiresAuth: true,
  }),
  makeRoom({
    endpointId: 'guilds',
    route: '/guilds',
    parentSection: 'Groups',
    label: 'Guilds',
    districtId: 'commons',
    floorIndex: 1,
    roomId: 'cm-guilds-hall',
    roomName: 'Guilds Hall',
    roomPurpose: 'Browse developer guilds and collaborative chapters',
    roomArchetype: 'exhibition-gallery',
    slot: { col: 0, row: 0, totalCols: 5, totalRows: 1 },
    workstationLabel: 'Guild Banner Desk',
    workstationActionLabel: 'Browse guilds',
    entryDoorLabel: 'L2 Guilds Arch',
    navigationPath: 'Lift / Stair to L2 → Guilds Hall',
    lightingMood: 'warm-library',
    accentHex: '#f59e0b',
    interfaceMode: 'split',
  }),
  makeRoom({
    endpointId: 'guild-detail',
    route: '/guilds/:slug',
    parentSection: 'Groups',
    label: 'Guild Chapter',
    districtId: 'commons',
    floorIndex: 1,
    roomId: 'cm-guild-room',
    roomName: 'Guild Chapter Room',
    roomPurpose: 'Dedicated space for a guild chapter and its members',
    roomArchetype: 'meeting-room',
    slot: { col: 1, row: 0, totalCols: 5, totalRows: 1 },
    workstationLabel: 'Chapter Table',
    workstationActionLabel: 'Open guild chapter',
    entryDoorLabel: 'L2 Chapter Door',
    navigationPath: 'L2 Mezzanine → Guild Chapter Room',
    lightingMood: 'warm-library',
    accentHex: '#d97706',
    interfaceMode: 'split',
  }),
  makeRoom({
    endpointId: 'collaboration',
    route: '/collaboration',
    parentSection: 'Groups',
    label: 'Collaboration',
    districtId: 'commons',
    floorIndex: 1,
    roomId: 'cm-collab-studio',
    roomName: 'Collaboration Match Studio',
    roomPurpose: 'Team formation, pairing boards, and active collab requests',
    roomArchetype: 'planning-table',
    slot: { col: 2, row: 0, totalCols: 5, totalRows: 1 },
    workstationLabel: 'Pairing Table',
    workstationActionLabel: 'Open collaboration',
    entryDoorLabel: 'L2 Studio Door',
    navigationPath: 'L2 Mezzanine → Collaboration Match Studio',
    lightingMood: 'studio-crisp',
    accentHex: '#f59e0b',
    interfaceMode: 'split',
  }),
  makeRoom({
    endpointId: 'opportunities',
    route: '/opportunities',
    parentSection: 'Careers',
    label: 'Opportunities',
    districtId: 'commons',
    floorIndex: 1,
    roomId: 'cm-opportunities-board',
    roomName: 'Opportunities Boardroom',
    roomPurpose: 'Open engineering roles and project calls',
    roomArchetype: 'planning-table',
    slot: { col: 3, row: 0, totalCols: 5, totalRows: 1 },
    workstationLabel: 'Roles Board',
    workstationActionLabel: 'Browse opportunities',
    entryDoorLabel: 'L2 Boardroom Door',
    navigationPath: 'L2 Mezzanine → Opportunities Boardroom',
    lightingMood: 'civic-neutral',
    accentHex: '#fbbf24',
    interfaceMode: 'split',
  }),
  makeRoom({
    endpointId: 'talent',
    route: '/talent',
    parentSection: 'Careers',
    label: 'Talent Hub',
    districtId: 'commons',
    floorIndex: 1,
    roomId: 'cm-talent-gallery',
    roomName: 'Talent Discovery Gallery',
    roomPurpose: 'Opt-in developer discovery and availability directory',
    roomArchetype: 'profile-gallery',
    slot: { col: 4, row: 0, totalCols: 5, totalRows: 1 },
    workstationLabel: 'Talent Index Desk',
    workstationActionLabel: 'Open talent hub',
    entryDoorLabel: 'L2 East Gallery Door',
    navigationPath: 'L2 Mezzanine → Talent Discovery Gallery',
    lightingMood: 'civic-neutral',
    accentHex: '#f59e0b',
    interfaceMode: 'split',
  }),
  makeRoom({
    endpointId: 'profile',
    route: '/u/:username',
    parentSection: 'Identity',
    label: 'Profile',
    districtId: 'commons',
    floorIndex: 2,
    roomId: 'cm-profile-studio',
    roomName: 'Developer Profile Studio',
    roomPurpose: 'Public member profile, bio, skills, and contributions',
    roomArchetype: 'profile-gallery',
    slot: { col: 0, row: 0, totalCols: 2, totalRows: 1 },
    workstationLabel: 'Profile Showcase Desk',
    workstationActionLabel: 'View profile',
    entryDoorLabel: 'L3 West Studio Door',
    navigationPath: 'Lift to L3 → Developer Profile Studio',
    lightingMood: 'civic-neutral',
    accentHex: '#fbbf24',
    interfaceMode: 'split',
  }),
  makeRoom({
    endpointId: 'portfolio',
    route: '/u/:username/portfolio',
    aliases: ['/portfolio/:username'],
    parentSection: 'Identity',
    label: 'Portfolio',
    districtId: 'commons',
    floorIndex: 2,
    roomId: 'cm-portfolio-gallery',
    roomName: 'Verified Portfolio Gallery',
    roomPurpose: 'Curated showcase of completed builds and public work',
    roomArchetype: 'exhibition-gallery',
    slot: { col: 1, row: 0, totalCols: 2, totalRows: 1 },
    workstationLabel: 'Portfolio Wall',
    workstationActionLabel: 'View portfolio',
    entryDoorLabel: 'L3 East Gallery Door',
    navigationPath: 'Lift to L3 → Verified Portfolio Gallery',
    lightingMood: 'studio-crisp',
    accentHex: '#f59e0b',
    interfaceMode: 'split',
  }),

  // ═══════════════════════════════════════════════════════════════════════
  // 7. FRONTIER — Frontier Competition Arena (L1–L3)
  // ═══════════════════════════════════════════════════════════════════════
  makeRoom({
    endpointId: 'gaming',
    route: '/gaming',
    parentSection: 'Gaming',
    label: 'Gaming Hub',
    districtId: 'frontier',
    floorIndex: 0,
    roomId: 'fr-arena-hub',
    roomName: 'Gaming Arena Floor',
    roomPurpose: 'Missions, quests, seasonal events, and progression tracks',
    roomArchetype: 'arena-bay',
    slot: { col: 0, row: 0, totalCols: 3, totalRows: 1 },
    workstationLabel: 'Arena Mission Console',
    workstationActionLabel: 'Open gaming hub',
    entryDoorLabel: 'West Arena Portal',
    navigationPath: 'Plaza → West Arena Portal → L1 Gaming Arena Floor',
    lightingMood: 'arena-electric',
    accentHex: '#22d3ee',
    interfaceMode: 'split',
  }),
  makeRoom({
    endpointId: 'gaming-nysor',
    route: '/gaming?track=nysor',
    parentSection: 'Gaming',
    label: 'Nysor Missions',
    districtId: 'frontier',
    floorIndex: 0,
    roomId: 'fr-nysor-missions',
    roomName: 'Nysor Missions Bay',
    roomPurpose: 'Independent Nysor graph, Dissolver, and documentation challenges',
    roomArchetype: 'arena-bay',
    slot: { col: 1, row: 0, totalCols: 3, totalRows: 1 },
    workstationLabel: 'Nysor Mission Terminal',
    workstationActionLabel: 'Open Nysor missions',
    entryDoorLabel: 'L1 Nysor Bay Arch',
    navigationPath: 'L1 Arena Floor → Nysor Missions Bay',
    lightingMood: 'arena-electric',
    accentHex: '#06b6d4',
    interfaceMode: 'split',
  }),
  makeRoom({
    endpointId: 'nysor-lobby',
    route: '/nysor',
    parentSection: 'Nysor',
    label: 'Nysor Ranked Lobby',
    districtId: 'frontier',
    floorIndex: 0,
    roomId: 'fr-nysor-lobby',
    roomName: 'Nysor Ranked Lobby',
    roomPurpose: 'Progress Recruit to Steward, specialize, and enter rank rooms',
    roomArchetype: 'ranked-lobby',
    slot: { col: 2, row: 0, totalCols: 3, totalRows: 1 },
    workstationLabel: 'Rank Terminal',
    workstationActionLabel: 'Enter Nysor lobby',
    entryDoorLabel: 'L1 Ranked Hall Gate',
    navigationPath: 'L1 Arena Floor → Nysor Ranked Lobby',
    lightingMood: 'arena-electric',
    accentHex: '#38bdf8',
    interfaceMode: 'split',
  }),
  makeRoom({
    endpointId: 'challenges',
    route: '/challenges',
    parentSection: 'Competition',
    label: 'Challenges',
    districtId: 'frontier',
    floorIndex: 1,
    roomId: 'fr-challenges-floor',
    roomName: 'Challenges Briefing Floor',
    roomPurpose: 'Browse active engineering and team challenges',
    roomArchetype: 'arena-bay',
    slot: { col: 0, row: 0, totalCols: 3, totalRows: 1 },
    workstationLabel: 'Briefing Console',
    workstationActionLabel: 'Browse challenges',
    entryDoorLabel: 'L2 Briefing Arch',
    navigationPath: 'Lift / Stair to L2 → Challenges Briefing Floor',
    lightingMood: 'arena-electric',
    accentHex: '#22d3ee',
    interfaceMode: 'split',
  }),
  makeRoom({
    endpointId: 'challenge-detail',
    route: '/challenges/:slug',
    parentSection: 'Competition',
    label: 'Challenge Room',
    districtId: 'frontier',
    floorIndex: 1,
    roomId: 'fr-challenge-bay',
    roomName: 'Challenge Execution Bay',
    roomPurpose: 'Isolated bay for tackling a specific challenge specification',
    roomArchetype: 'coding-lab',
    slot: { col: 1, row: 0, totalCols: 3, totalRows: 1 },
    workstationLabel: 'Execution Terminal',
    workstationActionLabel: 'Open challenge',
    entryDoorLabel: 'L2 Execution Bay Door',
    navigationPath: 'L2 Gallery → Challenge Execution Bay',
    lightingMood: 'arena-electric',
    accentHex: '#06b6d4',
    interfaceMode: 'split',
  }),
  makeRoom({
    endpointId: 'leaderboards',
    route: '/leaderboards',
    parentSection: 'Competition',
    label: 'Leaderboards',
    districtId: 'frontier',
    floorIndex: 1,
    roomId: 'fr-leaderboards-hall',
    roomName: 'Leaderboards Terrace',
    roomPurpose: 'Contextual rankings scoped by track and season',
    roomArchetype: 'analytics-observatory',
    slot: { col: 2, row: 0, totalCols: 3, totalRows: 1 },
    workstationLabel: 'Rankings Display Wall',
    workstationActionLabel: 'View leaderboards',
    entryDoorLabel: 'L2 Rankings Terrace Door',
    navigationPath: 'L2 Gallery → Leaderboards Terrace',
    lightingMood: 'observatory-cool',
    accentHex: '#38bdf8',
    interfaceMode: 'split',
  }),
  makeRoom({
    endpointId: 'achievements',
    route: '/achievements',
    parentSection: 'Progression',
    label: 'Achievements',
    districtId: 'frontier',
    floorIndex: 2,
    roomId: 'fr-trophy-gallery',
    roomName: 'Achievements Trophy Gallery',
    roomPurpose: 'Evidence-backed milestones across building, collaboration, and learning',
    roomArchetype: 'trophy-gallery',
    slot: { col: 0, row: 0, totalCols: 1, totalRows: 1 },
    workstationLabel: 'Milestone Pedestal',
    workstationActionLabel: 'View achievements',
    entryDoorLabel: 'L3 Gallery Portal',
    navigationPath: 'Lift to L3 → Achievements Trophy Gallery',
    lightingMood: 'civic-neutral',
    accentHex: '#22d3ee',
    interfaceMode: 'split',
  }),

  // ═══════════════════════════════════════════════════════════════════════
  // 8. EXCHANGE — Exchange Reserve Hall (L1–L3)
  // Strict physical separation: DP ≠ PR ≠ Gaming XP ≠ Nysor Rank ≠ Commerce
  // ═══════════════════════════════════════════════════════════════════════
  makeRoom({
    endpointId: 'wallet-overview',
    route: '/wallet',
    aliases: ['/credits'],
    parentSection: 'Economy',
    label: 'Wallet Overview',
    districtId: 'exchange',
    floorIndex: 0,
    roomId: 'ex-wallet-overview',
    roomName: 'Exchange Reserve Overview',
    roomPurpose: 'Unified overview clarifying DP, PR, XP, Nysor rank, and Commerce',
    roomArchetype: 'wallet-vault',
    slot: { col: 0, row: 0, totalCols: 4, totalRows: 1 },
    workstationLabel: 'Reserve Directory Desk',
    workstationActionLabel: 'Open wallet overview',
    entryDoorLabel: 'West Exchange Portal',
    navigationPath: 'Plaza → West Portal → L1 Exchange Reserve Overview',
    lightingMood: 'vault-quiet',
    accentHex: '#f59e0b',
    interfaceMode: 'split',
    economyBoundary: 'dp-spendable',
  }),
  makeRoom({
    endpointId: 'wallet-dp',
    route: '/wallet?section=dp',
    parentSection: 'Economy',
    label: 'DP Wallet',
    districtId: 'exchange',
    floorIndex: 0,
    roomId: 'ex-dp-ledger',
    roomName: 'Draft Points Ledger Vault',
    roomPurpose: 'Spendable Draft Points (DP) balance, history, and spend catalog',
    roomArchetype: 'wallet-vault',
    slot: { col: 1, row: 0, totalCols: 4, totalRows: 1 },
    workstationLabel: 'DP Ledger Terminal',
    workstationActionLabel: 'Open DP ledger',
    entryDoorLabel: 'L1 DP Vault Door',
    navigationPath: 'L1 Exchange Hall → DP Ledger Vault',
    lightingMood: 'vault-quiet',
    accentHex: '#f59e0b',
    interfaceMode: 'split',
    requiresAuth: true,
    economyBoundary: 'dp-spendable',
  }),
  makeRoom({
    endpointId: 'wallet-reputation',
    route: '/wallet?section=reputation',
    parentSection: 'Economy',
    label: 'Platform Reputation',
    districtId: 'exchange',
    floorIndex: 0,
    roomId: 'ex-pr-chamber',
    roomName: 'Reputation Credential Chamber',
    roomPurpose: 'Non-spendable Platform Reputation (PR) record and trust signals',
    roomArchetype: 'trophy-gallery',
    slot: { col: 2, row: 0, totalCols: 4, totalRows: 1 },
    workstationLabel: 'Credential Lectern',
    workstationActionLabel: 'Inspect reputation',
    entryDoorLabel: 'L1 PR Chamber Arch',
    navigationPath: 'L1 Exchange Hall → Reputation Credential Chamber',
    lightingMood: 'civic-neutral',
    accentHex: '#fbbf24',
    interfaceMode: 'split',
    requiresAuth: true,
    economyBoundary: 'pr-non-spendable',
  }),
  makeRoom({
    endpointId: 'wallet-commerce',
    route: '/wallet?section=commerce',
    parentSection: 'Commerce',
    label: 'Commerce Overview',
    districtId: 'exchange',
    floorIndex: 0,
    roomId: 'ex-commerce-counter',
    roomName: 'Commerce Advisory Desk',
    roomPurpose: 'Real-currency service commerce completely isolated from DP/PR',
    roomArchetype: 'commerce-exchange',
    slot: { col: 3, row: 0, totalCols: 4, totalRows: 1 },
    workstationLabel: 'Commerce Advisory Counter',
    workstationActionLabel: 'Open commerce desk',
    entryDoorLabel: 'L1 Commerce Desk Door',
    navigationPath: 'L1 Exchange Hall → Commerce Advisory Desk',
    lightingMood: 'focused-amber',
    accentHex: '#d97706',
    interfaceMode: 'split',
    economyBoundary: 'commerce-real-money',
  }),
  makeRoom({
    endpointId: 'wallet-gaming',
    route: '/wallet?section=gaming',
    parentSection: 'Progression',
    label: 'Gaming XP Ledger',
    districtId: 'exchange',
    floorIndex: 1,
    roomId: 'ex-gaming-ledger',
    roomName: 'Gaming XP Ledger Room',
    roomPurpose: 'Separate Gaming XP and level progression ledger',
    roomArchetype: 'analytics-observatory',
    slot: { col: 0, row: 0, totalCols: 3, totalRows: 1 },
    workstationLabel: 'Gaming XP Console',
    workstationActionLabel: 'Inspect gaming XP',
    entryDoorLabel: 'L2 West Ledger Door',
    navigationPath: 'Lift / Stair to L2 → Gaming XP Ledger Room',
    lightingMood: 'arena-electric',
    accentHex: '#22d3ee',
    interfaceMode: 'split',
    requiresAuth: true,
    economyBoundary: 'gaming-xp',
  }),
  makeRoom({
    endpointId: 'wallet-nysor',
    route: '/wallet?section=nysor',
    parentSection: 'Progression',
    label: 'Nysor Rank Ledger',
    districtId: 'exchange',
    floorIndex: 1,
    roomId: 'ex-nysor-ledger',
    roomName: 'Nysor Rank Ledger Room',
    roomPurpose: 'Separate Nysor XP and Steward rank record',
    roomArchetype: 'ranked-lobby',
    slot: { col: 1, row: 0, totalCols: 3, totalRows: 1 },
    workstationLabel: 'Nysor Rank Console',
    workstationActionLabel: 'Inspect Nysor rank',
    entryDoorLabel: 'L2 Center Ledger Door',
    navigationPath: 'Lift / Stair to L2 → Nysor Rank Ledger Room',
    lightingMood: 'arena-electric',
    accentHex: '#38bdf8',
    interfaceMode: 'split',
    requiresAuth: true,
    economyBoundary: 'nysor-rank',
  }),
  makeRoom({
    endpointId: 'wallet-timeline',
    route: '/wallet?section=timeline',
    parentSection: 'Economy',
    label: 'Economy Activity',
    districtId: 'exchange',
    floorIndex: 1,
    roomId: 'ex-activity-archive',
    roomName: 'Unified Economy Activity Room',
    roomPurpose: 'Chronological view across clearly tagged isolated ledgers',
    roomArchetype: 'timeline-gallery',
    slot: { col: 2, row: 0, totalCols: 3, totalRows: 1 },
    workstationLabel: 'Timeline Archive Desk',
    workstationActionLabel: 'View economy timeline',
    entryDoorLabel: 'L2 East Archive Door',
    navigationPath: 'Lift / Stair to L2 → Economy Activity Room',
    lightingMood: 'vault-quiet',
    accentHex: '#f59e0b',
    interfaceMode: 'split',
    requiresAuth: true,
  }),
  makeRoom({
    endpointId: 'services',
    route: '/services',
    aliases: ['/orders'],
    parentSection: 'Commerce',
    label: 'Services & Orders',
    districtId: 'exchange',
    floorIndex: 2,
    roomId: 'ex-services-exchange',
    roomName: 'Services & Orders Exchange',
    roomPurpose: 'Developer services catalog, scoped orders, inquiries, and reviews',
    roomArchetype: 'commerce-exchange',
    slot: { col: 0, row: 0, totalCols: 1, totalRows: 1 },
    workstationLabel: 'Orders Desk',
    workstationActionLabel: 'Open services & orders',
    entryDoorLabel: 'L3 Exchange Floor Door',
    navigationPath: 'Lift to L3 → Services & Orders Exchange',
    lightingMood: 'focused-amber',
    accentHex: '#d97706',
    interfaceMode: 'split',
    economyBoundary: 'commerce-real-money',
  }),

  // ═══════════════════════════════════════════════════════════════════════
  // 9. THE ACADEMY — Academy University Complex (L1–L3)
  // All 10 Academy chambers + /mentorship each get their OWN dedicated room
  // ═══════════════════════════════════════════════════════════════════════
  makeRoom({
    endpointId: 'academy-entrance',
    route: '/academy',
    parentSection: 'Academy',
    label: 'Academy Entrance',
    districtId: 'the-academy',
    floorIndex: 0,
    roomId: 'ac-entrance',
    roomName: 'Grand Academy Entrance',
    roomPurpose: 'Learner identity, study plan, and campus directory',
    roomArchetype: 'command-atrium',
    slot: { col: 0, row: 0, totalCols: 4, totalRows: 1 },
    workstationLabel: 'Study Plan Kiosk',
    workstationActionLabel: 'Open Academy entrance',
    entryDoorLabel: 'South Academy Portal',
    navigationPath: 'Plaza → South Portal → L1 Grand Academy Entrance',
    lightingMood: 'civic-neutral',
    accentHex: '#3b82f6',
    interfaceMode: 'split',
  }),
  makeRoom({
    endpointId: 'academy-languages',
    route: '/academy/languages',
    parentSection: 'Academy',
    label: 'Language Atrium',
    districtId: 'the-academy',
    floorIndex: 0,
    roomId: 'ac-languages',
    roomName: 'Language Atrium',
    roomPurpose: '14+ structured programming language curricula',
    roomArchetype: 'planning-table',
    slot: { col: 1, row: 0, totalCols: 4, totalRows: 1 },
    workstationLabel: 'Curriculum Table',
    workstationActionLabel: 'Open language tracks',
    entryDoorLabel: 'L1 West Atrium Arch',
    navigationPath: 'L1 Entrance → Language Atrium',
    lightingMood: 'studio-crisp',
    accentHex: '#60a5fa',
    interfaceMode: 'split',
  }),
  makeRoom({
    endpointId: 'academy-architecture',
    route: '/academy/architecture',
    parentSection: 'Academy',
    label: 'Architecture Hall',
    districtId: 'the-academy',
    floorIndex: 0,
    roomId: 'ac-architecture',
    roomName: 'Architecture Design Hall',
    roomPurpose: 'System design blueprints, trade-offs, and architectural patterns',
    roomArchetype: 'planning-table',
    slot: { col: 2, row: 0, totalCols: 4, totalRows: 1 },
    workstationLabel: 'Blueprint Drafting Table',
    workstationActionLabel: 'Open architecture hall',
    entryDoorLabel: 'L1 East Hall Arch',
    navigationPath: 'L1 Entrance → Architecture Design Hall',
    lightingMood: 'studio-crisp',
    accentHex: '#3b82f6',
    interfaceMode: 'split',
  }),
  makeRoom({
    endpointId: 'academy-labs',
    route: '/academy/labs',
    parentSection: 'Academy',
    label: 'Coding Labs',
    districtId: 'the-academy',
    floorIndex: 0,
    roomId: 'ac-labs',
    roomName: 'Development Laboratories',
    roomPurpose: 'Interactive isolated coding sandbox and execution benches',
    roomArchetype: 'coding-lab',
    slot: { col: 3, row: 0, totalCols: 4, totalRows: 1 },
    workstationLabel: 'Lab Coding Bench',
    workstationActionLabel: 'Enter coding labs',
    entryDoorLabel: 'L1 Laboratory Door',
    navigationPath: 'L1 East Corridor → Development Laboratories',
    lightingMood: 'observatory-cool',
    accentHex: '#2563eb',
    interfaceMode: 'split',
  }),
  makeRoom({
    endpointId: 'academy-library',
    route: '/academy/library',
    parentSection: 'Academy',
    label: 'Knowledge Library',
    districtId: 'the-academy',
    floorIndex: 1,
    roomId: 'ac-library',
    roomName: 'Knowledge Library',
    roomPurpose: 'Core concepts, references, and curated study guides',
    roomArchetype: 'reading-room',
    slot: { col: 0, row: 0, totalCols: 4, totalRows: 1 },
    workstationLabel: 'Reading Study Desk',
    workstationActionLabel: 'Open library',
    entryDoorLabel: 'L2 Library Stacks Door',
    navigationPath: 'Lift / Stair to L2 → Knowledge Library',
    lightingMood: 'warm-library',
    accentHex: '#3b82f6',
    interfaceMode: 'split',
  }),
  makeRoom({
    endpointId: 'academy-theatre',
    route: '/academy/theatre',
    parentSection: 'Academy',
    label: 'Lecture Theatre',
    districtId: 'the-academy',
    floorIndex: 1,
    roomId: 'ac-theatre',
    roomName: 'Lecture Theatre',
    roomPurpose: 'Acoustic screening hall for curated lessons and structured notes',
    roomArchetype: 'lecture-hall',
    slot: { col: 1, row: 0, totalCols: 4, totalRows: 1 },
    workstationLabel: 'Lecture Podium',
    workstationActionLabel: 'Enter lecture theatre',
    entryDoorLabel: 'L2 Acoustic Theatre Door',
    navigationPath: 'Lift / Stair to L2 → Lecture Theatre',
    lightingMood: 'focused-amber',
    accentHex: '#60a5fa',
    interfaceMode: 'split',
  }),
  makeRoom({
    endpointId: 'academy-assignments',
    route: '/academy/assignments',
    parentSection: 'Academy',
    label: 'Assignments',
    districtId: 'the-academy',
    floorIndex: 1,
    roomId: 'ac-assignments',
    roomName: 'Assignment Chambers',
    roomPurpose: 'Exercises, mastery assessments, and applied projects',
    roomArchetype: 'coding-lab',
    slot: { col: 2, row: 0, totalCols: 4, totalRows: 1 },
    workstationLabel: 'Assessment Desk',
    workstationActionLabel: 'Open assignments',
    entryDoorLabel: 'L2 Assessment Door',
    navigationPath: 'Lift / Stair to L2 → Assignment Chambers',
    lightingMood: 'studio-crisp',
    accentHex: '#3b82f6',
    interfaceMode: 'split',
  }),
  makeRoom({
    endpointId: 'academy-forum',
    route: '/academy/forum',
    parentSection: 'Academy',
    label: 'Academy Forum',
    districtId: 'the-academy',
    floorIndex: 1,
    roomId: 'ac-forum',
    roomName: 'Academy Discussion Forum',
    roomPurpose: 'Peer questions, code reviews, and architecture threads',
    roomArchetype: 'forum-lounge',
    slot: { col: 3, row: 0, totalCols: 4, totalRows: 1 },
    workstationLabel: 'Seminar Table',
    workstationActionLabel: 'Open Academy forum',
    entryDoorLabel: 'L2 Cloister Forum Door',
    navigationPath: 'Lift / Stair to L2 → Academy Discussion Forum',
    lightingMood: 'warm-library',
    accentHex: '#60a5fa',
    interfaceMode: 'split',
  }),
  makeRoom({
    endpointId: 'academy-mentor',
    route: '/academy/mentor',
    parentSection: 'Academy',
    label: 'AI Mentor',
    districtId: 'the-academy',
    floorIndex: 2,
    roomId: 'ac-mentor',
    roomName: 'AI Mentor Sanctum',
    roomPurpose: 'Personal adaptive AI teacher inside the upper tower sanctum',
    roomArchetype: 'mentor-study',
    slot: { col: 0, row: 0, totalCols: 3, totalRows: 1 },
    workstationLabel: 'Mentor Dialogue Desk',
    workstationActionLabel: 'Open AI mentor',
    entryDoorLabel: 'L3 Sanctum Glass Door',
    navigationPath: 'Lift to L3 → AI Mentor Sanctum',
    lightingMood: 'observatory-cool',
    accentHex: '#60a5fa',
    interfaceMode: 'split',
  }),
  makeRoom({
    endpointId: 'academy-achievements',
    route: '/academy/achievements',
    parentSection: 'Academy',
    label: 'Mastery Gallery',
    districtId: 'the-academy',
    floorIndex: 2,
    roomId: 'ac-achievements',
    roomName: 'Mastery Gallery',
    roomPurpose: 'Verified concept mastery map and learning milestones',
    roomArchetype: 'trophy-gallery',
    slot: { col: 1, row: 0, totalCols: 3, totalRows: 1 },
    workstationLabel: 'Mastery Wall',
    workstationActionLabel: 'View mastery gallery',
    entryDoorLabel: 'L3 Gallery Arch',
    navigationPath: 'Lift to L3 → Mastery Gallery',
    lightingMood: 'civic-neutral',
    accentHex: '#3b82f6',
    interfaceMode: 'split',
  }),
  makeRoom({
    endpointId: 'mentorship',
    route: '/mentorship',
    parentSection: 'Academy',
    label: 'Mentorship',
    districtId: 'the-academy',
    floorIndex: 2,
    roomId: 'ac-mentorship-suite',
    roomName: 'Mentorship Commons Suite',
    roomPurpose: 'Connect with human mentors, learning plans, and technical guides',
    roomArchetype: 'meeting-room',
    slot: { col: 2, row: 0, totalCols: 3, totalRows: 1 },
    workstationLabel: 'Mentorship Table',
    workstationActionLabel: 'Open mentorship',
    entryDoorLabel: 'L3 East Commons Door',
    navigationPath: 'Lift to L3 → Mentorship Commons Suite',
    lightingMood: 'warm-library',
    accentHex: '#60a5fa',
    interfaceMode: 'split',
  }),
];

export const VALID_ACADEMY_CHAMBERS: ReadonlySet<string> = new Set([
  'entrance',
  'languages',
  'architecture',
  'labs',
  'library',
  'theatre',
  'assignments',
  'forum',
  'mentor',
  'achievements',
]);

function splitUrlPathAndSearch(pathname: string, explicitSearch = ''): { path: string; search: string } {
  const raw = pathname || '/';
  const hashIdx = raw.indexOf('#');
  const noHash = hashIdx >= 0 ? raw.slice(0, hashIdx) : raw;
  const qIndex = noHash.indexOf('?');
  const pathPart = qIndex >= 0 ? noHash.slice(0, qIndex) : noHash;
  const embeddedSearch = qIndex >= 0 ? noHash.slice(qIndex + 1) : '';
  const effectiveSearch = explicitSearch
    ? explicitSearch.startsWith('?')
      ? explicitSearch.slice(1)
      : explicitSearch
    : embeddedSearch;
  const normalizedPath = (pathPart || '/').toLowerCase().replace(/\/+$/, '') || '/';
  return { path: normalizedPath, search: effectiveSearch };
}

function safeDecodeSegment(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    return raw;
  }
}

const SINGLE_SEGMENT_PROJECT_RE = /^\/projects\/([^/]+)$/i;
const SINGLE_SEGMENT_ORG_RE = /^\/organizations\/([^/]+)$/i;
const SINGLE_SEGMENT_GUILD_RE = /^\/guilds\/([^/]+)$/i;
const SINGLE_SEGMENT_CHALLENGE_RE = /^\/challenges\/([^/]+)$/i;
const SINGLE_SEGMENT_USER_RE = /^\/u\/([^/]+)$/i;
const USER_PORTFOLIO_RE = /^\/u\/([^/]+)\/portfolio$/i;
const PORTFOLIO_ALIAS_RE = /^\/portfolio\/([^/]+)$/i;
const SINGLE_SEGMENT_ACADEMY_RE = /^\/academy\/([^/]+)$/i;

/**
 * Resolve any live URL (`pathname` + optional `search`) to its exact dedicated
 * room entry in `NOCTURNE_ENDPOINT_ROOMS` using strict segment-boundary matching.
 */
export function resolveEndpointRoomForUrl(pathname: string, search = ''): SpatialEndpointRoom {
  const { path, search: effectiveSearch } = splitUrlPathAndSearch(pathname, search);
  const params = new URLSearchParams(effectiveSearch);
  const tab = params.get('tab')?.toLowerCase() ?? null;
  const section = params.get('section')?.toLowerCase() ?? null;
  const track = params.get('track')?.toLowerCase() ?? null;
  const view = params.get('view')?.toLowerCase() ?? null;

  const byId = (id: string) =>
    NOCTURNE_ENDPOINT_ROOMS.find((r) => r.endpointId === id) ?? NOCTURNE_ENDPOINT_ROOMS[0];

  if (path === '/') return byId('home');
  if (path === '/login') return byId('auth-login');
  if (path === '/register') return byId('auth-register');
  if (path === '/verify-email') return byId('auth-verify');
  if (path === '/forgot-password') return byId('auth-forgot');
  if (path === '/reset-password') return byId('auth-reset');
  if (path === '/settings') return byId('settings');
  if (path === '/ecosystem') return byId('ecosystem');
  if (path === '/contact') return byId('contact');
  if (path === '/admin') return byId('admin');

  if (path === '/projects') return byId('discover');

  if (path === '/discover') {
    return view === 'roadmap' ? byId('observatory-roadmap') : byId('discover');
  }
  if (path === '/projects/create') return byId('project-create');
  if (SINGLE_SEGMENT_PROJECT_RE.test(path)) {
    if (tab === 'tasks') return byId('project-tasks');
    if (tab === 'roadmap') return byId('project-roadmap');
    if (tab === 'knowledge' || tab === 'docs') return byId('project-docs');
    if (tab === 'discussions') return byId('project-discussions');
    if (tab === 'team') return byId('project-team');
    if (tab === 'github') return byId('project-github');
    if (tab === 'settings') return byId('project-settings');
    if (tab === 'activity') return byId('project-activity');
    return byId('project-overview');
  }
  if (path === '/extensions') return byId('extensions');
  if (path === '/organizations') return byId('organizations');
  if (SINGLE_SEGMENT_ORG_RE.test(path)) return byId('organization-detail');

  if (path === '/dashboard') {
    const status = params.get('status')?.toLowerCase() ?? null;
    if (status === 'open') return byId('dashboard-backlog');
    if (status === 'in_progress') return byId('dashboard-in-progress');
    if (status === 'in_review') return byId('dashboard-in-review');
    if (status === 'completed') return byId('dashboard-completed');
    return byId('dashboard');
  }
  if (path === '/cloud') return byId('cloud');
  if (path === '/assistant') return byId('assistant');

  if (path === '/repositories') return byId('repositories');
  if (path === '/search') return byId('search');
  if (path === '/about') return byId('about');
  if (path === '/guidelines') return byId('guidelines');
  if (path === '/privacy') return byId('privacy');
  if (path === '/terms') return byId('terms');

  if (path === '/roadmap' || path === '/analytics') return byId('observatory-roadmap');
  if (path === '/notifications') return byId('notifications');

  if (path === '/community') return byId('community');
  if (path === '/network') {
    if (tab === 'messages') return byId('network-messages');
    if (tab === 'spaces') return byId('network-spaces');
    if (tab === 'events') return byId('network-events');
    if (tab === 'connections') return byId('network-connections');
    if (tab === 'preferences') return byId('network-preferences');
    return byId('network-discover');
  }
  if (path === '/guilds') return byId('guilds');
  if (SINGLE_SEGMENT_GUILD_RE.test(path)) return byId('guild-detail');
  if (path === '/collaboration') return byId('collaboration');
  if (path === '/opportunities') return byId('opportunities');
  if (path === '/talent') return byId('talent');
  if (PORTFOLIO_ALIAS_RE.test(path) || USER_PORTFOLIO_RE.test(path)) return byId('portfolio');
  if (SINGLE_SEGMENT_USER_RE.test(path)) return byId('profile');

  if (path === '/gaming') {
    return track === 'nysor' ? byId('gaming-nysor') : byId('gaming');
  }
  if (path === '/nysor') return byId('nysor-lobby');
  if (path === '/challenges') return byId('challenges');
  if (SINGLE_SEGMENT_CHALLENGE_RE.test(path)) return byId('challenge-detail');
  if (path === '/leaderboards') return byId('leaderboards');
  if (path === '/achievements') return byId('achievements');

  if (path === '/wallet' || path === '/credits') {
    if (section === 'dp') return byId('wallet-dp');
    if (section === 'reputation') return byId('wallet-reputation');
    if (section === 'commerce') return byId('wallet-commerce');
    if (section === 'gaming') return byId('wallet-gaming');
    if (section === 'nysor') return byId('wallet-nysor');
    if (section === 'timeline') return byId('wallet-timeline');
    return byId('wallet-overview');
  }
  if (path === '/services' || path === '/orders') return byId('services');

  if (path === '/academy') return byId('academy-entrance');
  const academyMatch = SINGLE_SEGMENT_ACADEMY_RE.exec(path);
  if (academyMatch) {
    const chamber = safeDecodeSegment(academyMatch[1]).toLowerCase();
    if (VALID_ACADEMY_CHAMBERS.has(chamber)) {
      return byId(`academy-${chamber}`);
    }
    return byId('home');
  }
  if (path === '/mentorship') return byId('mentorship');

  return byId('home');
}

const RECOGNIZED_EXACT_PATHS: ReadonlySet<string> = new Set([
  '/',
  '/login',
  '/register',
  '/verify-email',
  '/forgot-password',
  '/reset-password',
  '/settings',
  '/ecosystem',
  '/contact',
  '/admin',
  '/discover',
  '/projects',
  '/projects/create',
  '/extensions',
  '/organizations',
  '/dashboard',
  '/cloud',
  '/assistant',
  '/repositories',
  '/search',
  '/about',
  '/guidelines',
  '/privacy',
  '/terms',
  '/roadmap',
  '/analytics',
  '/notifications',
  '/community',
  '/network',
  '/guilds',
  '/collaboration',
  '/opportunities',
  '/talent',
  '/gaming',
  '/nysor',
  '/challenges',
  '/leaderboards',
  '/achievements',
  '/wallet',
  '/credits',
  '/services',
  '/orders',
  '/academy',
  '/mentorship',
]);

const RECOGNIZED_DYNAMIC_PATTERNS: readonly RegExp[] = [
  SINGLE_SEGMENT_PROJECT_RE,
  SINGLE_SEGMENT_ORG_RE,
  SINGLE_SEGMENT_GUILD_RE,
  SINGLE_SEGMENT_CHALLENGE_RE,
  SINGLE_SEGMENT_USER_RE,
  USER_PORTFOLIO_RE,
  PORTFOLIO_ALIAS_RE,
];

/**
 * Returns true strictly when `pathname` matches a real route declared in `src/App.tsx`.
 * Strips any embedded query/hash before matching and rejects invalid prefixes (e.g. `/communityx`)
 * and unknown multi-segment or unknown Academy chamber URLs.
 */
export function isRecognizedEndpointUrl(pathname: string): boolean {
  const { path } = splitUrlPathAndSearch(pathname);
  if (RECOGNIZED_EXACT_PATHS.has(path)) return true;
  const academyMatch = SINGLE_SEGMENT_ACADEMY_RE.exec(path);
  if (academyMatch) {
    return VALID_ACADEMY_CHAMBERS.has(safeDecodeSegment(academyMatch[1]).toLowerCase());
  }
  return RECOGNIZED_DYNAMIC_PATTERNS.some((re) => re.test(path));
}

export function getEndpointRoomsByDistrict(districtId: MasterplanDistrictId): SpatialEndpointRoom[] {
  return NOCTURNE_ENDPOINT_ROOMS.filter((r) => r.districtId === districtId);
}

export function getEndpointRoomByRoomId(roomId: string): SpatialEndpointRoom | undefined {
  return NOCTURNE_ENDPOINT_ROOMS.find((r) => r.roomId === roomId);
}

const DYNAMIC_PARAM_RE = /:[a-zA-Z0-9_]+/;

/** Returns true when the room's canonical route contains a dynamic path parameter (e.g. `:slug`, `:username`). */
export function isDynamicRouteTemplate(route: string): boolean {
  const pathOnly = route.split('?')[0].split('#')[0];
  return DYNAMIC_PARAM_RE.test(pathOnly);
}

export interface DynamicRouteContext {
  slug?: string;
  projectSlug?: string;
  orgSlug?: string;
  guildSlug?: string;
  challengeSlug?: string;
  username?: string;
  chamber?: string;
}

/**
 * Build a concrete navigable route for a room when valid dynamic context exists.
 * Returns `null` when required dynamic parameters are missing so callers never
 * silently redirect a parameterized room label to an unrelated generic page.
 */
export function resolveDynamicRouteWithContext(
  room: SpatialEndpointRoom,
  context: DynamicRouteContext = {},
): string | null {
  if (!isDynamicRouteTemplate(room.route)) {
    return room.route;
  }

  let resolved = room.route;
  if (resolved.includes(':slug')) {
    let slug = context.slug;
    if (resolved.startsWith('/projects/')) slug = context.projectSlug ?? context.slug;
    else if (resolved.startsWith('/organizations/')) slug = context.orgSlug ?? context.slug;
    else if (resolved.startsWith('/guilds/')) slug = context.guildSlug ?? context.slug;
    else if (resolved.startsWith('/challenges/')) slug = context.challengeSlug ?? context.slug;
    if (!slug || !slug.trim()) return null;
    resolved = resolved.replace(':slug', encodeURIComponent(slug.trim()));
  }
  if (resolved.includes(':username')) {
    const username = context.username?.trim();
    if (!username) return null;
    resolved = resolved.replace(':username', encodeURIComponent(username));
  }
  if (resolved.includes(':chamber')) {
    const chamber = context.chamber?.trim().toLowerCase();
    if (!chamber || !VALID_ACADEMY_CHAMBERS.has(chamber)) return null;
    resolved = resolved.replace(':chamber', encodeURIComponent(chamber));
  }
  return resolved;
}

/**
 * Returns a safe browsable parent directory route when jumping without dynamic item context.
 * Generic navigation UIs should exclude parameterized rooms (via `isDynamicRouteTemplate`)
 * rather than presenting them as specific item destinations.
 */
export function getConcreteNavigationRoute(room: SpatialEndpointRoom): string {
  if (room.route.includes(':slug')) {
    if (room.route.startsWith('/projects/')) return '/discover';
    if (room.route.startsWith('/organizations/')) return '/organizations';
    if (room.route.startsWith('/guilds/')) return '/guilds';
    if (room.route.startsWith('/challenges/')) return '/challenges';
  }
  if (room.route.includes(':username')) return '/network';
  return room.route;
}

/**
 * Deterministic architectural slot geometry for every room inside its parent building.
 * Places every room along the interior perimeter wings of its assigned floor without
 * overlapping the central open atrium void, elevator shaft, or main staircase.
 */
export interface ComputedRoomWallAnchor {
  kind: 'exterior' | 'partition';
  centerX: number;
  thicknessM: number;
  innerFaceX: number;
  segmentMinZ: number;
  segmentMaxZ: number;
}

export interface ComputedRoomBounds {
  roomId: string;
  floorIndex: number;
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  centerX: number;
  centerZ: number;
  workstationX: number;
  workstationZ: number;
  doorFacing: 'north' | 'south' | 'east' | 'west';
  /** Physical inner face of the room's west wall, used by wall-mounted assets. */
  westWall?: ComputedRoomWallAnchor;
}

export function computeRoomBoundsInBuilding(
  room: SpatialEndpointRoom,
  buildingWidthM: number,
  buildingDepthM: number,
  atriumWidthM: number,
  atriumDepthM: number,
  wallThicknessM: number,
): ComputedRoomBounds {
  const hw = buildingWidthM * 0.5 - wallThicknessM - 1.2;
  const hd = buildingDepthM * 0.5 - wallThicknessM - 1.2;
  const ahw = atriumWidthM * 0.5 + 2.4;
  const ahd = atriumDepthM * 0.5 + 2.4;

  // Assign rooms cleanly around the north/south/east/west perimeter strips on each floor
  // Use linear index within floor so rooms NEVER collide even with 7+ rooms on one floor.
  const floorRooms = NOCTURNE_ENDPOINT_ROOMS.filter(
    (r) => r.districtId === room.districtId && r.floorIndex === room.floorIndex,
  );
  const idx = Math.max(0, floorRooms.findIndex((r) => r.roomId === room.roomId));
  const total = Math.max(1, floorRooms.length);

  // Special case: Central Nexus arrival atrium sits directly in the ground-floor central lobby
  if (room.roomId === 'cn-arrival-atrium' || room.roomId === 'ac-entrance') {
    return {
      roomId: room.roomId,
      floorIndex: room.floorIndex,
      minX: -ahw,
      maxX: ahw,
      minZ: -ahd,
      maxZ: ahd,
      centerX: 0,
      centerZ: 0,
      workstationX: -9.5,
      workstationZ: room.roomId === 'cn-arrival-atrium' ? -10 : 10,
      doorFacing: room.roomId === 'cn-arrival-atrium' ? 'north' : 'south',
      westWall: undefined,
    };
  }

  // Filter out the central arrival atrium when packing perimeter bays on the same floor
  const perimeterRooms = floorRooms.filter(
    (r) => r.roomId !== 'cn-arrival-atrium' && r.roomId !== 'ac-entrance',
  );
  void idx;
  void total;

  // Deterministic ordering strictly by normalized slot metadata (never declaration order!)
  const normRow = (r: SpatialEndpointRoom) => r.slot.row / Math.max(1, r.slot.totalRows);
  const normCol = (r: SpatialEndpointRoom) => r.slot.col / Math.max(1, r.slot.totalCols);
  const compareBySlot = (a: SpatialEndpointRoom, b: SpatialEndpointRoom) => {
    const rd = normRow(a) - normRow(b);
    if (Math.abs(rd) > 1e-6) return rd;
    const cd = normCol(a) - normCol(b);
    if (Math.abs(cd) > 1e-6) return cd;
    if (a.slot.col !== b.slot.col) return a.slot.col - b.slot.col;
    return a.roomId.localeCompare(b.roomId);
  };

  const ordered = [...perimeterRooms].sort(compareBySlot);
  const distinctRows = [...new Set(ordered.map((r) => Number(normRow(r).toFixed(4))))].sort((a, b) => a - b);

  // Split rooms into North & South bands respecting normalized slot rows when multiple rows exist;
  // when a floor has a single row, balance evenly in normalized column order.
  let northBand: SpatialEndpointRoom[];
  let southBand: SpatialEndpointRoom[];
  if (distinctRows.length >= 2) {
    const splitRow = distinctRows[Math.ceil(distinctRows.length / 2) - 1];
    northBand = ordered.filter((r) => Number(normRow(r).toFixed(4)) <= splitRow);
    southBand = ordered.filter((r) => Number(normRow(r).toFixed(4)) > splitRow);
    // Keep columns strictly left-to-right within each band
    northBand.sort(compareBySlot);
    southBand.sort(compareBySlot);
  } else {
    const northCount = Math.ceil(ordered.length / 2);
    northBand = ordered.slice(0, northCount);
    southBand = ordered.slice(northCount);
  }

  const northIdx = northBand.findIndex((r) => r.roomId === room.roomId);
  const isNorthBand = northIdx >= 0;
  const bandIdx = isNorthBand
    ? northIdx
    : Math.max(0, southBand.findIndex((r) => r.roomId === room.roomId));
  const bandCount = Math.max(1, isNorthBand ? northBand.length : southBand.length);

  const usableSpanX = hw * 2;
  const cellW = usableSpanX / bandCount;
  const minX = -hw + bandIdx * cellW + 0.6;
  const maxX = -hw + (bandIdx + 1) * cellW - 0.6;

  // North band sits strictly north of atrium (-hd .. -ahd), south band sits strictly south (+ahd .. +hd)
  const minZ = isNorthBand ? -hd : ahd;
  const maxZ = isNorthBand ? -ahd : hd;

  const centerX = (minX + maxX) * 0.5;
  const centerZ = (minZ + maxZ) * 0.5;
  const workstationX = centerX;
  const workstationZ = isNorthBand
    ? minZ + Math.min(4.2, (maxZ - minZ) * 0.35)
    : maxZ - Math.min(4.2, (maxZ - minZ) * 0.35);

  const westWallKind = bandIdx === 0 ? 'exterior' : 'partition';
  const westWallCenterX = westWallKind === 'exterior'
    ? -buildingWidthM * 0.5
    : minX - 0.6;
  const westWallThicknessM = westWallKind === 'exterior' ? wallThicknessM : 0.36;
  const westWallDepthM = westWallKind === 'exterior'
    ? maxZ - minZ
    : Math.max(4, (maxZ - minZ) - 1.4);
  const westWallCenterZ = westWallKind === 'exterior'
    ? centerZ
    : isNorthBand
      ? minZ + westWallDepthM * 0.5
      : maxZ - westWallDepthM * 0.5;

  return {
    roomId: room.roomId,
    floorIndex: room.floorIndex,
    minX,
    maxX,
    minZ,
    maxZ,
    centerX,
    centerZ,
    workstationX,
    workstationZ,
    doorFacing: isNorthBand ? 'south' : 'north',
    westWall: {
      kind: westWallKind,
      centerX: westWallCenterX,
      thicknessM: westWallThicknessM,
      innerFaceX: westWallCenterX + westWallThicknessM * 0.5,
      segmentMinZ: westWallCenterZ - westWallDepthM * 0.5,
      segmentMaxZ: westWallCenterZ + westWallDepthM * 0.5,
    },
  };
}

/**
 * Compute a guaranteed non-clipping building-local camera pose inside any
 * dedicated endpoint room, standing just inside its doorway facing its workstation.
 */
export function getBuildingRoomCameraPose(
  room: SpatialEndpointRoom,
  buildingWidthM: number,
  buildingDepthM: number,
  atriumWidthM: number,
  atriumDepthM: number,
  wallThicknessM: number,
  floorHeightM: number,
): SpatialRoomCameraPose {
  const b = computeRoomBoundsInBuilding(
    room,
    buildingWidthM,
    buildingDepthM,
    atriumWidthM,
    atriumDepthM,
    wallThicknessM,
  );
  const floorY = room.floorIndex * floorHeightM;
  const eyeY = floorY + 1.72;
  const isAtrium = room.roomId === 'cn-arrival-atrium' || room.roomId === 'ac-entrance';
  if (isAtrium) {
    return {
      localCamOffset: { x: 0, y: eyeY, z: room.roomId === 'cn-arrival-atrium' ? -10.5 : 10.5 },
      localLookOffset: { x: b.workstationX, y: floorY + 1.3, z: b.workstationZ },
      fov: 62,
    };
  }
  const margin = 2.1;
  const camZ =
    b.doorFacing === 'south'
      ? Math.max(b.workstationZ + 2.2, b.maxZ - margin)
      : Math.min(b.workstationZ - 2.2, b.minZ + margin);
  return {
    localCamOffset: { x: b.centerX, y: eyeY, z: camZ },
    localLookOffset: { x: b.workstationX, y: floorY + 1.35, z: b.workstationZ },
    fov: 58,
  };
}

/**
 * Search all dedicated endpoint rooms across districts, buildings, floors,
 * room names, purposes, and route paths for the unified Command Palette & Directory.
 */
export function searchEndpointRooms(query: string): SpatialEndpointRoom[] {
  const q = query.trim().toLowerCase();
  if (!q) return [...NOCTURNE_ENDPOINT_ROOMS];
  return NOCTURNE_ENDPOINT_ROOMS.filter((r) => {
    const info = DISTRICT_BUILDING_INFO[r.districtId];
    const hay = `${r.label} ${r.roomName} ${r.roomPurpose} ${r.buildingName} ${info.districtName} ${r.floorLabel} ${r.parentSection} ${r.route} ${r.aliases.join(' ')} ${r.workstationLabel}`.toLowerCase();
    return hay.includes(q);
  });
}

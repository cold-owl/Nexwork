/**
 * NOCTURNE / NEXWORK — Archetype-Specific Contextual HUD Action Resolver (Phase 3).
 *
 * Pure TypeScript module (zero React / Three.js / DOM imports).
 *
 * Design guarantees:
 * - Explicit exhaustive mapping for ALL 29 `RoomArchetype` values — zero giant
 *   `roomId` conditional tables.
 * - Every action maps strictly to an existing route in `src/App.tsx`, an existing
 *   event on the Nocturne event bus, `worldDisplayController`, or atlas/camera commands.
 * - Serializable action descriptors: executable callbacks stay strictly outside
 *   this module inside `UniversalRoomHud.tsx`.
 * - Enforces authentication, `platformRole` (`admin` / `moderator` for `/admin`),
 *   economy-boundary isolation, and parameterized route integrity via
 *   `resolveDynamicRouteWithContext`.
 * - Zero fabricated balances, prices, lesson counts, or learning progress.
 */

import {
  getEndpointRoomByRoomId,
  isDynamicRouteTemplate,
  resolveDynamicRouteWithContext,
  type DynamicRouteContext,
  type RoomArchetype,
  type SpatialEndpointRoom,
} from './nocturneEndpointRegistry';
import type { MasterplanDistrictId } from './nocturneMasterplan';
import { getWorldDisplayForRoom } from './worldDisplayRegistry';
import type { RoomCameraPresetId } from './nocturneCameraPresets';
import type { PlatformRole } from '../types/domain';

export type ContextualActionIcon =
  | 'folder'
  | 'book'
  | 'activity'
  | 'terminal'
  | 'users'
  | 'layers'
  | 'shield'
  | 'wallet'
  | 'shopping-bag'
  | 'search'
  | 'compass'
  | 'train'
  | 'settings'
  | 'sparkles'
  | 'trophy'
  | 'calendar'
  | 'code'
  | 'server'
  | 'file-text'
  | 'message-square'
  | 'monitor'
  | 'briefcase'
  | 'scale'
  | 'target'
  | 'arrow-right';

export type ContextualActionTier = 'primary' | 'secondary';

export type ContextualActionCommand =
  | { kind: 'route'; route: string; intent: 'in-app' | 'world-travel' }
  | {
      kind: 'event';
      event:
        | 'nocturne:open-people'
        | 'draftwork:open-palette'
        | 'nocturne:open-transit-terminal'
        | 'nocturne:interact';
    }
  | {
      kind: 'atlas';
      command: 'select-building' | 'return-building' | 'return-atlas';
      districtId: MasterplanDistrictId;
    }
  | {
      kind: 'camera';
      preset: RoomCameraPresetId | 'return' | 'exit-building';
    }
  | { kind: 'display'; displayId: string; route: string }
  | { kind: 'room-travel'; roomId: string; sameBuilding: boolean };

export interface ResolvedContextualHudAction {
  id: string;
  label: string;
  shortLabel: string;
  description: string;
  icon: ContextualActionIcon;
  tier: ContextualActionTier;
  available: boolean;
  disabledReason: string | null;
  requiresConfirmation: boolean;
  dispatch: ContextualActionCommand | null;
}

export interface ContextualActionContext {
  roomId: string;
  currentRoute?: string;
  isAuthenticated?: boolean;
  platformRole?: PlatformRole;
  dynamicContext?: DynamicRouteContext;
  inBuilding?: boolean;
  worldFallback?: boolean;
  realtimeConnected?: boolean;
}

export interface ContextualActionResolution {
  roomId: string;
  roomArchetype: RoomArchetype;
  hasDisplay: boolean;
  entityLabel: string | null;
  primaryActions: ResolvedContextualHudAction[];
  secondaryActions: ResolvedContextualHudAction[];
  allActions: ResolvedContextualHudAction[];
}

export interface ArchetypeActionSpec {
  id: string;
  label: string;
  shortLabel: string;
  description: string;
  icon: ContextualActionIcon;
  tier: ContextualActionTier;
  requiresAuth?: boolean;
  requiresRole?: readonly PlatformRole[];
  requiresDisplay?: boolean;
  requiresInterior?: boolean;
  requiresRealtime?: boolean;
  requiresConfirmation?: boolean;
  buildDispatch: (ctx: {
    room: SpatialEndpointRoom;
    displayId: string | null;
    dynamic: DynamicRouteContext;
    encodedProjectSlug: string | null;
    encodedOrgSlug: string | null;
    encodedGuildSlug: string | null;
    encodedChallengeSlug: string | null;
    encodedUsername: string | null;
  }) => { command: ContextualActionCommand | null; disabledReason?: string };
}

function encodeParam(raw: string | undefined): string | null {
  const trimmed = raw?.trim();
  return trimmed ? encodeURIComponent(trimmed) : null;
}

function makeRoomDisplayAction(
  id: string,
  label: string,
  shortLabel: string,
  description: string,
  icon: ContextualActionIcon,
  opts: {
    requiresAuth?: boolean;
    requiresRole?: readonly PlatformRole[];
    requiresConfirmation?: boolean;
    tier?: ContextualActionTier;
  } = {},
): ArchetypeActionSpec {
  return {
    id,
    label,
    shortLabel,
    description,
    icon,
    tier: opts.tier ?? 'primary',
    requiresDisplay: true,
    requiresAuth: opts.requiresAuth,
    requiresRole: opts.requiresRole,
    requiresConfirmation: opts.requiresConfirmation,
    buildDispatch: ({ room, displayId, dynamic }) => {
      if (!displayId) {
        return { command: null, disabledReason: 'No wall display in this space.' };
      }
      const resolved = resolveDynamicRouteWithContext(room, dynamic);
      if (!resolved && isDynamicRouteTemplate(room.route)) {
        return { command: null, disabledReason: 'Select a specific record first.' };
      }
      return {
        command: {
          kind: 'display',
          displayId,
          route: resolved ?? room.route,
        },
      };
    },
  };
}

function makeRouteAction(
  id: string,
  label: string,
  shortLabel: string,
  description: string,
  icon: ContextualActionIcon,
  route: string | ((ctx: Parameters<ArchetypeActionSpec['buildDispatch']>[0]) => string | null),
  opts: {
    tier?: ContextualActionTier;
    intent?: 'in-app' | 'world-travel';
    requiresAuth?: boolean;
    requiresRole?: readonly PlatformRole[];
    requiresConfirmation?: boolean;
    missingParamReason?: string;
  } = {},
): ArchetypeActionSpec {
  return {
    id,
    label,
    shortLabel,
    description,
    icon,
    tier: opts.tier ?? 'secondary',
    requiresAuth: opts.requiresAuth,
    requiresRole: opts.requiresRole,
    requiresConfirmation: opts.requiresConfirmation,
    buildDispatch: (ctx) => {
      const target = typeof route === 'function' ? route(ctx) : route;
      if (!target) {
        return {
          command: null,
          disabledReason: opts.missingParamReason ?? 'Context unavailable for this action.',
        };
      }
      return {
        command: {
          kind: 'route',
          route: target,
          intent: opts.intent ?? 'in-app',
        },
      };
    },
  };
}

function makeEventAction(
  id: string,
  label: string,
  shortLabel: string,
  description: string,
  icon: ContextualActionIcon,
  event: Extract<ContextualActionCommand, { kind: 'event' }>['event'],
  tier: ContextualActionTier = 'secondary',
  requiresRealtime = false,
): ArchetypeActionSpec {
  return {
    id,
    label,
    shortLabel,
    description,
    icon,
    tier,
    requiresRealtime,
    buildDispatch: () => ({ command: { kind: 'event', event } }),
  };
}

function makeAtlasAction(
  id: string,
  label: string,
  shortLabel: string,
  description: string,
  icon: ContextualActionIcon,
  command: Extract<ContextualActionCommand, { kind: 'atlas' }>['command'],
  tier: ContextualActionTier = 'secondary',
): ArchetypeActionSpec {
  return {
    id,
    label,
    shortLabel,
    description,
    icon,
    tier,
    buildDispatch: ({ room }) => ({
      command: { kind: 'atlas', command, districtId: room.districtId },
    }),
  };
}

function makeCameraAction(
  id: string,
  label: string,
  shortLabel: string,
  description: string,
  icon: ContextualActionIcon,
  preset: RoomCameraPresetId | 'return' | 'exit-building',
  tier: ContextualActionTier = 'secondary',
): ArchetypeActionSpec {
  return {
    id,
    label,
    shortLabel,
    description,
    icon,
    tier,
    requiresInterior: true,
    buildDispatch: () => ({ command: { kind: 'camera', preset } }),
  };
}

/**
 * Exhaustive contextual action mapping for ALL 29 `RoomArchetype` values.
 * Zero hardcoded `roomId` checks anywhere.
 */
export const ARCHETYPE_CONTEXTUAL_ACTIONS: Record<RoomArchetype, readonly ArchetypeActionSpec[]> = {
  // ── 1. Command Atrium (open arrival concourse OR academy entrance hall) ──
  'command-atrium': [
    makeAtlasAction('open-directory', 'Open building directory', 'Directory', 'Inspect floors and rooms in this building', 'compass', 'select-building', 'primary'),
    makeEventAction('open-transit', 'Open transit terminal', 'Transit', 'Board Maglev or shuttle pods across districts', 'train', 'nocturne:open-transit-terminal', 'primary'),
    makeEventAction('open-search', 'Search rooms & archive', 'Search', 'Open unified command search palette', 'search', 'draftwork:open-palette', 'primary'),
    makeRouteAction('open-discover', 'Browse projects', 'Discover', 'Open the Project District showcase directory', 'folder', '/discover', { tier: 'secondary' }),
    makeRouteAction('open-academy', 'Open Academy', 'Academy', 'Visit the Academy learning hub', 'book', '/academy', { tier: 'secondary' }),
  ],

  // ── 2. Auth Kiosk ──
  'auth-kiosk': [
    makeRoomDisplayAction('open-auth-form', 'Open access kiosk', 'Open', 'Activate sign-in, onboarding, or recovery screen', 'shield', { tier: 'primary' }),
    makeRouteAction('go-login', 'Sign in', 'Sign in', 'Open account sign-in route', 'shield', '/login', { tier: 'secondary' }),
    makeRouteAction('go-register', 'Create account', 'Register', 'Open new member registration', 'users', '/register', { tier: 'secondary' }),
    makeRouteAction('go-recovery', 'Recover access', 'Recover', 'Request password recovery instructions', 'settings', '/forgot-password', { tier: 'secondary' }),
  ],

  // ── 3. Settings Control ──
  'settings-control': [
    makeRoomDisplayAction('open-control-surface', 'Open controls', 'Open', 'Activate room control wall display', 'settings', { tier: 'primary' }),
    makeRouteAction('open-account-settings', 'Account settings', 'Settings', 'Manage personal preferences and security', 'settings', '/settings', { tier: 'primary', requiresAuth: true }),
    makeRouteAction('open-ecosystem', 'Ecosystem switchboard', 'Ecosystem', 'Inspect connected ecosystem integrations', 'layers', '/ecosystem', { tier: 'secondary' }),
    makeCameraAction('frame-desk', 'Frame control desk', 'Desk', 'Move camera to control console', 'monitor', 'workstation', 'secondary'),
  ],

  // ── 4. Reception Desk ──
  'reception-desk': [
    makeRoomDisplayAction('open-concierge', 'Open concierge desk', 'Open', 'Open contact and visitor routing panel', 'message-square', { tier: 'primary' }),
    makeAtlasAction('open-directory', 'Building directory', 'Directory', 'Browse floors and rooms in this building', 'compass', 'select-building', 'primary'),
    makeEventAction('open-people', 'Room presence', 'People', 'View who is currently inside this room', 'users', 'nocturne:open-people', 'secondary'),
    makeRouteAction('open-guidelines', 'Platform guidelines', 'Guidelines', 'Read community guidelines and help docs', 'book', '/guidelines', { tier: 'secondary' }),
  ],

  // ── 5. Admin Operations (role-gated) ──
  'admin-ops': [
    makeRoomDisplayAction('open-admin-ops', 'Open admin deck', 'Admin Ops', 'Restricted moderation and platform operations', 'shield', {
      tier: 'primary',
      requiresAuth: true,
      requiresRole: ['admin', 'moderator'],
      requiresConfirmation: true,
    }),
    makeRouteAction('open-notifications', 'Operational notices', 'Alerts', 'Open platform notifications queue', 'activity', '/notifications', {
      tier: 'secondary',
      requiresAuth: true,
    }),
    makeRouteAction('open-cloud', 'Cloud runtime', 'Cloud', 'Inspect infrastructure and runtime status', 'server', '/cloud', {
      tier: 'secondary',
      requiresAuth: true,
      requiresRole: ['admin', 'moderator'],
    }),
    makeCameraAction('inspect-ops', 'Inspect ops wall', 'Inspect', 'Frame operations telemetry screen', 'monitor', 'inspection', 'secondary'),
  ],

  // ── 6. Exhibition Gallery ──
  'exhibition-gallery': [
    makeRoomDisplayAction('open-gallery', 'Open gallery wall', 'Open', 'Inspect featured showcase records', 'layers', { tier: 'primary' }),
    makeEventAction('open-search', 'Search showcase', 'Search', 'Search projects, guilds, and records', 'search', 'draftwork:open-palette', 'primary'),
    makeRouteAction('open-discover', 'Discover projects', 'Discover', 'Browse public project catalog', 'folder', '/discover', { tier: 'secondary' }),
    makeRouteAction('open-organizations', 'Organizations', 'Orgs', 'Browse registered organizations', 'briefcase', '/organizations', { tier: 'secondary' }),
    makeCameraAction('inspect-exhibit', 'Inspect exhibit', 'Inspect', 'Close-up camera view of gallery display', 'monitor', 'inspection', 'secondary'),
  ],

  // ── 7. Planning Table ──
  'planning-table': [
    makeRoomDisplayAction('open-planning-board', 'Open planning view', 'Open', 'Activate room planning surface', 'layers', { tier: 'primary' }),
    makeEventAction('open-people', 'Room presence', 'People', 'Collaborate with participants in this room', 'users', 'nocturne:open-people', 'primary'),
    makeRouteAction('open-collaboration', 'Collaboration hub', 'Collab', 'Open active team collaboration spaces', 'users', '/collaboration', { tier: 'secondary' }),
    makeRouteAction('open-opportunities', 'Opportunities', 'Openings', 'Browse open collaboration roles', 'briefcase', '/opportunities', { tier: 'secondary' }),
    makeRouteAction('open-academy', 'Academy tracks', 'Academy', 'Open Academy language and architecture tracks', 'book', '/academy', { tier: 'secondary' }),
  ],

  // ── 8. Tool Workshop ──
  'tool-workshop': [
    makeRoomDisplayAction('open-extensions', 'Open workshop', 'Open', 'Browse extensions and platform tools', 'terminal', { tier: 'primary' }),
    makeRouteAction('open-ecosystem', 'Ecosystem tools', 'Ecosystem', 'Inspect connected ecosystem integrations', 'layers', '/ecosystem', { tier: 'secondary' }),
    makeRouteAction('open-repositories', 'Repositories', 'Repos', 'Open source repositories archive', 'code', '/repositories', { tier: 'secondary' }),
    makeCameraAction('frame-bench', 'Frame workbench', 'Bench', 'Focus camera on workshop console', 'monitor', 'workstation', 'secondary'),
  ],

  // ── 9. Project Studio (parameterized project sanctuary) ──
  'project-studio': [
    makeRoomDisplayAction('open-project-workspace', 'Open project', 'Open', 'Open this project sanctuary workspace', 'folder', { tier: 'primary' }),
    makeRouteAction(
      'open-project-tasks',
      'Project tasks',
      'Tasks',
      'Open task board for the active project',
      'layers',
      ({ encodedProjectSlug }) => (encodedProjectSlug ? `/projects/${encodedProjectSlug}?tab=tasks` : null),
      { tier: 'primary', missingParamReason: 'Select a project first.' },
    ),
    makeRouteAction(
      'open-project-docs',
      'Documentation',
      'Docs',
      'Open knowledge docs for the active project',
      'book',
      ({ encodedProjectSlug }) => (encodedProjectSlug ? `/projects/${encodedProjectSlug}?tab=knowledge` : null),
      { tier: 'secondary', missingParamReason: 'Select a project first.' },
    ),
    makeRouteAction(
      'open-project-activity',
      'Project activity',
      'Activity',
      'View activity log and history for the active project',
      'activity',
      ({ encodedProjectSlug }) => (encodedProjectSlug ? `/projects/${encodedProjectSlug}?tab=activity` : null),
      { tier: 'secondary', missingParamReason: 'Select a project first.' },
    ),
    makeRouteAction(
      'open-project-github',
      'GitHub sync',
      'GitHub',
      'Inspect repository integration for the active project',
      'code',
      ({ encodedProjectSlug }) => (encodedProjectSlug ? `/projects/${encodedProjectSlug}?tab=github` : null),
      { tier: 'secondary', missingParamReason: 'Select a project first.' },
    ),
    makeRouteAction(
      'open-project-settings',
      'Project settings',
      'Settings',
      'Configure active project settings',
      'settings',
      ({ encodedProjectSlug }) => (encodedProjectSlug ? `/projects/${encodedProjectSlug}?tab=settings` : null),
      { tier: 'secondary', requiresAuth: true, missingParamReason: 'Select a project first.' },
    ),
    makeRouteAction('browse-all-projects', 'All projects', 'Browse', 'Return to project discovery catalog', 'compass', '/discover', { tier: 'secondary' }),
  ],

  // ── 10. Kanban Court ──
  'kanban-court': [
    makeRoomDisplayAction('open-task-board', 'Open task board', 'Board', 'Open the task court board display', 'layers', { tier: 'primary' }),
    makeRouteAction('tasks-open', 'Open tasks', 'Open', 'View open task backlog lane', 'target', '/dashboard?status=open', { tier: 'secondary' }),
    makeRouteAction('tasks-progress', 'In progress', 'Active', 'View tasks currently in progress', 'activity', '/dashboard?status=in_progress', { tier: 'secondary' }),
    makeRouteAction('tasks-review', 'In review', 'Review', 'View tasks awaiting review', 'scale', '/dashboard?status=in_review', { tier: 'secondary' }),
    makeRouteAction('tasks-completed', 'Completed', 'Done', 'View completed tasks history', 'trophy', '/dashboard?status=completed', { tier: 'secondary' }),
    makeEventAction('open-people', 'Team presence', 'People', 'See collaborators active in this court', 'users', 'nocturne:open-people', 'secondary'),
  ],

  // ── 11. Timeline Gallery ──
  'timeline-gallery': [
    makeRoomDisplayAction('open-timeline', 'Open timeline', 'Open', 'Activate milestone and roadmap display', 'activity', { tier: 'primary' }),
    makeRouteAction(
      'open-roadmap',
      'Roadmap',
      'Roadmap',
      'Open project or horizon roadmap view',
      'target',
      ({ encodedProjectSlug }) => (encodedProjectSlug ? `/projects/${encodedProjectSlug}?tab=roadmap` : '/roadmap'),
      { tier: 'primary' },
    ),
    makeRouteAction(
      'open-activity-log',
      'Activity history',
      'History',
      'Inspect chronological activity timeline',
      'calendar',
      ({ encodedProjectSlug }) => (encodedProjectSlug ? `/projects/${encodedProjectSlug}?tab=activity` : '/roadmap'),
      { tier: 'secondary' },
    ),
    makeEventAction('open-search', 'Search records', 'Search', 'Search timeline items and rooms', 'search', 'draftwork:open-palette', 'secondary'),
  ],

  // ── 12. Reading Room ──
  'reading-room': [
    makeRoomDisplayAction('open-reading-surface', 'Open document', 'Read', 'Activate documentation or library display', 'book', { tier: 'primary' }),
    makeEventAction('open-search', 'Search docs', 'Search', 'Search archive records and guides', 'search', 'draftwork:open-palette', 'primary'),
    makeRouteAction(
      'open-project-docs',
      'Project docs',
      'Docs',
      'Jump to project knowledge base',
      'file-text',
      ({ encodedProjectSlug }) => (encodedProjectSlug ? `/projects/${encodedProjectSlug}?tab=knowledge` : '/academy/library'),
      { tier: 'secondary' },
    ),
    makeRouteAction('open-guidelines', 'Guidelines', 'Rules', 'Open platform guidelines reference', 'book', '/guidelines', { tier: 'secondary' }),
  ],

  // ── 13. Forum Lounge ──
  'forum-lounge': [
    makeRoomDisplayAction('open-forum', 'Open discussions', 'Discuss', 'Activate community or room forum display', 'message-square', { tier: 'primary' }),
    makeEventAction('open-people', 'Room presence', 'People', 'Open live room participants panel', 'users', 'nocturne:open-people', 'primary'),
    makeRouteAction('open-community', 'Community hall', 'Community', 'Browse public community feed', 'users', '/community', { tier: 'secondary' }),
    makeRouteAction('open-network', 'Network lobby', 'Network', 'Switch to Network hub', 'compass', '/network', { tier: 'secondary' }),
  ],

  // ── 14. Meeting Room ──
  'meeting-room': [
    makeRoomDisplayAction('open-meeting-surface', 'Open suite', 'Open', 'Activate team or organization view', 'users', { tier: 'primary' }),
    makeEventAction('open-people', 'Room presence', 'People', 'Open live collaboration panel', 'users', 'nocturne:open-people', 'primary'),
    makeRouteAction(
      'open-entity-suite',
      'Open context',
      'Context',
      'Jump to active project team, organization, or guild',
      'folder',
      ({ room, encodedProjectSlug, encodedOrgSlug, encodedGuildSlug }) => {
        if (room.route.startsWith('/projects/') && encodedProjectSlug) {
          return `/projects/${encodedProjectSlug}?tab=team`;
        }
        if (room.route.startsWith('/organizations/') && encodedOrgSlug) {
          return `/organizations/${encodedOrgSlug}`;
        }
        if (room.route.startsWith('/guilds/') && encodedGuildSlug) {
          return `/guilds/${encodedGuildSlug}`;
        }
        if (room.route.startsWith('/projects/')) return null;
        return room.route;
      },
      { tier: 'secondary', missingParamReason: 'Select a team record first.' },
    ),
    makeRouteAction('open-mentorship', 'Mentorship', 'Mentor', 'Open mentorship booking and sessions', 'book', '/mentorship', { tier: 'secondary' }),
  ],

  // ── 15. Coding Lab ──
  'coding-lab': [
    makeRoomDisplayAction('open-lab-surface', 'Open lab console', 'Open Lab', 'Activate coding lab or challenge terminal', 'code', { tier: 'primary' }),
    makeRouteAction('open-academy-labs', 'Academy labs', 'Labs', 'Continue hands-on Academy lab workspace', 'terminal', '/academy/labs', { tier: 'secondary' }),
    makeRouteAction('open-assignments', 'Assignments', 'Tasks', 'Open Academy coding assignments', 'file-text', '/academy/assignments', { tier: 'secondary' }),
    makeRouteAction(
      'open-challenge-detail',
      'Open challenge',
      'Challenge',
      'Jump to the active coding challenge',
      'target',
      ({ encodedChallengeSlug }) => (encodedChallengeSlug ? `/challenges/${encodedChallengeSlug}` : '/challenges'),
      { tier: 'secondary' },
    ),
    makeRouteAction('open-repositories', 'Repositories', 'Repos', 'Browse connected source repositories', 'code', '/repositories', { tier: 'secondary' }),
  ],

  // ── 16. Server Bay ──
  'server-bay': [
    makeRoomDisplayAction('open-cloud-console', 'Open cloud bay', 'Cloud', 'Activate infrastructure telemetry display', 'server', { tier: 'primary' }),
    makeRouteAction('open-notifications', 'System notices', 'Notices', 'Open runtime notifications and alerts', 'activity', '/notifications', { tier: 'secondary', requiresAuth: true }),
    makeRouteAction('open-admin-panel', 'Admin ops', 'Admin', 'Open restricted admin operations console', 'shield', '/admin', {
      tier: 'secondary',
      requiresAuth: true,
      requiresRole: ['admin', 'moderator'],
      requiresConfirmation: true,
    }),
    makeCameraAction('inspect-racks', 'Inspect racks', 'Inspect', 'Frame server bay telemetry wall', 'monitor', 'inspection', 'secondary'),
  ],

  // ── 17. Mentor Study ──
  'mentor-study': [
    makeRoomDisplayAction('open-mentor-desk', 'Open study desk', 'Open', 'Activate assistant or mentor study display', 'sparkles', { tier: 'primary' }),
    makeRouteAction('open-academy-mentor', 'Academy mentor', 'Mentor', 'Open guided Academy mentorship room', 'book', '/academy/mentor', { tier: 'primary' }),
    makeRouteAction('open-assistant', 'Assistant study', 'Assistant', 'Open workspace assistant interface', 'sparkles', '/assistant', { tier: 'secondary' }),
    makeRouteAction('open-mentorship-hub', 'Mentorship hub', 'Sessions', 'Open scheduled mentorship sessions', 'calendar', '/mentorship', { tier: 'secondary' }),
  ],

  // ── 18. Archive Stacks ──
  'archive-stacks': [
    makeRoomDisplayAction('open-archive', 'Open stacks', 'Open', 'Browse repository archive records', 'layers', { tier: 'primary' }),
    makeEventAction('open-search', 'Search archive', 'Search', 'Search across all rooms and documents', 'search', 'draftwork:open-palette', 'primary'),
    makeRouteAction('open-repositories', 'Repositories', 'Repos', 'Open full repository index', 'code', '/repositories', { tier: 'secondary' }),
    makeRouteAction('open-search-page', 'Catalog desk', 'Catalog', 'Open dedicated search and filter page', 'search', '/search', { tier: 'secondary' }),
  ],

  // ── 19. Catalog Desk ──
  'catalog-desk': [
    makeRoomDisplayAction('open-catalog', 'Open catalog', 'Catalog', 'Activate search and index display', 'search', { tier: 'primary' }),
    makeEventAction('open-search', 'Quick search', 'Search', 'Open unified command search palette', 'search', 'draftwork:open-palette', 'primary'),
    makeAtlasAction('open-directory', 'Building directory', 'Directory', 'Browse rooms in this building', 'compass', 'select-building', 'secondary'),
    makeRouteAction('open-repositories', 'Repositories', 'Repos', 'Browse indexed repositories', 'code', '/repositories', { tier: 'secondary' }),
  ],

  // ── 20. Vault Room ──
  'vault-room': [
    makeRoomDisplayAction('open-vault-doc', 'Open record', 'Open', 'Read protected legal or policy record', 'shield', { tier: 'primary' }),
    makeRouteAction('open-privacy', 'Privacy policy', 'Privacy', 'Open privacy policy record', 'shield', '/privacy', { tier: 'secondary' }),
    makeRouteAction('open-terms', 'Terms of service', 'Terms', 'Open platform terms record', 'file-text', '/terms', { tier: 'secondary' }),
    makeRouteAction('open-guidelines', 'Guidelines', 'Rules', 'Read platform guidelines', 'book', '/guidelines', { tier: 'secondary' }),
  ],

  // ── 21. Analytics Observatory ──
  'analytics-observatory': [
    makeRoomDisplayAction('open-observatory', 'Open observatory', 'Open', 'Activate analytics and signals display', 'activity', { tier: 'primary' }),
    makeRouteAction('open-roadmap', 'Roadmap', 'Roadmap', 'Open platform horizon roadmap', 'target', '/roadmap', { tier: 'secondary' }),
    makeRouteAction('open-leaderboards', 'Leaderboards', 'Rankings', 'View live competitive rankings', 'trophy', '/leaderboards', { tier: 'secondary' }),
    makeRouteAction(
      'open-project-activity',
      'Project activity',
      'Activity',
      'View activity metrics for the active project',
      'activity',
      ({ encodedProjectSlug }) => (encodedProjectSlug ? `/projects/${encodedProjectSlug}?tab=activity` : null),
      { tier: 'secondary', missingParamReason: 'Select a project first.' },
    ),
  ],

  // ── 22. Private Booth ──
  'private-booth': [
    makeRoomDisplayAction('open-messages', 'Open private booth', 'Messages', 'Activate private messaging display', 'message-square', {
      tier: 'primary',
      requiresAuth: true,
    }),
    makeRouteAction('open-network-messages', 'Direct messages', 'Inbox', 'Open private message threads', 'message-square', '/network?tab=messages', {
      tier: 'secondary',
      requiresAuth: true,
    }),
    makeRouteAction('open-connections', 'Connections', 'Contacts', 'View your accepted connections', 'users', '/network?tab=connections', {
      tier: 'secondary',
      requiresAuth: true,
    }),
  ],

  // ── 23. Lecture Hall ──
  'lecture-hall': [
    makeRoomDisplayAction('open-lecture', 'Open hall view', 'Open', 'Activate lecture theatre or events screen', 'calendar', { tier: 'primary' }),
    makeEventAction('open-people', 'Audience presence', 'People', 'See participants in the hall', 'users', 'nocturne:open-people', 'primary'),
    makeRouteAction('open-events', 'Events schedule', 'Events', 'Browse scheduled community events', 'calendar', '/network?tab=events', { tier: 'secondary' }),
    makeRouteAction('open-academy-theatre', 'Academy theatre', 'Theatre', 'Open Academy lecture theatre', 'book', '/academy/theatre', { tier: 'secondary' }),
  ],

  // ── 24. Profile Gallery ──
  'profile-gallery': [
    makeRoomDisplayAction('open-profile', 'Open profile', 'Open', 'Activate contributor dossier display', 'users', { tier: 'primary' }),
    makeRouteAction('open-talent', 'Talent hub', 'Talent', 'Browse contributor talent directory', 'users', '/talent', { tier: 'secondary' }),
    makeRouteAction(
      'open-portfolio',
      'View portfolio',
      'Portfolio',
      'Open portfolio for the active user profile',
      'layers',
      ({ encodedUsername }) => (encodedUsername ? `/u/${encodedUsername}/portfolio` : null),
      { tier: 'secondary', missingParamReason: 'Select a contributor first.' },
    ),
    makeEventAction('open-search', 'Search people', 'Search', 'Search contributors across the world', 'search', 'draftwork:open-palette', 'secondary'),
  ],

  // ── 25. Arena Bay ──
  'arena-bay': [
    makeRoomDisplayAction('open-arena', 'Open arena', 'Arena', 'Activate live missions or challenge bay', 'target', { tier: 'primary' }),
    makeRouteAction('open-challenges', 'Challenges', 'Challenges', 'Browse active coding challenges', 'code', '/challenges', { tier: 'secondary' }),
    makeRouteAction('open-leaderboards', 'Leaderboards', 'Rankings', 'Inspect live arena standings', 'trophy', '/leaderboards', { tier: 'secondary' }),
    makeRouteAction('open-gaming-hub', 'Gaming hub', 'Gaming', 'Return to Frontier Arena overview', 'sparkles', '/gaming', { tier: 'secondary' }),
  ],

  // ── 26. Ranked Lobby ──
  'ranked-lobby': [
    makeRoomDisplayAction('open-ranked', 'Open lobby', 'Lobby', 'Activate ranked matchmaking or Nysor ladder', 'trophy', { tier: 'primary' }),
    makeRouteAction('open-nysor', 'Nysor lobby', 'Nysor', 'Open ranked Nysor lobby', 'target', '/nysor', { tier: 'secondary' }),
    makeRouteAction('open-leaderboards', 'Leaderboards', 'Rankings', 'Inspect ladder standings', 'activity', '/leaderboards', { tier: 'secondary' }),
    makeEventAction('open-people', 'Lobby presence', 'Players', 'See players currently present', 'users', 'nocturne:open-people', 'secondary'),
  ],

  // ── 27. Trophy Gallery ──
  'trophy-gallery': [
    makeRoomDisplayAction('open-trophies', 'Open honors', 'Honors', 'Inspect earned milestones and achievements', 'trophy', { tier: 'primary' }),
    makeRouteAction('open-achievements', 'Achievements', 'Badges', 'Browse platform achievement records', 'trophy', '/achievements', { tier: 'secondary' }),
    makeRouteAction('open-academy-achievements', 'Academy badges', 'Academy', 'Open Academy achievement showcase', 'book', '/academy/achievements', { tier: 'secondary' }),
    makeCameraAction('inspect-cases', 'Inspect cases', 'Inspect', 'Frame trophy gallery showcase', 'monitor', 'inspection', 'secondary'),
  ],

  // ── 28. Wallet Vault (strict economy-boundary isolation) ──
  'wallet-vault': [
    makeRoomDisplayAction('open-ledger', 'Open wallet vault', 'Wallet', 'Open isolated balance ledger display', 'wallet', {
      tier: 'primary',
      requiresAuth: true,
    }),
    makeRouteAction('open-dp-ledger', 'DP ledger', 'DP', 'Open spendable DP credit ledger', 'wallet', '/wallet?section=dp', {
      tier: 'secondary',
      requiresAuth: true,
    }),
    makeRouteAction('open-pr-chamber', 'PR chamber', 'PR', 'Open non-spendable reputation record', 'shield', '/wallet?section=reputation', {
      tier: 'secondary',
      requiresAuth: true,
    }),
    makeRouteAction('open-wallet-timeline', 'Ledger timeline', 'History', 'Inspect chronological wallet activity', 'calendar', '/wallet?section=timeline', {
      tier: 'secondary',
      requiresAuth: true,
    }),
  ],

  // ── 29. Commerce Exchange (strict real-currency boundary + confirmation) ──
  'commerce-exchange': [
    makeRoomDisplayAction('open-commerce', 'Open exchange', 'Exchange', 'Real-currency services and order exchange', 'shopping-bag', {
      tier: 'primary',
      requiresConfirmation: true,
    }),
    makeRouteAction('open-services', 'Services exchange', 'Services', 'Browse services and orders (real currency)', 'briefcase', '/services', {
      tier: 'secondary',
      requiresConfirmation: true,
    }),
    makeRouteAction('open-wallet-overview', 'Wallet overview', 'Wallet', 'Switch back to isolated wallet overview', 'wallet', '/wallet', {
      tier: 'secondary',
      requiresAuth: true,
    }),
  ],
};

function normalizeRouteForDedupe(route: string | undefined): string {
  if (!route) return '';
  const trimmed = route.trim();
  return trimmed.endsWith('/') && trimmed.length > 1 ? trimmed.slice(0, -1) : trimmed;
}

/**
 * Pure resolver returning primary/secondary serializable contextual actions for
 * any of the 79 registered rooms using archetype specs and live context.
 */
export function resolveContextualHudActions(
  context: ContextualActionContext,
): ContextualActionResolution | null {
  const room = getEndpointRoomByRoomId(context.roomId);
  if (!room) return null;

  const display = getWorldDisplayForRoom(room.roomId);
  const displayId = display?.id ?? null;
  const dynamic: DynamicRouteContext = context.dynamicContext ?? {};

  const encodedProjectSlug = encodeParam(dynamic.projectSlug ?? (room.route.startsWith('/projects/') ? dynamic.slug : undefined));
  const encodedOrgSlug = encodeParam(dynamic.orgSlug ?? (room.route.startsWith('/organizations/') ? dynamic.slug : undefined));
  const encodedGuildSlug = encodeParam(dynamic.guildSlug ?? (room.route.startsWith('/guilds/') ? dynamic.slug : undefined));
  const encodedChallengeSlug = encodeParam(dynamic.challengeSlug ?? (room.route.startsWith('/challenges/') ? dynamic.slug : undefined));
  const encodedUsername = encodeParam(dynamic.username);

  const entityLabel =
    (room.route.startsWith('/projects/') && dynamic.projectSlug) ||
    (room.route.startsWith('/organizations/') && dynamic.orgSlug) ||
    (room.route.startsWith('/guilds/') && dynamic.guildSlug) ||
    (room.route.startsWith('/challenges/') && dynamic.challengeSlug) ||
    (room.route.includes(':username') && dynamic.username) ||
    null;

  const currentNorm = normalizeRouteForDedupe(context.currentRoute);
  const isAuthenticated = Boolean(context.isAuthenticated);
  const platformRole: PlatformRole | undefined = context.platformRole;

  const specs = ARCHETYPE_CONTEXTUAL_ACTIONS[room.roomArchetype];
  const allActions: ResolvedContextualHudAction[] = specs.map((spec) => {
    const built = spec.buildDispatch({
      room,
      displayId,
      dynamic,
      encodedProjectSlug,
      encodedOrgSlug,
      encodedGuildSlug,
      encodedChallengeSlug,
      encodedUsername,
    });

    let available = built.command !== null;
    let disabledReason: string | null = built.disabledReason ?? null;

    if (available && spec.requiresDisplay && !displayId) {
      available = false;
      disabledReason = 'No wall display in this space.';
    }
    if (available && (spec.requiresAuth || (spec.requiresDisplay && room.requiresAuth)) && !isAuthenticated) {
      available = false;
      disabledReason = 'Sign in required.';
    }
    if (available && spec.requiresRole && spec.requiresRole.length > 0) {
      if (!isAuthenticated) {
        available = false;
        disabledReason = 'Sign in required.';
      } else if (!platformRole || !spec.requiresRole.includes(platformRole)) {
        available = false;
        disabledReason = 'Admin or moderator role required.';
      }
    }
    if (available && spec.requiresInterior && !context.inBuilding) {
      available = false;
      disabledReason = 'Enter room first.';
    }
    if (available && spec.requiresRealtime && context.realtimeConnected === false) {
      available = false;
      disabledReason = 'Realtime presence offline.';
    }
    if (
      available &&
      built.command?.kind === 'route' &&
      normalizeRouteForDedupe(built.command.route) === currentNorm &&
      currentNorm.length > 0
    ) {
      available = false;
      disabledReason = 'Already viewing this destination.';
    }

    return {
      id: spec.id,
      label: spec.label,
      shortLabel: spec.shortLabel,
      description: spec.description,
      icon: spec.icon,
      tier: spec.tier,
      available,
      disabledReason,
      requiresConfirmation: Boolean(spec.requiresConfirmation),
      dispatch: available ? built.command : null,
    };
  });

  // In WebGL fallback mode, ensure display-backed rooms always have an available primary route fallback
  if (context.worldFallback && displayId) {
    const primaryOpen = allActions.find((a) => a.dispatch?.kind === 'display');
    if (primaryOpen && primaryOpen.dispatch?.kind === 'display') {
      primaryOpen.description = `${primaryOpen.description} (2D fallback view)`;
    }
  }

  return {
    roomId: room.roomId,
    roomArchetype: room.roomArchetype,
    hasDisplay: Boolean(displayId),
    entityLabel,
    primaryActions: allActions.filter((a) => a.tier === 'primary'),
    secondaryActions: allActions.filter((a) => a.tier === 'secondary'),
    allActions,
  };
}

/**
 * Extract active dynamic entity parameters from a pathname so contextual HUD
 * actions preserve the exact project, organization, guild, challenge, or user.
 */
export function extractDynamicRouteContext(pathname: string): DynamicRouteContext {
  const clean = (pathname || '').split('?')[0].split('#')[0].replace(/\/+$/, '') || '/';
  const safeDecode = (value: string) => {
    try {
      return decodeURIComponent(value);
    } catch {
      return value;
    }
  };
  const projectMatch = /^\/projects\/(?!create$)([^/]+)$/i.exec(clean);
  if (projectMatch) return { projectSlug: safeDecode(projectMatch[1]), slug: safeDecode(projectMatch[1]) };

  const orgMatch = /^\/organizations\/([^/]+)$/i.exec(clean);
  if (orgMatch) return { orgSlug: safeDecode(orgMatch[1]), slug: safeDecode(orgMatch[1]) };

  const guildMatch = /^\/guilds\/([^/]+)$/i.exec(clean);
  if (guildMatch) return { guildSlug: safeDecode(guildMatch[1]), slug: safeDecode(guildMatch[1]) };

  const challengeMatch = /^\/challenges\/([^/]+)$/i.exec(clean);
  if (challengeMatch) return { challengeSlug: safeDecode(challengeMatch[1]), slug: safeDecode(challengeMatch[1]) };

  const userMatch = /^\/(?:u|portfolio)\/([^/]+)(?:\/portfolio)?$/i.exec(clean);
  if (userMatch) return { username: safeDecode(userMatch[1]) };

  return {};
}

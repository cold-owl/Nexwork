/**
 * NOCTURNE Phase 5 — Intelligent Personalization, Adaptive Recommendations,
 * Workspace Restoration & Smart Notification Prioritization.
 *
 * Pure deterministic TypeScript module (zero React / DOM / Three.js imports)
 * so every rule is unit-testable via `node:test`.
 */

import type { MasterplanDistrictId } from './nocturneMasterplan';
import {
  getEndpointRoomByRoomId,
  resolveDynamicRouteWithContext,
} from './nocturneEndpointRegistry';
import type { NotificationItem } from '../types/domain';
import {
  DEFAULT_AVATAR_APPEARANCE,
  DEFAULT_VEHICLE_APPEARANCE,
  sanitizeAvatarAppearance,
  sanitizeVehicleAppearance,
  type AvatarAppearance,
  type VehicleAppearance,
} from './nocturneCustomization';

export const PERSONALIZATION_STORAGE_KEY = 'nocturne:personalization:v1';
export const WORKSPACE_RESTORE_STORAGE_KEY = 'nocturne:workspace-restore:v1';
export const DISMISSED_NOTIFS_STORAGE_KEY = 'nocturne:dismissed-notifs:v1';

/** Keep signed-in account caches separate; the legacy base keys remain anonymous-only. */
export function getPersonalizationStorageKey(userId?: string | null): string {
  return userId ? `${PERSONALIZATION_STORAGE_KEY}:user:${encodeURIComponent(userId)}` : PERSONALIZATION_STORAGE_KEY;
}

export function getWorkspaceRestoreStorageKey(userId?: string | null): string {
  return userId ? `${WORKSPACE_RESTORE_STORAGE_KEY}:user:${encodeURIComponent(userId)}` : WORKSPACE_RESTORE_STORAGE_KEY;
}

export type PreferredWorkspaceLayout = 'split' | 'world' | 'focus';
export type InterfaceDensity = 'comfortable' | 'compact';
export type ReducedMotionPreference = 'system' | 'reduced' | 'standard';
export type PresenceVisibility = 'everyone' | 'team' | 'invisible';
export type PresenceAvailability = 'available' | 'busy' | 'focusing' | 'away';

export const AVATAR_COAT_PALETTE: readonly number[] = [
  0x6d798f, // slate
  0x58718c, // steel blue
  0x7b6d8f, // muted violet
  0x5c7366, // sage pine
  0x786c5f, // warm stone
  0x6e5c82, // dusk plum
  0x516885, // cobalt grey
  0x8c705a, // bronzeumber
];

export interface NocturnePersonalizationPrefs {
  favoriteRoomIds: string[];
  preferredStartDistrict: MasterplanDistrictId;
  preferredLayout: PreferredWorkspaceLayout;
  interfaceDensity: InterfaceDensity;
  reducedMotionOverride: ReducedMotionPreference;
  /** Subtle hull stretch and trailing afterimage while driving at speed. */
  vehicleSpeedEffects: boolean;
  adaptiveRecommendations: boolean;
  dismissedRecommendationIds: string[];
  presenceVisibility: PresenceVisibility;
  availability: PresenceAvailability;
  statusMessage: string;
  avatarColorHex: number;
  avatarAppearance: AvatarAppearance;
  vehicleAppearance: VehicleAppearance;
}

export const DEFAULT_PERSONALIZATION_PREFS: NocturnePersonalizationPrefs = {
  favoriteRoomIds: [],
  preferredStartDistrict: 'central-nexus',
  preferredLayout: 'split',
  interfaceDensity: 'comfortable',
  reducedMotionOverride: 'system',
  vehicleSpeedEffects: true,
  adaptiveRecommendations: true,
  dismissedRecommendationIds: [],
  presenceVisibility: 'everyone',
  availability: 'available',
  statusMessage: '',
  avatarColorHex: AVATAR_COAT_PALETTE[2]!,
  avatarAppearance: { ...DEFAULT_AVATAR_APPEARANCE },
  vehicleAppearance: { ...DEFAULT_VEHICLE_APPEARANCE },
};

const VALID_DISTRICTS = new Set<MasterplanDistrictId>([
  'central-nexus',
  'project-district',
  'task-court',
  'archive',
  'observatory',
  'commons',
  'frontier',
  'exchange',
  'the-academy',
]);

function sanitizeShortText(val: unknown, maxLen: number): string {
  if (typeof val !== 'string') return '';
  return val
    .replace(/[\u0000-\u001f\u007f]/g, '')
    .replace(/[<>]/g, '')
    .trim()
    .slice(0, maxLen);
}

export function sanitizePersonalizationPrefs(raw: unknown): NocturnePersonalizationPrefs {
  if (!raw || typeof raw !== 'object') {
    return { ...DEFAULT_PERSONALIZATION_PREFS, favoriteRoomIds: [], dismissedRecommendationIds: [] };
  }
  const p = raw as Partial<NocturnePersonalizationPrefs>;

  const favSeen = new Set<string>();
  const favoriteRoomIds: string[] = [];
  if (Array.isArray(p.favoriteRoomIds)) {
    for (const id of p.favoriteRoomIds) {
      if (typeof id !== 'string' || favSeen.has(id)) continue;
      if (!getEndpointRoomByRoomId(id)) continue;
      favSeen.add(id);
      favoriteRoomIds.push(id);
      if (favoriteRoomIds.length >= 8) break;
    }
  }

  const dismissedSeen = new Set<string>();
  const dismissedRecommendationIds: string[] = [];
  if (Array.isArray(p.dismissedRecommendationIds)) {
    for (const id of p.dismissedRecommendationIds) {
      if (typeof id !== 'string' || dismissedSeen.has(id)) continue;
      const clean = sanitizeShortText(id, 96);
      if (!clean) continue;
      dismissedSeen.add(clean);
      dismissedRecommendationIds.push(clean);
      if (dismissedRecommendationIds.length >= 40) break;
    }
  }

  const preferredStartDistrict =
    typeof p.preferredStartDistrict === 'string' && VALID_DISTRICTS.has(p.preferredStartDistrict as MasterplanDistrictId)
      ? (p.preferredStartDistrict as MasterplanDistrictId)
      : DEFAULT_PERSONALIZATION_PREFS.preferredStartDistrict;

  const preferredLayout: PreferredWorkspaceLayout =
    p.preferredLayout === 'world' || p.preferredLayout === 'focus' || p.preferredLayout === 'split'
      ? p.preferredLayout
      : DEFAULT_PERSONALIZATION_PREFS.preferredLayout;

  const interfaceDensity: InterfaceDensity =
    p.interfaceDensity === 'compact' || p.interfaceDensity === 'comfortable'
      ? p.interfaceDensity
      : DEFAULT_PERSONALIZATION_PREFS.interfaceDensity;

  const reducedMotionOverride: ReducedMotionPreference =
    p.reducedMotionOverride === 'reduced' || p.reducedMotionOverride === 'standard' || p.reducedMotionOverride === 'system'
      ? p.reducedMotionOverride
      : DEFAULT_PERSONALIZATION_PREFS.reducedMotionOverride;

  const vehicleSpeedEffects =
    typeof p.vehicleSpeedEffects === 'boolean'
      ? p.vehicleSpeedEffects
      : DEFAULT_PERSONALIZATION_PREFS.vehicleSpeedEffects;

  const presenceVisibility: PresenceVisibility =
    p.presenceVisibility === 'team' || p.presenceVisibility === 'invisible' || p.presenceVisibility === 'everyone'
      ? p.presenceVisibility
      : DEFAULT_PERSONALIZATION_PREFS.presenceVisibility;

  const availability: PresenceAvailability =
    p.availability === 'busy' || p.availability === 'focusing' || p.availability === 'away' || p.availability === 'available'
      ? p.availability
      : DEFAULT_PERSONALIZATION_PREFS.availability;

  const legacyCoatHex =
    typeof p.avatarColorHex === 'number' && AVATAR_COAT_PALETTE.includes(p.avatarColorHex)
      ? p.avatarColorHex
      : DEFAULT_PERSONALIZATION_PREFS.avatarColorHex;

  const avatarAppearance = sanitizeAvatarAppearance(p.avatarAppearance, legacyCoatHex);
  // Keep legacy avatarColorHex synchronized with the authoritative coat color.
  const avatarColorHex = AVATAR_COAT_PALETTE.includes(avatarAppearance.coatColorHex)
    ? avatarAppearance.coatColorHex
    : legacyCoatHex;
  const vehicleAppearance = sanitizeVehicleAppearance(p.vehicleAppearance);

  return {
    favoriteRoomIds,
    preferredStartDistrict,
    preferredLayout,
    interfaceDensity,
    reducedMotionOverride,
    vehicleSpeedEffects,
    adaptiveRecommendations:
      typeof p.adaptiveRecommendations === 'boolean'
        ? p.adaptiveRecommendations
        : DEFAULT_PERSONALIZATION_PREFS.adaptiveRecommendations,
    dismissedRecommendationIds,
    presenceVisibility,
    availability,
    statusMessage: sanitizeShortText(p.statusMessage, 80),
    avatarColorHex,
    avatarAppearance,
    vehicleAppearance,
  };
}

/**
 * Sanitizes only the supplied preference fields. This lets the API merge partial
 * changes atomically without replacing unrelated values from another browser tab.
 */
export function sanitizePersonalizationPrefsPatch(raw: unknown): Partial<NocturnePersonalizationPrefs> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const source = raw as Record<string, unknown>;
  const clean = sanitizePersonalizationPrefs({ ...DEFAULT_PERSONALIZATION_PREFS, ...source });
  const patch: Record<string, unknown> = {};
  for (const key of Object.keys(DEFAULT_PERSONALIZATION_PREFS) as Array<keyof NocturnePersonalizationPrefs>) {
    if (Object.prototype.hasOwnProperty.call(source, key)) {
      patch[key] = clean[key];
    }
  }
  return patch as Partial<NocturnePersonalizationPrefs>;
}

export function parsePersonalizationPrefs(rawJson: string | null | undefined): NocturnePersonalizationPrefs {
  if (!rawJson) return sanitizePersonalizationPrefs(null);
  try {
    return sanitizePersonalizationPrefs(JSON.parse(rawJson));
  } catch {
    return sanitizePersonalizationPrefs(null);
  }
}

export function toggleFavoriteRoom(
  current: readonly string[],
  roomId: string,
): string[] {
  if (!getEndpointRoomByRoomId(roomId)) return [...current];
  if (current.includes(roomId)) {
    return current.filter((id) => id !== roomId);
  }
  return [roomId, ...current].slice(0, 8);
}

/* -------------------------------------------------------------------------- */
/* Meaningful Workspace State Restoration (excludes transient camera jitter)  */
/* -------------------------------------------------------------------------- */

export interface WorkspaceRestoreSnapshot {
  lastRoute: string;
  lastRoomId: string | null;
  projectTabs: Record<string, string>;
  dashboardStatusFilter: string | null;
  updatedAt: string;
}

export function parseWorkspaceRestoreSnapshot(raw: string | null | undefined): WorkspaceRestoreSnapshot | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<WorkspaceRestoreSnapshot>;
    if (typeof parsed.lastRoute !== 'string' || !parsed.lastRoute.startsWith('/')) return null;
    if (parsed.lastRoute.startsWith('//')) return null;
    const projectTabs: Record<string, string> = {};
    if (parsed.projectTabs && typeof parsed.projectTabs === 'object') {
      for (const [slug, tab] of Object.entries(parsed.projectTabs)) {
        if (typeof slug === 'string' && typeof tab === 'string' && /^[a-z0-9_-]{1,64}$/i.test(tab)) {
          projectTabs[slug.slice(0, 120)] = tab;
        }
      }
    }
    return {
      lastRoute: parsed.lastRoute.slice(0, 240),
      lastRoomId:
        typeof parsed.lastRoomId === 'string' && getEndpointRoomByRoomId(parsed.lastRoomId)
          ? parsed.lastRoomId
          : null,
      projectTabs,
      dashboardStatusFilter:
        typeof parsed.dashboardStatusFilter === 'string' && /^[a-z_]{1,24}$/.test(parsed.dashboardStatusFilter)
          ? parsed.dashboardStatusFilter
          : null,
      updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : new Date().toISOString(),
    };
  } catch {
    return null;
  }
}

/* -------------------------------------------------------------------------- */
/* Explainable, Dismissible Context-Aware Recommendations (100% Real Data)    */
/* -------------------------------------------------------------------------- */

export interface AdaptiveRecommendation {
  id: string;
  title: string;
  reason: string;
  route: string;
  roomId?: string;
  priority: number; // higher first
  category: 'task' | 'project' | 'notification' | 'learning' | 'favorite' | 'recent';
}

export interface AdaptiveRecommendationInput {
  enabled: boolean;
  dismissedIds: readonly string[];
  unreadNotifications: number;
  assignedTasks: ReadonlyArray<{ id: string; title: string; status: string; projectSlug: string; projectName: string }>;
  recentProjects: ReadonlyArray<{ slug: string; name: string; openTaskCount?: number }>;
  recentRoomIds: readonly string[];
  favoriteRoomIds: readonly string[];
  activeAcademyTrack?: { label: string; route: string; completedCount: number } | null;
}

export function computeAdaptiveRecommendations(
  input: AdaptiveRecommendationInput,
): AdaptiveRecommendation[] {
  if (!input.enabled) return [];
  const dismissed = new Set(input.dismissedIds);
  const out: AdaptiveRecommendation[] = [];
  const seenRoutes = new Set<string>();

  const push = (rec: AdaptiveRecommendation) => {
    if (dismissed.has(rec.id)) return;
    if (seenRoutes.has(rec.route)) return;
    seenRoutes.add(rec.route);
    out.push(rec);
  };

  if (input.unreadNotifications > 0) {
    push({
      id: `notif:unread:${input.unreadNotifications}`,
      title: `${input.unreadNotifications} unread update${input.unreadNotifications === 1 ? '' : 's'}`,
      reason: 'Pending notifications require your review',
      route: '/notifications',
      roomId: 'cn-notifications-desk',
      priority: 95,
      category: 'notification',
    });
  }

  const openTask = input.assignedTasks.find((t) => t.status === 'in_progress') ?? input.assignedTasks.find((t) => t.status !== 'completed');
  if (openTask) {
    const taskRoute = `/projects/${encodeURIComponent(openTask.projectSlug)}?tab=tasks`;
    push({
      id: `task:${openTask.id}`,
      title: openTask.title,
      reason:
        openTask.status === 'in_progress'
          ? `Assigned to you in ${openTask.projectName} · in progress`
          : `Assigned to you in ${openTask.projectName}`,
      route: taskRoute,
      roomId: openTask.status === 'in_progress' ? 'tc-progress-territory' : 'tc-backlog-territory',
      priority: 90,
      category: 'task',
    });
  }

  const topProj = input.recentProjects[0];
  if (topProj) {
    push({
      id: `proj:${topProj.slug}`,
      title: topProj.name,
      reason: `${topProj.openTaskCount || 0} open task${(topProj.openTaskCount || 0) === 1 ? '' : 's'} in your recent project`,
      route: `/projects/${encodeURIComponent(topProj.slug)}`,
      roomId: 'pd-project-command',
      priority: 80,
      category: 'project',
    });
  }

  if (input.activeAcademyTrack) {
    push({
      id: `academy:${input.activeAcademyTrack.route}`,
      title: input.activeAcademyTrack.label,
      reason: `${input.activeAcademyTrack.completedCount} lesson${input.activeAcademyTrack.completedCount === 1 ? '' : 's'} completed — continue learning`,
      route: input.activeAcademyTrack.route,
      roomId: 'ac-entrance',
      priority: 70,
      category: 'learning',
    });
  }

  for (const favId of input.favoriteRoomIds.slice(0, 2)) {
    const rm = getEndpointRoomByRoomId(favId);
    if (!rm) continue;
    const targetRoute = resolveDynamicRouteWithContext(rm);
    if (!targetRoute) continue;
    push({
      id: `fav:${favId}`,
      title: rm.roomName,
      reason: `Pinned favorite in ${rm.buildingName}`,
      route: targetRoute,
      roomId: rm.roomId,
      priority: 60,
      category: 'favorite',
    });
  }

  for (const recId of input.recentRoomIds.slice(0, 2)) {
    const rm = getEndpointRoomByRoomId(recId);
    if (!rm) continue;
    const targetRoute = resolveDynamicRouteWithContext(rm);
    if (!targetRoute) continue;
    push({
      id: `recent:${recId}`,
      title: rm.roomName,
      reason: 'Recently visited workspace',
      route: targetRoute,
      roomId: rm.roomId,
      priority: 45,
      category: 'recent',
    });
  }

  return out.sort((a, b) => b.priority - a.priority).slice(0, 5);
}

/* -------------------------------------------------------------------------- */
/* Intelligent Notification Prioritization & Deduplication                    */
/* -------------------------------------------------------------------------- */

export type NotificationPriorityBucket = 'action' | 'collaboration' | 'updates';

export interface PrioritizedNotificationGroup {
  bucket: NotificationPriorityBucket;
  label: string;
  items: NotificationItem[];
}

export function classifyNotificationPriority(type: string): NotificationPriorityBucket {
  const t = type.toLowerCase();
  if (
    t.includes('invit') ||
    t.includes('assign') ||
    t.includes('deadline') ||
    t.includes('request') ||
    t.includes('security') ||
    t.includes('review')
  ) {
    return 'action';
  }
  if (
    t.includes('comment') ||
    t.includes('reply') ||
    t.includes('mention') ||
    t.includes('message') ||
    t.includes('discussion') ||
    t.includes('room')
  ) {
    return 'collaboration';
  }
  return 'updates';
}

export function prioritizeAndDedupeNotifications(
  items: readonly NotificationItem[],
  dismissedIds: ReadonlySet<string> = new Set(),
): PrioritizedNotificationGroup[] {
  const seenKeys = new Set<string>();
  const buckets: Record<NotificationPriorityBucket, NotificationItem[]> = {
    action: [],
    collaboration: [],
    updates: [],
  };

  for (const item of items) {
    if (dismissedIds.has(item.id)) continue;
    const dedupeKey = `${item.type}|${item.linkPath ?? ''}|${item.content.trim().toLowerCase()}`;
    if (seenKeys.has(dedupeKey)) continue;
    seenKeys.add(dedupeKey);
    buckets[classifyNotificationPriority(item.type)].push(item);
  }

  const order: Array<{ bucket: NotificationPriorityBucket; label: string }> = [
    { bucket: 'action', label: 'Needs action' },
    { bucket: 'collaboration', label: 'Collaboration' },
    { bucket: 'updates', label: 'Updates' },
  ];

  return order
    .map(({ bucket, label }) => ({ bucket, label, items: buckets[bucket] }))
    .filter((g) => g.items.length > 0);
}

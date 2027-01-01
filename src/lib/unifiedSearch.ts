/**
 * Unified Global Search — Single Source of Truth.
 *
 * Pure TypeScript module (zero React / DOM / Three.js imports) indexing every
 * spatial destination, architectural room, Academy chamber, architecture topic,
 * and platform action so the global top-bar search field and command palette
 * share one consistent ranking and result model.
 */

import { ACADEMY_ARCHITECTURE_TOPICS, ACADEMY_CHAMBERS } from './academy';
import type { MasterplanDistrictId } from './nocturneMasterplan';
import {
  isDynamicRouteTemplate,
  resolveEndpointRoomForUrl,
  searchEndpointRooms,
} from './nocturneEndpointRegistry';
import { NOCTURNE_PLACES, parseRouteParts } from './nocturneNavigation';

export type UnifiedSearchGroup =
  | 'Location'
  | 'Room'
  | 'Academy'
  | 'Architecture'
  | 'Project'
  | 'Person'
  | 'Discussion'
  | 'Extension'
  | 'Action';

export interface UnifiedSearchResult {
  id: string;
  label: string;
  subtitle: string;
  group: UnifiedSearchGroup;
  route?: string;
  districtId?: MasterplanDistrictId;
  buildingId?: string;
  roomId?: string;
  keywords?: string;
}

export function isPhysicalSearchResult(item: UnifiedSearchResult): boolean {
  return (
    item.group === 'Location' ||
    item.group === 'Room' ||
    item.group === 'Academy' ||
    item.group === 'Architecture'
  );
}

function withRoomMeta(
  item: Omit<UnifiedSearchResult, 'districtId' | 'buildingId' | 'roomId'> & {
    route: string;
    districtId?: MasterplanDistrictId;
  },
): UnifiedSearchResult {
  const parts = parseRouteParts(item.route);
  const rm = resolveEndpointRoomForUrl(parts.pathname, parts.search);
  return {
    ...item,
    districtId: item.districtId ?? rm.districtId,
    buildingId: rm.buildingId,
    roomId: rm.roomId,
  };
}

const ARCHIVE_CHARTER_ITEMS: UnifiedSearchResult[] = [
  withRoomMeta({ id: 'doc-about', label: 'About Draftwork', subtitle: 'Archive Vault · Platform mission and architecture', group: 'Room', route: '/about', districtId: 'archive' }),
  withRoomMeta({ id: 'doc-guidelines', label: 'Community Guidelines', subtitle: 'Archive Vault · Collaboration standards', group: 'Room', route: '/guidelines', districtId: 'archive' }),
  withRoomMeta({ id: 'doc-privacy', label: 'Privacy Policy', subtitle: 'Archive Vault · Credentials, sessions, and storage', group: 'Room', route: '/privacy', districtId: 'archive' }),
  withRoomMeta({ id: 'doc-terms', label: 'Terms of Use', subtitle: 'Archive Vault · Licenses and acceptable use', group: 'Room', route: '/terms', districtId: 'archive' }),
  withRoomMeta({ id: 'doc-contact', label: 'Contact', subtitle: 'Archive Vault · Governance and security disclosures', group: 'Room', route: '/contact', districtId: 'archive' }),
];

const QUICK_ACTIONS: UnifiedSearchResult[] = [
  { id: 'act-new-project', label: 'Start a Project', subtitle: 'Project Foundry · Launch a new build or link a repository', group: 'Action', route: '/projects/create', districtId: 'project-district', keywords: 'create new build repo' },
  { id: 'act-settings', label: 'Account & Settings', subtitle: 'Security, privacy, API keys, and connected services', group: 'Action', route: '/settings', districtId: 'central-nexus', keywords: 'preferences theme display' },
  { id: 'act-notifications', label: 'Notifications', subtitle: 'Central Nexus · Grouped updates and alerts', group: 'Action', route: '/notifications', districtId: 'central-nexus', keywords: 'inbox updates alerts' },
  { id: 'act-full-search', label: 'Full Search Archive', subtitle: 'Deep search across projects, people, and discussions', group: 'Action', route: '/search', districtId: 'archive', keywords: 'find filter lookup' },
  { id: 'act-dp-wallet', label: 'Draftwork Points Ledger (DP)', subtitle: 'Exchange · Non-cash, non-transferable DP balance', group: 'Action', route: '/wallet?section=dp', districtId: 'exchange', keywords: 'points credits balance dp' },
  { id: 'act-commerce', label: 'Commerce & Services', subtitle: 'Exchange · Real-currency scoped orders and services', group: 'Action', route: '/services', districtId: 'exchange', keywords: 'orders marketplace services pay' },
  { id: 'act-nysor', label: 'Nysor Ranked Lobby', subtitle: 'Frontier · Ranks, quests, and specialization halls', group: 'Action', route: '/nysor', districtId: 'frontier', keywords: 'xp rank quests gaming' },
  { id: 'act-ecosystem', label: 'Ecosystem & Modules', subtitle: 'Configure experience profile and optional modules', group: 'Action', route: '/ecosystem', districtId: 'central-nexus', keywords: 'modules profile plugins' },
];

// Build the static part of the command index once. Search runs on every keystroke,
// so route parsing and endpoint lookup belong at module initialization, not per query.
const LOCATION_ITEMS: UnifiedSearchResult[] = NOCTURNE_PLACES.map((place) =>
  withRoomMeta({
    id: `loc-${place.id}`,
    label: place.label,
    subtitle: `${place.worldName} · ${place.purpose}`,
    group: 'Location',
    route: place.route,
    districtId: place.id,
    keywords: `${place.worldName} ${place.code}`,
  }),
);

const ACADEMY_CHAMBER_ITEMS: UnifiedSearchResult[] = ACADEMY_CHAMBERS.map((ch) =>
  withRoomMeta({
    id: `acad-${ch.id}`,
    label: ch.label,
    subtitle: `The Academy · Wing ${ch.index} · ${ch.architecturalIdentity}`,
    group: 'Academy',
    route: ch.id === 'entrance' ? '/academy' : `/academy/${ch.id}`,
    districtId: 'the-academy',
    keywords: `${ch.shortLabel} lesson learn study`,
  }),
);

const ARCHITECTURE_ITEMS: UnifiedSearchResult[] = ACADEMY_ARCHITECTURE_TOPICS.map((topic) =>
  withRoomMeta({
    id: `arch-${topic.id}`,
    label: topic.title,
    subtitle: `Architecture Hall · ${topic.category.replace('_', ' ')}`,
    group: 'Architecture',
    route: `/academy/architecture?topic=${encodeURIComponent(topic.id)}`,
    districtId: 'the-academy',
    keywords: `${topic.summary} ${topic.whyItExists}`,
  }),
);

const STATIC_SEARCH_CANDIDATES: readonly UnifiedSearchResult[] = [
  ...LOCATION_ITEMS,
  ...ACADEMY_CHAMBER_ITEMS,
  ...ARCHITECTURE_ITEMS,
  ...ARCHIVE_CHARTER_ITEMS,
  ...QUICK_ACTIONS,
];

/**
 * Computes deterministic, deduplicated search hits across the entire world.
 * When `rawQuery` is empty, returns the primary spatial locations and key actions.
 */
export function queryUnifiedWorld(rawQuery: string, limit = 16): UnifiedSearchResult[] {
  const q = rawQuery.trim().toLowerCase();
  const safeLimit = Math.max(1, Math.min(40, limit));

  if (!q) {
    return [...LOCATION_ITEMS, ...QUICK_ACTIONS.slice(0, 4)].slice(0, safeLimit);
  }

  const roomItems: UnifiedSearchResult[] = searchEndpointRooms(q)
    .filter((rm) => !isDynamicRouteTemplate(rm.route))
    .slice(0, 12)
    .map((rm) => ({
      id: `room-${rm.roomId}`,
      label: rm.roomName,
      subtitle: `${rm.buildingName} · ${rm.floorLabel}`,
      group: 'Room',
      route: rm.route,
      districtId: rm.districtId,
      buildingId: rm.buildingId,
      roomId: rm.roomId,
    }));

  const scoreItem = (item: UnifiedSearchResult): number => {
    const label = item.label.toLowerCase();
    const hay = `${item.label} ${item.subtitle} ${item.keywords ?? ''}`.toLowerCase();
    if (!hay.includes(q)) return 0;
    let score = 10;
    if (label === q) score += 100;
    else if (label.startsWith(q)) score += 60;
    else if (label.includes(q)) score += 35;
    if (item.group === 'Location') score += 20;
    if (item.group === 'Academy') score += 14;
    if (item.group === 'Action') score += 8;
    return score;
  };

  const candidates = STATIC_SEARCH_CANDIDATES;

  const scored: Array<{ item: UnifiedSearchResult; score: number }> = [];
  for (const item of candidates) {
    const score = scoreItem(item);
    if (score > 0) scored.push({ item, score });
  }
  scored.sort((a, b) => b.score - a.score || a.item.label.localeCompare(b.item.label));

  const merged: UnifiedSearchResult[] = [];
  const seenKeys = new Set<string>();
  const pushUnique = (item: UnifiedSearchResult) => {
    const key = `${item.label.toLowerCase()}|${item.route ?? item.id}`;
    if (seenKeys.has(key)) return;
    seenKeys.add(key);
    merged.push(item);
  };

  for (const entry of scored) pushUnique(entry.item);
  for (const room of roomItems) pushUnique(room);

  return merged.slice(0, safeLimit);
}

/**
 * Commons Community Theatre — Pure TypeScript Specification & Helpers.
 *
 * Reuses the existing Commons L1 `cm-events-pavilion` (`Events & Meetup Pavilion`)
 * room and Draftwork's real backend APIs:
 * - `/api/network/events` & `/api/network/events/:id/register` (`network_events`, `network_event_registrations`)
 * - `/api/community` (community announcements, show-and-tell, and linked project dispatches)
 * - `/api/projects` (resolving event `projectId` to concrete `/projects/:slug` workspace links)
 * - Live realtime presence on `public:commons`
 *
 * Missing backend capabilities (explicitly NOT faked):
 * - No public per-event attendee roster endpoint (only aggregate `attendeeCount` + viewer's `myRegistration`).
 * - No persistent slide-deck / live video stage state entity on `network_events`.
 *
 * Zero React / Three.js / DOM imports.
 */

import { getEndpointRoomByRoomId } from './nocturneEndpointRegistry.ts';
import type { MasterplanDistrictId } from './nocturneMasterplan.ts';
import type { RemoteParticipant } from './nocturneRealtime.ts';
import type { CommunityPost, ProjectSummary } from '../types/domain.ts';

export const COMMUNITY_THEATRE_ROOM_ID = 'cm-events-pavilion';
export const COMMUNITY_THEATRE_DISTRICT_ID: MasterplanDistrictId = 'commons';
export const COMMUNITY_THEATRE_ROOM_SCOPE = 'public:commons';
export const COMMUNITY_THEATRE_DISPLAY_NAME = 'Community Theatre';
export const COMMUNITY_THEATRE_ROUTE = '/network?tab=events';

export type CommunityTheatreTab = 'stage' | 'schedule' | 'attendees' | 'announcements';

/**
 * Exact building-local bounds of `cm-events-pavilion` (from `buildBuildingRoomCompositions`).
 * Floor level L1 (`floorIndex: 0`), `y = 0`.
 */
export const COMMUNITY_THEATRE_BOUNDS = Object.freeze({
  floorIndex: 0,
  minX: -50.6,
  maxX: -17.67,
  minZ: 15.4,
  maxZ: 38.2,
  centerX: -34.13,
  centerZ: 26.8,
});

/** Auditorium entrance archway on the North wall of `cm-events-pavilion`. */
export const COMMUNITY_THEATRE_ENTRANCE_LOCAL = Object.freeze({
  x: -34.13,
  y: 0,
  z: 15.95,
  widthM: 5.2,
  heightM: 3.85,
});

/** Safe spawn pose just inside the auditorium entrance looking south toward the stage. */
export const COMMUNITY_THEATRE_SPAWN_LOCAL = Object.freeze({
  x: -34.13,
  y: 0,
  z: 19.2,
  yaw: 0, // +Z faces the presentation stage & south wall screen
});

/** Raised presentation stage positioned behind the 3 existing tiered lecture rows (rows stop at z=30.8). */
export const COMMUNITY_THEATRE_STAGE = Object.freeze({
  x: -34.13,
  z: 34.9,
  w: 16.4,
  d: 5.2,
  h: 0.56,
  backdropZ: 37.35,
  prosceniumHalfSpan: 6.4,
  lightbarY: 5.2,
});

export function getCommunityTheatreSpawnWorld(
  worldCenterX: number,
  worldCenterZ: number,
): { x: number; y: number; z: number; yaw: number } {
  return {
    x: worldCenterX + COMMUNITY_THEATRE_SPAWN_LOCAL.x,
    y: COMMUNITY_THEATRE_SPAWN_LOCAL.y,
    z: worldCenterZ + COMMUNITY_THEATRE_SPAWN_LOCAL.z,
    yaw: COMMUNITY_THEATRE_SPAWN_LOCAL.yaw,
  };
}

/** Exact shapes returned by `/api/network/events`. */
export type TheatreEventRegistrationStatus = 'going' | 'interested' | 'attended' | 'cancelled';

export interface TheatreEventHost {
  id: string;
  username: string;
  displayName: string;
  bio?: string;
  skills?: string[];
  presence?: string;
  isDemo?: boolean;
}

export interface TheatreEventRecord {
  id: string;
  slug: string;
  title: string;
  description: string;
  eventType: string;
  hostUserId: string;
  spaceId: string | null;
  channelId: string | null;
  projectId: string | null;
  tags: string[];
  startsAt: string;
  endsAt: string | null;
  timezone: string;
  meetingUrl: string | null;
  maxAttendees: number | null;
  status: 'scheduled' | 'live' | 'completed' | 'cancelled';
  createdAt: string;
  host?: TheatreEventHost | null;
  attendeeCount: number;
  myRegistration: { status: TheatreEventRegistrationStatus; reminderEnabled: boolean } | null;
  matchesInterests?: string[];
}

export interface TheatreAttendeeSummary {
  /** Aggregate RSVP count from `network_event_registrations` (real persistent count). */
  rsvpCount: number;
  maxAttendees: number | null;
  capacityRemaining: number | null;
  viewerStatus: TheatreEventRegistrationStatus | null;
  /** Participants currently live in `cm-events-pavilion` (or `public:commons`). */
  liveInTheatre: RemoteParticipant[];
  liveInCommons: RemoteParticipant[];
  /** Honest backend gap note so UI never implies a fake attendee roster. */
  rosterSupported: false;
}

export const THEATRE_EVENT_TYPE_LABELS: Readonly<Record<string, string>> = Object.freeze({
  ai_session: 'AI Session',
  open_source_meetup: 'Open Source Meetup',
  robotics_session: 'Robotics Session',
  hackathon: 'Hackathon',
  workshop: 'Workshop',
  study_group: 'Study Group',
  project_build: 'Project Build',
  research_discussion: 'Research Discussion',
  portfolio_review: 'Portfolio Review',
  community_intro: 'Community Intro',
});

export function formatEventTypeLabel(eventType: string): string {
  return THEATRE_EVENT_TYPE_LABELS[eventType] ?? eventType.replace(/_/g, ' ');
}

export function isSafeMeetingUrl(raw: string | null | undefined): raw is string {
  if (typeof raw !== 'string') return false;
  const trimmed = raw.trim();
  if (!trimmed) return false;
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

const STATUS_RANK: Readonly<Record<string, number>> = {
  live: 0,
  scheduled: 1,
  completed: 2,
  cancelled: 3,
};

/** Sort live events first, then upcoming scheduled ascending, then completed. */
export function sortTheatreEvents(events: readonly TheatreEventRecord[]): TheatreEventRecord[] {
  return [...events]
    .filter((e) => e.status !== 'cancelled')
    .sort((a, b) => {
      const rA = STATUS_RANK[a.status] ?? 9;
      const rB = STATUS_RANK[b.status] ?? 9;
      if (rA !== rB) return rA - rB;
      return a.startsAt.localeCompare(b.startsAt);
    });
}

export function filterTheatreEvents(
  events: readonly TheatreEventRecord[],
  opts: { query?: string; status?: 'all' | 'live' | 'scheduled' | 'completed' },
): TheatreEventRecord[] {
  const q = (opts.query ?? '').trim().toLowerCase();
  const status = opts.status ?? 'all';
  return sortTheatreEvents(events).filter((ev) => {
    if (status !== 'all' && ev.status !== status) return false;
    if (!q) return true;
    return (
      ev.title.toLowerCase().includes(q) ||
      ev.description.toLowerCase().includes(q) ||
      ev.eventType.toLowerCase().includes(q) ||
      (ev.host?.displayName.toLowerCase().includes(q) ?? false) ||
      (ev.host?.username.toLowerCase().includes(q) ?? false) ||
      ev.tags.some((t) => t.toLowerCase().includes(q))
    );
  });
}

export function formatEventSchedule(
  startsAt: string,
  endsAt: string | null,
  timezone?: string,
): string {
  const start = new Date(startsAt);
  if (Number.isNaN(start.getTime())) return 'Schedule TBD';
  const tz = timezone && timezone.trim() ? timezone.trim() : 'UTC';
  try {
    const datePart = new Intl.DateTimeFormat('en-US', {
      month: 'short',
      day: 'numeric',
      hour: 'numeric',
      minute: '2-digit',
      timeZone: tz,
    }).format(start);
    if (!endsAt) return `${datePart} ${tz}`;
    const end = new Date(endsAt);
    if (Number.isNaN(end.getTime())) return `${datePart} ${tz}`;
    const endPart = new Intl.DateTimeFormat('en-US', {
      hour: 'numeric',
      minute: '2-digit',
      timeZone: tz,
    }).format(end);
    return `${datePart} – ${endPart} ${tz}`;
  } catch {
    return `${start.toISOString().slice(0, 16).replace('T', ' ')} UTC`;
  }
}

export function resolveEventProjectRoute(
  ev: Pick<TheatreEventRecord, 'projectId'>,
  projects: readonly ProjectSummary[],
): { slug: string; name: string; route: string } | null {
  if (!ev.projectId) return null;
  const proj = projects.find((p) => p.id === ev.projectId || p.slug === ev.projectId);
  if (!proj || !/^[a-z0-9][a-z0-9-]{0,120}$/i.test(proj.slug)) return null;
  return {
    slug: proj.slug,
    name: proj.name,
    route: `/projects/${encodeURIComponent(proj.slug)}`,
  };
}

/** Prioritizes announcements & show-and-tell posts from real `/api/community` responses. */
export function selectTheatreAnnouncements(
  posts: readonly CommunityPost[],
  limit = 12,
): CommunityPost[] {
  const priority = (cat: string) => {
    if (cat === 'announcements') return 0;
    if (cat === 'show_and_tell') return 1;
    if (cat === 'research') return 2;
    return 3;
  };
  return [...posts]
    .sort((a, b) => {
      const pDiff = priority(a.category) - priority(b.category);
      if (pDiff !== 0) return pDiff;
      return b.createdAt.localeCompare(a.createdAt);
    })
    .slice(0, limit);
}

/** Honestly combines persistent aggregate RSVP count with live WebSocket room presence. */
export function buildTheatreAttendeeSummary(
  ev: TheatreEventRecord | null,
  participants: readonly RemoteParticipant[],
): TheatreAttendeeSummary {
  const liveInCommons = participants.filter((p) => p.districtId === COMMUNITY_THEATRE_DISTRICT_ID);
  const liveInTheatre = liveInCommons.filter((p) => p.roomId === COMMUNITY_THEATRE_ROOM_ID);
  const rsvpCount = ev ? Math.max(0, ev.attendeeCount) : 0;
  const maxAttendees = ev?.maxAttendees ?? null;
  return {
    rsvpCount,
    maxAttendees,
    capacityRemaining: maxAttendees != null ? Math.max(0, maxAttendees - rsvpCount) : null,
    viewerStatus: ev?.myRegistration?.status ?? null,
    liveInTheatre,
    liveInCommons,
    rosterSupported: false,
  };
}

export function validateCommunityTheatreConfig(): { valid: boolean; errors: string[] } {
  const errors: string[] = [];
  const room = getEndpointRoomByRoomId(COMMUNITY_THEATRE_ROOM_ID);
  if (!room) {
    errors.push(`Room ${COMMUNITY_THEATRE_ROOM_ID} missing from NOCTURNE_ENDPOINT_ROOMS`);
  } else if (room.districtId !== COMMUNITY_THEATRE_DISTRICT_ID) {
    errors.push(`Expected district ${COMMUNITY_THEATRE_DISTRICT_ID}, found ${room.districtId}`);
  } else {
    if (room.route !== COMMUNITY_THEATRE_ROUTE) {
      errors.push(`Expected theatre podium route ${COMMUNITY_THEATRE_ROUTE}, found ${room.route}`);
    }
    if (!room.workstationLabel.trim() || !room.workstationActionLabel.trim()) {
      errors.push('Theatre podium must expose a visible workstation action');
    }
  }
  const b = COMMUNITY_THEATRE_BOUNDS;
  const st = COMMUNITY_THEATRE_STAGE;
  if (st.x - st.w * 0.5 < b.minX || st.x + st.w * 0.5 > b.maxX) {
    errors.push('Presentation stage exceeds room X bounds');
  }
  if (st.z - st.d * 0.5 < b.minZ || st.z + st.d * 0.5 > b.maxZ) {
    errors.push('Presentation stage exceeds room Z bounds');
  }
  // Keep clear behind lecture-row-0 at z=30.8 (depth 0.88 -> maxZ=31.24)
  if (st.z - st.d * 0.5 <= 31.24) {
    errors.push('Presentation stage overlaps existing front lecture seating row');
  }
  const sp = COMMUNITY_THEATRE_SPAWN_LOCAL;
  if (sp.x <= b.minX || sp.x >= b.maxX || sp.z <= b.minZ || sp.z >= b.maxZ) {
    errors.push('Auditorium spawn pose lies outside cm-events-pavilion bounds');
  }
  return { valid: errors.length === 0, errors };
}

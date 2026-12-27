/**
 * NOCTURNE Phase 6 — Real-Time Multiplayer Wire Protocol & Safety Helpers.
 *
 * Shared pure TypeScript types and validators used by both Express `ws` server
 * (`server/realtimeHub.ts`) and browser client (`src/app/RealtimeContext.tsx`).
 */

import type { MasterplanDistrictId } from './nocturneMasterplan';
import type { PresenceAvailability, PresenceVisibility } from './nocturnePersonalization';

export const NOCTURNE_WS_PATH = '/ws/nocturne';
export const MAX_CHAT_MESSAGE_LEN = 480;
export const MAX_STATUS_MESSAGE_LEN = 80;

export interface RemoteParticipant {
  userId: string;
  username: string;
  displayName: string;
  avatarColorHex: number;
  availability: PresenceAvailability;
  visibility: PresenceVisibility;
  statusMessage: string;
  districtId: MasterplanDistrictId;
  roomId: string;
  roomScope: string; // e.g. "public:central-nexus" or "project:kestrel-spatial-engine"
  x: number;
  y: number;
  z: number;
  yaw: number;
  updatedAt: number;
}

export interface RoomChatMessage {
  id: string;
  roomScope: string;
  userId: string;
  username: string;
  displayName: string;
  text: string;
  createdAt: string;
}

export interface WorkspaceRealtimeEvent {
  projectSlug: string;
  kind: 'task_created' | 'task_updated' | 'task_comment' | 'milestone_updated' | 'discussion_created' | 'discussion_comment';
  summary: string;
  actorName: string;
  at: string;
}

export interface RoomInviteEvent {
  id: string;
  fromUserId: string;
  fromDisplayName: string;
  roomScope: string;
  roomLabel: string;
  route: string;
  at: string;
}

export type ClientRealtimeMessage =
  | {
      type: 'room:join';
      roomScope: string;
      districtId: MasterplanDistrictId;
      roomId: string;
    }
  | {
      type: 'presence:move';
      x: number;
      y: number;
      z: number;
      yaw: number;
      districtId: MasterplanDistrictId;
      roomId: string;
    }
  | {
      type: 'presence:status';
      availability: PresenceAvailability;
      visibility: PresenceVisibility;
      statusMessage: string;
      avatarColorHex: number;
    }
  | {
      type: 'room:chat';
      roomScope: string;
      text: string;
    }
  | {
      type: 'room:invite';
      targetUserId: string;
      roomScope: string;
      roomLabel: string;
      route: string;
    };

export type ServerRealtimeMessage =
  | {
      type: 'presence:snapshot';
      selfUserId: string;
      participants: RemoteParticipant[];
    }
  | {
      type: 'presence:update';
      participant: RemoteParticipant;
    }
  | {
      type: 'presence:leave';
      userId: string;
    }
  | {
      type: 'room:history';
      roomScope: string;
      messages: RoomChatMessage[];
    }
  | {
      type: 'room:chat';
      message: RoomChatMessage;
    }
  | {
      type: 'room:error';
      roomScope: string;
      message: string;
    }
  | {
      type: 'room:invite';
      invite: RoomInviteEvent;
    }
  | {
      type: 'workspace:event';
      event: WorkspaceRealtimeEvent;
    };

export function sanitizeRealtimeText(raw: unknown, maxLen: number): string {
  if (typeof raw !== 'string') return '';
  return raw
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/[<>]/g, '')
    .trim()
    .slice(0, maxLen);
}

export function isValidRoomScope(scope: unknown): scope is string {
  if (typeof scope !== 'string') return false;
  return /^(public|project):[a-z0-9][a-z0-9._-]{0,95}$/i.test(scope);
}

export function isPublicRoomScope(scope: string): boolean {
  return scope.startsWith('public:');
}

export function extractProjectSlugFromScope(scope: string): string | null {
  if (!scope.startsWith('project:')) return null;
  const slug = scope.slice('project:'.length).trim();
  return slug || null;
}

export function clampCoord(val: unknown, maxAbs = 3200): number {
  if (typeof val !== 'number' || !Number.isFinite(val)) return 0;
  return Math.max(-maxAbs, Math.min(maxAbs, Number(val.toFixed(3))));
}

export function interpolateAngle(current: number, target: number, factor: number): number {
  let diff = target - current;
  while (diff > Math.PI) diff -= Math.PI * 2;
  while (diff < -Math.PI) diff += Math.PI * 2;
  return current + diff * Math.max(0, Math.min(1, factor));
}

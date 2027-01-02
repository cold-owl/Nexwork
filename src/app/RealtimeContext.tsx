import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { createLatestValueThrottle, type LatestValueThrottle } from '../lib/latestValueThrottle';
import { useAuth } from './AuthContext';
import { usePersonalization } from './PersonalizationContext';
import { ApiError, apiRequest } from '../services/api';
import type { MasterplanDistrictId } from '../lib/nocturneMasterplan';
import {
  NOCTURNE_LOCAL_MOVE_EVENT,
  NOCTURNE_PRESENCE_CORRECTION_EVENT,
  NOCTURNE_REMOTE_PARTICIPANTS_EVENT,
  NOCTURNE_REMOTE_POSITION_EVENT,
  NOCTURNE_WORLD_LEAVE_EVENT,
  type LocalMoveEventDetail,
} from '../lib/nocturneEvents';
import {
  CLIENT_HEARTBEAT_INTERVAL_MS,
  MOVE_RATE_LIMIT_MS,
  REALTIME_STATUS_ENDPOINT,
  REALTIME_TICKET_ENDPOINT,
  hasSignificantMoveDelta,
  type ClientRealtimeMessage,
  type MoveSampleLike,
  type PhysicalLocationKind,
  type RealtimeStatusResponse,
  type RealtimeTicketResponse,
  type RemoteParticipant,
  type RoomChatMessage,
  type RoomInviteEvent,
  type ServerRealtimeMessage,
  type WorkspaceRealtimeEvent,
} from '../lib/nocturneRealtime';
import {
  DEFAULT_WORLD_ROOM_SCOPE,
  computeMembershipAfterJoinError,
  createDefaultRoomMembership,
  hasRoomMembershipChanged,
  resolveWorldRoomMembershipTarget,
  type PhysicalWorldRoomLocation,
  type RoomMembershipTarget,
} from '../lib/worldRoomMembership';

export type RealtimeConnectionStatus =
  | 'disconnected'
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'unavailable';

interface RoomJoinMetadata {
  locationKind?: PhysicalLocationKind;
  buildingId?: string;
  stationId?: string;
}

interface RealtimeContextValue {
  status: RealtimeConnectionStatus;
  unavailableReason: string | null;
  selfUserId: string | null;
  participants: RemoteParticipant[];
  onlineCount: number;
  currentRoomScope: string;
  roomMessages: RoomChatMessage[];
  roomError: string | null;
  pendingInvite: RoomInviteEvent | null;
  lastWorkspaceEvent: WorkspaceRealtimeEvent | null;
  joinRoom: (
    roomScope: string,
    districtId: MasterplanDistrictId,
    roomId: string,
    meta?: RoomJoinMetadata,
  ) => void;
  setActiveProjectScope: (projectSlug: string | null) => void;
  leaveWorldSession: () => void;
  sendChat: (text: string) => boolean;
  sendInvite: (targetUserId: string, roomScope: string, roomLabel: string, route: string) => void;
  dismissInvite: () => void;
  clearRoomError: () => void;
}

const RealtimeContext = createContext<RealtimeContextValue | null>(null);

type RealtimeShellContextValue = Pick<
  RealtimeContextValue,
  'pendingInvite' | 'setActiveProjectScope' | 'dismissInvite'
>;

// Keep the persistent world shell subscribed only to the realtime values it uses.
// Chat, presence, and participant updates should not rerender the entire world UI.
const RealtimeShellContext = createContext<RealtimeShellContextValue | null>(null);
type RealtimeTopBarContextValue = Pick<RealtimeContextValue, 'status' | 'onlineCount'>;
const RealtimeTopBarContext = createContext<RealtimeTopBarContextValue | null>(null);
type RealtimeHudContextValue = Pick<RealtimeContextValue, 'status' | 'onlineCount' | 'currentRoomScope'>;
const RealtimeHudContext = createContext<RealtimeHudContextValue | null>(null);

function toRoomJoinMessage(target: RoomMembershipTarget): ClientRealtimeMessage {
  return {
    type: 'room:join',
    roomScope: target.roomScope,
    districtId: target.districtId,
    roomId: target.roomId,
    ...(target.locationKind ? { locationKind: target.locationKind } : {}),
    ...(target.buildingId ? { buildingId: target.buildingId } : {}),
    ...(target.stationId ? { stationId: target.stationId } : {}),
  };
}

export function RealtimeProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const { prefs } = usePersonalization();
  const [status, setStatus] = useState<RealtimeConnectionStatus>('disconnected');
  const [unavailableReason, setUnavailableReason] = useState<string | null>(null);
  const [selfUserId, setSelfUserId] = useState<string | null>(null);
  const [participantsMap, setParticipantsMap] = useState<Map<string, RemoteParticipant>>(
    () => new Map(),
  );
  const [currentRoomScope, setCurrentRoomScope] = useState<string>(DEFAULT_WORLD_ROOM_SCOPE);
  const [roomMessages, setRoomMessages] = useState<RoomChatMessage[]>([]);
  const [roomError, setRoomError] = useState<string | null>(null);
  const [pendingInvite, setPendingInvite] = useState<RoomInviteEvent | null>(null);
  const [lastWorkspaceEvent, setLastWorkspaceEvent] = useState<WorkspaceRealtimeEvent | null>(null);

  const socketRef = useRef<WebSocket | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);
  const heartbeatTimerRef = useRef<number | null>(null);
  const movementQueueRef = useRef<LatestValueThrottle<LocalMoveEventDetail> | null>(null);
  const lastSentMoveRef = useRef<(MoveSampleLike & { sentAtMs: number }) | null>(null);
  const backoffMsRef = useRef(1000);
  const physicalLocationRef = useRef<PhysicalWorldRoomLocation | null>(null);
  /** Hidden tabs are not live in-world participants; keep last position for resume. */
  const worldPausedRef = useRef(false);
  const activeProjectSlugRef = useRef<string | null>(null);
  const activeRoomRef = useRef<RoomMembershipTarget>(createDefaultRoomMembership());
  const confirmedRoomRef = useRef<RoomMembershipTarget>(createDefaultRoomMembership());
  const pendingProjectEvictionRef = useRef(false);
  const prefsRef = useRef(prefs);
  prefsRef.current = prefs;
  const selfUserIdRef = useRef<string | null>(null);
  selfUserIdRef.current = selfUserId;

  const sendRaw = useCallback((msg: ClientRealtimeMessage): boolean => {
    const ws = socketRef.current;
    if (!ws || ws.readyState !== WebSocket.OPEN) return false;
    try {
      ws.send(JSON.stringify(msg));
      return true;
    } catch {
      return false;
    }
  }, []);

  const applyRoomMembership = useCallback(
    (next: RoomMembershipTarget, options?: { forceSend?: boolean }) => {
      const prev = activeRoomRef.current;
      const changed = hasRoomMembershipChanged(prev, next);
      if (!changed && !options?.forceSend) return;

      const scopeChanged = prev.roomScope !== next.roomScope;
      activeRoomRef.current = next;
      if (scopeChanged) {
        setCurrentRoomScope(next.roomScope);
        setRoomMessages([]);
        setRoomError(null);
      }
      sendRaw(toRoomJoinMessage(next));
    },
    [sendRaw],
  );

  const syncMembershipFromWorldAndProject = useCallback(
    (options?: { forceSend?: boolean }) => {
      const next = resolveWorldRoomMembershipTarget({
        physicalLocation: physicalLocationRef.current,
        projectSlug: activeProjectSlugRef.current,
      });
      applyRoomMembership(next, options);
    },
    [applyRoomMembership],
  );

  const leaveWorldSession = useCallback(() => {
    movementQueueRef.current?.clear();
    lastSentMoveRef.current = null;
    physicalLocationRef.current = null;
    worldPausedRef.current = false;
    sendRaw({ type: 'world:leave' });
    // If not inside an authorized project workspace, return active scope metadata to default
    if (!activeProjectSlugRef.current) {
      const fallback = createDefaultRoomMembership();
      activeRoomRef.current = fallback;
      confirmedRoomRef.current = fallback;
      pendingProjectEvictionRef.current = false;
      setCurrentRoomScope(fallback.roomScope);
      setRoomMessages([]);
      setRoomError(null);
    }
  }, [sendRaw]);

  // Push remote participant updates out to the 3D scene via DOM event (never triggers 60Hz React rerenders)
  useEffect(() => {
    const remotes = Array.from(participantsMap.values()).filter(
      (p) => p.userId !== selfUserId && p.inWorld !== false,
    );
    window.dispatchEvent(new CustomEvent(NOCTURNE_REMOTE_PARTICIPANTS_EVENT, { detail: remotes }));
  }, [participantsMap, selfUserId]);

  // Listen for throttled local player movement events emitted by SpatialWorldCanvas.
  // Physical movement updates presence coordinates AND switches public social room membership
  // automatically while preserving active project-workspace membership.
  useEffect(() => {
    // The server accepts at most one presence frame every MOVE_RATE_LIMIT_MS.
    // Coalesce intermediate render frames so the network always receives the
    // newest pose instead of sending packets the server will silently discard.
    const movementQueue = createLatestValueThrottle<LocalMoveEventDetail>(
      MOVE_RATE_LIMIT_MS,
      (detail) => {
        const nowMs = Date.now();
        const sample: MoveSampleLike = {
          x: detail.x,
          y: detail.y,
          z: detail.z,
          yaw: detail.yaw,
          districtId: detail.districtId,
          roomId: detail.roomId,
          locationKind: detail.locationKind,
          buildingId: detail.buildingId || undefined,
          stationId: detail.stationId || undefined,
          form: detail.form,
        };
        if (!hasSignificantMoveDelta(lastSentMoveRef.current, sample, nowMs)) {
          return;
        }
        const sent = sendRaw({
          type: 'presence:move',
          x: sample.x,
          y: sample.y,
          z: sample.z,
          yaw: sample.yaw,
          districtId: sample.districtId,
          roomId: sample.roomId,
          ...(sample.locationKind ? { locationKind: sample.locationKind } : {}),
          ...(sample.buildingId ? { buildingId: sample.buildingId } : {}),
          ...(sample.stationId ? { stationId: sample.stationId } : {}),
          ...(detail.form ? { form: detail.form } : {}),
          ...(typeof detail.vx === 'number' ? { vx: detail.vx } : {}),
          ...(typeof detail.vy === 'number' ? { vy: detail.vy } : {}),
          ...(typeof detail.vz === 'number' ? { vz: detail.vz } : {}),
          ...(typeof detail.vehicleSpeedMps === 'number' ? { vehicleSpeedMps: detail.vehicleSpeedMps } : {}),
        });
        if (sent) {
          lastSentMoveRef.current = { ...sample, sentAtMs: nowMs };
        }
      },
    );
    movementQueueRef.current = movementQueue;

    const onLocalMove = (ev: Event) => {
      const detail = (ev as CustomEvent<LocalMoveEventDetail>).detail;
      if (!detail) return;
      const previousLocation = physicalLocationRef.current;
      const nextBuildingId = detail.buildingId || undefined;
      const nextStationId = detail.stationId || undefined;
      const locationChanged =
        !previousLocation ||
        previousLocation.districtId !== detail.districtId ||
        previousLocation.roomId !== detail.roomId ||
        previousLocation.locationKind !== detail.locationKind ||
        previousLocation.buildingId !== nextBuildingId ||
        previousLocation.stationId !== nextStationId;
      const wasPaused = worldPausedRef.current;

      if (locationChanged) {
        physicalLocationRef.current = {
          districtId: detail.districtId,
          roomId: detail.roomId,
          locationKind: detail.locationKind,
          ...(nextBuildingId ? { buildingId: nextBuildingId } : {}),
          ...(nextStationId ? { stationId: nextStationId } : {}),
        };
      }
      // The first real movement frame after restoration makes the participant live again.
      if (wasPaused) {
        lastSentMoveRef.current = null;
      }
      worldPausedRef.current = false;
      movementQueue.enqueue(detail);

      // Room membership is derived from discrete physical-location changes, not
      // every render frame. This keeps per-frame movement free of route parsing,
      // membership comparison, and avoidable D1/WebSocket traffic.
      if (locationChanged || wasPaused) {
        syncMembershipFromWorldAndProject();
      }
    };
    const onWorldLeave = () => {
      leaveWorldSession();
    };
    const onVisibilityChange = () => {
      if (!document.hidden || !physicalLocationRef.current || worldPausedRef.current) return;
      movementQueue.clear();
      lastSentMoveRef.current = null;
      // Retain the last physical location locally, but remove this tab from the
      // live public room roster while its renderer/input loop is suspended.
      worldPausedRef.current = true;
      sendRaw({ type: 'world:leave' });
    };
    window.addEventListener(NOCTURNE_LOCAL_MOVE_EVENT, onLocalMove);
    window.addEventListener(NOCTURNE_WORLD_LEAVE_EVENT, onWorldLeave);
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      window.removeEventListener(NOCTURNE_LOCAL_MOVE_EVENT, onLocalMove);
      window.removeEventListener(NOCTURNE_WORLD_LEAVE_EVENT, onWorldLeave);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      movementQueue.dispose();
      if (movementQueueRef.current === movementQueue) movementQueueRef.current = null;
    };
  }, [leaveWorldSession, sendRaw, syncMembershipFromWorldAndProject]);

  // Broadcast presence status/privacy/avatar/vehicle customization changes immediately
  useEffect(() => {
    sendRaw({
      type: 'presence:status',
      availability: prefs.availability,
      visibility: prefs.presenceVisibility,
      statusMessage: prefs.statusMessage,
      avatarColorHex: prefs.avatarColorHex,
      avatarAppearance: prefs.avatarAppearance,
      vehicleAppearance: prefs.vehicleAppearance,
    });
  }, [
    prefs.availability,
    prefs.presenceVisibility,
    prefs.statusMessage,
    prefs.avatarColorHex,
    prefs.avatarAppearance,
    prefs.vehicleAppearance,
    sendRaw,
  ]);

  // Establish single authenticated WebSocket connection using short-lived, single-use tickets
  // (raw session bearer tokens are NEVER sent in WebSocket query strings).
  useEffect(() => {
    if (!user) {
      if (heartbeatTimerRef.current) {
        window.clearInterval(heartbeatTimerRef.current);
        heartbeatTimerRef.current = null;
      }
      if (socketRef.current) {
        socketRef.current.close();
        socketRef.current = null;
      }
      if (reconnectTimerRef.current) {
        window.clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = null;
      }
      lastSentMoveRef.current = null;
      physicalLocationRef.current = null;
      worldPausedRef.current = false;
      pendingProjectEvictionRef.current = false;
      const fallback = createDefaultRoomMembership();
      activeRoomRef.current = fallback;
      confirmedRoomRef.current = fallback;
      setCurrentRoomScope(fallback.roomScope);
      setStatus('disconnected');
      setUnavailableReason(null);
      setSelfUserId(null);
      setParticipantsMap(new Map());
      setRoomMessages([]);
      setRoomError(null);
      setPendingInvite(null);
      return;
    }

    let disposed = false;
    let stopReconnect = false;
    // Prevent overlapping status/ticket requests before socketRef is assigned.
    let connectInFlight = false;

    // Fold bursty remote presence packets into one React state update per frame.
    // A Map retains only the newest state per user while preserving leave/update order.
    let pendingPresenceUpdates = new Map<string, RemoteParticipant | null>();
    let presenceFlushFrame: number | null = null;
    const flushPendingPresenceUpdates = () => {
      presenceFlushFrame = null;
      if (pendingPresenceUpdates.size === 0) return;
      const updates = pendingPresenceUpdates;
      pendingPresenceUpdates = new Map();

      setParticipantsMap((previous) => {
        let next: Map<string, RemoteParticipant> | null = null;
        for (const [userId, participant] of updates) {
          const current = next ?? previous;
          if (participant) {
            if (current.get(userId) === participant) continue;
            next ??= new Map(previous);
            next.set(userId, participant);
          } else if (current.has(userId)) {
            next ??= new Map(previous);
            next.delete(userId);
          }
        }
        return next ?? previous;
      });
    };
    const queuePresenceUpdate = (userId: string, participant: RemoteParticipant | null) => {
      pendingPresenceUpdates.set(userId, participant);
      if (presenceFlushFrame === null) {
        presenceFlushFrame = window.requestAnimationFrame(flushPendingPresenceUpdates);
      }
    };
    const clearPendingPresenceUpdates = () => {
      pendingPresenceUpdates.clear();
      if (presenceFlushFrame !== null) {
        window.cancelAnimationFrame(presenceFlushFrame);
        presenceFlushFrame = null;
      }
    };

    const clearHeartbeat = () => {
      if (heartbeatTimerRef.current) {
        window.clearInterval(heartbeatTimerRef.current);
        heartbeatTimerRef.current = null;
      }
    };

    const scheduleReconnect = () => {
      if (disposed || stopReconnect) return;
      if (reconnectTimerRef.current) {
        window.clearTimeout(reconnectTimerRef.current);
      }
      const baseDelay = backoffMsRef.current;
      backoffMsRef.current = Math.min(15_000, Math.round(backoffMsRef.current * 1.8));
      // Decorrelated jitter prevents synchronized reconnect storms after restarts.
      const jitteredDelay = Math.min(15_000, Math.round(baseDelay * (0.75 + Math.random() * 0.5)));
      reconnectTimerRef.current = window.setTimeout(() => {
        reconnectTimerRef.current = null;
        void connect();
      }, jitteredDelay);
    };

    const connect = async () => {
      if (disposed || stopReconnect || connectInFlight) return;
      connectInFlight = true;
      try {
        setStatus((prev) => (prev === 'disconnected' ? 'connecting' : 'reconnecting'));

      // 1. Check honest server capability before attempting WS handshake
      let rtStatus: RealtimeStatusResponse;
      try {
        rtStatus = await apiRequest<RealtimeStatusResponse>(REALTIME_STATUS_ENDPOINT);
      } catch {
        if (!disposed) {
          setStatus('reconnecting');
          scheduleReconnect();
        }
        return;
      }

      if (disposed) return;
      if (!rtStatus.available) {
        stopReconnect = true;
        setStatus('unavailable');
        setUnavailableReason(rtStatus.reason ?? 'Live realtime is not configured in this environment.');
        setParticipantsMap(new Map());
        setRoomMessages([]);
        return;
      }

      // 2. Request a short-lived, single-use, origin-bound WebSocket connection ticket
      let ticketRes: RealtimeTicketResponse;
      try {
        ticketRes = await apiRequest<RealtimeTicketResponse>(REALTIME_TICKET_ENDPOINT, {
          method: 'POST',
        });
      } catch (err) {
        if (disposed) return;
        if (err instanceof ApiError && (err.status === 503 || err.status === 401 || err.status === 403)) {
          stopReconnect = true;
          setStatus(err.status === 503 ? 'unavailable' : 'disconnected');
          setUnavailableReason(err.message);
          setParticipantsMap(new Map());
          return;
        }
        setStatus('reconnecting');
        scheduleReconnect();
        return;
      }

      if (disposed) return;

      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      let socketUrl: URL;
      try {
        socketUrl = new URL(
          ticketRes.wsUrl || `${proto}//${window.location.host}${ticketRes.wsPath}`,
          window.location.href,
        );
        if (
          (socketUrl.protocol !== 'ws:' && socketUrl.protocol !== 'wss:') ||
          (window.location.protocol === 'https:' && socketUrl.protocol !== 'wss:') ||
          socketUrl.username ||
          socketUrl.password ||
          socketUrl.pathname !== ticketRes.wsPath
        ) {
          throw new Error('Invalid realtime WebSocket endpoint.');
        }
        socketUrl.searchParams.set('ticket', ticketRes.ticket);
      } catch {
        setStatus('reconnecting');
        setUnavailableReason('The realtime server returned an invalid WebSocket endpoint.');
        scheduleReconnect();
        return;
      }
      const ws = new WebSocket(socketUrl.toString());
      socketRef.current = ws;

      ws.onopen = () => {
        if (disposed || socketRef.current !== ws) {
          ws.close();
          return;
        }
        backoffMsRef.current = 1000;
        lastSentMoveRef.current = null;
        setStatus('connected');
        setUnavailableReason(null);
        setRoomError(null);

        // Immediately push current presence preferences & active World/project room membership
        const p = prefsRef.current;
        ws.send(
          JSON.stringify({
            type: 'presence:status',
            availability: p.availability,
            visibility: p.presenceVisibility,
            statusMessage: p.statusMessage,
            avatarColorHex: p.avatarColorHex,
            avatarAppearance: p.avatarAppearance,
            vehicleAppearance: p.vehicleAppearance,
          } satisfies ClientRealtimeMessage),
        );
        const target = resolveWorldRoomMembershipTarget({
          // A reconnect while the tab remains hidden must not rejoin a public
          // physical World room. Keep authorised project membership active.
          physicalLocation: worldPausedRef.current ? null : physicalLocationRef.current,
          projectSlug: activeProjectSlugRef.current,
        });
        activeRoomRef.current = target;
        setCurrentRoomScope(target.roomScope);
        ws.send(JSON.stringify(toRoomJoinMessage(target)));
        if (worldPausedRef.current) {
          // New socket attachments start with a fresh presence record. Reassert
          // the paused state after room membership so the tab stays chat-connected
          // but does not appear as a live public World participant.
          ws.send(JSON.stringify({ type: 'world:leave' } satisfies ClientRealtimeMessage));
        }

        clearHeartbeat();
        heartbeatTimerRef.current = window.setInterval(() => {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'presence:heartbeat' } satisfies ClientRealtimeMessage));
          }
        }, CLIENT_HEARTBEAT_INTERVAL_MS);
      };

      ws.onmessage = (ev) => {
        if (disposed || socketRef.current !== ws) return;
        let msg: ServerRealtimeMessage;
        try {
          msg = JSON.parse(String(ev.data)) as ServerRealtimeMessage;
        } catch {
          return;
        }
        if (msg.type === 'connection:revoked') {
          stopReconnect = true;
          clearHeartbeat();
          setStatus('disconnected');
          setUnavailableReason(msg.reason);
          clearPendingPresenceUpdates();
          setParticipantsMap(new Map());
          setRoomMessages([]);
          setRoomError(msg.reason);
          return;
        }
        if (msg.type === 'presence:pong') {
          if (typeof msg.serverTime === 'number' && Number.isFinite(msg.serverTime)) {
            window.dispatchEvent(new CustomEvent('nocturne:server-clock', { detail: { offsetMs: msg.serverTime - Date.now() } }));
          }
          return;
        }
        if (msg.type === 'presence:snapshot') {
          clearPendingPresenceUpdates();
          setSelfUserId(msg.selfUserId);
          if (typeof msg.serverTime === 'number' && Number.isFinite(msg.serverTime)) {
            window.dispatchEvent(new CustomEvent('nocturne:server-clock', { detail: { offsetMs: msg.serverTime - Date.now() } }));
          }
          const next = new Map<string, RemoteParticipant>();
          for (const p of msg.participants) {
            next.set(p.userId, p);
          }
          setParticipantsMap(next);
          return;
        }
        if (msg.type === 'presence:correction') {
          window.dispatchEvent(
            new CustomEvent(NOCTURNE_PRESENCE_CORRECTION_EVENT, {
              detail: {
                x: msg.x,
                y: msg.y,
                z: msg.z,
                yaw: msg.yaw,
                reason: msg.reason,
              },
            }),
          );
          return;
        }
        if (msg.type === 'presence:update') {
          queuePresenceUpdate(msg.participant.userId, msg.participant);
          return;
        }
        if (msg.type === 'presence:position') {
          // Position telemetry bypasses React context state entirely. The 3D
          // avatar layer consumes this event and updates its own runtime registry.
          window.dispatchEvent(new CustomEvent(NOCTURNE_REMOTE_POSITION_EVENT, { detail: msg }));
          return;
        }
        if (msg.type === 'presence:leave') {
          queuePresenceUpdate(msg.userId, null);
          return;
        }
        if (msg.type === 'room:history') {
          if (msg.roomScope === activeRoomRef.current.roomScope) {
            confirmedRoomRef.current = activeRoomRef.current;
            pendingProjectEvictionRef.current = false;
            setRoomMessages(msg.messages);
            setRoomError(null);
          } else if (pendingProjectEvictionRef.current && msg.roomScope === DEFAULT_WORLD_ROOM_SCOPE) {
            pendingProjectEvictionRef.current = false;
            const fallback = createDefaultRoomMembership();
            activeRoomRef.current = fallback;
            confirmedRoomRef.current = fallback;
            setCurrentRoomScope(fallback.roomScope);
            setRoomMessages(msg.messages);
          }
          return;
        }
        if (msg.type === 'room:chat') {
          if (msg.message.roomScope === activeRoomRef.current.roomScope) {
            setRoomMessages((prev) => {
              if (prev.some((m) => m.id === msg.message.id)) return prev;
              return [...prev, msg.message].slice(-40);
            });
          }
          return;
        }
        if (msg.type === 'room:error') {
          const reconciled = computeMembershipAfterJoinError(
            confirmedRoomRef.current,
            activeRoomRef.current,
            msg.roomScope,
          );
          if (reconciled.reverted) {
            activeRoomRef.current = reconciled.nextActive;
            setCurrentRoomScope(reconciled.nextActive.roomScope);
          }
          if (reconciled.pendingProjectEviction) {
            pendingProjectEvictionRef.current = true;
          }
          setRoomError(msg.message);
          return;
        }
        if (msg.type === 'room:invite') {
          setPendingInvite(msg.invite);
          return;
        }
        if (msg.type === 'workspace:event') {
          setLastWorkspaceEvent(msg.event);
          window.dispatchEvent(new CustomEvent('nocturne:workspace-update', { detail: msg.event }));
        }
      };

      ws.onclose = (closeEvent) => {
        // An old effect/socket must never clear the heartbeat or state of a newer
        // connection after account changes, reconnects, or React effect cleanup.
        if (disposed || socketRef.current !== ws) return;
        clearHeartbeat();
        flushPendingPresenceUpdates();
        socketRef.current = null;
        if (closeEvent.code === 4001) {
          stopReconnect = true;
          setStatus('disconnected');
          setParticipantsMap(new Map());
          return;
        }
        if (stopReconnect) return;
        setStatus('reconnecting');
        scheduleReconnect();
      };

      ws.onerror = () => {
        // Close handler manages backoff reconnection
      };
      } finally {
        connectInFlight = false;
      }
    };

    const onBrowserOnline = () => {
      if (disposed || stopReconnect) return;
      const ws = socketRef.current;
      if (
        ws &&
        (ws.readyState === WebSocket.OPEN ||
          ws.readyState === WebSocket.CONNECTING ||
          ws.readyState === WebSocket.CLOSING)
      ) return;
      backoffMsRef.current = 1000;
      if (reconnectTimerRef.current) {
        window.clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = null;
      }
      void connect();
    };
    window.addEventListener('online', onBrowserOnline);

    void connect();

    return () => {
      disposed = true;
      window.removeEventListener('online', onBrowserOnline);
      clearHeartbeat();
      clearPendingPresenceUpdates();
      if (reconnectTimerRef.current) {
        window.clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = null;
      }
      if (socketRef.current) {
        socketRef.current.close();
        socketRef.current = null;
      }
    };
  }, [user]);

  const joinRoom = useCallback(
    (
      roomScope: string,
      districtId: MasterplanDistrictId,
      roomId: string,
      meta?: RoomJoinMetadata,
    ) => {
      const next: RoomMembershipTarget = {
        roomScope,
        districtId,
        roomId,
        ...(meta?.locationKind ? { locationKind: meta.locationKind } : {}),
        ...(meta?.buildingId ? { buildingId: meta.buildingId } : {}),
        ...(meta?.stationId ? { stationId: meta.stationId } : {}),
        isProjectScoped: roomScope.startsWith('project:'),
      };
      applyRoomMembership(next, { forceSend: true });
    },
    [applyRoomMembership],
  );

  const setActiveProjectScope = useCallback(
    (projectSlug: string | null) => {
      const normalized = projectSlug && projectSlug.trim() ? projectSlug.trim() : null;
      if (activeProjectSlugRef.current === normalized) return;
      activeProjectSlugRef.current = normalized;
      syncMembershipFromWorldAndProject();
    },
    [syncMembershipFromWorldAndProject],
  );

  const sendChat = useCallback(
    (text: string): boolean => {
      const trimmed = text.trim();
      if (!trimmed) return false;
      return sendRaw({
        type: 'room:chat',
        roomScope: activeRoomRef.current.roomScope,
        text: trimmed,
      });
    },
    [sendRaw],
  );

  const sendInvite = useCallback(
    (targetUserId: string, roomScope: string, roomLabel: string, route: string) => {
      sendRaw({ type: 'room:invite', targetUserId, roomScope, roomLabel, route });
    },
    [sendRaw],
  );

  const dismissInvite = useCallback(() => setPendingInvite(null), []);
  const clearRoomError = useCallback(() => setRoomError(null), []);

  const participants = useMemo(
    () => Array.from(participantsMap.values()).sort((a, b) => a.displayName.localeCompare(b.displayName)),
    [participantsMap],
  );

  const onlineCount = useMemo(
    () => (status === 'connected' ? participants.filter((p) => p.visibility !== 'invisible').length : 0),
    [participants, status],
  );

  const value = useMemo<RealtimeContextValue>(
    () => ({
      status,
      unavailableReason,
      selfUserId,
      participants,
      onlineCount,
      currentRoomScope,
      roomMessages,
      roomError,
      pendingInvite,
      lastWorkspaceEvent,
      joinRoom,
      setActiveProjectScope,
      leaveWorldSession,
      sendChat,
      sendInvite,
      dismissInvite,
      clearRoomError,
    }),
    [
      status,
      unavailableReason,
      selfUserId,
      participants,
      onlineCount,
      currentRoomScope,
      roomMessages,
      roomError,
      pendingInvite,
      lastWorkspaceEvent,
      joinRoom,
      setActiveProjectScope,
      leaveWorldSession,
      sendChat,
      sendInvite,
      dismissInvite,
      clearRoomError,
    ],
  );

  const shellValue = useMemo<RealtimeShellContextValue>(
    () => ({ pendingInvite, setActiveProjectScope, dismissInvite }),
    [pendingInvite, setActiveProjectScope, dismissInvite],
  );

  const topBarValue = useMemo<RealtimeTopBarContextValue>(
    () => ({ status, onlineCount }),
    [status, onlineCount],
  );
  const hudValue = useMemo<RealtimeHudContextValue>(
    () => ({ status, onlineCount, currentRoomScope }),
    [status, onlineCount, currentRoomScope],
  );

  return (
    <RealtimeContext.Provider value={value}>
      <RealtimeShellContext.Provider value={shellValue}>
        <RealtimeTopBarContext.Provider value={topBarValue}>
          <RealtimeHudContext.Provider value={hudValue}>{children}</RealtimeHudContext.Provider>
        </RealtimeTopBarContext.Provider>
      </RealtimeShellContext.Provider>
    </RealtimeContext.Provider>
  );
}

export function useRealtimeTopBar(): RealtimeTopBarContextValue {
  const ctx = useContext(RealtimeTopBarContext);
  if (!ctx) {
    throw new Error('useRealtimeTopBar must be used within RealtimeProvider');
  }
  return ctx;
}

export function useRealtimeHud(): RealtimeHudContextValue {
  const ctx = useContext(RealtimeHudContext);
  if (!ctx) {
    throw new Error('useRealtimeHud must be used within RealtimeProvider');
  }
  return ctx;
}

export function useRealtimeShell(): RealtimeShellContextValue {
  const ctx = useContext(RealtimeShellContext);
  if (!ctx) {
    throw new Error('useRealtimeShell must be used within RealtimeProvider');
  }
  return ctx;
}

export function useRealtime(): RealtimeContextValue {
  const ctx = useContext(RealtimeContext);
  if (!ctx) {
    throw new Error('useRealtime must be used within RealtimeProvider');
  }
  return ctx;
}

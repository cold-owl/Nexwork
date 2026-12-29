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
import { useAuth } from './AuthContext';
import { usePersonalization } from './PersonalizationContext';
import { ApiError, apiRequest } from '../services/api';
import type { MasterplanDistrictId } from '../lib/nocturneMasterplan';
import {
  NOCTURNE_LOCAL_MOVE_EVENT,
  NOCTURNE_REMOTE_PARTICIPANTS_EVENT,
  type LocalMoveEventDetail,
} from '../lib/nocturneEvents';
import {
  CLIENT_HEARTBEAT_INTERVAL_MS,
  REALTIME_STATUS_ENDPOINT,
  REALTIME_TICKET_ENDPOINT,
  type ClientRealtimeMessage,
  type RealtimeStatusResponse,
  type RealtimeTicketResponse,
  type RemoteParticipant,
  type RoomChatMessage,
  type RoomInviteEvent,
  type ServerRealtimeMessage,
  type WorkspaceRealtimeEvent,
} from '../lib/nocturneRealtime';

export type RealtimeConnectionStatus =
  | 'disconnected'
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'unavailable';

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
  joinRoom: (roomScope: string, districtId: MasterplanDistrictId, roomId: string) => void;
  sendChat: (text: string) => boolean;
  sendInvite: (targetUserId: string, roomScope: string, roomLabel: string, route: string) => void;
  dismissInvite: () => void;
  clearRoomError: () => void;
}

const RealtimeContext = createContext<RealtimeContextValue | null>(null);

export function RealtimeProvider({ children }: { children: ReactNode }) {
  const { user } = useAuth();
  const { prefs } = usePersonalization();
  const [status, setStatus] = useState<RealtimeConnectionStatus>('disconnected');
  const [unavailableReason, setUnavailableReason] = useState<string | null>(null);
  const [selfUserId, setSelfUserId] = useState<string | null>(null);
  const [participantsMap, setParticipantsMap] = useState<Map<string, RemoteParticipant>>(
    () => new Map(),
  );
  const [currentRoomScope, setCurrentRoomScope] = useState<string>('public:central-nexus');
  const [roomMessages, setRoomMessages] = useState<RoomChatMessage[]>([]);
  const [roomError, setRoomError] = useState<string | null>(null);
  const [pendingInvite, setPendingInvite] = useState<RoomInviteEvent | null>(null);
  const [lastWorkspaceEvent, setLastWorkspaceEvent] = useState<WorkspaceRealtimeEvent | null>(null);

  const socketRef = useRef<WebSocket | null>(null);
  const reconnectTimerRef = useRef<number | null>(null);
  const heartbeatTimerRef = useRef<number | null>(null);
  const backoffMsRef = useRef(1000);
  const activeRoomRef = useRef<{ roomScope: string; districtId: MasterplanDistrictId; roomId: string }>({
    roomScope: 'public:central-nexus',
    districtId: 'central-nexus',
    roomId: 'cn-arrival-atrium',
  });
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

  // Push remote participant updates out to the 3D scene via DOM event (never triggers 60Hz React rerenders)
  useEffect(() => {
    const remotes = Array.from(participantsMap.values()).filter((p) => p.userId !== selfUserId);
    window.dispatchEvent(new CustomEvent(NOCTURNE_REMOTE_PARTICIPANTS_EVENT, { detail: remotes }));
  }, [participantsMap, selfUserId]);

  // Listen for throttled local player movement events emitted by SpatialWorldCanvas
  useEffect(() => {
    const onLocalMove = (ev: Event) => {
      const detail = (ev as CustomEvent<LocalMoveEventDetail>).detail;
      if (!detail) return;
      sendRaw({
        type: 'presence:move',
        x: detail.x,
        y: detail.y,
        z: detail.z,
        yaw: detail.yaw,
        districtId: detail.districtId,
        roomId: detail.roomId,
        ...(detail.locationKind ? { locationKind: detail.locationKind } : {}),
        ...(detail.buildingId ? { buildingId: detail.buildingId } : {}),
        ...(detail.stationId ? { stationId: detail.stationId } : {}),
      });
    };
    window.addEventListener(NOCTURNE_LOCAL_MOVE_EVENT, onLocalMove);
    return () => window.removeEventListener(NOCTURNE_LOCAL_MOVE_EVENT, onLocalMove);
  }, [sendRaw]);

  // Broadcast presence status/privacy/avatar color changes immediately
  useEffect(() => {
    sendRaw({
      type: 'presence:status',
      availability: prefs.availability,
      visibility: prefs.presenceVisibility,
      statusMessage: prefs.statusMessage,
      avatarColorHex: prefs.avatarColorHex,
    });
  }, [prefs.availability, prefs.presenceVisibility, prefs.statusMessage, prefs.avatarColorHex, sendRaw]);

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

    const clearHeartbeat = () => {
      if (heartbeatTimerRef.current) {
        window.clearInterval(heartbeatTimerRef.current);
        heartbeatTimerRef.current = null;
      }
    };

    const scheduleReconnect = () => {
      if (disposed || stopReconnect) return;
      const delay = backoffMsRef.current;
      backoffMsRef.current = Math.min(15_000, backoffMsRef.current * 1.8);
      reconnectTimerRef.current = window.setTimeout(() => {
        void connect();
      }, delay);
    };

    const connect = async () => {
      if (disposed || stopReconnect) return;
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
      const ws = new WebSocket(
        `${proto}//${window.location.host}${ticketRes.wsPath}?ticket=${encodeURIComponent(ticketRes.ticket)}`,
      );
      socketRef.current = ws;

      ws.onopen = () => {
        if (disposed) {
          ws.close();
          return;
        }
        backoffMsRef.current = 1000;
        setStatus('connected');
        setUnavailableReason(null);
        setRoomError(null);

        // Immediately push current presence preferences & active room scope
        const p = prefsRef.current;
        ws.send(
          JSON.stringify({
            type: 'presence:status',
            availability: p.availability,
            visibility: p.presenceVisibility,
            statusMessage: p.statusMessage,
            avatarColorHex: p.avatarColorHex,
          } satisfies ClientRealtimeMessage),
        );
        ws.send(
          JSON.stringify({
            type: 'room:join',
            ...activeRoomRef.current,
          } satisfies ClientRealtimeMessage),
        );

        clearHeartbeat();
        heartbeatTimerRef.current = window.setInterval(() => {
          if (ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({ type: 'presence:heartbeat' } satisfies ClientRealtimeMessage));
          }
        }, CLIENT_HEARTBEAT_INTERVAL_MS);
      };

      ws.onmessage = (ev) => {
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
          setParticipantsMap(new Map());
          setRoomMessages([]);
          setRoomError(msg.reason);
          return;
        }
        if (msg.type === 'presence:pong') {
          return;
        }
        if (msg.type === 'presence:snapshot') {
          setSelfUserId(msg.selfUserId);
          const next = new Map<string, RemoteParticipant>();
          for (const p of msg.participants) {
            next.set(p.userId, p);
          }
          setParticipantsMap(next);
          return;
        }
        if (msg.type === 'presence:update') {
          setParticipantsMap((prev) => {
            const next = new Map(prev);
            next.set(msg.participant.userId, msg.participant);
            return next;
          });
          return;
        }
        if (msg.type === 'presence:leave') {
          setParticipantsMap((prev) => {
            if (!prev.has(msg.userId)) return prev;
            const next = new Map(prev);
            next.delete(msg.userId);
            return next;
          });
          return;
        }
        if (msg.type === 'room:history') {
          if (msg.roomScope === activeRoomRef.current.roomScope) {
            setRoomMessages(msg.messages);
            setRoomError(null);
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
        clearHeartbeat();
        if (disposed) return;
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
    };

    void connect();

    return () => {
      disposed = true;
      clearHeartbeat();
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
    (roomScope: string, districtId: MasterplanDistrictId, roomId: string) => {
      activeRoomRef.current = { roomScope, districtId, roomId };
      setCurrentRoomScope(roomScope);
      setRoomError(null);
      setRoomMessages([]);
      sendRaw({ type: 'room:join', roomScope, districtId, roomId });
    },
    [sendRaw],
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
      sendChat,
      sendInvite,
      dismissInvite,
      clearRoomError,
    ],
  );

  return <RealtimeContext.Provider value={value}>{children}</RealtimeContext.Provider>;
}

export function useRealtime(): RealtimeContextValue {
  const ctx = useContext(RealtimeContext);
  if (!ctx) {
    throw new Error('useRealtime must be used within RealtimeProvider');
  }
  return ctx;
}
